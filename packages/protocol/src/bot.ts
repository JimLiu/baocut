import type { AgentMode } from './access.ts';
import type { ArtifactRelaySource } from './artifacts.ts';
import type { BotDefinitionSummary } from './bot-definitions.ts';
import type { AttachmentRef, ConversationActivity, DriverId, Id, TaskStatus, TimelineItem } from './domain.ts';
import type { Money } from './grants.ts';
import type { MessageRef } from './message-ref.ts';
import type { ScheduleCadence } from './schedule.ts';

/**
 * Bot 模式（docs/design/bot-mode）：频道、任务（WorkItem）、线程报告与提示。频道对话与线程都是普通的 `Conversation`
 * （`role` 区分），这里只放 Bot 自己的状态。字段长度与条数是硬限制（`BOT_LIMITS`），Runtime 在状态机与工具里同时校验。
 */

export type ChannelKind = 'main' | 'topic';

/** 主频道的固定 id（技术方案 §5.2）：两个窗口同时第一次打开也只建出一个。 */
export const MAIN_CHANNEL_ID = 'chan_main';

export interface ChannelLimits {
  concurrentThreads: number;
  dailyBudget: Money | null;
  monthlyBudget: Money | null;
}

/**
 * 频道图标可选的 S2 workflow 图标名（24 个）。主频道固定用 `Layers`、不着色、不进分组，不在这里面；给主频道设图标、颜色或分组时
 * Runtime 忽略（存下的总是 null）。
 */
export const CHANNEL_ICONS = [
  'Chat',
  'Video',
  'MovieCamera',
  'Filmstrip',
  'Microphone',
  'MusicNote',
  'Camera',
  'Image',
  'Edit',
  'Brush',
  'Translate',
  'Education',
  'Lightbulb',
  'Code',
  'ChartBarVert',
  'Target',
  'Calendar',
  'Email',
  'Briefcase',
  'UserGroup',
  'Heart',
  'Star',
  'GlobeGrid',
  'Home',
] as const;
export type ChannelIcon = (typeof CHANNEL_ICONS)[number];

/** 频道颜色：S2 色板里有 200（底色）与 1000（图标）两档的色相。 */
export const CHANNEL_COLORS = ['magenta', 'red', 'orange', 'yellow', 'green', 'seafoam', 'cyan', 'blue', 'indigo', 'purple'] as const;
export type ChannelColor = (typeof CHANNEL_COLORS)[number];

/** 频道侧栏的分组：只有名字；频道的 `groupId` 指过来，空的分组也留着。按建立的先后排。 */
export interface ChannelGroup {
  id: Id;
  /** ≤ 40 字（与频道名同一条规则）。 */
  name: string;
  createdAt: string;
  updatedAt: string;
}

/** 一个角色用哪个智能体（docs/design/bots §3.1）。自定义时三项一起定，免得换了 Agent 还带着上一家的模型名。 */
export type BotAgentChoice =
  /** 跟随设置里的默认 Agent、模型与强度；用的时候现取（`bot-agents.ts`）。 */
  | { kind: 'default' }
  | { kind: 'custom'; driverId: DriverId; model: string | null; effort: string | null };

/** 一个 bot 的两份：接用户的话、分派任务的协调者，与真正做活的任务。 */
export interface BotAgents {
  coordinator: BotAgentChoice;
  threads: BotAgentChoice;
}

/** 建 bot 时能一起定的设置：新建对话框、「先改再建」交的就是这些（docs/design/bots §13）。 */
export interface BotSetup {
  name?: string;
  purpose?: string;
  icon?: ChannelIcon | null;
  color?: ChannelColor | null;
  agents?: BotAgents;
  outputLanguage?: string | null;
  defaultAccessMode?: AgentMode | null;
  maxAccessMode?: AgentMode | null;
  concurrentThreads?: number;
  dailyBudget?: Money | null;
  monthlyBudget?: Money | null;
  /** 作品项目用哪个已登记的项目；null（默认）= 第一次做出视频或文档时自动新建。 */
  projectId?: Id | null;
}

/** 内置 bot 里用户改过就不再跟随升级的字段。 */
export const BOT_DEFINITION_FIELDS = ['name', 'purpose', 'icon', 'color'] as const;
export type BotDefinitionField = (typeof BOT_DEFINITION_FIELDS)[number];

export interface Channel {
  id: Id;
  kind: ChannelKind;
  name: string;
  purpose: string;
  /** null = 界面按默认取：默认 bot 是 Layers，其余是对话气泡。 */
  icon: ChannelIcon | null;
  /** null = 界面按默认取：默认 bot 不着色，其余按 id 取一个颜色。 */
  color: ChannelColor | null;
  /** 所在的分组；null = 没分组。主频道总是 null。 */
  groupId: Id | null;
  /** 频道对话（`role: 'channel'`）。 */
  conversationId: Id;
  /** 用户的选择，协调者与任务分开。 */
  agents: BotAgents;
  /** 协调者会话此刻实际用的 Agent、模型与强度：Runtime 写，客户端改 `agents`。 */
  driverId: DriverId;
  model: string | null;
  effort: string | null;
  /** 作品项目（docs/design/bots §9）；null = 还没有，第一次做出视频或文档时再建。 */
  projectId: Id | null;
  /** 作品项目是 Runtime 替这个 bot 建的：「项目」段不再列一次，从 bot 菜单打开。用户自己选的项目两处都在。 */
  projectOwned: boolean;
  /** 这个 bot 是内置 bot 的本体时有值；从内置 bot 复制出来的是普通 bot，为 null。 */
  definition: { id: string; version: string; customized: BotDefinitionField[] } | null;
  /** null = 跟随全局默认。 */
  defaultAccessMode: AgentMode | null;
  /** 线程与任务级覆盖的上限（BOT-SF-01）；null = 不设上限。 */
  maxAccessMode: AgentMode | null;
  /** 从哪个内置 bot 来的：本体与复制出来的都记。 */
  templateId: string | null;
  /** 开场页的起手提示（BOT-SG-04）：起草它的智能体写的，或从内置 bot 带来的。没有时不显示。 */
  starters?: string[];
  pinned: boolean;
  archived: boolean;
  archivedAt: string | null;
  limits: ChannelLimits;
  /** 产物语言（BCP 47）；null = 跟随界面语言，开任务时解析成具体语言写进简报（docs/design/bots §6.3）。 */
  outputLanguage: string | null;
  /** 不被其他频道读取（BOT-CH-12）。 */
  private: boolean;
  /** 只进徽标与收件箱，不弹系统通知（BOT-NF-08）。 */
  muted: boolean;
  /** 卡住检测的分钟数（频道覆盖），null = 全局默认。 */
  stallMinutes: number | null;
  /** 用户上次看到的位置（BOT-BH-08）。 */
  lastSeen: { at: string; itemId: Id | null } | null;
  /** MEMORY.md 的版本号，写入时校验。 */
  memoryVersion: number;
  /** 不想要的建议与提示的类别（BOT-MK-10）：kindTag 列表。 */
  unwantedKinds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ChannelCounts {
  needsYou: number;
  working: number;
  /** 接下来与定时的。 */
  upNext: number;
  suggested: number;
  /** 定时的（`scheduled`）：归档与删除的确认框里写「其中几条定时的会暂停」。 */
  scheduled: number;
  /** 还没解决的任务（建议不算）：归档的确认框用。 */
  open: number;
}

export interface ChannelSummary {
  channel: Channel;
  unread: boolean;
  counts: ChannelCounts;
  lastActivityAt: string;
  /**
   * 频道的花费（BOT-NF-04）；没有账本时为 null。`tasks` 是各任务（按任务 id）从开始到现在累计的花费，没花过的不列。
   * 只算供应商报告了金额的调用；有几种币种时取第一种。
   */
  spend: { today: Money | null; month: Money | null; tasks?: Record<Id, Money> } | null;
}

/** 会话在 Bot 模式里的角色（技术方案 §4.2）：缺省等于 `chat`。 */
export type ConversationRole = 'chat' | 'channel' | 'thread';

// ---- 任务 ----

export type WorkItemStatus = 'suggested' | 'upNext' | 'scheduled' | 'active' | 'resolved';
export type ActiveState = 'working' | 'needsReview' | 'needsInput' | 'blocked' | 'waitingOnOthers';
export type Resolution = 'done' | 'dismissed' | 'merged';
export type BotActor = 'user' | 'coordinator' | 'thread' | 'system';
export type WorkItemOwner = 'agent' | 'user';
export type WorkItemPriority = 'high' | 'medium' | 'low';
export type DateSetBy = 'user' | 'agent';

export const WORK_ITEM_STATUSES: readonly WorkItemStatus[] = ['suggested', 'upNext', 'scheduled', 'active', 'resolved'];
export const ACTIVE_STATES: readonly ActiveState[] = ['working', 'needsReview', 'needsInput', 'blocked', 'waitingOnOthers'];

export interface WorkItemStep {
  text: string;
  state: 'pending' | 'active';
}

export interface WorkItemQuestionOption {
  label: string;
  description: string | null;
}

export interface WorkItemQuestion {
  /** 提问在前，≤ 140。 */
  text: string;
  kind: 'review' | 'input';
  options: WorkItemQuestionOption[];
  /** 智能体的推荐；`risky` 时必须为 null。 */
  pick: number | null;
  /** 花钱、外发、不可撤销。 */
  risky: boolean;
  askedBy: 'thread' | 'coordinator' | 'system';
  /** 由审批或提问卡推出时指向它（统一审批号）。 */
  approvalId: Id | null;
  /** 由提问卡推出时那一问的 id（`agents.answerQuestion` 按它作答）；没打开线程也能在收件箱里直接回答。 */
  questionId?: Id | null;
  /** 在等用户录屏（docs/design/bots §10.4）：任务上放这次录制的录制卡，录完任务自己接着做。 */
  recordingId?: Id | null;
}

export type ResourceRef =
  | { kind: 'video'; projectId: Id; videoId: Id }
  | { kind: 'file'; path: string }
  | { kind: 'space'; entryId: Id }
  | { kind: 'doc' | 'slides' | 'design'; id: Id }
  | { kind: 'message'; conversationId: Id; itemId: Id }
  | { kind: 'video-range'; projectId: Id; videoId: Id; startMs: number; endMs: number }
  | { kind: 'work-item'; workItemId: Id };

export type ArtifactRef = ResourceRef & { label: string; version: string | null };

export type SuggestionTrigger = 'manual' | 'channel-created' | 'item-resolved' | 'thread-report' | 'new-media';

export interface SuggestionMeta {
  reason: string;
  owner: WorkItemOwner;
  evidence: ResourceRef[];
  trigger: SuggestionTrigger;
  kindTag: string;
  /** kindTag + 对象 id 的哈希：14 天去重窗口的键。 */
  subjectKey: string;
  expiresAt: string;
}

export interface WorkItemTemplate {
  title: string;
  description: string;
  owner: WorkItemOwner;
  /** 线程简报的正文。 */
  prompt: string;
  resources: ResourceRef[];
  /** 用户接受提议时看到并同意的访问模式；每次建出的任务都用它（仍不高于频道上限）。没有时跟随频道。 */
  accessMode?: AgentMode | null;
}

/** 关任务的证据（技术方案 §9.5）：结构化引用，Runtime 逐条核验。 */
export type Evidence =
  | { kind: 'export'; projectId: Id; videoId: Id; exportId: Id }
  | { kind: 'job'; jobId: Id; attempt: number }
  | { kind: 'video-version'; projectId: Id; videoId: Id; version: string }
  | { kind: 'past-date'; date: string };

export interface WorkItemResolution {
  kind: Resolution;
  by: BotActor;
  at: string;
  evidence: Evidence[] | null;
  /** 用户确认完成的那条消息。 */
  confirmedBy: Id | null;
  mergedInto: Id | null;
}

export interface WorkItemOverrides {
  accessMode: AgentMode | null;
  /** 只给这一件换的智能体，三项按组解析（`resolveTaskAgent`）。 */
  driverId: DriverId | null;
  model: string | null;
  effort: string | null;
  budget: Money | null;
  outputLanguage: string | null;
}

export type WorkItemSourceKind = 'conversation' | 'manual' | 'make' | 'schedule' | 'thread' | 'import';

/** 任务停下时，界面要给出专门入口的几种原因。 */
export type WorkItemStopCode = 'BOT_AGENT_UNAVAILABLE' | 'BOT_AGENT_SWITCHED' | 'BOT_FILES_MISSING' | 'BOT_PROJECT_MISSING' | 'BOT_RECORDING_ENDED' | 'BOT_INTERRUPTED';

export interface WorkItem {
  id: Id;
  channelId: Id;
  title: string;
  /** 用户写的标题智能体不能改。 */
  titleBy: 'user' | 'agent';
  description: string;
  owner: WorkItemOwner;
  status: WorkItemStatus;
  /**
   * `code`：停下的原因要让界面给出专门的入口时才有。`BOT_AGENT_UNAVAILABLE` 是智能体用不了（打开 bot 设置、重试、只给这件换一个），
   * `BOT_AGENT_SWITCHED` 是停在这上面时换成了能用的，等用户点「继续」；`BOT_FILES_MISSING` 是开工前发现用户给的文件不在了，
   * `BOT_PROJECT_MISSING` 是要新建视频或交付文档时作品项目的目录不在（外置盘没接上）；`BOT_RECORDING_ENDED` 是等着的录屏没录成（关掉了
   * 启动器、丢弃了、失败了），点「继续」时再填一次；`BOT_INTERRUPTED` 是上次退出时被打断，有两件以上时可以一次全部继续。
   */
  active: { state: ActiveState; reason: string | null; since: string; code?: WorkItemStopCode } | null;
  resolution: WorkItemResolution | null;
  priority: WorkItemPriority;
  /** 截止日（YYYY-MM-DD，用户时区）：过了不等于不用做。 */
  dueOn: string | null;
  /** 事件日：任务是为某个活动做的；只由用户或用户原话里的日期设。 */
  eventOn: string | null;
  /**
   * 截止日与事件日是谁定的（BOT-TK-06「你定的 / 来自你的消息」）：`user` 是你在界面里设的，`agent` 是智能体按你的消息写的。
   * 没有日期、或旧数据里没记时缺省。
   */
  dueOnBy?: DateSetBy;
  eventOnBy?: DateSetBy;
  /** `scheduled` 时的开始时刻（RFC 3339）。 */
  startAt: string | null;
  steps: WorkItemStep[];
  finishedSteps: { text: string; result: string; at: string }[];
  updates: { text: string; at: string; by: BotActor }[];
  outcome: string | null;
  question: WorkItemQuestion | null;
  resources: ResourceRef[];
  outputs: ArtifactRef[];
  dependsOn: Id[];
  /** 多语言批量里的一件（BOT-VE-09）：批号、批里的次序、这一件的语言与这批共同的标题。单独的任务缺省。 */
  batch?: { id: Id; index: number; language: string; title: string };
  overrides: WorkItemOverrides | null;
  /** 任务会话下一回合之前按 bot 现在的任务设置重新取智能体（清掉了单独的选择，或因智能体用不了停下）；取过就去掉。 */
  refollowAgent?: true;
  /** 任务第一次动某部视频前的版本，整体撤销用（BOT-EX-19）。 */
  baseVersions: { projectId: Id; videoId: Id; version: number }[];
  lastProgressAt: string | null;
  /** 定时巡检上一次让线程看来源变化的时刻（BOT-EX-08）：之后再变才再看。 */
  patrolledAt?: string;
  budgetWarnedAt: string | null;
  /** 线程写过的频道目录内文件（相对路径），删除任务记录用（BOT-EX-20）。 */
  files: string[];
  suggestion: SuggestionMeta | null;
  /** `conversationId` 只在 `import` 上有：任务是从这条普通会话收进来的（BOT-TK-10）。 */
  source: { kind: WorkItemSourceKind; messageId: Id | null; scheduleId: Id | null; runId: Id | null; conversationId?: Id };
  threadId: Id | null;
  /** 开过几次线程（简报的幂等键）。 */
  threadStarts: number;
  lastReportId: Id | null;
  /** 审批期间收到、等审批结束再落的报告停点（技术方案 §9.3）。 */
  deferredStop: ThreadStop | null;
  /** `needsInput` 之前的子状态（审批结束时回到它）。 */
  beforeInput: ActiveState | null;
  /** 提醒过的标记（技术方案 §11.4）：同一任务同一原因只提一次。 */
  reminded: string[];
  createdAt: string;
  updatedAt: string;
}

export type ThreadStop = 'done' | 'needs-review' | 'needs-input' | 'blocked' | 'waiting';

export interface ThreadReport {
  id: Id;
  workItemId: Id;
  threadId: Id;
  taskId: Id;
  stop: ThreadStop;
  /** 第一句结论，≤ 120。 */
  headline: string;
  text: string;
  question: WorkItemQuestion | null;
  outputs: ArtifactRef[];
  userTodos: string[];
  followUps: string[];
  waitingFor: { jobIds: Id[]; workItemIds: Id[]; note: string | null } | null;
  /** 这一次照着哪几条记忆规则做的：规则的原文，截短（BOT-EX-11）。 */
  appliedRules: string[];
  /** 线程没有写、由 Runtime 兜底写的。 */
  fallback: boolean;
  createdAt: string;
  delivery: 'pending' | 'delivered' | 'superseded';
}

export type WorkItemStateName = WorkItemStatus | ActiveState | Resolution;

export interface WorkItemTransition {
  workItemId: Id;
  from: WorkItemStateName;
  to: WorkItemStateName;
  actor: BotActor;
  /** 机器可读：'report:needs-review'、'approval:pending'、'user:resolve'… */
  cause: string;
  note: string | null;
  at: string;
  /** 关任务时核验过的证据、替用户关时用户的那条消息。 */
  evidence?: Evidence[];
  citedMessageId?: Id;
}

/** 一次「建议任务」的运行记录：何时、为何跑、写出几条、留下几条；没跑成的写原因。 */
export interface BotMakeRun {
  id: Id;
  trigger: SuggestionTrigger;
  at: string;
  candidates: number;
  shown: number;
  /** 自动触发被挡下的原因：'budget'、'global-cap'、'channel-cap'。 */
  reason?: string;
  error?: string;
}

/** 一次换上下文：主会话（`workItemId` 为 null）或任务会话换了新的智能体会话。 */
export interface BotHandoff {
  conversationId: Id;
  workItemId: Id | null;
  generation: number;
  at: string;
  text: string;
}

/** 诊断页「Bot」一节要的、别处拿不到的记录（BOT-NF-09）；任务的状态流转与报告走 `workItems.get`。新的在前。 */
export interface BotTrace {
  conversationId: Id;
  handoffs: BotHandoff[];
  makeRuns: BotMakeRun[];
}

/** 状态机的事件（技术方案 §9.1）。 */
export type WorkItemEvent =
  | { type: 'accept'; start: boolean; owner?: WorkItemOwner; title?: string }
  | { type: 'dismiss' }
  | { type: 'expire' }
  | { type: 'schedule'; startAt: string }
  | { type: 'unschedule' }
  | { type: 'start' }
  | { type: 'due' }
  | { type: 'report'; report: ThreadReport }
  | { type: 'thread-activity'; activity: ConversationActivity; taskStatus: TaskStatus | null }
  /** `deferredReport`：审批结束时，审批期间收到、只记下停点的那份报告（Runtime 按 `lastReportId` 找来），用来恢复它的提问与原因。 */
  | { type: 'approval'; approvalId: Id; pending: boolean; question?: WorkItemQuestion | null; deferredReport?: ThreadReport | null }
  | { type: 'user-replied'; note?: string }
  | { type: 'unblocked'; cause: string }
  | { type: 'stalled'; reason: 'no-progress' | 'job-hung' | 'budget'; note: string }
  | { type: 'resolve'; evidence: Evidence[] | null; confirmedBy?: Id }
  | { type: 'reopen'; citedMessageId?: Id }
  | { type: 'merge'; into: Id }
  | { type: 'set-owner'; owner: WorkItemOwner }
  | { type: 'stop' };

/** 用户方法能发的事件（`workItems.transition`）。 */
export type UserWorkItemEvent = Extract<
  WorkItemEvent,
  { type: 'accept' | 'dismiss' | 'schedule' | 'unschedule' | 'start' | 'resolve' | 'reopen' | 'set-owner' | 'unblocked' }
>;

// ---- 会话里的新条目 ----

export interface CitedMessage {
  messageId: Id;
  conversationId: Id;
  author: 'user' | 'coordinator';
  via: UserMessageVia | null;
  text: string;
  truncated: boolean;
  at: string;
  /**
   * 用户随这条消息给的全部文件（docs/design/bots §8）：不受 `text` 截断影响，任务靠它拿到素材。旧记录没有，
   * 读的时候用 `citedFiles`。
   */
  files?: CitedFile[];
}

/** 用户随消息给的一个文件。 */
export type CitedFile =
  /** 传上来、已经存进 Runtime 的附件；`path` 是它在这台电脑上的位置。 */
  | { kind: 'upload'; attachment: AttachmentRef; path: string }
  /** 用户电脑上的原文件或文件夹，不复制。 */
  | { kind: 'local'; path: string; entry: 'file' | 'folder' };

export function citedFiles(cited: readonly CitedMessage[]): CitedFile[] {
  return cited.flatMap((c) => c.files ?? []);
}

/** 会话里引用的附件：用户消息带的，与任务的简报、转交里引用的。 */
export function attachmentsIn(items: readonly TimelineItem[]): AttachmentRef[] {
  return items.flatMap((item) => {
    if (item.kind === 'user-message') return item.attachments ?? [];
    if (item.kind === 'relay') return citedFiles(item.cited).flatMap((f) => (f.kind === 'upload' ? [f.attachment] : []));
    return [];
  });
}

export type UserMessageVia = 'typed' | 'suggestion' | 'reaction' | 'notification';

export type RelayDirection = 'report' | 'brief' | 'relay' | 'refresh' | 'schedule' | 'make' | 'moved' | 'artifact';

export interface RelayBody {
  direction: RelayDirection;
  workItemId: Id | null;
  reportId: Id | null;
  from: { role: 'coordinator' | 'thread' | 'system'; conversationId: Id | null };
  text: string;
  cited: CitedMessage[];
  /** 简报里约定的文件归属：任务换到新的原生会话时要重写简报，留着它。 */
  fileOwnership?: string;
  /**
   * `direction: 'artifact'` 时是哪份作品交来的；这时 `text` 是用户自己写的话，后台动作结束交来的没有人写的话，是空串。
   * 3.26 之前的记录没有这个字段，`text` 是 Open Artifacts 的英文摘要。
   */
  artifact?: ArtifactRelaySource;
}

export type ProposalBody =
  /** 新 bot 的草稿；`templateId` 是起草时作底的内置 bot。 */
  | { type: 'channel'; name: string; purpose: string; icon: ChannelIcon | null; color: ChannelColor | null; templateId: string | null; starters?: string[] }
  /** 提议用现成的内置 bot：接受就是启用（或恢复、打开）它。 */
  | { type: 'definition'; definitionId: string }
  | { type: 'schedule'; name: string; cadence: ScheduleCadence; template: WorkItemTemplate; accessMode: AgentMode | null }
  | { type: 'suggestions'; workItemIds: Id[] };

export interface ProposalState {
  proposal: ProposalBody;
  /** 用户在「添加 bot」页给新 bot 选的两份；没选过、或不是新 bot 的提议时是 null。智能体给不了。 */
  agents: BotAgents | null;
  status: 'pending' | 'accepted' | 'declined' | 'stale';
  resultId: Id | null;
}

/** 说明的第一行，截到 `max` 个字：给别的 bot、对话头部与提示看，不当指令用。 */
export function purposeHeadline(purpose: string, max: number = BOT_LIMITS.purposeHeadline): string {
  const line = purpose.split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line;
}

export type SuggestionChipKind = 'answer' | 'confirm' | 'decline' | 'other' | 'next-step' | 'starter' | 'disambiguate';

export interface SuggestionChip {
  id: Id;
  label: string;
  text: string;
  kind: SuggestionChipKind;
  kindTag: string | null;
  fillOnly: boolean;
  recommended: boolean;
  answers: { approvalId: Id; optionIndex: number } | null;
  target: { workItemId: Id } | null;
  action: { kind: 'resolve'; workItemId: Id } | null;
}

export interface SuggestionsBody {
  forItemId: Id;
  source: 'agent' | 'question' | 'system';
  chips: SuggestionChip[];
  state: 'open' | 'used' | 'stale';
  usedChipId: Id | null;
}

// ---- 设置、收件箱、通知 ----

export interface BotSettings {
  /** 用户时区（IANA）；null = 系统时区。 */
  timeZone: string | null;
  quietHours: { start: string; end: string; enabled: boolean };
  stallMinutes: number;
  maxConcurrentThreads: number;
  background: boolean;
  /** 菜单栏（macOS）/ 托盘图标（需求 §11.8）：默认不显示，用户在设置里打开；只在开着后台服务时生效。 */
  trayIcon: boolean;
  openAtLogin: boolean;
  automationPaused: boolean;
  /** Make 的自动触发（需求 §6.2 BOT-MK-02、§11.8）：关掉后只有手动「Make」才生成建议。 */
  makeAutoTrigger: boolean;
  /** 补充提示（技术方案 §12.1 的 `system` 来源）：智能体没给提示时，Runtime 在「要我……吗」下面补「好」「不」。 */
  supplementHints: boolean;
  /** 每日汇总（需求 BOT-MK-08）：早上过了免打扰时段，在默认 bot 的主会话里写一条，不调模型。默认关。 */
  dailyDigest: boolean;
}

export const DEFAULT_BOT_SETTINGS: BotSettings = {
  timeZone: null,
  quietHours: { start: '22:00', end: '08:00', enabled: true },
  stallMinutes: 20,
  maxConcurrentThreads: 6,
  background: false,
  trayIcon: false,
  openAtLogin: false,
  automationPaused: false,
  makeAutoTrigger: false,
  supplementHints: true,
  dailyDigest: false,
};

export type BotNotificationReason = 'needs-review' | 'needs-input' | 'reminder' | 'unattended-approval' | 'stalled';

export interface BotNotificationEvent {
  type: 'bot.notification';
  channelId: Id;
  workItemId: Id;
  reason: BotNotificationReason;
  headline: string;
  question: WorkItemQuestion | null;
  at: string;
  /** 静音频道：只计入角标，不弹通知。 */
  muted: boolean;
}

export interface InboxRow {
  channelId: Id;
  channelName: string;
  workItemId: Id;
  title: string;
  state: ActiveState;
  question: WorkItemQuestion | null;
  /** 待处理的授权（付费调用带金额）。 */
  approval: { approvalId: Id; summary: string; cost: Money | null } | null;
  priority: WorkItemPriority;
  since: string;
}

export interface AwaySummary {
  since: string | null;
  done: AwaySummaryRow[];
  needsYou: AwaySummaryRow[];
  stopped: AwaySummaryRow[];
  firstUnreadItemId: Id | null;
}

export interface AwaySummaryRow {
  id: Id;
  title: string;
  headline: string | null;
}

export interface BotStatus {
  workingThreads: { workItemId: Id; channelId: Id; title: string }[];
  nextSchedules: { scheduleId: Id; name: string; nextAt: string }[];
  paused: boolean;
  /** 常驻条件（技术方案 §15.2）：有活要等。 */
  resident: boolean;
  needsYou: number;
}

/** 整体撤销的试算结果（BOT-EX-19）。 */
export interface RevertPlan {
  videos: {
    projectId: Id;
    videoId: Id;
    baseVersion: number;
    /** 这期间你自己在编辑器里改过的版本；`changes` 是那一版里你的操作（版本记录的操作说明与次数），旧 Runtime 不给。 */
    userEdits: { version: number; at: string; changes?: { label: string; labelRef?: MessageRef; count: number }[] }[];
    agentOnlyPossible: boolean;
    reason: string | null;
  }[];
}

// ---- 主题 ----

export interface ChannelsSnapshot {
  channels: ChannelSummary[];
  /** 按建立的先后。 */
  groups: ChannelGroup[];
  /** 全部内置 bot，含没启用的（docs/design/bots §6）：按清单的顺序，默认 bot 第一。 */
  definitions: BotDefinitionSummary[];
  settings: BotSettings;
}

/**
 * 删分组时先为组里每个频道发 `channel.upsert`（`groupId` 已是 null），再发 `channel-group.removed`；建分组并放进频道时先发
 * `channel-group.upsert`。客户端因此不会拿着指向不存在分组的频道。
 */
export type ChannelsEvent =
  | { type: 'channel.upsert'; summary: ChannelSummary }
  | { type: 'channel.removed'; id: Id }
  | { type: 'channel-group.upsert'; group: ChannelGroup }
  | { type: 'channel-group.removed'; id: Id }
  /** 启用、关掉、建出本体或换界面语言之后，整份替换。 */
  | { type: 'bot.definitions'; definitions: BotDefinitionSummary[] }
  | { type: 'bot.settings'; settings: BotSettings }
  | BotNotificationEvent;

export interface WorkItemsSnapshot {
  items: WorkItem[];
  /** 快照里只给最近这么多条已解决的。 */
  resolvedTail: number;
  reports: ThreadReport[];
}

export type WorkItemsEvent =
  | { type: 'work-item.upsert'; item: WorkItem }
  | { type: 'work-item.removed'; id: Id }
  | { type: 'work-item.transition'; transition: WorkItemTransition }
  | { type: 'work-item.report'; report: ThreadReport };

export function workItemsTopic(channelId: Id): `work-items:${Id}` {
  return `work-items:${channelId}`;
}

export function parseWorkItemsTopic(topic: string): Id | null {
  return topic.startsWith('work-items:') ? topic.slice('work-items:'.length) : null;
}

/** 对话里一件任务占位（`work-item-ref`）的条目 id：一件任务在一个对话里只有一条。 */
export function workItemRefId(workItemId: Id): Id {
  return `ref_${workItemId}`;
}

// ---- 限制 ----

export const BOT_LIMITS = {
  channelName: 40,
  groupName: 40,
  channelPurpose: 8000,
  /** 说明给别的 bot、对话头部与提示看的那一行。 */
  purposeHeadline: 200,
  /** 说明进建议生成器的部分。 */
  purposeForMake: 2000,
  title: 140,
  description: 280,
  steps: 6,
  stepText: 120,
  updateText: 80,
  updatesKept: 50,
  questionText: 140,
  questionOptions: 4,
  optionLabel: 40,
  resources: 5,
  /** 一件任务留着的产物：主会话要逐个显示（长视频切短片会有很多条），这个数只防失控。 */
  outputs: 200,
  headline: 120,
  reportText: 8000,
  brief: 8000,
  note: 4000,
  citedMessages: 8,
  /** 一批最多几种语言。 */
  batchLanguages: 12,
  citedText: 4000,
  chips: 4,
  chipLabel: 12,
  chipText: 80,
  nextStepChips: 3,
  channelMemoryBytes: 16 * 1024,
  userMemoryBytes: 8 * 1024,
  resolvedTail: 20,
  concurrentThreads: 3,
  maxConcurrentThreads: 6,
  pendingSuggestionsPerChannel: 3,
  pendingSuggestionsTotal: 9,
  makeAutoPerDay: 3,
  suggestionTtlDays: 7,
  dismissMemoryDays: 14,
  channelStateChars: 6000,
  handoffChars: 40_000,
} as const;

/** 进行中的子状态里哪些算「等你」。 */
export function needsUser(item: Pick<WorkItem, 'status' | 'active' | 'owner'>): boolean {
  return item.status === 'active' && (item.active?.state === 'needsReview' || item.active?.state === 'needsInput');
}

/**
 * 一个问题选项怎么送达：Runtime 自己问的（卡住时「继续还是停止」、要你在场才能跑）没有提问卡，第一个选项是继续（`unblocked`），
 * 第二个是停止（`workItems.stop`）；提问卡推出的按卡作答；线程报告里的问题把选项原话发给线程。
 */
export function questionAnswerRoute(question: Pick<WorkItemQuestion, 'askedBy' | 'approvalId' | 'options'>, index: number): 'continue' | 'stop' | 'card' | 'message' {
  if (question.askedBy === 'system' && !question.approvalId) return index === 0 ? 'continue' : 'stop';
  return question.approvalId ? 'card' : 'message';
}

/** 任务等的是一次授权审批（不是提问）：Runtime 提的、指向一张审批卡、没有选项。 */
export function isApprovalQuestion(question: WorkItemQuestion): question is WorkItemQuestion & { approvalId: Id } {
  return question.askedBy === 'system' && !!question.approvalId && !question.options.length;
}
