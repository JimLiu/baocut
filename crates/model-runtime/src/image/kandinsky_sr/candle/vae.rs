//! FLUX.1 AutoencoderKL 的 candle 实现（NHWC，与 MLX 版 [`super::super::vae`] 同一结构）。权重约 160 MB，全部常驻、
//! 转成计算精度。3×3 卷积先整体补零，再按输出行分条带交给 Qwen-Image 的 NHWC 卷积（CPU 上转 NCHW 走 candle 的
//! im2col 卷积，CUDA bf16 上走 NHWC 的 im2col 核）：1024² × 128 通道一次展开要 4.8 GB（f32），分条带后每条至多
//! [`BAND_ELEMS`] 个元素。GroupNorm 的统计在 f32 里算。

use anyhow::{Context, Result, bail};
use candle_core::{DType, Device, Tensor};
use std::collections::HashMap;
use std::path::Path;

use crate::backend::candle::layers::scaled_dot_product_attention;
use crate::image::qwen_image::candle::vae::{conv_nhwc, nhwc_kernel};
use crate::image::qwen_image::candle::weights::ShardedWeights;

const STAGES: usize = 4;
const GROUPS: usize = 32;
const GN_EPS: f64 = 1e-6;
const LATENT_CHANNELS: usize = 16;
/// 一个卷积条带 im2col 展开后至多多少元素（f32 256 MB）。
const BAND_ELEMS: usize = 64 << 20;
/// 中间块的单头注意力一次算多少个 query（16384 个 key，f32 的分数 256 MB）。
const QUERY_CHUNK: usize = 4096;

pub struct Vae {
    w: HashMap<String, Tensor>,
    dtype: DType,
}

impl Vae {
    pub fn load(files: &[&Path], device: &Device, dtype: DType) -> Result<Self> {
        let weights = ShardedWeights::open(files)?;
        let mut w = HashMap::new();
        for key in weights.keys_with_prefix("") {
            let t = weights.load(&key, device)?;
            let t = if t.rank() == 4 { nhwc_kernel(t, true)? } else { t };
            // GroupNorm 的仿射在 f32 里乘。
            let dt = if key.contains("norm") { DType::F32 } else { dtype };
            w.insert(key, t.to_dtype(dt)?);
        }
        for key in [
            "encoder.conv_in.weight",
            "decoder.conv_out.weight",
            "encoder.mid_block.attentions.0.to_q.weight",
        ] {
            if !w.contains_key(key) {
                bail!("missing VAE weight {key}");
            }
        }
        Ok(Self { w, dtype })
    }

    fn t(&self, key: &str) -> Result<&Tensor> {
        self.w.get(key).with_context(|| format!("missing VAE weight {key}"))
    }

    fn has(&self, key: &str) -> bool {
        self.w.contains_key(key)
    }

    /// 卷积：`pad` 先整体补零，再按输出行分条带。
    fn conv(&self, p: &str, x: &Tensor, pad: usize, stride: usize) -> Result<Tensor> {
        let (w, b) = (self.t(&format!("{p}.weight"))?, self.t(&format!("{p}.bias"))?);
        let (out, kh, kw, input) = w.dims4()?;
        let x = if pad > 0 {
            x.pad_with_zeros(1, pad, pad)?.pad_with_zeros(2, pad, pad)?
        } else {
            x.clone()
        };
        let (_, h, width, _) = x.dims4()?;
        let (out_h, out_w) = ((h - kh) / stride + 1, (width - kw) / stride + 1);
        let rows = (BAND_ELEMS / (out_w * kh * kw * input).max(1)).clamp(1, out_h);
        let mut parts = Vec::with_capacity(out_h.div_ceil(rows));
        for start in (0..out_h).step_by(rows) {
            let end = (start + rows).min(out_h);
            let band = x.narrow(1, start * stride, (end - 1) * stride + kh - start * stride)?;
            parts.push(conv_nhwc(&band, w, 0, stride)?);
        }
        let y = if parts.len() == 1 {
            parts.remove(0)
        } else {
            Tensor::cat(&parts, 1)?
        };
        debug_assert_eq!(y.dim(3)?, out);
        Ok(y.broadcast_add(b)?)
    }

    /// GroupNorm(32)，可选接 SiLU；统计与仿射在 f32 里，结果转回计算精度。
    fn group_norm(&self, p: &str, x: &Tensor, silu: bool) -> Result<Tensor> {
        let (n, h, w, c) = x.dims4()?;
        let g = x.to_dtype(DType::F32)?.reshape((n, h * w, GROUPS, c / GROUPS))?;
        let mean = g.mean_keepdim(3)?.mean_keepdim(1)?;
        let centered = g.broadcast_sub(&mean)?;
        let var = centered.sqr()?.mean_keepdim(3)?.mean_keepdim(1)?;
        let y = centered
            .broadcast_div(&(var + GN_EPS)?.sqrt()?)?
            .reshape((n, h, w, c))?
            .broadcast_mul(self.t(&format!("{p}.weight"))?)?
            .broadcast_add(self.t(&format!("{p}.bias"))?)?;
        let y = if silu { candle_nn::ops::silu(&y)? } else { y };
        Ok(y.to_dtype(self.dtype)?)
    }

    fn resnet(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let h = self.conv(&format!("{p}.conv1"), &self.group_norm(&format!("{p}.norm1"), x, true)?, 1, 1)?;
        let h = self.conv(&format!("{p}.conv2"), &self.group_norm(&format!("{p}.norm2"), &h, true)?, 1, 1)?;
        let skip = if self.has(&format!("{p}.conv_shortcut.weight")) {
            self.conv(&format!("{p}.conv_shortcut"), x, 0, 1)?
        } else {
            x.clone()
        };
        Ok((skip + h)?)
    }

    fn linear(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        Ok(x.matmul(&self.t(&format!("{p}.weight"))?.t()?)?
            .broadcast_add(self.t(&format!("{p}.bias"))?)?)
    }

    fn attention(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let (n, h, w, c) = x.dims4()?;
        let len = h * w;
        let normed = self.group_norm(&format!("{p}.group_norm"), x, false)?.reshape((len, c))?;
        let q = self.linear(&format!("{p}.to_q"), &normed)?;
        let k = self
            .linear(&format!("{p}.to_k"), &normed)?
            .unsqueeze(0)?
            .unsqueeze(0)?
            .contiguous()?;
        let v = self
            .linear(&format!("{p}.to_v"), &normed)?
            .unsqueeze(0)?
            .unsqueeze(0)?
            .contiguous()?;
        let scale = (c as f64).sqrt().recip();
        let mut outs = Vec::with_capacity(len.div_ceil(QUERY_CHUNK));
        for start in (0..len).step_by(QUERY_CHUNK) {
            let rows = QUERY_CHUNK.min(len - start);
            let qs = q.narrow(0, start, rows)?.unsqueeze(0)?.unsqueeze(0)?.contiguous()?;
            outs.push(scaled_dot_product_attention(&qs, &k, &v, scale, None)?.squeeze(0)?.squeeze(0)?);
        }
        let o = self.linear(&format!("{p}.to_out.0"), &Tensor::cat(&outs, 0)?)?;
        Ok((o.reshape((n, h, w, c))? + x)?)
    }

    fn mid(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let x = self.resnet(&format!("{p}.resnets.0"), x)?;
        let x = self.attention(&format!("{p}.attentions.0"), &x)?;
        self.resnet(&format!("{p}.resnets.1"), &x)
    }

    /// `[1, H, W, 3]` 的 `[-1, 1]` → `[1, H/8, W/8, 16]` f32 的后验均值。
    pub fn encode(&self, image: &Tensor) -> Result<Tensor> {
        let mut x = self.conv("encoder.conv_in", &image.to_dtype(self.dtype)?, 1, 1)?;
        for i in 0..STAGES {
            let p = format!("encoder.down_blocks.{i}");
            for r in 0..2 {
                x = self.resnet(&format!("{p}.resnets.{r}"), &x)?;
            }
            let down = format!("{p}.downsamplers.0.conv");
            if self.has(&format!("{down}.weight")) {
                // 右、下各补一行零，再 stride 2。
                let padded = x.pad_with_zeros(1, 0, 1)?.pad_with_zeros(2, 0, 1)?;
                x = self.conv(&down, &padded, 0, 2)?;
            }
        }
        let x = self.mid("encoder.mid_block", &x)?;
        let x = self.conv("encoder.conv_out", &self.group_norm("encoder.conv_norm_out", &x, true)?, 1, 1)?;
        Ok(x.narrow(3, 0, LATENT_CHANNELS)?.to_dtype(DType::F32)?)
    }

    /// `[1, h, w, 16]` latent → `[1, 8h, 8w, 3]` f32，未截断。
    pub fn decode(&self, latent: &Tensor, cancel: &dyn Fn() -> bool) -> Result<Tensor> {
        let mut x = self.conv("decoder.conv_in", &latent.to_dtype(self.dtype)?, 1, 1)?;
        x = self.mid("decoder.mid_block", &x)?;
        for i in 0..STAGES {
            if cancel() {
                return Err(crate::image::Cancelled.into());
            }
            let p = format!("decoder.up_blocks.{i}");
            for r in 0..3 {
                x = self.resnet(&format!("{p}.resnets.{r}"), &x)?;
            }
            let up = format!("{p}.upsamplers.0.conv");
            if self.has(&format!("{up}.weight")) {
                let (n, h, w, c) = x.dims4()?;
                let doubled = x
                    .reshape((n, h, 1, w, 1, c))?
                    .broadcast_as((n, h, 2, w, 2, c))?
                    .contiguous()?
                    .reshape((n, 2 * h, 2 * w, c))?;
                x = self.conv(&up, &doubled, 1, 1)?;
            }
        }
        let y = self.conv("decoder.conv_out", &self.group_norm("decoder.conv_norm_out", &x, true)?, 1, 1)?;
        Ok(y.to_dtype(DType::F32)?)
    }
}
