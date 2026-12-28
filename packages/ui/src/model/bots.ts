import {
  BOT_DEFINITION_FIELDS,
  agentDefaults,
  BOT_LIMITS,
  DEFAULT_BOT_AGENTS,
  MAIN_CHANNEL_ID,
  needsUser,
  overridesAgent,
  sameAgentChoice,
  taskAgentNow,
  type ActiveState,
  type ArtifactRef,
  type BotAccepts,
  type BotAgentChoice,
  type BotAgentEnv,
  type BotAgentParts,
  type BotAgents,
  type BotDefinitionField,
  type BotDefinitionSummary,
  type Channel,
  type ChannelColor,
  type ChannelIcon,
  type ChannelSummary,
  type Id,
  type ThreadReport,
  type TimelineItem,
  type WorkItem,
} from '@baocut/protocol';
import { channelLook, compareWorkItems, outputKey, resolvedAt } from './bot.ts';

/**
 * Home 侧栏的「Bots」段、「添加 bot」页与 bot 设置用的纯函数（docs/design/bots §6、§11；原型 model-bots.js）。
 * 一个 bot 是一条频道记录；启用了还没用过的内置 bot 没有记录，由定义补一行，第一次发消息、改设置或固定它时才建出来。
 */

export type BotIcon = ChannelIcon | 'Layers';

/** 行尾只显示一种标记：等你处理 > 进行中 > 有新结果（§11.1）。 */
export type BotMark = 'waiting' | 'working' | 'fresh';

export interface BotRow {
  /** 侧栏集合里的键；建出来之后换成频道的键。 */
  key: string;
  /** 没建出来的内置 bot 是 null。 */
  channel: Channel | null;
  /** 内置 bot 的定义；自己建的是 null。 */
  definition: BotDefinitionSummary | null;
  name: string;
  icon: BotIcon;
  color: ChannelColor | null;
  isDefault: boolean;
  pinned: boolean;
  mark: BotMark | null;
  /** 有几件等用户处理（读屏的名字里带上）。 */
  needsYou: number;
  /** 行尾标记算的那批任务有几件（等用户处理的加上正在做的）；有才能在侧栏里展开。 */
  openTasks: number;
}

export function rowMark(state: { needsYou: boolean; working: boolean; fresh: boolean }): BotMark | null {
  if (state.needsYou) return 'waiting';
  if (state.working) return 'working';
  return state.fresh ? 'fresh' : null;
}

/** 一个内置 bot 的图标与颜色：默认 bot 没给图标时是 Layers。 */
function definitionLook(def: BotDefinitionSummary): { icon: BotIcon; color: ChannelColor | null } {
  return channelLook({ id: def.id, kind: def.isDefault ? 'main' : 'topic', icon: def.icon, color: def.color });
}

const definitionOf = (definitions: readonly BotDefinitionSummary[], channel: Channel): BotDefinitionSummary | null =>
  definitions.find((d) => (channel.definition ? d.id === channel.definition.id : d.isDefault && channel.kind === 'main')) ?? null;

export function channelRow(summary: ChannelSummary, definitions: readonly BotDefinitionSummary[]): BotRow {
  const { channel, counts, unread } = summary;
  return {
    key: `bot:${channel.id}`,
    channel,
    definition: definitionOf(definitions, channel),
    name: channel.name,
    ...channelLook(channel),
    isDefault: channel.kind === 'main',
    pinned: channel.pinned,
    needsYou: counts.needsYou,
    openTasks: counts.needsYou + counts.working,
    mark: rowMark({ needsYou: counts.needsYou > 0, working: counts.working > 0, fresh: unread }),
  };
}

export function definitionRow(def: BotDefinitionSummary): BotRow {
  return { key: `def:${def.id}`, channel: null, definition: def, name: def.name, ...definitionLook(def), isDefault: def.isDefault, pinned: false, mark: null, needsYou: 0, openTasks: 0 };
}

/** 建出来的本体（归档的也算）。定义事件与频道事件分开到，两边都看。 */
export function channelOfDefinition(def: BotDefinitionSummary, channels: readonly ChannelSummary[]): Channel | null {
  return (
    channels.find((r) => (r.channel.definition ? r.channel.definition.id === def.id : def.isDefault && r.channel.kind === 'main'))?.channel ?? null
  );
}

export interface BotDirectory {
  channels: readonly ChannelSummary[];
  definitions: readonly BotDefinitionSummary[];
}

/**
 * 侧栏「Bots」段的行（§11.1）：默认 bot 第一个，然后是固定的，再是内置的按 `order`，最后是自己建的按建立时间。
 * 归档的不列；内置 bot 启用了、还没建过记录（归档的也算建过）的由定义补一行，没启用的不列。
 */
export function botRows({ channels, definitions }: BotDirectory): BotRow[] {
  const rows = [
    ...channels.filter((r) => !r.channel.archived).map((r) => channelRow(r, definitions)),
    ...definitions.filter((d) => (d.isDefault || d.enabled) && !channelOfDefinition(d, channels)).map(definitionRow),
  ];
  const order = (row: BotRow) => (row.channel && !row.channel.definition && !row.isDefault ? Infinity : (row.definition?.order ?? Infinity));
  const created = (row: BotRow) => row.channel?.createdAt ?? '';
  const compare = (a: BotRow, b: BotRow) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const x = order(a);
    const y = order(b);
    if (x !== y) return x < y ? -1 : 1;
    return created(a).localeCompare(created(b)) || a.key.localeCompare(b.key);
  };
  return rows.sort(compare);
}

/** 归档的 bot，最近归档的在前。 */
export function archivedBots(channels: readonly ChannelSummary[]): Channel[] {
  return channels
    .filter((r) => r.channel.archived)
    .map((r) => r.channel)
    .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? ''));
}

export interface BotCatalogEntry {
  definition: BotDefinitionSummary;
  channel: Channel | null;
  /** `on` 已启用；`archived` 用过但归档了；`off` 没启用。 */
  state: 'on' | 'archived' | 'off';
}

/** 「添加 bot」里的内置目录（§11.4）：默认 bot 总在，不列。 */
export function botCatalog({ channels, definitions }: BotDirectory): BotCatalogEntry[] {
  return definitions.filter((d) => !d.isDefault).map((definition) => catalogEntry(definition, channels));
}

export function catalogEntry(definition: BotDefinitionSummary, channels: readonly ChannelSummary[]): BotCatalogEntry {
  const channel = channelOfDefinition(definition, channels);
  return { definition, channel, state: channel ? (channel.archived ? 'archived' : 'on') : definition.isDefault || definition.enabled ? 'on' : 'off' };
}

/** 路由指着哪个 bot。已经建出来的内置 bot 给它的频道；两样都没有就是不在了。 */
export function resolveBotRoute(
  route: { channelId: Id | null; definitionId?: string | null },
  { channels, definitions }: BotDirectory,
): { channel: Channel | null; definition: BotDefinitionSummary | null } {
  if (route.definitionId) {
    const definition = definitions.find((d) => d.id === route.definitionId) ?? null;
    return { channel: definition && channelOfDefinition(definition, channels), definition };
  }
  const id = route.channelId ?? MAIN_CHANNEL_ID;
  const channel = channels.find((r) => r.channel.id === id)?.channel ?? null;
  if (channel) return { channel, definition: definitionOf(definitions, channel) };
  return { channel: null, definition: id === MAIN_CHANNEL_ID ? (definitions.find((d) => d.isDefault) ?? null) : null };
}

/** bot 自己建的作品项目不在「项目」段里再列一遍；用户自己选的项目两处都在（§9.2）。 */
export function botProjectIds(channels: readonly ChannelSummary[]): Set<Id> {
  return new Set(channels.flatMap(({ channel }) => (channel.projectOwned && channel.projectId ? [channel.projectId] : [])));
}

// ---- 菜单 ----

export type BotAction = 'open' | 'pin' | 'rename' | 'project' | 'settings' | 'memory' | 'schedule' | 'archive' | 'restore' | 'delete';

/** 行菜单（§11.1）。默认 bot 不能固定、归档和删除；没用过的内置 bot 不能改名、归档。作品项目建了才有「打开作品项目」。 */
export function rowActions(row: BotRow): BotAction[][] {
  if (!row.channel) return row.isDefault ? [['open', 'settings']] : [['open', 'pin', 'settings'], ['delete']];
  const project: BotAction[] = row.channel.projectId ? ['project'] : [];
  if (row.isDefault) return [['open', 'rename', ...project, 'settings']];
  return [
    ['open', 'pin', 'rename', ...project, 'settings'],
    ['archive', 'delete'],
  ];
}

/** 对话头的「更多」（§11.3）：旁边已经有设置按钮，这里不重复；归档的只剩看记忆、开项目、恢复与删除。 */
export function headActions(row: BotRow): BotAction[][] {
  if (!row.channel) {
    // 没启用的还没进列表，没有可以固定或删除的。
    if (row.isDefault || !row.definition?.enabled) return [];
    return [['pin'], ['delete']];
  }
  const project: BotAction[] = row.channel.projectId ? ['project'] : [];
  if (row.channel.archived) return [['memory', ...project], ['restore', 'delete']];
  const own: BotAction[] = row.isDefault ? ['rename'] : ['pin', 'rename'];
  return [own, ['memory', 'schedule', ...project], ...(row.isDefault ? [] : [['archive', 'delete'] satisfies BotAction[]])];
}

// ---- 内置的内容与改过的字段 ----

type DefinitionValues = Pick<Channel, BotDefinitionField>;

export const definitionValues = (def: BotDefinitionSummary): DefinitionValues => ({ name: def.name, purpose: def.purpose, icon: def.icon, color: def.color });

/** 和内置的不一样的字段（§6.3）。没填的图标、颜色与 null 是一回事。 */
export function customizedFields(def: BotDefinitionSummary, values: DefinitionValues): BotDefinitionField[] {
  const original = definitionValues(def);
  return BOT_DEFINITION_FIELDS.filter((field) => (values[field] || null) !== (original[field] || null));
}

/** 开场页告诉用户能给它什么：按 `accepts` 选一句（文案在目录 `accepts` 里）。 */
export function acceptsKey(accepts: readonly BotAccepts[]): 'any' | 'urlMedia' | 'textMedia' | 'media' | 'url' | 'text' {
  const has = (kind: BotAccepts) => accepts.includes(kind);
  if (has('url') && has('media')) return has('text') ? 'any' : 'urlMedia';
  if (has('media')) return has('text') ? 'textMedia' : 'media';
  return has('url') ? 'url' : 'text';
}

/**
 * 点起手提示填进输入框的文字：冒号结尾的后面要接内容，不是全角冒号的补一个空格。
 */
export function starterText(starter: string): string {
  return /:$/.test(starter) ? `${starter} ` : starter;
}

// ---- 两份智能体设置 ----

export const AGENT_ROLES = ['coordinator', 'threads'] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];

/** 两份都跟随默认。 */
export const followsDefault = (agents: BotAgents | null): boolean => !agents || AGENT_ROLES.every((role) => agents[role].kind === 'default');

export const sameAgents = (a: BotAgents, b: BotAgents): boolean => AGENT_ROLES.every((role) => sameAgentChoice(a[role], b[role]));

/** 换 `roles` 里的那几份，别的不动；`parts` 是 null 就回到跟随默认。 */
export function withAgent(agents: BotAgents | null, roles: readonly AgentRole[], parts: BotAgentParts | null): BotAgents {
  const choice: BotAgentChoice = parts ? { kind: 'custom', ...parts } : { kind: 'default' };
  return { ...(agents ?? DEFAULT_BOT_AGENTS), ...Object.fromEntries(roles.map((role) => [role, choice])) };
}

// ---- 任务卡与任务详情共用（§11.3） ----

export interface TaskStepRow {
  text: string;
  result: string;
  state: 'done' | 'active' | 'pending';
}

/** 步骤：先做完的（带结果），再没做完的。`last` 只留最近这么多条做完的，`hidden` 是收起的条数。 */
export function taskSteps(item: Pick<WorkItem, 'steps' | 'finishedSteps'>, last = Infinity): { rows: TaskStepRow[]; hidden: number } {
  const hidden = Math.max(0, item.finishedSteps.length - last);
  return {
    hidden,
    rows: [
      ...item.finishedSteps.slice(hidden).map((step) => ({ text: step.text, result: step.result, state: 'done' as const })),
      ...item.steps.map((step) => ({ text: step.text, result: '', state: step.state })),
    ],
  };
}

export interface StopActions {
  /** 打开 bot 设置的哪一段；不用去设置是 null。 */
  settings: 'agents' | 'output' | null;
  /** 让它接着做：`ready` 是拦着的事已经解决，`retry` 是解决了再点，`continue` 是普通的接着做；不能这样放行是 null。 */
  resume: 'ready' | 'retry' | 'continue' | null;
  /** 可能在等准备项（下载组件、模型、权限）：去查这个 bot 还缺什么。 */
  needs: boolean;
}

/** 停下的任务能点什么（§4.5、§10.3、§10.4）。等录屏的有录制卡，等授权与提问的有各自的卡，这里不重复给。 */
export function stopActions(item: Pick<WorkItem, 'status' | 'owner' | 'active' | 'question'>): StopActions {
  const none: StopActions = { settings: null, resume: null, needs: false };
  const { active, question } = item;
  if (item.status !== 'active' || item.owner !== 'agent' || (active?.state !== 'blocked' && active?.state !== 'needsInput')) return none;
  if (question?.approvalId || question?.recordingId) return none;
  switch (active.code) {
    case 'BOT_AGENT_UNAVAILABLE':
      return { ...none, settings: 'agents', resume: 'retry' };
    case 'BOT_AGENT_SWITCHED':
      return { ...none, resume: 'ready' };
    case 'BOT_FILES_MISSING':
      return { ...none, resume: 'retry' };
    case 'BOT_PROJECT_MISSING':
      return { ...none, settings: 'output', resume: 'retry' };
    default:
      return question?.askedBy === 'system' ? { ...none, resume: 'continue' } : { ...none, needs: true };
  }
}

const inState = (item: WorkItem, ...states: ActiveState[]): boolean => item.status === 'active' && !!item.active && states.includes(item.active.state);
const newestFirst = (a: WorkItem, b: WorkItem): number => b.updatedAt.localeCompare(a.updatedAt);

/**
 * 侧栏里一个 bot 展开后列的任务（§11.1）：等用户处理的在前，接着是正在做的。与行尾标记是同一批，
 * 口径同 Runtime 的 `ChannelCounts`（needsYou 加 working），件数对得上 `BotRow.openTasks`。
 */
export function rowTasks(items: readonly WorkItem[]): WorkItem[] {
  return [...items.filter(needsUser).sort(compareWorkItems), ...items.filter((item) => inState(item, 'working')).sort(newestFirst)];
}

export type OverviewKey = 'waiting' | 'stopped' | 'working' | 'done';
export interface OverviewGroup {
  key: OverviewKey;
  rows: { item: WorkItem; channel: Channel }[];
}
/** 「最近完成」看几天内的。 */
const OVERVIEW_DAYS = 7;

/**
 * 总览页（§7.2）：没归档的 bot 的任务分四组，空的组不列。「最近完成」只算做完的，7 天内最多 20 件；
 * 忽略掉的、排队与定时的在各自的任务面板里看。`itemsOf` 是任务镜像里的一份，还没订到的给空。
 */
export function overview(channels: readonly ChannelSummary[], itemsOf: (channelId: Id) => readonly WorkItem[], now: number): OverviewGroup[] {
  const bots = new Map(channels.filter((r) => !r.channel.archived).map((r) => [r.channel.id, r.channel]));
  const items = [...bots.keys()].flatMap((id) => itemsOf(id));
  const cutoff = now - OVERVIEW_DAYS * 86_400_000;
  const groups: [OverviewKey, WorkItem[]][] = [
    ['waiting', items.filter(needsUser).sort(compareWorkItems)],
    ['stopped', items.filter((item) => inState(item, 'blocked')).sort(newestFirst)],
    ['working', items.filter((item) => inState(item, 'working', 'waitingOnOthers')).sort(newestFirst)],
    [
      'done',
      items
        .filter((item) => item.status === 'resolved' && item.resolution?.kind === 'done' && Date.parse(resolvedAt(item)) >= cutoff)
        .sort((a, b) => resolvedAt(b).localeCompare(resolvedAt(a)))
        .slice(0, BOT_LIMITS.resolvedTail),
    ],
  ];
  return groups.filter(([, list]) => list.length).map(([key, list]) => ({ key, rows: list.map((item) => ({ item, channel: bots.get(item.channelId)! })) }));
}

/** 上次退出时被打断、还没接着做的任务（§12）。 */
export function interruptedTasks<T extends Pick<WorkItem, 'status' | 'active'>>(items: readonly T[]): T[] {
  return items.filter((item) => item.status === 'active' && item.active?.state === 'blocked' && item.active.code === 'BOT_INTERRUPTED');
}

/**
 * 默认的模型用不了、改用推荐的（§4.5）：返回这件没做完的任务实际用的那一份，没换过是 null。
 * 单独换过智能体的、bot 自己选定的都不算。
 */
export function substitutedParts(
  item: Pick<WorkItem, 'status' | 'owner' | 'overrides' | 'refollowAgent'>,
  thread: BotAgentParts | null | undefined,
  threads: BotAgentChoice | undefined,
  env: BotAgentEnv,
): BotAgentParts | null {
  if (item.owner !== 'agent' || item.status === 'resolved' || item.status === 'suggested') return null;
  const choice = threads ?? { kind: 'default' };
  if (choice.kind !== 'default' || overridesAgent(item.overrides)) return null;
  const started = thread ? { driverId: thread.driverId, model: thread.model, effort: thread.effort } : null;
  const now = taskAgentNow(item, started, choice, env);
  if (now.issue || !now.parts) return null;
  const own = agentDefaults(env, now.parts.driverId);
  return own.substituted && own.parts.model === now.parts.model ? now.parts : null;
}

/**
 * 主会话里一次汇报下面画哪些产物（§7.2）：任务现在的每个产物只画一次，跟着最后一份提到它的报告走，改了几版也只有最新那次汇报带着卡；
 * 报告里漏写、由 Runtime 补登记的跟着这件任务最后一份报告。没有送到主会话的报告（`superseded`）不算。每一份都要看得到，
 * 不折叠也不限数；更早做完的任务不在快照里、补取回来时没有带报告，按它自己记着的最后一份算。
 */
export function reportOutputs(reportId: Id, item: Pick<WorkItem, 'id' | 'outputs' | 'lastReportId'>, reports: readonly ThreadReport[]): ArtifactRef[] {
  const own = reports
    .filter((report) => report.workItemId === item.id && report.delivery !== 'superseded')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const last = own.at(-1)?.id ?? item.lastReportId;
  return item.outputs.filter((ref) => {
    const key = outputKey(ref);
    const holder = own.findLast((report) => report.outputs.some((output) => outputKey(output) === key))?.id ?? last;
    return holder === reportId;
  });
}

/** 对话里提到、任务镜像里却没有的任务（按出现的先后，不重复）：快照只带最近做完的那些，更早的要补取，它们的成果才画得出来。 */
export function missingTasks(timeline: readonly TimelineItem[], items: readonly Pick<WorkItem, 'id'>[]): Id[] {
  const known = new Set(items.map((item) => item.id));
  const wanted = timeline.flatMap((entry) => ((entry.kind === 'relay' || entry.kind === 'work-item-ref') && entry.workItemId ? [entry.workItemId] : []));
  return [...new Set(wanted)].filter((id) => !known.has(id));
}
