import {
  isApprovalQuestion,
  questionAnswerRoute,
  type ArtifactRef,
  type BotDefinitionSummary,
  type BotReadiness,
  type Channel,
  type ChannelSummary,
  type Id,
  type ThreadReport,
  type WorkItem,
  type WorkItemQuestion,
} from '@baocut/protocol';
import { M } from './bots-copy.ts';

/**
 * `baocut bots` 的参数、输出与判断（docs/design/bots §8.5）。只有纯函数，单独可测；连 Runtime 的部分在 `bots.ts`。
 */

export type BotsCommand =
  | { kind: 'list' }
  | { kind: 'show' | 'enable' | 'memory'; bot: string }
  | { kind: 'send'; message: string }
  | { kind: 'tasks'; bot: string | null }
  | { kind: 'task'; taskId: Id }
  | { kind: 'wait'; taskIds: Id[] }
  | { kind: 'reply'; taskId: Id; text: string }
  | { kind: 'start' | 'stop' | 'done' | 'reopen'; taskId: Id };

export function parseBotsArgs(args: readonly string[]): BotsCommand {
  const [action = 'list', ...rest] = args;
  const one = (missing: string): string => {
    if (rest.length !== 1) throw new Error(missing);
    return rest[0]!;
  };
  switch (action) {
    case 'list':
      if (rest.length) throw new Error(M.help);
      return { kind: 'list' };
    case 'show':
    case 'enable':
    case 'memory':
      return { kind: action, bot: one(M.missingBot) };
    case 'send': {
      const message = rest.join(' ').trim();
      if (!message) throw new Error(M.missingMessage);
      return { kind: 'send', message };
    }
    case 'tasks':
      if (rest.length > 1) throw new Error(M.missingBot);
      return { kind: 'tasks', bot: rest[0] ?? null };
    case 'task':
      return { kind: 'task', taskId: one(M.missingTask) };
    case 'wait':
      if (!rest.length) throw new Error(M.missingTask);
      return { kind: 'wait', taskIds: [...new Set(rest)] };
    case 'reply': {
      const [taskId, ...words] = rest;
      const text = words.join(' ').trim();
      if (!taskId) throw new Error(M.missingTask);
      if (!text) throw new Error(M.missingMessage);
      return { kind: 'reply', taskId, text };
    }
    case 'start':
    case 'stop':
    case 'done':
    case 'reopen':
      return { kind: action, taskId: one(M.missingTask) };
    default:
      throw new Error(M.help);
  }
}

// ---- 找 bot ----

export interface BotDirectory {
  channels: readonly ChannelSummary[];
  definitions: readonly BotDefinitionSummary[];
}

/** 一个 bot：建出来的有 `channel`；内置 bot 有 `definition`（启用了还没用过的没有 `channel`）。 */
export interface BotTarget {
  name: string;
  channel: Channel | null;
  definition: BotDefinitionSummary | null;
  counts: ChannelSummary['counts'] | null;
}

/** 全部 bot：默认 bot 第一，其余内置 bot 按清单的顺序，再是自己建的。没启用的内置 bot 也列，归档的排在最后。 */
export function botTargets({ channels, definitions }: BotDirectory): BotTarget[] {
  const byId = new Map(channels.map((summary) => [summary.channel.id, summary]));
  const used = new Set<Id>();
  const builtIn = [...definitions]
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.order - b.order)
    .map((definition): BotTarget => {
      const summary = definition.channelId ? byId.get(definition.channelId) : undefined;
      if (summary) used.add(summary.channel.id);
      return { name: summary?.channel.name ?? definition.name, channel: summary?.channel ?? null, definition, counts: summary?.counts ?? null };
    });
  const own = channels
    .filter((summary) => !used.has(summary.channel.id))
    .map((summary): BotTarget => ({ name: summary.channel.name, channel: summary.channel, definition: null, counts: summary.counts }));
  const all = [...builtIn, ...own];
  return [...all.filter((bot) => !bot.channel?.archived), ...all.filter((bot) => bot.channel?.archived)];
}

/** 按 id（bot 的或内置定义的）或名称找；名称不分大小写，重名时报错并列出 id。没给时是默认 bot。 */
export function findBot(targets: readonly BotTarget[], query: string | null): BotTarget {
  if (query === null) {
    const main = targets.find((bot) => bot.definition?.isDefault || bot.channel?.kind === 'main');
    if (main) return main;
    throw new Error(M.missingBot);
  }
  const byId = targets.find((bot) => bot.channel?.id === query || bot.definition?.id === query);
  if (byId) return byId;
  const wanted = query.trim().toLowerCase();
  const named = targets.filter((bot) => bot.name.trim().toLowerCase() === wanted);
  if (named.length > 1) throw new Error(M.botAmbiguous(query, named.map(botId)));
  if (!named[0]) throw new Error(M.botNotFound(query, targets.map((bot) => bot.name)));
  return named[0];
}

export const botId = (bot: BotTarget): string => bot.channel?.id ?? bot.definition!.id;

/** `list` 的一行：只带找到它、知道它在做什么要用的；说明全文在 `show`。 */
export function botRow(bot: BotTarget): Record<string, unknown> {
  return {
    id: botId(bot),
    name: bot.name,
    summary: bot.definition?.summary ?? null,
    isDefault: bot.definition?.isDefault ?? false,
    builtIn: bot.definition !== null,
    enabled: !isOff(bot),
    archived: bot.channel?.archived ?? false,
    counts: bot.counts,
  };
}

/** 没启用的内置 bot：还不能派活。 */
export const isOff = (bot: BotTarget): boolean => !!bot.definition && !bot.definition.enabled;

// ---- 等任务 ----

const lastReport = (item: Pick<WorkItem, 'lastReportId'>, reports: readonly ThreadReport[]): ThreadReport | undefined =>
  reports.find((report) => report.id === item.lastReportId);

/**
 * 这件任务是不是自己不会再往前走了：做完了、等用户、停下了，或者还没人让它开始。在排队的、在等后台作业或别的任务的还会自己接着做，
 * 不算；报告说在等外面的人或事的，只有用户能让它继续，算。
 */
export function isSettled(item: WorkItem, reports: readonly ThreadReport[]): boolean {
  if (item.status === 'upNext') return !item.reminded.includes('queued');
  if (item.status !== 'active') return true;
  if (item.active?.state === 'working') return false;
  if (item.active?.state !== 'waitingOnOthers') return true;
  const waiting = lastReport(item, reports)?.waitingFor;
  return !item.dependsOn.length && !waiting?.jobIds.length && !waiting?.workItemIds.length;
}

/** 停在这里等用户先做一件事（回答、批准、处理停下的原因）。待审阅的已经有成果，不算。 */
export const isStuck = (item: WorkItem): boolean => item.status === 'active' && (item.active?.state === 'needsInput' || item.active?.state === 'blocked');

/**
 * 这一句话引出的任务：回合里放了任务卡的，加上发之前没在做、现在在做或排上队的（协调者把话转给了原有的任务）。
 */
export function tasksOfTurn(before: readonly WorkItem[], after: readonly WorkItem[], started: ReadonlySet<Id>): WorkItem[] {
  const running = (item: WorkItem | undefined): boolean => !!item && !isSettled(item, []);
  const old = new Map(before.map((item) => [item.id, item]));
  return after.filter((item) => started.has(item.id) || (running(item) && !running(old.get(item.id))));
}

// ---- 回答 ----

export type ReplyPlan =
  | { via: 'approval'; approvalId: Id; allow: boolean }
  | { via: 'runtime'; resume: boolean }
  | { via: 'card'; approvalId: Id; questionId: Id; answer: string }
  | { via: 'message'; text: string };

/**
 * 一句回答怎么送达（与界面上点选项一样，`questionAnswerRoute`）：选项的编号或原话选那一项，别的话当自己写的答案。
 * 授权审批只认 yes / no。没有在问时就是对任务说的一句话。
 */
export function planReply(question: WorkItemQuestion | null, reply: string): ReplyPlan {
  if (!question) return { via: 'message', text: reply };
  if (isApprovalQuestion(question)) {
    const word = reply.trim().toLowerCase();
    if (word !== 'yes' && word !== 'y' && word !== 'no' && word !== 'n') throw new Error(M.answerYesNo);
    return { via: 'approval', approvalId: question.approvalId, allow: word.startsWith('y') };
  }
  const index = /^\d+$/.test(reply.trim())
    ? Number(reply.trim()) - 1
    : question.options.findIndex((option) => option.label.toLowerCase() === reply.trim().toLowerCase());
  const option = question.options[index];
  if (option) {
    const route = questionAnswerRoute(question, index);
    if (route === 'continue' || route === 'stop') return { via: 'runtime', resume: route === 'continue' };
  }
  const text = option?.label ?? reply;
  if (question.approvalId && question.questionId) {
    return { via: 'card', approvalId: question.approvalId, questionId: question.questionId, answer: text };
  }
  return { via: 'message', text };
}

// ---- 输出 ----

export function stateOf(item: WorkItem): keyof typeof M.status {
  if (item.status === 'active') return item.active?.state ?? 'working';
  if (item.status === 'resolved') return item.resolution?.kind ?? 'done';
  return item.status;
}

export function formatBots(targets: readonly BotTarget[]): string[] {
  return targets.map((bot) => {
    const tags = [
      bot.definition?.isDefault ? M.tags.default : bot.definition ? M.tags.builtIn : null,
      bot.channel?.archived ? M.tags.archived : isOff(bot) ? M.tags.off : null,
    ].filter(Boolean);
    const counts = bot.counts
      ? [
          bot.counts.needsYou ? `${M.status.needsInput} ${bot.counts.needsYou}` : null,
          bot.counts.working ? `${M.status.working} ${bot.counts.working}` : null,
          bot.counts.upNext ? `${M.status.upNext} ${bot.counts.upNext}` : null,
        ].filter(Boolean)
      : [];
    return [`${bot.name}  ${botId(bot)}`, tags.join(' · '), counts.join(' · ')].filter(Boolean).join('  ');
  });
}

export function formatBot(bot: BotTarget, readiness: BotReadiness, tasks: readonly WorkItem[]): string[] {
  const missing = readiness.items.filter((item) => item.state === 'missing');
  return [
    ...formatBots([bot]),
    ...section(M.labels.instructions, indent(bot.channel?.purpose ?? bot.definition?.purpose ?? '')),
    ...section(M.labels.missing, missing.map((item) => `  ${item.detail}`)),
    ...section(M.labels.tasks, tasks.map(taskLine)),
  ];
}

/** 一件任务一行；在问的、停下的带上问什么、为什么，每份成果各占一行，一份不少。 */
export function formatTasks(items: readonly WorkItem[]): string[] {
  return items.flatMap((item) => [taskLine(item), ...questionLines(item), ...item.outputs.map(outputLine)]);
}

export function formatTask(item: WorkItem, reports: readonly ThreadReport[]): string[] {
  const report = lastReport(item, reports);
  return [
    taskLine(item),
    ...indent(item.description),
    ...section(M.labels.steps, [
      ...item.finishedSteps.map((step) => `  ✓ ${step.text}`),
      ...item.steps.map((step) => `  ${step.state === 'active' ? '▸' : '·'} ${step.text}`),
    ]),
    ...questionLines(item),
    ...section(M.labels.report, indent(report?.text ?? item.outcome ?? '')),
    ...section(M.labels.outputs, item.outputs.map(outputLine)),
  ];
}

export function taskLine(item: WorkItem): string {
  return `${item.id}  ${M.status[stateOf(item)]}  ${item.title}`;
}

/** 在问的一句（带编号的选项），或停下的原因。 */
export function questionLines(item: WorkItem): string[] {
  const question = item.question;
  const reason = item.status === 'active' ? item.active?.reason : null;
  if (!question) return reason ? [`    ${reason}`] : [];
  return [
    ...(reason && question.askedBy === 'system' ? [`    ${reason}`] : []),
    `    ${question.text}`,
    ...question.options.map((option, i) => `      ${i + 1}. ${option.label}${option.description ? ` — ${option.description}` : ''}`),
  ];
}

/** 成果的一行：名称，再是别的命令要用的标识或路径。 */
export function outputLine(output: ArtifactRef): string {
  return `    → ${[output.label, outputLocator(output)].filter(Boolean).join('  ')}`;
}

function outputLocator(output: ArtifactRef): string {
  switch (output.kind) {
    case 'video':
    case 'video-range':
      return output.videoId;
    case 'file':
      return output.path;
    case 'space':
      return output.entryId;
    case 'message':
      return output.itemId;
    case 'work-item':
      return output.workItemId;
    default:
      return output.id;
  }
}

const indent = (text: string): string[] => (text.trim() ? text.trim().split('\n').map((line) => `  ${line}`) : []);

const section = (title: string, lines: readonly string[]): string[] => (lines.length ? ['', title, ...lines] : []);
