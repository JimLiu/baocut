//! GroovaMusic 的 MLX 引擎：加载（逐张量转 bf16）与一次生成的编排。
//!
//! 移植自 GroovaMusic（Copyright 2026 Ant Group，GroovaMusic Academic Research License，仅限非商业学术研究）的
//! `groova/model/{groova,encoder,quantizer}.py`。
//! 修改：以 Rust 与 MLX 重写；权重逐张量转类型，语言模型与流匹配头排进同一次计算，接本项目的取消与进度。许可全文见 `crates/model-runtime/licenses/groovamusic.txt`。

use std::path::Path;

use anyhow::{Context, Result, ensure};
use mlx_rs::nn::silu;
use mlx_rs::ops::indexing::{IndexOp, take_axis};
use mlx_rs::{Array, Dtype, ops, random, transforms};
use serde_json::json;

use super::decoder::Decoder;
use super::flow::{FlowHead, Schedule};
use super::transformer::{Attend, Precision, Stack, StackConfig, load_weights};
use super::{
    Budget, DEFAULT_STEPS, FRAME_RATE, GUIDANCE, GroovaConfig, HISTORY_FRAMES, LATENT_DIM, MAX_TOKENS, MIN_PATCHES, PATCH_FRAMES, Planning,
    SAMPLE_RATE, SpecialTokens, budget, normalize_sections, patches_for, sample_score_token,
};
use crate::backend::mlx::qwen3::{Dense, KvCache, WeightStore};
use crate::backend::mlx::runtime::{ModelMemoryCacheGuard, clear_memory_cache, ensure_metal_device};
use crate::bundle::FAMILY_GROOVA_MUSIC;
use crate::image::qwen_image::tokenizer::Tokenizer;
use crate::music::{Music, MusicEngine, MusicProgress};
use crate::protocol::{ErrorBody, MusicOptions, MusicPlanning, codes};

/// 每个 patch 的随机数：起点噪声与历史噪声。测试把上游抽出的数放进来。
pub(super) trait Noise {
    /// `[1, 4, 64]` 与 `[1, 16, 64]`，f32 标准正态。
    fn patch(&mut self, index: usize) -> Result<(Array, Array)>;
}

struct SeededNoise {
    key: Array,
}

impl Noise for SeededNoise {
    fn patch(&mut self, _index: usize) -> Result<(Array, Array)> {
        let (next, key) = random::split(&self.key, 2)?;
        self.key = next;
        let values = random::normal::<f32>(&[1, PATCH_FRAMES + HISTORY_FRAMES, LATENT_DIM], None, None, &key)?;
        Ok((values.index((.., ..PATCH_FRAMES, ..)), values.index((.., PATCH_FRAMES.., ..))))
    }
}

/// 音频特征编码器：一个 patch（4 帧）→ 一个向量。
struct PatchEncoder {
    in_proj: Dense,
    special: Array,
    stack: Stack,
}

impl PatchEncoder {
    fn load(store: &mut WeightStore, config: &GroovaConfig) -> Result<Self> {
        let encoder = &config.encoder_config;
        Ok(Self {
            in_proj: Dense::load(store, "feat_encoder.in_proj")?,
            special: store.take("feat_encoder.special_token")?.reshape(&[1, 1, encoder.hidden_dim])?,
            stack: Stack::load(
                store,
                "feat_encoder.encoder",
                StackConfig {
                    layers: encoder.num_layers,
                    heads: encoder.num_heads,
                    kv_heads: encoder.num_heads,
                    head_dim: encoder.hidden_dim / encoder.num_heads,
                    rope_theta: Some(10_000.0),
                },
            )?,
        })
    }

    /// `[1, 4, 64]` → `[1, 1, hidden]`。
    fn forward(&self, patch: &Array) -> Result<Array> {
        let tokens = ops::concatenate_axis(&[&self.special, &self.in_proj.forward(patch)?], 1)?;
        Ok(self.stack.forward(&tokens, Attend::Full)?.index((.., ..1, ..)))
    }
}

/// 语言模型一侧的全部权重。
struct Model {
    embedding: Array,
    score_head: Array,
    base: Stack,
    residual: Stack,
    encoder: PatchEncoder,
    encoder_out: Dense,
    fsq_in: Dense,
    fsq_out: Dense,
    fsq_scale: f32,
    fusion: Dense,
    lm_to_flow: Dense,
    residual_to_flow: Dense,
    stop_proj: Dense,
    stop_head: Dense,
    flow: FlowHead,
    dtype: Dtype,
}

/// 两个语言模型走到当前 patch 的状态。
struct LmState {
    base: Vec<KvCache>,
    residual: Vec<KvCache>,
    /// 当前 patch 的条件：主语言模型与残差语言模型的隐状态，`[1, 1, hidden]`。
    lm_hidden: Array,
    residual_hidden: Array,
}

impl Model {
    fn load(file: &Path, config: &GroovaConfig, precision: Precision) -> Result<Self> {
        let mut store = load_weights(file, precision)?;
        let lm = &config.lm_config;
        let lm_stack = StackConfig {
            layers: lm.num_hidden_layers,
            heads: lm.num_attention_heads,
            kv_heads: lm.num_key_value_heads,
            head_dim: lm.hidden_size / lm.num_attention_heads,
            rope_theta: Some(lm.rope_theta),
        };
        let residual_stack = StackConfig {
            layers: config.residual_lm_num_layers,
            rope_theta: None,
            ..lm_stack
        };
        let store = &mut store;
        let model = Self {
            embedding: store.take("base_lm._model.embed_tokens.weight")?,
            score_head: store.take("abc_head.weight")?,
            base: Stack::load(store, "base_lm._model", lm_stack)?,
            residual: Stack::load(store, "residual_lm._model", residual_stack)?,
            encoder: PatchEncoder::load(store, config)?,
            encoder_out: Dense::load(store, "enc_to_lm_proj")?,
            fsq_in: Dense::load(store, "fsq_layer.in_proj")?,
            fsq_out: Dense::load(store, "fsq_layer.out_proj")?,
            fsq_scale: config.scalar_quantization_scale,
            fusion: Dense::load(store, "fusion_concat_proj")?,
            lm_to_flow: Dense::load(store, "lm_to_dit_proj")?,
            residual_to_flow: Dense::load(store, "res_to_dit_proj")?,
            stop_proj: Dense::load(store, "stop_proj")?,
            stop_head: Dense::load(store, "stop_head")?,
            flow: FlowHead::load(store, config, precision)?,
            dtype: precision.dtype(),
        };
        let left = store.remaining();
        ensure!(left.is_empty(), "unexpected GroovaMusic weights: {}", left.join(", "));
        Ok(model)
    }

    fn embed(&self, ids: &[u32]) -> Result<Array> {
        let ids = Array::from_slice(ids, &[1, ids.len() as i32]);
        Ok(take_axis(&self.embedding, &ids, 0)?)
    }

    /// 逐维舍入到 1/9 的格点（上游的标量量化层）。
    fn quantize(&self, hidden: &Array) -> Result<Array> {
        let scale = Array::from_f32(self.fsq_scale).as_dtype(self.dtype)?;
        let levels = ops::tanh(&self.fsq_in.forward(hidden)?)?.multiply(&scale)?.round(None)?;
        self.fsq_out.forward(&levels.divide(&scale)?)
    }

    fn prefill(&self, ids: &[u32]) -> Result<LmState> {
        let (mut base, mut residual) = (self.base.new_cache(), self.residual.new_cache());
        let hidden = self.base.step(&self.embed(ids)?, &mut base)?;
        let input = ops::concatenate_axis(&[&hidden, &ops::zeros_like(&hidden)?], -1)?;
        let residual_hidden = self.residual.step(&self.fusion.forward(&input)?, &mut residual)?;
        Ok(LmState {
            base,
            residual,
            lm_hidden: hidden.index((.., -1.., ..)),
            residual_hidden: residual_hidden.index((.., -1.., ..)),
        })
    }

    /// 喂回刚生成的 patch，走到下一个 patch。
    fn advance(&self, state: &mut LmState, patch: &Array) -> Result<()> {
        let embedded = self.encoder_out.forward(&self.encoder.forward(&patch.as_dtype(self.dtype)?)?)?;
        state.lm_hidden = self.quantize(&self.base.step(&embedded, &mut state.base)?)?;
        let input = ops::concatenate_axis(&[&state.lm_hidden, &embedded], -1)?;
        state.residual_hidden = self.residual.step(&self.fusion.forward(&input)?, &mut state.residual)?;
        Ok(())
    }

    /// 当前 patch 是不是最后一个（`[1, 1, 2]`，第二个大就是）。
    fn stop_logits(&self, state: &LmState) -> Result<Array> {
        self.stop_head
            .forward(&silu(self.stop_proj.forward(&state.lm_hidden)?)?)?
            .as_dtype(Dtype::Float32)
            .map_err(Into::into)
    }

    fn flow_condition(&self, state: &LmState) -> Result<Array> {
        Ok(ops::concatenate_axis(
            &[
                &self.lm_to_flow.forward(&state.lm_hidden)?,
                &self.residual_to_flow.forward(&state.residual_hidden)?,
            ],
            1,
        )?)
    }

    /// 逐个 patch 生成，返回 `[1, 帧, 64]`（f32）与是不是模型自己停下的。`on_patch` 在每个 patch 之后调用，回 `false` 就停下并返回
    /// `None`。
    fn latents(
        &self,
        ids: &[u32],
        max_patches: usize,
        min_patches: usize,
        schedule: &Schedule,
        noise: &mut dyn Noise,
        on_patch: &mut dyn FnMut(usize) -> bool,
    ) -> Result<Option<(Array, bool)>> {
        let mut state = self.prefill(ids)?;
        transforms::eval([&state.lm_hidden, &state.residual_hidden])?;
        let mut history = ops::zeros::<f32>(&[1, HISTORY_FRAMES, LATENT_DIM])?;
        let mut patches: Vec<Array> = Vec::new();
        let mut stopped = false;
        for index in 0..max_patches {
            let (start, history_noise) = noise.patch(index)?;
            let valid = valid_frames(index);
            let patch = self
                .flow
                .sample(schedule, &self.flow_condition(&state)?, &history, &valid, &start, &history_noise)?;
            let stop = self.stop_logits(&state)?;
            history = ops::concatenate_axis(&[&history.index((.., PATCH_FRAMES.., ..)), &patch], 1)?;
            // 下一个 patch 的语言模型一步也排进同一次计算；真停下时多算的这一步丢掉。
            self.advance(&mut state, &patch)?;
            transforms::eval([&patch, &history, &stop, &state.lm_hidden, &state.residual_hidden])?;
            patches.push(patch);
            if !on_patch(index + 1) {
                return Ok(None);
            }
            let stop = stop.reshape(&[2])?;
            let stop = stop.as_slice::<f32>();
            ensure!(stop.iter().all(|value| value.is_finite()), "GroovaMusic produced non-finite values");
            if index > min_patches && stop[1] > stop[0] {
                stopped = true;
                break;
            }
        }
        Ok(Some((ops::concatenate_axis(&patches, 1)?, stopped)))
    }

    /// 写一份 ABC 乐谱，返回它的 token（不含边界）。`uniform` 给出 `[0, 1)` 的随机数。`on_token` 回 `false` 就停下并返回 `None`。
    fn score(
        &self,
        ids: &[u32],
        limit: usize,
        end: u32,
        uniform: &mut dyn FnMut() -> f32,
        on_token: &mut dyn FnMut(usize) -> bool,
    ) -> Result<Option<Vec<u32>>> {
        let mut cache = self.base.new_cache();
        let mut hidden = self.base.step(&self.embed(ids)?, &mut cache)?.index((.., -1.., ..));
        let mut tokens: Vec<u32> = Vec::new();
        while tokens.len() < limit {
            let logits = ops::matmul(&hidden, self.score_head.t())?
                .as_dtype(Dtype::Float32)?
                .reshape(&[-1])?;
            logits.eval()?;
            let token = sample_score_token(logits.as_slice::<f32>(), end, !tokens.is_empty(), uniform())
                .context("GroovaMusic produced non-finite values")?;
            if token == end {
                break;
            }
            tokens.push(token);
            if !on_token(tokens.len()) {
                return Ok(None);
            }
            hidden = self.base.step(&self.embed(&[token])?, &mut cache)?;
        }
        Ok(Some(tokens))
    }
}

/// 历史里已经有内容的帧（靠后的 `4 · 已生成` 帧）：`[1, 16, 1]` 的布尔。
fn valid_frames(generated: usize) -> Array {
    let empty = (HISTORY_FRAMES - PATCH_FRAMES * generated.min(4) as i32).max(0);
    let values: Vec<bool> = (0..HISTORY_FRAMES).map(|frame| frame >= empty).collect();
    Array::from_slice(&values, &[1, HISTORY_FRAMES, 1])
}

/// 模型包里用到的文件。
pub struct GroovaFiles<'a> {
    pub config: &'a Path,
    pub weights: &'a Path,
    pub tokenizer: &'a Path,
    pub tokenizer_config: &'a Path,
    pub decoder: &'a Path,
}

/// 一次生成。
#[derive(Debug, Clone, PartialEq)]
pub struct Song {
    pub planning: Planning,
    pub steps: usize,
    pub seed: u64,
}

/// 生成的进度。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Progress {
    /// 写乐谱：已有多少个 token。
    Planning { tokens: usize },
    /// 出音频：已有多少个 patch。
    Generating { patches: usize },
    /// 解码波形：第几个窗、共几个。
    Decoding { done: usize, total: usize },
}

/// 生成的结果，波形在 `[-1, 1]`。
pub struct Generated {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub sample_rate: u32,
    pub patches: usize,
    pub score_tokens: usize,
    /// 模型自己停下的；假是到了上限。
    pub stopped: bool,
}

pub struct Groova {
    model: Model,
    decoder: Decoder,
    tokenizer: Tokenizer,
    special: SpecialTokens,
    _cache_guard: ModelMemoryCacheGuard,
}

impl Groova {
    pub fn load(files: &GroovaFiles<'_>) -> Result<Self> {
        Self::load_with(files, Precision::Bf16)
    }

    fn load_with(files: &GroovaFiles<'_>, precision: Precision) -> Result<Self> {
        ensure_metal_device()?;
        let read = |path: &Path, name: &str| std::fs::read_to_string(path).with_context(|| format!("reading {name}"));
        let config = GroovaConfig::parse(&read(files.config, "groova/config.json")?).context("parsing groova/config.json")?;
        let special = SpecialTokens::parse(&read(files.tokenizer_config, "groova/tokenizer_config.json")?)
            .context("parsing groova/tokenizer_config.json")?;
        let tokenizer = Tokenizer::load(files.tokenizer)?;
        let model = Model::load(files.weights, &config, precision)?;
        let decoder = Decoder::load(files.decoder)?;
        clear_memory_cache()?;
        Ok(Self {
            model,
            decoder,
            tokenizer,
            special,
            _cache_guard: ModelMemoryCacheGuard,
        })
    }

    /// 风格与歌词的前缀 token（含边界标记）。
    pub fn prompt(&self, style: &str, lyrics: &str) -> Vec<u32> {
        self.special.prompt(&self.tokenizer.encode(style), &self.tokenizer.encode(lyrics))
    }

    /// 生成一首。`budget` 由 [`super::budget`] 按 `prompt` 的长度算出。`progress` 回 `false` 就停下并返回 `None`。
    pub fn generate_song(
        &self,
        song: &Song,
        prompt: &[u32],
        budget: Budget,
        progress: &mut dyn FnMut(Progress) -> bool,
    ) -> Result<Option<Generated>> {
        let (score_key, noise_key) = random::split(&random::key(song.seed)?, 2)?;
        let mut ids = prompt.to_vec();
        let mut score_tokens = 0;
        if song.planning == Planning::Full {
            ids.push(self.special.score_start);
            // 一次抽足，随机数与生成到哪里无关。
            let uniforms = random::uniform::<_, f32>(0.0, 1.0, &[budget.score_tokens as i32], &score_key)?;
            uniforms.eval()?;
            let mut uniforms = uniforms.as_slice::<f32>().iter().copied();
            let score = self.model.score(
                &ids,
                budget.score_tokens,
                self.special.score_end,
                &mut || uniforms.next().unwrap_or(0.0),
                &mut |tokens| progress(Progress::Planning { tokens }),
            )?;
            let Some(score) = score else { return Ok(None) };
            score_tokens = score.len();
            ids.extend(score);
            ids.push(self.special.score_end);
        }
        ids.push(self.special.audio_start);
        let schedule = self.model.flow.schedule(song.steps, GUIDANCE)?;
        let latents = self.model.latents(
            &ids,
            budget.patches,
            MIN_PATCHES,
            &schedule,
            &mut SeededNoise { key: noise_key },
            &mut |patches| progress(Progress::Generating { patches }),
        )?;
        let Some((latents, stopped)) = latents else { return Ok(None) };
        latents.eval()?;
        clear_memory_cache()?;
        let audio = self
            .decoder
            .decode(&latents, &mut |done, total| progress(Progress::Decoding { done, total }))?;
        let Some((left, right)) = audio else { return Ok(None) };
        Ok(Some(Generated {
            left,
            right,
            sample_rate: SAMPLE_RATE,
            patches: (latents.dim(1) / PATCH_FRAMES) as usize,
            score_tokens,
            stopped,
        }))
    }
}

impl MusicEngine for Groova {
    fn family(&self) -> &'static str {
        FAMILY_GROOVA_MUSIC
    }

    fn check(&self, options: &MusicOptions) -> Result<(), ErrorBody> {
        self.request(options).map(|_| ())
    }

    fn generate(&mut self, options: &MusicOptions, progress: &mut dyn FnMut(MusicProgress) -> bool) -> Result<Option<Music>> {
        let (prompt, budget) = self.request(options)?;
        let song = Song {
            planning: planning(options),
            steps: options.steps.map_or(DEFAULT_STEPS, |steps| steps as usize),
            seed: options.seed,
        };
        let generated = self.generate_song(&song, &prompt, budget, &mut |step| {
            progress(match step {
                Progress::Planning { tokens } => MusicProgress::Planning { tokens },
                Progress::Generating { patches } => MusicProgress::Generating {
                    seconds: patches as f64 * f64::from(PATCH_FRAMES) / FRAME_RATE,
                },
                Progress::Decoding { .. } => MusicProgress::Decoding,
            })
        })?;
        Ok(generated.map(|song| Music {
            left: song.left,
            right: song.right,
            sample_rate: SAMPLE_RATE,
            score_tokens: song.score_tokens,
            truncated: !song.stopped,
        }))
    }
}

fn planning(options: &MusicOptions) -> Planning {
    match options.planning {
        MusicPlanning::Off => Planning::Off,
        MusicPlanning::Full => Planning::Full,
    }
}

impl Groova {
    /// 请求的前缀与预算；文本与要留给音频的长度放不进 [`MAX_TOKENS`] 是 `INPUT_TOO_LONG`。
    fn request(&self, options: &MusicOptions) -> Result<(Vec<u32>, Budget), ErrorBody> {
        let prompt = self.prompt(&options.style, &normalize_sections(&options.lyrics));
        let patches = patches_for(options.max_duration_sec);
        match budget(prompt.len(), patches, planning(options)) {
            Some(budget) => Ok((prompt, budget)),
            None => Err(ErrorBody::new(
                codes::INPUT_TOO_LONG,
                "the style, the lyrics and the requested duration do not fit together",
            )
            .with_details(json!({
                "textTokens": prompt.len(),
                "audioTokens": patches,
                "limit": MAX_TOKENS,
            }))),
        }
    }
}

#[cfg(test)]
#[path = "parity_tests.rs"]
mod parity_tests;
