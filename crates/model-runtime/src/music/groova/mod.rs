//! GroovaMusic（`inclusionAI/GroovaMusic` 的 Producer）：风格描述 + 带段落标记的歌词 → 48 kHz 立体声的歌。
//!
//! 一次生成：文本前缀进主语言模型（Qwen2.5 1.5B 的形状）与残差语言模型 → 每次生成一个 patch（4 帧、0.16 秒的声学 latent）：
//! 两个隐状态与最近 4 个 patch 作条件，流匹配头解 40 步 → 新 patch 编码后喂回语言模型 → 停止头说停或到上限为止 → 全部 latent 经
//! BigVGAN 解码。可以先让主语言模型写一份 ABC 乐谱（[`Planning::Full`]）接在歌词后面当规划。
//!
//! 时长由模型自己决定，请求只能给上限。前缀与音频共用 [`MAX_TOKENS`] 的预算。
//!
//! 这里是纯逻辑（配置、前缀、预算、ABC 采样），全平台编译；模型图（`transformer`、`flow`、`decoder`、`engine`）只在
//! `backend-mlx` + macOS Apple Silicon 上编译。
//!
//! 移植自 GroovaMusic（https://github.com/inclusionAI/GroovaMusic ，提交 `93e17df`；Copyright 2026 Ant Group，GroovaMusic
//! Academic Research License，仅限非商业学术研究）的 `groova/model/groova.py`。修改：以 Rust 与 MLX 重写，接本项目的模型包、
//! 取消与进度。许可全文见 `crates/model-runtime/licenses/groovamusic.txt`，来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod decoder;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod engine;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod flow;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod transformer;

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
pub use engine::{Groova, GroovaFiles};

use anyhow::{Result, ensure};
use serde::Deserialize;

pub const SAMPLE_RATE: u32 = 48_000;
/// 一个 patch 的 latent 帧数与每帧的维数；25 帧一秒。
pub const PATCH_FRAMES: i32 = 4;
pub const LATENT_DIM: i32 = 64;
pub const FRAME_RATE: f64 = 25.0;
/// 流匹配头看得到的历史帧数（4 个 patch）。
pub const HISTORY_FRAMES: i32 = 16;
/// 语言模型与流匹配头的宽度。
pub const FLOW_HIDDEN: i32 = 1536;
/// 前缀（风格、歌词、乐谱与边界标记）加音频 patch 的总上限（上游 `max_length`）。
pub const MAX_TOKENS: usize = 9000;
/// 生成了这么多 patch 之后才认停止标志（上游 `min_len`）。
pub const MIN_PATCHES: usize = 10;
/// 乐谱最多这么多 token（上游缺省）；到了就截断，照样往下生成。
pub const MAX_SCORE_TOKENS: usize = 3000;
/// CFG 与 APG 的强度（上游缺省）。
pub const GUIDANCE: f32 = 1.5;

/// 流匹配的步数（上游缺省）。
pub const DEFAULT_STEPS: usize = 40;

const SCORE_TEMPERATURE: f32 = 0.8;
const SCORE_TOP_P: f32 = 0.95;
/// 普通 BPE 词的个数；再往后是特殊 token。
const TEXT_TOKENS: usize = 151_643;

/// `groova/config.json` 里用得到的部分。
#[derive(Debug, Clone, Deserialize)]
pub struct GroovaConfig {
    pub lm_config: LmConfig,
    pub patch_size: i32,
    pub feat_dim: i32,
    pub residual_lm_num_layers: usize,
    pub residual_lm_no_rope: bool,
    pub scalar_quantization_scale: f32,
    pub encoder_config: EncoderConfig,
    pub dit_config: DitConfig,
    pub abc_enabled: bool,
    pub max_length: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct LmConfig {
    pub hidden_size: i32,
    pub num_hidden_layers: usize,
    pub num_attention_heads: i32,
    pub num_key_value_heads: i32,
    pub rope_theta: f32,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EncoderConfig {
    pub hidden_dim: i32,
    pub num_heads: i32,
    pub num_layers: usize,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DitConfig {
    pub hidden_dim: i32,
    pub num_heads: usize,
    pub num_layers: usize,
    pub dit_mean_mode: bool,
    pub cond_history_patches: i32,
    pub cond_free_layers: usize,
    pub cfm_config: CfmConfig,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CfmConfig {
    pub history_noise_enabled: bool,
    pub history_noise_amax: f32,
    pub history_noise_mean: Vec<f32>,
    pub history_noise_std: Vec<f32>,
}

impl GroovaConfig {
    pub fn parse(json: &str) -> Result<Self> {
        let config: Self = serde_json::from_str(json)?;
        let flow = &config.dit_config;
        ensure!(
            config.patch_size == PATCH_FRAMES
                && config.feat_dim == LATENT_DIM
                && config.max_length == MAX_TOKENS
                && config.lm_config.hidden_size == FLOW_HIDDEN
                && flow.hidden_dim == FLOW_HIDDEN
                && flow.cond_history_patches * PATCH_FRAMES == HISTORY_FRAMES,
            "unexpected GroovaMusic dimensions"
        );
        ensure!(
            config.residual_lm_no_rope && config.abc_enabled && flow.cfm_config.history_noise_enabled && !flow.dit_mean_mode,
            "unsupported GroovaMusic variant"
        );
        ensure!(
            flow.cfm_config.history_noise_mean.len() == LATENT_DIM as usize
                && flow.cfm_config.history_noise_std.len() == LATENT_DIM as usize,
            "unexpected GroovaMusic latent statistics"
        );
        Ok(config)
    }
}

/// `groova/tokenizer_config.json` 的 `groova_special_tokens`。
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct SpecialTokens {
    #[serde(rename = "lyrics_start_token")]
    pub lyrics_start: u32,
    #[serde(rename = "lyrics_end_token")]
    pub lyrics_end: u32,
    #[serde(rename = "audio_start_token")]
    pub audio_start: u32,
    #[serde(rename = "style_start_token")]
    pub style_start: u32,
    #[serde(rename = "style_end_token")]
    pub style_end: u32,
    #[serde(rename = "abc_start_token")]
    pub score_start: u32,
    #[serde(rename = "abc_end_token")]
    pub score_end: u32,
}

impl SpecialTokens {
    pub fn parse(json: &str) -> Result<Self> {
        #[derive(Deserialize)]
        struct File {
            groova_special_tokens: SpecialTokens,
        }
        Ok(serde_json::from_str::<File>(json)?.groova_special_tokens)
    }

    /// 风格与歌词的前缀：写乐谱时接 `score_start`，直接出音频时接 `audio_start`。
    pub fn prompt(&self, style: &[u32], lyrics: &[u32]) -> Vec<u32> {
        let mut ids = vec![self.style_start];
        ids.extend(style);
        ids.extend([self.style_end, self.lyrics_start]);
        ids.extend(lyrics);
        ids.push(self.lyrics_end);
        ids
    }
}

/// 分词表里单独成一个 token 的段落标记。
const SECTIONS: [&str; 9] = [
    "intro",
    "verse",
    "pre-chorus",
    "chorus",
    "bridge",
    "inst",
    "silence",
    "outro",
    "instrumental",
];

/// 单独占一行的段落标记换成分词表认得的写法：`[Verse 1]`、`[Pre Chorus]` → `[verse]`、`[pre-chorus]`。别的写法会被拆成普通文字，
/// 模型可能照着唱出来。不认得的标记与歌词原样留下。
pub fn normalize_sections(lyrics: &str) -> String {
    let line = |line: &str| {
        let name = line.trim().strip_prefix('[')?.strip_suffix(']')?;
        let name = name.trim_end_matches(|c: char| c.is_ascii_digit() || c == ' ').trim_start();
        let name = name.to_lowercase().replace(' ', "-");
        SECTIONS.contains(&name.as_str()).then(|| format!("[{name}]"))
    };
    lyrics
        .split('\n')
        .map(|text| line(text).unwrap_or_else(|| text.to_owned()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// 要不要先写乐谱。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Planning {
    Off,
    Full,
}

/// 这一次的 token 预算。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Budget {
    /// 音频最多多少个 patch。
    pub patches: usize,
    /// 乐谱最多多少个 token；不写乐谱是 0。
    pub score_tokens: usize,
}

/// 最长 `max_seconds` 秒的歌要多少个 patch；至少比 [`MIN_PATCHES`] 多一个。
pub fn patches_for(max_seconds: f64) -> usize {
    let patches = (max_seconds * FRAME_RATE / f64::from(PATCH_FRAMES)).ceil() as usize;
    patches.max(MIN_PATCHES + 1)
}

/// 前缀 `prompt_tokens` 个 token（含边界标记）时的预算。音频要多少先留足，乐谱用剩下的（不超过 [`MAX_SCORE_TOKENS`]）；
/// 连音频都放不下，或者要写乐谱却一个 token 也不剩，是 `None`。
pub fn budget(prompt_tokens: usize, patches: usize, planning: Planning) -> Option<Budget> {
    // 出音频还要 `audio_start`；乐谱再要一对边界标记。
    let markers = if planning == Planning::Full { 3 } else { 1 };
    let left = MAX_TOKENS.checked_sub(prompt_tokens + markers + patches)?;
    let score_tokens = match planning {
        Planning::Off => 0,
        Planning::Full if left == 0 => return None,
        Planning::Full => left.min(MAX_SCORE_TOKENS),
    };
    Some(Budget { patches, score_tokens })
}

/// 从乐谱的 logits 里抽一个 token：只许普通词与 `end`（`allow_end` 为假时连 `end` 也不许），温度 0.8、top-p 0.95。`uniform` 在 `[0, 1)`。
pub fn sample_score_token(logits: &[f32], end: u32, allow_end: bool, uniform: f32) -> Option<u32> {
    let allowed = |id: usize| id < TEXT_TOKENS || (allow_end && id == end as usize);
    let candidates = || logits.iter().enumerate().filter(|(id, logit)| allowed(*id) && logit.is_finite());
    let top = candidates().map(|(_, logit)| *logit).fold(f32::NEG_INFINITY, f32::max);
    if !top.is_finite() {
        return None;
    }
    let weight = |logit: f32| f64::from((logit - top) / SCORE_TEMPERATURE).exp();
    let total: f64 = candidates().map(|(_, logit)| weight(*logit)).sum();
    // 概率低于 (1 - top_p) / 词数的词不可能在核里：核里每个词连同排在它后面的，概率之和至少是 1 - top_p。先筛掉再排序。
    let floor = total * f64::from(1.0 - SCORE_TOP_P) / logits.len() as f64;
    let mut nucleus: Vec<(usize, f64)> = candidates()
        .map(|(id, logit)| (id, weight(*logit)))
        .filter(|(_, weight)| *weight >= floor)
        .collect();
    nucleus.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
    // 留下「排在前面的概率之和不超过 top_p」的词；第一个总在。
    let limit = total * f64::from(SCORE_TOP_P);
    let mut mass = 0.0;
    let mut kept = 0;
    for (_, weight) in &nucleus {
        if kept > 0 && mass > limit {
            break;
        }
        mass += weight;
        kept += 1;
    }
    let mut target = f64::from(uniform) * mass;
    for (id, weight) in &nucleus[..kept] {
        target -= weight;
        if target < 0.0 {
            return Some(*id as u32);
        }
    }
    nucleus.get(kept.checked_sub(1)?).map(|(id, _)| *id as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOKENS: SpecialTokens = SpecialTokens {
        lyrics_start: 151_665,
        lyrics_end: 151_666,
        audio_start: 151_667,
        style_start: 151_680,
        style_end: 151_681,
        score_start: 151_682,
        score_end: 151_683,
    };

    #[test]
    fn prompt_wraps_style_and_lyrics() {
        assert_eq!(TOKENS.prompt(&[1, 2], &[3]), [151_680, 1, 2, 151_681, 151_665, 3, 151_666]);
        assert_eq!(TOKENS.prompt(&[], &[]), [151_680, 151_681, 151_665, 151_666]);
    }

    #[test]
    fn section_tags_become_the_ones_the_tokenizer_knows() {
        assert_eq!(
            normalize_sections("[Verse 1]\nHello [verse 1] there\n\n  [Pre Chorus] \n[CHORUS]\n[inst]\n"),
            "[verse]\nHello [verse 1] there\n\n[pre-chorus]\n[chorus]\n[inst]\n"
        );
        // 不认得的标记、没写完的括号与已经对的写法都不动。
        for lyrics in ["[Hook]\nla", "[verse", "[]", "[12]", "[intro]\n[intro]\n\n[verse]\n十八岁那年"] {
            assert_eq!(normalize_sections(lyrics), lyrics);
        }
    }

    #[test]
    fn budget_reserves_audio_before_the_score() {
        assert_eq!(patches_for(400.0), 2500);
        assert_eq!(patches_for(30.0), 188);
        assert_eq!(patches_for(0.5), MIN_PATCHES + 1);
        assert_eq!(
            budget(300, 2500, Planning::Off),
            Some(Budget {
                patches: 2500,
                score_tokens: 0
            })
        );
        assert_eq!(
            budget(300, 2500, Planning::Full),
            Some(Budget {
                patches: 2500,
                score_tokens: 3000
            })
        );
        // 前缀长了，乐谱让位给音频。
        assert_eq!(
            budget(6000, 2500, Planning::Full),
            Some(Budget {
                patches: 2500,
                score_tokens: 497
            })
        );
        assert_eq!(
            budget(6499, 2500, Planning::Off),
            Some(Budget {
                patches: 2500,
                score_tokens: 0
            })
        );
        assert_eq!(budget(6500, 2500, Planning::Off), None);
        assert_eq!(budget(6497, 2500, Planning::Full), None);
    }

    #[test]
    fn score_tokens_stay_inside_the_nucleus_and_the_vocabulary() {
        let mut logits = vec![-20.0; 151_936];
        logits[7] = 5.0;
        logits[9] = 4.0;
        logits[151_665] = 50.0;
        logits[151_683] = 5.0;
        // 特殊 token 再高也不出；`end` 只在允许时出。
        assert_eq!(sample_score_token(&logits, 151_683, false, 0.0), Some(7));
        assert_eq!(sample_score_token(&logits, 151_683, false, 0.999), Some(9));
        assert_eq!(sample_score_token(&logits, 151_683, true, 0.5), Some(151_683));
        // 0.8 的温度下第二名的概率约 0.22、第三名不到 0.05：前两名的和超过 0.95，第三名在核外。
        logits[11] = 1.5;
        assert_eq!(sample_score_token(&logits, 151_683, false, 0.9999), Some(9));
        assert_eq!(sample_score_token(&[f32::NAN; 4], 3, true, 0.5), None);
    }
}
