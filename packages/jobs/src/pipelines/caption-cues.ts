import { EditorWasmError, EditorWasmUnavailable, blockTimedChunks, translationTiming, type BlockPieceTiming } from '@baocut/editor-wasm';
import { EXPORT_MAX_CUE_SECONDS, type Id } from '@baocut/protocol';

/**
 * 转写（`baocut.speech/1`）→ 字幕条（`baocut.caption/1` 的正文）：在素材时钟上把词表贪心切成一条条字幕；译文的字幕条由
 * Speech Worker 切好，这里只写成字幕文档（`workerCaptionBody`）。固定流程建立字幕层（`caption-layer.ts`）用。
 *
 * 来源（modified）：照搬编辑器的 `packages/ui/src/model/speech-cues.ts`（`readSpeechWords`、`splitUntimed`、`deriveCues`、
 * `speechCaptionBody`），切法、取整与字幕条 ID 都相同，所以流程建的字幕层与编辑器里「生成字幕」建的是同一种东西。
 * 译文字幕条的 ID 与编辑器的「放上画面」相同（`q-<单元 ID>`，同一单元的后几条跟 `~n`），之后在编辑器里改一句译文时找得到它的几条。
 * 切条的贪心阶梯本身移植自旧版 `bcut-flow-core` 的 `cue.rs` / `atomize.rs`（规范 §18.5），细节见 UI 那份的说明。
 *
 * 智能体自己写的译文（没有 Worker 的字幕条）按句级对齐切条：`translationCues`，照搬编辑器的 `translation-cues.ts`。
 *
 * 架构偏差：这套规则本该只有一份（在 `crates/speech-doc`，与导出共用）。编辑器那份在 UI 的模型层，jobs 不能依赖 UI
 * （UI 也不能依赖只在 Node 里跑的 jobs），眼下各留一份；改切法时两处一起改（架构设计 §14「转录工具的字幕层」）。
 * 中文词边界（`hanInteriorGaps`）交给运行环境的 `Intl.Segmenter`，crate 用 ICU4X：数据都是 ICU 的中日文词典，但
 * Runtime 的 Node 与编辑器所在的浏览器带的 ICU 版本可能不同，词典没收或新收的词偶尔会让两边的切点差一个词。
 * 字幕文件导出（runtime-core 的 `text-export.ts`）折行与拆条也用这里的 `hanInteriorGaps`。
 */

type Json = Record<string, unknown>;

export const CAPTION_SCHEMA = 'baocut.caption/1';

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

// ---- 字符规则 ----

const SENTENCE_END = /[.!?\u{3002}\u{ff01}\u{ff1f}\u{2026}]["'\u{201d}\u{2019}\u{ff09})\]]*$/u;
const NO_SPACE_BEFORE =
  /^[,.!?;:%)\]}'\u{2019}\u{201d}\u{2026}\u{ff0c}\u{3002}\u{ff01}\u{ff1f}\u{ff1b}\u{ff1a}\u{3001}\u{ff09}\u{300d}\u{300f}\u{3011}\u{300b}]/u;
const WIDE =
  /[\u{1100}-\u{115f}\u{2e80}-\u{303e}\u{3041}-\u{33ff}\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{a000}-\u{a4cf}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe4f}\u{ff00}-\u{ff60}\u{ffe0}-\u{ffe6}\u{20000}-\u{3fffd}]/u;
/** 谚文：显示上是全角，但韩文词之间用空格隔开。 */
const HANGUL = /[\u{1100}-\u{11ff}\u{3130}-\u{318f}\u{a960}-\u{a97f}\u{ac00}-\u{d7a3}\u{d7b0}-\u{d7ff}]/u;

/** 显示宽度：全角字算 2。 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 2 : 1;
  return width;
}

/** 两个词之间要不要空格：西文与韩文的词之间要；挨着汉字、假名、全角符号的不要。 */
const spaced = (char: string) => !WIDE.test(char) || HANGUL.test(char);

/** 词拼成文字：词自带前导空格的原样接；否则西文、韩文词之间加空格，汉字、假名与标点前不加。 */
function joinCueWords(tokens: readonly string[], leadingSpaces: boolean, glues: readonly boolean[] = []): string {
  if (leadingSpaces) return tokens.join('').replace(/\s+/g, ' ').trim();
  let out = '';
  for (const [index, raw] of tokens.entries()) {
    const token = raw.trim();
    if (!token) continue;
    if (!out) {
      out = token;
      continue;
    }
    const prev = [...out].at(-1)!;
    const next = [...token][0]!;
    const space = !glues[index] && spaced(prev) && spaced(next) && !NO_SPACE_BEFORE.test(token);
    out += space ? ` ${token}` : token;
  }
  return out;
}

// ---- 中文词边界 ----

/** 汉字（与 `crates/speech-doc` 的 `word_breaks::is_han` 同一组区段）。 */
const HAN = /[\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{f900}-\u{faff}\u{20000}-\u{2fa1f}\u{30000}-\u{3134f}]/u;
let wordSegmenter: Intl.Segmenter | null | undefined;

/**
 * 一串词里每个词之后的缝是不是落在一个中文词里（「程｜序」是，「序｜崩」不是）：去掉首尾空白直接拼起来，交
 * `Intl.Segmenter` 分词，只看两侧都是汉字的缝。分词用 ICU 的中日文词典，与 `crates/speech-doc` 的
 * `han_word_interior_gaps`（ICU4X）同一份数据；运行环境没有 `Intl.Segmenter` 时一律当词边界（退回按宽度切）。
 */
export function hanInteriorGaps(texts: readonly string[]): boolean[] {
  const out = texts.map(() => false);
  if (wordSegmenter === undefined)
    wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('und', { granularity: 'word' }) : null;
  if (!wordSegmenter) return out;
  let joined = '';
  const ends = texts.map((value) => (joined += value.trim()).length);
  if (!HAN.test(joined)) return out;
  const boundaries = new Set<number>();
  for (const { index } of wordSegmenter.segment(joined)) boundaries.add(index);
  ends.forEach((end, i) => {
    if (i + 1 >= texts.length || end === 0 || end >= joined.length || boundaries.has(end)) return;
    const before = String.fromCodePoint(joined.codePointAt(/[\udc00-\udfff]/.test(joined[end - 1]!) ? end - 2 : end - 1)!);
    const after = String.fromCodePoint(joined.codePointAt(end)!);
    out[i] = HAN.test(before) && HAN.test(after);
  });
  return out;
}

// ---- 标点 ----

// i18n-ignore-start: 断句用的中英文标点集合
const CLOSERS = new Set(['”', '"', '’', "'", '」', '』', '）', ')', ']', '》']);
const TERMINAL = new Set(['。', '．', '.', '？', '?', '！', '!', '…']);
const CLAUSE_END = new Set([',', ';', ':', '—', '–', '，', '；', '：', '、']);
// i18n-ignore-end
/** 小写词干缩写表：`Dr.` 的句点不是句末。 */
// prettier-ignore
const SENTENCE_ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'sr', 'jr', 'rev', 'hon', 'fr', 'gen', 'gov', 'sen',
  'rep', 'col', 'lt', 'sgt', 'capt', 'vs', 'etc', 'inc', 'ltd', 'corp', 'dept', 'vol', 'fig',
]);

/** 句末（atomize.rs `sentence_end`）：至多跳过一个右引号或括号后是终止标点；`.` 的词干是缩写时不算，词干里另有 `.` 时看 [`dottedStemEnds`]。 */
function sentenceEnd(token: string): boolean {
  const chars = [...token];
  let index = chars.length;
  if (index > 0 && CLOSERS.has(chars[index - 1]!)) index--;
  if (index === 0) return false;
  const last = chars[index - 1]!;
  if (!TERMINAL.has(last)) return false;
  if (last === '.') {
    const stem = chars.slice(0, index - 1).join('');
    if (stem.includes('.')) return dottedStemEnds(stem);
    const bare = stem.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').toLowerCase();
    if (SENTENCE_ABBREV.has(bare)) return false;
  }
  return true;
}

/**
 * 词干里有 `.` 时，它后面的 `.` 是不是句末（atomize.rs `dotted_stem_ends`）：去掉两端的符号（`$3.50`、`(v5.2`）后按
 * `.` 分段，每段都是字母或数字、最后一段是数字或至少两个字符才算（`5.2.`、`claude.ai.`、`CLAUDE.md.`）。`U.S`、`e.g`、
 * `a.m` 最后一段只有一个字母，是缩写；`so..`（省略号）以点收尾，都不算。
 */
function dottedStemEnds(stem: string): boolean {
  if (stem.endsWith('.')) return false;
  const core = stem.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  const pieces = core.split('.');
  if (pieces.length < 2 || pieces.some((piece) => !/^[\p{L}\p{N}]+$/u.test(piece))) return false;
  const last = pieces[pieces.length - 1]!;
  return /^[0-9]+$/.test(last) || [...last].length >= 2;
}

/** 从句标点：至多跳过一个右引号或括号后的尾标点；不是时返回 null。 */
function clauseEndChar(token: string): string | null {
  const chars = [...token];
  let index = chars.length;
  if (index > 0 && CLOSERS.has(chars[index - 1]!)) index--;
  if (index === 0) return null;
  const last = chars[index - 1]!;
  return CLAUSE_END.has(last) ? last : null;
}

// ---- 成对符号 ----

// i18n-ignore-start: 成对符号（开 → 闭）
/**
 * 开、闭字形分得开的成对符号（与 `crates/speech-doc` 的 `seam.rs` `DELIM_PAIRS` 同表），另加直双引号：它开闭同形，按出现
 * 次序两两配。直单引号不认，它兼作撇号（`it's`），配对必然误判；右弯单引号前面没有配得上的左弯单引号时也是撇号（`Woolf’s`）。
 */
const PAIRS = new Map([
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['《', '》'],
  ['〈', '〉'],
  ['（', '）'],
  ['【', '】'],
  ['〔', '〕'],
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['"', '"'],
]);
// i18n-ignore-end

/** 一串字里配得上的成对符号：每项是开、闭两个符号在 `chars` 里的位置。开了没闭的不算，套在里面没闭的随外层闭掉。 */
function pairedSpans(chars: readonly string[]): Array<[number, number]> {
  const open: Array<{ close: string; at: number }> = [];
  const spans: Array<[number, number]> = [];
  chars.forEach((char, at) => {
    const match = open.findLastIndex((entry) => entry.close === char);
    if (match >= 0) {
      spans.push([open[match]!.at, at]);
      open.length = match;
      return;
    }
    const close = PAIRS.get(char);
    if (close !== undefined) open.push({ close, at });
  });
  return spans;
}

/** 每个字之后的缝是不是在一对放得进一行（整段不宽过 `maxChars`）的成对符号里面：开符号之后、闭符号之前。 */
function pairInteriorGaps(chars: readonly string[], maxChars: number): boolean[] {
  const out = chars.map(() => false);
  for (const [open, close] of pairedSpans(chars)) {
    if (displayWidth(chars.slice(open, close + 1).join('')) > maxChars) continue;
    for (let at = open; at < close; at++) out[at] = true;
  }
  return out;
}

// ---- 读转写 ----

/** 转写里的一个词（素材时钟，秒）。 */
export interface CueWord {
  id: string;
  start: number;
  end: number;
  /** 原样保留（不 trim）：有的识别器用前导空格表示词间空白。 */
  text: string;
  /** 保留文稿里的无空格词缝。 */
  glue?: true;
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

export interface CueWords {
  words: CueWord[];
  /** 说话人 ID → 显示名。 */
  speakers: Map<string, string>;
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/**
 * 读 `baocut.speech/1` 的词：跳过隐藏的、空白的与时长不为正的词；句子认 `wordIds` 与 `first` / `last` 两种写法。
 * 不是转写正文时返回 null。没有词时间的整段按 `splitUntimed` 拆开。
 */
export function readSpeechWords(body: unknown, params: CueParams = CUE_PARAMS): CueWords | null {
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
      if (first !== undefined && last !== undefined && first <= last)
        members = Array.from({ length: last - first + 1 }, (_, n) => first + n);
    }
    members.forEach((at, n) => (sentenceOf[at] = { id, paragraph: paragraph && n === 0 }));
  }
  const words: CueWord[] = [];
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
        const here: CueWord = {
          id,
          start: start / scale,
          end: start / scale,
          text: value,
          ...(speaker !== undefined ? { speaker } : {}),
          ...(sentence ? { sentenceId: sentence.id } : {}),
          paragraphStart: sentence?.paragraph ?? false,
        };
        if (previous && !carried && !sentenceBreak(previous, here))
          previous.text = joinCueWords([previous.text, value], leading, [false, word.glue === true]);
        else if (carried) carried.text = joinCueWords([carried.text, value], leading, [false, word.glue === true]);
        else carried = { text: value, id, paragraph: here.paragraphStart };
        return;
      }
    }
    const untimed = word.timingQuality === 'missing' || /\S\s+\S/.test(value.trim());
    const pieces = untimed
      ? splitUntimed(value, start / scale, end / scale, params.maxChars)
      : [{ text: value, start: start / scale, end: end / scale }];
    const lead = carried;
    pieces.forEach((piece, n) =>
      words.push({
        id: n === 0 ? id : `${id}~${n + 1}`,
        start: piece.start,
        end: piece.end,
        text: n === 0 && lead ? joinCueWords([lead.text, piece.text], leading, [false, word.glue === true]) : piece.text,
        ...(speaker !== undefined ? { speaker } : {}),
        ...(n === 0 && word.glue === true ? { glue: true as const } : {}),
        ...(sentence ? { sentenceId: sentence.id } : {}),
        paragraphStart: n === 0 && ((sentence?.paragraph ?? false) || (lead?.paragraph ?? false)),
        ...(n === 0 && lead ? { lead: lead.id } : {}),
      }),
    );
    carried = null;
  });
  if (carried && words.length) words[words.length - 1]!.text = joinCueWords([words[words.length - 1]!.text, carried.text], leading);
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

/**
 * 没有词时间的一段拆成几块：在空白处与句末、从句标点之后断开，宽过 `maxChars` 的再按宽度切；时间按各块的显示宽度在
 * [start, end] 里线性分。拆不开时原样一块。放得进一行的成对符号（书名号、引号、括号）里面不在标点处断，按宽度切时整段
 * 挪动；空白处照样断，成对符号里的西文词缝由 `deriveCues` 守。
 */
export function splitUntimed(
  value: string,
  start: number,
  end: number,
  maxChars: number,
): Array<{ text: string; start: number; end: number }> {
  const chunks: string[] = [];
  let current = '';
  const push = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };
  const chars = [...value];
  const paired = pairInteriorGaps(chars, maxChars);
  chars.forEach((char, i) => {
    if (/\s/.test(char)) return push();
    current += char;
    // 标点后面紧跟着字的（中日文不用空格）：挨着全角字时才断，`2.14`、`3:30`、`1,000` 不断。
    const next = chars[i + 1];
    if (next === undefined || /\s/.test(next) || CLOSERS.has(next) || paired[i]) return;
    if (!BREAK_AFTER.has(char) && !CLOSERS.has(char)) return;
    if ((WIDE.test(char) || WIDE.test(next)) && (sentenceEnd(current) || clauseEndChar(current) !== null)) push();
  });
  push();
  const pieces = chunks.flatMap((chunk) => chopWide(chunk, maxChars));
  if (pieces.length <= 1) return [{ text: value, start, end }];
  const widths = pieces.map((piece) => Math.max(1, displayWidth(piece)));
  const total = widths.reduce((sum, width) => sum + width, 0);
  let at = 0;
  return pieces.map((piece, n) => {
    const from = start + ((end - start) * at) / total;
    at += widths[n]!;
    return { text: piece, start: from, end: n === pieces.length - 1 ? end : start + ((end - start) * at) / total };
  });
}

/**
 * 宽过 `maxChars` 的一块按显示宽度切成差不多一样宽的几段。只在全角字之间、或全角字与西文之间切：一串连着的西文
 * （字母、数字与夹在里面的符号，如 `Transformer`、`GPT-4o`）与一个中文词（`hanInteriorGaps`，如「程序」）是一个单元，
 * 整个留在前一段或挪进下一段，取离这一段目标宽度近的一边；行首不放不能起行的标点。放得进一行的成对符号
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
  // 一个中文词里的几个字并成一个单元，和西文串一样整个挪进下一段。
  const inside = hanInteriorGaps(units);
  for (let i = units.length - 2; i >= 0; i--) {
    if (inside[i]) units.splice(i, 2, units[i]! + units[i + 1]!);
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

// ---- 切条 ----

export interface DerivedCue {
  /** `q-` + 首词 ID。 */
  id: string;
  start: number;
  end: number;
  text: string;
  /** 首词的说话人 ID。 */
  speaker?: string;
  /** 这一条的词（按开始时刻；接在词前面的零时长词 `lead` 排在那个词前面），写成字幕句子的 `words`。 */
  wordIds: string[];
}

/** 句子的边界：段首、换说话人、换句（没存句子时停顿超过 1 秒或句末标点）。 */
function sentenceBreak(last: CueWord, next: CueWord): boolean {
  if (next.paragraphStart) return true;
  if ((last.speaker ?? null) !== (next.speaker ?? null)) return true;
  const known = last.sentenceId !== undefined || next.sentenceId !== undefined;
  return known ? last.sentenceId !== next.sentenceId : next.start - last.end > PAUSE_SECONDS || SENTENCE_END.test(last.text.trim());
}

/** 句子的边界与一条超过 7 秒时一定断开。 */
function mustBreak(last: CueWord, next: CueWord, first: CueWord): boolean {
  return sentenceBreak(last, next) || next.end - first.start > EXPORT_MAX_CUE_SECONDS;
}

/** 几个词按切条的拼法拼起来的显示宽度（认「贴前」）。 */
function groupWidth(words: readonly CueWord[], leading: boolean): number {
  return displayWidth(
    joinCueWords(
      words.map((word) => word.text),
      leading,
      words.map((word) => word.glue === true),
    ),
  );
}

/**
 * 每个词之后的缝在不在一对成对符号里面：在时是这对符号的开符号所在的词（几对套着时取最外层的），不在时 -1。只在同一句里配
 * （`sentenceBreak` 隔开）；从开符号所在的词到闭符号所在的词拼起来宽过 `maxChars` 的放不进一行，不守。
 */
function pairGuards(words: readonly CueWord[], leading: boolean, maxChars: number): number[] {
  const out = words.map(() => -1);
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
      const first = owner[open]!;
      const last = owner[close]!;
      if (first === last || groupWidth(words.slice(first, last + 1), leading) > maxChars) continue;
      for (let at = first; at < last; at++) if (out[at]! < 0 || first < out[at]!) out[at] = first;
    }
    from = end + 1;
  }
  return out;
}

/** 写空格的文字的字母或数字：汉字、假名与泰、老挝、缅甸、高棉、藏文以外（atomize.rs `spaced_script_letter`，谚文算）。 */
const UNSPACED_SCRIPT = /[\u{0e00}-\u{0eff}\u{0f00}-\u{0fff}\u{1000}-\u{109f}\u{1780}-\u{17ff}]/u;
const spacedLetter = (char: string) => /[\p{L}\p{N}]/u.test(char) && (!WIDE.test(char) || HANGUL.test(char)) && !UNSPACED_SCRIPT.test(char);

/** 同一个词被转写切开的几段：后一个贴前，缝两侧都是写空格的文字的字母或数字（atomize.rs `glued_word_interior`）。 */
function gluedWordInterior(word: CueWord, next: CueWord): boolean {
  if (next.glue !== true) return false;
  const last = [...word.text.trim()].at(-1);
  const first = [...next.text.trim()][0];
  return last !== undefined && first !== undefined && spacedLetter(last) && spacedLetter(first);
}

/**
 * 断行阶梯：句末 > 从句标点（破折号门槛更低）> 长停顿 > 溢出（同一个词的几段之间不因停顿、溢出断；下一个词收在标点上、
 * 或这道缝在一个中文词里（`insideWord`）且不超余量时延长收入，所以「程序」不会切成「程｜序」）。
 */
function autoBreak(word: CueWord, next: CueWord, lineWidth: number, projected: number, params: CueParams, insideWord: boolean): boolean {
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
 * 按素材时钟上的词切字幕条，词按开始时刻排：贪心扫描（`cueGroups`），再处理太短的条：并进同一句里相邻的一条，并不进去时
 * 从那一条挪几个词过来（`mergeShortCues`）。
 */
export function deriveCues(source: readonly CueWord[], params: CueParams = CUE_PARAMS): DerivedCue[] {
  const words = [...source].sort((a, b) => a.start - b.start);
  const leading = words.some((word) => /^\s/.test(word.text));
  const inside = hanInteriorGaps(words.map((word) => word.text));
  const guards = pairGuards(words, leading, params.maxChars);
  // 后面不能切的词：切点会落在中文词里、成对符号里或同一个西文词被切开的几段之间。
  const held = new Set(words.filter((word, i) => inside[i] || guards[i]! >= 0 || (i + 1 < words.length && gluedWordInterior(word, words[i + 1]!))));
  return mergeShortCues(cueGroups(words, params, leading, inside, guards), params, leading, held).map((group) => {
    const first = group[0]!;
    return {
      id: `q-${first.id}`,
      start: first.start,
      end: Math.max(...group.map((word) => word.end)),
      text: joinCueWords(
        group.map((word) => word.text),
        leading,
        group.map((word) => word.glue === true),
      ),
      ...(first.speaker !== undefined ? { speaker: first.speaker } : {}),
      wordIds: group.flatMap((word) => (word.lead !== undefined ? [word.lead, word.id] : [word.id])),
    };
  });
}

/**
 * 贪心扫描：`mustBreak` 一定断，其余按 `autoBreak` 的阶梯。词缝落在一对放得进一行的成对符号里（`pairGuards`）时不断；
 * 再收下一个词就宽过 `maxChars` 时，把从开符号所在的词起的这一段整个挪进下一条（这一段从这一条中间开始时）。
 */
function cueGroups(
  words: readonly CueWord[],
  params: CueParams,
  leading: boolean,
  inside: readonly boolean[],
  guards: readonly number[],
): CueWord[][] {
  const groups: CueWord[][] = [];
  let from = 0;
  for (let i = 0; i + 1 < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1]!;
    if (mustBreak(word, next, words[from]!)) {
      groups.push(words.slice(from, i + 1));
      from = i + 1;
      continue;
    }
    const current = words.slice(from, i + 1);
    const lineWidth = groupWidth(current, leading);
    const projected = groupWidth([...current, next], leading);
    const guard = guards[i]!;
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
function seamStrength(group: readonly CueWord[]): number {
  const token = group.at(-1)!.text.trim();
  if (sentenceEnd(token)) return 2;
  return clauseEndChar(token) !== null ? 1 : 0;
}

/**
 * 显示短于 `minCueDisplaySec` 的条并进同一句里相邻的一条：两条的词标着同一句（`sentenceId`）、同一个说话人，后一条不是段首，
 * 并完不超过 7 秒、宽不超过 `maxChars + overflowSlack`。两边都能并时依次取：并完放得进 `maxChars` 的、跨过的缝弱的
 * （`seamStrength`）、并完窄的、前一条。两边都并不进去时，从同句相邻的一条挪几个词过来，挪到两条都不短于最短时长、都不超过
 * 上面两个上限；新切点不落在 `held` 的词后面（中文词里、成对符号里、西文词的几段之间），依次取：切在标点处的、两条都放得进
 * `maxChars` 的、两条宽度接近的、前一条。也挪不成时留着。句子的时间范围不变；没存句子的转写不动。
 */
function mergeShortCues(groups: readonly CueWord[][], params: CueParams, leading: boolean, held: ReadonlySet<CueWord>): CueWord[][] {
  const out = [...groups];
  const seconds = (group: readonly CueWord[]) => Math.max(...group.map((word) => word.end)) - group[0]!.start;
  const short = (group: readonly CueWord[]) => seconds(group) < params.minCueDisplaySec - 1e-9;
  const fits = (group: readonly CueWord[]) =>
    seconds(group) <= EXPORT_MAX_CUE_SECONDS && groupWidth(group, leading) <= params.maxChars + params.overflowSlack;
  const sameSentence = (a: readonly CueWord[], b: readonly CueWord[]) => {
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
    const options: Array<{ at: number; parts: CueWord[][]; rank: number[] }> = [];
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

// ---- 译文切条 ----

/** 译文单元里切字幕要用的几项（`baocut.translation/2`，视频格式规范 §5.3）。 */
export interface CueTranslationUnit {
  id: Id;
  naturalText: string;
  displayRewrite?: { text: string } | undefined;
  alignment: { sourceWordIds: readonly Id[] } | null;
  status: string;
}

/** `w12~3`（没有词时间的段拆出来的块）→ `w12`。 */
const baseWordId = (id: string) => id.replace(/~\d+$/, '');

/**
 * 译文单元 → 字幕条（素材时钟，秒）：一句译文的时间取原句成员词（`alignment.sourceWordIds`）的时间，按 `splitUntimed`
 * 在空白与标点处拆开、时间按显示宽度插值，再交 `deriveCues` 贪心切条（一条不超过 7 秒、不跨出原句）。显示宽度按
 * `displayWidth`：汉字、假名、谚文与全角符号算 2，其余文字算 1；中文、日文按标点断，韩文与西文按空格断，两样都没有的
 * 文字（如泰文）按宽度切。标了过期的、没有译文的、原句的词一个也找不到的单元不出字幕。字幕条的 ID 是 `q-<单元 ID>`，
 * 同一句拆出来的后几条跟 `~n`。
 *
 * 有块对齐的单元（`timing`，由 editor-wasm 的 `translationTiming` 按字幕与翻译核心的规则给出）断行照旧，拆开的每块改按块取
 * 时间（`blockTimedChunks`：译文的每个字落在哪一片，就在那一片对应源词的时间里按字数取），智能体自译对齐设计 §4.6。
 *
 * 来源（modified）：照搬编辑器的 `packages/ui/src/model/translation-cues.ts`（`translationCues`），切法、时间与 ID 都相同，
 * 所以智能体建的译文字幕层，之后在编辑器里改一句译文时 `retextCaption` 照样找得到它的几条。两份并存的原因见文件头的
 * 「架构偏差」；改切法时两处一起改，`caption-layer.test.ts` 用编辑器那份的样例核对两边相同。
 */
export function translationCues(
  speech: CueWords,
  units: readonly CueTranslationUnit[],
  params: CueParams = CUE_PARAMS,
  timing?: ReadonlyMap<Id, readonly BlockPieceTiming[]>,
): DerivedCue[] {
  const byBase = new Map<string, CueWord[]>();
  for (const word of speech.words) {
    const base = baseWordId(word.id);
    byBase.set(base, [...(byBase.get(base) ?? []), word]);
  }
  const pseudo: CueWord[] = [];
  for (const unit of units) {
    const value = (unit.displayRewrite?.text || unit.naturalText || '').trim();
    if (unit.status === 'stale' || !value) continue;
    const words = (unit.alignment?.sourceWordIds ?? []).flatMap((id) => byBase.get(id) ?? []);
    if (!words.length) continue;
    const start = Math.min(...words.map((w) => w.start));
    const end = Math.max(...words.map((w) => w.end));
    const speaker = words.find((w) => w.start === start)!.speaker;
    const chunks = splitUntimed(value, start, end, params.maxChars);
    const pieces = timing?.get(unit.id);
    ((pieces && blockTimedChunks(value, chunks, pieces)) ?? chunks).forEach((piece, n) => {
      pseudo.push({
        id: n === 0 ? unit.id : `${unit.id}~${n + 1}`,
        start: piece.start,
        end: piece.end,
        text: piece.text.trim(),
        ...(speaker !== undefined ? { speaker } : {}),
        // 一句译文自成一句：不和相邻的译文接成一条。
        sentenceId: unit.id,
        paragraphStart: false,
      });
    });
  }
  return deriveCues(pseudo, params);
}

/**
 * 译文里有块对齐的单元的片时间，交 `translationCues` 按块取时间；WASM 不在或正文读不懂时 undefined（都按显示宽度插值）。
 * `speech` 是译文译自的转写正文，`sourceLanguage` 是它的文档记录的 `language`。
 */
export function blockTiming(speech: unknown, translation: unknown, sourceLanguage?: string | null): Map<Id, BlockPieceTiming[]> | undefined {
  try {
    return translationTiming({ speech, translation, ...(sourceLanguage ? { sourceLanguage } : {}) });
  } catch (error) {
    if (error instanceof EditorWasmUnavailable || error instanceof EditorWasmError) return undefined;
    throw error;
  }
}

// ---- 写成字幕文档 ----

/**
 * 字幕条 → `baocut.caption/1` 正文：素材时钟、毫秒刻度。取整后修：结束不早于开始、不压到下一条，取整撞在一起时把下一条
 * 的开始推到这一条的结束。只有出现两个以上说话人时才写 `speaker`（写显示名）。
 */
export function captionBody(cues: readonly DerivedCue[], speakers: ReadonlyMap<string, string>): Json {
  const many = new Set(cues.map((cue) => cue.speaker ?? '')).size > 1;
  const ticks = cues.map((cue) => ({ a: Math.round(cue.start * 1000), b: Math.round(cue.end * 1000) }));
  ticks.forEach((cue, i) => {
    const next = ticks[i + 1];
    if (next && cue.b > next.a) cue.b = next.a;
    if (cue.b <= cue.a) cue.b = cue.a + 1;
    if (next && next.a < cue.b) next.a = cue.b;
  });
  return {
    schema: CAPTION_SCHEMA,
    clock: 'source-asset',
    timescale: 1000,
    cues: cues.map((cue, i) => {
      const { a, b } = ticks[i]!;
      return {
        id: cue.id,
        start: a,
        end: b,
        text: cue.text,
        ...(many && cue.speaker !== undefined ? { speaker: speakers.get(cue.speaker) ?? cue.speaker } : {}),
        ...wordRange(cue.wordIds),
      };
    }),
  };
}

/** 字幕句子指向转写里的哪些词（视频格式规范 §3.8）：首词到末词。渲染按它取词做逐词动画与强调。 */
function wordRange(wordIds: readonly string[]): { words?: { first: string; last: string } } {
  return wordIds.length ? { words: { first: wordIds[0]!, last: wordIds[wordIds.length - 1]! } } : {};
}

/**
 * Speech Worker 切好的译文字幕条 → `baocut.caption/1` 正文：素材时钟、转写的刻度（整数刻度原样写，不经秒）。字幕条的 ID 是
 * `q-<单元 ID>`，同一单元的后几条跟 `~2`、`~3`……；只有出现两个以上说话人时才写 `speaker`（写显示名）。
 */
export function workerCaptionBody(
  cues: { timescale: number; cues: ReadonlyArray<{ unitId: Id | null; sentenceId: Id; text: string; start: number; end: number }> },
  sentenceSpeakers: ReadonlyMap<string, string>,
  speakers: ReadonlyMap<string, string>,
): Json {
  const seen = new Map<string, number>();
  const rows = cues.cues
    .filter((cue) => cue.text.trim() !== '' && cue.end > cue.start)
    .map((cue) => {
      const base = `q-${cue.unitId ?? cue.sentenceId}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const speaker = sentenceSpeakers.get(cue.sentenceId);
      return { id: n === 1 ? base : `${base}~${n}`, start: cue.start, end: cue.end, text: cue.text.trim(), speaker };
    });
  const many = new Set(rows.map((row) => row.speaker ?? '')).size > 1;
  return {
    schema: CAPTION_SCHEMA,
    clock: 'source-asset',
    timescale: cues.timescale,
    cues: rows.map(({ speaker, ...row }) => ({
      ...row,
      ...(many && speaker !== undefined ? { speaker: speakers.get(speaker) ?? speaker } : {}),
    })),
  };
}

// ---- 只换一句译文的字幕条 ----

/** 字幕条是不是这一句译文的：`q-<单元 ID>` 之后要么结束，要么紧跟 `~`（`t-s-w1` 不吞掉 `t-s-w10`）。 */
export function cueOfUnit(cueId: string, unitId: Id): boolean {
  const base = `q-${unitId}`;
  if (!cueId.startsWith(base)) return false;
  const rest = cueId.slice(base.length);
  return rest === '' || rest[0] === '~';
}

/** 换进字幕正文的一条：时间是秒（素材时钟），`speaker` 是转写里的说话人 ID。 */
export interface RetextCue {
  id: string;
  start: number;
  end: number;
  text: string;
  speaker?: string;
}

interface BodyCue {
  id?: unknown;
  start: number;
  end: number;
  text?: unknown;
  speaker?: unknown;
}

/**
 * 换掉一句译文之后的字幕正文：去掉这一句原来的几条，`fresh` 放回原处（没有原来的就按时间插进去；`fresh` 为空就是去掉这一句），
 * 再照 `captionBody` 的取整规矩修掉重叠。别的条原样不动（手工改过的字也保留）。只有原来写了说话人时新条才写（写显示名）。
 *
 * 来源（modified）：照搬编辑器的 `packages/ui/src/model/translation-cues.ts`（`retextCaption`），行为相同；就地重译
 * （`translate.ts`）与智能体写译文之后同步字幕层用它。改规矩时两处一起改。
 */
export function retextCaption(body: Json, unitId: Id, fresh: readonly RetextCue[], speakers: ReadonlyMap<string, string>): Json {
  const scale = typeof body.timescale === 'number' && body.timescale > 0 ? body.timescale : 1000;
  const cues = (Array.isArray(body.cues) ? body.cues : []) as BodyCue[];
  const mine = (cue: BodyCue) => typeof cue.id === 'string' && cueOfUnit(cue.id, unitId);
  const firstOld = cues.findIndex(mine);
  const kept = cues.filter((cue) => !mine(cue));
  const withSpeaker = cues.some((cue) => typeof cue.speaker === 'string');
  const made: BodyCue[] = fresh.map((cue) => ({
    id: cue.id,
    start: Math.round(cue.start * scale),
    end: Math.round(cue.end * scale),
    text: cue.text,
    ...(withSpeaker && cue.speaker !== undefined ? { speaker: speakers.get(cue.speaker) ?? cue.speaker } : {}),
  }));
  let at: number;
  if (firstOld >= 0) at = cues.slice(0, firstOld).filter((cue) => !mine(cue)).length;
  else {
    const from = made[0]?.start ?? 0;
    at = kept.findIndex((cue) => cue.start > from);
    if (at < 0) at = kept.length;
  }
  const merged = [...kept.slice(0, at), ...made, ...kept.slice(at)].map((cue) => ({ ...cue }));
  merged.forEach((cue, i) => {
    const next = merged[i + 1];
    if (next && cue.end > next.start) cue.end = next.start;
    if (cue.end <= cue.start) cue.end = cue.start + 1;
    if (next && next.start < cue.end) next.start = cue.end;
  });
  return { ...body, cues: merged };
}

// ---- 转写改了字，原文字幕跟着改 ----

/** 原文字幕跟着转写改字的结果。 */
export interface RewordedCaption {
  /** 改好的正文；一句也没改时就是原来那份。 */
  body: Json;
  /** 换了文字的句子数。 */
  changed: number;
  /** 用到了改过的词、却没换文字的句子 ID：文字与旧词拼出来的不一样（手改过），或改过的词对不上原来的切法。 */
  kept: string[];
}

/** 按 `deriveCues` 的次序排好的词，可以按 ID 找（接在词前面的零时长词的 ID 找到接住它的那个词）。 */
interface WordView {
  words: CueWord[];
  at: Map<string, number>;
  leading: boolean;
}

/**
 * 读成切条时看到的样子（`readSpeechWords` 后按开始时刻排）。`withHidden` 时隐藏的词也算进来：字幕可能生成在隐藏之前，
 * 那时它的文字里还有这些词。
 */
function wordView(body: unknown, withHidden: boolean): WordView | null {
  const source =
    withHidden && isObject(body) && Array.isArray(body.words)
      ? { ...body, words: body.words.map((word) => (isObject(word) && word.hidden === true ? { ...word, hidden: false } : word)) }
      : body;
  const read = readSpeechWords(source);
  if (!read) return null;
  const words = [...read.words].sort((a, b) => a.start - b.start);
  const at = new Map<string, number>();
  words.forEach((word, i) => {
    at.set(word.id, i);
    if (word.lead !== undefined) at.set(word.lead, i);
  });
  return { words, at, leading: words.some((word) => /^\s/.test(word.text)) };
}

/** 句子的 `words`（`{ first, last }` 或 `{ wordIds }`）在这份词里指到的词 ID；一个也找不到时 null。 */
function cueWordIds(words: Json, view: WordView): string[] | null {
  if (Array.isArray(words.wordIds)) {
    const found = words.wordIds.flatMap((id) => {
      const at = typeof id === 'string' ? view.at.get(id) : undefined;
      return at === undefined ? [] : [view.words[at]!.id];
    });
    const ids = [...new Set(found)];
    return ids.length ? ids : null;
  }
  const first = view.at.get(text(words.first) ?? '');
  const last = view.at.get(text(words.last) ?? '');
  if (first === undefined || last === undefined || first > last) return null;
  return view.words.slice(first, last + 1).map((word) => word.id);
}

/** 这几个词按切条时的拼法拼成的文字（`deriveCues` 的 `joinCueWords`，认「贴前」）。 */
function joinView(view: WordView, ids: readonly string[]): string {
  const words = ids.map((id) => view.words[view.at.get(id)!]!);
  return joinCueWords(
    words.map((word) => word.text),
    view.leading,
    words.map((word) => word.glue === true),
  );
}

/** 没有词时间的词拆成了几块（`w12`、`w12~2`……）。 */
function pieceCount(view: WordView, id: string): number {
  let count = 1;
  while (view.at.has(`${id}~${count + 1}`)) count++;
  return count;
}

/**
 * 转写的词文本改了之后（`before` → `after`，词 ID 与时间不变），从它生成的原文字幕（`baocut.caption/1`，句子用 `words` 指向
 * 这份转写的词，视频格式规范 §3.8）跟着改字：一句的文字等于它的词在 `before` 里按切条的拼法拼出来的（隐藏的词不算或都算，
 * 对上一种就行），就换成同样这几个词在 `after` 里拼出来的；时间、切条、句子 ID 与别的字段不动。文字对不上的句子是手改过的，
 * 不覆盖；其中用到了改过的词的列在 `kept`。没有 `words` 的句子不动。两份正文有一份不是转写时 null。
 */
export function rewordSpeechCaption(body: Json, before: unknown, after: unknown): RewordedCaption | null {
  const views: Array<{ old: WordView; now: WordView }> = [];
  for (const withHidden of [false, true]) {
    const old = wordView(before, withHidden);
    const now = wordView(after, withHidden);
    if (!old || !now) return null;
    views.push({ old, now });
  }
  let changed = 0;
  const kept: string[] = [];
  const cues = (Array.isArray(body.cues) ? body.cues : []).map((cue: unknown) => {
    if (!isObject(cue) || typeof cue.text !== 'string' || !isObject(cue.words)) return cue;
    let touched = false;
    for (const { old, now } of views) {
      const ids = cueWordIds(cue.words, old);
      if (!ids) continue;
      const was = joinView(old, ids);
      // 改过的词拆块的方式变了（有词时间与没有之间、块数不同）时对不上原来的切法，不换。
      const mappable = ids.every((id) => now.at.has(id) && pieceCount(old, baseWordId(id)) === pieceCount(now, baseWordId(id)));
      const fresh = mappable ? joinView(now, ids) : null;
      if (fresh !== was) touched = true;
      if (cue.text.trim() !== was) continue;
      if (fresh === null) break;
      if (fresh === was) return cue;
      changed++;
      return { ...cue, text: fresh };
    }
    if (touched && typeof cue.id === 'string') kept.push(cue.id);
    return cue;
  });
  return { body: changed ? { ...body, cues } : body, changed, kept };
}

/**
 * Speech Worker 切好的字幕条里一个单元的那几条 → `retextCaption` 的输入（秒；ID 与 `workerCaptionBody` 同一个编号：
 * `q-<单元 ID>`，后几条跟 `~2`、`~3`……）。
 */
export function workerUnitCues(
  cues: { timescale: number; cues: ReadonlyArray<{ unitId: Id | null; sentenceId: Id; text: string; start: number; end: number }> },
  unitId: Id,
  sentenceSpeakers: ReadonlyMap<string, string>,
): RetextCue[] {
  const base = `q-${unitId}`;
  return cues.cues
    .filter((cue) => cue.unitId === unitId && cue.text.trim() !== '' && cue.end > cue.start)
    .map((cue, i) => {
      const speaker = sentenceSpeakers.get(cue.sentenceId);
      return {
        id: i === 0 ? base : `${base}~${i + 1}`,
        start: cue.start / cues.timescale,
        end: cue.end / cues.timescale,
        text: cue.text.trim(),
        ...(speaker !== undefined ? { speaker } : {}),
      };
    });
}
