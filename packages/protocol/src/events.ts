import type { ApprovalOutcome, PendingApproval } from './access.ts';
import type {
  AgentSetupRun,
  Conversation,
  Id,
  Project,
  Seq,
  SpaceEntry,
  SpaceScanIssue,
  TaskSummary,
  TimelineItem,
  VideoCreated,
} from './domain.ts';
import type { GrantsEvent, GrantsSnapshot } from './grants.ts';
import type { JobsEvent, JobsSnapshot } from './jobs.ts';
import type { RecordingsEvent, RecordingsSnapshot } from './recordings.ts';
import type { BrowserEvent, BrowserHostEvent, BrowserHostSnapshot, BrowserSnapshot } from './browser.ts';
import type { LegacyImportEvent, LegacyImportSnapshot } from './legacy-import.ts';
import type { LibraryEvent, LibrarySnapshot } from './library.ts';
import type { Schedule } from './schedule.ts';
import type { ChannelsEvent, ChannelsSnapshot, WorkItemsEvent, WorkItemsSnapshot } from './bot.ts';
import type { AgentsView } from './methods.ts';
import type { ModelsEvent, ModelsSnapshot } from './models.ts';
import type { SettingsEvent, SettingsSnapshot } from './settings.ts';
import type { ServicesEvent, ServicesSnapshot } from './services.ts';
import type { VideoTopicEvent, VideoTopicSnapshot } from './video.ts';
import type { ArtifactsEvent, ArtifactsSnapshot } from './artifacts.ts';

/**
 * 订阅的主题（架构设计 §4.4、§4.5）：按资源订阅，一条连接多路复用。
 *
 * - `directory`：项目与会话列表（侧栏的投影）。
 * - `tasks`：所有会话的任务（任务中心与标题栏的进度），以及会话与对外服务的待处理审批。
 * - `space`：Space 目录（架构设计 §5.7）。
 * - `jobs`：长计算（语音识别等）的状态、阶段与进度（架构设计 §7）。
 * - `models`：模型服务的能力视图（`models.capabilities`，架构设计 §6.8）；配置、默认值、模型包或节点变化时送达新视图。
 * - `settings`：Runtime 持有的偏好设置（架构设计 §5.10）；快照是全部键的有效值与默认值，之后每次变化送 `settings.updated`。
 * - `services`：对外服务的状态与待处理的服务审批（架构设计 §4.8）。
 * - `library`：用户库的条目（架构设计 §5.9）。
 * - `grants`：数据外发的授权与用量（架构设计 §12.5）；快照是全部授权，之后每条授权的变化（发放、用量、撤销）送 `grant.upsert`。
 * - `agent-setup`：应用内运行的 Agent 安装与升级命令（`agents.runSetup`，架构设计 §12.9）的状态与输出。
 * - `agents`：Agent（Driver）的探测结果与偏好（`agents.list` 的视图，架构设计 §3.11）；快照是上次的结果（启动时来自磁盘缓存），
 *   每个 Driver 的后台探测完成、偏好变化时送 `agents.updated`。
 * - `legacy-import`：旧版项目的导入询问与这次启动里的导入（架构设计 §2.7，`legacy-import.ts`）；快照是等回答的询问与导入的进展，
 *   询问出现或消失时送 `prompt.updated`，导入每有进展送 `run.updated`。
 * - `artifacts`：Open Artifacts 作品（docs/design/artifacts）：daemon 连上没有，智能体要给用户看的作品，作品页面（Shell）发给宿主的消息。
 * - `channels`：Bot 模式的频道摘要（docs/design/bot-mode 技术方案 §16.2），连同 Bot 设置与通知事件。
 * - `work-items:<channelId>`：一个频道的任务、转换记录与线程报告。
 * - `conversation:<id>`：一个会话的内容（卡片投影）。
 * - `video:<id>`：一个已打开的视频的投影（命令与协议规范 §10）。
 *
 * 每个主题有自己的序号，彼此不共用游标。
 */
export type Topic =
  | 'directory'
  | 'tasks'
  | 'space'
  | 'jobs'
  | 'models'
  | 'settings'
  | 'services'
  | 'library'
  | 'grants'
  | 'agent-setup'
  | 'agents'
  | 'legacy-import'
  | 'channels'
  /** 屏幕录制（屏幕录制设计 §7）：当前与没有收完的录制。只在本机：Web 服务不开放。 */
  | 'recordings'
  | 'artifacts'
  /** 内置浏览器（内置浏览器设计 §4、§9）：标签的归属与状态，给界面。只在本机：Web 服务不开放。 */
  | 'browser'
  /** 浏览器宿主通道（内置浏览器设计 §3）：按连接各给一份，只送给已登记为宿主的那条连接（`browserHost.attach`）。 */
  | 'browser-host'
  | `work-items:${Id}`
  | `conversation:${Id}`
  | `video:${Id}`;

export function conversationTopic(conversationId: Id): Topic {
  return `conversation:${conversationId}`;
}

export function parseConversationTopic(topic: string): Id | null {
  return topic.startsWith('conversation:') ? topic.slice('conversation:'.length) : null;
}

export function videoTopic(videoId: Id): Topic {
  return `video:${videoId}`;
}

export function parseVideoTopic(topic: string): Id | null {
  return topic.startsWith('video:') ? topic.slice('video:'.length) : null;
}

export interface DirectorySnapshot {
  projects: Project[];
  conversations: Conversation[];
}

export type DirectoryEvent =
  | { type: 'project.upsert'; project: Project }
  /** 项目从登记里移除（`projects.remove`）：它的会话已经各自发过 `conversation.removed`。 */
  | { type: 'project.removed'; projectId: Id }
  | { type: 'conversation.upsert'; conversation: Conversation }
  | { type: 'conversation.removed'; conversationId: Id };

export interface TasksSnapshot {
  tasks: TaskSummary[];
  /**
   * 待处理的审批，会话的与对外服务的都在这里（架构设计 §3.12），旧的在前。Runtime 总是给出；
   * 可选只是为了让只认任务的旧镜像（没有这个字段）照样能套用 `tasks` 主题的事件。
   */
  approvals?: PendingApproval[];
  /** 定时任务（产品设计 §6.1「定时任务」），新建的在前。同 `approvals`，可选只为旧镜像。 */
  schedules?: Schedule[];
}

export type TasksEvent =
  | { type: 'task.upsert'; task: TaskSummary }
  | { type: 'task.removed'; taskId: Id }
  | { type: 'approval.upsert'; approval: PendingApproval }
  | { type: 'approval.removed'; approvalId: Id; outcome: ApprovalOutcome }
  | { type: 'schedule.upsert'; schedule: Schedule }
  | { type: 'schedule.removed'; scheduleId: Id };

export interface SpaceSnapshot {
  entries: SpaceEntry[];
  issues: SpaceScanIssue[];
  /** 首次扫描还没完成。 */
  scanning: boolean;
}

/**
 * 增量；整体重扫时发一条 `catalog.replaced`，客户端不必逐条比对。
 * `video.created` 不改目录：终端（CLI）或对外服务（MCP）的外部 Agent 新建了一部视频，桌面据此等它有了内容再在功能区打开（产品设计 §3.3）。
 * 会话里的智能体新建的不发（会话里有 `video-created`），界面自己建的也不发。
 */
export type SpaceEvent =
  | { type: 'entry.upsert'; entry: SpaceEntry }
  | { type: 'entry.removed'; entryId: Id }
  | { type: 'catalog.replaced'; snapshot: SpaceSnapshot }
  | { type: 'video.created'; video: ExternalVideoCreated };

/** 外部 Agent 新建的视频：`by` 是来自终端还是对外服务（MCP）。 */
export interface ExternalVideoCreated extends Omit<VideoCreated, 'videoRevision'> {
  by: 'cli' | 'mcp';
}

export interface ConversationSnapshot {
  conversation: Conversation;
  /** 按出现顺序排列。 */
  items: TimelineItem[];
  /**
   * 只给了最近几个回合时（`tail`，架构设计 §11.3）：`items` 里连续的那一段从记录的第几条开始，0 或没有表示从头起都在。
   * 这一段之前的、被段里条目引用的任务条目（完成收件箱唤醒的旧任务）放在 `items` 最前面，不算在这一段里。
   */
  offset?: number;
}

/** 会话的一页更早的条目（`conversations.page`）：记录里 `[offset, before)` 这一段，起点对齐回合开头。 */
export interface ConversationPage {
  items: TimelineItem[];
  offset: number;
}

/** 会话主题默认只送最近这么多个回合；更早的由客户端按需翻页（`conversations.page`）。 */
export const CONVERSATION_TAIL_TURNS = 30;

/** 在会话中查找的结果（`conversations.search`）：有命中的用户消息与回复，按记录先后。 */
export interface ConversationSearch {
  hits: ConversationSearchHit[];
  /** 命中超过 `CONVERSATION_SEARCH_LIMIT` 处：只给了最近的那么多处，更早的没列。 */
  truncated: boolean;
}

export interface ConversationSearchHit {
  itemId: Id;
  /** 条目在会话记录里的下标，与快照、翻页的 `offset` 同一口径：小于客户端的 `offset` 时还没载入。 */
  index: number;
  /** 这条正文里有几处（在原始文本上数，界面高亮在渲染出来的文字上找，Markdown 记号与链接地址会让两边差几处）。 */
  count: number;
}

/** 一次查找最多数这么多处命中，从最近的往前数。 */
export const CONVERSATION_SEARCH_LIMIT = 1000;

/**
 * 会话主题的事件。流式文本以 `item.append` 增量送达，但保留条目身份与完成边界：
 * 终态总以一条 `item.upsert` 收尾（架构设计 §4.5）。
 */
export type ConversationEvent =
  /** `index`：条目在记录里的位置（只追加、不重排）。客户端没有这一条且它在已载入的那一段之前时忽略。 */
  | { type: 'item.upsert'; item: TimelineItem; index?: number }
  | { type: 'item.append'; itemId: Id; field: 'text' | 'output'; delta: string }
  | { type: 'conversation.updated'; conversation: Conversation }
  | { type: 'conversation.removed' };

/**
 * `agent-setup` 主题。不做成 Job（`jobs` 主题）：JobRecord 没有输出行，必填的是模型计算的字段
 * （内容哈希、Provider、模型包、输入哈希），Job 还会持久化进账本、出现在 `jobs.list` 与智能体的任务工具里。
 * 运行记录只在内存里，留最近的若干次（新的在前）。
 */
export interface AgentSetupSnapshot {
  runs: AgentSetupRun[];
}

export type AgentSetupEvent =
  /** 新的一次运行，或状态变了（运行中 → 终态）；带完整的记录。 */
  | { type: 'setup.updated'; run: AgentSetupRun }
  /** 追加的输出行。客户端追加后只留最后 `AGENT_SETUP_OUTPUT_LINES` 行。 */
  | { type: 'setup.output'; runId: Id; lines: string[] };

/** `agents` 主题：快照就是 `agents.list` 的视图；`checking` 列出还没有任何探测结果、正在首次探测的 Driver（它们不在 `drivers` 里）。 */
export type AgentsSnapshot = AgentsView;
export type AgentsEvent =
  /** 某个 Driver 的探测完成（含后台刷新与纠正）或偏好变化；带完整的新视图，客户端整体替换。 */
  { type: 'agents.updated'; view: AgentsView };

export interface TopicMap {
  directory: { snapshot: DirectorySnapshot; event: DirectoryEvent };
  tasks: { snapshot: TasksSnapshot; event: TasksEvent };
  space: { snapshot: SpaceSnapshot; event: SpaceEvent };
  jobs: { snapshot: JobsSnapshot; event: JobsEvent };
  models: { snapshot: ModelsSnapshot; event: ModelsEvent };
  settings: { snapshot: SettingsSnapshot; event: SettingsEvent };
  services: { snapshot: ServicesSnapshot; event: ServicesEvent };
  library: { snapshot: LibrarySnapshot; event: LibraryEvent };
  grants: { snapshot: GrantsSnapshot; event: GrantsEvent };
  'agent-setup': { snapshot: AgentSetupSnapshot; event: AgentSetupEvent };
  agents: { snapshot: AgentsSnapshot; event: AgentsEvent };
  'legacy-import': { snapshot: LegacyImportSnapshot; event: LegacyImportEvent };
  channels: { snapshot: ChannelsSnapshot; event: ChannelsEvent };
  recordings: { snapshot: RecordingsSnapshot; event: RecordingsEvent };
  artifacts: { snapshot: ArtifactsSnapshot; event: ArtifactsEvent };
  browser: { snapshot: BrowserSnapshot; event: BrowserEvent };
  'browser-host': { snapshot: BrowserHostSnapshot; event: BrowserHostEvent };
  'work-items': { snapshot: WorkItemsSnapshot; event: WorkItemsEvent };
  conversation: { snapshot: ConversationSnapshot; event: ConversationEvent };
  video: { snapshot: VideoTopicSnapshot; event: VideoTopicEvent };
}

export type SnapshotOf<T extends Topic> = T extends 'directory'
  ? DirectorySnapshot
  : T extends 'tasks'
    ? TasksSnapshot
    : T extends 'space'
      ? SpaceSnapshot
      : T extends 'jobs'
        ? JobsSnapshot
        : T extends 'models'
          ? ModelsSnapshot
          : T extends 'settings'
            ? SettingsSnapshot
            : T extends 'services'
              ? ServicesSnapshot
              : T extends 'library'
                ? LibrarySnapshot
                : T extends 'grants'
                  ? GrantsSnapshot
                  : T extends 'agent-setup'
                    ? AgentSetupSnapshot
                    : T extends 'agents'
                      ? AgentsSnapshot
                      : T extends 'legacy-import'
                        ? LegacyImportSnapshot
                        : T extends 'channels'
                        ? ChannelsSnapshot
                        : T extends 'recordings'
                        ? RecordingsSnapshot
                        : T extends 'artifacts'
                        ? ArtifactsSnapshot
                        : T extends 'browser'
                        ? BrowserSnapshot
                        : T extends 'browser-host'
                        ? BrowserHostSnapshot
                        : T extends `work-items:${string}`
                        ? WorkItemsSnapshot
                        : T extends `video:${string}`
                        ? VideoTopicSnapshot
                        : ConversationSnapshot;
export type EventOf<T extends Topic> = T extends 'directory'
  ? DirectoryEvent
  : T extends 'tasks'
    ? TasksEvent
    : T extends 'space'
      ? SpaceEvent
      : T extends 'jobs'
        ? JobsEvent
        : T extends 'models'
          ? ModelsEvent
          : T extends 'settings'
            ? SettingsEvent
            : T extends 'services'
              ? ServicesEvent
              : T extends 'library'
                ? LibraryEvent
                : T extends 'grants'
                  ? GrantsEvent
                  : T extends 'agent-setup'
                    ? AgentSetupEvent
                    : T extends 'agents'
                      ? AgentsEvent
                      : T extends 'legacy-import'
                        ? LegacyImportEvent
                        : T extends 'channels'
                        ? ChannelsEvent
                        : T extends 'recordings'
                        ? RecordingsEvent
                        : T extends 'artifacts'
                        ? ArtifactsEvent
                        : T extends 'browser'
                        ? BrowserEvent
                        : T extends 'browser-host'
                        ? BrowserHostEvent
                        : T extends `work-items:${string}`
                        ? WorkItemsEvent
                        : T extends `video:${string}`
                        ? VideoTopicEvent
                        : ConversationEvent;

export interface SequencedEvent<E> {
  seq: Seq;
  event: E;
}

/**
 * 订阅的首个结果：同一水位的快照，或从客户端游标之后的补发（架构设计 §4.4）。
 * 服务端无法证明能补齐时一律给快照，客户端不在缺事件的镜像上继续。
 */
export type SubscribeResult<S, E> = { mode: 'snapshot'; seq: Seq; snapshot: S } | { mode: 'replay'; seq: Seq; events: SequencedEvent<E>[] };
