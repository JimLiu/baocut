import { describe, expect, it } from 'vitest';
import { mapCodexItem, unwrapShell } from './map-item.ts';

describe('unwrapShell', () => {
  it('去掉登录 shell 的外壳', () => {
    expect(unwrapShell(`/bin/zsh -lc 'ls -la'`)).toBe('ls -la');
    expect(unwrapShell(`/bin/bash -lc 'echo '\\''hi'\\'''`)).toBe(`echo 'hi'`);
    expect(unwrapShell(`/bin/zsh -lc "echo \\"x\\""`)).toBe('echo "x"');
  });

  it('不是一整段被包住的命令原样返回', () => {
    expect(unwrapShell('ls -la')).toBe('ls -la');
    expect(unwrapShell(`bash -c 'a' && 'b'`)).toBe(`bash -c 'a' && 'b'`);
  });
});

describe('mapCodexItem', () => {
  it('命令的标题是里面那条命令，详情保留原文与目录', () => {
    const item = mapCodexItem({
      type: 'commandExecution',
      id: 'i1',
      command: `/bin/zsh -lc 'cat README.md'`,
      cwd: '/tmp/demo',
      status: 'completed',
      aggregatedOutput: '# Demo',
      exitCode: 0,
      durationMs: 12,
    } as never);
    expect(item).toMatchObject({
      kind: 'tool-call',
      tool: 'command',
      title: 'cat README.md',
      detail: `/bin/zsh -lc 'cat README.md'\ncwd: /tmp/demo`,
      status: 'completed',
      exitCode: 0,
    });
  });

  it('生图条目带原生侧保存的位置；还没保存或旧版本没有这个字段时为 null', () => {
    const savedPath = '/Users/me/.codex/generated_images/thread/image.png';
    expect(mapCodexItem({ type: 'imageGeneration', id: 'i1', status: 'completed', savedPath } as never)).toEqual({
      kind: 'generated-image',
      id: 'i1',
      status: 'completed',
      path: savedPath,
    });
    expect(mapCodexItem({ type: 'imageGeneration', id: 'i2', status: 'generating', savedPath: null } as never)).toMatchObject({ status: 'running', path: null });
    expect(mapCodexItem({ type: 'imageGeneration', id: 'i3', status: 'completed' } as never)).toMatchObject({ status: 'completed', path: null });
  });

  it('网页搜索带查询词作结构化事实', () => {
    expect(mapCodexItem({ type: 'webSearch', id: 'w1', query: 'ffmpeg loudnorm' } as never)).toMatchObject({
      tool: 'web-search',
      info: { type: 'search', pattern: 'ffmpeg loudnorm' },
    });
    expect(mapCodexItem({ type: 'webSearch', id: 'w2', query: '' } as never)).not.toHaveProperty('info');
  });
});

describe('mapCodexItem：自己不带状态的条目', () => {
  it('网页搜索：结果写成标题与网址，去重；不是网页地址的不要；没给结果时为 null', () => {
    const search = (results: unknown) => mapCodexItem({ type: 'webSearch', id: 'w1', query: 'srt', results } as never);
    expect(
      search([
        { type: 'text_result', url: 'https://a.example/x', title: ' SRT \n format ' },
        { url: 'https://a.example/x', title: 'Again' },
        { url: 'https://b.example/' },
        { url: 'javascript:alert(1)', title: 'No' },
        null,
      ]),
    ).toMatchObject({ output: 'SRT format\nhttps://a.example/x\n\nhttps://b.example/', status: 'completed' });
    expect(search(null)).toMatchObject({ output: null });
    expect(mapCodexItem({ type: 'webSearch', id: 'w1', query: '' }, true)).toMatchObject({ output: null, status: 'running' });
  });

  it('智能体自己等一会儿：一步工具，标题写等多久；完成的通知到了才算等完', () => {
    const sleep = (durationMs: unknown, inFlight = false) => mapCodexItem({ type: 'sleep', id: 's1', durationMs } as never, inFlight);
    expect(sleep(303_000, true)).toMatchObject({ kind: 'tool-call', tool: 'other', title: 'sleep 5m 3s', status: 'running' });
    expect(sleep(303_000)).toMatchObject({ status: 'completed' });
    expect([500, 45_000, 60_000, 7_800_000, 7_200_000, undefined].map((ms) => (sleep(ms) as { title: string }).title)).toEqual([
      'sleep <1s',
      'sleep 45s',
      'sleep 1m',
      'sleep 2h 10m',
      'sleep 2h',
      'sleep',
    ]);
  });
});

describe('mapCodexItem：内置浏览器工具', () => {
  it('完成时从 result.content 补上 barrier 与开出来的标签；别的服务器、出错时不补', () => {
    const text = JSON.stringify({ tab: 'web_7', url: 'https://example.com/login', title: 'Sign in', barrier: 'login', snapshot: { text: 'x'.repeat(40_000) } });
    const base = { type: 'mcpToolCall', id: 'm1', server: 'baocut', tool: 'browser_open', arguments: { url: 'https://example.com/' }, status: 'completed' };
    expect(mapCodexItem({ ...base, result: { content: [{ type: 'text', text }] }, error: null } as never)).toMatchObject({
      info: { type: 'browser', op: 'open', url: 'https://example.com/', tab: 'web_7', barrier: 'login' },
    });
    expect(mapCodexItem({ ...base, status: 'inProgress', result: null, error: null } as never)).toMatchObject({
      info: { type: 'browser', op: 'open', url: 'https://example.com/' },
    });
    expect(mapCodexItem({ ...base, status: 'failed', result: null, error: { message: 'boom' } } as never)).toMatchObject({
      info: { type: 'browser', op: 'open', url: 'https://example.com/' },
    });
    expect(mapCodexItem({ ...base, server: 'other', result: { content: [{ type: 'text', text }] }, error: null } as never)).not.toHaveProperty('info');
  });
});
