//! FLUX.1 的 AutoencoderKL（diffusers），NHWC，按权重的类型算（模型包里是 bf16；测试拿 f32 权重当参考）：编码器取均值（`latent_dist.mode()`），解码器出 `[-1, 1]` 的 RGB。
//!
//! 结构：通道 128 / 256 / 512 / 512，编码每级 2 个 ResNet、解码每级 3 个，GroupNorm(32, eps 1e-6) + SiLU；下采样先在
//! 右、下各补一行零再 stride 2 卷积，上采样是最近邻 2× 再 3×3 卷积；中间块 = ResNet → 单头自注意力 → ResNet。没有
//! (post_)quant_conv。GroupNorm 的统计在 f32 里算（同 PyTorch 对 bf16 的累加精度），输出回输入的类型。
//!
//! 显存：1024² 一块里最大的特征图是 1024²×256（bf16 512 MB），但整图做 GroupNorm 的 f32 中间量和 MLX 3×3 卷积的
//! Winograd 变换缓冲（约输入、输出各 1.8 倍）会把解码峰值推到 7.6 GiB，编码 4.4 GiB。所以 ResNet、上采样与出口卷积
//! 按行分条（[`strips`]）：GroupNorm 先逐条累加统计量，归一化、SiLU 与卷积再逐条做，每条多带卷积半径那么多行邻边，
//! 临时缓冲只有一条大小。结果与整图做只差浮点求和顺序。

use anyhow::{Context, Result, bail};
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, Dtype, fast, nn, ops};
use std::collections::HashMap;
use std::path::Path;

const CHANNELS: [i32; 4] = [128, 256, 512, 512];
const GROUPS: i32 = 32;
const GN_EPS: f32 = 1e-6;
pub const LATENT_CHANNELS: i32 = 16;

/// 分条时一条卷积输入的元素上限（bf16 32 MB）：1024² 的 256 通道图分 16 条，128² 的图不分。
const STRIP_ELEMENTS: i32 = 1 << 24;

type Weights = HashMap<String, Array>;

/// 把 `[1, h, w, c]` 的 `h` 行切成 `[s, e)`，每条最多 `STRIP_ELEMENTS / (w·c)` 行、至少 8 行。
fn strips(h: i32, w: i32, c: i32) -> Vec<(i32, i32)> {
    let step = (STRIP_ELEMENTS / (w * c).max(1)).max(8);
    (0..h).step_by(step as usize).map(|s| (s, (s + step).min(h))).collect()
}

/// NHWC 的第 `s..e` 行。
fn rows(x: &Array, s: i32, e: i32) -> Array {
    x.index((.., s..e, .., ..))
}

fn take(map: &mut Weights, key: &str) -> Result<Array> {
    map.remove(key).with_context(|| format!("missing weight {key}"))
}

struct Conv {
    /// `[O, kh, kw, C]`（加载时从 PyTorch 的 `[O, C, kh, kw]` 转过来）。
    w: Array,
    b: Array,
    pad: i32,
}

impl Conv {
    fn load(map: &mut Weights, p: &str, pad: i32) -> Result<Self> {
        let w = take(map, &format!("{p}.weight"))?;
        if w.ndim() != 4 {
            bail!("{p}.weight is not a 2D convolution");
        }
        Ok(Self {
            w: w.transpose_axes(&[0, 2, 3, 1])?,
            b: take(map, &format!("{p}.bias"))?,
            pad,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        self.forward_strided(x, 1)
    }

    fn forward_strided(&self, x: &Array, stride: i32) -> Result<Array> {
        Ok(ops::conv2d(x, &self.w, (stride, stride), (self.pad, self.pad), None, None)?.add(&self.b)?)
    }

    /// stride 1 的卷积按行分条做。`input(s, e)` 给出卷积输入（前处理已做完）的第 `s..e` 行，`(h, w, c)` 是整张输入的尺寸；
    /// 每条多取上下 `pad` 行邻边，只在整图边上补零，所以和整图卷积一致。`residual(s, e)` 是加到输出第 `s..e` 行上的残差。
    fn forward_rows(
        &self,
        (h, w, c): (i32, i32, i32),
        input: impl Fn(i32, i32) -> Result<Array>,
        residual: Option<&dyn Fn(i32, i32) -> Result<Array>>,
    ) -> Result<Array> {
        let p = self.pad;
        let mut parts = Vec::new();
        for (s, e) in strips(h, w, c) {
            let (s0, e0) = ((s - p).max(0), (e + p).min(h));
            let mut x = input(s0, e0)?;
            if p > 0 {
                x = ops::pad(&x, &[(0, 0), (p - (s - s0), p - (e0 - e)), (p, p), (0, 0)], None, None)?;
            }
            let mut y = ops::conv2d(&x, &self.w, (1, 1), (0, 0), None, None)?.add(&self.b)?;
            if let Some(residual) = residual {
                y = residual(s, e)?.add(&y)?;
            }
            y.eval()?;
            parts.push(y);
        }
        let out = if parts.len() == 1 {
            parts.pop().expect("one strip")
        } else {
            ops::concatenate_axis(&parts, 1)?
        };
        out.eval()?;
        Ok(out)
    }

    fn arrays(&self) -> [&Array; 2] {
        [&self.w, &self.b]
    }
}

struct Linear {
    w: Array,
    b: Array,
}

impl Linear {
    fn load(map: &mut Weights, p: &str) -> Result<Self> {
        Ok(Self {
            w: take(map, &format!("{p}.weight"))?,
            b: take(map, &format!("{p}.bias"))?,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        Ok(ops::matmul(x, self.w.t())?.add(&self.b)?)
    }

    fn arrays(&self) -> [&Array; 2] {
        [&self.w, &self.b]
    }
}

struct GroupNorm {
    w: Array,
    b: Array,
}

impl GroupNorm {
    fn load(map: &mut Weights, p: &str) -> Result<Self> {
        Ok(Self {
            w: take(map, &format!("{p}.weight"))?.as_dtype(Dtype::Float32)?,
            b: take(map, &format!("{p}.bias"))?.as_dtype(Dtype::Float32)?,
        })
    }

    /// 整图每组的均值与 `rstd · weight`，展开成逐通道的 `[C]` f32。按 [`strips`] 逐条在 f32 里算条内均值与中心化平方和，
    /// 再按 Chan 的并行公式合并（不用 E[x²] − E[x]²，免得均值大时相消）。
    fn stats(&self, x: &Array) -> Result<(Array, Array)> {
        let (h, w, c) = (x.dim(1), x.dim(2), x.dim(3));
        let per = c / GROUPS;
        let mut parts = Vec::new();
        for (s, e) in strips(h, w, c) {
            let g = rows(x, s, e).as_dtype(Dtype::Float32)?.reshape(&[1, (e - s) * w, GROUPS, per])?;
            let mean = g.mean_axes(&[1, 3], true)?;
            let m2 = g.subtract(&mean)?.square()?.sum_axes(&[1, 3], true)?;
            mlx_rs::transforms::eval([&mean, &m2])?;
            parts.push((Array::from_f32(((e - s) * w * per) as f32), mean, m2));
        }
        let total = Array::from_f32((h * w * per) as f32);
        let mut mean = Array::from_f32(0.0);
        for (n, m, _) in &parts {
            mean = mean.add(&m.multiply(n)?)?;
        }
        let mean = mean.divide(&total)?;
        let mut m2 = Array::from_f32(0.0);
        for (n, m, q) in &parts {
            m2 = m2.add(q)?.add(&m.subtract(&mean)?.square()?.multiply(n)?)?;
        }
        let rstd = ops::rsqrt(&m2.divide(&total)?.add(Array::from_f32(GN_EPS))?)?;
        let per_channel = |a: &Array| -> Result<Array> { Ok(ops::broadcast_to(a, &[1, 1, GROUPS, per])?.reshape(&[c])?) };
        let mean = per_channel(&mean)?;
        let scale = per_channel(&rstd)?.multiply(&self.w)?;
        mlx_rs::transforms::eval([&mean, &scale])?;
        Ok((mean, scale))
    }

    /// 用 [`Self::stats`] 的整图统计量归一化 `x`（可以只是其中几行），可选接 SiLU（ResNet 与出口都是 norm → SiLU），
    /// 融在 f32 里少一次 bf16 往返。
    fn apply(&self, x: &Array, (mean, scale): &(Array, Array), silu: bool) -> Result<Array> {
        let y = x.as_dtype(Dtype::Float32)?.subtract(mean)?.multiply(scale)?.add(&self.b)?;
        let y = if silu { nn::silu(&y)? } else { y };
        Ok(y.as_dtype(x.dtype())?)
    }

    fn forward(&self, x: &Array, silu: bool) -> Result<Array> {
        self.apply(x, &self.stats(x)?, silu)
    }

    fn arrays(&self) -> [&Array; 2] {
        [&self.w, &self.b]
    }
}

struct ResNet {
    norm1: GroupNorm,
    conv1: Conv,
    norm2: GroupNorm,
    conv2: Conv,
    shortcut: Option<Conv>,
}

impl ResNet {
    fn load(map: &mut Weights, p: &str) -> Result<Self> {
        let shortcut = format!("{p}.conv_shortcut");
        Ok(Self {
            norm1: GroupNorm::load(map, &format!("{p}.norm1"))?,
            conv1: Conv::load(map, &format!("{p}.conv1"), 1)?,
            norm2: GroupNorm::load(map, &format!("{p}.norm2"))?,
            conv2: Conv::load(map, &format!("{p}.conv2"), 1)?,
            shortcut: if map.contains_key(&format!("{shortcut}.weight")) {
                Some(Conv::load(map, &shortcut, 0)?)
            } else {
                None
            },
        })
    }

    /// norm1 → SiLU → conv1 → norm2 → SiLU → conv2，加（可能过 1×1 的）输入；两次卷积都按行分条。
    fn forward(&self, x: &Array) -> Result<Array> {
        let (height, width) = (x.dim(1), x.dim(2));
        let n1 = self.norm1.stats(x)?;
        let h = self.conv1.forward_rows(
            (height, width, x.dim(3)),
            |s, e| self.norm1.apply(&rows(x, s, e), &n1, true),
            None,
        )?;
        let n2 = self.norm2.stats(&h)?;
        let skip = |s: i32, e: i32| -> Result<Array> {
            let x = rows(x, s, e);
            match &self.shortcut {
                Some(c) => c.forward(&x),
                None => Ok(x),
            }
        };
        self.conv2.forward_rows(
            (height, width, h.dim(3)),
            |s, e| self.norm2.apply(&rows(&h, s, e), &n2, true),
            Some(&skip),
        )
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut out: Vec<&Array> = Vec::new();
        out.extend(self.norm1.arrays());
        out.extend(self.conv1.arrays());
        out.extend(self.norm2.arrays());
        out.extend(self.conv2.arrays());
        if let Some(c) = &self.shortcut {
            out.extend(c.arrays());
        }
        out
    }
}

struct Attention {
    norm: GroupNorm,
    q: Linear,
    k: Linear,
    v: Linear,
    out: Linear,
}

impl Attention {
    fn load(map: &mut Weights, p: &str) -> Result<Self> {
        Ok(Self {
            norm: GroupNorm::load(map, &format!("{p}.group_norm"))?,
            q: Linear::load(map, &format!("{p}.to_q"))?,
            k: Linear::load(map, &format!("{p}.to_k"))?,
            v: Linear::load(map, &format!("{p}.to_v"))?,
            out: Linear::load(map, &format!("{p}.to_out.0"))?,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let s = x.shape().to_vec();
        let c = s[3];
        let h = self.norm.forward(x, false)?.reshape(&[1, 1, s[1] * s[2], c])?;
        let o = fast::scaled_dot_product_attention(
            &self.q.forward(&h)?,
            &self.k.forward(&h)?,
            &self.v.forward(&h)?,
            1.0 / (c as f32).sqrt(),
            None::<fast::ScaledDotProductAttentionMask<'_>>,
            None,
        )?;
        Ok(self.out.forward(&o)?.reshape(&s)?.add(x)?)
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut out: Vec<&Array> = self.norm.arrays().to_vec();
        for l in [&self.q, &self.k, &self.v, &self.out] {
            out.extend(l.arrays());
        }
        out
    }
}

struct Mid {
    res0: ResNet,
    attn: Attention,
    res1: ResNet,
}

impl Mid {
    fn load(map: &mut Weights, p: &str) -> Result<Self> {
        Ok(Self {
            res0: ResNet::load(map, &format!("{p}.resnets.0"))?,
            attn: Attention::load(map, &format!("{p}.attentions.0"))?,
            res1: ResNet::load(map, &format!("{p}.resnets.1"))?,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let x = self.res0.forward(x)?;
        x.eval()?;
        let x = self.attn.forward(&x)?;
        x.eval()?;
        let x = self.res1.forward(&x)?;
        x.eval()?;
        Ok(x)
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut out = self.res0.arrays();
        out.extend(self.attn.arrays());
        out.extend(self.res1.arrays());
        out
    }
}

struct Stage {
    resnets: Vec<ResNet>,
    /// 编码器的下采样或解码器的上采样卷积；最后一级没有。
    resample: Option<Conv>,
}

impl Stage {
    fn load(map: &mut Weights, p: &str, resnets: usize, resample: &str, resample_pad: i32) -> Result<Self> {
        let r = format!("{p}.{resample}.0.conv");
        Ok(Self {
            resnets: (0..resnets)
                .map(|i| ResNet::load(map, &format!("{p}.resnets.{i}")))
                .collect::<Result<_>>()?,
            resample: if map.contains_key(&format!("{r}.weight")) {
                Some(Conv::load(map, &r, resample_pad)?)
            } else {
                None
            },
        })
    }

    fn run_resnets(&self, mut x: Array) -> Result<Array> {
        for r in &self.resnets {
            x = r.forward(&x)?;
            x.eval()?;
        }
        Ok(x)
    }

    fn arrays(&self) -> Vec<&Array> {
        let mut out: Vec<&Array> = self.resnets.iter().flat_map(ResNet::arrays).collect();
        if let Some(c) = &self.resample {
            out.extend(c.arrays());
        }
        out
    }
}

/// 最近邻 2×。
fn upsample2x(x: &Array) -> Result<Array> {
    let (h, w, c) = (x.dim(1), x.dim(2), x.dim(3));
    let y = ops::broadcast_to(&x.reshape(&[1, h, 1, w, 1, c])?, &[1, h, 2, w, 2, c])?;
    Ok(y.reshape(&[1, 2 * h, 2 * w, c])?)
}

pub struct Vae {
    enc_in: Conv,
    enc_stages: Vec<Stage>,
    enc_mid: Mid,
    enc_norm: GroupNorm,
    enc_out: Conv,
    dec_in: Conv,
    dec_mid: Mid,
    dec_stages: Vec<Stage>,
    dec_norm: GroupNorm,
    dec_out: Conv,
}

impl Vae {
    pub fn load(files: &[&Path]) -> Result<Self> {
        let mut map = Weights::new();
        for f in files {
            for (k, v) in Array::load_safetensors(f).with_context(|| format!("read {}", f.display()))? {
                map.insert(k, v);
            }
        }
        let m = &mut map;
        let vae = Self {
            enc_in: Conv::load(m, "encoder.conv_in", 1)?,
            enc_stages: (0..CHANNELS.len())
                .map(|i| Stage::load(m, &format!("encoder.down_blocks.{i}"), 2, "downsamplers", 0))
                .collect::<Result<_>>()?,
            enc_mid: Mid::load(m, "encoder.mid_block")?,
            enc_norm: GroupNorm::load(m, "encoder.conv_norm_out")?,
            enc_out: Conv::load(m, "encoder.conv_out", 1)?,
            dec_in: Conv::load(m, "decoder.conv_in", 1)?,
            dec_mid: Mid::load(m, "decoder.mid_block")?,
            dec_stages: (0..CHANNELS.len())
                .map(|i| Stage::load(m, &format!("decoder.up_blocks.{i}"), 3, "upsamplers", 1))
                .collect::<Result<_>>()?,
            dec_norm: GroupNorm::load(m, "decoder.conv_norm_out")?,
            dec_out: Conv::load(m, "decoder.conv_out", 1)?,
        };
        if !map.is_empty() {
            let mut extra: Vec<_> = map.keys().cloned().collect();
            extra.sort();
            bail!("unexpected VAE weights: {}", extra[..extra.len().min(5)].join(", "));
        }
        if vae.enc_stages.iter().filter(|s| s.resample.is_some()).count() != CHANNELS.len() - 1
            || vae.dec_stages.iter().filter(|s| s.resample.is_some()).count() != CHANNELS.len() - 1
        {
            bail!("unexpected VAE layout");
        }
        let mut arrays: Vec<&Array> = Vec::new();
        arrays.extend(vae.enc_in.arrays());
        arrays.extend(vae.enc_stages.iter().flat_map(Stage::arrays));
        arrays.extend(vae.enc_mid.arrays());
        arrays.extend(vae.enc_norm.arrays());
        arrays.extend(vae.enc_out.arrays());
        arrays.extend(vae.dec_in.arrays());
        arrays.extend(vae.dec_mid.arrays());
        arrays.extend(vae.dec_stages.iter().flat_map(Stage::arrays));
        arrays.extend(vae.dec_norm.arrays());
        arrays.extend(vae.dec_out.arrays());
        for a in arrays {
            a.eval()?;
        }
        Ok(vae)
    }

    /// `[1, H, W, 3]` 的 `[-1, 1]`（任意浮点类型）→ `[1, H/8, W/8, 16]` f32 的后验均值。
    pub fn encode(&self, image: &Array) -> Result<Array> {
        let mut x = self.enc_in.forward(&image.as_dtype(self.enc_in.w.dtype())?)?;
        x.eval()?;
        for stage in &self.enc_stages {
            x = stage.run_resnets(x)?;
            if let Some(down) = &stage.resample {
                let padded = ops::pad(&x, &[(0, 0), (0, 1), (0, 1), (0, 0)], None, None)?;
                x = down.forward_strided(&padded, 2)?;
                x.eval()?;
            }
        }
        let x = self.enc_mid.forward(&x)?;
        let moments = self.enc_out.forward(&self.enc_norm.forward(&x, true)?)?; // 128² 的小图，不用分条
        let mean = moments.index((.., .., .., ..LATENT_CHANNELS)).as_dtype(Dtype::Float32)?;
        mean.eval()?;
        Ok(mean)
    }

    /// `[1, h, w, 16]` latent → `[1, 8h, 8w, 3]` f32，未截断（大致在 `[-1, 1]`）。
    pub fn decode(&self, latent: &Array) -> Result<Array> {
        let mut x = self.dec_in.forward(&latent.as_dtype(self.dec_in.w.dtype())?)?;
        x.eval()?;
        x = self.dec_mid.forward(&x)?;
        for stage in &self.dec_stages {
            x = stage.run_resnets(x)?;
            if let Some(up) = &stage.resample {
                // 上采样后的第 s..e 行只用到原图第 s/2..⌈e/2⌉ 行：逐条放大再卷，不留整张 4 倍大的中间图。
                let (h, w, c) = (x.dim(1), x.dim(2), x.dim(3));
                let src = x;
                x = up.forward_rows(
                    (2 * h, 2 * w, c),
                    |s, e| {
                        let lo = s / 2;
                        let big = upsample2x(&rows(&src, lo, (e + 1) / 2))?;
                        Ok(rows(&big, s - 2 * lo, e - 2 * lo))
                    },
                    None,
                )?;
            }
        }
        let norm = self.dec_norm.stats(&x)?;
        let y = self
            .dec_out
            .forward_rows(
                (x.dim(1), x.dim(2), x.dim(3)),
                |s, e| self.dec_norm.apply(&rows(&x, s, e), &norm, true),
                None,
            )?
            .as_dtype(Dtype::Float32)?;
        y.eval()?;
        Ok(y)
    }
}

#[cfg(test)]
mod tests {
    //! 真权重量 VAE 编解码一块 1024² 的 MLX 峰值与耗时，并拿同一份权重转 f32 的整条结果当参考量 bf16 的精度。
    //!
    //! ```sh
    //! BAOCUT_KANDINSKY_SR_DIR=/path/to/snapshot \
    //!   cargo test --release -p model-runtime --lib kandinsky_sr::vae -- --ignored --nocapture
    //! ```

    use super::*;
    use mlx_rs::memory;
    use std::path::PathBuf;
    use std::time::Instant;

    const GIB: f64 = (1u64 << 30) as f64;

    /// 有边缘、渐变与细纹理的合成图，`[1, side, side, 3]`，`[-1, 1]`。
    fn synthetic(side: usize) -> Array {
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
        Array::from_slice(&data, &[1, side as i32, side as i32, 3])
    }

    fn measure<T>(label: &str, f: impl FnOnce() -> T) -> T {
        memory::clear_cache();
        memory::reset_peak_memory();
        let base = memory::get_active_memory();
        let started = Instant::now();
        let out = f();
        println!(
            "{label}: {:.2}s, peak above resident {:.2} GiB, cache {:.2} GiB",
            started.elapsed().as_secs_f64(),
            (memory::get_peak_memory() - base) as f64 / GIB,
            memory::get_cache_memory() as f64 / GIB,
        );
        out
    }

    /// 相对误差 mean|Δ| / mean|ref|，和像素域（`[-1, 1]`，幅度 2）的 PSNR。
    fn compare(label: &str, ours: &Array, reference: &Array) -> (f32, f32) {
        let diff = ours.subtract(reference).unwrap().abs().unwrap();
        let max = diff.max(None).unwrap().item::<f32>();
        let relative = diff.mean(None).unwrap().item::<f32>() / reference.abs().unwrap().mean(None).unwrap().item::<f32>();
        let mse = diff.square().unwrap().mean(None).unwrap().item::<f32>();
        let db = 10.0 * (4.0 / mse).log10();
        println!("{label}: max |Δ| {max:.4}, relative {relative:.5}, PSNR {db:.2} dB");
        (relative, db)
    }

    #[test]
    #[ignore = "needs BAOCUT_KANDINSKY_SR_DIR"]
    fn tile_peak_memory() {
        let Some(dir) = std::env::var_os("BAOCUT_KANDINSKY_SR_DIR") else {
            println!("skipped: BAOCUT_KANDINSKY_SR_DIR not set");
            return;
        };
        let files: Vec<PathBuf> = std::fs::read_dir(Path::new(&dir).join("vae"))
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.extension().is_some_and(|e| e == "safetensors"))
            .collect();
        let vae = Vae::load(&files.iter().map(PathBuf::as_path).collect::<Vec<_>>()).unwrap();
        println!("VAE resident {:.2} GiB", memory::get_active_memory() as f64 / GIB);

        let image = synthetic(1024);
        image.eval().unwrap();
        let latent = measure("encode 1024²", || vae.encode(&image).unwrap());
        let decoded = measure("decode 1024²", || vae.decode(&latent).unwrap());

        // 参考：同一份权重转 f32 整条跑一遍（f32 下分条与整图只差求和顺序）。解码量的是同一个 latent。
        let f32_path = std::env::temp_dir().join(format!("baocut-kandinsky-vae-f32-{}.safetensors", std::process::id()));
        let mut weights = HashMap::new();
        for f in &files {
            for (k, v) in Array::load_safetensors(f).unwrap() {
                weights.insert(k, v.as_dtype(Dtype::Float32).unwrap());
            }
        }
        Array::save_safetensors(&weights, None, &f32_path).unwrap();
        drop(weights);
        let vae32 = Vae::load(&[f32_path.as_path()]).unwrap();
        std::fs::remove_file(&f32_path).unwrap();
        let (encode_error, _) = compare("encode bf16 vs f32", &latent, &vae32.encode(&image).unwrap());
        let (_, decode_db) = compare("decode bf16 vs f32", &decoded, &vae32.decode(&latent).unwrap());
        // 分条前的整图 bf16 实现在这张图上：编码相对误差 0.0837、解码 52.86 dB（分条后 0.0839、52.84 dB）。
        // 这张图纹理密，bf16 编码误差比真实照片（2–4%）大。
        assert!(encode_error < 0.1, "encode relative error {encode_error:.4} vs f32");
        assert!(decode_db > 50.0, "decode PSNR {decode_db:.2} dB vs f32");
    }
}

