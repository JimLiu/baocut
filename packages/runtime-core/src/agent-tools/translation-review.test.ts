import { describe, expect, it } from 'vitest';
import { reviewPage, type ReviewRow } from './translation-review.ts';

const row = (number: number, text: string, translated: string, speaker: string | null = null, pieces = [text]): ReviewRow => ({
  sentence: { number, text, speaker, budget: null, pieces },
  text: translated,
});

describe('译完通读的一页', () => {
  const rows = [
    row(3, 'I wish.', '但愿如此。', 'Ann'),
    row(4, 'We kept it wide, and then we cut.', '我们先保持广角，再切。', 'Ann', ['We kept it wide,', 'and then we cut.']),
    row(7, 'Thank you.', '谢谢。', 'Bo'),
  ];

  it('原文带分片标记，译文在下一行；换人时写名字；说明只改会看错的', () => {
    const page = reviewPage(rows, true, 9);
    expect(page.next).toBeNull();
    expect(page.lines[0]).toMatch(/^Read the translation through once against its source \(3–7 of 9\), .+Leave wording and length alone, .+; most lines need nothing\./);
    expect(page.lines.slice(1)).toEqual([
      '',
      '(Ann)',
      '3 I wish.',
      '  = 但愿如此。',
      '4 We kept it wide, ¦ and then we cut.',
      '  = 我们先保持广角，再切。',
      '(Bo)',
      '7 Thank you.',
      '  = 谢谢。',
    ]);
    expect(reviewPage(rows, false, 9).lines).not.toContain('(Ann)');
  });

  it('放不下时分页，至少一句；没有句子时没有行', () => {
    const first = reviewPage(rows, false, 9, 60);
    expect(first.lines[0]).toContain('(3–3 of 9)');
    expect(first.next).toBe(4);
    expect(reviewPage(rows, false, 9, 1)).toMatchObject({ next: 4 });
    expect(reviewPage([], false, 9)).toEqual({ lines: [], next: null });
  });
});
