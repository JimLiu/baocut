//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/encoder.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 的编码器（MLX）：dw_striding 下采样 + FastConformer 层 + `joint.enc` 投影，照上游 `haas-gguf`
//! （`third-intelligence/Haas-ASR`，Apache-2.0）的 `encoder.cpp` 移植，与 candle 版（`backend/candle/haas.rs`）同一套算法。
//! 整条音频一次算完（全上下文、batch 为 1，不需要掩码）。
//!
//! Q8_0 的矩阵逐值无损地换成 MLX 的 8 位仿射量化（组长 32）：`w = d·q`（q 为 i8）写成 `w = d·(q + 128) − 128·d`，
//! 即无符号码 `q + 128`、比例 `d`、偏置 `−128·d`，用 `quantized_matmul` 乘。F16 / F32 的矩阵转成 f32。卷积、归一化与
//! 偏置是 f32，激活全程 f32。张量按 `[time, features]` 排。

use anyhow::{Result, bail, ensure};
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, fast, nn, ops};

use crate::speech::haas::gguf::{GgmlType, GgufFile, Q8_0_BLOCK, Q8_0_BLOCK_BYTES, f16_to_f32, to_f32};
use crate::speech::haas::{HaasConfig, HaasEncoder, relative_positions};

/// Q8_0 换成的仿射量化参数。
const GROUP_SIZE: i32 = Q8_0_BLOCK as i32;
const BITS: i32 = 8;

enum Matrix {
    /// `[out, in]`。
    Dense(Array),
    Quantized {
        weight: Array,
        scales: Array,
        biases: Array,
    },
}

struct Linear {
    matrix: Matrix,
    bias: Option<Array>,
}

impl Linear {
    /// `name.weight`（ggml 次序 `[in, out]`）与可选的 `name.bias`。
    fn load(file: &GgufFile, name: &str, inputs: usize, outputs: usize) -> Result<Self> {
        let info = file.tensor(&format!("{name}.weight"))?;
        ensure!(
            info.dims == [inputs, outputs],
            "tensor {name}.weight has shape {:?}, expected [{inputs}, {outputs}]",
            info.dims
        );
        let shape = [outputs as i32, inputs as i32];
        let matrix = match info.dtype {
            GgmlType::Q8_0 => {
                let (packed, scales, biases) = q8_0_to_affine(file.raw(info));
                let groups = (inputs / Q8_0_BLOCK) as i32;
                Matrix::Quantized {
                    weight: Array::from_slice(&packed, &[outputs as i32, inputs as i32 / 4]),
                    scales: Array::from_slice(&scales, &[outputs as i32, groups]),
                    biases: Array::from_slice(&biases, &[outputs as i32, groups]),
                }
            }
            dtype => Matrix::Dense(Array::from_slice(&to_f32(dtype, file.raw(info)), &shape)),
        };
        let bias_name = format!("{name}.bias");
        let bias = match file.has_tensor(&bias_name) {
            true => Some(vector(file, &bias_name, outputs)?),
            false => None,
        };
        Ok(Self { matrix, bias })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let y = match &self.matrix {
            Matrix::Dense(weight) => ops::matmul(x, weight.t())?,
            Matrix::Quantized { weight, scales, biases } => ops::quantized_matmul(x, weight, scales, biases, true, GROUP_SIZE, BITS)?,
        };
        Ok(match &self.bias {
            Some(bias) => ops::add(&y, bias)?,
            None => y,
        })
    }

    fn arrays<'a>(&'a self, out: &mut Vec<&'a Array>) {
        match &self.matrix {
            Matrix::Dense(weight) => out.push(weight),
            Matrix::Quantized { weight, scales, biases } => out.extend([weight, scales, biases]),
        }
        out.extend(self.bias.as_ref());
    }
}

/// Q8_0 块（每块 f16 的 `d` + 32 个 i8）→ MLX 8 位仿射量化：每个 u32 按小端装 4 个无符号码 `q + 128`
/// （i8 的补码异或 0x80），每组一个比例 `d` 与偏置 `−128·d`。
fn q8_0_to_affine(raw: &[u8]) -> (Vec<u32>, Vec<f32>, Vec<f32>) {
    let blocks = raw.len() / Q8_0_BLOCK_BYTES;
    let mut packed = Vec::with_capacity(blocks * Q8_0_BLOCK / 4);
    let mut scales = Vec::with_capacity(blocks);
    let mut biases = Vec::with_capacity(blocks);
    for block in raw.chunks_exact(Q8_0_BLOCK_BYTES) {
        let d = f16_to_f32(u16::from_le_bytes([block[0], block[1]]));
        scales.push(d);
        biases.push(-128.0 * d);
        for quad in block[2..].chunks_exact(4) {
            packed.push(u32::from_le_bytes([quad[0] ^ 0x80, quad[1] ^ 0x80, quad[2] ^ 0x80, quad[3] ^ 0x80]));
        }
    }
    (packed, scales, biases)
}

/// 一个 F32 张量，恰好 `count` 个值，形状 `[count]`。
fn vector(file: &GgufFile, name: &str, count: usize) -> Result<Array> {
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
    Ok(Array::from_slice(&to_f32(info.dtype, file.raw(info)), &[count as i32]))
}

struct Norm {
    weight: Array,
    bias: Option<Array>,
    eps: f32,
}

impl Norm {
    fn load(file: &GgufFile, name: &str, d: usize, eps: f32) -> Result<Self> {
        let bias_name = format!("{name}.bias");
        Ok(Self {
            weight: vector(file, &format!("{name}.weight"), d)?,
            bias: match file.has_tensor(&bias_name) {
                true => Some(vector(file, &bias_name, d)?),
                false => None,
            },
            eps,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        Ok(fast::layer_norm(x, Some(&self.weight), self.bias.as_ref(), self.eps)?)
    }
}

struct FeedForward {
    norm: Norm,
    linear1: Linear,
    linear2: Linear,
}

impl FeedForward {
    /// Macaron 的半步前馈：`x + 0.5 · W2 silu(W1 norm(x))`。
    fn forward(&self, x: &Array) -> Result<Array> {
        let h = nn::silu(self.linear1.forward(&self.norm.forward(x)?)?)?;
        let h = self.linear2.forward(&h)?;
        Ok(ops::add(x, &ops::multiply(&h, &Array::from_f32(0.5))?)?)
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
    pos_bias_u: Array,
    pos_bias_v: Array,
    conv_norm: Norm,
    pointwise1: Linear,
    /// 逐通道卷积核 `[K, d]`（第 k 行是所有通道的第 k 个抽头），BatchNorm 已折进去。
    depthwise: Array,
    depthwise_bias: Array,
    pointwise2: Linear,
    ff2: FeedForward,
    out_norm: Norm,
}

/// 下采样的一级：3×3、步长 2、补 1 的卷积（第一级是普通卷积，之后是逐通道卷积 + 1×1 卷积），最后 ReLU。
struct SubStage {
    /// 第一级是 MLX 的卷积核 `[C, 3, 3, 1]`；之后各级是逐通道的抽头 `[9, C]`。
    conv: Array,
    conv_bias: Array,
    /// 1×1 卷积 `[C_out, C_in]` 与偏置。
    pointwise: Option<(Array, Array)>,
}

pub struct MlxHaasEncoder {
    d_model: usize,
    heads: usize,
    kernel: usize,
    xscale: Option<f32>,
    pos_base: f32,
    sub: Vec<SubStage>,
    sub_out: Linear,
    layers: Vec<Layer>,
    joint_enc: Linear,
    /// 最近一次用过的位置编码（帧数, `[2T - 1, d]`）。
    positions: Option<(usize, Array)>,
}

impl MlxHaasEncoder {
    pub fn load(file: &GgufFile, config: &HaasConfig) -> Result<Self> {
        let (d, ff, kernel, c) = (config.d_model, config.ff_dim, config.conv_kernel, config.sub_channels);
        let eps = config.layer_norm_eps;
        let p = "encoder.pre_encode.conv.";
        let mut sub = Vec::with_capacity(config.sub_stages);
        let mut bins = config.n_mels;
        for s in 0..config.sub_stages {
            let conv = if s == 0 { 0 } else { 3 * s - 1 };
            // 文件里是 [C][1][3][3]（ggml `[3, 3, 1, C]`）：输入通道只有 1，与 MLX 的 [C, 3, 3, 1] 同一块内存。
            let weight = file.f32s(&format!("{p}{conv}.weight"), &[3, 3, 1, c])?;
            let conv_weight = match s {
                0 => Array::from_slice(&weight, &[c as i32, 3, 3, 1]),
                _ => Array::from_slice(&transpose(&weight, c, 9), &[9, c as i32]),
            };
            let pointwise = match s {
                0 => None,
                _ => {
                    let weight = file.f32s(&format!("{p}{}.weight", conv + 1), &[1, 1, c, c])?;
                    let bias = file.f32s(&format!("{p}{}.bias", conv + 1), &[c])?;
                    Some((
                        Array::from_slice(&weight, &[c as i32, c as i32]),
                        Array::from_slice(&bias, &[c as i32]),
                    ))
                }
            };
            let conv_bias = Array::from_slice(&file.f32s(&format!("{p}{conv}.bias"), &[c])?, &[c as i32]);
            sub.push(SubStage {
                conv: conv_weight,
                conv_bias,
                pointwise,
            });
            bins = (bins - 1) / 2 + 1;
        }
        let sub_out = Linear::load(file, "encoder.pre_encode.out", c * bins, d)?;

        let dk = d / config.n_heads;
        let mut layers = Vec::with_capacity(config.n_layers);
        for i in 0..config.n_layers {
            let l = format!("encoder.layers.{i}.");
            let linear = |name: &str, inputs, outputs| Linear::load(file, &format!("{l}{name}"), inputs, outputs);
            let norm = |name: &str| Norm::load(file, &format!("{l}{name}"), d, eps);
            let feed_forward = |n: usize| -> Result<FeedForward> {
                Ok(FeedForward {
                    norm: norm(&format!("norm_feed_forward{n}"))?,
                    linear1: linear(&format!("feed_forward{n}.linear1"), d, ff)?,
                    linear2: linear(&format!("feed_forward{n}.linear2"), ff, d)?,
                })
            };
            let pos_bias = |name: &str| -> Result<Array> {
                let values = file.f32s(&format!("{l}self_attn.{name}"), &[dk, config.n_heads])?;
                Ok(Array::from_slice(&values, &[config.n_heads as i32, 1, dk as i32]))
            };
            // 逐通道卷积核：文件里是 [d][K]（ggml `[K, 1, d]`），换成 [K][d]。
            let depthwise = file.f32s(&format!("{l}conv.depthwise_conv.weight"), &[kernel, 1, d])?;
            let depthwise = Array::from_slice(&transpose(&depthwise, d, kernel), &[kernel as i32, d as i32]);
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
                depthwise_bias: vector(file, &format!("{l}conv.depthwise_conv.bias"), d)?,
                pointwise2: linear("conv.pointwise_conv2", d, d)?,
                ff2: feed_forward(2)?,
                out_norm: norm("norm_out")?,
            });
        }
        let joint_enc = Linear::load(file, "joint.enc", d, config.joint_hidden)?;
        let encoder = Self {
            d_model: d,
            heads: config.n_heads,
            kernel,
            xscale: config.xscaling.then(|| (d as f32).sqrt()),
            pos_base: config.pos_emb_base,
            sub,
            sub_out,
            layers,
            joint_enc,
            positions: None,
        };
        // 权重现在就求值上设备：文件映射在加载之后放掉，之后的识别不再碰它。
        mlx_rs::transforms::eval(encoder.arrays())?;
        Ok(encoder)
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut arrays = Vec::new();
        for stage in &self.sub {
            arrays.extend([&stage.conv, &stage.conv_bias]);
            if let Some((weight, bias)) = &stage.pointwise {
                arrays.extend([weight, bias]);
            }
        }
        self.sub_out.arrays(&mut arrays);
        for layer in &self.layers {
            for linear in [
                &layer.ff1.linear1,
                &layer.ff1.linear2,
                &layer.q,
                &layer.k,
                &layer.v,
                &layer.out,
                &layer.pos,
                &layer.pointwise1,
                &layer.pointwise2,
                &layer.ff2.linear1,
                &layer.ff2.linear2,
            ] {
                linear.arrays(&mut arrays);
            }
            for norm in [
                &layer.ff1.norm,
                &layer.attn_norm,
                &layer.conv_norm,
                &layer.ff2.norm,
                &layer.out_norm,
            ] {
                arrays.push(&norm.weight);
                arrays.extend(norm.bias.as_ref());
            }
            arrays.extend([&layer.pos_bias_u, &layer.pos_bias_v, &layer.depthwise, &layer.depthwise_bias]);
        }
        self.joint_enc.arrays(&mut arrays);
        arrays
    }

    /// mel `[frames, n_mels]` → 下采样后的 `[T, d_model]`。卷积按 MLX 的 NHWC 排：H 是时间，W 是频率。
    fn subsample(&self, mel: &Array, frames: i32, bins: i32) -> Result<Array> {
        let mut x = mel.reshape(&[1, frames, bins, 1])?;
        for (index, stage) in self.sub.iter().enumerate() {
            x = match index {
                0 => ops::conv2d(&x, &stage.conv, (2, 2), (1, 1), (1, 1), 1)?.squeeze_axes(&[0])?,
                _ => depthwise_stride2(&x, &stage.conv)?,
            };
            x = ops::add(&x, &stage.conv_bias)?;
            if let Some((weight, bias)) = &stage.pointwise {
                x = ops::add(&ops::matmul(&x, weight.t())?, bias)?;
            }
            x = nn::relu(&x)?;
        }
        // [T, F, C] → [T, C·F]（按通道优先展平）。
        let shape = x.shape().to_vec();
        let (t, f, c) = (shape[0], shape[1], shape[2]);
        let x = x.transpose_axes(&[0, 2, 1])?.reshape(&[t, c * f])?;
        self.sub_out.forward(&x)
    }

    fn positions(&mut self, frames: usize) -> Array {
        if let Some((cached, table)) = &self.positions
            && *cached == frames
        {
            return table.clone();
        }
        let values = relative_positions(self.d_model, self.pos_base, frames);
        let table = Array::from_slice(&values, &[(2 * frames - 1) as i32, self.d_model as i32]);
        self.positions = Some((frames, table.clone()));
        table
    }

    /// Transformer-XL 的相对位置注意力（NeMo `RelPositionMultiHeadAttention`）：
    /// `softmax(((q + u)kᵀ + rel_shift((q + v)pᵀ)) / √dk) v`，`p = W_pos · pe`。
    fn attention(&self, layer: &Layer, h: &Array, positions: &Array, t: i32) -> Result<Array> {
        let (heads, dk) = (self.heads as i32, (self.d_model / self.heads) as i32);
        let split = |x: Array, rows: i32| -> Result<Array> { Ok(x.reshape(&[rows, heads, dk])?.transpose_axes(&[1, 0, 2])?) };
        let q = split(layer.q.forward(h)?, t)?;
        let k = split(layer.k.forward(h)?, t)?;
        let v = split(layer.v.forward(h)?, t)?;
        let p = split(layer.pos.forward(positions)?, 2 * t - 1)?;
        let q_u = ops::add(&q, &layer.pos_bias_u)?;
        let q_v = ops::add(&q, &layer.pos_bias_v)?;
        let ac = ops::matmul(&q_u, &k.transpose_axes(&[0, 2, 1])?)?; // [H, T, T]
        let bd = ops::matmul(&q_v, &p.transpose_axes(&[0, 2, 1])?)?; // [H, T, 2T - 1]
        let bd = rel_shift(&bd, heads, t)?;
        let scores = ops::multiply(&ops::add(&ac, &bd)?, &Array::from_f32(1.0 / (dk as f32).sqrt()))?;
        let attn = ops::softmax_axis(&scores, -1, true)?;
        let o = ops::matmul(&attn, &v)?.transpose_axes(&[1, 0, 2])?.reshape(&[t, heads * dk])?;
        layer.out.forward(&o)
    }

    /// 逐点卷积 + GLU，逐通道卷积（BatchNorm 已折入）+ SiLU，逐点卷积。
    fn convolution(&self, layer: &Layer, h: &Array, t: i32) -> Result<Array> {
        let d = self.d_model as i32;
        let pw = layer.pointwise1.forward(h)?;
        let glu = ops::multiply(&pw.index((.., 0..d)), &ops::sigmoid(&pw.index((.., d..2 * d)))?)?;
        let half = ((self.kernel - 1) / 2) as i32;
        let padded = pad_zeros(&glu, 0, half, half)?;
        let mut out = layer.depthwise_bias.clone();
        for tap in 0..self.kernel as i32 {
            let term = ops::multiply(&padded.index((tap..tap + t, ..)), &layer.depthwise.index(tap))?;
            out = ops::add(&out, &term)?;
        }
        layer.pointwise2.forward(&nn::silu(&out)?)
    }
}

impl HaasEncoder for MlxHaasEncoder {
    fn encode(&mut self, mel: &[f32], frames: usize) -> Result<Vec<f32>> {
        ensure!(
            frames > 0 && mel.len() % frames == 0,
            "mel features do not split into {frames} frames"
        );
        let bins = mel.len() / frames;
        let input = Array::from_slice(mel, &[frames as i32, bins as i32]);
        let mut x = self.subsample(&input, frames as i32, bins as i32)?;
        let t = x.shape()[0];
        let expected = (0..self.sub.len()).fold(frames, |n, _| (n - 1) / 2 + 1);
        if t as usize != expected {
            bail!("unexpected subsampled length {t}, expected {expected}");
        }
        if let Some(scale) = self.xscale {
            x = ops::multiply(&x, &Array::from_f32(scale))?;
        }
        let positions = self.positions(t as usize);
        for layer in &self.layers {
            x = layer.ff1.forward(&x)?;
            x = ops::add(&x, &self.attention(layer, &layer.attn_norm.forward(&x)?, &positions, t)?)?;
            x = ops::add(&x, &self.convolution(layer, &layer.conv_norm.forward(&x)?, t)?)?;
            x = layer.ff2.forward(&x)?;
            x = layer.out_norm.forward(&x)?;
        }
        // 展平成一维再读：`as_slice` 只读底层缓冲区、不看步长，非行连续的数组要先拷成行连续（reshape 会按需拷贝）。
        let projected = self.joint_enc.forward(&x)?.reshape(&[-1])?;
        projected.eval()?;
        Ok(projected.as_slice::<f32>().to_vec())
    }
}

/// `[rows][cols]` → `[cols][rows]`（主机上）。
fn transpose(values: &[f32], rows: usize, cols: usize) -> Vec<f32> {
    let mut out = vec![0f32; values.len()];
    for r in 0..rows {
        for c in 0..cols {
            out[c * rows + r] = values[r * cols + c];
        }
    }
    out
}

/// 沿 `axis` 在前后补 `before`、`after` 个零（f32）。
fn pad_zeros(x: &Array, axis: usize, before: i32, after: i32) -> Result<Array> {
    let mut parts = Vec::with_capacity(3);
    let mut shape = x.shape().to_vec();
    if before > 0 {
        shape[axis] = before;
        parts.push(ops::zeros::<f32>(&shape)?);
    }
    parts.push(x.clone());
    if after > 0 {
        shape[axis] = after;
        parts.push(ops::zeros::<f32>(&shape)?);
    }
    Ok(ops::concatenate_axis(&parts, axis as i32)?)
}

/// NeMo 的 rel_shift：`out[h, i, j] = bd[h, i, j + T - 1 - i]`（位置编码的行从 `T - 1` 递减到 `-(T - 1)`）。
/// 每个头展平后从第 `T - 1` 个元素起、行距 `2T - 2` 取 `T` 行，再每行取前 `T` 个。
fn rel_shift(bd: &Array, heads: i32, t: i32) -> Result<Array> {
    if t == 1 {
        return Ok(bd.clone());
    }
    let flat = bd.reshape(&[heads, t * (2 * t - 1)])?;
    let rows = flat.index((.., t - 1..t - 1 + t * (2 * t - 2))).reshape(&[heads, t, 2 * t - 2])?;
    Ok(rows.index((.., .., 0..t)))
}

/// 逐通道 3×3、步长 2、补 1 的卷积：`x [H, W, C]` → `[Ho, Wo, C]`，`taps [9, C]`（按 kh、kw 行优先）。补零到偶数边长
/// 后按 `[Ho + 1, 2, Wo + 1, 2, C]` 看，每个抽头就是一个切片。
fn depthwise_stride2(x: &Array, taps: &Array) -> Result<Array> {
    let shape = x.shape().to_vec();
    let (h, w, c) = (shape[0], shape[1], shape[2]);
    let (ho, wo) = ((h - 1) / 2 + 1, (w - 1) / 2 + 1);
    let padded = pad_zeros(x, 0, 1, 2 * (ho + 1) - h - 1)?;
    let padded = pad_zeros(&padded, 1, 1, 2 * (wo + 1) - w - 1)?;
    let grid = padded.reshape(&[ho + 1, 2, wo + 1, 2, c])?;
    let mut out: Option<Array> = None;
    for index in 0..9 {
        let (a, b) = (index / 3, index % 3);
        let tap = grid.index((a / 2..a / 2 + ho, a % 2, b / 2..b / 2 + wo, b % 2, ..));
        let term = ops::multiply(&tap, &taps.index(index))?;
        out = Some(match out {
            Some(sum) => ops::add(&sum, &term)?,
            None => term,
        });
    }
    out.ok_or_else(|| anyhow::anyhow!("a depthwise convolution needs nine taps"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backend::mlx::runtime::{MLX_TEST_LOCK, ensure_metal_device};

    /// Q8_0 换成仿射量化后逐值无损，`quantized_matmul` 的结果与反量化后的稠密乘法一致。
    #[test]
    fn q8_0_converts_losslessly_to_affine_8_bit() {
        let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
        if ensure_metal_device().is_err() {
            return;
        }
        let (rows, cols) = (4usize, 64usize);
        let mut raw = Vec::new();
        for r in 0..rows {
            for b in 0..cols / Q8_0_BLOCK {
                let d = 0x2c00u16 + (r * 3 + b) as u16; // 约 0.0625 起
                raw.extend_from_slice(&d.to_le_bytes());
                raw.extend((0..Q8_0_BLOCK).map(|i| ((i * 37 + r * 11 + b * 5) % 256) as u8));
            }
        }
        let dense = to_f32(GgmlType::Q8_0, &raw);
        let (packed, scales, biases) = q8_0_to_affine(&raw);
        let weight = Array::from_slice(&packed, &[rows as i32, cols as i32 / 4]);
        let scales = Array::from_slice(&scales, &[rows as i32, (cols / Q8_0_BLOCK) as i32]);
        let biases = Array::from_slice(&biases, &[rows as i32, (cols / Q8_0_BLOCK) as i32]);
        let restored = ops::dequantize(&weight, &scales, &biases, GROUP_SIZE, BITS).unwrap();
        restored.eval().unwrap();
        assert_eq!(restored.as_slice::<f32>(), dense.as_slice());

        let x: Vec<f32> = (0..2 * cols).map(|i| ((i * 13) % 17) as f32 * 0.1 - 0.8).collect();
        let x = Array::from_slice(&x, &[2, cols as i32]);
        let quantized = ops::quantized_matmul(&x, &weight, &scales, &biases, true, GROUP_SIZE, BITS).unwrap();
        let reference = ops::matmul(&x, Array::from_slice(&dense, &[rows as i32, cols as i32]).t()).unwrap();
        let difference = ops::abs(ops::subtract(&quantized, &reference).unwrap())
            .unwrap()
            .max(None)
            .unwrap()
            .try_item::<f32>()
            .unwrap();
        assert!(difference < 1e-4, "max difference {difference}");
    }

    #[test]
    fn rel_shift_matches_its_definition() {
        let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
        if ensure_metal_device().is_err() {
            return;
        }
        let (heads, t) = (2i32, 4i32);
        let values: Vec<f32> = (0..heads * t * (2 * t - 1)).map(|i| i as f32).collect();
        let bd = Array::from_slice(&values, &[heads, t, 2 * t - 1]);
        let shifted = rel_shift(&bd, heads, t).unwrap().reshape(&[-1]).unwrap();
        shifted.eval().unwrap();
        let shifted = shifted.as_slice::<f32>().to_vec();
        for h in 0..heads {
            for i in 0..t {
                for j in 0..t {
                    let expected = values[((h * t + i) * (2 * t - 1) + j + t - 1 - i) as usize];
                    assert_eq!(shifted[((h * t + i) * t + j) as usize], expected);
                }
            }
        }
    }

    /// 切片法的逐通道卷积与 MLX 的分组卷积一致（奇数、偶数边长都试）。
    #[test]
    fn depthwise_stride2_matches_grouped_convolution() {
        let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
        if ensure_metal_device().is_err() {
            return;
        }
        for (h, w) in [(7, 6), (8, 5)] {
            let c = 3;
            let x: Vec<f32> = (0..c * h * w).map(|i| ((i * 37 % 11) as f32 - 5.0) * 0.1).collect();
            let k: Vec<f32> = (0..c * 9).map(|i| ((i * 13 % 7) as f32 - 3.0) * 0.2).collect();
            let x = Array::from_slice(&x, &[h, w, c]);
            let kernel = Array::from_slice(&k, &[c, 3, 3, 1]);
            let expected = ops::conv2d(&x.reshape(&[1, h, w, c]).unwrap(), &kernel, (2, 2), (1, 1), (1, 1), c)
                .unwrap()
                .squeeze_axes(&[0])
                .unwrap();
            let taps = Array::from_slice(&transpose(&k, c as usize, 9), &[9, c]);
            let actual = depthwise_stride2(&x, &taps).unwrap();
            assert_eq!(actual.shape(), expected.shape());
            let difference = ops::abs(ops::subtract(&actual, &expected).unwrap())
                .unwrap()
                .max(None)
                .unwrap()
                .try_item::<f32>()
                .unwrap();
            assert!(difference < 1e-5, "max difference {difference}");
        }
    }
}
