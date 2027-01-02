import { z } from 'zod';
import { languageMatches, toolCommandName, type DocumentRecord, type Id, type VideoOpenResult, type VideoSnapshot } from '@baocut/protocol';
import { RcAgentTools } from '@baocut/protocol/messages/runtime-core';
import { EditorWasmUnavailable, TRANSLATION_SCHEMA, isTranslationBrief, refreshPlan, refreshableTranslation, type TranslationBody, type TranslationBrief, type TranslationUnit } from '@baocut/jobs';
import { EditorWasmError, agentAlign } from '@baocut/editor-wasm';
import type { LibraryService } from '../library/library-service.ts';
import type { VideoService } from '../videos/video-service.ts';
import { ToolError, type ToolInfo, type ToolSet } from './tool-catalog.ts';
import type { AlignDraftIssue } from './translation-alignment.ts';
import { confirmSummary, type ToolAccess, type ToolPrincipal, type ToolScope } from './tool-scope.ts';
import {
  MAX_LISTED,
  answerRules,
  briefLines,
  lookReason,
  mergeTerms,
  parseAnswer,
  parseTerms,
  piecesOf,
  readTranslation,
  sentenceLine,
  sentenceLines,
  shrinkProblem,
  takePack,
  type PackSentence,
  type ReadTranslation,
  type Term,
  type TimedWord,
} from './translation-pack.ts';
import { briefAnchors } from './translation-brief.ts';
import { reviewPage } from './translation-review.ts';
import { translationBasis, videoArg, type VideoTools } from './video-tools.ts';

/**
 * `translations_plan` 与 `translations_apply`（智能体自译对齐设计 §4.9）：智能体自己翻译一份转写的纯文字路径。
 *
 * - `plan` 给第一包：一行一句的原文，带分片标记、术语与写答案的规则。只读；会话里的智能体调用时登记「正在翻译」。
 * - `apply` 收一行一句的译文：逐句对着原文核对，合格的拼成 `baocut.translation/2` 的单元写进视频（与 `documents_put` 同一条
 *   提交路径，块草稿照样由 `fillTranslationAlignments` 验收）；不合格的连同原因，与还没译的句子一起放进回执里的下一包。
 *   所以一份译文是「plan 一次，apply 到没有下一包」。
 * - 全部译完的那一次，回执把这一趟写的句子原文译文并排列出来通读一遍；一页放不下的，`plan` 的 `reviewFrom` 接着列。
 *
 * 编号是句子在转写里的序号。包与答案之间转写可能又改过：`sourceRevision` 记下编号说的是哪一版（`next` 给出的命令里已经
 * 写好），改过的按句子 ID 与指纹换到当前版本，原文变了的那几句不写、进下一包。视频的版本号由命令自己取。
 *
 * 结果的 `text` 就是给模型读的全部内容（`textResult`）；别的字段给脚本用。
 */
export interface TranslationToolsDeps {
  videos: VideoService;
  library: LibraryService;
  scope: ToolScope;
  edits: Pick<VideoTools, 'submitEdit'>;
}

const language = z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/).max(35);

const shared = {
  video: videoArg,
  to: language.describe('Target language (BCP 47), for example zh-Hans, en, ja'),
  documentId: z.string().min(1).max(200).optional().describe('Transcript to translate (kind speech); only needed when the video has more than one'),
  translationId: z.string().min(1).max(200).optional().describe('Translation to continue; only needed when the video has more than one in this language'),
  terms: z
    .array(z.string().min(1).max(20_000))
    .max(500)
    .optional()
    .describe('Terms the user wants translated a fixed way, each "source = translation"; one entry may hold several, separated by semicolons or line breaks. Kept with the translation once written'),
  redoFrom: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Translate every sentence from this number on again, also those already translated. Only when the user asked for a full redo; otherwise translated sentences are left alone'),
};

const schemas = {
  translations_plan: z.strictObject({
    ...shared,
    reviewFrom: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Instead of a pack, list the sentences already translated from this number on, each with its translation, to read them through against the source'),
  }),
  translations_apply: z.strictObject({
    ...shared,
    answers: z
      .string()
      .min(1)
      .max(400_000)
      .describe('The answer to the pack: one "<number> <translation>" line per sentence, plus #summary, #term and #note lines'),
    sourceRevision: z
      .string()
      .regex(/^\d+$/)
      .optional()
      .describe('Transcript revision the numbers refer to, as given by the last result. Defaults to the current one'),
  }),
};

type PlanArgs = z.infer<(typeof schemas)['translations_plan']>;
type ApplyArgs = z.infer<(typeof schemas)['translations_apply']>;
type ToolName = keyof typeof schemas;

const DEFINITIONS: Record<ToolName, ToolInfo> = {
  translations_plan: {
    title: 'Plan a subtitle translation',
    description: [
      'Get the sentences of a transcript as plain text, ready for you to translate.',
      'Use this pair of tools when you translate a transcript yourself. The result is a pack: one line per sentence with its number, where the caption rows will break (¦), the terms to follow, and how to write the answer. Answer with translations_apply, which checks each line, writes the good ones into the video and returns the next pack; repeat until it says every sentence is translated. That last result lists the translations next to their sources: read them through once and fix what is wrong; reviewFrom lists the rest when they do not fit in one result.',
      'Sentence ids, fingerprints, revisions and alignment are handled for you: never write translation JSON by hand for this. A translation that already exists in the target language is continued, only missing or outdated sentences are listed.',
      'Read-only. Polish the transcript first: polishing changes the sentences.',
    ].join('\n'),
    annotations: { readOnlyHint: true },
    effect: 'query',
    examples: [
      { title: 'Translate into Simplified Chinese', args: { video: 'demo', to: 'zh-Hans' } },
      { title: 'With fixed terms', args: { video: 'demo', to: 'zh-Hans', terms: ['Claude Code = Claude Code', 'token = token'] } },
    ],
    // 与 speech_sentences 相同：对外服务（MCP）暂不提供。
    surfaces: ['agent', 'cli'],
    positional: 'video',
    textResult: true,
  },
  translations_apply: {
    title: 'Write a subtitle translation',
    description: [
      'Write the translated lines of a pack into the video and get the next pack.',
      // i18n-ignore: 给模型的工具说明，｜ 与 ＿ 是答案里的记号
      'answers holds one "<number> <translation>" line per sentence. ｜ marks where the translation breaks at the ¦ of the source, ＿ stands for a part merged into the one before it. Every line is checked on its own: good ones are written in one undoable edit, the others come back in the next pack with the reason.',
      'Lines under "Look at these" are already written and may stay as they are. Answering a number that is already translated replaces the whole sentence, so send all of it, not only the part you changed; this is also how you fix a single line later.',
      'When nothing is left, put the translation on screen with captions_create.',
    ].join('\n'),
    effect: 'mutation',
    examples: [
      {
        title: 'Write two sentences',
        args: {
          video: 'demo',
          to: 'zh-Hans',
          // i18n-ignore: 给模型的示例译文
          answers: '#summary 一段关于模型评测的访谈。\n1 大家好。\n2 我们最后的做法，｜花了好一阵子才想明白，｜就是让模型先审一遍。',
        },
      },
    ],
    surfaces: ['agent', 'cli'],
    positional: 'video',
    textResult: true,
  },
};

/** 一份转写、它的句子与这门语言的译文。 */
interface Source {
  speech: DocumentRecord;
  revision: string;
  /** 这一版转写的正文，试块草稿用。 */
  body: unknown;
  sourceBasis: TranslationBody['sourceBasis'];
  sentences: Sentence[];
  severalSpeakers: boolean;
}

interface Sentence extends PackSentence {
  id: Id;
  fingerprint: string;
  wordIds: Id[];
}

interface Target {
  record: DocumentRecord | null;
  body: TranslationBody | null;
}

export class TranslationTools implements ToolSet {
  readonly schemas = schemas;
  readonly definitions = DEFINITIONS;
  readonly #deps: TranslationToolsDeps;
  /** 写进去、还没通读的句子，按译文。只在内存里：Runtime 重启之后只通读最后一包。 */
  readonly #unread = new Map<Id, Set<Id>>();

  constructor(deps: TranslationToolsDeps) {
    this.#deps = deps;
  }

  dispatch(name: string, args: unknown, principal: ToolPrincipal): Promise<unknown> {
    return name === 'translations_plan' ? this.#plan(args as PlanArgs, principal) : this.#apply(args as ApplyArgs, principal);
  }

  async #plan(args: PlanArgs, principal: ToolPrincipal) {
    const { scope } = this.#deps;
    // 要翻译是要写的意图（与 documents_read 的 translateTo 相同）：规划模式下拒绝，不登记进度。
    const access = scope.authorize(principal, true);
    const opened = await scope.open(args.video, access);
    const video = this.#current(opened);
    const source = await this.#source(video, args);
    const target = await this.#target(video, source.speech.id, args);
    if (args.reviewFrom !== undefined) return this.#review({ ...args, reviewFrom: args.reviewFrom }, video, source, target, principal);
    const given = termsOf(args.terms);
    const pending = pendingOf(source, target, args.redoFrom);
    const jobId = pending.length
      ? scope.translationStarted?.(access, {
          videoId: video.id,
          sourceDocumentId: source.speech.id,
          language: target.record?.language ?? args.to,
          sentences: source.sentences.length,
          sourceRevision: source.revision,
        })
      : null;
    const terms = mergeTerms(given, target.body?.brief?.terms ?? [], await this.#libraryTerms(video.id, source.speech.language, args.to));
    const pack = packOf({ source, pending, brief: target.body?.brief ?? null, terms, problems: new Map(), to: args.to, rules: true });
    return {
      videoId: video.id,
      documentId: source.speech.id,
      translationId: target.record?.id ?? null,
      sourceRevision: source.revision,
      total: source.sentences.length,
      pending: pending.length,
      ...(jobId ? { translationJob: jobId } : {}),
      text: pack.lines.length > 0 ? pack.lines.join('\n') : `All ${source.sentences.length} sentences are already translated into ${args.to}.`,
      next: pack.lines.length > 0 ? applyNext(args, source, pack.redoFrom, principal) : doneNext(args, video, target.record!.id, principal),
    };
  }

  /** 通读的一页：已经译好的句子与译文并排，人审过的不列。 */
  #review(args: PlanArgs & { reviewFrom: number }, video: VideoSnapshot, source: Source, target: Target, principal: ToolPrincipal) {
    if (args.redoFrom !== undefined) throw new ToolError('INVALID_ARGUMENTS', 'give reviewFrom or redoFrom, not both');
    const rows = reviewRows(source, target).filter(({ sentence }) => sentence.number >= args.reviewFrom);
    const page = reviewPage(rows, source.severalSpeakers, source.sentences.length);
    return {
      videoId: video.id,
      documentId: source.speech.id,
      translationId: target.record?.id ?? null,
      sourceRevision: source.revision,
      total: source.sentences.length,
      pending: pendingOf(source, target, undefined).length,
      text: page.lines.length > 0 ? page.lines.join('\n') : `No sentence from ${args.reviewFrom} on has a ${args.to} translation to read through.`,
      next: target.record ? reviewNext(args, video, source, target.record.id, page.next, principal) : applyNext(args, source, null, principal),
    };
  }

  async #apply(args: ApplyArgs, principal: ToolPrincipal) {
    const { scope } = this.#deps;
    const access = scope.authorize(principal, true);
    const answer = parseAnswer(args.answers);
    if (answer.lines.size === 0) {
      throw new ToolError('INVALID_ARGUMENTS', 'answers has no "<number> <translation>" line', { unread: answer.unread.slice(0, 5) });
    }
    const given = termsOf(args.terms);
    await scope.confirm(access, {
      tool: 'translations_apply',
      video: args.video,
      ...confirmSummary(
        args.translationId ? RcAgentTools.putDocumentSummary({ documentId: args.translationId }) : RcAgentTools.newDocumentSummary({ kind: 'translation' }),
      ),
    });
    const opened = await scope.open(args.video, access);
    const video = this.#current(opened);
    const source = await this.#source(video, args);
    const target = await this.#target(video, source.speech.id, args);
    const asked = args.sourceRevision === undefined || args.sourceRevision === source.revision ? source : await this.#source(video, args, args.sourceRevision);

    const brief = briefOf(target.body?.brief ?? null, given, answer);
    const accepted = new Map<Id, Accepted>();
    const problems = new Map<number, string>();
    const unknown: number[] = [];
    const changed: number[] = [];
    const now = new Map(source.sentences.map((s) => [s.id, s]));
    const stored = storedTexts(source, target);
    for (const [number, line] of answer.lines) {
      const then = asked.sentences[number - 1];
      if (!then) {
        unknown.push(number);
        continue;
      }
      // 出包之后这一句的原文变了（或没有了）：译文不再是它的，不写；还在的话会作为没译的句子进下一包。
      const sentence = now.get(then.id);
      if (!sentence || sentence.fingerprint !== then.fingerprint) {
        changed.push(number);
        continue;
      }
      const read = readTranslation(sentence, line, args.to);
      // 整份重译是存心全换，不用拦。
      const old = args.redoFrom === undefined && !answer.confirmed.has(number) ? stored.get(sentence.id) : undefined;
      const problem = 'problem' in read ? read.problem : old === undefined ? null : shrinkProblem(sentence.number, old, read.text);
      if (problem !== null) problems.set(sentence.number, problem);
      else accepted.set(sentence.id, { sentence, ...(read as ReadTranslation) });
    }

    // 整份重译时，这一包里没答的句子已经有旧译文，不会自己回到「没译的」里：按没写成的列回去。
    const last = Math.max(...[...answer.lines.keys()].filter((n) => asked.sentences[n - 1]), 0);
    if (args.redoFrom !== undefined) {
      for (const { number } of source.sentences.slice(args.redoFrom - 1, last)) if (!answer.lines.has(number)) problems.set(number, 'no answer for this sentence');
    }

    let translationId = target.record?.id ?? null;
    let body = target.body;
    let written: Awaited<ReturnType<VideoTools['submitEdit']>> | null = null;
    if (accepted.size > 0) {
      useFinerDrafts(source, args.to, brief, accepted);
      const next = mergedBody(source, target.body, args.to, brief, accepted);
      written = await this.#write(access, opened, video, principal, source, target, next, args.to);
      translationId = written.result.receipt.refs?.[PUT_REF] ?? translationId;
      body = refreshableTranslation((await this.#deps.videos.document(video.id, translationId!)).body);
    }

    // 下一包：没写成的与还没译的。整份重译时从这一包最后一句之后接着来。
    const redoFrom = args.redoFrom === undefined ? undefined : Math.max(args.redoFrom, last + 1);
    const after: Target = { record: target.record, body };
    const pending = pendingOf(source, after, redoFrom, problems);
    const terms = mergeTerms(brief?.terms ?? given, await this.#libraryTerms(video.id, source.speech.language, args.to));
    const pack = packOf({ source, pending, brief, terms, problems, to: args.to, rules: false });
    const alignment = written?.alignment ?? null;
    const look = lookLines(accepted, body, terms, alignment?.issues ?? []);
    const missing = pendingOf(source, after, undefined).length;
    const total = source.sentences.length;
    // 改已经译好的一句不算：只有把没译的译完（或整份重译到底）才通读。
    const translating = args.redoFrom !== undefined || pendingOf(source, target, undefined).length > 0;
    const review = translationId && translating ? this.#toRead(translationId, source, after, accepted, pack.lines.length === 0) : null;
    const text = [
      ...(accepted.size > 0
        ? [
            `Wrote ${accepted.size} sentence${accepted.size === 1 ? '' : 's'}${alignment ? ` (${alignment.blockAligned} aligned part by part)` : ''}. ${total - missing} of ${total} translated into ${args.to}.`,
          ]
        : [
            `Nothing was written: none of the ${answer.lines.size} lines passed.${answer.summary || answer.notes || answer.terms.length ? ' The # lines were not kept either, send them again.' : ''}`,
          ]),
      ...(written?.syncedCaptions ? ['The captions already on screen were updated to match.'] : []),
      ...(unknown.length ? [`No sentence has the number ${unknown.slice(0, 10).join(', ')}; those lines were ignored.`] : []),
      ...(changed.length ? [`The transcript changed since the pack was made: ${changed.slice(0, 10).join(', ')} no longer match and were not written.`] : []),
      ...(answer.unread.length ? [`Could not read ${answer.unread.length} line${answer.unread.length === 1 ? '' : 's'}: ${answer.unread.slice(0, 3).map(clip).join(' / ')}`] : []),
      ...replacedLines(accepted, stored),
      ...look,
      ...(pack.lines.length > 0 ? ['', ...pack.lines] : []),
      ...(review ? ['', ...review.lines] : []),
    ].join('\n');
    return {
      videoId: video.id,
      documentId: source.speech.id,
      translationId,
      sourceRevision: source.revision,
      written: accepted.size,
      rejected: [...problems].map(([number, problem]) => ({ number, problem })),
      total,
      pending: pending.length,
      ...(alignment ? { alignment } : {}),
      ...(written?.syncedCaptions ? { syncedCaptions: written.syncedCaptions } : {}),
      ...(written ? { revision: written.result.receipt.videoRevision, transactionId: written.result.receipt.transactionId } : {}),
      text,
      // 写进去之后术语已经在译文里，后面的命令不再带。
      next:
        pack.lines.length > 0
          ? applyNext(accepted.size > 0 ? { ...args, terms: undefined } : args, source, pack.redoFrom, principal)
          : review
            ? reviewNext(args, this.#current(opened), source, translationId!, review.next, principal)
            : doneNext(args, this.#current(opened), translationId!, principal),
    };
  }

  /** 记下这次写的句子；整份译完时给通读的第一页，之后不再重复。 */
  #toRead(translationId: Id, source: Source, target: Target, accepted: ReadonlyMap<Id, Accepted>, finished: boolean): ReturnType<typeof reviewPage> | null {
    const unread = this.#unread.get(translationId) ?? new Set<Id>();
    for (const id of accepted.keys()) unread.add(id);
    if (!finished) {
      this.#unread.set(translationId, unread);
      return null;
    }
    this.#unread.delete(translationId);
    const page = reviewPage(reviewRows(source, target).filter(({ sentence }) => unread.has(sentence.id)), source.severalSpeakers, source.sentences.length);
    return page.lines.length > 0 ? page : null;
  }

  #current(opened: VideoOpenResult): VideoSnapshot {
    return this.#deps.videos.mirror(opened.ref.videoId)?.video ?? opened.snapshot.video;
  }

  /** 要译的转写：点名的，或视频里唯一的一份；读出这一版的句子与提示。 */
  async #source(video: VideoSnapshot, args: PlanArgs, revision?: string): Promise<Source> {
    const transcripts = Object.values(video.documents).filter((d) => d.kind === 'speech');
    const named = args.translationId ? video.documents[args.translationId]?.sourceDocumentId : undefined;
    const wanted = args.documentId ?? named;
    const speech = wanted ? transcripts.find((d) => d.id === wanted) : transcripts.length === 1 ? transcripts[0] : undefined;
    if (!speech) {
      if (wanted) throw new ToolError('DOCUMENT_NOT_FOUND', `no transcript ${wanted} in this video`);
      if (transcripts.length === 0) throw new ToolError('NO_TRANSCRIPT', 'this video has no transcript yet', { next: 'Transcribe it first (transcribe).' });
      throw new ToolError('DOCUMENT_REQUIRED', 'this video has several transcripts: pick one with documentId', {
        candidates: transcripts.map((d) => ({ documentId: d.id, name: d.name ?? null, language: d.language ?? null })),
      });
    }
    const content = await this.#deps.videos.document(video.id, speech.id, revision);
    const { basis, speakers } = translationBasis(content, video.rootSequenceId, args.to);
    const read = basis.translationBasis as
      | { sourceBasis: TranslationBody['sourceBasis']; sentences: Array<{ id: Id; fingerprint: string; text: string; wordIds: Id[]; budget?: number; pieces?: string }> }
      | undefined;
    if (!read) throw new ToolError('TOOL_UNAVAILABLE', `cannot split transcript ${speech.id} into sentences`);
    const words = timedWords(content.body);
    const names = new Map(((content.body as { speakers?: Array<{ id: string; name?: string }> }).speakers ?? []).map((s) => [s.id, s.name || s.id]));
    const sentences = read.sentences.map((s, i): Sentence => {
      const speaker = speakers?.get(s.id);
      return {
        number: i + 1,
        id: s.id,
        fingerprint: s.fingerprint,
        wordIds: s.wordIds,
        text: s.text,
        speaker: speaker ? (names.get(speaker) ?? speaker) : null,
        budget: s.budget ?? null,
        pieces: piecesOf(s.text, s.pieces),
        words: s.wordIds.flatMap((id) => words.get(id) ?? []),
      };
    });
    return {
      speech,
      revision: content.revision,
      body: content.body,
      sourceBasis: read.sourceBasis,
      sentences,
      severalSpeakers: new Set(sentences.map((s) => s.speaker)).size > 1,
    };
  }

  /** 这份转写的这门语言的译文：点名的，或唯一的一份；没有时是新建。 */
  async #target(video: VideoSnapshot, speechId: Id, args: PlanArgs): Promise<Target> {
    const all = Object.values(video.documents).filter((d) => d.kind === 'translation' && d.sourceDocumentId === speechId);
    let record: DocumentRecord | undefined;
    if (args.translationId) {
      record = all.find((d) => d.id === args.translationId);
      if (!record) throw new ToolError('DOCUMENT_NOT_FOUND', `no translation ${args.translationId} of transcript ${speechId} in this video`);
      if (record.language && !languageMatches(record.language, args.to)) {
        throw new ToolError('INVALID_ARGUMENTS', `translation ${record.id} is in ${record.language}, not ${args.to}`);
      }
    } else {
      const same = all.filter((d) => d.language?.toLowerCase() === args.to.toLowerCase());
      const found = same.length > 0 ? same : all.filter((d) => d.language && languageMatches(d.language, args.to));
      if (found.length > 1) {
        throw new ToolError('DOCUMENT_REQUIRED', `this video has several ${args.to} translations: pick one with translationId`, {
          candidates: found.map((d) => ({ translationId: d.id, name: d.name ?? null, language: d.language ?? null })),
        });
      }
      record = found[0];
    }
    if (!record) return { record: null, body: null };
    const body = refreshableTranslation((await this.#deps.videos.document(video.id, record.id)).body);
    if (!body) throw new ToolError('DOCUMENT_UNSUPPORTED', `translation ${record.id} is in an old format that cannot be continued; translate into a new one with the translate-subtitles skill`);
    return { record, body };
  }

  /** 视频里启用的翻译术语表中语言相符的术语。 */
  async #libraryTerms(videoId: Id, from: string | undefined, to: string): Promise<Term[]> {
    const { library } = this.#deps;
    const { ids } = await library.enabledGlossaries(videoId, 'translate');
    return ids.flatMap((id) => {
      const { content } = library.store.get({ library: 'glossaries', id });
      if (content.kind !== 'translation' || !languageMatches(content.targetLanguage, to)) return [];
      if (content.sourceLanguage && from && !languageMatches(content.sourceLanguage, from)) return [];
      return content.terms.map(({ source, target }) => ({ source, target }));
    });
  }

  /** 一笔写入，与 `documents_put` 相同：给已有的译文写新版本时，从它生成的字幕层在同一笔里跟着换（补丁不会）。 */
  #write(
    access: ToolAccess,
    opened: VideoOpenResult,
    video: VideoSnapshot,
    principal: ToolPrincipal,
    source: Source,
    target: Target,
    next: TranslationBody,
    to: string,
  ) {
    const name = target.record?.name ?? RcAgentTools.translationDocumentName({ language: to }).text;
    return this.#deps.edits.submitEdit(access, opened, principal, {
      expectedRevision: video.revision,
      label: (target.record ? RcAgentTools.updateDocumentLabel({ name }) : RcAgentTools.newDocumentLabel({ name })).text,
      operations: [
        {
          type: 'putDocument',
          ref: PUT_REF,
          kind: 'translation',
          ...(target.record ? { documentId: target.record.id } : { name, language: to, sourceDocument: { documentId: source.speech.id } }),
          body: next,
        },
      ],
      commandId: undefined,
    });
  }
}

const PUT_REF = 'translation';

/** 参数里的术语；有认不出的行就拒绝，用户点名的译法不能悄悄丢掉。 */
function termsOf(given: readonly string[] | undefined): Term[] {
  if (given === undefined) return [];
  const { terms, bad } = parseTerms(given.join('\n'));
  if (bad.length > 0) throw new ToolError('INVALID_ARGUMENTS', `cannot read these terms, write "source = translation": ${bad.slice(0, 5).join(' / ')}`);
  return terms;
}

/** 用户这次给的术语在前，已有简报里的次之，答案里新写的补上。 */
function briefOf(current: TranslationBrief | null, given: readonly Term[], answer: ReturnType<typeof parseAnswer>): TranslationBrief | null {
  const terms = mergeTerms(given, answer.terms, current?.terms ?? []);
  const notes = answer.notes ?? current?.notes;
  const brief: TranslationBrief = { summary: answer.summary ?? current?.summary ?? '', terms, ...(notes ? { notes } : {}) };
  if (!brief.summary && terms.length === 0 && !notes) return null;
  return isTranslationBrief(brief) ? brief : current;
}

/** 还要译的句子，按转写的句序：没有单元、过期、原文变了或译文为空的；`redoFrom` 起的全部；`problems` 里没写成的。 */
function pendingOf(source: Source, target: Target, redoFrom: number | undefined, problems?: ReadonlyMap<number, string>): Sentence[] {
  const plan = target.body ? refreshPlan(target.body, unplanned(source), undefined) : null;
  const wanted = plan && 'sentences' in plan ? new Set(plan.sentences) : new Set(source.sentences.map((s) => s.id));
  return source.sentences.filter((s) => wanted.has(s.id) || (redoFrom !== undefined && s.number >= redoFrom) || problems?.has(s.number));
}

const unplanned = (source: Source) => source.sentences as unknown as Parameters<typeof refreshPlan>[1];

/** 收下的一句。 */
interface Accepted extends ReadTranslation {
  sentence: Sentence;
}

/** 转写里每个词的文字与起止（秒）。 */
function timedWords(body: unknown): Map<Id, TimedWord> {
  const { words = [], timescale = 1_000_000 } = body as { words?: Array<{ id: Id; text: string; start: number; end: number }>; timescale?: number };
  return new Map(words.map((word) => [word.id, { text: word.text, start: word.start / timescale, end: word.end / timescale }]));
}

/** 已经写好、没过期的译文，按句子 ID。 */
function storedTexts(source: Source, target: Target): Map<Id, string> {
  const pending = new Set(pendingOf(source, target, undefined).map((s) => s.id));
  return new Map((target.body?.units ?? []).filter((unit) => !pending.has(unit.sourceSentenceId)).map((unit) => [unit.sourceSentenceId, unit.naturalText]));
}

/** 可以通读的句子与译文：译好、没过期、没有人审过的。 */
function reviewRows(source: Source, target: Target): Array<{ sentence: Sentence; text: string }> {
  const stored = storedTexts(source, target);
  for (const unit of target.body?.units ?? []) if (unit.status === 'reviewed') stored.delete(unit.sourceSentenceId);
  return source.sentences.flatMap((sentence) => (stored.has(sentence.id) ? [{ sentence, text: stored.get(sentence.id)! }] : []));
}

/**
 * 细分的草稿先试着验收一遍，落得成的换上，落不成的照模型标的分片：细分是代码猜的，不能让它拖累一句的对齐，也不该把它的毛病报给模型。
 */
function useFinerDrafts(source: Source, to: string, brief: TranslationBrief | null, accepted: Map<Id, Accepted>): void {
  const tried = [...accepted.values()].filter((entry) => entry.finer !== null);
  if (tried.length === 0) return;
  const anchors = briefAnchors(brief);
  try {
    const results = agentAlign({
      speech: source.body,
      ...(source.speech.language ? { sourceLanguage: source.speech.language } : {}),
      targetLanguage: to,
      units: tried.map(({ sentence, text, finer }) => ({ unitId: sentence.id, sourceSentenceId: sentence.id, naturalText: text, alignDraft: finer! })),
      ...(anchors.length ? { anchors } : {}),
    });
    tried.forEach((entry, i) => {
      if (results[i]?.alignment) accepted.set(entry.sentence.id, { ...entry, draft: entry.finer });
    });
  } catch (error) {
    if (!(error instanceof EditorWasmUnavailable || error instanceof EditorWasmError)) throw error;
  }
}

/** 写进去之后的译文正文：换掉或补上译好的句子，按转写的句序排，去掉原句已经不在的单元。 */
function mergedBody(
  source: Source,
  current: TranslationBody | null,
  to: string,
  brief: TranslationBrief | null,
  accepted: ReadonlyMap<Id, Accepted>,
): TranslationBody {
  const existing = new Map<Id, TranslationUnit>();
  for (const unit of current?.units ?? []) if (!existing.has(unit.sourceSentenceId)) existing.set(unit.sourceSentenceId, unit);
  const units = source.sentences.flatMap((sentence): TranslationUnit[] => {
    const old = existing.get(sentence.id);
    const fresh = accepted.get(sentence.id);
    if (!fresh) return old ? [old] : [];
    return [
      {
        id: old?.id ?? `t-${sentence.id}`,
        sourceSentenceId: sentence.id,
        sourceFingerprint: sentence.fingerprint,
        naturalText: fresh.text,
        alignment: null,
        status: 'draft',
        ...(fresh.draft ? { alignDraft: fresh.draft } : {}),
      } as TranslationUnit,
    ];
  });
  return {
    ...(current ?? { schema: TRANSLATION_SCHEMA, language: to }),
    sourceBasis: source.sourceBasis,
    ...(brief ? { brief } : {}),
    units,
  } as TranslationBody;
}

/** 一包的全文；没有要译的句子时没有行。 */
function packOf(input: {
  source: Source;
  pending: readonly Sentence[];
  brief: TranslationBrief | null;
  terms: readonly Term[];
  problems: ReadonlyMap<number, string>;
  to: string;
  rules: boolean;
}): { lines: string[]; redoFrom: number | null } {
  const { source, pending, brief, terms, problems, to } = input;
  if (pending.length === 0) return { lines: [], redoFrom: null };
  // 没写成的先列：每句前面一行原因。
  const failed = pending.filter((s) => problems.has(s.number));
  const pack = takePack(pending.filter((s) => !problems.has(s.number))) as Sentence[];
  const more = pending.length - failed.length - pack.length;
  const range = pack.length > 0 ? `${pack[0]!.number}–${pack.at(-1)!.number}` : '';
  const shown = [...failed, ...pack];
  const lines = [
    ...(failed.length
      ? [`Not written, answer ${failed.length === 1 ? 'it' : 'these'} again:`, ...failed.flatMap((s) => [`(${problems.get(s.number)})`, sentenceLine(s)]), ...(pack.length ? [''] : [])]
      : []),
    ...(pack.length
      ? [
          `Translate into ${to}: ${pack.length} sentence${pack.length === 1 ? '' : 's'} (${range} of ${source.sentences.length})${more > 0 ? `, ${more} more after this pack` : ''}.`,
          ...(input.rules ? answerRules(!!brief?.summary) : []),
          ...briefLines(input.rules ? brief : null, terms, shown),
          '',
          ...sentenceLines(pack, source.severalSpeakers),
        ]
      : []),
  ];
  return { lines, redoFrom: pack[0]?.number ?? null };
}

const LOOK =
  'Look at these (already written; leaving them is fine). Rewrite one only if the new line says everything the source says: never drop a hedge, a negation, a number or a name to make it shorter.';

/** 块草稿没落成的原因，换成分片标记的说法；没落成的照样写进去了，只是字幕条的时间按整句估。 */
const UNALIGNED: Partial<Record<AlignDraftIssue['code'], string>> = {
  // i18n-ignore: 给模型的翻译包与回执，｜ 与 ＿ 是答案里的记号
  'no-usable-cut': 'the translation cannot break at the ｜ marks, put them at natural pauses',
  // i18n-ignore: 同上
  'over-budget': 'one part is long for its time; moving a ｜ may help',
};

/** 换掉了哪些已有的译文：只重交半句、改丢了意思时，对着原来的一眼能看出来。 */
function replacedLines(accepted: ReadonlyMap<Id, Accepted>, stored: ReadonlyMap<Id, string>): string[] {
  const found = [...accepted.values()].flatMap(({ sentence, text }) => {
    const old = stored.get(sentence.id);
    return old === undefined || old === text ? [] : [`${sentence.number} ${old} → ${text}`];
  });
  if (found.length === 0) return [];
  const rest = found.length - MAX_LISTED;
  return ['', 'Replaced:', ...found.slice(0, MAX_LISTED), ...(rest > 0 ? [`and ${rest} more`] : [])];
}

/** 已经写进去、值得再看一眼的句子：术语没照用、太长、照抄原文、分片没对上。 */
function lookLines(
  accepted: ReadonlyMap<Id, { sentence: Sentence; text: string }>,
  body: TranslationBody | null,
  terms: readonly Term[],
  issues: readonly AlignDraftIssue[],
): string[] {
  const texts = new Map((body?.units ?? []).map((unit) => [unit.sourceSentenceId, unit.naturalText]));
  const unaligned = new Map(issues.map((issue) => [issue.sourceSentenceId, UNALIGNED[issue.code] ?? `the parts could not be aligned: ${issue.message}`]));
  const found = [...accepted.values()].flatMap(({ sentence, text }) => {
    const final = texts.get(sentence.id) ?? text;
    const reasons = [lookReason(sentence, final, terms), unaligned.get(sentence.id) ?? null].filter((reason) => reason !== null);
    return reasons.length ? [[`${sentence.number} ${sentence.pieces.join(' ¦ ')}`, `  → ${final}`, `  ${reasons.join('; ')}`]] : [];
  });
  if (found.length === 0) return [];
  const rest = found.length - MAX_LISTED;
  return ['', LOOK, ...found.slice(0, MAX_LISTED).flat(), ...(rest > 0 ? [`and ${rest} more like these`] : [])];
}

const clip = (line: string) => (line.length > 60 ? `${line.slice(0, 60)}…` : line);

/** 终端里的调用（`catalog.call` 的公共层只换 `next` 里的工具名，参数的写法在这里分）。 */
const inTerminal = (principal: ToolPrincipal) => principal.kind === 'local' && principal.client === 'cli';

/** 下一步的命令：终端里是能直接运行的一行，会话里是工具名与参数。 */
function call(principal: ToolPrincipal, tool: string, video: string, args: ReadonlyArray<[string, CallValue | undefined]>): string {
  const given = args.filter((entry): entry is [string, CallValue] => entry[1] !== undefined);
  if (!inTerminal(principal)) {
    return `${tool} { video: ${JSON.stringify(video)}${given.map(([key, value]) => `, ${key}: ${value === ANSWERS ? '"…"' : JSON.stringify(value)}`).join('')} }`;
  }
  const kebab = (key: string) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  const flags = given.flatMap(([key, value]) => {
    if (value === true) return [`--${kebab(key)}`];
    return (Array.isArray(value) ? value : [value]).map((one) => `--${kebab(key)} ${one === ANSWERS ? '@answers.txt' : shell(String(one))}`);
  });
  return `baocut ${toolCommandName(tool).display} ${shell(video)} ${flags.join(' ')}`;
}

type CallValue = string | number | boolean | readonly string[];

const ANSWERS = '\u0000answers';
const shell = (value: string) => (/^[\w./:@%+=,-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`);

function applyNext(args: PlanArgs, source: Source, redoFrom: number | null, principal: ToolPrincipal): string {
  const command = call(principal, 'translations_apply', args.video, [
    ['to', args.to],
    ['documentId', args.documentId],
    ['translationId', args.translationId],
    ['terms', args.terms],
    ['redoFrom', args.redoFrom === undefined ? undefined : (redoFrom ?? undefined)],
    ['sourceRevision', source.revision],
    ['answers', ANSWERS],
  ]);
  return inTerminal(principal) ? `Write the answer to a file, then run: ${command}` : `Answer with ${command}`;
}

/** 通读的下一步：还有没列的先接着读；读完把要改的一次交上来，再往下做。 */
function reviewNext(args: PlanArgs, video: VideoSnapshot, source: Source, translationId: Id, from: number | null, principal: ToolPrincipal): string {
  const same: Array<[string, CallValue | undefined]> = [
    ['to', args.to],
    ['documentId', args.documentId],
    ['translationId', args.translationId],
  ];
  if (from !== null) return `Read the rest as well, then send all fixes together: ${call(principal, 'translations_plan', args.video, [...same, ['reviewFrom', from]])}`;
  const fix = call(principal, 'translations_apply', args.video, [...same, ['sourceRevision', source.revision], ['answers', ANSWERS]]);
  return `Send the fixes, if there are any: ${fix}\nThen: ${doneNext(args, video, translationId, principal)}`;
}

/** 全部译完之后：画面上还没有这份译文的字幕层时建一层，有了就可以导出。 */
function doneNext(args: PlanArgs, video: VideoSnapshot, translationId: Id, principal: ToolPrincipal): string {
  const shown = (video.sequences[video.rootSequenceId]?.items ?? []).some(
    (item) => item.type === 'caption' && video.documents[item.documentId]?.sourceDocumentId === translationId,
  );
  if (!shown) {
    const command = call(principal, 'captions_create', args.video, [['documentId', translationId], ['bilingual', true]]);
    return `Every sentence is translated. Put it on screen: ${command} (leave bilingual out to show only the translation)`;
  }
  const command = inTerminal(principal) ? `baocut export ${shell(args.video)} --kind subtitles --format srt --bilingual` : 'export with kind subtitles';
  return `Every sentence is translated and on screen. Export when the user wants a file: ${command}`;
}
