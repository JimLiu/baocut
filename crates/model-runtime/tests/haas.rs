//! Haas-ja（官方 GGUF）的真模型测试：各后端识别 FLEURS 的两段日语（`packages/models/assets/tts-voices/ja-*.wav`，原文见
//! `packages/models/src/speech-voices.ts`），字错率在门限内；MLX 与 candle 都编进来时，两边的编码器输出逐帧对拍、识别
//! 文本一致。权重按 `<BAOCUT_TEST_MODELS_DIR>/third-intelligence/Haas-ja-v1.5-GGUF/.bcut-manifest.json` 核对后加载，
//! 不在时打印原因后跳过：
//!
//! BAOCUT_TEST_MODELS_DIR=… cargo test --release -p model-runtime --features backend-candle --test haas \
//!   -- --ignored --test-threads=1 --nocapture
//!
//! 另有整条流水线的测试（`*_pipeline_*`）：两段日语中间隔一秒静音写成一个 WAV，按 Haas 的模型包加载（Silero VAD、Haas，
//! 装了对齐器时带上），语言不断言、带一个识别提示跑转写任务（MLX 用 `clean` 写法，candle 用 `verbatim`）：VAD 切出两段，
//! 语言检测成 `ja`，提示报 `hint-ignored`，有对齐器时词时间是对齐出来的。MLX 还按 `clean` 写法把两段再识别一遍。

#![cfg(any(
    feature = "backend-candle",
    all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64")
))]

use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::time::Instant;

use model_runtime::asr_result::{self, AsrResult, LanguageSource, TimingQuality, WarningCode};
use model_runtime::audio::decode_mono;
use model_runtime::backend::{self, Loaded};
use model_runtime::bundle::{self, FAMILY_HAAS, ModelBundle};
use model_runtime::protocol::{JobRunParams, MemorySnapshot};
use model_runtime::speech::haas::{GgufFile, HaasConfig, HaasEncoder, HaasRecognizer};
use model_runtime::speech::{RecognitionRequest, SpeechRecognizer, TranscriptStyle};
use model_runtime::transcribe::{self, JobSink};
use serde_json::{Value, json};

const REPO: &str = "third-intelligence/Haas-ja-v1.5-GGUF";

/// 两段 FLEURS 日语：文件名与原文。
const CLIPS: [(&str, &str); 2] = [
    ("ja-female.wav", "州間の税法や関税を無効にする権限もありませんでした。"),
    ("ja-male.wav", "宇宙にある人工衛星は通話を受信して、ほぼ瞬時にそれを反映します。"),
];

/// 字错率的门限（去掉标点与空白后按字比较）。
const MAX_CER: f64 = 0.15;

fn clip(name: &str) -> Vec<f32> {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/models/assets/tts-voices")
        .join(name);
    decode_mono(&path, 16_000).expect("decode clip")
}

/// 从 `<models-root>/<repo>/.bcut-manifest.json` 构造协议里的 `ModelFiles`；不在时给 `None` 并打印原因。
fn model_files(repo: &str, family: &str) -> Option<Value> {
    let Some(root) = std::env::var_os("BAOCUT_TEST_MODELS_DIR") else {
        println!("skipped: BAOCUT_TEST_MODELS_DIR is not set");
        return None;
    };
    let dir = PathBuf::from(root).join(repo);
    let Ok(bytes) = std::fs::read(dir.join(".bcut-manifest.json")) else {
        println!("skipped: {} has no .bcut-manifest.json", dir.display());
        return None;
    };
    let manifest: Value = serde_json::from_slice(&bytes).expect("manifest JSON");
    let files: Vec<Value> = manifest["files"]
        .as_array()
        .expect("manifest files")
        .iter()
        .map(|file| json!({ "path": file["path"], "sha256": file["sha256"], "byteLength": file["size"] }))
        .collect();
    Some(json!({ "family": family, "revision": manifest["revision"], "dir": dir.to_string_lossy(), "files": files }))
}

/// 按清单核对出模型文件；不在时给 `None` 并打印原因。
fn model_file() -> Option<PathBuf> {
    let files: bundle::ModelFiles = serde_json::from_value(model_files(REPO, FAMILY_HAAS)?).expect("ModelFiles");
    let verified = files.verify("asr").expect("verify component files");
    Some(verified.require_extension_in("", "gguf").expect("a .gguf file")[0].to_path_buf())
}

fn characters(text: &str) -> Vec<char> {
    text.chars().filter(|character| character.is_alphanumeric()).collect()
}

/// 字错率：编辑距离 / 参考的字数。
fn character_error_rate(hypothesis: &str, reference: &str) -> f64 {
    let (hypothesis, reference) = (characters(hypothesis), characters(reference));
    let mut previous: Vec<usize> = (0..=hypothesis.len()).collect();
    for (i, r) in reference.iter().enumerate() {
        let mut current = vec![i + 1; hypothesis.len() + 1];
        for (j, h) in hypothesis.iter().enumerate() {
            current[j + 1] = (previous[j] + usize::from(r != h)).min(previous[j + 1] + 1).min(current[j] + 1);
        }
        previous = current;
    }
    previous[hypothesis.len()] as f64 / reference.len().max(1) as f64
}

/// 每段按 `style` 的写法识别一遍：打印文本、字错率与耗时，字错率在门限内；返回各段的文本。
fn transcribe_clips<E: HaasEncoder>(label: &str, recognizer: &mut HaasRecognizer<E>, style: TranscriptStyle) -> Vec<String> {
    assert!(recognizer.supports_style(style), "Haas-ja v1.5 writes both styles");
    let mut texts = Vec::new();
    for (name, reference) in CLIPS {
        let audio = clip(name);
        let started = Instant::now();
        let request = RecognitionRequest {
            style,
            ..Default::default()
        };
        let recognition = recognizer.recognize(&audio, &request).expect("recognize");
        let elapsed = started.elapsed().as_secs_f64();
        let cer = character_error_rate(&recognition.text, reference);
        println!(
            "[{label} {style:?}] {name}: {:?} (CER {cer:.3}, {elapsed:.2} s for {:.2} s of audio)",
            recognition.text,
            audio.len() as f64 / 16_000.0
        );
        assert!(cer <= MAX_CER, "{label} {name}: CER {cer:.3} for {:?}", recognition.text);
        assert_eq!(recognition.language_name.as_deref(), Some("Japanese"));
        texts.push(recognition.text);
    }
    texts
}

fn open() -> Option<(GgufFile, HaasConfig)> {
    let path = model_file()?;
    let file = GgufFile::open(&path).expect("open GGUF");
    let config = HaasConfig::read(&file).expect("read hyperparameters");
    Some((file, config))
}

#[test]
fn character_error_rate_counts_edits() {
    assert_eq!(character_error_rate("今日は、晴れ。", "今日は晴れ"), 0.0);
    assert!((character_error_rate("今日は雨", "今日は晴れ") - 0.4).abs() < 1e-9);
    assert_eq!(character_error_rate("", "晴れ"), 1.0);
}

#[cfg(feature = "backend-candle")]
fn candle_recognizer(file: &GgufFile, config: &HaasConfig) -> HaasRecognizer<model_runtime::backend::candle::CandleHaasEncoder> {
    let device = candle_core::Device::Cpu;
    HaasRecognizer::load(file, config, |file, config| {
        model_runtime::backend::candle::CandleHaasEncoder::load(file, config, &device)
    })
    .expect("load the candle recognizer")
}

#[cfg(feature = "backend-candle")]
#[test]
#[ignore = "needs the Haas-ja-v1.5 GGUF"]
fn candle_transcribes_japanese_speech() {
    let Some((file, config)) = open() else {
        return;
    };
    let started = Instant::now();
    let mut recognizer = candle_recognizer(&file, &config);
    drop(file);
    println!("[candle] loaded in {:.2} s", started.elapsed().as_secs_f64());
    transcribe_clips("candle", &mut recognizer, TranscriptStyle::Verbatim);
    // 短于两个 mel 帧的音频：空文本，不报错。
    let silence = recognizer.recognize(&[0.0; 100], &RecognitionRequest::default()).unwrap();
    assert_eq!(silence.text, "");
    assert_eq!(silence.language_name, None);
}

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
fn mlx_recognizer(file: &GgufFile, config: &HaasConfig) -> HaasRecognizer<model_runtime::backend::mlx::haas::MlxHaasEncoder> {
    model_runtime::backend::mlx::runtime::ensure_metal_device().expect("a Metal device");
    HaasRecognizer::load(file, config, model_runtime::backend::mlx::haas::MlxHaasEncoder::load).expect("load the MLX recognizer")
}

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
#[test]
#[ignore = "needs the Haas-ja-v1.5 GGUF"]
fn mlx_transcribes_japanese_speech() {
    let Some((file, config)) = open() else {
        return;
    };
    let started = Instant::now();
    let mut recognizer = mlx_recognizer(&file, &config);
    drop(file);
    println!("[mlx] loaded in {:.2} s", started.elapsed().as_secs_f64());
    recognizer.warmup().expect("warm up");
    transcribe_clips("mlx", &mut recognizer, TranscriptStyle::Verbatim);
    // 朗读的 FLEURS 没有口癖：`clean` 写法的文本同样在门限内。
    transcribe_clips("mlx", &mut recognizer, TranscriptStyle::Clean);
}

/// 两个后端的编码器吃同一份 mel，逐帧对拍：candle 在 CPU 上把激活量化成 Q8_0 再乘（同 ggml 的 CPU 后端），MLX 用 f32 激活，
/// 所以不会逐位相同；每帧的余弦相似度要很高，识别文本要一致。
#[cfg(all(feature = "backend-mlx", feature = "backend-candle", target_os = "macos", target_arch = "aarch64"))]
#[test]
#[ignore = "needs the Haas-ja-v1.5 GGUF"]
fn mlx_and_candle_encoders_agree() {
    use model_runtime::speech::haas::frontend::Frontend;

    let Some((file, config)) = open() else {
        return;
    };
    model_runtime::backend::mlx::runtime::ensure_metal_device().expect("a Metal device");
    let frontend = Frontend::load(&file, &config).expect("front end");
    let mut candle =
        model_runtime::backend::candle::CandleHaasEncoder::load(&file, &config, &candle_core::Device::Cpu).expect("candle encoder");
    let mut mlx = model_runtime::backend::mlx::haas::MlxHaasEncoder::load(&file, &config).expect("MLX encoder");
    let joint = config.joint_hidden;
    for (name, _) in CLIPS {
        let mel = frontend.log_mel(&clip(name)).expect("features");
        let a = candle.encode(&mel.values, mel.frames).expect("candle encode");
        let b = mlx.encode(&mel.values, mel.frames).expect("MLX encode");
        assert_eq!(a.len(), b.len());
        let mut min_cosine = f64::MAX;
        let mut max_difference = 0f32;
        for (x, y) in a.chunks_exact(joint).zip(b.chunks_exact(joint)) {
            let dot: f64 = x.iter().zip(y).map(|(p, q)| f64::from(*p) * f64::from(*q)).sum();
            let norm = |v: &[f32]| v.iter().map(|p| f64::from(*p).powi(2)).sum::<f64>().sqrt();
            min_cosine = min_cosine.min(dot / (norm(x) * norm(y)).max(1e-12));
            max_difference = x.iter().zip(y).fold(max_difference, |m, (p, q)| m.max((p - q).abs()));
        }
        println!(
            "[parity] {name}: {} frames, min cosine {min_cosine:.5}, max |difference| {max_difference:.4}",
            a.len() / joint
        );
        assert!(min_cosine > 0.99, "{name}: min cosine {min_cosine}");
    }
    drop(file);
    let (file, config) = open().expect("model file");
    let candle_texts = transcribe_clips("candle", &mut candle_recognizer(&file, &config), TranscriptStyle::Verbatim);
    let mlx_texts = transcribe_clips("mlx", &mut mlx_recognizer(&file, &config), TranscriptStyle::Verbatim);
    assert_eq!(candle_texts, mlx_texts);
}

struct Sink;

impl JobSink for Sink {
    fn event(&mut self, _name: &str, _params: Value) {}
    fn memory(&mut self, _snapshot: MemorySnapshot) {}
}

/// 16 kHz 单声道 16 位 PCM 的 WAV。
fn write_wav(path: &Path, samples: &[f32]) {
    let data: Vec<u8> = samples
        .iter()
        .flat_map(|sample| ((sample.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes())
        .collect();
    let mut bytes = Vec::with_capacity(44 + data.len());
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes()); // PCM
    bytes.extend_from_slice(&1u16.to_le_bytes()); // mono
    bytes.extend_from_slice(&16_000u32.to_le_bytes());
    bytes.extend_from_slice(&32_000u32.to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
    bytes.extend_from_slice(&data);
    std::fs::write(path, bytes).expect("write WAV");
}

/// 按模型包跑一次转写任务（见文件开头）。
fn run_pipeline(bundle_id: &str, backend_name: &str, device: &str, style: &str) {
    let (Some(asr), Some(vad)) = (
        model_files(REPO, FAMILY_HAAS),
        model_files("aufklarer/Silero-VAD-v6.2.1-MLX", "silero-vad"),
    ) else {
        return;
    };
    let aligner = model_files("aufklarer/Qwen3-ForcedAligner-0.6B-4bit", "qwen3-forced-aligner");
    let mut components = json!({ "asr": asr, "vad": vad });
    if let Some(aligner) = &aligner {
        components["aligner"] = aligner.clone();
    }
    let bundle: ModelBundle = serde_json::from_value(json!({
        "bundleId": bundle_id,
        "backend": backend_name,
        "device": device,
        "components": components,
        "threads": 4,
        "memoryBudgetBytes": null,
    }))
    .unwrap();
    let bundle = bundle::verify(&bundle).unwrap();
    let started = Instant::now();
    let Loaded::Transcription(mut model) = backend::load(&bundle, &mut |_, _| {}).unwrap() else {
        panic!("a transcription bundle loads as a transcription model");
    };
    println!("[{bundle_id}] loaded in {:.2} s", started.elapsed().as_secs_f64());

    let staging = tempfile::tempdir().unwrap();
    let mut samples = clip(CLIPS[0].0);
    samples.extend(std::iter::repeat_n(0.0, 16_000));
    samples.extend(clip(CLIPS[1].0));
    let input = staging.path().join("input.wav");
    write_wav(&input, &samples);
    let params: JobRunParams = serde_json::from_value(json!({
        "jobId": "job-haas",
        "runGeneration": 1,
        "capability": "transcribe",
        "input": { "file": input.to_string_lossy(), "contentHash": "sha256:haas", "track": 0 },
        "options": { "language": { "mode": "prefer", "tag": null }, "diarize": false, "timescale": 1_000_000, "hint": "人工衛星", "style": style },
        "staging": staging.path().to_string_lossy(),
        "outputContract": "baocut.asr-result/v1",
    }))
    .unwrap();
    let started = Instant::now();
    let result = transcribe::run(model.as_mut(), &bundle, &params, &AtomicBool::new(false), &mut Sink).unwrap();
    let output = result.output.expect("a completed job has an output");
    let asr: AsrResult = serde_json::from_slice(&std::fs::read(&output.path).unwrap()).unwrap();
    println!(
        "[{bundle_id}] transcribed {:.2} s of audio in {:.2} s",
        samples.len() as f64 / 16_000.0,
        started.elapsed().as_secs_f64()
    );
    for segment in &asr.segments {
        println!(
            "[{bundle_id}] [{:.2}, {:.2}] {:?} ({} words)",
            segment.start as f64 / 1e6,
            segment.end as f64 / 1e6,
            segment.text,
            segment.words.len()
        );
    }
    asr_result::validate(&asr, None).unwrap();
    assert_eq!(asr.language.tag.as_deref(), Some("ja"));
    assert_eq!(asr.language.source, LanguageSource::Detected);
    assert_eq!(asr.segments.len(), 2, "VAD splits the two clips at the silence");
    for (segment, (_, reference)) in asr.segments.iter().zip(CLIPS) {
        let cer = character_error_rate(&segment.text, reference);
        assert!(cer <= MAX_CER, "CER {cer:.3} for {:?}", segment.text);
    }
    let codes: Vec<WarningCode> = asr.warnings.iter().map(|warning| warning.code).collect();
    assert_eq!(codes, [WarningCode::HintIgnored]);
    assert!(asr.provenance.models.aligner.is_some() == aligner.is_some());
    if aligner.is_some() {
        for segment in &asr.segments {
            assert!(!segment.words.is_empty(), "the forced aligner returns words");
            assert!(segment.words.iter().all(|word| word.timing_quality == TimingQuality::Aligned));
        }
    }
}

#[cfg(all(feature = "backend-mlx", target_os = "macos", target_arch = "aarch64"))]
#[test]
#[ignore = "needs the Haas-ja-v1.5 GGUF and Silero VAD"]
fn mlx_pipeline_transcribes_japanese_speech() {
    model_runtime::backend::mlx::runtime::ensure_metal_device().expect("a Metal device");
    run_pipeline("haas-ja-v1.5@mlx", "mlx", "metal", "clean");
}

#[cfg(feature = "backend-candle")]
#[test]
#[ignore = "needs the Haas-ja-v1.5 GGUF and Silero VAD"]
fn candle_pipeline_transcribes_japanese_speech() {
    run_pipeline("haas-ja-v1.5@candle", "candle", "cpu", "verbatim");
}
