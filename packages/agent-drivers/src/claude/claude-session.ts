/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/providers/claude/agent.ts 的 buildOptions（query 选项）、toSdkUserMessage（图片块）、
 * steerActiveTurn（priority:'next'）、interruptActiveTurn / discardQueuedSteers（中断前撤回没读到的追加消息）、
 * readMissingResumedConversationError（恢复不了的会话）、handlePermissionRequest（canUseTool 的挂起表；
 * ExitPlanMode 带出计划全文 `planText`）、normalizeClaudeAskUserQuestionRequestInput（AskUserQuestion 的输入形状，
 * BaoCut 映射成提问卡，答案按题目全文回传）、CLAUDE_SETTING_SOURCES（加载设置层；BaoCut 只取 user 层）；
 * 停止时撤回还没开始的消息（paseo f124705e8），指令变了恢复时不沿用记下的系统提示词（paseo 6655aa77b、381fb419a）。
 */
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import {
  newId,
  normalizeAgentMode,
  type AgentErrorCode,
  type AgentMode,
  type AgentQuestion,
  type AgentQuestionAnswers,
  type ApprovalRequest,
  type Autonomy,
  type Id,
} from '@baocut/protocol';
import { DriversClaude, DriversCommon } from '@baocut/protocol/messages/agent-drivers';
import {
  MCP_TOOL_CALL_TIMEOUT_MS,
  type AgentBackgroundWork,
  type AgentEvent,
  type AgentInput,
  type AgentPersistenceHandle,
  type AgentSession,
  type ApprovalResponse,
  type CreateSessionOptions,
  type InterruptReceipt,
  type Logger,
  type McpServerSpec,
  type TurnSettings,
} from '@baocut/harness';
import type {
  CanUseTool,
  EffortLevel,
  McpServerConfig,
  ModelInfo,
  Options,
  PermissionMode,
  PermissionResult,
  SDKAssistantMessageError,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { commandRule } from '../approval-rule.ts';
import { compareVersions } from '../login-shell.ts';
import { refField, textOf } from '../driver-text.ts';
import type { ClaudeInstall } from './claude-binary.ts';
import { ClaudeBackground } from './claude-background.ts';
import { ClaudeItemMapper, FILE_TOOLS, splitMcpTool, summarizeToolInput, toolFiles } from './claude-items.ts';
import { ClaudeSubagents, sdkSubagentTranscripts, type SubagentTranscriptReader } from './claude-subagents.ts';
import { ClaudeTodoState } from './claude-todo.ts';
import { claudeAutoModeSupport, isClaudeEffort } from './claude-models.ts';
import { createMessageInput, sdkQueryFactory, type ClaudeQuery, type ClaudeQueryFactory, type MessageInput } from './claude-query.ts';

const CAPABILITIES = { steer: true, approvals: true, resume: true, images: true };

/** 停一项后台命令：等 CLI 答复、等它确认结束各最多这么久。 */
const STOP_BACKGROUND_TIMEOUT_MS = 15_000;

/** 起进程最多等这么久再把消息交进去：等不到就照交，不让这一轮卡着。 */
const STARTUP_TIMEOUT_MS = 30_000;

/** BaoCut 自己的 MCP 工具在原生侧一律放行，由 Runtime 的 ApprovalService 把关（见 `TurnSettings` 的说明）。 */
const BAOCUT_TOOLS = 'mcp__baocut__';

/**
 * Claude 向用户提问的工具：映射成 BaoCut 的提问（`question`），任何访问模式下都等用户回答（实测各个 permissionMode 都经
 * canUseTool 问它，`requiresUserInteraction` 为 true）。回答放进 `updatedInput.answers`，键是题目全文（不是 header：
 * 键对不上 CLI 不报错，只告诉 Claude「用户没有回答」），多选题用逗号连接。
 */
const ASK_USER_QUESTION = 'AskUserQuestion';
/** 用户拒绝回答（Harness 没给说明时）。给模型看。 */
const QUESTION_DECLINED = 'The user declined to answer. Continue with your best judgment, or ask in plain text if you must.';
/** 受限的调用里没人能回答。给模型看。 */
const QUESTION_UNAVAILABLE = 'Nobody can answer questions in this run. Decide on your own and continue.';

/**
 * 退出计划模式的工具：映射成方案审批（`plan`，带方案全文），不记会话级放行（每个方案都要用户看过）。批准时 Harness 已经把
 * 会话切到用户选的访问模式，随回答带来（`accessMode`）；放行之前先把 CLI 切到对应的 permissionMode。实测只放行时 CLI 自己
 * 退出计划模式、退到 `default`（`status` 消息带出），本回合剩下的写入与命令都来问，照新档位查表也对，只是每一步多一张自动
 * 决定的卡。
 */
const EXIT_PLAN_MODE = 'ExitPlanMode';
/** 用户没批准方案（Harness 没给说明时）。给模型看。 */
const PLAN_DECLINED = "The user didn't approve the plan. Stay in planning: ask what to change, or revise the plan and present it again.";

/**
 * 访问模式 → Claude 的 permissionMode（架构设计 §3.12，对照表见 `TurnSettings`）。
 * `auto` 要模型支持（`supportsAutoMode`），不支持时退回 `default` 并提示。
 */
export function claudePermissionMode(mode: AgentMode | Autonomy): PermissionMode {
  switch (normalizeAgentMode(mode)) {
    case 'plan':
      return 'plan';
    case 'ask':
      return 'default';
    case 'autoAcceptEdits':
      return 'acceptEdits';
    case 'auto':
      return 'auto';
    case 'fullAccess':
      return 'bypassPermissions';
  }
}

/**
 * Claude Code 的设置层：会话与探测（`supportedModels()`）共用，两边看到的鉴权、模型设置一致。
 *
 * - 只加载 `user` 层（`$CLAUDE_CONFIG_DIR/settings.json`，默认 `~/.claude/settings.json`）：用户在那里配的 `env`
 *   （`ANTHROPIC_BASE_URL`、`ANTHROPIC_MODEL`……）、`apiKeyHelper`、`model` 要生效。探测用的 `claude auth status`
 *   走的是 CLI 自己的全部设置，会话一层都不加载的话，靠这些设置鉴权的用户会探测为已登录、会话却鉴权失败。
 * - 不加载 `project` 与 `local`：两者都相对会话的 cwd（`.claude/settings.json`、`.claude/settings.local.json`），
 *   而 cwd 是视频的工作目录。那里的 hooks、权限规则、MCP 服务不是用户为 BaoCut 配的，可能随别人给的素材目录一起来；
 *   项目里的 CLAUDE.md 也因此不加载。
 * - user 层的权限规则与 hooks 会绕过 BaoCut 的审批（allow 规则命中时 CLI 不经 canUseTool，PreToolUse hook 可以直接放行），
 *   违反「Driver 侧不能比 BaoCut 的模式更宽」（架构设计 §3.12）。flag 层的 `disableAllHooks` 关掉非 managed 的 hooks；
 *   父进程给的 managed 层 `allowManagedPermissionRulesOnly` 让 user 层的权限规则不生效（`allowedTools` 也随之不生效，
 *   BaoCut 自己的工具另由 canUseTool 放行）。限制（未验证）：机器上已经有 IT 管理的 managed 设置时，SDK 默认丢弃父进程给的
 *   managed 层（管理员设了 `parentSettingsBehavior: 'merge'` 才合并），这时 user 层的 allow 规则照样生效。
 * - `disabledPlugins`：user 层开着、但这个会话里要关掉的插件（`CreateSessionOptions.disabledPlugins`）。flag 层盖过 user 层，
 *   只盖写到的那几个，别的插件照旧。
 */
export function claudeSettingsOptions(disabledPlugins: readonly string[] = []): Pick<Options, 'settingSources' | 'settings' | 'managedSettings'> {
  // 每次给一份新的对象，不让几个 Query 共用。
  return {
    settingSources: ['user'],
    settings: {
      disableAllHooks: true,
      ...(disabledPlugins.length > 0 ? { enabledPlugins: Object.fromEntries(disabledPlugins.map((plugin) => [plugin, false])) } : {}),
    },
    managedSettings: { allowManagedPermissionRulesOnly: true },
  };
}

/**
 * 原生错误 → 结构化的失败原因（架构设计 §3.11）。SDK 0.3.288 的 `SDKAssistantMessageError` 共 13 种：
 * 账号一类（未登录、组织不许用、账号冻结、要验证、云凭据失效）都要用户自己去处理登录，归 `AGENT_AUTH_REQUIRED`；
 * `invalid_request`、`server_error`、`unknown`、`max_output_tokens` 不是这几类，为 null，界面只显示原文。
 */
export function claudeErrorCode(error: SDKAssistantMessageError | null | undefined): AgentErrorCode | null {
  switch (error) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
    case 'account_on_hold':
    case 'verification_required':
    case 'cloud_credential_error':
      return 'AGENT_AUTH_REQUIRED';
    case 'billing_error':
      return 'AGENT_BILLING_REQUIRED';
    case 'model_not_found':
      return 'AGENT_MODEL_UNAVAILABLE';
    case 'rate_limit':
    case 'overloaded':
      return 'AGENT_RATE_LIMITED';
    default:
      return null;
  }
}

/** 启动就失败的结果（`startup_failure_reason`）里认得出的两种。 */
function startupErrorCode(reason: string | undefined): AgentErrorCode | null {
  if (reason === 'gateway_signin_required') return 'AGENT_AUTH_REQUIRED';
  if (reason === 'cli_version_too_old') return 'AGENT_OUTDATED';
  return null;
}

/**
 * MCP 服务经 stdin 的 initialize 请求交给 Claude Code 的最低版本（SDK 0.3.326 自带的 CLI；更早的遇到这个选项会退出，
 * 或被 SDK 结束会话）。走命令行（`--mcp-config`）时，本机任何账号都能从 `ps` 读到 headers 里的令牌。
 */
export const CLAUDE_MCP_VIA_INITIALIZE_MIN_VERSION = '2.1.326';

/**
 * MCP 服务怎么交给 Claude Code：版本够或读不出版本（包装命令）时走 stdin；已知更旧的仍走命令行，会话照常能开
 * （paseo 0688ae83f / 9f3ac9aca；paseo 对旧版直接报错要求升级，BaoCut 先不拦）。
 */
export function claudeMcpServersDelivery(version: string | null): 'argv' | 'initialize' {
  return version && compareVersions(version, CLAUDE_MCP_VIA_INITIALIZE_MIN_VERSION) < 0 ? 'argv' : 'initialize';
}

/**
 * McpServerSpec → SDK 的 Streamable HTTP 配置。headers 里有令牌：只交给 SDK，不进日志。
 * `timeout`：工具调用可能在等用户批准（见 `MCP_TOOL_CALL_TIMEOUT_MS`），不用 CLI 的默认值。
 */
export function claudeMcpServers(servers: Record<string, McpServerSpec>): Record<string, McpServerConfig> {
  return Object.fromEntries(
    Object.entries(servers).map(([name, spec]) => [
      name,
      { type: 'http' as const, url: spec.url, headers: spec.headers, timeout: MCP_TOOL_CALL_TIMEOUT_MS },
    ]),
  );
}

/** 要恢复的会话已经不在了：CLI 在 stderr 与 `result.errors` 里都这样说，然后以 1 退出（真实 CLI 用不存在的 id 实测）。 */
const NO_CONVERSATION = /\bNo conversation found with session ID\b/;

const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp']);
type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

/** 一条用户消息：图片读成 base64 的 image 块放在前面，文字放最后（斜杠命令只有在最后一个块里才会展开）。 */
export async function toClaudeUserMessage(input: AgentInput): Promise<SDKUserMessage> {
  const content: Array<{ type: 'text'; text: string } | { type: 'image'; source: { type: 'base64'; media_type: ImageMediaType; data: string } }> = [];
  for (const image of input.images ?? []) {
    const mediaType = image.mimeType === 'image/jpg' ? 'image/jpeg' : image.mimeType;
    if (!IMAGE_TYPES.has(mediaType)) throw new Error(String(DriversClaude.imageUnsupported({ mimeType: image.mimeType })));
    const data = (await fs.readFile(image.path)).toString('base64');
    content.push({ type: 'image', source: { type: 'base64', media_type: mediaType as ImageMediaType, data } });
  }
  content.push({ type: 'text', text: input.text });
  return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, uuid: randomUUID() };
}

interface Applied {
  mode: PermissionMode;
  model: string | null;
  effort: EffortLevel | null;
}

/** 一个运行中的 Query（一个 claude 进程）。强度变了、恢复失败时换一个新的。 */
interface LiveQuery {
  query: ClaudeQuery;
  input: MessageInput<SDKUserMessage>;
  applied: Applied;
  /** 起这个 Query 时请求恢复的原生会话 id。 */
  resume: string | null;
  /** CLI 起好了，交进去的消息能撤回、能打断（见 `#submit`）。 */
  ready: boolean;
  /** 收到过 system/init：原生会话已经建立或恢复成功。 */
  initialized: boolean;
  /** 主动关掉的（重启、关闭会话）：它的结束不算进程意外退出。 */
  retired: boolean;
  models: Promise<ModelInfo[]> | null;
  stderr: string[];
}

interface Turn {
  id: string;
  /** 起这一轮的用户消息；Claude 自己起的一轮（`selfStarted`）没有。 */
  message: SDKUserMessage | null;
  settings: TurnSettings;
  /** Claude 自己起的一轮：交到后台的事做完之后它接着说（`#selfStart`）。 */
  selfStarted: boolean;
  mapper: ClaudeItemMapper;
  /** 已请求中断（用户停止、或审批被 cancel）：结果到达时记为 interrupted。 */
  interrupting: boolean;
  providerErrorCode?: SDKAssistantMessageError;
  errorText: string | null;
  /** 本回合追加（steer）的消息 uuid：中断时撤回 Claude 还没读到的。 */
  steers: string[];
  /** 恢复失败、已经在新会话里重发过这一轮。 */
  retriedFresh: boolean;
  /** 起这一轮的消息交给 Claude 了没有（起进程期间先留着，见 `#submit`）。Claude 自己起的一轮恒为 true。 */
  sent: boolean;
  /** 等 `sent` 有结果：交出去了，或这一轮已经不在了。追加的消息排在它后面。 */
  submitted: Promise<void>;
  /** 收到过这一轮的消息：Claude 已经在干活（也可能是它自己起的一轮抢在前面）。 */
  active: boolean;
}

/**
 * Claude Code 记下的系统提示词是哪一份。它在会话的第一次请求时把系统提示词（连同 BaoCut 给的指令）记进会话，之后恢复都原样用
 * 这一份（SDK `systemPrompt.snapshot`）。`detached`：用 `snapshot: false` 恢复过，它不再记，记录里留着的是旧的那一份。
 */
type PromptRecord = { hash: string } | { detached: true };

interface PendingApproval {
  turnId: string;
  toolName: string;
  toolUseId: string;
  input: Record<string, unknown>;
  /** null：这一类不记会话级放行。 */
  grantKey: string | null;
  /** 提问：题号 → 题目全文（回答按题目全文交回 CLI）。 */
  questions?: Map<string, string>;
  resolve: (result: PermissionResult) => void;
}

/**
 * Claude Code 会话：整个会话一个长驻的 SDK Query，输入是流式的 `AsyncIterable<SDKUserMessage>`（架构设计 §3.1）。
 *
 * Query 在第一轮才起：权限模式、模型、强度随 `startTurn` 才知道，强度又只能在起 Query 时给。
 * 每一轮先比对设置：模式变了 `setPermissionMode`，模型变了 `setModel`，强度变了带着恢复句柄重启 Query。
 */
export class ClaudeSession implements AgentSession {
  readonly id: Id = newId('ags');
  readonly capabilities = CAPABILITIES;

  readonly #install: ClaudeInstall;
  readonly #options: CreateSessionOptions;
  readonly #log: Logger;
  readonly #factory: ClaudeQueryFactory;
  readonly #listeners = new Set<(event: AgentEvent) => void>();
  readonly #approvals = new Map<Id, PendingApproval>();
  /** 「本会话允许」与「总是允许」在原生侧都只记在这里：同类请求直接放行，不写 Claude 的任何设置文件。 */
  readonly #sessionGrants = new Set<string>();
  /** 已经提示过「不支持 auto」的模型，免得每一轮都提示。 */
  readonly #autoWarned = new Set<string>();
  /** 待办清单属于原生会话，跨回合累加（claude-todo.ts）。 */
  readonly #todos = new ClaudeTodoState();
  /** 子智能体也属于原生会话：后台的跑过回合结束，进展在回合之外到达（claude-subagents.ts）。 */
  readonly #subagents: ClaudeSubagents;
  /** 当前进程里放在后台跑的事（claude-background.ts）。 */
  readonly #background = new ClaudeBackground();
  /** 这个会话的 BaoCut 指令（`developerInstructions`）的指纹。 */
  readonly #promptHash: string;

  #live: LiveQuery | null = null;
  /** 原生会话 id：恢复句柄给的，或 system/init 给的。下一个 Query 带着它恢复。 */
  #sessionId: string | null;
  /** 原生会话里记下的系统提示词，随恢复句柄存。null：不知道（以前存的句柄、导入的会话）。 */
  #promptRecord: PromptRecord | null;
  #turn: Turn | null = null;
  #closed = false;
  /** 上一轮的设置：Claude 自己起的一轮沿用。 */
  #settings: TurnSettings | null = null;
  /** 主智能体走过的步骤在哪一轮（tool_use_id → turnId）：自己起的一轮报「做完的是哪一步」时查。换进程时清掉。 */
  readonly #steps = new Map<string, string>();
  /** 回合之外最近一次做完的后台任务（它的 tool_use_id）：Claude 接着会自己起一轮。 */
  #notified: string | null = null;

  constructor(
    install: ClaudeInstall,
    options: CreateSessionOptions,
    log: Logger,
    factory: ClaudeQueryFactory = sdkQueryFactory,
    transcripts: SubagentTranscriptReader = sdkSubagentTranscripts(options.cwd),
  ) {
    this.#install = install;
    this.#options = options;
    this.#log = log;
    this.#factory = factory;
    this.#sessionId = readSessionId(options.resume);
    this.#promptRecord = readPromptRecord(options.resume);
    this.#promptHash = createHash('sha256').update(options.developerInstructions ?? '').digest('hex');
    this.#subagents = new ClaudeSubagents({
      emit: (event) => this.#emit(event),
      read: transcripts,
      sessionId: () => this.#sessionId,
      log,
      cwd: options.cwd,
    });
  }

  async startTurn(input: AgentInput, settings: TurnSettings): Promise<{ turnId: string }> {
    if (this.#closed) throw new Error(String(DriversCommon.sessionClosed({ name: 'Claude' })));
    if (this.#turn && !joinable(this.#turn)) throw new Error(String(DriversCommon.turnInProgress()));
    const message = await toClaudeUserMessage(input);
    // 读图片的时候会话可能已经关了：关了就不再起 Query，免得留下没人管的 claude 进程。
    if (this.#closed) throw new Error(String(DriversCommon.sessionClosed({ name: 'Claude' })));
    const running = this.#turn;
    if (running) {
      // Claude 自己起的一轮早就在跑，不用等 `submitted`。
      if (!joinable(running) || !this.#live) throw new Error(String(DriversCommon.turnInProgress()));
      // Claude 自己起的那一轮正好在跑（Harness 起回合的那一刻它刚开始）：这句话插进去，算在那一轮里（driver.ts 的约定）。
      message.priority = 'next';
      running.steers.push(message.uuid!);
      this.#live.input.push(message);
      return { turnId: running.id };
    }
    const live = await this.#prepare(settings);
    const turnId = newId('turn');
    this.#settings = settings;
    // 这之前回合之外做完的后台任务，Claude 会收进这一轮，不再自己另起。
    this.#notified = null;
    const turn: Turn = {
      id: turnId,
      message,
      settings,
      selfStarted: false,
      mapper: new ClaudeItemMapper(turnId, Date.now, this.#options.cwd),
      interrupting: false,
      errorText: null,
      steers: [],
      retriedFresh: false,
      sent: false,
      submitted: Promise.resolve(),
      active: false,
    };
    this.#turn = turn;
    this.#emit({ type: 'turn.started', turnId });
    turn.submitted = this.#submit(live, turn);
    return { turnId };
  }

  /**
   * 把起这一轮的消息交给 Claude。进程还在起的时候先不交：那时交进去的消息既撤不回、也打断不了，用户按了停止它照样会跑
   * （paseo f124705e8）。等到了而这一轮已经停了、换了进程，就不交；起不来由 `#pump` 报。
   */
  async #submit(live: LiveQuery, turn: Turn): Promise<void> {
    if (!live.ready && live.query.initializationResult) {
      await withTimeout(live.query.initializationResult(), STARTUP_TIMEOUT_MS, 'initialize').catch((error) => {
        this.#log.debug('Waiting for Claude to start up failed', { error: errorMessage(error) });
      });
    }
    live.ready = true;
    if (this.#turn !== turn || this.#live !== live || turn.interrupting || !turn.message) return;
    turn.sent = true;
    live.input.push(turn.message);
  }

  async steer(turnId: string, input: AgentInput): Promise<'accepted' | 'unavailable'> {
    const turn = this.#turn;
    if (!turn || turn.id !== turnId || turn.interrupting || !this.#live) return 'unavailable';
    const message = await toClaudeUserMessage(input);
    // 起这一轮的消息先交：进程还在起的时候等它。
    await turn.submitted;
    // 等的时候回合可能已经结束：结束了就不追加，免得它变成没人等的一轮。
    const live = this.#live;
    if (this.#turn !== turn || turn.interrupting || !live) return 'unavailable';
    message.priority = 'next';
    turn.steers.push(message.uuid!);
    // 用户发来了新的话：挂着的审批作废（按拒绝答复 Claude），由它按新的指示重新来。
    // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
    this.#settleApprovals('用户发来了新的消息，这次操作没有执行。');
    live.input.push(message);
    return 'accepted';
  }

  async interrupt(turnId: string): Promise<InterruptReceipt> {
    const turn = this.#turn;
    const live = this.#live;
    if (!turn || turn.id !== turnId || !live) return { status: 'not-running' };
    turn.interrupting = true;
    turn.mapper.interrupting();
    // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
    this.#settleApprovals('任务已停止。');
    await this.#discardSteers(live, turn);
    if ((await this.#withdrawPrompt(live, turn)) && !turn.active) {
      // Claude 没开始这一轮，不会有结果到达：由这里结束。
      if (this.#turn === turn) {
        this.#turn = null;
        this.#emit({ type: 'turn.completed', turnId: turn.id, outcome: 'interrupted', error: null, errorCode: null });
      }
      return { status: 'requested' };
    }
    try {
      await withTimeout(live.query.interrupt(), 10_000, 'interrupt');
      return { status: 'requested' };
    } catch (error) {
      this.#log.warn('Claude interrupt request failed', { error: errorMessage(error) });
      return { status: 'unknown' };
    }
  }

  async respondToApproval(approvalId: Id, response: ApprovalResponse): Promise<void> {
    const pending = this.#approvals.get(approvalId);
    if (!pending) return;
    this.#approvals.delete(approvalId);
    switch (response.decision) {
      case 'accept-for-session':
      case 'accept-always':
        // 「总是允许」的规则归 Harness 存；这里只按会话级放行处理，绝不回传 updatedPermissions（那会写进 Claude 的设置文件）。
        if (pending.grantKey) this.#sessionGrants.add(pending.grantKey);
        pending.resolve({ behavior: 'allow', updatedInput: pending.input });
        return;
      case 'accept':
        if (pending.questions) {
          const answers = claudeAnswers(pending.questions, response.answers ?? {});
          pending.resolve({ behavior: 'allow', updatedInput: { ...pending.input, answers } });
          return;
        }
        if (pending.toolName === EXIT_PLAN_MODE && response.accessMode) await this.#switchForPlan(response.accessMode);
        pending.resolve({ behavior: 'allow', updatedInput: pending.input });
        return;
      case 'decline': {
        this.#turn?.mapper.declined(pending.toolUseId);
        const fallback = pending.questions ? QUESTION_DECLINED : pending.toolName === EXIT_PLAN_MODE ? PLAN_DECLINED : null;
        // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
        pending.resolve({ behavior: 'deny', message: response.message ?? fallback ?? '用户拒绝了这次操作。' });
        return;
      }
      case 'cancel': {
        // 停止屏障（D04）：拒绝并结束本回合。
        const turn = this.#turn;
        if (turn && turn.id === pending.turnId) {
          turn.interrupting = true;
          turn.mapper.interrupting();
        }
        // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
        pending.resolve({ behavior: 'deny', message: '任务已停止。', interrupt: true });
        return;
      }
    }
  }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  describePersistence(): AgentPersistenceHandle | null {
    if (!this.#sessionId) return null;
    const record = this.#promptRecord;
    const prompt = !record ? {} : 'hash' in record ? { promptHash: record.hash } : { promptDetached: true };
    return { driverId: 'claude', data: { sessionId: this.#sessionId, ...prompt } };
  }

  /** 还有后台任务在跑（回合结束后接着跑的后台命令、后台子智能体）时不让空闲回收：关掉进程会把它们一起杀掉。 */
  async canRelease(): Promise<boolean> {
    return !this.#live || this.#background.running === 0;
  }

  async stopBackground(id: string): Promise<'stopped' | 'not-running' | 'unknown'> {
    const live = this.#live;
    if (!live || !this.#background.has(id)) return 'not-running';
    const ended = this.#background.ended(id);
    try {
      await withTimeout(live.query.stopTask(id), STOP_BACKGROUND_TIMEOUT_MS, 'stopTask');
      return (await withTimeout(ended, STOP_BACKGROUND_TIMEOUT_MS, 'task_notification')) === 'stopped' ? 'stopped' : 'not-running';
    } catch (error) {
      this.#log.warn('Stopping a Claude background task failed', { taskId: id, error: errorMessage(error) });
      return this.#background.has(id) ? 'unknown' : 'not-running';
    }
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
    this.#settleApprovals('会话已关闭。');
    const live = this.#live;
    this.#live = null;
    if (live) this.#retire(live);
    this.#emit({ type: 'session.exited', error: null });
  }

  // ---- Query 的建立、比对与重启 ----

  /** 按这一轮的设置备好 Query：没有就起，强度变了就重启，再对齐模型与权限模式。 */
  async #prepare(settings: TurnSettings): Promise<LiveQuery> {
    const effort = this.#effort(settings.effort);
    let live = this.#live;
    if (live && live.applied.effort !== effort && this.#background.running > 0) {
      // 重启会结束这个进程里的后台命令与后台子智能体：先按原来的强度跑，后台跑完之后的第一轮再换。
      this.#log.info('Claude effort changed while background tasks run; keeping the Query until they finish', {
        from: live.applied.effort,
        to: effort,
        background: this.#background.running,
      });
    } else if (live && live.applied.effort !== effort) {
      // 强度只能在起 Query 时给：带着恢复句柄重启（driver.ts 的约定）。2.1.x 的 `applyFlagSettings({ effortLevel })`
      // 可以不重启就改，没有采用：它是 flag 设置层，和用户自己的设置怎么叠加没有核实。
      this.#log.info('Claude effort changed; restarting the Query with the resume handle', { from: live.applied.effort, to: effort });
      this.#retire(live);
      this.#live = null;
      live = null;
    }
    live ??= this.#start(settings, effort);
    await this.#reconcile(live, settings);
    return live;
  }

  #start(settings: TurnSettings, effort: EffortLevel | null): LiveQuery {
    const confined = this.#options.confinement !== undefined;
    // auto 先按 default 起：要等 Query 起来才能问模型支不支持，第一轮的比对里再切过去。
    const mode =
      this.#options.confinement === 'cwd-write-only'
        ? 'acceptEdits'
        : confined || settings.accessMode === 'auto'
          ? 'default'
          : claudePermissionMode(settings.accessMode);
    const input = createMessageInput<SDKUserMessage>();
    const resume = this.#sessionId;
    const live: LiveQuery = {
      query: null as unknown as ClaudeQuery,
      input,
      applied: { mode, model: settings.model, effort },
      resume,
      ready: false,
      initialized: false,
      retired: false,
      models: null,
      stderr: [],
    };
    const keepPrompt = this.#planPromptRecord(resume);
    const options = this.#queryOptions(live, mode, settings.model, effort, resume, confined, keepPrompt);
    live.query = this.#factory({ prompt: input.iterable, options });
    this.#live = live;
    void this.#pump(live);
    return live;
  }

  /**
   * 起 Query 前定下要不要沿用原生会话里记下的系统提示词（见 `PromptRecord`），返回是否沿用（paseo 6655aa77b、381fb419a）。
   *
   * 恢复时默认沿用，BaoCut 给的指令变了（换了技能、改了自定义指令、升级了版本）Claude 也看不到。所以记下的就是这一份时才沿用
   * （前缀不变，省得重新算缓存），否则带 `snapshot: false` 让它每次重新拼。用过一次就得一直用：它从此不再记，记录里是旧的那一份。
   */
  #planPromptRecord(resume: string | null): boolean {
    const record = this.#promptRecord;
    const keep = !resume || (record !== null && 'hash' in record && record.hash === this.#promptHash);
    this.#promptRecord = keep ? { hash: this.#promptHash } : { detached: true };
    return keep;
  }

  #queryOptions(
    live: LiveQuery,
    mode: PermissionMode,
    model: string | null,
    effort: EffortLevel | null,
    resume: string | null,
    confined: boolean,
    keepPrompt: boolean,
  ): Options {
    const options: Options = {
      // 用用户自己装的 claude，不用 SDK 自带的平台二进制。
      pathToClaudeCodeExecutable: this.#install.command,
      // install.env 就是 agentEnv() 的结果：登录 shell 的环境（当前进程的优先），去掉宿主 Claude Code 会话的变量（CLAUDECODE 等）。
      // SDK 用它整个替换子进程的环境，再自己补上 CLAUDE_CODE_ENTRYPOINT 之类。
      env: { ...this.#install.env, ...(confined ? {} : this.#options.env) },
      cwd: this.#options.cwd,
      // 只加载 user 层，关掉 hooks 与 user 层的权限规则（见 claudeSettingsOptions）。
      ...claudeSettingsOptions(confined ? [] : this.#options.disabledPlugins),
      systemPrompt: {
        type: 'preset',
        preset: 'claude_code',
        ...(this.#options.developerInstructions ? { append: this.#options.developerInstructions } : {}),
        ...(keepPrompt ? {} : { snapshot: false }),
      },
      permissionMode: mode,
      // 只是允许以后切到 bypassPermissions（「完全访问」）；生效的模式仍由 permissionMode 定。不设的话会话中途切不过去。
      // 常开。未验证：default 模式下它确实不改变询问行为；以 root 运行等环境下 CLI 会不会因它拒绝启动。
      allowDangerouslySkipPermissions: !confined,
      canUseTool: this.#canUseTool,
      includePartialMessages: true,
      // 子智能体说的话也转过来（默认只转它的工具调用与结果）：步骤详情里看得到它一路说了什么。
      forwardSubagentText: true,
      stderr: (data) => {
        live.stderr.push(data);
        if (live.stderr.length > 20) live.stderr.shift();
      },
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      ...(resume ? { resume } : {}),
    };
    // 受限的一次性调用按 §6.9「不给 MCP 服务，没有 BaoCut 的工具」：调用方即使传了也不接。
    if (this.#options.mcpServers && !confined) {
      options.mcpServers = claudeMcpServers(this.#options.mcpServers);
      options.mcpServersDelivery = claudeMcpServersDelivery(this.#install.version);
      if (options.mcpServersDelivery === 'argv') {
        this.#log.warn('Claude Code is older than the stdin MCP delivery; MCP server headers go on its command line', {
          version: this.#install.version,
          min: CLAUDE_MCP_VIA_INITIALIZE_MIN_VERSION,
        });
      }
      options.allowedTools = [`${BAOCUT_TOOLS}*`];
    }
    if (this.#options.confinement === 'no-tools') {
      // 只要文字回复（§6.9）：不给内置工具，也不接用户配置里的 MCP 服务，万一还有工具来问，canUseTool 一律拒绝。不需要沙箱，所以没有沙箱的
      // Windows 也能用。系统提示词只放调用方的指令，不要 Claude Code 编程助手的那一大段；会话不落盘，不出现在「导入外部会话」里。
      options.tools = [];
      options.strictMcpConfig = true;
      options.persistSession = false;
      options.systemPrompt = this.#options.developerInstructions ?? '';
    } else if (confined) {
      // 受限的一次性调用（§6.9）：Claude Code 没有与 Codex workspace-write 完全对应的沙箱。近似做法：
      // 文件修改由 acceptEdits 放行（只限工作目录，越界的会来问），命令进 Claude Code 自带的沙箱、不准逃出沙箱，
      // 所有要问的都由 canUseTool 直接拒绝（没有人来批）。系统临时目录是否可写、网络是否全断取决于沙箱默认值——未验证。
      options.sandbox = { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false };
    }
    return options;
  }

  /** 让后续消息不再进这个 Query，结束它的输入并关掉进程。 */
  #retire(live: LiveQuery): void {
    live.retired = true;
    // 进程一关，里面的子智能体（含后台的）随之结束，后台任务也不会再报做完。
    this.#subagents.reset();
    this.#reportBackground(this.#background.reset());
    this.#steps.clear();
    this.#notified = null;
    live.input.end();
    try {
      live.query.close();
    } catch (error) {
      this.#log.debug('Closing the Claude Query failed', { error: errorMessage(error) });
    }
  }

  async #reconcile(live: LiveQuery, settings: TurnSettings): Promise<void> {
    if (live.applied.model !== settings.model) {
      try {
        await withTimeout(live.query.setModel(settings.model ?? undefined), 15_000, 'setModel');
      } catch (error) {
        const model = settings.model ?? DriversClaude.defaultModel();
        throw Object.assign(new Error(String(DriversClaude.switchModelFailed({ model, error: errorMessage(error) }))), {
          agentCode: 'AGENT_MODEL_UNAVAILABLE',
        });
      }
      live.applied.model = settings.model;
    }
    if (this.#options.confinement) return;
    const mode = await this.#resolveMode(live, settings.accessMode, settings.model);
    if (live.applied.mode === mode) return;
    try {
      await withTimeout(live.query.setPermissionMode(mode), 15_000, 'setPermissionMode');
      live.applied.mode = mode;
    } catch (error) {
      if (mode !== 'auto') throw error;
      this.#warnAutoUnsupported(settings.model, errorMessage(error));
      if (live.applied.mode !== 'default') {
        await withTimeout(live.query.setPermissionMode('default'), 15_000, 'setPermissionMode');
        live.applied.mode = 'default';
      }
    }
  }

  async #resolveMode(live: LiveQuery, accessMode: AgentMode, model: string | null): Promise<PermissionMode> {
    const mode = claudePermissionMode(accessMode);
    if (mode !== 'auto') return mode;
    live.models ??= withTimeout(live.query.supportedModels(), 15_000, 'supportedModels').catch(() => []);
    if (claudeAutoModeSupport(await live.models, model) === false) {
      this.#warnAutoUnsupported(model, null);
      return 'default';
    }
    return 'auto';
  }

  /** 批准方案、放行 ExitPlanMode 之前切 CLI 的模式（见 `EXIT_PLAN_MODE`）。切不过去只记日志：CLI 退到 `default`，照样经 Harness 查表。 */
  async #switchForPlan(accessMode: AgentMode): Promise<void> {
    const live = this.#live;
    if (!live || this.#options.confinement) return;
    try {
      const mode = await this.#resolveMode(live, accessMode, live.applied.model);
      await withTimeout(live.query.setPermissionMode(mode), 15_000, 'setPermissionMode');
      live.applied.mode = mode;
    } catch (error) {
      this.#log.warn('Switching the Claude permission mode after plan approval failed', { accessMode, error: errorMessage(error) });
    }
  }

  /**
   * Claude Code 给用户的提示（如请求的功能没能启动；paseo 39eaba618、c37a407bc）。high / immediate 作为会话警告显示，
   * 别的只记日志。`timeout_ms` 与 `color` 是它终端界面用的，不管。「ctrl+o 查看」只在它的终端界面里有用，去掉。
   */
  #notice(key: string, text: string, priority: string): void {
    const urgent = priority === 'high' || priority === 'immediate';
    const fields = { key, priority, text };
    if (!urgent) return this.#log.info('Claude Code notification', fields);
    this.#log.warn('Claude Code notification', fields);
    const hint = ' · ctrl+o to see';
    const message = key === 'stop-hook-error' && text.endsWith(hint) ? text.slice(0, -hint.length) : text;
    if (message.trim()) this.#emit({ type: 'session.warning', message });
  }

  #warnAutoUnsupported(model: string | null, reason: string | null): void {
    const key = model ?? 'default';
    if (this.#autoWarned.has(key)) return;
    this.#autoWarned.add(key);
    const message = DriversClaude.autoUnsupported({ model: model ?? '', reason: reason ?? '' });
    this.#emit({ type: 'session.warning', message: String(message), ...refField('messageRef', message) });
  }

  #effort(effort: string | null): EffortLevel | null {
    if (!effort) return null;
    if (isClaudeEffort(effort)) return effort;
    this.#log.warn("Claude doesn't recognize this effort level; using the default", { effort });
    return null;
  }

  // ---- 消息流 ----

  async #pump(live: LiveQuery): Promise<void> {
    let failure: unknown = null;
    try {
      for await (const message of live.query) {
        if (live.retired || this.#live !== live) continue;
        this.#onMessage(live, message);
      }
    } catch (error) {
      failure = error;
    }
    if (live.retired || this.#live !== live) return;
    const turn = this.#turn;
    const reason = failure ? errorMessage(failure) : lastLine(live.stderr);
    if (turn && !live.initialized && live.resume && !turn.retriedFresh) {
      // 带着恢复句柄起的进程还没建立会话就没了：说了没有这个会话才换新会话重发这一轮；别的原因照进程退出处理，
      // 恢复句柄留着，下一次再试（架构设计 §2.5）。
      const gone = [reason, ...live.stderr].find((text) => NO_CONVERSATION.test(text));
      if (gone) {
        void this.#retryFresh(turn, gone.trim());
        return;
      }
    }
    // 进程没了，会话随之结束（Harness 收到 session.exited 就放下它）；之后的 close() 不再重复发 session.exited。
    this.#closed = true;
    this.#live = null;
    // 输出流抛错时进程未必已经退出：照样关掉 Query。
    this.#retire(live);
    this.#turn = null;
    // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
    this.#settleApprovals('Claude Code 进程已退出。');
    this.#log.warn('Claude Code process exited', { error: reason });
    this.#emit({ type: 'session.exited', error: reason || null });
  }

  #onMessage(live: LiveQuery, message: SDKMessage): void {
    if ('session_id' in message && typeof message.session_id === 'string' && message.session_id && !this.#sessionId) {
      this.#sessionId = message.session_id;
    }
    this.#reportBackground(this.#background.observe(message));
    if (message.type === 'system') {
      if (message.subtype === 'init') {
        live.initialized = true;
        if (live.resume && message.session_id !== live.resume) {
          // 未验证：恢复成功时 Claude Code 沿用原来的会话 id。对不上时以 CLI 给的为准。
          this.#log.info('Claude resumed session id differs from the handle', { requested: live.resume, actual: message.session_id });
        }
        this.#sessionId = message.session_id;
      } else if (message.subtype === 'status' && message.permissionMode) {
        // CLI 自己改了模式（批准 ExitPlanMode 后退出计划模式、Claude 调 EnterPlanMode 进入）：记下来，下一轮的比对按
        // 会话此刻的访问模式改回去。这是有意的：访问模式归 Harness 管（§3.12 两边取更严），会话仍是「先给方案」时，
        // 原生侧回到 plan 才和 Harness 的查表一致；用户改了访问模式，下一轮就按新的档位切过去。
        live.applied.mode = message.permissionMode;
      } else if (isTaskMessage(message)) {
        // 回合之外做完的后台任务（后台子智能体、后台命令）：Claude 接着会自己起一轮，记下是哪一步。
        if (message.subtype === 'task_notification' && !this.#turn && message.tool_use_id) this.#notified = message.tool_use_id;
        this.#subagents.system(message);
      } else if (message.subtype === 'compact_boundary') {
        // 自动压缩与手动 `/compact` 都发这一条（SDKCompactBoundaryMessage）。
        this.#emit({ type: 'context.compacted', turnId: this.#turn?.id ?? null });
      } else if (message.subtype === 'notification') {
        this.#notice(message.key, message.text, message.priority);
      } else if (message.subtype === 'api_retry') {
        const text = DriversClaude.apiRetry({ error: message.error, attempt: message.attempt, max: message.max_retries });
        this.#emit({
          type: 'session.error',
          turnId: this.#turn?.id ?? null,
          message: String(text),
          ...refField('messageRef', text),
          willRetry: true,
          code: claudeErrorCode(message.error),
        });
      }
      return;
    }
    const turn = this.#turn ?? (startsOwnTurn(message) ? this.#selfStart() : null);
    if (!turn) {
      this.#log.debug('Ignoring Claude message outside a turn', { type: message.type });
      return;
    }
    if (message.type === 'result') {
      this.#onResult(live, turn, message);
      return;
    }
    turn.active = true;
    // 只跟踪主会话最后一次尝试。后续正常回复说明重试已经恢复。
    if (message.type === 'rate_limit_event' && message.rate_limit_info.status === 'rejected') {
      turn.providerErrorCode = 'rate_limit';
      turn.errorText = null;
    } else if ((message.type === 'assistant' || message.type === 'user') && !message.parent_tool_use_id) {
      turn.providerErrorCode = message.type === 'assistant' ? message.error : undefined;
      turn.errorText = message.type === 'assistant' && message.error ? assistantText(message.message.content as unknown) || message.error : null;
    }
    const events = turn.mapper.map(message);
    for (const event of events) {
      if ((event.type === 'item.started' || event.type === 'item.completed') && event.item.kind === 'tool-call' && !event.item.parentId) {
        this.#steps.set(event.item.id, turn.id);
      }
      this.#emit(event);
    }
    this.#subagents.observe(turn.id, events, message);
    const todo = this.#todos.observe(message);
    if (todo) this.#emit({ type: 'todo.updated', turnId: turn.id, items: todo });
  }

  #onResult(live: LiveQuery, turn: Turn, result: Extract<SDKMessage, { type: 'result' }>): void {
    const errors = result.subtype === 'success' ? [] : result.errors;
    if (live.resume && !turn.retriedFresh && errors.some((e) => NO_CONVERSATION.test(e))) {
      void this.#retryFresh(turn, errors.join('\n'));
      return;
    }
    // 追加的消息没赶上这一轮、作为下一轮排着（queued_turn_count > 0）：BaoCut 的回合等它们跑完再结束。
    if (!turn.interrupting && (result.queued_turn_count ?? 0) > 0) return;
    const aborted = result.terminal_reason === 'aborted_streaming' || result.terminal_reason === 'aborted_tools';
    const failed = result.is_error || result.subtype !== 'success';
    const outcome = turn.interrupting || aborted ? 'interrupted' : failed ? 'failed' : 'completed';
    const error =
      outcome === 'failed'
        ? turn.errorText ?? (errors.join('\n') || (result.subtype === 'success' ? result.result : '') || DriversClaude.turnFailed({ subtype: result.subtype }))
        : null;
    const errorCode = outcome === 'failed' ? (claudeErrorCode(turn.providerErrorCode) ?? startupErrorCode(result.subtype === 'success' ? undefined : result.startup_failure_reason)) : null;
    // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
    this.#settleApprovals('回合已结束。');
    this.#turn = null;
    this.#emit({
      type: 'turn.completed', turnId: turn.id, outcome, error: textOf(error), ...refField('errorRef', error), errorCode,
      ...(outcome === 'failed' && turn.providerErrorCode ? { providerErrorCode: turn.providerErrorCode } : {}),
    });
  }

  /**
   * Claude 自己起了一轮（架构设计 §3.1「智能体自己接着做」）：交到后台的事做完之后，CLI 不等输入就接着跑一轮，回合之外来了主智能体的
   * 输出。按一个回合照常映射，`turn.started` 带上 `selfStarted` 与做完的那一步，由 Harness 决定记到哪个任务上，或者打断它。
   * 这一轮没有用户消息，恢复失败时没有可以重发的（`retriedFresh`）。还没跑过回合（没有设置）时不会发生：Query 在第一轮才起。
   */
  #selfStart(): Turn | null {
    const settings = this.#settings;
    if (!settings) return null;
    const turnId = newId('turn');
    const notified = this.#notified;
    this.#notified = null;
    const stepTurn = notified ? this.#steps.get(notified) : undefined;
    const after = notified && stepTurn ? { turnId: stepTurn, itemId: notified } : null;
    this.#turn = {
      id: turnId,
      message: null,
      settings,
      selfStarted: true,
      mapper: new ClaudeItemMapper(turnId, Date.now, this.#options.cwd),
      interrupting: false,
      errorText: null,
      steers: [],
      retriedFresh: true,
      sent: true,
      submitted: Promise.resolve(),
      active: true,
    };
    this.#log.info('Claude started a turn on its own', { turnId, after: notified });
    this.#emit({ type: 'turn.started', turnId, selfStarted: { after } });
    return this.#turn;
  }

  /** 原生会话恢复不了：丢掉句柄，在新会话里重发这一轮，并如实告知（架构设计 §2.5）。 */
  async #retryFresh(turn: Turn, reason: string): Promise<void> {
    this.#log.warn('Claude session resume failed; starting a new one', { error: reason });
    const old = this.#live;
    if (old) this.#retire(old);
    this.#live = null;
    this.#sessionId = null;
    this.#todos.reset();
    turn.retriedFresh = true;
    turn.sent = false;
    turn.active = false;
    turn.providerErrorCode = undefined;
    turn.errorText = null;
    const warning = DriversCommon.resumeFailed({ name: 'Claude Code', error: reason });
    this.#emit({ type: 'session.warning', message: String(warning), ...refField('messageRef', warning) });
    try {
      const live = this.#start(turn.settings, this.#effort(turn.settings.effort));
      await this.#reconcile(live, turn.settings);
      turn.submitted = this.#submit(live, turn);
    } catch (error) {
      if (this.#turn !== turn) return;
      this.#turn = null;
      this.#emit({ type: 'turn.completed', turnId: turn.id, outcome: 'failed', error: errorMessage(error), errorCode: null });
    }
  }

  // ---- 审批 ----

  readonly #canUseTool: CanUseTool = (toolName, input, options) => {
    if (toolName.startsWith(BAOCUT_TOOLS)) return Promise.resolve({ behavior: 'allow', updatedInput: input });
    if (toolName === ASK_USER_QUESTION && this.#options.confinement) {
      this.#turn?.mapper.declined(options.toolUseID);
      return Promise.resolve({ behavior: 'deny', message: QUESTION_UNAVAILABLE });
    }
    if (this.#options.confinement) {
      // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
      return Promise.resolve({ behavior: 'deny', message: '这次调用不允许越过工作目录或访问网络。' });
    }
    const turn = this.#turn;
    if (this.#closed || !turn || turn.interrupting || options.signal.aborted) {
      // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
      return Promise.resolve({ behavior: 'deny', message: '任务已停止。' });
    }
    const asked = toolName === ASK_USER_QUESTION ? claudeQuestions(input) : null;
    if (asked && asked.length === 0) {
      this.#turn?.mapper.declined(options.toolUseID);
      return Promise.resolve({ behavior: 'deny', message: 'AskUserQuestion needs at least one question with options.' });
    }
    const { request, grantKey } = asked
      ? { request: { kind: 'question' as const, questions: asked, reason: null, rule: null }, grantKey: null }
      : approvalRequest(toolName, input, options, this.#options.cwd);
    if (grantKey && this.#sessionGrants.has(grantKey)) return Promise.resolve({ behavior: 'allow', updatedInput: input });

    return new Promise<PermissionResult>((resolve) => {
      const approvalId = newId('appr');
      const questions = asked ? claudeQuestionKeys(input, asked) : undefined;
      this.#approvals.set(approvalId, {
        turnId: turn.id,
        toolName,
        toolUseId: options.toolUseID,
        input,
        grantKey,
        ...(questions ? { questions } : {}),
        resolve,
      });
      options.signal.addEventListener(
        'abort',
        () => {
          // Claude 那边撤回了这次请求（回合被中断等）：收起待批卡片。
          if (!this.#approvals.delete(approvalId)) return;
          this.#emit({ type: 'approval.resolved', approvalId });
          // i18n-ignore: 交给 Claude 的拒绝说明，给模型看
          resolve({ behavior: 'deny', message: '请求已撤回。' });
        },
        { once: true },
      );
      this.#emit({ type: 'approval.requested', turnId: turn.id, approvalId, request });
    });
  };

  /** 结清所有挂着的审批：按拒绝答复 Claude，并让界面收起待批卡片。 */
  #settleApprovals(message: string): void {
    for (const [approvalId, pending] of [...this.#approvals]) {
      this.#approvals.delete(approvalId);
      pending.resolve({ behavior: 'deny', message });
      this.#emit({ type: 'approval.resolved', approvalId });
    }
  }

  /** 中断时撤回 Claude 还没读到的追加消息，否则它们会在中断之后照样跑一轮。 */
  async #discardSteers(live: LiveQuery, turn: Turn): Promise<void> {
    for (const uuid of turn.steers.splice(0)) await this.#cancelMessage(live, uuid);
  }

  /** 中断时撤回起这一轮的消息：还没交出去（进程在起），或 Claude 还没开始处理。true：这一轮不会跑了。 */
  async #withdrawPrompt(live: LiveQuery, turn: Turn): Promise<boolean> {
    if (!turn.sent) return true;
    return turn.message?.uuid ? this.#cancelMessage(live, turn.message.uuid) : false;
  }

  async #cancelMessage(live: LiveQuery, uuid: string): Promise<boolean> {
    if (!live.query.cancelAsyncMessage) return false;
    try {
      return (await withTimeout(live.query.cancelAsyncMessage(uuid), 5_000, 'cancelAsyncMessage')) === true;
    } catch (error) {
      this.#log.debug('Withdrawing a queued message failed', { error: errorMessage(error) });
      return false;
    }
  }

  #reportBackground(items: AgentBackgroundWork[] | null): void {
    if (items) this.#emit({ type: 'background.updated', items });
  }

  #emit(event: AgentEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (error) {
        this.#log.error('AgentEvent listener failed', { error: String(error) });
      }
    }
  }
}

/**
 * AskUserQuestion 的输入 → BaoCut 的提问。题号按顺序编（`q1`、`q2`…），回答时再换回题目全文。
 * Claude Code 的提问总能自己写答案（原生界面上的「Other」），所以 `allowOther` 恒为 true。没有题目的项丢掉。
 */
export function claudeQuestions(input: Record<string, unknown>): AgentQuestion[] {
  if (!Array.isArray(input.questions)) return [];
  return input.questions.flatMap((item, index) => {
    const q = item as { question?: unknown; header?: unknown; options?: unknown; multiSelect?: unknown } | null;
    const question = typeof q?.question === 'string' ? q.question.trim() : '';
    if (!question) return [];
    const options = (Array.isArray(q?.options) ? q.options : []).flatMap((option) => {
      if (typeof option === 'string') return option.trim() ? [{ label: option.trim(), description: null }] : [];
      const o = option as { label?: unknown; description?: unknown } | null;
      const label = typeof o?.label === 'string' ? o.label.trim() : '';
      if (!label) return [];
      const description = typeof o?.description === 'string' && o.description.trim() ? o.description.trim() : null;
      return [{ label, description }];
    });
    const header = typeof q?.header === 'string' ? q.header.trim() : '';
    return [{ id: `q${index + 1}`, header, question, options, multiSelect: q?.multiSelect === true, allowOther: true }];
  });
}

/** 题号 → 输入里原样的题目全文（CLI 按原文对答案，去了空白就对不上）。 */
function claudeQuestionKeys(input: Record<string, unknown>, asked: AgentQuestion[]): Map<string, string> {
  const raw = input.questions as Array<{ question: string }>;
  return new Map(asked.map((q) => [q.id, raw[Number(q.id.slice(1)) - 1]!.question]));
}

/** BaoCut 的回答 → AskUserQuestion 的 `answers`：键是题目全文，多选用逗号连接。 */
export function claudeAnswers(questions: Map<string, string>, answers: AgentQuestionAnswers): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, question] of questions) {
    const picked = answers[id];
    if (picked?.length) out[question] = picked.join(', ');
  }
  return out;
}

/**
 * canUseTool 的请求 → BaoCut 的审批请求，以及「本会话允许」的记忆键：
 * 命令按 `commandRule`（同一个命令名与子命令算同类），文件修改不分工具算一类，其他工具按工具名。
 */
export function approvalRequest(
  toolName: string,
  input: Record<string, unknown>,
  options: Parameters<CanUseTool>[2],
  cwd: string,
): { request: ApprovalRequest; grantKey: string | null } {
  const reason = options.decisionReason ?? null;
  if (toolName === EXIT_PLAN_MODE) {
    // 方案审批带方案全文（时间线上那一步的 detail 也是全文，见 claude-items.ts）。不记会话级放行。
    const plan = typeof input.plan === 'string' && input.plan.trim() ? input.plan.trim() : (reason ?? '');
    return { request: { kind: 'plan', plan, reason: null, rule: null }, grantKey: null };
  }
  if (toolName === 'Bash') {
    const command = typeof input.command === 'string' ? input.command : '';
    const rule = commandRule(command);
    const description = typeof input.description === 'string' && input.description.trim() ? input.description : null;
    return {
      request: { kind: 'command', command, cwd, reason: description ?? reason, rule },
      grantKey: `command:${rule ?? command}`,
    };
  }
  if (FILE_TOOLS.has(toolName)) {
    const files = toolFiles(input);
    if (options.blockedPath && !files.includes(options.blockedPath)) files.push(options.blockedPath);
    return { request: { kind: 'file-change', reason, files, rule: null }, grantKey: 'file-change' };
  }
  // 审批请求只有一个 `reason`：参数摘要在前，Claude 给的理由（有时）接在后面。
  const mcp = splitMcpTool(toolName);
  const summary = summarizeToolInput(toolName, input);
  return {
    request: {
      kind: 'tool',
      tool: mcp?.tool ?? toolName,
      server: mcp?.server ?? null,
      reason: reason ? `${summary} · ${reason}` : summary,
      files: toolFiles(input),
      rule: toolName,
    },
    grantKey: `tool:${toolName}`,
  };
}

const TASK_SUBTYPES = new Set(['task_started', 'task_updated', 'task_progress', 'task_notification']);

/** 回合之外来了主智能体自己的输出（不是子智能体转来的帧）：Claude Code 自己起了一轮。 */
function startsOwnTurn(message: SDKMessage): boolean {
  return (message.type === 'assistant' || message.type === 'stream_event') && !message.parent_tool_use_id;
}

/** 新来的回合能并进去的那一轮：Claude 自己起的、没在停的。 */
function joinable(turn: Turn): boolean {
  return turn.selfStarted && !turn.interrupting;
}

/** 后台任务的系统消息（子智能体、后台命令、工作流都发）：交给 ClaudeSubagents 挑子智能体的。 */
function isTaskMessage(
  message: Extract<SDKMessage, { type: 'system' }>,
): message is Extract<SDKMessage, { type: 'system'; subtype: 'task_started' | 'task_updated' | 'task_progress' | 'task_notification' }> {
  return TASK_SUBTYPES.has(message.subtype);
}

function readSessionId(handle: AgentPersistenceHandle | null): string | null {
  if (!handle || handle.driverId !== 'claude') return null;
  const data = handle.data as { sessionId?: unknown } | null;
  return typeof data?.sessionId === 'string' && data.sessionId ? data.sessionId : null;
}

function readPromptRecord(handle: AgentPersistenceHandle | null): PromptRecord | null {
  if (!handle || handle.driverId !== 'claude') return null;
  const data = handle.data as { promptHash?: unknown; promptDetached?: unknown } | null;
  if (data?.promptDetached === true) return { detached: true };
  return typeof data?.promptHash === 'string' && data.promptHash ? { hash: data.promptHash } : null;
}

function assistantText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return (content as Array<{ type: string; text?: unknown }>)
    .map((c) => (c.type === 'text' && typeof c.text === 'string' ? c.text : ''))
    .join('')
    .trim();
}

function lastLine(lines: string[]): string {
  return lines.join('').trim().split('\n').filter(Boolean).pop()?.trim() ?? '';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(String(DriversCommon.timedOut({ label, seconds: ms / 1000 })))), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
