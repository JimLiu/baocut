//! `job.run`（capability `music`）的编排（Model Worker 协议规范 §2.5.9）：引擎生成 → 整段等比放到满幅 → staging 里的 `music.wav`
//! （`baocut.music-wav/v1`，16 位立体声）。
//!
//! 阶段：`planning`（只在先写乐谱时有，`job.progress` 的 `tokens`）→ `generating`（`seconds`，已经生成的音频时长）→ `encoding`。
//! 两种进度都没有总数（`total: null`）：在哪里结束由模型决定。
//!
//! 文本放不下在开跑前报 `INPUT_TOO_LONG`；引擎内部的失败是 `INFERENCE_FAILED`（细节只写 stderr），写不进 staging 是
//! `OUTPUT_WRITE_FAILED`。取消：引擎每走一步看一次，之后结果是 `outcome: 'cancelled'`，不写输出。

use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use serde_json::{Value, json};

use super::{Music, MusicEngine, MusicProgress};
use crate::asr_result::sha256_hex;
use crate::protocol::{
    ErrorBody, GeneratedMusic, JobOutcome, MUSIC_OUTPUT_FILE, MusicPlanning, MusicRunParams, MusicRunResult, MusicStats, OutputFile, codes,
};
use crate::separate::types::StereoAudio;
use crate::separate::wav;
use crate::transcribe::JobSink;

/// 峰值低于这个数当作静音。
const SILENCE: f32 = 1e-8;
/// 每写这么多个乐谱 token 报一次进度（音频每 0.16 秒一步，步步都报）。
const REPORT_TOKENS: usize = 25;

/// 跑一个音乐任务。返回的错误就是该请求的错误响应。
pub fn run(
    engine: &mut dyn MusicEngine,
    params: &MusicRunParams,
    cancel: &AtomicBool,
    sink: &mut dyn JobSink,
) -> Result<MusicRunResult, ErrorBody> {
    params.validate()?;
    let staging = Path::new(&params.staging);
    if !staging.is_dir() {
        return Err(ErrorBody::invalid_params("staging must be an existing absolute directory"));
    }
    engine.check(&params.options)?;
    let job_id = params.job_id.as_str();
    let family = engine.family();
    let mut stats = MusicStats::default();
    let cancelled = |stats: MusicStats| MusicRunResult {
        outcome: JobOutcome::Cancelled,
        output: None,
        audio: None,
        stats,
    };
    if cancel.load(Ordering::SeqCst) {
        return Ok(cancelled(stats));
    }

    let mut stage = match params.options.planning {
        MusicPlanning::Full => "planning",
        MusicPlanning::Off => "generating",
    };
    let mut started = Instant::now();
    let mut finish = |stage: &str, started: &mut Instant| {
        let elapsed = std::mem::replace(started, Instant::now()).elapsed().as_millis() as u64;
        match stage {
            "planning" => stats.planning_ms = elapsed,
            "generating" => stats.generation_ms = elapsed,
            _ => stats.encode_ms = elapsed,
        }
    };
    phase(sink, job_id, stage);
    let generated = engine.generate(&params.options, &mut |progress| {
        if cancel.load(Ordering::SeqCst) {
            return false;
        }
        let (next, report) = match progress {
            MusicProgress::Planning { tokens } => ("planning", (tokens % REPORT_TOKENS == 0).then(|| (json!(tokens), "tokens"))),
            MusicProgress::Generating { seconds } => ("generating", Some((json!(seconds), "seconds"))),
            MusicProgress::Decoding => ("encoding", None),
        };
        if next != stage {
            finish(stage, &mut started);
            stage = next;
            phase(sink, job_id, stage);
        }
        if let Some((done, unit)) = report {
            sink.event(
                "job.progress",
                json!({ "jobId": job_id, "phase": stage, "done": done, "total": Value::Null, "unit": unit }),
            );
        }
        true
    });
    finish(stage, &mut started);
    let mut music = match generated {
        _ if cancel.load(Ordering::SeqCst) => return Ok(cancelled(stats)),
        Ok(None) => return Ok(cancelled(stats)),
        Ok(Some(music)) => music,
        Err(error) => return Err(inference_failed(family, &error)),
    };
    // 引擎按自己的步长停（GroovaMusic 一步 0.16 秒），会比上限多出不到一步：裁到上限。
    let cap = (params.options.max_duration_sec * f64::from(music.sample_rate)).ceil() as usize;
    music.left.truncate(cap);
    music.right.truncate(cap);
    normalize(&mut music).map_err(|reason| {
        ErrorBody::new(codes::INFERENCE_FAILED, "the model produced no usable audio")
            .with_details(json!({ "family": family, "reason": reason }))
    })?;

    if stage != "encoding" {
        phase(sink, job_id, "encoding");
    }
    let started = Instant::now();
    let (score_tokens, truncated) = (music.score_tokens as u32, music.truncated);
    let audio = StereoAudio {
        left: music.left,
        right: music.right,
        sample_rate: music.sample_rate,
    };
    let output = wav::encode_wav_stereo_pcm16(&audio)
        .and_then(|bytes| Ok(write_output(staging, &bytes)?))
        .map_err(|error| {
            eprintln!("[model-worker] writing {MUSIC_OUTPUT_FILE} failed: {error:#}");
            ErrorBody::new(codes::OUTPUT_WRITE_FAILED, format!("could not write {MUSIC_OUTPUT_FILE}"))
                .with_details(json!({ "file": MUSIC_OUTPUT_FILE }))
        })?;
    stats.encode_ms += started.elapsed().as_millis() as u64;
    stats.score_tokens = score_tokens;
    Ok(MusicRunResult {
        outcome: JobOutcome::Completed,
        output: Some(output),
        audio: Some(GeneratedMusic {
            sample_rate: audio.sample_rate,
            channels: 2,
            duration_sec: audio.duration_seconds(),
            truncated,
        }),
        stats,
    })
}

/// 整段等比放到满幅（GroovaMusic 上游的做法；解码器自己的输出偏轻）。空的、静音的或有非有限值的不是能用的结果。
fn normalize(music: &mut Music) -> Result<(), &'static str> {
    if music.left.is_empty() || music.left.len() != music.right.len() {
        return Err("empty-audio");
    }
    let samples = || music.left.iter().chain(&music.right);
    if !samples().all(|sample| sample.is_finite()) {
        return Err("non-finite-audio");
    }
    let peak = samples().fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
    if peak <= SILENCE {
        return Err("silent-audio");
    }
    for sample in music.left.iter_mut().chain(&mut music.right) {
        *sample /= peak;
    }
    Ok(())
}

fn inference_failed(family: &str, error: &anyhow::Error) -> ErrorBody {
    if let Some(body) = error.downcast_ref::<ErrorBody>() {
        return body.clone();
    }
    eprintln!("[model-worker] {family} generation failed: {error:#}");
    ErrorBody::new(codes::INFERENCE_FAILED, format!("{family} generation failed"))
        .with_details(json!({ "family": family, "reason": "generation-failed" }))
}

/// `music.wav`：先写临时文件再重命名。
fn write_output(staging: &Path, bytes: &[u8]) -> std::io::Result<OutputFile> {
    let path = staging.join(MUSIC_OUTPUT_FILE);
    let temporary = staging.join(format!("{MUSIC_OUTPUT_FILE}.tmp"));
    {
        let mut file = File::create(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    std::fs::rename(&temporary, &path)?;
    Ok(OutputFile {
        path: path.to_string_lossy().into_owned(),
        sha256: sha256_hex(bytes),
        byte_length: bytes.len() as u64,
    })
}

fn phase(sink: &mut dyn JobSink, job_id: &str, phase: &str) {
    sink.event("job.phase", json!({ "jobId": job_id, "phase": phase }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::{Capability, MUSIC_OUTPUT_CONTRACT, MusicOptions};

    /// 假引擎：先写 50 个乐谱 token（要规划时），再出两秒，最后解码。
    struct Fake {
        sample: f32,
        truncated: bool,
        cancel_after: Option<(usize, &'static AtomicBool)>,
    }

    impl MusicEngine for Fake {
        fn family(&self) -> &'static str {
            "groova-music"
        }

        fn check(&self, options: &MusicOptions) -> Result<(), ErrorBody> {
            if options.lyrics.len() > 100 {
                return Err(ErrorBody::new(codes::INPUT_TOO_LONG, "too long"));
            }
            Ok(())
        }

        fn generate(&mut self, options: &MusicOptions, progress: &mut dyn FnMut(MusicProgress) -> bool) -> anyhow::Result<Option<Music>> {
            let mut steps = Vec::new();
            if options.planning == MusicPlanning::Full {
                steps.extend((1..=50).map(|tokens| MusicProgress::Planning { tokens }));
            }
            steps.extend((1..=2).map(|seconds| MusicProgress::Generating {
                seconds: f64::from(seconds),
            }));
            steps.push(MusicProgress::Decoding);
            for (index, step) in steps.into_iter().enumerate() {
                if let Some((after, flag)) = self.cancel_after
                    && index >= after
                {
                    flag.store(true, Ordering::SeqCst);
                }
                if !progress(step) {
                    return Ok(None);
                }
            }
            Ok(Some(Music {
                left: vec![self.sample; 96_000],
                right: vec![-self.sample / 2.0; 96_000],
                sample_rate: 48_000,
                score_tokens: 50,
                truncated: self.truncated,
            }))
        }
    }

    struct Events(Vec<(String, Value)>);

    impl JobSink for Events {
        fn event(&mut self, name: &str, params: Value) {
            self.0.push((name.into(), params));
        }
    }

    fn params(dir: &Path, planning: MusicPlanning) -> MusicRunParams {
        MusicRunParams {
            job_id: "job_1".into(),
            run_generation: 1,
            capability: Capability::Music,
            options: MusicOptions {
                style: "folk".into(),
                lyrics: "[verse]\nla".into(),
                max_duration_sec: 2.0,
                planning,
                steps: None,
                seed: 1,
            },
            staging: dir.to_string_lossy().into_owned(),
            output_contract: MUSIC_OUTPUT_CONTRACT.into(),
        }
    }

    fn fake() -> Fake {
        Fake {
            sample: 0.25,
            truncated: false,
            cancel_after: None,
        }
    }

    #[test]
    fn plans_generates_and_writes_a_full_scale_wav() {
        let dir = tempfile::tempdir().unwrap();
        let mut events = Events(Vec::new());
        let mut engine = Fake { truncated: true, ..fake() };
        let result = run(
            &mut engine,
            &params(dir.path(), MusicPlanning::Full),
            &AtomicBool::new(false),
            &mut events,
        )
        .unwrap();
        assert_eq!(result.outcome, JobOutcome::Completed);
        assert_eq!(result.stats.score_tokens, 50);
        assert_eq!(
            result.audio,
            Some(GeneratedMusic {
                sample_rate: 48_000,
                channels: 2,
                duration_sec: 2.0,
                truncated: true
            })
        );
        let output = result.output.unwrap();
        let bytes = std::fs::read(dir.path().join("music.wav")).unwrap();
        assert_eq!((output.byte_length, output.sha256), (bytes.len() as u64, sha256_hex(&bytes)));
        let audio = wav::decode_wav(&bytes).unwrap();
        assert!((audio.left[0] - 1.0).abs() < 1e-3 && (audio.right[0] + 0.5).abs() < 1e-3);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);

        let phases: Vec<_> = events
            .0
            .iter()
            .filter(|(name, _)| name == "job.phase")
            .map(|(_, p)| &p["phase"])
            .collect();
        assert_eq!(phases, ["planning", "generating", "encoding"]);
        let progress: Vec<_> = events
            .0
            .iter()
            .filter(|(name, _)| name == "job.progress")
            .map(|(_, p)| (p["done"].as_f64().unwrap(), p["unit"].as_str().unwrap(), p["total"].is_null()))
            .collect();
        assert_eq!(
            progress,
            [
                (25.0, "tokens", true),
                (50.0, "tokens", true),
                (1.0, "seconds", true),
                (2.0, "seconds", true)
            ]
        );
    }

    #[test]
    fn never_writes_more_than_the_duration_cap() {
        let dir = tempfile::tempdir().unwrap();
        let mut params = params(dir.path(), MusicPlanning::Off);
        params.options.max_duration_sec = 1.9;
        let result = run(&mut fake(), &params, &AtomicBool::new(false), &mut Events(Vec::new())).unwrap();
        assert_eq!(result.audio.unwrap().duration_sec, 1.9);
    }

    #[test]
    fn skips_planning_and_stops_on_cancel_without_output() {
        static CANCEL: AtomicBool = AtomicBool::new(false);
        let dir = tempfile::tempdir().unwrap();
        let mut events = Events(Vec::new());
        let mut engine = Fake {
            cancel_after: Some((1, &CANCEL)),
            ..fake()
        };
        let result = run(&mut engine, &params(dir.path(), MusicPlanning::Off), &CANCEL, &mut events).unwrap();
        assert_eq!((result.outcome, result.output, result.audio), (JobOutcome::Cancelled, None, None));
        assert_eq!(events.0[0].1["phase"], "generating");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[test]
    fn rejects_text_that_does_not_fit_and_unusable_audio() {
        let dir = tempfile::tempdir().unwrap();
        let mut sink = Events(Vec::new());
        let cancel = AtomicBool::new(false);
        let mut long = params(dir.path(), MusicPlanning::Off);
        long.options.lyrics = "la ".repeat(100);
        assert_eq!(run(&mut fake(), &long, &cancel, &mut sink).unwrap_err().code, codes::INPUT_TOO_LONG);
        assert!(sink.0.is_empty());
        for (sample, reason) in [(0.0, "silent-audio"), (f32::NAN, "non-finite-audio")] {
            let mut engine = Fake { sample, ..fake() };
            let error = run(&mut engine, &params(dir.path(), MusicPlanning::Off), &cancel, &mut sink).unwrap_err();
            assert_eq!(error.code, codes::INFERENCE_FAILED);
            assert_eq!(error.details.unwrap()["reason"], reason);
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }
}
