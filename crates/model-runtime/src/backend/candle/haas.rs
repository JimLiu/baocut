//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/encoder.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 的编码器（candle）：dw_striding 下采样 + FastConformer 层 + `joint.enc` 投影，照上游 `haas-gguf`
//! （`third-intelligence/Haas-ASR`，Apache-2.0）的 `encoder.cpp` 移植。整条音频一次算完（全上下文、batch 为 1，
//! 不需要掩码）。
//!
//! 矩阵按文件里的存储类型直接建 candle 的量化张量：Q8_0 在 CPU 上走 candle 的量化点积（与 ggml 的 CPU 后端一样把
//! 激活量化成 Q8_0 再乘），F16 / F32 的反量化成 f32。卷积、归一化与偏置是 f32。张量按 `[time, features]` 排。

use anyhow::{Result, bail, ensure};
use candle_core::quantized::{GgmlDType, QMatMul, QStorage, QTensor};
use candle_core::{DType, Device, Module, Tensor};
use candle_nn::ops::{layer_norm, sigmoid, softmax_last_dim};
use std::borrow::Cow;

use crate::speech::haas::gguf::{GgmlType, GgufFile};
use crate::speech::haas::{HaasConfig, HaasEncoder, relative_positions};

struct Linear {
    weight: QMatMul,
    bias: Option<Tensor>,
}

impl Linear {
    /// `name.weight`（ggml 次序 `[in, out]`）与可选的 `name.bias`。
    fn load(file: &GgufFile, name: &str, inputs: usize, outputs: usize, device: &Device) -> Result<Self> {
        let info = file.tensor(&format!("{name}.weight"))?;
        ensure!(
            info.dims == [inputs, outputs],
            "tensor {name}.weight has shape {:?}, expected [{inputs}, {outputs}]",
            info.dims
        );
        let dtype = match info.dtype {
            GgmlType::F32 => GgmlDType::F32,
            GgmlType::F16 => GgmlDType::F16,
            GgmlType::Q8_0 => GgmlDType::Q8_0,
        };
        let storage = QStorage::from_data(Cow::Borrowed(file.raw(info)), device, dtype)?;
        let weight = QMatMul::from_qtensor(QTensor::new(storage, (outputs, inputs))?)?;
        let bias_name = format!("{name}.bias");
        let bias = match file.has_tensor(&bias_name) {
            true => Some(vector(file, &bias_name, outputs, device)?),
            false => None,
        };
        Ok(Self { weight, bias })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        let y = self.weight.forward(&x.contiguous()?)?;
        Ok(match &self.bias {
            Some(bias) => y.broadcast_add(bias)?,
            None => y,
        })
    }
}

struct Norm {
    weight: Tensor,
    bias: Tensor,
    eps: f32,
}

impl Norm {
    fn load(file: &GgufFile, name: &str, d: usize, eps: f32, device: &Device) -> Result<Self> {
        let weight = vector(file, &format!("{name}.weight"), d, device)?;
        let bias_name = format!("{name}.bias");
        let bias = match file.has_tensor(&bias_name) {
            true => vector(file, &bias_name, d, device)?,
            false => Tensor::zeros(d, DType::F32, device)?,
        };
        Ok(Self { weight, bias, eps })
    }

    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        Ok(layer_norm(&x.contiguous()?, &self.weight, &self.bias, self.eps)?)
    }
}

/// 一个 F32 张量，恰好 `count` 个值。
fn vector(file: &GgufFile, name: &str, count: usize, device: &Device) -> Result<Tensor> {
    let info = file.tensor(name)?;
    ensure!(
        info.dtype == GgmlType::F32,
        "tensor {name} is stored as {:?}, expected F32",
        info.dtype
    );
    ensure!(
        info.elements() == count,
        "tensor {name} has {} values, expected {count}",
        info.elements()
    );
    let values = crate::speech::haas::gguf::to_f32(info.dtype, file.raw(info));
    Ok(Tensor::from_vec(values, count, device)?)
}

struct FeedForward {
    norm: Norm,
    linear1: Linear,
    linear2: Linear,
}

impl FeedForward {
    /// Macaron 的半步前馈：`x + 0.5 · W2 silu(W1 norm(x))`。
    fn forward(&self, x: &Tensor) -> Result<Tensor> {
        let h = self.linear1.forward(&self.norm.forward(x)?)?.silu()?;
        let h = self.linear2.forward(&h)?;
        Ok((x + (h * 0.5)?)?)
    }
}

struct Layer {
    ff1: FeedForward,
    attn_norm: Norm,
    q: Linear,
    k: Linear,
    v: Linear,
    out: Linear,
    pos: Linear,
    /// `[heads, 1, dk]`。
    pos_bias_u: Tensor,
    pos_bias_v: Tensor,
    conv_norm: Norm,
    pointwise1: Linear,
    /// 逐通道卷积核 `[K, d]`（第 k 行是所有通道的第 k 个抽头），BatchNorm 已折进去。
    depthwise: Tensor,
    depthwise_bias: Tensor,
    pointwise2: Linear,
    ff2: FeedForward,
    out_norm: Norm,
}

/// 下采样的一级：3×3、步长 2、补 1 的卷积（第一级是普通卷积，之后是逐通道卷积 + 1×1 卷积），最后 ReLU。
struct SubStage {
    /// 第一级 `[C, 1, 3, 3]`；之后各级是逐通道的 9 个抽头，每个 `[C, 1, 1]`。
    conv: SubConv,
    conv_bias: Tensor,
    pointwise: Option<(Tensor, Tensor)>,
}

enum SubConv {
    Full(Tensor),
    Depthwise(Vec<Tensor>),
}

pub struct CandleHaasEncoder {
    device: Device,
    d_model: usize,
    heads: usize,
    kernel: usize,
    xscale: Option<f64>,
    pos_base: f32,
    sub: Vec<SubStage>,
    sub_out: Linear,
    layers: Vec<Layer>,
    joint_enc: Linear,
    /// 最近一次用过的位置编码（帧数, `[2T - 1, d]`）。
    positions: Option<(usize, Tensor)>,
}

impl CandleHaasEncoder {
    pub fn load(file: &GgufFile, config: &HaasConfig, device: &Device) -> Result<Self> {
        let (d, ff, kernel, c) = (config.d_model, config.ff_dim, config.conv_kernel, config.sub_channels);
        let eps = config.layer_norm_eps;
        let p = "encoder.pre_encode.conv.";
        let mut sub = Vec::with_capacity(config.sub_stages);
        let mut bins = config.n_mels;
        for s in 0..config.sub_stages {
            let conv = if s == 0 { 0 } else { 3 * s - 1 };
            let weight = file.f32s(&format!("{p}{conv}.weight"), &[3, 3, 1, c])?;
            let conv_weight = match s {
                0 => SubConv::Full(Tensor::from_vec(weight, (c, 1, 3, 3), device)?),
                _ => {
                    let weight = Tensor::from_vec(weight, (c, 9), device)?;
                    let taps = (0..9)
                        .map(|tap| Ok(weight.narrow(1, tap, 1)?.reshape((c, 1, 1))?.contiguous()?))
                        .collect::<Result<_>>()?;
                    SubConv::Depthwise(taps)
                }
            };
            let pointwise = match s {
                0 => None,
                _ => {
                    let weight = file.f32s(&format!("{p}{}.weight", conv + 1), &[1, 1, c, c])?;
                    let bias = file.f32s(&format!("{p}{}.bias", conv + 1), &[c])?;
                    Some((Tensor::from_vec(weight, (c, c), device)?, Tensor::from_vec(bias, (c, 1), device)?))
                }
            };
            let conv_bias = Tensor::from_vec(file.f32s(&format!("{p}{conv}.bias"), &[c])?, (c, 1, 1), device)?;
            sub.push(SubStage {
                conv: conv_weight,
                conv_bias,
                pointwise,
            });
            bins = (bins - 1) / 2 + 1;
        }
        let sub_out = Linear::load(file, "encoder.pre_encode.out", c * bins, d, device)?;

        let dk = d / config.n_heads;
        let mut layers = Vec::with_capacity(config.n_layers);
        for i in 0..config.n_layers {
            let l = format!("encoder.layers.{i}.");
            let linear = |name: &str, inputs, outputs| Linear::load(file, &format!("{l}{name}"), inputs, outputs, device);
            let norm = |name: &str| Norm::load(file, &format!("{l}{name}"), d, eps, device);
            let feed_forward = |n: usize| -> Result<FeedForward> {
                Ok(FeedForward {
                    norm: norm(&format!("norm_feed_forward{n}"))?,
                    linear1: linear(&format!("feed_forward{n}.linear1"), d, ff)?,
                    linear2: linear(&format!("feed_forward{n}.linear2"), ff, d)?,
                })
            };
            let pos_bias = |name: &str| -> Result<Tensor> {
                let values = file.f32s(&format!("{l}self_attn.{name}"), &[dk, config.n_heads])?;
                Ok(Tensor::from_vec(values, (config.n_heads, 1, dk), device)?)
            };
            // 逐通道卷积核：文件里是 [d][K]（ggml `[K, 1, d]`），换成 [K][d]，每个抽头一行。
            let depthwise = file.f32s(&format!("{l}conv.depthwise_conv.weight"), &[kernel, 1, d])?;
            let depthwise = Tensor::from_vec(depthwise, (d, kernel), device)?.t()?.contiguous()?;
            layers.push(Layer {
                ff1: feed_forward(1)?,
                attn_norm: norm("norm_self_att")?,
                q: linear("self_attn.linear_q", d, d)?,
                k: linear("self_attn.linear_k", d, d)?,
                v: linear("self_attn.linear_v", d, d)?,
                out: linear("self_attn.linear_out", d, d)?,
                pos: linear("self_attn.linear_pos", d, d)?,
                pos_bias_u: pos_bias("pos_bias_u")?,
                pos_bias_v: pos_bias("pos_bias_v")?,
                conv_norm: norm("norm_conv")?,
                pointwise1: linear("conv.pointwise_conv1", d, 2 * d)?,
                depthwise,
                depthwise_bias: vector(file, &format!("{l}conv.depthwise_conv.bias"), d, device)?,
                pointwise2: linear("conv.pointwise_conv2", d, d)?,
                ff2: feed_forward(2)?,
                out_norm: norm("norm_out")?,
            });
        }
        let joint_enc = Linear::load(file, "joint.enc", d, config.joint_hidden, device)?;
        Ok(Self {
            device: device.clone(),
            d_model: d,
            heads: config.n_heads,
            kernel,
            xscale: config.xscaling.then(|| (d as f64).sqrt()),
            pos_base: config.pos_emb_base,
            sub,
            sub_out,
            layers,
            joint_enc,
            positions: None,
        })
    }

    /// mel `[frames, n_mels]` → 下采样后的 `[T, d_model]`。
    fn subsample(&self, mel: &Tensor) -> Result<Tensor> {
        let (frames, bins) = mel.dims2()?;
        let mut x = mel.reshape((1, 1, frames, bins))?;
        for stage in &self.sub {
            x = match &stage.conv {
                SubConv::Full(weight) => x.conv2d(weight, 1, 2, 1, 1)?.squeeze(0)?,
                SubConv::Depthwise(taps) => depthwise_stride2(&x, taps)?,
            };
            x = x.broadcast_add(&stage.conv_bias)?;
            if let Some((weight, bias)) = &stage.pointwise {
                let (c, h, w) = x.dims3()?;
                x = weight.matmul(&x.reshape((c, h * w))?)?.broadcast_add(bias)?.reshape((c, h, w))?;
            }
            x = x.relu()?;
        }
        // [C, T, F] → [T, C·F]（按通道优先展平）。
        let (c, t, f) = x.dims3()?;
        let x = x.transpose(0, 1)?.contiguous()?.reshape((t, c * f))?;
        self.sub_out.forward(&x)
    }

    fn positions(&mut self, frames: usize) -> Result<Tensor> {
        if let Some((cached, table)) = &self.positions
            && *cached == frames
        {
            return Ok(table.clone());
        }
        let values = relative_positions(self.d_model, self.pos_base, frames);
        let table = Tensor::from_vec(values, (2 * frames - 1, self.d_model), &self.device)?;
        self.positions = Some((frames, table.clone()));
        Ok(table)
    }

    /// Transformer-XL 的相对位置注意力（NeMo `RelPositionMultiHeadAttention`）：
    /// `softmax(((q + u)kᵀ + rel_shift((q + v)pᵀ)) / √dk) v`，`p = W_pos · pe`。
    fn attention(&self, layer: &Layer, h: &Tensor, positions: &Tensor) -> Result<Tensor> {
        let (t, d) = h.dims2()?;
        let (heads, dk) = (self.heads, d / self.heads);
        let split = |x: Tensor, rows: usize| -> Result<Tensor> { Ok(x.reshape((rows, heads, dk))?.transpose(0, 1)?) };
        let q = split(layer.q.forward(h)?, t)?;
        let k = split(layer.k.forward(h)?, t)?;
        let v = split(layer.v.forward(h)?, t)?.contiguous()?;
        let p = split(layer.pos.forward(positions)?, 2 * t - 1)?;
        let q_u = q.broadcast_add(&layer.pos_bias_u)?.contiguous()?;
        let q_v = q.broadcast_add(&layer.pos_bias_v)?.contiguous()?;
        let ac = q_u.matmul(&k.transpose(1, 2)?.contiguous()?)?; // [H, T, T]
        let bd = q_v.matmul(&p.transpose(1, 2)?.contiguous()?)?; // [H, T, 2T - 1]
        let bd = rel_shift(&bd, t)?;
        let scores = ((ac + bd)? * (1.0 / (dk as f64).sqrt()))?;
        let attn = softmax_last_dim(&scores)?;
        let o = attn.matmul(&v)?.transpose(0, 1)?.contiguous()?.reshape((t, d))?;
        layer.out.forward(&o)
    }

    /// 逐点卷积 + GLU，逐通道卷积（BatchNorm 已折入）+ SiLU，逐点卷积。
    fn convolution(&self, layer: &Layer, h: &Tensor) -> Result<Tensor> {
        let (t, d) = h.dims2()?;
        let pw = layer.pointwise1.forward(h)?;
        let glu = (pw.narrow(1, 0, d)? * sigmoid(&pw.narrow(1, d, d)?)?)?;
        let half = (self.kernel - 1) / 2;
        let padded = glu.pad_with_zeros(0, half, half)?;
        let mut out = layer.depthwise_bias.unsqueeze(0)?.broadcast_as((t, d))?.contiguous()?;
        for tap in 0..self.kernel {
            let term = padded.narrow(0, tap, t)?.broadcast_mul(&layer.depthwise.narrow(0, tap, 1)?)?;
            out = (out + term)?;
        }
        layer.pointwise2.forward(&out.silu()?)
    }
}

impl HaasEncoder for CandleHaasEncoder {
    fn encode(&mut self, mel: &[f32], frames: usize) -> Result<Vec<f32>> {
        ensure!(
            frames > 0 && mel.len() % frames == 0,
            "mel features do not split into {frames} frames"
        );
        let bins = mel.len() / frames;
        let mel = Tensor::from_slice(mel, (frames, bins), &self.device)?;
        let mut x = self.subsample(&mel)?;
        let t = x.dim(0)?;
        let expected = (0..self.sub.len()).fold(frames, |n, _| (n - 1) / 2 + 1);
        if t != expected {
            bail!("unexpected subsampled length {t}, expected {expected}");
        }
        if let Some(scale) = self.xscale {
            x = (x * scale)?;
        }
        let positions = self.positions(t)?;
        for layer in &self.layers {
            x = layer.ff1.forward(&x)?;
            x = (&x + self.attention(layer, &layer.attn_norm.forward(&x)?, &positions)?)?;
            x = (&x + self.convolution(layer, &layer.conv_norm.forward(&x)?)?)?;
            x = layer.ff2.forward(&x)?;
            x = layer.out_norm.forward(&x)?;
        }
        let projected = self.joint_enc.forward(&x)?;
        Ok(projected.flatten_all()?.to_vec1::<f32>()?)
    }
}

/// NeMo 的 rel_shift：`out[h, i, j] = bd[h, i, j + T - 1 - i]`（位置编码的行从 `T - 1` 递减到 `-(T - 1)`）。
/// 每个头展平后从第 `T - 1` 个元素起、行距 `2T - 2` 取 `T` 行，再每行取前 `T` 个。
fn rel_shift(bd: &Tensor, t: usize) -> Result<Tensor> {
    if t == 1 {
        return Ok(bd.clone());
    }
    let heads = bd.dim(0)?;
    let flat = bd.contiguous()?.reshape((heads, t * (2 * t - 1)))?;
    Ok(flat
        .narrow(1, t - 1, t * (2 * t - 2))?
        .reshape((heads, t, 2 * t - 2))?
        .narrow(2, 0, t)?)
}

/// 逐通道 3×3、步长 2、补 1 的卷积：`x [C, H, W]`（或 `[1, C, H, W]`）→ `[C, Ho, Wo]`。补零到偶数边长后按
/// `[C, Ho + 1, 2, Wo + 1, 2]` 看，每个抽头就是一个跨步的切片。
fn depthwise_stride2(x: &Tensor, taps: &[Tensor]) -> Result<Tensor> {
    let x = if x.rank() == 4 { x.squeeze(0)? } else { x.clone() };
    let (c, h, w) = x.dims3()?;
    let (ho, wo) = ((h - 1) / 2 + 1, (w - 1) / 2 + 1);
    let padded = x
        .pad_with_zeros(1, 1, 2 * (ho + 1) - h - 1)?
        .pad_with_zeros(2, 1, 2 * (wo + 1) - w - 1)?;
    let grid = padded.reshape((c, ho + 1, 2, wo + 1, 2))?;
    let mut out: Option<Tensor> = None;
    for (index, weight) in taps.iter().enumerate() {
        let (a, b) = (index / 3, index % 3);
        let tap = grid
            .narrow(1, a / 2, ho)?
            .narrow(2, a % 2, 1)?
            .narrow(3, b / 2, wo)?
            .narrow(4, b % 2, 1)?
            .squeeze(4)?
            .squeeze(2)?;
        let term = tap.broadcast_mul(weight)?;
        out = Some(match out {
            Some(sum) => (sum + term)?,
            None => term,
        });
    }
    out.ok_or_else(|| anyhow::anyhow!("a depthwise convolution needs nine taps"))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// rel_shift 与定义逐元素一致。
    #[test]
    fn rel_shift_matches_its_definition() {
        let (heads, t) = (2, 4);
        let values: Vec<f32> = (0..heads * t * (2 * t - 1)).map(|i| i as f32).collect();
        let bd = Tensor::from_vec(values.clone(), (heads, t, 2 * t - 1), &Device::Cpu).unwrap();
        let shifted = rel_shift(&bd, t).unwrap().to_vec3::<f32>().unwrap();
        for h in 0..heads {
            for i in 0..t {
                for j in 0..t {
                    let expected = values[(h * t + i) * (2 * t - 1) + j + t - 1 - i];
                    assert_eq!(shifted[h][i][j], expected);
                }
            }
        }
    }

    /// 跨步切片的逐通道卷积与 candle 的分组卷积一致（奇数、偶数边长都试）。
    #[test]
    fn depthwise_stride2_matches_grouped_convolution() {
        let device = Device::Cpu;
        for (h, w) in [(7, 6), (8, 5)] {
            let c = 3;
            let x: Vec<f32> = (0..c * h * w).map(|i| ((i * 37 % 11) as f32 - 5.0) * 0.1).collect();
            let k: Vec<f32> = (0..c * 9).map(|i| ((i * 13 % 7) as f32 - 3.0) * 0.2).collect();
            let x = Tensor::from_vec(x, (1, c, h, w), &device).unwrap();
            let kernel = Tensor::from_vec(k, (c, 1, 3, 3), &device).unwrap();
            let expected = x.conv2d(&kernel, 1, 2, 1, c).unwrap().squeeze(0).unwrap();
            let weight = kernel.reshape((c, 9)).unwrap();
            let taps: Vec<Tensor> = (0..9)
                .map(|tap| weight.narrow(1, tap, 1).unwrap().reshape((c, 1, 1)).unwrap())
                .collect();
            let actual = depthwise_stride2(&x, &taps).unwrap();
            assert_eq!(actual.dims(), expected.dims());
            let diff = (actual - expected)
                .unwrap()
                .abs()
                .unwrap()
                .max_all()
                .unwrap()
                .to_scalar::<f32>()
                .unwrap();
            assert!(diff < 1e-5, "max difference {diff}");
        }
    }
}
