import type { ModelBackend, ModelCapability } from '@baocut/protocol';

/**
 * Runtime 与 Model Worker 之间的合同（Model Worker 协议规范）：消息形状、模型包描述与 `baocut.asr-result/v1`。
 * 这是私有执行器通道，不进公共协议包；字段名与规范逐字对应。
 */

export const WORKER_CONTRACT_VERSION = 2;
export const ASR_RESULT_SCHEMA = 'baocut.asr-result/v1';
export const DEFAULT_TIMESCALE = 1_000_000;

// ---- §4 模型包描述 ----

export type ModelFamily =
  // 识别主模型（`components.asr.family`）：Qwen3-ASR、Whisper 的 MLX 包、CoreML 包与 GGML（whisper.cpp）包、MOSS-Transcribe-Diarize
  // （自己切段、不要 VAD）、Haas（日语，单个 GGUF，词表内嵌，不要分词器）。
  | 'qwen3-asr'
  | 'whisper-mlx'
  | 'whisper-coreml'
  | 'whisper-ggml'
  | 'moss-transcribe-diarize'
  | 'haas'
  /**
   * Cohere Transcribe 2 与 Nano、Telegram 的 TinyASR、SenseVoice Small 的 GGUF（`asr` 组件，§4.4「本地转写」）：由内置 audio.cpp
   * 引擎每次转写起一个进程执行，不交给 Model Worker。
   */
  | 'cohere-transcribe-2'
  | 'tinyasr'
  | 'sensevoice'
  /** Whisper 的分词器（`tokenizer` 组件，取自 `openai/whisper-large-v3`；MLX 包的 `generation_config.json` 也在这里）。 */
  | 'whisper-tokenizer'
  | 'qwen3-forced-aligner'
  | 'silero-vad'
  | 'wespeaker'
  /** 「说话人区分」模型包的 Pyannote 分段模型（`segmentation` 组件，与 `speaker` 的 WeSpeaker 一起用，§4）。 */
  | 'pyannote-segmentation'
  // 本地语音合成（§4.1）：audio.cpp 的 GGUF（`tts` 组件），由内置 audio.cpp 引擎的常驻服务执行，不交给 Model Worker。
  | 'qwen3-tts'
  | 'indextts2'
  | 'indextts2.5'
  | 'voxcpm2'
  | 'omnivoice'
  | 'fish-s2-pro'
  /** 人声与伴奏分离（`separator` 组件，§4.2）：HTDemucs-FT，四个子模型同在一个权重文件里。 */
  | 'htdemucs-ft'
  /** 人声与伴奏分离（`separator` 组件，§2.5.4）：Stem Fission 的 v1-Small 或 v1-Large，Worker 按文件名认版本。 */
  | 'stem-fission'
  // 本地文生图（§4.2）：Qwen-Image-2.1（文本编码器、DiT、VAE 与分词表同在一个 `image` 组件里）。
  | 'qwen-image'
  /** 本地图片放大（§4.2）：Kandinsky ImageSR 2.0（一步 DiT 与 FLUX VAE 同在一个 `upscale` 组件里）。 */
  | 'kandinsky-image-sr'
  /**
   * 添加的 audio.cpp 模型（`tts` 或 `music` 组件，架构设计 §6.3「添加 audio.cpp 模型」）：任意一个 audio.cpp 模型族的 GGUF，族名在
   * 模型包的合成或音乐特性里。由 audio.cpp 引擎执行，不交给 Model Worker。
   */
  | 'audio-cpp-gguf'
  /** 本地音乐生成（§4.4）：YuE2 的 GGUF 权重（主模型、VAE 与分词表同在一个 `music` 组件里），由 audio.cpp 引擎执行，不交给 Model Worker。 */
  | 'yue2'
  | 'ace_music'
  /** 本地音乐生成（§2.5.9）：GroovaMusic（自回归主模型、流匹配头、VAE 与分词表同在一个 `music` 组件里），由 Model Worker 执行。 */
  | 'groova-music'
  /**
   * YuE2 的纯音乐 AR 适配器（`instrumental` 组件，§4.4）：LoRA 的 safetensors，引擎加载会话时并进主模型的 AR 权重，让模型写器乐
   * 而不补唱人声。只在 `instrumental` 方式交给引擎。
   */
  | 'yue2-instrumental-lora'
  /**
   * 本地文本嵌入（`embedding` 组件，§4.5）：EmbeddingGemma 2 的 LiteRT-LM 包（单个 `.litertlm`）。文字搜索（text 270M）与多模态搜索
   * （740M）两个模型包同一个 family；这一阶段只用文本编码器。
   */
  | 'embeddinggemma2-litert'
  /** LiteRT-LM 的 C 动态库（`litertlm-runtime` 组件，§4.5）：GitHub 发布页的预编译包，Model Worker 运行期打开它。 */
  | 'litertlm-runtime'
  /** eSpeak NG 的动态库与发音数据（`espeak-ng` 组件，§4.1）：GitHub 发布页的预编译包，audio.cpp 引擎运行期打开它，不交给 Model Worker。 */
  | 'espeak-ng';
/**
 * `asr` / `vad` / `aligner` / `speaker` / `segmentation` / `tokenizer` 是识别的组件；`tts` 是语音合成的组件（§4.1，audio.cpp 的 GGUF，
 * 不交给 Model Worker）；`separator` 是人声与伴奏分离的组件，`image` 是文生图的组件，`upscale` 是图片放大的组件（§4.2）：三者都不与别的组件同在一个模型包里。
 */
export type BundleComponent =
  | 'asr'
  | 'vad'
  | 'aligner'
  | 'speaker'
  | 'segmentation'
  | 'tokenizer'
  | 'tts'
  | 'separator'
  | 'image'
  /** 图片放大的组件（§4.2）：不与别的组件同在一个模型包里。 */
  | 'upscale'
  /**
   * 音乐生成的组件：audio.cpp 的模型包由引擎直接读它的目录，不交给 Model Worker（§4.4），同一个模型包里只可能另有 `instrumental`；
   * MLX 的（GroovaMusic）交给 Model Worker（§2.5.9），不与别的组件同在一个模型包里。
   */
  | 'music'
  /** 音乐模型包的纯音乐适配器（§4.4，可选）：与 `music` 同在一个模型包里，`instrumental` 方式时引擎加载它。 */
  | 'instrumental'
  /** 文本嵌入的模型（§4.5）：不与识别、合成等组件同在一个模型包里；必须带上 `litertlm-runtime`。 */
  | 'embedding'
  /**
   * 文本嵌入模型包的 LiteRT-LM C 库（§4.5）：平台专属的共享组件，来自 GitHub 发布页，装在 Runtime Home 的
   * `tools/litertlm-runtime/<版本>/`，交给 Model Worker（Worker 运行期 `dlopen`）。
   */
  | 'litertlm-runtime'
  /**
   * 语音合成模型包的 eSpeak NG（§4.1）：把文字转成音素的动态库与发音数据，平台专属的共享组件，来自 GitHub 发布页，装在 Runtime Home 的
   * `tools/espeak-ng/<版本>/`。只与 `tts` 同在一个模型包里，不交给 Model Worker：合成时由 audio.cpp 引擎打开它（`local-speech-provider.ts`）。
   */
  | 'espeak-ng';

export interface ModelFiles {
  family: ModelFamily;
  revision: string;
  /** 绝对路径。 */
  dir: string;
  /** 相对 `dir`。 */
  files: Array<{ path: string; sha256: string; byteLength: number }>;
}

export interface ModelBundle {
  bundleId: string;
  backend: ModelBackend;
  device: string;
  components: Partial<Record<BundleComponent, ModelFiles>>;
  threads: number;
  memoryBudgetBytes: number | null;
  /** 后端可写的缓存目录（绝对路径；LiteRT-LM 的编译缓存）。没给时 Worker 用系统临时目录。 */
  cacheDir?: string;
  /** 嵌入模型包打开图像编码器（§4.5）；`tokensPerImage` 缺省用模型的默认值。没给时只加载文字编码器。 */
  vision?: { tokensPerImage?: number };
}

// ---- §2 方法 ----

export interface WorkerHello {
  workerVersion: string;
  contractVersion: number;
  pid: number;
  backends: Array<{ id: ModelBackend; available: boolean; reason?: string; devices: string[] }>;
  /** `listen`：识别的模型包上能听一小段正在说的话（`listen.run`，§2.5.8）；旧的 Worker 没有。它不是模型包的能力，`ModelCapability` 里没有。 */
  capabilities: Array<ModelCapability | 'listen'>;
  /**
   * 这个 Worker 能加载的识别主模型 family（`components.asr.family`）。有一个时 `capabilities` 才含 `transcribe`；
   * 识别的模型包只交给列出了它的 family 的 Worker（§2.1）。
   */
  transcribeFamilies: ModelFamily[];
  /**
   * 这个 Worker 能加载的分离模型 family（`components.separator.family`）。有一个时 `capabilities` 才含 `separate`；
   * 分离的模型包只交给列出了它的 family 的 Worker（§2.1）。
   */
  separateFamilies: ModelFamily[];
  /**
   * 这个 Worker 能加载的文生图 family（`components.image.family`）。有一个时 `capabilities` 才含 `image`；
   * 文生图的模型包只交给列出了它的 family 的 Worker（§2.1）。
   */
  imageFamilies: ModelFamily[];
  /**
   * 这个 Worker 能加载的放大 family（`components.upscale.family`）。有一个时 `capabilities` 才含 `upscale`；
   * 放大的模型包只交给列出了它的 family 的 Worker（§2.1）。旧的 Worker 没有这个字段，当作空。
   */
  upscaleFamilies?: ModelFamily[];
  /**
   * 这个 Worker 能加载的音乐 family（`components.music.family`）。有一个时 `capabilities` 才含 `music`；经 Model Worker 的音乐模型包
   * 只交给列出了它的 family 的 Worker（§2.1）。旧的 Worker 没有这个字段，当作空。
   */
  musicFamilies?: ModelFamily[];
  /**
   * 带上 `job.run` 的 `checkpoint` 时会读写转写检查点的能力（§2.1、§2.5.1）。缺省即不支持（旧的 Worker 没有这个字段，
   * 也不认 `checkpoint`）。
   */
  checkpoints?: ModelCapability[];
  /**
   * 文本嵌入（`embed.run`，§2.5.6）：这个构建编进了 LiteRT-LM 后端时才有，同时 `capabilities` 含 `embed`。缺省即不支持
   * （旧的 Worker 没有这个字段）。
   */
  embeddingCapabilities?: EmbeddingCapabilities;
}

export interface EmbeddingCapabilities {
  /** 能加载的 `components.embedding.family`。 */
  families: ModelFamily[];
  /** 引擎接受的 `outputSize`。 */
  outputSizes: number[];
  /** 一次 `embed.run` 至多几条文本。 */
  maxBatch: number;
  /** 引擎的最大输入长度（token）；超过时报 `INPUT_TOO_LONG`。 */
  maxInputTokens: number;
  /** `embed.run` 接受的输入：`['text', 'image']`。旧的 Worker 没有这个字段，只接文字。 */
  inputs?: ('text' | 'image')[];
  /** 一次 `embed.run` 至多几张图。 */
  maxImageBatch?: number;
}

export interface ModelLoadResult {
  loaded: true;
  residentBytes: number | null;
  warmupMs: number;
}

export interface WorkerStatus {
  state: 'empty' | 'loading' | 'ready' | 'busy' | 'unloading';
  bundleId: string | null;
  job: { jobId: string; phase: string; startedAt: string } | null;
  memory: { active: number; cache: number; peak: number } | null;
}

export type LanguageOption = { mode: 'assert'; tag: string } | { mode: 'prefer'; tag: string | null };

export interface TranscribeOptions {
  language: LanguageOption;
  diarize: boolean;
  hint?: string;
  /**
   * 写法，缺省 `verbatim`（照说的写，口癖与说错重来都留着）；`clean` 去掉口癖与说错重来，只有学过这种写法的模型（`haas`）
   * 收，别的返回 `MODEL_UNSUPPORTED`（`reason: 'unsupported-style'`）。
   */
  style?: 'verbatim' | 'clean';
  timescale: number;
}

export interface TickRange {
  start: number;
  end: number;
  timescale: number;
}

export interface JobInput {
  file: string;
  contentHash: string;
  track: number;
  range?: TickRange;
}

export interface TranscribeRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'transcribe';
  input: JobInput;
  options: TranscribeOptions;
  staging: string;
  outputContract: typeof ASR_RESULT_SCHEMA;
  /**
   * 转写检查点文件的绝对路径（§2.5.1、§5）：本机识别读回其中有效的工作接着做，做完一份追加一条。只发给 `checkpoints`
   * 含 `transcribe` 的 Worker；省略时不用检查点。
   */
  checkpoint?: string;
}

/** 合成结果在 staging 里的文件名（audio.cpp 服务的输出，`LocalSpeechProvider`）。 */
export const SPEECH_OUTPUT_FILE = 'speech.wav';

/** 分离的输出合同：staging 里人声与背景两个 16-bit PCM 立体声 WAV，采样率是请求的 `sampleRate`，长度与输入相同。 */
export const STEMS_WAV_CONTRACT = 'baocut.stems-wav/v1';
/** 分离结果在 staging 里的文件名。 */
export const STEM_OUTPUT_FILES = { vocals: 'vocals.wav', background: 'background.wav', drums: 'drums.wav', bass: 'bass.wav', other: 'other.wav' } as const;

/** `job.run`（capability `separate`）的参数（§2.5.4）：整段输入，不接受 `range`。 */
export interface SeparateRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'separate';
  input: Omit<JobInput, 'range'>;
  /**
   * `sampleRate`：输出的采样率（8000–192000）；null 为模型的工作采样率（HTDemucs 与 Stem Fission 为 44100）。Runtime 传输入音轨的采样率。
   * `allStems`：另写 `drums.wav`、`bass.wav`、`other.wav`（分轨用）；翻译配音不给。
   */
  options: { sampleRate: number | null; allStems?: boolean };
  staging: string;
  outputContract: typeof STEMS_WAV_CONTRACT;
}

/** 文生图的输出合同：staging 里的一张 8 位 RGBA PNG。 */
export const IMAGE_PNG_CONTRACT = 'baocut.image-png/v1';
/** 文生图结果在 staging 里的文件名。 */
export const IMAGE_OUTPUT_FILE = 'image.png';

/** 音乐生成的输出合同（§2.5.9、§4.4）：staging 里一个 WAV（模型的采样率、单声道或立体声、16 位或 32 位浮点）。 */
export const MUSIC_WAV_CONTRACT = 'baocut.music-wav/v1';
/** 音乐生成结果在 staging 里的文件名。 */
export const MUSIC_OUTPUT_FILE = 'music.wav';

/** `job.run`（capability `image`）的冻结参数（§2.5.3）。宽高是像素；`seed` 必给（Runtime 在提交时冻结），同一 seed 同一张图。 */
export interface ImageRunOptions {
  prompt: string;
  width: number;
  height: number;
  /** 去噪步数；null 为模型的默认步数。 */
  steps: number | null;
  seed: number;
  /** 输入图（绝对路径，PNG / JPEG / WebP）；不给即文生图。 */
  images?: { file: string }[];
  /** 有 `images` 时必给：`ref` 是指令改图（第一张是要改的图），`img2img` 是以图为底重画（一张）。 */
  imageMode?: 'ref' | 'img2img';
  /** 0..1，只在 `img2img` 时给且必给。 */
  strength?: number;
}

export interface ImageRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'image';
  options: ImageRunOptions;
  staging: string;
  outputContract: typeof IMAGE_PNG_CONTRACT;
}

/** 放大结果在 staging 里的文件名（合同同文生图的 `IMAGE_PNG_CONTRACT`）。 */
export const UPSCALE_OUTPUT_FILE = 'upscaled.png';

/**
 * `job.run`（capability `upscale`）的参数（§2.5.7）：一张输入图按 `factor` 放大（1 是原尺寸增强）。倍数与 `creativity`（「创意」档）
 * 由模型定（Kandinsky ImageSR：倍数 1、2、4，档位 0–8），Runtime 在提交时按模型包的描述检查过。
 */
export interface UpscaleRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'upscale';
  options: { image: { file: string }; factor: number; creativity: number };
  staging: string;
  outputContract: typeof IMAGE_PNG_CONTRACT;
}

/** `job.run`（`upscale`）的结果：`output` 是 staging 里的 `upscaled.png`，取消时为 null。 */
export interface UpscaleRunResult {
  outcome: 'completed' | 'cancelled';
  output: JobOutput | null;
  image: { width: number; height: number; format: 'png' } | null;
  stats: { tiles: number; upscaleMs: number; encodeMs: number };
}

/**
 * `job.run`（capability `music`）的参数（§2.5.9）：按风格与歌词写一首歌。长短由模型决定，`maxDurationSec` 只是上限；`steps` 为 null 时
 * 用模型的默认步数；`seed` 必给（Runtime 在提交时冻结）。
 */
export interface MusicRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'music';
  options: { style: string; lyrics: string; maxDurationSec: number; planning: 'off' | 'full'; steps: number | null; seed: number };
  staging: string;
  outputContract: typeof MUSIC_WAV_CONTRACT;
}

/** `job.run`（`music`）的结果：`output` 是 staging 里的 `music.wav`，取消时为 null。`truncated` 是到了上限还没写完。 */
export interface MusicRunResult {
  outcome: 'completed' | 'cancelled';
  output: JobOutput | null;
  audio: { sampleRate: number; channels: number; durationSec: number; truncated: boolean } | null;
  stats: { scoreTokens: number; planningMs: number; generationMs: number; encodeMs: number };
}

/** 已有转写的说话人区分的输出合同：staging 里的 `speakers.json`（§2.5.5）。 */
export const SPEAKERS_CONTRACT = 'baocut.speakers/v1';
/** 说话人区分结果在 staging 里的文件名。 */
export const SPEAKERS_OUTPUT_FILE = 'speakers.json';

/**
 * `job.run`（capability `diarize`）的参数（§2.5.5）：加载的是「说话人区分」模型包本身（只有 `segmentation` 与 `speaker`）。
 * `words` 是转写的词在素材时间上的起止（`timescale` 下的刻度），按转写里的次序。
 */
export interface DiarizeRunParams {
  jobId: string;
  runGeneration: number;
  capability: 'diarize';
  input: JobInput;
  options: { timescale: number; words: Array<[number, number]> };
  staging: string;
  outputContract: typeof SPEAKERS_CONTRACT;
}

/** `job.run`（`diarize`）的结果：`output` 是 staging 里的 `speakers.json`，取消时为 null。 */
export interface DiarizeRunResult {
  outcome: 'completed' | 'cancelled';
  output: JobOutput | null;
  speakers: number;
  stats: { decodeMs: number; diarizeMs: number };
}

/** `speakers.json`（`baocut.speakers/v1`）。 */
export interface SpeakersFile {
  schema: typeof SPEAKERS_CONTRACT;
  clock: 'source-asset';
  timescale: number;
  speakers: Array<{ id: string; words: number; seconds: number }>;
  ranges: Array<{ start: number; end: number; speaker: string }>;
  /** 与参数的 `words` 一一对应：投影到的说话人，拿不到证据的词为 null。 */
  words: Array<string | null>;
  provenance: Record<string, unknown>;
}

export type JobRunParams = TranscribeRunParams | SeparateRunParams | ImageRunParams | UpscaleRunParams | MusicRunParams | DiarizeRunParams;

export interface JobOutput {
  path: string;
  sha256: string;
  byteLength: number;
}

/**
 * 识别与对齐各阶段的耗时（§2.5.1）：`diarizeMs` 是说话人区分（含按需加载说话人模型），不计入 `asrMs`；没有它的旧 Worker
 * 把说话人区分算在 `asrMs` 里。
 */
export interface TranscribeRunStats {
  decodeMs: number;
  vadMs: number;
  asrMs: number;
  diarizeMs?: number;
  alignMs: number;
  speechSeconds: number;
}

export interface JobRunResult {
  outcome: 'completed' | 'cancelled';
  output: JobOutput | null;
  segmentsFile: string | null;
  stats: TranscribeRunStats;
}

/** `job.run`（`separate`）的结果：`stems` 是 staging 里的 `vocals.wav` 与 `background.wav`（背景是鼓、贝斯与其他之和），取消时为 null。 */
export interface SeparateRunResult {
  outcome: 'completed' | 'cancelled';
  stems: { vocals: JobOutput; background: JobOutput; drums?: JobOutput; bass?: JobOutput; other?: JobOutput } | null;
  audio: { sampleRate: number; channels: number; durationSec: number } | null;
  stats: { decodeMs: number; separationMs: number; encodeMs: number };
}

/** `job.run`（`image`）的结果：`output` 是 staging 里的 `image.png`。 */
export interface ImageRunResult {
  outcome: 'completed' | 'cancelled';
  output: JobOutput | null;
  image: { width: number; height: number; format: 'png'; seed: number; steps: number } | null;
  stats: { generationMs: number; encodeMs: number };
}

// ---- §3 事件 ----

/** 识别的阶段。 */
export type TranscribeJobPhase = 'decoding' | 'vad' | 'transcribing' | 'aligning' | 'diarizing' | 'finalizing';
/** 分离的阶段：`decoding` → `separating`（进度单位 `steps` = 窗口 × 子模型）→ `encoding`。 */
export type SeparateJobPhase = 'decoding' | 'separating' | 'encoding';
/** 文生图的阶段：`encoding-prompt` → `denoising`（按步报进度，开始时 `0/n`）→ `decoding`。 */
export type ImageJobPhase = 'encoding-prompt' | 'denoising' | 'decoding';
export const IMAGE_JOB_PHASES: readonly ImageJobPhase[] = ['encoding-prompt', 'denoising', 'decoding'];
/** 放大的阶段：`upscaling`（按块报进度，单位 `tiles`，开始时 `0/n`）→ `encoding`。 */
export type UpscaleJobPhase = 'upscaling' | 'encoding';
/** 音乐的阶段：`planning`（只有 `planning: 'full'`，进度单位 `tokens`）→ `generating`（已经写出的秒数，单位 `seconds`，总数未知）→ `encoding`。 */
export type MusicJobPhase = 'planning' | 'generating' | 'encoding';
export type WorkerJobPhase = TranscribeJobPhase | SeparateJobPhase | ImageJobPhase | UpscaleJobPhase | MusicJobPhase;

export type WorkerEventParams =
  | { event: 'model.phase'; params: { phase: 'loading-weights' | 'compiling' | 'warming-up'; detail?: string } }
  | { event: 'job.phase'; params: { jobId: string; phase: WorkerJobPhase } }
  | {
      event: 'job.progress';
      params: { jobId: string; phase: WorkerJobPhase; done: number; total: number | null; unit: 'seconds' | 'segments' | 'steps' | 'tiles' | 'tokens' };
    }
  | { event: 'job.segment'; params: { jobId: string; segment: Segment } }
  | { event: 'job.warning'; params: { jobId: string; warning: AsrWarning } }
  | { event: 'job.language'; params: { jobId: string; tag: string; confidence: number | null } };

// ---- §6 输出合同 ----

export type AsrOutcome = 'transcribed' | 'no-audio-track' | 'no-speech';
export type TimingQuality = 'aligned' | 'provider' | 'estimated' | 'missing';
export const TIMING_QUALITIES: readonly TimingQuality[] = ['aligned', 'provider', 'estimated', 'missing'];

/** `hint-ignored`：模型没有识别提示的通道（MOSS），`hint` 没有交给模型；`segment-incomplete`：模型有一段没写完整，之后可能缺字。 */
export type AsrWarningCode =
  | 'alignment-failed'
  | 'timing-adjusted'
  | 'backend-degraded'
  | 'diarization-unavailable'
  | 'segment-degenerate'
  | 'range-clamped'
  | 'hint-ignored'
  | 'segment-incomplete';
export const ASR_WARNING_CODES: readonly AsrWarningCode[] = [
  'alignment-failed',
  'timing-adjusted',
  'backend-degraded',
  'diarization-unavailable',
  'segment-degenerate',
  'range-clamped',
  'hint-ignored',
  'segment-incomplete',
];

export interface AsrWarning {
  code: AsrWarningCode;
  segmentId?: string;
  detail?: string;
}

export interface Word {
  start: number;
  end: number;
  text: string;
  confidence: number | null;
  timingQuality: TimingQuality;
  /** 说话人区分（Pyannote，§6.6）投影到这个词的说话人，在 `speakers` 里；没有区分或拿不到证据时没有这一项。 */
  speakerId?: string;
}

export interface Segment {
  id: string;
  start: number;
  end: number;
  text: string;
  speakerId: string | null;
  words: Word[];
}

export interface ModelRef {
  family: string;
  revision: string;
}

export interface AsrProvenance {
  provider: string;
  bundleId: string | null;
  models: Partial<Record<BundleComponent, ModelRef>>;
  backend: string;
  device: string;
  workerVersion: string;
  inputHash: string;
  runGeneration: number;
  /**
   * 费用状态（架构设计 §6.4）：只有在线 Provider 给出。`reported` 时 `usage` 是供应商原样报告的用量对象，
   * 没有可信的报告时为 `unknown`；不换算成金额。
   */
  cost?: AsrCost;
}

export interface AsrCost {
  status: 'unknown' | 'reported';
  usage?: unknown;
}

export interface AsrResult {
  schema: typeof ASR_RESULT_SCHEMA;
  outcome: AsrOutcome;
  timescale: number;
  clock: 'source-asset';
  duration: number;
  language: { tag: string | null; source: 'asserted' | 'detected' | 'unknown'; confidence: number | null };
  segments: Segment[];
  speakers: Array<{ id: string; label: string | null }>;
  coverage: Array<{ start: number; end: number }>;
  warnings: AsrWarning[];
  provenance: AsrProvenance;
}

/** `segments.jsonl` 的首行（§5）。 */
export interface SegmentsHeader {
  header: true;
  jobId: string;
  contentHash: string;
  bundleId: string;
  workerVersion: string;
  timescale: number;
}

// ---- §2.5.6 文本嵌入 ----

/** 一次 `embed.run` 至多这么多条文本（Worker 的上限；Runtime 按它分批）。 */
export const EMBED_MAX_BATCH = 16;
/** 一次 `embed.run` 至多这么多张图。 */
export const EMBED_MAX_IMAGE_BATCH = 4;

/**
 * `embed.run` 的参数。文本已经加好任务前缀（`formatEmbeddingInput`），Worker 不改写；引擎按 `outputSize` 输出、开着归一化，
 * 超长报错不截断。一批在推理线程上一次算完，中途不响应取消：`worker.status` 的 `job.jobId` 是 `requestId`，`job.cancel` 照常确认，
 * 结果照常返回，由 Runtime 丢弃。
 */
export interface EmbedRunParams {
  requestId: string;
  /** 与 `images` 二选一。 */
  texts?: string[];
  /** JPEG / PNG 文件的绝对路径（Runtime 已校验在允许的根目录内），不加前缀；要求 `model.load` 带了 `vision`。与 `texts` 二选一。 */
  images?: string[];
  outputSize: number;
  insertSpecialTokens: boolean;
}

/**
 * `embed.run` 的结果：每条文本一个向量，little-endian `float32` 的标准 base64，次序同 `texts`。C API 不报每条的 token 数，
 * 所以没有 `inputLengths`。
 */
export interface EmbedRunResult {
  vectors: string[];
  dims: number;
  device: string;
  elapsedMs: number;
}

// ---- §2.5.8 听一小段 ----

/** 一次 `listen.run` 至多这么多秒。 */
export const LISTEN_MAX_SECONDS = 10;

/**
 * `listen.run` 的参数：识别的模型包上听几秒正在说的话（录制提词器的「跟随语音」）。没有提示（`hint`）可给：把要念的稿子当提示时，
 * 模型会接着背出还没念的后文。中途不响应取消，由 Runtime 丢弃结果。
 */
export interface ListenRunParams {
  requestId: string;
  /** 16 kHz 单声道、little-endian `int16` 的标准 base64，至多 `LISTEN_MAX_SECONDS` 秒。 */
  pcm: string;
  /** 断言的语言（BCP 47）；不给时由模型判断。 */
  language?: string;
  /** 这段声音里从第几毫秒起是上次没听过的：之后没有人声时不识别。缺省 0。 */
  freshFromMs?: number;
}

export interface ListenRunResult {
  /** 有没有新的人声；没有时没有识别，`text` 为空。 */
  speech: boolean;
  text: string;
  elapsedMs: number;
}

// ---- §7 错误 ----

/** `embed.run` 的一条文本超过模型的最大输入长度：`details.index` 指出哪一条。不可重试。 */
export const INPUT_TOO_LONG = 'INPUT_TOO_LONG';
/** Worker 组装好的结果没过写出前的自检：`details.problems` 是问题清单。不可重试，不计崩溃（同 Runtime 校验不过）。 */
export const OUTPUT_INVALID = 'OUTPUT_INVALID';

/** `model.load` 只会返回这三种失败。 */
export const LOAD_FAILURE_CODES = ['MODEL_NOT_INSTALLED', 'MODEL_UNSUPPORTED', 'MODEL_RESOURCE'] as const;
/** 推理途中可重试的失败：与进程崩溃一样计入崩溃次数（架构设计 §6.5）。 */
export const CRASH_CODES = ['WORKER_PANIC', 'INFERENCE_FAILED', 'DECODE_FAILED'] as const;
/** 输出写不进 staging（磁盘满、权限）：可重试，但与模型无关，不计崩溃次数。 */
export const OUTPUT_WRITE_FAILED = 'OUTPUT_WRITE_FAILED';
