/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/providers/acp-agent.ts 的 mergeToolSnapshot / coalesceDefined（工具调用的增量合并）、
 * mapToolStatus、extractToolText / contentBlockToText、buildShellCommand、mapPermissionRequest / selectPermissionOption
 * （审批选项）、isACPChooserRequest（借权限请求让用户挑一个）、deriveModesFromACP / deriveModelDefinitionsFromACP /
 * findSelectConfigOption / flattenSelectOptions（模式与模型表）、normalizeMcpServers（只留 Streamable HTTP）、mapPlanToTimeline。
 * 改成 BaoCut 的 AgentItem / ApprovalRequest / DriverModel，审批种类、「本会话放行」的分类键、`diff` 内容块转 unified diff 与
 * 选择请求转成提问是新加的。网页搜索（Grok 在 `rawOutput.action` 里报 OpenAI Responses 的 `web_search_call.action`）移植自
 * 同一文件的 readWebSearchAction / collectWebSearchResults，改成 BaoCut 的 `web-search` 步骤与结构化事实。
 */
import type { AgentQuestion, ApprovalRequest, DriverModel, TodoItem, ToolCallInfo, ToolCallKind, ToolCallStatus } from '@baocut/protocol';
import type { AgentItem, McpServerSpec } from '@baocut/harness';
import type {
  ContentBlock,
  McpServer,
  PermissionOption,
  Plan,
  SessionConfigOption,
  SessionConfigSelectOption,
  SessionModeState,
  ToolCall,
  ToolCallContent,
  ToolCallLocation,
  ToolCallUpdate,
  ToolKind,
  ToolCallStatus as AcpToolStatus,
} from '@agentclientprotocol/sdk';
import { commandRule } from '../approval-rule.ts';
import { diffPath, textDiff } from '../unified-diff.ts';

/** 一次工具调用到目前为止的样子：`tool_call` 与之后的 `tool_call_update` 合并。 */
export interface ToolSnapshot {
  toolCallId: string;
  title: string;
  kind: ToolKind | null;
  status: AcpToolStatus | null;
  content: ToolCallContent[] | null;
  locations: ToolCallLocation[] | null;
  rawInput: unknown;
  rawOutput: unknown;
}

export function mergeToolSnapshot(toolCallId: string, update: ToolCall | ToolCallUpdate, previous?: ToolSnapshot): ToolSnapshot {
  return {
    toolCallId,
    title: update.title ?? previous?.title ?? toolCallId,
    kind: update.kind ?? previous?.kind ?? null,
    status: update.status ?? previous?.status ?? null,
    content: update.content !== undefined ? (update.content ?? null) : (previous?.content ?? null),
    locations: update.locations !== undefined ? (update.locations ?? null) : (previous?.locations ?? null),
    rawInput: update.rawInput !== undefined ? update.rawInput : previous?.rawInput,
    rawOutput: update.rawOutput !== undefined ? update.rawOutput : previous?.rawOutput,
  };
}

export function mapToolStatus(status: AcpToolStatus | null | undefined): ToolCallStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    default:
      return 'running';
  }
}

/** ACP 的工具种类 → BaoCut 的步骤种类。读、搜、想之类没有专门的图标，算 `other`。 */
export function toolCallKind(kind: ToolKind | null): ToolCallKind {
  switch (kind) {
    case 'execute':
      return 'command';
    case 'edit':
    case 'delete':
    case 'move':
      return 'file-change';
    case 'fetch':
      return 'web-search';
    default:
      return 'other';
  }
}

/**
 * 时间线上的一步。`status` 给了就用它（回合结束时还没终态的记成 `interrupted`，被拒的记成 `declined`）。
 * 改文件的步骤成功时 `output` 是 unified diff（架构设计 §3.1）：由 ACP 的 `diff` 内容块（`oldText` → `newText`）生成，
 * 文件头的路径相对 `cwd`；没有 `diff` 块时退回文字内容。agy 的通用 MCP 调用（`genericMcpCall`）记成 MCP 步骤，
 * 标题与 Codex 的 MCP 步骤同形（`<服务>.<工具>`），`detail` 是工具参数的 JSON，界面据此认出 BaoCut 自己的工具。
 */
export function toolItem(
  snapshot: ToolSnapshot,
  status?: ToolCallStatus,
  cwd: string | null = null,
): Extract<AgentItem, { kind: 'tool-call' }> {
  const raw = record(snapshot.rawInput);
  const out = record(snapshot.rawOutput);
  const mcp = genericMcpCall(snapshot);
  const command = snapshot.kind === 'execute' ? shellCommand(snapshot) : null;
  const exit = out?.exitCode ?? out?.exit_code;
  const web = snapshot.kind === 'search' ? webSearch(snapshot, raw, out) : null;
  const tool = mcp ? 'mcp' : web ? 'web-search' : toolCallKind(snapshot.kind);
  const finalStatus = status ?? mapToolStatus(snapshot.status);
  const diff = tool === 'file-change' && finalStatus === 'completed' ? toolDiff(snapshot.content, cwd) : null;
  const info = web ? web.info : toolInfo(snapshot, raw);
  return {
    kind: 'tool-call',
    id: snapshot.toolCallId,
    tool,
    // 网页搜索的标题常只是「Web search:」，界面按标题写步骤行：换成查询词或打开的网址（同 Codex 的 webSearch）。
    title: mcp ? `${mcp.server}.${mcp.tool}` : (web?.query ?? snapshot.title),
    detail: mcp
      ? inputText(mcp.args)
      : (command ?? snapshot.locations?.[0]?.path ?? readString(raw, ['path', 'file_path', 'url', 'query']) ?? null),
    output:
      diff ??
      toolText(snapshot.content) ??
      (typeof snapshot.rawOutput === 'string' ? snapshot.rawOutput : null) ??
      (web && web.results.length > 0 ? web.results.map((r) => (r.title === r.url ? r.url : `${r.title} — ${r.url}`)).join('\n') : null),
    status: finalStatus,
    exitCode: typeof exit === 'number' ? exit : null,
    durationMs: null,
    ...(info ? { info } : {}),
  };
}

const WEB_SEARCH_ACTIONS = new Set(['search', 'open_page', 'find_in_page']);

/**
 * 种类为 `search` 的一步是不是网页搜索：Grok 在 `rawOutput.action` 里报 `{ type: 'search', query, sources }` 或
 * `{ type: 'open_page', url }`；别家给 `rawOutput.sources` / `results` 或网址形式的 `resource_link`。搜文件的返回 null，照旧。
 * 结果按网址去重，只留 http(s)。
 */
function webSearch(
  snapshot: ToolSnapshot,
  raw: Record<string, unknown> | null,
  out: Record<string, unknown> | null,
): { query: string | null; results: { title: string; url: string }[]; info: ToolCallInfo | undefined } | null {
  const candidate = record(out?.action);
  const action = candidate && WEB_SEARCH_ACTIONS.has(String(candidate.type)) ? candidate : null;
  const results: { title: string; url: string }[] = [];
  const add = (url: unknown, title: unknown) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || results.some((r) => r.url === url)) return;
    results.push({ title: typeof title === 'string' && title.trim() ? title : url, url });
  };
  for (const list of [action?.sources, out?.sources, out?.results]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) add(record(entry)?.url, record(entry)?.title);
  }
  for (const item of snapshot.content ?? []) {
    if (item.type === 'content' && item.content.type === 'resource_link') add(item.content.uri, item.content.title ?? item.content.name);
  }
  const openedPage = action?.type === 'open_page' ? readString(action, ['url']) : null;
  if (openedPage) add(openedPage, undefined);
  if (!action && results.length === 0) return null;
  const query = readString(raw, ['query', 'pattern']) ?? readString(action, ['query']) ?? openedPage;
  const info: ToolCallInfo | undefined = openedPage && !readString(action, ['query'])
    ? { type: 'fetch', url: openedPage }
    : query
      ? { type: 'search', pattern: query }
      : undefined;
  return { query, results, info };
}

/** 读、搜、取网页的结构化事实：ACP 的工具种类加上位置与原始输入里常见的键。`locations` 的行号从几数没有规定，不记。 */
function toolInfo(snapshot: ToolSnapshot, raw: Record<string, unknown> | null): ToolCallInfo | undefined {
  switch (snapshot.kind) {
    case 'read': {
      const file = snapshot.locations?.[0]?.path ?? readString(raw, ['path', 'file_path', 'filePath']);
      return file ? { type: 'read', path: file } : undefined;
    }
    case 'search': {
      const pattern = readString(raw, ['pattern', 'query']);
      const where = readString(raw, ['path']);
      return pattern ? { type: 'search', pattern, ...(where ? { path: where } : {}) } : undefined;
    }
    case 'fetch': {
      const url = readString(raw, ['url']);
      return url ? { type: 'fetch', url } : undefined;
    }
    default:
      return undefined;
  }
}

/** 计划（`plan`）同时作为待办清单（输入框上方的停靠条）：整份替换。 */
export function planTodo(plan: Plan): TodoItem[] {
  return plan.entries.flatMap((entry) => {
    const text = entry.content.trim();
    if (!text) return [];
    return [
      {
        text,
        status: entry.status === 'completed' ? 'completed' : entry.status === 'in_progress' ? 'inProgress' : 'pending',
      } satisfies TodoItem,
    ];
  });
}

/** 计划（`plan`）写成一段清单文字，作为一条智能体消息显示。 */
export function planText(plan: Plan): string {
  return plan.entries.map((entry) => `${entry.status === 'completed' ? '- [x]' : '- [ ]'} ${entry.content}`).join('\n');
}

export function contentText(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
      return block.text;
    case 'resource_link':
      return block.uri;
    case 'resource':
      return 'text' in block.resource ? block.resource.text : '';
    default:
      return '';
  }
}

/** 内容里的 `diff` 块，每个文件一段 unified diff，连起来。没有（或都没有变化）时为 null。 */
function toolDiff(content: ToolCallContent[] | null, cwd: string | null): string | null {
  const parts: string[] = [];
  for (const item of content ?? []) {
    if (item.type !== 'diff') continue;
    const diff = textDiff(diffPath(item.path, cwd), item.oldText ?? null, item.newText);
    if (diff) parts.push(diff);
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

function toolText(content: ToolCallContent[] | null): string | null {
  if (!content) return null;
  const parts: string[] = [];
  for (const item of content) {
    if (item.type === 'content') {
      const text = contentText(item.content);
      if (text) parts.push(text);
    }
  }
  return parts.length > 0 ? parts.join('\n') : null;
}

function shellCommand(snapshot: ToolSnapshot): string | null {
  const raw = record(snapshot.rawInput);
  const command = raw?.command;
  if (Array.isArray(command)) {
    const parts = command.filter((p): p is string => typeof p === 'string');
    if (parts.length > 0) return parts.join(' ');
  }
  if (typeof command === 'string' && command) {
    const args = Array.isArray(raw?.args) ? (raw.args as unknown[]).filter((a): a is string => typeof a === 'string') : [];
    return args.length > 0 ? `${command} ${args.join(' ')}` : command;
  }
  return null;
}

/**
 * 一次 `session/request_permission` → BaoCut 的审批内容，加上「本会话放行」用的分类键：
 * 命令按 `commandRule`（`bcut <子命令>` 或第一个词），文件修改一类，别的工具按种类或标题。
 */
export function approvalOf(snapshot: ToolSnapshot, cwd: string): { request: ApprovalRequest; grantKey: string } {
  const raw = record(snapshot.rawInput);
  const files = [
    ...(snapshot.locations ?? []).map((l) => l.path),
    ...['path', 'file_path', 'filePath'].map((k) => raw?.[k]).filter((v): v is string => typeof v === 'string'),
  ].filter((v, i, all) => all.indexOf(v) === i);
  const generic = genericMcpCall(snapshot);
  if (generic) {
    // agy 的通用 MCP 调用种类是 execute，按命令问就成了「MCP Tool …」一条命令、规则是第一个词「MCP」（会放行所有 MCP 工具）。
    // 按工具问；标题不带服务名，规则取 Claude 的工具名 `mcp__<服务>__<工具>`，与 Claude 的 Driver 存的一致。
    const rule = `mcp__${generic.server}__${generic.tool}`;
    return {
      request: { kind: 'tool', tool: generic.tool, reason: summarizeInput(generic.args), files, server: generic.server, rule },
      grantKey: `tool:${rule}`,
    };
  }
  switch (snapshot.kind) {
    case 'execute': {
      const command = shellCommand(snapshot) ?? snapshot.title;
      const rule = commandRule(command);
      return {
        request: { kind: 'command', command, cwd: readString(raw, ['cwd', 'dir_path', 'directory']) ?? cwd, reason: null, rule },
        grantKey: `command:${rule ?? command}`,
      };
    }
    case 'edit':
    case 'delete':
    case 'move':
      // 文件修改按访问模式放行，不存规则。
      return { request: { kind: 'file-change', reason: snapshot.title, files, rule: null }, grantKey: 'file-change' };
    default: {
      const title = snapshot.title || snapshot.kind || 'tool';
      // 读、搜、取网页这几类的标题常带参数（「Fetching https://…」），规则按种类记才稳定；别的（MCP 工具）标题就是工具名。
      const rule = snapshot.kind && STABLE_KINDS.has(snapshot.kind) ? snapshot.kind : title;
      const mcp = mcpToolOf(title);
      return {
        request: { kind: 'tool', tool: mcp?.tool ?? title, reason: summarizeInput(raw), files, server: mcp?.server ?? null, rule },
        grantKey: `tool:${rule}`,
      };
    }
  }
}

const STABLE_KINDS = new Set<ToolKind>(['read', 'search', 'fetch', 'think', 'switch_mode']);

/**
 * 标题里认出的 MCP 工具：`mcp__<服务>__<工具>`（claude-code-acp 等沿用 Claude Code 的命名）、
 * `<工具> (<服务> MCP Server)`（Gemini CLI 的显示名；未验证：按 Gemini CLI 0.46.0 的源码推断，没跑真实回合核对）或
 * `Run mcp_<服务>_<工具>`（agy 1.5.14 实测）。agy 的分隔符只有一个下划线：给了 `servers` 时按其中的服务名前缀切，
 * 否则在第一个下划线处切（服务名本身带下划线时只影响显示）。认不出时为 null。agy 1.5.31 起的标题 `MCP Tool <工具>` 不带服务名，
 * 只凭标题认不出，见 `genericMcpCall`。
 */
export function mcpToolOf(title: string, servers?: ReadonlySet<string>): { server: string; tool: string } | null {
  const claude = /^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/.exec(title);
  if (claude) return { server: claude[1]!, tool: claude[2]! };
  const gemini = /^(.+) \((.+) MCP Server\)$/.exec(title);
  if (gemini) return { server: gemini[2]!, tool: gemini[1]! };
  const agy = /^(?:Run )?mcp_([^_\s]+_.+)$/.exec(title)?.[1];
  if (agy) {
    const server = [...(servers ?? [])].find((name) => agy.startsWith(`${name}_`)) ?? agy.slice(0, agy.indexOf('_'));
    const tool = agy.slice(server.length + 1);
    return tool ? { server, tool } : null;
  }
  return null;
}

/**
 * agy 1.5.31 起的通用 MCP 调用 `call_mcp_tool`：懒加载的 MCP 工具（实测 BaoCut 的在这一组）模型看不到逐个工具的函数，调用时给服务名与工具名。
 * 它的工具调用标题是 `MCP Tool <工具>`（不带服务名），种类 execute，`rawInput` 是 `{ ServerName, ToolName, Arguments }`
 * （1.5.31 与回环模型服务实测）。按输入里的服务名认，标题里的工具名要与 `ToolName` 对得上；改文件一类的种类不算。认不出时为 null。
 */
export function genericMcpCall(snapshot: ToolSnapshot): { server: string; tool: string; args: unknown } | null {
  if (snapshot.kind !== null && snapshot.kind !== 'execute' && snapshot.kind !== 'other') return null;
  const tool = /^MCP Tool (.+)$/.exec(snapshot.title)?.[1];
  const raw = record(snapshot.rawInput);
  const server = readString(raw, ['ServerName']);
  return tool && server && raw?.ToolName === tool ? { server, tool, args: raw.Arguments } : null;
}

/**
 * 这次审批是不是 BaoCut 自己的工具（经工具通道交给智能体的 MCP 服务，`servers` 是开会话时传过去的服务名）。
 * 这些工具在 Runtime 里按访问模式与风险另行把关（架构设计 §3.12），原生侧直接放行，免得同一个动作问两次、只读的也来问
 * （Claude 的 Driver 同样在 canUseTool 里放行 `mcp__baocut__*`）。按标题认的只认种类为 other / 没给的：命令与改文件不算；
 * agy 的通用 MCP 调用种类是 execute，按输入里的服务名认（`genericMcpCall`）。
 */
export function isOwnMcpTool(snapshot: ToolSnapshot, servers: ReadonlySet<string>): boolean {
  if (servers.size === 0) return false;
  const generic = genericMcpCall(snapshot);
  if (generic) return servers.has(generic.server);
  if (snapshot.kind !== null && snapshot.kind !== 'other') return false;
  const mcp = mcpToolOf(snapshot.title, servers);
  return mcp !== null && servers.has(mcp.server);
}

/** 工具的输入或参数写成一段文字：字符串原样，其余转 JSON；没有时为 null。 */
function inputText(args: unknown): string | null {
  if (args === undefined || args === null) return null;
  return typeof args === 'string' ? args : JSON.stringify(args);
}

function summarizeInput(input: unknown): string | null {
  const text = inputText(input);
  return !text || text === '{}' ? null : text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

/**
 * 按 BaoCut 的答复挑原生选项。允许一律挑「只这一次」：「本会话」由 Driver 自己记，「总是允许」的规则归 Harness 存，
 * 不能选原生的 `allow_always`（它会写进智能体自己的持久设置）。没有「只这一次」的选项时为 null，按取消处理。
 */
export function selectPermissionOption(options: PermissionOption[], behavior: 'allow' | 'reject'): PermissionOption | null {
  if (behavior === 'allow') return options.find((o) => o.kind === 'allow_once') ?? null;
  return options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always') ?? null;
}

/** 选择请求转成的提问只有一道题。 */
export const CHOOSER_QUESTION_ID = 'q1';

/**
 * 智能体借权限请求让用户挑一个（如 Kimi Code 的 AskUserQuestion：每个候选是一个 `allow_once`，另有一个 reject 表示跳过）：
 * 同一种允许（`allow_once` / `allow_always`）出现两次以上，选项就是答案，不是放不放行。
 */
export function isChooserRequest(options: PermissionOption[]): boolean {
  const kinds = new Set<string>();
  for (const option of options) {
    if (!option.kind.startsWith('allow')) continue;
    if (kinds.has(option.kind)) return true;
    kinds.add(option.kind);
  }
  return false;
}

/**
 * 选择请求 → 一道单选题：允许类的选项是候选（按名字去重），拒绝类的不列（跳过时用）。问题取工具调用里的文字，没有时取标题，
 * 都没有时用 `fallback`。
 */
export function chooserQuestion(toolCall: ToolCallUpdate, options: PermissionOption[], fallback: string): AgentQuestion {
  const labels = [...new Set(options.filter((o) => o.kind.startsWith('allow')).map((o) => o.name.trim()))].filter(Boolean);
  return {
    id: CHOOSER_QUESTION_ID,
    header: '',
    question: toolText(toolCall.content ?? null)?.trim() || toolCall.title?.trim() || fallback,
    options: labels.map((label) => ({ label, description: null })),
    multiSelect: false,
    allowOther: false,
  };
}

/** 选择请求的回答（候选的名字）→ 对应的原生选项；没有时为 null。 */
export function chooserOption(options: PermissionOption[], label: string | undefined): PermissionOption | null {
  if (label === undefined) return null;
  return options.find((o) => o.kind.startsWith('allow') && o.name.trim() === label) ?? null;
}

/** 旧版的会话模型状态（`session/new` 应答里的 `models`，Gemini CLI 等还在用；SDK 的类型里已经没有）。 */
export interface LegacyModelState {
  availableModels?: Array<{ modelId: string; name?: string | null; description?: string | null }> | null;
  currentModelId?: string | null;
}

/** 会话应答里与模式、模型有关的部分。 */
export interface AcpSessionState {
  modes?: SessionModeState | null;
  models?: LegacyModelState | null;
  configOptions?: SessionConfigOption[] | null;
}

export function findSelectOption(
  configOptions: SessionConfigOption[] | null | undefined,
  category: string,
): Extract<SessionConfigOption, { type: 'select' }> | null {
  const option = configOptions?.find((o) => o.type === 'select' && o.category === category);
  return (option as Extract<SessionConfigOption, { type: 'select' }> | undefined) ?? null;
}

export function flattenSelectOptions(option: Extract<SessionConfigOption, { type: 'select' }>): SessionConfigSelectOption[] {
  return option.options.flatMap((o) => ('group' in o ? o.options : [o]));
}

/** 模型表：优先旧版的 `models`，否则取分类为 model 的配置项。ACP 没有推理强度的统一说法，`efforts` 一律空。 */
export function deriveModels(state: AcpSessionState): DriverModel[] {
  const legacy = state.models;
  if (legacy?.availableModels?.length) {
    return legacy.availableModels.map((m) =>
      model(m.modelId, m.name ?? m.modelId, m.description ?? null, m.modelId === legacy.currentModelId),
    );
  }
  const option = findSelectOption(state.configOptions, 'model');
  if (!option) return [];
  return flattenSelectOptions(option).map((o) => model(o.value, o.name, o.description ?? null, o.value === option.currentValue));
}

function model(id: string, label: string, description: string | null, isDefault: boolean): DriverModel {
  return { id, label, description, tier: null, isDefault, efforts: [], defaultEffort: null };
}

/** 能用的会话模式 id：`modes` 优先，否则取分类为 mode 的配置项。 */
export function availableModes(state: AcpSessionState): { ids: string[]; via: 'modes' | 'config' | null; configId: string | null } {
  if (state.modes?.availableModes?.length) return { ids: state.modes.availableModes.map((m) => m.id), via: 'modes', configId: null };
  const option = findSelectOption(state.configOptions, 'mode');
  if (option) return { ids: flattenSelectOptions(option).map((o) => o.value), via: 'config', configId: option.id };
  return { ids: [], via: null, configId: null };
}

/** BaoCut 的 MCP 服务 → ACP 的 `mcpServers`（Streamable HTTP）。 */
export function acpMcpServers(servers: Record<string, McpServerSpec> | undefined): McpServer[] {
  return Object.entries(servers ?? {}).map(([name, spec]) => ({
    type: 'http' as const,
    name,
    url: spec.url,
    headers: Object.entries(spec.headers).map(([header, value]) => ({ name: header, value })),
  }));
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function readString(raw: Record<string, unknown> | null, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw?.[key];
    if (typeof value === 'string' && value) return value;
  }
  return null;
}
