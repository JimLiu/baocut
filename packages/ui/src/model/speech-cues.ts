import { SPEECH_CAPTION_EXTENSION, type SpeechWord } from '@baocut/caption-cues';
import {
  itemRangeSeconds,
  mediaTimeToSeconds,
  type EditOperation,
  type Id,
  type Sequence,
  type SequenceItem,
} from '@baocut/protocol';
import { trackFree } from './editor-ops.ts';

/**
 * 转写的词投到序列上，以及把切好的字幕条写进视频的事务。切条本身在 `@baocut/caption-cues`（流程、智能体与编辑器共用）。
 *
 * 词从素材时钟投到序列时钟的规则（`projectSpeech`，文稿定位与「在不在时间线上」用）照抄
 * `crates/render-graph/src/text_plan.rs` 的 `asset-items` 投影：
 * 引用这个素材的实例按起点排，各自只占别人没占的区间，按 `itemStart + (src − sourceIn) / rate` 映射并裁在区间里；
 * 定格与速度不为正的实例跳过。
 *
 * 写出的字幕文档在素材时钟上（`clock: 'source-asset'`），字幕实例的 `scopeItemIds` 是时间线上取用这个素材的实例：
 * 之后移动、裁切、拆分或删除媒体片段，字幕跟着走（引擎拆分时把右半边加进作用实例，删除时拿掉）。
 */

type Json = Record<string, unknown>;

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

// ---- 投到序列上 ----

/** 投到序列上的一个词（秒）。同一个词经两个实例出现两次时 `key` 不同。 */
export interface PlacedWord extends SpeechWord {
  key: string;
  scopeItemId: Id;
}

/** 实例取用的素材：视频与音频的素材，合成的预渲染替身（没有时是代码包）。与 text_plan.rs 的 `source_asset` 相同。 */
function sourceAsset(item: SequenceItem): Id | undefined {
  if (item.type === 'video' || item.type === 'audio') return item.assetRef.id;
  if (item.type === 'composition') return (item.prerender ?? (item.source.kind === 'bundle' ? item.source.assetRef : undefined))?.id;
  return undefined;
}

function linearMap(item: SequenceItem): { sourceIn: number; rate: number } | null {
  if (item.type !== 'video' && item.type !== 'audio' && item.type !== 'composition') return null;
  if (item.timeMap.kind !== 'linear') return null;
  const rate = item.timeMap.rate.num / item.timeMap.rate.den;
  if (!(rate > 0)) return null;
  return { sourceIn: mediaTimeToSeconds(item.timeMap.sourceIn), rate };
}

/** `interval` 扣掉 `taken` 里的区间之后剩下的部分（按先后）。逐对扣，只在端点有 NaN 时用（见 `TakenIntervals`）。 */
function subtractPairwise(interval: [number, number], taken: ReadonlyArray<[number, number]>): Array<[number, number]> {
  let parts = [interval];
  for (const [a, b] of taken) {
    const next: Array<[number, number]> = [];
    for (const [x, y] of parts) {
      if (b <= x || a >= y) {
        next.push([x, y]);
        continue;
      }
      if (a > x) next.push([x, a]);
      if (b < y) next.push([b, y]);
    }
    parts = next;
  }
  return parts;
}

/**
 * 前面的实例已经占去的区间。上千个实例时逐对扣是平方级（进转写页签的一半时间），这里记成按起点排好、互不相接（前一段的终点
 * 严格小于后一段的起点）的并集，扣与并都二分。扣出的段与逐对扣相同：都是 `[start, end]` 去掉这些开区间之后长度不为零的段、
 * 按先后，端点取自同样的数（比较都用严格的 `<` `>`，相等的数留先放进来的，±0 也一样）。
 * 端点有 NaN 时（`itemRangeSeconds` 由 ticks 字符串与帧率相除得来，坏数据会得出 NaN，`end <= start` 挡不住）比较总是假、
 * 并集不成立：从那以后改回逐对扣，所以 `raw` 留着全部区间。导出只为测试拿它与逐对扣对照（候选不按起点排时也一样）。
 */
export class TakenIntervals {
  readonly #merged: Array<[number, number]> = [];
  readonly #raw: Array<[number, number]> = [];
  #poisoned = false;

  subtract(start: number, end: number): Array<[number, number]> {
    if (this.#poisoned || Number.isNaN(start) || Number.isNaN(end)) return subtractPairwise([start, end], this.#raw);
    const merged = this.#merged;
    const parts: Array<[number, number]> = [];
    let cur = start;
    for (let i = partition(merged, ([, b]) => b <= start); i < merged.length && merged[i]![0] < end; i++) {
      const [a, b] = merged[i]!;
      if (a > cur) parts.push([cur, a]);
      if (b > cur) cur = b;
    }
    if (cur < end) parts.push([cur, end]);
    return parts;
  }

  add(start: number, end: number): void {
    this.#raw.push([start, end]);
    if (this.#poisoned) return;
    if (Number.isNaN(start) || Number.isNaN(end)) {
      this.#poisoned = true;
      return;
    }
    const merged = this.#merged;
    // 与它重叠或相接的是 [first, last)。
    const first = partition(merged, ([, b]) => b < start);
    const last = partition(merged, ([a]) => a <= end);
    let lo = start;
    let hi = end;
    if (first < last) {
      const [a] = merged[first]!;
      const [, b] = merged[last - 1]!;
      if (last - first === 1 && a <= start && b >= end) return;
      if (a <= lo) lo = a;
      if (b >= hi) hi = b;
    }
    merged.splice(first, last - first, [lo, hi]);
  }
}

/**
 * 词按开始时刻排好的下标与最长的词长：上千个实例 × 几万个词逐对投影要几百毫秒（进译文、文稿时），每个实例只取开始时刻
 * 可能落进它窗口的词（见 `wordsAround`）。时刻不是数的词（NaN）比较总是假，原来逐对时也逐个照试，这里同样每个实例都试。
 */
interface WordOrder {
  order: number[];
  longest: number;
  loose: number[];
}

function orderWords(words: readonly SpeechWord[]): WordOrder {
  const order: number[] = [];
  const loose: number[] = [];
  let longest = 0;
  words.forEach((word, index) => {
    if (Number.isNaN(word.start) || Number.isNaN(word.end)) {
      loose.push(index);
      return;
    }
    order.push(index);
    const length = word.end - word.start;
    if (!(length <= longest)) longest = length;
  });
  order.sort((x, y) => words[x]!.start - words[y]!.start);
  return { order, longest, loose };
}

/** 源时钟上 `[lo, hi)` 附近的词（下标按原来的先后）：只是候选，放宽一点免得舍入漏掉，投影与裁切仍逐个精确判。 */
function wordsAround({ order, longest, loose }: WordOrder, words: readonly SpeechWord[], lo: number, hi: number): number[] {
  const slack = 1e-6 * (1 + Math.abs(lo) + Math.abs(hi));
  const first = partition(order, (index) => words[index]!.start < lo - longest - slack);
  const last = partition(order, (index) => words[index]!.start <= hi + slack);
  const found = order.slice(first, Math.max(first, last));
  if (loose.length) found.push(...loose);
  return found.sort((x, y) => x - y);
}

/** 第一个让 `before` 为假的位置（`before` 在数组上先真后假）。 */
function partition<T>(list: readonly T[], before: (entry: T) => boolean): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (before(list[middle]!)) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** 时间线上能投影这个素材的实例（停用的也算，与导出相同）。 */
export function projectableItems(sequence: Sequence, assetId: Id): SequenceItem[] {
  return sequence.items.filter((item) => sourceAsset(item) === assetId && linearMap(item) !== null);
}

/**
 * 把素材时钟上的词投到序列上（text_plan.rs 的 `asset-items`）。范围外的词丢掉；跨剪辑点的词裁在区间里；
 * 结果按开始时刻、再按 `key` 排好。
 */
export function projectSpeech(sequence: Sequence, assetId: Id, words: readonly SpeechWord[]): PlacedWord[] {
  const fps = sequence.fps;
  const candidates = sequence.items
    .filter((item) => sourceAsset(item) === assetId)
    .map((item) => ({ item, bounds: itemRangeSeconds(item, fps) }))
    .sort((a, b) => a.bounds.start - b.bounds.start || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  const taken = new TakenIntervals();
  const placed: PlacedWord[] = [];
  const ordered = orderWords(words);
  for (const { item, bounds } of candidates) {
    const map = linearMap(item);
    if (!map) continue;
    if (bounds.end <= bounds.start) continue;
    const windows = taken.subtract(bounds.start, bounds.end);
    taken.add(bounds.start, bounds.end);
    if (windows.length === 0) continue;
    const toSequence = (source: number) => bounds.start + (source - map.sourceIn) / map.rate;
    const toSource = (time: number) => map.sourceIn + (time - bounds.start) * map.rate;
    const lo = toSource(Math.min(...windows.map((w) => w[0])));
    const hi = toSource(Math.max(...windows.map((w) => w[1])));
    for (const index of wordsAround(ordered, words, lo, hi)) {
      const word = words[index]!;
      const a = toSequence(word.start);
      const b = toSequence(word.end);
      let piece = 0;
      for (const [from, to] of windows) {
        const start = Math.max(a, from);
        const end = Math.min(b, to);
        if (end <= start) continue;
        piece++;
        const base = `${item.id}:${word.id}`;
        placed.push({ ...word, key: piece === 1 ? base : `${base}#${piece}`, scopeItemId: item.id, start, end });
      }
    }
  }
  return placed.sort((x, y) => x.start - y.start || (x.key < y.key ? -1 : x.key > y.key ? 1 : 0));
}

// ---- 写进视频的事务 ----

/**
 * 素材时钟上的字幕实例放在哪：作用实例是时间线上取用这个素材的实例（按起点排），区间盖住它们。时间线上没有这样的实例时
 * （调用方先查过，不该发生）不写作用实例，区间盖住第一条到最后一条。
 */
export function captionPlacement(
  sequence: Sequence,
  assetId: Id,
  body: Json,
): { span: { fromFrame: number; durationFrames: number }; scopeItemIds: Id[] } {
  const cues = Array.isArray(body.cues) ? (body.cues as Array<{ start: number; end: number }>) : [];
  const scale = finite(body.timescale) || 1000;
  const perSecond = sequence.fps.num / sequence.fps.den;
  const scope = projectableItems(sequence, assetId)
    .map((item) => {
      const range = itemRangeSeconds(item, sequence.fps);
      return { item, frames: { start: Math.floor(range.start * perSecond + 1e-6), end: Math.ceil(range.end * perSecond - 1e-6) } };
    })
    .sort((a, b) => a.frames.start - b.frames.start || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0));
  if (scope.length) {
    const fromFrame = Math.min(...scope.map((s) => s.frames.start));
    return {
      span: { fromFrame, durationFrames: Math.max(1, Math.max(...scope.map((s) => s.frames.end)) - fromFrame) },
      scopeItemIds: scope.map((s) => s.item.id),
    };
  }
  const first = Math.min(...cues.map((cue) => cue.start)) / scale;
  const last = Math.max(...cues.map((cue) => cue.end)) / scale;
  const fromFrame = cues.length ? Math.max(0, Math.floor(first * perSecond + 1e-6)) : 0;
  const endFrame = cues.length ? Math.ceil(last * perSecond - 1e-6) : 1;
  return { span: { fromFrame, durationFrames: Math.max(1, endFrame - fromFrame) }, scopeItemIds: [] };
}

const DOCUMENT_REF = 'speech-caption';
const NEW_TRACK = 'new-subtitle-track';

export interface SpeechCaptionSource {
  /** 文档与字幕实例的名字。 */
  name: string;
  language?: string;
  speechDocumentId: Id;
  speechRevision: string;
  assetId: Id;
  /** 新建字幕轨时的名字。 */
  trackName: string;
  /** 和配对的译文共用的样式（`sharedCaptionStyle`）：给了就叠成双语；不给时由调用方补一份新样式。 */
  style?: { styleDocumentId: Id } | { styleDocumentRef: string } | null;
}

/**
 * 生成字幕的事务：写字幕文档（素材时钟，记下素材与来自哪份转写的哪个版本），放一个字幕实例：作用实例与区间见
 * `captionPlacement`。轨道的挑法与 `importCaptionOperations` 相同：字幕轨里有空着、没锁的就放进去，没有就新建一条。
 */
export function speechCaptionOperations(sequence: Sequence, body: Json, source: SpeechCaptionSource): EditOperation[] {
  const cues = Array.isArray(body.cues) ? body.cues : [];
  const { span, scopeItemIds } = captionPlacement(sequence, source.assetId, body);
  const free = sequence.tracks
    .filter((track) => track.kind === 'subtitle' && !track.locked)
    .sort((a, b) => a.order - b.order)
    .find((track) => trackFree(sequence, track.id, span.fromFrame, span.fromFrame + span.durationFrames));
  const operations: EditOperation[] = [];
  if (!free) operations.push({ type: 'addTrack', sequenceId: sequence.id, kind: 'subtitle', ref: NEW_TRACK, name: source.trackName });
  operations.push({
    type: 'putDocument',
    ref: DOCUMENT_REF,
    kind: 'caption',
    name: source.name,
    ...(source.language ? { language: source.language } : {}),
    sourceAsset: { assetId: source.assetId },
    sourceDocument: { documentId: source.speechDocumentId },
    body,
    summary: { cueCount: cues.length },
    extensions: {
      [SPEECH_CAPTION_EXTENSION]: {
        speechDocumentId: source.speechDocumentId,
        speechRevision: source.speechRevision,
        assetId: source.assetId,
      },
    },
  });
  operations.push({
    type: 'insertItems',
    sequenceId: sequence.id,
    items: [
      {
        type: 'caption',
        name: source.name,
        span,
        documentRef: DOCUMENT_REF,
        ...(scopeItemIds.length ? { scopeItemIds } : {}),
        ...(free ? { trackId: free.id } : { trackRef: NEW_TRACK }),
        ...(source.style ?? {}),
      },
    ],
  });
  return operations;
}
