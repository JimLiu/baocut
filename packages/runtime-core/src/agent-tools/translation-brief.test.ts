import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from '@baocut/protocol';
import { briefAnchors, patchedBrief, translationBriefProblem } from './translation-brief.ts';

/** 智能体写译文时的翻译简报 `brief`（智能体自译对齐设计 §4.2）。 */
describe('translation brief', () => {
  const brief = { summary: 'A talk.', terms: [{ source: ' World Labs ', target: 'World Labs' }] };
  const documents: Record<string, DocumentRecord> = {
    trans: { id: 'trans', kind: 'translation', name: 'T', language: 'zh-Hans', currentRevision: '1', revisions: {}, sourceDocumentId: 'speech' },
    caption: { id: 'caption', kind: 'caption', name: 'C', currentRevision: '1', revisions: {} },
  };
  const put = (extra: Record<string, unknown>) => ({
    type: 'putDocument',
    kind: 'translation',
    body: { schema: 'baocut.translation/2', language: 'zh-Hans', units: [], ...extra },
  });

  it('putDocument：没有或合形状的 brief 通过，形状不对时给出给模型看的问题', () => {
    expect(translationBriefProblem([put({}), put({ brief })], documents)).toBeNull();
    expect(translationBriefProblem([put({ brief: { summary: 'x' } })], documents)).toMatch(/^putDocument: brief must be/);
  });

  it('patchDocument：只收整体替换或去掉 ["brief"]；别的文档不管', () => {
    const patch = (changes: unknown[], documentId = 'trans') => ({ type: 'patchDocument', documentId, changes });
    expect(translationBriefProblem([patch([{ path: ['brief'], value: brief }])], documents)).toBeNull();
    expect(translationBriefProblem([patch([{ path: ['brief'], remove: true }])], documents)).toBeNull();
    expect(translationBriefProblem([patch([{ path: ['brief', 'summary'], value: 'x' }])], documents)).toMatch(/as a whole/);
    expect(translationBriefProblem([patch([{ path: ['brief'], value: { terms: [] } }])], documents)).toMatch(/brief must be/);
    expect(translationBriefProblem([patch([{ path: ['brief'], value: 1 }], 'caption')], documents)).toBeNull();
  });

  it('术语作双语锚（去掉首尾空白）；补丁里取最后一条整体替换', () => {
    expect(briefAnchors(brief)).toEqual([{ source: 'World Labs', target: 'World Labs' }]);
    expect(briefAnchors({ summary: 'x' })).toEqual([]);
    const later = { summary: 'B', terms: [] };
    expect(patchedBrief([{ path: ['brief'], value: brief }, { path: ['units', { id: 'u' }, 'alignDraft'], value: '' }, { path: ['brief'], value: later }])).toEqual(later);
    expect(patchedBrief([{ path: ['units'], value: [] }])).toBeUndefined();
  });
});
