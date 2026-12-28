import type { AgentMode } from './access.ts';
import type {
  AwaySummary,
  BotAgentChoice,
  BotAgents,
  BotSetup,
  BotSettings,
  BotStatus,
  BotTrace,
  Channel,
  ChannelColor,
  ChannelGroup,
  ChannelIcon,
  ChannelSummary,
  BotDefinitionField,
  InboxRow,
  ResourceRef,
  RevertPlan,
  ThreadReport,
  UserWorkItemEvent,
  WorkItem,
  WorkItemOverrides,
  WorkItemOwner,
  WorkItemPriority,
  WorkItemTransition,
} from './bot.ts';
import type { BotDefinitionSummary, BotReadiness } from './bot-definitions.ts';
import type { DriverId, Id, TimelineItem } from './domain.ts';
import type { Money } from './grants.ts';

/** Bot 投递的结果（技术方案 §8.1）。 */
export type DeliveryResult = 'steered' | 'held' | 'woke' | 'started' | 'dropped';

/** 频道可改的字段（`channels.update`）。 */
export interface ChannelPatch {
  name?: string;
  purpose?: string;
  /** null = 回到默认。 */
  icon?: ChannelIcon | null;
  color?: ChannelColor | null;
  /** 移进分组（分组不存在时 `not-found`），null = 移出分组。默认 bot 忽略这一项。 */
  groupId?: Id | null;
  /** 协调者与任务各用哪个智能体；可以只给一份。协调者从用户的下一句起用，任务那份只影响之后开的任务。 */
  agents?: { coordinator?: BotAgentChoice; threads?: BotAgentChoice };
  /** 旧写法：等于两份都设成这一个自定义值（没给的沿用协调者现在的）；不能和 `agents` 一起给。 */
  driverId?: DriverId;
  model?: string | null;
  effort?: string | null;
  /** 换作品项目：只影响之后做的，已有的文件不动。null = 下次要用时再自动新建一个。 */
  projectId?: Id | null;
  defaultAccessMode?: AgentMode | null;
  maxAccessMode?: AgentMode | null;
  pinned?: boolean;
  muted?: boolean;
  private?: boolean;
  outputLanguage?: string | null;
  stallMinutes?: number | null;
  concurrentThreads?: number;
  dailyBudget?: Money | null;
  monthlyBudget?: Money | null;
  unwantedKinds?: string[];
}

/** 任务可由用户改的字段（`workItems.update`）。 */
export interface WorkItemPatch {
  title?: string;
  description?: string;
  priority?: WorkItemPriority;
  dueOn?: string | null;
  eventOn?: string | null;
  resources?: ResourceRef[];
  dependsOn?: Id[];
  overrides?: WorkItemOverrides | null;
}

/**
 * Bot 模式的方法（docs/design/bot-mode 技术方案 §16.1）。主体都是用户：智能体主体调用 `forbidden`。
 * 频道对话与线程会话本身仍走 `conversations.send` / `steer` 等方法（`via`、`suggestionChipId`、`replyToItemId` 是 Bot 的附加参数）。
 */
export interface BotRpcMethods {
  /** `definitions` 是全部内置 bot（含没启用的），按清单的顺序，默认 bot 第一。 */
  'channels.list': { params: Record<string, never>; result: { channels: ChannelSummary[]; groups: ChannelGroup[]; definitions: BotDefinitionSummary[] } };
  /** 默认 bot 还没建过时建出来（BOT-CH-01），等于对它调 `channels.startDefinition`；不写第一条消息、不调用模型。 */
  'channels.ensureMain': { params: Record<string, never>; result: { channel: Channel } };
  'channels.create': {
    params: BotSetup & {
      name: string;
      templateId?: string | null;
      /** 从这个内置 bot 复制（没给的名称以外的字段用它的）：建出来的是普通 bot，不跟随更新，可以建好几个。 */
      fromDefinition?: string;
      /** 旧写法：等于两份都设成这一个自定义值；不能和 `agents` 一起给。 */
      driverId?: DriverId;
      model?: string | null;
      effort?: string | null;
      /** 直接建在这个分组里；分组不存在时 `not-found`。 */
      groupId?: Id | null;
      commandId?: Id;
    };
    result: { channel: Channel };
  };
  /**
   * 建出内置 bot 的本体（docs/design/bots §6.3）：第一次发消息、改设置或固定它的时候，和先改再启用。同一个内置 bot 只有一个，
   * 已经建过时返回已有的、不改它的设置；没启用的一起启用。`overrides` 里与内置不同的名称、说明、图标、颜色之后不再跟随更新。
   */
  'channels.startDefinition': {
    params: { definitionId: string; overrides?: BotSetup; outputLanguage?: string | null; commandId?: Id };
    result: { channel: Channel };
  };
  /** 启用或关掉一个还没用过的内置 bot：不建 bot，不调用模型。默认 bot 关不掉；已经用过的要走 `channels.delete`（`conflict`，`BOT_IN_USE`）。 */
  'channels.setDefinitionEnabled': { params: { definitionId: string; enabled: boolean }; result: { definition: BotDefinitionSummary } };
  /** 把这几个字段恢复成内置的内容，之后重新跟随应用升级与界面语言。不是内置 bot 时 `invalid-request`。 */
  'channels.resetToDefinition': { params: { channelId: Id; fields: BotDefinitionField[] }; result: { channel: Channel } };
  /** 开始前看缺什么（docs/design/bots §10.3）。`ownVideos` 是 bot 自己的文件夹里还有几个视频，能用 `channels.moveVideos` 搬走。 */
  'channels.readiness': { params: { channelId: Id } | { definitionId: string }; result: BotReadiness & { ownVideos: number } };
  'channels.update': { params: { id: Id; patch: ChannelPatch }; result: { channel: Channel } };
  /** 建分组；给了 `channelIds` 时把这些频道一起移进来（主频道跳过；有不存在的频道时 `not-found`，什么都不建）。 */
  'channelGroups.create': { params: { name: string; channelIds?: Id[] }; result: { group: ChannelGroup } };
  'channelGroups.update': { params: { id: Id; patch: { name?: string } }; result: { group: ChannelGroup } };
  /** 删分组不删频道：组里的频道回到没分组，不用确认。 */
  'channelGroups.delete': { params: { id: Id }; result: { deleted: true } };
  'channels.archive': { params: { id: Id }; result: { channel: Channel } };
  'channels.unarchive': { params: { id: Id }; result: { channel: Channel } };
  /**
   * `confirm` 与实时计数不符时 `conflict`（`details` 是实时计数）。默认 bot 不能删；删内置 bot 的本体时一起关掉它，以后能重新启用。作品项目、里面的视频与文档都留着；bot 自己的文件夹里
   * 还有视频而没给 `videos` 时 `conflict`（`details` 是 `{ code: 'BOT_FILES_HAVE_VIDEOS', videos }`）：`move` 先搬进作品项目，`discard` 一起删。
   */
  'channels.delete': {
    params: { id: Id; confirm: { threads: number; schedules: number }; videos?: 'move' | 'discard' };
    result: { deleted: true };
  };
  /** 把 bot 自己的文件夹里的视频（作品项目出现之前建的）搬进作品项目，没有时先建；有视频开着时 `conflict`，一个都不搬。 */
  'channels.moveVideos': { params: { id: Id }; result: { moved: number } };
  'channels.readMemory': { params: { id: Id }; result: { content: string; version: number } };
  /** 版本不符时 `conflict`，`details` 是 `{ content, version }`；超过上限或含敏感内容时 `invalid-request`。 */
  'channels.writeMemory': { params: { id: Id; content: string; ifVersion: number }; result: { version: number } };
  'channels.markSeen': { params: { id: Id; itemId: Id | null }; result: { channel: Channel } };
  /** 对话、任务（含转换记录与报告）、记忆导出成 Markdown + JSON；视频只列引用。 */
  'channels.export': { params: { id: Id; dir: string }; result: { path: string } };
  'bot.readUserMemory': { params: Record<string, never>; result: { content: string; version: number } };
  'bot.writeUserMemory': { params: { content: string; ifVersion: number }; result: { content: string; version: number } };
  'bot.settings': { params: { patch?: Partial<BotSettings> }; result: { settings: BotSettings } };

  /**
   * 频道的任务。给了 `limit` 或 `cursor` 时分页：按解决时间（没解决的按更新时间）从新到旧，每页最多 `limit` 条（默认 50，
   * 最多 200）；`nextCursor` 交回来取下一页，没有更多时为 null。不分页时一次给全部，`nextCursor` 为 null。
   * 界面用 `{ status: 'resolved', limit }` 翻看快照里最近 20 条之外更早解决的任务（§11.5）。
   */
  'workItems.list': {
    params: { channelId: Id; status?: WorkItem['status']; limit?: number; cursor?: string | null };
    result: { items: WorkItem[]; nextCursor: string | null };
  };
  'workItems.get': { params: { id: Id }; result: { item: WorkItem; transitions: WorkItemTransition[]; reports: ThreadReport[] } };
  'workItems.create': {
    params: {
      channelId: Id;
      title: string;
      owner: WorkItemOwner;
      description?: string;
      priority?: WorkItemPriority;
      dueOn?: string | null;
      start?: boolean;
      commandId?: Id;
    };
    result: { item: WorkItem };
  };
  /**
   * 把一条普通会话收进 bot（BOT-TK-10）：建一件待你审阅的任务，它的任务会话带着那条会话的对话，原会话不动。同一条会话在这个 bot
   * 里已经有没结束的任务时返回那一件（`existing`）。会话还在跑时 `busy`。
   */
  'workItems.import': { params: { channelId: Id; conversationId: Id }; result: { item: WorkItem; existing: boolean } };
  'workItems.update': { params: { id: Id; patch: WorkItemPatch }; result: { item: WorkItem } };
  'workItems.transition': { params: { id: Id; event: UserWorkItemEvent }; result: { item: WorkItem } };
  'workItems.stop': { params: { id: Id }; result: { item: WorkItem } };
  'workItems.redirect': { params: { id: Id; text: string; oldWork: 'stop' | 'keep' }; result: { item: WorkItem } };
  'workItems.refresh': { params: { id: Id }; result: { delivered: DeliveryResult } };
  'workItems.move': { params: { id: Id; toChannelId: Id }; result: { item: WorkItem } };
  'workItems.revertAll': {
    params: { id: Id; dryRun?: boolean; keepUserEdits?: boolean };
    result: { plan: RevertPlan } | { restored: { videoId: Id; version: number }[] };
  };
  'workItems.deleteRecord': {
    params: { id: Id; dryRun?: boolean; confirm?: { files: string[] } };
    result: { files: string[]; keptShared: string[]; deleted: boolean };
  };

  /**
   * 点提议卡的按钮。接受新 bot 的草稿就是建 bot：`edits` 是「先改再建」改过的，没给的用卡上的；智能体依次取
   * `edits.agents`、卡上的 `agents`、跟随默认。接受提议的内置 bot 就是启用它（归档的恢复；已经在用的只打开，不改它的设置）。
   * 卡已经处理过或作废时 `conflict`。
   */
  'bot.proposals.respond': {
    params: { conversationId: Id; itemId: Id; accept: boolean; edits?: BotSetup };
    result: { resultId: Id | null };
  };
  'bot.make.run': { params: { channelId: Id }; result: { runId: Id; shown: number } };
  'bot.react': { params: { conversationId: Id; itemId: Id; emoji: string }; result: { taskId: Id | null } };
  'bot.status': { params: Record<string, never>; result: BotStatus };
  'bot.awaySummary': { params: { channelId: Id }; result: AwaySummary };
  'bot.inbox': { params: Record<string, never>; result: { rows: InboxRow[] } };
  'bot.trace': { params: { channelId: Id }; result: BotTrace };
  'bot.pauseAutomation': { params: { paused: boolean }; result: { paused: boolean } };
  /** 用户改自己亲手打的消息（BOT-EX-06）：原文留在 `history`，转交过的线程收到新旧两版。 */
  'conversations.editMessage': { params: { conversationId: Id; itemId: Id; text: string }; result: { item: TimelineItem } };
}
