import { describe, expect, it } from 'vitest';
import { isTranslationBrief, translationShapeProblems } from './translation-document.ts';

/** 译文正文的翻译简报 `brief`（视频格式规范 §5.3）：可选；有就要合形状。 */
describe('译文的 brief', () => {
  const speechRef = { id: 'speech', revision: '1' };
  const body = (extra: Record<string, unknown> = {}) => ({
    schema: 'baocut.translation/2',
    language: 'zh-Hans',
    sourceBasis: { speechRef, sequenceId: 'seq', scopeLineage: [], editViewHash: '' },
    units: [],
    ...extra,
  });

  it('没有 brief、或 brief 合形状时没有问题', () => {
    expect(translationShapeProblems(body(), speechRef)).toEqual([]);
    const brief = { summary: 'A talk about GPUs.', terms: [{ source: 'World Labs', target: 'World Labs' }], notes: 'Casual tone.' };
    expect(translationShapeProblems(body({ brief }), speechRef)).toEqual([]);
    expect(isTranslationBrief({ summary: '', terms: [] })).toBe(true);
  });

  it('形状不对：缺字段、多字段、术语不完整都是问题', () => {
    for (const brief of [
      { terms: [] },
      { summary: 'x', terms: [], extra: 1 },
      { summary: 'x', terms: [{ source: 'a' }] },
      { summary: 'x', terms: [{ source: 'a', target: ' ' }] },
      { summary: 'x', terms: [{ source: 'a', target: 'b', note: 'c' }] },
      { summary: 'x', terms: [], notes: 3 },
      'summary',
    ]) {
      expect(isTranslationBrief(brief)).toBe(false);
      expect(translationShapeProblems(body({ brief }), speechRef)).toHaveLength(1);
    }
  });
});
