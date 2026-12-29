import { TRANSLATION_CAPTION_EXTENSION } from '@baocut/caption-cues';
import type { DocumentRecord, EditOperation, Id, Sequence } from '@baocut/protocol';
import { defaultStyleName } from './caption-presets.ts';
import type { CaptionChip } from './caption-tracks.ts';
import { DEFAULT_CAPTION_STYLE } from './property-values.ts';
import { captionPlacement } from './speech-cues.ts';

/**
 * 译文字幕在画面上的那一层（产品设计 S02、架构设计 §10.3）：放到画面上的事务、与原文配对、共用样式、对照的语言。译文怎么切成
 * 字幕条、改一句译文时换哪几条在 `@baocut/caption-cues`（`translationCues`、`retextCaption`）；智能体的 `captions_create`
 * 用同一份切法，它的事务在 `packages/jobs/src/pipelines/caption-layer.ts`，与 `translationCaptionOperations` 相同。
 */

type Json = Record<string, unknown>;

/**
 * 和译文配对的原文字幕：从同一份转写生成的那条；没有时画面上的第一条原文。都没有时 null。
 */
export function pairedOriginal(chips: readonly CaptionChip[], documents: Record<Id, DocumentRecord>, speechDocumentId: Id): CaptionChip | null {
  const originals = chips.filter((chip) => chip.kind === 'original');
  return (
    originals.find((chip) => documents[chip.documentId]?.sourceDocumentId === speechDocumentId) ??
    originals.find((chip) => chip.state !== 'shelved') ??
    null
  );
}

/** 译自这份转写的译文字幕（字幕文档 → 译文文档 → 转写）：画面上的优先；没有时 null。 */
export function pairedTranslation(chips: readonly CaptionChip[], documents: Record<Id, DocumentRecord>, speechDocumentId: Id): CaptionChip | null {
  const translations = chips.filter((chip) => {
    if (chip.kind !== 'translation') return false;
    const translation = documents[documents[chip.documentId]?.sourceDocumentId ?? ''];
    return translation?.sourceDocumentId === speechDocumentId;
  });
  return translations.find((chip) => chip.state !== 'shelved') ?? translations[0] ?? null;
}

/** 有译文字幕、却还没做成原文字幕层的那份转写（轨条的虚线「原文」chip，product-design §5.9「字幕属性」）。 */
export interface UnbuiltOriginal {
  speechDocumentId: Id;
  assetId: Id;
  /** 转写的名字（素材名）。 */
  name: string;
  /** 和它配对的译文字幕：新的原文层与它共用样式，叠成双语。 */
  translation: CaptionChip;
}

/**
 * 翻译时只显示了译文（流程不带双语、原文从没建过字幕层）：译文字幕顺着派生找到的转写，若没有任何原文字幕派生自它
 * （拿下的也算建过——它有自己的放回 chip），就是一份「还没建」的原文。只认有译文字幕的转写：重新转录留下的旧转写不出现。
 */
export function unbuiltOriginals(chips: readonly CaptionChip[], documents: Record<Id, DocumentRecord>): UnbuiltOriginal[] {
  const built = new Set(chips.filter((chip) => chip.kind === 'original').map((chip) => documents[chip.documentId]?.sourceDocumentId));
  const found = new Map<Id, UnbuiltOriginal>();
  for (const chip of chips) {
    if (chip.kind !== 'translation') continue;
    const translation = documents[documents[chip.documentId]?.sourceDocumentId ?? ''];
    const speech = translation?.sourceDocumentId ? documents[translation.sourceDocumentId] : undefined;
    if (!speech || speech.kind !== 'speech' || !speech.sourceAssetId || built.has(speech.id) || found.has(speech.id)) continue;
    const translationChip = pairedTranslation(chips, documents, speech.id) ?? chip;
    found.set(speech.id, { speechDocumentId: speech.id, assetId: speech.sourceAssetId, name: speech.name, translation: translationChip });
  }
  return [...found.values()];
}

const ORIGINAL_STYLE_REF = 'original-style';

/**
 * 新的原文字幕层怎么与配对的译文共用样式（渲染内核按样式文档叠行，共用一份就是双语）：译文有样式就用它的；没有就新建一份
 * 默认样式，译文一起换上。译文锁住且没有样式时不动它（引擎会拒绝），原文用自己的。
 */
export function sharedCaptionStyle(
  sequence: Sequence,
  translation: CaptionChip,
): { operations: EditOperation[]; style: { styleDocumentId: Id } | { styleDocumentRef: string } | null } {
  if (translation.styleDocumentId) return { operations: [], style: { styleDocumentId: translation.styleDocumentId } };
  if (translation.locked) return { operations: [], style: null };
  return {
    operations: [
      { type: 'putDocument', ref: ORIGINAL_STYLE_REF, kind: 'caption-style', name: defaultStyleName(), body: DEFAULT_CAPTION_STYLE },
      ...translation.itemIds.map(
        (itemId): EditOperation => ({ type: 'setCaptionStyle', sequenceId: sequence.id, itemId, styleDocument: { ref: ORIGINAL_STYLE_REF } }),
      ),
    ],
    style: { styleDocumentRef: ORIGINAL_STYLE_REF },
  };
}

export interface TranslationCaptionSource {
  translationDocumentId: Id;
  translationRevision: string;
  speechDocumentId: Id;
  speechRevision: string;
  assetId: Id;
  language: string;
  /** 字幕文档、字幕实例与新轨道的名字。 */
  name: string;
  /** 和原文一起显示（双语）；否则只显示译文，原文从画面上拿下来（不删）。 */
  bilingual: boolean;
}

const TRACK_REF = 'translation-track';
const DOCUMENT_REF = 'translation-caption';
const STYLE_REF = 'translation-style';

/**
 * 把译文放到画面上的一笔事务（撤销一次就全回去）：新建一条字幕轨（一门语言一条），写字幕文档（素材时钟，派生自译文文档，
 * 记下素材与来自哪份译文、转写的哪个版本），放一个字幕实例：作用实例与区间同生成的原文字幕（`captionPlacement`）。
 *
 * 渲染内核按样式文档把字幕叠成一组（`crates/frame-render` 的 `styleDocumentId ?? itemId`），所以：
 * - 双语：和配对的原文共用一份样式——原文有就用它的，没有就新建一份默认样式，原文与译文一起用上；原文被拿下的放回来。
 * - 只看译文：配对的原文从画面上拿下；原文有样式时译文也用它，之后放回原文就自然叠成双语。
 * 配对的原文锁住时不动它（引擎会拒绝），只在它有样式时共用。
 */
export function translationCaptionOperations(
  sequence: Sequence,
  body: Json,
  source: TranslationCaptionSource,
  paired: CaptionChip | null,
): EditOperation[] {
  const cues = Array.isArray(body.cues) ? body.cues : [];
  const operations: EditOperation[] = [
    { type: 'addTrack', sequenceId: sequence.id, kind: 'subtitle', ref: TRACK_REF, name: source.name },
    {
      type: 'putDocument',
      ref: DOCUMENT_REF,
      kind: 'caption',
      name: source.name,
      language: source.language,
      sourceAsset: { assetId: source.assetId },
      sourceDocument: { documentId: source.translationDocumentId },
      body,
      summary: { cueCount: cues.length },
      extensions: {
        [TRANSLATION_CAPTION_EXTENSION]: {
          translationDocumentId: source.translationDocumentId,
          translationRevision: source.translationRevision,
          speechDocumentId: source.speechDocumentId,
          speechRevision: source.speechRevision,
          assetId: source.assetId,
        },
      },
    },
  ];
  const touch = paired && !paired.locked ? paired : null;
  let style: { styleDocumentId: Id } | { styleDocumentRef: string } | null = paired?.styleDocumentId
    ? { styleDocumentId: paired.styleDocumentId }
    : null;
  if (source.bilingual && touch) {
    if (!style) {
      operations.push({ type: 'putDocument', ref: STYLE_REF, kind: 'caption-style', name: defaultStyleName(), body: DEFAULT_CAPTION_STYLE });
      for (const itemId of touch.itemIds) {
        operations.push({ type: 'setCaptionStyle', sequenceId: sequence.id, itemId, styleDocument: { ref: STYLE_REF } });
      }
      style = { styleDocumentRef: STYLE_REF };
    }
    if (touch.state === 'shelved') {
      for (const itemId of touch.itemIds) operations.push({ type: 'updateItem', sequenceId: sequence.id, itemId, enabled: true });
    }
  } else if (!source.bilingual && touch && touch.state !== 'shelved') {
    for (const itemId of touch.itemIds) operations.push({ type: 'updateItem', sequenceId: sequence.id, itemId, enabled: false });
  }
  const { span, scopeItemIds } = captionPlacement(sequence, source.assetId, body);
  operations.push({
    type: 'insertItems',
    sequenceId: sequence.id,
    items: [
      {
        type: 'caption',
        name: source.name,
        span,
        documentRef: DOCUMENT_REF,
        trackRef: TRACK_REF,
        ...(scopeItemIds.length ? { scopeItemIds } : {}),
        ...(style ?? {}),
      },
    ],
  });
  return operations;
}

/** 字幕文档是不是从这份译文生成的（只有这种改译文时跟着改；别人生成的切法不同，不去动）。 */
export function derivedFrom(record: DocumentRecord, translationDocumentId: Id): boolean {
  const ext = record.extensions?.[TRANSLATION_CAPTION_EXTENSION] as { translationDocumentId?: unknown } | undefined;
  return record.kind === 'caption' && record.sourceDocumentId === translationDocumentId && ext?.translationDocumentId === translationDocumentId;
}

/** 一份字幕文档追到的转写文档：原文字幕直接派生自它，译文字幕隔着一份译文；追不到（导入的字幕）是 null。 */
export function speechOf(documentId: Id | undefined, documents: Record<Id, DocumentRecord>): Id | null {
  let record = documentId ? documents[documentId] : undefined;
  for (let hop = 0; record && hop < 4; hop++) {
    if (record.kind === 'speech') return record.id;
    record = record.sourceDocumentId ? documents[record.sourceDocumentId] : undefined;
  }
  return null;
}

/**
 * 对照条的译文选项：纪录片一段素材翻一份时，同一门语言有好几份译文，各译自一段转写。每门语言只列与校对中这段同源的那几份
 * （这段没有这门译文时列正在对照的那几份，再没有取第一段的）；同一段转写重新翻过的几份照旧都列。
 */
export function compareOptions(translations: readonly DocumentRecord[], speechId: Id | null, compared: DocumentRecord | null): DocumentRecord[] {
  const byLanguage = new Map<string, DocumentRecord[]>();
  for (const record of translations) {
    const key = record.language ?? record.id;
    byLanguage.set(key, [...(byLanguage.get(key) ?? []), record]);
  }
  return [...byLanguage.values()].flatMap((records) => {
    const from = (source: Id | undefined) => records.filter((record) => record.sourceDocumentId === source);
    if (new Set(records.map((record) => record.sourceDocumentId)).size < 2) return records;
    for (const source of [speechId, compared?.sourceDocumentId]) {
      const hit = source ? from(source) : [];
      if (hit.length) return hit;
    }
    return from(records[0]!.sourceDocumentId);
  });
}

/** 换着校对另一段时对照跟过去：同一门语言里译自这段转写的那份；正在对照的已经同源、或这段没有这门译文时是 null（留在原处）。 */
export function followCompare(translations: readonly DocumentRecord[], speechId: Id | null, compared: DocumentRecord | null): DocumentRecord | null {
  if (!speechId || !compared || compared.sourceDocumentId === speechId) return null;
  return translations.find((record) => record.language === compared.language && record.sourceDocumentId === speechId) ?? null;
}
