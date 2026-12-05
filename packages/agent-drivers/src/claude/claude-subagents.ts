import { getSubagentMessages, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { SubAgentPatch, SubAgentState } from '@baocut/protocol';
import type { AgentEvent, Logger } from '@baocut/harness';
import { ClaudeItemMapper } from './claude-items.ts';

/** 原生记录里的一条（SDK `SessionMessage` 用得到的部分）。 */
export interface SubagentTranscriptMessage {
  type: string;
  message: unknown;
}

/**
 * 读一个子智能体的原生记录：从第 `offset` 条起的 user / assistant 消息，按时间先后。默认用 SDK 的 `getSubagentMessages`
 * （读 `<项目目录>/<会话>/subagents/agent-<id>.jsonl`）；测试注入假的。
 */
export type SubagentTranscriptReader = (
  sessionId: string,
  agentId: string,
  offset: number,
) => Promise<readonly SubagentTranscriptMessage[]>;

/**
 * SDK 按 Runtime 这个进程的 `CLAUDE_CONFIG_DIR`（缺省 `~/.claude`）找记录；用户只在登录 shell 里设了别的目录时找不到，
 * 后台子智能体就只有状态、没有步骤（未验证）。
 */
export function sdkSubagentTranscripts(cwd: string): SubagentTranscriptReader {
  return (sessionId, agentId, offset) => getSubagentMessages(sessionId, agentId, { dir: cwd, offset });
}

interface Sub {
  turnId: string;
  toolUseId: string;
  /** 原生的 task_id，也就是子智能体的 agentId（读记录用）。`task_started` 之前没有。 */
  taskId: string | null;
  background: boolean;
  /** 已经报过结束。 */
  done: boolean;
  /** 原生记录读到第几条。 */
  offset: number;
  /** 后台子智能体的记录经它映射（父级那一步早已结束，见 `ClaudeItemMapper.adopt`）。 */
  mapper: ClaudeItemMapper | null;
  reading: Promise<void> | null;
  /** 读的时候又有了进展：读完再读一次。 */
  again: boolean;
  /** 记录里它最后说的话：后台子智能体的结论。 */
  last: { messageId: string; text: string } | null;
  error: string | null;
}

/** `task_started` 先于那一步的条目到达时先记下，条目开始后再补。 */
interface Early {
  taskId: string;
  background: boolean;
  prompt: string | null;
}

type TaskMessage = Extract<SDKMessage, { type: 'system'; subtype: 'task_started' | 'task_updated' | 'task_progress' | 'task_notification' }>;

/**
 * Claude 会话里的子智能体（架构设计 §3.1「子智能体」）：主智能体每个 Task / Agent 调用一个，跨回合活着，进展补到那一步的 `info` 上。
 *
 * - 前台的：子智能体的帧（`parent_tool_use_id`，会话开着 `forwardSubagentText`）由回合的 `ClaudeItemMapper` 映射，这里只补进展。
 * - 后台的（`run_in_background`）：那一步一交出去就返回，CLI 不再转发它的帧。`task_progress` 一到就从原生记录里接着读，经一个认下了根的
 *   `ClaudeItemMapper` 映射成同一回合里的子步骤与它说的话；`task_notification` 到了读完最后一段，它最后说的话就是结论。
 *   这些事件多半在回合结束之后才到，Harness 按父级那一步记到原来的任务上。
 *
 * 结束只认 `task_notification`（带用量；后台的要先把记录读完）与前台那一步的结果，`task_updated` 只补后台与错误原因。
 */
export class ClaudeSubagents {
  readonly #emit: (event: AgentEvent) => void;
  readonly #read: SubagentTranscriptReader;
  readonly #sessionId: () => string | null;
  readonly #log: Logger;
  readonly #cwd: string | null;
  readonly #now: () => number;
  readonly #subs = new Map<string, Sub>();
  readonly #tasks = new Map<string, Sub>();
  readonly #early = new Map<string, Early>();

  constructor(options: {
    emit: (event: AgentEvent) => void;
    read: SubagentTranscriptReader;
    sessionId: () => string | null;
    log: Logger;
    cwd: string | null;
    now?: () => number;
  }) {
    this.#emit = options.emit;
    this.#read = options.read;
    this.#sessionId = options.sessionId;
    this.#log = options.log;
    this.#cwd = options.cwd;
    this.#now = options.now ?? Date.now;
  }

  /** 回合里映射出来、已经发出去的事件：记下主智能体新交出的子智能体，前台跑完的不再跟。 */
  observe(turnId: string, events: readonly AgentEvent[]): void {
    for (const event of events) {
      if (event.type !== 'item.started' && event.type !== 'item.completed') continue;
      const item = event.item;
      if (item.kind !== 'tool-call' || item.parentId || item.info?.type !== 'subAgent') continue;
      let sub = this.#subs.get(item.id);
      if (!sub) {
        sub = {
          turnId,
          toolUseId: item.id,
          taskId: null,
          background: item.info.background === true,
          done: false,
          offset: 0,
          mapper: null,
          reading: null,
          again: false,
          last: null,
          error: null,
        };
        this.#subs.set(item.id, sub);
        const early = this.#early.get(item.id);
        if (early) {
          this.#early.delete(item.id);
          this.#started(sub, early);
        }
      }
      if (event.type !== 'item.completed') continue;
      if (item.info.background) sub.background = true;
      if (item.info.state && item.info.state !== 'running') sub.done = true;
      else if (sub.background) this.#schedule(sub);
    }
  }

  /** `task_*` 系统消息。不是子智能体的（后台命令、工作流）与不认识的不管。 */
  system(message: TaskMessage): void {
    switch (message.subtype) {
      case 'task_started': {
        if (message.task_type && message.task_type !== 'local_agent') return;
        if (!message.tool_use_id) return;
        const early = { taskId: message.task_id, background: message.is_backgrounded === true, prompt: message.prompt ?? null };
        const sub = this.#subs.get(message.tool_use_id);
        // 子智能体再派的（它的 tool_use_id 不是主智能体的一步）只是它的一步，不另跟。
        if (sub) this.#started(sub, early);
        else this.#early.set(message.tool_use_id, early);
        return;
      }
      case 'task_updated': {
        const sub = this.#tasks.get(message.task_id);
        if (!sub || sub.done) return;
        const patch: SubAgentPatch = {};
        if (message.patch.error) sub.error = message.patch.error;
        if (message.patch.is_backgrounded && !sub.background) {
          sub.background = true;
          patch.background = true;
        }
        if (Object.keys(patch).length) this.#patch(sub, patch);
        if (sub.background) this.#schedule(sub);
        return;
      }
      case 'task_progress': {
        const sub = this.#tasks.get(message.task_id);
        if (!sub || sub.done) return;
        this.#patch(sub, usagePatch(message.usage));
        if (sub.background) this.#schedule(sub);
        return;
      }
      case 'task_notification': {
        const sub = this.#tasks.get(message.task_id) ?? (message.tool_use_id ? this.#subs.get(message.tool_use_id) : undefined);
        if (!sub || sub.done) return;
        sub.done = true;
        const state: SubAgentState = message.status === 'completed' ? 'completed' : message.status === 'failed' ? 'failed' : 'stopped';
        void this.#finish(sub, state, message.usage ? usagePatch(message.usage) : {}, message.summary);
        return;
      }
    }
  }

  /** 原生进程没了（重启、恢复失败换新会话）：还在跑的都停了，之后不再读。 */
  reset(): void {
    for (const sub of this.#subs.values()) {
      if (sub.done) continue;
      sub.done = true;
      this.#interruptOpen(sub);
      this.#patch(sub, { state: 'stopped', endedAt: this.#iso() });
    }
    this.#subs.clear();
    this.#tasks.clear();
    this.#early.clear();
  }

  #started(sub: Sub, early: Early): void {
    sub.taskId = early.taskId;
    this.#tasks.set(early.taskId, sub);
    if (early.background) sub.background = true;
    this.#patch(sub, {
      state: 'running',
      ...(early.background ? { background: true } : {}),
      ...(early.prompt ? { prompt: early.prompt } : {}),
    });
    if (sub.background) this.#schedule(sub);
  }

  async #finish(sub: Sub, state: SubAgentState, usage: SubAgentPatch, summary: string): Promise<void> {
    if (sub.background) {
      // 先把记录读完：结论是它最后说的话。
      await sub.reading;
      await this.#readTranscript(sub);
    }
    if (this.#subs.get(sub.toolUseId) !== sub) return;
    this.#interruptOpen(sub);
    const result = sub.background && state === 'completed' ? sub.last?.text : undefined;
    const error = state === 'failed' ? (sub.error ?? (summary.trim() || undefined)) : undefined;
    this.#patch(sub, { state, endedAt: this.#iso(), ...usage, ...(result ? { result } : {}), ...(error ? { error } : {}) });
  }

  /** 后台子智能体结束了，记录里还没拿到结果的步骤记为 interrupted。 */
  #interruptOpen(sub: Sub): void {
    for (const item of sub.mapper?.openTools() ?? []) {
      this.#emit({ type: 'item.completed', turnId: sub.turnId, item: { ...item, status: 'interrupted' } });
    }
  }

  #schedule(sub: Sub): void {
    if (sub.done && !sub.reading) return;
    if (sub.reading) {
      sub.again = true;
      return;
    }
    sub.reading = this.#readTranscript(sub).finally(() => {
      sub.reading = null;
      if (sub.again && !sub.done) {
        sub.again = false;
        this.#schedule(sub);
      }
    });
  }

  async #readTranscript(sub: Sub): Promise<void> {
    const sessionId = this.#sessionId();
    if (!sessionId || !sub.taskId) return;
    let messages: readonly SubagentTranscriptMessage[];
    try {
      messages = await this.#read(sessionId, sub.taskId, sub.offset);
    } catch (error) {
      this.#log.debug('Reading a Claude subagent transcript failed', { error: error instanceof Error ? error.message : String(error) });
      return;
    }
    // 读的时候进程没了（reset）：不再往时间线上写。
    if (this.#subs.get(sub.toolUseId) !== sub) return;
    sub.offset += messages.length;
    if (!sub.mapper) {
      sub.mapper = new ClaudeItemMapper(sub.turnId, this.#now, this.#cwd);
      sub.mapper.adopt(sub.toolUseId);
    }
    for (const entry of messages) {
      if (entry.type !== 'assistant' && entry.type !== 'user') continue;
      if (entry.type === 'assistant') this.#remember(sub, entry.message);
      const frame = { type: entry.type, message: entry.message, parent_tool_use_id: sub.toolUseId } as unknown as SDKMessage;
      for (const event of sub.mapper.map(frame)) this.#emit(event);
    }
  }

  /** 记下它最后说的话：同一条原生消息拆成几行时接起来，换了一条就重来。 */
  #remember(sub: Sub, message: unknown): void {
    const m = message as { id?: unknown; content?: unknown } | null;
    if (!m || !Array.isArray(m.content)) return;
    const text = (m.content as Array<{ type?: unknown; text?: unknown }>)
      .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .join('')
      .trim();
    if (!text) return;
    const messageId = typeof m.id === 'string' ? m.id : '';
    sub.last = sub.last && sub.last.messageId === messageId ? { messageId, text: `${sub.last.text}\n\n${text}` } : { messageId, text };
  }

  #patch(sub: Sub, patch: SubAgentPatch): void {
    if (!Object.keys(patch).length) return;
    this.#emit({ type: 'subagent.updated', turnId: sub.turnId, itemId: sub.toolUseId, patch });
  }

  #iso(): string {
    return new Date(this.#now()).toISOString();
  }
}

function usagePatch(usage: { total_tokens: number; tool_uses: number }): SubAgentPatch {
  const patch: SubAgentPatch = {};
  if (Number.isInteger(usage.total_tokens) && usage.total_tokens > 0) patch.tokens = usage.total_tokens;
  if (Number.isInteger(usage.tool_uses) && usage.tool_uses >= 0) patch.toolUses = usage.tool_uses;
  return patch;
}
