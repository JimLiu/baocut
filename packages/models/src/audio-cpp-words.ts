import { isCjk, type ChunkTranscript } from './asr-assembly.ts';
import { estimateWords, isHanIdeograph, splitIntoWordPairs } from './word-timing.ts';

/**
 * audio.cpp 本地转写（`audiocpp_cli --task asr`：Cohere Transcribe 2、TinyASR、SenseVoice Small）的词：引擎的 `--words-out` 与正文
 * （`--text-out`）对不齐，这里把两者合成交给 `buildAsrResult` 的词（Model Worker 协议规范 §4.4「本地转写」）。SenseVoice 正文里的标签
 * （`parseTaggedTranscript`）与太短的词时间（`extendShortWords`）也在这里处理。
 *
 * 2026-12-08 用 Cohere Transcribe 2 在 0.9.8 上实测：英文的词带标点与大小写，与正文逐词一致；中文的词是分词器的片段（「 今」带前导空格，「我们」两个字
 * 一片），正文里的标点与对齐表认不出的字（「疗」「频剪辑」「翻译」「熟」）没有词。所以以正文为准：
 *
 * - 正文按字符排成一列，只看字母、数字与附加符号（不计大小写与兼容写法），引擎的词按顺序在其中向后找（找不到的词丢掉）；
 * - 找到的词用引擎的时间（`provider`），文字取正文里那一段，后面贴着的标点并进去；
 * - 正文里没有词的那几段（漏掉的字）按字符长度插进前后两个词之间的空隙，标 `estimated`；空隙太短（每字不到 40 毫秒）时连同
 *   前一个词一起重新插值；
 * - 一个词跨了空格（引擎把一串词并成一个）时也按字符长度拆开，标 `estimated`；
 * - 正文里紧挨着（中间没有空格）、交界两边都不是中日文的几段并成一个词：中文里夹的英文，分词器切成「L」「ive」「L」「ively」
 *   这样的片段，各成一个词时拼回文本（`joinWords`）中间会多出空格。并起来的词时间取各段引擎时间的首尾，有一段是漏掉的字时
 *   标 `estimated`。
 *
 * 正文是中文时，调用方先把半角标点换成全角（`chinese-punctuation.ts`）：标点不参与对齐，换了只影响交界处——「首先,AI」的
 * 半角逗号两边都不算中日文，「先,」会与「AI」并成一个词，全角的不会。
 *
 * 一个词也对不上时返回空列表：整段文本按字符长度插值（`buildAsrResult` 的「只有文本」）。
 */

/** 引擎的一个词，时间是秒。 */
export interface AudioCppWord {
  start: number;
  end: number;
  text: string;
}

type OutWord = NonNullable<ChunkTranscript['words']>[number];

/** 往后找一个词时最多看这么多个字符：漏掉的字不会连着这么多。 */
const SEARCH_WINDOW = 64;
/** 插值时每个字至少要的秒数；空隙比这短时连同前一个词一起插值。 */
const MIN_SEC_PER_CHAR = 0.04;
/** 正文开头或结尾漏掉的字没有前后两个词夹着：按每字这么多秒往外估。 */
const EDGE_SEC_PER_CHAR = 0.2;

const KEPT = /[\p{L}\p{N}\p{M}']/u;

/**
 * 读引擎的 `--words-out`：`[{start_sample, end_sample, word, confidence}]`，样本数按输入的采样率换成秒。置信度总是 0（引擎没有），
 * 不用。形状不对时 null。
 */
export function parseAudioCppWords(value: unknown, sampleRate: number): AudioCppWord[] | null {
  if (!Array.isArray(value) || !(sampleRate > 0)) return null;
  const words: AudioCppWord[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const w = item as Record<string, unknown>;
    if (typeof w.word !== 'string' || typeof w.start_sample !== 'number' || typeof w.end_sample !== 'number') return null;
    if (!Number.isFinite(w.start_sample) || !Number.isFinite(w.end_sample)) return null;
    words.push({ start: w.start_sample / sampleRate, end: w.end_sample / sampleRate, text: w.word });
  }
  return words;
}

/** 读语音活动检测的 `--segments-out`：`[{start_sample, end_sample, confidence}]`，换成秒。形状不对时 null。 */
export function parseAudioCppSegments(value: unknown, sampleRate: number): Array<{ start: number; end: number }> | null {
  if (!Array.isArray(value) || !(sampleRate > 0)) return null;
  const segments: Array<{ start: number; end: number }> = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const { start_sample: start, end_sample: end } = item as Record<string, unknown>;
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end)) return null;
    if (end > start) segments.push({ start: start / sampleRate, end: end / sampleRate });
  }
  return segments;
}

/** 比这短的词，引擎只标出了字开头的一小段（SenseVoice 的词都是 0.06 秒，TinyASR 的个别语言包约 0.04 秒）。 */
const SHORT_WORD_SEC = 0.1;
/** 太短的词最多往后补这么多秒：说完一个字之后的停顿不算进词里。 */
const MAX_EXTEND_SEC = 0.3;

/**
 * 把太短的词往后补到像一个字的长度：到下一个词开始为止，不越出它所在的那段话（`speech`，没有时不看）与音频的结尾，最多补
 * `MAX_EXTEND_SEC`。照原样用的话，字幕里的字刚亮就灭；正常长度的词不动。`words` 按时间排好。
 */
export function extendShortWords(
  words: readonly AudioCppWord[],
  speech: ReadonlyArray<{ start: number; end: number }> | null,
  durationSec: number,
): AudioCppWord[] {
  return words.map((word, index) => {
    if (word.end - word.start >= SHORT_WORD_SEC) return word;
    const spoken = speech?.find((s) => word.start >= s.start && word.start < s.end);
    const limit = Math.min(word.end + MAX_EXTEND_SEC, words[index + 1]?.start ?? Infinity, spoken?.end ?? Infinity, durationSec);
    return limit > word.end ? { ...word, end: limit } : word;
  });
}

const TAG_GROUP = /(?:<\|[^|<>]*\|>\s*)+/gu;
const TAG = /<\|([^|<>]*)\|>/gu;

/**
 * 去掉 SenseVoice 正文里的标签，取出它认出的语言。引擎把每段话接着写，前面各带一组标签（语言、情绪、事件、有没有规整数字）：
 * `<|en|><|EMO_UNKNOWN|><|Speech|><|withitn|>Hello.<|ko|>…`。段与段之间补一个空格，任一边是中日文时不补（与 `joinWords` 相同）。
 * 语言取说得最多的那种（按词数），要在 `languages` 里；认不出时 null。
 */
export function parseTaggedTranscript(tagged: string, languages: readonly string[]): { text: string; language: string | null } {
  const counts = new Map<string, number>();
  let text = '';
  let language: string | null = null;
  const append = (raw: string) => {
    const piece = raw.trim();
    if (!piece) return;
    const spaced = text !== '' && !isCjk(Array.from(text).at(-1)!) && !isCjk(Array.from(piece)[0]!);
    text += spaced ? ` ${piece}` : piece;
    if (language) counts.set(language, (counts.get(language) ?? 0) + splitIntoWordPairs(piece, language).length);
  };
  let from = 0;
  for (const group of tagged.matchAll(TAG_GROUP)) {
    append(tagged.slice(from, group.index));
    language = [...group[0].matchAll(TAG)].map((tag) => tag[1]!).find((tag) => languages.includes(tag)) ?? null;
    from = group.index + group[0].length;
  }
  append(tagged.slice(from));
  const [most] = [...counts].sort((a, b) => b[1] - a[1]);
  return { text, language: most?.[0] ?? null };
}

interface Unit {
  /** 在「只看字母数字」的那一列里的起止（不含止）。 */
  k0: number;
  k1: number;
  /** 引擎的时间；漏掉的字是 null。 */
  time: { start: number; end: number } | null;
  /** 与漏掉的字并成一个词的：时间只覆盖其中对上的部分，标 `estimated`。 */
  partial?: boolean;
  /** 在正文字符里的起止（不含止），贴上标点之后的。 */
  c0: number;
  c1: number;
}

/**
 * 以正文为准合并引擎的词（见文件头）。`language` 是断言或猜出的语言（日、韩等按词典分词插值），`durationSec` 是这一块的长度。
 */
export function reconcileWords(
  text: string,
  words: readonly AudioCppWord[],
  language: string | null,
  durationSec: number,
): OutWord[] {
  const chars = Array.from(text);
  const kept: number[] = [];
  chars.forEach((char, index) => {
    if (KEPT.test(char)) kept.push(index);
  });
  const stream = kept.map((index) => fold(chars[index]!));

  // 1. 引擎的词按顺序在正文里向后找。
  const matched: Unit[] = [];
  let cursor = 0;
  for (const word of words) {
    const needle = Array.from(word.text).filter((char) => KEPT.test(char)).map(fold);
    if (needle.length === 0 || !(word.end >= word.start)) continue;
    const at = find(stream, needle, cursor, Math.min(stream.length, cursor + SEARCH_WINDOW + needle.length));
    if (at < 0) continue;
    matched.push({ k0: at, k1: at + needle.length, time: { start: word.start, end: word.end }, c0: 0, c1: 0 });
    cursor = at + needle.length;
  }
  if (matched.length === 0) return [];

  // 2. 中间与两头没有词的字成段。
  const units: Unit[] = [];
  let next = 0;
  for (const unit of matched) {
    if (unit.k0 > next) units.push({ k0: next, k1: unit.k0, time: null, c0: 0, c1: 0 });
    units.push(unit);
    next = unit.k1;
  }
  if (next < stream.length) units.push({ k0: next, k1: stream.length, time: null, c0: 0, c1: 0 });

  // 3. 每段在正文里的范围：后面贴着的标点并进前一段，前面贴着的（空格之后的引号、括号）并进后一段。
  for (const unit of units) {
    unit.c0 = kept[unit.k0]!;
    unit.c1 = kept[unit.k1 - 1]! + 1;
  }
  units.forEach((unit, index) => {
    const limit = units[index + 1]?.c0 ?? chars.length;
    while (unit.c1 < limit && !KEPT.test(chars[unit.c1]!) && !/\s/u.test(chars[unit.c1]!)) unit.c1++;
  });
  units.forEach((unit, index) => {
    const limit = index > 0 ? units[index - 1]!.c1 : 0;
    while (unit.c0 > limit && !KEPT.test(chars[unit.c0 - 1]!) && !/\s/u.test(chars[unit.c0 - 1]!)) unit.c0--;
  });
  const joined = joinPieces(units, chars);
  const textOf = (unit: Unit) => chars.slice(unit.c0, unit.c1).join('').trim();

  // 4. 时间：对上的词用引擎的；漏掉的字插进空隙。
  const out: OutWord[] = [];
  /** 上一个输出的、用引擎时间的词在 `out` 里的位置与它的段。 */
  let lastTimed: { index: number; unit: Unit } | null = null;
  joined.forEach((unit, index) => {
    const body = textOf(unit);
    if (unit.time) {
      const { start, end } = unit.time;
      if (/\s/u.test(body)) {
        out.push(...estimated(body, language, start, end));
      } else if (unit.partial) {
        out.push({ start, end, text: body, estimated: true });
      } else {
        out.push({ start, end, text: body });
        lastTimed = { index: out.length - 1, unit };
      }
      return;
    }
    const letters = unit.k1 - unit.k0;
    const before = out.at(-1);
    const after = joined.slice(index + 1).find((u) => u.time)?.time ?? null;
    let start = before ? before.end : Math.max(0, (after?.start ?? 0) - letters * EDGE_SEC_PER_CHAR);
    const end = after ? after.start : Math.min(Math.max(durationSec, start), start + letters * EDGE_SEC_PER_CHAR);
    let gapText = body;
    if (end - start < letters * MIN_SEC_PER_CHAR && lastTimed && lastTimed.index === out.length - 1) {
      // 空隙太短：连同前一个词一起按字符长度重新插值。
      const previous = out.pop()!;
      start = previous.start;
      gapText = chars.slice(lastTimed.unit.c0, unit.c1).join('').trim();
      lastTimed = null;
    }
    out.push(...estimated(gapText, language, start, Math.max(start, end)));
  });
  return out;
}

/**
 * 正文里紧挨着、交界两边都不是中日文的段并成一段（见文件头）。时间取对上的各段的首尾；全是漏掉的字时仍是 null。
 */
function joinPieces(units: readonly Unit[], chars: readonly string[]): Unit[] {
  const out: Unit[] = [];
  for (const unit of units) {
    const previous = out.at(-1);
    if (!previous || previous.c1 !== unit.c0 || isCjk(chars[previous.c1 - 1]!) || isCjk(chars[unit.c0]!)) {
      out.push({ ...unit });
      continue;
    }
    const time =
      previous.time && unit.time
        ? { start: previous.time.start, end: unit.time.end }
        : (previous.time ?? unit.time);
    out[out.length - 1] = {
      k0: previous.k0,
      k1: unit.k1,
      c0: previous.c0,
      c1: unit.c1,
      time: time ? { ...time } : null,
      partial: previous.partial || unit.partial || (time !== null && (!previous.time || !unit.time)),
    };
  }
  return out;
}

function estimated(text: string, language: string | null, start: number, end: number): OutWord[] {
  return estimateWords(text, language, start, end).map((w) => ({ start: w.start, end: w.end, text: w.text, estimated: true }));
}

function fold(char: string): string {
  return char.normalize('NFKC').toLowerCase();
}

/** `needle` 在 `stream[from, to)` 里第一次出现的位置；没有时 −1。 */
function find(stream: readonly string[], needle: readonly string[], from: number, to: number): number {
  outer: for (let at = from; at + needle.length <= to; at++) {
    for (let i = 0; i < needle.length; i++) if (stream[at + i] !== needle[i]) continue outer;
    return at;
  }
  return -1;
}

/**
 * 按文字猜语言（引擎不报告识别出的语言，Model Worker 协议规范 §4.4）：只认得出文字本身就分得清的几种，且要在 `languages`
 * 里——假名是日语，谚文是韩语，汉字（没有假名）是中文，阿拉伯字母、希腊字母，带越南语专用字母（ă、đ、ơ、ư）的拉丁字母是
 * 越南语。别的拉丁字母语言靠文字分不准，返回 null（结果的语言是 `unknown`，与在线的 Cohere 相同）。
 */
export function guessTranscriptLanguage(text: string, languages: readonly string[]): string | null {
  const counts = { kana: 0, hangul: 0, han: 0, arabic: 0, greek: 0, latin: 0, vietnamese: 0, letters: 0 };
  for (const char of text) {
    if (!/\p{L}/u.test(char)) continue;
    counts.letters++;
    const c = char.codePointAt(0)!;
    if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff)) counts.kana++;
    else if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f)) counts.hangul++;
    else if (isHanIdeograph(char)) counts.han++;
    else if (/\p{Script=Arabic}/u.test(char)) counts.arabic++;
    else if (/\p{Script=Greek}/u.test(char)) counts.greek++;
    else if (/\p{Script=Latin}/u.test(char)) {
      counts.latin++;
      // 越南语专用的字母：đ，带角（ơ、ư，分解后是 U+031B）与带短音符的 a（ă），连同叠加的声调。
      const parts = char.normalize('NFD');
      if (char === 'đ' || char === 'Đ' || parts.includes('\u031B') || /^[aA]\u0306/u.test(parts)) counts.vietnamese++;
    }
  }
  if (counts.letters === 0) return null;
  const share = (n: number) => n / counts.letters;
  let guess: string | null = null;
  if (counts.kana > 0 && share(counts.kana + counts.han) > 0.5 && share(counts.kana) >= 0.05) guess = 'ja';
  else if (share(counts.hangul) > 0.5) guess = 'ko';
  else if (share(counts.han) > 0.5) guess = 'zh';
  else if (share(counts.arabic) > 0.5) guess = 'ar';
  else if (share(counts.greek) > 0.5) guess = 'el';
  else if (share(counts.latin) > 0.5 && counts.vietnamese / counts.latin >= 0.02) guess = 'vi';
  return guess !== null && languages.includes(guess) ? guess : null;
}
