//! 与上游 PyTorch（f32、MPS）逐模块对拍，与真跑一首。都要真实权重：
//!
//! ```text
//! BAOCUT_TEST_MODELS_DIR=/path/to/models BAOCUT_GROOVA_REF=/path/to/ref \
//!   cargo test -p model-runtime --release --lib -- --ignored --nocapture groova::engine::parity_tests
//! ```
//!
//! 模型目录下要有 `inclusionAI/GroovaMusic`。`BAOCUT_GROOVA_REF` 里的 `ref_f32.safetensors`（逐层张量与抽出的噪声）、`ref.json`（请求、
//! 前缀 token、贪心乐谱）与 `tokenizer.json`（HF `tokenizers` 的 id）由上游仓库跑出，不入库。

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Instant;

use serde_json::Value;

use super::*;
use crate::backend::mlx::runtime::{MLX_TEST_LOCK, memory_snapshot};
use crate::music::groova::{budget, patches_for};

struct Paths {
    root: PathBuf,
}

impl Paths {
    fn new() -> Self {
        let models = PathBuf::from(std::env::var("BAOCUT_TEST_MODELS_DIR").expect("BAOCUT_TEST_MODELS_DIR"));
        Self {
            root: models.join("inclusionAI/GroovaMusic"),
        }
    }

    fn load(&self, precision: Precision) -> Groova {
        let at = |name: &str| self.root.join(name);
        Groova::load_with(
            &GroovaFiles {
                config: &at("groova/config.json"),
                weights: &at("groova/model.safetensors"),
                tokenizer: &at("groova/tokenizer.json"),
                tokenizer_config: &at("groova/tokenizer_config.json"),
                decoder: &at("msvae/model.safetensors"),
            },
            precision,
        )
        .unwrap()
    }
}

fn reference_dir() -> PathBuf {
    PathBuf::from(std::env::var("BAOCUT_GROOVA_REF").expect("BAOCUT_GROOVA_REF"))
}

fn json(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(reference_dir().join(name)).unwrap()).unwrap()
}

fn ids(value: &Value) -> Vec<u32> {
    value.as_array().unwrap().iter().map(|id| id.as_u64().unwrap() as u32).collect()
}

/// `‖a − b‖ / ‖b‖`。
fn error(actual: &Array, expected: &Array) -> f32 {
    let actual = actual.as_dtype(Dtype::Float32).unwrap();
    assert_eq!(actual.size(), expected.size());
    let difference = actual.reshape(expected.shape()).unwrap().subtract(expected).unwrap();
    let norm = |x: &Array| x.square().unwrap().sum(None).unwrap().sqrt().unwrap().item::<f32>();
    norm(&difference) / norm(expected)
}

/// `[B, 64, T]` → `[B, T, 64]`。
fn frames(x: &Array) -> Array {
    x.transpose_axes(&[0, 2, 1]).unwrap()
}

struct Recorded {
    start: Array,
    history: Array,
}

impl Noise for Recorded {
    fn patch(&mut self, index: usize) -> Result<(Array, Array)> {
        let index = index as i32;
        Ok((
            self.start.index((index..index + 1, .., ..)),
            self.history.index((index..index + 1, .., ..)),
        ))
    }
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with inclusionAI/GroovaMusic, and BAOCUT_GROOVA_REF"]
fn tokenizer_matches_upstream() {
    let tokenizer = Tokenizer::load(&Paths::new().root.join("groova/tokenizer.json")).unwrap();
    for case in json("tokenizer.json").as_array().unwrap() {
        let text = case["text"].as_str().unwrap();
        assert_eq!(tokenizer.encode(text), ids(&case["ids"]), "{text:?}");
    }
}

#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with inclusionAI/GroovaMusic, BAOCUT_GROOVA_REF and Metal"]
fn every_module_matches_upstream() {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let groova = Paths::new().load(Precision::F32);
    let model = &groova.model;
    let expected: HashMap<String, Array> = Array::load_safetensors(reference_dir().join("ref_f32.safetensors")).unwrap();
    let request = json("ref.json");
    let at = |name: &str| &expected[name];
    let mut worst: Vec<(String, f32, f32)> = Vec::new();
    let mut check = |name: &str, actual: &Array, expected: &Array, limit: f32| {
        let error = error(actual, expected);
        println!("{name:<24} {error:.2e} (limit {limit:.0e})");
        worst.push((name.to_owned(), error, limit));
    };

    // 前缀。
    let mut prompt = groova.prompt(request["style_prompt"].as_str().unwrap(), request["lyrics"].as_str().unwrap());
    let mut wanted = ids(&request["style_ids"]);
    wanted.extend(ids(&request["lyrics_ids"]));
    assert_eq!(prompt, wanted);

    // 贪心乐谱：uniform 为 0 时抽到的总是概率最高的词。
    let greedy = ids(&request["abc_greedy"]);
    let mut score_prompt = prompt.clone();
    score_prompt.push(groova.special.score_start);
    let score = model
        .score(&score_prompt, greedy.len(), groova.special.score_end, &mut || 0.0, &mut |_| true)
        .unwrap()
        .unwrap();
    assert_eq!(score, greedy);

    // 流匹配头：直接喂上游记下的输入。
    for call in 0..3 {
        let get = |name: &str| at(&format!("head{call}.{name}"));
        let time = model.flow.time_embedding(get("t").index(0).item::<f32>()).unwrap();
        let mu = get("mu").reshape(&[2, 2, 1536]).unwrap();
        let (x, history) = (frames(get("x")).index((..1, .., ..)), frames(get("cond")).index((..1, .., ..)));
        let (cond, uncond) = model.flow.velocity(&x, &mu, &time, &history).unwrap();
        let both = ops::concatenate_axis(&[cond, uncond], 0).unwrap();
        check(&format!("flow head call {call}"), &both, &frames(get("out")), 1e-3);
    }

    // 语言模型：每一步都喂上游的 patch。
    prompt.push(groova.special.audio_start);
    let mut state = model.prefill(&prompt).unwrap();
    check("prefix hidden", &state.lm_hidden, at("prefix_lm_hidden"), 1e-3);
    let patches = frames(at("pred"));
    let count = patches.dim(0);
    let row = |name: &str, index: i32| at(name).index((index..index + 1, ..));
    for index in 0..count {
        check(
            &format!("residual hidden {index}"),
            &state.residual_hidden,
            &row("res", index),
            2e-3,
        );
        check(
            &format!("stop logits {index}"),
            &model.stop_logits(&state).unwrap(),
            &row("stop", index),
            2e-3,
        );
        model.advance(&mut state, &patches.index((index..index + 1, .., ..))).unwrap();
        check(&format!("lm hidden {index}"), &state.lm_hidden, &row("lm", index), 2e-2);
    }

    // 自己跑完整的循环，只有噪声是上游的。
    let schedule = model.flow.schedule(request["steps"].as_u64().unwrap() as usize, GUIDANCE).unwrap();
    let mut noise = Recorded {
        start: frames(at("z")),
        history: frames(at("history_noise")),
    };
    let (latents, _) = model
        .latents(&prompt, count as usize, MIN_PATCHES, &schedule, &mut noise, &mut |_| true)
        .unwrap()
        .unwrap();
    let wanted = patches.reshape(&[1, -1, LATENT_DIM]).unwrap();
    for index in 0..count {
        let span = index * PATCH_FRAMES..(index + 1) * PATCH_FRAMES;
        check(
            &format!("free-running patch {index}"),
            &latents.index((.., span.clone(), ..)),
            &wanted.index((.., span, ..)),
            5e-2,
        );
    }

    // 解码器。
    let latents = at("latents")
        .transpose_axes(&[1, 0])
        .unwrap()
        .reshape(&[1, -1, LATENT_DIM])
        .unwrap();
    let (left, right) = groova.decoder.decode(&latents, &mut |_, _| true).unwrap().unwrap();
    let audio: Vec<f32> = left.iter().chain(&right).copied().collect();
    check("waveform", &Array::from_slice(&audio, &[2, left.len() as i32]), at("wav"), 1e-3);

    let failed: Vec<_> = worst.iter().filter(|(_, error, limit)| error.is_nan() || error > limit).collect();
    assert!(failed.is_empty(), "{failed:?}");
}

/// 分窗与一次解完的波形一样：窗两侧的上下文比解码器看得到的长。顺带报两种做法的内存峰值。
#[test]
#[ignore = "needs the GroovaMusic weights"]
fn windowed_decoding_matches_one_pass() {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let decoder = Decoder::load(&Paths::new().root.join("msvae/model.safetensors")).unwrap();
    let latents = random::normal::<f32>(&[1, 700, LATENT_DIM], None, None, &random::key(3).unwrap()).unwrap();
    let decode = |window: Option<i32>| {
        clear_memory_cache().unwrap();
        mlx_rs::memory::reset_peak_memory();
        let started = Instant::now();
        let audio = match window {
            Some(window) => decoder.decode_windowed(&latents, window, &mut |_, _| true),
            None => decoder.decode(&latents, &mut |_, _| true),
        };
        let (left, right) = audio.unwrap().unwrap();
        println!(
            "window {window:?}: {:.2} GB, {:.1}s",
            memory_snapshot().2 as f64 / 1e9,
            started.elapsed().as_secs_f64()
        );
        [left, right].concat()
    };
    let (whole, tiled) = (decode(Some(700)), decode(None));
    assert_eq!(whole.len(), tiled.len());
    let worst = whole.iter().zip(&tiled).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
    let loudest = whole.iter().map(|sample| sample.abs()).fold(0.0, f32::max);
    println!("largest sample difference {worst:.2e} (loudest sample {loudest:.2})");
    assert!(worst < 1e-4);
}

/// 真跑一首，报速度与内存。`BAOCUT_GROOVA_SONG` 是 `{"style","lyrics","seconds","steps","seed","planning","precision"}` 的 JSON 文件，
/// `BAOCUT_GROOVA_OUT` 是写 WAV 的路径。
#[test]
#[ignore = "needs BAOCUT_TEST_MODELS_DIR with inclusionAI/GroovaMusic, BAOCUT_GROOVA_SONG and Metal"]
fn generates_a_song() {
    let _lock = MLX_TEST_LOCK.lock().unwrap_or_else(|poison| poison.into_inner());
    let request: Value =
        serde_json::from_str(&std::fs::read_to_string(std::env::var("BAOCUT_GROOVA_SONG").expect("BAOCUT_GROOVA_SONG")).unwrap()).unwrap();
    let text = |name: &str| request[name].as_str().unwrap();
    let precision = match request["precision"].as_str() {
        Some("f32") => Precision::F32,
        _ => Precision::Bf16,
    };
    let started = Instant::now();
    let groova = Paths::new().load(precision);
    let gb = |bytes: usize| bytes as f64 / 1e9;
    let (active, _, peak) = memory_snapshot();
    println!(
        "load {:.1}s, active {:.2} GB, peak {:.2} GB",
        started.elapsed().as_secs_f64(),
        gb(active),
        gb(peak)
    );
    mlx_rs::memory::reset_peak_memory();

    let prompt = groova.prompt(text("style"), text("lyrics"));
    let planning = if request["planning"].as_bool().unwrap_or(false) {
        Planning::Full
    } else {
        Planning::Off
    };
    let max_patches = patches_for(request["seconds"].as_f64().unwrap());
    let song = Song {
        style: text("style"),
        lyrics: text("lyrics"),
        planning,
        max_patches,
        steps: request["steps"].as_u64().unwrap_or(40) as usize,
        seed: request["seed"].as_u64().unwrap_or(42),
    };
    let started = Instant::now();
    let mut marks: HashMap<&str, (f64, f64)> = HashMap::new();
    let generated = groova
        .generate(
            &song,
            &prompt,
            budget(prompt.len(), max_patches, planning).unwrap(),
            &mut |progress| {
                let now = started.elapsed().as_secs_f64();
                let phase = match progress {
                    Progress::Planning { .. } => "planning",
                    Progress::Generating { patches } => {
                        if patches % 100 == 0 {
                            println!("{patches} patches at {now:.1}s");
                        }
                        "generating"
                    }
                    Progress::Decoding { .. } => "decoding",
                };
                marks.entry(phase).or_insert((now, now)).1 = now;
                true
            },
        )
        .unwrap()
        .unwrap();
    let total = started.elapsed().as_secs_f64();
    let seconds = generated.left.len() as f64 / f64::from(generated.sample_rate);
    let (active, cache, peak) = memory_snapshot();
    println!(
        "{:?}: {} patches, {seconds:.1}s audio in {total:.1}s ({:.2}x), score {} tokens, stopped {}, marks {marks:?}",
        precision,
        generated.patches,
        total / seconds,
        generated.score_tokens,
        generated.stopped,
    );
    println!("active {:.2} GB, cache {:.2} GB, peak {:.2} GB", gb(active), gb(cache), gb(peak));
    if let Ok(path) = std::env::var("BAOCUT_GROOVA_OUT") {
        let audio = crate::separate::types::StereoAudio {
            left: generated.left,
            right: generated.right,
            sample_rate: generated.sample_rate,
        };
        crate::separate::wav::write_wav_stereo_pcm16(std::path::Path::new(&path), &audio).unwrap();
    }
}
