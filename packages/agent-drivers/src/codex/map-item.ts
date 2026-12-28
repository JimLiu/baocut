import { browserToolCallInfo, type ToolCallStatus } from '@baocut/protocol';
import type { AgentItem } from '@baocut/harness';
import type { CodexThreadItem } from './codex-protocol.ts';

/**
 * Codex 的 ThreadItem → 驱动无关的 AgentItem。纯函数。`inFlight`：来自 `item/started`，给自己不带状态的条目（搜索、等待）用。
 *
 * 搜索结果与等待这两种条目的取法移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/providers/codex/tool-call-mapper.ts 的 webSearch 结果（paseo a0adafb32；BaoCut 写成步骤的输出文字），
 * packages/server/src/server/agent/providers/codex/sleep-item.ts（paseo 5fb336ec3）。
 */
export function mapCodexItem(raw: CodexThreadItem, inFlight = false): AgentItem {
  const item = raw as CodexThreadItem & Record<string, unknown>;
  switch (item.type) {
    case 'agentMessage':
    case 'plan':
      return { kind: 'agent-message', id: item.id, text: String(item.text ?? '') };
    case 'reasoning':
      return { kind: 'reasoning', id: item.id, text: ((item.summary as string[]) ?? []).join('\n\n') };
    case 'userMessage': {
      const content = (item.content as Array<{ type: string; text?: string }>) ?? [];
      return {
        kind: 'user-message',
        id: item.id,
        text: content.map((c) => (c.type === 'text' ? (c.text ?? '') : '')).join(''),
      };
    }
    case 'commandExecution': {
      const command = String(item.command ?? '');
      const title = unwrapShell(command);
      const cwd = (item.cwd as string | null) ?? null;
      return {
        kind: 'tool-call',
        id: item.id,
        tool: 'command',
        title,
        detail: [title !== command ? command : null, cwd ? `cwd: ${cwd}` : null].filter(Boolean).join('\n') || null,
        output: (item.aggregatedOutput as string | null) ?? null,
        status: mapStatus(item.status as string),
        exitCode: (item.exitCode as number | null) ?? null,
        durationMs: (item.durationMs as number | null) ?? null,
      };
    }
    case 'fileChange': {
      const changes = (item.changes as Array<{ path: string; kind: { type: string }; diff: string }>) ?? [];
      return {
        kind: 'tool-call',
        id: item.id,
        tool: 'file-change',
        title: changes.map((c) => c.path).join(', '),
        detail: changes.map((c) => `${c.kind.type} ${c.path}`).join('\n') || null,
        output: changes.map((c) => c.diff).join('\n') || null,
        status: mapStatus(item.status as string),
        exitCode: null,
        durationMs: null,
      };
    }
    case 'mcpToolCall': {
      const error = item.error as { message: string } | null;
      const result = item.result as { content: unknown[] } | null;
      // BaoCut 自己的内置浏览器工具（内置浏览器设计 §5）：步骤行的结构化事实；完成时从完整的结果补上 barrier 与开出来的标签。
      const info = item.server === 'baocut' ? browserToolCallInfo(String(item.tool), item.arguments, error ? undefined : result?.content) : undefined;
      return {
        ...(info ? { info } : {}),
        kind: 'tool-call',
        id: item.id,
        tool: 'mcp',
        title: `${String(item.server)}.${String(item.tool)}`,
        detail: item.arguments === undefined ? null : JSON.stringify(item.arguments),
        output: error ? error.message : result ? JSON.stringify(result.content) : null,
        status: mapStatus(item.status as string),
        exitCode: null,
        durationMs: (item.durationMs as number | null) ?? null,
      };
    }
    case 'dynamicToolCall':
      return {
        kind: 'tool-call',
        id: item.id,
        tool: 'other',
        title: String(item.tool ?? ''),
        detail: null,
        output: null,
        status: mapStatus(item.status as string),
        exitCode: null,
        durationMs: (item.durationMs as number | null) ?? null,
      };
    case 'webSearch':
      return {
        kind: 'tool-call',
        id: item.id,
        tool: 'web-search',
        title: String(item.query ?? ''),
        detail: null,
        output: searchResults(item.results),
        status: inFlight ? 'running' : 'completed',
        exitCode: null,
        durationMs: null,
        ...(item.query ? { info: { type: 'search', pattern: String(item.query) } } : {}),
      };
    case 'sleep':
      return {
        kind: 'tool-call',
        id: item.id,
        tool: 'other',
        title: ['sleep', sleepDuration(item.durationMs)].filter(Boolean).join(' '),
        detail: null,
        output: null,
        status: inFlight ? 'running' : 'completed',
        exitCode: null,
        durationMs: null,
      };
    case 'imageGeneration':
      return { kind: 'generated-image', id: item.id, status: mapStatus(item.status as string), path: (item.savedPath as string | null | undefined) ?? null };
    default:
      return { kind: 'other', id: item.id, label: item.type };
  }
}

/**
 * Codex 把命令包在登录 shell 里（`/bin/zsh -lc 'ls -la'`）。标题只显示里面那条命令；
 * 完整命令放在详情里。审批卡不走这里，用户批准的是 Codex 真正要执行的原文。
 */
export function unwrapShell(command: string): string {
  const match = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh\s+-l?c\s+([\s\S]+)$/.exec(command.trim());
  if (!match) return command;
  const body = match[1]!;
  if (/^'[\s\S]*'$/.test(body)) {
    const inner = body.slice(1, -1);
    // 单引号里只允许 '\'' 这种转义；还有别的单引号就说明不是一整段，原样返回。
    return inner.replaceAll(`'\\''`, '').includes(`'`) ? command : inner.replaceAll(`'\\''`, `'`);
  }
  if (/^"[\s\S]*"$/.test(body)) return body.slice(1, -1).replace(/\\(["\\$`])/g, '$1');
  return body;
}

/** 搜索结果写成输出：每条是标题与网址各一行，去重；没有标题的只写网址，不是网页地址的不要。 */
function searchResults(results: unknown): string | null {
  if (!Array.isArray(results)) return null;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const result of results as Array<{ url?: unknown; title?: unknown } | null>) {
    const url = typeof result?.url === 'string' ? result.url.trim() : '';
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    const title = typeof result?.title === 'string' ? result.title.replace(/\s+/g, ' ').trim() : '';
    lines.push(title && title !== url ? `${title}\n${url}` : url);
  }
  return lines.length ? lines.join('\n\n') : null;
}

/** 等多久，写法同 shell 的 `sleep`：`45s`、`5m 3s`、`2h 10m`。没给时为空。 */
function sleepDuration(durationMs: unknown): string {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) return '';
  if (durationMs < 1000) return '<1s';
  const total = Math.floor(durationMs / 1000);
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  const parts = h ? [[h, 'h'], [m, 'm']] : [[m, 'm'], [s, 's']];
  return parts.filter(([n]) => n).map(([n, unit]) => `${n}${unit}`).join(' ');
}

function mapStatus(status: string): ToolCallStatus {
  switch (status) {
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'declined':
      return 'declined';
    default:
      return 'running';
  }
}
