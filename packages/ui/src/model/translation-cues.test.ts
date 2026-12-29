import { describe, expect, it } from 'vitest';
import { TRANSLATION_CAPTION_EXTENSION } from '@baocut/caption-cues';
import type { CaptionItem, DocumentRecord, Sequence, Track, VideoItem } from '@baocut/protocol';
import { captionChips } from './caption-tracks.ts';
import {
  compareOptions,
  followCompare,
  speechOf,
  derivedFrom,
  pairedOriginal,
  pairedTranslation,
  sharedCaptionStyle,
  translationCaptionOperations,
  unbuiltOriginals,
} from './translation-cues.ts';

const base = { enabled: true, locked: false, paintOrder: 0, followPolicy: { kind: 'sequence-fixed' as const } };

function video(id: string, fromFrame: number, durationFrames: number, sourceIn: number): VideoItem {
  return {
    ...base,
    id,
    trackId: 'v1',
    type: 'video',
    span: { fromFrame, durationFrames },
    place: {},
    mode: 'fullscreen',
    assetRef: { id: 'asset', revision: '1' },
    timeMap: { kind: 'linear', sourceIn: { ticks: String(Math.round(sourceIn * 1000)), timescale: 1000 }, rate: { num: 1, den: 1 } },
    fit: 'contain',
    embeddedAudio: { enabled: true, volume: 1 },
  };
}

function caption(id: string, trackId: string, documentId: string, extra: Partial<CaptionItem> = {}): CaptionItem {
  return { ...base, id, trackId, type: 'caption', span: { fromFrame: 0, durationFrames: 300 }, documentId, ...extra };
}

const track = (id: string, order: number, kind: Track['kind'], extra: Partial<Track> = {}): Track => ({
  id,
  order,
  kind,
  locked: false,
  visible: true,
  muted: false,
  solo: { enabled: false, group: 'visual' },
  ...extra,
});

function sequence(items: Sequence['items'], tracks: Track[] = [track('v1', 0, 'visual')]): Sequence {
  return {
    id: 'seq',
    revision: '1',
    name: '主序列',
    fps: { num: 30, den: 1 },
    canvas: { width: 1920, height: 1080, workingSpace: 'srgb', background: '#000000' },
    durationPolicy: { kind: 'derived' },
    tracks,
    items,
    animationBindings: [],
    transitions: [],
    markers: [],
    ducking: [],
  };
}

const doc = (id: string, kind: string, extra: Partial<DocumentRecord> = {}): DocumentRecord => ({
  id,
  kind,
  name: id,
  currentRevision: '1',
  revisions: {},
  ...extra,
});

describe('放到画面上的事务', () => {
  const documents: Record<string, DocumentRecord> = {
    speech: doc('speech', 'speech'),
    trans: doc('trans', 'translation', { sourceDocumentId: 'speech', language: 'en' }),
    orig: doc('orig', 'caption', { sourceDocumentId: 'speech' }),
    srt: doc('srt', 'caption'),
    style: doc('style', 'caption-style'),
  };
  const body = { schema: 'baocut.caption/1', clock: 'source-asset', timescale: 1000, cues: [{ id: 'q-1', start: 1000, end: 2500, text: 'Hi' }] };
  const source = {
    translationDocumentId: 'trans',
    translationRevision: '1',
    speechDocumentId: 'speech',
    speechRevision: '3',
    assetId: 'asset',
    language: 'en',
    name: '译文 · 英语',
  };
  const tracks = [track('v1', 0, 'visual'), track('s1', 1, 'subtitle'), track('s2', 2, 'subtitle')];

  it('双语、原文没有样式：新建一份默认样式，原文与译文一起用上；新轨、文档、实例在同一笔里', () => {
    const seq = sequence([caption('srt-1', 's2', 'srt'), caption('o1', 's1', 'orig'), caption('o2', 's1', 'orig')], tracks);
    // 时间线上没有取用这个素材的实例：不写作用实例，区间盖住第一条到最后一条。
    const chips = captionChips(seq, documents);
    const paired = pairedOriginal(chips, documents, 'speech');
    expect(paired?.documentId).toBe('orig');
    const ops = translationCaptionOperations(seq, body, { ...source, bilingual: true }, paired);
    expect(ops.map((op) => op.type)).toEqual(['addTrack', 'putDocument', 'putDocument', 'setCaptionStyle', 'setCaptionStyle', 'insertItems']);
    expect(ops[0]).toMatchObject({ kind: 'subtitle', ref: 'translation-track', name: '译文 · 英语' });
    expect(ops[1]).toMatchObject({
      kind: 'caption',
      language: 'en',
      sourceAsset: { assetId: 'asset' },
      sourceDocument: { documentId: 'trans' },
      summary: { cueCount: 1 },
      extensions: { [TRANSLATION_CAPTION_EXTENSION]: { translationDocumentId: 'trans', speechRevision: '3', assetId: 'asset' } },
    });
    expect(ops[2]).toMatchObject({ kind: 'caption-style', ref: 'translation-style' });
    expect(ops.slice(3, 5).map((op) => (op as { itemId: string }).itemId)).toEqual(['o1', 'o2']);
    expect(ops[5]).toMatchObject({
      items: [{ type: 'caption', documentRef: 'translation-caption', trackRef: 'translation-track', styleDocumentRef: 'translation-style', span: { fromFrame: 30, durationFrames: 45 } }],
    });
    expect((ops[5] as { items: object[] }).items[0]).not.toHaveProperty('scopeItemIds');
  });

  it('素材时钟：作用实例是时间线上取用这个素材的实例，区间盖住它们（同生成的原文字幕）', () => {
    const seq = sequence([video('b', 90, 60, 5), video('a', 0, 30, 0)], tracks);
    const ops = translationCaptionOperations(seq, body, { ...source, bilingual: false }, null);
    expect(ops.at(-1)).toMatchObject({ items: [{ scopeItemIds: ['a', 'b'], span: { fromFrame: 0, durationFrames: 150 } }] });
  });

  it('双语、原文有样式：共用它；原文被拿下的放回来', () => {
    const seq = sequence([caption('o1', 's1', 'orig', { styleDocumentId: 'style', enabled: false })], tracks);
    const paired = pairedOriginal(captionChips(seq, documents), documents, 'speech');
    const ops = translationCaptionOperations(seq, body, { ...source, bilingual: true }, paired);
    expect(ops.map((op) => op.type)).toEqual(['addTrack', 'putDocument', 'updateItem', 'insertItems']);
    expect(ops[2]).toMatchObject({ itemId: 'o1', enabled: true });
    expect(ops[3]).toMatchObject({ items: [{ styleDocumentId: 'style' }] });
  });

  it('只看译文：原文从画面上拿下（不删）；锁住的原文不动', () => {
    const seq = sequence([caption('o1', 's1', 'orig')], tracks);
    const paired = pairedOriginal(captionChips(seq, documents), documents, 'speech');
    const ops = translationCaptionOperations(seq, body, { ...source, bilingual: false }, paired);
    expect(ops.map((op) => op.type)).toEqual(['addTrack', 'putDocument', 'updateItem', 'insertItems']);
    expect(ops[2]).toMatchObject({ itemId: 'o1', enabled: false });
    expect((ops[3] as { items: object[] }).items[0]).not.toHaveProperty('styleDocumentRef');

    const locked = sequence([caption('o1', 's1', 'orig', { locked: true })], tracks);
    const lockedPair = pairedOriginal(captionChips(locked, documents), documents, 'speech');
    expect(translationCaptionOperations(locked, body, { ...source, bilingual: true }, lockedPair).map((op) => op.type)).toEqual([
      'addTrack',
      'putDocument',
      'insertItems',
    ]);
  });

  it('配对：同一份转写生成的优先，其次画面上的第一条原文；只认从这份译文生成的字幕', () => {
    const seq = sequence([caption('srt-1', 's2', 'srt')], tracks);
    expect(pairedOriginal(captionChips(seq, documents), documents, 'speech')?.documentId).toBe('srt');
    expect(pairedOriginal([], documents, 'speech')).toBeNull();
    const ours = doc('cap', 'caption', { sourceDocumentId: 'trans', extensions: { [TRANSLATION_CAPTION_EXTENSION]: { translationDocumentId: 'trans' } } });
    expect(derivedFrom(ours, 'trans')).toBe(true);
    expect(derivedFrom(doc('cap2', 'caption', { sourceDocumentId: 'trans' }), 'trans')).toBe(false);
  });
});

describe('只有译文字幕时用转写建原文层（虚线「原文」chip）', () => {
  const documents: Record<string, DocumentRecord> = {
    speech: doc('speech', 'speech', { sourceAssetId: 'asset', name: '访谈.mp4' }),
    trans: doc('trans', 'translation', { sourceDocumentId: 'speech', language: 'en' }),
    enCap: doc('enCap', 'caption', { sourceDocumentId: 'trans', language: 'en' }),
    orig: doc('orig', 'caption', { sourceDocumentId: 'speech' }),
    old: doc('old', 'speech', { sourceAssetId: 'asset' }),
  };
  const tracks = [track('v1', 0, 'visual'), track('s1', 1, 'subtitle'), track('s2', 2, 'subtitle')];

  it('译文字幕顺着派生找到的转写没有原文字幕：列出它，配上那条译文；没有译文字幕的旧转写不列', () => {
    const seq = sequence([caption('e1', 's1', 'enCap', { styleDocumentId: 'style' })], tracks);
    const chips = captionChips(seq, documents);
    expect(unbuiltOriginals(chips, documents)).toEqual([
      { speechDocumentId: 'speech', assetId: 'asset', name: '访谈.mp4', translation: expect.objectContaining({ documentId: 'enCap' }) },
    ]);
    expect(pairedTranslation(chips, documents, 'speech')?.documentId).toBe('enCap');
    expect(pairedTranslation(chips, documents, 'old')).toBeNull();
  });

  it('原文字幕已经有了（拿下的也算）：不列', () => {
    const seq = sequence([caption('e1', 's1', 'enCap'), caption('o1', 's2', 'orig', { enabled: false })], tracks);
    expect(unbuiltOriginals(captionChips(seq, documents), documents)).toEqual([]);
  });

  it('共用样式：译文有样式就用它；没有就新建一份，译文一起换上；译文锁住且没样式时各用各的', () => {
    const styled = captionChips(sequence([caption('e1', 's1', 'enCap', { styleDocumentId: 'style' })], tracks), documents)[0]!;
    expect(sharedCaptionStyle(sequence([], tracks), styled)).toEqual({ operations: [], style: { styleDocumentId: 'style' } });

    const bare = captionChips(sequence([caption('e1', 's1', 'enCap')], tracks), documents)[0]!;
    const fresh = sharedCaptionStyle(sequence([], tracks), bare);
    expect(fresh.operations.map((op) => op.type)).toEqual(['putDocument', 'setCaptionStyle']);
    expect(fresh.operations[1]).toMatchObject({ itemId: 'e1', styleDocument: { ref: 'original-style' } });
    expect(fresh.style).toEqual({ styleDocumentRef: 'original-style' });

    const locked = captionChips(sequence([caption('e1', 's1', 'enCap', { locked: true })], tracks), documents)[0]!;
    expect(sharedCaptionStyle(sequence([], tracks), locked)).toEqual({ operations: [], style: null });
  });
});

describe('对照条跟着校对中的那段', () => {
  const record = (id: string, kind: string, extra: Partial<DocumentRecord> = {}): DocumentRecord => ({ id, kind, name: id, currentRevision: '1', revisions: {}, ...extra });
  const documents: Record<string, DocumentRecord> = {
    sa: record('sa', 'speech'),
    sb: record('sb', 'speech'),
    ta: record('ta', 'translation', { language: 'zh-CN', sourceDocumentId: 'sa' }),
    tb: record('tb', 'translation', { language: 'zh-CN', sourceDocumentId: 'sb' }),
    tb2: record('tb2', 'translation', { language: 'zh-CN', sourceDocumentId: 'sb' }),
    ja: record('ja', 'translation', { language: 'ja', sourceDocumentId: 'sa' }),
    ca: record('ca', 'caption', { sourceDocumentId: 'sa' }),
    cta: record('cta', 'caption', { sourceDocumentId: 'ta' }),
  };
  const translations = [documents.ta!, documents.tb!, documents.tb2!, documents.ja!];

  it('字幕文档追到转写：原文直接、译文隔一层；导入的追不到', () => {
    expect(speechOf('ca', documents)).toBe('sa');
    expect(speechOf('cta', documents)).toBe('sa');
    expect(speechOf('missing', documents)).toBeNull();
  });

  it('每门语言只列与这段同源的；这段没有时列正在对照的；同源重翻的都列', () => {
    expect(compareOptions(translations, 'sa', null).map((d) => d.id)).toEqual(['ta', 'ja']);
    expect(compareOptions(translations, 'sb', null).map((d) => d.id)).toEqual(['tb', 'tb2', 'ja']);
    expect(compareOptions(translations, 'sx', documents.tb!).map((d) => d.id)).toEqual(['tb', 'tb2', 'ja']);
    expect(compareOptions(translations, null, null).map((d) => d.id)).toEqual(['ta', 'ja']);
  });

  it('换段时同一门语言跟过去；已同源或这段没有这门时不动', () => {
    expect(followCompare(translations, 'sb', documents.ta!)?.id).toBe('tb');
    expect(followCompare(translations, 'sa', documents.ta!)).toBeNull();
    expect(followCompare(translations, 'sb', documents.ja!)).toBeNull();
    expect(followCompare(translations, null, documents.ta!)).toBeNull();
  });
});
