import type { AccessMode, AgentMode, RiskLevel } from './access.ts';
import type { TaskContract } from './tasks.ts';
import type { TemplateMessageRef } from './template.ts';
import type { MessageBrandRef, SkillMessageRef } from './skill.ts';
import type { MessageRef } from './message-ref.ts';
import type { VideoAnnotation } from './video.ts';
import type { BotAgents, ConversationRole, ProposalState, RelayBody, SuggestionsBody, UserMessageVia } from './bot.ts';
import type { BrowserToolCallInfo } from './browser.ts';

/**
 * 会话侧的领域对象（架构设计 §1.5、§3.10）。
 *
 * 这些是 Runtime Store 的权威对象在线上的 DTO。视频、序列、素材等视频领域类型由
 * Rust 单源生成（架构设计 §13.2），0.1 还没有视频引擎，所以这里没有它们。
 */

export type Id = string;

/** 十进制字符串形式的序号（D06：避免 64 位整数在 JSON 中丢精度）。 */
export type Seq = string;

/** 项目：一个目录，也是智能体的工作目录（产品设计 §2.3）。 */
export interface Project {
  id: Id;
  /** 显示名。改名只改登记，不动目录。 */
  name: string;
  path: string;
  createdAt: string;
  lastActiveAt: string;
  pinned: boolean;
  /** 归档只影响列表显示（产品设计 §3.1）。 */
  archived: boolean;
  /**
   * 登记的目录此刻不在（被删掉、移走，或所在的卷没有接上）：Runtime 按需检查、不落盘，只在为 true 时出现（架构设计 §5.1）。
   * 这时不能在项目里新建会话或发消息；从 BaoCut 移除它（`projects.remove`），或把目录放回原处、从新位置打开。
   */
  missing?: true;
}

/**
 * 会话的活动状态，侧栏徽标由它汇总（架构设计 §11.3）。`awaiting-answer`：只有智能体的提问在等用户回答（§3.12「提问」）；
 * 同时有待批准的动作时算 `awaiting-approval`。
 */
export type ConversationActivity = 'idle' | 'running' | 'stopping' | 'awaiting-approval' | 'awaiting-answer' | 'failed';

export interface Conversation {
  id: Id;
  title: string;
  /**
   * 可空：不属于任何项目的会话（架构设计 §3.10）。可以从 null 绑定一次（第一次新建视频时 Runtime 建项目并绑定，经
   * `conversation.upsert` / `conversation.updated` 推送），之后不改绑到另一个项目。
   */
  projectId: Id | null;
  /** 智能体的工作目录：项目目录，或无项目会话的临时目录（绑定项目后换成项目目录）。 */
  cwd: string;
  /**
   * 不属于项目、与另一条会话共用工作目录的会话（`conversations.create` 的 `folderOf`，架构设计 §3.10）：那条会话的 id。
   * 它的视频与文件都在那条会话的工作目录里，Space 按那条会话列出，视频的位置也写那条会话；那条会话放进项目时它跟着进去，
   * 之后省略。自己有工作目录的会话省略。bot 的任务会话记的是这个 bot 的对话：两边都在 bot 的文件夹里干活，Space 只列一次；
   * 它们不放进项目，删除各走 bot 自己的收尾。
   */
  folderOf?: Id;
  /**
   * 从终端里的 Claude Code 或 Codex 导入的会话（`agents.importSession`，产品设计 §3.1「导入外部会话」）：哪一家、原生会话的 id。
   * 之后接着那条原生会话跑；没有项目时工作目录就是原会话的目录（不在 `scratchDir` 下）。不是导入的省略。
   */
  importedFrom?: ImportedFrom;
  /** 会话的 Agent。没有任务之前可以换，之后固定（原生会话不能跨 Agent 续）。 */
  driverId: DriverId;
  /** 模型 id，来自 `DriverInfo.models`；null = 不传模型，用 Agent 自己的默认（`configModel`）。下一轮生效。 */
  model: string | null;
  /** 推理强度 id，来自所选模型的 `efforts`；null = 模型默认。下一轮生效。 */
  effort: string | null;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  /** 什么时候归档的（RFC 3339）：Home 的「已归档会话」按它排（产品设计 §3.1）。归档时写上、恢复时去掉；早先归档的记录没有。 */
  archivedAt?: string;
  pinned: boolean;
  /** 任务结束后还没被看过：侧栏的「已完成未读」（产品设计 §3.1）。 */
  unread: boolean;
  activity: ConversationActivity;
  activeTaskId: Id | null;
  /**
   * 会话的访问模式（架构设计 §3.12）：用 `conversations.update` 或发送参数切换，对之后的动作生效。
   * null（或旧记录没有）表示还没切换过：每次发送时取 `agent.defaultAccessMode`。
   */
  accessMode?: AgentMode | null;
  /**
   * 从 Space 条目继续会话时附上、还没发出去的引用（`space.continueInConversation`，架构设计 §5.7）。下一次发送时附在消息后面，
   * 发出后清空。没有时省略。
   */
  pendingReferences?: SpaceEntryReference[];
  /**
   * 用户给这条会话放宽的只读检索范围（架构设计 §4.8 的例外，创作辅助集成设计 §2.9「回答这个问题」）：`all` 是 Space 里的全部视频，
   * `unfiled` 是不属于项目的全部视频。只放宽按内容检索与列出视频（`space_search`、`space_search_v2`、`space_resolve_search_hit`、
   * `speech_relevant`、`space_list` 里的视频条目），不放宽打开、编辑视频与读别的文件。只能在建会话时由用户给
   * （`conversations.create`），`conversations.update { spaceReadScope: null }` 收回；智能体没有工具能改它。没有时省略。
   */
  spaceReadScope?: SpaceReadScope;
  /**
   * Bot 模式里的角色（docs/design/bot-mode 技术方案 §4.2）：频道对话（`channel`）与线程（`thread`）只经 Bot 的方法改动，
   * 不进 Home 列表。旧记录与普通会话没有这个字段（等于 `chat`）。
   */
  role?: ConversationRole;
  /** `role` 为 channel / thread 时：所属频道。 */
  channelId?: Id;
  /** `role` 为 thread 时：对应的任务。 */
  workItemId?: Id;
  /** 协调者接力的代数（技术方案 §6.3）。 */
  handoffGeneration?: number;
  /**
   * 智能体放在后台、此刻还在跑的命令与监视（架构设计 §3.1「后台命令」）：回合结束后照样在跑。只在有的时候出现；原生进程关了就没有了，
   * 不跨 Runtime 重启保留。后台子智能体不在这里（见 `ToolCallInfo` 的 `subAgent`），BaoCut 自己的 Job 也不在这里。
   */
  backgroundWork?: BackgroundWorkItem[];
}

/** 一项还在跑的后台命令（`Conversation.backgroundWork`）。 */
export interface BackgroundWorkItem {
  /** 原生侧的标识，只在这个会话的原生进程活着时有意义；停止时原样传回（`conversations.stopBackgroundWork`）。 */
  id: string;
  /** `monitor`：智能体挂着等消息的监视命令；`other`：认不出种类的后台任务。 */
  kind: BackgroundWorkKind;
  /** 智能体给它写的说明；没有时为 null。 */
  description: string | null;
  /** 命令全文；不是命令或读不到时为 null。 */
  command: string | null;
  /** 能不能单独停掉它。 */
  canStop: boolean;
  /** BaoCut 第一次看到它的时间（RFC 3339），不是原生侧的启动时间。 */
  startedAt: string;
}

export type BackgroundWorkKind = 'shell' | 'monitor' | 'other';

/** 会话的只读检索范围（`Conversation.spaceReadScope`）。 */
export type SpaceReadScope = 'all' | 'unfiled';

/**
 * 会话里对一个 Space 条目的引用（架构设计 §5.7「从条目继续会话」）：只有条目的标识与元数据，不含文件内容；
 * 智能体要内容时经工具按 `entryId`、`videoId` 或 `artifactId` 去取，照常受范围与审批约束。
 */
export interface SpaceEntryReference {
  entryId: Id;
  kind: SpaceEntryKind;
  name: string;
  projectId: Id | null;
  /** 在来源目录里时的相对路径；产物与占位为 null。 */
  relPath: string | null;
  videoId: Id | null;
  artifactId: string | null;
  status: SpaceEntryStatus | null;
  /** 来源摘要：生成或导出它的能力、任务与会话、导出冻结的视频版本。不含生成参数。 */
  origin: Pick<SpaceEntryOrigin, 'source' | 'capability' | 'jobId' | 'conversationId' | 'videoRevision'> | null;
  attachedAt: string;
}

/**
 * 内置的智能体引擎（架构设计 §3.1）。顺序就是设置页与选择器里的顺序：前六个（Claude、Codex、Copilot、Pi、OpenCode、Antigravity）常驻主列表，
 * 后五个（Qwen Code、Gemini CLI、Cursor Agent、Grok Build、Kimi Code）没检测到时在「更多」折叠段里（主列表与折叠段的划分由界面静态持有）。
 * Copilot、Antigravity 与后五个经 Agent Client Protocol（ACP）的同一份实现接入。
 * 表里有不等于这一版已经注册了它：`agents.list` 只列 Runtime 注册了的 Driver。
 */
export const BUILTIN_DRIVER_IDS = ['claude', 'codex', 'copilot', 'pi', 'opencode', 'antigravity', 'qwen', 'gemini', 'cursor', 'grok', 'kimi'] as const;
export type BuiltinDriverId = (typeof BUILTIN_DRIVER_IDS)[number];

/**
 * 智能体引擎的 id：内置的（`BUILTIN_DRIVER_IDS`），或用户添加的 ACP 智能体（`agents.addProvider`）。
 * 都是小写字母开头的小写字母、数字与连字符，最长 63 个字符（`DRIVER_ID_PATTERN`）；自定义的不得与内置的重名。
 */
export type DriverId = string;

/** Driver id 的写法：与偏好设置 `agent.defaultDriver` 的校验一致。 */
export const DRIVER_ID_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;

export function isDriverId(value: unknown): value is DriverId {
  return typeof value === 'string' && DRIVER_ID_PATTERN.test(value);
}

export function isBuiltinDriverId(value: unknown): value is BuiltinDriverId {
  return (BUILTIN_DRIVER_IDS as readonly unknown[]).includes(value);
}

/**
 * 用户添加的 ACP 智能体（`agents.addProvider`，架构设计 §3.11），存在 Runtime Home 的 `store/agent-providers.json`。
 * `command` 的第一个元素是可执行文件（PATH 上的名字或绝对路径），其余是以 ACP（stdio）启动它的参数，
 * 例如 `["npx", "-y", "@google/gemini-cli@0.52.0", "--acp"]`。`env` 是启动它时另加的环境变量，可能含密钥：只在 Runtime 里，
 * 不进 `AgentsView`、不写日志。
 */
export interface CustomAgentProvider {
  id: DriverId;
  name: string;
  command: string[];
  env?: Record<string, string>;
  addedAt: string;
}

/** `AgentsView` 里一个用户添加的智能体的配置：环境变量只给名字，不给值。 */
export interface CustomAgentProviderView {
  command: string[];
  envKeys: string[];
  addedAt: string;
}

export function customAgentProviderView(provider: CustomAgentProvider): CustomAgentProviderView {
  return { command: [...provider.command], envKeys: Object.keys(provider.env ?? {}), addedAt: provider.addedAt };
}

/**
 * 0.1 的自主模式，旧值（产品设计 §7.1）。仍被协议与设置接受，按 `normalizeAgentMode` 换成新的访问模式：
 * `controlled` → `ask`，`authorized` → `fullAccess`，`plan` 不变。新代码用 `AgentMode`（`access.ts`）。
 */
export type Autonomy = 'plan' | 'controlled' | 'authorized';

/**
 * 任务的访问模式从哪里来：发送时显式给出、会话切换过的模式、用户设的默认值（`agent.defaultAccessMode`），或内置默认。
 */
export type AutonomySource = 'request' | 'conversation' | 'setting' | 'default';

export type TaskStatus = 'running' | 'stopping' | 'completed' | 'stopped' | 'failed';

export type ToolCallKind = 'command' | 'file-change' | 'mcp' | 'web-search' | 'other';
/** `interrupted`：回合结束时步骤仍未收到终态，不能当成完成。 */
export type ToolCallStatus = 'running' | 'completed' | 'failed' | 'declined' | 'interrupted';

/**
 * 工具调用的结构化事实（架构设计 §3.1）：只放 `title` / `detail` / `output` 表达不了的，界面按它写步骤行，不再从标题猜。
 * `read` 的 `offset` 是起始行（从 1 数）、`limit` 是行数；`search` 的 `files` / `matches` 是命中的文件数与匹配数；
 * `fetch` 的 `status` 是 HTTP 状态码；`subAgent` 是交给子智能体去做的一件事（见 `SubAgentInfo`）；`browser` 是内置浏览器的一步（`browser_*` 工具，
 * 内置浏览器设计 §5，由 `browserToolCallInfo` 得出）。驱动拿不到的字段不写。
 */
export type ToolCallInfo =
  | { type: 'read'; path: string; offset?: number; limit?: number }
  | { type: 'search'; pattern: string; path?: string; files?: number; matches?: number }
  | { type: 'fetch'; url: string; status?: number }
  | SubAgentInfo
  | BrowserToolCallInfo;

/** 子智能体自己的状态：`stopped` 是被停下或随进程结束的（架构设计 §3.1「子智能体」）。 */
export type SubAgentState = 'running' | 'completed' | 'failed' | 'stopped';

/**
 * 交给子智能体的一件事（架构设计 §3.1「子智能体」）。`agentType` 与 `description` 在工具调用开始时就有；其余是子智能体自己的进展，
 * 由驱动随原生事件补上（`subagent.updated`），可能在回合结束之后才到（后台子智能体）。
 *
 * `state` 与工具调用的 `status` 分开：交到后台的那一步（`background`）一交出去就返回了，子智能体还在跑。驱动报不出时没有，
 * 界面按工具调用的状态推断。`tokens` / `toolUses` 是原生侧的累计；`result` 是它交回的结论（Markdown），前台的那一步也在 `output` 里；
 * `error` 是失败的原因。旧记录只有前两个字段。
 */
export interface SubAgentInfo {
  type: 'subAgent';
  agentType?: string;
  description?: string;
  /** 交给它的话（工具输入里的 prompt）。 */
  prompt?: string;
  background?: boolean;
  state?: SubAgentState;
  /** ISO 时间。 */
  startedAt?: string;
  endedAt?: string;
  tokens?: number;
  toolUses?: number;
  model?: string;
  result?: string;
  error?: string;
}

/** 子智能体进展的一次增量：后到的字段覆盖先到的，没给的不动。 */
export type SubAgentPatch = Partial<Omit<SubAgentInfo, 'type'>>;

/**
 * 审批的内容。`tool` 是工具调用（架构设计 §3.12）：BaoCut 自己的工具，或 Agent 自带的工具（Claude 的 WebFetch 之类）；
 * `files` 放目标（视频、文件），`reason` 放参数摘要，只认 `command` 与 `file-change` 的旧界面按文件修改显示它也不出错。
 * `server`：MCP 服务名，BaoCut 自己的是 `baocut`，Agent 自带的工具为 null。
 * `rule`：选「总是允许」时存下的规则（命令取 `bcut <子命令>` 或第一个词，工具取工具名），由 Driver 或工具目录算好；
 * null 或没有表示这一类不提供「总是允许」。
 */
export type ApprovalRequest =
  | { kind: 'command'; command: string; cwd: string | null; reason: string | null; rule?: string | null }
  | { kind: 'file-change'; reason: string | null; files: string[]; rule?: string | null }
  | {
      kind: 'tool';
      tool: string;
      reason: string | null;
      files: string[];
      server?: string | null;
      rule?: string | null;
      /** 给界面画专门卡片的结构化内容（`ApprovalDetails`）；没有、或界面认不出时按 `reason` 显示。 */
      details?: ApprovalDetails;
    }
  /**
   * 智能体向用户提问（架构设计 §3.12「提问」）：不是权限审批，不查访问模式、不看「总是允许」规则、任何模式下都等用户。
   * 用 `agents.answerQuestion` 回答，或用 `agents.respondToApproval` 拒绝（`decline`）。`reason` 恒为 null，只为与其他种类同形。
   */
  | { kind: 'question'; questions: AgentQuestion[]; reason: null; rule?: null }
  /**
   * 智能体在「先给方案」里写完方案、请用户批准后开始实施（架构设计 §3.12「批准方案」，如 Claude 的 ExitPlanMode）。
   * 不查访问模式与规则，任何模式下都等用户；进统一的待处理列表。批准时 Harness 先把会话切到选定的访问模式，再答复 Driver。
   * `plan` 是方案全文（Markdown）。
   */
  | { kind: 'plan'; plan: string; reason: null; rule?: null };

/**
 * 审批的结构化内容（架构设计 §3.12）：有些工具调用的确认卡片要按字段画，一句摘要说不清。按 `kind` 区分，可选：
 * 没有它、或界面认不出这个 `kind` 时，照常显示摘要（`reason` / `summary`）。目前只有一种：
 *
 * - `browser-upload`：`browser_act` 往网页的文件框里传文件（内置浏览器设计 §5）。`site` 是网站主机名；`field` 是文件框的名字
 *   （与摘要里写的同一个，先取标签）；`files` 每项是文件名、相对会话工作目录的路径（用 `/` 分隔）与字节数。
 */
export type ApprovalDetails = {
  kind: 'browser-upload';
  site: string;
  field: string;
  files: { name: string; path: string; bytes: number }[];
};

/** 从不可信的值里读出 `ApprovalDetails`（界面读旧数据，或更新的 Runtime 给了认不出的种类）：认不出、缺字段都返回 null。 */
export function parseApprovalDetails(value: unknown): ApprovalDetails | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (v.kind !== 'browser-upload' || typeof v.site !== 'string' || typeof v.field !== 'string' || !Array.isArray(v.files)) return null;
  const files: { name: string; path: string; bytes: number }[] = [];
  for (const f of v.files as unknown[]) {
    if (typeof f !== 'object' || f === null) return null;
    const { name, path, bytes } = f as Record<string, unknown>;
    if (typeof name !== 'string' || typeof path !== 'string' || typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return null;
    files.push({ name, path, bytes });
  }
  return { kind: 'browser-upload', site: v.site, field: v.field, files };
}

/** 方案的一行摘要（待处理列表、CLI 与收起的记录）：第一行非空文字，去掉标题的 `#`，过长截断。 */
export function planSummary(plan: string): string {
  const line = plan.split('\n').map((l) => l.replace(/^#+\s*/, '').trim()).find(Boolean) ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/**
 * 一道选择题的选项。`description`：选项的说明，没有时为 null。
 * `preview`：选项的预览（BaoCut 自己的提问工具 `conversations_ask` 才有，架构设计 §3.12「提问」）；没有时省略或为 null。
 */
export interface AgentQuestionOption {
  label: string;
  description: string | null;
  preview?: QuestionPreview | null;
}

/**
 * 选项的预览：会话工作目录里的一个图片、视频或音频文件。`path` 相对会话的工作目录、用 `/` 分隔，界面经
 * `media.resolve({ conversationId, path })` 取地址。种类由 Runtime 按扩展名定。
 */
export interface QuestionPreview {
  kind: 'image' | 'video' | 'audio';
  path: string;
}

/**
 * 智能体提的一道选择题。`id` 是题号（原生给的；没有时由 Driver 按顺序编），答案按题号回传。
 * `allowOther`：除了选项还能自己写答案（界面上的「其他」）。
 */
export interface AgentQuestion {
  id: string;
  header: string;
  question: string;
  options: AgentQuestionOption[];
  multiSelect: boolean;
  allowOther: boolean;
}

/** 题号 → 选中的选项名，或用户自己写的答案（`allowOther`）。单选题恰好一项，多选题至少一项。 */
export type AgentQuestionAnswers = Record<string, string[]>;

/**
 * - `accept-for-session`：对 Driver 原样转交（原生侧的会话级放行）；对 BaoCut 工具是「这个任务里同一个工具不再问」，
 *   只在内存里，任务结束即失效（架构设计 §3.12）。
 * - `accept-always`：存一条规则到 `AgentPreferences.rules`，以后所有会话都按它自动批准。规则只归 BaoCut 管：
 *   Driver 不得把它写进原生的持久设置（Claude 的 userSettings / projectSettings），否则设置页里「移除规则」是假的；
 *   原生侧最多按本次允许或会话级放行处理。
 */
export type ApprovalDecision = 'accept' | 'accept-for-session' | 'accept-always' | 'decline';
export type ApprovalStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
/**
 * 谁做的决定：用户点的、按访问模式自动（允许或拒绝，架构设计 §3.12 的 `auto`），或按「总是允许」规则自动允许的。
 * `rule` 是在 §3.12 之上加的一层：查表得到「询问」时才看规则，命中就自动允许；查表是「拒绝」的不放行，对外发数据的审批也不看规则。
 */
export type ApprovalDecider = 'user' | 'auto' | 'rule';

interface TimelineBase {
  id: Id;
  createdAt: string;
  /** 所属任务；用户消息与任务卡片自己也带上，便于按任务分组。 */
  taskId: Id | null;
}

/**
 * 会话里的一条内容（产品设计 §3.2.2）：用户消息、智能体回复、执行步骤、审批与任务卡片。
 * 卡片状态来自事件与回执，不来自模型的自然语言（架构设计 §11.3）。
 */
export type TimelineItem =
  | (TimelineBase & {
      kind: 'user-message';
      text: string;
      context?: EditorContext;
      references?: SpaceEntryReference[];
      attachments?: AttachmentRef[];
      /** Bot 模式：随这条消息选的本机文件与文件夹（绝对路径），文件留在原处。开任务、转交时按它带上，不从正文里反解析。 */
      localPaths?: string[];
      /** 发送时挂上的场景模板（模板包规范 §5.2）：只是标记，提示词正文与简报引导只交给智能体，不在 `text` 里。 */
      template?: TemplateMessageRef;
      /** 发送时点选的 skill（架构设计 §3.8），按挂上的顺序：只是标记，`SKILL.md` 正文只交给智能体，不在 `text` 里。 */
      skills?: SkillMessageRef[];
      /** 旧记录：只能点一个 skill 时写的标记。读的时候与 `skills` 一样对待（`messageSkills`），新消息不再写。 */
      skill?: SkillMessageRef;
      /** 项目的与全局的 `BRAND.md`（架构设计 §3.8「项目品牌与全局品牌」）：这条带了还是被用户摘掉了。哪一层都没有时没有。 */
      brand?: MessageBrandRef;
      /** 随消息发出的视频标注（产品设计 §3.2.3「视频标注」），按添加的顺序。批注正文交给了智能体，不在 `text` 里。旧记录没有。 */
      videoAnnotations?: VideoAnnotation[];
      /** Bot 模式：这条用户消息从哪来（亲手打、点提示、点表情、在通知里答）。普通会话没有。 */
      via?: UserMessageVia;
      /** 点的是哪个提示（`via: 'suggestion'`）。 */
      suggestionChipId?: Id;
      /** 回复的是哪张线程卡（BOT-EX-09）。 */
      replyToItemId?: Id;
      /** 用户给想要的新 bot 选的两份（「添加 bot」页）：由它引出的提议卡带上。 */
      newBotAgents?: BotAgents;
      /** 用户改过这条消息（`conversations.editMessage`）：之前的原文，旧的在前。 */
      history?: { text: string; editedAt: string }[];
      /** 改过几次（转交重投的幂等键）。 */
      revision?: number;
    })
  | (TimelineBase & {
      kind: 'agent-message';
      text: string;
      streaming: boolean;
      /** Bot 模式：用户在这条上点的表情（BOT-EX-10）。 */
      reactions?: string[];
      /** Runtime 代写的兜底消息（转述兜底、静态的第一条）：不是智能体说的。 */
      fallback?: true;
      /** 不属于任何一轮（每日汇总）：自成一段，前一轮的页脚留在它上面。 */
      standalone?: true;
    })
  | (TimelineBase & { kind: 'reasoning'; text: string; streaming: boolean })
  /**
   * 子智能体自己说的一段话（架构设计 §3.1「子智能体」）：挂在交给它的那个工具调用（`parentId`）下，只在那一步的详情与子智能体标签里显示，
   * 不是主智能体的回复，不进摘要、标题与产物。旧记录没有。
   */
  | (TimelineBase & { kind: 'subagent-message'; parentId: Id; text: string })
  | (TimelineBase & {
      kind: 'tool-call';
      tool: ToolCallKind;
      title: string;
      detail: string | null;
      output: string;
      /**
       * 这一份里没有带输出，`output` 为空，这里是它的字符数（`SNAPSHOT_OUTPUT_LIMIT`）；完整的用 `conversations.getItem` 取。
       * 只出现在送给客户端的快照、翻页与补发里，会话记录里没有。
       */
      outputOmitted?: number;
      status: ToolCallStatus;
      exitCode: number | null;
      durationMs: number | null;
      /** 结构化事实。旧记录与驱动给不出时没有。 */
      info?: ToolCallInfo;
      /**
       * 子智能体的步骤：交给它的那个工具调用（`info.type === 'subAgent'`）的条目 id。只有一层，子智能体再派的步骤也挂在最外层这一个上。
       * 主智能体的步骤、旧记录与驱动给不出时没有。
       */
      parentId?: Id;
    })
  | (TimelineBase & {
      kind: 'approval';
      approvalId: Id;
      request: ApprovalRequest;
      status: ApprovalStatus;
      decidedAt: string | null;
      /** 动作的风险等级与当时生效的访问模式（§3.12）。旧记录没有。 */
      risk?: RiskLevel;
      mode?: AgentMode;
      /** 谁做的决定：按模式自动、按「总是允许」规则，或用户。取消的与旧记录没有。 */
      decidedBy?: ApprovalDecider;
      /**
       * 用户点的是哪个答案（只在 `decidedBy: 'user'` 时有）：界面据此把「总是允许」写成「之后 <规则> 不再问」。
       * 早先的记录没有这个字段。
       */
      decision?: ApprovalDecision;
      /** 提问的回答（`request.kind === 'question'` 且用户答了才有，`status` 为 `accepted`）。 */
      answers?: AgentQuestionAnswers;
      /**
       * 提问或方案没有在卡片上作答：用户直接发了一条消息，卡片按拒绝结束，消息随后插进回合（`status` 为 `declined`）。
       */
      answeredByMessage?: boolean;
      /** 批准方案时切到的访问模式（`request.kind === 'plan'` 且 `status` 为 `accepted`）。 */
      implementMode?: AccessMode;
    })
  | (TimelineBase & {
      kind: 'task';
      goal: string;
      status: TaskStatus;
      startedAt: string;
      endedAt: string | null;
      error: string | null;
      /** `error` 的消息引用（message-ref.ts）：BaoCut 自己写的原因带上，界面按当前语言重新生成；Agent 的原话没有。 */
      errorRef?: MessageRef;
      /**
       * 任务开始时的访问模式与它的来源（架构设计 §3.12、§5.10）。旧记录没有，旧值在读入时换成新值。
       * 任务进行中切换模式不改它：切换记在会话的提示（`modeChange`）里。
       */
      autonomy?: { mode: AgentMode; source: AutonomySource };
      /** 可恢复的失败原因，界面据此给出「去登录」「换个模型重发」这类出路。 */
      errorCode?: AgentErrorCode | null;
      /** 驱动原生失败代码，只用于诊断。 */
      providerErrorCode?: string;
      /** 任务合同的当前修订（架构设计 §3.2）。旧记录没有，读入时补上默认合同。历史修订经 `tasks.getContract` 查。 */
      contract?: TaskContract;
      /** 智能体的待办清单（架构设计 §11.3），最新的一份。智能体没列过、或清空了时没有。任务结束后留着，界面只在进行中显示。 */
      todo?: { items: TodoItem[] };
      /**
       * 这个任务从哪起（Bot 技术方案 §8.1）：`user` 是用户发的消息；其余不是用户打的字（报告、转交、刷新、定时、种子），
       * 界面不把它画成「你发的消息」。旧记录与普通会话没有（等于 `user`）。
       */
      origin?: TaskOrigin;
    })
  | (TimelineBase & {
      kind: 'notice';
      level: 'info' | 'warning' | 'error';
      text: string;
      /** `text` 的消息引用（message-ref.ts）：BaoCut 自己写的提示带上，界面按当前语言重新生成；Agent 的原话没有。 */
      textRef?: MessageRef;
      /** 切换访问模式的记录（§3.12）。 */
      modeChange?: { from: AgentMode; to: AgentMode };
      /** 智能体提交的后台任务结束了（完成收件箱，架构设计 §7.2）：哪个任务、第几次尝试、终态，以及怎么交给了智能体。 */
      job?: JobFinishedNote;
      /** 智能体压缩了上下文（原生的压缩事件，§11.3）：较早的细节可能只剩摘要。 */
      compaction?: true;
      /** 分叉出来的会话顶上那一条（`conversations.fork`，产品设计 §3.2.2「分叉」）：从哪条会话的第几轮分出来、带进去的记录。 */
      fork?: ForkNote;
      /** 导入的会话里，复制过来的记录末尾那一条（`agents.importSession`）：以上导入自哪一家、什么时候。 */
      imported?: ImportNote;
      /** Bot 协调者接力（Bot 技术方案 §6.3）：这是第几代的开头。文字为空时界面只画分隔线。 */
      handoff?: number;
    })
  | (TimelineBase & VideoChange & { kind: 'video-change' })
  | (TimelineBase & VideoCreated & { kind: 'video-created' })
  | (TimelineBase & ArtifactCreated & { kind: 'artifact' })
  /** Bot 频道对话里的线程卡占位：卡片内容由界面从 WorkItem 实时画（BOT-CV-03）。 */
  | (TimelineBase & { kind: 'work-item-ref'; workItemId: Id; ackGroup: Id | null })
  /** Runtime 搬进会话的、不是用户打的字：报告、简报、转交、刷新、定时与提醒（技术方案 §4.3）。 */
  | (TimelineBase & RelayBody & { kind: 'relay' })
  /** 智能体提出、等用户点的卡片：建频道、周期任务、建议任务。 */
  | (TimelineBase & ProposalState & { kind: 'proposal' })
  /** 可点的回复提示（技术方案 §12）。 */
  | (TimelineBase & SuggestionsBody & { kind: 'suggestions' });

/** 任务的起因（`task.origin`）。 */
export type TaskOrigin = 'user' | 'relay' | 'refresh' | 'schedule' | 'seed';

export type TimelineItemKind = TimelineItem['kind'];

/**
 * 完成收件箱的一条（架构设计 §7.2）。`delivery`：`steered` 插进了正在跑的回合；`woke` 重开提交它的任务、开了一个回合；
 * `held` 回合在跑但送不进去，等这个回合结束再交；`dropped` 没有交给智能体（任务已停止或失败、会话归档、Driver 不能用、Runtime 重启过）。
 * 同一个 Job 的同一次尝试只记一条（条目 id 是 `job_<jobId>_<attempt>`），重复的通知不再投递。
 */
export interface JobFinishedNote {
  jobId: Id;
  attempt: number;
  state: 'completed' | 'failed';
  delivery: 'steered' | 'woke' | 'held' | 'dropped';
}

/**
 * 分叉的来源（`conversations.fork`，产品设计 §3.2.2「分叉」）。分叉不分叉 Agent 的原生会话：新会话第一次交给智能体时，
 * `history` 包成 `<baocut-fork-history>` 放在用户消息前面（架构设计 §3.4）。原会话删了之后照样留着，界面据此写明。
 */
export interface ForkNote {
  conversationId: Id;
  /** 分叉时原会话的标题。 */
  title: string;
  /** 截至原会话的第几轮（按任务从 1 数）。 */
  turn: number;
  /** 带进去的记录里原会话自己的轮数，与超长时从最早起略去的轮数（不含原会话自己带进来的那段）。 */
  turns: number;
  omitted: number;
  /** 带进去的原文：`Chat history from a previous BaoCut session.` 起头的那几行与 `User:`、`Assistant:` 各条，不含标签。 */
  history: string;
}

/**
 * 分叉时能「回到那时」的一部视频（`conversations.forkVideos`，产品设计 §3.2.2「分叉」）：这条会话改过或建过、那一轮结束之后又有改动的。
 * `state`：`ok` 回到 `version`，那之后的 `undone` 版改动撤回；`pruned` 那时的版本已被保留规则清掉；`created-after` 视频是那一轮之后才有的；
 * `chain-broken` 版本记录对不上。
 */
export interface ForkVideoOption {
  videoId: Id;
  videoName: string;
  state: 'ok' | 'pruned' | 'created-after' | 'chain-broken';
  version?: number;
  undone?: number;
}

export interface ImportedFrom {
  driverId: DriverId;
  nativeId: string;
}

/** 导入时复制过来的记录（`ImportedFrom`）：导入的时刻、复制了几轮；超出上限时最早的 `omitted` 轮没有复制（架构设计 §3.4）。 */
export interface ImportNote extends ImportedFrom {
  at: string;
  turns: number;
  omitted: number;
}

/**
 * 本机能导入的一条外部会话（`agents.listImportable`）。`cwd`：原会话的工作目录，记录里没有时为 null；`turns`：用户发过几次话，
 * 拿不到时为 null。`landing` 是导入后落在哪：工作目录已登记成项目（`project`）、还不是项目（`adopt`，接成项目时取 `name`）、
 * 目录不在了或没有目录（`missing`，不能导入）。`importedAs`：已经导入过时接着它的那条会话。
 */
export interface ImportableSession {
  driverId: DriverId;
  nativeId: string;
  cwd: string | null;
  title: string;
  turns: number | null;
  updatedAt: string;
  landing: { kind: 'project'; projectId: Id; projectName: string } | { kind: 'adopt'; name: string } | { kind: 'missing' };
  importedAs: Id | null;
}

/** 智能体待办清单里的一项（任务条目的 `todo`）。文字是智能体写的原话；`activeForm` 是进行中时的说法（例如「正在跑测试」），只有 Claude 给。 */
export interface TodoItem {
  text: string;
  status: 'pending' | 'inProgress' | 'completed';
  activeForm?: string;
}

/**
 * 智能体在这条会话里新建了一部视频（`videos_create`，架构设计 §3.5）：视频一存在，线程里的视频卡就出现，随时能打开编辑器
 * （产品设计 §3.2.2）。固定流程新建的视频（从链接导入、转录的 `target.create`）不另记：父任务记录补上 `videoId` 时界面就看得到。
 * 不是变更卡：新建没有撤销，删视频是 §4.9 的另一个操作。
 */
export interface VideoCreated {
  videoId: Id;
  videoName: string;
  /** 在编辑器里打开这个视频；与 `VideoChange.target` 同一个写法。 */
  target: VideoChange['target'];
  videoRevision: string;
}

/**
 * `videos.derive`（工具 `videos_derive`，架构设计 §3.5「派生子视频」）：复制父视频（时间线与文稿），把剪辑后时间线
 * `[start, end)`（秒）之外的部分用剪口剪掉，建在父视频旁边；子视频里恢复剪口就能把片段往外扩。区间先对到帧（起点向下、终点向上取整；取整越过句间停顿、吃进相邻句子的词时反向取整，结果的 `range` 是实际采用的区间）。`width`、`height` 缺省沿用父视频的画布；
 * `fit`、`crop` 给了时写到每个视频片段上；`crops` 按镜头分段取景（见字段）；`captions`、`translations`、`chapters` 缺省都开。
 */
export interface VideoDeriveParams {
  videoId: Id;
  start: number;
  end: number;
  /** 子视频名；缺省「父视频名 · mm:ss–mm:ss」。不参与幂等键。 */
  name?: string;
  width?: number;
  height?: number;
  fit?: 'cover' | 'contain';
  crop?: { left: number; top: number; right: number; bottom: number };
  /**
   * 按镜头分段取景：父视频剪辑后时间线上的 `[from, to)` 秒（与 `start`、`end` 同一个时钟）各用一份裁剪，最多 64 段、互不重叠。
   * 各段的起止就近对到帧、截到区间（截过或丢掉的以 `crops-adjusted` 说明）；主素材的视频片段在取景变化处拆开，各段带自己的
   * 裁剪。没盖住的地方用 `crop`。给了才参与幂等键。一段也可以是分屏（{@link VideoDeriveSplit}）。
   */
  crops?: VideoDeriveShot[];
  /**
   * 副本名（如目标语言）：同一版本、同一区间与设置要几份互不影响的子视频时，每份给不同的值。给了才参与幂等键，
   * 同一个值再调用认回同一份。
   */
  variant?: string;
  captions?: boolean;
  translations?: boolean;
  chapters?: boolean;
  /** 开头一句（剪成短视频的结果页卡片上的「开头」）；不给时界面取子视频保留段的第一句。写进派生来源文档，不参与幂等键。 */
  hook?: string;
  /** 为什么挑这一段（结果页卡片上的「为什么挑它」）。写进派生来源文档，不参与幂等键。 */
  reason?: string;
  /** 提示牌：几句短提醒（如「开头是对方反应镜头」）。写进派生来源文档，不参与幂等键。 */
  notes?: string[];
}

/** 一段取景：时间线上的 `[from, to)` 秒与四边各裁掉的比例（同 `crop`）。 */
export interface VideoDeriveCrop {
  from: number;
  to: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * 分屏的一段（视频格式规范 §3.5 `VideoItem.panels`）：`rows` 2 或 3 格、`grid` 4 格、`spotlight`（上一下二）3 格，每格是要看见的
 * 源区域（四边比例，同 `crop`）。各格按区域中心的横坐标从左到右排进格子，给的次序不影响结果；`spotlight` 先把 `main` 那一格放进
 * 上格，另两格按横坐标进左下、右下。只用于画幅变了、`fit` 为 cover 的派生；否则按各格区域的并集当一人裁剪处理（`panels-ignored`）。
 */
export interface VideoDeriveSplit {
  from: number;
  to: number;
  layout: 'rows' | 'grid' | 'spotlight';
  panels: { left: number; top: number; right: number; bottom: number }[];
  /** `spotlight` 放到上格的那一格（`panels` 里的下标，0 起）；`spotlight` 必给，别的版式不给。 */
  main?: number;
  /** 格子之间的间距：画布短边的百分比，0–10，缺省 0；只留在格子之间，贴画布边的一侧不留。 */
  gap?: number;
}

/** 分段取景的一段：一人（四边裁剪）或分屏。 */
export type VideoDeriveShot = VideoDeriveCrop | VideoDeriveSplit;

/**
 * 派生时丢掉、改动或没做到的东西（架构设计 §3.5「派生子视频」）。`translations-skipped`：父视频的一份译文没能复制
 * （`documentId` 是父视频里的译文；正文既不是 `baocut.translation/2`，旧项目的 `/1` 也换不过去）。`crops-adjusted`：
 * 分段取景有 `count` 段截到了区间或截完为空丢掉。`animation-split`：拆开的片段（`itemId`，父视频里的）有循环动画或音量包络，
 * 拆开后每段从头算。分屏段：`panels-ignored` 有 `count` 段因画幅没变、`fit` 不是 cover 或片段不是全屏铺满而当一人裁剪处理；
 * `panel-region-cropped` 有 `count` 格的区域在这一格里装不下（对准中心，多出的裁掉）；`panel-upscaled` 有 `count` 格放大量超过
 * 2.5（画面会发虚）；`split-short` 有 `count` 段分屏短于 3 秒。
 */
export type VideoDeriveWarningCode =
  | 'anchor-dropped'
  | 'locks-dropped'
  | 'animation-bindings-dropped'
  | 'multiple-assets'
  | 'range-not-exact'
  | 'items-not-restorable'
  | 'captions-skipped'
  | 'translations-skipped'
  | 'crops-adjusted'
  | 'animation-split'
  | 'panels-ignored'
  | 'panel-region-cropped'
  | 'panel-upscaled'
  | 'split-short';

export interface VideoDeriveResult {
  /** 子视频：与 `videos_create` 的 `video-created` 同一个写法。 */
  video: VideoCreated;
  /** 同一父视频版本、同一区间与设置的子视频已经有了：认回它，没有再建。 */
  reused: boolean;
  /** 幂等键：父视频、版本、对齐后的区间与设置的摘要。 */
  key: string;
  /** 对齐到帧之后实际采用的区间（秒；边界留在句间的停顿里）。 */
  range: { start: number; end: number };
  /** 记剪口的主素材（父视频里的 ID）；没有可剪的媒体时 null。 */
  primaryAssetId: Id | null;
  /** 区间之外记下的剪口：主素材源时钟上的秒（父视频的素材 ID）。在子视频里恢复它们就回到父视频的全貌。 */
  cuts: { assetId: Id; from: number; to: number }[];
  /** 复制的片段数；分段取景拆开的片段按段数算。 */
  itemCount: number;
  /** 实际采用的分段取景：对到帧、截到区间之后的各段（父视频剪辑后时间线上的秒；分屏段的格子已按区域从左到右排好）。给了 `crops` 才有。 */
  framing?: VideoDeriveShot[];
  /** 子视频里的派生来源文档（`kind: 'derivation'`）。 */
  derivationDocumentId: Id | null;
  /**
   * 派生来源文档里记下的挑选说明，原样回显（去掉首尾空白，空的不带），供调用方核对写进去的是什么。认回已有的子视频时是
   * 原来那份：这次传的不改写它。
   */
  hook?: string;
  reason?: string;
  notes?: string[];
  speech: { documentId: Id; sourceDocumentId: Id; words: number }[];
  translations: { documentId: Id; sourceDocumentId: Id }[];
  /** 建的字幕层。字幕按整份文稿切条；`cueCount` 只数落在保留区间里（子视频里看得到）的字幕条，认回已有的一层时 null。 */
  captions: { documentId: Id; sourceDocumentId: Id; cueCount: number | null }[];
  warnings: { code: VideoDeriveWarningCode; itemId?: Id; assetId?: Id; documentId?: Id; count?: number }[];
}

/**
 * `videos.shots`（工具 `videos_shots`，架构设计 §3.5「镜头切换」）：找剪辑后时间线 `[start, end)`（秒，缺省整条；最长 20 分钟）
 * 里画面的切换点。按取帧的同一条规则（最上层、启用、轨道可见的视频片段）把区间分段：换了片段、源画面不接续的地方是
 * `edit`；每段的源画面交给 ffmpeg 的场景分数（`select='gt(scene,T)'`），超过 `threshold`（0–1，缺省 0.3）的是 `scene`。
 * 短于 `minShot` 秒（缺省 0.8）的镜头并进前一个。只看画面突变，不认人；叠化、推拉会漏报，闪光会多报。
 * `method` 换场景的判据（`edit` 不变）：`scene`（缺省）是上面的固定阈值；`adaptive` 比较一帧的分数与前后几帧的平均分（比值不低于
 * `ratio`，缺省 3），手持晃动、快速运动不会连着误报；`fade` 找亮度掉到 `luma`（0–1，缺省 0.05）以下再回来的淡出淡入，切点在中点，
 * 是 `kind: 'fade'`；`adaptive-fade` 两种都算。这两种判据按 PySceneDetect 的 AdaptiveDetector 与 ThresholdDetector。
 *
 * `by: "speaker"`（docs/design/shorts-framing §2.3、§2.5）用于只有一个全景机位的原片：不找画面的切换，先认出讲话转写里每个
 * 说话人是画面里的哪张脸（在整份转写里取样，量每张脸嘴部的动静），再按转写逐词切段，每段对准一个人或分屏。`split: false`
 * 时该分屏的段留在前一个人身上。这时不收 `threshold`、`minShot`。
 */
export type VideoShotMethod = 'scene' | 'adaptive' | 'fade' | 'adaptive-fade';

export interface VideoShotsParams {
  videoId: Id;
  start?: number;
  end?: number;
  threshold?: number;
  minShot?: number;
  /** 场景切换的判据，只用于 `by: "picture"`。 */
  method?: VideoShotMethod;
  /** `adaptive`：一帧的分数至少是前后平均分的几倍。 */
  ratio?: number;
  /** `fade`：亮度（0–1）低于它算黑场。 */
  luma?: number;
  /** 怎么切：`picture`（缺省）按画面的切换，`speaker` 按说话人。 */
  by?: 'picture' | 'speaker';
  /** 只用于 `by: "speaker"`：缺省 true；false 时不分屏。 */
  split?: boolean;
}

/** 一处切换：时间线上的秒（对到帧）；`score` 是场景分数（`edit` 为 null，`fade` 为 1）。 */
export interface VideoShotCut {
  at: number;
  score: number | null;
  kind: 'scene' | 'edit' | 'fade';
}

/** 按画面切（`by: "picture"`）的结果。 */
export interface VideoPictureShotsResult {
  videoId: Id;
  revision: string;
  /** 实际检测的区间（对到帧）。 */
  range: { start: number; end: number };
  cuts: VideoShotCut[];
  /** 相邻切换之间的镜头；`sampleAt` 是镜头 20%、50%、80% 处的时刻（十进制秒字符串，可直接作为取帧的 `at`）。 */
  shots: { start: number; end: number; sampleAt: string[] }[];
  threshold: number;
  minShot: number;
  /** 用的判据：`ffmpeg-scene` 是 `method: "scene"`，别的同 `method`。 */
  detector: 'ffmpeg-scene' | 'adaptive' | 'fade' | 'adaptive-fade';
}

/** 按说话人切的一段：对准的说话人 ID 与脸（`faces` 的下标），分屏段两项都是 null；`sampleAt` 同按画面切。 */
export interface VideoSpeakerShot {
  start: number;
  end: number;
  sampleAt: string[];
  speaker: string | null;
  face: number | null;
}

/** 画面里的一张脸：各取样里的中位框（按帧的宽高归一化，同 `videos_frames` 的 `faces`）与认出的说话人（没人对上时 null）。 */
export interface VideoShotFace {
  box: { x: number; y: number; w: number; h: number };
  speaker: string | null;
}

/** 转写里的一个说话人：对上的脸（认不出时 null）、用上的取样数与 `contrast`（对上的脸的分数 ÷ 别的脸上的最高分；没参与对应时 null）。 */
export interface VideoShotSpeaker {
  id: string;
  name: string;
  face: number | null;
  probes: number;
  contrast: number | null;
}

/** 按说话人切（`by: "speaker"`）的结果；`confidence` 是认出的说话人里最小的 `contrast`。 */
export interface VideoSpeakerShotsResult {
  videoId: Id;
  revision: string;
  range: { start: number; end: number };
  shots: VideoSpeakerShot[];
  /** 从左到右。 */
  faces: VideoShotFace[];
  speakers: VideoShotSpeaker[];
  confidence: number;
  detector: 'mouth-motion';
}

export type VideoShotsResult = VideoPictureShotsResult | VideoSpeakerShotsResult;

/**
 * 智能体在这条会话里做了或改了一份 Open Artifacts 作品（幻灯片、设计稿、文档、表格……，docs/design/artifacts）：线程里出现作品卡片，
 * 点开在功能区的作品标签里看、改、评论。同一份作品（同一个 `url`）只有一条，之后再有改动时更新标题与 `taskId`（条目 id 与位置不变）。
 * 旧记录里的 `slides-created`、`design-created`、`design-system-created`、`docs-created` 不再读。
 */
export interface ArtifactCreated {
  /** 作品的链接 `open-artifacts://artifact/<id>`（旧回执里是 `open-artifact://`）：打开时原样交给 `artifacts.open`。页面地址会随 daemon 的端口变，不存。 */
  url: string;
  /** 作品的标题（可能为空）。 */
  title: string;
  /** 作品类型：`slides`、`design`、`docs`、`sheets`…… 由 Open Artifacts 定，界面不认识的按通用作品显示。 */
  type: string;
  /** 做它时用的模板；没用模板时没有。界面显示模板的名字，没有名字时按类型显示。 */
  template?: ArtifactTemplate;
}

/** 作品的模板（Open Artifacts 的 `template`）。 */
export interface ArtifactTemplate {
  /** 模板 id，如 `podcast-digest`。 */
  slug: string;
  /** 模板自己的名字；已经卸掉时没有。 */
  name?: string;
  /** 别的语言的名字，按语言标签（`zh-CN`）。 */
  names?: Record<string, string>;
}

/**
 * 回合失败的结构化原因（架构设计 §3.11）。Driver 从原生错误里认出来（Claude 的 `authentication_failed`、
 * `model_not_found`、`billing_error`，Codex 的登录与模型错误），认不出的为 null，界面只显示原文。
 * `AGENT_BILLING_REQUIRED`：账号的余额或付款有问题（Claude 的 `billing_error`），要用户在服务商那边处理，等待不会恢复；
 * 套餐用量到顶、限流仍是 `AGENT_RATE_LIMITED`。
 * `AGENT_ACCESS_MODE_UNSUPPORTED`：这个 Agent 没有逐次审批的通道（`capabilities.approvals` 为 false），只能在 `fullAccess` 下运行；
 * Harness 在发送与切换模式时拒绝（`RpcError.code` 为 `conflict`，放在 `details.code`，§3.12），不替用户改模式。
 */
export const AGENT_ERROR_CODES = [
  'AGENT_AUTH_REQUIRED',
  'AGENT_MODEL_UNAVAILABLE',
  'AGENT_NOT_INSTALLED',
  'AGENT_OUTDATED',
  'AGENT_RATE_LIMITED',
  'AGENT_BILLING_REQUIRED',
  'AGENT_EXITED',
  'AGENT_ACCESS_MODE_UNSUPPORTED',
] as const;
export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[number];

/**
 * 消息里的一张图片（产品设计 §3.2.4）。字节经 `attachments.prepare` 拿到的上传地址 PUT 到 Runtime，
 * 存在 Runtime Home 下；发给 Agent 时 Harness 换成本地路径。
 */
export interface AttachmentRef {
  id: Id;
  kind: 'image' | 'file';
  fileName: string;
  mimeType: string;
  size: number;
}

/**
 * 发送时编辑器里的上下文（产品设计 §5.3、架构设计 §3.4）：打开的视频、看到的版本、选中的片段与播放头。
 * 绑定的是稳定的 ID 与当时的版本，不是屏幕位置。
 */
export interface EditorContext {
  videoId: Id;
  videoName: string;
  /** 视频目录，相对来源目录（项目目录或会话的工作目录）。 */
  videoPath: string;
  revision: string;
  /** 选中的时间线片段。 */
  selection: Id[];
  playheadSeconds: number;
  /** 用户的界面语言（BCP 47，如 `zh-Hans`、`en`）；skill 据此定输出语言（用户提问的语言优先）。旧客户端不给。 */
  uiLanguage?: string;
}

/**
 * 变更卡（产品设计 §6.5）：智能体经视频引擎提交的一笔修改。内容全部来自事务回执，不来自模型的说法。
 */
export interface VideoChange {
  videoId: Id;
  videoName: string;
  /** 在编辑器里打开这个视频。 */
  target: { projectId: Id; path: string } | { conversationId: Id; path: string };
  transactionId: Id;
  /** 回执的修改名与引用：界面用 `localizeText(label, labelRef)` 显示。 */
  label: string;
  labelRef?: MessageRef;
  previousRevision: string;
  videoRevision: string;
  createdIds: Id[];
  updatedIds: Id[];
  deletedIds: Id[];
  durationSeconds: { before: number; after: number };
  /** 这一笔是撤销哪一笔。 */
  undoOf: Id | null;
}

/** 能力的三层（架构设计 §3.6）。 */
export type CapabilityLevel = 'declared' | 'verified' | 'effective';

export type DriverUnavailableReason = 'not-installed' | 'not-connected' | 'no-permission' | 'unsupported' | 'resource';

/**
 * 一个 Agent 在这台电脑上的状态（架构设计 §3.11）。多个问题同时存在时按设计稿的优先级取一个：
 * 没装 > 出错 > 版本太旧 > 没登录 > 已停用 > 可用。
 */
export type DriverState = 'ready' | 'not-installed' | 'outdated' | 'signed-out' | 'error' | 'disabled';

/** 模型的定位：推荐、最强、最快。界面据此排序与标注。 */
export type ModelTier = 'balanced' | 'max' | 'fast';

export interface DriverEffort {
  /** 原生的强度 id（Claude 与 Codex 都是 `low` / `medium` / `high` 一类）。中文标签由界面映射。 */
  id: string;
  label: string;
}

export interface DriverModel {
  id: string;
  label: string;
  description: string | null;
  /** `description` 是 BaoCut 自己写的说明（不是 Agent 给的原话）时的消息引用（message-ref.ts）。 */
  descriptionRef?: MessageRef;
  tier: ModelTier | null;
  /** Agent 自己标的默认模型。 */
  isDefault: boolean;
  /** 空数组 = 这个模型不分推理强度。 */
  efforts: DriverEffort[];
  defaultEffort: string | null;
}

/**
 * 安装或升级这个 Agent 的一种方式。命令原样给用户看，也可以替用户放进终端，不在后台执行。
 * 「不在后台执行」指不在用户看不见的地方悄悄跑：`brew`、`npm` 类经用户逐次确认后可以由 Runtime 在应用内运行
 * （`agents.runSetup`，输出显示在设置页里并记入日志，架构设计 §12.9）；`script` 类（从网络下载并运行脚本）
 * 只给复制或 `agents.openTerminal`。
 */
export interface DriverInstallOption {
  kind: 'script' | 'brew' | 'npm';
  label: string;
  /** `label` 的消息引用（message-ref.ts）。 */
  labelRef?: MessageRef;
  /** 前提，例如 Homebrew、Node.js。 */
  needs: string | null;
  /** `needs` 的消息引用（message-ref.ts）。 */
  needsRef?: MessageRef;
  command: string;
  upgrade: string;
}

/** 应用内运行的安装动作：安装或升级（登录只在系统终端里做，见 `agents.openTerminal`）。 */
export type AgentSetupAction = 'install' | 'upgrade';

export type AgentSetupState = 'running' | 'completed' | 'failed' | 'cancelled';

/** 一次应用内运行最多保留的输出行数（与设计稿的日志上限一致）；更早的行丢掉，`droppedLines` 记丢了多少。 */
export const AGENT_SETUP_OUTPUT_LINES = 400;

/**
 * 一次应用内运行的安装或升级命令（`agents.runSetup`，架构设计 §12.9）。只在 Runtime 内存里，不持久化。
 * 结束后 Runtime 先重新探测 Agent，再送出终态：收到终态时 `agents.list` 已经是新结果。
 */
export interface AgentSetupRun {
  runId: Id;
  driverId: DriverId;
  action: AgentSetupAction;
  kind: DriverInstallOption['kind'];
  /** 实际运行的完整命令：Runtime 从探测结果里取的，不是客户端给的。 */
  command: string;
  state: AgentSetupState;
  /** 进程的退出码；被信号结束、没能启动时为 null。 */
  exitCode: number | null;
  /** 合并的 stdout 与 stderr，按行，去掉了终端控制序列；只留最后 `AGENT_SETUP_OUTPUT_LINES` 行。 */
  output: string[];
  droppedLines: number;
  startedAt: string;
  endedAt: string | null;
  /** 没能启动之类的原因（非 0 退出不算，看 `exitCode`）。 */
  error: string | null;
}

/**
 * Driver 探测到的事实（不含用户偏好）。`status` / `unavailableReason` 是粗粒度的旧字段，
 * 由 `state` 推出（见 `driverAvailability`），模型服务等只关心能不能用的调用方继续用它们。
 */
export interface DriverProbe {
  id: DriverId;
  name: string;
  /** 终端里敲的名字。 */
  command: string;
  state: Exclude<DriverState, 'disabled'>;
  status: 'available' | 'unavailable';
  version: string | null;
  /** BaoCut 能驱动的最低版本；空串表示没有要求（用户添加的智能体）。 */
  minVersion: string;
  /** 已知的上游最新版本；不知道为 null。 */
  latestVersion: string | null;
  unavailableReason: DriverUnavailableReason | null;
  /** 给人看的问题描述（出错原文、为什么不可用）。 */
  detail: string | null;
  /** `detail` 的消息引用（message-ref.ts）：探测结果会缓存到磁盘，界面按当前语言重新生成。 */
  detailRef?: MessageRef;
  executable: string | null;
  /** 链接解析到底的真实位置，用来认出它归谁管（Homebrew、npm……），推出对应的升级命令。 */
  realExecutable: string | null;
  /** 已登录的账号描述（例如「Claude Pro 订阅」）；没登录或不知道为 null。 */
  account: string | null;
  /** `account` 的消息引用（message-ref.ts）。 */
  accountRef?: MessageRef;
  /** 需要什么订阅，例如「Claude Pro 或 Max 订阅」。 */
  plan: string;
  /** `plan` 的消息引用（message-ref.ts）。 */
  planRef?: MessageRef;
  /** 在终端里登录的命令。 */
  loginCommand: string | null;
  install: DriverInstallOption[];
  models: DriverModel[];
  /** 不传模型时 CLI 自己的配置会选哪个（Codex 读 `~/.codex/config.toml`），以及这一版 CLI 的模型表里有没有它。 */
  configModel: string | null;
  configModelKnown: boolean | null;
  checkedAt: string;
  /**
   * 这个 Driver 经过集成测试（架构设计 §3.11 的 D08）。false 时只显示探测结果，不能用来开始会话：Harness 拒绝发送
   * （`driver-unavailable`）。它是 Driver 这一版的事实，不随本机的安装或登录变化。
   */
  verified: boolean;
  /**
   * 这一家在 BaoCut 里真机跑通过完整会话。同一协议的共享实现（ACP）在一家真机验证通过即算验证（`verified`），其余预设与用户添加的
   * 智能体能开会话，但 `tested` 为 false，界面提示「未在 BaoCut 实测」。与 `verified` 一样是 Driver 这一版的事实。
   */
  tested: boolean;
  capabilities: {
    steer: boolean;
    approvals: boolean;
    resume: boolean;
    images: boolean;
  };
}

/** 一个智能体引擎的能力快照条目（架构设计 §3.6、§3.11）：探测结果加上用户偏好。 */
export interface DriverInfo extends Omit<DriverProbe, 'state'> {
  state: DriverState;
  /** `builtin`：BaoCut 自带的 Driver；`custom`：用户添加的 ACP 智能体，可以用 `agents.removeProvider` 移除。 */
  source: 'builtin' | 'custom';
  /** 用户添加的智能体的配置；内置的为 null。 */
  custom: CustomAgentProviderView | null;
  enabled: boolean;
  /** 新会话默认用它。 */
  isDefault: boolean;
  /**
   * 新会话起手用的模型：用户设过的模型 id（从模型表里消失了也原样给出，新会话改用推荐模型）；没设过时是推荐模型
   * （`recommendedDriverModel`，还没有模型表时为 null）；null = 用户明确选了「Agent 默认模型」，不传模型，按 CLI 配置。
   * 默认 Agent 没设过时先看偏好设置 `agent.defaultModel`。
   */
  defaultModel: string | null;
  /** 新会话的默认强度；null = 模型自己的默认。 */
  defaultEffort: string | null;
  /** 用户手动指定的可执行文件。 */
  executableOverride: string | null;
}

/**
 * 手动指定的可执行文件路径：去掉首尾空白与包住整条路径的一对引号（Windows「复制文件地址」得到的就是 `"C:\…\codex.cmd"`），
 * 引号原样传给文件系统会找不到文件。空串为 null（回到自动查找）。
 */
export function cleanExecutablePath(raw: string | null | undefined): string | null {
  let value = (raw ?? '').trim();
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) value = value.slice(1, -1).trim();
  return value || null;
}

/**
 * 「Agent 默认模型」的存法：Agent 偏好的 `defaultModel` 与偏好设置 `agent.defaultModel` 存这个值，表示用户明确选了
 * 不传模型、按 Agent 自己的 CLI 配置走。null 是没设过，用推荐模型（`recommendedDriverModel`）。不会与原生模型 id 相撞
 * （Cursor 就有一个叫 `auto` 的模型）。只在存储里出现：`DriverInfo.defaultModel` 与会话的 `model` 用 null 表示它，
 * `agents.configure { defaultModel: null }` 存成它。
 */
export const AGENT_DEFAULT_MODEL = '__agent-default__';

/** 型号名末尾家族前的版本号：`gpt-6.1-terra` → [6, 1]；读不出为 null。 */
function modelGeneration(id: string): number[] | null {
  const match = /(\d+(?:\.\d+)*)-[a-z]+$/i.exec(id);
  return match ? match[1]!.split('.').map(Number) : null;
}

/** a 的版本不比 b 旧；有一边读不出版本时算不旧。 */
function notOlder(a: string, b: string): boolean {
  const x = modelGeneration(a);
  const y = modelGeneration(b);
  if (!x || !y) return true;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

/**
 * 各家的推荐系列，免得默认落到最贵的模型上。Claude Code 取第一个 Sonnet（2026-09-29 用户裁决）。
 * Codex 取第一个 `-terra`（2026-10-27 用户裁决，此前是 `-sol`），但它比第一个 `-sol` 旧一代时仍取 `-sol`：
 * 没有 gpt-6.1-terra 的旧 CLI 表里还有 gpt-5.6-terra，不能让它压过 gpt-6.1-sol。
 */
const RECOMMENDED_FAMILY: Partial<Record<DriverId, (models: readonly DriverModel[]) => DriverModel | undefined>> = {
  claude: (models) => models.find((m) => /sonnet/i.test(m.id)),
  codex: (models) => {
    const terra = models.find((m) => /-terra$/i.test(m.id));
    const sol = models.find((m) => /-sol$/i.test(m.id));
    return terra && (!sol || notOlder(terra.id, sol.id)) ? terra : sol;
  },
};

/**
 * 推荐模型：没设过默认模型的新会话用它（设计稿 model-agent-setup.js `recommended`）。按这一版 CLI 自己的模型表次序取：
 * Claude Code 第一个 Sonnet；Codex 第一个 `-terra`，它比第一个 `-sol` 旧时取那个 `-sol`；其余几家（以及这两家表里
 * 没有这些系列时）取第一个标了 `balanced` 的，再不然是 Agent 标的默认，再不然是第一个。模型表为空时为 null（不传模型）。
 */
export function recommendedDriverModel(driverId: DriverId, models: readonly DriverModel[]): DriverModel | null {
  const family = RECOMMENDED_FAMILY[driverId];
  return (
    (family && family(models)) || models.find((m) => m.tier === 'balanced') || models.find((m) => m.isDefault) || models[0] || null
  );
}

/** `state` 推出旧的粗粒度字段。 */
export function driverAvailability(state: DriverState): Pick<DriverProbe, 'status' | 'unavailableReason'> {
  switch (state) {
    case 'ready':
      return { status: 'available', unavailableReason: null };
    case 'not-installed':
      return { status: 'unavailable', unavailableReason: 'not-installed' };
    case 'outdated':
      return { status: 'unavailable', unavailableReason: 'unsupported' };
    case 'signed-out':
      return { status: 'unavailable', unavailableReason: 'not-connected' };
    case 'disabled':
      return { status: 'unavailable', unavailableReason: 'no-permission' };
    case 'error':
      return { status: 'unavailable', unavailableReason: 'resource' };
  }
}

/**
 * 放行策略的三个开关（设置 › 权限与安全「减少重复询问」，设计稿）。架构设计 §3.12 规定只读动作（`read`）在任何模式下
 * 都直接执行、不经审批，所以 `read` 与 `bcutro` 覆盖的只读工具本来就不问；`loop`（应答环）在这个架构里没有对应的工具。
 * 三个开关只存下用户的选择供设置页显示，不参与审批判定。
 */
export interface AgentPolicy {
  /** 读取视频文件（transcript、project 之类的只读工具）自动允许。 */
  read: boolean;
  /** BaoCut 只读命令（info / status / spec）自动允许。 */
  bcutro: boolean;
  /** Agent 应答环（task claim / task submit）自动允许。 */
  loop: boolean;
}

/**
 * Agent 的用户偏好（设置 › Agent 提供方），存在 Runtime Home 里。新会话默认用哪个 Agent、默认访问模式是偏好设置
 * `agent.defaultDriver`、`agent.defaultAccessMode`（`settings.*`，架构设计 §5.10），不在这里。
 */
export interface AgentPreferences {
  drivers: Partial<Record<DriverId, AgentDriverPreferences>>;
  policy: AgentPolicy;
  /** 启动时和运行期间定期更新各 Agent 的模型表。 */
  modelAutoUpdate: boolean;
  /** 「总是允许」存下的规则，按添加顺序。 */
  rules: string[];
}

export interface AgentDriverPreferences {
  enabled: boolean;
  /** 模型 id；`AGENT_DEFAULT_MODEL` = 明确选了「Agent 默认模型」；null = 没设过，用推荐模型。 */
  defaultModel: string | null;
  defaultEffort: string | null;
  executable: string | null;
}

export interface RuntimeInfo {
  instanceId: Id;
  /** Runtime 的运行代：每次启动不同。客户端发现它变了就丢掉增量游标，重取快照。 */
  epoch: string;
  runtimeVersion: string;
  protocolVersion: string;
  home: string;
  /** 「新建项目」放在这里。 */
  projectsDir: string;
  logsDir: string;
  pid: number;
  startedAt: string;
  /**
   * 谁拉起了这个 Runtime（架构设计 §2.2）：`cli` 是 CLI 自动拉起或 `baocut runtime ensure` 拉起的（空闲满设置
   * `runtime.idleExitMinutes` 自己退出，`baocut runtime stop` 只停这种）；其余（桌面端、`npm run runtime`）为 null。
   */
  launchedBy: RuntimeLauncher | null;
  /**
   * 工具接口版本（`MCP_INTERFACE_VERSION`）：CLI 的版本门比的就是它，写进发现信息让对方不连接就能判断（CLI 独立使用与发布 §4.1）。
   * 旧版 Runtime 没有。
   */
  interfaceVersion?: string;
  /** 构建 commit 的短号，开发构建带未提交改动时加 `-dirty`；查不出时 null。旧版 Runtime 没有。 */
  build?: string | null;
  /** 这个 Runtime 来自哪一份安装：App 包或独立包的根目录、仓库根目录；认不出时 null。旧版 Runtime 没有。 */
  entry?: string | null;
  /** 只在 Web 服务的连接里有，且只在它设为只读时为 true（架构设计 §4.8）：界面据此把发得出消息的按钮变灰。改了设置连接会断开重连。 */
  readOnly?: true;
}

export type RuntimeLauncher = 'cli';

/**
 * `runtime.status` 的结果（架构设计 §2.2）：给 `baocut runtime status` 与 `runtime stop` 判断有没有别人在用。
 * 连接只数本机网关上已认证的连接（Web 服务与对外服务走自己的端口，不在这里）。
 */
export interface RuntimeStatus {
  info: RuntimeInfo;
  connections: { desktop: number; cli: number; agent: number };
  /** 还没结束（排队或运行中）的任务数。 */
  activeJobs: number;
  /** 开着的对外服务（MCP、模型接口、Web、局域网共享）。 */
  runningServices: string[];
  /** 空闲退出（只有 CLI 拉起的 Runtime 有）：设置的分钟数，与从什么时候起空闲（不空闲时 null）。 */
  idleExit: { minutes: number; idleSince: string | null } | null;
  /**
   * 从源码运行的 Runtime 用的构建产物与源码是否一致（CLI 独立使用与发布 §7.4）：各 Worker、两份 WASM 与 Web 客户端。打包的
   * Runtime 与旧版 Runtime 没有。
   */
  builds?: ComponentBuild[];
}

export type ComponentBuildKind = 'workers' | 'editor-wasm' | 'preview-wasm' | 'web';

/** 一份构建产物与源码比对的结果（`tools/build-stamp.mjs` 写的构建戳 `baocut-build.json`）。 */
export interface ComponentBuild {
  component: ComponentBuildKind;
  /** 产物与构建戳所在的目录。 */
  path: string;
  /**
   * `fresh` 与源码一致；`stale` 源码变了（`reason: 'inputs'`）或协议版本不同（`'protocol'`，只比 Web 客户端）；`unverified`
   * 比不了：没有构建戳（`'no-stamp'`），或产物比构建戳新、不是用构建命令编的（`'output-newer'`）。
   */
  state: 'fresh' | 'stale' | 'unverified';
  reason?: 'inputs' | 'protocol' | 'no-stamp' | 'output-newer';
  /** 构建时的 commit 短号（有未提交改动时加 `-dirty`）、协议版本与构建时间；没有构建戳时 null。 */
  build: string | null;
  protocolVersion: string | null;
  builtAt: string | null;
  /** `reason: 'inputs'` 时：变了或不在了的源文件（仓库相对路径，最多 5 个）与总数。 */
  changed?: string[];
  changedCount?: number;
  /** 在仓库根运行的重建命令。 */
  rebuild: string;
}

/** 任务中心的一行（产品设计 §2.1）：从会话里的任务卡片派生，不另存。 */
export interface TaskSummary {
  taskId: Id;
  conversationId: Id;
  conversationTitle: string;
  projectId: Id | null;
  goal: string;
  status: TaskStatus;
  startedAt: string;
  endedAt: string | null;
  error: string | null;
  /** `error` 的消息引用（message-ref.ts），取自任务卡片的 `errorRef`：界面按当前语言重新生成。 */
  errorRef?: MessageRef;
  /** 任务合同的当前修订号；没有合同的旧任务没有。 */
  contractRevision?: number;
  /**
   * 这个任务在会话之外留下过作用：新建或改过视频、新建过作品（Open Artifacts），改过文件，或请求过审批（产品设计 §6.1）。
   * 只检索、问答的任务为 false，不进后台任务表；它提交的 Job 由界面按 `submitter.taskId` 另外认。没有这个字段的按 true 对待。
   */
  sideEffects?: boolean;
}

/**
 * Space 条目（架构设计 §5.7）。目录是派生索引，条目有四种来源：
 *
 * - 来源目录（登记的项目目录、不属于项目的会话的工作目录）里认得出的文件与视频目录；视频条目带 `ref.videoId`；
 * - Artifact Store 里可交付的产物（生成的图片、音频、文本；不在来源目录里的导出），`id` 是 artifactId；
 * - Job Ledger 里进行中与失败的生成、导出：`generating` / `failed` 的占位，`id` 是 jobId，没有 bytes；
 * - 经 `space.import` 登记的项目文件（与来源目录里的同一个文件是同一个条目，`origin.source` 为 `imported`）。
 *
 * 发布到来源目录里的导出与扫描到的那个文件是同一个条目（`id` 由来源与相对路径决定），带上导出的来源与状态。
 * `status` 为 null 表示没有可说的状态（普通文件、视频）。
 */
export type SpaceEntryKind =
  | 'video'
  | 'export'
  | 'video-file'
  | 'image'
  | 'audio'
  | 'subtitle'
  | 'document'
  | 'package'
  | 'template';

export type SpaceEntryStatus = 'generating' | 'candidate' | 'applied' | 'published' | 'source-changed' | 'missing' | 'failed';

/** 条目从哪来（架构设计 §5.7 的 `origin`）。生成参数（原文、提示词）不在这里，只在 Job 记录里。 */
export interface SpaceEntryOrigin {
  /** `derived`：从另一个视频的一段派生出来的子视频（`videos.derive`），`videoId` 是父视频。 */
  source: 'generated' | 'imported' | 'exported' | 'derived';
  /**
   * 所属项目：产物取自产生它的视频或会话所属的项目；不属于任何项目时为 null。bytes 不在来源目录里的条目
   * （`source` 两项都是 null）靠它归到项目，`space.list` 的 `projectId` 筛选同时看两处。
   */
  projectId?: Id | null;
  /** 产生它的视频；导出时另有冻结的视频版本。 */
  videoId?: Id;
  videoRevision?: string;
  /** 派生的子视频：派生时取的父视频区间（父视频剪辑后的时间线，秒）；只有 `derived` 有。 */
  range?: { start: number; end: number };
  conversationId?: Id;
  taskId?: Id;
  jobId?: Id;
  /** 生成、导出或派生它的能力（`synthesizeSpeech`、`generateImage`、`generateMusic`、`generateText`、`export`、`videos-derive`）。 */
  capability?: string;
  provider?: { providerId: string; modelId: string };
}

export interface SpaceEntry {
  id: Id;
  kind: SpaceEntryKind;
  /** 显示名：用户改过就是改后的名字，否则是文件名。 */
  name: string;
  fileName: string;
  /**
   * bytes 所在的来源目录：项目，或不属于项目的会话的工作目录。不在任何来源目录里的（Artifact Store 里的产物、来源目录之外的导出、
   * 占位）两者都为 null，这时 `relPath` 只是显示用的文件名，不能按来源目录拼路径；所属项目见 `origin.projectId`。
   */
  source: {
    projectId: Id | null;
    conversationId: Id | null;
    /**
     * 索引文件夹（设置 `semantic.folders`）里的条目：那个文件夹的 id，这时两个 id 都为 null。只读：不能移入回收站、物理删除，
     * BaoCut 视频不能打开编辑。旧 Runtime 没有这一项。
     */
    folderId?: Id | null;
  };
  /** 相对来源目录的路径，用 `/` 分隔。 */
  relPath: string;
  size: number;
  lastActivityAt: string;
  /** ISO 时间；旧 Runtime 可不提供，无法确定时为 null。创建时间不使用文件的状态变更时间（ctime）。 */
  createdAt?: string | null;
  /** 内容的最近更新时间；与创建时间独立，旧 Runtime 可不提供。 */
  updatedAt?: string | null;
  status: SpaceEntryStatus | null;
  /**
   * 用户标记。`videoId`：用户把这个文件归入的视频（`space.update` 的 `videoId`，产品设计 §4.9「归入视频」）：只是整理标记，文件不动；
   * Space 按它把文件收进那部视频，优先于 `origin.videoId`。没有归入时不给；旧 Runtime 没有这一项。
   */
  user: { favorite: boolean; displayName: string | null; trashedAt: string | null; videoId?: Id };
  /** 指向的对象：视频（视频条目）、产物（生成与导出的结果）或任务（占位）。普通文件没有。 */
  ref?: { videoId: Id } | { artifactId: string } | { jobId: Id };
  origin?: SpaceEntryOrigin;
  /** 状态的说明：失败与缺失的原因、进度、成片冻结的版本与视频当前的版本。视频条目也提供内容索引读到的当前版本。 */
  statusDetail?: {
    reason?: string;
    code?: string;
    progress?: { done: number; total: number | null };
    currentRevision?: string;
  };
  media?: { mediaType?: string; durationSec?: number; width?: number; height?: number };
  /**
   * 结果写到磁盘上的文件（架构设计 §7.9「保存位置」）：取自任务结果的 `outputs[].path`——文件到文件的流程与导出发布的文件、
   * 直接任务另存的副本。文件不在了时没有；来源目录里扫描到的普通文件也没有（按来源目录与 `relPath` 拼）。
   */
  file?: { path: string };
  /**
   * 写作类 AI 工具的文档条目的出处旁文件（`baocut.citations/1`，创作辅助集成设计 §3.4）：段落 → 原句。条目的正文是
   * `ref.artifactId`，出处是另一个产物，用 `space.citations` 读。
   */
  citations?: { artifactId: string };
}

/** 某个来源目录的扫描没有列全（文件太多或读不了），如实告诉界面。 */
export interface SpaceScanIssue {
  sourceKey: string;
  kind: 'truncated' | 'unreadable';
  detail: string;
}

/** Runtime 发现信息（架构设计 §2.2），写在 Runtime Home 下，权限 0600。 */
export interface RuntimeDiscovery extends RuntimeInfo {
  endpoint: string;
  token: string;
}
