import {
  isAnimatedImageType,
  itemRangeSeconds,
  localizeText,
  type AssetRecord,
  type DocumentRecord,
  type FontFaceQuery,
  type Id,
  type Revision,
  type Sequence,
  type VersionRef,
} from '@baocut/protocol';
import { durationSeconds, videoSlots } from '../../model/editor.ts';
import { LIVE_CAPTION_ITEM_ID, liveCaptionCues, liveCaptionDocuments, withLiveCaption, type LiveCue } from '../../model/live-caption.ts';
import { captionView, type CaptionMode } from '../../model/player.ts';
import { withoutMusic } from '../../model/stage-layers.ts';
import { noteTextHeights } from '../../model/stage-pose.ts';
import type { AssetDecoder, AssetSource } from '../../render/asset-source.ts';
import { SPECTRUM_MAX_BYTES, spectrumDecoder } from '../../render/audio-spectrum.ts';
import { isMediaLayer, type AudioVoice, type FramePlan, type LiveLayer, type MediaLayer, type VisualLayer } from '../../render/frame-plan.ts';
import type { FontSource, LoadedFace } from '../../render/local-fonts.ts';
import { PlaybackBudget, paintSize, pictureSize, type PaintQuality, type PaintSize } from '../../render/playback-quality.ts';
import { isSpeakerNote, missingFontFamily, renderNote } from '../../render/render-notes.ts';
import { loadRenderPlanner } from '../../render/preview-wasm.ts';
import {
  PlanFailure,
  type CaptionHit,
  type FrozenDocument,
  type MissingSpectrum,
  type RenderPlanner,
  type RenderedFrame,
  type SpeechTranscript,
  type TextHit,
} from '../../render/render-planner.ts';
import { EDITOR_COPY as E } from './editor-copy.ts';
import { liveCandidates, preloadSet, type LiveCandidate } from '../../model/live-composition.ts';
import type { LiveHost } from './live-layer.ts';
import { PreviewWatch, probeElement, type MediaProbe, type PreviewSnapshot, type StallReport } from './preview-watch.ts';

/**
 * 预览的播放驱动（产品设计 §5.4「当前工作稿」，架构设计 §9.4 Interactive 档）。
 *
 * 每一刻先问帧计划器（Rust `render-graph` 编成的 WASM）这一帧有哪些层、怎么摆、各取源的哪一刻、哪些声音在响，
 * 再按计划驱动隐藏的媒体元素。画面由同一个 WASM 里的 `frame-render`（与导出同一个实现）画：界面只把媒体元素
 * 这一刻的画面、字幕文档的正文、Lottie 与 SVG、GIF 图片的字节与声波要的素材频谱送进去，取回一帧 RGBA 放到画布上。播放时播放头跟着
 * 主声音（一个出声的媒体元素）走，没有声音时按墙上时钟走（架构设计 §9.4「播放时钟」），别的媒体元素偏得多了再校正；这一档允许掉帧，
 * 严格的逐帧输出是导出的事。
 *
 * 视频元素按素材分槽：同一素材同一时刻出现在几处就要几个元素（各自定位）。实例尽量留在原来的槽里，
 * 拆开的两段接得上；音频轨道上的实例各用一个元素，图片按素材共用一个。
 *
 * 视频层不一定来自视频实例（带预渲染替身的合成也按视频层出画面与声音）：用哪个素材只看计划里的层与声音自己带的
 * `asset`，不回头查实例。
 */

export type MediaKey = string;

export function videoKey(asset: VersionRef, slot: number): MediaKey {
  return `v:${asset.id}:${asset.revision}#${slot}`;
}

export function imageKey(asset: VersionRef): MediaKey {
  return `i:${asset.id}:${asset.revision}`;
}

export function audioKey(itemId: Id): MediaKey {
  return `a:${itemId}`;
}

/**
 * `problems`：这一帧有画不出来的东西（认不出的样式、没有预渲染的代码包等），画面照常出，另外报出来。
 * `live`：这一帧的底是实时合成层（动效视频设计 §4.3）：画面是 Interactive 档，导出前要烘焙。
 */
export type PreviewStatus = { kind: 'loading' } | { kind: 'ready'; problems?: string[]; live?: true } | { kind: 'error'; message: string };

/** 文档正文从哪里来（界面里是视频的文档缓存）。 */
export interface DocumentSource {
  /** 已经取到的正文；还没有是 undefined。 */
  peek(documentId: Id, revision: Revision): unknown;
  /** 还没有就去取，取到之后由缓存通知重画。 */
  load(documentId: Id, revision: Revision): void;
}

/** 预览要的文档正文（字幕与字幕样式）：取到之后通知重画。 */
export interface PreviewDocuments extends DocumentSource {
  subscribe(listener: () => void): () => void;
  /** 忘掉还在路上的请求（预览卡住时的「重试」）：之后再要就重新发，路上的回来也不收。 */
  forgetPending?(): void;
}

/** 预览要的素材内容（Lottie 与 SVG、GIF 图片的字节、声波要的素材频谱）：取到之后通知重画。 */
export interface PreviewAssets extends AssetSource {
  subscribe(listener: () => void): () => void;
  /** 同 `PreviewDocuments.forgetPending`。 */
  forgetPending?(): void;
}

/**
 * 预览要的媒体是不是在等兼容副本（浏览器放不了的 WebM，Runtime 在转换，`media.playback` 回 pending）：转换到了几成
 * （0–1，Runtime 还不知道时 null），不在等是 undefined。卡住诊断用它分清「在转换」与「在等媒体」。
 */
export type PreviewPreparing = (asset: VersionRef) => number | null | undefined;

/** 视频或图片层的源元素。 */
export type SourceElement = HTMLVideoElement | HTMLImageElement;

/** 素材的原始字节（Lottie 与 SVG、GIF 图片由 WASM 自己解）。 */
const BYTES: AssetDecoder<Uint8Array> = {
  name: 'bytes',
  decode: async (response) => new Uint8Array(await response.arrayBuffer()),
};

/**
 * 最近一次播放的计数（架构设计 §9.12，`npm run bench:preview` 读它）：从 `play()` 起累计，停下之后保留到下一次播放。
 * 逐 tick 的样本最多留 `STATS_SAMPLES` 个。
 */
export interface PlaybackStats {
  /** 播放的 tick（每次 requestAnimationFrame 回调一次）。 */
  ticks: number;
  /** 还在同一个视频帧上、画布上已经是这一帧，不重画的 tick。 */
  repeated: number;
  /** 画到画布上的帧。 */
  presented: number;
  /** 有层还在定位、留着上一帧的 tick。 */
  held: number;
  /** 播放中把媒体元素重新定位的次数：每一次声音都会断一下。 */
  resyncs: number;
  /** 每个 tick 在主线程上花的毫秒（对元素、送画面、画、放上画布，加上通知播放头时同步跑的界面更新）。 */
  tickMs: number[];
  /** 画出的每一帧是视频的第几帧（帧计划的 `frame`）：数得出掉了哪些帧。 */
  frames: number[];
  /** 画出的帧里送画面（含从媒体元素读像素）与在 WASM 里画各花的毫秒。 */
  uploadMs: number[];
  renderMs: number[];
  /** 出声或出画面的媒体元素与计划的偏差（秒，绝对值），每个 tick 每个元素一个。 */
  drift: number[];
  /** 画帧用的像素尺寸（最近一帧）。 */
  size: { width: number; height: number } | null;
}

const STATS_SAMPLES = 20_000;

function emptyStats(): PlaybackStats {
  return {
    ticks: 0,
    repeated: 0,
    presented: 0,
    held: 0,
    resyncs: 0,
    tickMs: [],
    frames: [],
    uploadMs: [],
    renderMs: [],
    drift: [],
    size: null,
  };
}

function sample(values: number[], value: number): void {
  if (values.length < STATS_SAMPLES) values.push(value);
}

/** 画布 → 画它的引擎（诊断与基准用：从页面上的预览画布找到引擎）。 */
const enginesByCanvas = new WeakMap<HTMLCanvasElement, PreviewEngine>();

export function previewEngineOf(canvas: HTMLCanvasElement): PreviewEngine | undefined {
  return enginesByCanvas.get(canvas);
}

export interface PreviewCallbacks {
  /** 播放头前进了（播放中每一帧调用一次）。 */
  onTime(seconds: number): void;
  /** 播放到结尾自己停了。 */
  onEnded(): void;
}

/** 播放中偏得超过这么多才重新定位，小的偏差用播放速度追。 */
const RESYNC_SECONDS = 0.25;
/** 起播（与播放中定位）之后等主声音真正走起来最多这么久（毫秒），等不到就先按墙钟走。 */
const LEAD_START_MS = 500;
/** 主声音能放（不在缓冲、不在定位）却这么久（毫秒）没往前走：当它放不了（`play()` 被拦下、停在了素材末尾），换一个或回墙钟。 */
const LEAD_STUCK_MS = 500;
/** 交接时引擎时钟向新来源靠拢的速度：最多比来源快或慢这么多（每秒 5%），不跳、不倒退。 */
const LEAD_SLEW = 0.05;
/** 暂停时要逐帧对准。 */
const EXACT_SECONDS = 1e-3;
/** 媒体元素收得下的播放速度（浏览器的 playbackRate 范围）。 */
const MIN_RATE = 0.0625;
const MAX_RATE = 16;
/** 有层还在定位时先不画（留着上一帧），最多等这么久，之后照画，免得一直停在旧画面上。 */
const HOLD_PLAYING_MS = 250;
const HOLD_PAUSED_MS = 1000;
/**
 * 停着定位之后这么久没再定位才算停下。这之间还在定位的视频先用它上一张画面（不等定位落地）；接连定位（拖动播放头、
 * 按住逐帧）按播放的分辨率画。两样都不是精确的那一帧，停下再按原尺寸画。
 */
const SCRUB_SETTLE_MS = 200;
/** 播放的帧间隔（毫秒）按这个范围算像素预算：再密的帧也只按 60 Hz 画，再疏的帧也不让一帧占住主线程太久。 */
const MIN_FRAME_MS = 1000 / 60;
const MAX_FRAME_MS = 1000 / 30;
/** 拖动时跟得上手就行：按每秒 15 帧算像素预算。 */
const SCRUB_FRAME_MS = 1000 / 15;
/** 内核的错误码：透明底上有发光像素（RGB 大于 alpha），非预乘 RGBA 装不下，这一帧不能叠在实时层上。 */
const EMISSIVE_STRAIGHT_ALPHA = 'EMISSIVE_STRAIGHT_ALPHA_UNSUPPORTED';

interface Target {
  seconds: number;
  rate: number;
  muted: boolean;
  volume: number;
}

type Readiness = 'ready' | 'pending' | 'absent';

/** 这一刻在响、能当主声音的一个声音与它的元素。 */
interface Voiced {
  voice: AudioVoice;
  key: MediaKey;
  element: HTMLMediaElement;
}

export class PreviewEngine {
  readonly #elements = new Map<MediaKey, SourceElement | HTMLAudioElement>();
  readonly #callbacks: PreviewCallbacks;
  readonly #load: (options?: { fresh?: boolean }) => Promise<RenderPlanner>;
  readonly #statusListeners = new Set<(status: PreviewStatus) => void>();
  #status: PreviewStatus = { kind: 'loading' };
  #planner: RenderPlanner | null = null;
  #video: { sequence: Sequence; assets: Record<Id, AssetRecord> } | null = null;
  #videoError: string | null = null;
  #slotCounts = new Map<string, number>();
  /** 出视频层或自带声音的实例（视频，或带预渲染替身的合成）→ 它占着的元素。 */
  readonly #slotOf = new Map<Id, MediaKey>();
  #plan: FramePlan | null = null;
  #captionHits: readonly CaptionHit[] = [];
  #textHits: readonly TextHit[] = [];
  readonly #captionListeners = new Set<(hits: readonly CaptionHit[]) => void>();
  readonly #textHeightListeners = new Set<() => void>();
  readonly #planListeners = new Set<(plan: FramePlan) => void>();
  #context: CanvasRenderingContext2D | null = null;
  #scale = 1;
  #time = 0;
  #playing = false;
  #tick = 0;
  /** 墙钟的起点：没有主声音可跟时，引擎时间从 `#timeStart` 起按墙钟走（`performance.now` 毫秒，乘倍速）。 */
  #clockStart = 0;
  #timeStart = 0;
  /**
   * 主声音（架构设计 §9.4「播放时钟」）：播放中引擎时间按它的 `currentTime` 换算。挑定之后放完才换（粘性）；`#locked` 是时钟
   * 已经跟上它（还没走起来、交接中时按墙钟），`#offset` 是交接留下的差（引擎减它，序列秒），随它走过的路程按 `LEAD_SLEW` 收到 0。
   */
  #lead: { itemId: Id; key: MediaKey } | null = null;
  #locked = false;
  #offset = 0;
  /** 起播（或播放中定位）之后在等主声音走起来，等到这一刻（`performance.now` 毫秒）为止；不在等是 null。 */
  #startBy: number | null = null;
  /**
   * 时钟停着等主声音：`start` 是起播还没走起来，`stall` 是跟着的主声音在缓冲。等的时候只出画面的静音元素停在原处；
   * `stall` 时别的声音也停，`start` 时主声音能放了别的声音与它一起起（`#leadReady`）。
   */
  #wait: 'start' | 'stall' | null = null;
  #leadReady = false;
  /** `#plan` 是按哪一刻（引擎时间）求的：主声音的时间映射取自它。 */
  #planTime = 0;
  /** 上一个 tick 的墙钟与倍速：核对主声音这一步走得合不合理。 */
  #tickAt = 0;
  #tickRate = 1;
  /** 能当主声音的元素最近一次读到的 `currentTime`、是第几轮读的、最后一次往前走（或开始看着它）是什么时候。 */
  #seen = new WeakMap<HTMLMediaElement, { time: number; round: number; movedAt: number }>();
  #round = 0;
  /** 播放中定位的那一次对元素：按 `EXACT_SECONDS` 对准，不按 `RESYNC_SECONDS` 放过。 */
  #reseat = false;
  #paintTimer: ReturnType<typeof setTimeout> | null = null;
  #holdSince: number | null = null;
  /** 画布上现在是哪一帧（序列版本与帧号）；播放中同一帧不重画。 */
  #painted: { revision: string; frame: number } | null = null;
  /** 播放中有东西变了（文档、素材、字体、尺寸、媒体元素的状态）：这一帧要重画。 */
  #dirty = false;
  /** 停着定位之后还没停下（见 `SCRUB_SETTLE_MS`）；到时由计时器收尾、画精确的那一帧。 */
  #scrubTimer: ReturnType<typeof setTimeout> | null = null;
  /** 停下之前又定位了（在拖动）。 */
  #dragging = false;
  /** 每个媒体元素最近读出的画面：拖动中元素还在定位时先用它（画面晚到，内容照旧）。 */
  readonly #lastPictures = new WeakMap<SourceElement, ImageData>();
  /** 画布上是不是停住那一刻按原尺寸、等齐了媒体画出的帧（与导出同一帧）。 */
  #exact = false;
  /** 画布上出过没有还在来的媒体的一帧（不是等着媒体时的黑帧）；重试、换一部视频之后从头算。 */
  #pictured = false;
  readonly #pictureListeners = new Set<(pictured: boolean) => void>();
  /** 上一帧在视、还在等兼容副本的媒体（Runtime 在转换，还没有元素）：舞台的「正在准备预览」点名它。 */
  #converting: VersionRef[] = [];
  readonly #convertingListeners = new Set<(converting: readonly VersionRef[]) => void>();
  #disposed = false;
  readonly #documents: PreviewDocuments | null;
  readonly #assets: PreviewAssets | null;
  #documentRecords: Record<Id, DocumentRecord> = {};
  /** 上次送进 WASM 的文档（按正文对象比较，草稿变了正文对象就变）。 */
  #sentDocuments: FrozenDocument[] | null = null;
  /** 上次送进 WASM 的转写（按正文对象比较）。 */
  #sentSpeech: SpeechTranscript[] = [];
  /** 从媒体元素读像素用的画布。 */
  #scratch: CanvasRenderingContext2D | null = null;
  /**
   * 图片元素读出的画面，按读出的尺寸记（播放与停住各一份）：图片不会变，不用每帧重读（播放中两张 1254² 的
   * 静态图每帧要读掉约 5 ms）。图片换了地址就作废。
   */
  readonly #stills = new WeakMap<HTMLImageElement, { src: string; pictures: Map<string, ImageData> }>();
  /** 计划器里现在各实例的画面是哪一份（上一帧送的或接着用的）：同一份不再送，让 WASM 接着用（`keepPicture`）。 */
  #sentPictures = new Map<Id, ImageData>();
  #stats: PlaybackStats = emptyStats();
  /** 播放与拖动的像素预算（两样共用一种尺寸：内核只留两台渲染器，另一台给停住的）。 */
  readonly #budget = new PlaybackBudget();
  /** 最近画的一帧里读画面、送进内核花的毫秒。 */
  #uploadMs = 0;
  /**
   * 这一层的画面还在来：在载入或定位，或还没有元素（地址还在取、Runtime 在备兼容副本）。载入失败的元素与取不到的素材字节
   * 不算（这一帧照画，跳过它）。
   */
  #coming(layer: MediaLayer, state: Readiness | undefined): boolean {
    return state === 'pending' || (state === 'absent' && !this.#kernelDecoded(layer) && this.#sourceOf(layer) === null);
  }

  /** 卡住时点名卡在哪一步的开发日志（见 preview-watch）。 */
  readonly #watch = new PreviewWatch(() => this.#snapshot());
  #unwatch: (() => void)[] | null = null;
  /** 第几次接渲染内核：重试之后，之前那次迟到的结果不收。 */
  #attach = 0;
  #problems: string[] = [];
  /** 画布上这一帧的底是没有可用替身的实时合成层（随 `problems` 一起进状态，舞台提示「导出前要烘焙」）。 */
  #liveShown = false;
  /** 实时层宿主此刻露着的合成（画布透明处底下的 iframe）；收起之后是 null。 */
  #liveOn: Id | null = null;
  /** 要的转写里还有没取到的：声波的说话人提示先不报（取到之前内核当作没有转写）。 */
  #speechLoading = false;
  /** 素材频谱的解码器（用计划器的模块分析），第一次要频谱时建。 */
  #spectrum: AssetDecoder<Uint8Array> | null = null;
  /** 监听音量（快捷键 ↑/↓、M，见 model/preview-volume）：乘在每个声音上，只是这个窗口听到的大小。 */
  #monitor = { volume: 1, muted: false };
  readonly #monitorListeners = new Set<(monitor: { volume: number; muted: boolean }) => void>();
  /** 播放倍速（舞台工具条与全屏播放器的倍速菜单，同一份）：时钟与媒体元素一起乘，只是这个窗口看的快慢。 */
  #rate = 1;
  /**
   * 字幕档位（model/player `captionView`）：全屏播放器的四档，或舞台工具条隐藏字幕时的 `off`。送去画的序列上临时停用不该露的字幕，
   * `off` 连转录中的临时字幕也不叠；`null` 照视频原样画。
   */
  #captionMode: CaptionMode | null = null;
  /** 监听时去掉配乐（轻量视图的图层开关，model/stage-layers `withoutMusic`）：送去画的序列上临时停用 `role: music` 的音频实例。 */
  #musicHidden = false;
  readonly #fonts: FontSource | null;
  readonly #preparing: PreviewPreparing | null;
  /** 报过缺的字体族（常设：渲染内核重新载入后也照这份去要）。 */
  readonly #fontsMissing = new Set<string>();
  /** 问过本机字体的 face（每个只问一次，键是族名、字重与斜体）与还在取的 face 的族。 */
  readonly #fontsAsked = new Set<string>();
  #fontsLoading = new Map<string, number>();
  /** 转录中画面上的临时字幕（`setLiveCaption`），按转写 Job；只在预览里画，不进视频。 */
  readonly #liveCues = new Map<Id, readonly LiveCue[]>();
  /** 临时字幕层的两份文档：句子变了才重建，正文对象不变就不重送。 */
  #liveDocuments: FrozenDocument[] | null = null;
  /** 实时合成层的宿主（舞台的 live-layer.ts）；没有宿主时计划器不切实时层（缩略图、测试）。 */
  #liveHost: LiveHost | null = null;
  #liveUnwatch: (() => void) | null = null;
  /** 退回替身或占位的合成（载入失败、就绪超时、取帧报错、发光像素装不下）：计划器不再把它们切成实时层。 */
  readonly #liveBlocked = new Set<Id>();
  /** 上次送给计划器的实时层设置（开关、在不在动、拉黑名单拼的键）；没送过或送的是关是 null。换计划器时清掉重送。 */
  #liveSent: string | null = null;
  /** 这部视频里要实时播的合成，按开始时刻；换视频时重算。 */
  #liveCandidates: LiveCandidate[] = [];
  /** 上次叫宿主预载的那几件（按实例拼的键）。 */
  #livePrepared = '';
  /** 在视的实时层页面还没画出第一帧（宿主的 `onLoading`）。 */
  #liveLoading = false;
  readonly #liveLoadingListeners = new Set<(loading: boolean) => void>();

  constructor(
    callbacks: PreviewCallbacks,
    load: (options?: { fresh?: boolean }) => Promise<RenderPlanner> = loadRenderPlanner,
    documents: PreviewDocuments | null = null,
    assets: PreviewAssets | null = null,
    fonts: FontSource | null = null,
    preparing: PreviewPreparing | null = null,
  ) {
    this.#callbacks = callbacks;
    this.#load = load;
    this.#documents = documents;
    this.#assets = assets;
    this.#fonts = fonts;
    this.#preparing = preparing;
    this.#watchSources();
    this.#watch.start();
    this.#attachPlanner();
  }

  /** 字幕的文档正文、Lottie 或 SVG、GIF 图片的字节到了：停着时重画（播放中下一帧自然会画）。 */
  #watchSources(): void {
    this.#unwatch ??= [this.#documents, this.#assets].flatMap((source) => (source ? [source.subscribe(() => this.#requestPaint())] : []));
  }

  #attachPlanner(fresh = false): void {
    const attach = ++this.#attach;
    this.#load(fresh ? { fresh } : undefined)
      .then(
        (planner) => {
          if (this.#disposed || attach !== this.#attach) return;
          this.#planner = planner;
          // WASM 陷阱之后计划器会自己重新载入；好了再对一次。
          planner.onRecovered = () => this.#refresh();
          this.#liveSent = null;
          this.#sendLive();
          this.#loadVideo();
          this.#refresh();
        },
        (error: Error) => {
          if (attach === this.#attach) this.#setStatus({ kind: 'error', message: E.rendererFailed(error.message) });
        },
      )
      // i18n-ignore: 开发日志
      .catch((error: unknown) => this.#watch.noteError('载入渲染内核之后', error));
  }

  /**
   * `dispose` 之后接着用。React 开发模式（StrictMode）挂载时会把效果多跑一轮清理与建立，而引擎还是同一个：
   * 不接回来，预览就一直停在载入中。
   */
  resume(): void {
    if (!this.#disposed) return;
    this.#disposed = false;
    this.#watchSources();
    this.#watch.start();
    if (this.#planner) this.#refresh();
    else this.#attachPlanner();
  }

  onStatus(listener: (status: PreviewStatus) => void): () => void {
    this.#statusListeners.add(listener);
    listener(this.#status);
    return () => this.#statusListeners.delete(listener);
  }

  /** 页面里的源元素：视频按槽、图片按素材、音频按实例（键见 `videoKey` 等）。 */
  register(key: MediaKey, element: SourceElement | HTMLAudioElement | null): void {
    const previous = this.#elements.get(key);
    if (previous === element) return;
    if (previous) this.#listen(previous, false);
    if (element) {
      this.#elements.set(key, element);
      this.#listen(element, true);
    } else this.#elements.delete(key);
    this.#refresh();
  }

  /** 合成用的画布；`scale` 是画布像素相对序列画布的比例。 */
  attachCanvas(canvas: HTMLCanvasElement | null, scale = this.#scale): void {
    this.#context = canvas?.getContext('2d') ?? null;
    if (canvas) enginesByCanvas.set(canvas, this);
    this.#scale = scale;
    this.#requestPaint();
  }

  setScale(scale: number): void {
    if (scale === this.#scale || !(scale > 0)) return;
    this.#scale = scale;
    this.#requestPaint();
  }

  /**
   * 实时合成层的宿主（动效视频设计 §4）：接上之后计划器把满幅底层的代码包合成切成实时层（播放与停住一样，不看替身）（画布透明底、只画它上面的层），
   * 引擎按帧计划叫宿主摆位、送本地时刻、预载播放头附近的合成；宿主报失败的合成拉黑，退回替身或占位。`null` 拆掉。
   */
  attachLive(host: LiveHost | null): void {
    if (host === this.#liveHost) return;
    this.#liveUnwatch?.();
    this.#liveUnwatch = null;
    this.#liveHost?.show(null, -1);
    this.#liveOn = null;
    this.#liveHost = host;
    this.#livePrepared = '';
    if (host) {
      const unwatchFailure = host.onFailure((itemId, reason) => this.#blockLive(itemId, reason));
      const unwatchLoading = host.onLoading((loading) => this.#setLiveLoading(loading));
      this.#liveUnwatch = () => {
        unwatchFailure();
        unwatchLoading();
      };
    } else this.#setLiveLoading(false);
    this.#sendLive();
    this.#liveCandidates = this.#video && host ? liveCandidates(this.#video.sequence, this.#video.assets, this.#liveBlocked) : [];
    this.#refresh();
  }

  /** 这一帧的实时合成层（舞台提示与测试用）；没有是 null。 */
  get live(): LiveLayer | null {
    return this.#plan?.live ?? null;
  }

  /**
   * 在视的实时合成层页面还在载入（还没就位，或第一次定位还没回信）：iframe 里还什么都没有，舞台盖着载入面板
   * （产品设计 §5.1），画好第一帧再撤。与 `pictured` 分开：换到一章还没载好的合成时也要盖。
   */
  get liveLoading(): boolean {
    return this.#liveLoading;
  }

  /** `liveLoading` 变了时通知；订阅时先给一次当前的。 */
  onLiveLoading(listener: (loading: boolean) => void): () => void {
    this.#liveLoadingListeners.add(listener);
    listener(this.#liveLoading);
    return () => this.#liveLoadingListeners.delete(listener);
  }

  #setLiveLoading(loading: boolean): void {
    if (loading === this.#liveLoading) return;
    this.#liveLoading = loading;
    for (const listener of this.#liveLoadingListeners) listener(loading);
  }

  /** 计划器开不开实时层、哪些合成拉黑了：有宿主才开；设置没变不重送。返回有没有真的送。 */
  #sendLive(): boolean {
    const planner = this.#planner;
    if (!planner) return false;
    const enabled = this.#liveHost !== null;
    if (!enabled && this.#liveSent === null) return false;
    const blocked = [...this.#liveBlocked];
    const key = enabled ? blocked.join('\n') : null;
    if (enabled && key === this.#liveSent) return false;
    planner.setLive({ enabled, blocked });
    this.#liveSent = key;
    return true;
  }

  /** 宿主放不出这件合成（载入失败、超时、取帧报错）或这一帧叠不上去：退回替身或占位，重新算计划。 */
  #blockLive(itemId: Id, reason: string): void {
    if (this.#liveBlocked.has(itemId)) return;
    this.#liveBlocked.add(itemId);
    if (this.#liveOn === itemId) {
      this.#liveOn = null;
      // 在视的实时层（或撑着替身的，见 #paint 的 `heldByLive`）撤了：退回替身，替身到之前画面又没了，舞台重新给载入面板
      // （替身在转换时是「正在准备预览」）；替身已经在了，下一帧画上就撤。
      this.#setPictured(false);
    }
    this.#watch.noteError(`实时合成层 ${itemId}（${reason}）`, new Error(reason)); // i18n-ignore: 开发日志
    this.#sendLive();
    if (this.#video) this.#liveCandidates = liveCandidates(this.#video.sequence, this.#video.assets, this.#liveBlocked);
    this.#dirty = true;
    this.#refresh();
  }

  /** 播放头附近该预载的合成变了才叫宿主（在视的排第一，宿主最多挂三个）。 */
  #prepareLive(): void {
    const host = this.#liveHost;
    if (!host) return;
    const picked = preloadSet(this.#liveCandidates, this.#time);
    const key = picked.map((c) => `${c.itemId}@${c.asset.id}:${c.asset.revision}`).join('\n');
    if (key === this.#livePrepared) return;
    this.#livePrepared = key;
    host.prepare(picked);
  }

  setVideo(sequence: Sequence, assets: Record<Id, AssetRecord>, documents: Record<Id, DocumentRecord> = {}): void {
    if (this.#video && this.#video.sequence.id !== sequence.id) {
      this.#setPictured(false);
      this.#budget.reset();
    }
    this.#video = { sequence, assets };
    this.#documentRecords = documents;
    this.#slotCounts = new Map(videoSlots(sequence).map(({ asset, count }) => [`${asset.id}:${asset.revision}`, count]));
    this.#liveCandidates = this.#liveHost ? liveCandidates(sequence, assets, this.#liveBlocked) : [];
    this.#loadVideo();
    this.#refresh();
  }

  /**
   * 转录中画面上的临时字幕（产品设计 §5.7，`model/live-caption.ts`）：一次转录一组句子（序列秒），`null` 收起。叠在送给
   * 渲染内核的序列上、与真字幕同一条路画；不进视频、不进撤销、不进导出，舞台点选也点不中它。
   */
  setLiveCaption(jobId: Id, cues: readonly LiveCue[] | null): void {
    if (cues?.length) this.#liveCues.set(jobId, cues);
    else if (!this.#liveCues.delete(jobId)) return;
    const all = [...this.#liveCues.values()].flat();
    this.#liveDocuments = all.length ? liveCaptionDocuments(liveCaptionCues(all)) : null;
    this.#dirty = true;
    this.#loadVideo();
    this.#refresh();
  }

  get playing(): boolean {
    return this.#playing;
  }

  get time(): number {
    return this.#time;
  }

  /** 画布上是不是停住那一刻的精确画面：播放中、拖动中、等不及定位与缺了媒体画出的都不是。 */
  get exact(): boolean {
    return this.#exact;
  }

  /**
   * 这部视频的画面出来过没有：画布上出过这一刻没有还在来的媒体的一帧（没有媒体的帧也算，载入失败的不算在来）。
   * 没出来之前舞台盖着载入面板（产品设计 §5.1「预览载入与卡住」），不露出等着媒体时的黑帧；重试与换一部视频之后从头算。
   * 出来过之后，跳到或播到一处在视的媒体还在等兼容副本（如透明代码包的预渲染还在转）时也算没出来，转好了再算出来：
   * 不悄悄少画那一层。
   */
  get pictured(): boolean {
    return this.#pictured;
  }

  /** `pictured` 变了时通知；订阅时先给一次当前的。 */
  onPicture(listener: (pictured: boolean) => void): () => void {
    this.#pictureListeners.add(listener);
    listener(this.#pictured);
    return () => this.#pictureListeners.delete(listener);
  }

  /** 上一帧在视、还在等兼容副本的媒体（素材版本），没有是空的。 */
  get converting(): readonly VersionRef[] {
    return this.#converting;
  }

  /** `converting` 变了时通知；订阅时先给一次当前的。 */
  onConverting(listener: (converting: readonly VersionRef[]) => void): () => void {
    this.#convertingListeners.add(listener);
    listener(this.#converting);
    return () => this.#convertingListeners.delete(listener);
  }

  get monitor(): { volume: number; muted: boolean } {
    return this.#monitor;
  }

  /** 换监听音量：停着时元素都暂停，下一次对元素时生效；播放中下一帧就生效。不进视频、不影响导出。 */
  setMonitor(monitor: { volume: number; muted: boolean }): void {
    this.#monitor = { volume: Math.max(0, Math.min(1, monitor.volume)), muted: monitor.muted };
    for (const listener of this.#monitorListeners) listener(this.#monitor);
  }

  /** 监听音量变了时通知（全屏播放器的音量钮与滑杆）；订阅时先给一次当前的。 */
  onMonitor(listener: (monitor: { volume: number; muted: boolean }) => void): () => void {
    this.#monitorListeners.add(listener);
    listener(this.#monitor);
    return () => this.#monitorListeners.delete(listener);
  }

  get rate(): number {
    return this.#rate;
  }

  /**
   * 换播放倍速：播放中从此刻起按新倍速走（墙钟在这一刻重新起算；跟着主声音时它换了速度，时钟自然跟上），媒体元素马上跟上。
   * 不进视频、不影响导出。
   */
  setRate(rate: number): void {
    const next = Math.max(MIN_RATE, Math.min(MAX_RATE, rate));
    if (!(next > 0) || next === this.#rate) return;
    if (this.#playing) {
      const now = performance.now();
      this.#timeStart += ((now - this.#clockStart) / 1000) * this.#rate;
      this.#clockStart = now;
    }
    this.#rate = next;
    if (this.#playing) this.#sync();
  }

  /** 字幕档位（全屏的四档、舞台隐藏字幕的 `off`）：按档位停用不该露的字幕再交给渲染内核，`null` 回到视频原样。不进视频、不进撤销、不影响导出。 */
  setCaptionView(mode: CaptionMode | null): void {
    if (mode === this.#captionMode) return;
    this.#captionMode = mode;
    this.#dirty = true;
    this.#loadVideo();
    this.#refresh();
  }

  /** 监听时去掉配乐（图层开关）：停用配乐实例再交给渲染内核，没有声部的元素下一次对元素时停下。不进视频、不进撤销、不影响导出。 */
  setMusicView(hidden: boolean): void {
    if (hidden === this.#musicHidden) return;
    this.#musicHidden = hidden;
    this.#dirty = true;
    this.#loadVideo();
    this.#refresh();
  }

  /**
   * 这几个族刚下载好（字体条的「下载」、重试、导出里下载的）：问过、没取到的 face 忘掉，重画一次时再去要。
   * 预览每个 face 只问一次，不这样的话之前报缺的族要到重新打开视频才换上。
   */
  retryFonts(families: readonly string[]): void {
    const names = new Set(families.map((f) => f.trim().toLowerCase()));
    let changed = false;
    for (const key of [...this.#fontsAsked]) {
      const family = key.split('\u0000')[0]!;
      if (names.has(family.trim().toLowerCase()) && !this.#fontsLoading.has(family)) {
        this.#fontsAsked.delete(key);
        changed = true;
      }
    }
    if (changed && !this.#disposed) this.#requestPaint();
  }

  /** 最近一次播放的计数（见 `PlaybackStats`）。 */
  get stats(): PlaybackStats {
    return this.#stats;
  }

  /** 最近一次卡住的诊断（见 `StallReport`）；没卡过是 null。 */
  get stallReport(): StallReport | null {
    return this.#watch.report;
  }

  /** 还卡着的那一段（舞台上的卡住提示，产品设计 §5.1「预览载入与卡住」）；没卡住是 null。 */
  get stall(): StallReport | null {
    return this.#watch.ongoing;
  }

  /** 卡住报出与结束时通知（参数同 `stall`）；订阅时先给一次当前的。 */
  onStall(listener: (stall: StallReport | null) => void): () => void {
    const off = this.#watch.onChange(listener);
    listener(this.#watch.ongoing);
    return off;
  }

  /**
   * 「重试」：只重新载入预览，不动视频。渲染内核还没载入好就不等记下的那一次、重新载入（已经好的照用）；好了就把视频
   * 重新交给它。还在路上的文档、素材字节与本机字体忘掉重新要，卡住诊断从头计时。媒体地址与源元素由界面重新要、重新挂
   * （`preview.tsx`）。
   */
  retry(): void {
    if (this.#disposed) return;
    this.#watch.reset();
    this.#setPictured(false);
    this.#documents?.forgetPending?.();
    this.#assets?.forgetPending?.();
    this.#sentDocuments = null;
    this.#sentSpeech = [];
    // 还在取的字体：忘掉问过的，下一帧照缺的再要（迟到的结果照样注入，只是不再算在「还在取」里）。
    for (const key of [...this.#fontsAsked]) if (this.#fontsLoading.has(key.split('\u0000')[0]!)) this.#fontsAsked.delete(key);
    this.#fontsLoading = new Map();
    this.#dirty = true;
    // 拉黑的实时合成重新来过：宿主重新挂、重新就绪。
    if (this.#liveBlocked.size > 0) {
      this.#liveBlocked.clear();
      this.#livePrepared = '';
      if (this.#video) this.#liveCandidates = this.#liveHost ? liveCandidates(this.#video.sequence, this.#video.assets, this.#liveBlocked) : [];
      this.#sendLive();
    }
    if (!this.#planner) {
      this.#setStatus({ kind: 'loading' });
      this.#attachPlanner(true);
      return;
    }
    this.#loadVideo();
    this.#refresh();
  }

  /** 当前这一刻的帧计划（舞台点选用它的层几何）；计划器还没好或出错时是上一份或 null。 */
  get plan(): FramePlan | null {
    return this.#plan;
  }

  get captionHits(): readonly CaptionHit[] {
    return this.#captionHits;
  }

  /** 这一帧画出来的文字实例块框（舞台点选与标记的选择元素用）；还没画出这一帧时是空的。 */
  get textHits(): readonly TextHit[] {
    return this.#textHits;
  }

  onCaptionHits(listener: (hits: readonly CaptionHit[]) => void): () => void {
    this.#captionListeners.add(listener);
    listener(this.#captionHits);
    return () => this.#captionListeners.delete(listener);
  }

  /** 渲染器量到的文字排版高有变化时通知（舞台的选中框按它定高，见 `noteTextHeights`）。 */
  onTextHeights(listener: () => void): () => void {
    this.#textHeightListeners.add(listener);
    return () => this.#textHeightListeners.delete(listener);
  }

  #setCaptionHits(hits: readonly CaptionHit[]): void {
    const previous = this.#captionHits;
    if (
      previous.length === hits.length && previous.every((hit, i) => {
        const next = hits[i]!;
        return hit.layerId === next.layerId && hit.itemId === next.itemId && hit.documentId === next.documentId && hit.cueId === next.cueId
          && hit.cx === next.cx && hit.cy === next.cy && hit.w === next.w && hit.h === next.h && hit.rotation === next.rotation;
      })
    ) return;
    this.#captionHits = hits;
    for (const listener of this.#captionListeners) listener(hits);
  }

  /** 每求出一份新计划就通知（播放中每帧一次，听的人自己去重）；订阅时有计划先给一次。 */
  onPlan(listener: (plan: FramePlan) => void): () => void {
    this.#planListeners.add(listener);
    if (this.#plan) listener(this.#plan);
    return () => this.#planListeners.delete(listener);
  }

  /** 定位（暂停时由播放头驱动；播放中拖动播放头也走这里，像起播一样等主声音在新位置走起来）。 */
  seek(seconds: number): void {
    this.#time = Math.max(0, seconds);
    this.#exact = false;
    if (this.#playing) {
      const now = performance.now();
      this.#restartClock(now);
      // 这一次对元素按停着的标准对准：偏不到 0.25 秒的也定位过去，否则跟着主声音的时钟又回到定位之前的地方。
      this.#reseat = true;
      try {
        this.#refresh();
      } finally {
        this.#reseat = false;
      }
      this.#chooseLead(now);
      return;
    }
    // 停着定位：先不等定位落地，一阵没再定位才画精确的那一帧（已经是了就不再画）。
    const dragging = this.#scrubTimer !== null;
    this.#endScrub();
    this.#dragging = dragging;
    this.#scrubTimer = setTimeout(() => {
      this.#endScrub();
      if (!this.#exact) this.#requestPaint();
    }, SCRUB_SETTLE_MS);
    this.#refresh();
  }

  play(): void {
    if (this.#playing || !this.#video) return;
    const end = durationSeconds(this.#video.sequence);
    if (end <= 0) return;
    if (this.#time >= end - 1e-3) this.#time = 0;
    this.#playing = true;
    const begun = performance.now();
    this.#restartClock(begun);
    this.#cancelPaint();
    this.#endScrub();
    this.#exact = false;
    this.#stats = emptyStats();
    const { canvas } = this.#video.sequence;
    this.#budget.begin(canvas.width * canvas.height * this.#scale ** 2, this.#frameMs());
    const step = () => {
      if (!this.#playing || !this.#video) return;
      const started = performance.now();
      const now = this.#clockTime(started);
      this.#tickAt = started;
      this.#tickRate = this.#rate;
      const limit = durationSeconds(this.#video.sequence);
      if (now >= limit) {
        this.#time = limit;
        this.pause();
        this.#callbacks.onTime(limit);
        this.#callbacks.onEnded();
        return;
      }
      this.#time = now;
      this.#sync();
      this.#chooseLead(started);
      const plan = this.#plan;
      const painted = this.#painted;
      const presented = this.#stats.presented;
      // 视频帧没变、也没有别的东西变：画布上已经是这一帧（显示器刷新比视频帧率高时，一帧只画一次）。
      if (!this.#dirty && plan && painted && plan.frame === painted.frame && plan.sequenceRevision === painted.revision)
        this.#stats.repeated++;
      else if (!this.#paint()) this.#stats.held++;
      this.#callbacks.onTime(now);
      this.#stats.ticks++;
      const spent = performance.now() - started;
      sample(this.#stats.tickMs, spent);
      const { size } = this.#stats;
      if (size && this.#stats.presented > presented)
        this.#budget.record({ total: spent, upload: this.#uploadMs }, size.width * size.height, this.#frameMs());
      this.#tick = requestAnimationFrame(tick);
    };
    // 这一帧里抛了意外的错（不是 PlanFailure）：打出来、接着排下一帧，不让播放停在一张黑屏上。
    const tick = () => {
      try {
        step();
      } catch (error) {
        this.#watch.noteError('播放', error); // i18n-ignore: 开发日志
        if (this.#playing) this.#tick = requestAnimationFrame(tick);
      }
    };
    // 先挑主声音再对元素：起播时出声的元素与主声音一起起，只出画面的元素等它走起来。挑要用这一刻的计划（从片尾重播时还不是）。
    if (!this.#plan || this.#planTime !== this.#time) this.#sync();
    this.#chooseLead(begun);
    this.#sync();
    this.#tick = requestAnimationFrame(tick);
  }

  /** 播放中画面隔多久换一帧（墙钟毫秒，按倍速），夹在 `MIN_FRAME_MS` 与 `MAX_FRAME_MS` 之间。 */
  #frameMs(): number {
    const fps = this.#video?.sequence.fps;
    const interval = fps ? (1000 * fps.den) / (fps.num * this.#rate) : MAX_FRAME_MS;
    return Math.max(MIN_FRAME_MS, Math.min(MAX_FRAME_MS, interval));
  }

  pause(): void {
    this.#playing = false;
    this.#lead = null;
    this.#locked = false;
    this.#offset = 0;
    this.#startBy = null;
    this.#wait = null;
    cancelAnimationFrame(this.#tick);
    for (const element of this.#elements.values()) if (!(element instanceof HTMLImageElement)) element.pause();
    // 停下之后逐帧对准，画出停住的那一帧（代码包合成照旧是实时层，动效视频设计 §4.3）。
    this.#refresh();
  }

  dispose(): void {
    this.#disposed = true;
    this.#watch.stop();
    this.pause();
    this.#liveHost?.show(null, -1);
    this.#liveUnwatch?.();
    this.#liveUnwatch = null;
    this.#liveLoadingListeners.clear();
    this.#cancelPaint();
    this.#endScrub();
    for (const unwatch of this.#unwatch ?? []) unwatch();
    this.#unwatch = null;
    for (const element of this.#elements.values()) this.#listen(element, false);
    this.#elements.clear();
    this.#statusListeners.clear();
    this.#pictureListeners.clear();
    this.#monitorListeners.clear();
  }

  #setStatus(status: PreviewStatus): void {
    if (JSON.stringify(status) === JSON.stringify(this.#status)) return;
    this.#status = status;
    for (const listener of this.#statusListeners) listener(status);
  }

  #setPictured(pictured: boolean): void {
    if (pictured === this.#pictured) return;
    this.#pictured = pictured;
    for (const listener of this.#pictureListeners) listener(pictured);
  }

  #setConverting(converting: VersionRef[]): void {
    const key = (assets: readonly VersionRef[]) => assets.map((asset) => `${asset.id}:${asset.revision}`).join('\n');
    if (key(converting) === key(this.#converting)) return;
    this.#converting = converting;
    for (const listener of this.#convertingListeners) listener(converting);
  }

  #loadVideo(): void {
    if (!this.#planner || !this.#video) return;
    // 字幕档位先停掉不该露的字幕、图层开关关了配乐时停掉配乐；转录中的临时字幕不分原文译文，只有 `off` 时不叠。
    let sequence = this.#video.sequence;
    if (this.#captionMode) sequence = captionView(sequence, this.#documentRecords, this.#captionMode);
    if (this.#musicHidden) sequence = withoutMusic(sequence);
    const video = sequence === this.#video.sequence ? this.#video : { ...this.#video, sequence };
    try {
      // 转录中的临时字幕叠一层上去；内核不收这一层时（不该发生）丢掉它照原样送，不让它拖垮整个预览。
      if (this.#liveDocuments && this.#captionMode !== 'off') {
        try {
          this.#planner.setVideo({ ...video, sequence: withLiveCaption(video.sequence) });
          this.#videoError = null;
          return;
        } catch (error) {
          if (!(error instanceof PlanFailure)) throw error;
          this.#liveCues.clear();
          this.#liveDocuments = null;
        }
      }
      this.#planner.setVideo(video);
      this.#videoError = null;
    } catch (error) {
      if (!(error instanceof PlanFailure)) throw error;
      this.#videoError = error.message;
    }
  }

  /** 按当前时刻重新对一次元素并安排重画。 */
  #refresh(): void {
    if (this.#disposed) return;
    this.#sync();
    this.#requestPaint();
  }

  /** 问计划器这一刻的计划，让媒体元素对上它。 */
  #sync(): void {
    const planner = this.#planner;
    if (!planner || !this.#video) return;
    if (this.#videoError) {
      this.#setStatus({ kind: 'error', message: this.#videoError });
      return;
    }
    let plan: FramePlan;
    try {
      this.#sendSpeech(planner);
      plan = planner.planAt(this.#time);
    } catch (error) {
      if (!(error instanceof PlanFailure)) throw error;
      this.#setStatus({ kind: 'error', message: error.message });
      return;
    }
    this.#setStatus(this.#ready());
    if (this.#plan?.sequenceId !== plan.sequenceId || this.#plan?.sequenceRevision !== plan.sequenceRevision || this.#plan?.frame !== plan.frame) {
      this.#setCaptionHits([]);
      this.#textHits = [];
    }
    this.#plan = plan;
    this.#planTime = this.#time;
    for (const listener of this.#planListeners) listener(plan);
    if (this.#liveHost) {
      this.#prepareLive();
      // 这一帧没有实时层时不在这里收起 iframe：等画布画上不透明的那一帧再收（#paint），切换的那一刻底下不露黑。
      if (plan.live) {
        this.#liveHost.show(plan.live, plan.frame);
        this.#liveOn = plan.live.itemId;
      }
    }

    // 视频层与自带的声音（轨道隐藏时只有声音）：视频实例，或带预渲染替身的合成。素材取计划里带的那个。
    // 转场另一侧的层（在自己的区间之外，取 handles 里的画面）也要一个元素，静音。
    const videos = new Map<Id, { asset: VersionRef; target: Target }>();
    for (const layer of drawnLayers(plan)) {
      if (layer.kind !== 'video') continue;
      const target = { seconds: layer.sourceSeconds ?? 0, rate: layer.sourceRate ?? 1, muted: true, volume: 1 };
      videos.set(layer.itemId, { asset: layer.asset, target });
    }
    const wanted = new Map<MediaKey, Target>();
    for (const voice of plan.voices) {
      // 没有音轨的视频（素材探测过，只有画面）不出声：按只出画面的元素对（静音、可以调速追），也不当主声音。
      const muted = this.#silent(voice.asset);
      const target = { seconds: voice.sourceSeconds, rate: voice.sourceRate, muted, volume: dbToVolume(voice.gainDb) };
      if (voice.source === 'audio') wanted.set(audioKey(voice.itemId), target);
      else videos.set(voice.itemId, { asset: voice.asset, target });
    }
    this.#assignSlots(videos);
    for (const [itemId, { target }] of videos) {
      const key = this.#slotOf.get(itemId);
      if (key) wanted.set(key, target);
    }

    for (const [key, element] of this.#elements) {
      if (element instanceof HTMLImageElement) continue;
      const target = wanted.get(key);
      if (target) this.#drive(element, target, this.#runs(key, target));
      else if (!element.paused) element.pause();
    }
  }

  /**
   * 播放中这个元素放不放：时钟在等主声音时，只出画面的静音元素停在原处等它走起来；跟着的主声音在缓冲（`stall`）时别的声音也停，
   * 起播（`start`）时主声音能放了别的声音与它一起起，它还在载入、定位时一起等。
   */
  #runs(key: MediaKey, target: Target): boolean {
    if (this.#wait === null || key === this.#lead?.key) return true;
    return this.#wait === 'start' && !target.muted && (this.#lead === null || this.#leadReady);
  }

  /** 素材探测过、有画面没有声音（没有音轨的视频，或这样的替身）。没探测过的照有声音算。 */
  #silent(asset: VersionRef): boolean {
    const revision = this.#video?.assets[asset.id]?.revisions[asset.revision];
    return revision !== undefined && revision.video !== undefined && revision.audio === undefined;
  }

  /**
   * 这一刻能当主声音的声音（按计划的顺序）：素材有声音、按正速走、元素在页面上没出错、没放完，源时刻还在素材之内。
   * 预览的静音钮与监听音量不算：元素静音了照样走 `currentTime`。要的速度超过 `MAX_RATE` 的不算：元素只能按上限放，
   * 跟着它时钟就比该走的慢（20 倍的实例只走 16/20）。
   */
  #voiced(plan: FramePlan): Voiced[] {
    const voiced: Voiced[] = [];
    for (const voice of plan.voices) {
      if (!(voice.sourceRate > 0) || this.#silent(voice.asset)) continue;
      if (voice.sourceRate * this.#rate > MAX_RATE) continue;
      const key = voice.source === 'audio' ? audioKey(voice.itemId) : this.#slotOf.get(voice.itemId);
      const element = key ? this.#elements.get(key) : undefined;
      if (!key || !(element instanceof HTMLMediaElement) || element.error || element.ended) continue;
      if (Number.isFinite(element.duration) && voice.sourceSeconds >= element.duration - EXACT_SECONDS) continue;
      voiced.push({ voice, key, element });
    }
    return voiced;
  }

  /** 从头起钟（起播、播放中定位）：先按墙钟从这一刻算，主声音重新挑，最多等它 `LEAD_START_MS` 走起来。 */
  #restartClock(now: number): void {
    this.#clockStart = now;
    this.#timeStart = this.#time;
    this.#tickAt = now;
    this.#tickRate = this.#rate;
    this.#lead = null;
    this.#locked = false;
    this.#offset = 0;
    this.#startBy = now + LEAD_START_MS;
    this.#wait = 'start';
    this.#leadReady = false;
    this.#seen = new WeakMap();
  }

  /** 不跟主声音了：墙钟从 `at` 那一刻（引擎时间是现在的 `#time`）接着走，时钟不跳。 */
  #unlock(at: number): void {
    this.#locked = false;
    this.#offset = 0;
    this.#clockStart = at;
    this.#timeStart = this.#time;
  }

  /**
   * 播放中这一个 tick 的引擎时间（架构设计 §9.4「播放时钟」）。跟着主声音时按它换算：
   * `t = t_plan + (currentTime − sourceSeconds_plan) / sourceRate`（映射取上一份计划里它的声音），加上交接留下的差；
   * 差按它走过的路程以 `LEAD_SLEW` 收拢，它停（缓冲）时钟也停，永不倒退。起播还在等它时停在原处，其余按墙钟。
   */
  #clockTime(now: number): number {
    if (this.#locked) {
      const lead = this.#plan ? this.#leadIn(this.#plan) : null;
      if (lead) {
        const raw = leadTime(this.#planTime, lead);
        const step = raw + this.#offset - this.#time;
        // 这一步走得不合理（往回跳、比墙钟多走了一大截：元素换了、被重新定位）就不跟它，回墙钟、下一轮重新看。
        const expected = ((now - this.#tickAt) / 1000) * Math.max(this.#rate, this.#tickRate);
        if (step >= -RESYNC_SECONDS && step <= expected + RESYNC_SECONDS) {
          if (step <= 0) return this.#time;
          this.#offset -= Math.sign(this.#offset) * Math.min(Math.abs(this.#offset), LEAD_SLEW * step);
          return Math.max(this.#time, raw + this.#offset);
        }
      }
      this.#unlock(this.#tickAt);
    } else if (this.#startBy !== null) {
      if (now < this.#startBy && this.#lead) return this.#time;
      // 等够了还没走起来：从这一刻起按墙钟走，它走起来之后再交接过去。
      this.#startBy = null;
      this.#wait = null;
      this.#clockStart = now;
      this.#timeStart = this.#time;
      return this.#time;
    }
    return this.#timeStart + ((now - this.#clockStart) / 1000) * this.#rate;
  }

  /** 主声音在这份计划里的声音与元素；不在（放完了、换了元素）是 null。 */
  #leadIn(plan: FramePlan): Voiced | null {
    const lead = this.#lead;
    return lead ? (this.#voiced(plan).find((v) => v.voice.itemId === lead.itemId && v.key === lead.key) ?? null) : null;
  }

  /**
   * 对过元素之后看主声音（每个 tick 一轮）：还在、没卡死就不换（粘性）；放完了（不在计划里、元素放到头、出错、能放却一直不走）
   * 时钟先按墙钟接着走，按 `#pickLead` 挑下一个。没跟上的主声音真正走起来、偏差在 `RESYNC_SECONDS` 之内就跟上它：起播时直接从它
   * 这一刻起钟，交接时留下差慢慢收；偏得更多先由 `#drive` 重新定位。只有一个声音、或声音互不重叠时任一刻只有一个候选，就是它。
   */
  #chooseLead(now: number): void {
    const round = ++this.#round;
    const voiced = this.#plan ? this.#voiced(this.#plan) : [];
    const moving = new Set<Voiced>();
    const stuck = new Set<Voiced>();
    for (const v of voiced) {
      const { element } = v;
      const time = element.currentTime;
      const seen = this.#seen.get(element);
      const watched = seen !== undefined && seen.round === round - 1;
      const moved = watched && time > seen.time && !element.paused && !element.seeking;
      const movedAt = moved || !watched ? now : seen.movedAt;
      this.#seen.set(element, { time, round, movedAt });
      if (moved) moving.add(v);
      else if (!buffering(element) && now - movedAt > LEAD_STUCK_MS) stuck.add(v);
    }
    const usable = voiced.filter((v) => !stuck.has(v));
    const current = this.#lead;
    let lead = current ? usable.find((v) => v.voice.itemId === current.itemId && v.key === current.key) : undefined;
    if (!lead) {
      if (this.#locked) this.#unlock(now);
      lead = this.#pickLead(usable);
      this.#lead = lead ? { itemId: lead.voice.itemId, key: lead.key } : null;
    }
    if (!lead) {
      // 没有声音（没有音频、视频没有音轨、实例静音了）：按墙钟走，不等。
      if (this.#startBy !== null) this.#unlock(now);
      this.#startBy = null;
      this.#wait = null;
      return;
    }
    const { element, voice } = lead;
    if (this.#locked && element.seeking) this.#unlock(now);
    if (!this.#locked && moving.has(lead) && Math.abs(element.currentTime - voice.sourceSeconds) <= RESYNC_SECONDS) {
      this.#offset = this.#startBy !== null ? 0 : this.#time - leadTime(this.#planTime, lead);
      this.#locked = true;
      this.#startBy = null;
    }
    this.#leadReady = !buffering(element);
    this.#wait = this.#locked ? (buffering(element) ? 'stall' : null) : this.#startBy !== null ? 'start' : null;
  }

  /** 挑主声音：先比开始时刻（早的先），再比轨道顺序、实例 ID。只看视频本身，同一份视频每次挑同一个。 */
  #pickLead(voiced: Voiced[]): Voiced | undefined {
    const sequence = this.#video?.sequence;
    if (voiced.length <= 1 || !sequence) return voiced[0];
    const ranked = voiced.map((v) => {
      const item = sequence.items.find((i) => i.id === v.voice.itemId);
      const order = sequence.tracks.find((track) => track.id === item?.trackId)?.order ?? 0;
      return { v, start: item ? itemRangeSeconds(item, sequence.fps).start : 0, order };
    });
    ranked.sort((a, b) => a.start - b.start || a.order - b.order || compareIds(a.v.voice.itemId, b.v.voice.itemId));
    return ranked[0]!.v;
  }

  /** 给这一刻出视频的实例分元素：还在画面上的留在原槽，新来的挑离目标时刻最近的空槽（少定位一次）。 */
  #assignSlots(videos: Map<Id, { asset: VersionRef; target: Target }>): void {
    const slotCount = (asset: VersionRef) => this.#slotCounts.get(`${asset.id}:${asset.revision}`) ?? 1;
    const used = new Set<MediaKey>();
    for (const [itemId, key] of this.#slotOf) {
      const video = videos.get(itemId);
      // 换了素材版本、或者编辑之后槽变少了，原来的槽就不算数。
      const valid = video && Array.from({ length: slotCount(video.asset) }, (_, slot) => videoKey(video.asset, slot)).includes(key);
      if (valid) used.add(key);
      else this.#slotOf.delete(itemId);
    }
    for (const [itemId, { asset, target }] of videos) {
      if (this.#slotOf.has(itemId)) continue;
      const count = slotCount(asset);
      let best: MediaKey | null = null;
      let bestDistance = Infinity;
      for (let slot = 0; slot < count; slot++) {
        const key = videoKey(asset, slot);
        if (used.has(key)) continue;
        const element = this.#elements.get(key);
        const distance = element instanceof HTMLMediaElement ? Math.abs(element.currentTime - target.seconds) : Infinity;
        if (best === null || distance < bestDistance) {
          best = key;
          bestDistance = distance;
        }
      }
      if (best === null) continue;
      used.add(best);
      this.#slotOf.set(itemId, best);
    }
  }

  /**
   * 播放中容许元素偏离目标多少（素材秒）。要的速度（实例的速率乘倍速）在 `MAX_RATE` 之内时是 `RESYNC_SECONDS`。超过时元素
   * 只能按上限放、一直落后：还按 `RESYNC_SECONDS` 算，几十毫秒就偏满一次，元素不停地重新定位，画面一直在等定位。这时按播放的
   * 时间容许同样久（`RESYNC_SECONDS` 乘要的速度）：元素按上限连着放，落后攒够了才定位一次，两次定位之间不少于 `RESYNC_SECONDS`。
   */
  #slack(sourceRate: number): number {
    const wanted = sourceRate * this.#rate;
    return wanted > MAX_RATE ? RESYNC_SECONDS * wanted : RESYNC_SECONDS;
  }

  /** 让一个元素对上目标。`run` 为假时播放中也先停在原处（时钟在等主声音，见 `#runs`），偏过 `#slack` 才重新定位。 */
  #drive(element: HTMLMediaElement, target: Target, run: boolean): void {
    element.muted = target.muted || this.#monitor.muted;
    element.volume = target.volume * this.#monitor.volume;
    // 元数据到了才能定位（loadedmetadata 时再来）；一次定位落地之前不改 currentTime，否则一直到不了 seeked。
    if (element.readyState < HTMLMediaElement.HAVE_METADATA || element.seeking) return;
    const playing = this.#playing && target.rate > 0;
    const seconds = clampToMedia(element, target.seconds);
    const drift = element.currentTime - seconds;
    if (playing) sample(this.#stats.drift, Math.abs(drift));
    if (Math.abs(drift) > (playing && !this.#reseat ? this.#slack(target.rate) : EXACT_SECONDS)) {
      if (!element.paused && !(playing && run)) element.pause();
      if (playing) this.#stats.resyncs++;
      element.currentTime = seconds;
      return;
    }
    if (!playing || !run) {
      if (!element.paused) element.pause();
      return;
    }
    // 只出画面的静音元素偏得不多就调速追上引擎时钟（领先就放慢），不再定位。出声的元素（主声音与别的声音）不调速，只按要的速度放：
    // Chromium 保持音高时速度一离开 1 就切到 WSOLA 变速，进出各断一下，按帧来回调速在声音里留下一串爆音（电流音），实测也追不回
    // 声音的实际进度；偏得多了照上面重新定位。
    const correction = target.muted && Math.abs(drift) > 0.02 ? Math.max(-0.5, Math.min(0.5, -drift * 2)) : 0;
    element.playbackRate = Math.max(MIN_RATE, Math.min(MAX_RATE, target.rate * this.#rate * (1 + correction)));
    if (element.paused) void element.play().catch(() => {});
  }

  #sourceOf(layer: MediaLayer): SourceElement | null {
    const key = layer.kind === 'video' ? this.#slotOf.get(layer.itemId) : imageKey(layer.asset);
    const element = key ? this.#elements.get(key) : undefined;
    return element instanceof HTMLVideoElement || element instanceof HTMLImageElement ? element : null;
  }

  /**
   * 一层现在能不能画：`pending` 是还在载入或定位（画面会来，先留着上一帧）；`absent` 是没有元素或载入失败，
   * 不等它。定位时 readyState 会掉到 HAVE_METADATA，那也算 `pending`，否则每次跳转都先闪一帧空的。
   */
  #readiness(layer: MediaLayer): Readiness {
    if (this.#kernelDecoded(layer)) {
      // SVG 图片在 WASM 里按输出的长边光栅（贴纸的换色也在那里做），GIF 在 WASM 里解成动图按时刻取帧：等的是素材字节，不是图片元素。
      const state = this.#assets?.get(layer.asset, BYTES);
      return state?.state === 'ready' ? 'ready' : state?.state === 'loading' ? 'pending' : 'absent';
    }
    const element = this.#sourceOf(layer);
    if (!element) return 'absent';
    if (element instanceof HTMLImageElement) {
      if (!element.complete) return 'pending';
      return element.naturalWidth > 0 ? 'ready' : 'absent';
    }
    if (element.error) return 'absent';
    if (element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || element.seeking) return 'pending';
    const seconds = clampToMedia(element, layer.sourceSeconds ?? 0);
    const sourceRate = layer.sourceRate ?? 1;
    const tolerance = this.#playing && sourceRate > 0 ? this.#slack(sourceRate) : EXACT_SECONDS;
    return Math.abs(element.currentTime - seconds) <= tolerance ? 'ready' : 'pending';
  }

  /**
   * 画当前计划。有层还在定位时先留着上一帧，等不及了再画（返回 false 表示这次没画）。画面按画布像素（序列画布乘
   * `scale`）在 WASM 里画好，整帧放到画布上；画不出来的东西（跳过的层、效果、按硬切的转场）与内核的提示报出来，
   * 还在取的文档与素材不算。
   */
  #paint(): boolean {
    const plan = this.#plan;
    const context = this.#context;
    const planner = this.#planner;
    if (!plan || !context || !planner) return true;
    const layers = drawnLayers(plan);
    const states = new Map(layers.filter(isMediaLayer).map((layer) => [layer.itemId, this.#readiness(layer)]));
    const scrubbing = !this.#playing && this.#scrubTimer !== null;
    // 拖动中还在定位的层：元素读过画面就先用那张，不等。
    const stale = new Map<Id, ImageData>();
    for (const layer of scrubbing ? layers.filter(isMediaLayer) : []) {
      const element = states.get(layer.itemId) === 'pending' && !this.#kernelDecoded(layer) ? this.#sourceOf(layer) : null;
      const picture = element ? this.#lastPictures.get(element) : undefined;
      if (picture) stale.set(layer.itemId, picture);
    }
    // iframe 还露着、这一帧却切不开（合成进了转场、与别的合成重叠）而要画替身，替身还在来（Runtime 还在备播放副本、元素还没挂上，
    // 或还在定位）：不等它，画布按透明底画、iframe 不收，实时层多撑一会儿；替身到了（元素挂上、媒体事件）再画不透明的那一帧、
    // 收起 iframe，不黑屏。导出不经过这里。
    const heldByLive = new Set<Id>(
      !plan.live && this.#liveHost && this.#liveOn !== null
        ? layers
            .filter(isMediaLayer)
            .filter((layer) => layer.itemId === this.#liveOn && this.#coming(layer, states.get(layer.itemId)))
            .map((layer) => layer.itemId)
        : [],
    );
    const waiting = [...states].some(([itemId, state]) => state === 'pending' && !stale.has(itemId) && !heldByLive.has(itemId));
    if (waiting) {
      const now = performance.now();
      this.#holdSince ??= now;
      if (now - this.#holdSince < (this.#playing ? HOLD_PLAYING_MS : HOLD_PAUSED_MS)) return false;
    }
    this.#holdSince = null;
    this.#dirty = false;
    // 播放中、拖动中与先用旧画面时按像素预算画（内容不变）；停住时画原尺寸，与导出同一帧。
    const quality = this.#playing || (scrubbing && (this.#dragging || stale.size > 0)) ? 'playback' : 'exact';
    const { width, height } = paintSize(plan.canvas, this.#scale, quality, this.#budget.pixels);
    const begun = performance.now();
    const pending = new Set<Id>();
    const notes: string[] = [];
    let rendered: RenderedFrame;
    let transparent = plan.live !== undefined || heldByLive.size > 0;
    try {
      this.#sendDocuments(planner, layers, pending);
      // 暂停时转写取到了只叫重画、不重新对元素：在这里送上，这一帧就按转写画声波。
      if (this.#speechLoading) this.#sendSpeech(planner);
      this.#sendAssets(planner, layers, pending);
      const start = performance.now();
      this.#sendPictures(planner, layers, states, stale, width, height, quality);
      const uploaded = performance.now();
      this.#uploadMs = uploaded - start;
      // 底是实时合成层、或替身还在来而 iframe 还撑着时画透明底（背景也不铺），iframe 从画布的透明处露出来。
      try {
        rendered = transparent ? planner.render(this.#time, width, height, { transparent: true }) : planner.render(this.#time, width, height);
      } catch (error) {
        // 替身还在来时的透明底叠不上去（发光像素）：这一帧按不透明的画，替身的位置先空着。
        if (plan.live || heldByLive.size === 0 || !(error instanceof PlanFailure) || error.code !== EMISSIVE_STRAIGHT_ALPHA) throw error;
        transparent = false;
        rendered = planner.render(this.#time, width, height);
      }
      if (this.#playing) {
        sample(this.#stats.uploadMs, this.#uploadMs);
        sample(this.#stats.renderMs, performance.now() - uploaded);
      }
      // 这一帧的声波还是占位的样子：频谱到了就送进去，再画一次（播放中下一帧自然会画）。
      if (this.#sendSpectra(planner, rendered.spectra, pending, notes)) this.#requestPaint();
      this.#requestFonts(planner, rendered);
    } catch (error) {
      if (!(error instanceof PlanFailure)) throw error;
      // 透明底上有发光像素：这一帧叠不到实时层上，这件合成退回替身或占位，重新算计划再画。
      if (plan.live && error.code === EMISSIVE_STRAIGHT_ALPHA) {
        this.#blockLive(plan.live.itemId, error.code);
        return true;
      }
      this.#setStatus({ kind: 'error', message: error.message });
      return true;
    }
    const { canvas } = context;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.putImageData(new ImageData(planner.frame(), width, height), 0, 0);
    // 播放中的在 tick 里记（连同对元素与界面更新）。
    if (quality === 'playback' && !this.#playing)
      this.#budget.record({ total: performance.now() - begun, upload: this.#uploadMs }, width * height, SCRUB_FRAME_MS, true);
    // 画布上已经是不透明的这一帧（替身或占位）：现在才收起底下的 iframe。
    if (!plan.live && !transparent && this.#liveHost) {
      this.#liveHost.show(null, plan.frame);
      this.#liveOn = null;
    }
    // 临时字幕不是视频里的实例：不给点选；内核对它的提示（跳过、警告）与还在取的层一样不报（记进 `pending`）。
    this.#setCaptionHits((rendered.captionHits ?? []).filter((hit) => hit.itemId !== LIVE_CAPTION_ITEM_ID));
    this.#textHits = rendered.textHits ?? [];
    if (noteTextHeights(rendered.textHeights ?? [], plan.canvas)) for (const listener of this.#textHeightListeners) listener();
    pending.add(LIVE_CAPTION_ITEM_ID);
    this.#painted = { revision: plan.sequenceRevision, frame: plan.frame };
    // 实时合成层的帧是 Interactive 档（动效视频设计 §4.3）：底下是 iframe 实时画的，不是导出的那一帧。
    this.#exact = quality === 'exact' && !plan.live && [...states.values()].every((state) => state === 'ready');
    // 画面出来了：没有还在来的媒体（实时层撑着的替身不算，舞台不再盖着载入面板）。
    const media = layers.filter(isMediaLayer).filter((layer) => !heldByLive.has(layer.itemId));
    const coming = media.some((layer) => this.#coming(layer, states.get(layer.itemId)));
    // 在视的媒体还在等兼容副本（还没有元素，Runtime 在转换）：画面出来过也重新盖上「正在准备预览」（产品设计 §5.1），
    // 不悄悄画成少一层的样子（例如透明代码包的预渲染还在转，只露出底下的实拍）。
    const converting = media
      .filter((layer) => states.get(layer.itemId) === 'absent' && !this.#kernelDecoded(layer) && this.#sourceOf(layer) === null)
      .filter((layer) => this.#preparing?.(layer.asset) !== undefined)
      .map((layer) => layer.asset);
    this.#setConverting(converting);
    if (converting.length > 0) this.#setPictured(false);
    else if (!coming) this.#setPictured(true);
    if (this.#playing) {
      this.#stats.presented++;
      sample(this.#stats.frames, plan.frame);
    }
    this.#stats.size = { width, height };
    const problems = [
      ...new Set([
        ...rendered.skipped.filter((item) => !pending.has(item.itemId)).map((item) => localizeText(item.message, item.messageRef) ?? item.message),
        // 内核的提示按引用认（`frameRender.itemNote` 写着实例）：还在取频谱的声波不报。
        ...rendered.warnings
          .filter((warning) => !pending.has(renderNote(warning.detailRef)?.item ?? ''))
          // 还在取本机字体的族不报缺字体（取不到时下一帧照报，与导出一致）。
          .filter((warning) => !this.#fontsLoading.has(missingFontFamily(warning.detailRef) ?? ''))
          // 转写还在取：先别说没有转写。
          .filter((warning) => !(this.#speechLoading && isSpeakerNote(warning.detailRef)))
          .map((warning) => localizeText(warning.detail, warning.detailRef) ?? warning.detail),
        ...notes,
      ]),
    ];
    // 「实时预览，导出前要烘焙」只在替身不可用时报：有可用替身的合成预览也走实时层，但导出用替身，不用提醒。
    const live = plan.live !== undefined && plan.live.standIn !== 'usable';
    if (problems.join('\n') !== this.#problems.join('\n') || live !== this.#liveShown) {
      this.#problems = problems;
      this.#liveShown = live;
      if (this.#status.kind === 'ready') this.#setStatus(this.#ready());
    }
    return true;
  }

  /**
   * 本机字体（架构设计 §9.1）：报过缺的族里排字点了名的 face（族名、字重、斜体）向宿主要（与导出冻结的同一份解析与
   * 抽法，只取那一个 face），到了注入计划器再画一次。每个 face 只要一次；取不到的照回退字体画，缺字体的提示照报。
   */
  #requestFonts(planner: RenderPlanner, rendered: RenderedFrame): void {
    for (const family of rendered.fonts ?? []) this.#fontsMissing.add(family);
    const source = this.#fonts;
    const fresh = (rendered.faces ?? []).filter((face) => {
      const family = face.family.trim();
      return family.length > 0 && family.length <= 200 && this.#fontsMissing.has(face.family) && !this.#fontsAsked.has(fontKey(face));
    });
    if (!source || fresh.length === 0) return;
    // 记在这一刻的表上：重试换了新表之后，这一批迟到的结果不动新表的计数。
    const counts = this.#fontsLoading;
    const loading = (face: FontFaceQuery, step: number) => {
      const count = (counts.get(face.family) ?? 0) + step;
      if (count > 0) counts.set(face.family, count);
      else counts.delete(face.family);
    };
    for (const face of fresh) {
      this.#fontsAsked.add(fontKey(face));
      loading(face, 1);
    }
    const inject = (faces: LoadedFace[]) => {
      if (this.#disposed) return;
      for (const { font, bytes } of faces) planner.addLocalFont(font, bytes);
    };
    source
      // 同一批里先到的（本机的、已经下载好的）先注入、先重画，不等还在下载的。
      .load(
        fresh.map((face) => ({ ...face, family: face.family.trim() })),
        (faces) => {
          inject(faces);
          if (!this.#disposed) this.#requestPaint();
        },
      )
      .then(inject)
      // 取不到（或计划器正在重新载入）：照回退字体画。
      .catch(() => {})
      .finally(() => {
        for (const face of fresh) loading(face, -1);
        if (!this.#disposed) this.#requestPaint();
      });
  }

  /**
   * 字幕层要读的文档（字幕文档与样式文档）与视频层的屏幕取景文档及其录制清单：取到的送正文，还没取到的先去取、送 `null`，用到它的层记进 `pending`。
   * 正文对象没变就不重送。
   */
  #sendDocuments(planner: RenderPlanner, layers: VisualLayer[], pending: Set<Id>): void {
    const wanted = new Map<Id, Id[]>();
    for (const layer of layers) {
      if (layer.kind !== 'caption') continue;
      for (const id of [layer.content.documentId, layer.content.styleDocumentId]) {
        if (id) wanted.set(id, [...(wanted.get(id) ?? []), layer.itemId]);
      }
    }
    // 屏幕取景（格式规范 §3.18）：取景文档与它派生自的录制清单，与导出冻结的同一对。
    for (const layer of layers) {
      const view = this.#screenViewOf(layer);
      if (!view) continue;
      const manifest = this.#documentRecords[view]?.sourceDocumentId;
      for (const id of manifest ? [view, manifest] : [view]) wanted.set(id, [...(wanted.get(id) ?? []), layer.itemId]);
    }
    const documents: FrozenDocument[] = [];
    for (const [documentId, itemIds] of wanted) {
      // 临时字幕层的文档在界面里，不向 Runtime 取。
      const live = this.#liveDocuments?.find((document) => document.documentId === documentId);
      if (live) {
        documents.push(live);
        continue;
      }
      const record = this.#documentRecords[documentId];
      let body: unknown = null;
      if (record && this.#documents) {
        body = this.#documents.peek(documentId, record.currentRevision);
        if (body === undefined) {
          this.#documents.load(documentId, record.currentRevision);
          for (const itemId of itemIds) pending.add(itemId);
          body = null;
        }
      }
      const parent = record?.sourceDocumentId ? this.#documentRecords[record.sourceDocumentId] : undefined;
      const schema = isRecord(body) && typeof body.schema === 'string' ? body.schema : undefined;
      documents.push({
        documentId,
        ...(record ? { kind: record.kind } : {}),
        ...(schema ? { schema } : {}),
        lineKind: parent?.kind === 'translation' ? 'translation' : 'original',
        ...(record?.sourceDocumentId ? { sourceDocumentId: record.sourceDocumentId } : {}),
        ...(record?.sourceAssetId ? { sourceAssetId: record.sourceAssetId } : {}),
        body,
      });
    }
    const sent = this.#sentDocuments;
    const same =
      sent?.length === documents.length &&
      documents.every((document, index) => {
        const previous = sent[index]!;
        return (
          previous.documentId === document.documentId &&
          previous.body === document.body &&
          previous.lineKind === document.lineKind &&
          previous.sourceDocumentId === document.sourceDocumentId &&
          previous.sourceAssetId === document.sourceAssetId
        );
      });
    if (same) return;
    planner.setDocuments(documents);
    this.#sentDocuments = documents;
  }

  /**
   * 转写：按文稿触发的闪避与写了 `speaker` 的声波要视频里的每份转写，WASM 投成有效词流（按说话人分开的区间给声波）；
   * 字幕要它的字幕文档派生自的那份转写（逐词动画与强调按转写里的词推进）。都与导出同一份。已经取到的送进去，还没取到的
   * 先去取，取到之后下一次对元素时送上。正文对象没变就不重送。
   */
  #sendSpeech(planner: RenderPlanner): void {
    const sequence = this.#video?.sequence;
    const all =
      (sequence?.ducking?.some((rule) => rule.enabled && rule.trigger.kind === 'speech') ?? false) ||
      (sequence?.items.some((item) => item.type === 'visualizer' && !!item.visualizer.speaker) ?? false);
    const forCaptions = new Set<Id>();
    for (const item of sequence?.items ?? []) {
      if (item.type !== 'caption' || !item.enabled) continue;
      const parent = this.#documentRecords[item.documentId]?.sourceDocumentId;
      if (parent && this.#documentRecords[parent]?.kind === 'speech') forCaptions.add(parent);
    }
    const transcripts: SpeechTranscript[] = [];
    let loading = false;
    if ((all || forCaptions.size > 0) && this.#documents) {
      for (const record of Object.values(this.#documentRecords)) {
        if (record.kind !== 'speech' || (!all && !forCaptions.has(record.id))) continue;
        const body = this.#documents.peek(record.id, record.currentRevision);
        if (body === undefined) {
          this.#documents.load(record.id, record.currentRevision);
          loading = true;
          continue;
        }
        transcripts.push({ documentId: record.id, ...(record.sourceAssetId ? { sourceAssetId: record.sourceAssetId } : {}), body });
      }
    }
    this.#speechLoading = loading;
    const sent = this.#sentSpeech;
    const same =
      sent.length === transcripts.length &&
      transcripts.every((transcript, index) => {
        const previous = sent[index]!;
        return (
          previous.documentId === transcript.documentId &&
          previous.sourceAssetId === transcript.sourceAssetId &&
          previous.body === transcript.body
        );
      });
    if (same) return;
    planner.setSpeech(transcripts);
    this.#sentSpeech = transcripts;
  }

  /**
   * Lottie 与角色层（角色另有动作轨）、模板的图片台标与 SVG、GIF 图片层、屏幕取景的指针轨与光标图片的素材字节：取到的送进去（同一份只送一次），
   * 还在取的层记进 `pending`。
   */
  #sendAssets(planner: RenderPlanner, layers: VisualLayer[], pending: Set<Id>): void {
    for (const layer of layers) {
      if (layer.kind === 'caption') {
        const id = layer.content.styleDocumentId;
        const record = id ? this.#documentRecords[id] : undefined;
        for (const asset of record?.revisions?.[record.currentRevision]?.assetRefs ?? []) {
          if (!this.#assets) continue;
          const state = this.#assets.get(asset, BYTES);
          if (state.state === 'ready') planner.setAsset(asset, state.value);
          else if (state.state === 'loading') pending.add(layer.itemId);
        }
        continue;
      }
      let assets: unknown[];
      if (layer.kind === 'generator' && (layer.content.generator === 'baocut.lottie' || layer.content.generator === 'baocut.template'))
        assets = [layer.content.parameters.asset];
      else if (layer.kind === 'generator' && layer.content.generator === 'baocut.puppet')
        assets = [layer.content.parameters.asset, layer.content.parameters.motion];
      else if (isMediaLayer(layer) && this.#kernelDecoded(layer)) assets = [layer.asset];
      else {
        const view = this.#screenViewOf(layer);
        if (!view) continue;
        assets = this.#screenViewAssets(view);
      }
      for (const asset of assets) {
        if (!isVersionRef(asset) || !this.#assets) continue;
        const state = this.#assets.get(asset, BYTES);
        if (state.state === 'ready') planner.setAsset(asset, state.value);
        else if (state.state === 'loading') pending.add(layer.itemId);
      }
    }
  }

  /** 视频层的实例引用的屏幕取景文档（格式规范 §3.18）；有分屏、不是视频实例（如合成的替身）时没有。 */
  #screenViewOf(layer: VisualLayer): Id | undefined {
    if (layer.kind !== 'video' || layer.panels) return undefined;
    const item = this.#video?.sequence.items.find((candidate) => candidate.id === layer.itemId);
    return item?.type === 'video' && item.assetRef.id === layer.asset.id ? item.screenView?.documentId : undefined;
  }

  /** 屏幕取景要的素材：录制清单里的指针轨与光标图片（清单还没取到时没有，取到之后下一次对元素时补上）。 */
  #screenViewAssets(view: Id): unknown[] {
    const manifest = this.#documentRecords[view]?.sourceDocumentId;
    const record = manifest ? this.#documentRecords[manifest] : undefined;
    const body = record && this.#documents?.peek(record.id, record.currentRevision);
    if (!isRecord(body)) return [];
    const streams = Array.isArray(body.streams) ? body.streams : [];
    const pointer = isRecord(body.pointer) ? body.pointer : {};
    if (pointer.mode === 'none') return [];
    const cursors = Array.isArray(pointer.cursors) ? pointer.cursors : [];
    return [
      ...streams.filter((stream) => isRecord(stream) && stream.role === 'pointer').map((stream) => (stream as { assetRef?: unknown }).assetRef),
      ...(pointer.mode === 'separate' ? cursors.map((cursor) => (isRecord(cursor) ? cursor.assetRef : undefined)) : []),
    ];
  }

  /**
   * 声波要的素材频谱（计划器报缺的那些）：取到的送进去（返回 true，要再画一次），还在算的实例记进 `pending`。
   * 太大的素材预览不分析，报一条提示进 `notes`；解不出声音的由内核的提示报出来。
   */
  #sendSpectra(planner: RenderPlanner, missing: readonly MissingSpectrum[], pending: Set<Id>, notes: string[]): boolean {
    if (!this.#assets) return false;
    let sent = false;
    for (const { itemId, asset } of missing) {
      const size = this.#video?.assets[asset.id]?.revisions[asset.revision]?.byteLength ?? 0;
      if (size > SPECTRUM_MAX_BYTES) {
        notes.push(E.spectrumTooLarge(itemId, asset.id, SPECTRUM_MAX_BYTES / 1024 / 1024));
        continue;
      }
      this.#spectrum ??= spectrumDecoder(planner);
      const state = this.#assets.get(asset, this.#spectrum);
      if (state.state === 'ready') sent = planner.setAudioSpectrum(asset, state.value) || sent;
      else if (state.state === 'loading') pending.add(itemId);
    }
    return sent;
  }

  /**
   * 媒体层这一刻的画面：从媒体元素读出像素送进去（每个元素一帧只读一次，同一张图片可以给好几个实例）。读出来的
   * 画面不比输出大（按铺满输出缩小），源区域在 WASM 那边按比例取，所以别的尺寸下读的画面也能用。`stale` 是拖动中
   * 先用元素上一张画面的层。没有画面的层不送，由 WASM 跳过。
   */
  #sendPictures(
    planner: RenderPlanner,
    layers: VisualLayer[],
    states: Map<Id, Readiness>,
    stale: Map<Id, ImageData>,
    width: number,
    height: number,
    quality: PaintQuality,
  ): void {
    planner.clearPictures();
    const before = this.#sentPictures;
    this.#sentPictures = new Map();
    const read = new Map<SourceElement, ImageData | null>();
    for (const layer of layers) {
      if (!isMediaLayer(layer) || this.#kernelDecoded(layer)) continue;
      let pixels = stale.get(layer.itemId) ?? null;
      const element = states.get(layer.itemId) === 'ready' ? this.#sourceOf(layer) : null;
      if (element) {
        if (!read.has(element)) {
          const picture = this.#readPixels(element, { width, height }, quality);
          if (picture) this.#lastPictures.set(element, picture);
          read.set(element, picture);
        }
        pixels = read.get(element) ?? null;
      }
      if (!pixels || this.#sentPictures.get(layer.itemId) === pixels) continue;
      // 还是上一帧那一份（静态图片按尺寸只读一次）：WASM 接着用，不再送一遍、预乘一遍。
      if (before.get(layer.itemId) !== pixels || !planner.keepPicture(layer.itemId)) {
        planner.setPicture(layer.itemId, pixels.data, pixels.width, pixels.height);
      }
      this.#sentPictures.set(layer.itemId, pixels);
    }
  }

  /** 图片层的素材是 SVG 或动图（GIF、APNG；按素材版本的媒体类型）：画面由 WASM 从字节光栅或解码（与导出同一份），不读图片元素的像素。 */
  #kernelDecoded(layer: MediaLayer): boolean {
    if (layer.kind !== 'image') return false;
    const mediaType = this.#video?.assets[layer.asset.id]?.revisions[layer.asset.revision]?.mediaType;
    return mediaType === 'image/svg+xml' || isAnimatedImageType(mediaType);
  }

  #readPixels(element: SourceElement, output: PaintSize, quality: PaintQuality): ImageData | null {
    const [sourceWidth, sourceHeight] =
      element instanceof HTMLVideoElement ? [element.videoWidth, element.videoHeight] : [element.naturalWidth, element.naturalHeight];
    if (!(sourceWidth > 0 && sourceHeight > 0)) return null;
    const { width: w, height: h } = pictureSize({ width: sourceWidth, height: sourceHeight }, output, quality);
    const still = element instanceof HTMLImageElement ? element : null;
    const size = `${w}x${h}`;
    let kept = still ? this.#stills.get(still) : undefined;
    if (still && kept?.src !== still.currentSrc) {
      kept = { src: still.currentSrc, pictures: new Map() };
      this.#stills.set(still, kept);
    }
    const known = kept?.pictures.get(size);
    if (known) return known;
    this.#scratch ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const scratch = this.#scratch;
    if (!scratch) return null;
    if (scratch.canvas.width !== w || scratch.canvas.height !== h) {
      scratch.canvas.width = w;
      scratch.canvas.height = h;
    }
    scratch.clearRect(0, 0, w, h);
    scratch.drawImage(element, 0, 0, w, h);
    const picture = scratch.getImageData(0, 0, w, h);
    if (kept) {
      // 只留最近的两个尺寸（播放与停住）：改了窗口大小，旧尺寸的不再留着
      if (kept.pictures.size >= 2) kept.pictures.delete(kept.pictures.keys().next().value!);
      kept.pictures.set(size, picture);
    }
    return picture;
  }

  #ready(): PreviewStatus {
    return {
      kind: 'ready',
      ...(this.#problems.length > 0 ? { problems: this.#problems } : {}),
      ...(this.#liveShown ? { live: true as const } : {}),
    };
  }

  /** 媒体元素的状态；还没有元素、是因为 Runtime 在准备兼容副本时，说在等副本、带上进度。 */
  #probe(element: Parameters<typeof probeElement>[0], asset: VersionRef): Pick<MediaProbe, 'wait' | 'element' | 'progress'> {
    const probe = probeElement(element);
    const progress = probe.wait === 'no-element' ? this.#preparing?.(asset) : undefined;
    return progress === undefined ? probe : { ...probe, wait: 'preparing', progress };
  }

  /** 给卡住诊断的快照：卡在哪一步、哪些媒体层与声音还没好、哪些文档与字体还在取。 */
  #snapshot(): PreviewSnapshot {
    const plan = this.#plan;
    const painted = this.#painted;
    const media: MediaProbe[] = [];
    const documents = new Set<Id>();
    if (plan) {
      for (const layer of drawnLayers(plan)) {
        if (layer.kind === 'caption') {
          for (const id of [layer.content.documentId, layer.content.styleDocumentId]) {
            const record = id ? this.#documentRecords[id] : undefined;
            if (id && record && this.#documents?.peek(id, record.currentRevision) === undefined) documents.add(id);
          }
        }
        if (!isMediaLayer(layer) || this.#readiness(layer) === 'ready') continue;
        // 实时层撑着的替身（`heldByLive`）：画面有，转换慢不算卡住。
        if (!plan.live && layer.itemId === this.#liveOn) continue;
        const wantedSeconds = layer.kind === 'video' ? (layer.sourceSeconds ?? 0) : null;
        if (this.#kernelDecoded(layer)) {
          const state = this.#assets?.get(layer.asset, BYTES).state;
          media.push({
            itemId: layer.itemId,
            assetId: layer.asset.id,
            kind: layer.kind,
            wait: state === 'loading' ? 'bytes-loading' : 'bytes-missing',
            wantedSeconds,
            element: null,
          });
        } else media.push({ itemId: layer.itemId, assetId: layer.asset.id, kind: layer.kind, wantedSeconds, ...this.#probe(this.#sourceOf(layer), layer.asset) });
      }
      // 只出声的（音频实例，或轨道隐藏的视频）：元素没有这一刻的数据就没有声音。
      for (const voice of plan.voices) {
        if (media.some((probe) => probe.itemId === voice.itemId)) continue;
        const key = voice.source === 'audio' ? audioKey(voice.itemId) : this.#slotOf.get(voice.itemId);
        const probe = this.#probe(key ? (this.#elements.get(key) as HTMLMediaElement | undefined) : null, voice.asset);
        if (probe.wait === 'position') continue;
        media.push({
          itemId: voice.itemId,
          assetId: voice.asset.id,
          kind: voice.source === 'audio' ? 'audio' : 'video',
          wantedSeconds: voice.sourceSeconds,
          ...probe,
        });
      }
    }
    return {
      status: this.#status.kind,
      planner: this.#planner ? 'ready' : 'loading',
      video: this.#video !== null,
      videoError: this.#videoError,
      plan: plan !== null,
      canvas: this.#context !== null,
      playing: this.#playing,
      painted,
      paintWanted:
        this.#playing ||
        this.#dirty ||
        this.#paintTimer !== null ||
        (plan !== null && (painted?.frame !== plan.frame || painted.revision !== plan.sequenceRevision)),
      media,
      documents: [...documents],
      fonts: [...this.#fontsLoading.keys()],
    };
  }

  /**
   * 暂停时的重画：同一轮里的多次请求合成一次；还在等定位就过一会儿再试（媒体事件也会再叫）。
   * 不用 requestAnimationFrame：窗口被挡住时它不跑，而停住的那一帧应该先画好。
   */
  #requestPaint(delay = 0): void {
    if (this.#disposed) return;
    // 播放中下一个 tick 自然会画：记下要重画，同一帧也不跳过。
    if (this.#playing) {
      this.#dirty = true;
      return;
    }
    if (this.#paintTimer) {
      if (delay > 0) return;
      clearTimeout(this.#paintTimer);
    }
    this.#paintTimer = setTimeout(() => {
      this.#paintTimer = null;
      try {
        if (!this.#playing && !this.#paint()) this.#requestPaint(HOLD_PAUSED_MS);
      } catch (error) {
        // 意外的错：打出来，下一次请求照常画（不在这里重试，免得每秒刷一遍同一个错）。
        this.#watch.noteError('重画', error); // i18n-ignore: 开发日志
      }
    }, delay);
  }

  #cancelPaint(): void {
    if (this.#paintTimer) clearTimeout(this.#paintTimer);
    this.#paintTimer = null;
  }

  #endScrub(): void {
    if (this.#scrubTimer) clearTimeout(this.#scrubTimer);
    this.#scrubTimer = null;
    this.#dragging = false;
  }

  #listen(element: SourceElement | HTMLAudioElement, on: boolean): void {
    const method = on ? 'addEventListener' : 'removeEventListener';
    if (element instanceof HTMLImageElement) {
      element[method]('load', this.#onMediaEvent);
      element[method]('error', this.#onMediaEvent);
      return;
    }
    for (const type of ['loadedmetadata', 'loadeddata', 'seeked', 'error'] as const) element[method](type, this.#onMediaEvent);
  }

  /** 元数据到了可以定位、定位落地了、有画面了：按最新的计划再对一次（旧的定位结果不会画在新的上面）。 */
  readonly #onMediaEvent = () => {
    try {
      this.#refresh();
    } catch (error) {
      this.#watch.noteError('处理媒体事件', error); // i18n-ignore: 开发日志
    }
  };
}

/** 这一帧要画的层：计划里的层，加上转场另一侧的层。 */
/** 本机字体 face 的键：族名、字重与斜体。 */
function fontKey(face: FontFaceQuery): string {
  return `${face.family}\u0000${face.weight}\u0000${face.italic}`;
}

function drawnLayers(plan: FramePlan): VisualLayer[] {
  return plan.layers.flatMap((layer) => (layer.transition?.partner ? [layer, layer.transition.partner] : [layer]));
}

/** 源时刻超出素材时长时停在最后：否则每次定位都落不到目标，会一直重试。 */
function clampToMedia(element: HTMLMediaElement, seconds: number): number {
  return Number.isFinite(element.duration) ? Math.min(seconds, element.duration) : seconds;
}

/** 主声音这一刻说的引擎时间：按它在 `planTime` 那份计划里的时间映射，把元素的 `currentTime` 换回序列时间。 */
function leadTime(planTime: number, { voice, element }: Voiced): number {
  return planTime + (element.currentTime - voice.sourceSeconds) / voice.sourceRate;
}

/** 元素在定位，或手上的数据不够往下放（`waiting`）：放不动是在等数据，不是放不了。 */
function buffering(element: HTMLMediaElement): boolean {
  return element.seeking || element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA;
}

/** 实例 ID 按字符串比（ID 是 ASCII，与 render-graph 排声音的顺序一致）。 */
function compareIds(a: Id, b: Id): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isVersionRef(value: unknown): value is VersionRef {
  return isRecord(value) && typeof value.id === 'string' && typeof value.revision === 'string';
}

function dbToVolume(db: number): number {
  return Math.max(0, Math.min(1, 10 ** (db / 20)));
}
