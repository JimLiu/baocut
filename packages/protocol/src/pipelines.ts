import type { MessageRef } from './message-ref.ts';
import type { Id } from './domain.ts';
import type { TextEffort, TranscriptStyle } from './models.ts';
import type { CitationsFile, SemanticEffectiveMode, SemanticReason } from './semantic.ts';

/**
 * 固定流程（架构设计 §7.9）：步骤固定、不需要模型规划的多步工作，由 Runtime 编排，执行主体是 `system:pipeline`，
 * 不创建智能体会话。一个流程是一个父 Job（`kind: 'pipeline'`），每一步是它的子 Job（`kind: 'pipeline-step'`）；
 * 状态与进度经 `jobs.*` 与 `jobs` 主题读取。
 */

/** `pipelines.list` 的一项：流程名、说明、步骤与参数的 JSON Schema。 */
export interface PipelineInfo {
  name: string;
  label: string;
  description: string;
  steps: Array<{ name: string; label: string; optional: boolean }>;
  /** 参数的 JSON Schema（`pipelines.start` 的 `params`）。 */
  paramsSchema: Record<string, unknown>;
}

/**
 * 文件转码（`transcode`）：文件到文件，不建视频，不经过视频的渲染管线。`compress` 把每个输入各压成一个文件；
 * `merge` 按顺序拼成一个文件：各片段的编码参数（编码、分辨率、帧率、像素格式、采样率、声道）一致时流复制，
 * 否则重新编码，结果里说明原因。
 */
export interface TranscodeParams {
  /** 输入文件的绝对路径，至少一个；`merge` 至少两个。 */
  inputs: string[];
  /**
   * `compress` 逐个压缩；`merge` 按顺序合并成一个；`extract-audio` 逐个取出音轨（去掉画面：AAC、MP3、Opus、FLAC 流复制进
   * `.m4a`、`.mp3`、`.ogg`、`.flac`，其余重新编码为 AAC `.m4a`；没有音频轨的输入以 `TRANSCODE_NO_AUDIO` 失败）。
   */
  action: 'compress' | 'merge' | 'extract-audio';
  /** 视频编码，默认 `h264`。 */
  codec?: 'h264' | 'hevc';
  /** 画面高度的上限（像素）；不给时不缩放。 */
  maxHeight?: number;
  /** 恒定质量（0–51）；与 `videoBitrateKbps` 二选一，都不给时 h264 用 23、hevc 用 28。 */
  crf?: number;
  /** 视频码率（kbps）。 */
  videoBitrateKbps?: number;
  /** 音频码率（kbps，AAC），默认 128。 */
  audioBitrateKbps?: number;
  /**
   * 输出目录的绝对路径，不存在时创建；不给时是保存位置（设置 `downloads.directory`，默认主机的下载文件夹，§7.9）。提交时冻结；
   * 不能写入是 `OUTPUT_DESTINATION_UNAVAILABLE`。不覆盖已有的文件，重名时加序号。
   */
  outDir?: string;
}

/**
 * 视频工具的目标（架构设计 §7.9）：`{ videoId }` 是已打开的视频；`{ entryId }` 是 Space 里的视频条目，不要求已打开
 * （流程以 Runtime 的租约打开它，结束、取消或失败后放下）；`{ create }` 在项目或会话的目录里新建一个视频（只有接受它的流程
 * 可以给，别的以 `PIPELINE_TARGET_UNSUPPORTED` 拒绝）。顶层的 `videoId` 等同 `target: { videoId }`，两者都给时要指同一个视频。
 */
export type PipelineVideoTarget = { videoId: Id } | { entryId: Id } | { create: PipelineCreateTarget };

/**
 * 新建视频的所在：项目（`projectId`），或会话（`conversationId`，与智能体的 `videos_create` 同样的放置：会话属于项目时是
 * 那个项目，否则是会话的工作目录），两者给且只给一个。
 */
export type PipelineCreateScope = { projectId: Id; conversationId?: never } | { conversationId: Id; projectId?: never };

/**
 * 新建视频的目标：所在（`PipelineCreateScope`）、名字（不给时取页面标题或媒体的文件名）与媒体。`media` 是本机媒体文件的绝对
 * 路径，只有接受它的流程（`transcribe`）可以给：以链接素材导入（文件留在原处）并放上时间线；从链接导入不给，媒体是下载的结果。
 */
export type PipelineCreateTarget = PipelineCreateScope & {
  name?: string;
  media?: string;
};

/** `pipelines.start` 接受的视频工具参数：`videoId` 换成可选，另可给 `target`（两者给一个；都给时要指同一个视频）。 */
export type PipelineTargetParams<P extends { videoId: Id }> = Omit<P, 'videoId'> & { videoId?: Id; target?: PipelineVideoTarget };

/** 术语表的一条：源语言的写法与译法，可选的说明。 */
export interface GlossaryEntry {
  source: string;
  target: string;
  note?: string;
}

/**
 * 翻译（`translate`）：视频里一份 `speech` 文档 → 一份新的 `translation` 文档（视频格式规范 §5.3）。由流程逐批调用
 * 文本生成完成；文本模型没有配置时 `pipelines.start` 以 `CAPABILITY_NOT_CONFIGURED` 拒绝，不改交智能体。
 * 每次执行都新增一份译文文档，不替换已有的（它们可能有手工修改，架构设计 §10.3）。
 *
 * 给了 `translationId` 时是就地刷新：只重译那份译文里过期与还没有译文的句子（或 `sentences` 点名的句子），写成同一份译文的
 * 新版本，别的单元原样保留；从这份译文生成的字幕文档在同一笔事务里只换这几句的字幕条，时间轴照旧。
 */
export interface TranslateParams {
  /** 已打开的视频。`pipelines.start` 也可以改给 `target`（`{ videoId }` 或 `{ entryId }`，见 `PipelineTargetParams`）。 */
  videoId: Id;
  /** 源 `speech` 文档；不给时取视频里唯一的一份（有多份时要指明）。 */
  documentId?: Id;
  /** 目标语言（BCP 47）。 */
  targetLanguage: string;
  /** 风格提示，例如「口语、简洁」。 */
  style?: string;
  /** 术语表：调用时传入的列表。 */
  glossary?: GlossaryEntry[];
  /**
   * 用户库里的翻译用术语表（最多 20 张；可以指定版本，不给时取当前版本）。与视频里启用的（`library.getVideoSelection`）
   * 合在一起用：先这里的，再视频启用的。启动时冻结版本、固定到流程结束；对外服务的客户端不能用（`LIBRARY_ENTRY_NOT_APPLICABLE`）。
   */
  glossaries?: { id: Id; version?: number }[];
  /** 文本模型；不给时用文本生成的默认值（架构设计 §6.2）。 */
  provider?: string;
  model?: string;
  /** 推理强度（同 `GenerateTextRequest.effort`）；不给时用模型页的默认，智能体用模型自己的默认（架构设计 §6.4）。 */
  effort?: TextEffort;
  /** 每批的句数，默认 20。 */
  batchSize?: number;
  /**
   * 写入译文之后建立目标语言的字幕层，默认 false（不给时这一步 `skipped`，与没有这一步时一样）；同一份译文已有字幕层时跳过。
   * 工具入口（工具目录的 `execution.params`）与 CLI 带上 `true`；编辑器同样传 true，由流程建字幕层。
   */
  captions?: boolean;
  /** 新字幕的 Studio 样式文档；只创建样式时使用，共用已有视频样式时保留原样。仅建字幕层时可给。 */
  captionStyle?: Record<string, unknown>;
  /**
   * 字幕层双语显示（原文与译文两条字幕轨、共用一份样式），默认 false：只显示译文，配对的原文字幕层从画面上拿下（不删）。
   * 只在 `captions: true` 时可以给，否则 `invalid-request`。
   */
  bilingual?: boolean;
  /**
   * 就地刷新这份 `translation` 文档（不新增一份）：原文是它的 `sourceDocumentId`（给了 `documentId` 时要一致），
   * `targetLanguage` 要与它的语言相同。不能与 `captions`、`captionStyle`、`bilingual` 同给（已有的字幕层跟着更新）。
   */
  translationId?: Id;
  /**
   * 就地刷新时重译的句子（`s-<首词 ID>`，最多 500 句），译文新鲜的也重译；不给时取标了过期、原句改过与还没有译文的句子。
   * 只能与 `translationId` 一起给。
   */
  sentences?: Id[];
  /**
   * 翻译记忆（创作辅助集成设计 §2.6、§3.7），默认开：在用户其他视频里同一语言方向的已有译文里，原文规范化后相同的句子沿用
   * 已有译法（不送翻，单元标 `reuse`），语义相近的作为参考附在提示里。`false` 关掉。就地刷新时不用（重译就是要换译法）。
   */
  memory?: boolean;
  /**
   * 翻译页顺带交回对齐草稿的载体，默认 `lines`：行文本载体 `lines/1`（行文本载体设计 §8.16），一句一行，每块译文用
   * 首尾源词引用标出对应，由核心定位，输入输出都更短。`rows` 是 HTML 页，模型按源词序号把译文切成显示行。启动时冻结，
   * 重试沿用；冻结参数里没有这一项的（缺省值改成 `lines` 之前启动的）按 `rows`。
   */
  alignFusion?: TranslateAlignFusion;
}

/** 融合草稿的载体（`TranslateParams.alignFusion`）。 */
export type TranslateAlignFusion = 'rows' | 'lines';

/** 翻译记忆用了多少（`TranslateSummary.memory`）。 */
export interface TranslateMemoryUse {
  /** 沿用已有译文的句数（输出与已有译文相同的才算）。 */
  reused: number;
  /** 作为参考附在提示里的已有译句数。 */
  referenced: number;
  /** 查过的已有译文所在的视频数。 */
  videos: number;
  /** `semantic`：沿用 + 语义参考；`lexical`：只沿用原文相同的（原因见 `reason`）。 */
  effectiveMode: 'semantic' | 'lexical';
  reason: string | null;
}

/** 翻译用到的术语表（`TranslateSummary.glossary`、`DubSummary.glossary`）。 */
export interface TranslateGlossaryUse {
  /** 用到的库里的术语表与冻结的版本；`origin` 是调用时给的（`explicit`）还是视频里启用的（`video`）。 */
  entries: Array<{ id: Id; version: number; contentHash: string; name: string; origin: 'explicit' | 'video' }>;
  /** 视频里启用、但这次没用的：库里已经删了（`removed`），或目标语言、源语言不符（`language`）。 */
  skipped: Array<{ id: Id; reason: 'removed' | 'language' }>;
  /** 去重之后的术语条数（调用时给的与库里的合计）。 */
  terms: number;
  /** 相关的术语超过上限、有术语没能放进提示词的批数（架构设计 §7.9）。 */
  cappedBatches: number;
}

/** 文件转码完成时父任务的 `pipeline.summary`。 */
export interface TranscodeSummary {
  action: 'compress' | 'merge' | 'extract-audio';
  /**
   * 执行方式：流复制，或重新编码；`compress` 总是重新编码。`extract-audio` 逐个判断：全部流复制时 `stream-copy`，
   * 有一个重新编码就是 `re-encode`（`reason` 写明是哪几个、为什么）。
   */
  mode: 'stream-copy' | 're-encode';
  /** 为什么重新编码（`merge` 时片段的参数哪里不一致，`extract-audio` 时哪个输入的音频编码放不进常见容器）；流复制与 `compress` 时 null。 */
  reason: string | null;
  /** 执行器：ffmpeg 的版本与实际命令的参数摘要（路径只留文件名）。 */
  executor: { tool: 'ffmpeg'; version: string; commands: string[][] };
  /** 输出文件的绝对路径，与 `result.outputs` 一一对应。 */
  files: string[];
}

/**
 * 图片超分的引擎（架构设计 §7.9「图片超分」）：
 * - `realesrgan`：受管外部工具 Real-ESRGAN（`realesrgan-ncnn-vulkan`），用它自带的权重或另装的 Upscayl 权重包（`upscayl-models`）；
 * - `waifu2x`：受管外部工具 waifu2x（`waifu2x-ncnn-vulkan`），原生 2 倍（4 倍是两遍），能同时降噪；
 * - `lanczos`：ffmpeg 的 Lanczos 插值，不用模型、不下载，只是把像素放大，不补细节；
 * - `generative`：能收参考图的生图模型按高分辨率重画（要联网，经授权与预算），会补出原图没有的细节，也可能改动内容；
 * - `kandinsky`：本机模型目录里的 Kandinsky ImageSR 2.0（设置 › 模型 › 图片放大），由 Model Worker 执行（Apple 芯片上 MLX，别处
 *   candle）：一步扩散，按 1024² 的输出块逐块重建细节，原生 1、2、4 倍（1 倍是原尺寸修画质），另有「创意」（`creativity`）。
 */
export type UpscaleImageEngine = 'realesrgan' | 'waifu2x' | 'lanczos' | 'generative' | 'kandinsky';

/**
 * 图片超分的模型（`UPSCALE_IMAGE_MODEL_SPECS` 是每种的引擎、权重与许可）：
 * - Real-ESRGAN 自带：`photo` 照片与写实画面（realesrgan-x4plus），`anime` 动画、视频截图（realesr-animevideov3），
 *   `illustration` 插画与线稿（realesrgan-x4plus-anime）；
 * - Upscayl 权重包：`upscayl-lite`（快）、`high-fidelity`（保真）、`remacri`（锐利的写实）、`ultramix-balanced`（均衡）、
 *   `ultrasharp`（最锐利）；
 * - waifu2x：`waifu2x`（CUnet，插画）、`waifu2x-anime`（UpConv7，动画风格）、`waifu2x-photo`（UpConv7，照片）；
 * - `kandinsky`：Kandinsky ImageSR 2.0（本机模型包，照片与写实画面）；
 * - `lanczos`：插值放大；`generative`：生图模型重画。
 */
export type UpscaleImageModel =
  | 'photo'
  | 'anime'
  | 'illustration'
  | 'kandinsky'
  | 'upscayl-lite'
  | 'high-fidelity'
  | 'remacri'
  | 'ultramix-balanced'
  | 'ultrasharp'
  | 'waifu2x'
  | 'waifu2x-anime'
  | 'waifu2x-photo'
  | 'lanczos'
  | 'generative';
/** 放大倍数；1 是原尺寸修画质，只有 `kandinsky` 收（`UpscaleImageModelSpec.scales`）。 */
export type UpscaleImageScale = 1 | 2 | 3 | 4;
/** 多数模型能选的倍数（模型自己的见 `UpscaleImageModelSpec.scales`）。 */
export const UPSCALE_IMAGE_SCALES: readonly UpscaleImageScale[] = [2, 3, 4];

/** 一种超分模型的静态描述（界面、智能体工具与流程共用这一张表）。 */
export interface UpscaleImageModelSpec {
  engine: UpscaleImageEngine;
  /** 执行它的受管外部工具；`lanczos` 与 `generative` 只用 ffmpeg，null。 */
  tool: 'realesrgan-ncnn-vulkan' | 'waifu2x-ncnn-vulkan' | null;
  /** 另装的权重包（受管的数据包，§12.9）；工具自带权重时 null。 */
  pack: 'upscayl-models' | null;
  /** 权重名：Real-ESRGAN 是 `-n` 的名字（`realesr-animevideov3` 由工具按倍数补上 `-x2` 之类的后缀），waifu2x 是模型目录；没有权重时 null。 */
  weights: string | null;
  /**
   * 原生倍数：工具直接出这些倍数；别的倍数先放大到比它大的最小原生倍数，再由 ffmpeg 用 Lanczos 缩到目标尺寸（要有 ffmpeg）。
   * `lanczos` 是全部倍数；`generative` 是空的（按模型的尺寸出图，再由 ffmpeg 缩放到目标尺寸）。
   */
  native: readonly UpscaleImageScale[];
  /** 能选的倍数（`UpscaleImageParams.scale`）：多数是 `UPSCALE_IMAGE_SCALES`，`kandinsky` 另有 1。 */
  scales: readonly UpscaleImageScale[];
  /** 输出每边的上限（像素），按原生倍数那一步查（3 倍先放大 4 倍时按 4 倍）。 */
  maxSide: number;
  /** 能不能同时降噪（`UpscaleImageParams.denoise`）。 */
  denoise: boolean;
  /** 收不收「创意」（`UpscaleImageParams.creativity`）。 */
  creativity: boolean;
  /** 执行它的本机模型包的 family（`kandinsky-image-sr`，模型包的 `components.upscale.family`）；不是本机模型时 null。 */
  localFamily: string | null;
  /**
   * 权重的许可：`spdx` 是许可的 SPDX 标识，null 是来源没有声明；`commercialUse` 为 false 时不能商用，null 是没有声明。
   * 没有权重（`lanczos`）或由服务商的条款决定（`generative`）时整个是 null。
   */
  license: { spdx: string | null; commercialUse: boolean | null } | null;
}

/** 输出每边的上限（像素）：再大 PNG 编码与查看都不现实，也超出常见图片软件的上限。 */
export const UPSCALE_IMAGE_MAX_SIDE = 16384;
/** Kandinsky ImageSR 的输出每边上限：Model Worker 的上限（`maxOutputEdge`），再大逐块重建要几个小时。 */
export const UPSCALE_KANDINSKY_MAX_SIDE = 8192;
/** 「创意」（`UpscaleImageParams.creativity`）：0–8，缺省 4；越高越敢补细节，也越会改动文字与人脸。 */
export const UPSCALE_IMAGE_CREATIVITY = { min: 0, max: 8, default: 4 } as const;
/**
 * 不指定模型时用哪个（流程、智能体工具与界面同一条规则）：`kandinsky` 的本机模型包已下载、这台机器能跑时用它（Kandinsky ImageSR，
 * 细节最好），否则用 `photo`（Real-ESRGAN，不用先下载约 8 GB 的模型）。
 */
export function upscaleImageDefaultModel(localReady: boolean): UpscaleImageModel {
  return localReady ? 'kandinsky' : 'photo';
}
/** Kandinsky ImageSR 的一块（输出像素，见方）与相邻块在输入上的重叠（model-runtime 的 `kandinsky_sr::tiling`）。 */
export const UPSCALE_KANDINSKY_TILE = 1024;
const KANDINSKY_TILE_OVERLAP = 0.25;
/** 一块的实测耗时（秒）：Apple 芯片（MLX）约 5 秒，只有 CPU（candle）约 130 秒。 */
export const UPSCALE_KANDINSKY_TILE_SECONDS = { gpu: 5, cpu: 130 } as const;

const REALESRGAN_TOOL = 'realesrgan-ncnn-vulkan';
const WAIFU2X_TOOL = 'waifu2x-ncnn-vulkan';
const BSD3 = { spdx: 'BSD-3-Clause', commercialUse: true };
const MIT = { spdx: 'MIT', commercialUse: true };
const NON_COMMERCIAL = { spdx: 'CC-BY-NC-SA-4.0', commercialUse: false };
const UNSTATED = { spdx: null, commercialUse: null };
const BASE = { scales: UPSCALE_IMAGE_SCALES, maxSide: UPSCALE_IMAGE_MAX_SIDE, denoise: false, creativity: false, localFamily: null } as const;
const esrgan = (weights: string, native: readonly UpscaleImageScale[], license: UpscaleImageModelSpec['license']): UpscaleImageModelSpec => ({
  ...BASE,
  engine: 'realesrgan',
  tool: REALESRGAN_TOOL,
  pack: null,
  weights,
  native,
  license,
});
const upscayl = (weights: string, license: UpscaleImageModelSpec['license']): UpscaleImageModelSpec => ({
  ...esrgan(weights, [4], license),
  pack: 'upscayl-models',
});
const waifu2x = (weights: string): UpscaleImageModelSpec => ({ ...BASE, engine: 'waifu2x', tool: WAIFU2X_TOOL, pack: null, weights, native: [2, 4], denoise: true, license: MIT });

/** 每种超分模型的引擎、权重与许可；键的顺序是界面里的顺序（按引擎分组）。 */
export const UPSCALE_IMAGE_MODEL_SPECS: Readonly<Record<UpscaleImageModel, UpscaleImageModelSpec>> = {
  photo: esrgan('realesrgan-x4plus', [4], BSD3),
  anime: esrgan('realesr-animevideov3', [2, 3, 4], BSD3),
  illustration: esrgan('realesrgan-x4plus-anime', [4], BSD3),
  kandinsky: {
    ...BASE,
    engine: 'kandinsky',
    tool: null,
    pack: null,
    weights: 'Kandinsky-ImageSR-2.0',
    native: [1, 2, 4],
    scales: [1, 2, 3, 4],
    maxSide: UPSCALE_KANDINSKY_MAX_SIDE,
    creativity: true,
    localFamily: 'kandinsky-image-sr',
    license: MIT,
  },
  'upscayl-lite': upscayl('upscayl-lite-4x', UNSTATED),
  'high-fidelity': upscayl('high-fidelity-4x', { spdx: 'CC-BY-4.0', commercialUse: true }),
  remacri: upscayl('remacri-4x', NON_COMMERCIAL),
  'ultramix-balanced': upscayl('ultramix-balanced-4x', UNSTATED),
  ultrasharp: upscayl('ultrasharp-4x', NON_COMMERCIAL),
  waifu2x: waifu2x('models-cunet'),
  'waifu2x-anime': waifu2x('models-upconv_7_anime_style_art_rgb'),
  'waifu2x-photo': waifu2x('models-upconv_7_photo'),
  lanczos: { ...BASE, engine: 'lanczos', tool: null, pack: null, weights: null, native: [2, 3, 4], license: null },
  generative: { ...BASE, engine: 'generative', tool: null, pack: null, weights: null, native: [], license: null },
};
export const UPSCALE_IMAGE_MODELS = Object.keys(UPSCALE_IMAGE_MODEL_SPECS) as readonly UpscaleImageModel[];

/** 降噪强度：-1 不降噪，0 到 3 越来越强（waifu2x 的 `-n`）。 */
export type UpscaleImageDenoise = -1 | 0 | 1 | 2 | 3;
export const UPSCALE_IMAGE_DENOISE_LEVELS: readonly UpscaleImageDenoise[] = [-1, 0, 1, 2, 3];
/** 生成式放大时附加提示词的上限（按 Unicode 码点计）。 */
export const UPSCALE_IMAGE_PROMPT_MAX = 1000;

/** 这次放大要不要 ffmpeg 缩放：模型没有原生的这个倍数（`generative` 总要，`lanczos` 本身就是 ffmpeg）。 */
export function upscaleNeedsResize(model: UpscaleImageModel, scale: UpscaleImageScale): boolean {
  const spec = UPSCALE_IMAGE_MODEL_SPECS[model];
  return spec.engine !== 'lanczos' && !spec.native.includes(scale);
}

/** 本机工具实际放大的倍数：原生支持的就是它，否则比它大的最小原生倍数（之后缩小）；`lanczos` 与 `generative` 是 `scale`。 */
export function upscalePeakScale(model: UpscaleImageModel, scale: UpscaleImageScale): UpscaleImageScale {
  return UPSCALE_IMAGE_MODEL_SPECS[model].native.find((n) => n >= scale) ?? scale;
}

/** 这次放大会不会超出输出每边的上限（按原生倍数那一步查）。 */
export function upscaleTooLarge(model: UpscaleImageModel, scale: UpscaleImageScale, size: { width: number; height: number }): boolean {
  const peak = upscalePeakScale(model, scale);
  const max = UPSCALE_IMAGE_MODEL_SPECS[model].maxSide;
  return size.width * peak > max || size.height * peak > max;
}

/** 一维的块数（同 model-runtime 的 `tile_positions`）：不到一块按一块，否则按步长排、最后一块贴着末端。 */
function tilesAlong(length: number, tile: number, stride: number): number {
  if (length <= tile) return 1;
  let n = Math.ceil((length - tile) / stride);
  if ((n - 1) * stride + tile < length) n += 1;
  return n;
}

/** Kandinsky ImageSR 放大一张图要算几块：按原生倍数那一步切（3 倍按 4 倍），输入上每块边长 1024 ÷ 倍数、重叠 25%。 */
export function upscaleKandinskyTiles(scale: UpscaleImageScale, size: { width: number; height: number }): number {
  const side = UPSCALE_KANDINSKY_TILE / upscalePeakScale('kandinsky', scale);
  const stride = Math.max(1, Math.floor(side * (1 - KANDINSKY_TILE_OVERLAP)));
  return tilesAlong(Math.max(size.width, side), side, stride) * tilesAlong(Math.max(size.height, side), side, stride);
}

/** 这次放大要的外部工具（受管工具名，去重、按执行顺序）：执行的工具、权重包，要缩放或本身就是插值时还有 ffmpeg。 */
export function upscaleImageTools(model: UpscaleImageModel, scale: UpscaleImageScale): string[] {
  const spec = UPSCALE_IMAGE_MODEL_SPECS[model];
  const ffmpeg = spec.engine === 'lanczos' || spec.engine === 'generative' || upscaleNeedsResize(model, scale);
  return [spec.tool, spec.pack, ffmpeg ? 'ffmpeg' : null].filter((name): name is string => name !== null);
}

/**
 * 图片超分（`upscale-image`，架构设计 §7.9）：文件到文件，把每张图放大 `scale` 倍，输出 PNG，不建视频、不动原文件。引擎与
 * 模型见 `UpscaleImageModel`；模型没有原生的这个倍数时先放大到比它大的原生倍数，再由 ffmpeg 用 Lanczos 缩到目标尺寸（算力按
 * 原生倍数算），这时要有 ffmpeg。`generative` 按模型支持的尺寸出图：比例不同时先在四周补黑边、出图后裁掉，再缩放到目标尺寸。
 */
export interface UpscaleImageParams {
  /** 输入图片的绝对路径（PNG、JPEG、WebP，按文件头判断），1 到 50 张。 */
  inputs: string[];
  /** 放大倍数，默认 4；只能是这个模型的 `scales` 里的（1 只有 `kandinsky` 收）。 */
  scale?: UpscaleImageScale;
  /** 模型；不给时按 `upscaleImageDefaultModel`：本机的 Kandinsky ImageSR 能用时 `kandinsky`，否则 `photo`。 */
  model?: UpscaleImageModel;
  /** 降噪强度，只有能降噪的模型（waifu2x）收，默认 0；别的模型给了是 `invalid-request`。 */
  denoise?: UpscaleImageDenoise;
  /** 创意（`UPSCALE_IMAGE_CREATIVITY`，0–8），只有 `kandinsky` 收，默认 4；别的模型给了是 `invalid-request`。 */
  creativity?: number;
  /** `generative`：生图的 Provider 与模型（`imageModel` 是模型 ID）；不给时按默认值选能收参考图的模型。别的模型不收。 */
  provider?: string;
  imageModel?: string;
  /** `generative`：附加在内置提示词后面的说明（至多 `UPSCALE_IMAGE_PROMPT_MAX` 个字符）。别的模型不收。 */
  prompt?: string;
  /**
   * 输出目录，规则同 `TranscodeParams.outDir`。文件名是 `<源文件名>-upscaled-<倍数>x.png`（1 倍是 `<源文件名>-enhanced.png`），
   * 重名时加序号。
   */
  outDir?: string;
}

/** 图片超分完成时父任务的 `pipeline.summary`。 */
export interface UpscaleImageSummary {
  model: UpscaleImageModel;
  scale: UpscaleImageScale;
  /**
   * 执行器：引擎、执行的外部工具与版本（`generative` 时 null）、权重名与降噪强度（没有时 null）、Upscayl 权重包的版本、
   * 缩放用的 ffmpeg 的版本（不缩放时 null）；`generative` 时另记 Provider 与模型。`kandinsky` 时 `tool` 是 `model-worker`、
   * `version` 是 Worker 的版本，`model` 是 `{ providerId: 'local', modelId: <模型包> }`，`creativity` 是这次的创意（别的引擎 null）。
   */
  executor: {
    engine: UpscaleImageEngine;
    tool: string | null;
    version: string | null;
    weights: string | null;
    denoise: UpscaleImageDenoise | null;
    pack: { tool: 'upscayl-models'; version: string } | null;
    resize: { tool: 'ffmpeg'; version: string } | null;
    model: { providerId: string; modelId: string } | null;
    creativity: number | null;
  };
  /**
   * 每张图：源文件、源尺寸与输出尺寸、输出文件的绝对路径（与 `result.outputs` 一一对应）；`generative` 时 `modelSize` 是
   * 请求模型出图的尺寸（`WIDTHxHEIGHT`），其余是 null。
   */
  images: Array<{ source: string; width: number; height: number; outWidth: number; outHeight: number; file: string; modelSize: string | null }>;
  files: string[];
  /** 给人看的提醒（按当前语言生成）：例如源图带 EXIF 方向标记、输出按像素原样放大没有转正。 */
  warnings: string[];
}

/** 图片编辑的四个流程（架构设计 §7.9）：去除物体、去水印、重绘局部、扩展画面。 */
export type EditImageOp = 'erase' | 'watermark' | 'repaint' | 'expand';
export const EDIT_IMAGE_OPS: readonly EditImageOp[] = ['erase', 'watermark', 'repaint', 'expand'];
/** 补法：`fill` 是本机 ffmpeg 按四周像素填充（不用模型）；`model` 是能改图的图像模型（`referenceImages.edit`）。 */
export type EditImageMethod = 'fill' | 'model';
export const EDIT_IMAGE_METHODS: readonly EditImageMethod[] = ['fill', 'model'];
/** 扩图时原图放在新画布的哪里。 */
export type EditImageAnchor = 'top-left' | 'top' | 'top-right' | 'left' | 'center' | 'right' | 'bottom-left' | 'bottom' | 'bottom-right';
export const EDIT_IMAGE_ANCHORS: readonly EditImageAnchor[] = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'];

/**
 * 选区（原图像素，左上角为原点）：框与笔画（以 `radius` 为半径沿折线涂抹）的并集。批量去水印时按第一张图记，别的图按宽高的
 * 比例换算到自己的尺寸。
 */
export interface EditImageMask {
  boxes?: Array<{ x: number; y: number; width: number; height: number }>;
  strokes?: Array<{ radius: number; points: Array<[number, number]> }>;
}

/**
 * 扩图的新画布：给 `ratio`（`W:H`，只往缺的方向加、按 `anchor` 放原图，不裁原图）或 `margins`（四边各加多少像素）之一。
 */
export interface EditImageExpand {
  ratio?: string;
  anchor?: EditImageAnchor;
  margins?: { left: number; top: number; right: number; bottom: number };
}

/**
 * 图片编辑（`remove-object`、`remove-watermark`、`repaint-image`、`expand-image`，架构设计 §7.9）：文件到文件，输出 PNG，不建视频、
 * 不动原文件。`model` 补法只把选区周围的一块（至少 512 像素见方，扩图是整张新画布）送给图像模型，回来后只贴回选区（边缘羽化），
 * 选区之外的像素保持原样；扩图贴回的是新增的部分，原图原样保留。
 */
export interface EditImageParams {
  /** 输入图片的绝对路径（PNG、JPEG、WebP）。去水印 1 到 50 张，别的流程 1 张。 */
  inputs: string[];
  /** 选区；扩图不收，别的流程必须给。 */
  mask?: EditImageMask;
  /** 补法：去除物体默认 `model`，去水印默认 `fill`；重绘与扩图只有 `model`。 */
  method?: EditImageMethod;
  /** 重绘必须写改成什么；扩图可选（新增的部分画什么）；去除与去水印不收。 */
  prompt?: string;
  /** 扩图的新画布；扩图必须给。 */
  expand?: EditImageExpand;
  /** `model` 补法用的图像模型（同 `models.generateImage` 的 `provider` / `model`）；不给时用生图的默认模型。模型要能按提示词改图。 */
  provider?: string;
  model?: string;
  /** 输出目录，规则同 `TranscodeParams.outDir`。 */
  outDir?: string;
}

/** 图片编辑完成时父任务的 `pipeline.summary`。 */
export interface EditImageSummary {
  op: EditImageOp;
  method: EditImageMethod;
  /** 执行器：ffmpeg 的版本；`model` 补法另记 Provider 与模型。 */
  executor: { tool: 'ffmpeg'; version: string; providerId: string | null; modelId: string | null };
  /** 每张图：源文件、源尺寸、输出尺寸、选区在画面里的占比（扩图是新增部分的占比）、送去修补的那一块（`fill` 时 null）与输出文件。 */
  images: Array<{
    source: string;
    width: number;
    height: number;
    outWidth: number;
    outHeight: number;
    coverage: number;
    region: { x: number; y: number; width: number; height: number } | null;
    file: string;
  }>;
  files: string[];
  warnings: string[];
}

/** `pipelines.start` 提交图片编辑时的参数：`inputs` 的每一项可以是 Space 里的图片条目，规则同 `TranscodeStartParams`。 */
export type EditImageStartParams = Omit<EditImageParams, 'inputs'> & { inputs: Array<string | SpaceEntryInput> };

/** 翻译完成时父任务的 `pipeline.summary`。 */
export interface TranslateSummary {
  videoId: Id;
  /** 新写入的 `translation` 文档。 */
  documentId: Id;
  /** 译自的 `speech` 文档版本。 */
  source: { documentId: Id; revision: string };
  targetLanguage: string;
  unitCount: number;
  providerId: string;
  modelId: string;
  /** 用到的术语表；调用时没给、视频里也没启用时没有这个字段。 */
  glossary?: TranslateGlossaryUse;
  /** 目标语言的字幕层；没有这一步的旧记录没有这个字段。 */
  captions?: PipelineCaptionsSummary;
  /** 就地刷新（参数给了 `translationId`）时有：写成的版本、重译与去掉的单元、跟着更新的字幕文档。 */
  refresh?: TranslateRefreshSummary;
  /** 翻译记忆；关掉、就地刷新或旧记录没有这个字段。 */
  memory?: TranslateMemoryUse;
}

/** 就地刷新一份译文的结果（`TranslateSummary.refresh`）。 */
export interface TranslateRefreshSummary {
  /** 写入之后译文文档的版本。 */
  revision: string;
  /** 重译的句子（`s-<首词 ID>`）。 */
  sentences: Id[];
  /** 原句已经不在、这次去掉的译文单元。 */
  removedUnitIds: Id[];
  /** 跟着换了字幕条的字幕文档（从这份译文生成的）。 */
  captionDocumentIds: Id[];
  /** 写入的那笔事务，按它撤销（`videos.undo` 的 `{ transaction }`）。 */
  transactionId?: Id;
}

/**
 * 流程建立的字幕层（`transcribe`、`translate` 的 `summary.captions`，架构设计 §7.9）。`status`：
 * `created` 这次建了；`existing` 同一份文稿（译文）已经有字幕层，这一步记为 `skipped`，`documentId` 是已有的那份；
 * `disabled` 参数 `captions: false`；`not-on-timeline` 时间线上没有取用这个素材的片段，没有建；`empty` 没有可显示的字幕条。
 */
export interface PipelineCaptionsSummary {
  status: 'created' | 'existing' | 'disabled' | 'not-on-timeline' | 'empty';
  /** 字幕文档（`caption`）；没有时 null。 */
  documentId: Id | null;
  /** 新建的字幕条数；没有新建时 null。 */
  cueCount: number | null;
  /** 新建的一层是否显示在画面上（这个素材已经有原文字幕显示着时，新的原文字幕层以停用放上去）；没有新建时 null。 */
  enabled: boolean | null;
  /** 译文：是否双语显示。 */
  bilingual?: boolean;
  /** `created`：建字幕层的那笔事务，按它撤销（`videos.undo` 的 `{ transaction }`）。 */
  transactionId?: Id;
}

/**
 * 转录（`transcribe`，架构设计 §7.9）：解析目标（按需新建视频、导入本机媒体并放上时间线）→ 转写（提交一个 `transcribe`
 * Job 并等它完成；Job 自己把语音文档应用到视频）→ 建立字幕层。与 `models.transcribe` 提交的转写 Job 同名、不是一回事：
 * 流程是父 Job（`kind: 'pipeline'`），转写 Job 是它的一步提交的。视频里已有这个素材的转写时按 `destination` 决定落点：新建一部
 * 视频（缺省），或换用文稿（§6.6）；一部视频里不并存两份。
 */
export interface TranscribeParams {
  /** 已打开的视频。`pipelines.start` 也可以改给 `target`（`{ videoId }`、`{ entryId }` 或带 `media` 的 `{ create }`）。 */
  videoId: Id;
  /**
   * 要转写的素材；不给时取根序列主轨（`order` 最小、有音视频片段的画面轨，没有时音频轨）上唯一的那个素材：主轨上有几个素材时
   * 报 `TRANSCRIBE_ASSET_AMBIGUOUS`（`details.assetIds`），时间线上没有音视频片段时报 `TRANSCRIBE_ASSET_NOT_FOUND`。
   */
  assetId?: Id;
  /** 断言语言（BCP 47）；不给时自动检测，模型不会自动检测时（`languageRequired`）必须给。 */
  language?: string;
  /** 转写的 Provider 与模型；不给时用默认值（同 `models.transcribe`）。 */
  provider?: string;
  model?: string;
  /** 识别提示（同 `models.transcribe` 的 `hint`，至多 1200 字符）；视频里启用的转写术语表照样拼进去。 */
  hint?: string;
  /** 区分说话人（同 `models.transcribe` 的 `diarize`）；不给时按模型，能区分的区分。 */
  diarize?: boolean;
  /** 写法（同 `models.transcribe` 的 `style`），不给时 `verbatim`；`clean` 去掉口癖与说错重来，只有能写的模型收。 */
  style?: TranscriptStyle;
  /** 转写之后建立字幕层，默认 true；同一份文稿已有字幕层时跳过。 */
  captions?: boolean;
  /**
   * 视频已有这个素材的转写时的落点（工具与 CLI 叫 `target`）：`new-video`（缺省）在原视频所在的项目（或会话的来源目录）里
   * 新建一部视频、链接同一份素材，转写写进新视频；`replace` 换用文稿（§6.6）：一笔事务写已有文档的新版本并结转译文、
   * 字幕与配音。视频没有这个素材的转写时两种都直接写进它（摘要的 `target: 'first'`）。只配 `{ videoId }`、`{ entryId }` 目标。
   */
  destination?: TranscribeDestination;
  /** `new-video` 新建视频的名字；不给时「<原名> · 重新转录」。 */
  name?: string;
  /** `replace` 时各语言译文：`carry`（缺省）按视频格式规范 §5.3 结转，`discard` 不结转（译文留在旧版本上，配音计划不动）。 */
  translations?: 'carry' | 'discard';
  /**
   * 越过手工修改闸门（§6.6）：当前文稿的全文指纹与 `stages.asr` 不符（用户改过原文）时，`replace` 不给它就以
   * `TRANSCRIPT_EDITED` 拒绝。同意只绑定提交时的指纹：之后文稿又被改了，`transcribe` 一步照样以它失败。
   */
  acceptEdited?: boolean;
  /** 新字幕的 Studio 样式文档；只创建样式时使用，共用已有视频样式时保留原样。仅建字幕层时可给。 */
  captionStyle?: Record<string, unknown>;
}

/** 转录的落点（`TranscribeParams.destination`）。 */
export type TranscribeDestination = 'new-video' | 'replace';

/**
 * Space 里的一个条目作为输入（架构设计 §7.9「Space 条目作为输入」）：Runtime 在方法层按 Space 目录换成条目的文件路径。
 * 条目在回收站里是 `SPACE_ENTRY_TRASHED`，没有可读的文件（视频、来源不在了）是 `SPACE_ENTRY_NO_FILE`，种类不合用是
 * `SPACE_ENTRY_UNSUPPORTED`。
 */
export interface SpaceEntryInput {
  entryId: Id;
}

/**
 * 素材处理（`assets_process` 工具，架构设计 §7.9）：文件到文件的五种处理，每种一条流程（`FOOTAGE_PIPELINE_NAMES`），不建视频、不动原文件。
 * - `stabilize`：去抖。ffmpeg 带 libvidstab 时走 vid.stab 的两遍（检测、变换），没有时退回 ffmpeg 自带的 `deshake`，摘要里写明。
 * - `upscale`：视频超分。Real-ESRGAN 的 ncnn 版逐批处理帧。
 * - `interpolate`：插帧。RIFE 的 ncnn 版（rife-v4.6）；`slowmo` 帧率不变、时长乘倍数（不带声音），`smooth` 时长不变、帧率乘倍数。
 * - `match-color`：把画面的颜色对齐到一张参考（`color-transfer.ts`），烘成 3D LUT 由 ffmpeg 作用到整段；图片也收。
 * - `remove-background`：逐帧抠出主体（`vision-worker matte`，rembg 发布的权重）。视频输出带 alpha 的 ProRes 4444 MOV，图片输出 PNG。
 */
export type FootageOp = 'stabilize' | 'upscale' | 'interpolate' | 'match-color' | 'remove-background';
export const FOOTAGE_OPS: readonly FootageOp[] = ['stabilize', 'upscale', 'interpolate', 'match-color', 'remove-background'];

/** 每种处理的流程名。 */
export const FOOTAGE_PIPELINE_NAMES = {
  stabilize: 'stabilize-video',
  upscale: 'upscale-video',
  interpolate: 'interpolate-video',
  'match-color': 'match-color',
  'remove-background': 'remove-background',
} as const satisfies Readonly<Record<FootageOp, string>>;
export type FootagePipelineName = (typeof FOOTAGE_PIPELINE_NAMES)[FootageOp];

export type FootageStrength = 'low' | 'medium' | 'high';
export const FOOTAGE_STRENGTHS: readonly FootageStrength[] = ['low', 'medium', 'high'];

/** 视频超分的权重：`video` 是给视频做的轻量模型（realesr-animevideov3，有原生 2、3、4 倍），另两个慢得多，只有原生 4 倍（别的倍数放大后缩小）。 */
export type FootageUpscaleModel = 'video' | 'photo' | 'anime';
export const FOOTAGE_UPSCALE_SPECS: Readonly<Record<FootageUpscaleModel, { weights: string; native: readonly number[] }>> = {
  video: { weights: 'realesr-animevideov3', native: [2, 3, 4] },
  photo: { weights: 'realesrgan-x4plus', native: [4] },
  anime: { weights: 'realesrgan-x4plus-anime', native: [4] },
};
export const FOOTAGE_UPSCALE_MODELS = Object.keys(FOOTAGE_UPSCALE_SPECS) as readonly FootageUpscaleModel[];
export type FootageUpscaleScale = 2 | 3 | 4;

export type FootageInterpolateFactor = 2 | 3 | 4 | 8;
export const FOOTAGE_INTERPOLATE_FACTORS: readonly FootageInterpolateFactor[] = [2, 3, 4, 8];
export type FootageInterpolateMode = 'slowmo' | 'smooth';
export const FOOTAGE_INTERPOLATE_MODES: readonly FootageInterpolateMode[] = ['slowmo', 'smooth'];

export type FootageColorMethod = 'hm-mkl-hm' | 'mkl' | 'reinhard' | 'histogram';
export const FOOTAGE_COLOR_METHODS: readonly FootageColorMethod[] = ['hm-mkl-hm', 'mkl', 'reinhard', 'histogram'];

/**
 * 抠像的权重：`fast` 是 U²-Net 的轻量版（320²，快，Apache-2.0，默认）；`general` 是 IS-Net（1024²，慢约 4 倍，通常更干净）。IS-Net 的
 * 代码是 Apache-2.0，权重没有单独的许可，训练集 DIS5K 的条款只许可非商业的研究与教育，所以单独一个受管权重包，下载前的许可里写明。
 * 输入的归一化随权重不同。
 */
export type FootageMatteModel = 'fast' | 'general';
export const FOOTAGE_MATTE_SPECS: Readonly<
  Record<FootageMatteModel, { tool: string; file: string; side: number; mean: readonly [number, number, number]; std: readonly [number, number, number] }>
> = {
  fast: { tool: 'matte-models', file: 'u2netp.onnx', side: 320, mean: [0.485, 0.456, 0.406], std: [0.229, 0.224, 0.225] },
  general: { tool: 'matte-models-isnet', file: 'isnet-general-use.onnx', side: 1024, mean: [0.5, 0.5, 0.5], std: [1, 1, 1] },
};
export const FOOTAGE_MATTE_MODELS = Object.keys(FOOTAGE_MATTE_SPECS) as readonly FootageMatteModel[];

export interface FootageParams {
  /** 输入文件的绝对路径，1 到 20 个。`match-color` 与 `remove-background` 也收图片（PNG、JPEG、WebP），别的只收视频。 */
  inputs: string[];
  /** 只处理源文件里的这一段（秒）；不给时整段。图片不收。 */
  start?: number;
  end?: number;
  /** 输出目录，规则同 `TranscodeParams.outDir`。文件名是 `<源文件名>-<处理>`，重名时加序号。 */
  outDir?: string;
  /** `stabilize`：去抖的强度，默认 `medium`。 */
  strength?: FootageStrength;
  /** `upscale`：倍数，默认 2。 */
  scale?: FootageUpscaleScale;
  /** `upscale`：权重，默认 `video`。 */
  model?: FootageUpscaleModel;
  /** `interpolate`：倍数，默认 2。 */
  factor?: FootageInterpolateFactor;
  /** `interpolate`：默认 `slowmo`。 */
  mode?: FootageInterpolateMode;
  /** `match-color`：参考（图片或视频的绝对路径），必填。 */
  reference?: string;
  /** `match-color`：参考是视频时取哪一刻（秒），默认中点。 */
  referenceAt?: number;
  /** `match-color`：默认 `hm-mkl-hm`。 */
  method?: FootageColorMethod;
  /** `match-color`：和原色的混合比例（0–1），默认 1。 */
  amount?: number;
  /** `remove-background`：权重，默认 `fast`。 */
  matteModel?: FootageMatteModel;
  /** `remove-background`：和上一帧混合的比例（0–0.95），压住 alpha 的闪烁，默认 0.3。图片不用。 */
  temporal?: number;
}

/** 素材处理完成时父任务的 `pipeline.summary`。 */
export interface FootageSummary {
  op: FootageOp;
  /** 执行者：引擎（`vidstab`、`deshake`、`realesrgan`、`rife`、`lut3d`、`matte`）、工具与版本、权重或方法。 */
  executor: { engine: string; tool: string; version: string; weights: string | null };
  items: Array<{
    source: string;
    file: string;
    width: number;
    height: number;
    outWidth: number;
    outHeight: number;
    /** 输出的时长与帧数；图片是 null。 */
    durationSec: number | null;
    frames: number | null;
    /** `remove-background`：alpha 过半的像素占整帧的平均比例；别的处理没有。 */
    coverage?: number;
  }>;
  files: string[];
  warnings: string[];
  /** `warnings` 每一条的消息引用（message-ref.ts），同样的次序：界面按读者当前的语言重新生成。 */
  warningRefs?: MessageRef[];
}

/**
 * 分轨（`separate-audio`，架构设计 §7.9）：把一个音视频文件的第一条音轨交给本机的分离模型（HTDemucs 系、Stem Fission 等），写成 WAV，文件到文件，
 * 不建视频。`vocals` 是人声与伴奏两轨；`four` 另把伴奏拆成鼓、贝斯与其他（只有能出这几轨的模型收，否则以 `SEPARATION_STEMS_UNSUPPORTED` 拒绝）。
 */
export type SeparateAudioStems = 'vocals' | 'four';
export const SEPARATE_AUDIO_STEMS: readonly SeparateAudioStems[] = ['vocals', 'four'];

export interface SeparateAudioParams {
  /** 输入文件的绝对路径，1 到 20 个。 */
  inputs: string[];
  /** 默认 `vocals`。 */
  stems?: SeparateAudioStems;
  /** 分离模型（本机模型包的 ID）；不给时按默认值选。 */
  model?: string;
  /** 输出目录，规则同 `TranscodeParams.outDir`。文件名是 `<源文件名>-<轨>.wav`，重名时加序号。 */
  outDir?: string;
}

/** 分轨完成时父任务的 `pipeline.summary`。 */
export interface SeparateAudioSummary {
  stems: SeparateAudioStems;
  executor: { providerId: string; modelId: string };
  items: Array<{ source: string; durationSec: number; files: Partial<Record<'vocals' | 'background' | 'drums' | 'bass' | 'other', string>> }>;
  files: string[];
}

/**
 * `pipelines.start` 提交 `transcode` 时的参数：`inputs` 的每一项可以是 Space 条目（视频文件、成片、音频），Runtime 在方法层
 * 换成文件路径后冻结，冻结的 `params` 里只有路径。
 */
export type TranscodeStartParams = Omit<TranscodeParams, 'inputs'> & { inputs: Array<string | SpaceEntryInput> };

/** `pipelines.start` 提交 `upscale-image` 时的参数：`inputs` 的每一项可以是 Space 里的图片条目，规则同 `TranscodeStartParams`。 */
export type UpscaleImageStartParams = Omit<UpscaleImageParams, 'inputs'> & { inputs: Array<string | SpaceEntryInput> };

/** `pipelines.start` 提交 `translate-subtitles` 时的参数：`input` 可以是 Space 里的字幕条目（.srt、.vtt），规则同上。 */
export type TranslateSubtitlesStartParams = Omit<TranslateSubtitlesParams, 'input'> & { input: string | SpaceEntryInput };

/**
 * 只给文件的转录（`transcribe` 流程不给 `videoId` / `target`，架构设计 §7.9）：转写一个本机媒体文件，把
 * `<源文件名>.txt` 与 `.srt` 写到保存位置，不建视频、不建字幕层。不收 `assetId`、`diarize` 与 `captions`。
 */
export interface TranscribeFileParams {
  /** 媒体文件的绝对路径，或 Space 里的文件条目（音频、视频文件）。 */
  file: string | SpaceEntryInput;
  /** 输出目录的绝对路径，不存在时创建；不给时是保存位置（同 `TranscodeParams.outDir`）。 */
  outDir?: string;
  language?: string;
  provider?: string;
  model?: string;
  hint?: string;
  style?: TranscriptStyle;
}

/** 只给文件的转录完成时父任务的 `pipeline.summary`；`result.outputs` 是写出的 TXT 与 SRT（带 `path`）。 */
export interface TranscribeFileSummary {
  /** 转写的源文件。 */
  file: string;
  /** 写出的文稿：`<源文件名>.txt` 与 `.srt`，重名时一起加序号，不覆盖。 */
  files: string[];
  transcribeJobId: Id;
  /** 断言的或检测到的语言；没有时 null。 */
  language: string | null;
  providerId: string;
  modelId: string;
}

/** 转录完成时父任务的 `pipeline.summary`。 */
export interface TranscribeSummary {
  videoId: Id;
  /** 这次新建了视频（`target.create`）。 */
  createdVideo: boolean;
  assetId: Id;
  /** 转写这一步提交的 `transcribe` Job。 */
  transcribeJobId: Id;
  /** 新写入的 `speech` 文档。 */
  documentId: Id;
  /** 文档里的语言（断言的或检测到的）；没有时 null。 */
  language: string | null;
  providerId: string;
  modelId: string;
  /** 落点：`new-video` 新建了视频，`replace` 换用了文稿，`first` 原来没有这个素材的转写、直接写进去。 */
  target: 'new-video' | 'replace' | 'first';
  /** `new-video`：新建的视频（`videoId` 与它相同）；别的落点 null。 */
  newVideo: { videoId: Id; name: string } | null;
  /** `replace`：换用之前的文稿版本与可撤销的事务（`videos.undo` 的 `{ transaction }`）；别的落点 null。 */
  replaced: { documentId: Id; previousVersion: string; transactionId: Id | null } | null;
  /** `replace` 时各语言译文的结转（视频格式规范 §5.3）；没有结转时为空。 */
  translations: TranscriptCarryTranslation[];
  /** `replace` 时按时间重锚的 pin：重锚上的与锚不上（`orphaned`）的处数；别的落点 null。 */
  captionPins: { reanchored: number; orphaned: number } | null;
  /** `replace` 时各语言配音计划的结转（视频格式规范 §7.2）；没有结转时为空。 */
  dubs: TranscriptCarryDub[];
  /** 新文稿区分出的说话人数（没区分时 0）；读不出文稿的概要时 null。 */
  speakerCount: number | null;
  captions: PipelineCaptionsSummary;
}

/** 换用文稿时一种语言的译文结转：保留的句数（其中已审的）、过期的与新句没配上的（也记为过期）。 */
export interface TranscriptCarryTranslation {
  language: string;
  /** 译文文档（同一份文档的新版本）。 */
  documentId: Id;
  kept: number;
  keptReviewed: number;
  stale: number;
  unmatched: number;
}

/** 换用文稿时一种语言的配音计划结转：保留的与过期的单元数。 */
export interface TranscriptCarryDub {
  language: string;
  /** 配音计划文档（同一份文档的新版本）。 */
  documentId: Id;
  kept: number;
  stale: number;
}

/** 换用文稿那笔事务的影响（摘要的 `translations`、`captionPins`、`dubs`；也记在文稿的 `extensions['baocut.transcriptSwitch']`）。 */
export interface TranscriptSwitchImpact {
  translations: TranscriptCarryTranslation[];
  captionPins: { reanchored: number; orphaned: number };
  dubs: TranscriptCarryDub[];
}

/** 下载工具能读取 Cookie 的浏览器（yt-dlp `--cookies-from-browser` 的取值）。 */
export const LINK_COOKIE_BROWSERS = ['chrome', 'edge', 'firefox', 'safari', 'brave', 'chromium', 'opera', 'vivaldi', 'whale'] as const;
export type LinkCookieBrowser = (typeof LINK_COOKIE_BROWSERS)[number];

/**
 * 网站登录的设置（`downloads.cookieBrowsers`，设置 › 视频下载）：`all` 是所有检测到的浏览器（之后新检测到的也算在内）；
 * 列表是勾选的浏览器；空列表是匿名下载。每次下载开始时按当时的检测结果展开成浏览器列表（`resolveCookieBrowsers`），冻结进那一次下载。
 */
export type CookieBrowsersSetting = 'all' | LinkCookieBrowser[];

/** 设置 › 视频下载在界面里的地址：网站要求登录、Cookie 读不到时，错误的 `details.settingsHref` 与智能体的设置链接都指向它。 */
export const DOWNLOADER_SETTINGS_HREF = '/settings/downloader';

/**
 * 从链接导入（`link-import`，架构设计 §7.9）：用受管的下载工具（yt-dlp，§12.9）把一个视频页面的媒体下载到指定目录，
 * 可选地导入一个视频（`target`：已有的，或新建的并放上时间线）、再提交转写。下载工具要已安装并得到用户同意，否则
 * `pipelines.start` 以 `conflict`（`TOOL_NOT_INSTALLED` / `TOOL_CONSENT_REQUIRED`）拒绝。
 *
 * 下载位置：设置了 `downloads.directory` 时使用该目录，否则使用运行下载的主机的 `~/Downloads`。
 * 无视频目标时，转录 TXT/SRT 与视频写入同一下载目录。可选 projectId 仅决定转录结果的项目归属，不改变文件路径。提交时冻结。
 */
export interface LinkImportParams {
  /** 视频页面的链接：只接受 `http(s)://`，不接受本机、链路本地与内网地址。 */
  url: string;
  projectId?: Id;
  conversationId?: Id;
  /** 下载之后导入这个已打开的视频（链接素材，文件留在下载目录里）。等同 `target: { videoId }`。 */
  videoId?: Id;
  /**
   * 导入的目标（见 `PipelineVideoTarget`）：`create` 在项目或会话的来源目录里新建视频（不带 `media`，媒体是下载的结果；
   * 名字默认取页面标题），导入之后放上主轨、从 0 开始、覆盖整段媒体；同时给的 `projectId`、`conversationId` 要与它一致。
   * 不给目标时只下载：`result.outputs[0].artifactId` 是下载的文件的内容摘要，之后智能体可以按它导入视频。
   */
  target?: PipelineVideoTarget;
  /** 只下载音频。 */
  audioOnly?: boolean;
  /**
   * 只下载原片的这几段（秒，`0 ≤ start < end`，至多 20 段）：每段单独下载（yt-dlp `--download-sections` 与
   * `--force-keyframes-at-cuts`，切点重新编码出关键帧）、单独发布成文件、作为独立素材导入，素材来源 `source.section` 记下原片区间。
   * 元数据有时长时 `end` 不能超过它（解析之后以 `LINK_SECTION_OUT_OF_RANGE` 失败）。不能与 `transcribe`、`subtitleLanguages` 同时给。
   * 不给时下载整条。
   */
  sections?: LinkDownloadSection[];
  /**
   * 本次下载显式使用哪些浏览器的登录信息（不重复，按尝试的顺序）；不给或空时匿名。解析链接时按顺序逐个用：读不到这个浏览器的
   * Cookie、或网站仍要求登录时换下一个，别的失败（网络、磁盘、不支持、工具过旧）不换；用上的那个记在结果的 `cookieBrowser`，
   * 下载沿用它。不保存 Cookie 内容。
   */
  cookieBrowsers?: LinkCookieBrowser[];
  /** 旧写法：只用一个浏览器，等同 `cookieBrowsers: [它]`；不能与 `cookieBrowsers` 同时给。 */
  cookieBrowser?: LinkCookieBrowser;
  /** 一并下载的字幕语言（例如 `en`、`zh-Hans`）；不给时不下载字幕。字幕作为文件放在媒体旁边，不导入视频。 */
  subtitleLanguages?: string[];
  /** 下载后转写；不给视频目标时输出独立文稿与 SRT，不新建视频。 */
  transcribe?: boolean;
  /** 转写的断言语言（BCP 47）；不给时自动检测，模型不会自动检测时（`languageRequired`）必须给。只与 `transcribe` 一起给。 */
  language?: string;
  /** 转写的 Provider 与模型；不给时用默认值（同 `TranscribeParams`）。只与 `transcribe` 一起给。 */
  provider?: string;
  model?: string;
  /** 识别提示（同 `TranscribeParams.hint`，至多 1200 字符）。只与 `transcribe` 一起给。 */
  hint?: string;
  /** 区分说话人（同 `TranscribeParams.diarize`）。只与 `transcribe` 和视频目标一起给（独立文稿不区分）。 */
  diarize?: boolean;
  /** 写法（同 `TranscribeParams.style`）。只与 `transcribe` 一起给。 */
  style?: TranscriptStyle;
  /**
   * 转写之后建立字幕层（与 `TranscribeParams.captions` 同一步），默认 false：`download` 只转写，`transcribe` 给链接时打开。
   * 只与 `transcribe` 和视频目标一起给。
   */
  captions?: boolean;
  /**
   * 文件放在哪里：`downloads`（默认）是下载目录（设置 `downloads.directory`，否则主机的下载文件夹）；`project` 是归属项目
   * （`projectId`、导入的视频或新建视频所在的项目）里的 `downloads/`，归属是不属于项目的会话或没有归属时仍用下载目录。
   */
  saveTo?: 'downloads' | 'project';
  /**
   * 文件放进这个目录（本机绝对路径，不存在时创建），代替 `saveTo` 选的目录，与 `saveTo` 不能同时给；导入视频时素材链到这里。
   * 提交时建好、确认能写（不能写时 `conflict`，`OUTPUT_DESTINATION_UNAVAILABLE`，不建任务），冻结在任务里。
   */
  outDir?: string;
}

/** 从链接下载的一段：原片的起止（秒）。 */
export interface LinkDownloadSection {
  start: number;
  end: number;
}

/** 从链接导入完成时父任务的 `pipeline.summary`。 */
export interface LinkImportSummary {
  /** 脱敏之后的链接（规则见架构设计 §7.9）。 */
  url: string;
  /** 解析出的元数据（来自下载工具，可能缺）。 */
  title: string | null;
  platform: string | null;
  uploader: string | null;
  durationSec: number | null;
  /** 视频简介，截到 1200 个字符（素材来源 `source.description` 里是完整的，最多 20000）；没有时 null。之前的版本没有这个字段。 */
  description?: string | null;
  /** 平台给的结构化章节（`chapters[]`）的条数；没有时 0。简介里的时间戳大纲不算在内。之前的版本没有这个字段。 */
  sourceChapters?: number;
  /** 下载得到的文件（绝对路径）：媒体，与字幕。分段下载时 `media` 是第一段。 */
  files: { media: string; subtitles: string[] };
  /** 分段下载（`sections`）时每段的原片区间、文件与导入的素材（没有导入时 null），按给的顺序；整条下载时没有。之前的版本没有这个字段。 */
  sections?: Array<LinkDownloadSection & { media: string; assetId: Id | null }>;
  tool: { name: string; version: string; source: string };
  /** 实际用上的浏览器 Cookie；匿名下载时 null。之前的版本没有这个字段。 */
  cookieBrowser?: LinkCookieBrowser | null;
  downloadedAt: string;
  /** 导入的视频与素材（分段下载时是第一段的）；没有导入时 null。 */
  videoId: Id | null;
  assetId: Id | null;
  /** 视频是这次新建的（`target.create`）；之前的版本没有这个字段。 */
  createdVideo?: boolean;
  /** 提交的转写任务；没有转写时 null。 */
  transcribeJobId: Id | null;
  /** 无视频目标的转录文件（TXT、SRT）。 */
  transcriptFiles?: string[];
  /** 转写写进视频的文稿；没有转写到视频里时没有。之前的版本没有这个字段。 */
  documentId?: Id | null;
  /** 写进视频的文稿区分出的说话人数（没区分时 0，读不出文稿的概要时 null）；没有转写到视频里时没有。之前的版本没有这个字段。 */
  speakerCount?: number | null;
  /** 字幕层（`captions` 打开时）；没打开时没有这个字段。 */
  captions?: PipelineCaptionsSummary;
}

/** 翻译配音对原声的处理：配音响起时压低（`duck`，默认）、静音（`mute`）、不动（`keep`）。 */
export type DubOriginalAudio = 'duck' | 'mute' | 'keep';

/**
 * 翻译配音（`dub`，架构设计 §7.9）：缺译文时先翻译（与 `translate` 同一份实现）→ 核对译文与原文的当前版本 →
 * 可选的人声与背景分离（没有配置时跳过）→ 逐句合成 → 时间对齐 → 在一笔编辑事务里作为一组配音应用（视频格式规范 §7.2）。
 * 给定的配音（视频里已有的配音轨）不会被自动改成语音合成：流程每次都新增一组配音，不替换已有的。
 */
export interface DubParams {
  /** 已打开的视频。`pipelines.start` 也可以改给 `target`（`{ videoId }` 或 `{ entryId }`，见 `PipelineTargetParams`）。 */
  videoId: Id;
  /** 源 `speech` 文档；不给时取视频里唯一的一份，给了 `translationId` 时取译文的来源。 */
  documentId?: Id;
  /** 目标语言（BCP 47）。给了 `translationId` 时可以不给（取译文的语言），给了就要与译文一致。 */
  targetLanguage?: string;
  /** 已有的 `translation` 文档；不给时先翻译（新增一份译文文档）。 */
  translationId?: Id;
  /**
   * 音色：模型的预置音色或账号里的音色 ID，或用户库里的 `library:<id>`（要有这个 Provider 上的有效克隆）。不给时用模型的默认音色。
   * 视频里给说话人绑定了音色（`library.setVideoSelection` 的 `speakerVoices`）时，那位说话人的句子用绑定的；这里的只用于没有绑定的说话人。
   */
  voice?: string;
  /** 语音合成的 Provider 与模型；不给时用语音合成的默认值（架构设计 §6.2）。 */
  provider?: string;
  model?: string;
  /** 缺译文时翻译用的文本模型、推理强度、风格提示、术语表与批大小（同 `translate`）。 */
  textProvider?: string;
  textModel?: string;
  textEffort?: TextEffort;
  style?: string;
  glossary?: GlossaryEntry[];
  glossaries?: { id: Id; version?: number }[];
  batchSize?: number;
  /** 原声怎么处理，默认 `duck`。 */
  originalAudio?: DubOriginalAudio;
  /** `duck` 时压低多少 dB（1–60，默认 18）。 */
  duckDb?: number;
  /** 先把原声分离成人声与背景（`separateAudio`）；没有配置分离能力时这一步跳过（`skipped`），如实报告。 */
  separateBackground?: boolean;
  /**
   * 句级重配：只重新合成已有一组配音里的这几句，写回原来那一组（同一条配音轨、同一份配音计划的新版本），不新建一组、不动别的句。
   * 译文、语言、Provider、模型与音色都取自这一组的配音计划，所以不能同时给 `translationId`、`targetLanguage`、`documentId`、
   * `voice`、`provider`、`model`、翻译用的参数与原声的处理（`invalid-request`）。见 `DubRegroup`。
   */
  regroup?: DubRegroup;
}

/** 一句配音在时间线上的结果：`fit` 原样放下，`tempo` 加速后放下，`extended` 加速到上限后占用之后的静音，`overlong` 放不下（没有放）。 */
export type DubFitStatus = 'fit' | 'tempo' | 'extended' | 'overlong';

/** 翻译配音完成时父任务的 `pipeline.summary`。 */
export interface DubSummary {
  videoId: Id;
  language: string;
  /** 用的译文：已有的，或这次新翻译写入的（`created: true`）。 */
  translation: { documentId: Id; revision: string; created: boolean };
  /** 新写入的配音计划（`dubbing-plan`）、配音轨与这一组配音的 ID（实例的 `extensions['baocut.dub'].groupId`）。 */
  planDocumentId: Id;
  trackId: Id;
  groupId: string;
  units: {
    /** 译文的句数。 */
    total: number;
    /** 放上时间线的句数。 */
    placed: number;
    /** 译文过期（原文改过或标成 `stale`）没有合成的句数。 */
    stale: number;
    /** 原句已经不在时间线上（整句剪掉了），没有放的句数。 */
    offTimeline: number;
    tempo: number;
    extended: number;
    overlong: number;
    /** 说话人绑定的音色不可用（克隆过期或缺失、撤回了授权声明、库里删了），没有合成的句数。 */
    voiceUnavailable: number;
  };
  /** 过期的句子（译文单元 ID）。 */
  staleUnits: Id[];
  /** 音色不可用、没有合成的句子：哪位说话人、绑定的哪个音色、为什么（错误码与 `stale`、`missing` 之类的原因）。 */
  voiceUnavailableUnits: Array<{ unitId: Id; speakerId: string; voice: string; code: string; reason: string }>;
  /** 各说话人用的音色：`video` 是视频里的绑定，`params` 是参数 `voice`，`default` 是模型的默认音色；不可用时 `available: false`。 */
  speakers: Array<{ speakerId: string | null; voice: string; voiceSource: DubVoiceSource; available: boolean; units: number }>;
  /** 放不下的句子：超出下一句的起点多少秒。 */
  overlongUnits: Array<{ unitId: Id; overflowSeconds: number }>;
  synthesis: {
    providerId: string;
    modelId: string;
    voice: string;
    /** 合成调用、重发与失败的次数；`reused` 是重试时复用之前合成结果的句数。 */
    calls: number;
    retries: number;
    failures: number;
    reused: number;
  };
  originalAudio: DubOriginalAudio;
  /** 人声与背景分离：完成、没有要求，或要求了但没有配置（跳过）。 */
  separation: 'completed' | 'not-requested' | 'not-configured';
  /** 这次翻译用到的术语表（缺译文、先翻译时）。 */
  glossary?: TranslateGlossaryUse;
  /** 句级重配（`params.regroup`）时：每句的结果。没有重配时没有。 */
  regroup?: DubRegroupSummary;
}

/**
 * 句级重配的参数（`DubParams.regroup`）。
 *
 * - `groupId`：已有的一组配音（实例的 `extensions['baocut.dub'].groupId`、配音计划的 `summary.groupId`）；
 * - `units`：要重配的译文单元 ID（1–200 个，不重复），都要在这一组的计划与译文里；
 * - `seed`：合成的种子。`'new'`（默认）在提交时随机取一个；给数字时原样用（0–4294967295 的整数）。模型不接受种子时
 *   `'new'` 记为 `null`、给数字以 `invalid-request` 拒绝。
 */
export interface DubRegroup {
  groupId: string;
  units: Id[];
  seed?: 'new' | number;
}

/** 冻结的句级重配（父任务的 `pipeline.params.regroup`）：界面据此知道哪一组的哪几句在重配。 */
export interface FrozenDubRegroup {
  groupId: string;
  units: Id[];
  /** 这一组的配音计划与配音轨。 */
  planDocumentId: Id;
  trackId: Id;
  /** 实际用的种子；模型不接受种子时 `null`。 */
  seed: number | null;
}

/**
 * 句级重配每句的结果：`replaced` 新的一版放上时间线、成为当前版本；`overlong` 合成了但放不下，旧的那一版留着；
 * `stale` 译文过期没有合成；`voice-unavailable` 音色不可用没有合成；`off-timeline` 原句不在时间线上。
 */
export type DubRegroupUnitStatus = 'replaced' | 'overlong' | 'stale' | 'voice-unavailable' | 'off-timeline';

export interface DubRegroupSummary {
  seed: number | null;
  units: Array<{ unitId: Id; status: DubRegroupUnitStatus; take: number | null; seed: number | null }>;
}

/**
 * 配音计划里一句的一个版本（`units[].extensions['baocut.dub'].takes[]`，句级重配追加）。当前版本是同一处的 `take`；
 * 实例的 `extensions['baocut.dub']` 也记着 `take` 与 `seed`。切换版本是一笔编辑：删掉这句的实例、用那一版的素材放回原处、
 * 写配音计划的新版本（`take` 改成那一版）。
 */
export interface DubPlanTake {
  /** 第几版，从 1 开始。 */
  k: number;
  seed: number | null;
  /** 放上时间线的音频（变速之后的）产物；素材的 `provenance.source.artifactId` 与它相同。 */
  artifactId: string | null;
  /** 这一版的素材（知道时记下；当前版本的素材以实例为准）。 */
  assetRef?: { id: Id; revision: string };
  samples: number | null;
  sampleRate: number | null;
  fit: Exclude<DubFitStatus, 'overlong'> | null;
  tempo: number | null;
  /** 这一版没放上时间线时：放不下超出的秒数。 */
  overflowSeconds?: number;
  /** 合成用的译文。 */
  text: string | null;
  /** 产生这一版的流程（父任务）；旧计划补记的第 1 版是那次配音。 */
  jobId: Id | null;
  at: string | null;
}

/** 一句配音的音色从哪来：视频里的说话人绑定、流程参数 `voice`，或模型的默认音色。 */
export type DubVoiceSource = 'video' | 'params' | 'default';

/**
 * 字幕文件的翻译（`translate-subtitles`，架构设计 §7.9）：一个 SRT 或 WebVTT 文件 → 同样条数、同样时间码的译文字幕文件。
 * 文件到文件，不碰视频；由流程逐批调用文本生成完成，文本模型没有配置时以 `CAPABILITY_NOT_CONFIGURED` 拒绝，不改交智能体。
 * 读不准的文件启动时就拒绝（`SUBTITLE_FILE_INVALID`、`SUBTITLE_FILE_TOO_LARGE`），不建任务。字幕文本按 `transcript` 数据授权。
 */
export interface TranslateSubtitlesParams {
  /** 字幕文件的绝对路径（`.srt` 或 `.vtt`；不超过 4 MiB、10000 条）。 */
  input: string;
  /** 目标语言（BCP 47）。 */
  targetLanguage: string;
  /** 源语言（BCP 47）；不给时由模型判断。用于提示词与库里术语表的语言匹配。 */
  sourceLanguage?: string;
  style?: string;
  glossary?: GlossaryEntry[];
  /** 用户库里的翻译用术语表（同 `TranslateParams.glossaries`；没有视频，没有视频里启用的可合）。 */
  glossaries?: { id: Id; version?: number }[];
  provider?: string;
  model?: string;
  /** 推理强度（同 `TranslateParams.effort`）。 */
  effort?: TextEffort;
  /** 每批的条数，默认 20。 */
  batchSize?: number;
  /** 输出格式；不给时与输入相同。 */
  format?: 'srt' | 'vtt';
  /** 双语：每条原文在上、译文在下。默认 false（只有译文）。 */
  bilingual?: boolean;
  /**
   * 输出目录的绝对路径，不存在时创建；不给时是保存位置（同 `TranscodeParams.outDir`）。文件名
   * `<原名>.<目标语言>[.bilingual].<格式>`，重名时加序号，不覆盖。
   */
  outDir?: string;
}

/** 字幕文件的翻译完成时父任务的 `pipeline.summary`。 */
export interface TranslateSubtitlesSummary {
  /** 源文件的绝对路径、格式与内容摘要。 */
  source: { path: string; format: 'srt' | 'vtt'; contentHash: string };
  /** 输出文件的绝对路径（与 `result.outputs[0].path` 相同）。 */
  file: string;
  format: 'srt' | 'vtt';
  bilingual: boolean;
  targetLanguage: string;
  sourceLanguage: string | null;
  /** 字幕条数（输入输出相同），其中送去翻译的条数（文本为空的条原样保留）。 */
  cueCount: number;
  translatedCount: number;
  /** 原文带行内标记（`<i>`、`{\an8}`、VTT 的 `<c>` 等）的条数：输出里这些标记去掉了。 */
  markupStripped: number;
  /** VTT 转 SRT 时丢掉的 cue settings 条数与 NOTE、STYLE、REGION 块数。 */
  droppedSettings: number;
  droppedBlocks: number;
  providerId: string;
  modelId: string;
  glossary?: TranslateGlossaryUse;
}

/**
 * 识别说话人（`speakers`，架构设计 §6.6）：给视频里已有的一份转写按声纹重新区分说话人，不重新转写。本机的「说话人区分」
 * 模型包区分，结果先做成提案（`SpeakersSummary`），不改视频；用户确认后用 `edits.applySpeakers` 应用，一笔可撤销的编辑。
 * 「说话人区分」模型包没装好时以 `conflict`（`MODEL_UNAVAILABLE`，`details.bundle` 是它的状态）拒绝。
 */
export interface SpeakersParams {
  videoId: Id;
  /** 要区分的 `speech` 文档；视频里只有一份时可以不给。 */
  documentId?: Id;
}

/** 提案里的一段试听：这位说话人的一句，`start` / `end` 是转写正文 `timescale` 下的素材时间刻度。 */
export interface SpeakerClip {
  sentenceId: Id;
  start: number;
  end: number;
  text: string;
}

/** 提案里的一位说话人（应用后的样子）。已有的说话人保留 ID 与名字；新的是 `spk-<n>`「说话人 n」。 */
export interface ProposedSpeaker {
  id: Id;
  name: string;
  /** 转写里原来没有的说话人。 */
  isNew: boolean;
  words: number;
  /** 这位说话人的词的总时长（秒）。 */
  seconds: number;
  sentences: number;
  clips: SpeakerClip[];
}

/** 识别说话人完成时父任务的 `pipeline.summary`：提案，还没应用。 */
export interface SpeakersSummary {
  videoId: Id;
  /** 区分的 `speech` 文档与版本：应用时文稿还得是这一版。 */
  source: { documentId: Id; revision: string };
  /** 转写正文的 `timescale`（试听片段的刻度）。 */
  timescale: number;
  /** 按在文稿里第一次出现的次序。 */
  speakers: ProposedSpeaker[];
  /** 换说话人的词数；0 表示与现状相同，应用只改名字。 */
  relabeled: number;
  /** 应用时按新的说话人边界重切的译文条数（各语言相加），不重新翻译。 */
  translationsSplit: number;
  /** 不是当前格式、应用时不重切的译文文档（它们的句子会对不上，标过期）。 */
  skippedTranslations: number;
  /** 提案的产物（`edits.applySpeakers` 读它）。 */
  proposalArtifactId: Id;
  /** 执行区分的本机模型包与区分本身的用时（毫秒）。 */
  bundleId: string;
  diarizeMs: number;
}

/**
 * `edits.applySpeakers`：把识别说话人的提案应用到视频（一笔编辑事务，`edits.undo` 撤销）。`names` 是确认页改过的名字
 * （说话人 ID → 名字），没给的用提案里的。文稿或它的译文在识别之后改过时以 `conflict`（`STALE_JOB_INPUT`）拒绝：重新识别。
 */
export interface ApplySpeakersParams {
  videoId: Id;
  /** 识别说话人的父任务。 */
  jobId: Id;
  names?: Record<Id, string>;
  commandId: Id;
}

/**
 * AI 工具的「直接调模型」（`ai-tool`，产品设计 §5.10）：不经过对话，把提示词与这个视频的上下文（文稿、章节、附件）直接交给
 * 一个文本模型；挂着的 skill 作为系统提示词，只带 `SKILL.md` 与它用到的 `references/` 文件。`polish`、`chapters` 完成即写进
 * 视频（一笔可撤销的事务）；其余工具（写作类）的结果不写进视频，保存成 Space 的一份文档条目（`AiToolSummary.text`，
 * 条目 ID 即 `artifactId`），并带出处旁文件（`baocut.citations/1`，创作辅助集成设计 §3.4）。
 * 文本模型没有配置时 `pipelines.start` 以 `CAPABILITY_NOT_CONFIGURED` 拒绝，不改交智能体。
 */
export const AI_TOOL_PIPELINE = 'ai-tool';

/** 能直接调模型的工具。重新转录、找可剪的口、重译过期句、做封面不在其中（产品设计 §5.10）。 */
export const AI_TOOL_KINDS = ['polish', 'chapters', 'summary', 'blog', 'title', 'desc'] as const;
export type AiToolKind = (typeof AI_TOOL_KINDS)[number];

/** 完成即写进视频的工具；其余只给结果。 */
export const AI_TOOL_APPLY_KINDS: readonly AiToolKind[] = ['polish', 'chapters'];

/** 提示词的上限（字符）。 */
export const AI_TOOL_PROMPT_MAX = 20_000;

export interface AiToolParams {
  videoId: Id;
  tool: AiToolKind;
  /** 工具页提示词框里的文字（发送时的原样）。 */
  prompt: string;
  /** 范围：时间线上的一段（秒，同 `ExportRange`）；不给时整篇。`chapters` 总是整篇，不接受范围。 */
  range?: { start: number; end: number };
  /** 用哪份 `speech` 文档；视频里只有一份时可以不给。 */
  documentId?: Id;
  /** 提示词框里的附件（`attachments.prepare` 登记的）：文本文件附上全文；图片与别的文件不发，摘要里计数。 */
  attachments?: Id[];
  /** 挂着的 skill，按挂上的顺序；重复的只算第一次。 */
  skills?: { id: string }[];
  /** 文本模型；不给时用文本生成的默认值（架构设计 §6.2）。 */
  provider?: string;
  model?: string;
  /** 推理强度（同 `TranslateParams.effort`）。 */
  effort?: TextEffort;
  /** 用户的界面语言（BCP 47，如 `zh-Hans`、`en`），写进系统提示词；不给时不写。 */
  uiLanguage?: string;
  /**
   * 写作类工具的选材（创作辅助集成设计 §2.2、§3.4）：不给时按 `range` 发整篇（现有做法）。`topic` 按意图句在这几部视频里挑
   * 相关的句群（本机语义索引；没有模型时退回字面匹配，再没有就整篇，`AiToolContext.selection` 写明实际怎么选的）。
   */
  selection?: AiToolSelection;
  /**
   * 系列文章：同时取材的另几部视频（写作类工具才有，最多 `AI_TOOL_SERIES_MAX` 部，`videoId` 之外）。编号带视频前缀
   * （`v2:s17`），出处带视频。按主题选材时直接用语义索引里的句子，这几部不必打开；整篇时它们要已经打开。`range` 只用于 `videoId`。
   */
  videoIds?: Id[];
  /**
   * 生成章节的边界（创作辅助集成设计 §2.4、§3.6）：`topic` 先在本机按相邻句群的语义距离找出话题转折的候选边界，模型只在
   * 候选处分章（可以合并，不能新增）；`model`（缺省）由模型决定。没有语义模型或索引时退回 `model`，`AiToolContext.boundaries`
   * 写明。只有 `chapters` 接受。
   */
  boundaries?: 'topic' | 'model';
  /**
   * 重写一段（创作辅助集成设计 §2.2「这段不对」、§3.4「局部改写」）：上一次写作结果的出处旁文件与段落序号。材料是这一段原来的
   * 出处，加上以这一段文字为意图再挑的句群（`exclude` 去掉用户勾掉的）；连同全文大纲发给模型，只换掉这一段，其余段落原样。
   * 结果是新的一份文档条目。写作类工具才有，不与 `range`、`selection`、`videoIds` 同用。
   */
  section?: AiToolSection;
}

/** `AiToolParams.section`。 */
export interface AiToolSection {
  /** 上一次结果的出处旁文件（`AiToolSummary.citationsArtifactId`、Space 条目的 `citations.artifactId`）。 */
  citationsArtifactId: Id;
  /** 要重写的段落（`CitationParagraph.index`，正文段）。 */
  index: number;
  /**
   * 换材料重写时勾掉的材料：重新找来的句群写 `space.relevantChunks`（意图是这一段原文、`limit` 为 `AI_TOOL_SECTION_CHUNKS`）的
   * `chunkId`；这一段原有的出处写 `cite:<第几处>`（`AI_TOOL_SECTION_CITE_PREFIX`，从 0 数，按 `CitationParagraph.cites` 的次序）。
   */
  exclude?: string[];
}

/** 重写一段时按这一段原文重新找几个句群（`space.relevantChunks` 预览用同一个数）。 */
export const AI_TOOL_SECTION_CHUNKS = 8;
/** 重写一段时，这一段原有出处在 `AiToolSection.exclude` 里的写法前缀（`cite:0` 是第一处）。 */
export const AI_TOOL_SECTION_CITE_PREFIX = 'cite:';

/** 系列文章最多几部视频（含 `videoId`）。 */
export const AI_TOOL_SERIES_MAX = 8;
/** 按主题选材最多挑几个句群。 */
export const AI_TOOL_TOPIC_MAX_CHUNKS = 60;
/** 按主题选材默认挑几个句群（`selection.limit` 与 `space.relevantChunks` 的 `limit` 不给时）。 */
export const AI_TOOL_TOPIC_DEFAULT_CHUNKS = 24;

/** 写作类工具按主题选材（`AiToolParams.selection`）。 */
export interface AiToolSelection {
  mode: 'topic';
  /** 意图句；不给时用提示词。 */
  intent?: string;
  /** 最多挑几个句群（默认 24，上限 `AI_TOOL_TOPIC_MAX_CHUNKS`）。 */
  limit?: number;
  /** 用户在「查看挑选的段落」里勾掉的句群（`space.relevantChunks` 给的 `chunkId`）。 */
  exclude?: string[];
}

/** 发给模型的上下文（`AiToolSummary.context`，同工具页那行「发给模型的」）。 */
export interface AiToolContext {
  /** 文稿的段数与字数（字母文字按词、中日文按字）；没有文稿时 0。 */
  paragraphs: number;
  characters: number;
  /** 视频已有的章节数（随文稿给出）。 */
  chapters: number;
  /** 附上全文的附件数，与没发的（图片、不是文本的文件）。 */
  attachments: number;
  skippedAttachments: number;
  /** 作为系统提示词的 skill，与一起带上的 `references/` 文件数。 */
  skills: string[];
  references: number;
  /** 系列文章取材的视频数（含 `videoId`）；单部时不给。 */
  videos?: number;
  /**
   * 按主题选材时实际怎么选的（冻结在任务里）：`effectiveMode` 是 `semantic`（语义索引）、`lexical`（退回字面匹配）或 `none`
   * （没挑出来，发了整篇）；`chunks` 是发给模型的句群，`chapters` 是覆盖的章节标题；没按主题时不给。
   */
  selection?: {
    effectiveMode: SemanticEffectiveMode;
    reason: SemanticReason | null;
    chunks: number;
    chunkIds: string[];
    chapters: string[];
    /** 其中弱命中（与意图勉强相关）的句群数。 */
    weak: number;
  };
  /** 重写一段时：重写的是第几段、换成了几段。 */
  section?: { index: number; paragraphs: number };
  /** 生成章节按话题找边界时：候选边界数与实际用的方式（`model` 表示退回了模型决定，`reason` 写明原因）。 */
  boundaries?: { mode: 'topic' | 'model'; candidates: number; reason: SemanticReason | null };
}

/** `ai-tool` 完成时父任务的 `pipeline.summary`。 */
export interface AiToolSummary {
  videoId: Id;
  tool: AiToolKind;
  providerId: string;
  modelId: string;
  context: AiToolContext;
  /** 写进视频的那笔事务与改了几处（润色：改了文字的词数；章节：写入的章数）；只给结果的工具为 null。 */
  applied: { transactionId: Id | null; changes: number } | null;
  /** 只给结果的工具：模型写的正文（Markdown，句子编号已去掉）。写进视频的工具为 null。 */
  text: string | null;
  /** 写作类工具：正文（`.md`）的产物，也是 Space 文档条目的 ID；写进视频的工具：模型输出的原样。 */
  artifactId: Id;
  /**
   * 写作类工具的出处（创作辅助集成设计 §3.4）：文稿以编了号的句子发出，模型在每段末尾回引编号，校验后对应回原句。
   * 没有文稿（只有提示词）或写进视频的工具为 null。
   */
  citations: CitationsFile | null;
  /** 出处旁文件（`baocut.citations/1` 的 JSON）的产物；`citations` 为 null 时 null。 */
  citationsArtifactId: Id | null;
  /** 模型的停止原因：`length` 表示输出到了上限、可能不完整。 */
  finishReason: 'stop' | 'length';
}
