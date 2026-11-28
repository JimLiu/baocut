//! Kandinsky 5 视觉 DiT 的 candle 实现（与 MLX 版 [`super::super::dit`] 同一前向）。
//!
//! 权重从映射的 safetensors 里按层读：CUDA 上显存够时第一次用到就留在显存里（之后的块不再读），不够或在 CPU 上时每块
//! 现读现丢（CPU 上读进来是 bf16，再转成 f32 算）。计算精度：CPU 上全程 f32；CUDA 上残差流 bf16，LayerNorm、调制、门控、
//! q/k 的 RMSNorm 与 RoPE 在 f32 里算（同上游的 bf16 autocast）。

use anyhow::{Result, bail};
use candle_core::{D, DType, Device, Tensor};
use std::collections::HashMap;
use std::path::Path;

use super::super::DitConfig;
use crate::backend::candle::cuda_memory;
use crate::image::Cancelled;
use crate::image::qwen_image::candle::weights::ShardedWeights;

const LN_EPS: f64 = 1e-5;
/// `nn.RMSNorm(eps=None)` 对 f32 输入用 `torch.finfo(float32).eps`。
const RMS_EPS: f32 = f32::EPSILON;
/// 注意力一次算几个头的分数（CPU f32 上 4 头 × 4096² 是 256 MB）。
const HEAD_CHUNK: usize = 4;
/// 显存里除了常驻的权重还要留多少给一块的计算（激活、注意力分数、cuBLAS 工作区与碎片）。
const CUDA_WORKING: usize = 6 << 30;

pub struct Dit {
    config: DitConfig,
    weights: ShardedWeights,
    device: Device,
    dtype: DType,
    resident: Option<HashMap<String, Tensor>>,
    cos: Tensor,
    sin: Tensor,
}

/// `x` [L, in] 乘 `w` [out, in] 的转置，加偏置。
fn linear(x: &Tensor, w: &Tensor, b: Option<&Tensor>) -> Result<Tensor> {
    let y = x.matmul(&w.t()?)?;
    Ok(match b {
        Some(b) => y.broadcast_add(b)?,
        None => y,
    })
}

/// `(LN(x) · (1 + scale) + shift)` 在 f32 里算，转回 `dtype`。`shift` / `scale` 是 `[1, D]` f32。
fn modulate(x: &Tensor, shift: &Tensor, scale: &Tensor, dtype: DType) -> Result<Tensor> {
    let f = x.to_dtype(DType::F32)?;
    let centered = f.broadcast_sub(&f.mean_keepdim(D::Minus1)?)?;
    let normed = centered.broadcast_div(&(centered.sqr()?.mean_keepdim(D::Minus1)? + LN_EPS)?.sqrt()?)?;
    Ok(normed.broadcast_mul(&(scale + 1.0)?)?.broadcast_add(shift)?.to_dtype(dtype)?)
}

/// `x + gate · y` 在 f32 里算，转回 `dtype`。
fn gated(x: &Tensor, gate: &Tensor, y: &Tensor, dtype: DType) -> Result<Tensor> {
    Ok(x.to_dtype(DType::F32)?
        .add(&y.to_dtype(DType::F32)?.broadcast_mul(gate)?)?
        .to_dtype(dtype)?)
}

impl Dit {
    pub fn load(files: &[&Path], config: DitConfig, device: &Device, dtype: DType) -> Result<Self> {
        let weights = ShardedWeights::open(files)?;
        for key in [
            "time_embed_table",
            "visual_embeddings.in_layer.weight",
            "out_layer.out_layer.weight",
        ] {
            if !weights.contains(key) {
                bail!("missing weight {key}");
            }
        }
        let total: usize = files.iter().map(|f| std::fs::metadata(f).map_or(0, |m| m.len() as usize)).sum();
        let resident = match cuda_memory(device) {
            Some((free, _)) if free > total + CUDA_WORKING => Some(HashMap::new()),
            _ => None,
        };
        let grid = config.baked_latent_size / 2;
        let (cos, sin) = super::super::rope_tables(config.axes_dims, grid, grid);
        let pairs = config.head_dim() / 2;
        Ok(Self {
            cos: Tensor::from_vec(cos, (grid * grid, pairs), device)?,
            sin: Tensor::from_vec(sin, (grid * grid, pairs), device)?,
            config,
            weights,
            device: device.clone(),
            dtype,
            resident,
        })
    }

    /// 读一个张量并转成 `dtype`；常驻模式下第一次读后留着。
    fn get(&mut self, key: &str, dtype: DType) -> Result<Tensor> {
        if let Some(t) = self.resident.as_ref().and_then(|r| r.get(key)) {
            return Ok(t.to_dtype(dtype)?);
        }
        let t = self.weights.load(key, &self.device)?;
        if let Some(r) = self.resident.as_mut() {
            r.insert(key.to_owned(), t.clone());
        }
        Ok(t.to_dtype(dtype)?)
    }

    /// 一张按时间步索引的表取一行，f32 `[1, n]`。
    fn row(&mut self, key: &str, index: usize) -> Result<Tensor> {
        Ok(self.get(key, DType::F32)?.narrow(0, index, 1)?)
    }

    fn proj(&mut self, prefix: &str, x: &Tensor, bias: bool) -> Result<Tensor> {
        let dtype = self.dtype;
        let w = self.get(&format!("{prefix}.weight"), dtype)?;
        let b = if bias {
            Some(self.get(&format!("{prefix}.bias"), dtype)?)
        } else {
            None
        };
        linear(x, &w, b.as_ref())
    }

    /// q 或 k：线性层 → `[H, L, d]` → f32 的 RMSNorm（结果按计算精度取整）→ 交错 RoPE → 计算精度。
    fn qk(&mut self, prefix: &str, norm: &str, h: &Tensor) -> Result<Tensor> {
        let (heads, head_dim) = (self.config.heads(), self.config.head_dim());
        let len = h.dim(0)?;
        let y = self.proj(prefix, h, true)?.reshape((len, heads, head_dim))?.to_dtype(DType::F32)?;
        let gamma = self.get(norm, DType::F32)?;
        let y = candle_nn::ops::rms_norm(&y.contiguous()?, &gamma, RMS_EPS)?
            .to_dtype(self.dtype)?
            .to_dtype(DType::F32)?;
        let y = y.transpose(0, 1)?.contiguous()?.unsqueeze(0)?;
        Ok(candle_nn::rotary_emb::rope_i(&y, &self.cos, &self.sin)?
            .squeeze(0)?
            .to_dtype(self.dtype)?)
    }

    fn block(&mut self, i: usize, x: Tensor, index: usize) -> Result<Tensor> {
        let p = format!("visual_transformer_blocks.{i}");
        let d = self.config.model_dim;
        let dtype = self.dtype;
        let m = self.row(&format!("{p}.visual_modulation_table"), index)?;
        let part = |k: usize| m.narrow(1, k * d, d);
        let (sa_shift, sa_scale, sa_gate) = (part(0)?, part(1)?, part(2)?);
        let (ff_shift, ff_scale, ff_gate) = (part(3)?, part(4)?, part(5)?);

        let h = modulate(&x, &sa_shift, &sa_scale, dtype)?;
        let q = self.qk(
            &format!("{p}.self_attention.to_query"),
            &format!("{p}.self_attention.query_norm.weight"),
            &h,
        )?;
        let k = self.qk(
            &format!("{p}.self_attention.to_key"),
            &format!("{p}.self_attention.key_norm.weight"),
            &h,
        )?;
        let len = h.dim(0)?;
        let (heads, head_dim) = (self.config.heads(), self.config.head_dim());
        let v = self
            .proj(&format!("{p}.self_attention.to_value"), &h, true)?
            .reshape((len, heads, head_dim))?
            .transpose(0, 1)?
            .contiguous()?;
        let scale = (head_dim as f64).sqrt().recip();
        let mut outs = Vec::with_capacity(heads.div_ceil(HEAD_CHUNK));
        for start in (0..heads).step_by(HEAD_CHUNK) {
            let n = HEAD_CHUNK.min(heads - start);
            let qs = (q.narrow(0, start, n)? * scale)?;
            let scores = qs.matmul(&k.narrow(0, start, n)?.t()?)?;
            let probs = candle_nn::ops::softmax_last_dim(&scores)?;
            outs.push(probs.matmul(&v.narrow(0, start, n)?)?);
        }
        let attn = Tensor::cat(&outs, 0)?.transpose(0, 1)?.contiguous()?.reshape((len, d))?;
        let attn = self.proj(&format!("{p}.self_attention.out_layer"), &attn, true)?;
        let x = gated(&x, &sa_gate, &attn, dtype)?;
        let bias = self.row(&format!("{p}.xattn_bias_table"), index)?;
        let x = x.to_dtype(DType::F32)?.broadcast_add(&bias)?.to_dtype(dtype)?;

        let h = modulate(&x, &ff_shift, &ff_scale, dtype)?;
        let ff = self.proj(&format!("{p}.feed_forward.in_layer"), &h, false)?.gelu_erf()?;
        let ff = self.proj(&format!("{p}.feed_forward.out_layer"), &ff, false)?;
        gated(&x, &ff_gate, &ff, dtype)
    }

    /// 预测速度：`latent` 是 `[1, S, S, C]` f32（S = `baked_latent_size`），返回同形 f32。层间查 `cancel`，为真时返回 [`Cancelled`]。
    pub fn forward(&mut self, latent: &Tensor, index: usize, cancel: &dyn Fn() -> bool) -> Result<Tensor> {
        let (s, ch, out_ch, d) = (
            self.config.baked_latent_size,
            self.config.in_visual_dim,
            self.config.out_visual_dim,
            self.config.model_dim,
        );
        let g = s / 2;
        let dtype = self.dtype;
        // patchify：[1, g, 2, g, 2, C] → [g, g, 2, 2, C] → [L, 4C]，特征按 (ph, pw, c)。
        let x = latent
            .reshape(vec![g, 2, g, 2, ch])?
            .permute(vec![0, 2, 1, 3, 4])?
            .contiguous()?
            .reshape((g * g, 4 * ch))?
            .to_dtype(dtype)?;
        let mut x = self.proj("visual_embeddings.in_layer", &x, true)?;
        for i in 0..self.config.num_visual_blocks {
            if cancel() {
                return Err(Cancelled.into());
            }
            x = self.block(i, x, index)?;
        }
        // 输出层：调制由时间嵌入现算（f32），再按 (C, ph, pw) 拆回 latent。
        let time = candle_nn::ops::silu(&self.row("time_embed_table", index)?)?;
        let mw = self.get("out_layer.modulation.out_layer.weight", DType::F32)?;
        let mb = self.get("out_layer.modulation.out_layer.bias", DType::F32)?;
        let mo = linear(&time, &mw, Some(&mb))?;
        let h = modulate(&x, &mo.narrow(1, 0, d)?, &mo.narrow(1, d, d)?, dtype)?;
        let y = self.proj("out_layer.out_layer", &h, true)?.to_dtype(DType::F32)?;
        let y = y
            .reshape(vec![g, g, out_ch, 2, 2])?
            .permute(vec![0, 3, 1, 4, 2])?
            .contiguous()?
            .reshape((1, s, s, out_ch))?;
        Ok(y)
    }
}
