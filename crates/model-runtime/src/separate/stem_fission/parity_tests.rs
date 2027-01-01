//! 与上游 Python（f32）逐模块对拍，并量速度与内存。参考张量由上游代码在同一段音乐上导出。
//!
//! ```sh
//! BAOCUT_TEST_MODELS_DIR=<模型目录> BAOCUT_STEM_FISSION_REF=<参考张量目录> \
//!   cargo test -p model-runtime --release --lib stem_fission -- --ignored --nocapture --test-threads=1
//! ```
//!
//! 参考目录里是 `v1-Small.safetensors` 与 `v1-Large.safetensors`。`BAOCUT_STEM_FISSION_SONG` 给一个 WAV 时另量整首歌。

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Instant;

use mlx_rs::{Array, Dtype};

use super::encoder::log_mel;
use super::engine::StemFission;
use super::resample::{ENCODER_INPUT, SONG, resample};
use super::{LARGE, SAMPLE_RATE, SMALL, Stem, Variant};
use crate::backend::mlx::runtime::{MLX_TEST_LOCK, memory_snapshot};
use crate::bundle::{FAMILY_STEM_FISSION, FileEntry, ModelFiles, VerifiedFiles};
use crate::separate::types::{SeparationProgress, StereoAudio};
use crate::separate::{Separator, wav};
use crate::speech::mel::make_slaney_filterbank;

fn directory(variable: &str) -> PathBuf {
    PathBuf::from(std::env::var_os(variable).unwrap_or_else(|| panic!("set {variable}")))
}

fn files(variant: &Variant) -> VerifiedFiles {
    let dir = directory("BAOCUT_TEST_MODELS_DIR").join("facebook/stem-fission");
    let prefixes: Vec<&str> = std::iter::once(variant.encoder_prefix)
        .chain(variant.files.iter().map(|file| file.prefix))
        .collect();
    let files = std::fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap())
        .filter(|entry| {
            prefixes
                .iter()
                .any(|prefix| entry.file_name().to_string_lossy().starts_with(prefix))
        })
        .map(|entry| FileEntry {
            path: entry.file_name().to_string_lossy().into_owned(),
            sha256: String::new(),
            byte_length: entry.metadata().unwrap().len(),
        })
        .collect();
    let files = ModelFiles {
        family: FAMILY_STEM_FISSION.to_owned(),
        revision: String::new(),
        dir: dir.to_string_lossy().into_owned(),
        files,
    };
    files.verify("separator").unwrap()
}

struct Reference(HashMap<String, Array>);

impl Reference {
    fn load(name: &str) -> Self {
        let path = directory("BAOCUT_STEM_FISSION_REF").join(format!("{name}.safetensors"));
        Self(Array::load_safetensors(path).unwrap())
    }

    /// 一个张量，按最后一维切成一行一行。
    fn rows(&self, name: &str) -> Vec<Vec<f32>> {
        let value = &self.0[name];
        value.eval().unwrap();
        let width = *value.shape().last().unwrap() as usize;
        value
            .try_as_slice::<f32>()
            .unwrap()
            .chunks_exact(width)
            .map(<[f32]>::to_vec)
            .collect()
    }

    fn stereo(&self, name: &str, sample_rate: u32) -> StereoAudio {
        let [left, right]: [Vec<f32>; 2] = self.rows(name).try_into().unwrap();
        StereoAudio { left, right, sample_rate }
    }
}

/// 相对误差：差的能量比参考的能量，开方。
fn error(actual: &[f32], expected: &[f32]) -> f64 {
    assert_eq!(actual.len(), expected.len());
    let (mut difference, mut energy) = (0.0, 0.0);
    for (a, e) in actual.iter().zip(expected) {
        difference += f64::from(a - e).powi(2);
        energy += f64::from(*e).powi(2);
    }
    (difference / energy.max(1e-12)).sqrt()
}

fn channels(audio: &StereoAudio) -> Vec<f32> {
    [audio.left.as_slice(), &audio.right].concat()
}

/// `features` 是编码器特征的限值，`limit` 是分离结果的。
fn matches_upstream(variant: &'static Variant, name: &str, dtype: Dtype, features_limit: f64, limit: f64) {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let reference = Reference::load(name);
    let check = |what: &str, actual: &[f32], expected: &[f32], limit: f64| {
        let error = error(actual, expected);
        println!("{name} {what:<28} {error:.2e} (limit {limit:.0e})");
        assert!(error < limit, "{what}");
    };
    let chunk = reference.stereo("chunk", SAMPLE_RATE);

    // CPU 上的前端。
    let song = reference.stereo("song", 48_000);
    let song_44100 = [&song.left, &song.right].map(|c| resample(c, 48_000, SAMPLE_RATE, SONG)).concat();
    check("song resampling", &song_44100, &reference.rows("song_44100").concat(), 1e-5);
    let mono: Vec<f32> = chunk.left.iter().zip(&chunk.right).map(|(l, r)| (l + r) * 0.5).collect();
    let mono = resample(&mono, SAMPLE_RATE, 24_000, ENCODER_INPUT);
    check("encoder resampling", &mono, &reference.rows("mono_24000").concat(), 1e-5);
    let mel = log_mel(&mono, &make_slaney_filterbank(24_000, 1024, 128)).unwrap();
    check("mel", &mel, &reference.rows("mel").concat(), 1e-4);

    let started = Instant::now();
    let model = StemFission::load_with(&files(variant), dtype).unwrap();
    println!(
        "{name} {dtype:?}: loaded in {:.1?}, {} MB",
        started.elapsed(),
        memory_snapshot().0 / 1_000_000
    );
    let started = Instant::now();
    let features = model.encoder.forward(&chunk.left, &chunk.right).unwrap();
    features.eval().unwrap();
    println!("{name} {dtype:?}: encoder {:.2?}", started.elapsed());
    let values = features.as_dtype(Dtype::Float32).unwrap().reshape(&[-1]).unwrap();
    values.eval().unwrap();
    check(
        &format!("features {dtype:?}"),
        values.try_as_slice::<f32>().unwrap(),
        &reference.rows("features").concat(),
        features_limit,
    );

    let mixture = [chunk.left.clone(), chunk.right.clone()];
    for (stems, network) in &model.networks {
        let first = format!("{:?}", stems[0]).to_lowercase();
        for passes in [1, 3] {
            let Some(_) = reference.0.get(&format!("pass{passes}.{first}")) else {
                continue;
            };
            let started = Instant::now();
            let output = network.forward(&mixture, &features, passes, &mut || Ok(())).unwrap().concat();
            let elapsed = started.elapsed();
            let expected = reference.rows(&format!("pass{passes}.{first}")).concat();
            check(&format!("{first} x{passes} {dtype:?} {elapsed:.2?}"), &output, &expected, limit);
        }
    }

    // 参考是上游 `medium` 的整段（一遍、两段重叠）：v1-Small 的出厂设置，v1-Large 另在一段上比过三遍。
    if variant.network.refinement == 0 {
        for (input, output) in [("song_44100", "stem"), ("short", "short_out")] {
            let song = reference.stereo(input, SAMPLE_RATE);
            let mut model = StemFission::load_with(&files(variant), dtype).unwrap();
            let stems = model.separate(&song, &mut |_| true).unwrap();
            let parts = [
                ("vocals", &stems.vocals),
                ("drums", &stems.drums),
                ("bass", &stems.bass),
                ("other", &stems.other),
            ];
            for (stem, audio) in parts {
                let expected = reference.rows(&format!("{output}.{stem}")).concat();
                // 很轻的声部相对误差大，按整首歌的能量算。
                let difference: Vec<f32> = channels(audio).iter().zip(&expected).map(|(a, e)| a - e).collect();
                let mixture = channels(&song);
                let relative = error(&difference, &vec![0.0; difference.len()]) / error(&mixture, &vec![0.0; mixture.len()]);
                println!("{name} {output}.{stem} {dtype:?} {relative:.2e} of the mixture");
                assert!(relative < limit, "{output}.{stem}");
            }
            let pair = model.separate_vocals(&song, &mut |_| true).unwrap();
            assert!(error(&channels(&pair.vocals), &channels(&stems.vocals)) < 1e-6);
            assert!(error(&channels(&pair.background), &channels(&stems.background())) < 1e-4);
        }
    }
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn small_matches_upstream_in_f32() {
    matches_upstream(&SMALL, "v1-Small", Dtype::Float32, 2e-3, 2e-3);
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn small_matches_upstream_in_f16() {
    matches_upstream(&SMALL, "v1-Small", Dtype::Float16, 4e-2, 3e-3);
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn large_matches_upstream_in_f32() {
    matches_upstream(&LARGE, "v1-Large", Dtype::Float32, 2e-3, 2e-3);
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn large_matches_upstream_in_f16() {
    matches_upstream(&LARGE, "v1-Large", Dtype::Float16, 4e-2, 3e-3);
}

/// 半精度的数值范围窄：静音、极轻与满幅的声音都不能算出 NaN 或离 f32 太远。
fn survives_extreme_levels(variant: &'static Variant, name: &str) {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let chunk = Reference::load(name).stereo("chunk", SAMPLE_RATE);
    let peak = channels(&chunk).iter().fold(0.0_f32, |peak, x| peak.max(x.abs()));
    let scaled = |gain: f32| [&chunk.left, &chunk.right].map(|c| c.iter().map(|x| x * gain).collect::<Vec<f32>>());
    let square: Vec<f32> = (0..chunk.left.len()).map(|i| if i / 200 % 2 == 0 { 1.0 } else { -1.0 }).collect();
    let inputs = [
        ("silence", scaled(0.0)),
        ("quiet", scaled(1e-4 / peak)),
        (
            "clipped",
            scaled(8.0 / peak).map(|c| c.iter().map(|x| x.clamp(-1.0, 1.0)).collect()),
        ),
        ("square wave", [square.clone(), square]),
    ];
    let run = |dtype| -> Vec<Vec<f32>> {
        let model = StemFission::load_with(&files(variant), dtype).unwrap();
        let (_, network) = &model.networks[0];
        inputs
            .iter()
            .map(|(_, input)| {
                let features = model.encoder.forward(&input[0], &input[1]).unwrap();
                network.forward(input, &features, 1, &mut || Ok(())).unwrap().concat()
            })
            .collect()
    };
    let (full, half) = (run(Dtype::Float32), run(Dtype::Float16));
    for (((what, input), full), half) in inputs.iter().zip(&full).zip(&half) {
        let energy = |x: &[f32]| x.iter().map(|x| f64::from(*x).powi(2)).sum::<f64>();
        let difference: Vec<f32> = half.iter().zip(full).map(|(a, b)| a - b).collect();
        let relative = (energy(&difference) / energy(&input.concat()).max(1e-12)).sqrt();
        println!("{name} {what}: {relative:.2e} of the mixture");
        assert!(half.iter().all(|x| x.is_finite()), "{what}");
        assert!(relative < 2e-2, "{what}");
    }
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn small_survives_extreme_levels() {
    survives_extreme_levels(&SMALL, "v1-Small");
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_REF and Metal"]
fn large_survives_extreme_levels() {
    survives_extreme_levels(&LARGE, "v1-Large");
}

/// 整首歌：报耗时与 MLX 峰值，写出人声与背景；中途可以取消。
fn separates_a_song(variant: &'static Variant, name: &str) {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let Some(path) = std::env::var_os("BAOCUT_STEM_FISSION_SONG") else {
        return;
    };
    let song = wav::decode_wav(&std::fs::read(path).unwrap()).unwrap();
    let mut model = StemFission::load(&files(variant)).unwrap();
    println!("{name}: {} MB loaded", memory_snapshot().0 / 1_000_000);
    let started = Instant::now();
    let mut steps = (0, 0);
    let pair = model
        .separate_vocals(&song, &mut |progress| {
            if let SeparationProgress::Window { done, total } = progress {
                assert!(done == 0 || done == steps.0 + 1);
                steps = (done, total);
            }
            true
        })
        .unwrap();
    assert_eq!(steps.0, steps.1);
    println!(
        "{name}: two stems of {:.1} s in {:.1?}, MLX peak {} MB",
        song.duration_seconds(),
        started.elapsed(),
        memory_snapshot().2 / 1_000_000
    );
    let sum = channels(&pair.vocals.add(&pair.background));
    let mixture = [&song.left, &song.right]
        .map(|c| resample(c, song.sample_rate, SAMPLE_RATE, SONG))
        .concat();
    println!(
        "{name}: vocals + background differ from the mixture by {:.2e}",
        error(&sum, &mixture)
    );
    for (stem, audio) in [(Stem::Vocals, &pair.vocals), (Stem::Other, &pair.background)] {
        let path = directory("BAOCUT_STEM_FISSION_REF").join(format!("{name}-{stem:?}.wav").to_lowercase());
        wav::write_wav_stereo_pcm16(&path, audio).unwrap();
    }
    let mut calls = 0;
    let stopped = model.separate(&song, &mut |_| {
        calls += 1;
        calls < 3
    });
    assert!(stopped.is_err() && calls == 3);
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_SONG and Metal"]
fn small_separates_a_song() {
    separates_a_song(&SMALL, "v1-Small");
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with facebook/stem-fission, BAOCUT_STEM_FISSION_SONG and Metal"]
fn large_separates_a_song() {
    separates_a_song(&LARGE, "v1-Large");
}
