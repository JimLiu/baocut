import {
  CLAUSE_END,
  CLOSERS,
  NO_SPACE_BEFORE,
  SENTENCE_END,
  TERMINAL,
  WIDE,
  clauseEndChar,
  displayWidth,
  hanInteriorGaps,
  joinWords,
  numberUnitAt,
  numberUnits,
  pairInteriorGaps,
  sentenceEnd,
} from './cue-text.ts';

/** 读转写（`baocut.speech/1`）的词，交给切条；没有词时间的整段在这里拆开。 */

export type Json = Record<string, unknown>;

/** cue.rs 的规范缺省参数（§18.5），宽度按显示宽度数。 */
export const CUE_PARAMS = {
  maxChars: 42,
  pauseSec: 0.6,
  /** 从句标点（逗号类）断行的最短行宽。 */
  minClauseChars: 12,
  minPauseChars: 20,
  /** 破折号断行的最短行宽，比逗号档低。 */
  minDashChars: 6,
  overflowSlack: 8,
  /** 最短显示时长（秒，LayoutProfile 的 `minDuration`、seam.rs 的 `MIN_CUE_DISPLAY_SEC`）：更短的条并进同一句里相邻的一条（`mergeShortCues`）。 */
  minCueDisplaySec: 1,
} as const;

export type CueParams = { [K in keyof typeof CUE_PARAMS]: number };

/** 远端导出的分句停顿（秒）：没存句子的转写，词间停顿超过它就分句。 */
const PAUSE_SECONDS = 1;

/** 转写里的一个词（素材时钟，秒）。 */
export interface SpeechWord {
  id: string;
  start: number;
  end: number;
  /** 原样保留（不 trim）：有的识别器用前导空格表示词间空白。 */
  text: string;
  /** 保留文稿里的无空格词缝。 */
  glue?: true;
  /** 原来的文字在它前面有空格（译文切出来的块）：拼回去时照样加，不按文字种类猜。 */
  gap?: true;
  /** 说话人 ID。 */
  speaker?: string;
  sentenceId?: string;
  /** 这一句标了段首、且这是句子的第一个成员。 */
  paragraphStart: boolean;
  /**
   * 文字前面接上了零时长的词（`readSpeechWords`）时，其中第一个的 ID：字幕句子的 `words` 从它起，渲染与强调才取得到
   * 这几个词。
   */
  lead?: string;
}

export interface SpeechWords {
  words: SpeechWord[];
  /** 说话人 ID → 显示名。 */
  speakers: Map<string, string>;
}

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
export const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
export const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/**
 * 读 `baocut.speech/1` 的词（照 text_plan.rs 的 `speech_entries`）：跳过隐藏的、空白的与时长不为正的词；
 * 句子认 `wordIds` 与 `first` / `last` 两种写法；`sentences` 为 null 时没有句子。不是转写正文时返回 null。
 * 没有词时间的整段按 `splitUntimed` 拆开。
 */
export function readSpeechWords(body: unknown, params: CueParams = CUE_PARAMS): SpeechWords | null {
  if (!isObject(body) || body.schema !== 'baocut.speech/1' || !Array.isArray(body.words)) return null;
  const scale = finite(body.timescale) || 1_000_000;
  const raw = body.words.filter(isObject);
  const index = new Map<string, number>();
  raw.forEach((word, i) => {
    const id = text(word.id);
    if (id !== undefined) index.set(id, i);
  });
  const sentenceOf: Array<{ id: string; paragraph: boolean } | undefined> = [];
  for (const sentence of Array.isArray(body.sentences) ? body.sentences.filter(isObject) : []) {
    const id = text(sentence.id);
    if (id === undefined) continue;
    const paragraph = sentence.paragraphStart === true;
    let members: number[] = [];
    if (Array.isArray(sentence.wordIds)) {
      members = sentence.wordIds.flatMap((wordId) => {
        const at = typeof wordId === 'string' ? index.get(wordId) : undefined;
        return at === undefined ? [] : [at];
      });
    } else {
      const first = index.get(text(sentence.first) ?? '');
      const last = index.get(text(sentence.last) ?? '');
      if (first !== undefined && last !== undefined && first <= last) members = Array.from({ length: last - first + 1 }, (_, n) => first + n);
    }
    members.forEach((at, n) => (sentenceOf[at] = { id, paragraph: paragraph && n === 0 }));
  }
  const words: SpeechWord[] = [];
  const leading = raw.some((word) => /^\s/.test(text(word.text) ?? ''));
  // 零时长的词接不到前一个词上时，文字先记着（连同它的 ID 与段首），接到下一个词的前面。
  // 写成断言：只在回调里赋值，TS 不会因为初值 null 把回调之后的 `carried` 收窄成 null。
  let carried = null as { text: string; id: string; paragraph: boolean } | null;
  raw.forEach((word, i) => {
    if (word.hidden === true) return;
    const value = text(word.text) ?? '';
    if (!value.trim()) return;
    const start = finite(word.start);
    let end = finite(word.end);
    if (start === null || end === null) return;
    const speaker = text(word.speaker);
    const sentence = sentenceOf[i];
    const id = text(word.id) ?? '';
    if (end <= start) {
      // 零时长的词（转写给的词时间塌成一点）不丢：后面有空隙就占一小段，没有就把文字并进相邻的词：同一句里接前一个词；
      // 前面没有词、或隔着句子的边界（句末标点、换句、换说话人、段首）时接下一个词，句末照样断得开（`video.` + `A`）。
      end = slotAfter(raw, i, start, scale);
      if (end === null) {
        const previous = words.at(-1);
        const here: SpeechWord = {
          id,
          start: start / scale,
          end: start / scale,
          text: value,
          ...(speaker !== undefined ? { speaker } : {}),
          ...(sentence ? { sentenceId: sentence.id } : {}),
          paragraphStart: sentence?.paragraph ?? false,
        };
        if (previous && !carried && !sentenceBreak(previous, here)) previous.text = joinWords([previous.text, value], leading, [false, word.glue === true]);
        else if (carried) carried.text = joinWords([carried.text, value], leading, [false, word.glue === true]);
        else carried = { text: value, id, paragraph: here.paragraphStart };
        return;
      }
    }
    const untimed = word.timingQuality === 'missing' || /\S\s+\S/.test(value.trim());
    const pieces = untimed ? splitUntimed(value, start / scale, end / scale, params.maxChars) : [{ text: value, start: start / scale, end: end / scale }];
    const lead = carried;
    pieces.forEach((piece, n) =>
      words.push({
        id: n === 0 ? id : `${id}~${n + 1}`,
        start: piece.start,
        end: piece.end,
        text: n === 0 && lead ? joinWords([lead.text, piece.text], leading, [false, word.glue === true]) : piece.text,
        ...(speaker !== undefined ? { speaker } : {}),
        ...(n === 0 && word.glue === true ? { glue: true as const } : {}),
        ...(sentence ? { sentenceId: sentence.id } : {}),
        paragraphStart: n === 0 && ((sentence?.paragraph ?? false) || (lead?.paragraph ?? false)),
        ...(n === 0 && lead ? { lead: lead.id } : {}),
      }),
    );
    carried = null;
  });
  if (carried && words.length) words[words.length - 1]!.text = joinWords([words[words.length - 1]!.text, carried.text], leading);
  const speakers = new Map<string, string>();
  for (const speaker of Array.isArray(body.speakers) ? body.speakers.filter(isObject) : []) {
    const id = text(speaker.id);
    if (id !== undefined) speakers.set(id, text(speaker.name)?.trim() || id);
  }
  return { words, speakers };
}

/** 零时长的词占的名义时长（秒）：对齐器的一个时间格。 */
const NOMINAL_WORD_SECONDS = 0.08;

/**
 * 零时长的词在后面的空隙里占一小段（刻度）：到下一个有时间的词（隐藏的也算，它的时间还在）的起点为止、至多一个名义时长；
 * 后面没有词时直接补一个名义时长；下一个词就从这里开始（没有空隙）时返回 null。
 */
function slotAfter(raw: readonly Json[], index: number, start: number, scale: number): number | null {
  for (let n = index + 1; n < raw.length; n++) {
    const next = finite(raw[n]!.start);
    if (next === null) continue;
    return next > start ? Math.min(next, start + NOMINAL_WORD_SECONDS * scale) : null;
  }
  return start + NOMINAL_WORD_SECONDS * scale;
}

const BREAK_AFTER = new Set([...TERMINAL, ...CLAUSE_END]);

/** `splitUntimed` 拆出的一块；`gap` 是原来的文字在它前面有空格。 */
export interface UntimedPiece {
  text: string;
  start: number;
  end: number;
  gap?: true;
}

/**
 * 没有词时间的一段拆成几块：在空白处与句末、从句标点（连同跟着的右引号、括号）之后断开，宽过 `maxChars` 的再按宽度切；
 * 时间按各块的显示宽度在 [start, end] 里线性分。拆不开时原样一块。放得进一行的成对符号（书名号、引号、括号）里面不在
 * 标点处断，按宽度切时整段挪动；空白处照样断，成对符号里的西文词缝与空格隔开的数字单元（`3 个`）由 `deriveCues` 守。
 */
export function splitUntimed(value: string, start: number, end: number, maxChars: number): UntimedPiece[] {
  const chunks: Array<{ text: string; gap: boolean }> = [];
  let current = '';
  let blank = false;
  const push = () => {
    if (current.trim()) {
      chunks.push({ text: current.trim(), gap: blank });
      blank = false;
    }
    current = '';
  };
  const chars = [...value];
  const paired = pairInteriorGaps(chars, maxChars);
  chars.forEach((char, i) => {
    if (/\s/.test(char)) {
      push();
      blank = true;
      return;
    }
    current += char;
    // 标点后面紧跟着字的（中日文不用空格）：挨着全角字时才断，`2.14`、`3:30`、`1,000` 不断。
    const next = chars[i + 1];
    if (next === undefined || /\s/.test(next) || CLOSERS.has(next) || paired[i]) return;
    if (!BREAK_AFTER.has(char) && !CLOSERS.has(char)) return;
    if ((WIDE.test(char) || WIDE.test(next)) && sentenceOrClause(current)) push();
  });
  push();
  const pieces = chunks.flatMap((chunk) => chopWide(chunk.text, maxChars).map((text, n) => ({ text, gap: n === 0 && chunk.gap })));
  if (pieces.length <= 1) return [{ text: value, start, end }];
  const widths = pieces.map((piece) => Math.max(1, displayWidth(piece.text)));
  const total = widths.reduce((sum, width) => sum + width, 0);
  let at = 0;
  return pieces.map((piece, n) => {
    const from = start + ((end - start) * at) / total;
    at += widths[n]!;
    return {
      text: piece.text,
      start: from,
      end: n === pieces.length - 1 ? end : start + ((end - start) * at) / total,
      ...(n > 0 && piece.gap ? { gap: true as const } : {}),
    };
  });
}

/** 这一块收在句末或从句标点上（`Dr.`、`2.14` 这类不算）。 */
function sentenceOrClause(chunk: string): boolean {
  return sentenceEnd(chunk) || clauseEndChar(chunk) !== null;
}

/**
 * 宽过 `maxChars` 的一块按显示宽度切成差不多一样宽的几段。只在全角字之间、或全角字与西文之间切：一串连着的西文
 * （字母、数字与夹在里面的符号，如 `Transformer`、`GPT-4o`）、一个中文词（`hanInteriorGaps`，如「程序」）与一个数字单元
 * （`numberUnits`，如「3个」「2到3万」）各是一个单元，整个留在前一段或挪进下一段，取离这一段目标宽度近的一边；行首不放不能起行的标点。放得进一行的成对符号
 * （`《大卫·科波菲尔》`）连同里面的字也是一个单元。只有一个单元自己就宽过 `maxChars` 时才在它中间切。
 */
function chopWide(chunk: string, maxChars: number): string[] {
  const width = displayWidth(chunk);
  if (width <= maxChars) return [chunk];
  const chars = [...chunk];
  const paired = pairInteriorGaps(chars, maxChars);
  const units: string[] = [];
  chars.forEach((char, i) => {
    const last = units.at(-1);
    if (last !== undefined && (paired[i - 1] || NO_SPACE_BEFORE.test(char) || (!WIDE.test(char) && !WIDE.test([...last].at(-1)!)))) {
      units[units.length - 1] = last + char;
    } else units.push(char);
  });
  // 一个中文词里的几个字、一个数字单元里的几段各并成一个单元，和西文串一样整个挪进下一段。
  const inside = hanInteriorGaps(units);
  const numbers = numberUnits(chunk).filter(([from, to]) => displayWidth(chunk.slice(from, to)) <= maxChars);
  let end = 0;
  const held = units.map((unit, i) => {
    end += unit.length;
    return inside[i] || numberUnitAt(numbers, end) >= 0;
  });
  for (let i = units.length - 2; i >= 0; i--) {
    if (held[i]) units.splice(i, 2, units[i]! + units[i + 1]!);
  }
  const parts = Math.ceil(width / maxChars);
  const target = width / parts;
  const out: string[] = [];
  let current = '';
  let currentWidth = 0;
  let used = 0;
  const place = (piece: string, w: number) => {
    // 越过这一段的目标宽度时，切在这个单元前后离目标近的一边（一样近切前面）；切在后面时下一个单元进来时再切。
    const goal = target * (out.length + 1);
    const over = used + w > goal + 1e-9 && out.length < parts - 1 && goal - used <= used + w - goal;
    if (current && (currentWidth + w > maxChars || over)) {
      out.push(current);
      current = '';
      currentWidth = 0;
    }
    current += piece;
    currentWidth += w;
    used += w;
  };
  for (const unit of units) {
    const w = displayWidth(unit);
    if (w <= maxChars) place(unit, w);
    else for (const char of unit) place(char, displayWidth(char));
  }
  if (current) out.push(current);
  return out;
}

/** 远端导出在这两个词之间一定分句（`segmentsOf`），cue.rs 在说话人切换时一定断：句子的边界。 */
export function sentenceBreak(last: SpeechWord, next: SpeechWord): boolean {
  if (next.paragraphStart) return true;
  if ((last.speaker ?? null) !== (next.speaker ?? null)) return true;
  const known = last.sentenceId !== undefined || next.sentenceId !== undefined;
  return known ? last.sentenceId !== next.sentenceId : next.start - last.end > PAUSE_SECONDS || SENTENCE_END.test(last.text.trim());
}
