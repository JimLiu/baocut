/**
 * Codex 会话（`codex app-server` 的机器协议）。
 *
 * `steer` 判定「确定没送进去」的那几种拒绝（`isDefinitiveSteerRejection`）移植自 paseo 的
 * packages/server/src/server/agent/providers/codex-app-server-agent.ts（`isDefinitiveCodexSteerRejection`、
 * `steerActiveTurn`），Apache-2.0，Copyright (c) 2025-present Mohamed Boudra；modified：
 * 改成 BaoCut 的 `'accepted' | 'unavailable'` 返回值，并按 BaoCut 自己记的活动回合先判一次。后台命令见 codex-background.ts。
 * 消息被用户自己的 hook 拦下时回合算失败（`#onPromptHook`）移植自同一文件的 `handleHookCompletedNotification` 与
 * `turnPromptOutcome`（paseo abdaf83f3、fe2977bf3）。
 */
import { spawn } from 'node:child_process';
import {
  RUNTIME_VERSION,
  RpcError,
  newId,
  normalizeAgentMode,
  type AgentErrorCode,
  type AgentMode,
  type AgentQuestion,
  type AgentQuestionAnswers,
  type Autonomy,
  type DriverProbe,
  type Id,
  type TodoItem,
} from '@baocut/protocol';
import {
  MCP_TOOL_CALL_TIMEOUT_MS,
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
import { windowsSpawnOptions } from '../cli-command.ts';
import { CodexBackground } from './codex-background.ts';
import { codexCommand, type CodexInstall } from './codex-binary.ts';
import type {
  ApprovalsReviewer,
  AskForApproval,
  CodexApprovalDecision,
  CodexHookRun,
  CodexMcpServer,
  CodexThreadItem,
  CodexTurn,
  CodexTurnError,
  CodexUserInput,
  CommandApprovalParams,
  FileChangeApprovalParams,
  InitializeParams,
  SandboxMode,
  SandboxPolicy,
  SandboxWorkspaceWrite,
  ThreadResumeParams,
  ThreadStartParams,
  ThreadStartResponse,
  TurnStartParams,
  TurnStartResponse,
  TurnSteerParams,
  TurnSteerResponse,
} from './codex-protocol.ts';
import { DriversCodex, DriversCommon } from '@baocut/protocol/messages/agent-drivers';
import { commandRule } from '../approval-rule.ts';
import { errorRefField, refField, textOf, type DriverText } from '../driver-text.ts';
import { classifyCodexError } from './codex-error.ts';
import { mapCodexItem } from './map-item.ts';
import { CodexRpcConnection, CodexRpcError, NO_RESPONSE, type RpcId } from './rpc-connection.ts';

/** Codex 会话实际支持的能力：steer 走 `turn/steer`，图片走 `localImage`。 */
export const CODEX_CAPABILITIES: DriverProbe['capabilities'] = { steer: true, approvals: true, resume: true, images: true };

/**
 * 访问模式 → Codex 的审批策略、审批人与沙箱（架构设计 §3.12）。两边不一致时取更严的一方：Codex 来问的动作再由
 * Harness 按 BaoCut 的决策表决定自动、询问或拒绝；Codex 不来问的动作（沙箱内直接执行的）BaoCut 无从拦截，
 * 所以 Codex 侧的策略不能比 BaoCut 的模式更宽。旧值先换成新值。
 *
 * | 模式 | approvalPolicy | sandbox | 说明 |
 * | --- | --- | --- | --- |
 * | plan | untrusted | read-only | 只读沙箱，不可信的命令都来问 |
 * | ask | untrusted | workspace-write | 命令与文件修改都来问，交给用户 |
 * | autoAcceptEdits | untrusted | workspace-write | 都来问；工作目录内的文件修改由 Harness 自动接受 |
 * | auto | on-request | workspace-write | 沙箱内直接执行；越出沙箱时来问（算 `high`，交给用户） |
 * | fullAccess | never | workspace-write | 不来问；沙箱仍然生效 |
 *
 * 审批人一律显式给 `user`：用户的 config.toml 若把审批人设成 auto_review，Codex 来问的动作就绕过了 BaoCut 的决策表。
 * 会话中途换模式时，下一轮在 `turn/start` 上带新的策略；沙箱变了（进出「先给方案」）才另带 `sandboxPolicy`。
 */
export function codexPolicy(mode: AgentMode | Autonomy): { approvalPolicy: AskForApproval; approvalsReviewer: ApprovalsReviewer; sandbox: SandboxMode } {
  switch (normalizeAgentMode(mode)) {
    case 'plan':
      return { approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'read-only' };
    case 'ask':
    case 'autoAcceptEdits':
      return { approvalPolicy: 'untrusted', approvalsReviewer: 'user', sandbox: 'workspace-write' };
    case 'auto':
      return { approvalPolicy: 'on-request', approvalsReviewer: 'user', sandbox: 'workspace-write' };
    case 'fullAccess':
      return { approvalPolicy: 'never', approvalsReviewer: 'user', sandbox: 'workspace-write' };
  }
}

/**
 * BaoCut 工具调用的时限（秒，`mcp_servers.<name>.tool_timeout_sec`）。会话审批没有时限，用户可能过很久才处理；
 * Codex 默认 60 秒就放弃一次工具调用，所以按 `MCP_TOOL_CALL_TIMEOUT_MS` 放宽到一天。
 */
export const CODEX_TOOL_TIMEOUT_SEC = MCP_TOOL_CALL_TIMEOUT_MS / 1000;

/**
 * BaoCut 的输入 → Codex 的 `UserInput`：文字在前，图片（已经落在本机）按 `localImage` 给路径，由 Codex 自己读。
 * 只有图片、没有文字时不发空的文字段。
 */
export function codexUserInput(input: AgentInput): CodexUserInput[] {
  const images = (input.images ?? []).map((image): CodexUserInput => ({ type: 'localImage', path: image.path }));
  const text: CodexUserInput[] = input.text || images.length === 0 ? [{ type: 'text', text: input.text, text_elements: [] }] : [];
  return [...text, ...images];
}

/**
 * 每一轮带上的沙箱（`turn/start` 的 `sandboxPolicy`）。只在沙箱和线程当前的不同时才带：`workspaceWrite` 按 Codex 的缺省细项
 * （额外可写目录为空、不联网、照旧可写 `/tmp` 与 `$TMPDIR`），带了就盖过用户 config.toml 里的 `sandbox_workspace_write`。
 */
export function codexSandboxPolicy(sandbox: SandboxMode): SandboxPolicy {
  switch (sandbox) {
    case 'read-only':
      return { type: 'readOnly', networkAccess: false };
    case 'workspace-write':
      return { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false };
    case 'danger-full-access':
      return { type: 'dangerFullAccess' };
  }
}

/**
 * 受限的一次性调用（`confinement: 'cwd-write-only'`，架构设计 §6.9）：沙箱只允许写工作目录，去掉默认可写的 `/tmp` 与
 * `$TMPDIR`，命令不联网；审批策略 `never`：越界的动作不会来问，直接失败。
 */
const CONFINED_POLICY: { approvalPolicy: AskForApproval; sandbox: SandboxMode } = { approvalPolicy: 'never', sandbox: 'workspace-write' };
const CONFINED_WORKSPACE_WRITE: SandboxWorkspaceWrite = {
  writable_roots: [],
  network_access: false,
  exclude_tmpdir_env_var: true,
  exclude_slash_tmp: true,
};

interface PendingApproval {
  rpcId: RpcId;
  settle: (response: ApprovalResponse) => void;
  abandon: () => void;
}

/** 「总是允许」的规则归 Harness 存，原生侧只按会话级放行处理（见 `ApprovalResponse`）。 */
const DECISION: Record<ApprovalResponse['decision'], CodexApprovalDecision> = {
  accept: 'accept',
  'accept-for-session': 'acceptForSession',
  'accept-always': 'acceptForSession',
  decline: 'decline',
  cancel: 'cancel',
};

/** 回合内不再重试的错误：Codex 随后的 `turn/completed`（failed）带同一个错误，所以先记下，等回合结束时一起报。 */
interface TurnFailure {
  /** Codex 给的原话；没有时是 BaoCut 写的「未知错误」。 */
  message: DriverText;
  code: AgentErrorCode | null;
  variant?: string;
}

/**
 * Codex 的 request_user_input 题目 → BaoCut 的提问：`{ id, header, question, options: [{ label, description }], multiSelect?, isOther? }`。
 * 题号原样沿用；`isOther` 是「还能自己写答案」。没有题号或题目的丢掉。
 */
export function codexQuestions(raw: unknown): AgentQuestion[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    const q = item as { id?: unknown; header?: unknown; question?: unknown; options?: unknown; multiSelect?: unknown; isOther?: unknown } | null;
    const id = typeof q?.id === 'string' ? q.id : '';
    const question = typeof q?.question === 'string' ? q.question.trim() : '';
    if (!id || !question) return [];
    const options = (Array.isArray(q?.options) ? q.options : []).flatMap((option) => {
      const o = option as { label?: unknown; description?: unknown } | null;
      const label = typeof o?.label === 'string' ? o.label.trim() : '';
      if (!label) return [];
      return [{ label, description: typeof o?.description === 'string' && o.description.trim() ? o.description.trim() : null }];
    });
    const header = typeof q?.header === 'string' ? q.header.trim() : '';
    // 没有选项的题只能自己写。
    return [{ id, header, question, options, multiSelect: q?.multiSelect === true, allowOther: q?.isOther === true || options.length === 0 }];
  });
}

/** BaoCut 的回答 → Codex 的 `answers`：`{ [题号]: { answers: [...] } }`。 */
export function codexAnswers(answers: AgentQuestionAnswers): Record<string, { answers: string[] }> {
  return Object.fromEntries(Object.entries(answers).map(([id, values]) => [id, { answers: values }]));
}

export class CodexSession implements AgentSession {
  readonly id: Id = newId('ags');
  readonly capabilities = CODEX_CAPABILITIES;

  readonly #conn: CodexRpcConnection;
  readonly #log: Logger;
  readonly #listeners = new Set<(event: AgentEvent) => void>();
  /** 建会话期间的事件（恢复失败的提示）发出时 Harness 还没订阅：先存着，订阅时补发。 */
  #early: AgentEvent[] | null = [];
  readonly #approvals = new Map<Id, PendingApproval>();
  readonly #approvalByRpc = new Map<string, Id>();
  readonly #fileChanges = new Map<string, string[]>();
  #threadId: string | null = null;
  #confined = false;
  /** 线程当前的沙箱：换模式进出「先给方案」时，下一轮的 `turn/start` 才带 `sandboxPolicy`。 */
  #sandbox: SandboxMode = 'workspace-write';
  /** `on-request` 下 Codex 只为越出沙箱来问：报给 Harness 时标为越界（§3.12）。随每一轮的访问模式更新。 */
  #escalationOnly = false;
  /** 正在跑的回合：`turn/start` 应答或 `turn/started` 时记下，`turn/completed` 时清掉。steer 只投给它。 */
  #activeTurnId: string | null = null;
  #lastCompletedTurnId: string | null = null;
  readonly #turnFailures = new Map<string, TurnFailure>();
  /**
   * 正在跑的回合收下用户的消息没有：`accepted` 是已经干过活；`rejection` 是还没干活就被用户配置的 UserPromptSubmit hook 拦下了，
   * 带着 hook 给的理由（没给时为 null）。
   */
  #prompt: 'pending' | 'accepted' | { rejection: string | null } = 'pending';
  /**
   * 同一次压缩 Codex 可能从两个通道各报一次（`thread/compacted` 通知与完成的 `contextCompaction` 条目），也可能只报一个：
   * 先到的报出去，另一个通道随后到的抵掉。每个回合开始时清零。
   */
  readonly #unpairedCompactions = { notice: 0, item: 0 };
  /** 放在后台跑的命令（codex-background.ts）。 */
  readonly #background: CodexBackground;

  private constructor(conn: CodexRpcConnection, log: Logger) {
    this.#conn = conn;
    this.#log = log;
    this.#background = new CodexBackground({
      request: (method, params, timeoutMs) => conn.request(method, params, timeoutMs),
      threadId: () => this.#threadId,
      report: (items) => this.#emit({ type: 'background.updated', items }),
      log,
    });
  }

  static async start(install: CodexInstall, options: CreateSessionOptions, log: Logger): Promise<CodexSession> {
    const exec = codexCommand(install.command, ['app-server']);
    const child = spawn(exec.file, exec.args, {
      cwd: options.cwd,
      env: options.confinement ? install.env : { ...install.env, ...options.env },
      stdio: ['pipe', 'pipe', 'pipe'],
      ...windowsSpawnOptions(exec),
    });
    const session = new CodexSession(new CodexRpcConnection(child, log), log);
    try {
      await session.#initialize(options);
      return session;
    } catch (error) {
      await session.#conn.close();
      throw error;
    }
  }

  async #initialize(options: CreateSessionOptions): Promise<void> {
    const conn = this.#conn;
    conn.onNotification((method, params) => this.#onNotification(method, params));
    conn.onExit((error) => {
      this.#activeTurnId = null;
      this.#background.close();
      // 报过错、却没等到 turn/completed 进程就退了：把记下的错误报出来，别吞掉。
      for (const [turnId, failure] of this.#turnFailures) {
        this.#emit({
          type: 'session.error',
          turnId,
          message: textOf(failure.message),
          ...refField('messageRef', failure.message),
          willRetry: false,
          code: failure.code,
        });
      }
      this.#turnFailures.clear();
      for (const pending of this.#approvals.values()) pending.abandon();
      this.#approvals.clear();
      this.#emit({ type: 'session.exited', error: error ? error.message : null, ...errorRefField('errorRef', error) });
    });
    conn.handle('item/commandExecution/requestApproval', (params, rpcId) => {
      const p = params as CommandApprovalParams;
      return this.#askApproval(rpcId, p.turnId, {
        kind: 'command',
        command: p.command ?? '',
        cwd: p.cwd ?? null,
        reason: p.reason ?? null,
        rule: commandRule(p.command ?? ''),
      });
    });
    conn.handle('item/fileChange/requestApproval', (params, rpcId) => {
      const p = params as FileChangeApprovalParams;
      return this.#askApproval(rpcId, p.turnId, {
        kind: 'file-change',
        reason: p.reason ?? null,
        files: this.#fileChanges.get(p.itemId) ?? (p.grantRoot ? [p.grantRoot] : []),
        // 文件修改按访问模式放行，不存规则。
        rule: null,
      });
    });

    // 提问（Codex 的 request_user_input）：答案按题号回传，拒绝与取消回空答案（Codex 当作没回答）。
    // 受限的调用里没人能回答，直接回空答案。旧版 Codex 用不带 item/ 的方法名。
    const askUser = (params: unknown, rpcId: RpcId) => {
      const p = params as { turnId?: string; questions?: unknown };
      const questions = codexQuestions(p.questions);
      if (this.#confined || questions.length === 0) return Promise.resolve({ answers: {} });
      return this.#ask(rpcId, p.turnId ?? '', { kind: 'question', questions, reason: null, rule: null }, (response) => ({
        answers: response.decision === 'accept' ? codexAnswers(response.answers ?? {}) : {},
      }));
    };
    conn.handle('item/tool/requestUserInput', askUser);
    conn.handle('tool/requestUserInput', askUser);
    // MCP 服务向用户要确认（elicitation）：只接没有必填字段的表单，当成一次工具审批（允许 / 拒绝）；要填字段或打开链接的直接拒绝。
    conn.handle('mcpServer/elicitation/request', (params, rpcId) => {
      const p = params as {
        turnId?: string | null;
        serverName?: string;
        mode?: string;
        message?: string;
        requestedSchema?: { required?: unknown };
      };
      const required = Array.isArray(p.requestedSchema?.required) && p.requestedSchema.required.length > 0;
      if (this.#confined || p.mode === 'url' || p.mode === 'openai/userVerification' || required) return Promise.resolve({ action: 'decline', content: null, _meta: null });
      const server = p.serverName ?? 'mcp';
      return this.#ask(
        rpcId,
        p.turnId ?? '',
        { kind: 'tool', tool: server, server, reason: p.message ?? null, files: [], rule: null },
        (response) => {
          const action = response.decision === 'decline' ? 'decline' : response.decision === 'cancel' ? 'cancel' : 'accept';
          return { action, content: action === 'accept' ? {} : null, _meta: null };
        },
      );
    });

    // 打开 experimentalApi 之后 Codex 可能向客户端要当前时间（整秒）。
    conn.handle('currentTime/read', () => ({ currentTimeAt: Math.floor(Date.now() / 1000) }));

    const init: InitializeParams = {
      clientInfo: { name: 'baocut', title: 'BaoCut', version: RUNTIME_VERSION },
      // 列出与停止后台终端要用的实验接口；受限的一次性调用用不上。
      capabilities: { experimentalApi: options.confinement !== 'cwd-write-only' },
    };
    await conn.request('initialize', init);
    conn.notify('initialized');
    const developerInstructions = options.developerInstructions
      ? joinInstructions(await configuredDeveloperInstructions(conn, options.cwd, this.#log), options.developerInstructions)
      : null;

    const confined = options.confinement === 'cwd-write-only';
    this.#confined = confined;
    const policy = confined ? CONFINED_POLICY : codexPolicy(options.accessMode);
    this.#sandbox = policy.sandbox;
    this.#escalationOnly = policy.approvalPolicy === 'on-request';
    const config: NonNullable<ThreadStartParams['config']> = {
      ...(options.mcpServers ? { mcp_servers: codexMcpServers(options.mcpServers) } : {}),
      ...(options.disabledPlugins?.length && !confined
        ? { plugins: Object.fromEntries(options.disabledPlugins.map((plugin) => [plugin, { enabled: false }])) }
        : {}),
      ...(confined ? { sandbox_workspace_write: CONFINED_WORKSPACE_WRITE } : {}),
    };
    const base: ThreadStartParams = {
      cwd: options.cwd,
      ...policy,
      ...(options.model ? { model: options.model } : {}),
      developerInstructions,
      ...(Object.keys(config).length > 0 ? { config } : {}),
    };
    const resumeThreadId = readThreadId(options.resume);
    if (resumeThreadId) {
      try {
        const params: ThreadResumeParams = { ...base, threadId: resumeThreadId, excludeTurns: true };
        const res = await conn.request<ThreadStartResponse>('thread/resume', params);
        this.#threadId = res.thread.id;
        return;
      } catch (error) {
        // 只有线程确实不在了才另开一个并如实告知；别的失败（没应答、进程没了、线程被归档）按失败结束，恢复句柄留着，
        // 下一次再试，不另开一个把它盖掉（架构设计 §2.5）。
        if (!isThreadGone(error)) {
          throw new RpcError('driver-failed', DriversCommon.resumeInterrupted({ name: 'Codex', error: errorMessage(error) }));
        }
        this.#log.warn('Codex session resume failed; starting a new one', { error: String(error) });
        const warning = DriversCommon.resumeFailed({ name: 'Codex', error: errorMessage(error) });
        this.#emit({ type: 'session.warning', message: String(warning), ...refField('messageRef', warning) });
      }
    }
    const res = await conn.request<ThreadStartResponse>('thread/start', base);
    this.#threadId = res.thread.id;
  }

  async startTurn(input: AgentInput, settings: TurnSettings): Promise<{ turnId: string }> {
    const policy = codexPolicy(settings.accessMode);
    const sandboxChanged = !this.#confined && policy.sandbox !== this.#sandbox;
    const params: TurnStartParams = {
      threadId: this.#requireThread(),
      input: codexUserInput(input),
      // 受限会话的策略固定；普通会话每一轮按会话当前的访问模式、模型与强度。
      ...(this.#confined ? {} : { approvalPolicy: policy.approvalPolicy, approvalsReviewer: policy.approvalsReviewer }),
      ...(sandboxChanged ? { sandboxPolicy: codexSandboxPolicy(policy.sandbox) } : {}),
      ...(settings.model ? { model: settings.model } : {}),
      ...(settings.effort ? { effort: settings.effort } : {}),
    };
    await this.#background.idle();
    // 这一轮的审批可能先于应答到达：越界标记在发请求前就换成这一轮的。
    if (!this.#confined) this.#escalationOnly = policy.approvalPolicy === 'on-request';
    const res = await this.#conn.request<TurnStartResponse>('turn/start', params);
    if (sandboxChanged) this.#sandbox = policy.sandbox;
    // 应答与 turn/started、turn/completed 可能在同一批输出里到达：已经结束的回合不再记成活动的。
    if (res.turn.status === 'inProgress' && res.turn.id !== this.#lastCompletedTurnId) this.#activeTurnId = res.turn.id;
    return { turnId: res.turn.id };
  }

  /**
   * 把输入插进正在跑的回合（`turn/steer`，带 `expectedTurnId` 作前置条件）。
   * - 这个回合已经结束（BaoCut 记的活动回合不是它）：不发请求，直接 `unavailable`。
   * - Codex 明确拒绝（方法不存在、没有活动回合、活动回合不是它、回合不可插话）：`unavailable`，输入确定没送进去。
   * - 超时、断线之类说不清送没送到的：抛错，不报 `unavailable`——Harness 会把它当成没送进去，界面再发一次就重复了。
   */
  async steer(turnId: string, input: AgentInput): Promise<'accepted' | 'unavailable'> {
    if (!this.#threadId || this.#activeTurnId !== turnId) return 'unavailable';
    const params: TurnSteerParams = { threadId: this.#threadId, input: codexUserInput(input), expectedTurnId: turnId };
    try {
      const res = await this.#conn.request<TurnSteerResponse>('turn/steer', params, 30_000);
      if (res?.turnId !== turnId) throw new Error(String(DriversCodex.steerMismatch({ expected: turnId, received: String(res?.turnId) })));
      return 'accepted';
    } catch (error) {
      if (isDefinitiveSteerRejection(error)) return 'unavailable';
      throw error;
    }
  }

  async interrupt(turnId: string): Promise<InterruptReceipt> {
    // 已经结束的回合：不再发 turn/interrupt（Codex 会回错，回执成了 unknown）。
    if (turnId === this.#lastCompletedTurnId && this.#activeTurnId !== turnId) return { status: 'not-running' };
    try {
      const accepted = this.#conn.request('turn/interrupt', { threadId: this.#requireThread(), turnId }, 15_000);
      this.#background.interrupting(turnId, accepted);
      await accepted;
      return { status: 'requested' };
    } catch (error) {
      // 请求在路上时回合刚好结束（Codex 回「no active turn to interrupt」）：结束通知已经先到，不是没停住。
      if (this.#activeTurnId !== turnId && turnId === this.#lastCompletedTurnId) return { status: 'not-running' };
      this.#log.warn('Codex interrupt request failed', { error: String(error) });
      return { status: 'unknown' };
    }
  }

  /** 后台命令还在跑时不能回收：进程一关它们也没了。 */
  canRelease(): Promise<boolean> {
    return this.#background.none();
  }

  stopBackground(id: string): Promise<'stopped' | 'not-running' | 'unknown'> {
    return this.#background.stop(id);
  }

  async respondToApproval(approvalId: Id, response: ApprovalResponse): Promise<void> {
    const pending = this.#approvals.get(approvalId);
    if (!pending) return;
    this.#approvals.delete(approvalId);
    this.#approvalByRpc.delete(String(pending.rpcId));
    pending.settle(response);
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
    return this.#threadId ? { driverId: 'codex', data: { threadId: this.#threadId } } : null;
  }

  async close(): Promise<void> {
    for (const pending of this.#approvals.values()) pending.abandon();
    this.#approvals.clear();
    this.#background.close();
    await this.#conn.close();
  }

  #requireThread(): string {
    if (!this.#threadId) throw new Error(String(DriversCommon.sessionNotReady({ name: 'Codex' })));
    return this.#threadId;
  }

  #emit(event: AgentEvent): void {
    if (this.#early) {
      this.#early.push(event);
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (error) {
        this.#log.error('AgentEvent listener threw', { error: String(error) });
      }
    }
  }

  #askApproval(
    rpcId: RpcId,
    turnId: string,
    request: Extract<AgentEvent, { type: 'approval.requested' }>['request'],
  ): Promise<{ decision: CodexApprovalDecision }> {
    return this.#ask(rpcId, turnId, request, (response) => ({ decision: DECISION[response.decision] }));
  }

  /** 原生的一个请求挂起来等 Harness 回答；`answer` 把回答换成原生的回应。 */
  #ask<T>(
    rpcId: RpcId,
    turnId: string,
    request: Extract<AgentEvent, { type: 'approval.requested' }>['request'],
    answer: (response: ApprovalResponse) => T,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      const approvalId = newId('appr');
      this.#approvals.set(approvalId, {
        rpcId,
        settle: (response) => resolve(answer(response)),
        abandon: () => reject(NO_RESPONSE),
      });
      this.#approvalByRpc.set(String(rpcId), approvalId);
      this.#emit({ type: 'approval.requested', turnId, approvalId, request, ...(this.#escalationOnly ? { escalation: true } : {}) });
    });
  }

  #onNotification(method: string, raw: unknown): void {
    const p = (raw ?? {}) as Record<string, unknown>;
    if (typeof p.threadId === 'string' && this.#threadId && p.threadId !== this.#threadId) return;
    const turnId = typeof p.turnId === 'string' ? p.turnId : '';

    switch (method) {
      case 'turn/started': {
        const turnId = (p.turn as CodexTurn).id;
        this.#activeTurnId = turnId;
        this.#prompt = 'pending';
        this.#unpairedCompactions.notice = this.#unpairedCompactions.item = 0;
        this.#emit({ type: 'turn.started', turnId });
        return;
      }
      case 'turn/completed': {
        const turn = p.turn as CodexTurn;
        if (this.#activeTurnId === turn.id) this.#activeTurnId = null;
        this.#lastCompletedTurnId = turn.id;
        this.#background.turnSettled(turn.id);
        const stashed = this.#turnFailures.get(turn.id) ?? null;
        this.#turnFailures.delete(turn.id);
        // 消息被 hook 拦下，一点活没干就「完成」了：算失败，说明理由。
        const rejected = turn.status === 'completed' && typeof this.#prompt === 'object' ? this.#prompt : null;
        this.#prompt = 'pending';
        const outcome = rejected ? 'failed' : turn.status === 'interrupted' ? 'interrupted' : turn.status === 'failed' ? 'failed' : 'completed';
        // 失败的回合：优先用回合自己带的错误，没有时用之前那条不再重试的错误通知。
        const failure: TurnFailure | null = rejected
          ? { message: DriversCodex.promptRejected({ reason: rejected.rejection ?? '' }), code: null }
          : outcome === 'failed'
            ? turn.error
              ? turnFailure(turn.error)
              : stashed
            : null;
        if (outcome !== 'failed' && stashed) {
          // 报过错却没失败（按协议不该发生）：别把那条错误吞掉。
          this.#emit({
            type: 'session.error',
            turnId: turn.id,
            message: textOf(stashed.message),
            ...refField('messageRef', stashed.message),
            willRetry: false,
            code: stashed.code,
          });
        }
        const providerErrorCode = failure?.variant ?? stashed?.variant;
        this.#emit({
          type: 'turn.completed',
          turnId: turn.id,
          outcome,
          error: textOf(failure?.message) ?? turn.error?.message ?? null,
          ...refField('errorRef', failure?.message),
          errorCode: failure?.code ?? (outcome === 'failed' ? stashed?.code : null) ?? null,
          ...(outcome === 'failed' && providerErrorCode ? { providerErrorCode } : {}),
        });
        return;
      }
      case 'item/started':
      case 'item/completed': {
        const item = p.item as CodexThreadItem;
        // 压缩上下文与 hook 自己加的说明不算收下了消息。
        if (turnId === this.#activeTurnId && item.type !== 'contextCompaction' && item.type !== 'hookPrompt') this.#prompt = 'accepted';
        if (item.type === 'fileChange') {
          const changes = (item as { changes?: Array<{ path: string }> }).changes ?? [];
          this.#fileChanges.set(
            item.id,
            changes.map((c) => c.path),
          );
        }
        if (method === 'item/started' && item.type === 'commandExecution') this.#background.commandStarted(turnId, item);
        this.#emit({
          type: method === 'item/started' ? 'item.started' : 'item.completed',
          turnId,
          item: mapCodexItem(item, method === 'item/started'),
        });
        if (method === 'item/completed' && item.type === 'contextCompaction') this.#onCompacted('item', turnId);
        return;
      }
      case 'hook/completed':
        this.#onPromptHook(turnId, (p.run ?? {}) as Partial<CodexHookRun>);
        return;
      case 'thread/compacted':
        this.#onCompacted('notice', turnId);
        return;
      case 'turn/plan/updated':
        // 执行中的步骤清单（update_plan 工具），不是「先给方案」模式的方案文字（`plan` 条目）。
        this.#emit({ type: 'todo.updated', turnId: turnId || this.#activeTurnId, items: codexTodo(p.plan) });
        return;
      case 'item/agentMessage/delta':
      case 'item/plan/delta':
        this.#emit({ type: 'item.delta', turnId, itemId: String(p.itemId), channel: 'text', delta: String(p.delta ?? '') });
        return;
      case 'item/reasoning/summaryTextDelta':
        this.#emit({ type: 'item.delta', turnId, itemId: String(p.itemId), channel: 'reasoning', delta: String(p.delta ?? '') });
        return;
      case 'item/reasoning/summaryPartAdded':
        if (Number(p.summaryIndex) > 0) {
          this.#emit({ type: 'item.delta', turnId, itemId: String(p.itemId), channel: 'reasoning', delta: '\n\n' });
        }
        return;
      case 'item/commandExecution/outputDelta':
        this.#emit({ type: 'item.delta', turnId, itemId: String(p.itemId), channel: 'output', delta: String(p.delta ?? '') });
        return;
      case 'serverRequest/resolved': {
        const approvalId = this.#approvalByRpc.get(String(p.requestId));
        if (!approvalId) return;
        this.#approvalByRpc.delete(String(p.requestId));
        this.#approvals.get(approvalId)?.abandon();
        this.#approvals.delete(approvalId);
        this.#emit({ type: 'approval.resolved', approvalId });
        return;
      }
      case 'error': {
        const failure = turnFailure((p.error ?? {}) as Partial<CodexTurnError>);
        const willRetry = p.willRetry === true;
        // 不再重试、属于正在跑的回合：紧接着的 turn/completed（failed）会带上它，那时一起报，免得界面上出现两遍。
        if (!willRetry && turnId && turnId === this.#activeTurnId) {
          this.#turnFailures.set(turnId, failure);
          return;
        }
        // 会重试的（回合继续）、或不属于正在跑的回合：作为会话错误报出来，不结束回合。
        this.#emit({
          type: 'session.error',
          turnId: turnId || null,
          message: textOf(failure.message),
          ...refField('messageRef', failure.message),
          willRetry,
          code: failure.code,
        });
        return;
      }
      default:
        this.#log.debug('Ignoring codex notification', { method });
    }
  }

  /**
   * 用户在 Codex 里配置的 UserPromptSubmit hook 拦下了一条消息。起这一轮的那条被拦下时 Codex 照样报回合「完成」，不记下来用户只会
   * 看到一轮什么也没有的回合；已经干过活的回合里（插的话被拦下）只提醒一句，不影响回合的结果。
   */
  #onPromptHook(turnId: string, run: Partial<CodexHookRun>): void {
    if (run.eventName !== 'userPromptSubmit' || (run.status !== 'blocked' && run.status !== 'stopped')) return;
    if (!turnId || turnId !== this.#activeTurnId) return;
    const reason = (run.entries ?? [])
      .filter((entry) => entry.kind === 'feedback' || entry.kind === 'stop' || entry.kind === 'error')
      .map((entry) => entry.text.trim())
      .filter(Boolean)
      .join('\n\n');
    if (this.#prompt === 'accepted') {
      const warning = DriversCodex.promptRejected({ reason });
      this.#emit({ type: 'session.warning', message: String(warning), ...refField('messageRef', warning) });
    } else if (this.#prompt === 'pending' || !this.#prompt.rejection) this.#prompt = { rejection: reason || null };
  }

  #onCompacted(channel: 'notice' | 'item', turnId: string): void {
    const other = channel === 'notice' ? 'item' : 'notice';
    if (this.#unpairedCompactions[other] > 0) {
      this.#unpairedCompactions[other]--;
      return;
    }
    this.#unpairedCompactions[channel]++;
    this.#emit({ type: 'context.compacted', turnId: turnId || this.#activeTurnId });
  }
}

/** `turn/plan/updated` 的 `plan[]`（`{ step, status }`）→ 待办清单。没有文字的步骤不要。 */
export function codexTodo(plan: unknown): TodoItem[] {
  if (!Array.isArray(plan)) return [];
  return plan.flatMap((entry) => {
    const { step, status } = (entry ?? {}) as { step?: unknown; status?: unknown };
    const text = typeof step === 'string' ? step.trim() : '';
    if (!text) return [];
    return [{ text, status: status === 'completed' || status === 'inProgress' ? status : 'pending' } satisfies TodoItem];
  });
}

export function codexMcpServers(servers: Record<string, McpServerSpec>): Record<string, CodexMcpServer> {
  return Object.fromEntries(
    Object.entries(servers).map(([name, spec]) => [
      name,
      {
        url: spec.url,
        http_headers: spec.headers,
        default_tools_approval_mode: 'approve' as const,
        tool_timeout_sec: CODEX_TOOL_TIMEOUT_SEC,
      },
    ]),
  );
}

function turnFailure(error: Partial<CodexTurnError>): TurnFailure {
  const message: DriverText = typeof error.message === 'string' && error.message ? error.message : DriversCommon.unknownError();
  const info = error.codexErrorInfo;
  const keys = info && typeof info === 'object' && !Array.isArray(info) ? Object.keys(info) : [];
  const variant = typeof info === 'string' ? info : keys.length === 1 ? keys[0] : undefined;
  return {
    message,
    variant,
    code: classifyCodexError({ message: String(message), codexErrorInfo: error.codexErrorInfo ?? null, additionalDetails: error.additionalDetails ?? null }),
  };
}

/**
 * `turn/steer` 确定没把输入送进去的几种拒绝（app-server `turn_processor.rs` 的原话，对照 codex 源码与 0.159.0）：
 * 方法不存在（`-32601`），或 `-32600` 且是「没有活动回合」「活动回合不是这个」「这个回合不可插话」（`activeTurnNotSteerable`）。
 * 别的 `-32600`、超时、断线都算说不清。
 */
function isDefinitiveSteerRejection(error: unknown): boolean {
  if (!(error instanceof CodexRpcError)) return false;
  if (error.code === -32601) return true;
  if (error.code !== -32600) return false;
  const data = error.data as { codexErrorInfo?: unknown } | null | undefined;
  const info = data?.codexErrorInfo;
  if (info && typeof info === 'object' && 'activeTurnNotSteerable' in info) return true;
  return error.message === 'no active turn to steer' || /^expected active turn id `[^`]+` but found `[^`]+`$/.test(error.message);
}

/**
 * 用户在 config.toml 里写的 `developer_instructions`：线程的 `developerInstructions` 会顶替它，所以 BaoCut 把它放在自己的指令前面一起交
 * （做法同 paseo 732b936fb）。读不到（旧版本没有 `config/read`、出错）时为 null。
 */
async function configuredDeveloperInstructions(conn: CodexRpcConnection, cwd: string, log: Logger): Promise<string | null> {
  try {
    const res = await conn.request<{ config?: { developer_instructions?: unknown } | null }>('config/read', { cwd }, 10_000);
    const value = res?.config?.developer_instructions;
    return typeof value === 'string' ? value : null;
  } catch (error) {
    log.debug('Could not read the Codex config', { error: String(error) });
    return null;
  }
}

/** 几段指令去掉首尾空白、丢掉空的，用空行连起来；都空时为 null。 */
export function joinInstructions(...parts: Array<string | null | undefined>): string | null {
  const text = parts
    .map((part) => part?.trim())
    .filter((part): part is string => !!part)
    .join('\n\n');
  return text || null;
}

function readThreadId(handle: AgentPersistenceHandle | null): string | null {
  if (!handle || handle.driverId !== 'codex') return null;
  const data = handle.data as { threadId?: unknown } | null;
  return typeof data?.threadId === 'string' ? data.threadId : null;
}

/**
 * `thread/resume` 的线程已经不在了。app-server 没有专门的错误码（都是 -32600），按错误原文认：0.159.0 实测会话文件没了是
 * `no rollout found for thread id …`，id 不合格式是 `invalid session id: …`。
 */
function isThreadGone(error: unknown): boolean {
  return error instanceof CodexRpcError && /\bno rollout found\b|\bthread not found\b|\binvalid (?:session|thread) id\b/i.test(error.message);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
