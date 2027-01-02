/**
 * `bindings/editor-wasm` 的 TS 一侧（架构设计 §1.4、§13.1、§13.6）：界面与 Node 要的领域规则经这里调 Rust 的那一份，TS 不另写。
 * - 转写正文的句子与原文指纹（字幕与翻译核心）：翻译流程、译文核对、配音判过期、内容索引（Node）与界面的逐句对照（浏览器）；
 * - 舞台的框（`render-graph` 的 `item_box`）：`place` 与画布像素框互换、种类的缺省落位，与帧计划画层同一个实现；
 * - 引擎校验用的取值区间与缺省值（效果、闪避、音量、关键帧、动画）：界面的数字框按它们封顶；
 * - 已有转写的识别说话人（架构设计 §6.6）：声纹区分的结果做成提案、确认后应用（字幕与翻译核心的说话人应用）；
 * - 来源自带章节（架构设计 §3.5、§7.9）：平台的 `chapters[]`、简介里的时间戳大纲或显式大纲，吸附到转写的段落、句子起点；
 * - 模板层（视频格式规范 §3.17）：目录、新建一层、定义与实例互换、画幅锁与字幕避让、版面框几何与命中；
 * - 模板字幕样式的场景摘要（视频格式规范 §5.6「模板调整与来源」）：调整页、样式库的效果标签与适配判定只读它；
 * - 智能体自译写入时附带的块草稿（`alignDraft`，智能体自译对齐设计 §4.4）：与翻译流程接受 `lines/1` 草稿同一条验收路径；
 * - 智能体读句子时的阅读预算与片标提示（同一设计 §4.3）：与翻译流程的 `lines/1` 页同一口径；
 * - 块对齐译文每一片的源词时间（同一设计 §4.6）：译文字幕条按标点与宽度断行、按块取时间。
 *
 * 实例化是同步的（WASM 约 6 MB，浏览器主线程同步编译的上限是 8 MB），所以调用方可以在渲染里直接调。
 * 载入字节的方式按环境分开：`node.ts` 从文件读，`browser.ts` 由 Vite 内联；两边导出同一组函数。
 */

import type { CaptionSceneSummary } from '@baocut/protocol';

export type { CaptionSceneSummary };

export const SENTENCE_DERIVATION = 'speech-doc/sentences';

/** 一句原文。`start` / `end` 是首词起点与末词终点，转写正文 `timescale` 下的整数刻度。 */
export interface SourceSentence {
  /** `s-<首词 ID>`。 */
  id: string;
  /** 句内可见的词，按词序；隐藏的词不在里面。 */
  wordIds: string[];
  text: string;
  /** 核心的内容指纹：`<词数>:<首词 ID>:<末词 ID>:<FNV-1a 的 36 进制>`。 */
  fingerprint: string;
  /** 首词的说话人；没有时省略。不进指纹。 */
  speaker?: string;
  start: number;
  end: number;
}

/** 一份转写的全部句子。 */
export interface SpeechSentences {
  derivation: typeof SENTENCE_DERIVATION;
  /** 转写正文的 `timescale`（没有时按 1 000 000）。 */
  timescale: number;
  /** 派生规则与全部句子的 ID、指纹的摘要（`sourceBasis.editViewHash`）。 */
  editViewHash: string;
  /**
   * 全文的内容指纹（核心的 `fingerprint`，算全部的词、含隐藏的）：与正文 `stages.asr` 同一种写法，二者不同说明转写之后
   * 有人改过原文（视频格式规范 §5.5）。
   */
  contentFingerprint: string;
  sentences: SourceSentence[];
}

/** 推框要看的实例字段（多给的字段不管，新建之前的草稿层也行）。 */
export interface StageItem {
  type: string;
  place?: object;
  mode?: string;
  shape?: object;
  sticker?: object;
  crop?: object;
  /** 文字的纵向钉点（`TextItem.verticalAlign`）。 */
  verticalAlign?: string;
  /**
   * 文字排出来的高（画布像素，没乘 `scale` 与 `scaleY`）：不是文档字段，由宿主拿渲染器量的值填（预览随帧报 `textHeights`）；
   * 没有时文字的框按框宽兜底成正方。
   */
  textHeight?: number;
}

/** 实例引用的素材（合成是预渲染）里推框要看的部分：种类与那个版本的视频信息。 */
export interface StageAsset {
  kind: string;
  video?: { displayWidth: number; displayHeight: number; pixelAspectRatio: { num: number; den: number } };
}

export interface StageCanvas {
  width: number;
  height: number;
}

/** 框：中心、未旋转的宽高（画布像素，左上原点）、绕中心顺时针的角度（度）。 */
export interface StagePose {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
}

export interface StageBox extends StagePose {
  flipX: boolean;
  flipY: boolean;
  /** 铺满画布：框不看 `place` 的位置与大小，只能转。 */
  fullscreen: boolean;
}

/** 写回 `place` 的字段：只有取整后与此刻不同的才有（百分比与角度一位小数，`scaleY` 三位）。 */
export interface PlaceChange {
  x?: number;
  y?: number;
  w?: number;
  scaleY?: number;
  rot?: number;
}

/** 种类的缺省落位：中心（画幅百分比）与框宽（宽度基准的百分比）。 */
export interface PlaceDefault {
  x: number;
  y: number;
  w: number;
}

/** 含两端的区间 `[下限, 上限]`。 */
export type Range = readonly [number, number];

/** 引擎校验用的取值区间与缺省值（滑杆的常用范围、步长与读数倍率是界面的设计，不在这里）。 */
export interface EngineRanges {
  fx: {
    /** `grayscale`、`sharpen`、`noise`、`vignette`、`effectIntensity`。 */
    amount: Range;
    /** `brightness`、`contrast`、`exposure`、`hue`、`saturation`。 */
    adjust: Range;
    temperature: Range;
    /** 540 短边下的像素。 */
    blur: Range;
    shadowBlur: Range;
    shadowOpacity: Range;
    /** 下限不含 0。 */
    strokeWidthMax: number;
  };
  ducking: { depth: Range; time: Range; defaults: { depth: number; attack: number; release: number } };
  /** 实例音量与音量包络（线性倍数）。 */
  volume: Range;
  /** 视频、音频实例的恒定变速（`setSpeed` 的速率，倍数）。 */
  speed: Range;
  keyframes: { maxPerProp: number; opacity: Range; volume: Range; percent: Range };
  animation: { duration: Range; period: Range; intensity: Range };
  confetti: {
    maxColors: number;
    /** 12 种单位形（属性页的次序）。 */
    shapes: readonly string[];
    size: Range;
    speed: Range;
    gravity: Range;
    drift: Range;
    spin: Range;
    /** 参考 540 短边下的 px/s²。 */
    wind: Range;
    opacity: Range;
    rate: Range;
    count: Range;
    interval: Range;
    angle: Range;
    spread: Range;
    /** `origin.x` 与 `origin.y`（盒内 %）。 */
    origin: Range;
  };
}

/** 进度条的一款：`bar` 用整个框，`square` 在框里取内切正方形，`frame` 是铺满画幅的边框。 */
export interface ProgressPreset {
  id: string;
  aspect: 'bar' | 'square' | 'frame';
  mainColor: string;
  secondaryColor: string;
  /** 属性页出几个色板（0–2）。 */
  numColors: number;
}

/** 声波的一款：`hasControl` 为 false 的款读时域，dB 窗、平滑与增益对它不起作用。 */
export interface VisualizerPreset {
  id: string;
  aspect: 'free' | 'square';
  mainColor: string;
  secondaryColor: string;
  minDb: number;
  maxDb: number;
  hasControl: boolean;
  numColors: number;
}

/** 彩纸的一款：色板、形状混合与缺省的发射参数。发射器的位置是盒内 %，`angle` 以屏幕坐标计（90 向下、−90 向上）。 */
export interface ConfettiPreset {
  id: string;
  colors: readonly string[];
  shapes: readonly string[];
  /** 改编来源（`库名/部件`）。 */
  sources: readonly string[];
  hasEmitterControl: boolean;
  emit: { mode: 'continuous' | 'burst'; rate: number; count: number; interval: number };
  emitters: readonly { x: number; y: number; angle?: number }[];
  angle: number;
  spread: number;
}

/** 元素的样式目录（目录次序），读渲染用的同一份内置配方。 */
export interface ElementPresets {
  progress: readonly ProgressPreset[];
  visualizer: readonly VisualizerPreset[];
  /** 声波旧 style id → 当前目录的款。 */
  visualizerAliases: Readonly<Record<string, string>>;
  confetti: readonly ConfettiPreset[];
}

/** 一段试听：这位说话人的一句，`start` / `end` 是转写正文 `timescale` 下的刻度。 */
export interface SpeakerClip {
  sentenceId: string;
  start: number;
  end: number;
  text: string;
}

/** 提案里的一位说话人（应用后的样子）。 */
export interface ProposedSpeaker {
  id: string;
  name: string;
  /** 转写里原来没有的说话人。 */
  isNew: boolean;
  words: number;
  /** 这位说话人的词的总时长（秒）。 */
  seconds: number;
  sentences: number;
  clips: SpeakerClip[];
}

/** 识别说话人的提案：应用的一次试算。 */
export interface SpeakerProposal {
  /** 换说话人的词：词 ID → 说话人 ID（只列有变化的）。 */
  wordSpeakers: Record<string, string>;
  /** 按在正文里第一次出现的次序。 */
  speakers: ProposedSpeaker[];
  /** 换了说话人的词数；0 表示与现状相同。 */
  relabeled: number;
  /** 会按新边界重切的译文条数（各语言相加），不重新翻译。 */
  translationsSplit: number;
}

/** 应用的结果：新的转写正文与有变化的译文正文。 */
export interface AppliedSpeakers {
  speech: Record<string, unknown>;
  /** 与输入的译文一一对应：有变化的是整份新正文，没变的为 null。 */
  translations: Array<(Record<string, unknown> & { language: string }) | null>;
  relabeled: number;
  translationsSplit: number;
  sentencesSplit: number;
  /** v3 格式装不下而丢掉的内容（正常为空）。 */
  dropped: string[];
}

/** 来源给的一章（作者的原始时间，源时间秒，未吸附）。简介里解析出的大纲没有 `end`。 */
export interface SourceChapter {
  start: number;
  end?: number;
  title: string;
  /** 来源只给了分界、没给标题：`title` 是 yt-dlp 填的占位名（`<Untitled Chapter N>`，清洗后去掉尖括号），不能当标题写进章节。 */
  untitled?: true;
}

/** 吸附的结果：同一秒窗里恰一个候选（`matched`）、多个同层候选（`ambiguous`，缺省取最近的）、放宽窗里的段落或句起点（`snapped`）、附近没有结构起点（`unanchored`，保留原时间）。 */
export type SourceChapterStatus = 'matched' | 'ambiguous' | 'snapped' | 'unanchored';

/** 转写上可以当章节起点的位置：段落 > 句 > cue > 词。`time` 是源时间秒，`snippet` 是从这里开始的几个词。 */
export interface SourceChapterAnchor {
  tier: 'paragraph' | 'sentence' | 'cue' | 'word';
  id: string;
  time: number;
  snippet: string;
}

/** 一条来源章节的吸附。 */
export interface SourceChapterEntry {
  source: { start: number; title: string };
  status: SourceChapterStatus;
  /** 吸附后的起点（源时间秒）；`unanchored` 时是作者的原时间。 */
  at: number;
  /** 选中的锚；`unanchored` 时没有。 */
  anchor?: SourceChapterAnchor;
  /** 按时间排好的候选；`ambiguous` 时多个。 */
  candidates: SourceChapterAnchor[];
}

/** 清洗后的一章（源时间秒）：丢空标题、按起点排序、同起点去重、首章钳到 0、丢非严格递增；`end` 是下一章的起点，末章是素材时长。 */
export interface SourceChapterRow {
  title: string;
  start: number;
  end: number;
  status: SourceChapterStatus;
  /** 这一章来自占位名（同 `SourceChapter.untitled`）。 */
  untitled?: true;
}

/** `sourceChapters` 的输入。时间都是素材（源）时间。 */
export interface SourceChaptersInput {
  /** 素材的转写正文（`baocut.speech/1`）；没有转写或 `snap: false` 时省略，所有条目保留原时间。 */
  speech?: unknown;
  /** 素材的来源元数据（`provenance.source`）：先读 `chapters[]`（`start_time | start`、`end_time | end`、`title`），没有再解析 `description`。 */
  source?: unknown;
  /** 显式大纲，优先于 `source`：`[{ at, title }]`（秒），或一段原文（按时间戳大纲解析，至少两条）。 */
  outline?: ReadonlyArray<{ at: number; title: string }> | string;
  /** 素材时长（秒）：末章的终点。 */
  durationSeconds: number;
  /** 默认 true；false 时只解析、不吸附。 */
  snap?: boolean;
}

/** 来源章节的解析与吸附。没有来源章节时 `sourceChapters` 与 `rows` 为空（不报错）。 */
export interface SourceChaptersResult {
  sourceChapters: SourceChapter[];
  entries: SourceChapterEntry[];
  rows: SourceChapterRow[];
  summary: { entries: number; matched: number; ambiguous: number; snapped: number; unanchored: number };
}

/**
 * `audioAnalysis` 的选项：PCM 的采样率、输出帧率（视频的 fps），要不要找节拍（缺省要）与每小节几拍；
 * `cues` 是要核对的时刻（秒，与起音同一个时钟），`tolerance` 是对上的容差（秒，缺省 0.05，「差一点」是它的 3 倍）。
 */
export interface AudioAnalysisOptions {
  sampleRate: number;
  fps: number;
  beats?: boolean;
  beatsPerBar?: number;
  cues?: number[];
  tolerance?: number;
}

/** `audioSheet` 的选项：图宽（像素，200..4000，缺省 1600），其余同 `AudioAnalysisOptions`。 */
export interface AudioSheetOptions {
  sampleRate: number;
  width?: number;
  beats?: boolean;
  beatsPerBar?: number;
  cues?: number[];
  tolerance?: number;
}

/** 听音表的像素：`width × height` 的 RGBA，逐行自上而下。 */
export interface AudioSheet {
  width: number;
  height: number;
  rgba: Uint8Array;
}

/** 一个时刻对不对得上起音：`delta` 是最近的起音减去时刻（秒，正的是声音晚到）。 */
export interface AudioCue {
  t: number;
  delta: number | null;
  status: 'ok' | 'near' | 'none' | 'outside';
}

/** 时刻与起音的对位：`hitRate` 是 ok ÷ inside，`chance` 是随便放一个时刻也能对上的概率。 */
export interface AudioSync {
  tolerance: number;
  nearTolerance: number;
  inside: number;
  ok: number;
  near: number;
  none: number;
  outside: number;
  hitRate: number;
  chance: number;
  cues: AudioCue[];
}

/** 逐帧特征（每帧一个 0..1 的值）、起音与节拍；时间是秒，数值保留三位小数。 */
export interface AudioAnalysis {
  fps: number;
  duration: number;
  frameCount: number;
  frames: { level: number[]; bass: number[]; mid: number[]; treble: number[]; onset: number[] };
  onsets: Array<{ t: number; strength: number }>;
  beats: {
    tempo: number;
    confidence: number;
    residual: number;
    beatsPerBar: number;
    downbeat: number;
    times: number[];
    bars: Array<{ start: number; end: number; energy: number }>;
    sections: Array<{ start: number; end: number; energy: number }>;
  } | null;
  /** 要了节拍却没找到稳定的拍时的原因。 */
  beatsError?: string;
  /** 明显高出前面底子的起音：`prominenceDb` 是高出多少 dB。 */
  accents: Array<{ t: number; prominenceDb: number }>;
  /** 给了 `cues` 时才有。 */
  sync?: AudioSync;
}

/** 程序化音效的参数：`pitch` 半音（−12..12），`seconds` 不给用配方的缺省长度，`space` 是 `room` / `hall`。 */
export interface SfxSpec {
  recipe: string;
  seconds?: number;
  pitch?: number;
  seed?: number;
  space?: 'room' | 'hall';
  sampleRate?: number;
}

export interface SfxRecipe {
  name: string;
  seconds: number;
}

/** 一个带块草稿的译文单元。`alignDraft` 是 `lines/1` 的一行（`|首..尾|正文…`，行首序号可省）。 */
export interface AgentAlignUnit {
  unitId: string;
  sourceSentenceId: string;
  naturalText: string;
  alignDraft: string;
}

export interface AgentAlignInput {
  /** 译文的源转写（`baocut.speech/1` 正文）。 */
  speech: unknown;
  /** 转写的语言（文档记录的 `language`）。 */
  sourceLanguage?: string;
  targetLanguage: string;
  units: readonly AgentAlignUnit[];
  /** 双语术语锚：源与译文在一句里各只出现一次时必须落在同一片。 */
  anchors?: ReadonlyArray<{ source: string; target: string }>;
}

export interface AgentHintsInput {
  /** 要翻译的转写（`baocut.speech/1` 正文）。 */
  speech: unknown;
  /** 转写的语言（文档记录的 `language`）。 */
  sourceLanguage?: string;
  targetLanguage: string;
  /**
   * 句子的源文（`speechSentences` 的 `text`）：给出时按它们算词典词界一起传进去，片标不开在中日文、泰文等一个词的字间。
   * 不给时这些文字没有可信的字间词界，片标只开在空格、标点与换文字处。
   */
  texts?: readonly string[];
}

/** 智能体读句子时的一句提示（智能体自译对齐设计 §4.3）。 */
export interface AgentSentenceHint {
  /** 整句的阅读预算：显示秒数 × 目标语言的 cps，向下取整，单位是显示宽度。 */
  budget: number;
  /** 预计要切成几片时，带 `¦` 片标的源句；一条放得下时没有。 */
  pieces?: string;
}

/** 块草稿没能落成块对齐的原因（闭集）。 */
export type AgentAlignIssueCode = 'syntax' | 'text-mismatch' | 'anchor-unresolved' | 'anchor-ambiguous' | 'no-usable-cut' | 'over-budget';

export interface AgentAlignUnitResult {
  unitId: string;
  /** 按目标语格式化之后的译文：块对齐按它算，写回时替换 `naturalText`。 */
  naturalText: string;
  /** 落成的块对齐（`baocut.translation/2` 的 `alignment`）；null 时调用方给句级对应。 */
  alignment: Record<string, unknown> | null;
  /** 没落成的原因，`message` 是给智能体看的英文。译文一行放得下而分不成两块时没有。 */
  issue?: { code: AgentAlignIssueCode; message: string };
}

/** 块对齐译文的一片（一个最小单调块；没有块层的旧对齐是一行）：文字去掉空白后的字数，与它对应那段源词的时间（素材时钟，秒）。 */
export interface BlockPieceTiming {
  chars: number;
  start: number;
  end: number;
}

export interface TranslationTimingInput {
  /** 译文的源转写（`baocut.speech/1` 正文）。 */
  speech: unknown;
  /** 转写的语言（文档记录的 `language`）。 */
  sourceLanguage?: string;
  /** 译文正文（`baocut.translation/2`）。 */
  translation: unknown;
}

/**
 * 词典分词器在 `text` 里的词界：UTF-8 字节偏移，不含 0 与末尾（与字幕与翻译核心的 `dictionary_word_boundaries` 同形）。
 * 用 `Intl.Segmenter`（ICU 的中日文 `cjdict` 与泰、老、高棉、缅文词表，与 ICU4X 的同源）；运行环境没有它时空数组。
 */
export function dictionaryBreaks(text: string): number[] {
  if (typeof Intl === 'undefined' || typeof Intl.Segmenter !== 'function') return [];
  const out: number[] = [];
  let bytes = 0;
  let at = 0;
  for (const { index } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
    bytes += encoder.encode(text.slice(at, index)).length;
    at = index;
    if (index > 0) out.push(bytes);
  }
  return out;
}

/**
 * 一句译文拆成的几块（`text` 按顺序取自 `value`，去掉空白后首尾相接就是 `value` 去掉空白）换成按块取的时间：译文的第 k 个
 * 非空白字落在第几片，就在那一片的 [start, end] 里按字数线性取时间；一块的起点取它第一个字所在的片，终点取最后一个字所在的片。
 * 块与片的字数对不上（译文改过、显示改写与对齐的基准不同）时返回 null，调用方照旧按显示宽度插值。
 */
export function blockTimedChunks<T extends { text: string; start: number; end: number }>(
  value: string,
  chunks: readonly T[],
  pieces: readonly BlockPieceTiming[],
): T[] | null {
  const strip = (text: string) => [...text.replace(/\s+/gu, '')].length;
  const total = pieces.reduce((sum, piece) => sum + piece.chars, 0);
  if (!pieces.length || total !== strip(value) || chunks.reduce((sum, chunk) => sum + strip(chunk.text), 0) !== total) return null;
  // 第 k 个字（0 起）的起点时刻与第 k 个字之后（k 从 1 起）的终点时刻：都落在那个字所在的片里。
  const at = (k: number, edge: 'start' | 'end'): number => {
    let base = 0;
    for (const piece of pieces) {
      const inside = edge === 'start' ? k < base + piece.chars : k <= base + piece.chars;
      if (inside && piece.chars > 0) return piece.start + ((piece.end - piece.start) * (k - base)) / piece.chars;
      base += piece.chars;
    }
    return pieces.at(-1)!.end;
  };
  let offset = 0;
  let last = -Infinity;
  return chunks.map((chunk) => {
    const n = strip(chunk.text);
    if (n === 0) return { ...chunk, start: Math.max(last, chunk.start), end: Math.max(last, chunk.start) };
    const start = Math.max(last, at(offset, 'start'));
    offset += n;
    const end = Math.max(start, at(offset, 'end'));
    last = start;
    return { ...chunk, start, end };
  });
}

/** WASM 拒绝的输入：`INVALID_SPEECH`（转写正文不合格式）、`INVALID_INPUT`（输入不是约定的形状）、`INVALID_PROPOSAL`（说话人提案与正文对不上）。 */
export class EditorWasmError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'EditorWasmError';
    this.code = code;
  }
}

/** 模板层的一套（视频格式规范 §3.17）：只约束这里读写的字段，完整形状见 `@baocut/protocol` 的 `TemplateLayers`。 */
export interface TemplateDocLike {
  id: string;
  name: string;
  layers: readonly { id: string; box: TemplateBoxValue }[];
}

/** 模板层一层的框：画面的百分比。 */
export interface TemplateBoxValue {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 模板目录的一节：组键、组名（跟界面语言）与节内的定义（`brand` 是品牌库里的）。 */
export interface TemplateCatalogGroup<T> {
  key: string;
  label: string;
  items: { doc: T; brand: boolean }[];
}

/** 一套模板的派生量。 */
export interface TemplateInfo {
  /** 套用时改成的画幅（`original` 或 `W:H`）；没声明为 null。 */
  ratioTarget: string | null;
  ratioLocked: boolean;
  /** 字幕底线抬到的画面高百分比；不用让为 0。 */
  subsBottom: number;
  /** 校验不过时的原因。 */
  problem?: string;
}

/** 版面编辑器的框操作：夹进画面、拖动、按把手拉伸（像素位移按 `frame` 折成百分比）。 */
export type TemplateBoxOp =
  | { op: 'clamp'; box: TemplateBoxValue }
  | { op: 'drag'; box: TemplateBoxValue; dx: number; dy: number; frame: { width: number; height: number } }
  | {
      op: 'resize';
      box: TemplateBoxValue;
      handle: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
      dx: number;
      dy: number;
      frame: { width: number; height: number };
    };

/** WASM 还没有构建（先运行 `npm run build:wasm`）。带 `code`：流程的一步因它失败时，错误码与说明原样进任务记录。 */
export class EditorWasmUnavailable extends Error {
  readonly code = 'EDITOR_WASM_UNAVAILABLE';
  constructor(detail: string) {
    super(`The editor semantics WASM is unavailable. Run npm run build:wasm first (${detail})`);
    this.name = 'EditorWasmUnavailable';
  }
}

/**
 * 由 WASM 算出的模块级常量（取值区间、元素配方，以及由它们拼成的目录）：第一次读的时候才算。模块载入时不碰 WASM，
 * 没有构建时界面照常载入，读到这份常量才抛 `EditorWasmUnavailable`；算失败了下次读再算。
 * 代理的目标就是装结果的那个对象或数组，算出来后整个填进去，之后的读取都落在它上面。
 */
export function lazyObject<T extends object>(init: () => T): T {
  return filledOnFirstRead({} as T, init, (target, value) => Object.assign(target, value));
}

/** 同 `lazyObject`，结果是数组（`Array.isArray`、展开与数组方法照常）。 */
export function lazyArray<T>(init: () => readonly T[]): readonly T[] {
  return filledOnFirstRead([] as T[], init, (target, value) => target.push(...value));
}

function filledOnFirstRead<C extends object, V>(target: C, init: () => V, fill: (target: C, value: V) => void): C {
  let filled = false;
  const ready = (): C => {
    if (!filled) {
      fill(target, init());
      filled = true;
    }
    return target;
  };
  return new Proxy(target, {
    get: (_, key, receiver) => Reflect.get(ready(), key, receiver),
    has: (_, key) => Reflect.has(ready(), key),
    ownKeys: () => Reflect.ownKeys(ready()),
    getOwnPropertyDescriptor: (_, key) => Reflect.getOwnPropertyDescriptor(ready(), key),
  });
}

interface Exports {
  memory: WebAssembly.Memory;
  bc_alloc(len: number): number;
  bc_free(ptr: number, len: number): void;
  bc_speech_sentences(ptr: number, len: number): number;
  bc_stage_box(ptr: number, len: number): number;
  bc_stage_place(ptr: number, len: number): number;
  bc_place_default(ptr: number, len: number): number;
  bc_engine_ranges(ptr: number, len: number): number;
  bc_element_presets(ptr: number, len: number): number;
  bc_speaker_proposal(ptr: number, len: number): number;
  bc_apply_speakers(ptr: number, len: number): number;
  bc_source_chapters(ptr: number, len: number): number;
  bc_audio_analysis(ptr: number, len: number): number;
  bc_audio_sheet(ptr: number, len: number): number;
  bc_sfx_render(ptr: number, len: number): number;
  bc_sfx_recipes(ptr: number, len: number): number;
  bc_template_catalog(ptr: number, len: number): number;
  bc_template_new_layer(ptr: number, len: number): number;
  bc_template_blank(ptr: number, len: number): number;
  bc_template_instance(ptr: number, len: number): number;
  bc_template_definition(ptr: number, len: number): number;
  bc_template_info(ptr: number, len: number): number;
  bc_template_ratio_equivalent(ptr: number, len: number): number;
  bc_template_box(ptr: number, len: number): number;
  bc_template_hit(ptr: number, len: number): number;
  bc_caption_scene_summary(ptr: number, len: number): number;
  bc_agent_align(ptr: number, len: number): number;
  bc_agent_hints(ptr: number, len: number): number;
  bc_translation_timing(ptr: number, len: number): number;
  bc_output_ptr(): number;
  bc_output_len(): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `[u32 LE 选项长度][选项 JSON][f32 LE 单声道 PCM…]`。 */
function pcmInput(pcm: Float32Array, options: object): Uint8Array {
  const head = encoder.encode(JSON.stringify(options));
  const input = new Uint8Array(4 + head.length + pcm.byteLength);
  new DataView(input.buffer).setUint32(0, head.length, true);
  input.set(head, 4);
  const body = new DataView(input.buffer, 4 + head.length);
  for (let i = 0; i < pcm.length; i++) body.setFloat32(i * 4, pcm[i]!, true);
  return input;
}

export class EditorSemantics {
  private readonly exports: Exports;

  private constructor(exports: Exports) {
    this.exports = exports;
  }

  /** 同步编译并实例化。 */
  static instantiate(bytes: Uint8Array<ArrayBuffer>): EditorSemantics {
    const instance = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
    return new EditorSemantics(instance.exports as unknown as Exports);
  }

  /**
   * 转写正文（`baocut.speech/1`）的句子：句末标点、停顿不少于 1.8 秒、换说话人、句内 80 词、分段与章节边界断句；
   * 正文里存下的 `sentences` 不参与。正文不合格式、词缺源时间或说话人不合法时抛 `EditorWasmError`。
   */
  speechSentences(body: unknown): SpeechSentences {
    return this.call('bc_speech_sentences', body);
  }

  /** 实例在画布上的框（帧计划按它画）。 */
  stageBox(item: StageItem, canvas: StageCanvas, asset?: StageAsset): StageBox {
    return this.call('bc_stage_box', { item, asset, canvas });
  }

  /**
   * 框 → `place`（`stageBox` 的反函数）：`scale` 不动，框宽折成 `w`，框高写进 `scaleY`（按落盘的宽推出的自然高之比）；
   * 铺满画布的只写角度。什么都没变是空对象。
   */
  stagePlace(item: StageItem, pose: StagePose, canvas: StageCanvas, asset?: StageAsset): PlaceChange {
    return this.call('bc_stage_place', { item, asset, canvas, pose });
  }

  /** 种类的缺省落位：`place` 一个字段都不写时框落在哪。 */
  placeDefault(type: string): PlaceDefault {
    return this.call('bc_place_default', { type });
  }

  /** 引擎校验用的取值区间与缺省值（不变的表，取一次）。 */
  engineRanges(): EngineRanges {
    return (this.ranges ??= this.call<EngineRanges>('bc_engine_ranges', {}));
  }

  /** 声波、进度条与彩纸的样式目录（不变的表，取一次）。 */
  elementPresets(): ElementPresets {
    return (this.presets ??= this.call<ElementPresets>('bc_element_presets', {}));
  }

  /**
   * 识别说话人的提案：`labels` 与正文的词一一对应（声纹区分投影到的聚类，没有证据为 null）。聚类按重叠时长复用已有的
   * 说话人，复用不上的新建 `spk-<n>`「说话人 n」。`translations` 只给 `baocut.translation/2` 的正文。
   */
  speakerProposal(speech: unknown, translations: readonly unknown[], labels: ReadonlyArray<string | null>): SpeakerProposal {
    return this.call('bc_speaker_proposal', { speech, translations, labels });
  }

  /** 应用提案（`speakers` 带确认页上改过的名字）：新的说话人边界切开句子时译文按自然缝重切，不重新翻译。 */
  applySpeakers(
    speech: unknown,
    translations: readonly unknown[],
    wordSpeakers: Readonly<Record<string, string>>,
    speakers: ReadonlyArray<{ id: string; name: string }>,
  ): AppliedSpeakers {
    return this.call('bc_apply_speakers', { speech, translations, wordSpeakers, speakers });
  }

  /**
   * 来源自带章节：显式大纲优先，其次素材的来源元数据（结构化 `chapters[]`，没有再解析简介里的时间戳大纲）；有转写时把每条吸到
   * 最近的段落、句子起点（作者的时间戳只精确到秒，常比话题起点早几秒）。时间都是源时间秒，投影到时间线由调用方做。
   */
  sourceChapters(input: SourceChaptersInput): SourceChaptersResult {
    return this.call('bc_source_chapters', input);
  }

  /**
   * 单声道 PCM 的逐帧特征（响度、三段频带、起音强度）、起音时刻与节拍。输入按字节传给 WASM，不经 JSON。
   * 空音频 `AUDIO_EMPTY`，超过 48 kHz 下 30 分钟 `AUDIO_TOO_LONG`。
   */
  audioAnalysis(pcm: Float32Array, options: AudioAnalysisOptions): AudioAnalysis {
    return JSON.parse(decoder.decode(this.raw('bc_audio_analysis', pcmInput(pcm, options)))) as AudioAnalysis;
  }

  /**
   * 听音表的 RGBA 像素：频谱、波形、起音与节拍、要核对的时刻画成一张图，宿主再编码成 PNG。
   * 宽度不在 200..4000 时 `INVALID_INPUT`；空音频与超长同 `audioAnalysis`。
   */
  audioSheet(pcm: Float32Array, options: AudioSheetOptions): AudioSheet {
    const rgba = this.raw('bc_audio_sheet', pcmInput(pcm, options));
    const width = options.width ?? 1600;
    return { width, height: rgba.length / 4 / width, rgba };
  }

  /** 合成一段程序化音效，返回 16 位立体声 WAV 的字节。配方名不认识时 `SFX_UNKNOWN_RECIPE`。 */
  sfxRender(spec: SfxSpec): Uint8Array {
    return this.raw('bc_sfx_render', encoder.encode(JSON.stringify(spec)));
  }

  /** 音效配方与缺省长度（不变的表）。 */
  sfxRecipes(): SfxRecipe[] {
    return this.call('bc_sfx_recipes', {});
  }

  /**
   * 模板目录（视频格式规范 §3.17）：内置十七款按界面语言（简中、繁中、英文、日文，别的语言回落到英文）加品牌库的定义，
   * 按组分节，空组不出现，品牌库那一组在最后。
   */
  templateCatalog<T extends TemplateDocLike>(lang: string, brand: readonly T[]): TemplateCatalogGroup<T>[] {
    return this.call('bc_template_catalog', { lang, brand });
  }

  /** 新建一层：这一类的默认框与参数，id 取 `l-<类>-<n>` 里没被占用的最小一个。 */
  templateNewLayer<L>(kind: string, lang: string, taken: readonly string[]): L {
    return this.call('bc_template_new_layer', { kind, lang, taken });
  }

  /** 空白模板（`name` 是界面给的名字）。 */
  templateBlank<T extends TemplateDocLike>(canvas: '16:9' | '9:16', name: string): T {
    return this.call('bc_template_blank', { canvas, name });
  }

  /** 定义 → 实例：深拷贝、`from` 记定义的 id、去内置标记。 */
  templateInstance<T extends TemplateDocLike>(doc: T): T {
    return this.call('bc_template_instance', { doc });
  }

  /** 实例 → 品牌库的定义：换名字与 id，去掉 `from` 与内置标记；校验不过时抛 `EditorWasmError`（`INVALID_TEMPLATE`）。 */
  templateDefinition<T extends TemplateDocLike>(doc: T, name: string, id: string): T {
    return this.call('bc_template_definition', { doc, name, id });
  }

  /** 派生量：画幅目标与锁、字幕避让、校验结果。 */
  templateInfo(doc: TemplateDocLike): TemplateInfo {
    return this.call('bc_template_info', { doc });
  }

  /** 两个画幅是否同一档（null 与 `original` 同义，`W:H` 按比值比）。 */
  templateRatioEquivalent(left: string | null, right: string | null): boolean {
    return this.call('bc_template_ratio_equivalent', { left, right });
  }

  /** 版面编辑器的框：结果一位小数、在画面内、不小于最小尺寸。 */
  templateBox(input: TemplateBoxOp): TemplateBoxValue {
    return this.call('bc_template_box', input);
  }

  /** 命中（画面百分比坐标）：自顶向下，跳过关掉的层。 */
  templateHit(doc: TemplateDocLike, x: number, y: number): string | null {
    return this.call('bc_template_hit', { doc, x, y });
  }

  /**
   * 模板字幕样式（`baocut.caption-scene-style/1`）的场景摘要：颜色及用途、字体、词标签、效果标签、可调项；正文带 `adjust` 时
   * 颜色与字体条目另带调整后的 `to`。给了画布（像素）时，`placement` 也能换算以像素或另一条边写的版面。
   * 不是合法的场景样式时抛 `EditorWasmError`（`INVALID_STYLE`）。
   */
  captionSceneSummary(body: unknown, canvas?: { width: number; height: number }): CaptionSceneSummary {
    return this.call('bc_caption_scene_summary', canvas ? { body, canvas: { width: canvas.width, height: canvas.height } } : { body });
  }

  /**
   * 验收智能体写入时附带的块草稿（不调模型）：结果与 `units` 一一对应。正文不合格式时抛 `EditorWasmError`（`INVALID_SPEECH`）；
   * 草稿本身的问题不抛，写在各单元的 `issue` 里。
   */
  agentAlign(input: AgentAlignInput): AgentAlignUnitResult[] {
    return this.call<{ units: AgentAlignUnitResult[] }>('bc_agent_align', input).units;
  }

  /** 每句的阅读预算与片标提示（句子 ID → 提示），与翻译流程的 `lines/1` 页同一口径。正文不合格式时抛 `EditorWasmError`。 */
  agentHints(input: AgentHintsInput): Map<string, AgentSentenceHint> {
    const { texts, ...rest } = input;
    const payload = texts ? { ...rest, dictionaryBreaks: Object.fromEntries(texts.map((text) => [text, dictionaryBreaks(text)])) } : rest;
    const out = this.call<{ sentences: Array<AgentSentenceHint & { sentenceId: string }> }>('bc_agent_hints', payload);
    return new Map(out.sentences.map(({ sentenceId, ...hint }) => [sentenceId, hint]));
  }

  /**
   * 一份译文里有效块对齐的单元的片时间（单元 ID → 按顺序的片），交 `blockTimedChunks` 用；没有块对齐的单元不在里面。
   * 正文不合格式时抛 `EditorWasmError`。
   */
  translationTiming(input: TranslationTimingInput): Map<string, BlockPieceTiming[]> {
    const out = this.call<{ units: Array<{ unitId: string; pieces: BlockPieceTiming[] }> }>('bc_translation_timing', input);
    return new Map(out.units.map((unit) => [unit.unitId, unit.pieces]));
  }

  private ranges: EngineRanges | undefined;
  private presets: ElementPresets | undefined;

  private call<T>(name: EntryName, payload: unknown): T {
    return JSON.parse(decoder.decode(this.raw(name, encoder.encode(JSON.stringify(payload))))) as T;
  }

  /** 字节进、字节出；失败时输出区是 `{code, message}`，抛 `EditorWasmError`。结果拷出线性内存。 */
  private raw(name: EntryName, input: Uint8Array): Uint8Array {
    const { exports } = this;
    const ptr = exports.bc_alloc(input.length);
    try {
      new Uint8Array(exports.memory.buffer, ptr, input.length).set(input);
      const status = exports[name](ptr, input.length);
      // 调用之后内存可能长过，重新取 buffer。
      const output = new Uint8Array(exports.memory.buffer, exports.bc_output_ptr(), exports.bc_output_len()).slice();
      if (status !== 0) {
        const error = JSON.parse(decoder.decode(output)) as { code: string; message: string };
        throw new EditorWasmError(error.code, error.message);
      }
      return output;
    } finally {
      exports.bc_free(ptr, input.length);
    }
  }
}

type EntryName = Exclude<keyof Exports, 'memory' | 'bc_alloc' | 'bc_free' | 'bc_output_ptr' | 'bc_output_len'>;

/** 同步的函数形式（Node 与浏览器两侧导出同一组）：`get` 第一次调用时载入 WASM。 */
export function semanticsApi(get: () => EditorSemantics) {
  return {
    speechSentences: (body: unknown): SpeechSentences => get().speechSentences(body),
    stageBox: (item: StageItem, canvas: StageCanvas, asset?: StageAsset): StageBox => get().stageBox(item, canvas, asset),
    stagePlace: (item: StageItem, pose: StagePose, canvas: StageCanvas, asset?: StageAsset): PlaceChange =>
      get().stagePlace(item, pose, canvas, asset),
    placeDefault: (type: string): PlaceDefault => get().placeDefault(type),
    engineRanges: (): EngineRanges => get().engineRanges(),
    elementPresets: (): ElementPresets => get().elementPresets(),
    speakerProposal: (speech: unknown, translations: readonly unknown[], labels: ReadonlyArray<string | null>): SpeakerProposal =>
      get().speakerProposal(speech, translations, labels),
    applySpeakers: (
      speech: unknown,
      translations: readonly unknown[],
      wordSpeakers: Readonly<Record<string, string>>,
      speakers: ReadonlyArray<{ id: string; name: string }>,
    ): AppliedSpeakers => get().applySpeakers(speech, translations, wordSpeakers, speakers),
    sourceChapters: (input: SourceChaptersInput): SourceChaptersResult => get().sourceChapters(input),
    audioAnalysis: (pcm: Float32Array, options: AudioAnalysisOptions): AudioAnalysis => get().audioAnalysis(pcm, options),
    audioSheet: (pcm: Float32Array, options: AudioSheetOptions): AudioSheet => get().audioSheet(pcm, options),
    sfxRender: (spec: SfxSpec): Uint8Array => get().sfxRender(spec),
    sfxRecipes: (): SfxRecipe[] => get().sfxRecipes(),
    templateCatalog: <T extends TemplateDocLike>(lang: string, brand: readonly T[]): TemplateCatalogGroup<T>[] =>
      get().templateCatalog(lang, brand),
    templateNewLayer: <L>(kind: string, lang: string, taken: readonly string[]): L => get().templateNewLayer<L>(kind, lang, taken),
    templateBlank: <T extends TemplateDocLike>(canvas: '16:9' | '9:16', name: string): T => get().templateBlank<T>(canvas, name),
    templateInstance: <T extends TemplateDocLike>(doc: T): T => get().templateInstance(doc),
    templateDefinition: <T extends TemplateDocLike>(doc: T, name: string, id: string): T => get().templateDefinition(doc, name, id),
    templateInfo: (doc: TemplateDocLike): TemplateInfo => get().templateInfo(doc),
    templateRatioEquivalent: (left: string | null, right: string | null): boolean => get().templateRatioEquivalent(left, right),
    templateBox: (input: TemplateBoxOp): TemplateBoxValue => get().templateBox(input),
    templateHit: (doc: TemplateDocLike, x: number, y: number): string | null => get().templateHit(doc, x, y),
    captionSceneSummary: (body: unknown, canvas?: { width: number; height: number }): CaptionSceneSummary =>
      get().captionSceneSummary(body, canvas),
    agentAlign: (input: AgentAlignInput): AgentAlignUnitResult[] => get().agentAlign(input),
    agentHints: (input: AgentHintsInput): Map<string, AgentSentenceHint> => get().agentHints(input),
    translationTiming: (input: TranslationTimingInput): Map<string, BlockPieceTiming[]> => get().translationTiming(input),
  };
}
