import { PACK_BYTES, type PackSentence } from './translation-pack.ts';

/**
 * 译完通读（智能体自译对齐设计 §4.9）：整份译完时把原文与译文并排列给智能体，对着读一遍，只改会让人看错意思的。
 *
 * 模型每译几百句总会随机译错几句（谁对谁说、身份、否定的范围、多义词），写答案的规则再细也挡不住；并排读一遍认得出来。
 * 只有纯函数；哪些句子要读由 `translation-tools.ts` 定。给模型看的文字按约定写英文。
 */

/** 通读的一句。 */
export interface ReviewRow {
  sentence: PackSentence;
  text: string;
}

const RULES =
  // i18n-ignore: 给模型的通读说明，｜ 是答案里的记号
  'Fix only what a viewer would understand wrongly: who does what to whom and in what role, a negation, a number, a condition, a hedge lost or added, an idiom translated word by word, a word that means something else here (look at the sentences around it), a sentence that says two things at once, a name written two ways. Leave wording and length alone, and do not make a free translation more literal when it already says what was meant; most lines need nothing. Write a fix as in a pack: the number and the whole new translation, with its ｜ marks.';

/** 从头取一页，按字节上限截，至少一句；`next` 是下一页从哪个编号起，读完时 null。 */
export function reviewPage(rows: readonly ReviewRow[], severalSpeakers: boolean, total: number, limit = PACK_BYTES): { lines: string[]; next: number | null } {
  if (rows.length === 0) return { lines: [], next: null };
  const lines: string[] = [];
  let bytes = 0;
  let speaker: string | null = null;
  let taken = 0;
  for (const { sentence, text } of rows) {
    const turn = severalSpeakers && sentence.speaker && sentence.speaker !== speaker ? [`(${sentence.speaker})`] : [];
    const row = [...turn, `${sentence.number} ${sentence.pieces.join(' ¦ ')}`, `  = ${text}`];
    bytes += Buffer.byteLength(row.join('\n')) + 1;
    if (taken > 0 && bytes > limit) break;
    lines.push(...row);
    speaker = sentence.speaker ?? speaker;
    taken += 1;
  }
  const range = `${rows[0]!.sentence.number}–${rows[taken - 1]!.sentence.number} of ${total}`;
  return {
    lines: [`Read the translation through once against its source (${range}), as an editor who did not write it. ${RULES}`, '', ...lines],
    next: rows[taken]?.sentence.number ?? null,
  };
}
