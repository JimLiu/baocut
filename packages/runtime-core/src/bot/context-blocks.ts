// i18n-ignore-file: 交给智能体的上下文块（英文标签与字段名）
import path from 'node:path';
import { contextBlock, escapeContextTags } from '@baocut/harness';
import {
  BOT_LIMITS,
  type CitedFile,
  type CitedMessage,
  type Id,
  type ResourceRef,
  type ThreadReport,
  type WorkItem,
  type WorkItemQuestion,
} from '@baocut/protocol';
import { mimeTypeOf } from '../media.ts';
import { stateName } from './work-item-machine.ts';

/*
 * Runtime 交给智能体的结构化文字（技术方案 §13.1）：都经 `contextBlock` 逐行转义，素材里的 `<baocut-…>` 伪造不出块边界。
 * 属性值另外转义引号与尖括号。
 */

function attr(value: string | number | null | undefined): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, ' ');
}

function lines(text: string): string[] {
  return text.split('\n');
}

export function resourceLine(ref: ResourceRef): string {
  switch (ref.kind) {
    case 'video':
      return `video project=${ref.projectId} video=${ref.videoId}`;
    case 'video-range':
      return `video-range project=${ref.projectId} video=${ref.videoId} ${ref.startMs}-${ref.endMs}ms`;
    case 'file':
      return `file ${ref.path}`;
    case 'space':
      return `space entry=${ref.entryId}`;
    case 'message':
      return `message conversation=${ref.conversationId} item=${ref.itemId}`;
    case 'work-item':
      return `task ${ref.workItemId}`;
    default:
      return `${ref.kind} ${ref.id}`;
  }
}

function questionLines(question: WorkItemQuestion | null): string[] {
  if (!question) return [];
  return [
    `question (${question.kind}${question.risky ? ', risky' : ''}): ${question.text}`,
    ...question.options.map((o, i) => `  option ${i}${question.pick === i ? ' (recommended)' : ''}: ${o.label}${o.description ? ` (${o.description})` : ''}`),
  ];
}

/**
 * 用户给的一个文件（docs/design/bots §8.2）：位置、类型与大小都在属性里，路径与名称转义过，伪造不出别的段。
 * 本机的文件留在原处，大小由任务自己看；文件夹写明是文件夹。
 */
export function attachmentLine(file: CitedFile): string {
  if (file.kind === 'upload') {
    const { fileName, mimeType, size } = file.attachment;
    return `<baocut-attachment name="${attr(fileName)}" path="${attr(file.path)}" mime="${attr(mimeType)}" size="${size}"/>`;
  }
  const name = path.basename(file.path) || file.path;
  const type = file.entry === 'folder' ? 'kind="folder"' : `mime="${attr(mimeTypeOf(name))}"`;
  return `<baocut-attachment name="${attr(name)}" path="${attr(file.path)}" ${type}/>`;
}

/** 用户原话或协调者的话（§8.2）：作者与 `via` 由 Runtime 填，智能体伪造不了。带的文件一个一行，跟在原话后面。 */
export function citedBlock(cited: CitedMessage): string {
  const via = cited.via ? ` via="${attr(cited.via)}"` : '';
  const block = contextBlock(
    `<baocut-cited author="${cited.author}"${via} id="${attr(cited.messageId)}" at="${attr(cited.at)}"${cited.truncated ? ' truncated="true"' : ''}>`,
    lines(cited.text),
    '</baocut-cited>',
  );
  return cited.files?.length ? [block, attachmentsBlock(cited.messageId, cited.files)].join('\n') : block;
}

/** 一条消息带的全部文件；`message` 是哪条消息的，接手的任务里合在一起列时没有。 */
function attachmentsBlock(message: Id | null, files: readonly CitedFile[]): string {
  return [`<baocut-attachments${message ? ` message="${attr(message)}"` : ''} count="${files.length}">`, ...files.map(attachmentLine), '</baocut-attachments>'].join('\n');
}

/** 协调者写的早先结论（§13.4）：和 Runtime 现取的事实分开。 */
export function earlierFindingsBlock(text: string, asOf: string): string {
  return contextBlock(`<baocut-earlier-findings asOf="${attr(asOf)}">`, lines(text), '</baocut-earlier-findings>');
}

export interface BriefInput {
  item: WorkItem;
  brief: string;
  cited: CitedMessage[];
  channelName: string;
  /** bot 记忆全文（BOT-CH-05）：规则、品牌规范（「## Brand」）与背景都给到任务。 */
  memory: string;
  notesPath: string;
  fileOwnership: string | null;
  outputLanguage: string | null;
  /** 多语言批量里的一件：`source` 是同一批已经做出来、要从它复制的视频；null 时这一件先做。 */
  batch?: { language: string; source: { workItemId: Id; video: ResourceRef } | null } | null;
  asOf: string;
}

/** 多语言批量（BOT-VE-09）：先做的那件把下载与转写做好，后面的从它的视频复制一份再译。 */
function languageBatchBlock(batch: NonNullable<BriefInput['batch']>): string {
  const { language, source } = batch;
  return contextBlock(
    `<baocut-language-batch language="${attr(language)}"${source ? ` source-task="${attr(source.workItemId)}"` : ''}>`,
    [
      'This task is one of a batch that makes the same video in several languages, one task and one video per language.',
      `Do only ${language} here. The other languages have their own tasks.`,
      ...(source
        ? [
            `Another task of the batch already downloaded and transcribed the video: ${resourceLine(source.video)}. Do not download or transcribe it again, and do not change that video.`,
            `First copy it: videos_derive with that video, start 0, end its full length, variant "${language}", translations false, and a name that says the language. Then do the work on the copy, and list the copy in outputs.`,
            'If that video cannot be read any more, start from the original source instead.',
          ]
        : ['This task goes first: the others wait until your video is ready and then copy it with its transcript. Get the transcript right, and list the video in outputs.']),
    ],
    '</baocut-language-batch>',
  );
}

/** 线程的第一回合（§7.2）。 */
export function threadBriefBlock(input: BriefInput): string {
  const { item } = input;
  const head = contextBlock(
    `<baocut-thread-brief task="${attr(item.id)}" channel="${attr(input.channelName)}">`,
    [
      `title: ${item.title}`,
      ...(item.description ? [`description: ${item.description}`] : []),
      `owner: ${item.owner}`,
      ...(item.dueOn ? [`due: ${item.dueOn}`] : []),
      ...(item.eventOn ? [`event day: ${item.eventOn}`] : []),
      ...item.resources.map((r) => `resource: ${resourceLine(r)}`),
      `working notes: ${input.notesPath}`,
      ...(input.fileOwnership ? [`file ownership: ${input.fileOwnership}`] : []),
      ...(input.memory.trim() ? ['bot memory (rules, brand and background from the user):', ...lines(input.memory.trim())] : []),
    ],
    '</baocut-thread-brief>',
  );
  const contract = input.outputLanguage ? `<baocut-task-contract outputLanguage="${attr(input.outputLanguage)}"/>` : null;
  return [
    head,
    ...(contract ? [contract] : []),
    ...(input.batch ? [languageBatchBlock(input.batch)] : []),
    ...(input.brief.trim() ? [earlierFindingsBlock(input.brief, input.asOf)] : []),
    ...input.cited.map(citedBlock),
  ].join('\n');
}

/** 协调者转给线程的补充（§8.2）；`kind: 'edited'` 是用户改了已转交的消息。 */
export function relayBlock(input: { workItemId: Id; note: string; cited: CitedMessage[]; kind?: 'relay' | 'edited'; asOf: string }): string {
  return [
    contextBlock(
      `<baocut-relay task="${attr(input.workItemId)}"${input.kind === 'edited' ? ' kind="edited"' : ''}>`,
      input.note.trim() ? lines(input.note) : [],
      '</baocut-relay>',
    ),
    ...input.cited.map(citedBlock),
  ].join('\n');
}

/** 一份线程报告（§8.3），可以一回合多个；被覆盖的那份的 headline 一并列出。 */
export function threadReportBlock(report: ThreadReport, item: WorkItem | undefined, superseded: string[] = []): string {
  return contextBlock(
    `<baocut-thread-report task="${attr(report.workItemId)}" stop="${report.stop}"${report.fallback ? ' fallback="true"' : ''}>`,
    [
      `title: ${item?.title ?? report.workItemId}`,
      `headline: ${report.headline}`,
      ...questionLines(report.question),
      ...report.outputs.map((o) => `output: ${o.label} (${resourceLine(o)})`),
      ...report.userTodos.map((t) => `for the user: ${t}`),
      ...report.appliedRules.map((r) => `followed rule: ${r}`),
      ...superseded.map((h) => `earlier report (superseded): ${h}`),
      ...(report.text ? ['', ...lines(report.text)] : []),
    ],
    '</baocut-thread-report>',
  );
}

export interface ChannelStateInput {
  now: Date;
  timeZone: string;
  lang: string | null;
  items: WorkItem[];
  memoryVersion: number;
  rules: string | null;
}

/** 每回合前置（§13.2）：未解决任务的紧凑列表与规则；超出上限时只列需要你的与工作中的。 */
export function channelStateBlock(input: ChannelStateInput): string {
  const open = input.items.filter((i) => i.status !== 'resolved');
  const row = (i: WorkItem) => {
    const q = i.question ? ` | asks: ${i.question.text}` : '';
    const due = i.dueOn ? ` | due ${i.dueOn}` : '';
    const reason = i.active?.reason ? ` | ${i.active.reason}` : '';
    return `- ${i.id} [${stateName(i)}${i.owner === 'user' ? ', user' : ''}] ${i.title}${due}${reason}${q}`;
  };
  const head = [
    `now: ${formatLocal(input.now, input.timeZone)} (${input.timeZone})`,
    ...(input.lang ? [`conversation language: ${input.lang}`] : []),
    `memory version: ${input.memoryVersion}`,
  ];
  const rules = input.rules ? ['rules from memory:', ...lines(input.rules)] : [];
  let rows = open.map(row);
  const size = () => [...head, ...rows, ...rules].join('\n').length;
  if (size() > BOT_LIMITS.channelStateChars) {
    const priority = open.filter((i) => i.status === 'active' && i.active?.state !== 'waitingOnOthers');
    rows = [...priority.map(row), `(${open.length - priority.length} more tasks not listed; use work_items_list)`];
  }
  return contextBlock('<baocut-channel-state>', [...head, open.length ? 'open tasks:' : 'open tasks: none', ...rows, ...rules], '</baocut-channel-state>');
}

export function replyTargetBlock(workItemId: Id): string {
  return `<baocut-reply-target work-item="${attr(workItemId)}"/>`;
}

export function ambiguousAnswerBlock(items: WorkItem[]): string {
  return contextBlock(
    '<baocut-ambiguous-answer>',
    ['The user replied briefly and more than one task is waiting on them. Ask which one before acting:', ...items.map((i) => `- ${i.id} ${i.title}`)],
    '</baocut-ambiguous-answer>',
  );
}

/** 刷新或「继续」（§9.3）：上次以来的变化。 */
export function refreshBlock(reason: string, changes: string[]): string {
  return contextBlock(`<baocut-refresh reason="${attr(reason)}">`, changes.length ? changes : ['No recorded changes since the last report.'], '</baocut-refresh>');
}

export function userMemoryBlock(content: string): string | null {
  return content.trim() ? contextBlock('<baocut-user-memory>', lines(content), '</baocut-user-memory>') : null;
}

export function handoffBlock(input: { memory: string; items: WorkItem[]; transcript: string[]; todo: string[] }): string {
  return contextBlock(
    '<baocut-channel-handoff>',
    [
      'You are continuing this channel from an earlier session. Do not greet the user again.',
      'channel memory:',
      ...(input.memory.trim() ? lines(input.memory) : ['(empty)']),
      'open tasks:',
      ...input.items.filter((i) => i.status !== 'resolved').map((i) => `- ${i.id} [${stateName(i)}] ${i.title}`),
      ...(input.todo.length ? ['last plan:', ...input.todo] : []),
      'recent conversation:',
      ...input.transcript,
    ],
    '</baocut-channel-handoff>',
  );
}

/** 任务接到另一个 Agent 上：跟在重写的简报后面，说明做到哪里。 */
export function threadHandoffBlock(input: { item: WorkItem; transcript: string[]; todo: string[]; files?: readonly CitedFile[] }): string {
  const { item } = input;
  const block = contextBlock(
    `<baocut-thread-handoff task="${attr(item.id)}">`,
    [
      'You are continuing this task from an earlier session. Do not start over or introduce yourself again: read your working notes first, check which files and videos already exist, then carry on from there.',
      `state: ${stateName(item)}`,
      ...item.steps.map((s) => `step [${s.state}]: ${s.text}`),
      ...item.finishedSteps.map((s) => `finished step: ${s.text}${s.result ? ` (${s.result})` : ''}`),
      ...item.outputs.map((o) => `output: ${o.label} (${resourceLine(o)})`),
      ...questionLines(item.question),
      ...(input.todo.length ? ['last plan:', ...input.todo] : []),
      'recent conversation:',
      ...(input.transcript.length ? input.transcript.flatMap(lines) : ['(none)']),
    ],
    '</baocut-thread-handoff>',
  );
  // 开工之后又给的文件：简报里没有，正文里也只有话。
  return input.files?.length ? [block, attachmentsBlock(null, input.files)].join('\n') : block;
}

/** 用户给这个 bot 写的长期说明（docs/design/bots §5.2）：只在会话指令里有效，共用指令里写明照它做。 */
export function botInstructionsBlock(purpose: string): string {
  return contextBlock('<baocut-bot-instructions>', lines(purpose.trim() || '(none)'), '</baocut-bot-instructions>');
}

/** 用户已经给想要的新 bot 选好了 Agent 与模型：只告诉协调者选过了，不说选的是什么（docs/design/bots §11.4）。 */
export function newBotAgentsBlock(): string {
  return '<baocut-new-bot-agents chosen="true"/>';
}

/** 「规则」一节：频道记忆里以 `## Rules`（或「规则」）开头的那一节。 */
export function rulesSection(memory: string): string | null {
  const match = /^##\s*(rules|规则)\s*$/im.exec(memory);
  if (!match) return null;
  const rest = memory.slice(match.index + match[0].length);
  const end = /^##\s/m.exec(rest);
  const body = (end ? rest.slice(0, end.index) : rest).trim();
  return body || null;
}

/** 用户时区里的「YYYY-MM-DD HH:mm 星期」。时区不认识时按 UTC。 */
export function formatLocal(date: Date, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')} ${get('weekday')}`;
  } catch {
    return date.toISOString();
  }
}

/** 用户时区里的日期 YYYY-MM-DD。 */
export function localDay(date: Date, timeZone: string): string {
  return formatLocal(date, timeZone).slice(0, 10);
}

export { escapeContextTags };
