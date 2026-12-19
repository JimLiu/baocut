import {
  EXPORT_MAX_CUE_SECONDS,
  itemRangeSeconds,
  mediaTimeToSeconds,
  type EditOperation,
  type Id,
  type Sequence,
  type SequenceItem,
} from '@baocut/protocol';
import { CAPTION_SCHEMA } from './cue-edit.ts';
import { trackFree } from './editor-ops.ts';

/**
 * 转写（`baocut.speech/1`）→ 字幕（`baocut.caption/1`）：在素材时钟上把词表贪心切成一条条字幕，经作用实例投到序列上。
 *
 * 来源（modified）：
 * - 切条的贪心阶梯移植自旧版 `baocut-app/core/crates/bcut-flow-core/src/cue.rs`（`derive_cues` 与 `auto_break`，
 *   规范 §18.5）以及同目录 `atomize.rs` 的 `sentence_end` / `clause_end_char` / 缩写表。只移植贪心派生；
 *   `layout.rs` 的 DP 排版与手工的 break / nobreak 钉不移植（新格式里没有这两张表）。
 * - 贪心阶梯之外多两条规则（见规范 §5.6；cue.rs 没有，Rust 那边成对符号由 `seam.rs` 的译文片缝 lint 管，最短时长由
 *   `layout.rs` 的排版管）：切点不落在一对放得进一行的成对符号（书名号、引号、括号）里面（`pairGuards` /
 *   `pairInteriorGaps`）；显示短于 `minCueDisplaySec` 的条并进同一句里相邻的一条，并不进去时从那一条挪几个词过来
 *   （`mergeShortCues`）。按宽度切没有词时间的段（`chopWide`）时成对符号整段是一个单元，切点取单元前后离目标宽度近的一边。
 * - 显示宽度、拼词与句子成员关系改成与 `packages/runtime-core/src/exports/text-export.ts`
 *   （`displayWidth` / `joinWords` / `segmentsOf`）一致，免得「生成的字幕」和「导出的字幕」切法不一样：
 *   行宽是拼好的文字的显示宽度（全角字算 2），不再是 cue.rs 的逐词累加；
 *   远端分句的条件（段首、存了句子时句子变了、没存句子时停顿超过 1 秒或句末标点）在这里一律强制断开，
 *   所以字幕条的边界是导出句子边界的超集，一条字幕不会跨两句。远端还在作用实例变了时分句：字幕在素材时钟上切，
 *   剪切点落在一条字幕中间时，两边各显示这一条被裁开的部分。
 *   拼词有一处不同：韩文词之间照常加空格（text-export.ts 把谚文算成全角字，词会粘在一起）。
 * - 词从素材时钟投到序列时钟的规则（`projectSpeech`，文稿定位与「在不在时间线上」用）照抄
 *   `crates/render-graph/src/text_plan.rs` 的 `asset-items` 投影：
 *   引用这个素材的实例按起点排，各自只占别人没占的区间，按 `itemStart + (src − sourceIn) / rate` 映射并裁在区间里；
 *   定格与速度不为正的实例跳过。
 * - 没有词时间的段（`timingQuality: 'missing'`，整段文字写成一个词，见 packages/jobs 的 speech-document.ts；
 *   或旧文档里文字中间有空白的词）先按空白与句末、从句标点拆开，过宽的再按宽度切，时间按显示宽度在段内线性插值，
 *   免得几十秒的一整段成了一条字幕。
 *
 * 架构偏差：
 * - 这块本该在 `crates/speech-doc`（Rust，与导出共用一份），眼下先放在 UI 的模型层，算好后用一笔事务写进去。
 * - 中文词边界（`hanInteriorGaps`）交给运行环境的 `Intl.Segmenter`，crate 用 ICU4X：数据都是 ICU 的中日文词典，但
 *   浏览器与 Runtime 的 Node 带的 ICU 版本可能不同，词典没收或新收的词偶尔会让两边的切点差一个词。
 *
 * 写出的字幕文档在素材时钟上（`clock: 'source-asset'`），字幕实例的 `scopeItemIds` 是时间线上取用这个素材的实例：
 * 之后移动、裁切、拆分或删除媒体片段，字幕跟着走（引擎拆分时把右半边加进作用实例，删除时拿掉）。
 */

type Json = Record<string, unknown>;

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

// ---- 字符规则（与 text-export.ts 相同，谚文的空格除外） ----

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

/** 词拼成文字：词自带前导空格的（一些识别器的习惯）原样接；否则西文、韩文词之间加空格，汉字、假名与标点前不加。 */
export function joinWords(tokens: readonly string[], leadingSpaces: boolean, glues: readonly boolean[] = []): string {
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

// ---- 标点（cue.rs / atomize.rs） ----

// i18n-ignore-start: 断句用的标点（照 cue.rs / atomize.rs），是语言处理不是显示文案
const CLOSERS = new Set(['”', '"', '’', "'", '」', '』', '）', ')', ']', '》']);
const TERMINAL = new Set(['。', '．', '.', '？', '?', '！', '!', '…']);
const CLAUSE_END = new Set([',', ';', ':', '—', '–', '，', '；', '：', '、']);
// i18n-ignore-end
/** 小写词干缩写表：`Dr.` 的句点不是句末。 */
const SENTENCE_ABBREV = new Set([
  'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'sr', 'jr', 'rev', 'hon', 'fr', 'gen', 'gov', 'sen',
  'rep', 'col', 'lt', 'sgt', 'capt', 'vs', 'etc', 'inc', 'ltd', 'corp', 'dept', 'vol', 'fig',
]);

/**
 * 句末（atomize.rs `sentence_end`）：至多跳过一个右引号或括号后是终止标点；`.` 的词干是缩写、首字母缩写或以点收尾时
 * 不算，词干里另有 `.` 时看 [`dottedStemEnds`]（`5.2.`、`CLAUDE.md.` 是句末）。
 */
export function sentenceEnd(token: string): boolean {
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

/** 从句标点（atomize.rs `clause_end_char`）：至多跳过一个右引号或括号后的尾标点；不是时返回 null。 */
export function clauseEndChar(token: string): string | null {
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
export interface SpeechWord {
  id: string;
  start: number;
  end: number;
  /** 原样保留（不 trim）：有的识别器用前导空格表示词间空白。 */
  text: string;
  /** 保留文稿里的无空格词缝。 */
  glue?: true;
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

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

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

/**
 * 没有词时间的一段拆成几块：在空白处与句末、从句标点（连同跟着的右引号、括号）之后断开，宽过 `maxChars` 的再按宽度切；
 * 时间按各块的显示宽度在 [start, end] 里线性分。拆不开时原样一块。放得进一行的成对符号（书名号、引号、括号）里面不在
 * 标点处断，按宽度切时整段挪动；空白处照样断，成对符号里的西文词缝由 `deriveCues` 守。
 */
export function splitUntimed(value: string, start: number, end: number, maxChars: number): Array<{ text: string; start: number; end: number }> {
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
    if ((WIDE.test(char) || WIDE.test(next)) && sentenceOrClause(current)) push();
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

/** 这一块收在句末或从句标点上（`Dr.`、`2.14` 这类不算）。 */
function sentenceOrClause(chunk: string): boolean {
  return sentenceEnd(chunk) || clauseEndChar(chunk) !== null;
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

// ---- 切条 ----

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

/** 远端导出在这两个词之间一定分句（`segmentsOf`），cue.rs 在说话人切换时一定断：句子的边界。 */
function sentenceBreak(last: SpeechWord, next: SpeechWord): boolean {
  if (next.paragraphStart) return true;
  if ((last.speaker ?? null) !== (next.speaker ?? null)) return true;
  const known = last.sentenceId !== undefined || next.sentenceId !== undefined;
  return known ? last.sentenceId !== next.sentenceId : next.start - last.end > PAUSE_SECONDS || SENTENCE_END.test(last.text.trim());
}

/** 句子的边界与远端 cuesOf 的 tooLong（一条不超过 7 秒）：这里都强制断开。 */
function mustBreak(last: SpeechWord, next: SpeechWord, first: SpeechWord): boolean {
  return sentenceBreak(last, next) || next.end - first.start > EXPORT_MAX_CUE_SECONDS;
}

/** 几个词按切条的拼法拼起来的显示宽度（认「贴前」）。 */
function groupWidth(words: readonly SpeechWord[], leading: boolean): number {
  return displayWidth(
    joinWords(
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
function pairGuards(words: readonly SpeechWord[], leading: boolean, maxChars: number): number[] {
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
  const guards = pairGuards(words, leading, params.maxChars);
  // 后面不能切的词：切点会落在中文词里、成对符号里或同一个西文词被切开的几段之间。
  const held = new Set(words.filter((word, i) => inside[i] || guards[i]! >= 0 || (i + 1 < words.length && gluedWordInterior(word, words[i + 1]!))));
  return mergeShortCues(cueGroups(words, params, leading, inside, guards), params, leading, held).map((group) => {
    const first = group[0]!;
    return {
      id: `q-${first.id}`,
      start: first.start,
      end: Math.max(...group.map((word) => word.end)),
      text: joinWords(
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
function seamStrength(group: readonly SpeechWord[]): number {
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

// ---- 写成字幕文档 ----

/**
 * 字幕条 → `baocut.caption/1` 正文：素材时钟、毫秒刻度，每条用 `words`（首词到末词）指向转写里的词。取整后照 text-export.ts 的 `quantize` 修：结束不早于开始、
 * 不压到下一条，取整撞在一起时把下一条的开始推到这一条的结束。只有出现两个以上说话人时才写 `speaker`（写显示名）。
 */
export function speechCaptionBody(cues: readonly DerivedCue[], speakers: ReadonlyMap<string, string>): Json {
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
        ...(cue.wordIds.length ? { words: { first: cue.wordIds[0]!, last: cue.wordIds[cue.wordIds.length - 1]! } } : {}),
      };
    }),
  };
}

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

export const SPEECH_CAPTION_EXTENSION = 'baocut.speechCues';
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

// ---- 句数 ----

const TERMINATOR_RUN = /[.!?\u{3002}\u{ff0e}\u{ff01}\u{ff1f}\u{2026}]+["'\u{201d}\u{2019}\u{300d}\u{300f}\u{ff09})\]\u{300b}]?/gu;
const CONTENT = /[\p{L}\p{N}]/u;

/**
 * 字幕面板统计里的「句」。口径：按列表次序把各条的文字接起来看，一串终止标点（。！？.!?…，后面可跟一个右引号或括号）
 * 收住它前面的内容算一句；紧跟着西文字母或数字的（`2.14`、`a.com`）不算；以 `.` 收尾的再按 cue.rs 的 `sentence_end`
 * 排除缩写与带点的词干（`Dr.`、`e.g.`、`U.S.`）。最后一段没收尾的话也算一句。没有字母或数字的条（纯标点、空白）不计。
 */
export function countSentences(texts: readonly string[]): number {
  let count = 0;
  let open = false;
  for (const value of texts) {
    let from = 0;
    for (const match of value.matchAll(TERMINATOR_RUN)) {
      const at = match.index;
      const end = at + match[0].length;
      const after = value[end];
      if (after !== undefined && /[A-Za-z0-9]/.test(after)) continue;
      const terminal = [...match[0]].filter((char) => TERMINAL.has(char)).at(-1);
      if (terminal === '.') {
        const tokenStart = Math.max(value.lastIndexOf(' ', at - 1) + 1, 0);
        if (!sentenceEnd(value.slice(tokenStart, end))) continue;
      }
      if (open || CONTENT.test(value.slice(from, at))) count++;
      open = false;
      from = end;
    }
    if (CONTENT.test(value.slice(from))) open = true;
  }
  return open ? count + 1 : count;
}
