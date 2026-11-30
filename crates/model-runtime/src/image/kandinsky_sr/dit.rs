//! Kandinsky 5 的视觉 DiT（ImageSR 的烘表版，MLX）：50 层，每层 = 自注意力（q/k 做 RMSNorm、3D RoPE）+ 烘好的交叉注意力
//! 常量 + GELU 前馈，调制参数按时间步查表。权重全部常驻：每块都要过一遍 50 层，流式读入会让每块重读一次。
//!
//! 每层 6 个大线性层（q / k / v / out 与前馈的两层，占参数的 99%）加载时量化成 8 bit（[`ops::quantize`]，每 64 个一组的
//! 仿射），常驻从 bf16 的 7.5 GiB 降到 4.1 GiB；模型包里仍是 bf16，量化在加载时按张量做，不需要整份 bf16 的峰值。实测
//! （M5 Max）：放大结果与 bf16 比 PSNR 40–48 dB（BaoCut 的 bf16 与上游 Python 比是 35–38 dB），慢约 5%。别的层不量化。
//!
//! 精度对照上游在 CUDA 上的 bf16 autocast：残差流是 bf16；LayerNorm、调制、门控与残差相加在 f32 里算完再转回 bf16；
//! q/k 的 RMSNorm 与 RoPE 在 f32 里算；线性层（8-bit 权重、bf16 激活）、注意力与 GELU 是 bf16。

use anyhow::{Context, Result, bail};
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, Dtype, fast, nn, ops};
use std::collections::HashMap;
use std::path::Path;

use super::DitConfig;

const LN_EPS: f32 = 1e-5;
/// `nn.RMSNorm(eps=None)` 对 f32 输入用 `torch.finfo(float32).eps`。
const RMS_EPS: f32 = f32::EPSILON;

/// 分块线性层的 8-bit 仿射量化：每 64 个输入一组，组内 `w ≈ q · scale + bias`。
const QUANT_GROUP: i32 = 64;
const QUANT_BITS: i32 = 8;

enum Weight {
    Dense(Array),
    /// [`ops::quantize`] 的结果：打包的 `q` 与每组的 scale / bias。
    Quantized {
        q: Array,
        scales: Array,
        biases: Array,
    },
}

struct Linear {
    w: Weight,
    b: Option<Array>,
}

impl Linear {
    fn take(map: &mut HashMap<String, Array>, prefix: &str, bias: bool) -> Result<Self> {
        Ok(Self {
            w: Weight::Dense(take(map, &format!("{prefix}.weight"))?),
            b: if bias { Some(take(map, &format!("{prefix}.bias"))?) } else { None },
        })
    }

    /// 同 [`Self::take`]，权重量化成 8 bit（惰性的：[`Dit::load`] 逐张量求值时才读 bf16、量化，读完即丢）。
    fn take_quantized(map: &mut HashMap<String, Array>, prefix: &str, bias: bool) -> Result<Self> {
        let (q, scales, biases) = ops::quantize(take(map, &format!("{prefix}.weight"))?, QUANT_GROUP, QUANT_BITS)?;
        Ok(Self {
            w: Weight::Quantized { q, scales, biases },
            b: if bias { Some(take(map, &format!("{prefix}.bias"))?) } else { None },
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let y = match &self.w {
            Weight::Dense(w) => ops::matmul(x, w.t())?,
            Weight::Quantized { q, scales, biases } => ops::quantized_matmul(x, q, scales, biases, true, QUANT_GROUP, QUANT_BITS)?,
        };
        Ok(match &self.b {
            Some(b) => y.add(b)?,
            None => y,
        })
    }

    fn arrays(&self) -> Vec<&Array> {
        let w: Vec<&Array> = match &self.w {
            Weight::Dense(w) => vec![w],
            Weight::Quantized { q, scales, biases } => vec![q, scales, biases],
        };
        w.into_iter().chain(self.b.as_ref()).collect()
    }
}

fn take(map: &mut HashMap<String, Array>, key: &str) -> Result<Array> {
    map.remove(key).with_context(|| format!("missing weight {key}"))
}

struct Block {
    to_q: Linear,
    to_k: Linear,
    to_v: Linear,
    to_out: Linear,
    q_norm: Array,
    k_norm: Array,
    ff_in: Linear,
    ff_out: Linear,
    /// `[T, 6·D]` bf16：自注意力的 shift / scale / gate，前馈的 shift / scale / gate。
    modulation: Array,
    /// `[T, D]` f32：零文本交叉注意力的输出。
    xattn_bias: Array,
}

impl Block {
    fn load(map: &mut HashMap<String, Array>, i: usize) -> Result<Self> {
        let p = format!("visual_transformer_blocks.{i}");
        let linear = |map: &mut HashMap<String, Array>, name: &str, bias: bool| Linear::take_quantized(map, &format!("{p}.{name}"), bias);
        Ok(Self {
            to_q: linear(map, "self_attention.to_query", true)?,
            to_k: linear(map, "self_attention.to_key", true)?,
            to_v: linear(map, "self_attention.to_value", true)?,
            to_out: linear(map, "self_attention.out_layer", true)?,
            q_norm: take(map, &format!("{p}.self_attention.query_norm.weight"))?.as_dtype(Dtype::Float32)?,
            k_norm: take(map, &format!("{p}.self_attention.key_norm.weight"))?.as_dtype(Dtype::Float32)?,
            ff_in: linear(map, "feed_forward.in_layer", false)?,
            ff_out: linear(map, "feed_forward.out_layer", false)?,
            modulation: take(map, &format!("{p}.visual_modulation_table"))?,
            xattn_bias: take(map, &format!("{p}.xattn_bias_table"))?,
        })
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut out = Vec::new();
        for l in [&self.to_q, &self.to_k, &self.to_v, &self.to_out, &self.ff_in, &self.ff_out] {
            out.extend(l.arrays());
        }
        out.extend([&self.q_norm, &self.k_norm, &self.modulation, &self.xattn_bias]);
        out
    }
}

/// 3D RoPE 的 cos / sin 表：`[L, 1, head_dim/2]` f32，按 (t, h, w) 三段拼接；t 只有 0。
struct Rope {
    cos: Array,
    sin: Array,
}

impl Rope {
    fn new(axes: [usize; 3], grid_h: usize, grid_w: usize) -> Self {
        let (cos, sin) = super::rope_tables(axes, grid_h, grid_w);
        let shape = [(grid_h * grid_w) as i32, 1, (axes.iter().sum::<usize>() / 2) as i32];
        Self {
            cos: Array::from_slice(&cos, &shape),
            sin: Array::from_slice(&sin, &shape),
        }
    }

    /// `x`：`[1, L, H, head_dim]` f32；相邻两维成一对旋转（上游 `apply_rotary`）。
    fn apply(&self, x: &Array) -> Result<Array> {
        let s = x.shape().to_vec();
        let pairs = x.reshape(&[s[0], s[1], s[2], s[3] / 2, 2])?;
        let x0 = pairs.index((.., .., .., .., 0));
        let x1 = pairs.index((.., .., .., .., 1));
        let r0 = x0.multiply(&self.cos)?.subtract(&x1.multiply(&self.sin)?)?;
        let r1 = x0.multiply(&self.sin)?.add(&x1.multiply(&self.cos)?)?;
        Ok(ops::stack_axis(&[r0, r1], -1)?.reshape(&s)?)
    }
}

pub struct Dit {
    config: DitConfig,
    in_layer: Linear,
    blocks: Vec<Block>,
    out_layer: Linear,
    out_modulation: Linear,
    /// `[T, time_dim]` f32。
    time_table: Array,
    rope: Rope,
}

impl Dit {
    pub fn load(files: &[&Path], config: DitConfig) -> Result<Self> {
        let mut map = HashMap::new();
        for f in files {
            for (k, v) in Array::load_safetensors(f).with_context(|| format!("read {}", f.display()))? {
                map.insert(k, v);
            }
        }
        let blocks = (0..config.num_visual_blocks)
            .map(|i| Block::load(&mut map, i))
            .collect::<Result<Vec<_>>>()?;
        let grid = config.baked_latent_size / 2;
        let dit = Self {
            in_layer: Linear::take(&mut map, "visual_embeddings.in_layer", true)?,
            out_layer: Linear::take(&mut map, "out_layer.out_layer", true)?,
            out_modulation: Linear::take(&mut map, "out_layer.modulation.out_layer", true)?,
            time_table: take(&mut map, "time_embed_table")?,
            rope: Rope::new(config.axes_dims, grid, grid),
            blocks,
            config,
        };
        if !map.is_empty() {
            let mut extra: Vec<_> = map.keys().cloned().collect();
            extra.sort();
            bail!("unexpected transformer weights: {}", extra[..extra.len().min(5)].join(", "));
        }
        // 逐张量求值：一次一个短 command buffer，避开 GPU 看门狗。
        let mut arrays = vec![&dit.time_table, &dit.rope.cos, &dit.rope.sin];
        arrays.extend(dit.in_layer.arrays());
        arrays.extend(dit.out_layer.arrays());
        arrays.extend(dit.out_modulation.arrays());
        for b in &dit.blocks {
            arrays.extend(b.arrays());
        }
        for a in arrays {
            a.eval()?;
        }
        Ok(dit)
    }

    /// 预测速度：`latent` 是 `[1, S, S, C]` f32（S = `baked_latent_size`），返回同形 f32。
    pub fn forward(&self, latent: &Array, index: usize) -> Result<Array> {
        let c = &self.config;
        let (s, ch) = (c.baked_latent_size as i32, c.in_visual_dim as i32);
        let g = s / 2;
        let d = c.model_dim as i32;
        let heads = c.heads() as i32;
        let head_dim = c.head_dim() as i32;
        let idx = index as i32;

        // patchify：[1, g, 2, g, 2, C] → [1, g, g, 2, 2, C] → [1, L, 4C]，特征按 (ph, pw, c)。
        let x = latent
            .reshape(&[1, g, 2, g, 2, ch])?
            .transpose_axes(&[0, 1, 3, 2, 4, 5])?
            .reshape(&[1, g * g, 4 * ch])?
            .as_dtype(Dtype::Bfloat16)?;
        let mut x = self.in_layer.forward(&x)?;
        x.eval()?;

        let scale = 1.0 / (head_dim as f32).sqrt();
        for block in &self.blocks {
            let m = block.modulation.index(idx).as_dtype(Dtype::Float32)?;
            let part = |k: i32| m.index(k * d..(k + 1) * d);
            let (sa_shift, sa_scale, sa_gate) = (part(0), part(1), part(2));
            let (ff_shift, ff_scale, ff_gate) = (part(3), part(4), part(5));

            let h = modulate(&x, &sa_shift, &sa_scale)?;
            let shape = [1, g * g, heads, head_dim];
            let qk = |lin: &Linear, norm: &Array| -> Result<Array> {
                let y = lin.forward(&h)?.reshape(&shape)?.as_dtype(Dtype::Float32)?;
                let y = fast::rms_norm(&y, norm, RMS_EPS)?.as_dtype(Dtype::Bfloat16)?;
                Ok(self.rope.apply(&y.as_dtype(Dtype::Float32)?)?.as_dtype(Dtype::Bfloat16)?)
            };
            let q = qk(&block.to_q, &block.q_norm)?.transpose_axes(&[0, 2, 1, 3])?;
            let k = qk(&block.to_k, &block.k_norm)?.transpose_axes(&[0, 2, 1, 3])?;
            let v = block.to_v.forward(&h)?.reshape(&shape)?.transpose_axes(&[0, 2, 1, 3])?;
            let attn = fast::scaled_dot_product_attention(&q, &k, &v, scale, None::<fast::ScaledDotProductAttentionMask<'_>>, None)?
                .transpose_axes(&[0, 2, 1, 3])?
                .reshape(&[1, g * g, d])?;
            let attn = block.to_out.forward(&attn)?;
            x = gated(&x, &sa_gate, &attn)?;
            x = x
                .as_dtype(Dtype::Float32)?
                .add(block.xattn_bias.index(idx))?
                .as_dtype(Dtype::Bfloat16)?;

            let h = modulate(&x, &ff_shift, &ff_scale)?;
            let ff = block.ff_out.forward(&nn::gelu(&block.ff_in.forward(&h)?)?)?;
            x = gated(&x, &ff_gate, &ff)?;
            x.eval()?;
        }

        // 输出层：调制由时间嵌入现算（f32），再按 (C, ph, pw) 拆回 latent。
        let time = self.time_table.index(idx..idx + 1);
        let mo = self.out_modulation.forward(&nn::silu(&time)?)?;
        let (shift, scale_) = (mo.index((.., ..d)), mo.index((.., d..)));
        let h = modulate(&x, &shift, &scale_)?;
        let y = self.out_layer.forward(&h)?.as_dtype(Dtype::Float32)?;
        let out_ch = c.out_visual_dim as i32;
        let y = y
            .reshape(&[1, g, g, out_ch, 2, 2])?
            .transpose_axes(&[0, 1, 4, 2, 5, 3])?
            .reshape(&[1, s, s, out_ch])?;
        y.eval()?;
        Ok(y)
    }
}

/// `(LN(x) · (1 + scale) + shift)` 在 f32 里算，转回 bf16。
fn modulate(x: &Array, shift: &Array, scale: &Array) -> Result<Array> {
    let n = fast::layer_norm(&x.as_dtype(Dtype::Float32)?, None, None, LN_EPS)?;
    Ok(n.multiply(&scale.add(Array::from_f32(1.0))?)?
        .add(shift)?
        .as_dtype(Dtype::Bfloat16)?)
}

/// `x + gate · y` 在 f32 里算，转回 bf16。
fn gated(x: &Array, gate: &Array, y: &Array) -> Result<Array> {
    Ok(x.as_dtype(Dtype::Float32)?
        .add(&gate.multiply(&y.as_dtype(Dtype::Float32)?)?)?
        .as_dtype(Dtype::Bfloat16)?)
}
