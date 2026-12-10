import type { CaptionPresentation } from './caption-scene.ts';
import type { Id, Seq } from './domain.ts';
import { localizeText, type MessageRef } from './message-ref.ts';
import type { FileTarget } from './methods.ts';

/**
 * 视频领域的线上 DTO（视频格式规范 §2–§4；命令与协议规范 §4–§6、§10）。
 *
 * 语义与校验由 Rust 视频引擎单源定义（架构设计 §13.2）。这些类型是按引擎的 serde 输出手写的镜像，
 * 字段名与取值和 `crates/video-model`（画面元素是 v2 的元素模型，`crates/timeline` 的 `schema.rs`）、
 * `crates/video-engine/src/ops.rs` 与 `receipt.rs` 一一对应；生成工具随后补上。格式版本只有 3。
 */

export type Revision = string;

/** 正的整数比，已约分。帧率、时间基、速度都用它。 */
export interface Rate {
  num: number;
  den: number;
}

/** 精确时间：`ticks / timescale` 秒。`ticks` 是十进制整数字符串，避免 64 位整数丢精度。 */
export interface MediaTime {
  ticks: string;
  timescale: number;
}

export interface VersionRef {
  id: Id;
  revision: Revision;
}

export interface FrameSpan {
  fromFrame: number;
  durationFrames: number;
}

export type TimeMap = { kind: 'linear'; sourceIn: MediaTime; rate: Rate } | { kind: 'hold'; sourceAt: MediaTime };

export type TrackKind = 'visual' | 'audio' | 'subtitle';
/** `arrangeItem` 的方向：往上一层、往下一层、最上、最下。 */
export type ArrangeDirection = 'forward' | 'backward' | 'front' | 'back';

export interface Track {
  id: Id;
  order: number;
  kind: TrackKind;
  name?: string;
  locked: boolean;
  visible: boolean;
  muted: boolean;
  /** 轨道音量（视频格式规范 §3.3）：线性倍数 [0, 4]，乘在这条轨道上每个发声实例的增益上；缺省 1，为 1 时省略。 */
  volume?: number;
  solo: { enabled: boolean; group: 'audio' | 'visual' };
}

/** 轨道音量（缺省 1）。 */
export function trackVolume(track: Pick<Track, 'volume'>): number {
  return track.volume ?? 1;
}

export interface ItemLineage {
  originItemId: Id;
  parentItemId?: Id;
  viaTransactionId: Id;
}

/** 语义锚点（视频格式规范 §3.16）：实例的起点或终点钉在一个词、一句话、另一个实例的局部时刻或序列的一帧上。 */
export type SemanticAnchor =
  | { kind: 'word'; speechRef: VersionRef; wordId: Id; occurrenceId?: Id; edge: 'start' | 'end'; offset?: MediaTime }
  | { kind: 'sentence'; speechRef: VersionRef; sentenceId: Id; occurrenceId?: Id; edge: 'start' | 'end' }
  | { kind: 'item'; itemId: Id; localOffset: MediaTime }
  | { kind: 'sequence'; sequenceId: Id; frame: number };

/**
 * 实例跟着什么移动（视频格式规范 §3.16）。`addCuts`、`restoreCut` 按它移动 `follow-cuts` 的实例；新建的实例缺省 `follow-cuts`，
 * `sequence-fixed` 要显式选择（`insertItems` 或 `updateItem` 写明）。
 */
export type FollowPolicy =
  | { kind: 'sequence-fixed' }
  | { kind: 'follow-cuts' }
  | { kind: 'item-local'; itemId: Id }
  | { kind: 'speech-anchor'; start?: SemanticAnchor; end?: SemanticAnchor }
  | { kind: 'explicit-link-group'; groupId: Id };

interface ItemBase {
  id: Id;
  trackId: Id;
  name?: string;
  enabled: boolean;
  locked: boolean;
  paintOrder: number;
  followPolicy: FollowPolicy;
  lineage?: ItemLineage;
  linkGroupId?: Id;
  /**
   * 实例在视频里的作用（开放词表）。`broll`、`watermark`、`screentext`、`overlay`、`frame` 写入时校验与种类的搭配：
   * `broll` 只用于图片与视频，`screentext` 只用于文字，`watermark` 用于文字、图片、视频与贴纸，`overlay`、`frame` 用于图片、视频与贴纸。
   */
  role?: string;
  /** 生成来源的说明；引擎不解释，原样保留。 */
  ai?: unknown;
  /** 终点跟着序列末尾（§3.16）：引擎在每笔编辑事务的最后求出 `span` 的终点，写入的长度不算数。不是时省略。 */
  untilSequenceEnd?: boolean;
  /** 命名空间下的扩展：引擎不解释，写回时保留。空的时候省略。 */
  extensions?: Record<string, unknown>;
}

/** 四角各自的圆角，540 短边下的像素。 */
export interface CornerRadii {
  topLeft: number;
  topRight: number;
  bottomRight: number;
  bottomLeft: number;
}

/**
 * 画面实例的位置（视频格式规范 §3.5，v2 的元素模型）：`x`、`y` 是框中心在画幅里的百分比，`w` 是框宽占画幅宽的百分比
 * （正方款按短边量），高由种类推出；`scale`、`scaleY` 乘在宽高上，`rot` 是绕中心顺时针的角度。省略的字段取按种类的缺省。
 */
export interface Place {
  x?: number;
  y?: number;
  w?: number;
  scale?: number;
  scaleY?: number;
  rot?: number;
  /** [0, 1]，缺省 1。 */
  opacity?: number;
  /** 整个框的圆角，540 短边下的像素。 */
  radius?: number;
  cornerRadii?: CornerRadii;
  /** 为 false 时省略。 */
  flipX?: boolean;
  flipY?: boolean;
}

/** 视觉媒体的摆法：铺满画布，或按源的宽高比摆成画中画。缺省 `pip`。 */
export type VisualMode = 'fullscreen' | 'pip';
/** 源画面怎么放进框里。缺省 `cover`。 */
export type FitMode = 'cover' | 'contain';
/** 铺满加 `contain` 时框里其余部分画什么：模糊的源、黑色或一种颜色（`#RRGGBB`）。缺省 `black`。 */
export type MediaBackground = 'blur' | 'black' | (string & {});

/** 遮罩：内切于框的椭圆，`feather` 是 540 短边下的像素。 */
export interface Mask {
  shape: 'ellipse';
  feather?: number;
}

/** 平铺（图片与文字）。 */
export interface Tile {
  on: boolean;
  angle?: number;
  gapX?: number;
  gapY?: number;
  stagger?: boolean;
}

export type FilterPreset =
  | 'none'
  | 'calm1'
  | 'calm2'
  | 'calm3'
  | 'clean1'
  | 'clean2'
  | 'clean3'
  | 'cottage1'
  | 'cottage2'
  | 'cottage3'
  | 'peckham1'
  | 'peckham2'
  | 'peckham3';
export type EffectPreset =
  'none' | 'invert' | 'night_vision' | 'thermal_vision' | 'old' | 'polaroid' | 'filmic' | 'snowy' | 'box_blur' | 'bokeh_blur';

/**
 * 画面效果（视频格式规范 §3.8）：固定字段，省略的不生效。调色字段在 [-1, 1]（`hue` 乘 180 度），`blur` 在 [0, 100]，
 * 长度都是 540 短边下的像素。`temperature`、`shadow`、`stroke` 是 v3 并进来的三种。
 */
export interface Fx {
  filterPreset?: FilterPreset;
  effectPreset?: EffectPreset;
  effectIntensity?: number;
  grayscale?: number;
  brightness?: number;
  exposure?: number;
  contrast?: number;
  saturation?: number;
  hue?: number;
  temperature?: number;
  blur?: number;
  sharpen?: number;
  noise?: number;
  vignette?: number;
  /** 阴影：alpha 轮廓平移、模糊、填色，画在画面下面。向右、向下为正。 */
  shadow?: { offsetX: number; offsetY: number; blur: number; color: string; opacity: number };
  /** 描边：沿 alpha 轮廓的外侧画一圈，`width` 在 (0, 100]。 */
  stroke?: { width: number; color: string };
}

/** 元素动画的一槽（视频格式规范 §3.15）。`preset` 是封闭的名字表。 */
export interface AnimationSlot {
  preset: string;
  presetVersion?: number;
  dur?: number;
  delay?: number;
  intensity?: number;
  ease?: string;
  stagger?: number;
  staggerFrom?: string;
  period?: number;
  phase?: number;
  seed?: number;
}

/** 元素动画的三槽：入场、出场、循环。 */
export interface Animation {
  enter?: AnimationSlot;
  exit?: AnimationSlot;
  loop?: AnimationSlot;
}

/** 可以打关键帧的属性（`place` 里的数值字段）。 */
export type KeyframeProperty = 'x' | 'y' | 'scale' | 'scaleY' | 'rot' | 'opacity' | 'radius';

/** 一个关键帧：时刻是实例局部的帧或实例长度的百分比，二选一。 */
export interface Keyframe {
  localFrame?: number;
  percent?: number;
  value: number;
  ease?: string;
}

/** 关键帧绑定（视频格式规范 §3.15）：一个实例的一个属性。存在序列上。 */
export interface AnimationBinding {
  id: Id;
  targetId: Id;
  propertyPath: KeyframeProperty;
  keyframes: Keyframe[];
}

/** 源画面的裁剪：从源的显示画面四边各裁掉的比例，在 `fit` 之前生效（视频格式规范 §3.5）。每边在 [0, 1)，左右、上下之和小于 1。 */
export interface Crop {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 取景点：`cover` 裁掉多余部分时留哪一段（视频格式规范 §3.5），同 CSS `object-position` 的百分比。`x`、`y` 在 [0, 1]：
 * 0 贴左（上）、0.5 居中、1 贴右（下）。源画面不裁，换画幅时多出来的画面还在。
 * `zoom` 在刚好铺满之上再放大多少，[1, {@link FOCAL_MAX_ZOOM}]，省略为 1：源上 `x`、`y` 那一点在画面上的位置不动，围着它放大。
 */
export interface FocalPoint {
  x: number;
  y: number;
  zoom?: number;
}

/** 取景点放大倍数的上限（视频格式规范 §3.5）。 */
export const FOCAL_MAX_ZOOM = 4;

/** 取景点的放大倍数：省略或越界的按 [1, {@link FOCAL_MAX_ZOOM}] 夹取，缺省 1。 */
export function focalZoom(focal: FocalPoint | null | undefined): number {
  const z = focal?.zoom;
  return typeof z === 'number' && Number.isFinite(z) ? Math.min(FOCAL_MAX_ZOOM, Math.max(1, z)) : 1;
}

/** 分屏格子在画面上的矩形：左上角与宽高，画布的百分比（同 `place`）。 */
export interface PanelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 分屏的一格（视频格式规范 §3.5）：画面上的一个矩形，与原片在这一格里的取景点（同 {@link FocalPoint}，只是「刚好铺满」
 * 指铺满这一格）。一组 2–{@link PANELS_MAX} 格，不重叠。
 */
export interface VideoPanel {
  rect: PanelRect;
  focalPoint: FocalPoint;
}

/** 一组分屏格子最少、最多几格。 */
export const PANELS_MIN = 2;
export const PANELS_MAX = 4;

/**
 * 分屏的版式：`rows` 2–3 行整宽等高，`grid` 田字格 4 格，`spotlight` 上一下二（上格整宽，下面左右两格）。人按在原片里从左到右的
 * 次序排进格子（从上到下；`grid` 先左上、右上）；`spotlight` 的上格是指定的那个人，另两人按左右进下面两格。
 */
export type PanelLayout = 'rows' | 'grid' | 'spotlight';

/** 格子间距的上限：画布短边的百分比。 */
export const PANEL_GAP_MAX = 10;

const round3 = (n: number) => Math.round(n * 1e3) / 1e3;

/** 间距（画布短边的百分比）在横、竖两个方向上各占画布宽、高的几个百分点：横缝与竖缝像素相同。 */
function gapPercents(gap: number, canvas: { width: number; height: number } | undefined): { gx: number; gy: number } {
  const g = Math.min(PANEL_GAP_MAX, Math.max(0, Number.isFinite(gap) ? gap : 0));
  const r = canvas && canvas.width > 0 && canvas.height > 0 ? canvas.width / canvas.height : 9 / 16;
  return r <= 1 ? { gx: g, gy: g * r } : { gx: g / r, gy: g };
}

/**
 * 一条边（`[0, 100]`）切成 `n` 段、段间留 `g`：每段的起点与长度。起点取三位小数，终点是倒过来那一段起点的镜像，所以前后对称、
 * 最后一段收在 100（三行不留间距是 33.333 / 33.334 / 33.333）。
 */
function cuts(n: number, g: number): { at: number; len: number }[] {
  const step = (100 - (n - 1) * g) / n + g;
  return Array.from({ length: n }, (_, i) => {
    const a = round3(i * step);
    const b = round3(100 - round3((n - 1 - i) * step));
    return { at: a, len: round3(b - a) };
  });
}

/**
 * 版式的格子（画布百分比，次序同 {@link PanelLayout}）：`rows` 要 2 或 3 格，`grid` 要 4 格，`spotlight` 要 3 格，别的 null。
 * `gap` 是格子之间的间距（画布短边的百分比，0–{@link PANEL_GAP_MAX}），只留在格子之间、贴画布边的一侧不留；`canvas` 是画布尺寸
 * （只看宽高比，留间距时才用得上，缺省 9:16）。不留间距时三行是 33.333 / 33.334 / 33.333。
 */
export function panelRects(layout: PanelLayout, count: number, gap = 0, canvas?: { width: number; height: number }): PanelRect[] | null {
  const { gx, gy } = gapPercents(gap, canvas);
  if (layout === 'grid' && count === 4) {
    const xs = cuts(2, gx);
    const ys = cuts(2, gy);
    return [0, 1, 2, 3].map((i) => ({ x: xs[i % 2]!.at, y: ys[i >> 1]!.at, w: xs[i % 2]!.len, h: ys[i >> 1]!.len }));
  }
  if (layout === 'rows' && (count === 2 || count === 3)) return cuts(count, gy).map((c) => ({ x: 0, y: c.at, w: 100, h: c.len }));
  if (layout === 'spotlight' && count === 3) {
    const xs = cuts(2, gx);
    const ys = cuts(2, gy);
    return [{ x: 0, y: 0, w: 100, h: ys[0]!.len }, ...xs.map((c) => ({ x: c.at, y: ys[1]!.at, w: c.len, h: ys[1]!.len }))];
  }
  return null;
}

/** 这么多格时能用的版式：2 格 `rows`，3 格 `rows` 与 `spotlight`，4 格 `grid`。 */
export function panelLayoutsFor(count: number): PanelLayout[] {
  return count === 2 ? ['rows'] : count === 3 ? ['rows', 'spotlight'] : count === 4 ? ['grid'] : [];
}

/**
 * 一组格子是哪种版式、留了多少间距：按第一条缝（`grid` 是左右那条）量出间距（两位小数），再与 {@link panelRects} 给的格子逐格比
 * （差不到 0.01%）；认不出时 null。`canvas` 同 {@link panelRects}。
 */
export function panelLayoutOf(
  panels: readonly { rect: PanelRect }[],
  canvas?: { width: number; height: number },
): { layout: PanelLayout; gap: number } | null {
  const a = panels[0]?.rect;
  const b = panels[1]?.rect;
  if (!a || !b) return null;
  const unit = gapPercents(1, canvas);
  for (const layout of panelLayoutsFor(panels.length)) {
    const measured = layout === 'grid' ? (b.x - (a.x + a.w)) / unit.gx : (b.y - (a.y + a.h)) / unit.gy;
    const gap = Math.round(Math.min(PANEL_GAP_MAX, Math.max(0, measured)) * 100) / 100;
    const rects = panelRects(layout, panels.length, gap, canvas);
    if (rects?.every((r, n) => (['x', 'y', 'w', 'h'] as const).every((k) => Math.abs(r[k] - panels[n]!.rect[k]) < 0.01))) {
      return { layout, gap };
    }
  }
  return null;
}

/** 刚好铺满时看得见源的多大一块（源的比例）：源比格子宽时左右裁掉，否则上下裁掉。 */
function coverFraction(source: { width: number; height: number }, cell: { width: number; height: number }) {
  const s = source.width / source.height;
  const c = cell.width / cell.height;
  return s > c ? { u: c / s, v: 1 } : { u: 1, v: s / c };
}

/**
 * 一格看得见源的哪一块（源的比例：左、上、宽、高）：源按格子的宽高比铺满，再围着取景点放大（同帧计划的 cover 取景）。
 * `source` 是源的显示尺寸（裁剪之后），`cell` 是格子的尺寸（只看宽高比）。
 */
export function panelWindow(
  focal: FocalPoint,
  source: { width: number; height: number },
  cell: { width: number; height: number },
): { left: number; top: number; width: number; height: number } {
  const { u: u1, v: v1 } = coverFraction(source, cell);
  const zoom = focalZoom(focal);
  const u = u1 / zoom;
  const v = v1 / zoom;
  return { left: (1 - u) * focal.x, top: (1 - v) * focal.y, width: u, height: v };
}

/**
 * 「要看见的源区域」（四边比例，同 {@link Crop}）换成一格的取景点：在铺满这一格之上放大到刚好装下区域（夹在
 * [1, {@link FOCAL_MAX_ZOOM}]），看得见的窗口以区域中心为中心，碰到源的边往里推。区域在放大 1 倍时也装不下时 `cropped`
 * 为 true：对准区域中心，多出的裁掉。取景点取四位小数、放大取三位，放大为 1 时不写。
 */
export function panelFocalForRegion(
  region: Crop,
  source: { width: number; height: number },
  cell: { width: number; height: number },
): { focalPoint: FocalPoint; cropped: boolean } {
  const { u: u1, v: v1 } = coverFraction(source, cell);
  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  const l = clamp(region.left, 0, 1);
  const t = clamp(region.top, 0, 1);
  const rw = Math.max(1e-3, 1 - l - clamp(region.right, 0, 1));
  const rh = Math.max(1e-3, 1 - t - clamp(region.bottom, 0, 1));
  const zoom = Math.round(clamp(Math.min(u1 / rw, v1 / rh), 1, FOCAL_MAX_ZOOM) * 1e3) / 1e3;
  const u = u1 / zoom;
  const v = v1 / zoom;
  const at = (start: number, size: number, kept: number) =>
    kept < 1 - 1e-9 ? Math.round((clamp(start + size / 2 - kept / 2, 0, 1 - kept) / (1 - kept)) * 1e4) / 1e4 : 0.5;
  const focalPoint: FocalPoint = { x: at(l, rw, u), y: at(t, rh, v), ...(zoom > 1 ? { zoom } : {}) };
  return { focalPoint, cropped: rw > u1 + 1e-6 || rh > v1 + 1e-6 };
}

/** 一格的放大量：成片的一个像素对源几个像素，`max(格宽 ÷ 源宽, 格高 ÷ 源高) × 放大倍数`；`source`、`canvas` 是像素尺寸。 */
export function panelUpscale(
  panel: VideoPanel,
  source: { width: number; height: number },
  canvas: { width: number; height: number },
): number {
  const cw = (canvas.width * panel.rect.w) / 100;
  const ch = (canvas.height * panel.rect.h) / 100;
  return Math.max(cw / source.width, ch / source.height) * focalZoom(panel.focalPoint);
}

/** 视觉媒体的字段：视频、图片、素材贴纸、占位框与白板共用。 */
export interface MediaFields {
  mode?: VisualMode;
  fit?: FitMode;
  bg?: MediaBackground;
  mask?: Mask;
  fx?: Fx;
}

/** 视频实例的内嵌音频、合成实例自己的声音（视频格式规范 §3.9）。 */
export interface EmbeddedAudio {
  enabled: boolean;
  /** 线性倍数，[0, 4]。 */
  volume: number;
  fadeIn?: MediaTime;
  fadeOut?: MediaTime;
  /** 空的时候省略。 */
  envelope?: EnvelopePoint[];
}

/** 画面实例共有的字段：区间、位置与元素动画。 */
interface VisualBase extends ItemBase {
  span: FrameSpan;
  place: Place;
  animate?: Animation;
}

export interface VideoItem extends VisualBase, MediaFields {
  type: 'video';
  assetRef: VersionRef;
  timeMap: TimeMap;
  /** 没有裁剪时省略。 */
  crop?: Crop;
  /** 没有时居中。 */
  focalPoint?: FocalPoint;
  /** 分屏：画面分成 2–4 格，每格各取原片的一块。只用于全屏加 `cover`；有它时 `focalPoint` 不参与。没有时省略。 */
  panels?: VideoPanel[];
  /** 屏幕取景（§3.18）：按一份屏幕取景文档放大、跟随并画光标，跟随文档的当前版本。不与 `panels` 并存。没有时省略。 */
  screenView?: ScreenViewRef;
  embeddedAudio: EmbeddedAudio;
}

/** 视频实例对屏幕取景文档（`kind: 'screen-view'`，§4.9）的引用。 */
export interface ScreenViewRef {
  documentId: Id;
}

/** 登记在序列上的联动组（§3.18）：成员是这条序列上 `linkGroupId` 等于 `id` 的视频与音频实例。 */
export interface LinkGroup {
  id: Id;
  kind: 'recording';
  syncVersion: 1;
  /** 这一组来自哪份录制清单（§4.7）。 */
  recordingId?: Id;
}

export interface ImageItem extends VisualBase, MediaFields {
  type: 'image';
  assetRef: VersionRef;
  crop?: Crop;
  focalPoint?: FocalPoint;
  tile?: Tile;
  /** 图片的编辑来源（`file` / `html`）；渲染只用 `assetRef`。 */
  source?: string;
  /** `source` 为 `html` 时保留的原始片段。 */
  html?: string;
}

/** 计时读数：倒计时或正计时。 */
export interface CounterProps {
  mode: 'countdown' | 'countup';
  /** 缺省 `s`。 */
  format?: 's' | 'mm:ss' | 'hh:mm:ss';
}

/**
 * 章节文字：画当前时刻所在章节的标题、摘要或序号（视频格式规范 §3.7）。不在任何章节里时不画，
 * 章节没有摘要时 `summary` 也不画。
 */
export interface ChapterTextProps {
  field: 'title' | 'summary' | 'number';
  /** 只用于 `number`：`1`（缺省）、`01`（至少两位补零）、`1/N`（第几章/共几章）。 */
  numberFormat?: '1' | '01' | '1/N';
}

/**
 * 文字实例：一段文字、计时读数或章节文字，加文字样式（视频格式规范 §3.6）。`text`、`counter`、`chapter` 给且只给一个。
 * `style` 是 v2 的文字样式对象，引擎按对象保存。
 */
export interface TextItem extends VisualBase {
  type: 'text';
  text?: string;
  counter?: CounterProps;
  chapter?: ChapterTextProps;
  style?: Record<string, unknown>;
  stylePresetId?: string;
  /** `place.y` 钉住文字块的哪一处，缺省 `center`。 */
  verticalAlign?: 'top' | 'center' | 'bottom';
  tile?: Tile;
}

/** 图形的参数（v2 的 `ShapeProps`）。`h` 是框高占画幅高的百分比，省略时是正方形；`line`、`arrow` 用端点（框内百分比）。 */
export interface ShapeProps {
  shape: string;
  /** `#RRGGBB` 或 `#RRGGBBAA`。 */
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  cornerRadius?: [number, number, number, number];
  h?: number;
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
}

export interface ShapeItem extends VisualBase {
  type: 'shape';
  shape: ShapeProps;
}

/** 贴纸：`template` 贴纸画目录里的矢量，`asset` 贴纸画 `assetRef` 指向的图片、视频或 Lottie。 */
export interface StickerProps {
  source: 'template' | 'asset' | (string & {});
  templateId?: string;
  path?: string;
  loop?: string;
  fillOverrides?: Record<string, string>;
}

export interface StickerItem extends VisualBase, MediaFields {
  type: 'sticker';
  assetRef?: VersionRef;
  /** 角色贴纸（`assetRef` 是 `puppet` 素材）的动作轨：`application/x-baocut-puppet-track+json` 的素材版本。 */
  motionRef?: VersionRef;
  /** 角色贴纸：实例开头对着角色时钟的第几秒，缺省 0，可以为负（视频格式规范 §3.7）。 */
  motionIn?: MediaTime;
  sticker: StickerProps;
}

export interface VisualizerProps {
  style: string;
  mainColor?: string;
  secondaryColor?: string;
  fftSize?: number;
  minDb?: number;
  maxDb?: number;
  smoothing?: number;
  gain?: number;
  audio?: string;
  speaker?: string;
  alwaysShow?: boolean;
  /** 包络款下方的进度线与 mm:ss 读数，缺省 true。 */
  readout?: boolean;
}

/** 声波。 */
export interface VisualizerItem extends VisualBase {
  type: 'visualizer';
  visualizer: VisualizerProps;
}

export interface ProgressProps {
  style: string;
  mainColor?: string;
  secondaryColor?: string;
  /** 归一化起止值；允许 `start > end` 表达倒向进度。 */
  startProgress?: number;
  endProgress?: number;
}

/** 进度条。 */
export interface ProgressItem extends VisualBase {
  type: 'progress';
  progress: ProgressProps;
}

export interface DrawProps {
  brush: 'round' | 'sliced';
  color: string;
  size: number;
  alpha?: number;
  strokes?: { points: [number, number][] }[];
}

/** 手绘。 */
export interface DrawItem extends VisualBase {
  type: 'draw';
  draw: DrawProps;
}

export interface PlaceholderProps {
  variant: 'camera' | 'media' | 'screen';
  notes?: string;
}

/** 占位框：没有 `assetRef` 时画占位的外观，有时按视觉媒体画。 */
export interface PlaceholderItem extends VisualBase, MediaFields {
  type: 'placeholder';
  assetRef?: VersionRef;
  placeholder: PlaceholderProps;
}

export interface ConfettiProps {
  style: string;
  seed?: number;
  colors?: string[];
  shapes?: string[];
  size?: number;
  speed?: number;
  gravity?: number;
  drift?: number;
  spin?: number;
  wind?: number;
  opacity?: number;
  emit?: unknown;
  origin?: unknown;
  angle?: number;
  spread?: number;
}

/** 彩纸。 */
export interface ConfettiItem extends VisualBase {
  type: 'confetti';
  confetti: ConfettiProps;
}

export interface WhiteboardProps {
  hand?: 'marker' | 'pen' | 'none';
  paper?: string;
  draw?: number;
  inkFirst?: boolean;
  pace?: unknown;
  strict?: boolean;
  beats?: unknown[];
}

/** 白板手绘：一个图片素材按推导出的顺序画出来。 */
export interface WhiteboardItem extends VisualBase, MediaFields {
  type: 'whiteboard';
  assetRef: VersionRef;
  whiteboard: WhiteboardProps;
}

export type CompositionSource = { kind: 'bundle'; assetRef: VersionRef };

/** 合成实例：由代码包按局部时间画出来的画面（视频格式规范 §3.7）。`place` 没写位置与宽时铺满画布。 */
export interface CompositionItem extends VisualBase {
  type: 'composition';
  source: CompositionSource;
  parameterValues: unknown;
  timeMap: TimeMap;
  /**
   * 预渲染替身：把这段合成渲染好的视频素材，与合成共用一条时间映射。
   * 合成的运行环境不可用或来不及实时渲染时，预览与导出用它代替。
   */
  prerender?: VersionRef;
  /** 合成自己发出的声音的路由；没有声音的合成不写。 */
  audio?: EmbeddedAudio;
  mask?: Mask;
  fx?: Fx;
}

/** 字幕实例：在一段序列时间里显示一份字幕文档（视频格式规范 §3.8）。它跟随文档的当前版本，所以引用的是文档 ID。只在字幕轨道上。 */
export interface CaptionItem extends ItemBase {
  presentation?: CaptionPresentation;
  type: 'caption';
  span: FrameSpan;
  documentId: Id;
  styleDocumentId?: Id;
  /** 字幕的词时间经过哪些实例的 timeMap 投影到序列上。省略（空）表示文档里的时间已经是序列时间。 */
  scopeItemIds?: Id[];
}

/** 音量包络的一个点：时刻是实例局部的精确时间或实例长度的百分比，二选一。 */
export interface EnvelopePoint {
  at?: MediaTime;
  percent?: number;
  /** 线性倍数，[0, 4]。 */
  volume: number;
  /** 进入这一点的那一段的缓动，缺省 `linear`。 */
  ease?: string;
}

/** 混音（视频格式规范 §3.9）。增益只有线性倍数 `volume`。 */
export interface AudioMix {
  /** 线性倍数，[0, 4]，缺省 1。 */
  volume: number;
  /** 为 false 时省略。 */
  muted?: boolean;
  fadeIn?: MediaTime;
  fadeOut?: MediaTime;
  /** 音量包络；有它时取代 `volume`。空的时候省略。 */
  envelope?: EnvelopePoint[];
}

/** 音频实例的开始位置是 `fromFrame` + `subframeOffset`，不吸附到帧（视频格式规范 §2.10）。 */
export interface AudioItem extends ItemBase {
  type: 'audio';
  assetRef: VersionRef;
  fromFrame: number;
  subframeOffset: MediaTime;
  playDuration: MediaTime;
  timeMap: TimeMap;
  mix: AudioMix;
}

/** 有 `span` 与 `place` 的画面实例。 */
export type VisualItem =
  | VideoItem
  | ImageItem
  | TextItem
  | ShapeItem
  | StickerItem
  | VisualizerItem
  | ProgressItem
  | DrawItem
  | PlaceholderItem
  | ConfettiItem
  | WhiteboardItem
  | CompositionItem;

/** 序列上的一个实例（与会话里的 `TimelineItem` 无关）。 */
export type SequenceItem = VisualItem | AudioItem | CaptionItem;

/** 画面实例（有 `place`）。 */
export function isVisualItem(item: SequenceItem): item is VisualItem {
  return item.type !== 'audio' && item.type !== 'caption';
}

/** 实例的内容引用的素材版本。文字、图形、生成类元素与字幕没有。 */
export function itemAssetRef(item: SequenceItem): VersionRef | undefined {
  switch (item.type) {
    case 'video':
    case 'image':
    case 'audio':
    case 'whiteboard':
      return item.assetRef;
    case 'sticker':
    case 'placeholder':
      return item.assetRef;
    case 'composition':
      return item.source.assetRef;
    default:
      return undefined;
  }
}

/** 实例引用的全部素材版本：内容本身，加上合成的预渲染替身。 */
export function itemAssetRefs(item: SequenceItem): VersionRef[] {
  const refs: VersionRef[] = [];
  const content = itemAssetRef(item);
  if (content) refs.push(content);
  if (item.type === 'composition' && item.prerender) refs.push(item.prerender);
  return refs;
}

/** 实例时间到源时间的映射。没有源时间的实例（图片、文字、图形、生成类元素、字幕）没有。 */
export function itemTimeMap(item: SequenceItem): TimeMap | undefined {
  return item.type === 'video' || item.type === 'audio' || item.type === 'composition' ? item.timeMap : undefined;
}

/** 线性倍数换成 dB（显示用）：0 记作 -Infinity。 */
export function volumeToDb(volume: number): number {
  return 20 * Math.log10(volume);
}

/** dB 换成线性倍数（显示用）。 */
export function dbToVolume(db: number): number {
  return 10 ** (db / 20);
}

/** 视频素材版本的显示尺寸（已按旋转交换，乘上像素宽高比；与 `render-graph` 的 `display_size` 同口径）；不知道时 null。 */
export function videoDisplaySize(revision: AssetRevision | undefined): { width: number; height: number } | null {
  const video = revision?.video;
  if (!video) return null;
  const { num, den } = video.pixelAspectRatio;
  const width = den > 0 ? (video.displayWidth * num) / den : 0;
  const height = video.displayHeight;
  return width > 0 && height > 0 ? { width, height } : null;
}

/** 视频或图片的取景：裁剪与取景点。 */
export interface Framing {
  crop: Crop | null;
  focalPoint: FocalPoint;
}

/**
 * 把「裁剪 + 铺满」的取景换成不丢画面的写法（视频格式规范 §3.5）：在 `canvas` 上看到的还是同一块，只是铺满时多出来的那一边
 * 不再裁掉，改由取景点定位，换画幅时那部分画面还在。源比画布宽时放开左右（上下的裁剪留着，那是放大或去黑边），否则放开上下。
 * `source` 是源的显示尺寸，`focalPoint` 是原来的取景点（缺省居中）；它的放大倍数算进看到的那块，换出来的取景点不再放大。
 * 尺寸不可用或裁剪越界时 null。
 */
export function framingFromCrop(
  crop: Crop | null | undefined,
  source: { width: number; height: number },
  canvas: { width: number; height: number },
  focalPoint?: FocalPoint | null,
): Framing | null {
  const c = crop ?? { left: 0, top: 0, right: 0, bottom: 0 };
  const rw = 1 - c.left - c.right;
  const rh = 1 - c.top - c.bottom;
  const sizes = [source.width, source.height, canvas.width, canvas.height, rw, rh];
  if (!sizes.every((v) => Number.isFinite(v) && v > 0) || [c.left, c.top, c.right, c.bottom].some((v) => !(v >= 0))) return null;
  // 现在在画布上看到的那块（源的归一化坐标）。
  const scale = Math.max(canvas.width / (rw * source.width), canvas.height / (rh * source.height)) * focalZoom(focalPoint);
  const u = canvas.width / (rw * source.width * scale);
  const v = canvas.height / (rh * source.height * scale);
  const fx = focalPoint?.x ?? 0.5;
  const fy = focalPoint?.y ?? 0.5;
  const vw = rw * u;
  const vh = rh * v;
  const vl = c.left + rw * (1 - u) * fx;
  const vt = c.top + rh * (1 - v) * fy;
  // 取四位小数（同画布上的平移取景），差不到源画面的千分之一。
  const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const side = (n: number) => Math.max(0, round4(n));
  const at = (offset: number, kept: number) => (kept < 1 - 1e-9 ? round4(Math.min(1, Math.max(0, offset / (1 - kept)))) : 0.5);
  const wide = source.width / source.height >= canvas.width / canvas.height;
  const next: Crop = wide
    ? { left: 0, top: side(vt), right: 0, bottom: side(1 - vt - vh) }
    : { left: side(vl), top: 0, right: side(1 - vl - vw), bottom: 0 };
  const focal: FocalPoint = wide ? { x: at(vl, vw), y: 0.5 } : { x: 0.5, y: at(vt, vh) };
  const empty = next.left === 0 && next.top === 0 && next.right === 0 && next.bottom === 0;
  return { crop: empty ? null : next, focalPoint: focal };
}

/**
 * 这个版本定义的转场种类（视频格式规范 §3.9）。前五种可以单侧也可以两侧，没有参数；`dip-to-color`（{color: '#RRGGBB'}）
 * 与 `push`（{direction}）只用于两侧。
 */
export type TransitionKind = 'dissolve' | 'wipe' | 'slide' | 'zoom' | 'iris' | 'dip-to-color' | 'push';
/** 可以单侧也可以两侧的种类。 */
export const SINGLE_SIDED_TRANSITION_KINDS: readonly TransitionKind[] = ['dissolve', 'wipe', 'slide', 'zoom', 'iris'];
export type TransitionDirection = 'left' | 'right' | 'up' | 'down';
export type Easing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';
/** 转场窗口相对剪切点的位置：居中、从剪切点开始、在剪切点结束。单侧转场只能居中。 */
export type TransitionPlacement = 'center' | 'start-at-cut' | 'end-at-cut';

/**
 * 转场（视频格式规范 §3.9）：两个首尾相接的同轨画面实例之间（两个 ID 都有），或一个实例的开头（只有 `rightItemId`）、
 * 结尾（只有 `leftItemId`）。单侧转场写入的长度不变，生效的长度是 min(长度, ⌊实例长度/2⌋)。认不出的种类原样保留，渲染成硬切。
 */
export interface Transition {
  id: Id;
  leftItemId?: Id;
  rightItemId?: Id;
  kind: TransitionKind | (string & {});
  /** 空的时候省略。 */
  params?: Record<string, unknown>;
  durationFrames: number;
  easing: Easing;
  placement: TransitionPlacement;
  /** 为 false 时省略。 */
  audioCrossfade?: boolean;
}

/** 序列上的标记（视频格式规范 §3.13）。`kind: 'chapter'` 的是章节，固定在序列时间上，不跟着实例移动。 */
export interface Marker {
  id: Id;
  frame: number;
  durationFrames?: number;
  label: string;
  kind?: 'chapter' | 'note' | 'todo';
  summary?: string;
  thumbnail?: VersionRef;
}

/** 闪避规则的一组：轨道上的全部实例，加上单独点名的实例。 */
export interface DuckingGroup {
  trackIds?: Id[];
  itemIds?: Id[];
}

/** 闪避的触发：有人说话时（按文稿的词流），或这些实例发声时。 */
export type DuckingTrigger = { kind: 'speech' } | ({ kind: 'items' } & DuckingGroup);

/**
 * 闪避（视频格式规范 §3.9）：触发的时间段里，目标组压低 `depth` dB，提前 `attack` 开始下降、结束后用 `release` 恢复。
 */
export interface DuckingRule {
  id: Id;
  name?: string;
  enabled: boolean;
  trigger: DuckingTrigger;
  target: DuckingGroup;
  /** [0, 60] dB。 */
  depth: number;
  attack: MediaTime;
  release: MediaTime;
}

/** 模板层一层的框：画面的百分比，左上为原点。 */
export interface TemplateBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 台标的来源：文字、品牌库的图片、视频里的文件（相对视频目录）。 */
export type TemplateLogoSource = 'text' | { brandLogo: string } | { file: string };

/** 模板层的一层（视频格式规范 §3.17）：框是画幅百分比，其余字段按层的种类。颜色一律 `#RRGGBB` 或 `#RRGGBBAA`。 */
export type TemplateLayer = {
  /** 在这套模板里唯一。 */
  id: string;
  /** 缺省 true。 */
  on?: boolean;
  box: TemplateBox;
} & (
  | {
      kind: 'chapters';
      fill?: 'bar' | 'dim';
      bg: string;
      color: string;
      accent: string;
      colorDone?: string;
      divider?: boolean;
      size?: number;
    }
  | { kind: 'progress'; accent: string; track: string }
  | {
      kind: 'logo';
      src?: TemplateLogoSource;
      text?: string;
      bg?: string;
      color: string;
      shape?: 'badge' | 'plain';
      align?: 'left' | 'center' | 'right';
      size?: number;
      pad?: number;
      tile?: boolean;
      opacity?: number;
    }
  | {
      kind: 'text';
      text: string;
      color: string;
      bg?: string;
      align?: 'left' | 'center' | 'right';
      size?: number;
      pad?: number;
      mono?: boolean;
      weight?: number;
    }
);

/** 模板层的种类。 */
export type TemplateLayerKind = TemplateLayer['kind'];

/** 序列的模板层（视频格式规范 §3.17，v2 的模板文档）：一套定义或套进序列的实例。 */
export interface TemplateLayers {
  id: string;
  name: string;
  /** 目录卡片的色相；缺省 `gray`。 */
  hue?: string;
  /** 目录分组。 */
  group?: string;
  /** 版面按哪种画幅画；缺省 `16:9`。 */
  canvas?: '16:9' | '9:16';
  /** 套用时把序列画布改成的画幅：`original` 或 `W:H`。 */
  ratio?: string;
  /** 与 `ratio` 同时给出时锁住序列的画幅。 */
  lockRatio?: boolean;
  builtin?: boolean;
  /** `watermark`：水印类。 */
  tag?: string;
  /** `watermark`：由旧水印预设导入。 */
  imported?: string;
  desc?: string;
  /** 整套的字体族；省略时跟随字幕样式的字体。 */
  font?: string;
  /** 实例来源的定义 id（内置模板的 id，或品牌库条目的 id）。 */
  from?: string;
  /** 字幕避让底部横条；缺省 true。 */
  subsAvoid?: boolean;
  /** 数组顺序就是叠放顺序，靠后的在上。 */
  layers: TemplateLayer[];
}

/** 模板里品牌库台标（`src: { brandLogo }`）引用的条目 ID，去重。 */
export function templateBrandLogos(template: TemplateLayers | null | undefined): string[] {
  const ids = new Set<string>();
  for (const layer of template?.layers ?? []) {
    if (layer.kind === 'logo' && layer.src && typeof layer.src === 'object' && 'brandLogo' in layer.src) ids.add(layer.src.brandLogo);
  }
  return [...ids];
}

/**
 * 品牌库台标在这部视频里的素材（视频格式规范 §3.17）：从品牌库拷进来的这一条（来源 `library`，`source.library` 的
 * `library` 是 `brand`、`entryId` 是它）的图片素材；拷过几次的取库版本最新的一份，同版本按素材 ID。与渲染内核的
 * `render_graph::brand_logo_asset` 同一条规则。没拷进来是 `null`。
 */
export function brandLogoAsset(assets: Record<Id, AssetRecord>, entryId: string): VersionRef | null {
  let best: { asset: AssetRecord; version: number } | null = null;
  for (const asset of Object.values(assets)) {
    if (asset.kind !== 'image') continue;
    const provenance = asset.revisions[asset.currentRevision]?.provenance;
    const source = provenance?.source as { library?: { library?: unknown; entryId?: unknown; version?: unknown } } | undefined;
    const library = source?.library;
    if (provenance?.origin !== 'library' || library?.library !== 'brand' || library.entryId !== entryId) continue;
    const version = typeof library.version === 'number' ? library.version : 0;
    if (!best || version > best.version || (version === best.version && asset.id < best.asset.id)) best = { asset, version };
  }
  return best ? { id: best.asset.id, revision: best.asset.currentRevision } : null;
}

/** 模板里按项目相对路径引用的台标（`src: { file }`）的路径，去重。 */
export function templateFileLogos(template: TemplateLayers | null | undefined): string[] {
  const files = new Set<string>();
  for (const layer of template?.layers ?? []) {
    if (layer.kind === 'logo' && layer.src && typeof layer.src === 'object' && 'file' in layer.src) files.add(layer.src.file);
  }
  return [...files];
}

/**
 * 帧光栅从素材字节解、按时刻取帧的动图媒体类型（视频格式规范 §4.5）：GIF 与 APNG。APNG 只按 `.apng` 扩展名认，
 * 扩展名是 `.png` 的动画 PNG 记成 `image/png`，按静态图画。
 */
export const ANIMATED_IMAGE_MEDIA_TYPES: readonly string[] = ['image/gif', 'image/apng'];

export function isAnimatedImageType(mediaType: string | null | undefined): boolean {
  return !!mediaType && ANIMATED_IMAGE_MEDIA_TYPES.includes(mediaType.toLowerCase());
}

/** 按路径引用的模板台标登记成素材时的来源（视频格式规范 §4.5）；`source.templateLogo.file` 记路径。 */
export const TEMPLATE_LOGO_ORIGIN = 'template-logo';

/**
 * 按路径引用的模板台标在这部视频里的素材（视频格式规范 §3.17）：来源是 `template-logo`、`source.templateLogo.file`
 * 是这个路径的图片素材，登记过几次的取素材 ID 最小的一份。与渲染内核的 `render_graph::file_logo_asset` 同一条规则。
 * 没登记是 `null`。
 */
export function fileLogoAsset(assets: Record<Id, AssetRecord>, file: string): VersionRef | null {
  let best: AssetRecord | null = null;
  for (const asset of Object.values(assets)) {
    if (asset.kind !== 'image') continue;
    const provenance = asset.revisions[asset.currentRevision]?.provenance;
    const source = provenance?.source as { templateLogo?: { file?: unknown } } | undefined;
    if (provenance?.origin !== TEMPLATE_LOGO_ORIGIN || source?.templateLogo?.file !== file) continue;
    if (!best || asset.id < best.id) best = asset;
  }
  return best ? { id: best.id, revision: best.currentRevision } : null;
}

export interface Sequence {
  id: Id;
  revision: Revision;
  name: string;
  /** `name` 还是引擎起的缺省名（`engine.mainSequence`）时的引用；改名后没有。显示用 {@link sequenceDisplayName}。 */
  nameRef?: MessageRef;
  fps: Rate;
  /** `background` 是不透明的纯色 `#RRGGBB`（大写）。 */
  canvas: { width: number; height: number; workingSpace: string; background: string };
  durationPolicy: { kind: 'derived' } | { kind: 'fixed'; frames: number };
  /** 关键帧绑定（§3.15）。 */
  animationBindings: AnimationBinding[];
  /** 模板层；没有时省略。 */
  template?: TemplateLayers;
  /** 登记的联动组（§3.18），按 ID 排序；没有时省略。 */
  linkGroups?: LinkGroup[];
  tracks: Track[];
  items: SequenceItem[];
  /** 按 ID 排序。 */
  transitions: Transition[];
  /** 按帧排序（同帧按 ID）。 */
  markers: Marker[];
  /** 按 ID 排序。 */
  ducking: DuckingRule[];
}

/** `bundle` 是代码包：一个目录。 */
export type AssetKind = 'video' | 'audio' | 'image' | 'lottie' | 'puppet' | 'font' | 'caption' | 'document' | 'bundle' | 'other';

export interface FileLocator {
  /** 绝对路径，或相对视频目录的路径（文件在项目目录里时）。 */
  path: string;
  /** 链接时文件的修改时间。 */
  modifiedAt?: string;
  /** 所在卷的名字，文件找不到时用来提示「请接上某个盘」。 */
  volume?: string;
}

/**
 * 此刻读不到的一个素材版本（`videos.assetStatus`，视频格式规范 §4.2）。`reason` 与 `ASSET_MISSING` 错误的 `details.reason` 相同：
 * `missing` 文件不在了；`changed` 已经不是登记时的文件（长度不符）；`outside-project` 相对路径越出了项目目录，不予读取。
 */
export interface MissingAsset {
  assetId: Id;
  revision: Revision;
  reason: 'missing' | 'changed' | 'outside-project';
  /** 链接素材登记的路径（相对视频目录，或绝对路径）；收进视频的素材没有。 */
  path?: string;
  /** 所在卷的名字，用来提示「请接上某个盘」。 */
  volume?: string;
}

/**
 * 一个没有任何引用的素材（`videos.unusedAssets`，`removeAssets` 能删的那些）。引用包括所有序列上的实例与它的预渲染替身、
 * 章节缩略图、文档的来源素材。
 */
export interface UnusedAsset {
  assetId: Id;
  name: string;
  kind: AssetKind;
  mediaType: string;
  /** 当前版本的字节数。 */
  byteLength: number;
  /** `managed`：bytes 在视频目录里；`linked`：文件留在原处，删掉记录不动它。 */
  storage: 'managed' | 'linked';
  /** 成对的另一半（代码包 ↔ 它烘焙出的预渲染替身），同样没有引用；删掉其中一个时一起删。没有时省略。 */
  pairedWith?: Id[];
}

/** bytes 放在哪里（视频格式规范 §4.2）：在视频目录的 `blobs/` 里，或留在原处、视频只记下去哪里找。位置不属于版本的身份。 */
export type AssetStorage = { mode: 'managed' } | { mode: 'linked'; locator: FileLocator; frozen: boolean };

/** 来源（视频格式规范 §4.5）。本机路径只出现在 `storage.locator` 里。 */
export interface Provenance {
  origin: string;
  importedFrom?: { originalName: string; importedAt: string };
  /** 已知的出处：来源网址、原平台的元数据、生成记录等。 */
  source?: unknown;
}

export interface AssetRevision {
  revision: Revision;
  contentHash: string;
  byteLength: number;
  mediaType: string;
  storage: AssetStorage;
  duration?: MediaTime;
  timebase?: Rate;
  video?: {
    displayWidth: number;
    displayHeight: number;
    rotation: number;
    pixelAspectRatio: Rate;
    frameRate: { kind: 'cfr'; rate: Rate } | { kind: 'vfr'; nominal?: Rate };
    ptsOrigin: MediaTime;
    hasAlpha: boolean;
  };
  audio?: { sampleRate: number; channels: number; layout?: string };
  /** 素材是一个目录时的文件清单概要。`include` 省略表示整个目录。 */
  tree?: { fileCount: number; include?: string[] };
  /** 代码包的清单（代码包规范 §2）。引擎按对象保存。 */
  bundle?: unknown;
  provenance: Provenance;
}

export interface AssetRecord {
  id: Id;
  kind: AssetKind;
  name: string;
  currentRevision: Revision;
  revisions: Record<Revision, AssetRevision>;
}

export interface DocumentRevision {
  /** Frozen resource references derived and validated by the engine. */
  assetRefs?: VersionRef[];
  revision: Revision;
  contentHash: string;
  byteLength: number;
  createdAt: string;
  /** 写入这个版本的事务。 */
  createdBy: Id;
  /** 正文的概要（词数、句数等），让列表与智能体不必读正文。 */
  summary?: unknown;
}

/** 文档头（视频格式规范 §4.4）：身份与各个版本的指纹。正文按版本保存在存储里，不随快照下发。 */
export interface DocumentRecord {
  id: Id;
  /** 文档的种类：`speech`、`translation`、`caption`、`caption-style`……（开放词表）。 */
  kind: string;
  name: string;
  language?: string;
  /** 这份文档描述的素材（例如转写对应的录音）。 */
  sourceAssetId?: Id;
  /** 这份文档派生自哪份文档（例如译文对应的转写）。 */
  sourceDocumentId?: Id;
  currentRevision: Revision;
  revisions: Record<Revision, DocumentRevision>;
  extensions?: Record<string, unknown>;
}

/** 一份文档某个版本的正文（`documents.read`）。 */
export interface DocumentContent {
  document: DocumentRecord;
  revision: Revision;
  body: unknown;
}

export interface Checkpoint {
  id: Id;
  name: string;
  videoRevision: Revision;
  createdAt: string;
  origin: { by: string; taskId?: Id };
  note?: string;
}

/** 视频快照（视频格式规范 §3.1）。文稿类内容（转写、翻译、字幕样式等）在 `documents` 里只有文档头，正文按版本另取。 */
export interface VideoSnapshot {
  format: 'baocut.video';
  schemaVersion: number;
  timeContractVersion: number;
  id: Id;
  name: string;
  /** 视频速览（视频格式规范 §3.1）；没写过时省略。 */
  brief?: VideoBrief;
  revision: Revision;
  rootSequenceId: Id;
  sequences: Record<Id, Sequence>;
  assets: Record<Id, AssetRecord>;
  documents: Record<Id, DocumentRecord>;
  fonts: Record<Id, unknown>;
  localizationSets: Record<Id, unknown>;
  canvasVariants: Record<Id, unknown>;
  syncGroups: Record<Id, unknown>;
  protections: Record<Id, unknown>;
  checkpoints: Record<Id, Checkpoint>;
  links: unknown[];
}

/**
 * 视频速览（视频格式规范 §3.1）：站在观众角度对这部视频的说明，Markdown。指向这部视频某一刻的链接存成 `?t=<秒>`
 * （序列时间，不带视频 ID：视频复制、导入便携包换了 ID 仍指向自己）；给人看与给智能体读时用 `expandBriefLinks` 换回完整地址。
 */
export interface VideoBrief {
  /** 去掉首尾空白后 1–20000 个 Unicode 标量值。 */
  markdown: string;
  /** 正文的语言，BCP 47。 */
  language?: string;
}

// ---- 编辑操作（命令与协议规范 §4.2）----
// 带时间输入的操作必须写明 `sequenceId`：时间按那个序列的帧率量化（§6.1）。

export type TimelineTimeInput = { unit: 'seconds'; value: string } | { unit: 'frames'; value: number };
export type FrameAlignment = 'exact-frame' | 'nearest-frame' | 'floor-frame' | 'ceil-frame';

type EngineManaged = 'enabled' | 'locked' | 'paintOrder' | 'followPolicy';
/** 放在哪条轨道：已有轨道的 ID，或同一事务里 `addTrack` 的 `ref`。 */
type TrackTarget = { trackId: Id; trackRef?: never } | { trackRef: string; trackId?: never };
/** 字幕实例引用的文档：已有文档的 ID，或同一事务里 `putDocument` 的 `ref`。 */
type CaptionDocuments = ({ documentId: Id; documentRef?: never } | { documentRef: string; documentId?: never }) &
  ({ styleDocumentId?: Id; styleDocumentRef?: never } | { styleDocumentRef: string; styleDocumentId?: never });
/** 媒体实例的素材：已有素材的版本，或同一事务里 `importAsset` 的 `ref`（引擎取那个素材的当前版本）。 */
type AssetTarget = { assetRef: VersionRef; assetImportRef?: never } | { assetImportRef: string; assetRef?: never };
type OptionalAssetTarget = { assetRef?: VersionRef; assetImportRef?: never } | { assetImportRef: string; assetRef?: never };
type ItemInput<Item> = Item extends CaptionItem
  ? Omit<Item, 'id' | 'lineage' | EngineManaged | 'trackId' | 'documentId' | 'styleDocumentId'> &
      Partial<Pick<Item, EngineManaged>> &
      TrackTarget &
      CaptionDocuments
  : Item extends VideoItem | ImageItem | AudioItem | WhiteboardItem
    ? Omit<Item, 'id' | 'lineage' | EngineManaged | 'trackId' | 'assetRef'> & Partial<Pick<Item, EngineManaged>> & TrackTarget & AssetTarget
    : Item extends StickerItem | PlaceholderItem
      ? Omit<Item, 'id' | 'lineage' | EngineManaged | 'trackId' | 'assetRef'> &
          Partial<Pick<Item, EngineManaged>> &
          TrackTarget &
          OptionalAssetTarget
      : Item extends SequenceItem
        ? Omit<Item, 'id' | 'lineage' | EngineManaged | 'trackId'> & Partial<Pick<Item, EngineManaged>> & TrackTarget
        : never;

/**
 * `insertItems` 写入的实例：字段与 `SequenceItem` 相同；`id` 与 `lineage` 由引擎分配，不能自带；引擎管的字段有默认值。
 * 轨道、字幕文档与媒体的素材可以用同一事务里新建的那个的 `ref`（`trackRef`、`documentRef`、`styleDocumentRef`、
 * `assetImportRef`）。
 */
export type SequenceItemInput = ItemInput<SequenceItem>;

/** `setDucking` 的一组：`DuckingGroup` 加上同一事务里新建轨道的 `ref`。 */
export type DuckingGroupInput = DuckingGroup & { trackRefs?: string[] };
/** `setDucking` 的触发：有人说话时，或这些轨道与实例发声时。 */
export type DuckingTriggerInput = { kind: 'speech' } | ({ kind: 'items' } & DuckingGroupInput);

/**
 * 剪口集合的正文（视频格式规范 §6.7，文档 `kind: 'cut-set'`）：一个源素材上被口播剪辑删掉的区间，按 `t0` 排序、互不重叠。
 * `t0`、`t1` 是整数刻度写成的十进制字符串，`ref` 是出处（剪辑建议的 ID）。由 `addCuts`、`restoreCut` 改写。
 */
export interface CutSetBody {
  schema: 'baocut.cut-set/1';
  timescale: number;
  clock: 'source-asset';
  scopeItemIds: Id[];
  cuts: { id: Id; t0: string; t1: string; ref?: Id }[];
}

/**
 * 录制清单的正文（视频格式规范 §4.7，文档 `kind: 'recording'`）：一次录制的各路流是哪个素材版本、怎样落到录制时间上。
 * 录制时间从 0 开始，不含暂停；一路流的素材源时间 `s` 对应录制时间 `start + s`。时刻是整数刻度写成的十进制字符串。
 * 清单记录下来的事实，写好之后不再修改。
 */
export interface RecordingBody {
  schema: 'baocut.recording/1';
  timescale: number;
  clock: 'recording';
  recorder: { name: string; version?: string; revision?: string; importer?: string };
  /** `macos`、`windows`、`linux`……（开放）。 */
  platform?: string;
  /** RFC 3339。 */
  startedAt?: string;
  /** 有效录制长度。 */
  duration: string;
  /** 按 `t0` 排序、首尾相接，铺满 `[0, duration)`；每次暂停后恢复是新的一段。 */
  segments: { id: string; t0: string; t1: string }[];
  streams: RecordingStream[];
  pointer: { mode: RecordingPointerMode; cursors?: RecordingCursor[] };
  /** 键盘录了什么：`shortcuts` 只有快捷键与功能键，`all` 包括打出来的字。有 `keyboard` 流时必须有。 */
  keyboard?: { scope: 'shortcuts' | 'all' };
}

export type RecordingStreamRole = 'screen' | 'camera' | 'microphone' | 'system-audio' | 'pointer' | 'keyboard';
/** `separate`：光标按指针轨另画；`baked`：光标已经录在画面里；`none`：没有光标也没有指针轨。 */
export type RecordingPointerMode = 'separate' | 'baked' | 'none';

export interface RecordingStream {
  id: string;
  role: RecordingStreamRole;
  segmentId: string;
  assetRef: VersionRef;
  /** 素材源时间 0 落在录制时间的哪一刻（带符号）。 */
  start: string;
  /** 录制时间上真正有内容的区间；省略时是素材全长与所在段的交集。 */
  coverage?: { t0: string; t1: string }[];
  device?: { id?: string; name?: string };
  /** 只用于 `screen`：捕获的对象与捕获画面的像素尺寸。 */
  capture?: { kind: 'display' | 'window' | 'area'; width: number; height: number; scale?: number };
}

export interface RecordingCursor {
  id: string;
  assetRef: VersionRef;
  /** 热点在图片里的位置，图片宽高的比例。 */
  hotspot: { x: number; y: number };
  /** 图片的几个像素对应捕获画面的一个像素，缺省 1。 */
  scale?: number;
  shape?: string;
}

/**
 * 指针轨（视频格式规范 §4.8）：`kind: 'other'` 的 JSON 素材，媒体类型 `application/x-baocut-pointer-track+json`。
 * 时刻是素材自己的时钟上的非负整数刻度；坐标是捕获画面的归一化坐标，指针在画面之外时越出 [0, 1]。
 */
export interface PointerTrack {
  format: 'baocut-pointer-track';
  version: 1;
  timescale: number;
  moves: [t: number, x: number, y: number][];
  /** `button`：0 主键、1 辅键、2 中键；`down`：1 按下、0 抬起。 */
  buttons: [t: number, button: number, down: 0 | 1][];
  /** 从这一刻起用清单 `pointer.cursors` 里的哪一个。 */
  cursors: [t: number, cursorId: string][];
}

export const POINTER_TRACK_MEDIA_TYPE = 'application/x-baocut-pointer-track+json';

/**
 * 键盘轨（视频格式规范 §4.10）：一次录制里按键的按下与抬起。存成素材（`kind: 'other'`，媒体类型
 * {@link KEY_TRACK_MEDIA_TYPE}），由录制清单的 `keyboard` 流引用。时刻是素材自己的时钟上的非负整数刻度。
 */
export interface KeyTrack {
  format: 'baocut-key-track';
  version: 1;
  timescale: number;
  /**
   * `code` 是哪一个物理键（W3C UI Events 的 `KeyboardEvent.code`）；`down`：1 按下、0 抬起；`key` 是这次按键产生的值
   * （UI Events 的 `KeyboardEvent.key`），没有记录时是空字符串。
   */
  keys: [t: number, code: string, down: 0 | 1, key: string][];
}

export const KEY_TRACK_MEDIA_TYPE = 'application/x-baocut-key-track+json';

/**
 * 屏幕取景的正文（视频格式规范 §4.9，文档 `kind: 'screen-view'`）：屏幕画面什么时候放大、看哪里，另画的光标什么样。
 * 时刻写在内容的时钟上：录制的屏幕用录制时间（文档头的 `sourceDocumentId` 是录制清单），普通视频用素材的源时钟
 * （`sourceAssetId` 是那个素材）。
 */
export interface ScreenViewBody {
  schema: 'baocut.screen-view/1';
  timescale: number;
  clock: 'recording' | 'source-asset';
  /** 求值算法的版本。 */
  solver: 1;
  /** 按 `t0` 排序、互不重叠；区间之外是全景。 */
  zooms: ScreenZoom[];
  /** `safeArea` [0, 1)，缺省 0.5；`smoothing` [0, 1]，缺省 0.5。 */
  follow?: { safeArea?: number; smoothing?: number };
  /** 只用于光标另画（`separate`）的录制。 */
  pointer?: ScreenPointerStyle;
}

export interface ScreenZoom {
  id: Id;
  t0: string;
  t1: string;
  /** (1, 8]。 */
  scale: number;
  /** 跟着指针，或固定看源画面上的一点（归一化坐标）。 */
  focus: { kind: 'pointer' } | { kind: 'point'; x: number; y: number };
  origin: 'auto' | 'manual';
  /** 自动生成之后被改过；重新生成时保留。 */
  edited?: true;
  rampIn?: string;
  rampOut?: string;
}

export interface ScreenPointerStyle {
  hidden?: true;
  /** [0.25, 8]，缺省 1。 */
  size?: number;
  /** [0, 1]，缺省 0。 */
  smoothing?: number;
  /** 静止超过这么久就隐去（整数刻度）。 */
  idleHide?: string;
  click?: { effect: 'ripple'; color?: string };
}

/** 剪辑提案里的一条建议（视频格式规范 §6.2）：建议剪掉的源区间 `[t0, t1)`，整数刻度写成十进制字符串。 */
export interface CutSuggestion {
  id: Id;
  kind: 'filler' | 'pause';
  t0: string;
  t1: string;
  /** 口癖：区间里的词。 */
  wordIds?: Id[];
  /** 停顿：停顿之前的词。 */
  afterWordId?: Id;
  /** 区间里的文字：口癖是这些词的原文，停顿为空。 */
  text: string;
  /** 检测器写的短句，原样展示。 */
  reason: string;
  detail?: string;
  /** 0–1；检测器给不出时没有。 */
  confidence?: number;
  status: 'pending' | 'accepted';
}

/**
 * 剪辑提案的正文（视频格式规范 §6.2，文档 `kind: 'editorial-proposal'`，每个源素材至多一份）。由 `proposeCuts` 写出，
 * `acceptCutSuggestions` 把接受的建议标成 `accepted`。`speechRef` 是检测读的转写版本，转写之后改过时建议过期。
 */
export interface EditorialProposalBody {
  schema: 'baocut.editorial-proposal/1';
  timescale: number;
  clock: 'source-asset';
  speechRef: { id: Id; revision: Revision };
  suggestions: CutSuggestion[];
}

/** `proposeCuts` 的检测参数（视频格式规范 §6.2）；不给的取缺省。秒数是十进制字符串。 */
export interface CutDetectOptions {
  /** 检测长停顿，缺省 true。 */
  pauses?: boolean;
  /** 检测口癖，缺省 true。 */
  fillers?: boolean;
  /** 最短的停顿，缺省 0.8 秒。 */
  minPause?: string;
  /** 停顿压缩到的长度，缺省 0.3 秒（句末多留 0.1 秒，至多 0.5 秒）；须小于 `minPause`。 */
  compressTo?: string;
  /** 更长的间隔不算停顿，缺省 3 秒；须大于 `minPause`。 */
  maxGap?: string;
  /** 口癖表：`auto`（中英文，缺省）、`en` 或 `zh`。 */
  fillerLanguage?: 'auto' | 'en' | 'zh';
  /** 另外当作口癖的词。 */
  customFillers?: string[];
  /** 章节之间的停顿也压缩，缺省 false。 */
  trimChapterStarts?: boolean;
}

export type DocumentPath = (string | { id: Id })[];
export type DocumentChange = { path: DocumentPath } & (
  | { value: unknown; beforeId?: Id | null; remove?: never; moveBefore?: never }
  | { remove: true; value?: never; moveBefore?: never }
  | { moveBefore: Id | null; value?: never; remove?: never }
);

export type EditOperation =
  /** 导入一个文件或目录为素材（文件默认链接、留在原处）；目录成为代码包素材。`ref` 供同一事务里后面的操作引用。 */
  | {
      type: 'importAsset';
      path: string;
      name?: string;
      ref?: string;
      /**
       * bytes 留在原处（`linked`）还是复制进视频目录（`managed`）。不给时文件默认 `linked`；目录（代码包，没有原文件可以指向）
       * 默认 `managed`。`managed` 要求绝对路径，`linked` 可以给相对视频目录的路径。之后可以用 `collectAssets` 收进来。
       */
      storage?: 'managed' | 'linked';
      /** 导入目录时只收这些文件或子目录（相对路径）。 */
      include?: string[];
      /** 代码包的清单，只对目录有意义。 */
      bundle?: unknown;
      /** 导入方已知的来源。不给时按「用户导入」记录。 */
      provenance?: { origin: string; source?: unknown };
    }
  /** 把链接素材的 bytes 收进视频目录（`linked` → `managed`）。素材版本不变。 */
  | { type: 'collectAssets'; assetIds: Id[] }
  /**
   * 删掉没有任何引用的素材记录（实例与它的预渲染替身、章节缩略图、文档的来源都不再指向它）。还有引用时拒绝
   * （`INVALID_OPERATION`，`details.rule: 'asset-in-use'`，`details.usedBy` 列出谁在用）。代码包与它烘焙出的预渲染替身成对删除。
   * 只删记录，bytes 由 GC 回收；撤销能放回来。预检清单见 `videos.unusedAssets`。
   */
  | { type: 'removeAssets'; assetIds: Id[] }
  /** 链接素材换了位置：核对内容与登记的一致，然后更新定位。素材版本不变。 */
  | { type: 'relinkAsset'; assetId: Id; path: string }
  /** 按精确的字段写入一批实例（格式转换与导入用）。时间已经在帧网格与精确时间上，不再量化。 */
  | { type: 'insertItems'; sequenceId: Id; items: SequenceItemInput[] }
  /** 写入一份文档的新版本。不给 `documentId` 时新建文档。`ref` 供同一事务里后面的操作引用。正文不进快照。 */
  | {
      type: 'putDocument';
      documentId?: Id;
      ref?: string;
      kind: string;
      name?: string;
      language?: string;
      sourceAsset?: { assetId: Id } | { ref: string };
      sourceDocument?: { documentId: Id } | { ref: string };
      body: unknown;
      summary?: unknown;
      extensions?: Record<string, unknown>;
    }
  /** 在引擎内按字段或稳定条目 ID 局部修改正文；与其他编辑共享版本校验、幂等与撤销。 */
  | { type: 'patchDocument'; documentId: Id; changes: DocumentChange[]; summary?: unknown }
  | { type: 'renameSpeakers'; documentId: Id; speakers: { id: Id; name: string }[] }
  | { type: 'updateWords'; documentId: Id; words: { id: Id; text: string }[] }
  | {
      type: 'addItem';
      sequenceId: Id;
      asset: { assetId: Id } | { ref: string };
      trackId?: Id;
      at?: TimelineTimeInput;
      alignment: FrameAlignment;
      name?: string;
    }
  | {
      type: 'moveItem';
      sequenceId: Id;
      itemId: Id;
      at?: TimelineTimeInput;
      offset?: TimelineTimeInput;
      trackId?: Id;
      alignment: FrameAlignment;
    }
  | {
      type: 'moveItems';
      sequenceId: Id;
      moves: { itemId: Id; at?: TimelineTimeInput; offset?: TimelineTimeInput; trackId?: Id }[];
      alignment: FrameAlignment;
    }
  | { type: 'trimItem'; sequenceId: Id; itemId: Id; edge: 'start' | 'end'; at: TimelineTimeInput; alignment: FrameAlignment }
  | { type: 'splitItem'; sequenceId: Id; itemId: Id; at: TimelineTimeInput; alignment: FrameAlignment }
  /**
   * 把同一轨道上首尾相接的两个实例合并成一个（拆分的逆）：种类相同；带源时钟的源时间连续、速率相同；其余字段一致，或用
   * `keep`（按 `itemIds` 的先后）指明取哪一边。关键帧与音量包络能还原成同一串帧时拼回，否则算作不一致。留下时间上靠前
   * 的实例，靠后的删掉。
   */
  | { type: 'joinItems'; sequenceId?: Id; itemIds: [Id, Id]; keep?: 'first' | 'second' }
  | { type: 'deleteItems'; sequenceId?: Id; itemIds: Id[] }
  /**
   * 波纹删除（视频格式规范 §6.4）：在 `trackIds` 上删掉序列的 `[from, to)` 并让之后的内容前移补上。盖住区间的媒体实例
   * 拆开删掉中间（经它投影的字幕跟着右段走），静态实例缩短；没列出的轨道不动；轨道或要动的实例锁着时整笔拒绝。
   */
  | { type: 'removeRange'; sequenceId?: Id; from: TimelineTimeInput; to: TimelineTimeInput; trackIds: Id[]; alignment: FrameAlignment }
  /**
   * 波纹插入（`removeRange` 的反向，命令与协议规范 §4.2）：在 `trackIds` 上从 `at` 起空出 `duration`，起点不早于 `at` 的
   * 实例后移。跨在 `at` 上的实例按 `straddle` 拆开、右段后移（缺省 `split`）或原地不动（`stay`）；到序列末尾的实例总是不动。
   * 没列出的轨道与章节不动；轨道或要动的实例锁着时整笔拒绝；不再相接的转场删掉，列在 `impact.removedTransitions`。
   */
  | {
      type: 'insertRange';
      sequenceId?: Id;
      at: TimelineTimeInput;
      duration: TimelineTimeInput;
      trackIds: Id[];
      alignment: FrameAlignment;
      straddle?: 'split' | 'stay';
    }
  /**
   * 在源素材的剪口集合里加入剪口（视频格式规范 §6.7）：`from`、`to` 是源素材时钟上的十进制秒，`ref` 是出处（剪辑建议的 ID）。
   * 与已有剪口间隔不超过 0.02 秒的并成一个，保留靠前那个的 ID 与出处。同一笔事务里按新的保留区间重排剪口集合的实例
   * （它们所在的轨道上波纹删除），其余实例按 `followPolicy` 移动；整个落在剪掉区间里的列在 `impact.removedByCuts`。
   */
  | { type: 'addCuts'; sequenceId: Id; assetId: Id; cuts: { from: string; to: string; ref?: Id }[] }
  /** 恢复一个剪口：从剪口集合里去掉它，在接缝处放回它删掉的源区间、之后的内容后移；找不到接缝时列在 `impact.cutsNotRelaid`。 */
  | { type: 'restoreCut'; sequenceId: Id; assetId: Id; cutId: Id }
  /**
   * 按源素材的转写检测口癖与长停顿，把建议写进它的剪辑提案（视频格式规范 §6.2，没有时新建，有时整份替换）；不改时间线。
   * 已经整个落在剪口里的不再提出。素材有几份转写时用 `speechDocumentId` 指明。
   */
  | { type: 'proposeCuts'; assetId: Id; speechDocumentId?: Id; detect?: CutDetectOptions }
  /**
   * 接受剪辑提案里的建议：编译成剪口（同 `addCuts`，`ref` 是建议的 ID）并标成 `accepted`，一笔事务。转写在提出之后改过时
   * 拒绝（`INVALID_OPERATION`，`details.rule: 'proposal-stale'`）。
   */
  | { type: 'acceptCutSuggestions'; sequenceId: Id; proposalId: Id; suggestionIds: Id[] }
  /**
   * 按录制清单指针轨里的点击重新生成屏幕取景的自动缩放（视频格式规范 §4.9）：替换没有 `edited` 的 `origin: 'auto'`
   * 区间，`manual` 与 `edited` 的留着；结果不变时不写。
   */
  | { type: 'regenerateAutoZooms'; documentId: Id }
  /** 新增一条轨道，排在最上面。`ref` 供同一事务里后面的 `insertItems` 用 `trackRef` 引用。 */
  | { type: 'addTrack'; sequenceId?: Id; kind: TrackKind; name?: string; ref?: string }
  /**
   * 删掉一条空轨道，其他轨道的 `order` 不变。轨道上还有片段时拒绝（`INVALID_OPERATION`，`details.rule: 'track-not-empty'`，
   * `details.itemIds` 与 `details.next: ['deleteItems', 'moveItem']`）；被闪避规则引用时也拒绝（`track-in-ducking`）。
   */
  | { type: 'deleteTrack'; sequenceId?: Id; trackId: Id }
  /** 改轨道的锁定、显示、静音、名称与音量（`volume` 是线性倍数 [0, 4]，1 是原样）。锁着的轨道要在同一个操作里给 `locked: false`。 */
  | {
      type: 'updateTrack';
      sequenceId?: Id;
      trackId: Id;
      locked?: boolean;
      visible?: boolean;
      muted?: boolean;
      name?: string;
      volume?: number;
    }
  /**
   * 调整一个画面实例的叠放次序（画布上的「前移一层 / 后移一层 / 移到最前 / 移到最后」）。叠放次序就是轨道的上下：
   * 实例与别的实例共用一条轨道时，把它拆到相邻新建的一条轨道上（新轨道列在 `createdIds`，让位的轨道列在 `updatedIds`）；
   * 它独占一条轨道时，整条轨道在同类轨道里挪位（相邻两条互换，或挪到最上 / 最下，其余顺次让位）。已经在最前 / 最后时拒绝
   * （`INVALID_OPERATION`，`details.rule: 'already-at-edge'`）；实例或所在轨道锁着时 `TARGET_LOCKED`。
   */
  | { type: 'arrangeItem'; sequenceId?: Id; itemId: Id; direction: ArrangeDirection }
  /**
   * 把一条轨道挪到同类的另一条轨道（`target`）上面或下面：同类轨道原有的那组 `order` 值按新次序重新分配，别的种类不动，
   * 实例跟着轨道走。种类不同或参照自己时拒绝（`INVALID_OPERATION`）；轨道锁着时 `TARGET_LOCKED`。
   */
  | { type: 'moveTrack'; sequenceId?: Id; trackId: Id; target: Id; position: 'above' | 'below' }
  /**
   * 片段的名字、启用、锁定与跟随策略。空名字清掉名字；锁定的片段只能先解锁（同一个操作里解锁再改别的可以）。
   * `followPolicy` 整个替换（视频格式规范 §3.16）。
   */
  | { type: 'updateItem'; sequenceId?: Id; itemId: Id; name?: string; enabled?: boolean; locked?: boolean; followPolicy?: FollowPolicy }
  /**
   * 原地换视频、图片或音频片段的素材：`assetRef`（已有素材的版本）与 `assetImportRef`（同一事务里 `importAsset` 的 `ref`，
   * 取那个素材的当前版本）只给一个。片段 ID、轨道、起止、位置与裁剪、效果、关键帧、声音、名字与跟随都不变，转场、字幕的
   * `scopeItemIds` 与闪避规则照样指着它。种类：视频片段换视频，图片换图片，音频换音频或视频。`timeMap` 给了就整个替换
   * （图片没有）；新素材盖不住取用的源区间时以 `SOURCE_TIME_OUT_OF_RANGE` 拒绝，不截短、不推开别人——要变短先 `trimItem`。
   * 回执的 `impact.assetSwaps` 列出前后的素材版本。
   */
  | { type: 'replaceItemAsset'; sequenceId?: Id; itemId: Id; assetRef?: VersionRef; assetImportRef?: string; timeMap?: TimeMap }
  /** 改画面实例的位置（`place`）：只改给出的字段；数值给 `null` 去掉，回到按种类的缺省。字幕与音频没有位置。 */
  | {
      type: 'setTransform';
      sequenceId?: Id;
      itemId: Id;
      x?: number | null;
      y?: number | null;
      w?: number | null;
      scale?: number | null;
      scaleY?: number | null;
      rot?: number | null;
      flipX?: boolean;
      flipY?: boolean;
    }
  /**
   * 改画面实例的外观：只改给出的字段，给 `null` 去掉（回到缺省）。`opacity`、`radius`、`cornerRadii` 写进 `place`；
   * `mode`、`fit`、`bg`、`mask` 是视觉媒体的；`tile` 用于图片与文字；`style`、`stylePresetId`、`verticalAlign` 用于文字；
   * `shape` 整个替换图形的参数；`crop`、`focalPoint` 用于视频与图片，`panels` 只用于视频。适用范围与取值由引擎按元素模型校验。
   * 改 `mode`、`fit` 离开全屏加 `cover` 而没有同时给 `panels` 时，分屏一并去掉。
   */
  | {
      type: 'setStyle';
      sequenceId?: Id;
      itemId: Id;
      opacity?: number | null;
      radius?: number | null;
      cornerRadii?: CornerRadii | null;
      mode?: VisualMode | null;
      fit?: FitMode | null;
      bg?: MediaBackground | null;
      mask?: Mask | null;
      tile?: Tile | null;
      style?: Record<string, unknown> | null;
      stylePresetId?: string | null;
      verticalAlign?: 'top' | 'center' | 'bottom' | null;
      shape?: ShapeProps;
      /** 视频与图片的裁剪；`null` 去掉。 */
      crop?: Crop | null;
      /** 视频与图片的取景点；`null` 去掉（居中）。 */
      focalPoint?: FocalPoint | null;
      /** 视频的分屏格子，整组替换；`null` 去掉（回到一整幅）。 */
      panels?: VideoPanel[] | null;
      /** 视频的屏幕取景（§3.18）；`null` 去掉。 */
      screenView?: ScreenViewRef | null;
    }
  /**
   * 把同一条序列上的视频与音频实例登记成一个联动组（§3.18）；实例不能已经属于别的组。`recording` 是这一组来自的录制清单。
   * 登记之后移动、拆分、修剪、删除一段、剪口、变速都整组进行，单独改一个成员的时间拒绝（`details.rule: 'link-group'`）。
   */
  | { type: 'linkItems'; sequenceId?: Id; itemIds: Id[]; kind: 'recording'; recording?: { documentId: Id } | { ref: string } }
  /** 解组（§3.18）：删掉登记，清掉成员的 `linkGroupId`。 */
  | { type: 'unlinkItems'; sequenceId?: Id; groupId: Id }
  /**
   * 同步校正（§3.18）：联动组里一个成员的源起点加上 `offset`（十进制秒，可为负），位置与长度不变，其余成员不动。
   * 不在组里或时间映射不是线性时拒绝（`INVALID_OPERATION`）；超出素材时 `SOURCE_TIME_OUT_OF_RANGE`。
   */
  | { type: 'syncLinkedItem'; sequenceId?: Id; itemId: Id; offset: string }
  /**
   * 复制整个联动组（§3.18）：成员复制成新的实例、登记成新的组（同一份录制清单），最早的成员从 `at` 开始；成员引用的屏幕取景
   * 文档复制成新文档。新的实例与文档列在 `createdIds`，新组的 ID 是它们的 `linkGroupId`。
   */
  | { type: 'duplicateLinkGroup'; sequenceId: Id; groupId: Id; at: TimelineTimeInput; alignment: FrameAlignment }
  /** 改文字实例的内容：`text`、`counter`、`chapter` 给且只给一个，给了的那个替换另外两个。 */
  | { type: 'setText'; sequenceId?: Id; itemId: Id; text?: string; counter?: CounterProps; chapter?: ChapterTextProps }
  /**
   * 整个替换生成类元素与图形的种类参数（`shape`、`sticker`、`visualizer`、`progress`、`draw`、`placeholder`、`confetti`、
   * `whiteboard` 里与实例种类相同的那一个）。
   */
  | { type: 'setProps'; sequenceId?: Id; itemId: Id; props: Record<string, unknown> }
  /** 整个替换画面实例的元素动画三槽；`null` 去掉。 */
  | { type: 'setAnimation'; sequenceId?: Id; itemId: Id; animate: Animation | null }
  /** 整个替换画面实例一个属性的关键帧；`null` 或空表去掉这条绑定。 */
  | { type: 'setKeyframes'; sequenceId?: Id; itemId: Id; property: KeyframeProperty; keyframes: Keyframe[] | null }
  /** 整个替换序列的模板层；`null` 去掉。 */
  | { type: 'setTemplate'; sequenceId: Id; template: TemplateLayers | null }
  /** 改合成实例的参数：`values` 整体替换 `parameterValues`。代码包的参数要先按它的 Schema 校验，引擎还不支持，拒绝。 */
  | { type: 'setCodeParameters'; sequenceId?: Id; itemId: Id; values: Record<string, unknown> }
  /**
   * 原地换合成实例的代码包版本与预渲染替身（代码包规范 §3.3）：实例 ID、轨道、起点、几何、效果、关键帧等都不变。
   * 时间映射回到从 0 开始的线性映射；长度取新替身的长度，没有替身时取清单的 `intrinsic`。变短就裁掉，
   * 变长撞上同轨后面的实例以 `TIMELINE_OVERLAP` 拒绝。实例有参数而新包去掉或换了 `parametersSchemaRef` 时要给 `parameterValues`。
   * `ripple: true` 时旧终点之后的内容跟着长度差移动：变长在旧终点波纹插入（跨过这一刻的不动），变短波纹删除多出的那段
   * （盖住整段的不动）；动的是这一刻之后还有实例的全部轨道，其中有锁着的就整笔拒绝，章节不动。
   * 回执的 `impact.codeEdits` 说明改的是源这一层、前后的长度与 ripple 挪动的帧数。
   */
  | {
      type: 'replaceCodeBundle';
      sequenceId?: Id;
      itemId: Id;
      assetRef: VersionRef;
      prerender?: VersionRef | null;
      parameterValues?: Record<string, unknown>;
      ripple?: boolean;
    }
  /**
   * 改声音：音频实例改自己的混音；视频与有声音的合成改自带的那路声音（静音即不用它）。
   * 音量是线性倍数，在 [0, 4]；淡入淡出是十进制秒，`"0"` 表示去掉，两者之和不超过片段长度。
   */
  | { type: 'setAudioMix'; sequenceId?: Id; itemId: Id; muted?: boolean; volume?: number; fadeIn?: string; fadeOut?: string }
  /**
   * 恒定速率变速（视频、音频）：取用的源区间不变，长度按新速率重算——视频向下取整到帧，音频保持精确。
   * 速率在 0.1–10 之间，须约分。变长之后盖住后面的实例就拒绝，不推开别人。
   */
  | { type: 'setSpeed'; sequenceId?: Id; itemId: Id; rate: Rate }
  /** 字幕实例换一份字幕样式文档（`kind` 为 `caption-style`）。 */
  | { type: 'setCaptionStyle'; sequenceId?: Id; itemId: Id; styleDocument: { documentId: Id } | { ref: string } }
  /** 整份替换字幕实例的 `presentation`（实例参数、cue 覆盖、词标签与 seed）；`null` 或空的去掉。 */
  | { type: 'setCaptionPresentation'; sequenceId?: Id; itemId: Id; presentation: CaptionPresentation | null }
  /** 序列的名字、画布尺寸（像素）与底色（`#RRGGBB`）。位置按画幅的百分比保存，改尺寸时实例跟着画布走。 */
  | {
      type: 'updateSequence';
      sequenceId: Id;
      name?: string;
      canvas?: { width: number; height: number };
      background?: string;
    }
  /**
   * 设置一个转场：两个首尾相接的同轨画面实例之间（两个 ID 都给），或一个实例的开头（只给 `rightItemId`）、结尾（只给
   * `leftItemId`）。同一条边上已有的转场被替换（同一对实例沿用原来的 ID）。时长量化到帧：两侧转场必须给，不超过 10 秒，
   * handles 不够时拒绝（`TRANSITION_HANDLES_INSUFFICIENT`），不自动缩短；单侧转场在 0.1–2 秒，不给时 0.5 秒，生效的长度
   * 随实例变短。给了 `duration` 就要写明 `alignment`。单侧转场只能居中，不能交叉淡化声音。
   */
  | {
      type: 'setTransition';
      sequenceId: Id;
      leftItemId?: Id;
      rightItemId?: Id;
      kind: TransitionKind;
      params?: Record<string, unknown>;
      duration?: TimelineTimeInput;
      alignment?: FrameAlignment;
      easing?: Easing;
      placement?: TransitionPlacement;
      audioCrossfade?: boolean;
    }
  | { type: 'removeTransition'; sequenceId?: Id; transitionId: Id }
  /** 整个替换视觉媒体（视频、图片、素材贴纸、占位框、白板）或合成实例的 `fx`；`null` 去掉。 */
  | { type: 'setEffects'; sequenceId?: Id; itemId: Id; fx: Fx | null }
  /** 整个替换序列的章节（其他标记不动）：按时间严格递增；`chapterId` 沿用已有的章节。 */
  | {
      type: 'setChapters';
      sequenceId: Id;
      chapters: { chapterId?: Id; at: TimelineTimeInput; title: string; summary?: string; thumbnail?: AssetRefInput }[];
      alignment: FrameAlignment;
    }
  /** 新建（不给 `chapterId`，须给 `at` 与 `title`）或修改一章。给 `at` 时要写明 `alignment`；`summary`、`thumbnail` 给 null 去掉。 */
  | {
      type: 'upsertChapter';
      sequenceId: Id;
      chapterId?: Id;
      at?: TimelineTimeInput;
      alignment?: FrameAlignment;
      title?: string;
      summary?: string | null;
      thumbnail?: AssetRefInput | null;
    }
  | { type: 'removeChapter'; sequenceId?: Id; chapterId: Id }
  /**
   * 新建（不给 `ruleId`，须给 `trigger` 与 `target`）或修改一条闪避规则。`depth` 在 [0, 60] dB，默认 10；
   * `attack`、`release` 是十进制秒（0–5）。按实例触发时，触发组与目标组不能重叠。
   */
  | {
      type: 'setDucking';
      sequenceId: Id;
      ruleId?: Id;
      name?: string;
      enabled?: boolean;
      /** 除了已有的轨道与实例，还可以用同一事务里 `addTrack` 的 `ref`（`trackRefs`）。 */
      trigger?: DuckingTriggerInput;
      target?: DuckingGroupInput;
      depth?: number;
      attack?: string;
      release?: string;
    }
  | { type: 'removeDucking'; sequenceId?: Id; ruleId: Id }
  | { type: 'createCheckpoint'; name: string; note?: string }
  | { type: 'renameVideo'; name: string }
  /** 整份替换视频速览；null 清掉。 */
  | { type: 'setVideoBrief'; brief: VideoBrief | null };

/** 引用素材：已有素材的 ID，或同一事务里 `importAsset` 的 `ref`。 */
export type AssetRefInput = { assetId: Id } | { ref: string };

export type EditOperationType = EditOperation['type'];

// ---- 回执、事件、历史 ----

export interface Actor {
  kind: 'user' | 'agent' | 'system';
  id: Id;
}

export interface TimeQuantizationReceipt {
  domain: { kind: 'sequence'; sequenceId: Id };
  sequenceRevision: Revision;
  editFps: Rate;
  requested: TimelineTimeInput;
  requestedTime: MediaTime;
  actualFrame: number;
  actualTime: MediaTime;
  delta: MediaTime;
  policy: FrameAlignment;
}

/** 事务持久化之后的回执（命令与协议规范 §5）。界面在收到它之前不显示「已保存」。 */
/** 代码画面的一次修改（代码包规范 §3.4）。`layer` 目前只有 `source`：换的是代码包版本与替身。 */
export interface CodeEdit {
  itemId: Id;
  layer: 'source';
  previousBundleRef: VersionRef;
  bundleRef: VersionRef;
  previousPrerender: VersionRef | null;
  prerender: VersionRef | null;
  oldDurationFrames: number;
  newDurationFrames: number;
  /** 带 `ripple` 且长度变了时，旧终点之后的内容挪动的帧数：正数后移，负数前移。 */
  rippleFrames?: number;
}

/** 一个片段换了素材（`replaceItemAsset`）：换掉的与换上的素材版本。片段 ID 不变。 */
export interface AssetSwap {
  itemId: Id;
  /** 给角色贴纸加上第一条动作轨时没有。 */
  previousAssetRef?: VersionRef;
  assetRef: VersionRef;
}

export interface TransactionReceipt {
  transactionId: Id;
  commandId: Id;
  status: 'committed';
  videoId: Id;
  previousRevision: Revision;
  videoRevision: Revision;
  eventSeq: Seq;
  /**
   * 给人看的修改名（命令与协议规范 §3.1）。调用方给的文字与引用（`edits.apply` 的 `labelRef`）原样保存；引擎起的是
   * 英文缺省文字，`labelRef` 是它的消息引用。界面用 `localizeText(label, labelRef)` 按当前语言显示。
   */
  label: string;
  labelRef?: MessageRef;
  actor: Actor;
  undoOf?: Id;
  createdIds: Id[];
  updatedIds: Id[];
  deletedIds: Id[];
  lineage: Record<Id, Id[]>;
  /** 操作里的 `ref` 解析到的素材、文档或轨道 ID。空的时候省略。 */
  refs?: Record<string, Id>;
  impact: {
    oldDurationFrames: number;
    newDurationFrames: number;
    translationUnitsStale: Id[];
    dubbingUnitsStale: Id[];
    /**
     * 这笔事务之后语义锚（`speech-anchor`）求不出来、或者摆不到求出的位置上的实例：它们留在原来的位置（视频格式规范 §3.16）。
     * 原因由 `videos.inspect` 的 `orphanedAnchors` 按时间线现算。
     */
    orphanedAnchors: Id[];
    /** 这次编辑之后不再成立、被引擎删掉的转场。空的时候省略。 */
    removedTransitions?: { id: Id; reason: TransitionRemovalReason }[];
    /** 这笔事务里因为实例变短而变短的单侧转场：写入的长度与生效的长度 min(D, ⌊L/2⌋)。空的时候省略。 */
    shortenedTransitions?: { id: Id; durationFrames: number; effectiveFrames: number }[];
    /** 随剪口删掉的实例：整个落在剪掉的区间里。它们同时在 `deletedIds` 里。空的时候省略。 */
    removedByCuts?: Id[];
    /** 恢复了、却在序列上找不到接缝放回去的剪口：剪口集合里已经去掉，实例没有动。空的时候省略。 */
    cutsNotRelaid?: Id[];
    /** 跟着的目标（`item-local`）被删掉、一起删掉的实例（视频格式规范 §3.16）。它们同时在 `deletedIds` 里。空的时候省略。 */
    removedWithTarget?: Id[];
    /** 这笔事务改过的代码画面（代码包规范 §3.4）：改在哪一层，前后的代码包版本、替身与长度。空的时候省略。 */
    codeEdits?: CodeEdit[];
    /** 这笔事务里 `replaceItemAsset` 换了素材的片段：前后的素材版本。它们同时在 `updatedIds` 里。空的时候省略。 */
    assetSwaps?: AssetSwap[];
    /** `deleteTrack` 删掉的空轨道。它们同时在 `deletedIds` 里。空的时候省略。 */
    removedTracks?: Id[];
    /** `removeAssets` 删掉的素材记录，含成对一起删掉的代码包或预渲染替身。它们同时在 `deletedIds` 里。空的时候省略。 */
    removedAssets?: Id[];
  };
  timeResolution: TimeQuantizationReceipt[];
  preserved: Id[];
  /** `unavailableReason` 是引擎给的英文缺省文字，`unavailableReasonRef` 是它的消息引用（界面用 `localizeText` 按当前语言显示）。 */
  undo: { available: boolean; token?: string; unavailableReason?: string; unavailableReasonRef?: MessageRef };
  committedAt: string;
}

/** 转场被删掉的原因：实例没了、两侧不再相接、窗口超出实例、handles 不够、与同一实例上的另一个转场重叠。 */
export type TransitionRemovalReason = 'item-deleted' | 'not-adjacent' | 'too-long' | 'handles-insufficient' | 'overlap';

export type VideoEntityKind =
  'video' | 'sequence' | 'track' | 'item' | 'transition' | 'marker' | 'ducking' | 'asset' | 'document' | 'checkpoint' | 'protection';

/** 视频事件（命令与协议规范 §10.1）：一笔事务一条，带着可以直接应用的投影变化。 */
export interface VideoEvent {
  videoId: Id;
  /** 视频自己的事件序号（outbox）。与主题的投递序号不是一回事。 */
  eventSeq: Seq;
  videoRevision: Revision;
  transactionId: Id;
  changedIds: Id[];
  projection: {
    upserts: { kind: VideoEntityKind; id: Id; sequenceId?: Id; value: unknown }[];
    removals: { kind: VideoEntityKind; id: Id; sequenceId?: Id }[];
  };
  actor: Actor;
  /** 与回执的 `label`、`labelRef` 相同。 */
  label: string;
  labelRef?: MessageRef;
  undoOf?: Id;
  taskId?: Id;
}

export interface HistoryEntry {
  transactionId: Id;
  commandId: Id;
  /** 与回执相同。引用列加上之前提交的事务没有 `labelRef`，照 `label` 原样显示。 */
  label: string;
  labelRef?: MessageRef;
  actor: Actor;
  videoRevision: Revision;
  committedAt: string;
  undoOf?: Id;
  undoneBy?: Id;
  /** 0 是正向修改，奇数是撤销，正偶数是重做。 */
  undoDepth: number;
  undoAvailable: boolean;
}

/** 版本的种类（视频格式规范 §9.4）：一段普通的工作，或单独成版的保存、回到版本、外部导入、重建。 */
export type VideoVersionKind = 'segment' | 'save' | 'restore' | 'external' | 'rebuild';

/** 版本动作清单的一行：同一操作者、同一修改名的事务合在一起计数。 */
export interface VideoVersionAction {
  /** 操作者的 ID（`user_local`、`agent:<name>`、`system:jobs` 等）。 */
  actor: string;
  label: string;
  labelRef?: MessageRef;
  count: number;
}

/** 这一版改了的快照文件：之前与之后的摘要，不存在的一侧为 null。 */
export interface VideoVersionFile {
  path: string;
  before: string | null;
  after: string | null;
}

/** 版本文件的头部（视频格式规范 §9.4）。 */
export interface VideoVersionHeader {
  version: number;
  kind: VideoVersionKind;
  startedAt: string;
  updatedAt: string;
  /** 这一版覆盖的修订号：开始时快照的与结束时的。 */
  fromRevision: Revision;
  toRevision: Revision;
  /** 英文缺省文字；界面用 `localizeText(summary, summaryRef)` 按当前语言显示。 */
  summary: string;
  summaryRef?: MessageRef;
  actions: VideoVersionAction[];
  /** 超出清单、只计了数的事务。 */
  actionsOmitted?: number;
  /** 这一版里改过视频的会话。 */
  conversations: { id: Id; title: string }[];
  /** 保存的版本才有。 */
  name?: string;
  note?: string;
  checkpointId?: Id;
  files: VideoVersionFile[];
}

/** 版本列表里的一项。 */
export interface VideoVersion extends VideoVersionHeader {
  /** 版本文件的大小（字节）。 */
  bytes: number;
  /** 最新的一版：之后的改动还可能并进来。 */
  open: boolean;
}

/** 一部视频的版本，新的在前；读不出头部的版本文件的序号列在 `unreadable`。 */
export interface VideoVersionList {
  versions: VideoVersion[];
  unreadable: number[];
}

/** 一个版本的头部与 diff 文本。 */
export interface VideoVersionText {
  header: VideoVersionHeader;
  diff: string;
}

/**
 * 工作区快照与视频库的关系（视频格式规范 §9.7、§9.8）：`pending` 是库领先、几秒内会写；`external` 是只有快照被外部改过，
 * 打开时或发现时导入；`conflict` 是快照被外部改过而库里也有没写进快照的改动，或快照读不了，不导入也不覆盖，等用户选
 * （`videos.versions.resolve`）；`missing` 是还没有快照；`rebuild` 是只有快照、没有 `video.db`。
 */
export type VideoSnapshotState = 'synced' | 'pending' | 'external' | 'conflict' | 'missing' | 'rebuild';

/** 冲突的原因：两边都改了，或磁盘上的快照读不了（只能保留视频里的）。 */
export type VideoSnapshotConflict = 'both-changed' | 'invalid';

export interface VideoSnapshotStatus {
  state: VideoSnapshotState;
  /** `state` 是 `conflict` 时的原因。 */
  conflict?: VideoSnapshotConflict;
  revision?: Revision;
  snapshotRevision?: Revision;
  /** 被外部改过的快照文件（相对快照目录）。 */
  changedPaths?: string[];
  versions: number;
  latestVersion?: number;
}

export interface UndoStep {
  transactionId: Id;
  /** 正向修改的名字（撤销与重做都用它），显示同回执的 `label`。 */
  label: string;
  labelRef?: MessageRef;
}

/** 当前连接的操作者可以撤销与重做的一步（只含自己的修改）。 */
export interface UndoState {
  undo?: UndoStep;
  redo?: UndoStep;
}

export type UndoTarget = 'undo' | 'redo' | { transaction: Id };

/**
 * 引擎的错误体（命令与协议规范 §11），放在 `RpcError.details` 里。
 * `code` 是规范里的错误码，例如 `PROJECT_REVISION_CONFLICT`、`TIMELINE_OVERLAP`。
 */
export interface EngineErrorBody {
  code: string;
  message: string;
  entityIds: Id[];
  inputRevisions: VersionRef[];
  retryability: 'same-command' | 'after-refresh' | 'after-user-action' | 'never';
  details: unknown;
  recovery?: string;
  /** `message` 的消息引用（命令与协议规范 §11.1）：`message` 与 `recovery` 是英文缺省文字，界面用 `localizeText(message, messageRef)` 按当前语言显示。 */
  messageRef?: MessageRef;
  recoveryRef?: MessageRef;
}

export function isEngineErrorBody(value: unknown): value is EngineErrorBody {
  return typeof value === 'object' && value !== null && typeof (value as EngineErrorBody).code === 'string' && 'retryability' in value;
}

// ---- 主题 ----

/** 已打开视频的位置与身份。 */
export interface VideoRef {
  videoId: Id;
  name: string;
  /** 视频目录的绝对路径。 */
  path: string;
  /** 所在的来源：项目，或不属于项目的会话的工作目录。 */
  source: { projectId: Id | null; conversationId: Id | null };
  /** 相对来源目录的路径，用 `/` 分隔。 */
  relPath: string;
}

export interface VideoTopicSnapshot {
  video: VideoSnapshot;
  /** 快照所在的视频事件序号。 */
  eventSeq: Seq;
}

/**
 * `video:<id>` 主题的事件。`video.replaced` 在引擎进程重启、无法证明增量连续时整体替换；
 * `video.closed` 表示视频在 Runtime 里关闭了，界面要重新打开它。
 */
export type VideoTopicEvent =
  | { type: 'video.event'; event: VideoEvent }
  | { type: 'video.replaced'; snapshot: VideoTopicSnapshot }
  | { type: 'video.closed'; reason: string };

// ---- 共享的投影 reducer：Runtime 的镜像与界面用同一个 ----

function itemStart(item: SequenceItem, fps: Rate): number {
  if (item.type === 'audio') return (item.fromFrame * fps.den) / fps.num + mediaTimeToSeconds(item.subframeOffset);
  return (item.span.fromFrame * fps.den) / fps.num;
}

function sortItems(items: SequenceItem[], tracks: Track[], fps: Rate): SequenceItem[] {
  const order = new Map(tracks.map((t) => [t.id, t.order]));
  return [...items].sort(
    (a, b) =>
      (order.get(a.trackId) ?? 0) - (order.get(b.trackId) ?? 0) ||
      itemStart(a, fps) - itemStart(b, fps) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

function compareIds(a: Id, b: Id): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortTracks(tracks: Track[]): Track[] {
  return [...tracks].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * 把一条视频事件应用到快照上，返回新快照（不修改输入）。序号不大于快照的事件原样返回（重复投递）。
 */
export function applyVideoEvent(state: VideoTopicSnapshot, event: VideoEvent): VideoTopicSnapshot {
  if (BigInt(event.eventSeq) <= BigInt(state.eventSeq)) return state;
  const video: VideoSnapshot = {
    ...state.video,
    sequences: { ...state.video.sequences },
    assets: { ...state.video.assets },
    documents: { ...state.video.documents },
    checkpoints: { ...state.video.checkpoints },
    protections: { ...state.video.protections },
  };
  const touched = new Set<Id>();
  const sequenceOf = (id: Id | undefined): Sequence | undefined => {
    if (!id) return undefined;
    const seq = video.sequences[id];
    if (!seq) return undefined;
    if (!touched.has(id)) {
      touched.add(id);
      video.sequences[id] = {
        ...seq,
        tracks: [...seq.tracks],
        items: [...seq.items],
        transitions: [...seq.transitions],
        markers: [...seq.markers],
        ducking: [...seq.ducking],
      };
    }
    return video.sequences[id];
  };

  for (const removal of event.projection.removals) {
    switch (removal.kind) {
      case 'item': {
        const seq = sequenceOf(removal.sequenceId);
        if (seq) seq.items = seq.items.filter((i) => i.id !== removal.id);
        break;
      }
      case 'track': {
        const seq = sequenceOf(removal.sequenceId);
        if (seq) seq.tracks = seq.tracks.filter((t) => t.id !== removal.id);
        break;
      }
      case 'transition': {
        const seq = sequenceOf(removal.sequenceId);
        if (seq) seq.transitions = seq.transitions.filter((t) => t.id !== removal.id);
        break;
      }
      case 'marker': {
        const seq = sequenceOf(removal.sequenceId);
        if (seq) seq.markers = seq.markers.filter((m) => m.id !== removal.id);
        break;
      }
      case 'ducking': {
        const seq = sequenceOf(removal.sequenceId);
        if (seq) seq.ducking = seq.ducking.filter((r) => r.id !== removal.id);
        break;
      }
      case 'sequence':
        delete video.sequences[removal.id];
        break;
      case 'asset':
        delete video.assets[removal.id];
        break;
      case 'document':
        delete video.documents[removal.id];
        break;
      case 'checkpoint':
        delete video.checkpoints[removal.id];
        break;
      case 'protection':
        delete video.protections[removal.id];
        break;
      case 'video':
        break;
    }
  }

  for (const upsert of event.projection.upserts) {
    switch (upsert.kind) {
      case 'video': {
        const value = upsert.value as { name: string; rootSequenceId: Id; brief?: VideoBrief };
        video.name = value.name;
        video.rootSequenceId = value.rootSequenceId;
        // 速览没写过或清掉了时省略（视频格式规范 §3.1）：投影里也不能留着旧的。
        if (value.brief) video.brief = value.brief;
        else delete video.brief;
        break;
      }
      case 'sequence': {
        const header = upsert.value as Omit<Sequence, 'tracks' | 'items' | 'transitions' | 'markers' | 'ducking'>;
        const existing = sequenceOf(upsert.id);
        if (existing) {
          Object.assign(existing, header);
          // 没有模板层时省略：去掉之后的投影里也不能留着旧的。缺省名的引用同理（改名后省略）。
          if (!('template' in header)) delete existing.template;
          if (!('nameRef' in header)) delete existing.nameRef;
        } else {
          video.sequences[upsert.id] = {
            transitions: [],
            markers: [],
            ducking: [],
            tracks: [],
            items: [],
            ...header,
            id: upsert.id,
          };
          touched.add(upsert.id);
        }
        break;
      }
      case 'track': {
        const seq = sequenceOf(upsert.sequenceId);
        const track = upsert.value as Track;
        if (seq) seq.tracks = [...seq.tracks.filter((t) => t.id !== track.id), track];
        break;
      }
      case 'item': {
        const seq = sequenceOf(upsert.sequenceId);
        const item = upsert.value as SequenceItem;
        if (seq) seq.items = [...seq.items.filter((i) => i.id !== item.id), item];
        break;
      }
      case 'transition': {
        const seq = sequenceOf(upsert.sequenceId);
        const transition = upsert.value as Transition;
        if (seq) seq.transitions = [...seq.transitions.filter((t) => t.id !== transition.id), transition];
        break;
      }
      case 'marker': {
        const seq = sequenceOf(upsert.sequenceId);
        const marker = upsert.value as Marker;
        if (seq) seq.markers = [...seq.markers.filter((m) => m.id !== marker.id), marker];
        break;
      }
      case 'ducking': {
        const seq = sequenceOf(upsert.sequenceId);
        const rule = upsert.value as DuckingRule;
        if (seq) seq.ducking = [...seq.ducking.filter((r) => r.id !== rule.id), rule];
        break;
      }
      case 'asset':
        video.assets[upsert.id] = upsert.value as AssetRecord;
        break;
      case 'document':
        video.documents[upsert.id] = upsert.value as DocumentRecord;
        break;
      case 'checkpoint':
        video.checkpoints[upsert.id] = upsert.value as Checkpoint;
        break;
      case 'protection':
        video.protections[upsert.id] = upsert.value;
        break;
    }
  }

  for (const id of touched) {
    const seq = video.sequences[id];
    if (!seq) continue;
    seq.tracks = sortTracks(seq.tracks);
    seq.items = sortItems(seq.items, seq.tracks, seq.fps);
    seq.transitions = [...seq.transitions].sort((a, b) => compareIds(a.id, b.id));
    seq.markers = [...seq.markers].sort((a, b) => a.frame - b.frame || compareIds(a.id, b.id));
    seq.ducking = [...seq.ducking].sort((a, b) => compareIds(a.id, b.id));
  }
  video.revision = event.videoRevision;
  return { video, eventSeq: event.eventSeq };
}

// ---- 显示用的时间换算（只用于显示与命中测试；命令里用帧或十进制秒字符串）----

export function mediaTimeToSeconds(time: MediaTime): number {
  return Number(time.ticks) / time.timescale;
}

export function framesToSeconds(frames: number, fps: Rate): number {
  return (frames * fps.den) / fps.num;
}

export function secondsToFrames(seconds: number, fps: Rate): number {
  return (seconds * fps.num) / fps.den;
}

/** 实例在序列上的区间（秒）。 */
export function itemRangeSeconds(item: SequenceItem, fps: Rate): { start: number; end: number } {
  if (item.type === 'audio') {
    const start = itemStart(item, fps);
    return { start, end: start + mediaTimeToSeconds(item.playDuration) };
  }
  return { start: framesToSeconds(item.span.fromFrame, fps), end: framesToSeconds(item.span.fromFrame + item.span.durationFrames, fps) };
}

// i18n-ignore: 有 nameRef 之前新建的视频存的是这个缺省名（视频格式规范 §3.2），只用来认出它
const LEGACY_DEFAULT_SEQUENCE_NAME = '主序列';

/**
 * 序列给人看的名字（视频格式规范 §3.2）：引擎起的缺省名按读者的语言显示，用户起的名字原样。有 `nameRef` 之前新建的视频
 * 存的是中文缺省名「主序列」、没有引用，也当缺省名显示。
 */
export function sequenceDisplayName(sequence: Pick<Sequence, 'name' | 'nameRef'>): string {
  const ref = sequence.nameRef ?? (sequence.name === LEGACY_DEFAULT_SEQUENCE_NAME ? { key: 'engine.mainSequence' } : undefined);
  return localizeText(sequence.name, ref);
}

/** 序列长度（帧）：所有实例终点的最大值向上取整。 */
export function sequenceDurationFrames(sequence: Sequence): number {
  let max = 0;
  for (const item of sequence.items) {
    if (item.type === 'audio')
      max = Math.max(max, Math.ceil(secondsToFrames(itemRangeSeconds(item, sequence.fps).end, sequence.fps) - 1e-9));
    else max = Math.max(max, item.span.fromFrame + item.span.durationFrames);
  }
  return max;
}

/**
 * 视频的封面取的那一帧（产品设计 §4.2「封面取当前工作稿」）：根序列上最早出现、启用着、轨道可见、素材有画面的视频片段，
 * 在它开头对应的素材时间（秒）。会话头的视频卡与 Space 的缩略图（`space.thumbnail`）取的是同一帧。没有这样的片段时为 null。
 */
export function posterFrame(video: VideoSnapshot): { asset: VersionRef; at: number } | null {
  const sequence = video.sequences[video.rootSequenceId];
  if (!sequence) return null;
  const visible = new Set(sequence.tracks.filter((track) => track.visible).map((track) => track.id));
  let best: { from: number; asset: VersionRef; at: number } | null = null;
  for (const item of sequence.items) {
    if (item.type !== 'video' || !item.enabled || !visible.has(item.trackId)) continue;
    if (!video.assets[item.assetRef.id]?.revisions[item.assetRef.revision]?.video) continue;
    if (best && best.from <= item.span.fromFrame) continue;
    const at = item.timeMap.kind === 'hold' ? mediaTimeToSeconds(item.timeMap.sourceAt) : mediaTimeToSeconds(item.timeMap.sourceIn);
    best = { from: item.span.fromFrame, asset: item.assetRef, at };
  }
  return best ? { asset: best.asset, at: best.at } : null;
}

/**
 * 视频标注的上限（产品设计 §3.2.3「视频标注」；命令与协议规范 `conversations`）：与幻灯片、设计稿、设计系统标注同一组，
 * 每条消息至多 20 条，单条批注去掉首尾空白后至多 2000 字。
 */
export const VIDEO_ANNOTATION_LIMITS = { perMessage: 20, text: 2000 } as const;

/**
 * 视频标注的种类：框、箭头、文字、编号；标记工具（docs/design/lite-editor §4.1）另加画笔、直线、圆、元素与评论。
 * 时间线视图的标注条只列前四种。
 */
export const VIDEO_ANNOTATION_KINDS = ['box', 'arrow', 'text', 'pin', 'pen', 'line', 'ellipse', 'element', 'comment'] as const;
export type VideoAnnotationKind = (typeof VIDEO_ANNOTATION_KINDS)[number];
/** 一定要写批注的种类：文字与评论的内容就是批注；别的种类可以不写（标记工具画的标记不逐条要批注，要说的话在对话里）。 */
export const VIDEO_ANNOTATION_TEXT_KINDS = ['text', 'comment'] as const satisfies readonly VideoAnnotationKind[];
/** 标记的颜色与粗细（像素）：标记工具条的「颜色」「粗细」（lite-editor §4.1），随标注存成 `style`。 */
export const VIDEO_ANNOTATION_COLORS = ['red', 'blue', 'green', 'black', 'white'] as const;
export type VideoAnnotationColor = (typeof VIDEO_ANNOTATION_COLORS)[number];
export const VIDEO_ANNOTATION_WIDTHS = [2, 4, 8, 12] as const;
export type VideoAnnotationWidth = (typeof VIDEO_ANNOTATION_WIDTHS)[number];
/** 文字标记的字号（像素）与字体：标记工具副工具条的「字号」「字体」（lite-editor §4.1），只有 `text` 的 `style` 带。 */
export const VIDEO_ANNOTATION_TEXT_SIZES = [16, 20, 28, 36, 48] as const;
export type VideoAnnotationTextSize = (typeof VIDEO_ANNOTATION_TEXT_SIZES)[number];
export const VIDEO_ANNOTATION_FONTS = ['sans', 'serif', 'mono'] as const;
export type VideoAnnotationFont = (typeof VIDEO_ANNOTATION_FONTS)[number];
/** 文字标记的样子：粗体、斜体、下划线、字号与字体（lite-editor §4.1「文字」）；都可以不带，没带的按粗体、无衬线，没带字号时按 `width` 的旧对应（2→16、4→20、8→28、12→36）。 */
export interface VideoAnnotationTextStyle {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  size?: VideoAnnotationTextSize;
  font?: VideoAnnotationFont;
}
/** 画笔一道至多这么多个点。 */
export const VIDEO_ANNOTATION_MAX_POINTS = 2000;

/**
 * 标注点中的画面元素（lite-editor §4.1「元素是什么」）：字幕行、HTML 动画视频里的节点（选择器 `tag#id.class`、CSS 像素尺寸，
 * 可访问名、角色与能否键盘聚焦照 DevTools），或实时合成层与贴片。`detail` 是给模型看的一句英文（`caption s01:l3 "…"`、
 * `html button#play 32×32 name="播放" role=button`），客户端生成；没给时 Harness 按同一写法从这些字段推出
 * （`videoAnnotationElementDetail`）。给人看的说法由客户端按界面语言拼进 `label`，不在这里。
 */
export type VideoAnnotationElement =
  | { kind: 'caption'; id: string; text?: string; detail?: string }
  | { kind: 'html'; selector: string; w?: number; h?: number; name?: string; role?: string; focusable?: boolean; detail?: string }
  | { kind: 'element'; id: string; text?: string; detail?: string };

/**
 * 一条视频标注（产品设计 §3.2.3「视频标注」、§5.3「标注」）：用户在编辑器预览画面上框、画箭头、写文字或打编号，写的批注；
 * 标记工具（lite-editor §4）另能画笔、直线、圆，点中画面上的元素，或落一枚评论印章，并带颜色与粗细、落点。
 * 随 `conversations.send` / `steer` 挂在消息上，Runtime 发送时按视频拼成 `<baocut-video-annotations>` 段交给智能体；
 * 会话里的用户消息上另带一份。默认语义是「改源视频 `timeMs` 附近」，`region` 只用来定位，不裁剪、不作为生成的输入。
 */
export interface VideoAnnotation {
  /** 视频目录，与 `videos.open` 的 target 相同。 */
  video: FileTarget;
  /** 标注时视频的版本；落后于当前版本时不拒绝，智能体改之前按当前版本核对。 */
  revision: Revision;
  /** 标注时的播放头：时间线时间，非负整数毫秒。 */
  timeMs: number;
  kind: VideoAnnotationKind;
  /**
   * 相对那个版本的画布归一化（0–1，左上为原点）。`box`、`ellipse` 的 `w`、`h` 大于 0；`element` 是元素在画面里的框、`pen` 是点列的
   * 外接框，`w`、`h` 不小于 0；`arrow`、`line` 是起点，`text`、`pin`、`comment` 是那个点，`w`、`h` 为 0。
   */
  region: { x: number; y: number; w: number; h: number };
  /** 终点（归一化）：只有 `arrow` 与 `line` 有，也必须有。 */
  to?: { x: number; y: number };
  /** 画笔的归一化点列：只有 `pen` 有，也必须有，至少两个点。 */
  points?: { x: number; y: number }[];
  /** 标记的颜色与粗细：标记工具送来的标注带，画面上照它画；没有时按默认画。`text` 另可带文字的样子（`VideoAnnotationTextStyle`）。 */
  style?: { color: VideoAnnotationColor; width: VideoAnnotationWidth } & VideoAnnotationTextStyle;
  /** 点中的画面元素：`element` 必须有，`comment` 点在元素上时有，别的种类没有。 */
  element?: VideoAnnotationElement;
  /**
   * 随消息附上的那一帧截图：哪一帧（毫秒），评论另带印章落在哪（归一化），`attachment` 是这张图在同一条消息 `attachments` 里的
   * 附件 id（截不出图时没有）。标记工具画的标注都带：那一帧的画面加上这一帧的标记，同一帧的几条共一张图、给人看与给智能体时也算一条
   * （`groupVideoAnnotationsByFrame`）；`comment` 必须带、也必须有 `stamp`。
   */
  shot?: { timeMs: number; stamp?: { x: number; y: number }; attachment?: Id };
  /**
   * 标注时的落点（lite-editor §4.2）：播放头所在的那一段，`index` 是段序（从 0 起），`kind` 是段的种类（如 `scene`）。
   * 是标注时算出的快照，不随段的重算改变；只用来定位，不是「重做整段」。
   */
  segment?: { id: string; kind: string; index: number; title?: string };
  /** 落点里的当前句：`index` 是它在那一段里的句序（从 1 起）；没有当前句时省略。 */
  line?: { id: string; index: number; text: string };
  /** 给人看的位置（时码、种类与画面九宫位置，或点中的元素；有落点时另带段与句），客户端生成。 */
  label: string;
  /** 用户写的批注，去掉首尾空白。`text` 与 `comment` 必须写；别的种类可以是空串（lite-editor §4.3「画的标记不逐条要批注」）。 */
  text: string;
}

/**
 * 一条视频标注属于哪一帧（lite-editor §4.1「同一帧算一条」）：截图的那一帧，没有截图时是它的时刻。
 */
export function videoAnnotationFrameMs(annotation: Pick<VideoAnnotation, 'timeMs' | 'shot'>): number {
  return annotation.shot && Number.isFinite(annotation.shot.timeMs) ? annotation.shot.timeMs : annotation.timeMs;
}

/** 按「视频 + 帧」归成的一条：`n` 从 1 起，按各帧第一次出现的先后；`items` 是这一帧的几处标记，按画的先后。 */
export interface VideoAnnotationFrame<T> {
  key: string;
  timeMs: number;
  n: number;
  items: T[];
}

/**
 * 视频标注按「视频 + 帧」归条（lite-editor §4.1、协议规范 `conversations`）：消息与草稿里仍是一处标记一项，给人看的列表、条数、
 * 画面编号与给智能体的块都按这里归成的条走——同一帧本来就共一张截图。`videoOf` 给出标注属于哪部视频（草稿用 videoId，消息用视频路径）。
 */
export function groupVideoAnnotationsByFrame<T extends Pick<VideoAnnotation, 'timeMs' | 'shot'>>(
  annotations: readonly T[],
  videoOf: (annotation: T) => string,
): VideoAnnotationFrame<T>[] {
  const frames: VideoAnnotationFrame<T>[] = [];
  const byKey = new Map<string, VideoAnnotationFrame<T>>();
  for (const annotation of annotations) {
    const timeMs = videoAnnotationFrameMs(annotation);
    const key = `${videoOf(annotation)}@${timeMs}`;
    let frame = byKey.get(key);
    if (!frame) {
      frame = { key, timeMs, n: frames.length + 1, items: [] };
      byKey.set(key, frame);
      frames.push(frame);
    }
    frame.items.push(annotation);
  }
  return frames;
}

const trimElementText = (value: string, max: number) => {
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/**
 * 点中元素给模型看的那一句（英文；与原型 designs/baocut/app/model-markup.js 的 `elementDetail` 同一写法）：带了 `detail` 时用它，
 * 否则 `caption <id> "<text>"`、`element <id> "<text>"`、`html <selector> <w>×<h> name="…" role=…`。
 */
export function videoAnnotationElementDetail(element: VideoAnnotationElement): string {
  if (element.detail) return element.detail;
  if (element.kind === 'html') {
    const bits = [`html ${element.selector}`];
    if (element.w && element.h) bits.push(`${Math.round(element.w)}×${Math.round(element.h)}`);
    if (element.name) bits.push(`name="${trimElementText(element.name, 40)}"`);
    if (element.role) bits.push(`role=${element.role}`);
    return bits.join(' ');
  }
  return `${element.kind} ${element.id}${element.text ? ` "${trimElementText(element.text, 80)}"` : ''}`;
}
