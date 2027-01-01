//! Stem Fission 的分离网络：把每帧频谱压成若干频带的 token，沿时间与频带交替做注意力，再展开成复数掩码。
//!
//! 移植自 stem-fission（MIT License，Copyright (c) Meta Platforms, Inc. and affiliates）的 `stem_fission/{separator,rotary}.py`。
//! 修改：以 Rust 与 MLX 重写，一次一段（没有批的维度）；STFT、掩码相乘与逆变换在 CPU 上按声道并行。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

use anyhow::{Context, Result, anyhow, ensure};
use mlx_rs::fast::{self, ScaledDotProductAttentionMask};
use mlx_rs::{Array, Dtype, nn, ops};

use super::encoder::FEATURE_DIM;
use super::weights::{Conv2d, Depthwise, Linear, RmsNorm, Weights};
use super::{BINS, HOP, N_FFT, NetworkConfig};
use crate::backend::mlx::qwen3::gelu_same_dtype;
use crate::separate::stft::{Complex32, Spectrogram, Spectrum};

const HEAD_DIM: i32 = 64;
const CHANNELS: usize = 2;
const TOKEN_EPS: f32 = 1e-24;
const SPECTRAL_EPS: f32 = 1e-6;
/// 频谱注意力一次算多少帧。这一步每帧上千个频点，整段一起算时占了峰值内存的大半；帧与帧之间互不相干，分开算结果一样。
const SPECTRAL_FRAMES: i32 = 160;

/// 带旋转位置编码的自注意力，每个头的输出另有一个门。
struct Attention {
    heads: i32,
    norm: RmsNorm,
    qkv: Linear,
    gate: Linear,
    out: Linear,
    value_gain: Option<Array>,
}

impl Attention {
    fn load(weights: &Weights, prefix: &str, config: &NetworkConfig) -> Result<Self> {
        let (dim, heads) = (config.dim, config.heads);
        let name = |part: &str| format!("{prefix}.{part}");
        Ok(Self {
            heads,
            norm: weights.rms_norm(&name("norm"), dim, TOKEN_EPS)?,
            qkv: weights.linear(&name("qkv"), dim, 3 * heads * HEAD_DIM, false)?,
            gate: weights.linear(&name("gate"), dim, heads, true)?,
            out: weights.linear(&name("out"), heads * HEAD_DIM, dim, false)?,
            value_gain: config
                .value_gain
                .then(|| weights.take(&name("value_gain"), &[heads, 1, 1]))
                .transpose()?,
        })
    }

    /// `[序列, token, dim]`。
    fn forward(&self, x: &Array) -> Result<Array> {
        let (batch, tokens) = (x.dim(0), x.dim(1));
        let x = self.norm.forward(x)?;
        let qkv = self
            .qkv
            .forward(&x)?
            .reshape(&[batch, tokens, 3, self.heads, HEAD_DIM])?
            .transpose_axes(&[2, 0, 3, 1, 4])?;
        let parts = qkv.split(3, 0)?;
        let [q, k, v] = [0, 1, 2].map(|index: usize| parts[index].squeeze_axes(&[0]));
        let (q, k, v) = (q?, k?, v?);
        let rotate = |x: &Array| fast::rope(x, HEAD_DIM, true, 10_000.0, 1.0, 0, None);
        let scale = (HEAD_DIM as f32).sqrt().recip();
        let mut attended = fast::scaled_dot_product_attention(&rotate(&q)?, &rotate(&k)?, &v, scale, None, None)?;
        if let Some(gain) = &self.value_gain {
            attended = attended.add(&v.multiply(gain)?)?;
        }
        let gate = ops::sigmoid(&self.gate.forward(&x)?)?.expand_dims(-1)?;
        let gated = attended.transpose_axes(&[0, 2, 1, 3])?.multiply(&gate)?;
        self.out.forward(&gated.reshape(&[batch, tokens, self.heads * HEAD_DIM])?)
    }
}

/// 两个逐点投影之间夹一个沿序列的深度卷积。
struct GatedConv {
    norm_in: RmsNorm,
    proj_in: Linear,
    conv: Depthwise,
    norm_out: RmsNorm,
    proj_out: Linear,
}

impl GatedConv {
    const KERNEL: i32 = 9;

    fn load(weights: &Weights, prefix: &str, dim: i32) -> Result<Self> {
        let name = |part: &str| format!("{prefix}.{part}");
        Ok(Self {
            norm_in: weights.rms_norm(&name("norm_in"), dim, TOKEN_EPS)?,
            proj_in: weights.linear(&name("proj_in"), dim, 2 * dim, true)?,
            conv: weights.depthwise(&name("conv"), dim, Self::KERNEL, 1)?,
            norm_out: weights.rms_norm(&name("norm_out"), dim, TOKEN_EPS)?,
            proj_out: weights.linear(&name("proj_out"), dim, dim, true)?,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let x = nn::glu(self.proj_in.forward(&self.norm_in.forward(x)?)?, -1)?;
        let x = self.conv.forward(&x)?;
        self.proj_out.forward(&nn::silu(self.norm_out.forward(&x)?)?)
    }
}

struct Block {
    attention: Attention,
    conv: Option<GatedConv>,
    feed_forward_norm: RmsNorm,
    feed_forward_in: Linear,
    feed_forward_out: Linear,
    norm: RmsNorm,
}

impl Block {
    fn load(weights: &Weights, prefix: &str, config: &NetworkConfig, convolution: bool) -> Result<Self> {
        let dim = config.dim;
        let name = |part: &str| format!("{prefix}.{part}");
        Ok(Self {
            attention: Attention::load(weights, &name("attention"), config)?,
            conv: convolution.then(|| GatedConv::load(weights, &name("conv"), dim)).transpose()?,
            feed_forward_norm: weights.rms_norm(&name("feed_forward.0"), dim, TOKEN_EPS)?,
            feed_forward_in: weights.linear(&name("feed_forward.1"), dim, 4 * dim, true)?,
            feed_forward_out: weights.linear(&name("feed_forward.3"), 4 * dim, dim, true)?,
            norm: weights.rms_norm(&name("norm"), dim, TOKEN_EPS)?,
        })
    }

    fn forward(&self, x: &Array) -> Result<Array> {
        let mut x = x.add(&self.attention.forward(x)?)?;
        if let Some(conv) = &self.conv {
            x = x.add(&conv.forward(&x)?)?;
        }
        let hidden = gelu_same_dtype(&self.feed_forward_in.forward(&self.feed_forward_norm.forward(&x)?)?)?;
        let x = x.add(&self.feed_forward_out.forward(&hidden)?)?;
        self.norm.forward(&x)
    }
}

/// 沿时间一块，再沿频带一块。
struct AxialLayer {
    time: Block,
    band: Block,
}

impl AxialLayer {
    /// `[帧, 频带, dim]`。
    fn forward(&self, x: &Array) -> Result<Array> {
        let x = self.time.forward(&x.transpose_axes(&[1, 0, 2])?)?;
        self.band.forward(&x.transpose_axes(&[1, 0, 2])?)
    }
}

/// 帧率减半。
struct Downsample {
    conv: Depthwise,
    proj: Linear,
    norm: RmsNorm,
}

impl Downsample {
    fn forward(&self, x: &Array) -> Result<Array> {
        let x = self.conv.forward(&x.transpose_axes(&[1, 0, 2])?)?;
        let x = nn::silu(self.norm.forward(&self.proj.forward(&x)?)?)?;
        Ok(x.transpose_axes(&[1, 0, 2])?)
    }
}

/// 帧率加倍（相邻两帧之间取平均），再加上降采样之前那一份的投影。
fn upsample(x: &Array, skip: &Array, proj: &Linear) -> Result<Array> {
    let (frames, bands, dim) = (x.dim(0), x.dim(1), x.dim(2));
    let following: Vec<i32> = (1..=frames).map(|index| index.min(frames - 1)).collect();
    let following = x.take_axis(Array::from_slice(&following, &[frames]), 0)?;
    let half = Array::from_f32(0.5).as_dtype(x.dtype())?;
    let between = x.add(&following)?.multiply(&half)?;
    let doubled = ops::stack_axis(&[x, &between], 1)?.reshape(&[2 * frames, bands, dim])?;
    Ok(first_frames(&doubled, skip.dim(0))?.add(&proj.forward(skip)?)?)
}

fn first_frames(x: &Array, frames: i32) -> Result<Array> {
    if x.dim(0) == frames {
        return Ok(x.clone());
    }
    Ok(x.split_axis(&[frames], 0)?.swap_remove(0))
}

/// 学出来的查询沿频率轴做注意力，再过一个带门的前馈层。
struct SpectralAttention {
    heads: i32,
    queries: Array,
    bias: Array,
    norm: RmsNorm,
    key_value: Linear,
    out: Linear,
    feed_forward_norm: RmsNorm,
    feed_forward_in: Linear,
    feed_forward_out: Linear,
}

impl SpectralAttention {
    fn load(weights: &Weights, prefix: &str, config: &NetworkConfig, queries: i32, keys: i32) -> Result<Self> {
        let (dim, heads) = (config.spectral_dim, config.spectral_heads);
        let name = |part: &str| format!("{prefix}.{part}");
        Ok(Self {
            heads,
            queries: weights.take(&name("queries"), &[heads, queries, dim / heads])?,
            bias: weights.take(&name("bias"), &[heads, queries, keys])?,
            norm: weights.rms_norm(&name("norm"), dim, SPECTRAL_EPS)?,
            key_value: weights.linear(&name("key_value"), dim, 2 * dim, false)?,
            out: weights.linear(&name("out"), dim, dim, false)?,
            feed_forward_norm: weights.rms_norm(&name("feed_forward_norm"), dim, SPECTRAL_EPS)?,
            feed_forward_in: weights.linear(&name("feed_forward_in"), dim, 4 * dim, true)?,
            feed_forward_out: weights.linear(&name("feed_forward_out"), 2 * dim, dim, true)?,
        })
    }

    /// `[帧, 键, dim]` → `[帧, 查询, dim]`，分批算。
    fn forward(&self, x: &Array) -> Result<Array> {
        x.eval()?;
        let bounds: Vec<i32> = (1..).map(|n| n * SPECTRAL_FRAMES).take_while(|&at| at < x.dim(0)).collect();
        let mut parts = Vec::new();
        for frames in x.split_axis(&bounds, 0)? {
            let part = self.forward_frames(&frames)?;
            part.eval()?;
            parts.push(part);
        }
        Ok(ops::concatenate_axis(&parts, 0)?)
    }

    fn forward_frames(&self, x: &Array) -> Result<Array> {
        let (frames, keys, dim) = (x.dim(0), x.dim(1), x.dim(2));
        let (queries, head_dim) = (self.queries.dim(1), dim / self.heads);
        let key_value = self
            .key_value
            .forward(&self.norm.forward(x)?)?
            .reshape(&[frames, keys, self.heads, 2, head_dim])?
            .transpose_axes(&[3, 0, 2, 1, 4])?;
        let parts = key_value.split(2, 0)?;
        let (k, v) = (parts[0].squeeze_axes(&[0])?, parts[1].squeeze_axes(&[0])?);
        let q = ops::broadcast_to(&self.queries, &[frames, self.heads, queries, head_dim])?;
        let scale = (head_dim as f32).sqrt().recip();
        let mask = ScaledDotProductAttentionMask::Array(&self.bias);
        let attended = fast::scaled_dot_product_attention(&q, &k, &v, scale, mask, None)?;
        let x = self
            .out
            .forward(&attended.transpose_axes(&[0, 2, 1, 3])?.reshape(&[frames, queries, dim])?)?;
        let halves = self.feed_forward_in.forward(&self.feed_forward_norm.forward(&x)?)?.split(2, -1)?;
        let gated = halves[0].multiply(&nn::silu(&halves[1])?)?;
        Ok(x.add(&self.feed_forward_out.forward(&gated)?)?)
    }
}

/// 编码器的各层特征 → 加到一帧所有频带上的残差。
struct Adapter {
    layer_weight: Array,
    layer_bias: Array,
    proj_in: Linear,
    proj_out: Linear,
    conv: Depthwise,
}

impl Adapter {
    /// `[帧, 层, FEATURE_DIM]` → `[帧, 1, dim]`。
    fn forward(&self, features: &Array) -> Result<Array> {
        let x = features
            .multiply(&self.layer_weight)?
            .sum_axes(&[1], false)?
            .add(&self.layer_bias)?;
        let x = self.proj_out.forward(&gelu_same_dtype(&self.proj_in.forward(&x)?)?)?;
        Ok(self.conv.forward(&x.expand_dims(0)?)?.transpose_axes(&[1, 0, 2])?)
    }
}

/// 一个分离网络（一个权重文件）。
pub struct Network {
    config: NetworkConfig,
    dtype: Dtype,
    /// 一遍估计几路、输入几路：细化的网络多一路「其余」，输入是上一遍的各路估计。
    outputs: usize,
    inputs: usize,
    encoder_conv_in: Conv2d,
    encoder_norm_in: RmsNorm,
    encoder_attention: SpectralAttention,
    encoder_conv_out: Conv2d,
    encoder_norm_out: RmsNorm,
    decoder_conv_in: Conv2d,
    decoder_attention: SpectralAttention,
    decoder_conv_out: Conv2d,
    pass_embedding: Option<Array>,
    adapters: Vec<Adapter>,
    layers: Vec<AxialLayer>,
    downsample: Vec<Downsample>,
    upsample: Vec<Linear>,
    spectrogram: Spectrogram,
}

impl Network {
    pub fn load(weights: Weights, config: NetworkConfig, feature_layers: usize, dtype: Dtype) -> Result<Self> {
        let refining = config.refinement > 0;
        let outputs = if refining { config.stems + 1 } else { config.stems };
        let inputs = if refining { outputs } else { 1 };
        let channels = (2 * CHANNELS * inputs) as i32;
        let (dim, spectral) = (config.dim, config.spectral_dim);
        let bins = BINS as i32;
        let w = &weights;
        let conv = |name: &str, input: i32, output: i32| w.conv2d(name, input, output, (3, 3), (1, 1), 1);
        let levels = config.strides.iter().max().map_or(0, |stride| stride.ilog2());
        let network = Self {
            config,
            dtype,
            outputs,
            inputs,
            encoder_conv_in: conv("encoder.conv_in", channels, spectral)?,
            encoder_norm_in: w.rms_norm("encoder.norm_in", spectral, SPECTRAL_EPS)?,
            encoder_attention: SpectralAttention::load(w, "encoder.attention", &config, config.bands, bins)?,
            encoder_conv_out: conv("encoder.conv_out", spectral, dim)?,
            encoder_norm_out: w.rms_norm("encoder.norm_out", dim, SPECTRAL_EPS)?,
            decoder_conv_in: conv("decoder.conv_in", dim, spectral)?,
            decoder_attention: SpectralAttention::load(w, "decoder.attention", &config, bins, config.bands)?,
            decoder_conv_out: conv("decoder.conv_out", spectral, channels * outputs as i32)?,
            pass_embedding: refining
                .then(|| w.take("pass_embedding", &[config.refinement as i32, dim]))
                .transpose()?,
            adapters: (0..=config.strides.len())
                .map(|index| {
                    let name = |part: &str| format!("adapters.{index}.{part}");
                    Ok(Adapter {
                        layer_weight: w.take(&name("layer_weight"), &[feature_layers as i32, FEATURE_DIM])?,
                        layer_bias: w.take(&name("layer_bias"), &[FEATURE_DIM])?,
                        proj_in: w.linear(&name("proj_in"), FEATURE_DIM, dim, true)?,
                        proj_out: w.linear(&name("proj_out"), dim, dim, true)?,
                        conv: w.depthwise(&name("conv"), dim, 3, 1)?,
                    })
                })
                .collect::<Result<_>>()?,
            layers: (0..config.strides.len())
                .map(|index| {
                    Ok(AxialLayer {
                        time: Block::load(w, &format!("layers.{index}.time"), &config, config.convolution)?,
                        band: Block::load(w, &format!("layers.{index}.band"), &config, false)?,
                    })
                })
                .collect::<Result<_>>()?,
            downsample: (0..levels)
                .map(|index| {
                    Ok(Downsample {
                        conv: w.depthwise(&format!("downsample.{index}.conv"), dim, 5, 2)?,
                        proj: w.linear(&format!("downsample.{index}.proj"), dim, dim, true)?,
                        norm: w.rms_norm(&format!("downsample.{index}.norm"), dim, TOKEN_EPS)?,
                    })
                })
                .collect::<Result<_>>()?,
            upsample: (0..levels)
                .map(|index| w.linear(&format!("upsample.{index}.proj"), dim, dim, true))
                .collect::<Result<_>>()?,
            spectrogram: Spectrogram::new(N_FFT, HOP)?,
        };
        weights.finish()?;
        Ok(network)
    }

    /// 分离一段立体声（左、右，等长），得到各声部的左、右声道。`features` 是编码器的输出，可以比这段声音短。
    /// 每算完一遍调用一次 `on_pass`；它报错就停下。
    pub fn forward(
        &self,
        mixture: &[Vec<f32>],
        features: &Array,
        passes: usize,
        on_pass: &mut dyn FnMut() -> Result<()>,
    ) -> Result<Vec<Vec<f32>>> {
        let strides = std::iter::once(&1).chain(self.config.strides);
        let residuals: Vec<Array> = self
            .adapters
            .iter()
            .zip(strides)
            .map(|(adapter, &stride)| {
                if stride == 1 {
                    return adapter.forward(features);
                }
                let kept: Vec<i32> = (0..features.dim(0)).step_by(stride).collect();
                let count = kept.len() as i32;
                adapter.forward(&features.take_axis(Array::from_slice(&kept, &[count]), 0)?)
            })
            .collect::<Result<_>>()?;
        let Some(embeddings) = &self.pass_embedding else {
            let estimates = self.estimate(mixture, &residuals, None)?;
            on_pass()?;
            return Ok(estimates);
        };

        let share = 1.0 / self.outputs as f32;
        let mut estimates: Vec<Vec<f32>> = (0..self.outputs)
            .flat_map(|_| mixture.iter().map(|channel| channel.iter().map(|x| x * share).collect()))
            .collect();
        for pass in 0..passes {
            let index = (pass as i32).min(embeddings.dim(0) - 1);
            let embedding = embeddings.take_axis(Array::from_slice(&[index], &[1]), 0)?;
            estimates = self.estimate(&estimates, &residuals, Some(&embedding))?;
            // 各路之和与混音的差平摊回去，每一遍的估计加起来都还是混音。
            for (channel, mix) in mixture.iter().enumerate() {
                for (sample, &target) in mix.iter().enumerate() {
                    let sum: f32 = (0..self.outputs).map(|o| estimates[o * CHANNELS + channel][sample]).sum();
                    let correction = (target - sum) * share;
                    for output in 0..self.outputs {
                        estimates[output * CHANNELS + channel][sample] += correction;
                    }
                }
            }
            on_pass()?;
        }
        estimates.truncate(self.config.stems * CHANNELS);
        Ok(estimates)
    }

    /// 一遍：`sources` 是各路输入的左、右声道，返回各路输出的左、右声道。
    fn estimate(&self, sources: &[Vec<f32>], residuals: &[Array], embedding: Option<&Array>) -> Result<Vec<Vec<f32>>> {
        ensure!(sources.len() == self.inputs * CHANNELS, "unexpected number of source channels");
        let samples = sources[0].len();
        // 线程里只借 STFT 与通道数：MLX 的数组不能跨线程共享。
        let (spectrogram, outputs, inputs) = (&self.spectrogram, self.outputs, self.inputs);
        let spectra = in_parallel(sources.iter().collect(), |source| spectrogram.stft(source))?;
        let frames = spectra[0].frames;
        let channels = 2 * spectra.len();
        let mut packed = vec![0.0_f32; frames * BINS * channels];
        for (source, spectrum) in spectra.iter().enumerate() {
            for (bin, row) in spectrum.data.chunks_exact(frames).enumerate() {
                for (frame, value) in row.iter().enumerate() {
                    let at = (frame * BINS + bin) * channels + 2 * source;
                    packed[at] = value.re;
                    packed[at + 1] = value.im;
                }
            }
        }
        let input = Array::from_slice(&packed, &[1, frames as i32, BINS as i32, channels as i32]).as_dtype(self.dtype)?;
        drop(packed);
        let masks = self.masks(&input, residuals, embedding)?.as_dtype(Dtype::Float32)?;
        // 摊平成连续的再读回来。
        let masks = masks.reshape(&[-1])?;
        masks.eval()?;
        let masks = masks
            .try_as_slice::<f32>()
            .map_err(|error| anyhow!("reading the masks failed: {error}"))?;

        // 掩码的通道次序：（实、虚）×输出×输入×声道。
        let pairs = outputs * inputs * CHANNELS;
        let targets: Vec<(usize, usize)> = (0..outputs).flat_map(|o| (0..CHANNELS).map(move |c| (o, c))).collect();
        in_parallel(targets, |(output, channel)| {
            let mut spectrum = Spectrum::zeros(BINS, frames);
            for input in 0..inputs {
                let source = &spectra[input * CHANNELS + channel];
                let real = (output * inputs + input) * CHANNELS + channel;
                for (at, mask) in masks.chunks_exact(2 * pairs).enumerate() {
                    let to = (at % BINS) * frames + at / BINS;
                    spectrum.data[to] += Complex32::new(mask[real], mask[pairs + real]) * source.data[to];
                }
            }
            spectrogram.istft(&spectrum, samples)
        })
    }

    /// `[1, 帧, 频点, 通道]` 的频谱 → 同样布局的掩码。
    fn masks(&self, spectrum: &Array, residuals: &[Array], embedding: Option<&Array>) -> Result<Array> {
        let x = self.encoder_norm_in.forward(&self.encoder_conv_in.forward(spectrum)?)?;
        let x = self.encoder_attention.forward(&x.squeeze_axes(&[0])?)?;
        let x = self.encoder_norm_out.forward(&self.encoder_conv_out.forward(&x.expand_dims(0)?)?)?;
        let mut x = x.squeeze_axes(&[0])?;
        if let Some(embedding) = embedding {
            x = x.add(embedding)?;
        }
        x = add_residual(&x, &residuals[0])?;
        let mut skips: Vec<Array> = Vec::new();
        let mut stride = 1;
        for ((layer, &next), residual) in self.layers.iter().zip(self.config.strides).zip(&residuals[1..]) {
            if next > stride {
                let down = &self.downsample[skips.len()];
                skips.push(x.clone());
                x = down.forward(&x)?;
            } else if next < stride {
                let skip = skips.pop().context("unbalanced strides")?;
                x = upsample(&x, &skip, &self.upsample[skips.len()])?;
            }
            stride = next;
            x = add_residual(&layer.forward(&x)?, residual)?;
            // 逐层提交：单个命令不会太长，中间结果也及时放掉。
            mlx_rs::transforms::async_eval([&x])?;
        }
        let x = self.decoder_conv_in.forward(&x.expand_dims(0)?)?;
        let x = self.decoder_attention.forward(&x.squeeze_axes(&[0])?)?;
        self.decoder_conv_out.forward(&x.expand_dims(0)?)
    }
}

/// 残差加到前面的帧上；声音结束之后的帧没有编码器特征，加零。
fn add_residual(x: &Array, residual: &Array) -> Result<Array> {
    let missing = x.dim(0) - residual.dim(0);
    if missing == 0 {
        return Ok(x.add(residual)?);
    }
    let silence = ops::zeros_dtype(&[missing, 1, residual.dim(2)], residual.dtype())?;
    Ok(x.add(&ops::concatenate_axis(&[residual, &silence], 0)?)?)
}

/// 每一项一个线程；项数是声部 × 声道，最多 8 个。
fn in_parallel<T: Send, R: Send>(items: Vec<T>, work: impl Fn(T) -> Result<R> + Sync) -> Result<Vec<R>> {
    std::thread::scope(|scope| {
        let work = &work;
        let threads: Vec<_> = items.into_iter().map(|item| scope.spawn(move || work(item))).collect();
        threads
            .into_iter()
            .map(|thread| thread.join().map_err(|_| anyhow!("an audio thread panicked"))?)
            .collect()
    })
}
