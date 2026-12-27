/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * - packages/server/src/server/agent/providers/codex/background-inventory.ts 的 CodexBackgroundInventory（`thread/backgroundTerminals/list`
 *   轮询成清单，正在跑的回合自己的命令不算，停止以它从清单里消失为准）
 * - packages/server/src/server/agent/providers/codex-app-server-agent.ts 的 endInterruptedTurnProcesses、waitForInterruptedTurnCleanup
 *   （打断之后停掉这个回合起的命令，paseo 7f318bf7c）
 * BaoCut 只看自己的线程，不跟子线程的；往已有的终端里写输入（`unifiedExecInteraction`）不算这个回合起的命令；没起过命令的会话不发请求。
 * 打断之后先列出终端、按条目 id 认出这个回合起的：要审批的命令在 `item/started` 时还没有 `processId`（0.180.0-alpha.5.1 实测），只记通知里的会漏掉。
 */
import type { AgentBackgroundWork, Logger } from '@baocut/harness';
import type { CodexBackgroundTerminal, CodexThreadItem } from './codex-protocol.ts';
import { unwrapShell } from './map-item.ts';
import { CodexRpcError } from './rpc-connection.ts';

type Request = <T>(method: string, params: unknown, timeoutMs: number) => Promise<T>;

/** 一个回合起的命令。 */
interface TurnCommands {
  items: Set<string>;
  /** 已经请求停掉的进程：每个只请求一次。 */
  terminated: Set<string>;
  settled: boolean;
  interrupted: boolean;
}

export interface CodexBackgroundTiming {
  /** 还有后台终端时隔多久再问一次：Codex 没有它们结束的通知。 */
  pollMs: number;
  /** 停止之后隔多久看一次它还在不在。 */
  confirmEveryMs: number;
  /** 停止最多等多久。 */
  confirmMs: number;
}

const TIMING: CodexBackgroundTiming = { pollMs: 5_000, confirmEveryMs: 250, confirmMs: 15_000 };
const LIST_TIMEOUT_MS = 10_000;
/** 打断之后停一个命令最多等多久：下一轮等它做完才开始，不能久等。 */
const TERMINATE_TIMEOUT_MS = 2_000;
/** 下一轮最多等打断的收拾多久。 */
const CLEANUP_WAIT_MS = 5_000;
/** 最多记住几个回合起的命令。 */
const TURN_LIMIT = 16;
/** 命令原文最多留多少字：它随会话摘要推给所有界面。 */
const COMMAND_LIMIT = 1_000;

/**
 * 一个 Codex 线程里放在后台跑的命令（架构设计 §3.1「后台命令」）：起它的回合结束了、进程还在的终端。
 * `backgroundTerminals` 是实验接口，旧版本没有时就当没有后台命令。
 */
export class CodexBackground {
  readonly #request: Request;
  readonly #threadId: () => string | null;
  readonly #report: (items: AgentBackgroundWork[]) => void;
  readonly #log: Logger;
  readonly #timing: CodexBackgroundTiming;
  readonly #turns = new Map<string, TurnCommands>();
  #items: AgentBackgroundWork[] = [];
  /** 起过命令：没起过的会话不必问。 */
  #used = false;
  #unsupported = false;
  #closed = false;
  #dirty = false;
  #reading: Promise<boolean> | null = null;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #cleanup: Promise<void> | null = null;

  constructor(options: {
    request: Request;
    threadId: () => string | null;
    report: (items: AgentBackgroundWork[]) => void;
    log: Logger;
    timing?: Partial<CodexBackgroundTiming>;
  }) {
    this.#request = options.request;
    this.#threadId = options.threadId;
    this.#report = options.report;
    this.#log = options.log;
    this.#timing = { ...TIMING, ...options.timing };
  }

  /** 一条命令条目开始。 */
  commandStarted(turnId: string, item: CodexThreadItem): void {
    if (!turnId || (item as { source?: string }).source === 'unifiedExecInteraction') return;
    this.#used = true;
    const turn = this.#turn(turnId);
    turn.items.add(item.id);
    // 打断已经被接受、这条命令的通知才到。
    if (!turn.interrupted) return;
    this.#track(this.#endProcesses(turn));
    if (turn.settled) this.turnSettled(turnId);
  }

  /**
   * 打断一个回合。`accepted` 是 `turn/interrupt` 的应答：被接受之后 Codex 只结束回合，它起的命令还在跑，逐个停掉；更早的回合留下的不动。
   * 应答可能晚于 `turn/completed`，所以发请求时就交进来，下一轮连应答一起等。
   */
  interrupting(turnId: string, accepted: Promise<unknown>): void {
    this.#track(
      accepted.then(
        () => {
          const turn = this.#turn(turnId);
          turn.interrupted = true;
          return this.#endProcesses(turn);
        },
        () => {},
      ),
    );
  }

  /** 回合结束：它留下的命令从现在起算后台的。 */
  turnSettled(turnId: string): void {
    const turn = this.#turns.get(turnId);
    if (turn) turn.settled = true;
    if (!this.#used) return;
    void this.idle().then(() => this.refresh());
  }

  /** 等打断之后的收拾做完（有上限）：下一轮不和上一轮没停掉的命令一起跑。 */
  async idle(): Promise<void> {
    if (!this.#cleanup) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settled = async () => {
      while (this.#cleanup) await this.#cleanup;
    };
    await Promise.race([settled(), new Promise<void>((resolve) => (timer = setTimeout(resolve, CLEANUP_WAIT_MS)))]);
    clearTimeout(timer);
  }

  /** 确定没有后台命令：问一次最新的，问不到时不能确定。 */
  async none(): Promise<boolean> {
    if (!this.#used || this.#closed || this.#unsupported) return true;
    return ((await this.refresh()) || this.#unsupported) && this.#items.length === 0;
  }

  async stop(id: string): Promise<'stopped' | 'not-running' | 'unknown'> {
    const threadId = this.#threadId();
    if (!threadId || !this.#has(id)) return 'not-running';
    try {
      const res = await this.#request<{ terminated?: unknown }>('thread/backgroundTerminals/terminate', { threadId, processId: id }, LIST_TIMEOUT_MS);
      const deadline = Date.now() + this.#timing.confirmMs;
      for (;;) {
        // 问到了、清单里没有它，才算停了。
        if ((await this.refresh()) && !this.#has(id)) return res?.terminated === true ? 'stopped' : 'not-running';
        if (this.#closed) return 'not-running';
        if (Date.now() >= deadline) return 'unknown';
        await new Promise((resolve) => setTimeout(resolve, this.#timing.confirmEveryMs));
      }
    } catch (error) {
      this.#log.warn('Stopping a Codex background terminal failed', { processId: id, error: String(error) });
      return this.#closed ? 'not-running' : 'unknown';
    }
  }

  /** 进程没了：里面的都结束了。 */
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
    this.#turns.clear();
    this.#publish([]);
  }

  /** 问一次最新的清单，返回问没问到。正在问时排一次重问，一次只问一份。 */
  refresh(): Promise<boolean> {
    if (this.#closed || this.#unsupported) return Promise.resolve(false);
    this.#dirty = true;
    this.#reading ??= this.#read().finally(() => {
      this.#reading = null;
      if (this.#timer) clearTimeout(this.#timer);
      this.#timer = null;
      if (this.#closed || this.#unsupported || this.#items.length === 0) return;
      this.#timer = setTimeout(() => void this.refresh(), this.#timing.pollMs);
      this.#timer.unref();
    });
    return this.#reading;
  }

  async #read(): Promise<boolean> {
    try {
      while (this.#dirty) {
        this.#dirty = false;
        const rows = await this.#list();
        if (this.#closed) return false;
        if (!this.#dirty) this.#publish(rows.filter((row) => !this.#foreground(row)).map(toWork));
      }
      return true;
    } catch (error) {
      if (this.#closed) return false;
      this.#unsupported = isUnsupported(error);
      this.#log.debug('Listing Codex background terminals failed', { unsupported: this.#unsupported, error: String(error) });
      return false;
    }
  }

  async #list(timeoutMs = LIST_TIMEOUT_MS): Promise<CodexBackgroundTerminal[]> {
    const threadId = this.#threadId();
    const rows: CodexBackgroundTerminal[] = [];
    let cursor: string | null = null;
    do {
      const page: { data?: CodexBackgroundTerminal[]; nextCursor?: string | null } = await this.#request(
        'thread/backgroundTerminals/list',
        { threadId, ...(cursor ? { cursor } : {}) },
        timeoutMs,
      );
      rows.push(...(page.data ?? []));
      cursor = page.nextCursor ?? null;
    } while (cursor);
    return rows;
  }

  /** 正在跑的回合自己的命令：时间线上有它的步骤，不算后台的。 */
  #foreground(row: CodexBackgroundTerminal): boolean {
    return [...this.#turns.values()].some((turn) => !turn.settled && turn.items.has(row.itemId));
  }

  #has(id: string): boolean {
    return this.#items.some((item) => item.id === id);
  }

  #publish(items: AgentBackgroundWork[]): void {
    if (JSON.stringify(items) === JSON.stringify(this.#items)) return;
    this.#items = items;
    this.#report(items);
  }

  #turn(turnId: string): TurnCommands {
    let turn = this.#turns.get(turnId);
    if (!turn) {
      turn = { items: new Set(), terminated: new Set(), settled: false, interrupted: false };
      this.#turns.set(turnId, turn);
      if (this.#turns.size > TURN_LIMIT) this.#turns.delete(this.#turns.keys().next().value!);
    }
    return turn;
  }

  /** 不用 `thread/backgroundTerminals/clean`：它连更早的回合留下的也一起停掉。已经退出的回 `terminated: false`。 */
  async #endProcesses(turn: TurnCommands): Promise<void> {
    const threadId = this.#threadId();
    if (!threadId || this.#closed || this.#unsupported || turn.items.size === 0) return;
    try {
      const rows = await this.#list(TERMINATE_TIMEOUT_MS);
      const processes = rows.filter((row) => turn.items.has(row.itemId) && !turn.terminated.has(row.processId)).map((row) => row.processId);
      for (const id of processes) turn.terminated.add(id);
      await Promise.all(processes.map((processId) => this.#request('thread/backgroundTerminals/terminate', { threadId, processId }, TERMINATE_TIMEOUT_MS)));
    } catch (error) {
      this.#unsupported ||= isUnsupported(error);
      if (!this.#closed && !this.#unsupported) this.#log.warn('Ending the commands of an interrupted Codex turn failed', { error: String(error) });
    }
  }

  #track(work: Promise<void>): void {
    const cleanup: Promise<void> = Promise.all([this.#cleanup, work]).then(() => {
      if (this.#cleanup === cleanup) this.#cleanup = null;
    });
    this.#cleanup = cleanup;
  }
}

function toWork(row: CodexBackgroundTerminal): AgentBackgroundWork {
  const command = unwrapShell(row.command ?? '').trim().slice(0, COMMAND_LIMIT);
  return { id: row.processId, kind: 'shell', description: null, command: command || null, canStop: true };
}

/** 旧版本没有这个方法，或没打开实验接口（0.159.0 都回 `-32600`，靠原话区分）。 */
function isUnsupported(error: unknown): boolean {
  if (!(error instanceof CodexRpcError)) return false;
  return error.code === -32601 || (error.code === -32600 && /requires experimentalApi capability|unknown variant/.test(error.message));
}
