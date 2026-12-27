import { getSubagentMessages, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { SubAgentPatch, SubAgentState } from '@baocut/protocol';
import type { AgentEvent, Logger } from '@baocut/harness';
import { ClaudeItemMapper, handbackOf } from './claude-items.ts';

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
  /** 这一次运行的 run_id：续跑的子智能体 task_id 不变、换一个新的。CLI 不给时为 null。 */
  runId: string | null;
  background: boolean;
  /** 已经报过结束。 */
  done: boolean;
  /** 原生记录读到第几条。 */
  offset: number;
  /**
   * 记录里前面还有这一步不该画的运行（SendMessage 续跑出来的那一步）：从交给它这一次的话起读。还没在记录里找到时是这句话，
   * 找到之后为 null。
   */
  seek: string | null;
  /** 后台子智能体的记录经它映射（父级那一步早已结束，见 `ClaudeItemMapper.adopt`）。 */
  mapper: ClaudeItemMapper | null;
  reading: Promise<void> | null;
  /** 读的时候又有了进展：读完再读一次。 */
  again: boolean;
  /** 记录里它最后说的话：后台子智能体的结论。 */
  last: { messageId: string; text: string } | null;
  /** 最后读到的一条是它收尾的回复（见 `closingReply`）。 */
  ended: boolean;
  /** 它最近一次交回结论（`SubagentHandback`）的调用 id。 */
  handback: string | null;
  error: string | null;
}

/** `task_started` 报的一次运行。先于那一步的条目到达时先记下，条目开始后再补。 */
interface Run {
  taskId: string;
  runId: string | null;
  background: boolean;
  prompt: string | null;
  description: string | null;
  agentType: string | null;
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
 *
 * 续跑（issue 166）：停下的子智能体可以再跑一次，task_id 不变，`run_id` 换新的，总在后台，记录接着写在同一个文件里
 * （CLI 2.1.337 实测）。
 * - 主智能体用 SendMessage 续跑它：`task_started` 与之后的 `task_*` 带这次 SendMessage 的 tool_use_id。这一步就记成一个后台子智能体，
 *   只画这一次运行：从记录里交给它这一次的话起读。原来那一步不动。
 * - 发给还在跑的子智能体的话没赶上（它先跑完了）：CLI 带着这句话让它接着跑，tool_use_id 还是原来那一步。那一步重新在跑，记录接着往下读。
 * 别的运行的消息（`run_id` 对不上）不算。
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
  readonly #early = new Map<string, Run>();
  /** 主智能体的 SendMessage 调用 → 它所在的回合：续跑的 `task_started` 带它的 tool_use_id。 */
  readonly #sends = new Map<string, string>();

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

  /**
   * 回合里映射出来、已经发出去的事件：记下主智能体新交出的子智能体，前台跑完的不再跟。`message` 是映射它们的那一帧：
   * 记下主智能体的 SendMessage 调用（续跑时认得出那一步）。
   */
  observe(turnId: string, events: readonly AgentEvent[], message?: SDKMessage): void {
    if (message?.type === 'assistant' && !message.parent_tool_use_id) {
      for (const block of message.message.content as unknown as Array<{ type?: unknown; id?: unknown; name?: unknown }>) {
        if (block.type === 'tool_use' && block.name === 'SendMessage' && typeof block.id === 'string') this.#sends.set(block.id, turnId);
      }
    }
    for (const event of events) {
      if (event.type !== 'item.started' && event.type !== 'item.completed') continue;
      const item = event.item;
      if (item.kind !== 'tool-call' || item.parentId) continue;
      if (item.info?.type !== 'subAgent') {
        // SendMessage 续跑出来的那一步拿到结果：交给它这一次的话多半已经写进记录了，读一次。
        const resumed = event.type === 'item.completed' ? this.#subs.get(item.id) : undefined;
        if (resumed?.background && !resumed.done) this.#schedule(resumed);
        continue;
      }
      let sub = this.#subs.get(item.id);
      if (!sub) {
        sub = this.#add(turnId, item.id, item.info.background === true);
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
        const run: Run = {
          taskId: message.task_id,
          runId: message.run_id ?? null,
          background: message.is_backgrounded === true,
          prompt: message.prompt ?? null,
          description: message.description || null,
          agentType: message.subagent_type ?? null,
        };
        const sub = this.#subs.get(message.tool_use_id);
        if (sub) {
          // 已经结束的那一次运行又报一遍开始：不算。
          if (!(sub.done && run.runId && run.runId === sub.runId)) this.#started(sub, run);
          return;
        }
        // SendMessage 续跑了一个停下的子智能体：这一步就是它的这一次运行。
        const turnId = this.#sends.get(message.tool_use_id);
        if (turnId !== undefined) {
          this.#sends.delete(message.tool_use_id);
          this.#started(this.#add(turnId, message.tool_use_id, true), run, true);
          return;
        }
        // 子智能体再派的（它的 tool_use_id 不是主智能体的一步）只是它的一步，不另跟。
        this.#early.set(message.tool_use_id, run);
        return;
      }
      case 'task_updated': {
        const sub = this.#find(message);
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
        const sub = this.#find(message);
        if (!sub || sub.done) return;
        this.#patch(sub, usagePatch(message.usage));
        if (sub.background) this.#schedule(sub);
        return;
      }
      case 'task_notification': {
        const sub = this.#find(message);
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
    this.#sends.clear();
  }

  #add(turnId: string, toolUseId: string, background: boolean): Sub {
    const sub: Sub = {
      turnId,
      toolUseId,
      taskId: null,
      runId: null,
      background,
      done: false,
      offset: 0,
      seek: null,
      mapper: null,
      reading: null,
      again: false,
      last: null,
      ended: false,
      handback: null,
      error: null,
    };
    this.#subs.set(toolUseId, sub);
    return sub;
  }

  /** `task_*` 消息说的是哪一步的哪一次运行：先按 tool_use_id，再按 task_id；别的运行的不算。 */
  #find(message: { task_id: string; tool_use_id?: string; run_id?: string }): Sub | undefined {
    const sub = (message.tool_use_id ? this.#subs.get(message.tool_use_id) : undefined) ?? this.#tasks.get(message.task_id);
    if (!sub || (message.run_id && sub.runId && message.run_id !== sub.runId)) return undefined;
    return sub;
  }

  /**
   * 一次运行开始。`resumed`：SendMessage 续跑出来的那一步，带上原来那个子智能体的说明与类型，交给它的话是这一次的。
   * 已经结束的那一步又起一次运行（交给它的话没赶上，CLI 让它接着跑）：重新在跑，交给它的话还是原来那件事。
   */
  #started(sub: Sub, run: Run, resumed = false): void {
    const rerun = sub.done;
    sub.taskId = run.taskId;
    sub.runId = run.runId;
    sub.ended = false;
    this.#tasks.set(run.taskId, sub);
    if (run.background) sub.background = true;
    if (rerun) {
      sub.done = false;
      sub.error = null;
    }
    // 记录里前面是之前的运行：续跑出来的新一步，或这一步前台跑过、记录没读过（它的步骤随回合转发过了）。
    if (resumed || (rerun && !sub.mapper)) sub.seek = run.prompt ?? '';
    const patch: SubAgentPatch = { state: 'running' };
    if (sub.background) patch.background = true;
    if (resumed || rerun) patch.startedAt = this.#iso();
    if (resumed && run.description) patch.description = run.description;
    if (resumed && run.agentType) patch.agentType = run.agentType;
    if (run.prompt && !rerun) patch.prompt = run.prompt;
    this.#patch(sub, patch);
    if (sub.background) this.#schedule(sub);
  }

  async #finish(sub: Sub, state: SubAgentState, usage: SubAgentPatch, summary: string): Promise<void> {
    const runId = sub.runId;
    // 进程没了（reset），或这一步又起了一次运行：这一次的结束不再报。
    const stale = () => this.#subs.get(sub.toolUseId) !== sub || !sub.done || sub.runId !== runId;
    if (sub.background) {
      // 先把记录读完：结论是它最后说的话。等手上那一份读完再读，一次只读一份（读的时候又起了一次运行也不会两份一起读）。
      // CLI 写记录有延迟（2.1.337 实测：结束通知到了，最后一条回复约半秒后才落盘）：做完了、读到的最后一条还不是它收尾的回复时，
      // 隔一会儿再读，最多等 FLUSH_TRIES 次。
      for (let attempt = 0; ; attempt += 1) {
        const last = state !== 'completed' || attempt >= FLUSH_TRIES;
        while (sub.reading) await sub.reading;
        if (stale()) return;
        await this.#run(sub, last);
        if (last || sub.ended) break;
        await new Promise((resolve) => setTimeout(resolve, FLUSH_WAIT_MS));
      }
    }
    if (stale()) return;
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
    void this.#run(sub, false);
  }

  /** 读一份记录，记作手上在读的；读完之后又有进展（`again`）、它还在跑，就接着再读。 */
  #run(sub: Sub, final: boolean): Promise<void> {
    const reading: Promise<void> = this.#readTranscript(sub, final).finally(() => {
      if (sub.reading !== reading) return;
      sub.reading = null;
      if (sub.again && !sub.done) {
        sub.again = false;
        this.#schedule(sub);
      }
    });
    sub.reading = reading;
    return reading;
  }

  /** `final`：这一次运行已经结束，最后读一次。 */
  async #readTranscript(sub: Sub, final = false): Promise<void> {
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
    let start = 0;
    if (sub.seek !== null) {
      const at = runStart(messages, sub.seek);
      // 交给它这一次的话还没写进记录：下次再找。结束了还找不到就不画步骤，不把之前几次运行的记到这一步上。
      if (at < 0 && !final) return;
      if (at < 0) this.#log.debug('Claude subagent run not found in its transcript', { agentId: sub.taskId });
      start = at < 0 ? messages.length : at;
      sub.seek = null;
    }
    sub.offset += messages.length;
    if (!sub.mapper) {
      sub.mapper = new ClaudeItemMapper(sub.turnId, this.#now, this.#cwd);
      sub.mapper.adopt(sub.toolUseId);
    }
    const fresh = messages.slice(start);
    for (const entry of fresh) if (entry.type === 'assistant') sub.handback = handbackIn(entry)?.id ?? sub.handback;
    const tail = fresh.findLast((entry) => entry.type === 'assistant' || entry.type === 'user');
    if (tail) sub.ended = closingReply(tail) || handbackIn(tail) !== null || handbackAccepted(tail, sub.handback);
    for (const entry of fresh) {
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
    const report = handbackIn({ type: 'assistant', message })?.text;
    if (report) {
      // 交回的结论就是全文，不接在它之前说的话后面。
      sub.last = { messageId: '', text: report };
      return;
    }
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

/** 结束通知之后等记录落盘：每次隔多久再读、最多再读几次（约两秒）。 */
const FLUSH_WAIT_MS = 100;
const FLUSH_TRIES = 20;

/**
 * 它收尾的回复：带文字、不调工具的一条。原生记录里一条 API 消息按内容块拆成几行，每行都带这条消息最终的 `stop_reason`，
 * 中途说的话是 `tool_use`，收尾的是 `end_turn`；没有这个字段时只看内容。
 */
function closingReply(entry: SubagentTranscriptMessage): boolean {
  if (entry.type !== 'assistant') return false;
  const m = entry.message as { content?: unknown; stop_reason?: unknown } | null;
  if (!m || !Array.isArray(m.content) || m.stop_reason === 'tool_use') return false;
  const blocks = m.content as Array<{ type?: unknown; text?: unknown }>;
  return blocks.some((b) => b.type === 'text' && typeof b.text === 'string' && b.text.trim() !== '') && !blocks.some((b) => b.type === 'tool_use');
}

/** 这一条里交回结论的调用（自动模式的子智能体用它收尾，之后不再另说一段话）。 */
function handbackIn(entry: SubagentTranscriptMessage): { id: string; text: string } | null {
  const content = entry.type === 'assistant' ? (entry.message as { content?: unknown } | null)?.content : null;
  if (!Array.isArray(content)) return null;
  for (const block of content as Array<{ type?: unknown }>) {
    const handback = handbackOf(block);
    if (handback) return handback;
  }
  return null;
}

/** 这一条是那次交回的结果，而且交到了。没交到（报错）时它还会接着说。 */
function handbackAccepted(entry: SubagentTranscriptMessage, id: string | null): boolean {
  const content = id && entry.type === 'user' ? (entry.message as { content?: unknown } | null)?.content : null;
  if (!Array.isArray(content)) return false;
  return (content as Array<{ type?: unknown; tool_use_id?: unknown; is_error?: unknown }>).some(
    (block) => block.type === 'tool_result' && block.tool_use_id === id && block.is_error !== true,
  );
}

/**
 * 记录里这一次运行从哪一条起：最后一条含着交给它的话的用户消息（CLI 可能在外面包一层说明，例如「The coordinator sent a message …」）。
 * 比较时空白压成一个、只取前 200 字；`prompt` 为空时是最后一条带文字的用户消息。找不到时为 -1。
 */
function runStart(messages: readonly SubagentTranscriptMessage[], prompt: string): number {
  const want = squash(prompt).slice(0, 200);
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const entry = messages[i]!;
    if (entry.type !== 'user') continue;
    const text = squash(userText(entry.message));
    if (text && text.includes(want)) return i;
  }
  return -1;
}

/** 用户消息里的文字（不算工具结果）。 */
function userText(message: unknown): string {
  const content = (message as { content?: unknown } | null)?.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Array<{ type?: unknown; text?: unknown }>)
    .map((block) => (block?.type === 'text' && typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

function usagePatch(usage: { total_tokens: number; tool_uses: number }): SubAgentPatch {
  const patch: SubAgentPatch = {};
  if (Number.isInteger(usage.total_tokens) && usage.total_tokens > 0) patch.tokens = usage.total_tokens;
  if (Number.isInteger(usage.tool_uses) && usage.tool_uses >= 0) patch.toolUses = usage.tool_uses;
  return patch;
}
