import { clauseEndChar, displayWidth, sentenceEnd } from '@baocut/caption-cues';
import type { TranslationBrief } from '@baocut/jobs';
import { termOccurs } from '@baocut/protocol';

/**
 * 翻译包的文字格式（智能体自译对齐设计 §4.9）：`translations_plan` 排出来给智能体读，`translations_apply` 读它的答案。
 *
 * 包与答案都是一行一句、不是 JSON：`编号 原文` 与 `编号 译文`。原文用 `¦` 标出预计切成几条字幕，译文在对应的地方写 `｜`；
 * 某一片在译文里没有自己的文字时写 `＿`，并进前一片。句子 ID、指纹、版本与对齐都不经智能体的手：编号是句子在转写里的序号，
 * 块草稿 `alignDraft` 由 [`draftOf`] 按两边的分片拼出来，验收仍是 `fillTranslationAlignments` 那一条路。
 *
 * 这里只有纯函数；读写视频在 `translation-tools.ts`。给模型看的文字按约定写英文。
 */

/** 包里的一句原文。 */
export interface PackSentence {
  /** 在转写里的序号，从 1 起。 */
  number: number;
  text: string;
  speaker: string | null;
  /** 整句的阅读预算（显示宽度，一个汉字算 1）；算不出时 null。 */
  budget: number | null;
  /** 按预计的字幕条分的片；放得进一条时只有一片。 */
  pieces: string[];
  /** 原句的词与时间，给 [`finerDraft`] 找断点；没有时不细分。 */
  words?: readonly TimedWord[];
}

/** 一个词的文字与起止（秒）。 */
export interface TimedWord {
  text: string;
  start: number;
  end: number;
}

export interface Term {
  source: string;
  target: string;
}

/** 一包里句子部分的大小上限（UTF-8 字节）：一次工具输出读得完，约 60–90 句英文。 */
export const PACK_BYTES = 12_000;
/** 预算写在行首的门槛：更短的句子很少超。 */
const BUDGET_SHOWN_FROM = 20;
/** 译文比预算宽这么多才提醒：预算是参考，略超读得完。 */
const BUDGET_SLACK = 1.3;
/** 一条字幕放得下的宽度（显示宽度，与切条的 42 格相同）：整句不超过它时不用分片，也不提醒太长。 */
export const ROW_WIDTH = 21;
/** 回执里最多列这么多句要看的。 */
export const MAX_LISTED = 12;

/** 显示宽度，一个汉字算 1。 */
export const readingWidth = (text: string) => displayWidth(text) / 2;

/** `pieces` 提示（带 `¦` 的原句）→ 分片；没有提示时整句一片。 */
export function piecesOf(text: string, hint: string | undefined): string[] {
  const pieces = (hint ?? '').split('¦').map((piece) => piece.trim());
  return pieces.length > 1 && pieces.every((piece) => piece !== '') ? pieces : [text];
}

/** 从 `sentences` 里取一包：按字节上限截，至少一句。 */
export function takePack(sentences: readonly PackSentence[], limit = PACK_BYTES): PackSentence[] {
  let bytes = 0;
  const taken: PackSentence[] = [];
  for (const sentence of sentences) {
    bytes += Buffer.byteLength(sentenceLine(sentence)) + 1;
    if (taken.length > 0 && bytes > limit) break;
    taken.push(sentence);
  }
  return taken;
}

export function sentenceLine(sentence: PackSentence): string {
  const budget = sentence.budget !== null && readingWidth(sentence.text) >= BUDGET_SHOWN_FROM ? ` [${sentence.budget}]` : '';
  return `${sentence.number}${budget} ${sentence.pieces.join(' ¦ ')}`;
}

/** 句子行：说话人换了才写一行 `(名字)`；只有一个人说话时不写。 */
export function sentenceLines(sentences: readonly PackSentence[], severalSpeakers: boolean): string[] {
  const lines: string[] = [];
  let last: string | null = null;
  for (const sentence of sentences) {
    if (severalSpeakers && sentence.speaker && sentence.speaker !== last) {
      lines.push(`(${sentence.speaker})`);
      last = sentence.speaker;
    }
    lines.push(sentenceLine(sentence));
  }
  return lines;
}

/** 写答案的规则，跟在第一包的标题后面。`brief` 里已经有概要时不再要求写。 */
export function answerRules(hasBrief: boolean): string[] {
  return [
    'Answer with one line per sentence, nothing else: the number, a space, the translation. Do not merge, split, skip or reorder sentences.',
    // i18n-ignore: 给模型的翻译包与回执，｜ 与 ＿ 是答案里的记号
    'Where the source has ¦ marks, write ｜ at the matching places so the translation has the same number of parts; write ＿ for a part whose words went into the part before it. Translate the whole sentence naturally first, then place the marks; never reword, repeat or pad a part to make a mark fit, write ＿ there. A mark is not punctuation: write the comma or full stop as well. A translation that fits one caption row (21 full-width or 42 half-width characters) may leave them out.',
    'Write subtitles, not prose: leave out fillers (um, like, you know, I mean), false starts, repeated words, and subjects the viewer can supply. Of two wordings that say the same, take the shorter.',
    'Meaning comes first: keep every hedge, negation, condition, number and name, who did what, and each because, but, if and so, even when that makes the line longer. [n] is the reading budget of the sentence in full-width characters, a guide and not a limit.',
    'Translate figures of speech and trade terms by what they mean here, not word by word. Read the sentences before and after first: who is talking to whom, whose part it is, and what "this", "they" or an image stands for is often clear only from them.',
    hasBrief
      ? 'Keep to the summary and terms below. Add a line "#term source = translation" for a new name or term that must stay consistent.'
      : 'Put these first: "#summary one or two sentences on what the video is about", "#term source = translation" (one line per name or term that must stay consistent), and "#note tone or style" if the user asked for one.',
  ];
}

/** 概要、语气与术语：只列这一包里出现的术语。 */
export function briefLines(brief: TranslationBrief | null, terms: readonly Term[], sentences: readonly PackSentence[]): string[] {
  const text = sentences.map((s) => s.text).join('\n');
  return [
    ...(brief?.summary ? [`#summary ${oneLine(brief.summary)}`] : []),
    ...(brief?.notes ? [`#note ${oneLine(brief.notes)}`] : []),
    ...terms.filter((term) => termOccurs(term.source, text)).map((term) => `#term ${term.source} = ${term.target}`),
  ];
}

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** `源 = 译` 一条一行（也认分号隔开与箭头）；认不出的放在 `bad`。 */
export function parseTerms(text: string): { terms: Term[]; bad: string[] } {
  const terms: Term[] = [];
  const bad: string[] = [];
  for (const raw of text.split(/[\n;；]/)) {
    const line = raw.trim().replace(/^[-*]\s+/, '');
    if (line === '') continue;
    const term = termOf(line);
    if (term) terms.push(term);
    else bad.push(line);
  }
  return { terms, bad };
}

function termOf(line: string): Term | null {
  const match = /^(.+?)\s*(?:=>|->|→|=|＝)\s*(.+)$/.exec(line);
  const source = match?.[1]!.trim() ?? '';
  const target = match?.[2]!.trim() ?? '';
  return source && target ? { source, target } : null;
}

/** 几处给的术语合成一份：同一个原文写法（不分大小写）只留最先给的。 */
export function mergeTerms(...lists: ReadonlyArray<readonly Term[]>): Term[] {
  const seen = new Set<string>();
  return lists.flat().flatMap((term) => {
    const key = term.source.trim().toLowerCase();
    if (key === '' || seen.has(key)) return [];
    seen.add(key);
    return [{ source: term.source.trim(), target: term.target.trim() }];
  });
}

export interface PackAnswer {
  /** 编号 → 译文（分片标记还在）。同一个编号写了几次时取最后一次。 */
  lines: Map<number, string>;
  /** 编号后面写了 `!` 的：确认要用比原来短得多的译文换掉整句（[`shrinkProblem`]）。 */
  confirmed: Set<number>;
  summary: string | null;
  notes: string | null;
  terms: Term[];
  /** 认不出的行：原样报回去，不悄悄丢掉。 */
  unread: string[];
}

/** 读答案。代码围栏、空行与照抄的说话人行跳过；编号后面照抄了 `[预算]`、写了 `.`、`:` 也认。 */
export function parseAnswer(text: string): PackAnswer {
  const answer: PackAnswer = { lines: new Map(), confirmed: new Set(), summary: null, notes: null, terms: [], unread: [] };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || /^(```|---+$|\([^()]*\)$)/.test(line)) continue;
    const tag = /^[#@]\s*(summary|notes?|terms?)\b[:：]?\s*(.*)$/i.exec(line);
    if (tag) {
      const value = tag[2]!.trim();
      const name = tag[1]!.toLowerCase();
      if (value === '') continue;
      if (name === 'summary') answer.summary = value;
      else if (name.startsWith('term')) {
        const term = termOf(value);
        if (term) answer.terms.push(term);
        else answer.unread.push(line);
      } else answer.notes = value;
      continue;
    }
    const sentence = /^(\d{1,6})(!)?(?:\s*[：、]\s*|\s*[.:)]\s+|\s+|(?=\[))(?:\[\d+\]\s*)?(\S.*)$/.exec(line);
    if (sentence) {
      const number = Number(sentence[1]);
      answer.lines.set(number, sentence[3]!.trim());
      if (sentence[2]) answer.confirmed.add(number);
      else answer.confirmed.delete(number);
    } else answer.unread.push(line);
  }
  return answer;
}

const MERGED = /^[＿_]+$/;

/** 一句答案读出来的样子：整句译文，与（分了片时）块草稿。 */
export interface ReadTranslation {
  text: string;
  draft: string | null;
  /** 在 `draft` 的块里再按标点与停顿细分的草稿（[`finerDraft`]）；分不出更细的时 null。 */
  finer: string | null;
}

/**
 * 一句答案对着它的原文读：分片数要与原文的相同；整句放得进一条字幕的可以不分。`{ problem }` 是给模型看的原因，这一句不写。
 */
export function readTranslation(sentence: PackSentence, answer: string, targetLanguage: string): ReadTranslation | { problem: string } {
  const expected = sentence.pieces.length;
  // 有的模型把全角标记写成半角：分片数正好对得上时也认。
  // i18n-ignore: ｜ 是答案里的记号
  const full = answer.split('｜');
  const half = full.length === 1 && expected > 1 ? answer.split('|') : full;
  const parts = (half.length === expected ? half : full).map((part) => part.trim());
  const spoken = parts.filter((part) => part !== '' && !MERGED.test(part));
  if (spoken.length === 0) return { problem: 'the translation is empty' };
  // i18n-ignore: 给模型的翻译包与回执，｜ 与 ＿ 是答案里的记号
  if (parts.length > 1 && parts.some((part) => part === '')) return { problem: 'a part between ｜ marks is empty; write ＿ for a part that went into the one before it' };
  const text = joinParts(spoken, targetLanguage);
  const whole = () => ({ text, draft: null, finer: finerDraft(sentence, [{ from: 0, to: expected, text }]) });
  if (expected === 1) return whole();
  if (parts.length === 1) {
    if (readingWidth(text) <= ROW_WIDTH) return whole();
    // i18n-ignore: 给模型的翻译包与回执，｜ 与 ＿ 是答案里的记号
    return { problem: `the source has ${expected} parts, so the translation needs ${expected - 1} ｜ mark${expected > 2 ? 's' : ''} (＿ for a merged part)` };
  }
  if (parts.length !== expected) return { problem: `the source has ${expected} parts but the translation has ${parts.length}` };
  if (spoken.length === 1) return whole();
  const blocks = blocksOf(parts, targetLanguage);
  return { text, draft: draftOf(blocks.map((block) => ({ source: sentence.pieces.slice(block.from, block.to).join(' '), text: block.text }))), finer: finerDraft(sentence, blocks) };
}

/** 词与词之间不写空格的目标语言。 */
const UNSPACED_TARGET = /^(zh|yue|ja|th|lo|km|my)\b/i;
const LATIN_END = /[\p{sc=Latin}\p{Nd}.,;:!?)%]$/u;
const LATIN_START = /^[\p{sc=Latin}\p{Nd}($]/u;
const HAN_LATIN = /\p{sc=Han}[\p{sc=Latin}\p{Nd}]|[\p{sc=Latin}\p{Nd}]\p{sc=Han}/u;

/** 两片译文之间补什么：按词写空格的语言补一个空格；不写空格的语言里只有西文词之间，与中文的中西文之间补。 */
function seam(before: string, after: string, targetLanguage: string): string {
  if (!UNSPACED_TARGET.test(targetLanguage)) return ' ';
  if (LATIN_END.test(before) && LATIN_START.test(after)) return ' ';
  const mixed = HAN_LATIN.test(`${[...before].at(-1) ?? ''}${[...after][0] ?? ''}`);
  return mixed && /^(zh|yue)\b/i.test(targetLanguage) ? ' ' : '';
}

function joinParts(parts: readonly string[], targetLanguage: string): string {
  return parts.reduce((text, part) => (text === '' ? part : `${text}${seam(text, part, targetLanguage)}${part}`), '');
}

/** 块草稿的转义：与 `lines/1` 的 `escape` 相同（引文里的点另外转义）。 */
const escapeText = (text: string) => text.replace(/[\\|⏸¦]/g, '\\$&');
const escapeQuote = (text: string) => text.replace(/[\\|⏸¦.∅?]/g, '\\$&');

/** 一块译文与它对着的原文片 `[from, to)`。接缝的空格在前一块的末尾，各块连起来就是整句译文。 */
interface Block {
  from: number;
  to: number;
  text: string;
}

/** 分片的译文 → 块；写 `＿` 的片并进前一块，开头的并进后一块。 */
function blocksOf(parts: readonly string[], targetLanguage: string): Block[] {
  const blocks: Block[] = [];
  parts.forEach((part, i) => {
    if (!MERGED.test(part)) blocks.push({ from: blocks.length > 0 ? i : 0, to: i + 1, text: part });
    else if (blocks.length > 0) blocks.at(-1)!.to = i + 1;
  });
  return blocks.map((block, i) => {
    const next = blocks[i + 1];
    return next ? { ...block, text: block.text + seam(block.text, next.text, targetLanguage) } : block;
  });
}

/** 块 → `alignDraft`（`|整段原文|译文块|…`）。 */
const draftOf = (blocks: ReadonlyArray<{ source: string; text: string }>) => blocks.map((block) => `|${escapeQuote(block.source)}|${escapeText(block.text)}`).join('');

/** 译文断点与原文断点的位置（各占这一块的比例）最多差这么多，才算同一处。 */
const SEAM_REACH = 0.25;
/** 原文两个词隔这么久（秒）算停顿。 */
const PAUSE = 0.3;
/** 候选断点按位置差比，标点与停顿各抵掉一点：差不多近时先认标点。 */
const SEAM_CREDIT = { punctuation: 0.18, pause: 0.12 };

/**
 * 一块译文里还有标点断开的几段时，在它对着的原文里找同一处断点，分成更细的块：画面上切条遇到标点就断，断在块中间的那一条只能按
 * 字数估时间。译文断点按它在这一块里的宽度占比，认原文里位置相近的标点或停顿，顺序不交叉；找不到相近的就不分。
 * 拿三个视频里模型自己标的 1,550 处断点对过：与标的相差 0.12 秒以内的从按字数估的 21% 升到 66%，平均差从 0.40 秒降到 0.25 秒。
 */
function finerDraft(sentence: PackSentence, blocks: readonly Block[]): string | null {
  // 并进前一个词之后留下的空词没有文字，不参与。
  const words = (sentence.words ?? []).filter((word) => solid(word.text) !== '');
  const starts = pieceStarts(sentence.pieces, words);
  if (!starts) return null;
  const finer = blocks.flatMap((block) => splitBlock(words.slice(starts[block.from]!, starts[block.to]!), block.text));
  if (finer.length <= blocks.length) return null;
  // 引原文时照整句的原样截，不按词重拼：词与词之间有没有空格各语言不同。有一个词在整句里找不到就不分。
  const quoted: Array<{ source: string; text: string }> = [];
  let cursor = 0;
  for (const block of finer) {
    const from = cursor;
    for (const word of block.words) {
      const at = sentence.text.indexOf(word.text.trim(), cursor);
      if (at < 0) return null;
      cursor = at + word.text.trim().length;
    }
    quoted.push({ source: sentence.text.slice(from, cursor).trim(), text: block.text });
  }
  return draftOf(quoted);
}

const solid = (text: string) => text.replace(/\s+/g, '');

/** 每一片从第几个词开始，末尾另加词数；词拼起来与分片对不上时 null。 */
function pieceStarts(pieces: readonly string[], words: readonly TimedWord[]): number[] | null {
  const starts = [0];
  let at = 0;
  for (const piece of pieces) {
    const want = solid(piece);
    let got = '';
    while (got.length < want.length && at < words.length) got += solid(words[at++]!.text);
    if (got !== want) return null;
    starts.push(at);
  }
  return at === words.length ? starts : null;
}

const endsClause = (token: string) => clauseEndChar(token) !== null || sentenceEnd(token);

function splitBlock(words: readonly TimedWord[], text: string): Array<{ words: readonly TimedWord[]; text: string }> {
  const clauses = clausesOf(text);
  const whole = [{ words, text }];
  if (clauses.length < 2 || words.length < 2) return whole;
  const begin = words[0]!.start;
  const span = words.at(-1)!.end - begin;
  const width = readingWidth(solid(text));
  if (span <= 0 || width <= 0) return whole;
  const seams = words.flatMap((word, n) => {
    if (n === 0) return [];
    const before = words[n - 1]!;
    const credit = endsClause(before.text) ? SEAM_CREDIT.punctuation : word.start - before.end >= PAUSE ? SEAM_CREDIT.pause : 0;
    return credit > 0 ? [{ n, at: (word.start - begin) / span, credit }] : [];
  });
  const found: Array<{ words: readonly TimedWord[]; text: string }> = [];
  let from = 0;
  let waiting = '';
  let done = 0;
  clauses.forEach((clause, i) => {
    waiting += clause;
    done += readingWidth(solid(clause));
    if (i === clauses.length - 1) return;
    const near = seams
      .filter((seam) => seam.n > from && Math.abs(seam.at - done / width) <= SEAM_REACH)
      .map((seam) => ({ n: seam.n, cost: Math.abs(seam.at - done / width) - seam.credit }))
      .sort((a, b) => a.cost - b.cost)[0];
    if (!near) return;
    found.push({ words: words.slice(from, near.n), text: waiting });
    from = near.n;
    waiting = '';
  });
  found.push({ words: words.slice(from), text: waiting });
  return found;
}

/** 译文在标点后面断成几段，连起来就是原文：全角标点后面直接断，半角的要跟着空格（`3.5`、`a,b` 不断）；右引号、右括号跟着前一段。 */
function clausesOf(text: string): string[] {
  return text.match(CLAUSES) ?? [text];
}
// i18n-ignore: 各种文字的句读与右引号
const CLAUSES = /.+?(?:[，；：。！？、…—]+[”’」』》）】]*(?![，；：。！？、…—”’」』》）】])\s*|[,;:.!?]+["”’')\]]*\s+|$)/gsu;

/** 换掉已有译文时，新的比原来窄到这个比例以下的先不写：多半只重交了半句，或为了变短丢了意思。 */
const SHRINK = 0.6;
/** 原来就这么短的不管。 */
const SHRINK_FROM = 8;

/** 用 `text` 换掉已经写好的 `stored` 时的问题；没有时 null。 */
export function shrinkProblem(number: number, stored: string, text: string): string | null {
  const before = readingWidth(stored);
  if (before < SHRINK_FROM || readingWidth(text) >= before * SHRINK) return null;
  return `this would replace the whole sentence, and it is much shorter than what is stored: "${stored}". Send the whole sentence; if the short one really says all of it, write the number as ${number}!`;
}

/** 写进去之后值得再看一眼的地方：术语没照用、一条放不下又比预算宽得多、照抄了原文。没有时 null。 */
export function lookReason(sentence: PackSentence, text: string, terms: readonly Term[]): string | null {
  const reasons: string[] = [];
  for (const term of terms) {
    if (termOccurs(term.source, sentence.text) && !termOccurs(term.target, text)) reasons.push(`term "${term.source}" should read "${term.target}"`);
  }
  const width = Math.ceil(readingWidth(text));
  if (sentence.budget !== null && width > ROW_WIDTH && width > sentence.budget * BUDGET_SLACK) {
    reasons.push(`long for its time: ${width} wide, budget ${sentence.budget}`);
  }
  if (text === sentence.text && sentence.text.split(/\s+/).length > 3) reasons.push('same as the source');
  return reasons.length > 0 ? reasons.join('; ') : null;
}
