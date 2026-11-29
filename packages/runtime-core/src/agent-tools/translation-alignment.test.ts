import { describe, expect, it } from 'vitest';
import type { DocumentRecord } from '@baocut/protocol';
import { editorWasmAvailable, sha256Hex, sourceSentences } from '@baocut/jobs';
import { fillTranslationAlignments } from './translation-alignment.ts';

/** 智能体写译文时 Runtime 按句子补上的句级对齐（视频格式规范 §5.3）。句子经 editor-wasm 派生，没有构建时跳过。 */

const speechBody = {
  schema: 'baocut.speech/1',
  clock: 'source-asset',
  timescale: 1000,
  speakers: [],
  sentences: null,
  chapters: [],
  words: [
    { id: 'w1', start: 0, end: 400, text: 'Hello' },
    { id: 'w2', start: 400, end: 900, text: 'there.' },
    { id: 'w3', start: 1500, end: 1900, text: 'Good' },
    { id: 'w4', start: 1900, end: 2400, text: 'morning.' },
  ],
};

describe.skipIf(!editorWasmAvailable())('putDocument 译文：补句级对齐', () => {
  const read = sourceSentences(speechBody);
  if ('problem' in read) throw new Error(read.problem);
  const [first, second] = read.sentences;
  const hash = (text: string) => `sha256:${sha256Hex(text)}`;
  const documents: Record<string, DocumentRecord> = {
    speech: { id: 'speech', kind: 'speech', name: '转写', currentRevision: '3', revisions: {} },
    trans: { id: 'trans', kind: 'translation', name: '译文', currentRevision: '1', revisions: {}, sourceDocumentId: 'speech' },
  };
  const reads: Array<[string, string | undefined]> = [];
  const readSpeech = async (documentId: string, revision?: string) => {
    reads.push([documentId, revision]);
    if (documentId !== 'speech') throw new Error('没有这份文档');
    return speechBody;
  };
  const unit = (sentence: { id: string; fingerprint: string }, text: string, extra: Record<string, unknown> = {}) => ({
    id: `t-${sentence.id}`,
    sourceSentenceId: sentence.id,
    sourceFingerprint: sentence.fingerprint,
    naturalText: text,
    alignment: null,
    status: 'draft',
    ...extra,
  });
  const put = (units: unknown[], extra: Record<string, unknown> = {}) => ({
    type: 'putDocument',
    kind: 'translation',
    language: 'zh-Hans',
    sourceDocument: { documentId: 'speech' },
    body: {
      schema: 'baocut.translation/2',
      language: 'zh-Hans',
      sourceBasis: { speechRef: { id: 'speech', revision: '3' }, sequenceId: 'seq', scopeLineage: [], editViewHash: read.editViewHash },
      units,
    },
    ...extra,
  });

  it('alignment 为 null：按句子补成句级对齐，textHash 按译文算；调用方的正文不改', async () => {
    const op = put([unit(first!, '你好。'), unit(second!, '早上好。')]);
    const original = op.body;
    const operations: Record<string, unknown>[] = [op];
    expect((await fillTranslationAlignments(operations, documents, readSpeech)).filled).toBe(2);
    const units = (operations[0]!.body as { units: Array<{ alignment: unknown }> }).units;
    expect(units.map((u) => u.alignment)).toEqual([
      { basis: 'natural', correspondence: 'sentence', blocks: [], sourceWordIds: ['w1', 'w2'], textHash: hash('你好。') },
      { basis: 'natural', correspondence: 'sentence', blocks: [], sourceWordIds: ['w3', 'w4'], textHash: hash('早上好。') },
    ]);
    expect(original.units.every((u) => (u as { alignment: unknown }).alignment === null)).toBe(true);
    expect(reads.at(-1)).toEqual(['speech', '3']);
  });

  it('写了句级对齐：补上 textHash，译文改过时重算；块级的对齐不动', async () => {
    const sentence = { basis: 'natural', correspondence: 'sentence', blocks: [], sourceWordIds: ['w1', 'w2'] };
    const blocks = {
      basis: 'natural',
      correspondence: 'block',
      blocks: [{ id: 'b1' }],
      sourceWordIds: ['w3', 'w4'],
      textHash: 'sha256:old',
    };
    const operations: Record<string, unknown>[] = [
      put([
        unit(first!, '你好。', { alignment: { ...sentence, textHash: 'sha256:old' } }),
        unit(second!, '早上好。', { alignment: blocks }),
      ]),
      put([unit(first!, '嗨。', { alignment: sentence })]),
    ];
    expect((await fillTranslationAlignments(operations, documents, readSpeech)).filled).toBe(2);
    const alignments = operations.map((op) => (op.body as { units: Array<{ alignment: unknown }> }).units.map((u) => u.alignment));
    expect(alignments).toEqual([[{ ...sentence, textHash: hash('你好。') }, blocks], [{ ...sentence, textHash: hash('嗨。') }]]);
  });

  it('核对不上的不补：指纹不同、句子不在、过期的单元；转写读不到时整份不动', async () => {
    const op = put([
      unit(first!, '你好。', { sourceFingerprint: 'other' }),
      unit({ id: 's-gone', fingerprint: '' }, '没了。'),
      unit(second!, '早上好。', { status: 'stale' }),
    ]);
    expect((await fillTranslationAlignments([op], documents, readSpeech)).filled).toBe(0);
    const missing = put([unit(first!, '你好。')], { sourceDocument: { documentId: 'nope' } });
    (missing.body.sourceBasis as { speechRef: { id: string } }).speechRef.id = 'nope';
    expect((await fillTranslationAlignments([missing], documents, readSpeech)).filled).toBe(0);
    expect((missing.body.units[0] as { alignment: unknown }).alignment).toBeNull();
    // 读不到句子时，写了对齐对象却没写 textHash 的照样补上（它只看译文）。
    const sentence = { basis: 'natural', correspondence: 'sentence', blocks: [], sourceWordIds: ['w1', 'w2'] };
    const hashOnly = put([unit(first!, '你好。', { alignment: sentence })], { sourceDocument: { documentId: 'nope' } });
    (hashOnly.body.sourceBasis as { speechRef: { id: string } }).speechRef.id = 'nope';
    expect((await fillTranslationAlignments([hashOnly], documents, readSpeech)).filled).toBe(1);
    expect((hashOnly.body.units[0] as { alignment: unknown }).alignment).toEqual({ ...sentence, textHash: hash('你好。') });
  });

  it('改已有的译文（只给 documentId）：转写从文档头的来源找；记下的版本读不到时读当前版本', async () => {
    const op: Record<string, unknown> = { ...put([unit(first!, '你好。')]), documentId: 'trans' };
    delete op.sourceDocument;
    const body = op.body as { sourceBasis: Record<string, unknown> };
    body.sourceBasis = { ...body.sourceBasis, speechRef: { revision: '2' } };
    let first_ = true;
    const flaky = async (documentId: string, revision?: string) => {
      if (first_ && revision === '2') {
        first_ = false;
        throw new Error('没有这一版');
      }
      return readSpeech(documentId, revision);
    };
    expect((await fillTranslationAlignments([op], documents, flaky)).filled).toBe(1);
    expect(reads.at(-1)).toEqual(['speech', undefined]);
  });

  it('patchDocument 给已有译文追加或替换整条单元（分批写）：同样补；改单元的某个字段、不是译文的文档不动', async () => {
    const append = { path: ['units', { id: `t-${second!.id}` }], value: unit(second!, '早上好。'), beforeId: null };
    const field = { path: ['units', { id: `t-${first!.id}` }, 'naturalText'], value: '嗨。' };
    const op: Record<string, unknown> = { type: 'patchDocument', documentId: 'trans', changes: [field, append] };
    expect((await fillTranslationAlignments([op], documents, readSpeech)).filled).toBe(1);
    const changes = op.changes as Array<{ value: { alignment?: unknown } }>;
    expect(changes[0]).toBe(field);
    expect(changes[1]!.value.alignment).toEqual({
      basis: 'natural',
      correspondence: 'sentence',
      blocks: [],
      sourceWordIds: ['w3', 'w4'],
      textHash: hash('早上好。'),
    });
    expect(append.value.alignment).toBeNull();
    expect(reads.at(-1)).toEqual(['speech', undefined]);
    const notTranslation: Record<string, unknown> = { type: 'patchDocument', documentId: 'speech', changes: [append] };
    expect((await fillTranslationAlignments([notTranslation], documents, readSpeech)).filled).toBe(0);
  });
});

/** 单元带块草稿 `alignDraft`（智能体自译对齐设计 §4.4）：Runtime 经 editor-wasm 验收，落成块对齐或句级，回执带 `alignment`。 */
describe.skipIf(!editorWasmAvailable())('块草稿 alignDraft', () => {
  const words = [
    ['w0', 0, 400, 'alpha'],
    ['w1', 400, 800, 'bravo'],
    ['w2', 800, 1200, 'charlie'],
    ['w3', 1200, 1600, 'delta'],
    ['w4', 1600, 2000, 'echo,'],
    ['w5', 2000, 2400, 'foxtrot'],
    ['w6', 2400, 2800, 'golf'],
    ['w7', 2800, 3200, 'hotel.'],
    ['w8', 3400, 3800, 'Done.'],
  ] as const;
  const speech = {
    schema: 'baocut.speech/1',
    clock: 'source-asset',
    timescale: 1000,
    speakers: [],
    sentences: null,
    chapters: [],
    words: words.map(([id, start, end, text]) => ({ id, start, end, text })),
  };
  const read = sourceSentences(speech);
  if ('problem' in read) throw new Error(read.problem);
  const [long, short] = read.sentences;
  const documents: Record<string, DocumentRecord> = {
    speech: { id: 'speech', kind: 'speech', name: 'Speech', language: 'en', currentRevision: '1', revisions: {} },
    trans: {
      id: 'trans',
      kind: 'translation',
      name: 'Translation',
      language: 'zh-Hans',
      currentRevision: '1',
      revisions: {},
      sourceDocumentId: 'speech',
    },
  };
  const text = '我们用GPU加速了第一段，第二段译文负责完整收尾。';
  const draft = '|alpha..echo,|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。';
  const unit = (sentence: { id: string; fingerprint: string }, naturalText: string, extra: Record<string, unknown> = {}) => ({
    id: `t-${sentence.id}`,
    sourceSentenceId: sentence.id,
    sourceFingerprint: sentence.fingerprint,
    naturalText,
    alignment: null,
    status: 'draft',
    ...extra,
  });
  const put = (units: unknown[]) => ({
    type: 'putDocument',
    kind: 'translation',
    language: 'zh-Hans',
    sourceDocument: { documentId: 'speech' },
    body: {
      schema: 'baocut.translation/2',
      language: 'zh-Hans',
      sourceBasis: { speechRef: { id: 'speech', revision: '1' }, sequenceId: 'seq', scopeLineage: [], editViewHash: read.editViewHash },
      units,
    },
  });
  const translationBody = { schema: 'baocut.translation/2', language: 'zh-Hans', units: [unit(long!, text), unit(short!, '完成。')] };
  const readBody = async (documentId: string) => {
    if (documentId === 'speech') return speech;
    if (documentId === 'trans') return translationBody;
    throw new Error('no such document');
  };
  type Unit = { naturalText: string; alignment: Record<string, unknown> | null; alignDraft?: unknown };

  it('putDocument：落成块对齐，译文按目标语格式化，草稿不进文档；不用切的短句不计', async () => {
    const op = put([unit(long!, text, { alignDraft: draft }), unit(short!, '完成。', { alignDraft: '|Done.|完成。' })]);
    const filled = await fillTranslationAlignments([op], documents, readBody);
    const [first, second] = (op.body as { units: Unit[] }).units;
    expect(first!.naturalText).toBe('我们用 GPU 加速了第一段，第二段译文负责完整收尾。');
    expect(first!.alignment).toMatchObject({
      basis: 'natural',
      correspondence: 'block',
      sourceWordIds: ['w0', 'w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7'],
      split: { aligner: 'agent-lines+anchor/1' },
    });
    expect((first!.alignment!.textHash as string).startsWith('sha256:')).toBe(true);
    expect(second!.alignment).toMatchObject({ correspondence: 'sentence', sourceWordIds: ['w8'] });
    expect([first, second].some((u) => 'alignDraft' in u!)).toBe(false);
    expect(filled).toEqual({ filled: 1, alignment: { blockAligned: 1, sentenceLevel: 0, issues: [] } });
  });

  it('草稿有问题：单元落成句级，回执写明是哪个单元、什么原因；没有草稿的写入没有回执', async () => {
    const bad = '|alpha..zulu|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。';
    const op = put([unit(long!, text, { alignDraft: bad })]);
    const filled = await fillTranslationAlignments([op], documents, readBody);
    const [only] = (op.body as { units: Unit[] }).units;
    expect(only!.naturalText).toBe(text);
    expect(only!.alignment).toMatchObject({ correspondence: 'sentence', blocks: [] });
    expect(filled.alignment).toMatchObject({ blockAligned: 0, sentenceLevel: 1 });
    expect(filled.alignment!.issues).toEqual([
      expect.objectContaining({ unitId: `t-${long!.id}`, sourceSentenceId: long!.id, code: 'anchor-unresolved' }),
    ]);
    expect(filled.alignment!.issues[0]!.message).toContain('|alpha..zulu|');
    expect((await fillTranslationAlignments([put([unit(long!, text)])], documents, readBody)).alignment).toBeNull();
  });

  it('核对不上的单元（指纹不同）：去掉草稿、计为句级，不验收', async () => {
    const op = put([unit(long!, text, { sourceFingerprint: 'other', alignDraft: draft })]);
    const filled = await fillTranslationAlignments([op], documents, readBody);
    const [only] = (op.body as { units: Unit[] }).units;
    expect('alignDraft' in only!).toBe(false);
    expect(only!.alignment).toBeNull();
    expect(filled.alignment).toEqual({ blockAligned: 0, sentenceLevel: 1, issues: [] });
  });

  it('patchDocument 整条单元带草稿：同样验收', async () => {
    const append = { path: ['units', { id: `t-${long!.id}` }], value: unit(long!, text, { alignDraft: draft }), beforeId: null };
    const op: Record<string, unknown> = { type: 'patchDocument', documentId: 'trans', changes: [append] };
    const filled = await fillTranslationAlignments([op], documents, readBody);
    const value = (op.changes as Array<{ value: Unit }>)[0]!.value;
    expect(value.alignment).toMatchObject({ correspondence: 'block' });
    expect('alignDraft' in value).toBe(false);
    expect(filled.alignment).toEqual({ blockAligned: 1, sentenceLevel: 0, issues: [] });
  });

  it('只补草稿（["units", {id}, "alignDraft"]）：按当前译文验收，换成改 alignment 与 naturalText 的修改', async () => {
    const id = `t-${long!.id}`;
    const op: Record<string, unknown> = { type: 'patchDocument', documentId: 'trans', changes: [{ path: ['units', { id }, 'alignDraft'], value: draft }] };
    const filled = await fillTranslationAlignments([op], documents, readBody);
    const changes = op.changes as Array<{ path: unknown[]; value: unknown }>;
    expect(changes.map((c) => c.path)).toEqual([
      ['units', { id }, 'naturalText'],
      ['units', { id }, 'alignment'],
    ]);
    expect(changes[0]!.value).toBe('我们用 GPU 加速了第一段，第二段译文负责完整收尾。');
    expect(changes[1]!.value).toMatchObject({ correspondence: 'block', split: { aligner: 'agent-lines+anchor/1' } });
    expect(filled.alignment).toEqual({ blockAligned: 1, sentenceLevel: 0, issues: [] });
  });

  it('只补草稿但没落成：草稿修改去掉，一笔里只剩它时留一条把对齐写回原值的修改', async () => {
    const id = `t-${long!.id}`;
    const op: Record<string, unknown> = {
      type: 'patchDocument',
      documentId: 'trans',
      changes: [{ path: ['units', { id }, 'alignDraft'], value: '|alpha..zulu|我们用GPU加速了第一段，|foxtrot..hotel.|第二段译文负责完整收尾。' }],
    };
    const filled = await fillTranslationAlignments([op], documents, readBody);
    expect(op.changes).toEqual([{ path: ['units', { id }, 'alignment'], value: null }]);
    expect(filled.alignment!.issues.map((issue) => issue.code)).toEqual(['anchor-unresolved']);
  });
});
