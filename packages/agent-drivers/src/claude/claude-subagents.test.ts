import { describe, expect, it } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { silentLogger, type AgentEvent } from '@baocut/harness';
import { ClaudeItemMapper } from './claude-items.ts';
import { ClaudeSubagents, type SubagentTranscriptMessage } from './claude-subagents.ts';

const NOW = Date.UTC(2026, 0, 1);
const assistant = (id: string, content: unknown[]) =>
  ({ type: 'assistant', message: { id, role: 'assistant', content }, parent_tool_use_id: null }) as unknown as SDKMessage;
const toolResult = (id: string, content: string, toolUseResult?: unknown) =>
  ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] },
    parent_tool_use_id: null,
    tool_use_result: toolUseResult,
  }) as unknown as SDKMessage;
const task = (subtype: string, fields: Record<string, unknown>) =>
  ({ type: 'system', subtype, uuid: 'u', session_id: 's', ...fields }) as unknown as Parameters<ClaudeSubagents['system']>[0];
const usage = (total_tokens: number, tool_uses: number) => ({ total_tokens, tool_uses, duration_ms: 1 });
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

/** 一个会话：回合的映射器 + 子智能体登记，读记录用假的（按 agentId 给一份会变长的记录）。 */
function setup() {
  const events: AgentEvent[] = [];
  const transcripts = new Map<string, SubagentTranscriptMessage[]>();
  const reads: Array<{ agentId: string; offset: number }> = [];
  const subagents = new ClaudeSubagents({
    emit: (event) => events.push(event),
    read: async (_sessionId, agentId, offset) => {
      reads.push({ agentId, offset });
      return (transcripts.get(agentId) ?? []).slice(offset);
    },
    sessionId: () => 'session_1',
    log: silentLogger,
    cwd: '/w',
    now: () => NOW,
  });
  const mappers = new Map<string, ClaudeItemMapper>();
  const turn = (message: SDKMessage, turnId = 'turn_1') => {
    let mapper = mappers.get(turnId);
    if (!mapper) mappers.set(turnId, (mapper = new ClaudeItemMapper(turnId, () => NOW, '/w')));
    const mapped = mapper.map(message);
    events.push(...mapped);
    subagents.observe(turnId, mapped, message);
  };
  const patches = () => events.flatMap((e) => (e.type === 'subagent.updated' ? [e.patch] : []));
  return { events, transcripts, reads, subagents, turn, patches };
}

describe('ClaudeSubagents', () => {
  it('后台子智能体：交出去之后从原生记录里接着读步骤与话，结束时读完，最后说的话是结论', async () => {
    const s = setup();
    s.turn(assistant('m', [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'Shoot G1', prompt: 'p', run_in_background: true } }]));
    s.subagents.system(task('task_started', { task_id: 'agent_1', tool_use_id: 'b', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Shoot the G1 sample' }));
    s.transcripts.set('agent_1', [
      { type: 'user', message: { role: 'user', content: 'Shoot the G1 sample' } },
      { type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: 'Starting' }, { type: 'tool_use', id: 'b_bash', name: 'Bash', input: { command: 'ls' } }] } },
    ]);
    s.turn(toolResult('b', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'agent_1' }));
    await flush();

    expect(s.patches()[0]).toEqual({ state: 'running', background: true, prompt: 'Shoot the G1 sample' });
    expect(s.events.filter((e) => e.type === 'item.started' || e.type === 'item.completed').slice(-2)).toMatchObject([
      { type: 'item.completed', turnId: 'turn_1', item: { kind: 'agent-message', id: 'a1/text-0', text: 'Starting', parentId: 'b' } },
      { type: 'item.started', turnId: 'turn_1', item: { id: 'b_bash', parentId: 'b', status: 'running' } },
    ]);

    // 进展：补用量，接着上次读到的地方读。
    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b_bash', content: 'g1.mp4' }] } },
      { type: 'assistant', message: { id: 'a2', content: [{ type: 'tool_use', id: 'b_read', name: 'Read', input: { file_path: '/w/g1.srt' } }] } },
    );
    s.subagents.system(task('task_progress', { task_id: 'agent_1', tool_use_id: 'b', description: 'Shoot G1', usage: usage(900, 1) }));
    await flush();
    expect(s.patches().at(-1)).toEqual({ tokens: 900, toolUses: 1 });
    expect(s.reads.at(-1)).toEqual({ agentId: 'agent_1', offset: 2 });
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'item.completed', item: expect.objectContaining({ id: 'b_bash', status: 'completed' }) }));

    // 结束：先把最后一段读完，还开着的步骤记 interrupted，最后说的话当结论。
    s.transcripts.get('agent_1')!.push({ type: 'assistant', message: { id: 'a3', content: [{ type: 'text', text: 'G1 is ready.' }] } });
    s.subagents.system(task('task_notification', { task_id: 'agent_1', tool_use_id: 'b', status: 'completed', summary: 'done', output_file: '/tmp/x', usage: usage(1500, 2) }));
    await flush();
    const tail = s.events.slice(-3);
    expect(tail).toMatchObject([
      { type: 'item.completed', item: { kind: 'agent-message', text: 'G1 is ready.', parentId: 'b' } },
      { type: 'item.completed', item: { id: 'b_read', status: 'interrupted' } },
      {
        type: 'subagent.updated',
        itemId: 'b',
        patch: { state: 'completed', endedAt: '2026-01-01T00:00:00.000Z', tokens: 1500, toolUses: 2, result: 'G1 is ready.' },
      },
    ]);

    // 结束之后的进展不再读、不再报。
    const count = s.events.length;
    s.subagents.system(task('task_progress', { task_id: 'agent_1', usage: usage(2000, 3) }));
    await flush();
    expect(s.events).toHaveLength(count);
  });

  it('前台子智能体：task_started 先到也补得上；用量随进展补；那一步拿到结果就结束，之后的通知不再报', async () => {
    const s = setup();
    s.subagents.system(task('task_started', { task_id: 'agent_2', tool_use_id: 'f', description: 'Find', task_type: 'local_agent', prompt: 'Find captions' }));
    expect(s.patches()).toEqual([]);
    s.turn(assistant('m', [{ type: 'tool_use', id: 'f', name: 'Task', input: { description: 'Find', prompt: 'Find captions' } }]));
    expect(s.patches()).toEqual([{ state: 'running', prompt: 'Find captions' }]);
    s.subagents.system(task('task_progress', { task_id: 'agent_2', usage: usage(300, 2) }));
    expect(s.patches().at(-1)).toEqual({ tokens: 300, toolUses: 2 });

    s.turn(toolResult('f', 'Found 3', { status: 'completed', totalTokens: 400, totalToolUseCount: 3 }));
    s.subagents.system(task('task_notification', { task_id: 'agent_2', tool_use_id: 'f', status: 'completed', summary: '', output_file: '' }));
    await flush();
    expect(s.patches()).toHaveLength(2);
    // 前台的不读记录：它的帧随回合转发过来。
    expect(s.reads).toEqual([]);
  });

  it('失败带上原因；不是子智能体的任务不管；进程没了还在跑的记为停止，之后读到的不再写', async () => {
    const s = setup();
    s.subagents.system(task('task_started', { task_id: 'sh_1', tool_use_id: 'sh', description: 'npm test', task_type: 'local_bash' }));
    s.turn(assistant('m', [{ type: 'tool_use', id: 'sh', name: 'Bash', input: { command: 'npm test', run_in_background: true } }]));
    expect(s.patches()).toEqual([]);

    s.turn(assistant('m2', [{ type: 'tool_use', id: 'x', name: 'Agent', input: { description: 'Fails', run_in_background: true } }]));
    s.subagents.system(task('task_started', { task_id: 'agent_x', tool_use_id: 'x', description: 'Fails', task_type: 'local_agent', is_backgrounded: true }));
    s.subagents.system(task('task_updated', { task_id: 'agent_x', patch: { status: 'failed', error: 'Rate limited' } }));
    s.subagents.system(task('task_notification', { task_id: 'agent_x', tool_use_id: 'x', status: 'failed', summary: 'Agent failed', output_file: '' }));
    await flush();
    expect(s.patches().at(-1)).toEqual({ state: 'failed', endedAt: '2026-01-01T00:00:00.000Z', error: 'Rate limited' });

    s.turn(assistant('m3', [{ type: 'tool_use', id: 'y', name: 'Agent', input: { description: 'Runs', run_in_background: true } }]));
    s.transcripts.set('agent_y', [
      { type: 'assistant', message: { id: 'y1', content: [{ type: 'tool_use', id: 'y_bash', name: 'Bash', input: { command: 'sleep 9' } }] } },
    ]);
    s.subagents.system(task('task_started', { task_id: 'agent_y', tool_use_id: 'y', description: 'Runs', task_type: 'local_agent', is_backgrounded: true }));
    await flush();
    s.transcripts.get('agent_y')!.push({ type: 'assistant', message: { id: 'y2', content: [{ type: 'text', text: 'late' }] } });
    s.subagents.system(task('task_progress', { task_id: 'agent_y', usage: usage(10, 1) }));
    s.subagents.reset();
    await flush();
    expect(s.events.slice(-2)).toMatchObject([
      { type: 'item.completed', item: { id: 'y_bash', status: 'interrupted' } },
      { type: 'subagent.updated', itemId: 'y', patch: { state: 'stopped', endedAt: '2026-01-01T00:00:00.000Z' } },
    ]);
    expect(s.events.some((e) => e.type === 'item.completed' && e.item.kind === 'agent-message' && e.item.text === 'late')).toBe(false);
  });

  it('结束通知先于记录落盘：隔一会儿再读，等到它收尾的回复再报结论，没拿到结果的步骤不误记为中断', async () => {
    const s = setup();
    s.turn(assistant('m', [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'Shoot G1', prompt: 'p', run_in_background: true } }]));
    s.subagents.system(task('task_started', { task_id: 'agent_1', tool_use_id: 'b', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Shoot' }));
    s.transcripts.set('agent_1', [
      { type: 'user', message: { role: 'user', content: 'Shoot' } },
      { type: 'assistant', message: { id: 'a1', stop_reason: 'tool_use', content: [{ type: 'text', text: 'Rendering' }] } },
      { type: 'assistant', message: { id: 'a1', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'b_bash', name: 'Bash', input: { command: 'render' } }] } },
    ]);
    s.turn(toolResult('b', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'agent_1' }));
    s.subagents.system(task('task_notification', { task_id: 'agent_1', tool_use_id: 'b', status: 'completed', summary: 'G1 is ready.', output_file: '' }));
    await flush();
    expect(s.patches().some((p) => p.state === 'completed')).toBe(false);

    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b_bash', content: 'ok' }] } },
      { type: 'assistant', message: { id: 'a2', stop_reason: 'end_turn', content: [{ type: 'text', text: 'G1 is ready.' }] } },
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(s.patches().at(-1)).toMatchObject({ state: 'completed', result: 'G1 is ready.' });
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'item.completed', item: expect.objectContaining({ id: 'b_bash', status: 'completed' }) }));
    expect(s.events.some((e) => e.type === 'item.completed' && e.item.kind === 'tool-call' && e.item.id === 'b_bash' && e.item.status === 'interrupted')).toBe(false);
  });

  it('用 SubagentHandback 交回结论的：交回就是收尾，结论取交回的话；交回没成功时接着等', async () => {
    for (const failed of [false, true]) {
      const s = setup();
      s.turn(assistant('m', [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'Shoot G1', prompt: 'p', run_in_background: true } }]));
      s.subagents.system(task('task_started', { task_id: 'agent_1', tool_use_id: 'b', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Shoot' }));
      const handback = (id: string, message: string) => ({
        type: 'assistant' as const,
        message: { id: `m_${id}`, stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name: 'SubagentHandback', input: { message } }] },
      });
      const answered = (id: string, is_error: boolean) => ({
        type: 'user' as const,
        message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x', is_error }] },
      });
      s.transcripts.set('agent_1', [
        { type: 'user', message: { role: 'user', content: 'Shoot' } },
        { type: 'assistant', message: { id: 'a1', stop_reason: 'tool_use', content: [{ type: 'text', text: 'Rendering' }] } },
        handback('h1', 'G1 is ready.'),
        answered('h1', failed),
      ]);
      s.turn(toolResult('b', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'agent_1' }));
      s.subagents.system(task('task_notification', { task_id: 'agent_1', tool_use_id: 'b', status: 'completed', summary: 'Shoot G1', output_file: '' }));
      await flush();
      if (failed) {
        expect(s.patches().some((p) => p.state === 'completed')).toBe(false);
        s.transcripts.get('agent_1')!.push(handback('h2', 'G1 is ready.'), answered('h2', false));
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      expect(s.patches().at(-1)).toMatchObject({ state: 'completed', result: 'G1 is ready.' });
      expect(s.events.some((e) => e.type === 'item.started' && e.item.kind === 'tool-call' && e.item.id.startsWith('h'))).toBe(false);
    }
  });

  // 消息形状按 CLI 2.1.337 实测（issue 166）：续跑同一个 task_id、新的 run_id，task_* 带这次 SendMessage 的 tool_use_id，记录接着写在同一个文件里。
  it('SendMessage 续跑停下的子智能体：那一步记成后台子智能体，只画这一次运行；原来那一步不动', async () => {
    const s = setup();
    s.turn(assistant('m', [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'Shoot G1', prompt: 'Shoot', run_in_background: true } }]));
    s.subagents.system(task('task_started', { task_id: 'agent_1', run_id: 'r1', tool_use_id: 'b', description: 'Shoot G1', subagent_type: 'general-purpose', task_type: 'local_agent', is_backgrounded: true, prompt: 'Shoot the G1 sample' }));
    s.transcripts.set('agent_1', [
      { type: 'user', message: { role: 'user', content: 'Shoot the G1 sample' } },
      { type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: 'G1 is ready.' }] } },
    ]);
    s.turn(toolResult('b', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'agent_1' }));
    s.subagents.system(task('task_notification', { task_id: 'agent_1', run_id: 'r1', tool_use_id: 'b', status: 'completed', summary: 'G1 is ready.', output_file: '', usage: usage(100, 0) }));
    await flush();
    const before = s.events.filter((e) => e.type === 'subagent.updated' && e.itemId === 'b').length;

    // 下一轮：主智能体用 SendMessage 续跑它。
    s.turn(assistant('m2', [{ type: 'tool_use', id: 's', name: 'SendMessage', input: { to: 'agent_1', summary: 'Shoot G2 too', message: 'Also shoot G2' } }]), 'turn_2');
    s.subagents.system(task('task_started', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 's', description: 'Shoot G1', subagent_type: 'general-purpose', task_type: 'local_agent', is_backgrounded: true, prompt: 'Also shoot G2' }));
    expect(s.events.at(-1)).toEqual({
      type: 'subagent.updated',
      turnId: 'turn_2',
      itemId: 's',
      patch: { state: 'running', background: true, startedAt: '2026-01-01T00:00:00.000Z', description: 'Shoot G1', agentType: 'general-purpose', prompt: 'Also shoot G2' },
    });
    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: 'The coordinator sent a message while you were working:\nAlso shoot   G2\n\nAddress this before completing your current task.' } },
      { type: 'assistant', message: { id: 'a2', content: [{ type: 'tool_use', id: 's_bash', name: 'Bash', input: { command: 'render g2' } }] } },
    );
    s.turn(toolResult('s', '{"success":true,"message":"Resuming agent a1"}', { success: true, resumedAgentId: 'agent_1', revivedAgentId: 'agent_1' }), 'turn_2');
    await flush();
    // 只有这一次运行的步骤，挂在 SendMessage 那一步下；上一次运行说的话不重画。
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'item.started', turnId: 'turn_2', item: expect.objectContaining({ id: 's_bash', parentId: 's' }) }));
    expect(s.events.some((e) => e.type === 'item.completed' && e.item.kind === 'agent-message' && e.item.parentId === 's' && e.item.text === 'G1 is ready.')).toBe(false);

    // 进展与结束都带这次 SendMessage 的 tool_use_id；task_updated 只有 task_id，也认到这一步。
    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 's_bash', content: 'g2.mp4' }] } },
      { type: 'assistant', message: { id: 'a3', content: [{ type: 'text', text: 'G2 is ready.' }] } },
    );
    s.subagents.system(task('task_progress', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 's', description: 'Running', usage: usage(300, 1) }));
    s.subagents.system(task('task_updated', { task_id: 'agent_1', run_id: 'r2', patch: { status: 'completed' } }));
    s.subagents.system(task('task_notification', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 's', status: 'completed', summary: 'G2 is ready.', output_file: '', usage: usage(400, 1) }));
    await flush();
    expect(s.events.filter((e) => e.type === 'subagent.updated' && e.itemId === 's').at(-1)).toMatchObject({
      turnId: 'turn_2',
      patch: { state: 'completed', tokens: 400, toolUses: 1, result: 'G2 is ready.' },
    });
    expect(s.events).toContainEqual(expect.objectContaining({ type: 'item.completed', item: expect.objectContaining({ id: 's_bash', status: 'completed' }) }));
    expect(s.events.filter((e) => e.type === 'subagent.updated' && e.itemId === 'b')).toHaveLength(before);
  });

  it('BaoCut 重启后续跑：认得出 SendMessage 那一步；交给它的话还没写进记录时先不画，写进去之后再读', async () => {
    const s = setup();
    s.turn(assistant('m', [{ type: 'tool_use', id: 's', name: 'SendMessage', input: { to: 'agent_1', message: 'Also shoot G2' } }]));
    s.transcripts.set('agent_1', [
      { type: 'user', message: { role: 'user', content: 'Shoot the G1 sample' } },
      { type: 'assistant', message: { id: 'a1', content: [{ type: 'tool_use', id: 'old_bash', name: 'Bash', input: { command: 'render g1' } }] } },
    ]);
    s.subagents.system(task('task_started', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 's', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Also shoot G2' }));
    await flush();
    expect(s.events.some((e) => e.type === 'item.started' && e.item.kind === 'tool-call' && e.item.parentId === 's')).toBe(false);

    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Also shoot G2' }] } },
      { type: 'assistant', message: { id: 'a2', content: [{ type: 'tool_use', id: 'new_bash', name: 'Bash', input: { command: 'render g2' } }] } },
    );
    s.subagents.system(task('task_progress', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 's', description: 'Running', usage: usage(10, 1) }));
    await flush();
    const children = s.events.flatMap((e) => (e.type === 'item.started' && e.item.kind === 'tool-call' && e.item.parentId === 's' ? [e.item.id] : []));
    expect(children).toEqual(['new_bash']);
    expect(s.reads.at(-1)).toEqual({ agentId: 'agent_1', offset: 0 });
  });

  it('发给在跑的子智能体的话没赶上：CLI 带着它在原来那一步上接着跑，那一步重新在跑、记录接着读，上一次的结束不盖过它', async () => {
    const s = setup();
    s.turn(assistant('m', [{ type: 'tool_use', id: 'b', name: 'Agent', input: { description: 'Shoot G1', prompt: 'Shoot', run_in_background: true } }]));
    s.subagents.system(task('task_started', { task_id: 'agent_1', run_id: 'r1', tool_use_id: 'b', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Shoot the G1 sample' }));
    s.transcripts.set('agent_1', [
      { type: 'user', message: { role: 'user', content: 'Shoot the G1 sample' } },
      { type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: 'G1 is ready.' }] } },
    ]);
    s.turn(toolResult('b', 'Async agent launched', { isAsync: true, status: 'async_launched', agentId: 'agent_1' }));
    await flush();

    // 上一次运行结束，它最后一次读记录还没回来，新的一次就开始了（tool_use_id 还是原来那一步）。
    s.subagents.system(task('task_notification', { task_id: 'agent_1', run_id: 'r1', tool_use_id: 'b', status: 'completed', summary: 'G1 is ready.', output_file: '' }));
    s.subagents.system(task('task_started', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 'b', description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true, prompt: 'Also shoot G2' }));
    expect(s.patches().at(-1)).toEqual({ state: 'running', background: true, startedAt: '2026-01-01T00:00:00.000Z' });
    await flush();
    expect(s.patches().some((p) => p.state === 'completed')).toBe(false);

    s.transcripts.get('agent_1')!.push(
      { type: 'user', message: { role: 'user', content: 'Also shoot G2' } },
      { type: 'assistant', message: { id: 'a2', content: [{ type: 'text', text: 'G2 is ready too.' }] } },
    );
    // 这一次的进展只有 task_id。
    s.subagents.system(task('task_progress', { task_id: 'agent_1', run_id: 'r2', description: 'Running', usage: usage(50, 0) }));
    s.subagents.system(task('task_notification', { task_id: 'agent_1', run_id: 'r2', tool_use_id: 'b', status: 'completed', summary: 'G2 is ready too.', output_file: '' }));
    await flush();
    expect(s.patches().filter((p) => p.state === 'completed')).toEqual([
      { state: 'completed', endedAt: '2026-01-01T00:00:00.000Z', result: 'G2 is ready too.' },
    ]);
    // 读记录一次一份：偏移连续，没有两份一起读跳过的。
    expect(s.reads.map((r) => r.offset)).toEqual([...s.reads.map((r) => r.offset)].sort((x, y) => x - y));
    const texts = s.events.flatMap((e) => (e.type === 'item.completed' && e.item.kind === 'agent-message' && e.item.parentId === 'b' ? [e.item.text] : []));
    expect(texts).toEqual(['G1 is ready.', 'G2 is ready too.']);
  });
});
