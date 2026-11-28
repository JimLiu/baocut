//! FLUX.1 的 AutoencoderKL（diffusers），NHWC，bf16：编码器取均值（`latent_dist.mode()`），解码器出 `[-1, 1]` 的 RGB。
//!
//! 结构：通道 128 / 256 / 512 / 512，编码每级 2 个 ResNet、解码每级 3 个，GroupNorm(32, eps 1e-6) + SiLU；下采样先在
//! 右、下各补一行零再 stride 2 卷积，上采样是最近邻 2× 再 3×3 卷积；中间块 = ResNet → 单头自注意力 → ResNet。没有
//! (post_)quant_conv。GroupNorm 的统计在 f32 里算（同 PyTorch 对 bf16 的累加精度），输出回 bf16。

use anyhow::{Context, Result, bail};
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, Dtype, fast, nn, ops};
use std::collections::HashMap;
use std::path::Path;

const CHANNELS: [i32; 4] = [128, 256, 512, 512];
const GROUPS: i32 = 32;
const GN_EPS: f32 = 1e-6;
pub const LATENT_CHANNELS: i32 = 16;

type Weights = HashMap<String, Array>;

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

    /// 归一化后可选接 SiLU（ResNet 与出口都是 norm → SiLU），融在 f32 里少一次 bf16 往返。
    fn forward(&self, x: &Array, silu: bool) -> Result<Array> {
        let s = x.shape().to_vec();
        let c = s[3];
        let g = x.as_dtype(Dtype::Float32)?.reshape(&[s[0], s[1] * s[2], GROUPS, c / GROUPS])?;
        let mean = g.mean_axes(&[1, 3], true)?;
        let centered = g.subtract(&mean)?;
        let var = centered.square()?.mean_axes(&[1, 3], true)?;
        let y = centered
            .multiply(&ops::rsqrt(&var.add(Array::from_f32(GN_EPS))?)?)?
            .reshape(&s)?
            .multiply(&self.w)?
            .add(&self.b)?;
        let y = if silu { nn::silu(&y)? } else { y };
        Ok(y.as_dtype(Dtype::Bfloat16)?)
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

    fn forward(&self, x: &Array) -> Result<Array> {
        let h = self.conv1.forward(&self.norm1.forward(x, true)?)?;
        let h = self.conv2.forward(&self.norm2.forward(&h, true)?)?;
        let skip = match &self.shortcut {
            Some(c) => c.forward(x)?,
            None => x.clone(),
        };
        Ok(skip.add(&h)?)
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
        let mut x = self.enc_in.forward(&image.as_dtype(Dtype::Bfloat16)?)?;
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
        let moments = self.enc_out.forward(&self.enc_norm.forward(&x, true)?)?;
        let mean = moments.index((.., .., .., ..LATENT_CHANNELS)).as_dtype(Dtype::Float32)?;
        mean.eval()?;
        Ok(mean)
    }

    /// `[1, h, w, 16]` latent → `[1, 8h, 8w, 3]` f32，未截断（大致在 `[-1, 1]`）。
    pub fn decode(&self, latent: &Array) -> Result<Array> {
        let mut x = self.dec_in.forward(&latent.as_dtype(Dtype::Bfloat16)?)?;
        x.eval()?;
        x = self.dec_mid.forward(&x)?;
        for stage in &self.dec_stages {
            x = stage.run_resnets(x)?;
            if let Some(up) = &stage.resample {
                x = up.forward(&upsample2x(&x)?)?;
                x.eval()?;
            }
        }
        let y = self.dec_out.forward(&self.dec_norm.forward(&x, true)?)?.as_dtype(Dtype::Float32)?;
        y.eval()?;
        Ok(y)
    }
}
