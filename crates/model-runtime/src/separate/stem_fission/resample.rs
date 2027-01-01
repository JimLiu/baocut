//! 带限重采样：等价于 `torchaudio.functional.resample`（sinc 插值，Hann 或 Kaiser 窗），按相位预先算好滤波器。
//!
//! 移植自 stem-fission（MIT License，Copyright (c) Meta Platforms, Inc. and affiliates）的 `stem_fission/{encoder,pipeline}.py`
//! 所用的两组参数。修改：以 Rust 重写，滤波器只留非零的部分。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

use std::f64::consts::PI;

/// 滤波器的长度（每侧过零点数）、截止（相对较低的那个 Nyquist）与窗。
#[derive(Debug, Clone, Copy)]
pub struct Filter {
    zeros: f64,
    rolloff: f64,
    /// Kaiser 窗的 beta；`None` 用 Hann 窗。
    kaiser: Option<f64>,
}

/// torchaudio 的默认参数：编码器的输入。
pub const ENCODER_INPUT: Filter = Filter {
    zeros: 6.0,
    rolloff: 0.99,
    kaiser: None,
};
/// 上游用来把歌换到模型采样率的参数。
pub const SONG: Filter = Filter {
    zeros: 64.0,
    rolloff: 0.95,
    kaiser: Some(14.77),
};

/// 第一类零阶修正贝塞尔函数。
fn bessel_i0(x: f64) -> f64 {
    let (mut sum, mut term, mut k) = (1.0, 1.0, 1.0);
    while term > sum * 1e-17 {
        term *= (x / (2.0 * k)).powi(2);
        sum += term;
        k += 1.0;
    }
    sum
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 { a } else { gcd(b, a % b) }
}

/// 把 `input` 从 `from` Hz 换到 `to` Hz，输出 `ceil(长度 × to / from)` 个样本；相同采样率原样返回。
pub fn resample(input: &[f32], from: u32, to: u32, filter: Filter) -> Vec<f32> {
    if from == to || input.is_empty() {
        return input.to_vec();
    }
    let divisor = gcd(from as usize, to as usize);
    let (orig, new) = (from as usize / divisor, to as usize / divisor);
    let cutoff = orig.min(new) as f64 * filter.rolloff;
    let reach = filter.zeros * orig as f64 / cutoff;
    // 每个相位一组抽头：第 `phase` 个输出对着输入里 `phase × orig / new` 的位置。
    let taps: Vec<(isize, Vec<f32>)> = (0..new)
        .map(|phase| {
            let center = phase as f64 * orig as f64 / new as f64;
            let (first, last) = ((center - reach).ceil() as isize, (center + reach).floor() as isize);
            let weights = (first..=last)
                .map(|index| {
                    let t = (index as f64 - center) * cutoff / orig as f64;
                    let position = (t / filter.zeros).clamp(-1.0, 1.0);
                    let window = match filter.kaiser {
                        Some(beta) => bessel_i0(beta * (1.0 - position * position).sqrt()) / bessel_i0(beta),
                        None => (position * PI / 2.0).cos().powi(2),
                    };
                    let sinc = if t == 0.0 { 1.0 } else { (PI * t).sin() / (PI * t) };
                    (sinc * window * cutoff / orig as f64) as f32
                })
                .collect();
            (first, weights)
        })
        .collect();
    let length = (input.len() * new).div_ceil(orig);
    (0..length)
        .map(|n| {
            let (first, weights) = &taps[n % new];
            let start = (n / new * orig) as isize + first;
            let skip = (-start).max(0) as usize;
            let from = (start + skip as isize) as usize;
            let available = input.get(from..).unwrap_or_default();
            weights.iter().skip(skip).zip(available).map(|(w, x)| w * x).sum()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_tones_and_lengths() {
        let tone = |rate: u32, samples: usize| -> Vec<f32> {
            (0..samples)
                .map(|i| (2.0 * PI * 1000.0 * i as f64 / f64::from(rate)).sin() as f32)
                .collect()
        };
        for (from, to, filter) in [(44_100, 24_000, ENCODER_INPUT), (48_000, 44_100, SONG), (16_000, 44_100, SONG)] {
            let output = resample(&tone(from, from as usize + 7), from, to, filter);
            assert_eq!(output.len(), ((from as usize + 7) * to as usize).div_ceil(from as usize));
            let expected = tone(to, output.len());
            let worst = (400..output.len() - 400)
                .map(|i| (output[i] - expected[i]).abs())
                .fold(0.0, f32::max);
            assert!(worst < 5e-3, "{from} -> {to}: {worst}");
        }
        assert_eq!(resample(&[0.5, 1.0], 44_100, 44_100, SONG), [0.5, 1.0]);
        assert!(resample(&[], 48_000, 44_100, SONG).is_empty());
        assert_eq!(resample(&[1.0], 48_000, 44_100, SONG).len(), 1);
    }
}
