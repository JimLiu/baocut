/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/providers/acp-agent.ts 的 ACPAgentSession：initializeResumedSession（先 session/load，
 * 再 session/resume；恢复时不丢 cwd 与 mcpServers）、replayingHistory（加载时回放的历史不当成新内容）、
 * handlePromptResponse（stopReason → 回合结果）、requestPermission 的挂起表（选择请求不自动放行）、setMode / setModel
 * （session/set_model）、closeSession、earlySessionUpdates（session/new 应答之前到的更新先存着）、handleConfigOptionUpdate
 * （智能体自己改了模式或模型）、工具调用结束时 cancelPendingPermissions；generic-acp-agent.ts 的通用会话装配；
 * packages/plugin/src/server/acp-internal/connection.ts 的 deferTurnOnRunningTools（end_turn 后还有后台工具时延后结束回合，
 * 续写以 usage_update 为界）。
 * 改成 BaoCut 的 AgentSession 事件；「本会话放行」由 Driver 自己记，从不选原生的「总是允许」；访问模式按更严的一方映射；
 * 选择请求与表单征询（`elicitation/create`，见 acp-elicitation.ts）转成 BaoCut 的提问。
 */
import fs from 'node:fs/promises';
import { RpcError, newId, normalizeAgentMode, type AgentErrorCode, type DriverProbe, type Id, type Localized } from '@baocut/protocol';
import { DriversAcp, DriversCommon } from '@baocut/protocol/messages/agent-drivers';
import type {
  AgentEvent,
  AgentInput,
  AgentPersistenceHandle,
  AgentSession,
  ApprovalResponse,
  CreateSessionOptions,
  InterruptReceipt,
  Logger,
  TurnSettings,
} from '@baocut/harness';
import type {
  AgentCapabilities,
  Client,
  ContentBlock,
  CreateElicitationRequest,
  CreateElicitationResponse,
  PermissionOption,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionNotification,
  SessionUpdate,
} from '@agentclientprotocol/sdk';
import { refField, textOf, type DriverText } from '../driver-text.ts';
import type { AcpInstall } from './acp-binary.ts';
import { AcpProcess, acpErrorMessage, isAuthRequired, isMethodNotFound, isSessionGone, withTimeout } from './acp-connection.ts';
import { parseFormElicitation, type FormElicitation } from './acp-elicitation.ts';
import {
  acpMcpServers,
  approvalOf,
  availableModes,
  CHOOSER_QUESTION_ID,
  chooserOption,
  chooserQuestion,
  contentText,
  findSelectOption,
  isChooserRequest,
  isOwnMcpTool,
  mergeToolSnapshot,
  planText,
  planTodo,
  selectPermissionOption,
  toolItem,
  type AcpSessionState,
  type ToolSnapshot,
} from './acp-items.ts';
import { ACP_ENV, loginAdvice, type AcpPreset } from './acp-presets.ts';

/** 会话能力：ACP 没有往进行中的回合插话的通道；图片与恢复看智能体的 `initialize` 应答。 */
export function acpCapabilities(caps: AgentCapabilities | null | undefined): DriverProbe['capabilities'] {
  return {
    steer: false,
    approvals: true,
    resume: caps?.loadSession === true || !!caps?.sessionCapabilities?.resume,
    images: caps?.promptCapabilities?.image === true,
  };
}

/** 带结构化原因的启动错误：Harness 读 `agentCode`（`AGENT_AUTH_REQUIRED` 之类）。 */
export function agentError(code: ConstructorParameters<typeof RpcError>[0], message: string | Localized, agentCode: AgentErrorCode | null): RpcError {
  const error = new RpcError(code, message);
  return agentCode ? Object.assign(error, { agentCode }) : error;
}

interface OpenMessage {
  id: string;
  kind: 'agent-message' | 'reasoning';
  text: string;
  /** 智能体给的消息号；没给时为 null。 */
  messageId: string | null;
}

interface Turn {
  id: string;
  cancelled: boolean;
  message: OpenMessage | null;
  tools: Map<string, ToolSnapshot>;
  finished: Set<string>;
  declined: Set<string>;
  planId: string | null;
  /** 最后一段回复的全文；之后来了思考、工具或计划就清空（预设的 `turnEndError` 只看结尾的回复）。 */
  reply: string | null;
  /** 智能体已经回了 `end_turn`，还有留住回合的工具在跑（预设的 `keepsTurnOpen`）：回合等它们结束、续写说完再结束。 */
  deferred: DeferredEnd | null;
}

interface DeferredEnd {
  timer: ReturnType<typeof setTimeout> | null;
  /** 最近一次工具变化之后收到过 `usage_update`（一次模型应答说完了）。 */
  replied: boolean;
}

/** 延后结束的回合：续写说完（`usage_update`）后安静这么久就结束；一直没有续写时，最后的工具结束后最多等这么久。 */
const DEFERRED_SETTLE_MS = 500;
const DEFERRED_QUIET_LIMIT_MS = 120_000;

/**
 * 智能体一直不应答时等多久。开会话（新建、恢复）放得宽：它可能要先起完自己的 MCP 服务、读完很长的历史；换模式、模型与配置项
 * 只是改一个值。到时按失败处理，`start` 随之结束进程：没有上限的话，用户停下之后那个进程会一直留着。
 */
const OPEN_TIMEOUT_MS = 180_000;
const SETTING_TIMEOUT_MS = 60_000;

/** 等用户答复的请求：权限请求（`session/request_permission`），或表单征询（`elicitation/create`）。 */
type PendingApproval = PendingPermission | PendingForm;

interface PendingPermission {
  kind: 'permission';
  turnId: string;
  toolCallId: string;
  options: PermissionOption[];
  grantKey: string;
  /** 选择请求（`isChooserRequest`）：作为提问交给用户，答案是选中的候选。 */
  chooser?: boolean;
  resolve: (response: RequestPermissionResponse) => void;
}

/** 表单征询（如 agy 的 `ask_question`）：作为提问交给用户，答案换回表单内容。 */
interface PendingForm {
  kind: 'form';
  turnId: string;
  /** 征询所属的工具调用；没有时为 null。 */
  toolCallId: string | null;
  form: FormElicitation;
  resolve: (response: CreateElicitationResponse) => void;
}

const CANCELLED: RequestPermissionResponse = { outcome: { outcome: 'cancelled' } };

/** 收起挂着的请求：权限请求以 cancelled 作答，表单征询以 cancel 作答。 */
function cancelPending(pending: PendingApproval): void {
  if (pending.kind === 'form') pending.resolve({ action: 'cancel' });
  else pending.resolve(CANCELLED);
}

export class AcpSession implements AgentSession {
  readonly id: Id = newId('ags');
  capabilities: DriverProbe['capabilities'] = acpCapabilities(null);

  readonly #preset: AcpPreset;
  readonly #log: Logger;
  readonly #cwd: string;
  readonly #listeners = new Set<(event: AgentEvent) => void>();
  readonly #approvals = new Map<Id, PendingApproval>();
  /** 「本会话放行」过的类别（`approvalOf` 的分类键）：之后同类的请求直接答应，不再来问。 */
  readonly #grants = new Set<string>();
  /** 传给智能体的 MCP 服务名（BaoCut 的工具通道）：这些工具的原生审批直接放行（`isOwnMcpTool`）。 */
  #mcpServerNames: ReadonlySet<string> = new Set();
  #proc!: AcpProcess;
  #sessionId: string | null = null;
  #state: AcpSessionState = {};
  #modeId: string | null = null;
  #modelId: string | null = null;
  /** 这个会话里已经明确设过一次模型（`AcpPreset.selectModelExplicitly`）。 */
  #modelConfirmed = false;
  #modeWarned = false;
  /** `session/load` 回放历史期间：这些更新是旧内容，不当成这一轮的输出。 */
  #replaying = false;
  /** 新会话第一轮前面附上的开发者指令（ACP 的 `session/new` 没有这个字段）。 */
  #instructions: string | null = null;
  #turn: Turn | null = null;
  #closed = false;
  #early: AgentEvent[] | null = [];
  /** `session/new` / `session/resume` 应答之前到达的更新（会话号还不知道），`#adopt` 之后按会话号放出。 */
  #earlyUpdates: SessionNotification[] = [];

  private constructor(preset: AcpPreset, options: CreateSessionOptions, log: Logger) {
    this.#preset = preset;
    this.#cwd = options.cwd;
    this.#log = log;
  }

  static async start(install: AcpInstall, preset: AcpPreset, options: CreateSessionOptions, log: Logger): Promise<AcpSession> {
    if (options.confinement) {
      // ACP 没有沙箱参数，限制不了只写工作目录、不联网（架构设计 §6.9）。
      throw new RpcError('driver-unavailable', DriversCommon.confinedUnsupported({ name: preset.name }));
    }
    const session = new AcpSession(preset, options, log);
    const client: Client = {
      requestPermission: (params) => session.#onPermission(params),
      sessionUpdate: (params) => session.#onUpdate(params),
      unstable_createElicitation: (params) => session.#onElicitation(params),
    };
    try {
      session.#proc = await AcpProcess.start({
        command: install.command,
        args: preset.args,
        cwd: options.cwd,
        env: { ...install.env, ...options.env, ...preset.env, ...ACP_ENV },
        log,
        label: preset.name,
        client,
      });
    } catch (error) {
      throw agentError('driver-failed', DriversCommon.startFailed({ name: preset.name, error: acpErrorMessage(error) }), null);
    }
    try {
      await session.#open(options);
    } catch (error) {
      await session.#proc.close();
      if (error instanceof RpcError) throw error;
      if (isAuthRequired(error)) {
        throw agentError(
          'driver-unavailable',
          DriversAcp.signedOut({ name: preset.name, login: loginAdvice(preset), detail: acpErrorMessage(error) }),
          'AGENT_AUTH_REQUIRED',
        );
      }
      throw agentError('driver-failed', DriversCommon.openSessionFailed({ name: preset.name, error: acpErrorMessage(error) }), null);
    }
    void session.#proc.exited.then((reason) => session.#onExit(reason));
    return session;
  }

  async #open(options: CreateSessionOptions): Promise<void> {
    const caps = this.#proc.init.agentCapabilities;
    this.capabilities = acpCapabilities(caps);
    const conn = this.#proc.connection;
    let mcpServers = acpMcpServers(options.mcpServers);
    if (mcpServers.length > 0 && caps?.mcpCapabilities?.http !== true && !this.#preset.assumeMcpHttp) {
      // 已知限制：BaoCut 的工具通道只有 Streamable HTTP，没有给只认 stdio 的智能体做转接。
      mcpServers = [];
      this.#warn(DriversAcp.mcpHttpUnsupported({ name: this.#preset.name }));
    }
    this.#mcpServerNames = new Set(mcpServers.map((server) => server.name));
    const params = { cwd: options.cwd, mcpServers };

    const resumeId = readSessionId(options.resume, this.#preset);
    if (resumeId) {
      const canResume = Boolean(caps?.loadSession || caps?.sessionCapabilities?.resume);
      try {
        if (caps?.loadSession) {
          this.#replaying = true;
          try {
            const res = await withTimeout(conn.loadSession({ sessionId: resumeId, ...params }), OPEN_TIMEOUT_MS, 'session/load timed out');
            this.#adopt(resumeId, res as AcpSessionState);
          } finally {
            this.#replaying = false;
          }
          return;
        }
        if (caps?.sessionCapabilities?.resume) {
          const res = await withTimeout(conn.resumeSession({ sessionId: resumeId, ...params }), OPEN_TIMEOUT_MS, 'session/resume timed out');
          this.#adopt(resumeId, res as AcpSessionState);
          return;
        }
        throw new Error(String(DriversAcp.resumeUnsupported({ name: this.#preset.name })));
      } catch (error) {
        if (isAuthRequired(error)) throw error;
        // 只有原生会话确实不在了、或者这个智能体没有恢复这回事，才另开一个并如实告知；别的失败（没应答、进程没了、读会话出错）
        // 按失败结束，恢复句柄留着，下一次再试，不另开一个把它盖掉（架构设计 §2.5）。
        if (canResume && !isSessionGone(error) && !isMethodNotFound(error)) {
          throw agentError('driver-failed', DriversCommon.resumeInterrupted({ name: this.#preset.name, error: acpErrorMessage(error) }), null);
        }
        this.#log.warn('ACP session resume failed; starting a new one', { error: acpErrorMessage(error) });
        this.#warn(DriversCommon.resumeFailed({ name: this.#preset.name, error: acpErrorMessage(error) }));
      }
    }
    const instructions = options.developerInstructions?.trim() || null;
    if (instructions && appendsSystemPrompt(caps)) {
      // Antigravity：指令进系统提示，随原生会话保存，恢复后仍在；恢复时不再传（会与保存的叠成两份，agy 1.5.14 实测）。
      const res = await withTimeout(
        conn.newSession({ ...params, _meta: { antigravity: { systemPrompt: { append: instructions } } } }),
        OPEN_TIMEOUT_MS,
        'session/new timed out',
      );
      this.#adopt(res.sessionId, res as AcpSessionState);
      return;
    }
    const res = await withTimeout(conn.newSession(params), OPEN_TIMEOUT_MS, 'session/new timed out');
    this.#adopt(res.sessionId, res as AcpSessionState);
    this.#instructions = instructions;
  }

  #adopt(sessionId: string, state: AcpSessionState): void {
    this.#sessionId = sessionId;
    this.#state = { modes: state.modes ?? null, models: state.models ?? null, configOptions: state.configOptions ?? null };
    this.#modeId = state.modes?.currentModeId ?? findSelectOption(state.configOptions, 'mode')?.currentValue ?? null;
    this.#modelId = state.models?.currentModelId ?? findSelectOption(state.configOptions, 'model')?.currentValue ?? null;
    this.#modelConfirmed = false;
    const early = this.#earlyUpdates.splice(0);
    for (const notification of early) if (notification.sessionId === sessionId) this.#onUpdate(notification);
  }

  async startTurn(input: AgentInput, settings: TurnSettings): Promise<{ turnId: string }> {
    if (this.#closed) throw new Error(String(DriversCommon.sessionClosed({ name: this.#preset.name })));
    if (this.#turn) throw new Error(String(DriversCommon.turnInProgress()));
    const sessionId = this.#requireSession();
    await this.#applyMode(settings);
    await this.#applyModel(settings);
    const prompt = await this.#prompt(input);
    const turnId = newId('turn');
    const turn: Turn = {
      id: turnId,
      cancelled: false,
      message: null,
      tools: new Map(),
      finished: new Set(),
      declined: new Set(),
      planId: null,
      reply: null,
      deferred: null,
    };
    this.#turn = turn;
    this.#instructions = null;
    this.#emit({ type: 'turn.started', turnId });
    this.#proc.connection.prompt({ sessionId, prompt }).then(
      (res) => {
        if (res.stopReason === 'end_turn' && !turn.cancelled && this.#failOnReplyError(turn)) return;
        if (res.stopReason === 'end_turn' && !turn.cancelled && this.#deferEnd(turn)) return;
        this.#finishTurn(turn, res.stopReason === 'cancelled' || turn.cancelled ? 'interrupted' : 'completed', null, null);
      },
      async (error: unknown) => {
        // 进程退了：交给 session.exited（Harness 记成 AGENT_EXITED），这里不再报一遍。
        const exited = await withTimeout(
          this.#proc.exited.then(() => true),
          300,
          'alive',
        ).catch(() => false);
        if (exited && !turn.cancelled) return this.#dropTurn(turn);
        if (turn.cancelled) return this.#finishTurn(turn, 'interrupted', null, null);
        const code: AgentErrorCode | null = isAuthRequired(error) ? 'AGENT_AUTH_REQUIRED' : null;
        this.#finishTurn(turn, 'failed', acpErrorMessage(error), code);
      },
    );
    return { turnId };
  }

  async interrupt(turnId: string): Promise<InterruptReceipt> {
    const turn = this.#turn;
    if (!turn || turn.id !== turnId) return { status: 'not-running' };
    turn.cancelled = true;
    // ACP 要求取消之后，挂着的审批一律以 cancelled 作答。
    this.#settleApprovals(turn.id);
    try {
      await withTimeout(this.#proc.connection.cancel({ sessionId: this.#requireSession() }), 15_000, 'session/cancel timed out');
      // 延后结束的回合已经没有 session/prompt 在等应答：取消发出去就由这里结束（agy 随后把后台工具报成 failed）。
      if (turn.deferred) this.#finishTurn(turn, 'interrupted', null, null);
      return { status: 'requested' };
    } catch (error) {
      this.#log.warn('ACP interrupt request failed', { error: acpErrorMessage(error) });
      if (turn.deferred) this.#finishTurn(turn, 'interrupted', null, null);
      return { status: 'unknown' };
    }
  }

  async respondToApproval(approvalId: Id, response: ApprovalResponse): Promise<void> {
    const pending = this.#approvals.get(approvalId);
    if (!pending) return;
    this.#approvals.delete(approvalId);
    if (this.#turn?.id === pending.turnId) this.#scheduleDeferredEnd(this.#turn);
    if (pending.kind === 'form') {
      // 表单征询：回答换回表单内容（对不上时按拒绝）；跳过与用户直接发消息是 decline；取消同普通审批，并结束这一轮。
      const content = response.decision === 'accept' && response.answers ? pending.form.content(response.answers) : null;
      if (content) return pending.resolve({ action: 'accept', content });
      if (response.decision !== 'cancel') return pending.resolve({ action: 'decline' });
      pending.resolve({ action: 'cancel' });
      if (this.#turn?.id === pending.turnId) await this.interrupt(pending.turnId);
      return;
    }
    if (pending.chooser) {
      // 选择请求：回答选中对应的候选；跳过（与用户直接发消息）选拒绝的选项；取消同普通审批。
      const option = response.decision === 'accept' ? chooserOption(pending.options, response.answers?.[CHOOSER_QUESTION_ID]?.[0]) : null;
      if (option) return pending.resolve({ outcome: { outcome: 'selected', optionId: option.optionId } });
      if (response.decision !== 'cancel') return this.#reject(pending);
    }
    // 「总是允许」的规则归 Harness 存；原生侧只按会话级放行处理，由这里记住，不选智能体自己的 allow_always。
    if (response.decision === 'accept-for-session' || response.decision === 'accept-always') this.#grants.add(pending.grantKey);
    switch (response.decision) {
      case 'accept':
      case 'accept-for-session':
      case 'accept-always': {
        const option = selectPermissionOption(pending.options, 'allow');
        if (option) {
          pending.resolve({ outcome: { outcome: 'selected', optionId: option.optionId } });
          return;
        }
        // 智能体只给了「总是允许」：不替用户写进它的持久设置，这次按拒绝处理。
        this.#warn(DriversAcp.onlyAlwaysAllow({ name: this.#preset.name }));
        this.#reject(pending);
        return;
      }
      case 'decline':
        this.#reject(pending);
        return;
      case 'cancel':
        pending.resolve(CANCELLED);
        if (this.#turn?.id === pending.turnId) await this.interrupt(pending.turnId);
        return;
    }
  }

  #reject(pending: PendingPermission): void {
    if (this.#turn?.id === pending.turnId) this.#turn.declined.add(pending.toolCallId);
    const option = selectPermissionOption(pending.options, 'reject');
    pending.resolve(option ? { outcome: { outcome: 'selected', optionId: option.optionId } } : CANCELLED);
  }

  subscribe(listener: (event: AgentEvent) => void): () => void {
    this.#listeners.add(listener);
    const early = this.#early;
    if (early) {
      this.#early = null;
      // 订阅方可能还没登记好这个会话（AgentManager 订阅之后才记下它）：下一个微任务再补发。
      queueMicrotask(() => early.forEach((event) => this.#emit(event)));
    }
    return () => this.#listeners.delete(listener);
  }

  describePersistence(): AgentPersistenceHandle | null {
    return this.#sessionId ? { driverId: this.#preset.id, data: { sessionId: this.#sessionId } } : null;
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    this.#settleApprovals(null);
    if (this.#turn?.deferred?.timer) clearTimeout(this.#turn.deferred.timer);
    const caps = this.#proc.init.agentCapabilities;
    if (this.#sessionId && caps?.sessionCapabilities?.close && !this.#proc.hasExited) {
      await withTimeout(this.#proc.connection.closeSession({ sessionId: this.#sessionId }), 2000, 'session/close timed out').catch(
        () => undefined,
      );
    }
    await this.#proc.close();
  }

  // ---- 每一轮的模式与模型 ----

  /**
   * 访问模式 → 会话模式：取预设候选里智能体有的第一个（见 acp-presets.ts 的映射表）。预设有「全部放行」配置项的
   * （`permissionOption`），完全访问时打开它、别的模式关掉它；离开完全访问时先关它再换模式。
   */
  async #applyMode(settings: TurnSettings): Promise<void> {
    const mode = normalizeAgentMode(settings.accessMode);
    if (mode !== 'fullAccess') await this.#applyPermissionOption(false);
    const candidates = this.#preset.modes[mode === 'plan' ? 'plan' : mode === 'fullAccess' ? 'fullAccess' : 'ask'];
    const available = availableModes(this.#state);
    const target = candidates.find((id) => available.ids.includes(id)) ?? null;
    if (!target) {
      this.#warnModeOnce();
    } else if (target !== this.#modeId) {
      const sessionId = this.#requireSession();
      try {
        if (available.via === 'config' && available.configId) {
          const res = await this.#setConfigOption(sessionId, available.configId, target);
          if (res?.configOptions?.length) this.#state.configOptions = res.configOptions;
        } else {
          await withTimeout(this.#proc.connection.setSessionMode({ sessionId, modeId: target }), SETTING_TIMEOUT_MS, 'session/set_mode timed out');
        }
        this.#modeId = target;
      } catch (error) {
        // 设不上就不开这一轮：按更宽的模式跑会越过 BaoCut 的访问模式。
        throw agentError('driver-failed', DriversAcp.modeSwitchFailed({ name: this.#preset.name, mode: target, error: acpErrorMessage(error) }), null);
      }
    }
    if (mode === 'fullAccess') await this.#applyPermissionOption(true);
  }

  /**
   * 「全部放行」配置项（`permissionOption`）设成 `on` / `off`，已经是了就不发。会话里没有这个配置项：打开时提示一次（按逐项询问运行，
   * 更严），关闭时无事可做。关不掉就不开这一轮（会比 BaoCut 的模式更宽）；打不开只提示（更严）。
   */
  async #applyPermissionOption(on: boolean): Promise<void> {
    const spec = this.#preset.permissionOption;
    if (!spec) return;
    const option = this.#state.configOptions?.find((o) => o.type === 'select' && o.id === spec.configId);
    if (!option) {
      if (on) this.#warnModeOnce(DriversAcp.noAllowAllSwitch({ name: this.#preset.name, configId: spec.configId }));
      return;
    }
    const value = on ? spec.on : spec.off;
    if (option.type === 'select' && option.currentValue === value) return;
    const sessionId = this.#requireSession();
    try {
      const res = await this.#setConfigOption(sessionId, spec.configId, value);
      if (res?.configOptions?.length) this.#state.configOptions = res.configOptions;
      else if (option.type === 'select') option.currentValue = value;
    } catch (error) {
      const message = DriversAcp.setOptionFailed({ name: this.#preset.name, configId: spec.configId, value, error: acpErrorMessage(error) });
      if (!on) throw agentError('driver-failed', message, null);
      this.#warn(DriversAcp.stillAskThisTurn({ failure: message }));
    }
  }

  #setConfigOption(sessionId: string, configId: string, value: string) {
    return withTimeout(
      this.#proc.connection.setSessionConfigOption({ sessionId, configId, value }),
      SETTING_TIMEOUT_MS,
      'session/set_config_option timed out',
    );
  }

  #setLegacyModel(sessionId: string, modelId: string) {
    return withTimeout(
      this.#proc.connection.extMethod('session/set_model', { sessionId, modelId }),
      SETTING_TIMEOUT_MS,
      'session/set_model timed out',
    );
  }

  /** 访问模式落不到智能体上（没有对应的会话模式或开关）：整个会话只提示一次。 */
  #warnModeOnce(message?: Localized): void {
    if (this.#modeWarned) return;
    this.#modeWarned = true;
    this.#warn(message ?? DriversAcp.noMatchingMode({ name: this.#preset.name }));
  }

  /**
   * 模型表取自哪里就从哪里切（`deriveModels` 先取旧版 `models`）：两处都有时 id 可能是两套（Antigravity 的 `models`
   * 带推理档位 `gemini-4-neon-high`，配置项只有 `gemini-4-neon`），落在旧版表里的走 `session/set_model`。
   */
  async #applyModel(settings: TurnSettings): Promise<void> {
    const model = settings.model;
    if (!model) return;
    // 当前模型已经是它：多数智能体不用再设；`selectModelExplicitly` 的第一轮前也设一次。
    const reaffirm = model === this.#modelId;
    if (reaffirm && (this.#modelConfirmed || !this.#preset.selectModelExplicitly)) return;
    const sessionId = this.#requireSession();
    const option = findSelectOption(this.#state.configOptions, 'model');
    const legacy = this.#state.models?.availableModels?.some((m) => m.modelId === model) === true;
    try {
      if (legacy) {
        await this.#setLegacyModel(sessionId, model);
      } else if (option) {
        const res = await this.#setConfigOption(sessionId, option.id, model);
        if (res?.configOptions?.length) this.#state.configOptions = res.configOptions;
      } else if (this.#state.models) {
        // 旧版的模型切换（SDK 0.29 已经不带这个方法的封装）。
        await this.#setLegacyModel(sessionId, model);
      } else {
        this.#warn(DriversAcp.modelSwitchUnsupported({ name: this.#preset.name }));
        this.#modelId = model;
        return;
      }
      this.#modelId = model;
      this.#modelConfirmed = true;
    } catch (error) {
      if (reaffirm) {
        // 智能体报的当前模型本来就是它，多设这一次没成不耽误这一轮。
        this.#log.warn('Reselecting the current ACP model failed', { model, error: acpErrorMessage(error) });
        this.#modelConfirmed = true;
        return;
      }
      throw agentError(
        'driver-failed',
        DriversCommon.modelSwitchFailed({ name: this.#preset.name, model, error: acpErrorMessage(error) }),
        'AGENT_MODEL_UNAVAILABLE',
      );
    }
  }

  /** BaoCut 的输入 → ACP 的内容块：新会话第一轮先附开发者指令，再是文字与图片（不支持图片时 Harness 不会传）。 */
  async #prompt(input: AgentInput): Promise<ContentBlock[]> {
    const blocks: ContentBlock[] = [];
    if (this.#instructions) blocks.push({ type: 'text', text: `<system-instructions>\n${this.#instructions}\n</system-instructions>` });
    if (input.text || !input.images?.length) blocks.push({ type: 'text', text: input.text });
    for (const image of input.images ?? []) {
      blocks.push({ type: 'image', mimeType: image.mimeType, data: (await fs.readFile(image.path)).toString('base64') });
    }
    return blocks;
  }

  // ---- 智能体发来的请求与通知 ----

  async #onPermission(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    const turn = this.#turn;
    if (this.#replaying || !turn || turn.cancelled || params.sessionId !== this.#sessionId) return CANCELLED;
    const id = params.toolCall.toolCallId;
    const snapshot = mergeToolSnapshot(id, params.toolCall, turn.tools.get(id));
    turn.tools.set(id, snapshot);
    if (isChooserRequest(params.options)) {
      // 让用户挑一个，不是权限：不查放行，任何模式下都等用户回答。
      const question = chooserQuestion(params.toolCall, params.options, String(DriversAcp.chooserFallback({ name: this.#preset.name })));
      return new Promise((resolve) => {
        const approvalId = newId('appr');
        this.#approvals.set(approvalId, {
          kind: 'permission',
          turnId: turn.id,
          toolCallId: id,
          options: params.options,
          grantKey: '',
          chooser: true,
          resolve,
        });
        const request = { kind: 'question' as const, questions: [question], reason: null, rule: null };
        this.#emit({ type: 'approval.requested', turnId: turn.id, approvalId, request });
      });
    }
    if (isOwnMcpTool(snapshot, this.#mcpServerNames)) {
      const option = selectPermissionOption(params.options, 'allow');
      if (option) return { outcome: { outcome: 'selected', optionId: option.optionId } };
    }
    const { request, grantKey } = approvalOf(snapshot, this.#cwd);
    if (this.#grants.has(grantKey)) {
      const option = selectPermissionOption(params.options, 'allow');
      if (option) return { outcome: { outcome: 'selected', optionId: option.optionId } };
    }
    return new Promise((resolve) => {
      const approvalId = newId('appr');
      this.#approvals.set(approvalId, { kind: 'permission', turnId: turn.id, toolCallId: id, options: params.options, grantKey, resolve });
      this.#emit({ type: 'approval.requested', turnId: turn.id, approvalId, request });
      this.#scheduleDeferredEnd(turn);
    });
  }

  /**
   * 表单征询（ACP `elicitation/create`，如 agy 的 `ask_question`）：转成提问，任何模式下都等用户回答。只认这个会话进行中的
   * 回合里的表单：回合已取消的以 cancel 作答；别的（回合之外、别的会话、URL 模式、转不成提问的表单）以 decline 作答，
   * 智能体改用文字问，不会一直等。
   */
  #onElicitation(params: CreateElicitationRequest): Promise<CreateElicitationResponse> {
    const turn = this.#turn;
    if (turn?.cancelled) return Promise.resolve({ action: 'cancel' });
    const sessionId = 'sessionId' in params ? params.sessionId : null;
    if (this.#replaying || !turn || sessionId !== this.#sessionId) return Promise.resolve({ action: 'decline' });
    const form = parseFormElicitation(params);
    if (!form) {
      this.#log.warn('ACP form elicitation could not be shown as a question; declined', { mode: params.mode });
      return Promise.resolve({ action: 'decline' });
    }
    const toolCallId = 'toolCallId' in params ? (params.toolCallId ?? null) : null;
    return new Promise((resolve) => {
      const approvalId = newId('appr');
      this.#approvals.set(approvalId, { kind: 'form', turnId: turn.id, toolCallId, form, resolve });
      const request = { kind: 'question' as const, questions: form.questions, reason: null, rule: null };
      this.#emit({ type: 'approval.requested', turnId: turn.id, approvalId, request });
      this.#scheduleDeferredEnd(turn);
    });
  }

  #onUpdate(notification: SessionNotification): void {
    if (this.#replaying) return;
    if (this.#sessionId === null) {
      // 智能体可能在开会话的应答之前就推来当前模式、配置项：先存着，知道会话号后再处理。
      this.#earlyUpdates.push(notification);
      return;
    }
    if (notification.sessionId !== this.#sessionId) return;
    const update: SessionUpdate = notification.update;
    switch (update.sessionUpdate) {
      case 'current_mode_update':
        this.#modeId = update.currentModeId;
        return;
      case 'config_option_update':
        this.#adoptConfigOptions(update.configOptions);
        return;
      case 'available_commands_update':
        // 斜杠命令：BaoCut 的界面暂不列出。
        return;
    }
    const turn = this.#turn;
    if (!turn) {
      this.#log.debug('Ignoring ACP update outside a turn', { kind: update.sessionUpdate });
      return;
    }
    switch (update.sessionUpdate) {
      case 'agent_message_chunk':
        this.#append(turn, 'agent-message', contentText(update.content), update.messageId);
        if (turn.message?.kind === 'agent-message') turn.reply = turn.message.text;
        this.#scheduleDeferredEnd(turn);
        return;
      case 'agent_thought_chunk':
        turn.reply = null;
        this.#append(turn, 'reasoning', contentText(update.content), update.messageId);
        this.#scheduleDeferredEnd(turn);
        return;
      case 'tool_call':
      case 'tool_call_update': {
        const id = update.toolCallId;
        const previous = turn.tools.get(id);
        // 新的工具调用把前后的话分成两条；已有调用的进展可能在一段话说到一半时到（后台工具、流式输出），不能把那段话切开（paseo 41d882859）。
        if (!previous || update.sessionUpdate === 'tool_call') this.#closeMessage(turn);
        turn.reply = null;
        const snapshot = mergeToolSnapshot(id, update, previous);
        turn.tools.set(id, snapshot);
        const terminal = snapshot.status === 'completed' || snapshot.status === 'failed';
        const todo = this.#preset.todoTool;
        const isTodo = todo?.matches(snapshot) === true;
        const items = isTodo && snapshot.status === 'completed' && !turn.finished.has(id) ? todo!.items(snapshot) : null;
        if (items) {
          turn.finished.add(id);
          this.#settleToolApprovals(id);
          this.#emit({ type: 'todo.updated', turnId: turn.id, items });
        } else if (terminal && !turn.finished.has(id)) {
          turn.finished.add(id);
          // 智能体不等答复就结束了这次工具调用（自己取消了审批请求）：收起对应的卡片。
          this.#settleToolApprovals(id);
          const status = turn.declined.has(id) && snapshot.status === 'failed' ? 'declined' : undefined;
          this.#emit({ type: 'item.completed', turnId: turn.id, item: toolItem(snapshot, status, this.#cwd) });
        } else if (!terminal && !isTodo && (!previous || update.sessionUpdate === 'tool_call')) {
          this.#emit({ type: 'item.started', turnId: turn.id, item: toolItem(snapshot, undefined, this.#cwd) });
        }
        if (turn.deferred) {
          turn.deferred.replied = false;
          this.#scheduleDeferredEnd(turn);
        }
        return;
      }
      case 'usage_update':
        // 一次模型应答说完了；agy 只在用量变了时发，所以文字块可能在它前后。
        if (turn.deferred) {
          if (!this.#keepsTurnOpen(turn)) turn.deferred.replied = true;
          this.#scheduleDeferredEnd(turn);
        }
        return;
      case 'plan': {
        this.#closeMessage(turn);
        turn.reply = null;
        turn.planId ??= newId('item');
        this.#emit({ type: 'item.completed', turnId: turn.id, item: { kind: 'agent-message', id: turn.planId, text: planText(update) } });
        this.#emit({ type: 'todo.updated', turnId: turn.id, items: planTodo(update) });
        return;
      }
      default:
        this.#log.debug('Ignoring ACP update', { kind: update.sessionUpdate });
    }
  }

  /** `messageId` 是智能体自己的消息号（不是每家都给）：换了号就是另一条消息。 */
  #append(turn: Turn, kind: OpenMessage['kind'], text: string, messageId?: string | null): void {
    if (!text) return;
    const open = turn.message;
    if (open && (open.kind !== kind || (messageId && open.messageId && open.messageId !== messageId))) this.#closeMessage(turn);
    turn.message ??= { id: newId('item'), kind, text: '', messageId: null };
    if (messageId) turn.message.messageId = messageId;
    turn.message.text += text;
    this.#emit({
      type: 'item.delta',
      turnId: turn.id,
      itemId: turn.message.id,
      channel: kind === 'reasoning' ? 'reasoning' : 'text',
      delta: text,
    });
  }

  #closeMessage(turn: Turn): void {
    const message = turn.message;
    if (!message) return;
    turn.message = null;
    this.#emit({ type: 'item.completed', turnId: turn.id, item: { kind: message.kind, id: message.id, text: message.text } });
  }

  /**
   * `end_turn` 时还有留住回合的工具在跑：先不结束（agy 把长命令转到后台后立刻 end_turn，命令跑完再自己续写一段）。
   * 之后的更新照常记进这一轮；工具都结束、续写说完后由 `#scheduleDeferredEnd` 结束。没有要等的返回 false。
   */
  #deferEnd(turn: Turn): boolean {
    if (!this.#preset.keepsTurnOpen || !this.#keepsTurnOpen(turn)) return false;
    // 第一段回复到此为止；续写另起一条消息。
    this.#closeMessage(turn);
    turn.deferred = { timer: null, replied: false };
    this.#log.debug('ACP turn ended with running tools; waiting for them', { tools: turn.tools.size - turn.finished.size });
    this.#scheduleDeferredEnd(turn);
    return true;
  }

  /** 还有没结束、按预设要留住回合的工具，或挂着的审批。 */
  #keepsTurnOpen(turn: Turn): boolean {
    const keeps = this.#preset.keepsTurnOpen;
    if (!keeps) return false;
    for (const [id, snapshot] of turn.tools) if (!turn.finished.has(id) && keeps(snapshot)) return true;
    for (const pending of this.#approvals.values()) if (pending.turnId === turn.id) return true;
    return false;
  }

  /** 延后结束的回合：有活动就重新计时；没有要等的工具时，续写说完后短等，否则等到上限。 */
  #scheduleDeferredEnd(turn: Turn): void {
    const deferred = turn.deferred;
    if (!deferred || this.#turn !== turn) return;
    if (deferred.timer) clearTimeout(deferred.timer);
    deferred.timer = null;
    if (this.#keepsTurnOpen(turn)) return;
    deferred.timer = setTimeout(
      () => {
        deferred.timer = null;
        if (this.#turn !== turn || turn.deferred !== deferred || this.#keepsTurnOpen(turn)) return;
        if (!this.#failOnReplyError(turn)) this.#finishTurn(turn, 'completed', null, null);
      },
      deferred.replied ? DEFERRED_SETTLE_MS : DEFERRED_QUIET_LIMIT_MS,
    );
  }

  /** 回合以 `end_turn` 结束，但最后一段回复是预设认得的内部错误：记为失败，返回 true。 */
  #failOnReplyError(turn: Turn): boolean {
    const error = turn.reply ? (this.#preset.turnEndError?.(turn.reply) ?? null) : null;
    if (!error) return false;
    this.#log.warn('ACP turn ended with an agent error in its reply', { error });
    this.#finishTurn(turn, 'failed', error, null);
    return true;
  }

  #finishTurn(turn: Turn, outcome: 'completed' | 'interrupted' | 'failed', error: DriverText | null, code: AgentErrorCode | null): void {
    if (this.#turn !== turn) return;
    if (turn.deferred?.timer) clearTimeout(turn.deferred.timer);
    turn.deferred = null;
    this.#closeMessage(turn);
    // 回合结束时还没有终态的步骤：被拒的记成 declined，别的不能当成完成。
    for (const [id, snapshot] of turn.tools) {
      if (turn.finished.has(id)) continue;
      turn.finished.add(id);
      // 没说完的待办更新从没显示过：不补一条中断的步骤，也不拿它替换清单。
      if (this.#preset.todoTool?.matches(snapshot)) continue;
      this.#emit({
        type: 'item.completed',
        turnId: turn.id,
        item: toolItem(snapshot, turn.declined.has(id) ? 'declined' : 'interrupted', this.#cwd),
      });
    }
    this.#settleApprovals(turn.id);
    this.#turn = null;
    this.#emit({ type: 'turn.completed', turnId: turn.id, outcome, error: textOf(error), ...refField('errorRef', error), errorCode: code });
  }

  #dropTurn(turn: Turn): void {
    if (this.#turn === turn) this.#turn = null;
  }

  /**
   * 智能体推来的配置项（`config_option_update`，或智能体自己换了模式、模型，例如退出计划模式、额度回退换模型）：
   * 同时更新当前模式与模型，下一轮才不会拿旧值跳过设置、按比 BaoCut 更宽的模式运行。有 `modes` 时只采纳落在
   * `modes.availableModes` 里的值：配置项的模式值可能是另一套命名，与 `session/set_mode` 的 id 对不上。
   */
  #adoptConfigOptions(configOptions: SessionConfigOption[]): void {
    this.#state.configOptions = configOptions;
    const mode = findSelectOption(configOptions, 'mode')?.currentValue;
    if (mode != null) {
      const known = this.#state.modes?.availableModes;
      if (!known?.length || known.some((m) => m.id === mode)) this.#modeId = mode;
    }
    // 有旧版模型表时只认表里的 id：配置项的值可能是另一套（不带推理档位），记下来会让下一轮又切一次。
    const model = findSelectOption(configOptions, 'model')?.currentValue;
    if (model != null) {
      const known = this.#state.models?.availableModels;
      if (!known?.length || known.some((m) => m.modelId === model)) this.#modelId = model;
    }
  }

  #settleToolApprovals(toolCallId: string): void {
    for (const [approvalId, pending] of this.#approvals) {
      if (pending.toolCallId !== toolCallId) continue;
      this.#approvals.delete(approvalId);
      cancelPending(pending);
      this.#emit({ type: 'approval.resolved', approvalId });
    }
  }

  /** 挂着的审批以取消作答，界面上的卡片收起。`turnId` 为 null 时全部。 */
  #settleApprovals(turnId: string | null): void {
    for (const [approvalId, pending] of this.#approvals) {
      if (turnId !== null && pending.turnId !== turnId) continue;
      this.#approvals.delete(approvalId);
      cancelPending(pending);
      this.#emit({ type: 'approval.resolved', approvalId });
    }
  }

  #onExit(reason: Localized | null): void {
    this.#settleApprovals(null);
    if (this.#turn?.deferred?.timer) clearTimeout(this.#turn.deferred.timer);
    this.#turn = null;
    const error = this.#closed ? null : reason;
    this.#emit({ type: 'session.exited', error: textOf(error), ...refField('errorRef', error) });
  }

  #requireSession(): string {
    if (!this.#sessionId) throw new Error(String(DriversCommon.sessionNotReady({ name: this.#preset.name })));
    return this.#sessionId;
  }

  #warn(message: DriverText): void {
    this.#emit({ type: 'session.warning', message: String(message), ...refField('messageRef', message) });
  }

  #emit(event: AgentEvent): void {
    // 开会话期间的提示（恢复失败、用不了 BaoCut 的工具）在 Harness 订阅之前发出：先存着，订阅时补发。
    if (this.#early) {
      this.#early.push(event);
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (error) {
        this.#log.error('AgentEvent listener failed', { error: String(error) });
      }
    }
  }
}

function readSessionId(handle: AgentPersistenceHandle | null, preset: AcpPreset): string | null {
  if (!handle || handle.driverId !== preset.id) return null;
  const data = handle.data as { sessionId?: unknown } | null;
  if (typeof data?.sessionId === 'string') return data.sessionId;
  return preset.legacySessionId?.(handle.data) ?? null;
}

/** 智能体在 `initialize` 的 `_meta` 里声明可以往系统提示追加（Antigravity：`_meta.antigravity.systemPrompt.append`）。 */
function appendsSystemPrompt(caps: AgentCapabilities | null | undefined): boolean {
  const meta = caps?._meta as { antigravity?: { systemPrompt?: { append?: unknown } } } | null | undefined;
  return meta?.antigravity?.systemPrompt?.append === true;
}
