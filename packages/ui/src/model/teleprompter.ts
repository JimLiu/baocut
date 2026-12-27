import type { Point } from './recording-area.ts';

/*
 * 提词器的纯规则（屏幕录制设计 §11「提词器」）：本机记住的文稿与设置、自动滚动的帧计算、当前行渐变带、拖角缩放。
 * 不碰 DOM；textarea 只把 scrollTop、字号、行高等数值交给这里。滚动算法参照 OpenScreen 的 notesTeleprompter.ts
 * （MIT，见 THIRD_PARTY_NOTICES.md）：播放时自己记小数位置，避免整数像素取整在最低速时卡住；手动滚动偏移超过 1px 就交回 DOM；
 * 稿子不足一屏不算到底。速度范围 10–100、步进 10，字号 14–48、步进 2；窗口缺省 400 × 540，拖角在 360 × 400 到 640 × 720 之间。
 */

export const TELEPROMPTER = {
  minSpeed: 10,
  maxSpeed: 100,
  speedStep: 10,
  minFont: 14,
  maxFont: 48,
  fontStep: 2,
  speed: 20,
  font: 24,
  w: 400,
  h: 540,
  minW: 360,
  maxW: 640,
  minH: 400,
  maxH: 720,
  margin: 100,
  maxFrameMs: 100,
  tolerance: 1,
  /** 窗口外留给阴影的透明边；画面（文稿窗）本身是 400 × 540 那块。 */
  pad: { side: 16, top: 16 },
} as const;

export interface TeleprompterPrefs {
  text: string;
  speed: number;
  fontSize: number;
  mirrored: boolean;
  w: number;
  h: number;
  /** 文稿窗左上角在屏幕上的全局坐标；没拖过时 null（主进程放到右侧距边 100、竖直居中）。 */
  pos: Point | null;
}

export type TeleprompterCorner = 'nw' | 'ne' | 'sw' | 'se';

export const DEFAULT_TELEPROMPTER: TeleprompterPrefs = {
  text: '',
  speed: TELEPROMPTER.speed,
  fontSize: TELEPROMPTER.font,
  mirrored: false,
  w: TELEPROMPTER.w,
  h: TELEPROMPTER.h,
  pos: null,
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const sizeOr = (v: unknown, fallback: number, lo: number, hi: number) => (isNum(v) ? clampN(Math.round(v), lo, hi) : fallback);

export function clampTeleprompterSpeed(v: unknown): number {
  return isNum(v) ? clampN(Math.round(v), TELEPROMPTER.minSpeed, TELEPROMPTER.maxSpeed) : TELEPROMPTER.speed;
}

export function clampTeleprompterFontSize(v: unknown): number {
  return isNum(v) ? clampN(Math.round(v), TELEPROMPTER.minFont, TELEPROMPTER.maxFont) : TELEPROMPTER.font;
}

/** 读写本机存储时把值收成合法形状：不认识的字段丢掉，超出范围的值夹回范围。 */
export function normalizeTeleprompter(raw: unknown): TeleprompterPrefs {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof TeleprompterPrefs, unknown>>;
  const p = (v.pos && typeof v.pos === 'object' ? v.pos : null) as Partial<Record<keyof Point, unknown>> | null;
  const pos = p && isNum(p.x) && isNum(p.y) ? { x: Math.round(p.x), y: Math.round(p.y) } : null;
  return {
    text: typeof v.text === 'string' ? v.text : DEFAULT_TELEPROMPTER.text,
    speed: clampTeleprompterSpeed(v.speed),
    fontSize: clampTeleprompterFontSize(v.fontSize),
    mirrored: typeof v.mirrored === 'boolean' ? v.mirrored : DEFAULT_TELEPROMPTER.mirrored,
    w: sizeOr(v.w, TELEPROMPTER.w, TELEPROMPTER.minW, TELEPROMPTER.maxW),
    h: sizeOr(v.h, TELEPROMPTER.h, TELEPROMPTER.minH, TELEPROMPTER.maxH),
    pos,
  };
}

/* ---------- 自动滚动（与 OpenScreen notesTeleprompter.ts 同算法） ---------- */

/** 一帧的间隔：首帧、时间倒退与异常值都算 0；单帧最多按 100ms 算，掉帧时不会突然跳很远。 */
export function getFrame(previousTimestamp: number | null, currentTimestamp: number): { elapsedMs: number; nextTimestamp: number | null } {
  if (!isNum(currentTimestamp)) return { elapsedMs: 0, nextTimestamp: null };
  if (previousTimestamp === null || !isNum(previousTimestamp) || currentTimestamp <= previousTimestamp) {
    return { elapsedMs: 0, nextTimestamp: currentTimestamp };
  }
  return { elapsedMs: Math.min(currentTimestamp - previousTimestamp, TELEPROMPTER.maxFrameMs), nextTimestamp: currentTimestamp };
}

/** 下一帧的滚动位置：按速度（px/s）与帧间隔推进，不越过最大滚动距离。 */
export function nextScrollTop(currentScrollTop: number, speed: number, elapsedMs: number, max: number): number {
  const safeCurrent = isNum(currentScrollTop) ? Math.max(0, currentScrollTop) : 0;
  const safeMaximum = isNum(max) ? Math.max(0, max) : 0;
  const safeElapsed = isNum(elapsedMs) ? Math.max(0, elapsedMs) : 0;
  const distance = (clampTeleprompterSpeed(speed) * safeElapsed) / 1000;
  return Math.min(safeMaximum, safeCurrent + distance);
}

/**
 * 播放位置自己记小数；DOM 的 scrollTop 与它相差超过 1px 时说明用户手动滚了，交回 DOM。
 * 这样最慢速下每帧只前进约 0.17px 也不会被整数像素的取整吃掉。
 */
export function resolvePosition(trackedPosition: number, actualScrollTop: number): number {
  if (!isNum(actualScrollTop)) return isNum(trackedPosition) ? Math.max(0, trackedPosition) : 0;
  if (!isNum(trackedPosition)) return Math.max(0, actualScrollTop);
  const drift = Math.abs(actualScrollTop - trackedPosition);
  return Math.max(0, drift > TELEPROMPTER.tolerance ? actualScrollTop : trackedPosition);
}

export function maxScrollTop(scrollHeight: number, clientHeight: number): number {
  return Math.max(0, (isNum(scrollHeight) ? scrollHeight : 0) - (isNum(clientHeight) ? clientHeight : 0));
}

/** 到底了：稿子不足一屏（max <= 0）不算到底，播放状态保持，只等稿子变长。 */
export function isAtEnd(scrollTop: number, max: number): boolean {
  if (!isNum(max) || max <= 0) return false;
  return (isNum(scrollTop) ? Math.max(0, scrollTop) : 0) >= max - TELEPROMPTER.tolerance;
}

/**
 * 开播时要不要从头：稿子末尾（连同 textarea 的底部内边距）已经可见。
 * textarea 里光标停在末尾时，浏览器只滚到末行，底部 padding 还差一点没露出来，所以不能只看 isAtEnd。
 */
export function isAtBottom(scrollTop: number, scrollHeight: number, clientHeight: number, paddingBottom: number): boolean {
  const max = maxScrollTop(scrollHeight, clientHeight);
  if (!isNum(max) || max <= 0) return false;
  if (isAtEnd(scrollTop, max)) return true;
  const gap = Math.max(0, scrollHeight - ((isNum(scrollTop) ? scrollTop : 0) + (isNum(clientHeight) ? clientHeight : 0)));
  return gap <= (isNum(paddingBottom) ? Math.max(0, paddingBottom) : 0) + 8;
}

/* ---------- 当前行高亮渐变带 ---------- */

const FOCUS_SPREAD = 1; // 阅读线上下各一行为淡入淡出范围

/**
 * 当前行高亮带：以文稿区顶部往下半行为阅读线，带覆盖阅读线上下各一行，再由 CSS 纵向渐变把边缘淡出。
 * 滚动时文稿层连续移动，每一行经过阅读线会平滑变深、离开时平滑变浅，不在换行边界瞬间跳变。
 */
export function focusBand(paddingTop: number, lineHeight: number): { center: number; top: number; height: number } {
  const p = isNum(paddingTop) ? Math.max(0, paddingTop) : 0;
  if (!isNum(lineHeight) || lineHeight <= 0) return { center: p, top: p, height: 0 };
  const center = p + lineHeight * 0.5;
  return { center, top: center - lineHeight * FOCUS_SPREAD, height: lineHeight * FOCUS_SPREAD * 2 };
}

/* ---------- 拖角缩放 ---------- */

/**
 * 拖四角缩放：corner 是 nw / ne / sw / se，dx / dy 是自按下起的位移。
 * 尺寸先夹在 360 × 400 到 640 × 720 之间；拖左上两角时右下角不动。屏幕边界由主进程再夹一次。
 */
export function resizeTeleprompter(
  start: { x: number; y: number; w: number; h: number },
  corner: TeleprompterCorner,
  dx: number,
  dy: number,
): { x: number; y: number; w: number; h: number } {
  let w = start.w;
  let h = start.h;
  if (corner.includes('e')) w = clampN(start.w + dx, TELEPROMPTER.minW, TELEPROMPTER.maxW);
  if (corner.includes('w')) w = clampN(start.w - dx, TELEPROMPTER.minW, TELEPROMPTER.maxW);
  if (corner.includes('s')) h = clampN(start.h + dy, TELEPROMPTER.minH, TELEPROMPTER.maxH);
  if (corner.includes('n')) h = clampN(start.h - dy, TELEPROMPTER.minH, TELEPROMPTER.maxH);
  let x = start.x;
  let y = start.y;
  if (corner.includes('w')) x = start.x + start.w - w;
  if (corner.includes('n')) y = start.y + start.h - h;
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}
