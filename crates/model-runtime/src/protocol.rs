//! Model Worker 的 stdio 协议（协议规范 §1–§3、§7）：请求参数、响应、事件与错误。
//!
//! 参数一律 `camelCase` 且拒绝未知字段；形状不合就是 `INVALID_PARAMS`。

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::bundle::ModelBundle;
pub use crate::speech::TranscriptStyle;

/// 一行超过这么多字节视为协议错误，Worker 退出（§1）。
pub const MAX_LINE_BYTES: usize = 16 * 1024 * 1024;
/// 唯一的输出合同。
pub const OUTPUT_CONTRACT: &str = "baocut.asr-result/v1";
/// `TranscribeOptions.hint` 的上限（字符）。
pub const HINT_MAX_CHARS: usize = 1_200;
/// `TranscribeOptions.timescale` 的默认值。
pub const DEFAULT_TIMESCALE: u64 = 1_000_000;

/// 错误码（§7）。
pub mod codes {
    pub const CONTRACT_MISMATCH: &str = "CONTRACT_MISMATCH";
    pub const INVALID_PARAMS: &str = "INVALID_PARAMS";
    pub const UNKNOWN_METHOD: &str = "UNKNOWN_METHOD";
    pub const ALREADY_LOADED: &str = "ALREADY_LOADED";
    pub const WORKER_BUSY: &str = "WORKER_BUSY";
    pub const NOT_FOUND: &str = "NOT_FOUND";
    pub const MODEL_NOT_INSTALLED: &str = "MODEL_NOT_INSTALLED";
    pub const MODEL_UNSUPPORTED: &str = "MODEL_UNSUPPORTED";
    pub const MODEL_RESOURCE: &str = "MODEL_RESOURCE";
    pub const INPUT_UNREADABLE: &str = "INPUT_UNREADABLE";
    pub const DECODE_FAILED: &str = "DECODE_FAILED";
    pub const INFERENCE_FAILED: &str = "INFERENCE_FAILED";
    /// 输出文件写不进 staging（磁盘满、权限）：与模型无关，不算模型包的失败。
    pub const OUTPUT_WRITE_FAILED: &str = "OUTPUT_WRITE_FAILED";
    /// 文本超过模型的最大输入长度：`embed.run` 的一条文本（`details.index` 指出哪一条），或音乐的风格与歌词加上要留给音频的长度。不可重试：同一条文本再跑还是超长。
    pub const INPUT_TOO_LONG: &str = "INPUT_TOO_LONG";
    /// 组装好的结果没过写出前的自检（`details.problems`）。不可重试：同一输入再跑还是同样的结果；也不是崩溃。
    pub const OUTPUT_INVALID: &str = "OUTPUT_INVALID";
    pub const WORKER_PANIC: &str = "WORKER_PANIC";
}

/// `ErrorBody`（§7）。`message` 不含本机绝对路径。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ErrorBody {
    pub code: String,
    pub message: String,
    pub retryable: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl ErrorBody {
    /// `retryable` 由错误码决定（§7 的表）。
    pub fn new(code: &str, message: impl Into<String>) -> Self {
        let retryable = matches!(
            code,
            codes::DECODE_FAILED | codes::INFERENCE_FAILED | codes::OUTPUT_WRITE_FAILED | codes::WORKER_PANIC
        );
        Self {
            code: code.to_owned(),
            message: message.into(),
            retryable,
            details: None,
        }
    }

    pub fn with_details(mut self, details: Value) -> Self {
        self.details = Some(details);
        self
    }

    pub fn invalid_params(message: impl Into<String>) -> Self {
        Self::new(codes::INVALID_PARAMS, message)
    }
}

/// 让 `ErrorBody` 能经 `?` 进 `anyhow::Error`（移植来的引擎代码按文件清单取文件时用），再在后端边界原样取回。
impl std::fmt::Display for ErrorBody {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for ErrorBody {}

/// 把 `params` 解析成 `T`；不合形状就是 `INVALID_PARAMS`。
pub fn parse_params<T: DeserializeOwned>(params: Value) -> Result<T, ErrorBody> {
    serde_json::from_value(params).map_err(|e| ErrorBody::invalid_params(format!("参数不合法：{e}")))
}

/// 一条推送：`{ "event", "params" }`。
pub fn event(name: &str, params: Value) -> Value {
    json!({ "event": name, "params": params })
}

// ---- 请求参数 -------------------------------------------------------------------------------

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HelloParams {
    pub contract_version: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoadParams {
    pub bundle: ModelBundle,
}

/// `model.unload` / `worker.status` 的空参数。
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmptyParams {}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CancelParams {
    pub job_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Capability {
    Transcribe,
    Align,
    /// 人声与伴奏分离（§2.5.4）：参数是 [`SeparateRunParams`]，不经 [`JobRunParams`]。
    Separate,
    /// 本地文生图（§2.5.3）：参数是 [`ImageRunParams`]，不经 [`JobRunParams`]。
    Image,
    /// 给已有转写的词区分说话人（§2.5.5）：参数是 [`DiarizeRunParams`]，不经 [`JobRunParams`]。
    Diarize,
    /// 本地图片放大（§2.5.7）：参数是 [`UpscaleRunParams`]，不经 [`JobRunParams`]。
    Upscale,
    /// 本地音乐生成（§2.5.9）：参数是 [`MusicRunParams`]，不经 [`JobRunParams`]。
    Music,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub input: JobInput,
    /// 按 `capability` 再解析：`transcribe` 是 [`TranscribeOptions`]，`align` 是 [`AlignOptions`]。
    pub options: Value,
    pub staging: String,
    pub output_contract: String,
    /// 转写检查点文件的绝对路径（§2.5.1、架构设计 §6.6）：本机识别（自分段的 MOSS 与流水线模型）读回其中有效的工作接着做，
    /// 做完一份追加一条。`align` 不用它。省略时不用检查点。
    #[serde(default)]
    pub checkpoint: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct JobInput {
    pub file: String,
    pub content_hash: String,
    #[serde(default)]
    pub track: u32,
    #[serde(default)]
    pub range: Option<TickRange>,
}

/// 素材时间上的一段 `[start, end)`，单位是 `timescale` 的 tick。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TickRange {
    pub start: u64,
    pub end: u64,
    pub timescale: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TranscribeOptions {
    pub language: LanguageRequest,
    #[serde(default)]
    pub diarize: bool,
    #[serde(default)]
    pub hint: Option<String>,
    /// 写法，缺省 `verbatim`；`clean` 只给学过这种写法的模型（否则 `MODEL_UNSUPPORTED`，`reason: 'unsupported-style'`）。
    #[serde(default)]
    pub style: TranscriptStyle,
    #[serde(default = "default_timescale")]
    pub timescale: u64,
}

/// `capability: 'align'` 的选项（§2.5.1）：已知文本 + 断言的语言，Worker 自己分词、对齐、分段。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AlignOptions {
    /// 只接受断言（`mode: 'assert'`）。
    pub language: LanguageRequest,
    pub text: String,
    #[serde(default = "default_timescale")]
    pub timescale: u64,
}

fn default_timescale() -> u64 {
    DEFAULT_TIMESCALE
}

/// 断言：用户指定，模型不得更改；偏好：自动检测，`tag` 只在检测不出时作为结果的语言。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "mode", rename_all = "lowercase", deny_unknown_fields)]
pub enum LanguageRequest {
    Assert { tag: String },
    Prefer { tag: Option<String> },
}

// ---- 响应 -----------------------------------------------------------------------------------

/// `worker.hello` 里的一个后端。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendStatus {
    pub id: &'static str,
    pub available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub devices: Vec<String>,
}

/// 后端报告的内存（字节）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemorySnapshot {
    pub active: u64,
    pub cache: u64,
    pub peak: u64,
}

/// staging 里写好的结果文件。`sha256` 是小写十六进制，不带 `sha256:` 前缀。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputFile {
    pub path: String,
    pub sha256: String,
    pub byte_length: u64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStats {
    pub decode_ms: u64,
    pub vad_ms: u64,
    pub asr_ms: u64,
    /// 说话人区分（流水线的 Pyannote + WeSpeaker、MOSS 的跨块合并），含按需加载这些模型的时间；不计入 `asr_ms`。
    pub diarize_ms: u64,
    pub align_ms: u64,
    pub speech_seconds: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum JobOutcome {
    Completed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobRunResult {
    pub outcome: JobOutcome,
    pub output: Option<OutputFile>,
    pub segments_file: Option<String>,
    pub stats: JobStats,
}

/// `job.run` 的 `capability` 字段：决定参数按 [`JobRunParams`]、[`SeparateRunParams`]、[`DiarizeRunParams`] 还是
/// [`ImageRunParams`] 解析。
pub fn run_capability(params: &Value) -> Option<&str> {
    params.get("capability").and_then(Value::as_str)
}

// ---- 人声与伴奏分离（§2.5.4）-----------------------------------------------------------------

/// 分离的输出合同：staging 里人声与背景两个 16-bit PCM 立体声 WAV，采样率是请求的 `sampleRate`，长度与输入相同。
pub const STEMS_OUTPUT_CONTRACT: &str = "baocut.stems-wav/v1";
/// 人声在 staging 里的文件名。
pub const VOCALS_OUTPUT_FILE: &str = "vocals.wav";
/// 背景声（鼓、贝斯与其他之和）在 staging 里的文件名。
pub const BACKGROUND_OUTPUT_FILE: &str = "background.wav";
/// `allStems` 时另写的三轨（§2.5.4）。
pub const DRUMS_OUTPUT_FILE: &str = "drums.wav";
pub const BASS_OUTPUT_FILE: &str = "bass.wav";
pub const OTHER_OUTPUT_FILE: &str = "other.wav";
/// `options.sampleRate` 的上下限（Hz）。
pub const SEPARATE_MIN_SAMPLE_RATE: u32 = 8_000;
pub const SEPARATE_MAX_SAMPLE_RATE: u32 = 192_000;

/// `job.run`（`capability: "separate"`）的参数：整段输入（不接受 `range`）。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeparateRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub input: SeparateInput,
    pub options: SeparateOptions,
    pub staging: String,
    pub output_contract: String,
}

/// 分离的输入：与 [`JobInput`] 同名的字段，不接受 `range`。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeparateInput {
    pub file: String,
    pub content_hash: String,
    #[serde(default)]
    pub track: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SeparateOptions {
    /// 输出的采样率；`null` 时用模型的工作采样率（HTDemucs 为 44.1 kHz）。Runtime 传输入音轨的采样率，
    /// 让两路输出与输入同采样率（架构设计 §6.1 的输出约定）。
    #[serde(default)]
    pub sample_rate: Option<u32>,
    /// 另写鼓、贝斯与其他三轨（分轨用）；翻译配音不给。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub all_stems: bool,
}

impl SeparateRunParams {
    /// 形状之外的检查（都是 `INVALID_PARAMS`）：能力与合同、绝对路径、采样率范围。
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.capability != Capability::Separate {
            return Err(ErrorBody::invalid_params("capability must be separate"));
        }
        if self.output_contract != STEMS_OUTPUT_CONTRACT {
            return Err(ErrorBody::invalid_params(format!("outputContract must be {STEMS_OUTPUT_CONTRACT}")));
        }
        if !std::path::Path::new(&self.staging).is_absolute() {
            return Err(ErrorBody::invalid_params("staging must be an absolute path"));
        }
        if !std::path::Path::new(&self.input.file).is_absolute() {
            return Err(ErrorBody::invalid_params("input.file must be an absolute path"));
        }
        if let Some(rate) = self.options.sample_rate
            && !(SEPARATE_MIN_SAMPLE_RATE..=SEPARATE_MAX_SAMPLE_RATE).contains(&rate)
        {
            return Err(ErrorBody::invalid_params(format!(
                "options.sampleRate must be within {SEPARATE_MIN_SAMPLE_RATE}..={SEPARATE_MAX_SAMPLE_RATE}"
            )));
        }
        Ok(())
    }
}

/// 两路输出的文件。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeparatedFiles {
    pub vocals: OutputFile,
    pub background: OutputFile,
    /// `allStems` 时的另外三轨。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drums: Option<OutputFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bass: Option<OutputFile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other: Option<OutputFile>,
}

/// 两路输出共同的音频事实。
#[derive(Debug, Clone, Copy, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeparatedAudio {
    pub sample_rate: u32,
    pub channels: u16,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeparateStats {
    pub decode_ms: u64,
    pub separation_ms: u64,
    pub encode_ms: u64,
}

/// `job.run`（`separate`）的结果：`stems` 是 staging 里的 [`VOCALS_OUTPUT_FILE`] 与 [`BACKGROUND_OUTPUT_FILE`]，取消时为 `null`。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeparateRunResult {
    pub outcome: JobOutcome,
    pub stems: Option<SeparatedFiles>,
    pub audio: Option<SeparatedAudio>,
    pub stats: SeparateStats,
}

// ---- 已有转写的说话人区分（§2.5.5）--------------------------------------------------------------

/// 说话人区分的输出合同：staging 里的 [`SPEAKERS_OUTPUT_FILE`]（JSON），形状见协议规范 §2.5.5。
pub const SPEAKERS_OUTPUT_CONTRACT: &str = "baocut.speakers/v1";
/// 说话人区分的结果在 staging 里的文件名。
pub const SPEAKERS_OUTPUT_FILE: &str = "speakers.json";
/// `options.words` 的上限（一份转写的词数远小于它）。
pub const DIARIZE_MAX_WORDS: usize = 2_000_000;

/// `job.run`（`capability: "diarize"`）的参数：一段素材音频与落在其中的词（素材时间的 tick）。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiarizeRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub input: DiarizeInput,
    pub options: DiarizeOptions,
    pub staging: String,
    pub output_contract: String,
}

/// 说话人区分的输入：与 [`JobInput`] 同名的字段；`range` 是要解码的一段（不给时整条音轨）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiarizeInput {
    pub file: String,
    pub content_hash: String,
    #[serde(default)]
    pub track: u32,
    #[serde(default)]
    pub range: Option<DiarizeRange>,
}

/// 与 [`TickRange`] 同形（可序列化）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiarizeRange {
    pub start: u64,
    pub end: u64,
    pub timescale: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiarizeOptions {
    /// `words` 与结果里时间的刻度。
    #[serde(default = "default_timescale")]
    pub timescale: u64,
    /// 转写的词：`[start, end]`，素材时间的 tick，按转写里的次序。结果的 `words` 与它一一对应。
    pub words: Vec<[u64; 2]>,
}

impl DiarizeRunParams {
    /// 形状之外的检查（都是 `INVALID_PARAMS`）：能力与合同、绝对路径、刻度、range 与词的起止。
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.capability != Capability::Diarize {
            return Err(ErrorBody::invalid_params("capability must be diarize"));
        }
        if self.output_contract != SPEAKERS_OUTPUT_CONTRACT {
            return Err(ErrorBody::invalid_params(format!(
                "outputContract must be {SPEAKERS_OUTPUT_CONTRACT}"
            )));
        }
        if !std::path::Path::new(&self.staging).is_absolute() {
            return Err(ErrorBody::invalid_params("staging must be an absolute path"));
        }
        if !std::path::Path::new(&self.input.file).is_absolute() {
            return Err(ErrorBody::invalid_params("input.file must be an absolute path"));
        }
        if self.options.timescale == 0 {
            return Err(ErrorBody::invalid_params("options.timescale must be positive"));
        }
        if let Some(range) = self.input.range
            && (range.timescale == 0 || range.end <= range.start)
        {
            return Err(ErrorBody::invalid_params(
                "input.range must have a positive timescale and end > start",
            ));
        }
        if self.options.words.len() > DIARIZE_MAX_WORDS {
            return Err(ErrorBody::invalid_params(format!(
                "options.words must have at most {DIARIZE_MAX_WORDS} entries"
            )));
        }
        if let Some(index) = self.options.words.iter().position(|[start, end]| end < start) {
            return Err(ErrorBody::invalid_params(format!("options.words[{index}] ends before it starts")));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiarizeStats {
    pub decode_ms: u64,
    pub diarize_ms: u64,
}

/// `job.run`（`diarize`）的结果：`output` 是 staging 里的 [`SPEAKERS_OUTPUT_FILE`]，取消时为 `null`。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiarizeRunResult {
    pub outcome: JobOutcome,
    pub output: Option<OutputFile>,
    /// 区分出的说话人数（取消时 0）。
    pub speakers: usize,
    pub stats: DiarizeStats,
}

/// 这个构建没有分离的后端时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为 `not-wired`。Runtime 按
/// `worker.hello` 的 `separateFamilies` 本不会发来。
pub fn separation_not_wired(family: Option<&str>) -> ErrorBody {
    let mut details = json!({ "capability": "separate", "reason": "not-wired" });
    if let Some(family) = family {
        details["family"] = json!(family);
    }
    ErrorBody::new(codes::MODEL_UNSUPPORTED, "local audio separation is not available in this worker").with_details(details)
}

/// 这个构建没有某个识别主模型族的加载器时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为
/// `not-wired`。Runtime 按 `worker.hello` 的 `transcribeFamilies` 本不会发来。
pub fn transcription_not_wired(family: Option<&str>) -> ErrorBody {
    let mut details = json!({ "capability": "transcribe", "reason": "not-wired" });
    if let Some(family) = family {
        details["family"] = json!(family);
    }
    ErrorBody::new(
        codes::MODEL_UNSUPPORTED,
        "this speech recognition model is not available in this worker yet",
    )
    .with_details(details)
}

// ---- 本地文生图（§2.5.3）---------------------------------------------------------------------

/// 文生图的输出合同：staging 里的一张 8 位 RGBA PNG，宽高就是请求的宽高。
pub const IMAGE_OUTPUT_CONTRACT: &str = "baocut.image-png/v1";
/// 文生图结果在 staging 里的文件名。
pub const IMAGE_OUTPUT_FILE: &str = "image.png";

/// `job.run`（`capability: "image"`）的参数。输入图（可选）在 `options.images` 里，按绝对路径给出。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub options: ImageOptions,
    pub staging: String,
    pub output_contract: String,
}

/// 冻结的文生图参数。`seed` 由 Runtime 在提交时定下（请求没给就随机取一个），重跑得到同一张图。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageOptions {
    pub prompt: String,
    pub width: u32,
    pub height: u32,
    /// 去噪步数；`null` 用模型的默认值。
    #[serde(default)]
    pub steps: Option<u32>,
    pub seed: u64,
    /// 输入图，按请求的顺序；空是文生图。`ref` 时第一张是底图、其余是参考图，`img2img` 时恰好一张底图。
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub images: Vec<ImageInput>,
    /// 输入图的用法；有输入图时必须给，没有时不给。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_mode: Option<ImageMode>,
    /// `img2img` 的改动幅度（0–1，越小越像原图）；只在 `img2img` 时给。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub strength: Option<f64>,
}

/// 一张输入图：本机绝对路径（PNG、JPEG 或 WebP，按文件头认）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageInput {
    pub file: String,
}

/// 输入图的用法：`ref` 按提示词改图（底图加参考图），`img2img` 以底图为起点按 `strength` 重画。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
pub enum ImageMode {
    #[serde(rename = "ref")]
    Ref,
    #[serde(rename = "img2img")]
    Img2img,
}

impl ImageRunParams {
    /// 形状之外的检查（都是 `INVALID_PARAMS`）：能力与合同、绝对路径、非空提示词、正的宽高与步数，输入图与用法、强度
    /// 的搭配。模型自己的尺寸规则（Qwen-Image 要 32 的倍数）与输入图张数由引擎在开跑前检查。
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.capability != Capability::Image {
            return Err(ErrorBody::invalid_params("capability must be image"));
        }
        if self.output_contract != IMAGE_OUTPUT_CONTRACT {
            return Err(ErrorBody::invalid_params(format!("outputContract must be {IMAGE_OUTPUT_CONTRACT}")));
        }
        if !std::path::Path::new(&self.staging).is_absolute() {
            return Err(ErrorBody::invalid_params("staging must be an absolute path"));
        }
        if self.options.prompt.trim().is_empty() {
            return Err(ErrorBody::invalid_params("options.prompt must not be empty"));
        }
        if self.options.width == 0 || self.options.height == 0 {
            return Err(ErrorBody::invalid_params("options.width and options.height must be positive"));
        }
        if self.options.steps == Some(0) {
            return Err(ErrorBody::invalid_params("options.steps must be positive"));
        }
        let options = &self.options;
        if options.images.iter().any(|input| !std::path::Path::new(&input.file).is_absolute()) {
            return Err(ErrorBody::invalid_params("options.images[].file must be absolute paths"));
        }
        match (options.images.is_empty(), options.image_mode) {
            (true, Some(_)) => return Err(ErrorBody::invalid_params("options.imageMode needs options.images")),
            (false, None) => return Err(ErrorBody::invalid_params("options.images needs options.imageMode")),
            _ => {}
        }
        match (options.image_mode, options.strength) {
            (Some(ImageMode::Img2img), Some(strength)) => {
                if !(0.0..=1.0).contains(&strength) {
                    return Err(ErrorBody::invalid_params("options.strength must be within 0..1"));
                }
                if options.images.len() != 1 {
                    return Err(ErrorBody::invalid_params("img2img takes exactly one image per run"));
                }
            }
            (Some(ImageMode::Img2img), None) => {
                return Err(ErrorBody::invalid_params("img2img needs options.strength"));
            }
            (_, Some(_)) => return Err(ErrorBody::invalid_params("options.strength is only for img2img")),
            (_, None) => {}
        }
        Ok(())
    }
}

/// 生成出的图片的事实。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedImage {
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub seed: u64,
    pub steps: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageStats {
    pub generation_ms: u64,
    pub encode_ms: u64,
}

/// `job.run`（`image`）的结果：`output` 是 staging 里的 [`IMAGE_OUTPUT_FILE`]。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageRunResult {
    pub outcome: JobOutcome,
    pub output: Option<OutputFile>,
    pub image: Option<GeneratedImage>,
    pub stats: ImageStats,
}

// ---- 本地图片放大（§2.5.7）-------------------------------------------------------------------

/// 放大结果在 staging 里的文件名（合同同文生图的 [`IMAGE_OUTPUT_CONTRACT`]：一张 8 位 RGBA PNG）。
pub const UPSCALE_OUTPUT_FILE: &str = "upscaled.png";

/// `job.run`（`capability: "upscale"`）的参数：一张输入图按 `factor` 放大（1 是原尺寸增强）。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpscaleRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub options: UpscaleOptions,
    pub staging: String,
    pub output_contract: String,
}

/// 冻结的放大参数。倍数与「创意」档能不能用由引擎在开跑前按模型检查（Kandinsky ImageSR：倍数 1、2、4，创意 0–8）。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpscaleOptions {
    pub image: ImageInput,
    pub factor: u32,
    pub creativity: u8,
}

impl UpscaleRunParams {
    /// 形状之外的检查（都是 `INVALID_PARAMS`）：能力与合同、绝对路径、正的倍数。
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.capability != Capability::Upscale {
            return Err(ErrorBody::invalid_params("capability must be upscale"));
        }
        if self.output_contract != IMAGE_OUTPUT_CONTRACT {
            return Err(ErrorBody::invalid_params(format!("outputContract must be {IMAGE_OUTPUT_CONTRACT}")));
        }
        if !std::path::Path::new(&self.staging).is_absolute() {
            return Err(ErrorBody::invalid_params("staging must be an absolute path"));
        }
        if !std::path::Path::new(&self.options.image.file).is_absolute() {
            return Err(ErrorBody::invalid_params("options.image.file must be an absolute path"));
        }
        if self.options.factor == 0 {
            return Err(ErrorBody::invalid_params("options.factor must be positive"));
        }
        Ok(())
    }
}

/// 放大出的图片的事实。
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaledImage {
    pub width: u32,
    pub height: u32,
    pub format: String,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleStats {
    /// 推理的块数。
    pub tiles: u32,
    pub upscale_ms: u64,
    pub encode_ms: u64,
}

/// `job.run`（`upscale`）的结果：`output` 是 staging 里的 [`UPSCALE_OUTPUT_FILE`]。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpscaleRunResult {
    pub outcome: JobOutcome,
    pub output: Option<OutputFile>,
    pub image: Option<UpscaledImage>,
    pub stats: UpscaleStats,
}

/// 这个构建没有某个放大模型族的引擎时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为 `not-wired`。
pub fn upscale_not_wired(family: Option<&str>) -> ErrorBody {
    let mut details = json!({ "capability": "upscale", "reason": "not-wired" });
    if let Some(family) = family {
        details["family"] = json!(family);
    }
    ErrorBody::new(codes::MODEL_UNSUPPORTED, "local image upscaling is not available in this worker").with_details(details)
}

// ---- 本地音乐生成（§2.5.9）-------------------------------------------------------------------

/// 音乐的输出合同：staging 里的 [`MUSIC_OUTPUT_FILE`]，16 位立体声 PCM WAV。与 audio.cpp 引擎写出的同一份合同（§5.1）。
pub const MUSIC_OUTPUT_CONTRACT: &str = "baocut.music-wav/v1";
/// 音乐在 staging 里的文件名。
pub const MUSIC_OUTPUT_FILE: &str = "music.wav";

/// `job.run`（`capability: "music"`）的参数：风格描述与歌词生成一首歌。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MusicRunParams {
    pub job_id: String,
    pub run_generation: u64,
    pub capability: Capability,
    pub options: MusicOptions,
    pub staging: String,
    pub output_contract: String,
}

/// 冻结的音乐参数。`seed` 由 Runtime 在提交时定下，重跑得到同一首。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MusicOptions {
    pub style: String,
    pub lyrics: String,
    /// 时长的上限（秒）。写到哪里结束由模型决定，到了上限就截在那里。
    pub max_duration_sec: f64,
    pub planning: MusicPlanning,
    /// 流匹配的步数；`null` 用模型的默认值。
    #[serde(default)]
    pub steps: Option<u32>,
    pub seed: u64,
}

/// 要不要先写一份乐谱再出音频。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MusicPlanning {
    Off,
    Full,
}

impl MusicRunParams {
    /// 形状之外的检查（都是 `INVALID_PARAMS`）：能力与合同、绝对路径、非空歌词、正的时长与步数。文本放不放得下由引擎在开跑前检查。
    pub fn validate(&self) -> Result<(), ErrorBody> {
        if self.capability != Capability::Music {
            return Err(ErrorBody::invalid_params("capability must be music"));
        }
        if self.output_contract != MUSIC_OUTPUT_CONTRACT {
            return Err(ErrorBody::invalid_params(format!("outputContract must be {MUSIC_OUTPUT_CONTRACT}")));
        }
        if !std::path::Path::new(&self.staging).is_absolute() {
            return Err(ErrorBody::invalid_params("staging must be an absolute path"));
        }
        if self.options.lyrics.trim().is_empty() {
            return Err(ErrorBody::invalid_params("options.lyrics must not be empty"));
        }
        if !(self.options.max_duration_sec.is_finite() && self.options.max_duration_sec > 0.0) {
            return Err(ErrorBody::invalid_params("options.maxDurationSec must be positive"));
        }
        if self.options.steps == Some(0) {
            return Err(ErrorBody::invalid_params("options.steps must be positive"));
        }
        Ok(())
    }
}

/// 生成的音乐的事实。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedMusic {
    pub sample_rate: u32,
    pub channels: u32,
    pub duration_sec: f64,
    /// 到了 `maxDurationSec` 还没写完，截在那里。
    pub truncated: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicStats {
    /// 先写的乐谱有多少个 token；`planning: 'off'` 时是 0。
    pub score_tokens: u32,
    pub planning_ms: u64,
    pub generation_ms: u64,
    /// latent 解码成波形并写出。
    pub encode_ms: u64,
}

/// `job.run`（`music`）的结果：`output` 是 staging 里的 [`MUSIC_OUTPUT_FILE`]。
#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicRunResult {
    pub outcome: JobOutcome,
    pub output: Option<OutputFile>,
    pub audio: Option<GeneratedMusic>,
    pub stats: MusicStats,
}

/// 这个构建没有某个音乐模型族的引擎时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为 `not-wired`。
pub fn music_not_wired(family: Option<&str>) -> ErrorBody {
    let mut details = json!({ "capability": "music", "reason": "not-wired" });
    if let Some(family) = family {
        details["family"] = json!(family);
    }
    ErrorBody::new(codes::MODEL_UNSUPPORTED, "local music generation is not available in this worker").with_details(details)
}

/// 这个构建没有说话人区分时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为 `not-wired`。Runtime 按
/// `worker.hello` 的 `capabilities` 本不会发来。
pub fn diarization_not_wired() -> ErrorBody {
    ErrorBody::new(
        codes::MODEL_UNSUPPORTED,
        "local speaker diarization is not available in this worker",
    )
    .with_details(json!({ "capability": "diarize", "reason": "not-wired" }))
}

/// 这个构建没有某个文生图模型族的引擎时 `model.load` 的回答：`MODEL_UNSUPPORTED`，`details.reason` 为 `not-wired`。
pub fn image_not_wired(family: Option<&str>) -> ErrorBody {
    let mut details = json!({ "capability": "image", "reason": "not-wired" });
    if let Some(family) = family {
        details["family"] = json!(family);
    }
    ErrorBody::new(codes::MODEL_UNSUPPORTED, "local image generation is not available in this worker").with_details(details)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn not_wired_is_a_structured_unsupported_error() {
        let error = transcription_not_wired(Some("moss-transcribe-diarize"));
        assert_eq!(error.code, codes::MODEL_UNSUPPORTED);
        assert!(!error.retryable);
        assert_eq!(
            error.details.unwrap(),
            json!({ "capability": "transcribe", "reason": "not-wired", "family": "moss-transcribe-diarize" })
        );
    }

    #[test]
    fn language_request_is_tagged_and_closed() {
        let assert: LanguageRequest = serde_json::from_value(json!({"mode": "assert", "tag": "en"})).unwrap();
        assert_eq!(assert, LanguageRequest::Assert { tag: "en".into() });
        let prefer: LanguageRequest = serde_json::from_value(json!({"mode": "prefer", "tag": null})).unwrap();
        assert_eq!(prefer, LanguageRequest::Prefer { tag: None });
        assert!(serde_json::from_value::<LanguageRequest>(json!({"mode": "prefer", "tag": null, "x": 1})).is_err());
        assert!(serde_json::from_value::<LanguageRequest>(json!({"mode": "assert"})).is_err());
        assert!(serde_json::from_value::<LanguageRequest>(json!({"mode": "auto"})).is_err());
    }

    #[test]
    fn transcribe_options_default_timescale_and_reject_unknown_fields() {
        let options: TranscribeOptions =
            serde_json::from_value(json!({"language": {"mode": "prefer", "tag": null}, "diarize": false})).unwrap();
        assert_eq!(options.timescale, DEFAULT_TIMESCALE);
        assert!(
            serde_json::from_value::<TranscribeOptions>(json!({"language": {"mode": "prefer", "tag": null}, "diarize": false, "x": 1}))
                .is_err()
        );
    }

    /// 与 TS 侧 `JobRunResult.stats`（packages/models/src/worker-contract.ts）同名的字段：说话人区分单独计时。
    #[test]
    fn transcribe_stats_report_diarization_separately() {
        let stats = JobStats {
            decode_ms: 1,
            vad_ms: 2,
            asr_ms: 3,
            diarize_ms: 4,
            align_ms: 5,
            speech_seconds: 6.5,
        };
        assert_eq!(
            serde_json::to_value(stats).unwrap(),
            json!({ "decodeMs": 1, "vadMs": 2, "asrMs": 3, "diarizeMs": 4, "alignMs": 5, "speechSeconds": 6.5 })
        );
    }

    /// 与 TS 侧 `SeparateRunParams`（packages/models/src/worker-contract.ts）逐字相同的一次请求。
    fn separate_params() -> Value {
        json!({
            "jobId": "job_s",
            "runGeneration": 1,
            "capability": "separate",
            "input": { "file": "/media/a.mp4", "contentHash": "sha256:ab", "track": 0 },
            "options": { "sampleRate": 48_000 },
            "staging": "/tmp/staging",
            "outputContract": STEMS_OUTPUT_CONTRACT,
        })
    }

    #[test]
    fn separate_params_round_trip_and_reject_bad_shapes() {
        let value = separate_params();
        assert_eq!(run_capability(&value), Some("separate"));
        let parsed: SeparateRunParams = serde_json::from_value(value.clone()).unwrap();
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);

        let mut defaulted = separate_params();
        defaulted["options"] = json!({});
        let parsed: SeparateRunParams = serde_json::from_value(defaulted).unwrap();
        assert_eq!(parsed.options.sample_rate, None);

        let mut every = separate_params();
        every["options"]["allStems"] = json!(true);
        let parsed: SeparateRunParams = serde_json::from_value(every.clone()).unwrap();
        assert!(parsed.options.all_stems);
        assert_eq!(serde_json::to_value(&parsed).unwrap(), every);

        let mut ranged = separate_params();
        ranged["input"]["range"] = json!({ "start": 0, "end": 1, "timescale": 1 });
        assert!(serde_json::from_value::<SeparateRunParams>(ranged).is_err(), "no range");
        let mut extra = separate_params();
        extra["options"]["stems"] = json!(["drums"]);
        assert!(serde_json::from_value::<SeparateRunParams>(extra).is_err(), "unknown option");

        let invalid = |edit: &dyn Fn(&mut Value)| {
            let mut value = separate_params();
            edit(&mut value);
            serde_json::from_value::<SeparateRunParams>(value)
                .unwrap()
                .validate()
                .unwrap_err()
                .code
        };
        assert_eq!(invalid(&|v| v["capability"] = json!("image")), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|v| v["outputContract"] = json!(OUTPUT_CONTRACT)), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|v| v["staging"] = json!("relative")), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|v| v["input"]["file"] = json!("a.mp4")), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|v| v["options"]["sampleRate"] = json!(4_000)), codes::INVALID_PARAMS);
    }

    #[test]
    fn retryable_follows_the_code_table() {
        assert!(ErrorBody::new(codes::DECODE_FAILED, "x").retryable);
        assert!(ErrorBody::new(codes::WORKER_PANIC, "x").retryable);
        assert!(!ErrorBody::new(codes::MODEL_NOT_INSTALLED, "x").retryable);
        assert!(!ErrorBody::new(codes::INVALID_PARAMS, "x").retryable);
        assert!(!ErrorBody::new(codes::OUTPUT_INVALID, "x").retryable);
    }

    /// 与 TS 侧 `ImageRunParams`（packages/models/src/worker-contract.ts）逐字相同的一次请求。
    #[test]
    fn image_params_round_trip_and_validate() {
        let value = json!({
            "jobId": "job_1",
            "runGeneration": 2,
            "capability": "image",
            "options": { "prompt": "a red apple", "width": 1024, "height": 576, "steps": null, "seed": 4_294_967_295u64 },
            "staging": "/tmp/staging",
            "outputContract": IMAGE_OUTPUT_CONTRACT,
        });
        assert_eq!(run_capability(&value), Some("image"));
        let parsed: ImageRunParams = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(parsed.capability, Capability::Image);
        assert_eq!(
            (parsed.options.width, parsed.options.height, parsed.options.steps),
            (1024, 576, None)
        );
        assert_eq!(parsed.options.seed, 4_294_967_295);
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);

        let invalid = |edit: &dyn Fn(&mut ImageRunParams)| {
            let mut params = parsed.clone();
            edit(&mut params);
            params.validate().unwrap_err().code
        };
        assert_eq!(invalid(&|p| p.options.prompt = "  ".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.width = 0), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.steps = Some(0)), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.staging = "relative".into()), codes::INVALID_PARAMS);
        assert_eq!(
            invalid(&|p| p.output_contract = STEMS_OUTPUT_CONTRACT.into()),
            codes::INVALID_PARAMS
        );
        assert_eq!(invalid(&|p| p.capability = Capability::Separate), codes::INVALID_PARAMS);

        // 没有 seed、多出字段：形状错误。
        let mut missing_seed = value.clone();
        missing_seed["options"].as_object_mut().unwrap().remove("seed");
        assert!(serde_json::from_value::<ImageRunParams>(missing_seed).is_err());
        let mut extra = value.clone();
        extra["options"]["negativePrompt"] = json!("blurry");
        assert!(serde_json::from_value::<ImageRunParams>(extra).is_err());

        // 输入图：改图与以图为底重画。
        let mut edit = value.clone();
        edit["options"]["images"] = json!([{ "file": "/tmp/staging/a.png" }, { "file": "/tmp/b.jpg" }]);
        edit["options"]["imageMode"] = json!("ref");
        let parsed: ImageRunParams = serde_json::from_value(edit.clone()).unwrap();
        assert_eq!(parsed.options.image_mode, Some(ImageMode::Ref));
        assert_eq!(parsed.options.images.len(), 2);
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), edit);
        let mut img2img = value;
        img2img["options"]["images"] = json!([{ "file": "/tmp/a.webp" }]);
        img2img["options"]["imageMode"] = json!("img2img");
        img2img["options"]["strength"] = json!(0.6);
        let parsed: ImageRunParams = serde_json::from_value(img2img.clone()).unwrap();
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), img2img);
        let invalid = |edit: &dyn Fn(&mut ImageOptions)| {
            let mut params = parsed.clone();
            edit(&mut params.options);
            params.validate().unwrap_err().code
        };
        assert_eq!(invalid(&|o| o.strength = None), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|o| o.strength = Some(1.5)), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|o| o.image_mode = None), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|o| o.image_mode = Some(ImageMode::Ref)), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|o| o.images[0].file = "a.png".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|o| o.images.push(o.images[0].clone())), codes::INVALID_PARAMS);
        assert_eq!(
            invalid(&|o| {
                o.images.clear();
                o.strength = None;
            }),
            codes::INVALID_PARAMS
        );
        let mut unknown_mode = img2img;
        unknown_mode["options"]["imageMode"] = json!("inpaint");
        assert!(serde_json::from_value::<ImageRunParams>(unknown_mode).is_err());
    }

    /// 与 TS 侧 `UpscaleRunParams`（packages/models/src/worker-contract.ts）逐字相同的一次请求。
    #[test]
    fn upscale_params_round_trip_and_validate() {
        let value = json!({
            "jobId": "job_1",
            "runGeneration": 1,
            "capability": "upscale",
            "options": { "image": { "file": "/tmp/in.png" }, "factor": 4, "creativity": 4 },
            "staging": "/tmp/staging",
            "outputContract": "baocut.image-png/v1"
        });
        let parsed: UpscaleRunParams = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(parsed.capability, Capability::Upscale);
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);

        let invalid = |edit: &dyn Fn(&mut UpscaleRunParams)| {
            let mut params = parsed.clone();
            edit(&mut params);
            params.validate().unwrap_err().code
        };
        assert_eq!(invalid(&|p| p.capability = Capability::Image), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.output_contract = "x".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.staging = "relative".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.image.file = "in.png".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.factor = 0), codes::INVALID_PARAMS);

        let mut missing = value.clone();
        missing["options"].as_object_mut().unwrap().remove("creativity");
        assert!(serde_json::from_value::<UpscaleRunParams>(missing).is_err());
        let mut extra = value;
        extra["options"]["prompt"] = json!("sharper");
        assert!(serde_json::from_value::<UpscaleRunParams>(extra).is_err());
    }

    /// 与 TS 侧 `MusicRunParams`（packages/models/src/worker-contract.ts）逐字相同的一次请求。
    #[test]
    fn music_params_round_trip_and_validate() {
        let value = json!({
            "jobId": "job_1",
            "runGeneration": 1,
            "capability": "music",
            "options": {
                "style": "warm indie folk",
                "lyrics": "[verse]\nMorning light",
                "maxDurationSec": 240.0,
                "planning": "full",
                "steps": 40,
                "seed": 7
            },
            "staging": "/tmp/staging",
            "outputContract": "baocut.music-wav/v1"
        });
        let parsed: MusicRunParams = serde_json::from_value(value.clone()).unwrap();
        parsed.validate().unwrap();
        assert_eq!(serde_json::to_value(&parsed).unwrap(), value);

        let invalid = |edit: &dyn Fn(&mut MusicRunParams)| {
            let mut params = parsed.clone();
            edit(&mut params);
            params.validate().unwrap_err().code
        };
        assert_eq!(invalid(&|p| p.capability = Capability::Image), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.output_contract = "x".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.staging = "relative".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.lyrics = " \n".into()), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.max_duration_sec = 0.0), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.max_duration_sec = f64::NAN), codes::INVALID_PARAMS);
        assert_eq!(invalid(&|p| p.options.steps = Some(0)), codes::INVALID_PARAMS);

        // YuE2 的 `melody` 不归 Worker；多出来的字段也不认。
        let mut melody = value.clone();
        melody["options"]["planning"] = json!("melody");
        assert!(serde_json::from_value::<MusicRunParams>(melody).is_err());
        let mut extra = value;
        extra["options"]["mode"] = json!("song");
        assert!(serde_json::from_value::<MusicRunParams>(extra).is_err());
    }
}
