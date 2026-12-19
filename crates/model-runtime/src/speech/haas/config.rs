//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/model.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 模型文件的超参数（`haas.*` 元数据），按上游 `haas-gguf` 的 `read_hparams` 逐项读与核对：这里实现不了的设置（流式的
//! 受限注意力、编码器内的时间压缩、非 `dw_striding` 的下采样……）在加载时拒绝，而不是算错。

use anyhow::{Result, bail, ensure};

use super::gguf::GgufFile;

/// 维度与计数的上限（与上游一致，远大于任何真实模型）。
const MAX_DIM: i64 = 1 << 16;
const MAX_LARGE: i64 = 1 << 20;
const MAX_LAYERS: i64 = 256;
const MAX_DURATION: i64 = 1 << 10;
const MAX_CHANNELS: usize = 1 << 12;

#[derive(Debug, Clone, PartialEq)]
pub struct HaasConfig {
    pub name: String,
    // 前端
    pub sample_rate: usize,
    pub n_fft: usize,
    pub win_length: usize,
    pub hop_length: usize,
    pub n_mels: usize,
    pub preemph: f32,
    pub mag_power: f32,
    pub log_guard: f32,
    pub log_guard_clamp: bool,
    pub normalize_eps: f32,
    // 编码器
    pub n_layers: usize,
    pub d_model: usize,
    pub n_heads: usize,
    pub ff_dim: usize,
    pub conv_kernel: usize,
    pub xscaling: bool,
    pub layer_norm_eps: f32,
    pub pos_emb_base: f32,
    /// 下采样的级数（`subsampling_factor` = 2^级数）。
    pub sub_stages: usize,
    /// 下采样卷积的通道数（每级相同，取第一层卷积的输出通道）。
    pub sub_channels: usize,
    // 预测网络（KDA）
    pub pred_hidden: usize,
    pub pred_layers: usize,
    pub kda_heads: usize,
    pub kda_head_dim: usize,
    pub kda_head_v_dim: usize,
    pub kda_conv: usize,
    pub pred_final_norm: bool,
    pub pred_norm_eps: f32,
    pub qk_l2norm_eps: f32,
    // 联合网络与解码
    pub joint_hidden: usize,
    pub vocab_size: usize,
    pub blank_id: usize,
    pub durations: Vec<usize>,
    /// 同一帧上最多发出的标签数；0 表示模型不设上限。
    pub max_symbols: usize,
    /// 输出风格：默认的一个（没有学习向量）与其余带学习向量的；没有风格的模型是空。
    pub default_mode: Option<String>,
    pub mode_tags: Vec<String>,
}

impl HaasConfig {
    pub fn read(file: &GgufFile) -> Result<Self> {
        ensure!(
            file.str("general.architecture")? == "haas",
            "not a Haas GGUF file (general.architecture)"
        );
        let name = file.optional_str("general.name")?.unwrap_or_default().to_owned();

        let p = "haas.preprocessor.";
        let n_fft = file.positive(&format!("{p}n_fft"), MAX_DIM)?;
        let win_length = file.positive(&format!("{p}win_length"), MAX_DIM)?;
        ensure!(n_fft >= 4 && n_fft.is_power_of_two(), "n_fft must be a power of two >= 4");
        ensure!(win_length <= n_fft, "win_length must not exceed n_fft");
        ensure!(
            file.str(&format!("{p}normalize"))? == "per_feature" && file.bool(&format!("{p}log"))? && file.bool(&format!("{p}center"))?,
            "unsupported preprocessor settings"
        );
        let log_guard_clamp = match file.str(&format!("{p}log_zero_guard_type"))? {
            "add" => false,
            "clamp" => true,
            other => bail!("unsupported log_zero_guard_type {other}"),
        };
        let sample_rate = file.positive("haas.sample_rate", MAX_LARGE)?;
        let n_mels = file.positive(&format!("{p}n_mels"), MAX_DIM)?;

        let e = "haas.encoder.";
        let d_model = file.positive(&format!("{e}d_model"), MAX_DIM)?;
        let n_heads = file.positive(&format!("{e}n_heads"), MAX_DIM)?;
        ensure!(
            d_model % n_heads == 0 && d_model % 2 == 0,
            "d_model must be even and a multiple of n_heads"
        );
        let ff_dim = d_model * file.positive(&format!("{e}ff_expansion_factor"), MAX_DIM)?;
        let conv_kernel = file.positive(&format!("{e}conv_kernel_size"), MAX_DIM)?;
        ensure!(conv_kernel % 2 == 1 && conv_kernel < 64, "conv_kernel_size must be odd and < 64");
        let factor = file.positive(&format!("{e}subsampling_factor"), MAX_DIM)?;
        ensure!(factor.is_power_of_two(), "subsampling_factor must be a power of two");
        ensure!(file.int(&format!("{e}feat_in"))? == n_mels as i64, "encoder feat_in != n_mels");
        ensure!(
            file.str(&format!("{e}subsampling"))? == "dw_striding"
                && !file.optional_bool(&format!("{e}causal_downsampling"))?.unwrap_or(false),
            "only non-causal dw_striding subsampling is supported"
        );
        ensure!(
            file.str(&format!("{e}self_attention_model"))? == "rel_pos" && file.bool(&format!("{e}untie_biases"))?,
            "only rel_pos attention with per-layer position biases is supported"
        );
        if file.value(&format!("{e}att_context_size")).is_some() {
            ensure!(
                file.ints(&format!("{e}att_context_size"))? == [-1, -1],
                "limited attention context (streaming) is not supported"
            );
        }
        if file.value(&format!("{e}conv_context_size")).is_some() {
            let half = ((conv_kernel - 1) / 2) as i64;
            ensure!(
                file.ints(&format!("{e}conv_context_size"))? == [half, half],
                "only symmetric convolution context is supported"
            );
        }
        ensure!(
            file.str(&format!("{e}conv_norm_type"))? == "batch_norm" && file.bool(&format!("{e}batch_norm_folded"))?,
            "expected a batch-norm convolution module folded at conversion"
        );
        ensure!(
            file.optional_str(&format!("{e}reduction"))?.unwrap_or_default().is_empty(),
            "time reduction inside the encoder is not supported"
        );

        let d = "haas.prednet.";
        let kda_head_dim = file.positive(&format!("{d}kda_head_dim"), MAX_DIM)?;
        // int(head_dim * expand_v)，与 flash-linear-attention 一样截断。
        let head_v = kda_head_dim as f64 * file.float(&format!("{d}kda_expand_v"))?;
        ensure!(
            (1.0..=MAX_DIM as f64).contains(&head_v),
            "kda_head_dim * kda_expand_v is out of range"
        );
        ensure!(file.bool(&format!("{d}blank_as_pad"))?, "expected blank_as_pad");

        ensure!(file.str("haas.joint.activation")? == "relu", "only a relu joint is supported");
        let vocab_size = file.positive("haas.vocab_size", MAX_LARGE)?;
        ensure!(
            file.int("haas.blank_id")? == vocab_size as i64,
            "haas.blank_id must equal haas.vocab_size"
        );
        let durations = file.ints("haas.decoding.durations")?;
        ensure!(
            !durations.is_empty() && durations.len() as i64 <= MAX_DIM,
            "haas.decoding.durations must not be empty"
        );
        ensure!(
            durations.iter().all(|duration| (0..=MAX_DURATION).contains(duration)),
            "a TDT duration is out of range"
        );
        let max_symbols = file.int("haas.decoding.max_symbols")?.clamp(0, i64::from(i32::MAX)) as usize;
        let sub_stages = factor.trailing_zeros() as usize;
        let sub_channels = match sub_stages {
            0 => 1,
            _ => {
                let conv = file.tensor("encoder.pre_encode.conv.0.weight")?;
                let channels = conv.dims.get(3).copied().unwrap_or(0);
                ensure!(
                    (1..=MAX_CHANNELS).contains(&channels),
                    "encoder.pre_encode.conv.0.weight has {channels} channels"
                );
                channels
            }
        };

        let default_mode = file
            .optional_str("haas.modes.default")?
            .filter(|mode| !mode.is_empty())
            .map(str::to_owned);
        let mode_tags = match default_mode {
            Some(_) => file.strs("haas.modes.tags")?,
            None => Vec::new(),
        };

        Ok(Self {
            name,
            sample_rate,
            n_fft,
            win_length,
            hop_length: file.positive(&format!("{p}hop_length"), MAX_DIM)?,
            n_mels,
            preemph: file.float(&format!("{p}preemph"))? as f32,
            mag_power: file.float(&format!("{p}mag_power"))? as f32,
            log_guard: file.float(&format!("{p}log_zero_guard_value"))? as f32,
            log_guard_clamp,
            normalize_eps: file.float(&format!("{p}normalize_eps"))? as f32,
            n_layers: file.positive(&format!("{e}n_layers"), MAX_LAYERS)?,
            d_model,
            n_heads,
            ff_dim,
            conv_kernel,
            xscaling: file.optional_bool(&format!("{e}xscaling"))?.unwrap_or(true),
            layer_norm_eps: file.float(&format!("{e}layer_norm_eps"))? as f32,
            pos_emb_base: file.float(&format!("{e}pos_emb_base"))? as f32,
            sub_stages,
            sub_channels,
            pred_hidden: file.positive(&format!("{d}pred_hidden"), MAX_DIM)?,
            pred_layers: file.positive(&format!("{d}pred_rnn_layers"), MAX_DIM)?,
            kda_heads: file.positive(&format!("{d}kda_num_heads"), MAX_DIM)?,
            kda_head_dim,
            kda_head_v_dim: head_v as usize,
            kda_conv: file.positive(&format!("{d}kda_conv_size"), MAX_DIM)?,
            pred_final_norm: file.bool(&format!("{d}kda_final_norm"))?,
            pred_norm_eps: file.float(&format!("{d}norm_eps"))? as f32,
            qk_l2norm_eps: file.float(&format!("{d}qk_l2norm_eps"))? as f32,
            joint_hidden: file.positive("haas.joint.joint_hidden", MAX_DIM)?,
            vocab_size,
            blank_id: vocab_size,
            durations: durations.into_iter().map(|duration| duration as usize).collect(),
            max_symbols,
            default_mode,
            mode_tags,
        })
    }

    /// 一个编码器帧的秒数：mel 的帧移 × 下采样倍数（Haas 是 10 ms × 8 = 80 ms）。
    pub fn frame_seconds(&self) -> f64 {
        (self.hop_length << self.sub_stages) as f64 / self.sample_rate as f64
    }

    /// `n` 个 mel 帧经过下采样之后的编码器帧数（每级 3×3、步长 2、补 1 的卷积）。
    pub fn encoder_frames(&self, mel_frames: usize) -> usize {
        (0..self.sub_stages).fold(mel_frames, |frames, _| (frames.saturating_sub(1)) / 2 + 1)
    }
}
