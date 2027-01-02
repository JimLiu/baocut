import { EXPORT_MAX_CUE_SECONDS } from '@baocut/protocol';
import { HANGUL, WIDE, clauseEndChar, displayWidth, hanInteriorGaps, joinTokens, joinWords, numberUnits, pairedSpans, sentenceEnd } from './cue-text.ts';
import { CUE_PARAMS, sentenceBreak, type CueParams, type SpeechWord } from './speech-words.ts';

/** 切条：把素材时钟上的词贪心切成一条条字幕，再处理太短的条。来源与规则见包的 `index.ts`。 */

export interface DerivedCue {
  /** `q-` + 首词 ID（cue.rs）。 */
  id: string;
  start: number;
  end: number;
  text: string;
  /** 首词的说话人 ID。 */
  speaker?: string;
  /** 这一条的词（按开始时刻；接在词前面的零时长词 `lead` 排在那个词前面），写成字幕句子的 `words`。 */
  wordIds: string[];
}

/** 远端 cuesOf 的 tooLong：再收 `next`，从 `first` 起的一条就超过 7 秒。 */
const tooLong = (first: SpeechWord, next: SpeechWord) => next.end - first.start > EXPORT_MAX_CUE_SECONDS;

/** 几个词按切条的拼法拼起来的文字（认「贴前」与原来就有的空格）。 */
function groupText(words: readonly SpeechWord[], leading: boolean): string {
  return joinWords(
    words.map((word) => word.text),
    leading,
    words.map((word) => word.glue === true),
    words.map((word) => word.gap === true),
  );
}

/** 拼起来的显示宽度。 */
function groupWidth(words: readonly SpeechWord[], leading: boolean): number {
  return displayWidth(groupText(words, leading));
}

/**
 * 每个词之后的缝在不在一段不切开的文字里面：一对成对符号，或一个数字单元（`numberUnits`，如「3 个」「2 到 3 万」）。在时是这一段
 * 开头所在的词（几段套着时取最靠前的），不在时 -1。只在同一句里找（`sentenceBreak` 隔开）；整段拼起来宽过 `maxChars` 的放不进
 * 一行，不守。
 */
function spanGuards(words: readonly SpeechWord[], leading: boolean, maxChars: number): number[] {
  const out = words.map(() => -1);
  const guard = (first: number, last: number) => {
    if (first === last || groupWidth(words.slice(first, last + 1), leading) > maxChars) return;
    for (let at = first; at < last; at++) if (out[at]! < 0 || first < out[at]!) out[at] = first;
  };
  let from = 0;
  for (let end = 0; end < words.length; end++) {
    if (end + 1 < words.length && !sentenceBreak(words[end]!, words[end + 1]!)) continue;
    const chars: string[] = [];
    const owner: number[] = [];
    for (let at = from; at <= end; at++) {
      for (const char of words[at]!.text.trim()) {
        chars.push(char);
        owner.push(at);
      }
    }
    for (const [open, close] of pairedSpans(chars)) {
      guard(owner[open]!, owner[close]!);
    }
    const sentence = words.slice(from, end + 1);
    const { text, spans } = joinTokens(
      sentence.map((word) => word.text),
      leading,
      sentence.map((word) => word.glue === true),
      sentence.map((word) => word.gap === true),
    );
    for (const [start, stop] of numberUnits(text)) {
      const inUnit = spans.flatMap(([a, b], i) => (a < stop && start < b ? [from + i] : []));
      if (inUnit.length > 1) guard(inUnit[0]!, inUnit.at(-1)!);
    }
    from = end + 1;
  }
  return out;
}

/** 写空格的文字的字母或数字：汉字、假名与泰、老挝、缅甸、高棉、藏文以外（atomize.rs `spaced_script_letter`，谚文算）。 */
const UNSPACED_SCRIPT = /[\u{0e00}-\u{0eff}\u{0f00}-\u{0fff}\u{1000}-\u{109f}\u{1780}-\u{17ff}]/u;
const spacedLetter = (char: string) => /[\p{L}\p{N}]/u.test(char) && (!WIDE.test(char) || HANGUL.test(char)) && !UNSPACED_SCRIPT.test(char);

/** 同一个词被转写切开的几段：后一个贴前，缝两侧都是写空格的文字的字母或数字（atomize.rs `glued_word_interior`）。 */
function gluedWordInterior(word: SpeechWord, next: SpeechWord): boolean {
  if (next.glue !== true) return false;
  const last = [...word.text.trim()].at(-1);
  const first = [...next.text.trim()][0];
  return last !== undefined && first !== undefined && spacedLetter(last) && spacedLetter(first);
}

/**
 * cue.rs 的 `auto_break` 阶梯：句末 > 从句标点（破折号门槛更低）> 长停顿 > 溢出（同一个词的几段之间不因停顿、溢出断；
 * 下一个词收在标点上、或这道缝在一个中文词里（`insideWord`）且不超余量时延长收入，所以「程序」不会切成「程｜序」）。
 */
function autoBreak(word: SpeechWord, next: SpeechWord, lineWidth: number, projected: number, params: CueParams, insideWord: boolean): boolean {
  const token = word.text.trim();
  if (sentenceEnd(token)) return true;
  const punct = clauseEndChar(token);
  if (punct !== null && lineWidth >= (punct === '—' || punct === '–' ? params.minDashChars : params.minClauseChars)) return true;
  // 同一个词被切开的几段（`Tra` + `nsformer`）：停顿、溢出都不在词内断。
  if (gluedWordInterior(word, next)) return false;
  if (next.start - word.end >= params.pauseSec && lineWidth >= params.minPauseChars) return true;
  if (projected > params.maxChars) {
    const nextToken = next.text.trim();
    const imminent = clauseEndChar(nextToken) !== null || sentenceEnd(nextToken);
    return !((imminent || insideWord) && projected <= params.maxChars + params.overflowSlack);
  }
  return false;
}

/**
 * 按素材时钟上的词切字幕条，词按开始时刻排：cue.rs `derive_cues` 的贪心扫描（`cueGroups`），再处理太短的条：并进同一句里
 * 相邻的一条，并不进去时从那一条挪几个词过来（`mergeShortCues`；cue.rs 没有这一步，Rust 那边最短时长由 `layout.rs` 的排版管）。
 * `leading` 按整个词表判断一次，与远端一致。
 */
export function deriveCues(source: readonly SpeechWord[], params: CueParams = CUE_PARAMS): DerivedCue[] {
  const words = [...source].sort((a, b) => a.start - b.start);
  const leading = words.some((word) => /^\s/.test(word.text));
  const inside = hanInteriorGaps(words.map((word) => word.text));
  const guards = spanGuards(words, leading, params.maxChars);
  // 后面不能切的词：切点会落在中文词里、成对符号里、数字单元里或同一个西文词被切开的几段之间。
  const held = new Set(words.filter((word, i) => inside[i] || guards[i]! >= 0 || (i + 1 < words.length && gluedWordInterior(word, words[i + 1]!))));
  return mergeShortCues(cueGroups(words, params, leading, inside, guards), params, leading, held).map((group) => {
    const first = group[0]!;
    return {
      id: `q-${first.id}`,
      start: first.start,
      end: Math.max(...group.map((word) => word.end)),
      text: groupText(group, leading),
      ...(first.speaker !== undefined ? { speaker: first.speaker } : {}),
      wordIds: group.flatMap((word) => (word.lead !== undefined ? [word.lead, word.id] : [word.id])),
    };
  });
}

/**
 * 贪心扫描：句子的边界与超过 7 秒一定断，其余按 `autoBreak` 的阶梯。词缝落在一对放得进一行的成对符号或一个数字单元里（`spanGuards`）
 * 时不断；再收下一个词就宽过 `maxChars` 时，把从这一段开头所在的词起的这一段整个挪进下一条（这一段从这一条中间开始时）。
 */
function cueGroups(
  words: readonly SpeechWord[],
  params: CueParams,
  leading: boolean,
  inside: readonly boolean[],
  guards: readonly number[],
): SpeechWord[][] {
  const groups: SpeechWord[][] = [];
  let from = 0;
  for (let i = 0; i + 1 < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1]!;
    const guard = guards[i]!;
    if (sentenceBreak(word, next) || tooLong(words[from]!, next)) {
      // 超过 7 秒、又正在一段不切开的文字里：这一段整个挪进下一条。句子的边界不会落在这样的一段里。
      const cut = guard > from ? guard : i + 1;
      groups.push(words.slice(from, cut));
      from = cut;
      continue;
    }
    const current = words.slice(from, i + 1);
    const lineWidth = groupWidth(current, leading);
    const projected = groupWidth([...current, next], leading);
    if (guard >= 0 && (projected <= params.maxChars || guard > from)) {
      if (projected > params.maxChars) {
        groups.push(words.slice(from, guard));
        from = guard;
      }
      continue;
    }
    if (autoBreak(word, next, lineWidth, projected, params, inside[i]!)) {
      groups.push(current);
      from = i + 1;
    }
  }
  if (from < words.length) groups.push(words.slice(from));
  return groups;
}

/** 一条字幕跨过的缝有多强：句末 2、从句标点 1、没有标点 0（看这一条最后一个词）。 */
function seamStrength(group: readonly SpeechWord[]): number {
  const token = group.at(-1)!.text.trim();
  if (sentenceEnd(token)) return 2;
  return clauseEndChar(token) !== null ? 1 : 0;
}

/**
 * 显示短于 `minCueDisplaySec` 的条并进同一句里相邻的一条：两条的词标着同一句（`sentenceId`）、同一个说话人，后一条不是段首，
 * 并完不超过 7 秒、宽不超过 `maxChars + overflowSlack`。两边都能并时依次取：并完放得进 `maxChars` 的、跨过的缝弱的
 * （`seamStrength`）、并完窄的、前一条。两边都并不进去时，从同句相邻的一条挪几个词过来，挪到两条都不短于最短时长、都不超过
 * 上面两个上限；新切点不落在 `held` 的词后面（中文词里、成对符号里、数字单元里、西文词的几段之间），依次取：切在标点处的、两条都放得进
 * `maxChars` 的、两条宽度接近的、前一条。也挪不成时留着。句子的时间范围不变；没存句子的转写不动。
 */
function mergeShortCues(groups: readonly SpeechWord[][], params: CueParams, leading: boolean, held: ReadonlySet<SpeechWord>): SpeechWord[][] {
  const out = [...groups];
  const seconds = (group: readonly SpeechWord[]) => Math.max(...group.map((word) => word.end)) - group[0]!.start;
  const short = (group: readonly SpeechWord[]) => seconds(group) < params.minCueDisplaySec - 1e-9;
  const fits = (group: readonly SpeechWord[]) =>
    seconds(group) <= EXPORT_MAX_CUE_SECONDS && groupWidth(group, leading) <= params.maxChars + params.overflowSlack;
  const sameSentence = (a: readonly SpeechWord[], b: readonly SpeechWord[]) => {
    const last = a.at(-1)!;
    const first = b[0]!;
    return (
      last.sentenceId !== undefined &&
      last.sentenceId === first.sentenceId &&
      (last.speaker ?? null) === (first.speaker ?? null) &&
      !first.paragraphStart
    );
  };
  let i = 0;
  while (i < out.length) {
    if (!short(out[i]!)) {
      i++;
      continue;
    }
    // 和前一条（at = i - 1）或后一条（at = i）：动的是 out[at] 与 out[at + 1]，换成 parts。排序键的头一位让并先于挪。
    const options: Array<{ at: number; parts: SpeechWord[][]; rank: number[] }> = [];
    for (const at of [i - 1, i]) {
      const a = out[at];
      const b = out[at + 1];
      if (!a || !b || !sameSentence(a, b)) continue;
      const side = at === i - 1 ? 0 : 1;
      const merged = [...a, ...b];
      if (fits(merged)) {
        const width = groupWidth(merged, leading);
        options.push({ at, parts: [merged], rank: [0, width > params.maxChars ? 1 : 0, seamStrength(a), width, side] });
        continue;
      }
      for (let k = 1; k < merged.length; k++) {
        const parts = [merged.slice(0, k), merged.slice(k)];
        if (held.has(merged[k - 1]!) || parts.some((part) => short(part) || !fits(part))) continue;
        const [left, right] = parts.map((part) => groupWidth(part, leading)) as [number, number];
        options.push({ at, parts, rank: [1, -seamStrength(parts[0]!), Math.max(left, right) > params.maxChars ? 1 : 0, Math.abs(left - right), side] });
      }
    }
    const best = options.reduce<(typeof options)[number] | null>((kept, option) => (kept && !lessRank(option.rank, kept.rank) ? kept : option), null);
    if (!best) {
      i++;
      continue;
    }
    out.splice(best.at, 2, ...best.parts);
    i = best.at;
  }
  return out;
}

/** 按字典序比两组排序键：前一组更靠前时 true。 */
function lessRank(a: readonly number[], b: readonly number[]): boolean {
  const n = a.findIndex((value, at) => value !== b[at]);
  return n >= 0 && a[n]! < b[n]!;
}
