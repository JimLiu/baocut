//! Stem Fission 的音频编码器：对数梅尔谱的图块上的 transformer，每一层的输出都拿来引导分离网络。
//!
//! 移植自 stem-fission（MIT License，Copyright (c) Meta Platforms, Inc. and affiliates）的 `stem_fission/{encoder,rotary}.py`；
//! 编码器的权重源自 PupuM2D（https://github.com/sizigi/PupuM2D ，MIT License）。
//! 修改：以 Rust 与 MLX 重写，梅尔谱在 CPU 上算；只接两声道取平均的一种（去混响版本取较响的声道，没有接）。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

use anyhow::{Context, Result};
use mlx_rs::{Array, Dtype, fast, nn, ops};
use realfft::RealFftPlanner;

use super::resample::{ENCODER_INPUT, resample};
use super::weights::{Conv2d, LayerNorm, Linear, Weights};
use super::{EncoderConfig, HOP, SAMPLE_RATE};
use crate::separate::stft::Spectrogram;
use crate::speech::mel::make_slaney_filterbank;

const ENCODER_RATE: u32 = 24_000;
const N_FFT: usize = 1024;
const MEL_HOP: usize = 240;
const MELS: usize = 128;
const MEL_MEAN: f32 = -4.089_995;
const MEL_STD: f32 = 2.024_227_7;
/// 一个图块 4 帧 × 16 个梅尔频带；一步（4 帧）有 8 个图块。
const PATCH: (i32, i32) = (4, 16);
const PATCHES: i32 = MELS as i32 / PATCH.1;
const STEP: usize = PATCH.0 as usize * MEL_HOP;
const HEADS: i32 = 16;
const POOLED: i32 = 128;
/// 每层每帧的特征宽度。
pub const FEATURE_DIM: i32 = PATCHES * POOLED;

struct Block {
    attention_norm: LayerNorm,
    qkv: Linear,
    attention_out: Linear,
    feed_forward_norm: LayerNorm,
    feed_forward_in: Linear,
    feed_forward_out: Linear,
}

impl Block {
    fn load(weights: &Weights, prefix: &str, dim: i32) -> Result<Self> {
        let name = |part: &str| format!("{prefix}.{part}");
        Ok(Self {
            attention_norm: weights.layer_norm(&name("attention_norm"), dim)?,
            qkv: weights.linear(&name("qkv"), dim, 3 * dim, true)?,
            attention_out: weights.linear(&name("attention_out"), dim, dim, true)?,
            feed_forward_norm: weights.layer_norm(&name("feed_forward_norm"), dim)?,
            feed_forward_in: weights.linear(&name("feed_forward_in"), dim, 8 * dim, true)?,
            feed_forward_out: weights.linear(&name("feed_forward_out"), 4 * dim, dim, true)?,
        })
    }

    /// `[1, 图块, dim]`。
    fn forward(&self, x: &Array, rotary: &Rotary) -> Result<Array> {
        let (tokens, dim) = (x.dim(1), x.dim(2));
        let head_dim = dim / HEADS;
        let qkv = self
            .qkv
            .forward(&self.attention_norm.forward(x)?)?
            .reshape(&[tokens, 3, HEADS, head_dim])?
            .transpose_axes(&[1, 2, 0, 3])?;
        let parts = qkv.split(3, 0)?;
        let (q, k) = (rotary.apply(&parts[0])?, rotary.apply(&parts[1])?);
        let attended = fast::scaled_dot_product_attention(&q, &k, &parts[2], (head_dim as f32).sqrt().recip(), None, None)?;
        let merged = attended.transpose_axes(&[0, 2, 1, 3])?.reshape(&[1, tokens, dim])?;
        let x = x.add(&self.attention_out.forward(&merged)?)?;

        let halves = self.feed_forward_in.forward(&self.feed_forward_norm.forward(&x)?)?.split(2, -1)?;
        let gated = nn::silu(&halves[0])?.multiply(&halves[1])?;
        Ok(x.add(&self.feed_forward_out.forward(&gated)?)?)
    }
}

/// 图块网格（步 × 频带）上的旋转位置编码：每个头的一半管时间，一半管频率。
struct Rotary {
    cos: Array,
    sin: Array,
}

impl Rotary {
    fn new(steps: usize, head_dim: i32) -> Self {
        let count = head_dim as usize / 4;
        let frequencies: Vec<f64> = (0..count)
            .map(|i| std::f64::consts::PI * 2_f64.powf(112_f64.log2() * i as f64 / (count - 1) as f64))
            .collect();
        // `torch.linspace(-1, 1, n)`；只有一步时是 -1。
        let grid = |index: usize, length: usize| -1.0 + 2.0 * index as f64 / (length.max(2) - 1) as f64;
        let mut angles = Vec::with_capacity(steps * PATCHES as usize * 2 * count);
        for step in 0..steps {
            for patch in 0..PATCHES as usize {
                angles.extend(frequencies.iter().map(|f| f * grid(step, steps)));
                angles.extend(frequencies.iter().map(|f| f * grid(patch, PATCHES as usize)));
            }
        }
        let shape = [steps as i32 * PATCHES, head_dim / 2];
        let table = |f: fn(f64) -> f64| Array::from_slice(&angles.iter().map(|&a| f(a) as f32).collect::<Vec<_>>(), &shape);
        Self {
            cos: table(f64::cos),
            sin: table(f64::sin),
        }
    }

    /// 相邻两个通道一对，按角度旋转（f32 下算，再转回原来的精度）。
    fn apply(&self, x: &Array) -> Result<Array> {
        let shape = x.shape().to_vec();
        let pairs = x
            .as_dtype(Dtype::Float32)?
            .reshape(&[shape[0], shape[1], shape[2], shape[3] / 2, 2])?
            .split(2, -1)?;
        let (a, b) = (pairs[0].squeeze_axes(&[-1])?, pairs[1].squeeze_axes(&[-1])?);
        let real = a.multiply(&self.cos)?.subtract(&b.multiply(&self.sin)?)?;
        let imaginary = a.multiply(&self.sin)?.add(&b.multiply(&self.cos)?)?;
        Ok(ops::stack_axis(&[real, imaginary], -1)?.reshape(&shape)?.as_dtype(x.dtype())?)
    }
}

pub struct AudioEncoder {
    dim: i32,
    dtype: Dtype,
    patch_embedding: Conv2d,
    patch_norm: LayerNorm,
    blocks: Vec<Block>,
    norm: LayerNorm,
    filters: Vec<f32>,
}

impl AudioEncoder {
    pub fn load(weights: Weights, config: EncoderConfig, dtype: Dtype) -> Result<Self> {
        let dim = config.dim;
        let encoder = Self {
            dim,
            dtype,
            patch_embedding: weights.conv2d("patch_embedding", 1, dim, PATCH, PATCH, 0)?,
            patch_norm: weights.layer_norm("patch_norm", dim)?,
            blocks: (0..config.depth)
                .map(|index| Block::load(&weights, &format!("blocks.{index}"), dim))
                .collect::<Result<_>>()?,
            norm: weights.layer_norm("norm", dim)?,
            filters: make_slaney_filterbank(ENCODER_RATE as usize, N_FFT, MELS),
        };
        weights.finish()?;
        Ok(encoder)
    }

    /// 一段立体声（分离网络的采样率）→ `[帧, 层, FEATURE_DIM]`，每个起点落在这段声音里的频谱帧一行。
    pub fn forward(&self, left: &[f32], right: &[f32]) -> Result<Array> {
        let frames = left.len().div_ceil(HOP);
        let mono: Vec<f32> = left.iter().zip(right).map(|(l, r)| (l + r) * 0.5).collect();
        let mut mono = resample(&mono, SAMPLE_RATE, ENCODER_RATE, ENCODER_INPUT);
        mono.resize(mono.len().max(STEP), 0.0);
        let mel = log_mel(&mono, &self.filters)?;
        let features = interpolate(&self.encode(&mel)?, frames)?;
        Ok(fast::layer_norm(&features, None, None, 1e-5)?)
    }

    /// `[梅尔帧, MELS]` → `[步, 层, FEATURE_DIM]`。
    pub(super) fn encode(&self, mel: &[f32]) -> Result<Array> {
        let mel = Array::from_slice(mel, &[1, (mel.len() / MELS) as i32, MELS as i32, 1]).as_dtype(self.dtype)?;
        let patches = self.patch_embedding.forward(&mel)?;
        let steps = patches.dim(1);
        let rotary = Rotary::new(steps as usize, self.dim / HEADS);
        let pool = |x: &Array| -> Result<Array> {
            let pooled = x.reshape(&[steps * PATCHES, POOLED, self.dim / POOLED])?.mean_axes(&[-1], false)?;
            Ok(pooled.reshape(&[steps, FEATURE_DIM])?)
        };
        let mut x = self.patch_norm.forward(&patches.reshape(&[1, steps * PATCHES, self.dim])?)?;
        let mut features = vec![pool(&x)?];
        for (index, block) in self.blocks.iter().enumerate() {
            x = block.forward(&x, &rotary)?;
            let last = index + 1 == self.blocks.len();
            features.push(pool(&if last { self.norm.forward(&x)? } else { x.clone() })?);
            // 逐层提交：整个编码器一次提交会让慢一些的 GPU 上单个命令跑太久。
            mlx_rs::transforms::async_eval([&x])?;
        }
        Ok(ops::stack_axis(&features, 1)?)
    }
}

/// 24 kHz 单声道 → 归一化的对数梅尔谱 `[帧 × MELS]`（不居中，两端各补一点镜像）。
pub(super) fn log_mel(audio: &[f32], filters: &[f32]) -> Result<Vec<f32>> {
    let padding = (N_FFT - MEL_HOP) / 2;
    let audio = Spectrogram::reflect_pad(audio, padding, padding)?;
    let frames = (audio.len() - N_FFT) / MEL_HOP + 1;
    let window: Vec<f32> = (0..N_FFT)
        .map(|i| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / N_FFT as f64).cos()) as f32)
        .collect();
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(N_FFT);
    let (mut input, mut spectrum) = (fft.make_input_vec(), fft.make_output_vec());
    let mut mel = vec![0.0_f32; frames * MELS];
    for (frame, row) in mel.chunks_exact_mut(MELS).enumerate() {
        let samples = audio.get(frame * MEL_HOP..).context("mel frame out of range")?;
        for ((value, sample), weight) in input.iter_mut().zip(samples).zip(&window) {
            *value = sample * weight;
        }
        fft.process(&mut input, &mut spectrum)
            .map_err(|error| anyhow::anyhow!("mel FFT failed: {error}"))?;
        for (bin, weights) in spectrum.iter().zip(filters.chunks_exact(MELS)) {
            let magnitude = (bin.norm_sqr() + 1e-9).sqrt();
            for (value, weight) in row.iter_mut().zip(weights) {
                *value += magnitude * weight;
            }
        }
        for value in row {
            *value = (value.max(1e-5).ln() - MEL_MEAN) / MEL_STD;
        }
    }
    Ok(mel)
}

/// 编码器的步（40 毫秒）→ 分离网络的帧（10 毫秒），线性插值。
fn interpolate(features: &Array, frames: usize) -> Result<Array> {
    let last = features.dim(0) - 1;
    let (mut left, mut right, mut weight) = (Vec::new(), Vec::new(), Vec::new());
    for frame in 0..frames {
        let seconds = frame as f64 * HOP as f64 / f64::from(SAMPLE_RATE);
        let position = (seconds * f64::from(ENCODER_RATE) - (STEP - 1) as f64 / 2.0) / STEP as f64;
        let position = position.clamp(0.0, f64::from(last));
        let index = position as i32;
        left.push(index);
        right.push((index + 1).min(last));
        weight.push((position - f64::from(index)) as f32);
    }
    let count = frames as i32;
    let pick = |index: &[i32]| features.take_axis(Array::from_slice(index, &[count]), 0);
    let weight = Array::from_slice(&weight, &[count, 1, 1]).as_dtype(features.dtype())?;
    let (left, right) = (pick(&left)?, pick(&right)?);
    Ok(left.add(&right.subtract(&left)?.multiply(&weight)?)?)
}
