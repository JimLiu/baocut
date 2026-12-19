//! 本文件移植自 Haas-ASR（https://github.com/third-intelligence/Haas-ASR，third-intelligence）。
//! 对应上游文件：`ondevice/gguf/src/mel.cpp`。
//! SPDX-License-Identifier: Apache-2.0
//! 修改：BaoCut 以 Rust 重写相关算法，并适配本项目的 MLX / candle 后端、模型包与转写接口。
//! 原始许可全文：`crates/model-runtime/licenses/haas-asr.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! Haas 的 log-mel 前端：NeMo `FilterbankFeatures.forward`（推理态）对一条音频的算法，照上游 `haas-gguf` 的 `mel.cpp` 移植。
//!
//! 预加重 → 居中补零的 STFT（`win_length` 的窗放在 `n_fft` 正中）→ |X|^mag_power → mel 滤波器组 → log(x + guard)
//! → 每个 mel 维在有效帧上归一化（均值、无偏标准差 + eps）。窗与滤波器组取自模型文件，就是 NeMo 的原值；FFT 用双精度，
//! 与上游一致。NeMo 的最后一帧（下标 `样本数 / hop`）落在补零里，不算。

use std::sync::Arc;

use anyhow::{Result, ensure};
use realfft::num_complex::Complex;
use realfft::{RealFftPlanner, RealToComplex};

use super::config::HaasConfig;
use super::gguf::GgufFile;

pub struct Frontend {
    n_fft: usize,
    hop: usize,
    n_mels: usize,
    preemph: f32,
    mag_power: f32,
    log_guard: f32,
    log_guard_clamp: bool,
    normalize_eps: f32,
    window: Vec<f32>,
    /// `[n_mels][n_fft / 2 + 1]`。
    filters: Vec<f32>,
    /// 每个 mel 滤波器非零的频点区间 `[first, last)`。
    spans: Vec<(usize, usize)>,
    fft: Arc<dyn RealToComplex<f64>>,
}

/// 一条音频的特征：`[frames][n_mels]`，按帧连续。
pub struct LogMel {
    pub values: Vec<f32>,
    pub frames: usize,
}

impl Frontend {
    pub fn load(file: &GgufFile, config: &HaasConfig) -> Result<Self> {
        let bins = config.n_fft / 2 + 1;
        let window = file.host_f32s("preprocessor.featurizer.window", config.win_length)?;
        let filters = file.host_f32s("preprocessor.featurizer.fb", config.n_mels * bins)?;
        let spans = filters
            .chunks_exact(bins)
            .map(|row| {
                let first = row.iter().position(|&value| value != 0.0).unwrap_or(bins);
                let last = row.iter().rposition(|&value| value != 0.0).map_or(first, |index| index + 1);
                (first, last.max(first))
            })
            .collect();
        ensure!(config.hop_length > 0, "hop_length must be positive");
        Ok(Self {
            n_fft: config.n_fft,
            hop: config.hop_length,
            n_mels: config.n_mels,
            preemph: config.preemph,
            mag_power: config.mag_power,
            log_guard: config.log_guard,
            log_guard_clamp: config.log_guard_clamp,
            normalize_eps: config.normalize_eps,
            window,
            filters,
            spans,
            fft: RealFftPlanner::<f64>::new().plan_fft_forward(config.n_fft),
        })
    }

    /// 音频（16 kHz 单声道）→ 归一化后的 log-mel。不足两帧（归一化要无偏标准差）时 `None`。
    pub fn log_mel(&self, audio: &[f32]) -> Option<LogMel> {
        let n = audio.len();
        let frames = n / self.hop;
        if frames < 2 {
            return None;
        }
        // 预加重用单精度，与 torch 一致。
        let mut x = Vec::with_capacity(n);
        x.push(audio[0]);
        x.extend(audio.windows(2).map(|pair| pair[1] - self.preemph * pair[0]));

        let bins = self.n_fft / 2 + 1;
        let pad = (self.n_fft / 2) as isize;
        let win_offset = ((self.n_fft - self.window.len()) / 2) as isize;
        let mut frame = self.fft.make_input_vec();
        let mut spectrum = self.fft.make_output_vec();
        let mut scratch = self.fft.make_scratch_vec();
        let mut power = vec![0f64; bins];
        let mut mel = vec![0f32; frames * self.n_mels];
        for t in 0..frames {
            frame.fill(0.0);
            // 窗的第 w 个点落在信号的 base + win_offset + w；越出信号的部分是补的零。
            let start = t as isize * self.hop as isize - pad + win_offset;
            let w_start = (-start).max(0) as usize;
            let w_end = (n as isize - start).clamp(0, self.window.len() as isize) as usize;
            for w in w_start..w_end {
                let sample = x[(start + w as isize) as usize];
                frame[win_offset as usize + w] = f64::from(sample) * f64::from(self.window[w]);
            }
            self.fft
                .process_with_scratch(&mut frame, &mut spectrum, &mut scratch)
                .expect("FFT buffers have the planned sizes");
            for (value, bin) in power.iter_mut().zip(&spectrum) {
                *value = magnitude_power(*bin, self.mag_power);
            }
            let row = &mut mel[t * self.n_mels..(t + 1) * self.n_mels];
            for (m, value) in row.iter_mut().enumerate() {
                let (first, last) = self.spans[m];
                let filter = &self.filters[m * bins..(m + 1) * bins];
                let mut sum = 0f64;
                for k in first..last {
                    sum += f64::from(filter[k]) * power[k];
                }
                let energy = sum as f32;
                *value = if self.log_guard_clamp {
                    energy.max(self.log_guard).ln()
                } else {
                    (energy + self.log_guard).ln()
                };
            }
        }
        self.normalize(&mut mel, frames);
        Some(LogMel { values: mel, frames })
    }

    /// 每个 mel 维在全部帧上减均值、除以（无偏标准差 + eps）。累加用双精度，与上游一致。
    fn normalize(&self, mel: &mut [f32], frames: usize) {
        let mut sum = vec![0f64; self.n_mels];
        for row in mel.chunks_exact(self.n_mels) {
            for (total, &value) in sum.iter_mut().zip(row) {
                *total += f64::from(value);
            }
        }
        let mut squares = vec![0f64; self.n_mels];
        for row in mel.chunks_exact(self.n_mels) {
            for m in 0..self.n_mels {
                let deviation = f64::from(row[m]) - sum[m] / frames as f64;
                squares[m] += deviation * deviation;
            }
        }
        let mean: Vec<f32> = sum.iter().map(|&total| (total / frames as f64) as f32).collect();
        let inv_std: Vec<f32> = squares
            .iter()
            .map(|&total| 1.0 / ((total / (frames - 1) as f64).sqrt() as f32 + self.normalize_eps))
            .collect();
        for row in mel.chunks_exact_mut(self.n_mels) {
            for m in 0..self.n_mels {
                row[m] = (row[m] - mean[m]) * inv_std[m];
            }
        }
    }
}

fn magnitude_power(bin: Complex<f64>, mag_power: f32) -> f64 {
    let squared = bin.norm_sqr();
    if mag_power == 2.0 {
        squared
    } else {
        squared.sqrt().powf(f64::from(mag_power))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frontend(n_fft: usize, win: usize, hop: usize, n_mels: usize) -> Frontend {
        let bins = n_fft / 2 + 1;
        // 每个 mel 维只取一个频点：第 m 维 = 第 m + 1 个频点的功率。
        let mut filters = vec![0f32; n_mels * bins];
        for m in 0..n_mels {
            filters[m * bins + m + 1] = 1.0;
        }
        let spans = (0..n_mels).map(|m| (m + 1, m + 2)).collect();
        Frontend {
            n_fft,
            hop,
            n_mels,
            preemph: 0.0,
            mag_power: 2.0,
            log_guard: 2f32.powi(-24),
            log_guard_clamp: false,
            normalize_eps: 1e-5,
            window: vec![1.0; win],
            filters,
            spans,
            fft: RealFftPlanner::<f64>::new().plan_fft_forward(n_fft),
        }
    }

    #[test]
    fn too_short_audio_has_no_features() {
        let frontend = frontend(16, 8, 4, 3);
        assert!(frontend.log_mel(&[0.1; 7]).is_none());
        assert_eq!(frontend.log_mel(&[0.1; 8]).unwrap().frames, 2);
    }

    /// 归一化后每一维的均值是 0、无偏标准差约为 1（eps 让它略小于 1）。
    #[test]
    fn normalizes_each_feature() {
        let n_fft = 16;
        let frontend = frontend(n_fft, 12, 4, 3);
        let audio: Vec<f32> = (0..64)
            .map(|i| {
                let t = i as f32 / n_fft as f32;
                (2.0 * std::f32::consts::PI * 2.0 * t).cos() * (1.0 + t) + 0.3 * (2.0 * std::f32::consts::PI * 3.0 * t).sin()
            })
            .collect();
        let mel = frontend.log_mel(&audio).unwrap();
        assert_eq!(mel.frames, 16);
        for m in 0..3 {
            let column: Vec<f32> = mel.values.iter().skip(m).step_by(3).copied().collect();
            let mean = column.iter().sum::<f32>() / column.len() as f32;
            let variance = column.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / (column.len() - 1) as f32;
            assert!(mean.abs() < 1e-4, "feature {m} mean {mean}");
            assert!((variance.sqrt() - 1.0).abs() < 1e-3, "feature {m} std {}", variance.sqrt());
        }
    }
}
