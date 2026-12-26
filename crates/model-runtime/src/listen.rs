//! 听一小段（`listen.run`，Model Worker 协议规范 §2.5.8）：几秒 PCM 进，文字出。给录制提词器的「跟随语音」用：Runtime 每隔
//! 不到一秒把最近几秒的声音送来一次。
//!
//! 与 `job.run` 的 `transcribe` 不同：声音在请求里、不读写文件，没有 staging，不发事件，结果只有一段文字。Worker 不记得上一次
//! 听到了什么，要不要听、隔多久听一次都由 Runtime 决定。声音与文字都是用户正在说的话：不写日志，出错时也不带出来。
//!
//! 先用模型包自己的 VAD 找人声：没有人声，或 `freshFromMs` 之后没有新的人声时不识别。有人声时把第一处到最后一处之间整段识别
//! 一次。没有提示（`hint`）可给：把要念的稿子当提示时，模型会接着背出还没念的后文。
//!
//! 在推理线程上一次算完，中途不能取消：至多 [`MAX_SECONDS`] 秒，Runtime 不要时丢弃结果即可。

use std::time::Instant;

use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::SAMPLE_RATE;
use crate::asr_result;
use crate::backend::{LoadedModel, RunMode};
use crate::protocol::{ErrorBody, codes};
use crate::speech::segmenter::PAD;
use crate::speech::vad_stream::{self, SpanScan};
use crate::speech::{RecognitionRequest, TranscriptStyle, language};

/// 一次至多听这么多秒。
pub const MAX_SECONDS: usize = 10;

/// `listen.run` 的参数。
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ListenRunParams {
    /// 调用方给的请求 id：`worker.status` 的 `job.jobId` 报它。
    pub request_id: String,
    /// 16 kHz 单声道、little-endian `i16` 的标准 base64，至多 [`MAX_SECONDS`] 秒。
    pub pcm: String,
    /// 断言的语言（BCP 47）；不给时由模型判断。
    #[serde(default)]
    pub language: Option<String>,
    /// 这段声音里从第几毫秒起是上次没听过的：之后没有人声时不识别。
    #[serde(default)]
    pub fresh_from_ms: u64,
}

impl ListenRunParams {
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.request_id.is_empty() {
            return Err(ErrorBody::invalid_params("requestId must not be empty"));
        }
        if self.pcm.is_empty() || self.pcm.len() > (MAX_SECONDS * SAMPLE_RATE as usize * 2).div_ceil(3) * 4 {
            return Err(ErrorBody::invalid_params(format!(
                "pcm must hold up to {MAX_SECONDS} seconds of audio"
            )));
        }
        if self.language.as_deref().is_some_and(|tag| !asr_result::is_bcp47(tag)) {
            return Err(ErrorBody::invalid_params("language is not a BCP 47 tag"));
        }
        Ok(())
    }
}

/// `listen.run` 的结果。
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ListenRunResult {
    /// 有没有新的人声；没有时没有识别，`text` 为空。
    pub speech: bool,
    /// 识别出的文字；模型在复读时为空。
    pub text: String,
    pub elapsed_ms: u64,
}

/// 听一次。`family` 是 `asr` 组件的模型族：断言的语言按它的语言表把关。
pub fn run(model: &mut dyn LoadedModel, family: &str, params: &ListenRunParams) -> Result<ListenRunResult, ErrorBody> {
    params.validate()?;
    let started = Instant::now();
    let samples = decode_pcm(&params.pcm).ok_or_else(|| ErrorBody::invalid_params("pcm is not base64 of 16-bit samples"))?;
    let RunMode::Pipeline { vad, recognizer } = model.run_mode() else {
        return Err(
            ErrorBody::new(codes::MODEL_UNSUPPORTED, "the loaded model cannot listen to short windows")
                .with_details(json!({ "capability": "listen", "reason": "self-segmenting" })),
        );
    };
    let language = match params.language.as_deref() {
        Some(tag) if !language::supports(family, tag) => {
            return Err(
                ErrorBody::new(codes::MODEL_UNSUPPORTED, "the loaded model does not support the asserted language")
                    .with_details(json!({ "language": tag, "reason": "unsupported-language" })),
            );
        }
        Some(tag) => language::canonical_code(tag),
        None => None,
    };
    let done = |speech: bool, text: String| ListenRunResult {
        speech,
        text,
        elapsed_ms: started.elapsed().as_millis() as u64,
    };
    let spans = match vad_stream::speech_spans(&samples, SAMPLE_RATE, vad, &|| false, &mut |_| {}).map_err(failed)? {
        SpanScan::Spans(spans) => spans,
        SpanScan::Cancelled => Vec::new(),
    };
    let (Some(first), Some(last)) = (spans.first(), spans.last()) else {
        return Ok(done(false, String::new()));
    };
    if last.end <= params.fresh_from_ms as f64 / 1_000.0 {
        return Ok(done(false, String::new()));
    }
    let at = |seconds: f64| ((seconds.max(0.0) * f64::from(SAMPLE_RATE)) as usize).min(samples.len());
    let request = RecognitionRequest {
        language: language.as_deref(),
        context: None,
        style: TranscriptStyle::Verbatim,
    };
    let heard = recognizer
        .recognize(&samples[at(first.start - PAD)..at(last.end + PAD)], &request)
        .map_err(failed)?;
    Ok(done(true, if heard.degenerate { String::new() } else { heard.text }))
}

fn failed(error: anyhow::Error) -> ErrorBody {
    ErrorBody::new(codes::INFERENCE_FAILED, format!("{error:#}"))
}

/// 标准 base64 → little-endian `i16` → `[-1, 1)` 的 `f32`。
fn decode_pcm(text: &str) -> Option<Vec<f32>> {
    let bytes = base64_decode(text)?;
    if bytes.is_empty() || !bytes.len().is_multiple_of(2) {
        return None;
    }
    Some(
        bytes
            .chunks_exact(2)
            .map(|pair| f32::from(i16::from_le_bytes([pair[0], pair[1]])) / 32_768.0)
            .collect(),
    )
}

fn base64_decode(text: &str) -> Option<Vec<u8>> {
    let text = text.as_bytes();
    if !text.len().is_multiple_of(4) {
        return None;
    }
    let body = text.strip_suffix(b"==").or_else(|| text.strip_suffix(b"=")).unwrap_or(text);
    let mut out = Vec::with_capacity(body.len() * 3 / 4);
    for chunk in body.chunks(4) {
        let mut n = 0_u32;
        for index in 0..4 {
            let value = match chunk.get(index) {
                None => 0,
                Some(c @ b'A'..=b'Z') => c - b'A',
                Some(c @ b'a'..=b'z') => c - b'a' + 26,
                Some(c @ b'0'..=b'9') => c - b'0' + 52,
                Some(b'+') => 62,
                Some(b'/') => 63,
                Some(_) => return None,
            };
            n = (n << 6) | u32::from(value);
        }
        out.extend_from_slice(&n.to_be_bytes()[1..chunk.len()]);
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use anyhow::Result;

    use super::*;
    use crate::embed::encode_bytes as encode;
    use crate::protocol::MemorySnapshot;
    use crate::speech::{Recognition, SegmentedTranscription, SegmentingCallbacks, SegmentingRecognizer, SpeechRecognizer, StreamingVad};

    /// 样本绝对值就是「概率」：用来精确摆出语音与静音。
    struct Amplitude;

    impl StreamingVad for Amplitude {
        fn process_chunk(&mut self, samples: &[f32]) -> Result<f32> {
            Ok(samples.iter().fold(0.0_f32, |max, value| max.max(value.abs())))
        }

        fn reset_state(&mut self) {}
    }

    /// 记下每次收到多少样本、什么语言、有没有提示。
    #[derive(Default)]
    struct Recorder {
        calls: Vec<(usize, Option<String>, bool)>,
        degenerate: bool,
    }

    impl SpeechRecognizer for Recorder {
        fn recognize(&mut self, audio: &[f32], request: &RecognitionRequest<'_>) -> Result<Recognition> {
            self.calls
                .push((audio.len(), request.language.map(str::to_owned), request.context.is_some()));
            Ok(Recognition {
                text: "hello".into(),
                language_name: None,
                degenerate: self.degenerate,
            })
        }
    }

    #[derive(Default)]
    struct Fake {
        vad: Option<Amplitude>,
        recognizer: Recorder,
        segmenting: Option<Moss>,
    }

    struct Moss;

    impl SegmentingRecognizer for Moss {
        fn transcribe(&mut self, _: &[f32], _: Option<&str>, _: &mut SegmentingCallbacks<'_>) -> Result<SegmentedTranscription> {
            unreachable!("listen.run never hands a window to a self-segmenting model")
        }
    }

    impl LoadedModel for Fake {
        fn run_mode(&mut self) -> RunMode<'_> {
            match self.segmenting.as_mut() {
                Some(moss) => RunMode::SelfSegmenting(moss),
                None => RunMode::Pipeline {
                    vad: self.vad.get_or_insert(Amplitude),
                    recognizer: &mut self.recognizer,
                },
            }
        }

        fn memory(&self) -> Option<MemorySnapshot> {
            None
        }

        fn warmup_ms(&self) -> u64 {
            0
        }

        fn resident_bytes(&self) -> Option<u64> {
            None
        }
    }

    /// 每一段是（秒数，电平）。
    fn params(parts: &[(f64, f32)]) -> ListenRunParams {
        let bytes: Vec<u8> = parts
            .iter()
            .flat_map(|&(seconds, level)| std::iter::repeat_n((level * 32_767.0) as i16, (seconds * 16_000.0) as usize))
            .flat_map(i16::to_le_bytes)
            .collect();
        ListenRunParams {
            request_id: "r1".into(),
            pcm: encode(&bytes),
            language: None,
            fresh_from_ms: 0,
        }
    }

    #[test]
    fn base64_round_trips_and_rejects_garbage() {
        for bytes in [&b"f"[..], b"fo", b"foo", b"foob", &[0xff, 0xfe, 0xfd, 0]] {
            assert_eq!(base64_decode(&encode(bytes)).unwrap(), bytes);
        }
        for bad in ["Zg", "Z===", "Zg=a", "Zm9*", "Zm9v\n"] {
            assert_eq!(base64_decode(bad), None, "{bad}");
        }
        assert_eq!(decode_pcm(&encode(&[0, 0x80, 0xff, 0x7f])).unwrap(), [-1.0, 32_767.0 / 32_768.0]);
        assert_eq!(decode_pcm(&encode(&[0, 0, 0])), None);
    }

    #[test]
    fn recognizes_from_the_first_to_the_last_speech_in_one_call() {
        let mut model = Fake::default();
        let result = run(
            &mut model,
            "qwen3-asr",
            &params(&[(1.0, 0.0), (1.0, 0.9), (0.8, 0.0), (0.6, 0.9), (0.6, 0.0)]),
        )
        .unwrap();
        assert!(result.speech);
        assert_eq!(result.text, "hello");
        let [(samples, language, hinted)] = &model.recognizer.calls[..] else {
            panic!("one call: {:?}", model.recognizer.calls);
        };
        // 1.0 到 3.4 秒的人声，前后各补 0.15 秒。
        assert!((*samples as f64 / 16_000.0 - 2.7).abs() < 0.08, "{samples}");
        assert_eq!((language, hinted), (&None, &false));
    }

    #[test]
    fn skips_recognition_without_new_speech() {
        let mut model = Fake::default();
        let silent = run(&mut model, "qwen3-asr", &params(&[(4.0, 0.0)])).unwrap();
        assert!(!silent.speech && silent.text.is_empty());
        // 人声只在上次已经听过的部分里。
        let mut heard = params(&[(2.0, 0.9), (2.0, 0.0)]);
        heard.fresh_from_ms = 3_200;
        assert!(!run(&mut model, "qwen3-asr", &heard).unwrap().speech);
        assert!(model.recognizer.calls.is_empty());
        heard.fresh_from_ms = 1_500;
        assert!(run(&mut model, "qwen3-asr", &heard).unwrap().speech);
    }

    #[test]
    fn asserts_the_language_the_model_knows() {
        let mut model = Fake::default();
        let mut request = params(&[(2.0, 0.9)]);
        request.language = Some("zh-Hant".into());
        run(&mut model, "qwen3-asr", &request).unwrap();
        assert_eq!(model.recognizer.calls[0].1.as_deref(), Some("zh"));
        request.language = Some("bo".into());
        let error = run(&mut model, "qwen3-asr", &request).err().unwrap();
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);
        assert_eq!(error.details.unwrap()["reason"], "unsupported-language");
    }

    #[test]
    fn a_repeating_model_is_heard_as_nothing() {
        let mut model = Fake::default();
        model.recognizer.degenerate = true;
        let result = run(&mut model, "qwen3-asr", &params(&[(2.0, 0.9)])).unwrap();
        assert!(result.speech && result.text.is_empty());
    }

    #[test]
    fn self_segmenting_models_cannot_listen() {
        let mut model = Fake {
            segmenting: Some(Moss),
            ..Fake::default()
        };
        let error = run(&mut model, "moss", &params(&[(1.0, 0.9)])).err().unwrap();
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);
        assert_eq!(error.details.unwrap()["reason"], "self-segmenting");
    }

    #[test]
    fn validates_the_shape() {
        let ok = params(&[(0.1, 0.0)]);
        assert!(ok.validate().is_ok());
        assert!(params(&[(10.0, 0.0)]).validate().is_ok());
        for bad in [
            ListenRunParams {
                request_id: String::new(),
                ..ok.clone()
            },
            ListenRunParams {
                pcm: String::new(),
                ..ok.clone()
            },
            params(&[(10.1, 0.0)]),
            ListenRunParams {
                language: Some("not a tag".into()),
                ..ok.clone()
            },
        ] {
            assert_eq!(bad.validate().unwrap_err().code, codes::INVALID_PARAMS);
        }
    }
}
