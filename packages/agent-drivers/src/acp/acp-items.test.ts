import { describe, expect, it } from 'vitest';
import { approvalOf, isOwnMcpTool, toolItem, type ToolSnapshot } from './acp-items.ts';

/** ACP 工具调用 → 时间线上的一步：读、搜、取网页带结构化事实。 */

const snap = (kind: ToolSnapshot['kind'], rawInput: unknown, locations: ToolSnapshot['locations'] = null): ToolSnapshot => ({
  toolCallId: 't1',
  title: 'x',
  kind,
  status: 'completed',
  content: null,
  locations,
  rawInput,
  rawOutput: null,
});

describe('toolItem info', () => {
  it('读取取位置里的路径，搜索取模式，取网页取网址；别的种类与缺键时不写', () => {
    expect(toolItem(snap('read', { path: '/w/b.ts' }, [{ path: '/w/a.ts', line: 3 }])).info).toEqual({ type: 'read', path: '/w/a.ts' });
    expect(toolItem(snap('search', { query: 'cut', path: 'src' })).info).toEqual({ type: 'search', pattern: 'cut', path: 'src' });
    expect(toolItem(snap('fetch', { url: 'https://x.test' })).info).toEqual({ type: 'fetch', url: 'https://x.test' });
    expect(toolItem(snap('search', {}))).not.toHaveProperty('info');
    expect(toolItem(snap('execute', { command: 'ls' }))).not.toHaveProperty('info');
  });
});

/** Grok 的网页搜索（用例取自 paseo acp-agent.test.ts 的「reads a Grok web search query and its sources」）。 */
describe('toolItem web search', () => {
  const grok = (rawOutput: unknown, content: ToolSnapshot['content'] = null): ToolSnapshot => ({
    ...snap('search', { variant: 'WebSearch', backend: true }),
    title: 'Web search:',
    rawOutput,
    content,
  });

  it('reads the query and the deduplicated web sources from rawOutput.action', () => {
    const item = toolItem(
      grok({
        action: {
          type: 'search',
          query: 'react native onLayout nativeEvent',
          sources: [
            { type: 'url', url: 'https://reactnative.dev/docs/layoutevent' },
            { type: 'url', url: 'https://stackoverflow.com/questions/56738500', title: 'onLayout - Stack Overflow' },
            { type: 'url', url: 'https://reactnative.dev/docs/layoutevent' },
            { type: 'url', url: 'file:///etc/passwd' },
          ],
        },
        id: 'ws-1',
        status: 'completed',
      }),
    );
    expect(item).toMatchObject({
      tool: 'web-search',
      title: 'react native onLayout nativeEvent',
      info: { type: 'search', pattern: 'react native onLayout nativeEvent' },
      output: 'https://reactnative.dev/docs/layoutevent\nonLayout - Stack Overflow — https://stackoverflow.com/questions/56738500',
    });
  });

  it('records an open_page action as fetching that page', () => {
    const item = toolItem(grok({ action: { type: 'open_page', url: 'https://reactnative.dev/docs/view' }, status: 'completed' }));
    expect(item).toMatchObject({
      tool: 'web-search',
      title: 'https://reactnative.dev/docs/view',
      info: { type: 'fetch', url: 'https://reactnative.dev/docs/view' },
      output: 'https://reactnative.dev/docs/view',
    });
  });

  it('keeps a file search a plain search step', () => {
    const item = toolItem(snap('search', { pattern: 'TODO', path: 'src' }));
    expect(item.tool).toBe('other');
    expect(item.title).toBe('x');
    expect(item.info).toEqual({ type: 'search', pattern: 'TODO', path: 'src' });
  });
});

/** agy 1.5.31 的 `call_mcp_tool`：标题 `MCP Tool <工具>`、种类 execute、`rawInput` 带服务名与工具名（实测的形状）。 */
describe('agy generic MCP call', () => {
  const servers = new Set(['baocut']);
  const call = (title: string, rawInput: unknown, kind: ToolSnapshot['kind'] = 'execute'): ToolSnapshot => ({
    ...snap(kind, rawInput),
    title,
    status: 'completed',
    rawOutput: 'BAOCUT_MCP_PONG',
    content: [{ type: 'content', content: { type: 'text', text: 'BAOCUT_MCP_PONG' } }],
  });
  const ping = call('MCP Tool baocut_ping', { Arguments: {}, ServerName: 'baocut', ToolName: 'baocut_ping' });

  it('counts as an own tool only when the input names a session server and the title names the same tool', () => {
    expect(isOwnMcpTool(ping, servers)).toBe(true);
    expect(isOwnMcpTool(ping, new Set())).toBe(false);
    expect(isOwnMcpTool(call('MCP Tool create_issue', { ServerName: 'github', ToolName: 'create_issue', Arguments: {} }), servers)).toBe(false);
    expect(isOwnMcpTool(call('MCP Tool other_tool', { ServerName: 'baocut', ToolName: 'baocut_ping', Arguments: {} }), servers)).toBe(false);
    expect(isOwnMcpTool(call('MCP Tool baocut_ping', { ServerName: 'baocut', ToolName: 'baocut_ping' }, 'edit'), servers)).toBe(false);
    // 带同名键的命令不算：标题得是 `MCP Tool <工具>`。
    expect(isOwnMcpTool(call('printf hi', { command: 'printf hi', ServerName: 'baocut', ToolName: 'printf hi' }), servers)).toBe(false);
    // 1.5.14 的写法照旧。
    expect(isOwnMcpTool(call('Run mcp_baocut_baocut_ping', { toolSummary: 'x' }, 'other'), servers)).toBe(true);
  });

  it('shows as an MCP step titled <server>.<tool> with the arguments as detail', () => {
    expect(toolItem(ping)).toMatchObject({ tool: 'mcp', title: 'baocut.baocut_ping', detail: '{}', output: 'BAOCUT_MCP_PONG', exitCode: null });
    const args = call('MCP Tool videos_list', { ServerName: 'baocut', ToolName: 'videos_list', Arguments: { limit: 5 } });
    expect(toolItem(args)).toMatchObject({ tool: 'mcp', title: 'baocut.videos_list', detail: '{"limit":5}' });
    expect(toolItem(call('MCP Tool videos_list', { ServerName: 'baocut', ToolName: 'videos_list', Arguments: '{"limit":5}' })).detail).toBe('{"limit":5}');
    expect(toolItem(call('MCP Tool other_tool', { ServerName: 'baocut', ToolName: 'baocut_ping', Arguments: {} }))).toMatchObject({ tool: 'command', title: 'MCP Tool other_tool' });
  });

  it('asks as a tool approval with a server-qualified rule, not as an "MCP" command', () => {
    const issue = call('MCP Tool create_issue', { ServerName: 'github', ToolName: 'create_issue', Arguments: { title: 'x' } });
    expect(approvalOf(issue, '/w')).toEqual({
      request: { kind: 'tool', tool: 'create_issue', reason: '{"title":"x"}', files: [], server: 'github', rule: 'mcp__github__create_issue' },
      grantKey: 'tool:mcp__github__create_issue',
    });
    expect(approvalOf(ping, '/w').request).toMatchObject({ kind: 'tool', tool: 'baocut_ping', reason: null, server: 'baocut' });
  });
});
