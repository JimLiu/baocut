//! 流匹配头：从两个语言模型的隐状态与最近 4 个 patch 的历史，解出下一个 patch（4 帧 × 64 维的声学 latent）。
//!
//! 每个 patch 走 [`Schedule`] 的各个 Euler 步，条件与无条件（`mu` 为 0、历史相同）两路并成一个 batch：前一半的步用带最优缩放的
//! CFG，后一半用 APG（只加与条件方向正交的那部分，带 -0.5 的动量）。历史按 `t` 加噪，一个 patch 只抽一次噪声。
//! 采样器的状态一直是 f32，只有进网络时转成权重的类型。
//!
//! 移植自 GroovaMusic（Copyright 2026 Ant Group，GroovaMusic Academic Research License，仅限非商业学术研究）的
//! `groova/model/{flow_head,flow_matching}.py`。
//! 修改：以 Rust 与 MLX 重写；条件与无条件并成一个 batch，时间嵌入与历史噪声改成等价的批量形式。许可全文见 `crates/model-runtime/licenses/groovamusic.txt`。

use anyhow::Result;
use mlx_rs::nn::silu;
use mlx_rs::ops::indexing::IndexOp;
use mlx_rs::{Array, Dtype, ops, transforms};

use super::transformer::{Attend, Precision, Stack, StackConfig};
use super::{FLOW_HIDDEN, GroovaConfig, HISTORY_FRAMES, LATENT_DIM, PATCH_FRAMES};
use crate::backend::mlx::qwen3::{Dense, WeightStore};

/// `mu` 摊成的 token 数（主语言模型一个、残差语言模型一个）。
const MU_TOKENS: i32 = 2;
const APG_MOMENTUM: f32 = -0.5;
/// 建图时每隔几步先交给 GPU，让计算与建图并行。
const EVAL_EVERY: usize = 8;

/// 一次生成里各步的时间：与提示词、patch 都无关，算一次用到底。
pub struct Schedule {
    steps: Vec<Step>,
    /// 到这一步（含）为止用 CFG，之后用 APG。
    last_cfg_step: usize,
    guidance: f32,
}

struct Step {
    t: f32,
    dt: f32,
    /// `[1, 1, hidden]`：时间嵌入。开头的零速度步不跑网络，没有。
    embedding: Option<Array>,
}

/// 各步的 `(t, dt)`：1 → 0 均分后按 sway 系数 1 弯曲。
pub(super) fn time_steps(steps: usize) -> Vec<(f32, f32)> {
    let span: Vec<f32> = (0..=steps)
        .map(|index| {
            let t = 1.0 - index as f64 / steps as f64;
            (t + ((std::f64::consts::FRAC_PI_2 * t).cos() - 1.0 + t)) as f32
        })
        .collect();
    span.windows(2).map(|pair| (pair[0], pair[0] - pair[1])).collect()
}

/// `[sin(1000·t·f), cos(1000·t·f)]`，`f` 从 1 按几何级数降到 1/10000。
pub(super) fn sinusoidal(t: f32, dim: usize) -> Vec<f32> {
    let half = dim / 2;
    let decay = 10_000_f64.ln() / (half - 1) as f64;
    let angles: Vec<f64> = (0..half)
        .map(|index| 1000.0 * f64::from(t) * (-decay * index as f64).exp())
        .collect();
    angles
        .iter()
        .map(|a| a.sin() as f32)
        .chain(angles.iter().map(|a| a.cos() as f32))
        .collect()
}

pub struct FlowHead {
    in_proj: Dense,
    cond_proj: Dense,
    out_proj: Dense,
    time_mlp: [Dense; 2],
    /// `delta_time_mlp` 在步长 0 处的输出：这个检查点不用平均速度模式，恒为常量。
    delta: Array,
    stack: Stack,
    /// 前几层里，历史之外的 token 看不到历史。
    history_mask: Array,
    masked_layers: usize,
    noise_mean: Array,
    noise_std: Array,
    noise_max: f32,
    dtype: Dtype,
}

fn mlp(layers: &[Dense; 2], x: &Array) -> Result<Array> {
    layers[1].forward(&silu(layers[0].forward(x)?)?)
}

impl FlowHead {
    pub fn load(store: &mut WeightStore, config: &GroovaConfig, precision: Precision) -> Result<Self> {
        const PREFIX: &str = "feat_decoder.estimator";
        let dtype = precision.dtype();
        let flow = &config.dit_config;
        let pair = |store: &mut WeightStore, name: &str| -> Result<[Dense; 2]> {
            Ok([
                Dense::load(store, &format!("{PREFIX}.{name}.linear_1"))?,
                Dense::load(store, &format!("{PREFIX}.{name}.linear_2"))?,
            ])
        };
        let time_mlp = pair(store, "time_mlp")?;
        let delta_mlp = pair(store, "delta_time_mlp")?;
        let zero = Array::from_slice(&sinusoidal(0.0, FLOW_HIDDEN as usize), &[1, 1, FLOW_HIDDEN]).as_dtype(dtype)?;
        let delta = mlp(&delta_mlp, &zero)?;
        delta.eval()?;
        let stats = |values: &[f32]| Array::from_slice(values, &[1, 1, LATENT_DIM]);
        let heads = flow.num_heads as i32;
        Ok(Self {
            in_proj: Dense::load(store, &format!("{PREFIX}.in_proj"))?,
            cond_proj: Dense::load(store, &format!("{PREFIX}.cond_proj"))?,
            out_proj: Dense::load(store, &format!("{PREFIX}.out_proj"))?,
            time_mlp,
            delta,
            stack: Stack::load(
                store,
                &format!("{PREFIX}.decoder"),
                StackConfig {
                    layers: flow.num_layers,
                    heads,
                    kv_heads: heads,
                    head_dim: FLOW_HIDDEN / heads,
                    rope_theta: Some(10_000.0),
                },
            )?,
            history_mask: history_mask(),
            masked_layers: flow.cond_free_layers,
            noise_mean: stats(&flow.cfm_config.history_noise_mean),
            noise_std: stats(&flow.cfm_config.history_noise_std),
            noise_max: flow.cfm_config.history_noise_amax,
            dtype,
        })
    }

    pub fn schedule(&self, steps: usize, guidance: f32) -> Result<Schedule> {
        let zero_steps = ((steps + 1) as f64 * 0.04) as usize;
        let zero_steps = zero_steps.max(1);
        let steps = time_steps(steps)
            .into_iter()
            .enumerate()
            .map(|(index, (t, dt))| {
                let embedding = (index >= zero_steps).then(|| self.time_embedding(t)).transpose()?;
                Ok(Step { t, dt, embedding })
            })
            .collect::<Result<Vec<_>>>()?;
        transforms::eval(steps.iter().filter_map(|step| step.embedding.as_ref()))?;
        Ok(Schedule {
            last_cfg_step: steps.len() / 2,
            steps,
            guidance,
        })
    }

    pub(super) fn time_embedding(&self, t: f32) -> Result<Array> {
        let sinusoid = Array::from_slice(&sinusoidal(t, FLOW_HIDDEN as usize), &[1, 1, FLOW_HIDDEN]).as_dtype(self.dtype)?;
        Ok(mlp(&self.time_mlp, &sinusoid)?.add(&self.delta)?)
    }

    /// 历史按 `t` 加噪；`valid` 是 `[1, 历史帧, 1]` 的布尔，还没有内容的帧保持 0。
    pub(super) fn noisy_history(&self, history: &Array, valid: &Array, noise: &Array, t: f32) -> Result<Array> {
        let a = self.noise_max * t.clamp(0.0, 1.0);
        let shrink = Array::from_f32((1.0 - a * a).sqrt() - 1.0);
        let noisy = history
            .add(&history.subtract(&self.noise_mean)?.multiply(&shrink)?)?
            .add(&noise.multiply(&self.noise_std)?.multiply(&Array::from_f32(a))?)?;
        Ok(ops::r#where(valid, &noisy, &Array::from_f32(0.0))?)
    }

    /// 一次速度预测，返回 f32 的（条件，无条件）。`mu` 是 `[2, 2, hidden]`：第 0 行有条件，第 1 行全 0；`x`、`history` 是 f32。
    pub(super) fn velocity(&self, x: &Array, mu: &Array, time: &Array, history: &Array) -> Result<(Array, Array)> {
        let cond = self.cond_proj.forward(&history.as_dtype(self.dtype)?)?;
        let target = self.in_proj.forward(&x.as_dtype(self.dtype)?)?;
        let shared = ops::concatenate_axis(&[time, &cond, &target], 1)?;
        let shared = ops::broadcast_to(&shared, &[2, shared.dim(1), FLOW_HIDDEN])?;
        let tokens = ops::concatenate_axis(&[mu, &shared], 1)?;
        let hidden = self
            .stack
            .forward(&tokens, Attend::MaskedUntil(self.masked_layers, &self.history_mask))?;
        let first = hidden.dim(1) - PATCH_FRAMES;
        let velocity = self.out_proj.forward(&hidden.index((.., first.., ..)))?.as_dtype(Dtype::Float32)?;
        Ok((velocity.index((..1, .., ..)), velocity.index((1.., .., ..))))
    }

    /// 解出下一个 patch：`[1, 4, 64]`，f32。`mu` 是 `[1, 2, hidden]`；`noise` 与 `history_noise` 是标准正态。
    pub fn sample(
        &self,
        schedule: &Schedule,
        mu: &Array,
        history: &Array,
        valid: &Array,
        noise: &Array,
        history_noise: &Array,
    ) -> Result<Array> {
        let mu = ops::concatenate_axis(&[mu, &ops::zeros_dtype(&[1, MU_TOKENS, FLOW_HIDDEN], self.dtype)?], 0)?;
        let mut x = noise.clone();
        let mut momentum: Option<Array> = None;
        for (index, step) in schedule.steps.iter().enumerate() {
            let Some(embedding) = &step.embedding else { continue };
            let noisy = self.noisy_history(history, valid, history_noise, step.t)?;
            let (cond, uncond) = self.velocity(&x, &mu, embedding, &noisy)?;
            let velocity = if index < schedule.last_cfg_step {
                guided(&cond, &uncond, schedule.guidance)?
            } else {
                let mut difference = cond.subtract(&uncond)?;
                if let Some(previous) = &momentum {
                    difference = difference.add(&previous.multiply(&Array::from_f32(APG_MOMENTUM))?)?;
                }
                let update = orthogonal(&difference, &cond)?.multiply(&Array::from_f32(schedule.guidance - 1.0))?;
                momentum = Some(difference);
                cond.add(&update)?
            };
            x = x.subtract(&velocity.multiply(&Array::from_f32(step.dt))?)?;
            if index % EVAL_EVERY == EVAL_EVERY - 1 {
                transforms::async_eval([&x])?;
            }
        }
        Ok(x)
    }
}

/// 带最优缩放的 CFG：无条件预测先按它在条件预测上的投影缩放。
fn guided(cond: &Array, uncond: &Array, guidance: f32) -> Result<Array> {
    let dot = cond.multiply(uncond)?.sum(None)?;
    let norm = uncond.square()?.sum(None)?.add(&Array::from_f32(1e-8))?;
    let base = uncond.multiply(&dot.divide(&norm)?)?;
    Ok(base.add(&cond.subtract(&base)?.multiply(&Array::from_f32(guidance))?)?)
}

/// `value` 里与 `direction` 正交的部分。
fn orthogonal(value: &Array, direction: &Array) -> Result<Array> {
    let norm = direction.square()?.sum(None)?.sqrt()?.add(&Array::from_f32(1e-8))?;
    let unit = direction.divide(&norm)?;
    let along = value.multiply(&unit)?.sum(None)?;
    Ok(value.subtract(&unit.multiply(&along)?)?)
}

/// token 次序是 `mu` 2、时间 1、历史 16、目标 4：只有历史自己看得到历史。
fn history_mask() -> Array {
    let start = MU_TOKENS + 1;
    let end = start + HISTORY_FRAMES;
    let length = end + PATCH_FRAMES;
    let history = |index: i32| (start..end).contains(&index);
    let values: Vec<bool> = (0..length)
        .flat_map(|row| (0..length).map(move |column| history(row) || !history(column)))
        .collect();
    Array::from_slice(&values, &[length, length])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn time_goes_from_one_to_zero_and_the_steps_add_up() {
        for steps in [1, 8, 40] {
            let times = time_steps(steps);
            assert_eq!(times.len(), steps);
            assert_eq!(times[0].0, 1.0);
            assert!(times.windows(2).all(|pair| pair[1].0 < pair[0].0));
            let total: f32 = times.iter().map(|(_, dt)| dt).sum();
            assert!((total - 1.0).abs() < 1e-5, "{total}");
        }
    }

    #[test]
    fn sinusoid_is_sines_then_cosines() {
        let values = sinusoidal(0.0, 8);
        assert_eq!(values, [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0]);
        assert!((sinusoidal(0.001, 8)[0] - 1.0_f32.sin()).abs() < 1e-6);
    }
}
