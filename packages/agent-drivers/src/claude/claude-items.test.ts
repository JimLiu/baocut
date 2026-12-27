import { describe, expect, it } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeItemMapper, claudeToolKind, splitMcpTool, summarizeToolInput } from './claude-items.ts';

const stream = (event: Record<string, unknown>) => ({ type: 'stream_event', event, parent_tool_use_id: null }) as unknown as SDKMessage;
const assistant = (id: string, content: unknown[]) =>
  ({ type: 'assistant', message: { id, role: 'assistant', content }, parent_tool_use_id: null }) as unknown as SDKMessage;
const toolResult = (id: string, content: unknown, isError = false, toolUseResult?: unknown) =>
  ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] },
    parent_tool_use_id: null,
    tool_use_result: toolUseResult,
  }) as unknown as SDKMessage;
/** 会话线程判定工具输出是不是 unified diff 的规则（有 `@@ … @@` 块头，或同时有 `---` 与 `+++` 文件头）。 */
const looksLikeDiff = (text: string) => /^@@ .* @@/m.test(text) || (/^--- \S/m.test(text) && /^\+\+\+ \S/m.test(text));

describe('ClaudeItemMapper', () => {
  it('同一条 API 消息里的多个文字块按先后认领流式时的 id', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    const events = [
      stream({ type: 'message_start', message: { id: 'msg_1' } }),
      stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }),
      stream({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '第一' } }),
      stream({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'Bash' } }),
      stream({ type: 'content_block_start', index: 2, content_block: { type: 'text', text: '' } }),
      stream({ type: 'content_block_delta', index: 2, delta: { type: 'text_delta', text: '第二' } }),
      // CLI 每个块结束后发一条 assistant 消息，id 相同。
      assistant('msg_1', [{ type: 'text', text: '第一' }]),
      assistant('msg_1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }]),
      assistant('msg_1', [{ type: 'text', text: '第二' }]),
    ].flatMap((m) => mapper.map(m));
    const deltas = events.filter((e) => e.type === 'item.delta');
    const completed = events.filter((e) => e.type === 'item.completed');
    expect(deltas.map((d) => d.itemId)).toEqual(completed.map((c) => c.item.id));
    expect(completed.map((c) => (c.item.kind === 'agent-message' ? c.item.text : ''))).toEqual(['第一', '第二']);
    expect(events.filter((e) => e.type === 'item.started').map((e) => e.item.id)).toEqual(['toolu_1']);
    expect(mapper.openTools().map((t) => t.id)).toEqual(['toolu_1']);
  });

  it('省略了内容的思考不留空条目；没流式过的文字也照样成条', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    expect(mapper.map(assistant('msg_1', [{ type: 'thinking', thinking: '', signature: 's' }]))).toEqual([]);
    expect(mapper.map(assistant('msg_2', [{ type: 'text', text: '直接给全文' }]))).toMatchObject([
      { type: 'item.completed', item: { kind: 'agent-message', text: '直接给全文' } },
    ]);
  });

  it('工具结果：拒绝过的记 declined，中断中出错的记 interrupted；不认识的 tool_use_id 忽略', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    mapper.map(assistant('m', [
      { type: 'tool_use', id: 'a', name: 'Write', input: { file_path: '/w/a' } },
      { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'sleep 9' } },
    ]));
    mapper.declined('a');
    expect(mapper.map(toolResult('a', 'denied', true))).toMatchObject([{ item: { id: 'a', status: 'declined', exitCode: null } }]);
    mapper.interrupting();
    expect(mapper.map(toolResult('b', [{ type: 'text', text: 'Interrupted' }, { type: 'image' }], true))).toMatchObject([
      { item: { id: 'b', status: 'interrupted', exitCode: null, output: 'Interrupted\n[图片]' } },
    ]);
    expect(mapper.map(toolResult('zzz', 'x'))).toEqual([]);
  });

  describe('改文件的工具：成功时 output 是从输入合成的 unified diff', () => {
    const run = (name: string, input: Record<string, unknown>, result: unknown, isError = false, toolUseResult?: unknown) => {
      const mapper = new ClaudeItemMapper('turn_1', Date.now, '/work/video');
      const started = mapper.map(assistant('m', [{ type: 'tool_use', id: 't1', name, input }]));
      const [done] = mapper.map(toolResult('t1', result, isError, toolUseResult));
      if (done?.type !== 'item.completed' || done.item.kind !== 'tool-call') throw new Error('没有完成的工具调用');
      return { started: started[0], item: done.item };
    };

    it('Edit：一个块，旧文本记 -、新文本记 +；路径相对工作目录，detail 不变', () => {
      const { started, item } = run(
        'Edit',
        { file_path: '/work/video/notes/plan.md', old_string: '标题\n旧的一行\n', new_string: '标题\n新的一行\n补一行\n' },
        'The file /work/video/notes/plan.md has been updated successfully.',
      );
      expect(item.output).toBe(
        ['--- a/notes/plan.md', '+++ b/notes/plan.md', '@@ -0,0 +0,0 @@', '-标题', '-旧的一行', '+标题', '+新的一行', '+补一行'].join('\n'),
      );
      expect(looksLikeDiff(item.output!)).toBe(true);
      expect(item).toMatchObject({ tool: 'file-change', status: 'completed', detail: 'Edit /work/video/notes/plan.md' });
      expect(started).toMatchObject({ type: 'item.started', item: { output: null, detail: 'Edit /work/video/notes/plan.md' } });
    });

    it('结构化结果带补丁时按它拼：真实行号与上下文', () => {
      const input = { file_path: '/work/video/notes/plan.md', old_string: '旧的一行', new_string: '新的一行' };
      const structuredPatch = [
        { oldStart: 3, oldLines: 3, newStart: 3, newLines: 4, lines: [' 标题', '-旧的一行', '+新的一行', '+补一行', ' 结尾'] },
      ];
      const { item } = run('Edit', input, 'The file has been updated successfully.', false, { filePath: input.file_path, structuredPatch });
      expect(item.output).toBe(
        ['--- a/notes/plan.md', '+++ b/notes/plan.md', '@@ -3,3 +3,4 @@', ' 标题', '-旧的一行', '+新的一行', '+补一行', ' 结尾'].join('\n'),
      );
      expect(looksLikeDiff(item.output!)).toBe(true);
    });

    it('Write 覆盖带补丁时有完整的 ---/+++ 头', () => {
      const structuredPatch = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-old', '+new'] }];
      const input = { file_path: '/work/video/a.txt', content: 'new\n' };
      const { item } = run('Write', input, 'updated', false, { type: 'update', structuredPatch });
      expect(item.output).toBe(['--- a/a.txt', '+++ b/a.txt', '@@ -1,1 +1,1 @@', '-old', '+new'].join('\n'));
    });

    it('补丁为空、形状不对或指向别的文件时，回退到从输入合成', () => {
      const input = { file_path: '/work/video/a.txt', old_string: 'x', new_string: 'y' };
      const fallback = ['--- a/a.txt', '+++ b/a.txt', '@@ -0,0 +0,0 @@', '-x', '+y'].join('\n');
      const hunk = { oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+y'] };
      for (const result of [
        { structuredPatch: [] },
        { structuredPatch: [{ ...hunk, oldStart: '1' }] },
        { structuredPatch: [{ ...hunk, lines: ['x', '+y'] }] },
        { structuredPatch: 'nope' },
        { filePath: '/work/video/other.txt', structuredPatch: [hunk] },
      ]) {
        expect(run('Edit', input, 'ok', false, result).item.output).toBe(fallback);
      }
    });

    it('Write 新建：旧侧是 /dev/null，全是 + 行', () => {
      const { item } = run(
        'Write',
        { file_path: '/work/video/a.txt', content: 'one\ntwo\n' },
        'File created successfully at: /work/video/a.txt',
      );
      expect(item.output).toBe(['--- /dev/null', '+++ b/a.txt', '@@ -0,0 +1,2 @@', '+one', '+two'].join('\n'));
      expect(looksLikeDiff(item.output!)).toBe(true);
    });

    it('Write 覆盖已有文件：拿不到旧内容，只有 +++ 头与新内容；结构化结果优先于确认文字', () => {
      const input = { file_path: '/elsewhere/b.txt', content: 'x' };
      const { item } = run('Write', input, 'File created successfully at: /elsewhere/b.txt', false, { type: 'update' });
      expect(item.output).toBe(['+++ /elsewhere/b.txt', '@@ -0,0 +1,1 @@', '+x'].join('\n'));
      expect(looksLikeDiff(item.output!)).toBe(true);
    });

    it('MultiEdit：每个 edit 一个块', () => {
      const { item } = run(
        'MultiEdit',
        {
          file_path: '/work/video/c.ts',
          edits: [
            { old_string: 'a', new_string: 'b' },
            { old_string: 'c', new_string: 'd', replace_all: true },
          ],
        },
        'Applied 2 edits to /work/video/c.ts',
      );
      expect(item.output).toBe(['--- a/c.ts', '+++ b/c.ts', '@@ -0,0 +0,0 @@', '-a', '+b', '@@ -0,0 +0,0 @@', '-c', '+d'].join('\n'));
      expect(item.output!.match(/^@@ /gm)).toHaveLength(2);
    });

    it('没有工作目录时文件头用原路径', () => {
      const mapper = new ClaudeItemMapper('turn_1');
      const input = { file_path: '/w/a', old_string: 'x', new_string: 'y' };
      mapper.map(assistant('m', [{ type: 'tool_use', id: 't1', name: 'Edit', input }]));
      expect(mapper.map(toolResult('t1', 'ok'))).toMatchObject([{ item: { output: '--- /w/a\n+++ /w/a\n@@ -0,0 +0,0 @@\n-x\n+y' } }]);
    });

    it('失败时 output 是错误原文，不是 diff', () => {
      const error = '<tool_use_error>String to replace not found in file.</tool_use_error>';
      const { item } = run('Edit', { file_path: '/work/video/a.txt', old_string: 'nope', new_string: 'x' }, error, true);
      expect(item).toMatchObject({ status: 'failed', output: error });
      expect(looksLikeDiff(item.output!)).toBe(false);
    });
  });

  it('工具种类与简述', () => {
    expect(['Bash', 'Edit', 'MultiEdit', 'NotebookEdit', 'mcp__x__y', 'WebSearch', 'WebFetch', 'Task', 'Read'].map(claudeToolKind)).toEqual([
      'command', 'file-change', 'file-change', 'file-change', 'mcp', 'web-search', 'web-search', 'other', 'other',
    ]);
    expect(splitMcpTool('mcp__baocut__timeline_apply')).toEqual({ server: 'baocut', tool: 'timeline_apply' });
    expect(splitMcpTool('Bash')).toBeNull();
    expect(summarizeToolInput('Grep', { pattern: 'TODO', path: 'src' })).toBe('TODO · src');
    expect(summarizeToolInput('TodoWrite', {})).toBe('TodoWrite');
    expect(summarizeToolInput('Skill', { skill: 'pdf' })).toBe('Skill pdf');
  });

  it('BaoCut 的内置浏览器工具带 browser 事实；别的 MCP 服务器上同名的工具不算', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    const started = mapper.map(
      assistant('m', [
        { type: 'tool_use', id: 'b1', name: 'mcp__baocut__browser_read', input: { url: 'https://example.com/a' } },
        { type: 'tool_use', id: 'b2', name: 'mcp__baocut__browser_snapshot', input: { tab: 'web_1' } },
        { type: 'tool_use', id: 'b3', name: 'mcp__other__browser_read', input: { url: 'https://example.com/a' } },
      ]),
    );
    expect(started.map((e) => (e.type === 'item.started' && e.item.kind === 'tool-call' ? (e.item.info ?? null) : 'x'))).toEqual([
      { type: 'browser', op: 'read', url: 'https://example.com/a' },
      { type: 'browser', op: 'snapshot', tab: 'web_1' },
      null,
    ]);
  });

  it('内置浏览器工具完成时从 tool_result 的完整文本补上 barrier 与开出来的标签；失败时不补', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    mapper.map(
      assistant('m', [
        { type: 'tool_use', id: 'o', name: 'mcp__baocut__browser_open', input: { url: 'https://example.com/' } },
        { type: 'tool_use', id: 'x', name: 'mcp__baocut__browser_open', input: { url: 'https://example.com/' } },
      ]),
    );
    const long = 'x'.repeat(40_000);
    const text = JSON.stringify({ tab: 'web_7', url: 'https://example.com/login', title: 'Sign in', barrier: 'login', snapshot: { text: long } });
    expect(mapper.map(toolResult('o', [{ type: 'text', text }]))).toMatchObject([
      { item: { info: { type: 'browser', op: 'open', url: 'https://example.com/', tab: 'web_7', barrier: 'login' } } },
    ]);
    const [failed] = mapper.map(toolResult('x', JSON.stringify({ error: { code: 'BROWSER_NO_HOST' } }), true));
    expect(failed?.type === 'item.completed' && failed.item.kind === 'tool-call' ? failed.item.info : null).toEqual({
      type: 'browser',
      op: 'open',
      url: 'https://example.com/',
    });
  });

  it('结构化事实：读的行、搜的模式、取的网址、子智能体；完成时补上命中数与 HTTP 状态，出错时不补', () => {
    const mapper = new ClaudeItemMapper('turn_1', () => Date.UTC(2026, 0, 1));
    const started = mapper.map(
      assistant('m', [
        { type: 'tool_use', id: 'r', name: 'Read', input: { file_path: '/w/a.ts', offset: 10, limit: 50 } },
        { type: 'tool_use', id: 'r0', name: 'Read', input: { file_path: '/w/b.ts', offset: 0 } },
        { type: 'tool_use', id: 'g', name: 'Grep', input: { pattern: 'cut', path: 'src' } },
        { type: 'tool_use', id: 'f', name: 'WebFetch', input: { url: 'https://x.test/a', prompt: 'p' } },
        { type: 'tool_use', id: 's', name: 'WebSearch', input: { query: 'ffmpeg loudnorm' } },
        { type: 'tool_use', id: 't', name: 'Task', input: { description: 'Find captions', subagent_type: 'Explore', prompt: 'p' } },
        { type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } },
      ]),
    );
    expect(started.map((e) => (e.type === 'item.started' && e.item.kind === 'tool-call' ? (e.item.info ?? null) : 'x'))).toEqual([
      { type: 'read', path: '/w/a.ts', offset: 10, limit: 50 },
      { type: 'read', path: '/w/b.ts' },
      { type: 'search', pattern: 'cut', path: 'src' },
      { type: 'fetch', url: 'https://x.test/a' },
      { type: 'search', pattern: 'ffmpeg loudnorm' },
      { type: 'subAgent', agentType: 'Explore', description: 'Find captions', prompt: 'p', state: 'running', startedAt: '2026-01-01T00:00:00.000Z' },
      null,
    ]);
    expect(mapper.map(toolResult('g', 'a.ts', false, { mode: 'content', numFiles: 2, numMatches: 0, filenames: [] }))).toMatchObject([
      { item: { info: { type: 'search', pattern: 'cut', path: 'src', files: 2, matches: 0 } } },
    ]);
    expect(mapper.map(toolResult('f', 'gone', false, { code: 404, codeText: 'Not Found', bytes: 9 }))).toMatchObject([
      { item: { info: { type: 'fetch', url: 'https://x.test/a', status: 404 } } },
    ]);
    expect(mapper.map(toolResult('s', 'boom', true, { numFiles: 3 }))).toMatchObject([
      { item: { status: 'failed', info: { type: 'search', pattern: 'ffmpeg loudnorm' } } },
    ]);
    const [read] = mapper.map(toolResult('r', 'text', false, 'not an object'));
    expect(read?.type === 'item.completed' && read.item.kind === 'tool-call' ? read.item.info : null).toEqual({
      type: 'read',
      path: '/w/a.ts',
      offset: 10,
      limit: 50,
    });
  });

  it('子智能体的工具调用与说的话挂在父级 Task 下，再派的也挂在最外层；思考与流式不进；父级结束时没结果的子步骤记 interrupted', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    const child = (msg: SDKMessage, parent: string) => ({ ...msg, parent_tool_use_id: parent }) as unknown as SDKMessage;
    mapper.map(assistant('m', [{ type: 'tool_use', id: 'task', name: 'Task', input: { description: 'Find captions', prompt: 'p' } }]));

    expect(mapper.map(child(stream({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }), 'task'))).toEqual([]);
    const started = mapper.map(
      child(
        assistant('c1', [
          { type: 'thinking', thinking: 'hmm' },
          { type: 'text', text: 'Looking around' },
          { type: 'tool_use', id: 'c_grep', name: 'Grep', input: { pattern: 'caption' } },
          { type: 'tool_use', id: 'c_task', name: 'Task', input: { description: 'Nested', prompt: 'p' } },
        ]),
        'task',
      ),
    );
    expect(started).toMatchObject([
      { type: 'item.completed', item: { kind: 'agent-message', id: 'c1/text-0', text: 'Looking around', parentId: 'task' } },
      { type: 'item.started', item: { id: 'c_grep', parentId: 'task', info: { type: 'search', pattern: 'caption' } } },
      { type: 'item.started', item: { id: 'c_task', parentId: 'task' } },
    ]);
    // 子智能体再派的只是它的一步：不记状态。
    expect(started[2]?.type === 'item.started' && started[2].item.kind === 'tool-call' && started[2].item.info).not.toHaveProperty('state');
    // 同一条原生消息的下一帧：话的编号接着排。
    expect(mapper.map(child(assistant('c1', [{ type: 'text', text: 'Found two' }]), 'task'))).toMatchObject([
      { item: { kind: 'agent-message', id: 'c1/text-1', parentId: 'task' } },
    ]);
    expect(
      mapper.map(child(assistant('c2', [{ type: 'tool_use', id: 'cc_read', name: 'Read', input: { file_path: '/w/a.srt' } }]), 'c_task')),
    ).toMatchObject([{ item: { id: 'cc_read', parentId: 'task' } }]);
    expect(mapper.map(child(toolResult('c_grep', 'a.srt', false, { numFiles: 1 }), 'task'))).toMatchObject([
      { type: 'item.completed', item: { id: 'c_grep', parentId: 'task', status: 'completed', info: { files: 1 } } },
    ]);
    expect(mapper.map(child(toolResult('c_task', 'done'), 'task'))).toMatchObject([{ item: { id: 'c_task', status: 'completed' } }]);

    const parentDone = mapper.map(toolResult('task', 'Found it'));
    expect(parentDone).toMatchObject([
      { item: { id: 'task', status: 'completed' } },
      { item: { id: 'cc_read', parentId: 'task', status: 'interrupted' } },
    ]);
    expect(parentDone[0]?.type === 'item.completed' && parentDone[0].item).not.toHaveProperty('parentId');
    expect(mapper.openTools()).toEqual([]);
    // 父级已经结束：之后到的子智能体帧不认识，不进时间线。
    expect(mapper.map(child(assistant('c3', [{ type: 'tool_use', id: 'late', name: 'Bash', input: { command: 'ls' } }]), 'task'))).toEqual([]);
  });
  it('子智能体用 SubagentHandback 交回结论：当成它说的一段话，不是一步工具；没写结论的不留空条目', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    const child = (msg: SDKMessage) => ({ ...msg, parent_tool_use_id: 'task' }) as unknown as SDKMessage;
    const handback = (id: string, message: unknown) => assistant(`m_${id}`, [{ type: 'tool_use', id, name: 'SubagentHandback', input: { message } }]);
    mapper.map(assistant('m', [{ type: 'tool_use', id: 'task', name: 'Agent', input: { description: 'Find captions', prompt: 'p' } }]));
    expect(mapper.map(child(handback('h1', ' Two files need captions.\n')))).toEqual([
      expect.objectContaining({
        type: 'item.completed',
        item: { kind: 'agent-message', id: 'm_h1/text-0', text: 'Two files need captions.', parentId: 'task' },
      }),
    ]);
    expect(mapper.map(child(toolResult('h1', 'Delivered to the coordinator.')))).toEqual([]);
    expect(mapper.map(child(handback('h2', '')))).toEqual([]);
    expect(mapper.openTools().map((item) => item.id)).toEqual(['task']);
  });

  it('交给子智能体的那一步：前台跑完带上用量与模型，出错带上原因，交到后台的不算结束、也不打断它的子步骤', () => {
    const now = () => Date.UTC(2026, 0, 1, 0, 0, 5);
    const task = (id: string, input: Record<string, unknown>) => assistant(`m_${id}`, [{ type: 'tool_use', id, name: 'Agent', input }]);
    const child = (msg: SDKMessage, parent: string) => ({ ...msg, parent_tool_use_id: parent }) as unknown as SDKMessage;

    const fg = new ClaudeItemMapper('turn_1', now);
    fg.map(task('a', { description: 'Draft', subagent_type: 'general-purpose', prompt: 'Write it' }));
    expect(
      fg.map(
        toolResult('a', [{ type: 'text', text: 'All done' }, { type: 'text', text: 'agentId: x\n<usage>total_tokens: 1200</usage>' }], false, {
          status: 'completed',
          agentId: 'x',
          resolvedModel: 'claude-x',
          totalTokens: 1200,
          totalToolUseCount: 7,
          content: [{ type: 'text', text: 'All done' }],
        }),
      ),
    ).toMatchObject([
      {
        item: {
          status: 'completed',
          info: { state: 'completed', endedAt: '2026-01-01T00:00:05.000Z', tokens: 1200, toolUses: 7, model: 'claude-x', prompt: 'Write it', result: 'All done' },
        },
      },
    ]);
    fg.map(task('f', { description: 'Fail' }));
    expect(fg.map(toolResult('f', 'Agent crashed', true))).toMatchObject([
      { item: { status: 'failed', info: { state: 'failed', error: 'Agent crashed' } } },
    ]);

    const bg = new ClaudeItemMapper('turn_1', now);
    bg.map(task('b', { description: 'Shoot G1', prompt: 'p', run_in_background: true }));
    bg.map(child(assistant('c', [{ type: 'tool_use', id: 'b_read', name: 'Read', input: { file_path: '/w/a' } }]), 'b'));
    const launched = bg.map(
      toolResult('b', 'Async agent launched. agentId: x (internal, never quote)', false, { isAsync: true, status: 'async_launched', agentId: 'x', resolvedModel: 'claude-x' }),
    );
    expect(launched).toHaveLength(1);
    expect(launched).toMatchObject([{ item: { id: 'b', status: 'completed', output: null, info: { background: true, state: 'running', model: 'claude-x' } } }]);
    expect(bg.openTools().map((t) => t.id)).toEqual(['b_read']);
  });

  it('adopt 认下的根：后台子智能体的记录照样挂在那一步下', () => {
    const mapper = new ClaudeItemMapper('turn_1');
    mapper.adopt('b');
    const child = (msg: SDKMessage) => ({ ...msg, parent_tool_use_id: 'b' }) as unknown as SDKMessage;
    expect(
      mapper.map(child(assistant('c', [{ type: 'text', text: 'On it' }, { type: 'tool_use', id: 'b_bash', name: 'Bash', input: { command: 'ls' } }]))),
    ).toMatchObject([
      { type: 'item.completed', item: { kind: 'agent-message', parentId: 'b', text: 'On it' } },
      { type: 'item.started', item: { id: 'b_bash', parentId: 'b' } },
    ]);
    expect(mapper.map(child(toolResult('b_bash', 'a.mp4')))).toMatchObject([{ item: { id: 'b_bash', parentId: 'b', status: 'completed' } }]);
    // 记录开头那条交给它的话（字符串内容）不是工具结果，不进。
    expect(mapper.map(child({ type: 'user', message: { role: 'user', content: 'Shoot G1' } } as unknown as SDKMessage))).toEqual([]);
  });
});
