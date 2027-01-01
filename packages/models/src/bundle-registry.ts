import type {
  ImageSizeTier,
  ModelBackend,
  ModelCapability,
  ModelLicense,
  MusicMode,
  MusicPlanning,
  SpeechKnobRange,
  SpeechReadings,
  SpeechVoiceDescription,
  TranscriptStyle,
  VoiceMode,
} from '@baocut/protocol';
import { ModelsBundleRegistry as M } from '@baocut/protocol/messages/models/bundle-registry.ts';
import { EMBEDDING_BUNDLES } from './embedding-bundles.ts';
import { IMAGE_BUNDLES } from './image-bundles.ts';
import { MUSIC_BUNDLES } from './music-bundles.ts';
import { SPEECH_BUNDLES } from './speech-bundles.ts';
import { AUDIO_CPP_TRANSCRIBE_BUNDLES } from './transcribe-audio-cpp-bundles.ts';
import { UPSCALE_BUNDLES } from './upscale-bundles.ts';
import type { ModelText } from './model-text.ts';
import type { BundleComponent, ModelFamily } from './worker-contract.ts';

/**
 * 模型包登记（架构设计 §6.3、§6.5）。P0 写死在这里；下载器与多 backend 选择（P1）接上之后改为从目录读取。
 *
 * 每个组件指向模型目录里的一个上游仓库：`<models-root>/<owner>/<repo>/`，`revision` 固定为上游的提交。
 */

export interface BundleComponentSource {
  family: ModelFamily;
  /** `<owner>/<repo>` */
  repo: string;
  revision: string;
  /**
   * 可选的组件：安装与修复照样下载它，但缺它时模型包仍算装好（不是 `incomplete`），交给 Worker 时略去。
   * 用于几个模型包共用、后来才加进来的组件（对齐器、说话人模型），已装好的模型包不因此变得不完整。
   */
  optional?: true;
  /** 与主模型许可不同的组件自己的许可（对齐器、说话人模型）。 */
  license?: ModelLicense;
  /**
   * 组件在仓库里的子目录（`/` 分隔，不带首尾斜杠）。安装、校验与装没装好照旧按整个仓库算；交给 Worker 时组件的目录是
   * 这个子目录，只带其下的文件，路径相对它（`argmaxinc/whisperkit-coreml` 一个仓库放着多个 Whisper 变体）。
   */
  subdir?: string;
  /**
   * 权重主体的存储位宽：MLX 仿射量化的 4 / 8，bf16 的 16，f32 的 32。量化包里常有不量化的部分（音频塔、范数，以 bf16 / f16
   * 存），所以只在不知道 `parameters` 时用来估计 candle 的常驻量（`candleResidentBytes`）。
   */
  weightBits?: 4 | 8 | 16 | 32;
  /**
   * 反量化之后的参数个数（按 safetensors 头里各张量的形状数出来，量化张量按位宽展开，不计 `scales` / `biases`）。candle 后端
   * 加载时把权重都换成计算精度，常驻量约为参数个数 × 每个参数的字节数（CPU 的 f32 是 4，CUDA 的半精度是 2）。
   */
  parameters?: number;
  /**
   * 来自 GitHub 发布页、而不是模型仓库的组件（audio.cpp 引擎，架构设计 §6.3）。它是平台专属的：模型目录按 Runtime 所在主机的
   * 平台键（`<process.platform>-<process.arch>`）取一个压缩包，下载、核对、解开到 `<toolsDir>/<name>/<version>/`，不在模型目录里。
   * `repo` 与 `revision` 仍要填（合成的 `<owner>/<repo>` 与上游标签），持有者、共用与安装记录照旧按 `repo@revision` 算。
   */
  release?: ComponentRelease;
  /**
   * 原地引用的本机文件（添加 audio.cpp 模型时选的这台电脑上的 GGUF，架构设计 §6.3）：不下载、不复制，直接读这个文件。存在且大小与
   * 添加时一致就算装好；组件的目录是文件所在的文件夹。不计进模型目录占用，不随模型目录移动，删除时只从列表移除、不动文件。
   * `repo` 照样填一个合成的名字（持有者与安装记录按它算），`revision` 是 `local`。
   */
  local?: { path: string; size: number };
}

/** GitHub 发布页上一个平台的压缩包（`BundleComponentSource.release`）。 */
export interface ComponentReleaseAsset {
  fileName: string;
  size: number;
  sha256: string;
  /**
   * 压缩包的格式与解开时略过的文件（包根目录里同包的其他工具）。只解开包根目录里的普通文件；给了 `root` 时把包里的这个目录
   * 当作根目录（LiteRT-LM 的动态库在 xcframework 的子目录里）；`trees` 里的子目录整棵解开（eSpeak NG 的 `espeak-ng-data/`）。
   */
  archive: { format: 'tar.gz' | 'zip'; skip: readonly string[]; root?: string; trees?: readonly string[] };
  /** 解开之后必须有的可执行文件（相对组件目录）；动态库组件（LiteRT-LM、eSpeak NG）是那个动态库。 */
  executable: string;
}

/** 发布页组件的登记：固定版本，各平台一个压缩包。 */
export interface ComponentRelease {
  /** 组件目录与镜像路径里的名字：`<toolsDir>/<name>/<version>/`、`<镜像>/<name>/<version>/<文件名>`。 */
  name: string;
  version: string;
  /** 官方下载地址的模板：`{version}`、`{file}` 换成版本与文件名。 */
  urlTemplate: string;
  /** 平台键（`darwin-arm64`、`darwin-x64`、`linux-x64`、`win32-x64`……）→ 压缩包；没有的平台（也不在 `bundled` 里）不支持。 */
  assets: Readonly<Partial<Record<string, ComponentReleaseAsset>>>;
  /**
   * 随应用分发的平台：上游没有这个平台的压缩包，由 BaoCut 自己构建、打包时解开到 `<resources>/bin/<name>/`（LiteRT-LM 的 Windows x64
   * C 库）。平台键 → 打包用的压缩包（大小与 sha256 钉住那一次构建）。这些平台不下载、删除模型包时也不动它：组件目录是应用里的
   * 那个，装没装好照旧按打包时写的 `.bcut-manifest.json` 判断；应用里没有（开发时没放进去）时模型包不支持。
   */
  bundled?: Readonly<Partial<Record<string, ComponentReleaseAsset>>>;
  /**
   * 交给 Model Worker 的动态库（LiteRT-LM 的 C 库），不是 Runtime 直接执行的程序：安装后不执行，交给 Worker 时与模型仓库的组件
   * 一样带上文件清单。audio.cpp 引擎随应用内置（`audio-cpp-engine.ts`），不是发布页组件。
   */
  workerLibrary?: true;
  /** 没装好与这个平台没有包时给人看的原因；不给时用 LiteRT-LM C 库的那一组（`messages/models/embedding.ts`）。 */
  messages?: { notInstalled(version: string): ModelText; noBuild(platform: string): ModelText };
}

export interface BundleDefinition {
  bundleId: string;
  capability: ModelCapability;
  backend: ModelBackend;
  device: string;
  components: Partial<Record<BundleComponent, BundleComponentSource>>;
  /** 给人看的名字（必填）：同一个模型换后端（MLX / candle、Core ML / GGML）名字不变（架构设计 §6.5）。 */
  label: string;
  /** 权重的许可（下载前给人看）。 */
  license?: ModelLicense;
  /** `synthesize` 模型包的特性：`local` Provider 据此描述 `synthesizeSpeech` 模型、在提交时检查请求。 */
  speech?: SpeechBundleProfile;
  /** `image` 模型包的特性：`local` Provider 据此描述 `generateImage` 模型、资源调度据此计 Model Worker 的峰值。 */
  image?: ImageBundleProfile;
  /** `upscale` 模型包的特性：「图片超分」流程据此检查请求、资源调度据此计 Model Worker 的峰值。 */
  upscale?: UpscaleBundleProfile;
  /** `music` 模型包的特性：`local` Provider 据此描述 `generateMusic` 模型、在提交时检查请求、资源调度据此计引擎进程的峰值。 */
  music?: MusicBundleProfile;
  /**
   * audio.cpp 的分离模型包（`capability: 'separate'`、`backend: 'audio-cpp'`，添加的 HTDemucs 与 Mel-Band RoFormer）怎么跑：
   * 不经 Model Worker，每次分离起一个引擎进程（架构设计 §6.3）。内置的 HTDemucs-FT 与 Stem Fission 走 Model Worker，没有这一项。
   */
  separation?: SeparationBundleProfile;
  /**
   * 由 Model Worker 执行的分离模型包实测的峰值（字节）：登记了就按它估计 Worker 的内存，没有时按权重文件的两倍算（HTDemucs-FT）。
   */
  workerPeakBytes?: number;
  /**
   * audio.cpp 的识别模型包（`capability: 'transcribe'`、`backend: 'audio-cpp'`：Cohere Transcribe 2、TinyASR、SenseVoice Small）
   * 怎么跑：不经 Model Worker，
   * 每次转写起一个引擎进程（`LocalAudioCppTranscriber`）。别的识别模型包走 Model Worker，没有这一项。
   */
  transcription?: TranscriptionBundleProfile;
  /** `embed` 模型包的特性：本机 embedding Provider 据此定向量配置与身份（EmbeddingGemma 2 检索集成方案 v0.1 §4.2、§5）。 */
  embedding?: EmbeddingBundleProfile;
  /**
   * 识别模型包用哪个「说话人区分」模型包（`capability: 'diarize'`，架构设计 §6.6）：它装好了，交给 Worker 的模型包带上它的组件
   * （`segmentation` 与 `speaker`），转写要说话人时识别完成后区分。没装时不带，要说话人只报 `diarization-unavailable`。
   */
  diarization?: string;
  /**
   * 识别模型包能写的写法（Model Worker 协议规范 §2.5.1 的 `style`）；不给时只有 `verbatim`。Haas-ja v1.5 学过 `clean`
   * （模型的 `intended` 写法）。
   */
  transcriptStyles?: TranscriptStyle[];
}

/**
 * audio.cpp 分离模型包的跑法（`BundleDefinition.separation`）：引擎读 44.1 kHz 的 WAV（不重采样，别的采样率直接报错），每一轨写一个
 * 32 位浮点 WAV（`<轨名>.wav`）；`vocals` 与 `background` 列出哪几轨相加成人声与背景（HTDemucs 的背景是鼓、贝斯与其他之和）。
 */
export interface SeparationBundleProfile {
  /** audio.cpp 的模型族（`--family`）。 */
  family: string;
  /** 交给引擎的 GGUF（`--model`），相对 `separator` 组件的目录。 */
  file: string;
  vocals: readonly string[];
  background: readonly string[];
  /**
   * 引擎进程的峰值内存（字节，按十分钟的输入实测后取整留余量）：资源调度按它计这一次分离（没有常驻进程，不占 holder）。
   * 引擎把整段音频与每一轨都放在内存里，输入更长时还会再涨。
   */
  peakBytes: number;
}

/**
 * audio.cpp 识别模型包的跑法（`BundleDefinition.transcription`）：引擎读 16 kHz 单声道 WAV，自己切段识别，词时间写进
 * `--words-out`、全文写进 `--text-out`（Model Worker 协议规范 §4.4「本地转写」）。模型之间的差别都在这里，转写器只照着做。
 */
export interface TranscriptionBundleProfile {
  /** audio.cpp 的模型族（`--family`）。 */
  family: string;
  /** 交给引擎的 GGUF（`--model`），相对 `asr` 组件的目录。 */
  file: string;
  /** 引擎进程的峰值内存（字节，实测后取整留余量）：资源调度按它计这一次转写（没有常驻进程）。 */
  peakBytes: number;
  /** 这个包认的语言（BCP 47 主语言子标签）；不给时按 `asr` 的模型族（`transcribeLanguages`）。 */
  languages?: readonly string[];
  /**
   * 引擎不会自己认语言，`--language` 非给不可（TinyASR）。只认一种语言的包直接用那一种；认几种的要请求给出，没给时提交就拒绝
   * （`TranscribeModelInfo.languageRequired`），不替用户猜：给错语言时引擎写出空的或另一种语言的文字。
   */
  languageRequired?: true;
  /** 每次识别另带的 `--request-option <键>=<值>`。 */
  requestOptions?: Readonly<Record<string, string>>;
  /**
   * 识别前先用随应用分发的语音活动检测模型（`VOICE_ACTIVITY_MODEL`）找出说话的区间，没有就不识别；识别时把模型的路径经这个会话选项
   * （`--session-option <键>=<路径>`）交给引擎，它按说话的区间切段。
   */
  vad?: { sessionOption: string };
  /** 正文每一段前面带 `<|zh|><|NEUTRAL|><|Speech|><|withitn|>` 这样的标签，从中取语言（SenseVoice，`parseTaggedTranscript`）。 */
  tagged?: true;
  /** 词时间有的只标出字开头的几十毫秒，词尾要补（`extendShortWords`）。 */
  shortWords?: true;
  /**
   * 模型包检查（`models.test`）怎么用那段英文样本：`language` 是交给模型的语言，`expected` 是要认出的文字；null 时模型不认英语，只看
   * 引擎能不能载入、跑完并写出合格的结果。不给时按样本自己登记的（`TRANSCRIBE_SELF_TEST`）。
   */
  selfTest?: { language: string; expected: string | null };
}

/** 一个本地生图模型包能做什么（架构设计 §6.1、§6.3）。一次一张、只出 PNG、接受 seed。 */
export interface ImageBundleProfile {
  family: string;
  /** 宽高比与它的像素尺寸；第一个是默认尺寸。`tiers` 是界面可选的几档（含 `size` 那一档），原样进模型描述的 `aspectRatios`。 */
  aspects: ReadonlyArray<{ ratio: string; size: string; tiers?: readonly ImageSizeTier[] }>;
  /** 另外接受、不进画幅菜单的尺寸（`WIDTHxHEIGHT`）：设置页「试画」的小图。 */
  extraSizes: readonly string[];
  /** 提示词上限（Unicode 码点）。 */
  maxPromptChars: number;
  /** 请求能给的去噪步数；`default` 是不指定时的步数（Worker 用同一个默认值）。 */
  steps: SpeechKnobRange;
  /**
   * Model Worker 进程的峰值内存（字节，实测后取整留余量）：三段权重逐层流式读入、从不同时驻留，峰值与权重总量无关，
   * 资源调度按它计 Model Worker 的需求。这是登记的设备上的值；candle 模型包在 Worker 报告的设备与登记的不同时（CUDA）
   * 用 `devicePeakBytes` 里那个设备的值。
   */
  peakBytes: number;
  /** candle 模型包按 Worker 报告的设备覆盖 `peakBytes`（键是设备，如 `cuda`）。没有的设备用 `peakBytes`。 */
  devicePeakBytes?: Readonly<Record<string, number>>;
  /** 在这台机器上一张要几分钟到十几分钟：界面提示耗时。 */
  slow: boolean;
  /**
   * 输入图（架构设计 §6.1「生图的输入图」）：指令改图一次至多 `max` 张（第一张是要改的图，其余是参考图；上限按实测的峰值内存定），
   * `img2img` 时也能以一张底图重画（逐张各跑一次）。不给时不收输入图。改图时每张输入图在 `peakBytes` 之外再要
   * `peakBytesEach`（DiT 为条件图缓存的键值，实测），计在任务自己的需求里、与 Worker 同一个池（`ModelCatalog.imageEditBytes`）。
   */
  inputs?: { max: number; img2img: boolean; peakBytesEach: number };
}

/**
 * 一个本地图片放大模型包能做什么（架构设计 §7.9）：Model Worker 把源图切成重叠的块、逐块推理再拼回，所以峰值与图的大小无关，
 * 耗时与块数成正比。
 */
export interface UpscaleBundleProfile {
  family: string;
  /** 模型原生的倍数（`job.run` 的 `factor`）；1 是原尺寸增强。别的倍数由流程先放到原生倍数再缩小。 */
  factors: readonly number[];
  /** 「创意」档（`job.run` 的 `creativity`）：越大越敢补细节、也越会改动文字。 */
  creativity: { min: number; max: number; default: number };
  /** 输出长边的上限（像素），按原生倍数算。 */
  maxOutputEdge: number;
  /**
   * Model Worker 进程的峰值内存（字节，实测后取整留余量）：DiT 与 VAE 常驻，加上一块的激活。这是登记的设备上的值；candle 模型包在
   * Worker 报告的设备与登记的不同时（CUDA）用 `devicePeakBytes` 里那个设备的值。
   */
  peakBytes: number;
  devicePeakBytes?: Readonly<Record<string, number>>;
}

/**
 * 一个本机 embedding 模型包的向量配置（EmbeddingGemma 2 检索集成方案 v0.1 §5）。Worker 按 `outputSize` 出向量（引擎已归一化），
 * Provider 截到 `dims` 维再归一化后存储与比较。`variant` 与 `quantGroup` 进 `embeddingSpaceId`，`modelFile` 的 sha256 进
 * `encoderProfileId`：换了量化包就是新空间，旧索引不与新查询向量比较。
 */
export interface EmbeddingBundleProfile {
  /** 权重系列里的变体（进 `embeddingSpaceId`）：两个包的文字编码器都是 `text-270m`（向量逐位相同）。 */
  variant: string;
  /** 量化兼容组：同组的包出的向量可以互相比较。没经过一致性评测的包各自一组。 */
  quantGroup: string;
  /** 组件里的模型文件与它的 sha256（与清单一致）。 */
  modelFile: string;
  modelSha256: string;
  /**
   * 文字编码器的身份（进文字的 `encoderProfileId`）；不给时用 `modelSha256`。几个包的文字编码器出的向量逐位相同时写同一个值，
   * 换着用不重算文字索引。
   */
  textEncoderSha256?: string;
  /** 向 Worker 要的维度（`outputSize`）。 */
  outputSize: number;
  /** 存储与比较的维度（Matryoshka 截断后重新归一化）。 */
  dims: number;
  /** 单条输入的 token 上限（引擎的 `max_input_length`）。 */
  maxInputTokens: number;
  /** 引擎是否插入特殊 token（BOS/EOS）：与 SentenceTransformers 参考实现一致时为 true（G0 实测）。 */
  insertSpecialTokens: boolean;
  /** 能编码的输入模态：文字包只有 `text`，多模态包另有 `image`（关键帧，text-to-visual）。 */
  modalities: readonly EmbeddingModality[];
  /**
   * 图像编码器的配置（有 `image` 时必有）：加载时交给 Worker 的 `vision.tokensPerImage`，与关键帧的取法（长边像素、JPEG）。
   * 三者都进 text-to-visual 的 `encoderProfileId`：改了任何一个，旧的画面向量不再与新查询比较。
   */
  vision?: EmbeddingVisionProfile;
}

export type EmbeddingModality = 'text' | 'image';

export interface EmbeddingVisionProfile {
  tokensPerImage: number;
  /** 关键帧的长边（像素）。 */
  frameEdge: number;
  frameFormat: 'jpeg';
}

/** 一个本地音乐生成模型包能做什么（架构设计 §6.1、§6.3）：一次一段、只出 WAV、接受 seed。谁来执行看 `MusicBundleProfile`。 */
interface MusicProfileBase {
  /** 能做歌曲（有歌词）还是纯音乐，或两者。 */
  modes: MusicMode[];
  /** 风格描述与歌词的上限（Unicode 码点）。 */
  maxStyleChars: number;
  maxLyricsChars: number;
  /** 时长范围（秒）与不指定时的时长。 */
  minDurationSec?: number;
  maxDurationSec: number;
  /** 模型不按目标时长写、只认上限时为 true（长短由它自己决定）：请求给 `targetDurationSec` 时拒绝。 */
  limitOnly?: true;
  defaultDurationSec: number;
  /** 输出的采样率。 */
  sampleRate: number;
  /** 编排：先想整体结构再写（`full`）、只想旋律（`melody`）或不想（`off`）。 */
  planning: { options: MusicPlanning[]; default: MusicPlanning };
  /** 请求能给的扩散步数；`default` 是不指定时的步数（引擎用同一个默认值）。 */
  steps: SpeechKnobRange;
  /** 歌词支持的语言（BCP 47 主语言）；上游没有逐个核对过时 `unverified`。 */
  lyricLanguages: string[] | 'unverified';
  /** 执行进程的峰值内存（字节）。资源调度按模型包估计；`peakEstimated` 是没有在这个仓库里实测过。 */
  peakBytes: number;
  peakEstimated?: true;
  /** 在这台机器上一段要几分钟：界面提示耗时。 */
  slow: boolean;
}

/** 由随应用内置的 audio.cpp 引擎执行（`BAOCUT_AUDIOCPP_CLI` 可以改指），直接读模型包目录，不经 Model Worker。`engine` 是可执行文件名（不带后缀）。 */
type AudioCppMusicProfile = { engine: string } & (
  | {
      /** 主模型与 VAE 两个文件，时长换算成语义 token 的预算。 */
      family: 'yue2';
      files: { model: string; vae: string };
      semanticTokensPerSec: number;
      semanticMinTokens: number;
      instrumentalAdapter?: string;
    }
  | {
      /** 单个 GGUF，时长直接用秒。 */
      family: 'ace_music';
      files: { model: string };
      instrumentalAdapter?: never;
    }
);

/** 由 Model Worker 执行（Model Worker 协议规范 §2.5.9）：没有外部引擎，读哪些文件由 Worker 按 family 定。 */
interface WorkerMusicProfile {
  family: 'groova-music';
  engine?: never;
  instrumentalAdapter?: never;
}

export type MusicBundleProfile = MusicProfileBase & (AudioCppMusicProfile | WorkerMusicProfile);
/** 交给 audio.cpp 引擎的那几种。 */
export type AudioCppMusicBundleProfile = MusicProfileBase & AudioCppMusicProfile;

/**
 * 一个本地语音合成模型包能做什么（架构设计 §6.1、§6.3）。
 *
 * - `presets`：预设音色从哪来。`model` 是模型自带的说话人（`speakers`）；`builtin-reference` 是内置音色（随应用分发的
 *   参考录音，选它即用那段录音克隆）；`builtin-description` 是内置音色的英文声音描述（按描述造声的模型）。
 * - `voiceModes` 只列 `preset` / `clone` / `describe`：本地模型没有供应商账号里的音色（`custom`）。
 * - `engine`：交给内置 audio.cpp 服务的模型（`local-speech.ts` 按它换算请求）。
 */
export interface SpeechBundleProfile {
  /** 服务加载后约常驻的字节数；不给时按 GGUF 的存储字节估计（`ModelCatalog.workerFootprint`）。 */
  residentBytes?: number;
  /** 界面分组用的模型族（`qwen3-tts`、`indextts2`……）。 */
  family: string;
  engine: SpeechEngineModel;
  languages: 'any' | string[];
  voiceModes: Exclude<VoiceMode, 'custom'>[];
  presets: 'model' | 'builtin-reference' | 'builtin-description' | 'none';
  /** `presets: 'model'` 时模型自带的说话人。 */
  speakers?: string[];
  /** 说话人各自只会念的语言（BCP 47 主语言子标签）；不给时说话人不限语言。 */
  speakerLanguages?: Readonly<Record<string, string>>;
  /** 可选的 `espeak-ng` 组件没装时还能念的语言：别的语言和念它们的说话人这时不列。不给时不受这个组件影响。 */
  languagesWithoutEspeak?: readonly string[];
  reference: { recommendedSeconds: [number, number]; withTranscriptSeconds: [number, number] | null; acceptsTranscript: boolean; requiresTranscript?: boolean } | null;
  voiceDescription: SpeechVoiceDescription | null;
  instructions: 'style' | null;
  emotion: boolean;
  knobs: Partial<Record<'speed' | 'cfg' | 'steps', SpeechKnobRange>>;
  maxDurationSec: number | null;
  acceptsSeed: boolean;
  readings: SpeechReadings;
  sampleRate: number;
  slow: boolean;
}

/**
 * audio.cpp 的模型族（服务配置的 `family`），请求按它换算（`audioCppSpeechRequestOf`）。内置的五族有专门的写法；添加的模型是任意
 * 一族，只按规格列出的参数（`SpeechEngineModel.options`）发。
 */
export type AudioCppSpeechFamily = 'qwen3_tts' | 'index_tts2' | 'omnivoice' | 'voxcpm2' | 'fish_audio' | (string & {});

/** 一个合成模型包交给 audio.cpp 服务的模型。 */
export interface SpeechEngineModel {
  family: AudioCppSpeechFamily;
  /**
   * 服务配置里这个模型的路由（`task`）：上游按模型族定，同一族的克隆、按描述造声与预设说话人多数都走 `tts`；Fish 带参考录音
   * 克隆要走 `clon`。不给时是 `tts`。
   */
  task?: 'tts' | 'clon';
  /**
   * GGUF 文件（相对 `tts` 组件的目录）：权重、分词器与模型规格都在里面。添加的多文件模型给的是包的根目录（相对组件目录，空串是
   * 组件目录本身）。
   */
  file: string;
  /**
   * 长文按句切块时每块的字符上限（引擎的 `text_chunk_size`）；不给时用引擎自己的默认（OmniVoice 按时长自动切）。IndexTTS2
   * 的引擎默认整段一次合成，必须给。
   */
  chunkSize?: number;
  /**
   * 引擎的 `language` 认得的语言 ID：请求的语言（BCP 47）整个或主语言子标签在这里时交给引擎，否则不给、由模型自己判断（引擎遇到
   * 不认得的语言会报错）。不给时模型没有语言参数，一律不给。
   */
  languages?: readonly string[];
  /**
   * 引擎认得的请求参数（上游规格的 `options.request`）：给了时只发这里列出的（添加的模型）；不给时按内置模型族的写法发。
   */
  options?: readonly string[];
  /**
   * eSpeak NG（模型包的 `espeak-ng` 组件）的位置怎么告诉引擎：`session` 写进服务配置里这个模型的会话选项
   * （`<family>.espeak_library_path` 与 `<family>.espeak_data_path`），`env` 用环境变量（上游的 Kokoro 只认这个）。不给时这个
   * 模型族不用 eSpeak NG。
   */
  espeak?: 'session' | 'env';
  /** 风格说明怎么交给引擎：`prefix` 是接在正文前（`(说明)正文`，VoxCPM 一类）；不给时内置的 VoxCPM2 接在正文前，其余给 `instruct`。 */
  instructionsAs?: 'prefix';
}

/** Apple Silicon 上的默认转写模型包（MOSS Transcribe）。按平台取默认用 `defaultTranscribeBundle`。 */
export const DEFAULT_TRANSCRIBE_BUNDLE = 'moss-transcribe-diarize@mlx-8bit';
/** 别的平台（Windows、Linux、Intel Mac）上的默认转写模型包：同一份权重，candle 后端。 */
export const DEFAULT_CANDLE_TRANSCRIBE_BUNDLE = 'moss-transcribe-diarize@candle';
/** Qwen3-ASR 0.6B 的 MLX 模型包（下载最小的识别模型包）。 */
export const QWEN3_ASR_0_6B_BUNDLE = 'qwen3-asr-0.6b@mlx-4bit';
/** 同一份权重，candle 后端。 */
export const QWEN3_ASR_0_6B_CANDLE_BUNDLE = 'qwen3-asr-0.6b@candle';
/** 各平台的默认转写模型包（不知道对方平台时，例如远端节点还没回报模型包，按这个顺序找）。 */
export const DEFAULT_TRANSCRIBE_BUNDLES: readonly string[] = [DEFAULT_TRANSCRIBE_BUNDLE, DEFAULT_CANDLE_TRANSCRIBE_BUNDLE];

/** 识别模型包共用的 Silero VAD。 */
const SILERO_VAD: BundleComponentSource = {
  family: 'silero-vad',
  repo: 'aufklarer/Silero-VAD-v6.2.1-MLX',
  revision: '0046cea48b26401909b24292b688fbc9b6322bc5',
  weightBits: 32,
  parameters: 309_121,
};

const QWEN3_ASR_LICENSE: ModelLicense = {
  name: 'Apache-2.0',
  url: 'https://huggingface.co/Qwen/Qwen3-ASR-1.7B',
  commercialUse: true,
  // 许可摘要给人看：用 getter，读的时候（列出状态、序列化过线）按当前语言生成。
  get summary() {
    return M.qwen3AsrLicense().text;
  },
};

/**
 * 识别模型包（Qwen3-ASR、Whisper、MOSS）共用的强制对齐器（可选）：装了，本地识别的词时间是对齐出来的（`aligned`；MOSS 只对齐
 * 长于 5 秒的行），并提供 `align` 能力；没装时按字符长度估计（架构设计 §6.6）。
 */
export const QWEN3_FORCED_ALIGNER: BundleComponentSource = {
  family: 'qwen3-forced-aligner',
  repo: 'aufklarer/Qwen3-ForcedAligner-0.6B-4bit',
  revision: 'f0e9f12a0ddbcb5f1e1b7f0339090628f1cede1d',
  optional: true,
  weightBits: 4,
  parameters: 917_728_896,
  license: {
    name: 'Apache-2.0',
    url: 'https://huggingface.co/Qwen/Qwen3-ForcedAligner-0.6B',
    commercialUse: true,
    get summary() {
      return M.qwen3AlignerLicense().text;
    },
  },
};

/**
 * WeSpeaker ResNet34-LM 说话人嵌入（可选），给自分段模型（MOSS）合并跨块的说话人；Qwen3-ASR 与 Whisper 的模型包不带，
 * 由「说话人区分」模型包带（必需，与 Pyannote 分段一起用）。
 * MLX 转换包的模型卡标 MIT，但权重来自 pyannote 的 WeSpeaker 转换，上游按 CC-BY-4.0 发布，以上游为准。CC-BY-4.0 要署名，
 * 署名（作品、作者、许可与改动）写在许可的 `summary` 里；模型包状态的组件带上这份许可，供界面在模型详情的许可行列出（架构设计 §6.3）。
 */
export const WESPEAKER: BundleComponentSource = {
  family: 'wespeaker',
  repo: 'aufklarer/WeSpeaker-ResNet34-LM-MLX',
  revision: '26499ce11ad1b48ac96aacc8d6fa433f941bdc96',
  optional: true,
  weightBits: 32,
  parameters: 6_630_080,
  license: {
    name: 'CC-BY-4.0',
    url: 'https://huggingface.co/pyannote/wespeaker-voxceleb-resnet34-LM',
    commercialUse: true,
    get summary() {
      return M.wespeakerLicense().text;
    },
  },
};

/**
 * Pyannote segmentation-3.0 的 MLX 转换包：「说话人区分」模型包的分段模型（滑窗逐帧判断谁在说话），candle 读同一个仓库。
 */
const PYANNOTE_SEGMENTATION: BundleComponentSource = {
  family: 'pyannote-segmentation',
  repo: 'aufklarer/Pyannote-Segmentation-MLX',
  revision: 'abef0110277063f0ea117a802832a3eba22af84c',
  weightBits: 32,
  parameters: 1_489_169,
};

const { optional: _optional, ...WESPEAKER_REQUIRED } = WESPEAKER;

/** Apple Silicon 上的「说话人区分」模型包（MLX）；Core ML 的 Whisper 同样用它（Worker 里是 MLX 的 Pyannote 与 WeSpeaker）。 */
export const SPEAKER_DIARIZATION_BUNDLE = 'speaker-diarization@mlx';
/** 别的平台上的「说话人区分」模型包（candle，同一批仓库）；GGML 的 Whisper 同样用它。 */
export const SPEAKER_DIARIZATION_CANDLE_BUNDLE = 'speaker-diarization@candle';

/**
 * 「说话人区分」模型包（架构设计 §6.6）：Pyannote 分段 + WeSpeaker 声纹聚类，给不自带区分的识别模型包（Qwen3-ASR、Whisper）
 * 在转写之后标说话人；AI 工具「识别说话人」给已有转写重新区分时，它单独加载进 Model Worker（`job.run` 的 `diarize`）。
 * MOSS 自己区分，不用它。WeSpeaker 与 MOSS 的说话人模型是同一个仓库，装一份共用。
 */
const SPEAKER_DIARIZATION: BundleDefinition = {
  bundleId: SPEAKER_DIARIZATION_BUNDLE,
  capability: 'diarize',
  backend: 'mlx',
  device: 'metal',
  get label() {
    return M.speakerDiarizationLabel().text;
  },
  components: { segmentation: PYANNOTE_SEGMENTATION, speaker: WESPEAKER_REQUIRED },
  license: {
    name: 'MIT',
    url: 'https://huggingface.co/pyannote/segmentation-3.0',
    commercialUse: true,
    get summary() {
      return M.pyannoteLicense().text;
    },
  },
};

/**
 * Whisper 的分词器（`tokenizer.json` 等），large-v3 与 turbo 共用，取自 `openai/whisper-large-v3`，是单独的组件。旧版只把
 * `tokenizer.json` 叠放进权重仓库目录，那份不算装好：从旧版升级的安装要补下这约 4 MB。MLX 包的 `generation_config.json`
 * 也取自这里（mlx-community 的仓库没有它）；它是后加进清单的：装没装好按磁盘上的清单判断，早先装好的分词器组件
 * 照样算装好（Core ML 不受影响），但没有这个文件，交给 MLX 包时 Worker 报 `MODEL_NOT_INSTALLED`。列出 MLX 包之前要让旧安装补下它。
 */
const WHISPER_TOKENIZER: BundleComponentSource = {
  family: 'whisper-tokenizer',
  repo: 'openai/whisper-large-v3',
  revision: '06f233fe06e710322aca913c1bc4249a0d71fce1',
};

const WHISPER_LARGE_V3_LICENSE: ModelLicense = {
  name: 'Apache-2.0',
  url: 'https://huggingface.co/openai/whisper-large-v3',
  commercialUse: true,
  get summary() {
    return M.whisperV3CoremlLicense().text;
  },
};

const WHISPER_TURBO_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://huggingface.co/openai/whisper-large-v3-turbo',
  commercialUse: true,
  get summary() {
    return M.whisperTurboCoremlLicense().text;
  },
};

/** 同一份权重的 MLX 转换（mlx-community 的 fp16 仓库）另标 Apache-2.0。 */
const WHISPER_LARGE_V3_MLX_LICENSE: ModelLicense = {
  name: 'Apache-2.0',
  url: 'https://huggingface.co/openai/whisper-large-v3',
  commercialUse: true,
  get summary() {
    return M.whisperV3MlxLicense().text;
  },
};

const WHISPER_TURBO_MLX_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://huggingface.co/openai/whisper-large-v3-turbo',
  commercialUse: true,
  get summary() {
    return M.whisperTurboMlxLicense().text;
  },
};

/** 人声分离：HTDemucs-FT 的 MLX 转换包（架构设计 §6.1 `separateAudio`）；candle 读同一个仓库（fp16 权重加载时升成 f32）。 */
const HTDEMUCS_FT_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://github.com/facebookresearch/demucs/blob/main/LICENSE',
  commercialUse: true,
  get summary() {
    return M.htdemucsLicense().text;
  },
};

/** 音轨分离：Stem Fission（Meta），上游发布的 PyTorch 权重原样下载。 */
const STEM_FISSION_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://github.com/facebookresearch/stem-fission/blob/main/LICENSE',
  commercialUse: true,
  get summary() {
    return M.stemFissionLicense().text;
  },
};

/** 同一份权重的 GGML 转换（whisper.cpp 仓库）另标 MIT。 */
const WHISPER_LARGE_V3_GGML_LICENSE: ModelLicense = {
  name: 'Apache-2.0',
  url: 'https://huggingface.co/openai/whisper-large-v3',
  commercialUse: true,
  get summary() {
    return M.whisperV3GgmlLicense().text;
  },
};

const WHISPER_TURBO_GGML_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://huggingface.co/openai/whisper-large-v3-turbo',
  commercialUse: true,
  get summary() {
    return M.whisperTurboGgmlLicense().text;
  },
};

/**
 * whisper.cpp 的单文件 GGML 权重（词表内嵌，不要分词器组件）。两个模型包的文件在同一个上游仓库的同一版本里：large-v3
 * 登记在兄弟目录 `ggerganov/whisper.cpp-large-v3` 名下（下载仍取自 `ggerganov/whisper.cpp`，见仓库清单的 `sourceRepo`），
 * 两个模型包各装各删，装一个不连带下载另一个。
 */
const WHISPER_GGML_REVISION = '5359861c739e955e79d9a303bcbc70fb988958b1';

// Whisper 的 MLX、Core ML 与 GGML 三个后端共用同一个名字（架构设计 §6.5），界面不露 bundleId。
const WHISPER_LARGE_V3_LABEL = 'Whisper large-v3';
const WHISPER_TURBO_LABEL = 'Whisper large-v3 turbo';

const QWEN3_ASR_0_6B: BundleDefinition = {
  bundleId: QWEN3_ASR_0_6B_BUNDLE,
  capability: 'transcribe',
  backend: 'mlx',
  device: 'metal',
  label: 'Qwen3-ASR 0.6B',
  components: {
    asr: {
      family: 'qwen3-asr',
      repo: 'aufklarer/Qwen3-ASR-0.6B-MLX-4bit',
      revision: 'bc441bd1e4295c1f42d9879f056049a925b6e013',
      weightBits: 4,
      parameters: 782_426_112,
    },
    vad: SILERO_VAD,
    aligner: QWEN3_FORCED_ALIGNER,
  },
  license: {
    name: 'Apache-2.0',
    url: 'https://huggingface.co/Qwen/Qwen3-ASR-0.6B',
    commercialUse: true,
    get summary() {
      return M.qwen3AsrLicense().text;
    },
  },
  diarization: SPEAKER_DIARIZATION_BUNDLE,
};

const QWEN3_ASR_1_7B: BundleDefinition = {
  bundleId: 'qwen3-asr-1.7b@mlx-8bit',
  capability: 'transcribe',
  backend: 'mlx',
  device: 'metal',
  label: 'Qwen3-ASR 1.7B',
  components: {
    asr: {
      family: 'qwen3-asr',
      repo: 'aufklarer/Qwen3-ASR-1.7B-MLX-8bit',
      revision: 'e5450a26d1fd417c45fc9c405651ddc3180a27a6',
      weightBits: 8,
      parameters: 2_038_052_480,
    },
    vad: SILERO_VAD,
    aligner: QWEN3_FORCED_ALIGNER,
  },
  license: QWEN3_ASR_LICENSE,
  diarization: SPEAKER_DIARIZATION_BUNDLE,
};

// 自己切段、自带说话人（没有 VAD）；装了说话人模型时用它合并跨块的说话人，装了对齐器时长行的词时间对齐出来。
const MOSS_TRANSCRIBE_DIARIZE: BundleDefinition = {
  bundleId: DEFAULT_TRANSCRIBE_BUNDLE,
  capability: 'transcribe',
  backend: 'mlx',
  device: 'metal',
  label: 'MOSS Transcribe',
  components: {
    asr: {
      family: 'moss-transcribe-diarize',
      repo: 'OpenMOSS-Team/MOSS-Transcribe-Diarize',
      revision: 'e5118b411bf5a77d7a90c4941066bec93c967312',
      weightBits: 16,
      parameters: 908_513_280,
    },
    aligner: QWEN3_FORCED_ALIGNER,
    speaker: WESPEAKER,
  },
  license: {
    name: 'Apache-2.0',
    url: 'https://huggingface.co/OpenMOSS-Team/MOSS-Transcribe-Diarize',
    commercialUse: true,
    get summary() {
      return M.mossLicense().text;
    },
  },
};

/**
 * Haas-ja-v1.5（日语识别，FastConformer 编码器 + TDT 解码器）：发布者自己的 Q8_0 GGUF 一个文件，前端参数、词表与权重都在里面。
 * MLX 与 candle 读同一个文件（Model Worker 原生实现，Model Worker 协议规范 §4.1）；没有识别提示的通道，词时间靠可选的对齐器。
 * candle 把 Q8_0 矩阵原样留着乘，常驻量约等于文件大小，所以不给 `weightBits` 与 `parameters`（`candleResidentBytes` 按存储字节算）。
 */
const HAAS_JA_V1_5: BundleDefinition = {
  bundleId: 'haas-ja-v1.5@mlx',
  capability: 'transcribe',
  backend: 'mlx',
  device: 'metal',
  label: 'Haas-ja v1.5',
  components: {
    asr: {
      family: 'haas',
      repo: 'third-intelligence/Haas-ja-v1.5-GGUF',
      revision: 'eee41edbda83f73f995d07d05a6e4444dbb32255',
    },
    vad: SILERO_VAD,
    aligner: QWEN3_FORCED_ALIGNER,
  },
  // 模型的 `intended` 写法：去掉口癖与说错重来（Worker 按 GGUF 的 `haas.modes.tags` 核对）。
  transcriptStyles: ['verbatim', 'clean'],
  license: {
    name: 'Apache-2.0',
    url: 'https://huggingface.co/third-intelligence/Haas-ja-v1.5',
    commercialUse: true,
    get summary() {
      return M.haasLicense().text;
    },
  },
  diarization: SPEAKER_DIARIZATION_BUNDLE,
};

/**
 * candle 后端的同一个模型包：仓库、组件、许可与名字都不变，只换后端（架构设计 §6.5）。登记的设备是 `cpu`；Worker 握手报告了
 * CUDA 时 Runtime 改用 Worker 报告的设备。用的「说话人区分」模型包同样换成 candle 的。
 */
function onCandle(def: BundleDefinition, bundleId: string): BundleDefinition {
  // 按属性描述符复制：名字是 getter 的（「说话人区分」）照样在读的时候按当前语言生成，展开运算会在这里就把它求值定死。
  const copy = Object.defineProperties({}, Object.getOwnPropertyDescriptors(def)) as BundleDefinition;
  return Object.assign(copy, {
    bundleId,
    backend: 'candle' as const,
    device: 'cpu',
    ...(def.diarization ? { diarization: SPEAKER_DIARIZATION_CANDLE_BUNDLE } : {}),
  });
}

const HTDEMUCS_FT: BundleDefinition = {
  bundleId: 'htdemucs-ft@mlx',
  capability: 'separate',
  backend: 'mlx',
  device: 'metal',
  components: {
    separator: { family: 'htdemucs-ft', repo: 'aufklarer/HTDemucs-FT-MLX', revision: '39820e356306479d81dacb9f1042e5de86d49e29' },
  },
  label: 'HTDemucs-FT',
  license: HTDEMUCS_FT_LICENSE,
};

/**
 * Stem Fission 的两个版本（架构设计 §6.3，只有 MLX 的实现）：v1-Small 一个网络出四轨；v1-Large 人声、鼓、贝斯各一个网络，质量更高、慢得多。
 * 上游放在同一个仓库里，各登记在自己的目录名下（`repo-manifests.ts` 的 `sourceRepo`），可以只装一个。
 *
 * `workerPeakBytes`：Apple M5 Max 上实测的 MLX 峰值，v1-Small 2.9 GB（60 秒的歌）、v1-Large 6.6 GB（24 秒）；按 8 秒一段算，不随时长涨。
 */
function stemFission(version: 'small' | 'large', label: string, workerPeakBytes: number): BundleDefinition {
  return {
    bundleId: `stem-fission-v1-${version}@mlx`,
    capability: 'separate',
    backend: 'mlx',
    device: 'metal',
    components: {
      separator: {
        family: 'stem-fission',
        repo: `facebook/stem-fission-v1-${version}`,
        revision: '42d524af9997186360cc6a5dcc227c6100ac178a',
      },
    },
    label,
    license: STEM_FISSION_LICENSE,
    workerPeakBytes,
  };
}

export const BUNDLES: readonly BundleDefinition[] = [
  QWEN3_ASR_0_6B,
  QWEN3_ASR_1_7B,
  {
    bundleId: 'whisper-large-v3@coreml',
    capability: 'transcribe',
    backend: 'coreml',
    device: 'ane',
    label: WHISPER_LARGE_V3_LABEL,
    components: {
      asr: {
        family: 'whisper-coreml',
        repo: 'argmaxinc/whisperkit-coreml',
        revision: '97a5bf9bbc74c7d9c12c755d04dea59e672e3808',
        subdir: 'openai_whisper-large-v3_947MB',
      },
      vad: SILERO_VAD,
      tokenizer: WHISPER_TOKENIZER,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_LARGE_V3_LICENSE,
    diarization: SPEAKER_DIARIZATION_BUNDLE,
  },
  {
    bundleId: 'whisper-large-v3-turbo@coreml',
    capability: 'transcribe',
    backend: 'coreml',
    device: 'ane',
    label: WHISPER_TURBO_LABEL,
    components: {
      asr: {
        family: 'whisper-coreml',
        repo: 'aufklarer/Whisper-Large-v3-Turbo-CoreML',
        revision: 'a8e93b2084b3d0a09765b2e3a5602a3d2b8f8d25',
      },
      vad: SILERO_VAD,
      tokenizer: WHISPER_TOKENIZER,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_TURBO_LICENSE,
    diarization: SPEAKER_DIARIZATION_BUNDLE,
  },
  // MLX 的 Whisper（mlx-community 的 fp16 转换）：解码配置与分词器同在 openai/whisper-large-v3 的分词器组件里。
  {
    bundleId: 'whisper-large-v3@mlx',
    capability: 'transcribe',
    backend: 'mlx',
    device: 'metal',
    label: WHISPER_LARGE_V3_LABEL,
    components: {
      asr: { family: 'whisper-mlx', repo: 'mlx-community/whisper-large-v3-fp16', revision: '5467ef1f82cf0e110f521092acb434d9c82b5d5a' },
      vad: SILERO_VAD,
      tokenizer: WHISPER_TOKENIZER,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_LARGE_V3_MLX_LICENSE,
    diarization: SPEAKER_DIARIZATION_BUNDLE,
  },
  {
    bundleId: 'whisper-large-v3-turbo@mlx',
    capability: 'transcribe',
    backend: 'mlx',
    device: 'metal',
    label: WHISPER_TURBO_LABEL,
    components: {
      asr: {
        family: 'whisper-mlx',
        repo: 'mlx-community/whisper-large-v3-turbo-fp16',
        revision: '258e98b1f53da60a0a51c1e45e480ffa3ec71e23',
      },
      vad: SILERO_VAD,
      tokenizer: WHISPER_TOKENIZER,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_TURBO_MLX_LICENSE,
    diarization: SPEAKER_DIARIZATION_BUNDLE,
  },
  MOSS_TRANSCRIBE_DIARIZE,
  HAAS_JA_V1_5,
  onCandle(QWEN3_ASR_0_6B, QWEN3_ASR_0_6B_CANDLE_BUNDLE),
  onCandle(QWEN3_ASR_1_7B, 'qwen3-asr-1.7b@candle'),
  onCandle(MOSS_TRANSCRIBE_DIARIZE, DEFAULT_CANDLE_TRANSCRIBE_BUNDLE),
  onCandle(HAAS_JA_V1_5, 'haas-ja-v1.5@candle'),
  SPEAKER_DIARIZATION,
  onCandle(SPEAKER_DIARIZATION, SPEAKER_DIARIZATION_CANDLE_BUNDLE),
  // whisper.cpp 的 Whisper：登记的设备是 `cpu`；Worker 握手报告了 GPU 时 Runtime 改用它（`cuda` 或 `vulkan`，与 candle 同一做法）。
  {
    bundleId: 'whisper-large-v3@ggml',
    capability: 'transcribe',
    backend: 'ggml',
    device: 'cpu',
    label: WHISPER_LARGE_V3_LABEL,
    components: {
      asr: { family: 'whisper-ggml', repo: 'ggerganov/whisper.cpp-large-v3', revision: WHISPER_GGML_REVISION },
      vad: SILERO_VAD,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_LARGE_V3_GGML_LICENSE,
    diarization: SPEAKER_DIARIZATION_CANDLE_BUNDLE,
  },
  {
    bundleId: 'whisper-large-v3-turbo@ggml',
    capability: 'transcribe',
    backend: 'ggml',
    device: 'cpu',
    label: WHISPER_TURBO_LABEL,
    components: {
      asr: { family: 'whisper-ggml', repo: 'ggerganov/whisper.cpp', revision: WHISPER_GGML_REVISION },
      vad: SILERO_VAD,
      aligner: QWEN3_FORCED_ALIGNER,
    },
    license: WHISPER_TURBO_GGML_LICENSE,
    diarization: SPEAKER_DIARIZATION_CANDLE_BUNDLE,
  },
  // audio.cpp 的识别（Cohere Transcribe 2、SenseVoice Small、TinyASR）：排在别的识别模型包之后，不改变没有装好的模型包时默认的那一个。
  ...AUDIO_CPP_TRANSCRIBE_BUNDLES,
  ...SPEECH_BUNDLES,
  ...IMAGE_BUNDLES,
  ...UPSCALE_BUNDLES,
  ...MUSIC_BUNDLES,
  ...EMBEDDING_BUNDLES,
  HTDEMUCS_FT,
  onCandle(HTDEMUCS_FT, 'htdemucs-ft@candle'),
  stemFission('small', 'Stem Fission v1-Small', 3 * 1024 ** 3),
  stemFission('large', 'Stem Fission v1-Large', 6.5 * 1024 ** 3),
];

/**
 * backend 能不能在这台机器上用：`mlx` 与 `coreml` 只有 Apple Silicon 的 macOS；`candle` 与 `ggml` 全平台（CPU）；`audio-cpp` 全平台
 * （引擎按构建选 Metal、CUDA、Vulkan 或 CPU；引擎随应用内置，找不到时模型目录另报 `unsupported`）；
 * `litert-lm` 同理全平台登记，C 库是 `litertlm-runtime` 组件，目前只有 macOS 的库包，别的平台另报 `unsupported`。
 */
export function backendSupported(backend: ModelBackend, platform: NodeJS.Platform, arch: string): boolean {
  if (backend === 'mlx' || backend === 'coreml') return platform === 'darwin' && arch === 'arm64';
  return true;
}

function appleSilicon(platform: NodeJS.Platform, arch: string): boolean {
  return platform === 'darwin' && arch === 'arm64';
}

/**
 * 登记了、能加载，但不列出的模型包：同一个模型在一个平台上只列一种（架构设计 §6.5）。Whisper 在 Apple Silicon 上列 Core ML 的；
 * MLX 的（`whisper-mlx`）识别整段长音频与 Core ML 一样快，但按 VAD 切成短段时每段都要跑满 30 秒的编码器，转写流水线慢约 1.3 倍，
 * 换不换由 §14 的待评审事项决定。
 */
const UNLISTED_BUNDLES: ReadonlySet<string> = new Set(['whisper-large-v3@mlx', 'whisper-large-v3-turbo@mlx']);

/**
 * 这台机器上列出的模型包（架构设计 §6.5）：Apple Silicon 只列 MLX 与 Core ML 的（同样的模型在 candle、GGML 上更慢，不给人选）；
 * 别的平台只列 candle 与 GGML 的（MLX、Core ML 用不了）。[`UNLISTED_BUNDLES`] 在哪里都不列。
 */
export function platformBundles(
  platform: NodeJS.Platform,
  arch: string,
  bundles: readonly BundleDefinition[] = BUNDLES,
): BundleDefinition[] {
  return bundles.filter(
    (b) =>
      !UNLISTED_BUNDLES.has(b.bundleId) &&
      (appleSilicon(platform, arch) ? b.backend !== 'candle' && b.backend !== 'ggml' : backendSupported(b.backend, platform, arch)),
  );
}

/** 这台机器上的默认转写模型包：Apple Silicon 用 MLX 的，别的平台用 candle 的。 */
export function defaultTranscribeBundle(platform: NodeJS.Platform, arch: string): string {
  return appleSilicon(platform, arch) ? DEFAULT_TRANSCRIBE_BUNDLE : DEFAULT_CANDLE_TRANSCRIBE_BUNDLE;
}

/**
 * 这台机器上听人念稿（录制提词器的「跟随语音」）用的模型包：最小的识别模型，几秒的声音要在一秒内识别完。没有独立显卡的电脑上多半
 * 跟不上，由监听会话按实际用时判断。
 */
export function listenBundle(platform: NodeJS.Platform, arch: string): string {
  return appleSilicon(platform, arch) ? QWEN3_ASR_0_6B_BUNDLE : QWEN3_ASR_0_6B_CANDLE_BUNDLE;
}

/**
 * candle 模型包的 Model Worker 加载后约常驻多少（字节，架构设计 §6.5）。candle 把权重都换成计算精度：CPU 上是 f32，CUDA 上是
 * 半精度。每个组件按参数个数 × 4（CPU）或 × 2（CUDA）；没有 `parameters` 时按存储字节 × 计算位宽 / `weightBits`（全量化时
 * 4 位约 8 倍、8 位约 4 倍，有不量化的部分时偏大）；两样都没有时按存储字节。
 */
export function candleResidentBytes(
  device: string,
  components: ReadonlyArray<{ bytes: number; weightBits?: number; parameters?: number }>,
): number {
  const computeBits = device === 'cuda' ? 16 : 32;
  const resident = (c: { bytes: number; weightBits?: number; parameters?: number }) =>
    c.parameters ? (c.parameters * computeBits) / 8 : c.weightBits ? (c.bytes * computeBits) / c.weightBits : c.bytes;
  return Math.round(components.reduce((sum, c) => sum + resident(c), 0));
}

/** 模型包的必需组件（不含 `optional` 的）：它们都装好，模型包就算装好。 */
export function requiredSources(def: Pick<BundleDefinition, 'components'>): BundleComponentSource[] {
  return Object.values(def.components).filter((s): s is BundleComponentSource => s !== undefined && !s.optional);
}
