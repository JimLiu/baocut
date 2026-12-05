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
  const mapper = new ClaudeItemMapper('turn_1', () => NOW, '/w');
  const turn = (message: SDKMessage) => {
    const mapped = mapper.map(message);
    events.push(...mapped);
    subagents.observe('turn_1', mapped);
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
});
