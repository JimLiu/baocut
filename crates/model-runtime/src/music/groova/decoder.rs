//! 声学 latent（25 Hz × 64 维）→ 48 kHz 立体声：BigVGAN 的解码器（转置卷积上采样 + 三种核宽的残差块取平均，激活是抗混叠的
//! SnakeBeta）。权重按上游的做法先舍入到 bf16，再用 f32 算。长的 latent 分窗解码，相邻窗各带一段上下文，裁掉后相接。
//!
//! 抗混叠激活 = 2 倍上采样 → SnakeBeta → 2 倍下采样，两次都是 12 抽头的低通。这里写成多相形式：上采样后的相邻两个样本当成
//! 两个通道，长度不变，两次滤波都是每个通道各自的 7 抽头卷积，不用真的把序列拉长再交错。
//!
//! 移植自 GroovaMusic（Copyright 2026 Ant Group，GroovaMusic Academic Research License，仅限非商业学术研究）的
//! `groova/codec/{decoder,bigvgan,resample,activations}.py`；其中 BigVGAN（Copyright (c) 2024 NVIDIA CORPORATION，MIT）、
//! HiFi-GAN（MIT）、alias-free-torch（Apache-2.0）、julius（MIT）与 snake（MIT）的部分保留各自的声明。
//! 修改：以 Rust 与 MLX 重写；抗混叠滤波改成多相形式，长音频分窗解码。许可全文见 `crates/model-runtime/licenses/groovamusic.txt`。

use anyhow::{Result, bail, ensure};
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, Dtype, ops, transforms};
use std::path::Path;

use super::LATENT_DIM;
use crate::backend::mlx::qwen3::WeightStore;
use crate::backend::mlx::runtime::load_safetensors_filtered_deferred;

/// 每个 latent 帧的样本数。
pub const HOP: i32 = 1920;
const UPSAMPLE: [(i32, i32); 7] = [(5, 9), (4, 8), (4, 8), (3, 5), (2, 4), (2, 4), (2, 4)];
const BLOCK_KERNELS: [i32; 3] = [3, 7, 11];
const DILATIONS: [i32; 3] = [1, 3, 5];
const FILTER_TAPS: usize = 12;
/// 多相形式的滤波核宽与每侧的边。
const PHASE_TAPS: i32 = 7;
const PHASE_PAD: i32 = PHASE_TAPS / 2;
/// 一次解码的最多帧数（8 秒）与分窗时每侧的上下文。实测改动一帧只影响两侧各 25 帧以内的波形，上下文比它长，所以分不分窗输出一样。
/// 上游一次解 30 秒，整个任务的内存峰值就出在那里（12.2 GB）；改短之后 16 GB 的 Mac 也放得下，代价是解码多算约一半。
const WINDOW: i32 = 200;
const OVERLAP: i32 = 32;

/// `length` 帧的 latent 按 `window` 帧分成的窗：`(窗起, 窗止, 要留的起, 要留的止)`。
fn windows(length: i32, window: i32) -> Vec<(i32, i32, i32, i32)> {
    if length <= window {
        return vec![(0, length, 0, length)];
    }
    let stride = window - 2 * OVERLAP;
    (0..length)
        .step_by(stride as usize)
        .map(|start| {
            let end = (start + stride).min(length);
            // 最后一窗往前取满：很短的输入 MLX 会换一种算法，数值与长窗差一点。
            let to = (end + OVERLAP).min(length);
            ((start - OVERLAP).min(to - window).max(0), to, start, end)
        })
        .collect()
}

/// 权重归一化的卷积权重：`g · v / ‖v‖`，范数按第 0 维分别取。
fn normalized(store: &mut WeightStore, prefix: &str) -> Result<Array> {
    let g = store.take(&format!("{prefix}.parametrizations.weight.original0"))?;
    let v = store.take(&format!("{prefix}.parametrizations.weight.original1"))?;
    let norm = v.square()?.sum_axes(&[1, 2], true)?.sqrt()?;
    Ok(v.multiply(&g.divide(&norm)?)?)
}

struct Conv {
    /// `[出, 核宽, 入]`。
    weight: Array,
    bias: Option<Array>,
    dilation: i32,
}

impl Conv {
    fn load(store: &mut WeightStore, prefix: &str, dilation: i32) -> Result<Self> {
        Ok(Self {
            weight: normalized(store, prefix)?.transpose_axes(&[0, 2, 1])?,
            bias: store.take_optional(&format!("{prefix}.bias")),
            dilation,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let padding = (self.weight.dim(1) - 1) * self.dilation / 2;
        let y = ops::conv1d(x, &self.weight, 1, padding, self.dilation, 1)?;
        Ok(match &self.bias {
            Some(bias) => y.add(bias)?,
            None => y,
        })
    }
}

struct Upsample {
    weight: Array,
    bias: Array,
    rate: i32,
}

impl Upsample {
    fn load(store: &mut WeightStore, prefix: &str, rate: i32) -> Result<Self> {
        Ok(Self {
            // PyTorch 的 `[入, 出, 核宽]` → MLX 的 `[出, 核宽, 入]`。
            weight: normalized(store, prefix)?.transpose_axes(&[1, 2, 0])?,
            bias: store.take(&format!("{prefix}.bias"))?,
            rate,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let padding = (self.weight.dim(1) - self.rate) / 2;
        Ok(ops::conv_transpose1d(x, &self.weight, self.rate, padding, 1, 0, 1)?.add(&self.bias)?)
    }
}

struct Activation {
    /// `[通道, 1, 1]`。
    alpha: Array,
    inverse_beta: Array,
    /// `[2, 7, 1]` 与 `[1, 7, 2]`。
    up: Array,
    down: Array,
}

impl Activation {
    fn load(store: &mut WeightStore, prefix: &str) -> Result<Self> {
        let taps = |store: &mut WeightStore, name: &str| -> Result<Vec<f32>> {
            let filter = store.take(&format!("{prefix}.{name}"))?.reshape(&[-1])?;
            filter.eval()?;
            let filter = filter.as_slice::<f32>().to_vec();
            ensure!(filter.len() == FILTER_TAPS, "{prefix}.{name} has {} taps", filter.len());
            Ok(filter)
        };
        let up = taps(store, "upsample.filter")?;
        let down = taps(store, "downsample.lowpass.filter")?;
        let alpha = store.take(&format!("{prefix}.act.alpha"))?.exp()?;
        let beta = store.take(&format!("{prefix}.act.beta"))?.exp()?;
        let channels = alpha.dim(0);
        Ok(Self {
            alpha: alpha.reshape(&[channels, 1, 1])?,
            inverse_beta: beta.add(&Array::from_f32(1e-9))?.reciprocal()?.reshape(&[channels, 1, 1])?,
            up: up_kernel(&up),
            down: down_kernel(&down),
        })
    }

    /// `x` 是 `[1, L, C]`。
    fn forward(&self, x: &Array) -> Result<Array> {
        // 每个通道各自滤波：通道当 batch。
        let x = x.transpose_axes(&[2, 1, 0])?;
        let last = x.dim(1) - 1;
        let edge = |frame: Array, width: i32| ops::broadcast_to(&frame, &[x.dim(0), PHASE_PAD, width]);
        let padded = ops::concatenate_axis(&[&edge(x.index((.., ..1, ..)), 1)?, &x, &edge(x.index((.., last.., ..)), 1)?], 1)?;
        let x = ops::conv1d(&padded, &self.up, 1, 0, 1, 1)?;
        let wave = x.multiply(&self.alpha)?.sin()?.square()?;
        let x = x.add(&wave.multiply(&self.inverse_beta)?)?;
        // 边按样本重复：左边是第一帧的前一个样本，右边是最后一帧的后一个样本。
        let first = edge(x.index((.., ..1, ..1)), 2)?;
        let end = edge(x.index((.., last.., 1..)), 2)?;
        let padded = ops::concatenate_axis(&[&first, &x, &end], 1)?;
        Ok(ops::conv1d(&padded, &self.down, 1, 0, 1, 1)?.transpose_axes(&[2, 1, 0])?)
    }
}

/// 2 倍上采样的多相核 `[2, 7, 1]`：第 0 个通道是偶数样本（用到 `x[n-3..=n+2]`），第 1 个是奇数样本（`x[n-2..=n+3]`）。
fn up_kernel(h: &[f32]) -> Array {
    let mut values = [0.0; 14];
    for tap in 0..6 {
        values[tap] = 2.0 * h[11 - 2 * tap];
        values[7 + tap + 1] = 2.0 * h[10 - 2 * tap];
    }
    Array::from_slice(&values, &[2, PHASE_TAPS, 1])
}

/// 2 倍下采样的多相核 `[1, 7, 2]`。
fn down_kernel(h: &[f32]) -> Array {
    let mut values = [0.0; 14];
    for tap in 0..6 {
        values[2 * (tap + 1)] = h[2 * tap + 1];
        values[2 * tap + 1] = h[2 * tap];
    }
    Array::from_slice(&values, &[1, PHASE_TAPS, 2])
}

/// 一个残差块：三组「激活 → 空洞卷积 → 激活 → 卷积」加残差。
struct Block {
    rounds: Vec<(Activation, Conv, Activation, Conv)>,
}

impl Block {
    fn load(store: &mut WeightStore, prefix: &str) -> Result<Self> {
        let rounds = DILATIONS
            .iter()
            .enumerate()
            .map(|(index, dilation)| {
                Ok((
                    Activation::load(store, &format!("{prefix}.activations.{}", 2 * index))?,
                    Conv::load(store, &format!("{prefix}.convs1.{index}"), *dilation)?,
                    Activation::load(store, &format!("{prefix}.activations.{}", 2 * index + 1))?,
                    Conv::load(store, &format!("{prefix}.convs2.{index}"), 1)?,
                ))
            })
            .collect::<Result<Vec<_>>>()?;
        Ok(Self { rounds })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let mut x = x.clone();
        for (act1, conv1, act2, conv2) in &self.rounds {
            let y = conv2.forward(&act2.forward(&conv1.forward(&act1.forward(&x)?)?)?)?;
            x = x.add(&y)?;
        }
        Ok(x)
    }
}

pub struct Decoder {
    pre: Conv,
    stages: Vec<(Upsample, Vec<Block>)>,
    activation: Activation,
    post: Conv,
}

impl Decoder {
    pub fn load(file: &Path) -> Result<Self> {
        let mut raw = load_safetensors_filtered_deferred(&[file], |key| key.starts_with("decoder."))?;
        for value in raw.values_mut() {
            *value = value.as_dtype(Dtype::Bfloat16)?.as_dtype(Dtype::Float32)?;
        }
        transforms::eval(raw.values())?;
        let mut store = WeightStore::from_arrays(raw)?;
        let pre = Conv::load(&mut store, "decoder.conv_pre", 1)?;
        ensure!(pre.weight.dim(2) == LATENT_DIM, "unexpected latent width in the audio decoder");
        let stages = UPSAMPLE
            .iter()
            .enumerate()
            .map(|(stage, (rate, _))| {
                let up = Upsample::load(&mut store, &format!("decoder.ups.{stage}.0"), *rate)?;
                let blocks = (0..BLOCK_KERNELS.len())
                    .map(|kernel| Block::load(&mut store, &format!("decoder.resblocks.{}", stage * BLOCK_KERNELS.len() + kernel)))
                    .collect::<Result<Vec<_>>>()?;
                Ok((up, blocks))
            })
            .collect::<Result<Vec<_>>>()?;
        let decoder = Self {
            pre,
            stages,
            activation: Activation::load(&mut store, "decoder.activation_post")?,
            post: Conv::load(&mut store, "decoder.conv_post", 1)?,
        };
        if let Some(extra) = store.remaining().first() {
            bail!("unexpected audio decoder weight: {extra}");
        }
        Ok(decoder)
    }

    /// `[1, 帧, 64]` 的 latent → `[帧 · 1920, 2]` 的波形，`[-1, 1]`。逐级求值：同时只留相邻两级的特征图。
    fn synthesize(&self, latents: &Array) -> Result<Array> {
        let mut x = self.pre.forward(latents)?;
        for (up, blocks) in &self.stages {
            x = up.forward(&x)?;
            let mut sum: Option<Array> = None;
            for block in blocks {
                let y = block.forward(&x)?;
                let next = match sum {
                    Some(sum) => sum.add(&y)?,
                    None => y,
                };
                next.eval()?;
                sum = Some(next);
            }
            x = sum.expect("three blocks").divide(&Array::from_f32(blocks.len() as f32))?;
        }
        let x = self.post.forward(&self.activation.forward(&x)?)?;
        Ok(ops::clip(&x, (-1.0, 1.0))?.reshape(&[-1, 2])?)
    }

    /// `[1, 帧, 64]` 的 latent → 左右声道。`on_window` 在每个窗之后调用，回 `false` 就停下并返回 `None`。
    pub fn decode(&self, latents: &Array, on_window: &mut dyn FnMut(usize, usize) -> bool) -> Result<Option<(Vec<f32>, Vec<f32>)>> {
        self.decode_windowed(latents, WINDOW, on_window)
    }

    pub(super) fn decode_windowed(
        &self,
        latents: &Array,
        window: i32,
        on_window: &mut dyn FnMut(usize, usize) -> bool,
    ) -> Result<Option<(Vec<f32>, Vec<f32>)>> {
        let frames = latents.dim(1);
        let windows = windows(frames, window);
        let mut left = Vec::with_capacity((frames * HOP) as usize);
        let mut right = Vec::with_capacity((frames * HOP) as usize);
        for (index, (start, end, keep_start, keep_end)) in windows.iter().enumerate() {
            let audio = self.synthesize(&latents.index((.., *start..*end, ..)))?;
            ensure!(audio.dim(0) == (end - start) * HOP, "unexpected audio decoder output length");
            let kept = audio.index(((keep_start - start) * HOP..(keep_end - start) * HOP, ..));
            // 切片不连续，先摊平再读。
            let kept = kept.reshape(&[-1])?;
            kept.eval()?;
            for pair in kept.as_slice::<f32>().chunks_exact(2) {
                left.push(pair[0]);
                right.push(pair[1]);
            }
            if !on_window(index + 1, windows.len()) {
                return Ok(None);
            }
        }
        Ok(Some((left, right)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_cover_every_frame_once() {
        assert_eq!(windows(200, 200), [(0, 200, 0, 200)]);
        assert_eq!(windows(201, 200), [(0, 168, 0, 136), (1, 201, 136, 201)]);
        for length in [1, WINDOW, WINDOW + 1, 1300, 1301, 10_000] {
            let windows = windows(length, WINDOW);
            assert_eq!(windows[0].2, 0);
            assert_eq!(windows.last().unwrap().3, length);
            assert!(windows.windows(2).all(|pair| pair[0].3 == pair[1].2));
            assert!(windows.iter().all(|(start, end, ..)| end - start <= WINDOW));
        }
    }

    /// 多相写法与「补零、12 抽头滤波、抽取」的定义逐样本一致（主机上直接按定义算）。
    #[test]
    fn polyphase_kernels_match_the_direct_filters() {
        let h: Vec<f32> = (0..12).map(|i| (i as f32 * 0.7).sin() + 0.3).collect();
        let x: Vec<f32> = (0..9).map(|i| (i as f32 * 1.3).cos()).collect();
        let at = |x: &[f32], i: i32| x[i.clamp(0, x.len() as i32 - 1) as usize];
        let kernel = |array: Array| array.as_slice::<f32>().to_vec();
        let (up, down) = (kernel(up_kernel(&h)), kernel(down_kernel(&h)));

        // 定义：两侧各补 5 个边，步长 2 的转置卷积，再裁掉两侧各 15 个样本。
        let n = x.len() as i32;
        let direct: Vec<f32> = (0..2 * n)
            .map(|j| {
                (0..n + 10)
                    .filter(|i| (0..12).contains(&(j + 15 - 2 * i)))
                    .map(|i| 2.0 * at(&x, i - 5) * h[(j + 15 - 2 * i) as usize])
                    .sum()
            })
            .collect();
        for frame in 0..n {
            for phase in 0..2 {
                let value: f32 = (0..7).map(|tap| at(&x, frame - 3 + tap) * up[(phase * 7 + tap) as usize]).sum();
                assert!((value - direct[(2 * frame + phase) as usize]).abs() < 1e-5, "{frame} {phase}");
            }
        }
        // 定义：左 5 右 6 补边，步长 2 的卷积。
        for frame in 0..n {
            let expected: f32 = (0..12).map(|k| at(&direct, 2 * frame + k - 5) * h[k as usize]).sum();
            let sample = |index: i32, phase: i32| {
                at(
                    &direct,
                    if index < 0 {
                        0
                    } else if index >= n {
                        2 * n - 1
                    } else {
                        2 * index + phase
                    },
                )
            };
            let value: f32 = (0..7)
                .flat_map(|tap| (0..2).map(move |phase| (tap, phase)))
                .map(|(tap, phase)| sample(frame - 3 + tap, phase) * down[(2 * tap + phase) as usize])
                .sum();
            assert!((value - expected).abs() < 1e-5, "{frame}");
        }
    }
}
