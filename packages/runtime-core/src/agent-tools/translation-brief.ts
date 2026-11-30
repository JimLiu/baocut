import type { DocumentRecord, Id } from '@baocut/protocol';
import { isTranslationBrief, type TranslationBrief } from '@baocut/jobs';

/**
 * 译文的翻译简报 `brief`（视频格式规范 §5.3，智能体自译对齐设计 §4.2）在智能体写入时的核对与用法。
 *
 * 引擎原样保存译文正文里不认识的字段，不核对 `brief`；智能体经 `documents_put` / `edits_apply` 写译文时由这里核对形状：
 * 新建或整体替换译文（`putDocument`）时核对正文里的 `brief`，给已有译文打补丁时只收整体替换或去掉（`path` 为 `["brief"]`）。
 * 验收块草稿时，`brief.terms` 当作双语术语锚交给字幕与翻译核心。
 */

type Json = Record<string, unknown>;

const TRANSLATION_V2 = 'baocut.translation/2';

const SHAPE =
  'brief must be {"summary": string, "terms": [{"source": string, "target": string}], "notes"?: string} with no other fields and non-empty term texts';

/** 这一笔里写坏了的 `brief`：返回给模型看的英文问题，没有问题时 null。 */
export function translationBriefProblem(operations: readonly Record<string, unknown>[], documents: Readonly<Record<Id, DocumentRecord>>): string | null {
  for (const op of operations) {
    if (op.type === 'putDocument' && op.kind === 'translation') {
      const body = op.body as Json | null | undefined;
      if (body && typeof body === 'object' && body.schema === TRANSLATION_V2 && body.brief !== undefined && !isTranslationBrief(body.brief)) {
        return `putDocument: ${SHAPE}`;
      }
      continue;
    }
    if (op.type !== 'patchDocument' || typeof op.documentId !== 'string' || documents[op.documentId]?.kind !== 'translation') continue;
    for (const change of Array.isArray(op.changes) ? (op.changes as unknown[]) : []) {
      const path = (change as Json | null)?.path;
      if (!Array.isArray(path) || path[0] !== 'brief') continue;
      if (path.length !== 1) return `patchDocument ${op.documentId}: replace brief as a whole with path ["brief"] and the full brief as value`;
      if ((change as Json).remove === true) continue;
      if (!isTranslationBrief((change as Json).value)) return `patchDocument ${op.documentId}: ${SHAPE}`;
    }
  }
  return null;
}

/** 简报里的术语，作双语术语锚：源与译文在一句里各只出现一次时必须落在同一片。不合形状时没有锚。 */
export function briefAnchors(brief: unknown): Array<{ source: string; target: string }> {
  if (!isTranslationBrief(brief)) return [];
  return brief.terms.map((term) => ({ source: term.source.trim(), target: term.target.trim() }));
}

/** 补丁里整体替换的 `brief`（一笔里最后一条）；没有时 undefined。 */
export function patchedBrief(changes: readonly unknown[]): TranslationBrief | undefined {
  let found: TranslationBrief | undefined;
  for (const change of changes) {
    const c = change as Json | null;
    if (Array.isArray(c?.path) && c.path.length === 1 && c.path[0] === 'brief' && isTranslationBrief(c.value)) found = c.value;
  }
  return found;
}
