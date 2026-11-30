//! FLUX.1 AutoencoderKL 的 candle 实现（NHWC，与 MLX 版 [`super::super::vae`] 同一结构）。权重约 160 MB，全部常驻、
//! 转成计算精度。卷积交给 Qwen-Image 的 NHWC 卷积（CPU 上转 NCHW 走 candle 的 im2col 卷积，CUDA bf16 上走 NHWC 的
//! im2col 核）。GroupNorm 的统计在 f32 里算。
//!
//! 内存：1024² 一块里最大的特征图是 1024²×256（f32 1 GiB）。整图做 GroupNorm 的 f32 中间量、整图补零的拷贝和最近邻
//! 上采样的整张 2× 图曾把 CPU（f32）上只跑 VAE 的进程峰值推到解码 10.0 GiB、编码 6.4 GiB。所以卷积一律按输出行分条
//! （[`strips`]）：每条只取卷积要读的那几行输入，GroupNorm、SiLU、上采样与边上补零都在条里做，残差也按条加，结果写进预先
//! 分好的输出；GroupNorm 的整图统计量先逐条累加。整张的张量只剩每层的输入和输出，峰值降到解码 3.9 GiB、编码 4.0 GiB，
//! 耗时不变。结果与整图做只差浮点求和顺序。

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
/// 一条卷积 im2col 展开后至多多少元素（f32 256 MB）：1024² 的 256 通道 3×3 卷积一条 28 行。
const BAND_ELEMS: usize = 64 << 20;
/// 最近邻 2× 放大后的第 `a..b` 行：只展开输入的第 `a/2..⌈b/2⌉` 行。
fn upsample_rows(x: &Tensor, a: usize, b: usize) -> Result<Tensor> {
    let (_, _, w, c) = x.dims4()?;
    let (lo, hi) = (a / 2, b.div_ceil(2));
    let big = rows(x, lo, hi)?
        .reshape((1, hi - lo, 1, w, 1, c))?
        .broadcast_as((1, hi - lo, 2, w, 2, c))?
        .contiguous()?
        .reshape((1, 2 * (hi - lo), 2 * w, c))?;
    rows(&big, a - 2 * lo, b - 2 * lo)
}

/// 中间块的单头注意力一次算多少个 query（16384 个 key，f32 的分数 256 MB）。
const QUERY_CHUNK: usize = 4096;

/// 把 `rows` 行切成 `[s, e)`，每条展开 `per_row` 个元素，一条至多 `band` 个（至少一行）。
fn strips(rows: usize, per_row: usize, band: usize) -> impl Iterator<Item = (usize, usize)> {
    let step = (band / per_row.max(1)).max(1);
    (0..rows).step_by(step).map(move |s| (s, (s + step).min(rows)))
}

/// NHWC 的第 `s..e` 行（batch 是 1，切出来仍是连续的）。
fn rows(x: &Tensor, s: usize, e: usize) -> Result<Tensor> {
    Ok(x.narrow(1, s, e - s)?)
}

/// 整图 GroupNorm 的统计量，展开成逐通道的 `[C]` f32：减去 `mean`，乘 `scale`（`rstd · weight`）。
struct NormStats {
    mean: Tensor,
    scale: Tensor,
}

pub struct Vae {
    w: HashMap<String, Tensor>,
    dtype: DType,
    /// 一条至多展开多少元素，平时是 [`BAND_ELEMS`]；测试调小，好在小图上切出很多条。
    band: usize,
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
        Ok(Self {
            w,
            dtype,
            band: BAND_ELEMS,
        })
    }

    fn t(&self, key: &str) -> Result<&Tensor> {
        self.w.get(key).with_context(|| format!("missing VAE weight {key}"))
    }

    fn has(&self, key: &str) -> bool {
        self.w.contains_key(key)
    }

    /// 卷积按输出行分条做。`(h, w, c)` 是整张输入（前处理之后）的尺寸，`input(a, b)` 给出它的第 `a..b` 行；上、左补
    /// `lo` 行零，下、右补 `hi` 行，零只在整图的边上补。`residual(s, e)` 加到输出的第 `s..e` 行上。
    fn conv_rows(
        &self,
        p: &str,
        (h, w, c): (usize, usize, usize),
        stride: usize,
        (lo, hi): (usize, usize),
        input: impl Fn(usize, usize) -> Result<Tensor>,
        residual: Option<&dyn Fn(usize, usize) -> Result<Tensor>>,
    ) -> Result<Tensor> {
        let (weight, bias) = (self.t(&format!("{p}.weight"))?, self.t(&format!("{p}.bias"))?);
        let (out, kh, kw, input_channels) = weight.dims4()?;
        if input_channels != c {
            bail!("VAE convolution {p} expects {input_channels} input channels, got {c}");
        }
        let (out_h, out_w) = ((h + lo + hi - kh) / stride + 1, (w + lo + hi - kw) / stride + 1);
        let mut y: Option<Tensor> = None;
        for (s, e) in strips(out_h, out_w * kh * kw * c, self.band) {
            // 这几行输出读到的（补零后坐标里的）输入行，减去上边的补零就是原图的行；越界的部分补零。
            let (first, last) = (s * stride, (e - 1) * stride + kh);
            let (a, b) = (first.saturating_sub(lo), (last - lo).min(h));
            let (top, bottom) = (lo.saturating_sub(first), (last - lo).saturating_sub(h));
            let mut x = input(a, b)?;
            if top + bottom > 0 {
                x = x.pad_with_zeros(1, top, bottom)?;
            }
            if lo + hi > 0 {
                x = x.pad_with_zeros(2, lo, hi)?;
            }
            let mut part = conv_nhwc(&x, weight, 0, stride)?.broadcast_add(bias)?;
            if let Some(residual) = residual {
                part = (residual(s, e)? + part)?;
            }
            let full = match &y {
                Some(full) => full,
                None => y.insert(Tensor::zeros((1, out_h, out_w, out), part.dtype(), part.device())?),
            };
            full.slice_set(&part.contiguous()?, 1, s)?;
        }
        y.context("empty VAE convolution input")
    }

    /// 1×1 卷积（ResNet 的捷径）：一次矩阵乘，不分条。
    fn conv1x1(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let (weight, bias) = (self.t(&format!("{p}.weight"))?, self.t(&format!("{p}.bias"))?);
        Ok(conv_nhwc(x, weight, 0, 1)?.broadcast_add(bias)?)
    }

    /// 整图 GroupNorm(32) 的统计量：逐条在 f32 里算组内均值与中心化平方和，在主机上按 Chan 的并行公式合并（不用
    /// E[x²] − E[x]²，免得均值大时相消）。
    fn norm_stats(&self, p: &str, x: &Tensor) -> Result<NormStats> {
        let (_, h, w, c) = x.dims4()?;
        let per = c / GROUPS;
        let (mut count, mut mean, mut m2) = (0.0f64, vec![0.0f64; GROUPS], vec![0.0f64; GROUPS]);
        for (s, e) in strips(h, w * c, self.band) {
            let g = rows(x, s, e)?.to_dtype(DType::F32)?.reshape(((e - s) * w, GROUPS, per))?;
            let part_mean = g.mean_keepdim(2)?.mean_keepdim(0)?;
            let part_m2 = g.broadcast_sub(&part_mean)?.sqr()?.sum_keepdim(2)?.sum_keepdim(0)?;
            let (part_mean, part_m2) = (part_mean.flatten_all()?.to_vec1::<f32>()?, part_m2.flatten_all()?.to_vec1::<f32>()?);
            let n = ((e - s) * w * per) as f64;
            for k in 0..GROUPS {
                let delta = part_mean[k] as f64 - mean[k];
                let total = count + n;
                mean[k] += delta * n / total;
                m2[k] += part_m2[k] as f64 + delta * delta * count * n / total;
            }
            count += n;
        }
        let weight = self.t(&format!("{p}.weight"))?.to_vec1::<f32>()?;
        let (mut channel_mean, mut scale) = (Vec::with_capacity(c), Vec::with_capacity(c));
        for (i, wi) in weight.iter().enumerate() {
            let k = i / per;
            channel_mean.push(mean[k] as f32);
            scale.push(((m2[k] / count + GN_EPS).sqrt().recip() * *wi as f64) as f32);
        }
        Ok(NormStats {
            mean: Tensor::from_vec(channel_mean, c, x.device())?,
            scale: Tensor::from_vec(scale, c, x.device())?,
        })
    }

    /// 用整图的统计量归一化 `x`（可以只是其中几行），可选接 SiLU；在 f32 里做，结果转回计算精度。
    fn norm_apply(&self, p: &str, x: &Tensor, stats: &NormStats, silu: bool) -> Result<Tensor> {
        let y = x
            .to_dtype(DType::F32)?
            .broadcast_sub(&stats.mean)?
            .broadcast_mul(&stats.scale)?
            .broadcast_add(self.t(&format!("{p}.bias"))?)?;
        let y = if silu { candle_nn::ops::silu(&y)? } else { y };
        Ok(y.to_dtype(self.dtype)?)
    }

    /// GroupNorm → SiLU → 3×3 卷积（四边补一行零），按条做（[`Self::conv_rows`]）。
    fn norm_conv(&self, norm: &str, conv: &str, x: &Tensor, residual: Option<&dyn Fn(usize, usize) -> Result<Tensor>>) -> Result<Tensor> {
        let (_, h, w, c) = x.dims4()?;
        let stats = self.norm_stats(norm, x)?;
        self.conv_rows(
            conv,
            (h, w, c),
            1,
            (1, 1),
            |a, b| self.norm_apply(norm, &rows(x, a, b)?, &stats, true),
            residual,
        )
    }

    fn resnet(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let h = self.norm_conv(&format!("{p}.norm1"), &format!("{p}.conv1"), x, None)?;
        let shortcut = format!("{p}.conv_shortcut");
        let has_shortcut = self.has(&format!("{shortcut}.weight"));
        let skip = |s: usize, e: usize| -> Result<Tensor> {
            let r = rows(x, s, e)?;
            if has_shortcut { self.conv1x1(&shortcut, &r) } else { Ok(r) }
        };
        self.norm_conv(&format!("{p}.norm2"), &format!("{p}.conv2"), &h, Some(&skip))
    }

    fn linear(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        Ok(x.matmul(&self.t(&format!("{p}.weight"))?.t()?)?
            .broadcast_add(self.t(&format!("{p}.bias"))?)?)
    }

    fn attention(&self, p: &str, x: &Tensor) -> Result<Tensor> {
        let (n, h, w, c) = x.dims4()?;
        let len = h * w;
        // 128² 的小图，GroupNorm 不分条也只有几十 MB。
        let norm = format!("{p}.group_norm");
        let normed = self.norm_apply(&norm, x, &self.norm_stats(&norm, x)?, false)?.reshape((len, c))?;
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
        let image = image.to_dtype(self.dtype)?;
        let (_, h, w, c) = image.dims4()?;
        let mut x = self.conv_rows("encoder.conv_in", (h, w, c), 1, (1, 1), |a, b| rows(&image, a, b), None)?;
        for i in 0..STAGES {
            let p = format!("encoder.down_blocks.{i}");
            for r in 0..2 {
                x = self.resnet(&format!("{p}.resnets.{r}"), &x)?;
            }
            let down = format!("{p}.downsamplers.0.conv");
            if self.has(&format!("{down}.weight")) {
                // 右、下各补一行零，再 stride 2。
                let (_, h, w, c) = x.dims4()?;
                let src = x;
                x = self.conv_rows(&down, (h, w, c), 2, (0, 1), |a, b| rows(&src, a, b), None)?;
            }
        }
        let x = self.mid("encoder.mid_block", &x)?;
        let x = self.norm_conv("encoder.conv_norm_out", "encoder.conv_out", &x, None)?;
        Ok(x.narrow(3, 0, LATENT_CHANNELS)?.to_dtype(DType::F32)?)
    }

    /// `[1, h, w, 16]` latent → `[1, 8h, 8w, 3]` f32，未截断。
    pub fn decode(&self, latent: &Tensor, cancel: &dyn Fn() -> bool) -> Result<Tensor> {
        let latent = latent.to_dtype(self.dtype)?;
        let (_, h, w, c) = latent.dims4()?;
        let mut x = self.conv_rows("decoder.conv_in", (h, w, c), 1, (1, 1), |a, b| rows(&latent, a, b), None)?;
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
                // 最近邻 2× 只在条里展开。
                let (_, h, w, c) = x.dims4()?;
                let src = x;
                x = self.conv_rows(&up, (2 * h, 2 * w, c), 1, (1, 1), |a, b| upsample_rows(&src, a, b), None)?;
            }
        }
        let y = self.norm_conv("decoder.conv_norm_out", "decoder.conv_out", &x, None)?;
        Ok(y.to_dtype(DType::F32)?)
    }
}

#[cfg(test)]
mod tests {
    //! `strips_match_the_whole_image` 用随机的小权重，在小图上把切得很碎的分条结果与整图的写法比。
    //!
    //! `tile_on_the_cpu` 用真权重在 CPU（f32）上编解码一块 1024²。`BAOCUT_KANDINSKY_SR_VAE_PHASE=encode|decode` 只跑一步，
    //! 好用 `/usr/bin/time -l` 分别量进程峰值；`BAOCUT_KANDINSKY_SR_VAE_SAVE=<dir>` 存下结果，`…_REF=<dir>` 与存下的比。
    //! 分条后与分条前的整图实现比：解码最大差 1.1e−4；编码平均差 3e−5（latent 平均幅度 2），26 万个值里有 33 个差过
    //! 1e−2、散在各行，是这张纹理密的图对求和顺序敏感，不是条边的问题。
    //!
    //! ```sh
    //! BAOCUT_KANDINSKY_SR_DIR=/path/to/snapshot \
    //!   cargo test --release -p model-runtime --features backend-candle --lib kandinsky_sr::candle::vae -- --ignored --nocapture
    //! ```

    use super::*;
    use std::path::PathBuf;
    use std::time::Instant;

    /// 有边缘、渐变与细纹理的合成图，`[1, side, side, 3]`，`[-1, 1]`（与 MLX 版的测试同一张）。
    fn synthetic(side: usize) -> Tensor {
        let mut data = Vec::with_capacity(side * side * 3);
        for y in 0..side {
            for x in 0..side {
                let (fx, fy) = (x as f32 / side as f32, y as f32 / side as f32);
                let checker = if (x / 64 + y / 64) % 2 == 0 { 0.4 } else { -0.4 };
                data.push((fx * 2.0 - 1.0) * 0.5 + checker * 0.5);
                data.push(((x as f32 * 0.21).sin() * (y as f32 * 0.13).cos()) * 0.8);
                data.push(((fx - 0.5).hypot(fy - 0.5) * 40.0).sin() * 0.6);
            }
        }
        Tensor::from_vec(data, (1, side, side, 3), &Device::Cpu).unwrap()
    }

    /// 种子固定的 `[-1, 1)` 伪随机张量。
    fn noise(shape: &[usize], seed: u64) -> Tensor {
        let mut state = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let data: Vec<f32> = (0..shape.iter().product::<usize>())
            .map(|_| {
                state = state.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
                (state >> 40) as f32 / (1u64 << 23) as f32 - 1.0
            })
            .collect();
        Tensor::from_vec(data, shape, &Device::Cpu).unwrap()
    }

    /// 一个 GroupNorm、一个 3×3 卷积与一个 1×1 捷径的小 VAE；`band` 小到每条只有一两行。
    fn tiny(c: usize, out: usize, band: usize) -> Vae {
        let mut w = HashMap::new();
        // GroupNorm 的输入带个偏移，Chan 合并要扛得住均值大的情形。
        w.insert("n.weight".into(), (noise(&[c], 1) + 1.5).unwrap());
        w.insert("n.bias".into(), noise(&[c], 2));
        w.insert("conv.weight".into(), (noise(&[out, 3, 3, c], 3) * 0.1).unwrap());
        w.insert("conv.bias".into(), noise(&[out], 4));
        w.insert("short.weight".into(), (noise(&[out, 1, 1, c], 5) * 0.1).unwrap());
        w.insert("short.bias".into(), noise(&[out], 6));
        Vae {
            w,
            dtype: DType::F32,
            band,
        }
    }

    /// 整图的 GroupNorm(32) + SiLU，照分条之前的写法。
    fn whole_norm(vae: &Vae, x: &Tensor) -> Tensor {
        let (n, h, w, c) = x.dims4().unwrap();
        let g = x.reshape((n, h * w, GROUPS, c / GROUPS)).unwrap();
        let mean = g.mean_keepdim(3).unwrap().mean_keepdim(1).unwrap();
        let centered = g.broadcast_sub(&mean).unwrap();
        let var = centered.sqr().unwrap().mean_keepdim(3).unwrap().mean_keepdim(1).unwrap();
        let y = centered
            .broadcast_div(&(var + GN_EPS).unwrap().sqrt().unwrap())
            .unwrap()
            .reshape((n, h, w, c))
            .unwrap()
            .broadcast_mul(vae.t("n.weight").unwrap())
            .unwrap()
            .broadcast_add(vae.t("n.bias").unwrap())
            .unwrap();
        candle_nn::ops::silu(&y).unwrap()
    }

    fn max_diff(a: &Tensor, b: &Tensor) -> f32 {
        assert_eq!(a.dims(), b.dims());
        (a - b).unwrap().abs().unwrap().max_all().unwrap().to_scalar::<f32>().unwrap()
    }

    #[test]
    fn strips_match_the_whole_image() {
        let (h, w, c, out) = (13, 9, 64, 32);
        let x = (noise(&[1, h, w, c], 7) * 3.0).unwrap().affine(1.0, 20.0).unwrap();
        let skip = |vae: &Vae, x: &Tensor| {
            conv_nhwc(x, vae.t("short.weight").unwrap(), 0, 1)
                .unwrap()
                .broadcast_add(vae.t("short.bias").unwrap())
                .unwrap()
        };
        let whole = |vae: &Vae, x: &Tensor, pad: usize, stride: usize| {
            conv_nhwc(x, vae.t("conv.weight").unwrap(), pad, stride)
                .unwrap()
                .broadcast_add(vae.t("conv.bias").unwrap())
                .unwrap()
        };
        let one = tiny(c, out, BAND_ELEMS);
        for band in [w * 9 * c, 2 * w * 9 * c + 1, BAND_ELEMS] {
            let vae = tiny(c, out, band);
            // GroupNorm → SiLU → 3×3 卷积，加 1×1 捷径的残差（ResNet 的后半）。
            let residual = |s: usize, e: usize| -> Result<Tensor> { vae.conv1x1("short", &rows(&x, s, e)?) };
            let ours = vae.norm_conv("n", "conv", &x, Some(&residual)).unwrap();
            let reference = (skip(&one, &x) + whole(&one, &whole_norm(&one, &x), 1, 1)).unwrap();
            assert!(
                max_diff(&ours, &reference) < 1e-4,
                "norm conv, band {band}: {}",
                max_diff(&ours, &reference)
            );

            // 编码器的下采样：右、下补一行零再 stride 2（奇数的高也对）。
            let ours = vae.conv_rows("conv", (h, w, c), 2, (0, 1), |a, b| rows(&x, a, b), None).unwrap();
            let padded = x.pad_with_zeros(1, 0, 1).unwrap().pad_with_zeros(2, 0, 1).unwrap();
            assert!(max_diff(&ours, &whole(&one, &padded, 0, 2)) < 1e-4, "downsample, band {band}");

            // 解码器的上采样：最近邻 2× 再 3×3 卷积。
            let ours = vae
                .conv_rows("conv", (2 * h, 2 * w, c), 1, (1, 1), |a, b| upsample_rows(&x, a, b), None)
                .unwrap();
            let doubled = x
                .reshape((1, h, 1, w, 1, c))
                .unwrap()
                .broadcast_as((1, h, 2, w, 2, c))
                .unwrap()
                .contiguous()
                .unwrap()
                .reshape((1, 2 * h, 2 * w, c))
                .unwrap();
            assert!(max_diff(&ours, &whole(&one, &doubled, 1, 1)) < 1e-4, "upsample, band {band}");
        }
    }

    #[test]
    #[ignore = "needs BAOCUT_KANDINSKY_SR_DIR"]
    fn tile_on_the_cpu() {
        let Some(dir) = std::env::var_os("BAOCUT_KANDINSKY_SR_DIR") else {
            println!("skipped: BAOCUT_KANDINSKY_SR_DIR not set");
            return;
        };
        let files: Vec<PathBuf> = std::fs::read_dir(Path::new(&dir).join("vae"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "safetensors"))
            .collect();
        let vae = Vae::load(&files.iter().map(PathBuf::as_path).collect::<Vec<_>>(), &Device::Cpu, DType::F32).unwrap();
        let phase = std::env::var("BAOCUT_KANDINSKY_SR_VAE_PHASE").unwrap_or_default();
        let save = std::env::var_os("BAOCUT_KANDINSKY_SR_VAE_SAVE").map(PathBuf::from);
        let reference = std::env::var_os("BAOCUT_KANDINSKY_SR_VAE_REF").map(PathBuf::from);
        let check = |name: &str, t: &Tensor| {
            if let Some(dir) = &save {
                t.save_safetensors(name, dir.join(format!("{name}.safetensors"))).unwrap();
            }
            if let Some(dir) = &reference {
                let r = candle_core::safetensors::load(dir.join(format!("{name}.safetensors")), &Device::Cpu).unwrap();
                let diff = (t - &r[name]).unwrap().abs().unwrap();
                let max = diff.max_all().unwrap().to_scalar::<f32>().unwrap();
                let mean = diff.mean_all().unwrap().to_scalar::<f32>().unwrap();
                println!("{name} vs reference: max |Δ| {max:.2e}, mean |Δ| {mean:.2e}");
            }
        };
        if phase != "decode" {
            let started = Instant::now();
            let latent = vae.encode(&synthetic(1024)).unwrap();
            println!("encode 1024²: {:.1}s", started.elapsed().as_secs_f64());
            check("latent", &latent);
        }
        if phase != "encode" {
            // 解码的输入固定：同一张图的 latent 缩到 latent 的量级，免得编码的误差混进来。
            let latent = (synthetic(128).repeat((1, 1, 1, 6)).unwrap().narrow(3, 0, LATENT_CHANNELS).unwrap() * 2.0).unwrap();
            let started = Instant::now();
            let decoded = vae.decode(&latent, &|| false).unwrap();
            println!("decode 128² → 1024²: {:.1}s", started.elapsed().as_secs_f64());
            check("decoded", &decoded);
        }
    }
}
