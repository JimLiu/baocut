import { clauseEndChar, displayWidth, hanInteriorGaps, joinTokens, numberUnitAt, numberUnits, sentenceEnd } from '@baocut/caption-cues';

/**
 * 双语字幕文件的分条（视频格式规范 §5.3）：两种语言的字幕行各有各的断点，配成一条条上下对照、共用一组时间的字幕。
 *
 * 一条是一种语言里连着的几行加另一种语言里连着的几行。切点取两边都换行、时刻又接近的地方：两边的换行差得越多，这个切点越
 * 贵；少切一处、把两行并进一条也有代价，并完超过两行或 7 秒的代价更高；一条里只有一种语言跨了句，另一种语言的下一句就会
 * 落在上一句旁边，也算代价；一条里有两个人的话代价最高。取总代价最小的一组切点（动态规划）。没有字幕行的一边（转写）按词切，优先切在标点之后，不切在
 * 中文词或数字里面。
 */

/** 一边的文字：连着的一段，与其中每一行（或每个词）的起止时刻和位置。 */
export interface RowTrack {
  text: string;
  rows: TrackRow[];
}

export interface TrackRow {
  /** 秒，时间线时刻。 */
  start: number;
  end: number;
  /** 在 `text` 里的 [from, to)（UTF-16 下标）。 */
  from: number;
  to: number;
  /** 在它之后切开的代价（秒）：字幕行是 0，词按切在哪里给（`wordTrack`）。 */
  seam: number;
  /** 说话人；不知道时没有。只看同一边前后两行是不是同一个人：两边写的名字可以不同。 */
  speaker?: string | null;
}

export interface PairLimits {
  /** 一行的最大显示宽度与一种语言最多几行。 */
  maxWidth: number;
  maxLines: number;
  /** 一段文字折成几行：按宽度刚好放得下的，折行时断不断得开要真的折一次才知道。 */
  lineCount: (text: string) => number;
  /** 一条最长几秒。 */
  maxSeconds: number;
  /** 每边多并进一行的代价（秒）。按词切的一边是 0。 */
  mergeMain: number;
  mergeOther: number;
  /** 两种语言各放得进一行、又不长的，并成一条不算代价（同一句里）。 */
  joinShort: boolean;
}

/** 一条：`main`、`other` 各是 [起, 止) 行号。 */
export interface RowPair {
  main: [number, number];
  other: [number, number];
}

/** 切在没有标点处的代价；切在中文词或数字里面的代价（只在别无选择时）。 */
const PLAIN_SEAM = 0.25;
const HELD_SEAM = 10;
/** 超出行数、时长的代价：每多一行、每多一秒。 */
const OVERFLOW_COST = 3;
/** 一条里只有一种语言跨句的代价（比一种语言多出一行高）；切点上只有一种语言停在句末的代价（译文常把两句并成一句，只轻轻地推）。 */
const CROSSING_COST = 4;
const UNEVEN_COST = 0.6;
/** 一条里换了说话人的代价：宁可多出一行，也不把上一个人的半句放到下一个人的话旁边。 */
const SPEAKER_COST = 6;
/** 两边各一行、不到这么久的一条读得完，不用再拆。 */
const SHORT_SECONDS = 5;
/** 一个切点看另一边最近的几处；一条最多从另一边并几行（找不到时不限）。 */
const NEAREST = 6;
const MAX_ROWS = 8;

/** 词 → 一边的文字：词缝的代价看前一个词的结尾，中文词与数字里面不切。 */
export function wordTrack(words: ReadonlyArray<{ text: string; start: number; end: number; glue?: boolean; gap?: boolean; speaker?: string | null }>): RowTrack {
  const leading = words.some((word) => /^\s/.test(word.text));
  const { text, spans } = joinTokens(
    words.map((word) => word.text),
    leading,
    words.map((word) => word.glue === true),
    words.map((word) => word.gap === true),
  );
  const inside = hanInteriorGaps(words.map((word) => word.text));
  const numbers = numberUnits(text);
  const rows = words.map((word, i): TrackRow => {
    const [from, to] = spans[i]!;
    const token = word.text.trim();
    const held = inside[i] === true || numberUnitAt(numbers, to) >= 0 || words[i + 1]?.glue === true;
    const seam = held ? HELD_SEAM : sentenceEnd(token) || clauseEndChar(token) !== null ? 0 : PLAIN_SEAM;
    return { start: word.start, end: word.end, from, to, seam, ...(word.speaker ? { speaker: word.speaker } : {}) };
  });
  return { text, rows };
}

/** 两边换行的时刻差多少秒：两处停顿有重叠时是 0。 */
function seamDistance(a: TrackRow, aNext: TrackRow, b: TrackRow, bNext: TrackRow): number {
  const gap = (row: TrackRow, next: TrackRow): [number, number] => [Math.min(row.end, next.start), Math.max(row.end, next.start)];
  const [aFrom, aTo] = gap(a, aNext);
  const [bFrom, bTo] = gap(b, bNext);
  return Math.max(0, aFrom - bTo, bFrom - aTo);
}

/** 到每个 UTF-16 下标为止的显示宽度。 */
function prefixWidths(text: string): number[] {
  const out = [0];
  for (const char of text) {
    const width = out.at(-1)! + displayWidth(char);
    for (let i = 0; i < char.length; i++) out.push(width);
  }
  return out;
}

/** 一段文字里面（不算结尾）有几处句末。 */
function innerSentenceEnds(text: string): number {
  const tokens = text.trim().split(/\s+/);
  const spaced = tokens.slice(0, -1).filter(sentenceEnd).length;
  const unspaced = tokens.reduce((sum, token) => sum + (token.match(/[。！？][”’」』）》]*(?=[^。！？”’」』）》])/gu)?.length ?? 0), 0);
  return spaced + unspaced;
}

/** 每行是不是停在句末；`from` 到 `to` 行并成一条时，这条里面（不算结尾）有几处句末。 */
function sentenceEnds(track: RowTrack): { at: boolean[]; within: (from: number, to: number) => number } {
  const rows = track.rows.map((row) => track.text.slice(row.from, row.to));
  const at = rows.map((text) => sentenceEnd(text.trim().split(/\s+/).at(-1)!));
  const before = [0];
  rows.forEach((text, i) => before.push(before[i]! + innerSentenceEnds(text) + Number(at[i])));
  return { at, within: (from, to) => before[to]! - before[from]! - Number(at[to - 1]) };
}

/** `from` 到 `to` 行里有没有换说话人。 */
function speakerChanges(track: RowTrack): (from: number, to: number) => boolean {
  const before = [0];
  track.rows.forEach((row, i) => {
    const last = track.rows[i - 1]?.speaker;
    before.push(before[i]! + Number(Boolean(last && row.speaker && last !== row.speaker)));
  });
  return (from, to) => before[to]! > before[from + 1]!;
}

interface State {
  /** `main` 切在第几行之前。 */
  at: number;
  cost: number;
  previous: State | null;
  /** `other` 切在第几行之前。 */
  row: number;
}

/** 两边的行配成一条条；两边都至少有一行，给出的各条首尾相接、盖住两边的全部。 */
export function pairRows(main: RowTrack, other: RowTrack, limits: PairLimits): RowPair[] {
  const last = solve(main, other, limits, MAX_ROWS) ?? solve(main, other, limits, other.rows.length)!;
  const out: RowPair[] = [];
  for (let state: State = last; state.previous; state = state.previous) {
    out.unshift({ main: [state.previous.at, state.at], other: [state.previous.row, state.row] });
  }
  return out;
}

function solve(main: RowTrack, other: RowTrack, limits: PairLimits, maxRows: number): State | null {
  const n = main.rows.length;
  const m = other.rows.length;
  const mainWidths = prefixWidths(main.text);
  const otherWidths = prefixWidths(other.text);
  const widthOf = (widths: number[], rows: TrackRow[], from: number, to: number) => widths[rows[to - 1]!.to]! - widths[rows[from]!.from]!;
  // 超出几行：宽度离上限还差半行以上的一定放得下，超过上限的按宽度算，夹在中间的折一次（每段只折一次）。
  const extraLines = (track: RowTrack, widths: number[]) => {
    const seen = new Map<number, number>();
    return (from: number, to: number): number => {
      const width = widthOf(widths, track.rows, from, to);
      const over = Math.ceil(width / limits.maxWidth) - limits.maxLines;
      if (over > 0 || width <= (limits.maxLines - 0.5) * limits.maxWidth) return Math.max(0, over);
      const key = from * (track.rows.length + 1) + to;
      let extra = seen.get(key);
      if (extra === undefined) {
        extra = Math.max(0, limits.lineCount(track.text.slice(track.rows[from]!.from, track.rows[to - 1]!.to)) - limits.maxLines);
        seen.set(key, extra);
      }
      return extra;
    };
  };
  const mainExtra = extraLines(main, mainWidths);
  const otherExtra = extraLines(other, otherWidths);
  const mainEnds = sentenceEnds(main);
  const otherEnds = sentenceEnds(other);
  const mainChanges = speakerChanges(main);
  const otherChanges = speakerChanges(other);
  const groupCost = (a: number, b: number, c: number, d: number): number => {
    const width = widthOf(mainWidths, main.rows, a, b);
    const otherWidth = widthOf(otherWidths, other.rows, c, d);
    const seconds = Math.max(main.rows[b - 1]!.end, other.rows[d - 1]!.end) - Math.min(main.rows[a]!.start, other.rows[c]!.start);
    const speakers = mainChanges(a, b) || otherChanges(c, d) ? SPEAKER_COST : 0;
    if (limits.joinShort && width <= limits.maxWidth && otherWidth <= limits.maxWidth && seconds <= SHORT_SECONDS) return speakers;
    return (
      speakers +
      (b - a - 1) * limits.mergeMain +
      (d - c - 1) * limits.mergeOther +
      OVERFLOW_COST * (mainExtra(a, b) + otherExtra(c, d) + Math.max(0, seconds - limits.maxSeconds)) +
      (mainEnds.within(a, b) > 0 !== otherEnds.within(c, d) > 0 ? CROSSING_COST : 0)
    );
  };
  const states: State[][] = [[{ at: 0, cost: 0, previous: null, row: 0 }]];
  let nearest = 0;
  for (let row = 1; row <= m; row++) {
    const cuts: Array<{ at: number; cost: number }> = [];
    if (row === m) cuts.push({ at: n, cost: 0 });
    else {
      const seam = (at: number) => seamDistance(main.rows[at - 1]!, main.rows[at]!, other.rows[row - 1]!, other.rows[row]!);
      // 另一边的换行一路往后，最近的切点也只往后走。
      while (nearest + 1 < n - 1 && main.rows[nearest]!.end < other.rows[row]!.start) nearest++;
      for (let at = Math.max(1, nearest + 1 - NEAREST); at <= Math.min(n - 1, nearest + 1 + NEAREST); at++) {
        cuts.push({ at, cost: seam(at) + main.rows[at - 1]!.seam + other.rows[row - 1]!.seam + (mainEnds.at[at - 1] !== otherEnds.at[row - 1] ? UNEVEN_COST : 0) });
      }
    }
    states.push(
      cuts.flatMap(({ at, cost }): State[] => {
        let best: State | null = null;
        for (let from = row - 1; from >= Math.max(0, row - maxRows); from--) {
          for (const previous of states[from]!) {
            if (previous.at >= at) continue;
            const total = previous.cost + cost + groupCost(previous.at, at, from, row);
            if (!best || total < best.cost) best = { at, cost: total, previous, row };
          }
        }
        return best ? [best] : [];
      }),
    );
  }
  return states[m]![0] ?? null;
}
