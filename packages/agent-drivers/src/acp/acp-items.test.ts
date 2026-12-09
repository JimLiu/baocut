import { describe, expect, it } from 'vitest';
import { toolItem, type ToolSnapshot } from './acp-items.ts';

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
