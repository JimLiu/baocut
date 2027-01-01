//! 加载好的 Stem Fission：切段、逐段分离、拼回整首歌。
//!
//! 移植自 stem-fission（MIT License，Copyright (c) Meta Platforms, Inc. and affiliates）的 `stem_fission/pipeline.py`。
//! 修改：以 Rust 重写，接入进度与取消；只要人声与背景时只跑人声的网络。
//! 原始许可全文：`crates/model-runtime/licenses/stem-fission.txt`；来源范围见根目录 `THIRD_PARTY_NOTICES.md`。

use anyhow::{Context, Result, bail, ensure};
use mlx_rs::Dtype;
use std::path::Path;

use super::encoder::AudioEncoder;
use super::network::Network;
use super::resample::{SONG, resample};
use super::weights::Weights;
use super::{CHUNK, LARGE, SAMPLE_RATE, SMALL, Stem, Variant, chunk_window, mirrored, plan_chunks};
use crate::backend::mlx::runtime::{MemoryCacheGuard, ModelMemoryCacheGuard, configure_memory_cache};
use crate::bundle::VerifiedFiles;
use crate::separate::types::{SeparatedStems, SeparationProgress, StereoAudio, VocalsAndBackground};
use crate::separate::{ProgressSink, Separator};

/// 推理精度。上游在 GPU 上用 bfloat16；实测 float16 一样快，与 f32 的差小约十倍，静音到满幅都不溢出（见对拍测试）。
const PRECISION: Dtype = Dtype::Float16;

pub struct StemFission {
    variant: &'static Variant,
    pub(super) encoder: AudioEncoder,
    pub(super) networks: Vec<(&'static [Stem], Network)>,
    /// 放在最后：权重先析构，再清 MLX 的缓存。
    _memory: ModelMemoryCacheGuard,
}

/// 调用方要的一路输出：哪几个声部相加。
type Mix = &'static [Stem];

impl StemFission {
    /// 从模型包的 `separator` 组件加载；清单里有哪个版本的编码器就是哪个版本。
    pub fn load(files: &VerifiedFiles) -> Result<Self> {
        Self::load_with(files, PRECISION)
    }

    pub(super) fn load_with(files: &VerifiedFiles, dtype: Dtype) -> Result<Self> {
        configure_memory_cache()?;
        let find = |prefix: &str| files.require_extension_in("", "pt").map(|paths| find_file(&paths, prefix));
        let variant = if find(LARGE.encoder_prefix)?.is_some() { &LARGE } else { &SMALL };
        let open = |prefix: &str| -> Result<Weights> {
            let Some(path) = find(prefix)? else {
                // 没有这个文件：按清单报缺文件，与别的模型族一样。
                files.require(&format!("{prefix}*.pt"))?;
                bail!("missing {prefix}*.pt");
            };
            Weights::open(&path, dtype).with_context(|| format!("loading {prefix}*.pt"))
        };
        let _memory = ModelMemoryCacheGuard;
        let encoder = AudioEncoder::load(open(variant.encoder_prefix)?, variant.encoder, dtype)?;
        let networks = variant
            .files
            .iter()
            .map(|file| {
                let network = Network::load(open(file.prefix)?, variant.network, variant.encoder.depth + 1, dtype)?;
                Ok((file.stems, network))
            })
            .collect::<Result<_>>()?;
        Ok(Self {
            variant,
            encoder,
            networks,
            _memory,
        })
    }

    /// 分离一整首歌（模型采样率），得到 `mixes` 里每一路的左、右声道。只跑用得到的网络。
    fn separate_song(&self, song: &[Vec<f32>; 2], mixes: &[Mix], progress: ProgressSink<'_>) -> Result<Vec<Vec<f32>>> {
        let samples = song[0].len();
        ensure!(samples == song[1].len(), "the two channels differ in length");
        let Variant { passes, overlap, .. } = *self.variant;
        let networks: Vec<_> = self
            .networks
            .iter()
            .filter(|(stems, _)| mixes.iter().any(|mix| stems.iter().any(|stem| mix.contains(stem))))
            .collect();
        let chunks = plan_chunks(samples, overlap);
        let extended = samples + 2 * chunks.padding;
        // 一遍出结果的网络每段算一步。
        let steps_per_chunk = networks.len() * if self.variant.network.refinement > 0 { passes } else { 1 };
        let total = chunks.starts.len() * steps_per_chunk;
        let mut done = 0;
        let mut step = |done: usize| -> Result<()> {
            if !progress(SeparationProgress::Window { done, total }) {
                bail!("cancelled");
            }
            Ok(())
        };
        step(0)?;

        let mut sums = vec![vec![0.0_f32; samples]; mixes.len() * 2];
        let mut weights = vec![0.0_f32; samples];
        for &start in &chunks.starts {
            let end = (start + CHUNK).min(extended);
            let length = end - start;
            let position = |offset: usize| (start + offset) as isize - chunks.padding as isize;
            let mut chunk: Vec<Vec<f32>> = song
                .iter()
                .map(|channel| (0..length).map(|offset| channel[mirrored(position(offset), samples)]).collect())
                .collect();
            let features = self.encoder.forward(&chunk[0], &chunk[1])?;
            features.eval()?;
            // 不足一段的补满：够长时用镜像，否则用静音。
            for channel in &mut chunk {
                let reflect = length > CHUNK / 2;
                for offset in length..CHUNK {
                    let value = if reflect { channel[mirrored(offset as isize, length)] } else { 0.0 };
                    channel.push(value);
                }
            }

            let window = chunk_window(length, overlap, start == 0, end == extended);
            // 两端延长出来的部分只用来给模型上下文，不累加。
            let kept = |offset: usize| usize::try_from(position(offset)).ok().filter(|&at| at < samples);
            for (offset, weight) in window.iter().enumerate() {
                if let Some(at) = kept(offset) {
                    weights[at] += weight;
                }
            }
            for (stems, network) in &networks {
                let estimates = network.forward(&chunk, &features, passes, &mut || {
                    done += 1;
                    step(done)
                })?;
                for (index, stem) in stems.iter().enumerate() {
                    for (output, _) in mixes.iter().enumerate().filter(|(_, mix)| mix.contains(stem)) {
                        for channel in 0..2 {
                            let sum = &mut sums[output * 2 + channel];
                            let estimate = &estimates[index * 2 + channel];
                            for (offset, (weight, value)) in window.iter().zip(estimate).enumerate() {
                                if let Some(at) = kept(offset) {
                                    sum[at] += weight * value;
                                }
                            }
                        }
                    }
                }
            }
        }
        for channel in &mut sums {
            for (value, weight) in channel.iter_mut().zip(&weights) {
                *value /= weight;
            }
        }
        Ok(sums)
    }

    /// 「其他」由网络给出，还是混音减去别的声部。
    fn has_other(&self) -> bool {
        self.networks.iter().any(|(stems, _)| stems.contains(&Stem::Other))
    }

    fn run(&self, mix: &StereoAudio, mixes: &[Mix], progress: ProgressSink<'_>) -> Result<(StereoAudio, Vec<StereoAudio>)> {
        let _cache = MemoryCacheGuard::new();
        let song = [&mix.left, &mix.right].map(|channel| resample(channel, mix.sample_rate, SAMPLE_RATE, SONG));
        let mut outputs = if song[0].is_empty() {
            vec![Vec::new(); mixes.len() * 2]
        } else {
            self.separate_song(&song, mixes, progress)?
        }
        .into_iter();
        let mut stereo = Vec::new();
        while let (Some(left), Some(right)) = (outputs.next(), outputs.next()) {
            stereo.push(StereoAudio {
                left,
                right,
                sample_rate: SAMPLE_RATE,
            });
        }
        let [left, right] = song;
        let song = StereoAudio {
            left,
            right,
            sample_rate: SAMPLE_RATE,
        };
        Ok((song, stereo))
    }
}

fn find_file(paths: &[&Path], prefix: &str) -> Option<std::path::PathBuf> {
    paths
        .iter()
        .find(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with(prefix))
        })
        .map(|path| path.to_path_buf())
}

/// 从 `song` 里减去 `part`。
fn subtract(song: &mut StereoAudio, part: &StereoAudio) {
    for (channel, other) in [(&mut song.left, &part.left), (&mut song.right, &part.right)] {
        for (value, other) in channel.iter_mut().zip(other) {
            *value -= other;
        }
    }
}

impl Separator for StemFission {
    fn sample_rate(&self) -> u32 {
        SAMPLE_RATE
    }

    fn separate(&mut self, mix: &StereoAudio, progress: ProgressSink<'_>) -> Result<SeparatedStems> {
        let mixes: [Mix; 4] = [&[Stem::Vocals], &[Stem::Drums], &[Stem::Bass], &[Stem::Other]];
        let count = if self.has_other() { 4 } else { 3 };
        let (mut rest, stems) = self.run(mix, &mixes[..count], progress)?;
        let mut stems = stems.into_iter();
        let mut next = || stems.next().context("a stem is missing");
        let (vocals, drums, bass) = (next()?, next()?, next()?);
        let other = if self.has_other() {
            next()?
        } else {
            for part in [&vocals, &drums, &bass] {
                subtract(&mut rest, part);
            }
            rest
        };
        Ok(SeparatedStems {
            drums,
            bass,
            other,
            vocals,
        })
    }

    fn separate_vocals(&mut self, mix: &StereoAudio, progress: ProgressSink<'_>) -> Result<VocalsAndBackground> {
        let mixes: [Mix; 2] = [&[Stem::Vocals], &[Stem::Drums, Stem::Bass, Stem::Other]];
        let count = if self.has_other() { 2 } else { 1 };
        let (mut rest, stems) = self.run(mix, &mixes[..count], progress)?;
        let mut stems = stems.into_iter();
        let vocals = stems.next().context("the vocals are missing")?;
        let background = match stems.next() {
            Some(background) => background,
            // 「其他」是混音减去人声、鼓与贝斯，加回后两者就是混音减去人声。
            None => {
                subtract(&mut rest, &vocals);
                rest
            }
        };
        Ok(VocalsAndBackground { vocals, background })
    }
}
