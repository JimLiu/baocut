/**
 * 字幕文字的字符规则：显示宽度、词怎么拼、中文词边界、句末与从句标点、成对符号。切条、译文切条、改字与字幕文件导出
 * （runtime-core 的 `text-export.ts`）都从这里取。
 */

// ---- 显示宽度与拼词 ----

/** 句末标点（没存句子的转写按它分句）。 */
export const SENTENCE_END = /[.!?\u{3002}\u{ff01}\u{ff1f}\u{2026}]["'\u{201d}\u{2019}\u{ff09})\]]*$/u;
/** 行首不放、前面也不加空格的标点。 */
export const NO_SPACE_BEFORE =
  /^[,.!?;:%)\]}'\u{2019}\u{201d}\u{2026}\u{ff0c}\u{3002}\u{ff01}\u{ff1f}\u{ff1b}\u{ff1a}\u{3001}\u{ff09}\u{300d}\u{300f}\u{3011}\u{300b}]/u;
/** 全角字。 */
export const WIDE =
  /[\u{1100}-\u{115f}\u{2e80}-\u{303e}\u{3041}-\u{33ff}\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{a000}-\u{a4cf}\u{ac00}-\u{d7a3}\u{f900}-\u{faff}\u{fe30}-\u{fe4f}\u{ff00}-\u{ff60}\u{ffe0}-\u{ffe6}\u{20000}-\u{3fffd}]/u;
/** 谚文：显示上是全角，但韩文词之间用空格隔开。 */
export const HANGUL = /[\u{1100}-\u{11ff}\u{3130}-\u{318f}\u{a960}-\u{a97f}\u{ac00}-\u{d7a3}\u{d7b0}-\u{d7ff}]/u;

/** 显示宽度：全角字算 2。 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) width += WIDE.test(char) ? 2 : 1;
  return width;
}

/** 两个词之间要不要空格：西文与韩文的词之间要；挨着汉字、假名、全角符号的不要。 */
const spaced = (char: string) => !WIDE.test(char) || HANGUL.test(char);

/**
 * 词拼成文字：词自带前导空格的（一些识别器的习惯）原样接；否则西文、韩文词之间加空格，汉字、假名与标点前不加。
 * `gaps[i]` 为 true 的词，原来的文字在它前面就有空格（译文里的「的 PR」）：照样加，不按上面的规则猜。
 */
export function joinWords(
  tokens: readonly string[],
  leadingSpaces: boolean,
  glues: readonly boolean[] = [],
  gaps: readonly boolean[] = [],
): string {
  return joinTokens(tokens, leadingSpaces, glues, gaps).text;
}

/** `joinWords` 拼出的文字，与每个词在其中的 [起, 止)（UTF-16 下标；空的词两者相等）。 */
export function joinTokens(
  tokens: readonly string[],
  leadingSpaces: boolean,
  glues: readonly boolean[] = [],
  gaps: readonly boolean[] = [],
): { text: string; spans: Array<[number, number]> } {
  const spans: Array<[number, number]> = [];
  let out = '';
  for (const [index, raw] of tokens.entries()) {
    const token = leadingSpaces ? raw.replace(/\s+/g, ' ') : raw.trim();
    if (leadingSpaces) {
      // 原样接：只收起连着的空白，首尾的去掉。
      const piece = out === '' || out.endsWith(' ') ? token.trimStart() : token;
      const from = out.length + (piece.length - piece.trimStart().length);
      out += piece;
      spans.push([Math.min(from, out.length), out.trimEnd().length]);
      continue;
    }
    if (!token) {
      spans.push([out.length, out.length]);
      continue;
    }
    if (out) {
      const space = gaps[index] || (!glues[index] && spaced([...out].at(-1)!) && spaced([...token][0]!) && !NO_SPACE_BEFORE.test(token));
      if (space) out += ' ';
    }
    spans.push([out.length, out.length + token.length]);
    out += token;
  }
  return { text: leadingSpaces ? out.trimEnd() : out, spans };
}

// ---- 数字单元 ----

// i18n-ignore-start: 数字、量词与单位（语言处理，不是显示文案）
const CJK_NUMERAL = '零〇一二两兩三四五六七八九十百千万萬亿億几幾半';
const MAGNITUDE = '十百千万萬亿億%％';
/** 紧跟在数字后面、和它读成一个量的字：量词、时间、货币与度量单位（中文简繁、日文）。 */
const COUNTER =
  '个個箇位名人只隻条條张張件台臺部本册冊次遍回趟场場年月日号號天周週岁歲歳点點时時分秒元块塊毛角倍成页頁章节節行句字词詞段篇集期季届屆层層楼樓度米公克斤吨噸升种種类類款项項步轮輪组組批排对對双雙套辆輛艘栋棟户戶家所间間把支枝颗顆粒片滴瓶杯碗盒包袋箱代版级級档檔匹群小美英円つヶヵ개명번년월일시분초원만억살권장대잔병회층배';
const DIGITS = '\\d+(?:[.,:]\\d+)*(?:[kKmMbB](?![\\p{L}\\p{N}])| (?:hundred|thousand|million|billion|trillion|percent)(?!\\p{L}))?';
const QUANTITY = `(?:[${CJK_NUMERAL}]+分之 ?)?(?:${DIGITS}|[${CJK_NUMERAL}]+)(?: ?[${MAGNITUDE}]+)?`;
const NUMBER_UNIT = new RegExp(
  `第? ?${QUANTITY}(?:(?: ?[到至\\-–—~～] ?| to )第? ?${QUANTITY})*(?: ?[多余餘来來]?[${COUNTER}])?`,
  'gu',
);
// i18n-ignore-end

/**
 * 文字里读成一个整体的数字（UTF-16 下标的 [起, 止)）：数字连同后面的量词或单位（`3 个`、`300 万`、`20%`、`20K`、`3 million`、
 * `2024 年`）、数字范围（`2 到 3 万`、`20-30`、`3 to 5`）、约数（`三四十个`）、序数（`第 3 章`）与分数（`百分之 30`）。切字幕条与折行都不切在它中间：行尾只剩
 * 「2 到」时，读到的是另一个数。名字里的数字（`A320`、`GPT-4`）与单独一个「一」「半」「几」不算。只列两个字以上的。
 */
export function numberUnits(value: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const match of value.matchAll(NUMBER_UNIT)) {
    const unit = match[0].trimStart();
    const start = match.index + match[0].length - unit.length;
    if ([...unit].length < 2 || /[\p{Script=Latin}\p{N}]$|[\p{Script=Latin}\p{N}][-._/]$/u.test(value.slice(0, start))) continue;
    out.push([start, start + unit.length]);
  }
  return out;
}

/** 位置 `at` 在某个数字单元里面（不在两端）时，是这个单元的起点；不在时 -1。 */
export function numberUnitAt(units: ReadonlyArray<readonly [number, number]>, at: number): number {
  return units.find(([from, to]) => from < at && at < to)?.[0] ?? -1;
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
export const CLOSERS = new Set(['”', '"', '’', "'", '」', '』', '）', ')', ']', '》']);
export const TERMINAL = new Set(['。', '．', '.', '？', '?', '！', '!', '…']);
export const CLAUSE_END = new Set([',', ';', ':', '—', '–', '，', '；', '：', '、']);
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
export function pairedSpans(chars: readonly string[]): Array<[number, number]> {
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
export function pairInteriorGaps(chars: readonly string[], maxChars: number): boolean[] {
  const out = chars.map(() => false);
  for (const [open, close] of pairedSpans(chars)) {
    if (displayWidth(chars.slice(open, close + 1).join('')) > maxChars) continue;
    for (let at = open; at < close; at++) out[at] = true;
  }
  return out;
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
