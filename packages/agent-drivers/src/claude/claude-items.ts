import { browserToolCallInfo, type SubAgentInfo, type ToolCallInfo, type ToolCallKind, type ToolCallStatus } from '@baocut/protocol';
import type { AgentEvent, AgentItem } from '@baocut/harness';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { DriversCommon } from '@baocut/protocol/messages/agent-drivers';
import { diffBodyLines, diffPath } from '../unified-diff.ts';

/**
 * Claude Agent SDK 的消息 → 驱动无关的 AgentItem / AgentEvent（架构设计 §3.1）。
 *
 * 打开 `includePartialMessages` 后，一段回复先以 `stream_event`（Messages API 的流式事件）逐字到达，
 * 每个内容块结束后 CLI 再发一条 `assistant` 消息带上这个块的全文（一条 API 消息拆成几条，`message.id` 相同）。
 * 投影器按 `${turnId}/${itemId}` 合并条目，所以流式 delta 与随后的完成事件必须用同一个 itemId：
 * 在 `content_block_start` 时按块的种类排队一个 id，`assistant` 消息里同种类的块按先后顺序认领。
 * 工具调用直接用 `tool_use` 的 id；它的结果在随后一条 `user` 消息的 `tool_result` 块里，不是用户发言。
 *
 * 子智能体（`parent_tool_use_id` 不为空）的帧取工具调用与它说的话（会话开着 `forwardSubagentText`）：带 `parentId` 挂在父级那一个还没结束的
 * 工具调用（Task / Agent）下，子智能体再派的子智能体也挂在最外层这一个上（只有一层）；它的思考与流式增量不进时间线。父级先结束时，还没拿到
 * 结果的子步骤记为 interrupted；交到后台的（结果是 `async_launched`）不算结束，它之后的进展由 claude-subagents.ts 从原生记录里读。
 * 后台子智能体的记录也经这里映射：那时父级的那一步早已结束，由 `adopt` 认作还开着的根。
 *
 * 改文件的工具（Edit / Write / MultiEdit）成功时，`output` 是 unified diff：它们的 tool_result 只是一句确认。
 * SDK 的结构化结果带补丁时按它拼（`structuredPatchLines`，真实行号与上下文），没有时从工具输入合成（`fileChangeDiff`）。
 * 失败、拒绝与中断时仍是 tool_result 的原文。
 *
 * 读、搜、取网页与子智能体的调用带结构化事实（`info`）：开始时从工具输入取，完成时再从结构化结果补上命中数与 HTTP 状态
 * （`resultInfo`；结果的形状取自 paseo，没有用真实会话核对过）。
 *
 * 自动模式的子智能体用 `SubagentHandback` 工具交回结论（Claude Code 2.1.271 起）：那就是它最后说的话，按一段回复画，不当成一次
 * 工具调用（`handbackOf`）。移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra；paseo 05637a7f0、bcb2aba55），
 * modified：改成 BaoCut 的 AgentItem。
 */

type Block = { type: string; [key: string]: unknown };

/** 子智能体交回结论的那次 `SubagentHandback` 调用：它的 id 与结论。它的结果只是一句「已交给协调者」，不画。 */
export function handbackOf(block: { type?: unknown; [key: string]: unknown }): { id: string; text: string } | null {
  if (block.type !== 'tool_use' || block.name !== 'SubagentHandback') return null;
  const message = (block.input as { message?: unknown } | null | undefined)?.message;
  return { id: String(block.id ?? ''), text: typeof message === 'string' ? message.trim() : '' };
}
type PartialEvent = Extract<SDKMessage, { type: 'stream_event' }>['event'];

interface OpenTool {
  item: Extract<AgentItem, { kind: 'tool-call' }>;
  name: string;
  input: Record<string, unknown>;
  startedAt: number;
}

/** 一个回合内的映射状态。每个回合新建一个。 */
export class ClaudeItemMapper {
  readonly #turnId: string;
  readonly #now: () => number;
  /** 会话的工作目录：diff 文件头里的路径相对它。 */
  readonly #cwd: string | null;
  /** 当前流式消息的 id（`message_start` 给出）。 */
  #messageId: string | null = null;
  /** 流式开过、还没被 `assistant` 消息认领的条目 id：messageId → 种类 → id 队列。 */
  readonly #streamed = new Map<string, { text: string[]; thinking: string[] }>();
  /** 流式块的 index → 条目 id，供 delta 查找。 */
  readonly #blockIds = new Map<number, { id: string; channel: 'text' | 'reasoning' }>();
  readonly #tools = new Map<string, OpenTool>();
  /** `adopt` 认下的根：父级的那一步已经在别处结束，子智能体的帧照样挂在它下面。 */
  readonly #roots = new Set<string>();
  /** 子智能体的话按原生消息编号：messageId → 这条消息里已经出过几段文字（一条消息拆成几帧到达）。 */
  readonly #childTexts = new Map<string, number>();
  /** 用户拒绝过的 tool_use id：它的 tool_result 记为 declined，不是 failed。 */
  readonly #declined = new Set<string>();
  /** 回合在中断中：之后出错的工具结果记为 interrupted。 */
  #interrupting = false;
  #seq = 0;

  constructor(turnId: string, now: () => number = Date.now, cwd: string | null = null) {
    this.#turnId = turnId;
    this.#now = now;
    this.#cwd = cwd;
  }

  declined(toolUseId: string): void {
    this.#declined.add(toolUseId);
  }

  interrupting(): void {
    this.#interrupting = true;
  }

  /** 认下一个子智能体的根：之后 `parent_tool_use_id` 是它的帧都挂在它下面（后台子智能体的记录，见 claude-subagents.ts）。 */
  adopt(toolUseId: string): void {
    this.#roots.add(toolUseId);
  }

  /** 还没拿到结果的工具调用。 */
  openTools(): Array<Extract<AgentItem, { kind: 'tool-call' }>> {
    return [...this.#tools.values()].map((t) => t.item);
  }

  map(message: SDKMessage): AgentEvent[] {
    switch (message.type) {
      case 'stream_event':
        return message.parent_tool_use_id ? [] : this.#onStream(message.event);
      case 'assistant': {
        // 出错的回合里那条「API Error …」是 CLI 合成的，错误原文随 turn.completed 带出，这里不重复成一条回复。
        if (message.error) return [];
        const content = message.message.content as unknown as Block[];
        if (!message.parent_tool_use_id) return this.#onAssistant(message.message.id, content);
        const parent = this.#rootParent(message.parent_tool_use_id);
        return parent ? this.#onChildAssistant(parent, message.message.id, content) : [];
      }
      case 'user':
        // 子智能体的帧里只有它自己工具的结果；不认识的 tool_use_id 照常跳过。
        return this.#onUser(message.message.content as unknown, message.tool_use_result);
      default:
        return [];
    }
  }

  #onStream(event: PartialEvent): AgentEvent[] {
    const e = event as unknown as { type: string; index?: number; message?: { id?: string }; content_block?: Block; delta?: Block };
    switch (e.type) {
      case 'message_start':
        this.#messageId = e.message?.id ?? null;
        this.#blockIds.clear();
        return [];
      case 'content_block_start': {
        const type = e.content_block?.type;
        if ((type !== 'text' && type !== 'thinking') || e.index === undefined) return [];
        const id = this.#nextId();
        this.#queue(this.#messageId ?? '', type).push(id);
        this.#blockIds.set(e.index, { id, channel: type === 'text' ? 'text' : 'reasoning' });
        return [];
      }
      case 'content_block_delta': {
        const block = e.index === undefined ? undefined : this.#blockIds.get(e.index);
        if (!block || !e.delta) return [];
        const delta = e.delta.type === 'text_delta' ? e.delta.text : e.delta.type === 'thinking_delta' ? e.delta.thinking : null;
        if (typeof delta !== 'string' || delta === '') return [];
        return [{ type: 'item.delta', turnId: this.#turnId, itemId: block.id, channel: block.channel, delta }];
      }
      default:
        return [];
    }
  }

  #onAssistant(messageId: string, content: Block[]): AgentEvent[] {
    const events: AgentEvent[] = [];
    for (const block of content) {
      switch (block.type) {
        case 'text': {
          const id = this.#claim(messageId, 'text');
          const text = String(block.text ?? '');
          if (id.streamed || text) events.push(this.#completed({ kind: 'agent-message', id: id.id, text }));
          break;
        }
        case 'thinking': {
          // 思考内容可能被省略（只有签名）：流式没出过字、全文也为空时不留一条空的「思考」。
          const id = this.#claim(messageId, 'thinking');
          const text = String(block.thinking ?? '');
          if (id.streamed || text) events.push(this.#completed({ kind: 'reasoning', id: id.id, text }));
          break;
        }
        case 'tool_use':
          events.push(this.#startTool(block, null));
          break;
        default:
          // redacted_thinking、服务端工具块等不进时间线。
          break;
      }
    }
    return events;
  }

  /**
   * 子智能体的一条消息：工具调用与说的话，挂在 `parent` 下；思考不取。话的 id 由原生消息 id 与它在消息里的序号拼成，
   * 同一段话从转发的帧与原生记录各到一次时（前台转到后台）落在同一个条目上。
   */
  #onChildAssistant(parent: string, messageId: string, content: Block[]): AgentEvent[] {
    const events: AgentEvent[] = [];
    for (const block of content) {
      const handback = handbackOf(block);
      if (block.type === 'tool_use' && !handback) {
        if (!this.#tools.has(String(block.id))) events.push(this.#startTool(block, parent));
      } else if (block.type === 'text' || handback) {
        const text = handback?.text ?? String(block.text ?? '').trim();
        if (!text) continue;
        const n = this.#childTexts.get(messageId) ?? 0;
        this.#childTexts.set(messageId, n + 1);
        events.push(this.#completed({ kind: 'agent-message', id: `${messageId}/text-${n}`, text, parentId: parent }));
      }
    }
    return events;
  }

  #startTool(block: Block, parentId: string | null): AgentEvent {
    const id = String(block.id ?? this.#nextId());
    const name = String(block.name ?? '');
    const input = (block.input ?? {}) as Record<string, unknown>;
    const base = toolCallItem(id, name, input);
    // 交给子智能体的那一步：从这时起它就在跑（主智能体这边的；子智能体再派的只是它的一步，不另记）。
    const info = base.info?.type === 'subAgent' && !parentId ? { ...base.info, state: 'running' as const, startedAt: iso(this.#now()) } : base.info;
    const item = { ...base, ...(info ? { info } : {}), ...(parentId ? { parentId } : {}) };
    this.#tools.set(id, { item, name, input, startedAt: this.#now() });
    return { type: 'item.started', turnId: this.#turnId, item };
  }

  /** 子步骤挂在哪个工具调用下：父级本身是子步骤时换成它的父级。父级已经结束或不认识时没有。 */
  #rootParent(parentToolUseId: string): string | null {
    if (this.#roots.has(parentToolUseId)) return parentToolUseId;
    const parent = this.#tools.get(parentToolUseId);
    if (!parent) return null;
    return parent.item.parentId ?? parentToolUseId;
  }

  /** `toolUseResult`：SDK 附在这条消息上的结构化工具输出（只在一条消息只答一个工具时用得上）。 */
  #onUser(content: unknown, toolUseResult: unknown): AgentEvent[] {
    if (!Array.isArray(content)) return [];
    const events: AgentEvent[] = [];
    const results = (content as Block[]).filter((block) => block.type === 'tool_result');
    for (const block of results) {
      const toolUseId = String(block.tool_use_id ?? '');
      const open = this.#tools.get(toolUseId);
      if (!open) continue;
      this.#tools.delete(toolUseId);
      const output = toolResultText(block.content);
      const isError = block.is_error === true;
      const status: ToolCallStatus = this.#declined.has(toolUseId)
        ? 'declined'
        : isError
          ? this.#interrupting
            ? 'interrupted'
            : 'failed'
          : 'completed';
      const structured = results.length === 1 ? toolUseResult : undefined;
      const diff = status === 'completed' && open.item.tool === 'file-change' ? this.#fileChangeDiff(open, output, structured) : null;
      const sub = open.item.info?.type === 'subAgent' && !open.item.parentId;
      const info = sub
        ? subAgentResultInfo(open.item.info as SubAgentInfo, status, structured, output, iso(this.#now()))
        : status === 'completed'
          ? resultInfo(open.item.info, structured, open, output)
          : open.item.info;
      // 交到后台的那一步立即返回一段给模型看的内部说明（带原生的 agentId，说明里要求不要给用户看）：不当输出，结论随后另报。
      const detached = sub && info?.type === 'subAgent' && info.background === true && info.state === 'running';
      events.push(
        this.#completed({
          ...open.item,
          ...(info ? { info } : {}),
          output: detached ? null : diff ?? (output || null),
          status,
          exitCode: open.item.tool === 'command' && (status === 'completed' || status === 'failed') ? bashExitCode(isError, output) : null,
          durationMs: Math.max(0, this.#now() - open.startedAt),
        }),
      );
      for (const [childId, child] of this.#tools) {
        if (detached || child.item.parentId !== toolUseId) continue;
        this.#tools.delete(childId);
        events.push(this.#completed({ ...child.item, status: 'interrupted', durationMs: Math.max(0, this.#now() - child.startedAt) }));
      }
    }
    return events;
  }

  #fileChangeDiff(open: OpenTool, resultText: string, toolUseResult: unknown): string | null {
    const file = str(open.input.file_path);
    if (!file) return null;
    const shown = diffPath(file, this.#cwd);
    const created = open.name === 'Write' && writeCreated(toolUseResult, resultText);
    const patch = structuredPatchLines(toolUseResult, file);
    if (patch) return [created ? '--- /dev/null' : `--- ${shown.a}`, `+++ ${shown.b}`, ...patch].join('\n');
    if (open.name === 'Edit') return fileChangeDiff(shown, [editHunk(open.input)]);
    if (open.name === 'MultiEdit') {
      const edits = Array.isArray(open.input.edits) ? (open.input.edits as Array<Record<string, unknown> | null>) : [];
      const hunks = edits.map((edit) => editHunk(edit ?? {}));
      return hunks.length ? fileChangeDiff(shown, hunks) : null;
    }
    if (open.name === 'Write') {
      const content = typeof open.input.content === 'string' ? open.input.content : '';
      return fileChangeDiff(shown, [{ removed: [], added: diffBodyLines(content) }], created ? 'created' : 'overwritten');
    }
    return null;
  }

  #completed(item: AgentItem): AgentEvent {
    return { type: 'item.completed', turnId: this.#turnId, item };
  }

  #queue(messageId: string, kind: 'text' | 'thinking'): string[] {
    let entry = this.#streamed.get(messageId);
    if (!entry) {
      entry = { text: [], thinking: [] };
      this.#streamed.set(messageId, entry);
    }
    return entry[kind];
  }

  #claim(messageId: string, kind: 'text' | 'thinking'): { id: string; streamed: boolean } {
    const id = this.#streamed.get(messageId)?.[kind].shift();
    return id ? { id, streamed: true } : { id: this.#nextId(), streamed: false };
  }

  #nextId(): string {
    this.#seq += 1;
    return `claude-${this.#seq}`;
  }
}

/** 工具名 → 时间线上的工具种类。 */
export function claudeToolKind(name: string): ToolCallKind {
  if (name === 'Bash') return 'command';
  if (FILE_TOOLS.has(name)) return 'file-change';
  if (name.startsWith('mcp__')) return 'mcp';
  if (name === 'WebSearch' || name === 'WebFetch') return 'web-search';
  return 'other';
}

/** 改文件的自带工具：审批是 `file-change`，「自动接受修改」档由原生的 acceptEdits 放行。 */
export const FILE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

/** `mcp__server__tool` → `{ server, tool }`。不是 MCP 工具时为 null。 */
export function splitMcpTool(name: string): { server: string; tool: string } | null {
  const match = /^mcp__(.+?)__(.+)$/.exec(name);
  return match ? { server: match[1]!, tool: match[2]! } : null;
}

/** 工具要改的文件。 */
export function toolFiles(input: Record<string, unknown>): string[] {
  const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
  return file ? [file] : [];
}

/** 工具输入的一行简述：审批卡片与时间线标题共用。 */
export function summarizeToolInput(name: string, input: Record<string, unknown>): string {
  return inputSummary(name, input) || name;
}

function inputSummary(name: string, input: Record<string, unknown>): string {
  const mcp = splitMcpTool(name);
  if (mcp) return `${mcp.server}.${mcp.tool}`;
  switch (name) {
    case 'Bash':
      return str(input.command) ?? '';
    case 'Read':
    case 'Edit':
    case 'Write':
    case 'MultiEdit':
    case 'NotebookEdit':
      return toolFiles(input)[0] ?? '';
    case 'Grep':
    case 'Glob':
      return [str(input.pattern), str(input.path)].filter(Boolean).join(' · ');
    case 'WebSearch':
      return str(input.query) ?? '';
    case 'WebFetch':
      return str(input.url) ?? '';
    case 'Task':
    case 'Agent':
      return str(input.description) ?? '';
    case 'AskUserQuestion': {
      const first = askedQuestions(input)[0];
      return first ? `${name} ${oneLine(first.question)}` : name;
    }
    default: {
      const first = Object.values(input).find((v): v is string => typeof v === 'string' && v.trim() !== '');
      return first ? `${name} ${oneLine(first)}` : name;
    }
  }
}

function toolCallItem(id: string, name: string, input: Record<string, unknown>): Extract<AgentItem, { kind: 'tool-call' }> {
  const tool = claudeToolKind(name);
  const info = inputInfo(name, input);
  return {
    kind: 'tool-call',
    id,
    tool,
    // 读、搜一类的标题带上工具名，免得只剩一个路径看不出做了什么。
    title: READ_TOOLS.has(name) ? `${name} ${inputSummary(name, input)}`.trim() : summarizeToolInput(name, input),
    detail: toolDetail(name, input),
    output: null,
    status: 'running',
    exitCode: null,
    durationMs: null,
    ...(info ? { info } : {}),
  };
}

/** 工具输入里的结构化事实：读的文件与行、搜的模式与位置、取的网址、交给子智能体的事。 */
function inputInfo(name: string, input: Record<string, unknown>): ToolCallInfo | undefined {
  switch (name) {
    case 'Read': {
      const path = toolFiles(input)[0];
      if (!path) return undefined;
      const offset = count(input.offset);
      const limit = count(input.limit);
      return { type: 'read', path, ...(offset ? { offset } : {}), ...(limit ? { limit } : {}) };
    }
    case 'Grep':
    case 'Glob':
    case 'WebSearch': {
      const pattern = str(name === 'WebSearch' ? input.query : input.pattern);
      if (!pattern) return undefined;
      const path = name === 'WebSearch' ? null : str(input.path);
      return { type: 'search', pattern, ...(path ? { path } : {}) };
    }
    case 'WebFetch': {
      const url = str(input.url);
      return url ? { type: 'fetch', url } : undefined;
    }
    case 'Task':
    case 'Agent': {
      const agentType = str(input.subagent_type);
      const description = str(input.description);
      const prompt = str(input.prompt);
      return {
        type: 'subAgent',
        ...(agentType ? { agentType } : {}),
        ...(description ? { description } : {}),
        ...(prompt ? { prompt } : {}),
        ...(input.run_in_background === true ? { background: true } : {}),
      };
    }
    default: {
      // BaoCut 自己的内置浏览器工具（内置浏览器设计 §5）：步骤行写「读了 example.com」。
      const mcp = splitMcpTool(name);
      return mcp?.server === 'baocut' ? browserToolCallInfo(mcp.tool, input) : undefined;
    }
  }
}

/**
 * 完成时从 SDK 的结构化结果补上的事实：Grep / Glob 的 `numFiles` / `numMatches`，WebFetch 的 `code`。
 * 形状取自 paseo 的解析（tool-call-detail-primitives.ts），没有用真实会话核对过；对不上时原样返回。
 */
function resultInfo(info: ToolCallInfo | undefined, toolUseResult: unknown, open: OpenTool, resultText: string): ToolCallInfo | undefined {
  // 内置浏览器：tool_result 的文本是完整的 JSON 结果（还没截短），从里面补上 barrier 与开出来的标签。
  if (info?.type === 'browser') {
    const mcp = splitMcpTool(open.name);
    return (mcp ? browserToolCallInfo(mcp.tool, open.input, resultText) : undefined) ?? info;
  }
  const result = toolUseResult && typeof toolUseResult === 'object' ? (toolUseResult as Record<string, unknown>) : null;
  if (!info || !result) return info;
  if (info.type === 'search') {
    const files = count(result.numFiles, true);
    const matches = count(result.numMatches, true);
    return { ...info, ...(files !== undefined ? { files } : {}), ...(matches !== undefined ? { matches } : {}) };
  }
  if (info.type === 'fetch') {
    const status = count(result.code);
    return status ? { ...info, status } : info;
  }
  return info;
}

/**
 * 交给子智能体的那一步拿到结果时它的状态：前台的跑完了（结构化结果 `status: 'completed'`，带 tokens、工具次数与实际用的模型）；
 * 交到后台的（`status: 'async_launched'`）还在跑，之后的进展与结束由 claude-subagents.ts 按 `task_*` 事件补上；
 * 失败、被拒绝与中断时它也就停了。结构化结果的形状按真实会话的记录核对过（Claude Code 2.1.x 的 `toolUseResult`）。
 */
function subAgentResultInfo(info: SubAgentInfo, status: ToolCallStatus, toolUseResult: unknown, output: string, now: string): SubAgentInfo {
  const result = toolUseResult && typeof toolUseResult === 'object' ? (toolUseResult as Record<string, unknown>) : {};
  const model = str(result.resolvedModel);
  const agentType = info.agentType ?? str(result.agentType);
  const known = { ...info, ...(agentType ? { agentType } : {}), ...(model ? { model } : {}) };
  if (status === 'completed' && (result.status === 'async_launched' || result.isAsync === true)) {
    return { ...known, background: true, state: 'running' };
  }
  if (status === 'completed') {
    const tokens = count(result.totalTokens);
    const toolUses = count(result.totalToolUseCount, true);
    // 结论取结构化结果里它的回复：tool_result 的原文后面还跟着一段给模型看的说明（agentId、用量）。
    const answer = Array.isArray(result.content) ? toolResultText(result.content).trim() : '';
    return {
      ...known,
      state: 'completed',
      endedAt: now,
      ...(tokens ? { tokens } : {}),
      ...(toolUses !== undefined ? { toolUses } : {}),
      ...(answer ? { result: answer } : {}),
    };
  }
  if (status === 'failed') return { ...known, state: 'failed', endedAt: now, ...(output.trim() ? { error: output.trim() } : {}) };
  return { ...known, state: 'stopped', endedAt: now };
}

const READ_TOOLS = new Set(['Read', 'Grep', 'Glob']);

function toolDetail(name: string, input: Record<string, unknown>): string | null {
  if (name === 'Bash') return str(input.description);
  if (FILE_TOOLS.has(name)) return `${name} ${toolFiles(input)[0] ?? ''}`.trim();
  if (name === 'WebFetch') return str(input.prompt);
  if (name.startsWith('mcp__')) return JSON.stringify(input);
  // 计划全文：标题只放得下第一行，用户要在时间线上读完整的方案再决定批不批。
  if (name === 'ExitPlanMode') return str(input.plan)?.trim() ?? null;
  // 问题与选项：回答在提问卡上（见 claude-session.ts 的 ASK_USER_QUESTION），这一步留着问过什么、Claude 拿到了什么。
  if (name === 'AskUserQuestion') {
    const lines = askedQuestions(input).flatMap((q) => [q.question, ...q.options.map((o) => `  - ${o}`)]);
    return lines.length ? lines.join('\n') : null;
  }
  return null;
}

/**
 * AskUserQuestion 的输入：`{ questions: [{ question, header?, options: [{ label, description? }], multiSelect? }] }`
 * （SDK sdk-tools.d.ts 的 AskUserQuestionInput）。选项也可能是字符串。
 */
function askedQuestions(input: Record<string, unknown>): Array<{ question: string; options: string[] }> {
  if (!Array.isArray(input.questions)) return [];
  return input.questions.flatMap((item) => {
    const q = item as { question?: unknown; options?: unknown } | null;
    const question = str(q?.question);
    if (!question) return [];
    const options = (Array.isArray(q?.options) ? q.options : []).flatMap((option) => {
      if (typeof option === 'string') return option.trim() ? [option.trim()] : [];
      const o = option as { label?: unknown; description?: unknown } | null;
      const label = str(o?.label);
      if (!label) return [];
      const description = str(o?.description);
      return [description ? `${label} — ${description}` : label];
    });
    return [{ question, options }];
  });
}

interface Hunk {
  removed: string[];
  added: string[];
}

/**
 * SDK 结构化结果里的补丁（`structuredPatch`：每块 `oldStart` / `oldLines` / `newStart` / `newLines` 与带前缀的 `lines`）
 * → 块头加正文的各行，带真实行号与上下文。没有、为空、指向别的文件或形状不对时为 null，改从工具输入合成。
 */
function structuredPatchLines(toolUseResult: unknown, file: string): string[] | null {
  const result = toolUseResult as { filePath?: unknown; structuredPatch?: unknown } | null | undefined;
  if (!result || typeof result !== 'object') return null;
  if (typeof result.filePath === 'string' && result.filePath !== file) return null;
  const hunks = result.structuredPatch;
  if (!Array.isArray(hunks) || hunks.length === 0) return null;
  const out: string[] = [];
  for (const raw of hunks) {
    const hunk = raw as { oldStart?: unknown; oldLines?: unknown; newStart?: unknown; newLines?: unknown; lines?: unknown } | null;
    const numbers = [hunk?.oldStart, hunk?.oldLines, hunk?.newStart, hunk?.newLines];
    if (!numbers.every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0)) return null;
    const lines = hunk!.lines;
    if (!Array.isArray(lines) || !lines.every((line) => typeof line === 'string' && /^[ +\-\\]/.test(line))) return null;
    out.push(`@@ -${numbers[0]},${numbers[1]} +${numbers[2]},${numbers[3]} @@`, ...(lines as string[]));
  }
  return out;
}

/**
 * 从工具输入合成的 unified diff：`--- a/<路径>`、`+++ b/<路径>` 文件头，每处改动一个块。
 * 输入里没有行号：Edit / MultiEdit 的块头写 `@@ -0,0 +0,0 @@`，上下文只有被替换的那两段本身；
 * Write 全是新增行，块头 `@@ -0,0 +1,N @@`。新建的文件旧侧是 `/dev/null`；覆盖已有文件时拿不到旧内容，只写 `+++` 头。
 */
function fileChangeDiff(file: { a: string; b: string }, hunks: Hunk[], write?: 'created' | 'overwritten'): string {
  const lines: string[] = [];
  if (write === 'created') lines.push('--- /dev/null');
  else if (!write) lines.push(`--- ${file.a}`);
  lines.push(`+++ ${file.b}`);
  for (const hunk of hunks) {
    lines.push(write ? `@@ -0,0 +1,${hunk.added.length} @@` : '@@ -0,0 +0,0 @@');
    for (const line of hunk.removed) lines.push(`-${line}`);
    for (const line of hunk.added) lines.push(`+${line}`);
  }
  return lines.join('\n');
}

function editHunk(edit: Record<string, unknown>): Hunk {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return { removed: diffBodyLines(text(edit.old_string)), added: diffBodyLines(text(edit.new_string)) };
}

/**
 * Write 是不是新建了文件：先看 SDK 的结构化结果（`type: 'create' | 'update'`），没有时看确认文字
 * （未验证：「File created successfully」按 Claude Code 的输出习惯推断，没跑真实回合核对）。
 * 两样都没有时按覆盖处理：只少一个 `---` 头，diff 照样成立。
 */
function writeCreated(toolUseResult: unknown, resultText: string): boolean {
  const type = (toolUseResult as { type?: unknown } | null | undefined)?.type;
  if (type === 'create' || type === 'update') return type === 'create';
  return /^File created successfully/i.test(resultText.trim());
}

/** `tool_result.content`：字符串，或文本 / 图片块的数组。图片记成占位。 */
function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return (content as Block[])
    .map((c) => (c.type === 'text' ? String(c.text ?? '') : c.type === 'image' ? String(DriversCommon.imagePlaceholder()) : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Bash 的退出码。Claude Code 的 tool_result 不带结构化的退出码：成功记 0；失败时内容以「Exit code N」开头就取 N
 * （未验证：按 Claude Code 的输出习惯推断，没跑真实回合核对）。
 */
function bashExitCode(isError: boolean, output: string): number | null {
  if (!isError) return 0;
  const match = /^Exit code (\d+)/.exec(output.trim());
  return match ? Number(match[1]) : null;
}

/** 非负整数（`zero` 为假时只认正数）；别的都不算。 */
function count(value: unknown, zero = false): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && (zero ? value >= 0 : value > 0) ? value : undefined;
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

function oneLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
