import type { DocumentRecord, Id } from '@baocut/protocol';
import { EditorWasmError, agentAlign, type AgentAlignIssueCode, type AgentAlignUnit, type AgentAlignUnitResult } from '@baocut/editor-wasm';
import { EditorWasmUnavailable, sha256Hex, sourceSentences } from '@baocut/jobs';
import { briefAnchors, patchedBrief } from './translation-brief.ts';

/**
 * 智能体写译文时 Runtime 补上的句级对齐（视频格式规范 §5.3，架构设计 §3.5 的 `documents_read`）。
 *
 * 智能体自己翻译时按句子写单元，不做块级对齐；`alignment` 写 null 时，导出要按句子重新派生成员，`captions_create`
 * 切不出时间。`edits_apply` 的 `putDocument` 写 `baocut.translation/2` 时，与 `patchDocument` 给已有译文整条新增或替换单元
 * （`path` 为 `["units", {id}]`、`value` 是单元，分批写长译文时追加的就是这种）时，这里按单元的 `sourceSentenceId` 在它译自的
 * 转写里找到那一句（与 `documents_read` 的 `translationBasis` 同一套规则，经 editor-wasm），把 null 补成句级对齐
 * `{basis:'natural', correspondence:'sentence', blocks:[], sourceWordIds:<那一句的词>, textHash}`；写了对齐却缺
 * `sourceWordIds` 或 `textHash` 的同样补齐，句级、没有块的对齐的 `textHash` 按译文重算。
 *
 * 只补核对得上的：句子在转写里找得到，单元的 `sourceFingerprint` 与那一句的相同（或没写）。过期的单元、找不到的句子、
 * 指纹对不上的不动；转写读不了、句子的 WASM 没有构建时只补写了对齐对象却缺的 `textHash`，其余照原样交给引擎。`textHash` 是 `"sha256:"` 加译文
 * （`naturalText`）的 UTF-8 SHA-256 十六进制，与翻译流程的核对相同。
 *
 * 单元带块草稿 `alignDraft`（`lines/1` 的一行，智能体自译对齐设计 §4.4）时先验收它：核对得上的单元经 editor-wasm 交给字幕与
 * 翻译核心（与翻译流程接受 `lines/1` 草稿同一条路，不调模型），落成的块对齐与按目标语格式化后的 `naturalText` 写回单元；
 * 没落成的保留单元原来的对齐（null 照上面补成句级），原因记进回执的 `alignment.issues`。`alignDraft` 不进文档，处理完一律去掉。
 * 已有译文也可以只补草稿：`patchDocument` 改 `["units", {id}, "alignDraft"]`，按那份译文的当前版本里这个单元的译文验收，
 * 换成改 `alignment`（与格式化后不同时还有 `naturalText`）的修改。
 * 验收时译文简报 `brief` 的术语（同一笔写的，没写时那份译文当前版本里的）作双语术语锚（智能体自译对齐设计 §4.2）。
 */

/** 块草稿没能落成块对齐的一个单元。`message` 是给智能体看的英文。 */
export interface AlignDraftIssue {
  unitId: Id;
  sourceSentenceId: Id;
  code: AgentAlignIssueCode;
  message: string;
}

/** 写入回执的 `alignment`（智能体自译对齐设计 §4.5）：这一笔里带了块草稿的单元的结果。 */
export interface AlignmentReceipt {
  /** 落成块对齐的单元数。 */
  blockAligned: number;
  /** 带了草稿却落成句级（或保留原来对齐）的单元数：`issues` 里的，加上核对不上、没法验收的。译文一行放得下而分不成两块的不算。 */
  sentenceLevel: number;
  issues: AlignDraftIssue[];
}

export interface FilledAlignments {
  /** 补了句级对齐（或 `textHash`、`sourceWordIds`）的单元数。 */
  filled: number;
  /** 有单元带块草稿时才有。 */
  alignment: AlignmentReceipt | null;
}

/** 读转写正文：给了版本时读那一版。读不到时抛出。 */
export type SpeechBodyReader = (documentId: Id, revision?: string) => Promise<unknown>;

type Json = Record<string, unknown>;

const TRANSLATION_V2 = 'baocut.translation/2';

/**
 * 在 `operations`（已经规范化、发给引擎之前）里给译文的 `putDocument` 与 `patchDocument` 的单元验收块草稿、补对齐；返回补了几个单元与草稿的回执。
 * 改动写在新的 `body`、`changes` 对象上（替换 `op.body`、`op.changes`），不改调用方传进来的正文。
 */
export async function fillTranslationAlignments(
  operations: Record<string, unknown>[],
  documents: Readonly<Record<Id, DocumentRecord>>,
  readSpeech: SpeechBodyReader,
): Promise<FilledAlignments> {
  let filled = 0;
  const drafts = new DraftReceipt();
  for (const op of operations) {
    if (op.type === 'patchDocument') {
      filled += await fillPatchedUnits(op, documents, readSpeech, drafts);
      continue;
    }
    if (op.type !== 'putDocument' || op.kind !== 'translation') continue;
    const body = op.body as Json | null | undefined;
    if (!body || typeof body !== 'object' || body.schema !== TRANSLATION_V2 || !Array.isArray(body.units)) continue;
    const speechRef = (body.sourceBasis as { speechRef?: { id?: unknown; revision?: unknown } } | undefined)?.speechRef;
    const speechId =
      stringOf((op.sourceDocument as { documentId?: unknown } | undefined)?.documentId) ??
      stringOf(speechRef?.id) ??
      (typeof op.documentId === 'string' ? (documents[op.documentId]?.sourceDocumentId ?? null) : null);
    // 读不到句子时只补不靠句子的 `textHash`（写了对齐对象却没写它的）。
    const speech = speechId ? await speechOf(readSpeech, speechId, stringOf(speechRef?.revision) ?? undefined) : null;
    const sentences = speech?.sentences ?? new Map();
    const target = stringOf(op.language) ?? stringOf(body.language);
    const anchors = briefAnchors(body.brief);
    const drafted = acceptDrafts(body.units as unknown[], speech, target, speechId ? documents[speechId]?.language : undefined, anchors, drafts);
    let changed = 0;
    const units = drafted.map((raw) => {
      const next = filledUnit(raw, sentences);
      if (next !== raw) changed++;
      return next;
    });
    if (changed || drafted !== body.units) {
      op.body = { ...body, units };
      filled += changed;
    }
  }
  return { filled, alignment: drafts.receipt() };
}

/** 一笔里块草稿的结果，回执用。 */
class DraftReceipt {
  #seen = false;
  #blockAligned = 0;
  #sentenceLevel = 0;
  readonly #issues: AlignDraftIssue[] = [];

  /** 一个带了非空草稿的单元：落成块对齐、落成句级（带原因或没法验收）、不用切。 */
  record(outcome: 'block' | 'sentence' | 'unsplit', issue?: AlignDraftIssue): void {
    this.#seen = true;
    if (outcome === 'block') this.#blockAligned++;
    if (outcome === 'sentence') this.#sentenceLevel++;
    if (issue) this.#issues.push(issue);
  }

  receipt(): AlignmentReceipt | null {
    return this.#seen ? { blockAligned: this.#blockAligned, sentenceLevel: this.#sentenceLevel, issues: [...this.#issues] } : null;
  }
}

type Speech = { body: unknown; sentences: Sentences };

type Anchors = ReadonlyArray<{ source: string; target: string }>;

/** 草稿能不能验收：单元没过期、有译文，句子在转写里找得到且指纹对得上（或没写）。 */
function checkable(unit: Json, sentences: Sentences): boolean {
  if (unit.status === 'stale' || typeof unit.naturalText !== 'string' || unit.naturalText.trim() === '') return false;
  const sentence = typeof unit.sourceSentenceId === 'string' ? sentences.get(unit.sourceSentenceId) : undefined;
  return (
    sentence !== undefined &&
    (typeof unit.sourceFingerprint !== 'string' || unit.sourceFingerprint === '' || unit.sourceFingerprint === sentence.fingerprint)
  );
}

/** 经 editor-wasm 验收一批草稿；WASM 不在、正文不合格式时 null（这些单元按没法验收处理）。 */
function runAgentAlign(
  speech: Speech,
  target: string,
  sourceLanguage: string | undefined,
  anchors: Anchors,
  units: AgentAlignUnit[],
): AgentAlignUnitResult[] | null {
  try {
    return agentAlign({
      speech: speech.body,
      ...(sourceLanguage ? { sourceLanguage } : {}),
      targetLanguage: target,
      units,
      ...(anchors.length ? { anchors } : {}),
    });
  } catch (error) {
    if (error instanceof EditorWasmUnavailable || error instanceof EditorWasmError) return null;
    throw error;
  }
}

/**
 * 整条写入的单元里带 `alignDraft` 的：去掉草稿，核对得上的验收，落成的换上块对齐与格式化后的译文。没有单元带草稿时原样返回同一个数组。
 */
function acceptDrafts(
  units: unknown[],
  speech: Speech | null,
  target: string | null,
  sourceLanguage: string | undefined,
  anchors: Anchors,
  receipt: DraftReceipt,
): unknown[] {
  const drafted = units.flatMap((raw, index) =>
    typeof raw === 'object' && raw !== null && Object.hasOwn(raw, 'alignDraft') ? [index] : [],
  );
  if (!drafted.length) return units;
  const next = [...units];
  const candidates: Array<{ index: number; unit: Json; input: AgentAlignUnit }> = [];
  for (const index of drafted) {
    const { alignDraft, ...unit } = units[index] as Json;
    next[index] = unit;
    if (typeof alignDraft !== 'string' || alignDraft.trim() === '') continue;
    if (!speech || !target || !checkable(unit, speech.sentences) || typeof unit.id !== 'string') {
      receipt.record('sentence');
      continue;
    }
    candidates.push({
      index,
      unit,
      input: { unitId: unit.id, sourceSentenceId: unit.sourceSentenceId as string, naturalText: unit.naturalText as string, alignDraft },
    });
  }
  if (!candidates.length) return next;
  const results = runAgentAlign(speech!, target!, sourceLanguage, anchors, candidates.map((c) => c.input));
  candidates.forEach(({ index, unit, input }, i) => {
    const result = results?.[i];
    if (!result) {
      receipt.record('sentence');
      return;
    }
    const outcome = applyResult(unit, input, result, receipt);
    if (outcome) next[index] = outcome;
  });
  return next;
}

/** 一个单元的验收结果写回单元：落成的换上块对齐与格式化后的译文；没落成的只记回执，单元不变（返回 null）。 */
function applyResult(unit: Json, input: AgentAlignUnit, result: AgentAlignUnitResult, receipt: DraftReceipt): Json | null {
  if (result.alignment) {
    receipt.record('block');
    return { ...unit, naturalText: result.naturalText, alignment: result.alignment };
  }
  if (result.issue) {
    receipt.record('sentence', { unitId: input.unitId, sourceSentenceId: input.sourceSentenceId, ...result.issue });
  } else {
    receipt.record('unsplit');
  }
  return null;
}

/**
 * 已有译文的 `patchDocument`：先处理只改草稿的修改（见 [`patchDraftFields`]），再给整条新增或替换的单元（`path` 为
 * `["units", {id}]`、`value` 是对象）验收草稿、补对齐，都按它译自的转写的当前版本。
 */
async function fillPatchedUnits(
  op: Record<string, unknown>,
  documents: Readonly<Record<Id, DocumentRecord>>,
  readSpeech: SpeechBodyReader,
  receipt: DraftReceipt,
): Promise<number> {
  const record = typeof op.documentId === 'string' ? documents[op.documentId] : undefined;
  if (record?.kind !== 'translation' || !Array.isArray(op.changes)) return 0;
  const sourceLanguage = record.sourceDocumentId ? documents[record.sourceDocumentId]?.language : undefined;
  let speech: Speech | null | undefined;
  const loadSpeech = async () =>
    speech !== undefined ? speech : (speech = record.sourceDocumentId ? await speechOf(readSpeech, record.sourceDocumentId, undefined) : null);
  // 简报的术语：同一笔整体替换了 brief 时用它，否则用那份译文当前版本里的。
  let anchors: Anchors | undefined;
  const loadAnchors = async (): Promise<Anchors> => {
    if (anchors) return anchors;
    const patched = patchedBrief(op.changes as unknown[]);
    if (patched) return (anchors = briefAnchors(patched));
    const current = (await readSpeech(op.documentId as Id).catch(() => null)) as Json | null;
    return (anchors = briefAnchors(current?.brief));
  };
  if ((op.changes as unknown[]).some(draftField)) {
    await patchDraftFields(op, op.documentId as Id, record.language ?? null, await loadSpeech(), sourceLanguage, await loadAnchors(), readSpeech, receipt);
  }
  const whole = (change: unknown): change is Json & { value: Json } => {
    const c = change as Json | null;
    const path = c?.path;
    return (
      Array.isArray(path) &&
      path.length === 2 &&
      path[0] === 'units' &&
      typeof path[1] === 'object' &&
      path[1] !== null &&
      typeof c!.value === 'object' &&
      c!.value !== null &&
      !Array.isArray(c!.value)
    );
  };
  if (!(op.changes as unknown[]).some(whole)) return 0;
  const loaded = await loadSpeech();
  const sentences = loaded?.sentences ?? new Map();
  const wholeChanges = (op.changes as unknown[]).filter(whole);
  const values = wholeChanges.map((change) => change.value);
  const hasDraft = values.some((value) => Object.hasOwn(value, 'alignDraft'));
  const drafted = acceptDrafts(values, loaded, record.language ?? null, sourceLanguage, hasDraft ? await loadAnchors() : [], receipt);
  let changed = 0;
  let cursor = 0;
  const changes = (op.changes as unknown[]).map((change) => {
    if (!whole(change)) return change;
    const value = drafted[cursor++]!;
    const next = filledUnit(value, sentences);
    if (next !== value) changed++;
    return next === change.value ? change : { ...change, value: next };
  });
  if (changes.some((change, i) => change !== (op.changes as unknown[])[i])) op.changes = changes;
  return changed;
}

/** 只改一个单元的草稿：`["units", {id}, "alignDraft"]`。 */
function draftField(change: unknown): change is Json & { path: [string, { id: Id }, string] } {
  const path = (change as Json | null)?.path;
  return (
    Array.isArray(path) &&
    path.length === 3 &&
    path[0] === 'units' &&
    typeof path[1] === 'object' &&
    path[1] !== null &&
    typeof (path[1] as { id?: unknown }).id === 'string' &&
    path[2] === 'alignDraft'
  );
}

/**
 * 只改草稿的修改：按那份译文的当前版本里这个单元（同一笔前面改了它的 `naturalText` 时用改后的）验收，换成改 `alignment` 的修改
 * （格式化后的译文与原来不同时另加改 `naturalText`），放在这一笔的最后。没落成的去掉这条修改；一笔只剩空时留一条把对齐写回原值的修改，
 * 引擎不收没有修改的补丁。
 */
async function patchDraftFields(
  op: Record<string, unknown>,
  documentId: Id,
  target: string | null,
  speech: Speech | null,
  sourceLanguage: string | undefined,
  anchors: Anchors,
  readBody: SpeechBodyReader,
  receipt: DraftReceipt,
): Promise<void> {
  const changes = op.changes as unknown[];
  let current: Json | null = null;
  try {
    current = (await readBody(documentId)) as Json;
  } catch {
    current = null;
  }
  const units = new Map<string, Json>();
  for (const raw of Array.isArray(current?.units) ? (current!.units as unknown[]) : []) {
    if (typeof raw === 'object' && raw !== null && typeof (raw as Json).id === 'string') units.set((raw as Json).id as string, raw as Json);
  }
  const kept: unknown[] = [];
  const added: unknown[] = [];
  const candidates: Array<{ unit: Json; input: AgentAlignUnit }> = [];
  for (const change of changes) {
    if (!draftField(change)) {
      kept.push(change);
      continue;
    }
    const value = (change as Json).value;
    if (typeof value !== 'string' || value.trim() === '') continue;
    const id = change.path[1].id;
    const base = units.get(id);
    // 同一笔里前面改了这个单元的译文：按改后的译文验收。
    const natural = [...kept].reverse().find((c) => {
      const path = (c as Json).path;
      return Array.isArray(path) && path.length === 3 && path[0] === 'units' && (path[1] as { id?: unknown })?.id === id && path[2] === 'naturalText';
    }) as Json | undefined;
    const unit: Json | null = base ? { ...base, ...(natural && typeof natural.value === 'string' ? { naturalText: natural.value } : {}) } : null;
    if (!unit || !speech || !target || !checkable(unit, speech.sentences)) {
      receipt.record('sentence');
      continue;
    }
    candidates.push({
      unit,
      input: { unitId: id, sourceSentenceId: unit.sourceSentenceId as string, naturalText: unit.naturalText as string, alignDraft: value },
    });
  }
  const results = candidates.length && speech && target ? runAgentAlign(speech, target, sourceLanguage, anchors, candidates.map((c) => c.input)) : null;
  candidates.forEach(({ unit, input }, i) => {
    const result = results?.[i];
    if (!result) {
      receipt.record('sentence');
      return;
    }
    const accepted = applyResult(unit, input, result, receipt);
    if (!accepted) return;
    const at = (field: string) => ['units', { id: input.unitId }, field];
    if (accepted.naturalText !== unit.naturalText) added.push({ path: at('naturalText'), value: accepted.naturalText });
    added.push({ path: at('alignment'), value: accepted.alignment });
  });
  const next = [...kept, ...added];
  if (!next.length) {
    const first = changes.find(draftField)!;
    const id = first.path[1].id;
    next.push({ path: ['units', { id }, 'alignment'], value: units.get(id)?.alignment ?? null });
  }
  op.changes = next;
}

type Sentences = Map<string, { fingerprint: string; wordIds: string[] }>;

/** 那一版转写的正文与句子；读不到（先按记下的版本，再按当前版本）、正文不对或 WASM 不在时 null。 */
async function speechOf(readSpeech: SpeechBodyReader, speechId: Id, revision: string | undefined): Promise<Speech | null> {
  let body: unknown;
  try {
    body = await readSpeech(speechId, revision);
  } catch {
    if (revision === undefined) return null;
    try {
      body = await readSpeech(speechId);
    } catch {
      return null;
    }
  }
  let read: ReturnType<typeof sourceSentences>;
  try {
    read = sourceSentences(body);
  } catch (error) {
    if (error instanceof EditorWasmUnavailable) return null;
    throw error;
  }
  if ('problem' in read) return null;
  return { body, sentences: new Map(read.sentences.map((s) => [s.id, { fingerprint: s.fingerprint, wordIds: [...s.wordIds] }])) };
}

/** 补好的单元；不用补或补不了时原样返回同一个对象。 */
function filledUnit(raw: unknown, sentences: Sentences): unknown {
  if (typeof raw !== 'object' || raw === null) return raw;
  const unit = raw as Json;
  if (unit.status === 'stale' || typeof unit.naturalText !== 'string' || unit.naturalText.trim() === '') return raw;
  const textHash = `sha256:${sha256Hex(unit.naturalText)}`;
  const sentence = typeof unit.sourceSentenceId === 'string' ? sentences.get(unit.sourceSentenceId) : undefined;
  const matches =
    sentence !== undefined &&
    (typeof unit.sourceFingerprint !== 'string' || unit.sourceFingerprint === '' || unit.sourceFingerprint === sentence.fingerprint);
  const alignment = unit.alignment;
  if (alignment === null || alignment === undefined) {
    if (!matches) return raw;
    return {
      ...unit,
      alignment: { basis: 'natural', correspondence: 'sentence', blocks: [], sourceWordIds: sentence.wordIds, textHash },
    };
  }
  if (typeof alignment !== 'object' || Array.isArray(alignment)) return raw;
  const a = alignment as Json;
  const next: Json = { ...a };
  if (!Array.isArray(a.sourceWordIds) && matches) next.sourceWordIds = sentence.wordIds;
  // 句级、没有块也没有拆分的对齐只认整句：译文改过时 textHash 跟着译文重算。块级的不动（块的对应要重新对齐）。
  const sentenceLevel = a.correspondence === 'sentence' && Array.isArray(a.blocks) && a.blocks.length === 0 && a.split === undefined;
  if (typeof a.textHash !== 'string' || (sentenceLevel && a.textHash !== textHash)) next.textHash = textHash;
  const changed = next.sourceWordIds !== a.sourceWordIds || next.textHash !== a.textHash;
  return changed ? { ...unit, alignment: next } : raw;
}

function stringOf(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}
