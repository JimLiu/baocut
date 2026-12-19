//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/decoder.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 的预测网络、联合网络与贪心 TDT 解码，在主机上用 f32 算（每步只有一个标签，矩阵向量乘，交给推理框架反而慢）。
//! 照上游 `haas-gguf` 的 `decoder.cpp` 逐行移植：
//!
//! - 预测网络：pre-norm 残差的 Kimi Delta Attention（flash-linear-attention 0.5.2 的 `KimiDeltaAttention`，一步一个
//!   标签）若干层，最后一个 LayerNorm；
//! - 联合网络：`out(relu(enc_proj + pred_proj(g)))`，输出 = 词表 + blank + 各个时长；
//! - 解码：NeMo `greedy_batch` 的 TDT 循环（batch 为 1）。
//!
//! 写法：模型的默认写法（`verbatim`）没有学习向量；`clean` 对应模型的 `intended` 写法，预测网络每步的输入嵌入加上它那一行
//! 学习向量（`mode_tags.prednet_term`，上游 `mode_vector`）。说话人调制（FiLM）不用。

use anyhow::{Result, bail};

use super::config::HaasConfig;
use super::gguf::GgufFile;

/// 模型里 `clean` 写法（去掉口癖与说错重来）的标签名（`haas.modes.tags` 里的一项）。
const CLEAN_MODE_TAG: &str = "intended";

/// 模型不限制每帧标签数时的兜底：同一帧上发出这么多标签还不前进就报错，不无限循环。
const RUNAWAY_LABELS: usize = 1 << 16;

struct KdaLayer {
    norm_weight: Vec<f32>,
    norm_bias: Vec<f32>,
    /// q、k、v、f_proj.0、g_proj.0、b_proj 按行拼成一个矩阵，一次乘完：`[2·HK + HV + 2·V + H][D]`。
    in_proj: Vec<f32>,
    q_conv: Vec<f32>,
    k_conv: Vec<f32>,
    v_conv: Vec<f32>,
    /// `[HK][V]`。
    f1: Vec<f32>,
    a_log: Vec<f32>,
    dt_bias: Vec<f32>,
    /// `[HV][V]`。
    g1: Vec<f32>,
    g1_bias: Vec<f32>,
    o_norm: Vec<f32>,
    /// `[D][HV]`。
    o_proj: Vec<f32>,
}

/// 解码出的一个标签：词表编号、发出它的编码器帧（时间 = 帧 × 每帧秒数），以及联合网络给出的时长（帧数）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DecodedToken {
    pub id: usize,
    pub frame: usize,
    pub duration: usize,
}

pub struct Decoder {
    heads: usize,
    head_dim: usize,
    head_v_dim: usize,
    hidden: usize,
    conv: usize,
    norm_eps: f32,
    qk_eps: f32,
    joint_hidden: usize,
    blank: usize,
    durations: Vec<usize>,
    max_symbols: usize,
    /// `[vocab + 1][D]`（最后一行是 blank）。
    embed: Vec<f32>,
    layers: Vec<KdaLayer>,
    final_norm: Option<(Vec<f32>, Vec<f32>)>,
    joint_pred_weight: Vec<f32>,
    joint_pred_bias: Vec<f32>,
    /// `[vocab + 1 + durations][J]`。
    joint_out_weight: Vec<f32>,
    joint_out_bias: Vec<f32>,
    /// `clean` 写法的学习向量 `[D]`；模型没学过这种写法时 `None`。
    clean_mode: Option<Vec<f32>>,
}

impl Decoder {
    pub fn load(file: &GgufFile, config: &HaasConfig) -> Result<Self> {
        let d = config.pred_hidden;
        let heads = config.kda_heads;
        let (k_dim, v_dim) = (config.kda_head_dim, config.kda_head_v_dim);
        let (key_dim, value_dim) = (heads * k_dim, heads * v_dim);
        let p = "decoder.prediction.";
        let mut layers = Vec::with_capacity(config.pred_layers);
        for i in 0..config.pred_layers {
            let l = format!("{p}dec_rnn.layers.{i}.");
            let n = format!("{p}dec_rnn.norms.{i}.");
            let mut in_proj = Vec::with_capacity((2 * key_dim + value_dim + 2 * v_dim + heads) * d);
            for (name, rows) in [
                ("q_proj.weight", key_dim),
                ("k_proj.weight", key_dim),
                ("v_proj.weight", value_dim),
                ("f_proj.0.weight", v_dim),
                ("g_proj.0.weight", v_dim),
                ("b_proj.weight", heads),
            ] {
                in_proj.extend(file.host_f32s(&format!("{l}{name}"), rows * d)?);
            }
            layers.push(KdaLayer {
                norm_weight: file.host_f32s(&format!("{n}weight"), d)?,
                norm_bias: file.host_f32s(&format!("{n}bias"), d)?,
                in_proj,
                q_conv: file.host_f32s(&format!("{l}q_conv1d.weight"), key_dim * config.kda_conv)?,
                k_conv: file.host_f32s(&format!("{l}k_conv1d.weight"), key_dim * config.kda_conv)?,
                v_conv: file.host_f32s(&format!("{l}v_conv1d.weight"), value_dim * config.kda_conv)?,
                f1: file.host_f32s(&format!("{l}f_proj.1.weight"), key_dim * v_dim)?,
                a_log: file.host_f32s(&format!("{l}A_log"), heads)?,
                dt_bias: file.host_f32s(&format!("{l}dt_bias"), key_dim)?,
                g1: file.host_f32s(&format!("{l}g_proj.1.weight"), value_dim * v_dim)?,
                g1_bias: file.host_f32s(&format!("{l}g_proj.1.bias"), value_dim)?,
                o_norm: file.host_f32s(&format!("{l}o_norm.weight"), v_dim)?,
                o_proj: file.host_f32s(&format!("{l}o_proj.weight"), d * value_dim)?,
            });
        }
        let final_norm = match config.pred_final_norm {
            true => Some((
                file.host_f32s(&format!("{p}dec_rnn.final_norm.weight"), d)?,
                file.host_f32s(&format!("{p}dec_rnn.final_norm.bias"), d)?,
            )),
            false => None,
        };
        let j = config.joint_hidden;
        let n_out = config.vocab_size + 1 + config.durations.len();
        // 默认写法之外每种写法一行（上游 `mode_tags.prednet_term`，`[tags][D]`）。
        let clean_mode = match config.mode_tags.iter().position(|tag| tag == CLEAN_MODE_TAG) {
            Some(row) => {
                let rows = file.host_f32s("mode_tags.prednet_term", config.mode_tags.len() * d)?;
                Some(rows[row * d..(row + 1) * d].to_vec())
            }
            None => None,
        };
        Ok(Self {
            heads,
            head_dim: k_dim,
            head_v_dim: v_dim,
            hidden: d,
            conv: config.kda_conv,
            norm_eps: config.pred_norm_eps,
            qk_eps: config.qk_l2norm_eps,
            joint_hidden: j,
            blank: config.blank_id,
            durations: config.durations.clone(),
            max_symbols: config.max_symbols,
            embed: file.host_f32s(&format!("{p}embed.weight"), (config.vocab_size + 1) * d)?,
            layers,
            final_norm,
            joint_pred_weight: file.host_f32s("joint.pred.weight", j * d)?,
            joint_pred_bias: file.host_f32s("joint.pred.bias", j)?,
            joint_out_weight: file.host_f32s("joint.joint_net.2.weight", n_out * j)?,
            joint_out_bias: file.host_f32s("joint.joint_net.2.bias", n_out)?,
            clean_mode,
        })
    }

    /// 模型学过 `clean` 写法。
    pub fn has_clean_mode(&self) -> bool {
        self.clean_mode.is_some()
    }

    /// 贪心 TDT 解码。`projected` 是编码器输出过 `joint.enc` 之后的 `[frames][joint_hidden]`；`clean` 按 `clean` 写法解码
    /// （模型没学过时报错）。
    pub fn greedy(&self, projected: &[f32], frames: usize, clean: bool) -> Result<Vec<DecodedToken>> {
        let mut tokens = Vec::new();
        let mode = match (clean, &self.clean_mode) {
            (false, _) => None,
            (true, Some(mode)) => Some(mode.as_slice()),
            (true, None) => bail!("this model has no {CLEAN_MODE_TAG} mode for the clean transcript style"),
        };
        if frames == 0 {
            return Ok(tokens);
        }
        assert_eq!(projected.len(), frames * self.joint_hidden, "projected encoder output size");
        let mut state = State::new(self);
        let mut work = Workspace::new(self);
        self.advance(self.blank, mode, &mut state, &mut work);
        let (mut last_time, mut repeats, mut t) = (None, 0usize, 0usize);
        while t < frames {
            let mut label_time = t;
            let (mut label, mut duration) = self.joint(projected, frames, t, &mut work);
            t += duration;
            while label == self.blank && t < frames {
                label_time = t;
                (label, duration) = self.joint(projected, frames, t, &mut work);
                t += duration;
            }
            if label == self.blank {
                continue; // t 越过了末尾
            }
            tokens.push(DecodedToken {
                id: label,
                frame: label_time,
                duration,
            });
            repeats = if last_time == Some(label_time) { repeats + 1 } else { 1 };
            last_time = Some(label_time);
            if repeats > RUNAWAY_LABELS {
                bail!("decoding does not advance: more than {RUNAWAY_LABELS} labels at one frame");
            }
            self.advance(label, mode, &mut state, &mut work);
            if t < frames && self.max_symbols > 0 && repeats >= self.max_symbols && last_time == Some(t) {
                t += 1;
            }
        }
        Ok(tokens)
    }

    /// 预测网络吃进一个标签，更新 `work.pred`（= joint.pred 投影后的预测输出）。`mode` 是写法的学习向量，加在嵌入上。
    fn advance(&self, label: usize, mode: Option<&[f32]>, state: &mut State, work: &mut Workspace) {
        let d = self.hidden;
        work.x.copy_from_slice(&self.embed[label * d..(label + 1) * d]);
        if let Some(mode) = mode {
            for (x, m) in work.x.iter_mut().zip(mode) {
                *x += m;
            }
        }
        for (layer, layer_state) in self.layers.iter().zip(&mut state.layers) {
            layer_norm(&work.x, &mut work.normed, &layer.norm_weight, &layer.norm_bias, self.norm_eps);
            self.kda_step(layer, layer_state, work);
            for (x, out) in work.x.iter_mut().zip(&work.out) {
                *x += out;
            }
        }
        let g = match &self.final_norm {
            Some((weight, bias)) => {
                layer_norm(&work.x, &mut work.normed, weight, bias, self.norm_eps);
                &work.normed
            }
            None => &work.x,
        };
        matvec(&self.joint_pred_weight, g, &mut work.pred, Some(&self.joint_pred_bias));
    }

    /// 一层 KDA 处理一个标签：输入 `work.normed`，输出写进 `work.out`。
    fn kda_step(&self, layer: &KdaLayer, state: &mut LayerState, work: &mut Workspace) {
        let (h_count, k_dim, v_dim) = (self.heads, self.head_dim, self.head_v_dim);
        let (hk, hv) = (h_count * k_dim, h_count * v_dim);
        matvec(&layer.in_proj, &work.normed, &mut work.proj, None);
        let (q, rest) = work.proj.split_at_mut(hk);
        let (k, rest) = rest.split_at_mut(hk);
        let (v, rest) = rest.split_at_mut(hv);
        let (f0, rest) = rest.split_at(v_dim);
        let (g0, beta) = rest.split_at(v_dim);

        short_conv(q, &mut state.conv_q, &layer.q_conv, self.conv);
        short_conv(k, &mut state.conv_k, &layer.k_conv, self.conv);
        short_conv(v, &mut state.conv_v, &layer.v_conv, self.conv);
        matvec(&layer.f1, f0, &mut work.g, None);
        matvec(&layer.g1, g0, &mut work.gate, Some(&layer.g1_bias));

        let scale = 1.0 / (k_dim as f32).sqrt();
        for h in 0..h_count {
            let qh = &mut q[h * k_dim..(h + 1) * k_dim];
            let kh = &mut k[h * k_dim..(h + 1) * k_dim];
            let vh = &v[h * v_dim..(h + 1) * v_dim];
            let gh = &work.g[h * k_dim..(h + 1) * k_dim];
            let memory = &mut state.memory[h * k_dim * v_dim..(h + 1) * k_dim * v_dim];
            let qq: f32 = qh.iter().map(|x| x * x).sum();
            let kk: f32 = kh.iter().map(|x| x * x).sum();
            let qn = scale / (qq + self.qk_eps).sqrt();
            let kn = 1.0 / (kk + self.qk_eps).sqrt();
            let a = layer.a_log[h].exp();
            let b = sigmoid(beta[h]);
            let delta = &mut work.delta;
            delta.fill(0.0);
            for i in 0..k_dim {
                qh[i] *= qn;
                let ki = kh[i] * kn;
                kh[i] = ki;
                let decay = (-a * softplus(gh[i] + layer.dt_bias[h * k_dim + i])).exp();
                let row = &mut memory[i * v_dim..(i + 1) * v_dim];
                for (s, d) in row.iter_mut().zip(delta.iter_mut()) {
                    *s *= decay;
                    *d += ki * *s;
                }
            }
            for (d, &value) in delta.iter_mut().zip(vh) {
                *d = (value - *d) * b;
            }
            let oh = &mut work.o[h * v_dim..(h + 1) * v_dim];
            oh.fill(0.0);
            for i in 0..k_dim {
                let (ki, qi) = (kh[i], qh[i]);
                let row = &mut memory[i * v_dim..(i + 1) * v_dim];
                for ((s, &d), o) in row.iter_mut().zip(delta.iter()).zip(oh.iter_mut()) {
                    *s += ki * d;
                    *o += qi * *s;
                }
            }
            // 每个头的门控 RMSNorm。
            let ms: f32 = oh.iter().map(|x| x * x).sum();
            let rstd = 1.0 / (ms / v_dim as f32 + self.norm_eps).sqrt();
            let gate = &work.gate[h * v_dim..(h + 1) * v_dim];
            for ((o, &weight), &g) in oh.iter_mut().zip(&layer.o_norm).zip(gate) {
                *o = *o * rstd * weight * sigmoid(g);
            }
        }
        matvec(&layer.o_proj, &work.o, &mut work.out, None);
    }

    /// 联合网络在第 `t` 帧上的（标签, 时长）。blank 配时长 0 时按 1 算，免得停在原地。
    fn joint(&self, projected: &[f32], frames: usize, t: usize, work: &mut Workspace) -> (usize, usize) {
        let j = self.joint_hidden;
        let frame = t.min(frames - 1);
        let encoded = &projected[frame * j..(frame + 1) * j];
        for ((hidden, &e), &p) in work.hidden.iter_mut().zip(encoded).zip(&work.pred) {
            *hidden = (e + p).max(0.0);
        }
        matvec(&self.joint_out_weight, &work.hidden, &mut work.logits, Some(&self.joint_out_bias));
        let n_labels = self.blank + 1;
        let label = argmax(&work.logits[..n_labels]);
        let mut duration = self.durations[argmax(&work.logits[n_labels..])];
        if label == self.blank && duration == 0 {
            duration = 1;
        }
        (label, duration)
    }
}

struct LayerState {
    /// `[dim][W]`：最近 W 个输入，旧的在前。
    conv_q: Vec<f32>,
    conv_k: Vec<f32>,
    conv_v: Vec<f32>,
    /// `[heads][K][V]`。
    memory: Vec<f32>,
}

struct State {
    layers: Vec<LayerState>,
}

impl State {
    fn new(decoder: &Decoder) -> Self {
        let key_dim = decoder.heads * decoder.head_dim;
        let value_dim = decoder.heads * decoder.head_v_dim;
        let layers = decoder
            .layers
            .iter()
            .map(|_| LayerState {
                conv_q: vec![0.0; key_dim * decoder.conv],
                conv_k: vec![0.0; key_dim * decoder.conv],
                conv_v: vec![0.0; value_dim * decoder.conv],
                memory: vec![0.0; decoder.heads * decoder.head_dim * decoder.head_v_dim],
            })
            .collect();
        Self { layers }
    }
}

/// 预先分配、逐标签复用的缓冲区：解码时每个标签不再分配内存。
struct Workspace {
    x: Vec<f32>,
    normed: Vec<f32>,
    out: Vec<f32>,
    proj: Vec<f32>,
    g: Vec<f32>,
    gate: Vec<f32>,
    o: Vec<f32>,
    delta: Vec<f32>,
    pred: Vec<f32>,
    hidden: Vec<f32>,
    logits: Vec<f32>,
}

impl Workspace {
    fn new(decoder: &Decoder) -> Self {
        let (h, k, v, d) = (decoder.heads, decoder.head_dim, decoder.head_v_dim, decoder.hidden);
        let j = decoder.joint_hidden;
        Self {
            x: vec![0.0; d],
            normed: vec![0.0; d],
            out: vec![0.0; d],
            proj: vec![0.0; 2 * h * k + h * v + 2 * v + h],
            g: vec![0.0; h * k],
            gate: vec![0.0; h * v],
            o: vec![0.0; h * v],
            delta: vec![0.0; v],
            pred: vec![0.0; j],
            hidden: vec![0.0; j],
            logits: vec![0.0; decoder.joint_out_bias.len()],
        }
    }
}

/// fla 的 `ShortConvolution` 走一步：缓存左移、放进 x、逐通道点乘、SiLU（就地改 x）。
fn short_conv(x: &mut [f32], cache: &mut [f32], weight: &[f32], width: usize) {
    for (c, value) in x.iter_mut().enumerate() {
        let row = &mut cache[c * width..(c + 1) * width];
        row.copy_within(1.., 0);
        row[width - 1] = *value;
        let acc = dot(row, &weight[c * width..(c + 1) * width]);
        *value = silu(acc);
    }
}

/// `y = W x (+ b)`，W 按行存 `[y.len()][x.len()]`。
fn matvec(weight: &[f32], x: &[f32], y: &mut [f32], bias: Option<&[f32]>) {
    let cols = x.len();
    debug_assert_eq!(weight.len(), y.len() * cols);
    for (value, row) in y.iter_mut().zip(weight.chunks_exact(cols)) {
        *value = dot(row, x);
    }
    if let Some(bias) = bias {
        for (value, b) in y.iter_mut().zip(bias) {
            *value += b;
        }
    }
}

/// 八路累加的点积（让编译器向量化）。
fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut lanes = [0f32; 8];
    let (chunks_a, chunks_b) = (a.chunks_exact(8), b.chunks_exact(8));
    let tail: f32 = chunks_a.remainder().iter().zip(chunks_b.remainder()).map(|(x, y)| x * y).sum();
    for (x, y) in chunks_a.zip(chunks_b) {
        for lane in 0..8 {
            lanes[lane] += x[lane] * y[lane];
        }
    }
    lanes.iter().sum::<f32>() + tail
}

fn layer_norm(x: &[f32], y: &mut [f32], weight: &[f32], bias: &[f32], eps: f32) {
    let n = x.len() as f64;
    let mean = x.iter().map(|&v| f64::from(v)).sum::<f64>() / n;
    let variance = x.iter().map(|&v| (f64::from(v) - mean).powi(2)).sum::<f64>() / n;
    let rstd = (1.0 / (variance + f64::from(eps)).sqrt()) as f32;
    let mean = mean as f32;
    for (((out, &value), &w), &b) in y.iter_mut().zip(x).zip(weight).zip(bias) {
        *out = (value - mean) * rstd * w + b;
    }
}

/// 第一个最大值的下标（与 `std::max_element` 一致）。
fn argmax(values: &[f32]) -> usize {
    let mut best = 0;
    for (index, &value) in values.iter().enumerate().skip(1) {
        if value > values[best] {
            best = index;
        }
    }
    best
}

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

fn silu(x: f32) -> f32 {
    x * sigmoid(x)
}

/// torch 的 softplus（阈值 20）。
fn softplus(x: f32) -> f32 {
    if x > 20.0 { x } else { x.exp().ln_1p() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn short_conv_shifts_the_cache_and_applies_silu() {
        let mut cache = vec![0.0, 0.0, 1.0, 0.0, 0.0, 2.0];
        let weight = vec![1.0, 2.0, 3.0, 0.5, 0.5, 0.5];
        let mut x = vec![1.0, -1.0];
        short_conv(&mut x, &mut cache, &weight, 3);
        assert_eq!(cache, vec![0.0, 1.0, 1.0, 0.0, 2.0, -1.0]);
        assert!((x[0] - silu(5.0)).abs() < 1e-6);
        assert!((x[1] - silu(0.5)).abs() < 1e-6);
    }

    #[test]
    fn helpers_match_their_definitions() {
        assert_eq!(argmax(&[1.0, 3.0, 3.0, 2.0]), 1);
        assert_eq!(softplus(30.0), 30.0);
        assert!((softplus(0.0) - std::f32::consts::LN_2).abs() < 1e-6);
        let a: Vec<f32> = (0..19).map(|i| i as f32).collect();
        let b: Vec<f32> = (0..19).map(|i| 1.0 - i as f32 * 0.1).collect();
        let expected: f32 = a.iter().zip(&b).map(|(x, y)| x * y).sum();
        assert!((dot(&a, &b) - expected).abs() < 1e-4);
        let mut y = vec![0.0; 3];
        layer_norm(&[1.0, 2.0, 3.0], &mut y, &[1.0; 3], &[0.5; 3], 0.0);
        let s = (2.0f32 / 3.0).sqrt();
        assert!((y[0] - (0.5 - 1.0 / s)).abs() < 1e-5 && (y[1] - 0.5).abs() < 1e-6);
    }

    /// 写法的学习向量加在预测网络的输入上：玩具模型里预测输出 = 嵌入 + 写法向量，`clean` 把全是 blank 的帧变成标签。
    #[test]
    fn the_clean_mode_vector_feeds_the_prediction_network() {
        let decoder = Decoder {
            heads: 1,
            head_dim: 1,
            head_v_dim: 1,
            hidden: 1,
            conv: 1,
            norm_eps: 1e-5,
            qk_eps: 1e-6,
            joint_hidden: 4,
            blank: 1,
            durations: vec![0, 2],
            max_symbols: 1,
            embed: vec![0.0; 2],
            layers: Vec::new(),
            final_norm: None,
            // 预测输出只进隐层第 0 维（标签 a 的 logit）。
            joint_pred_weight: vec![1.0, 0.0, 0.0, 0.0],
            joint_pred_bias: vec![0.0; 4],
            joint_out_weight: vec![
                1.0, 0.0, 0.0, 0.0, //
                0.0, 1.0, 0.0, 0.0, //
                0.0, 0.0, 1.0, 0.0, //
                0.0, 0.0, 0.0, 1.0,
            ],
            joint_out_bias: vec![0.0; 4],
            clean_mode: Some(vec![5.0]),
        };
        // 两帧都是 blank（1.0）+ 时长 2：逐字写法什么都不出。
        let frames = vec![0.0, 1.0, 0.0, 1.0, 0.0, 1.0, 0.0, 1.0];
        assert!(decoder.greedy(&frames, 2, false).unwrap().is_empty());
        let clean = decoder.greedy(&frames, 2, true).unwrap();
        assert_eq!(
            clean[0],
            DecodedToken {
                id: 0,
                frame: 0,
                duration: 2
            }
        );
        let without = Decoder {
            clean_mode: None,
            ..decoder
        };
        assert!(!without.has_clean_mode());
        assert!(without.greedy(&frames, 2, true).is_err());
    }

    /// 两个标签、一维的玩具模型：联合网络只看编码器帧（预测输出恒为 0），检查 TDT 的跳帧与 blank 时长 0 的处理。
    #[test]
    fn greedy_tdt_follows_durations() {
        // 标签 0 = "a"，1 = blank；时长 [0, 2]。
        let decoder = Decoder {
            heads: 1,
            head_dim: 1,
            head_v_dim: 1,
            hidden: 1,
            conv: 1,
            norm_eps: 1e-5,
            qk_eps: 1e-6,
            joint_hidden: 4,
            blank: 1,
            durations: vec![0, 2],
            max_symbols: 10,
            embed: vec![0.0; 2],
            layers: Vec::new(),
            final_norm: None,
            joint_pred_weight: vec![0.0; 4],
            joint_pred_bias: vec![0.0; 4],
            // 隐层 4 维直接当 logits：[a, blank, dur0, dur2]。
            joint_out_weight: vec![
                1.0, 0.0, 0.0, 0.0, //
                0.0, 1.0, 0.0, 0.0, //
                0.0, 0.0, 1.0, 0.0, //
                0.0, 0.0, 0.0, 1.0,
            ],
            joint_out_bias: vec![0.0; 4],
            clean_mode: None,
        };
        // 帧 0：a，时长 0（同一帧再看）→ 又是 a … 直到 max_symbols 强制前进；为了简单，帧 0 给 a + 时长 2。
        // 帧 2：blank + 时长 0 → 按 1；帧 3：a + 时长 2 → 越过末尾。
        let frames = vec![
            1.0, 0.0, 0.0, 1.0, // t0: a, dur 2
            0.0, 1.0, 1.0, 0.0, // t1: 跳过
            0.0, 1.0, 1.0, 0.0, // t2: blank, dur 0 → 1
            1.0, 0.0, 0.0, 1.0, // t3: a, dur 2
        ];
        let tokens = decoder.greedy(&frames, 4, false).unwrap();
        assert_eq!(
            tokens,
            vec![
                DecodedToken {
                    id: 0,
                    frame: 0,
                    duration: 2
                },
                DecodedToken {
                    id: 0,
                    frame: 3,
                    duration: 2
                },
            ]
        );
        // 同一帧上一直发 a、时长 0：发满 max_symbols 个之后强制前进一帧。
        let stuck = vec![1.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 1.0];
        let tokens = decoder.greedy(&stuck, 2, false).unwrap();
        assert_eq!(tokens.iter().filter(|token| token.frame == 0).count(), 10);
    }
}
