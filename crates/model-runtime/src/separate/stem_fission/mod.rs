//! Stem Fission（Meta 的音乐分轨模型，`facebook/stem-fission`）：音频编码器的逐层特征引导一个时频 transformer 给混音的频谱打掩码。
//!
//! 移植自 stem-fission（https://github.com/facebookresearch/stem-fission ，MIT License，
//! Copyright (c) Meta Platforms, Inc. and affiliates）的 `stem_fission/{models,pipeline}.py`。
//! 修改：以 Rust 与 MLX 重写，接入按清单读取的模型包、进度与取消；权重加载时转成半精度；只要人声与背景时不算用不到的声部。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。
//!
//! 两个版本（[`Variant`]）共用一份模型图：v1-Small 一个网络同时出四个声部；v1-Large 人声、鼓、贝斯各一个网络，「其他」是
//! 混音减去这三轨。去混响的版本没有接。歌曲切成 8 秒一段、相互重叠着分离，再按线性淡变拼回去。
//!
//! 这里是与张量后端无关的部分：版本的结构与分段。[`resample`] 是上游的两组重采样；模型图在 `encoder` 与 `network`，
//! 编排在 `engine`（MLX，只在 Apple Silicon 上编译）。

pub mod resample;

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod encoder;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
pub mod engine;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod network;
#[cfg(all(test, feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod parity_tests;
#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
mod weights;

/// 分离网络的工作采样率。
pub const SAMPLE_RATE: u32 = 44_100;
/// 一段的长度：8 秒。
pub const CHUNK: usize = 8 * SAMPLE_RATE as usize;
/// 段与段之间的淡变长度。
const FADE: usize = CHUNK / 10;
/// 分离网络的频谱：一帧 10 毫秒。
pub(crate) const N_FFT: usize = 2048;
pub(crate) const HOP: usize = 441;
pub(crate) const BINS: usize = N_FFT / 2 + 1;

/// 声部。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Stem {
    Vocals,
    Drums,
    Bass,
    Other,
}

/// 音频编码器的结构。
#[derive(Debug, Clone, Copy)]
pub struct EncoderConfig {
    pub dim: i32,
    pub depth: usize,
}

/// 分离网络的结构。
#[derive(Debug, Clone, Copy)]
pub struct NetworkConfig {
    pub stems: usize,
    pub dim: i32,
    pub heads: i32,
    pub bands: i32,
    pub spectral_dim: i32,
    pub spectral_heads: i32,
    /// 每一层的时间步长（相对频谱帧）。
    pub strides: &'static [usize],
    /// 训练时的细化遍数；0 是一遍出结果的网络。细化的网络另估计「其余」，每一遍把当前的估计改得更准。
    pub refinement: usize,
    /// 时间方向的块里有没有深度卷积。
    pub convolution: bool,
    /// 注意力的输出另加一份按头缩放的 value。
    pub value_gain: bool,
}

/// 一个权重文件里的分离网络：清单里的文件名前缀，按输出次序的声部。
#[derive(Debug, Clone, Copy)]
pub struct NetworkFile {
    pub prefix: &'static str,
    pub stems: &'static [Stem],
}

/// 发布的一个版本。
#[derive(Debug)]
pub struct Variant {
    /// 编码器权重的文件名前缀：也用来认出模型包是哪个版本。
    pub encoder_prefix: &'static str,
    pub encoder: EncoderConfig,
    pub network: NetworkConfig,
    pub files: &'static [NetworkFile],
    /// 每一段细化几遍。
    pub passes: usize,
    /// 每个样本被几段盖住。
    pub overlap: usize,
}

/// v1-Small，上游的默认质量（`medium`）。
pub static SMALL: Variant = Variant {
    encoder_prefix: "stem-fission-v1-Small-encoder-",
    encoder: EncoderConfig { dim: 1024, depth: 24 },
    network: NetworkConfig {
        stems: 4,
        dim: 384,
        heads: 6,
        bands: 128,
        spectral_dim: 128,
        spectral_heads: 4,
        strides: &[1, 2, 4, 8, 8, 4, 2, 1],
        refinement: 0,
        convolution: true,
        value_gain: true,
    },
    files: &[NetworkFile {
        prefix: "stem-fission-v1-Small-separator-",
        stems: &[Stem::Drums, Stem::Bass, Stem::Other, Stem::Vocals],
    }],
    passes: 1,
    overlap: 2,
};

/// v1-Large。只算一遍（上游的 `medium`）：三遍的人声与一遍的相差约 −31 dB，听不出来，耗时却是三倍。
pub static LARGE: Variant = Variant {
    encoder_prefix: "stem-fission-v1-Large-encoder-",
    encoder: EncoderConfig { dim: 1280, depth: 32 },
    network: NetworkConfig {
        stems: 1,
        dim: 512,
        heads: 8,
        bands: 256,
        spectral_dim: 192,
        spectral_heads: 8,
        strides: &[1; 8],
        refinement: 3,
        convolution: false,
        value_gain: false,
    },
    files: &[
        NetworkFile {
            prefix: "stem-fission-v1-Large-vocals-",
            stems: &[Stem::Vocals],
        },
        NetworkFile {
            prefix: "stem-fission-v1-Large-drums-",
            stems: &[Stem::Drums],
        },
        NetworkFile {
            prefix: "stem-fission-v1-Large-bass-",
            stems: &[Stem::Bass],
        },
    ],
    passes: 1,
    overlap: 2,
};

/// 一首歌怎么切段：两端先按镜像各延长 `padding` 个样本，再从 `starts` 各取一段。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Chunks {
    pub padding: usize,
    pub starts: Vec<usize>,
}

/// 照上游切段：歌够长时两端各延长一段重叠，头尾也就有同样多的段盖住；段长固定，最后一段可以不足。
pub fn plan_chunks(samples: usize, overlap: usize) -> Chunks {
    let hop = CHUNK / overlap;
    let margin = CHUNK - hop;
    let padding = if samples > 2 * margin { margin } else { 0 };
    Chunks {
        padding,
        starts: (0..padding + samples).step_by(hop).collect(),
    }
}

/// 一段的权重：除了歌的开头与结尾，两头各用 0.8 秒线性淡入淡出。
pub fn chunk_window(length: usize, overlap: usize, first: bool, last: bool) -> Vec<f32> {
    let mut window = vec![1.0; length];
    if overlap > 1 {
        let ramp = |index: usize| index as f32 / (FADE - 1) as f32;
        if !first {
            for (index, weight) in window.iter_mut().take(FADE).enumerate() {
                *weight = ramp(index);
            }
        }
        if !last {
            for (index, weight) in window.iter_mut().rev().take(FADE).enumerate() {
                *weight = ramp(index);
            }
        }
    }
    window
}

/// 延长后的第 `index` 个样本在原来的哪里（不重复边缘样本的镜像；`index` 从 `-padding` 起算）。
pub(crate) fn mirrored(index: isize, samples: usize) -> usize {
    let last = samples as isize - 1;
    let index = index.abs();
    (if index > last { 2 * last - index } else { index }) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 上游 `test_overlapping_chunks_add_up_to_the_song`：不改动每一段，拼回来就是原来的歌。
    #[test]
    fn overlapping_chunks_add_up_to_the_song() {
        for overlap in [1, 2, 4] {
            for samples in [1, CHUNK / 2 + 1, CHUNK, 2 * CHUNK + 100] {
                let song: Vec<f32> = (0..samples).map(|i| ((i * 7919) % 1000) as f32 / 1000.0).collect();
                let chunks = plan_chunks(samples, overlap);
                let total = samples + 2 * chunks.padding;
                let (mut sum, mut weight) = (vec![0.0_f32; total], vec![0.0_f32; total]);
                for &start in &chunks.starts {
                    let end = (start + CHUNK).min(total);
                    let window = chunk_window(end - start, overlap, start == 0, end == total);
                    for (offset, w) in window.iter().enumerate() {
                        let at = start + offset;
                        sum[at] += w * song[mirrored(at as isize - chunks.padding as isize, samples)];
                        weight[at] += w;
                    }
                }
                for (index, expected) in song.iter().enumerate() {
                    let at = index + chunks.padding;
                    assert!((sum[at] / weight[at] - expected).abs() < 1e-5, "{overlap} {samples} {index}");
                }
            }
        }
    }

    #[test]
    fn long_songs_are_extended_at_both_ends() {
        assert_eq!(
            plan_chunks(CHUNK, 2),
            Chunks {
                padding: 0,
                starts: vec![0, CHUNK / 2]
            }
        );
        let chunks = plan_chunks(3 * CHUNK, 2);
        assert_eq!((chunks.padding, chunks.starts.len()), (CHUNK / 2, 7));
        assert_eq!([-2, -1, 0, 4, 5, 6].map(|i| mirrored(i, 5)), [2, 1, 0, 4, 3, 2]);
    }
}
