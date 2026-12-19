import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@baocut/protocol';
import type { ConversationRecord } from '@baocut/runtime-storage';
import { ConversationState } from './conversation-state.ts';
import { finishTask, projectAgentEvent, stopSubagents, type RunContext } from './projector.ts';

/** ConversationProjector（架构设计 §11.3）：Driver 事件投影成的会话条目。 */

function make(): ConversationState {
  const record = {
    schemaVersion: 1,
    conversation: { id: 'c1', title: 'x', updatedAt: '2026-01-01T00:00:00.000Z' },
    items: [],
    seq: '0',
    agent: { driverId: 'fake', persistence: null },
  } as unknown as ConversationRecord;
  return new ConversationState(record, { dirty: () => {}, conversationChanged: () => {}, taskChanged: () => {} });
}

const notices = (state: ConversationState) =>
  state.items().filter((i): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice');

describe('context.compacted', () => {
  it('每次压缩记一条挂在当前任务上的提示，带消息引用；没有任务时不挂', () => {
    const state = make();
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    expect(projectAgentEvent(state, run, { type: 'context.compacted', turnId: 'turn-1' })).toEqual({ type: 'none' });
    projectAgentEvent(state, null, { type: 'context.compacted', turnId: null });
    const [first, second] = notices(state);
    expect(first).toMatchObject({
      taskId: 'task_1',
      level: 'info',
      compaction: true,
      textRef: { key: 'harnessRuns.contextCompacted' },
    });
    expect(first?.text).toBeTruthy();
    expect(second).toMatchObject({ taskId: null, compaction: true });
    expect(first?.id).not.toBe(second?.id);
  });
});

describe('todo.updated', () => {
  it('整份清单记在正在跑的任务上，后到的覆盖先到的，空表清掉；不动任务状态与会话未读；没有在跑的任务时不记', () => {
    const state = make();
    state.upsert({
      kind: 'task',
      id: 'task_1',
      createdAt: '2026-01-01T00:00:00.000Z',
      taskId: 'task_1',
      goal: 'g',
      status: 'running',
      startedAt: '2026-01-01T00:00:00.000Z',
      endedAt: null,
      error: null,
    });
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    const task = () => state.item('task_1') as Extract<TimelineItem, { kind: 'task' }>;
    const unread = state.conversation.unread;

    projectAgentEvent(state, run, {
      type: 'todo.updated',
      turnId: 'turn-1',
      items: [{ text: 'a', status: 'inProgress', activeForm: 'Doing a' }],
    });
    projectAgentEvent(state, run, {
      type: 'todo.updated',
      turnId: 'turn-1',
      items: [
        { text: 'a', status: 'completed' },
        { text: 'b', status: 'pending' },
      ],
    });
    expect(task()).toMatchObject({
      status: 'running',
      todo: {
        items: [
          { text: 'a', status: 'completed' },
          { text: 'b', status: 'pending' },
        ],
      },
    });
    expect(state.conversation.unread).toBe(unread);

    projectAgentEvent(state, null, { type: 'todo.updated', turnId: null, items: [{ text: 'x', status: 'pending' }] });
    expect(task().todo?.items).toHaveLength(2);

    projectAgentEvent(state, run, { type: 'todo.updated', turnId: 'turn-1', items: [] });
    expect(task()).not.toHaveProperty('todo');
  });
});

describe('tool-call info', () => {
  it('结构化事实随条目存下；完成事件带了就换成新的，没带就沿用开始时的', () => {
    const state = make();
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    const call = {
      kind: 'tool-call' as const,
      id: 'g1',
      tool: 'other' as const,
      title: 'Grep cut',
      detail: null,
      output: null,
      status: 'running' as const,
      exitCode: null,
      durationMs: null,
    };
    const stored = () => state.items().find((i) => i.kind === 'tool-call');
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, info: { type: 'search', pattern: 'cut' } } });
    expect(stored()).toMatchObject({ info: { type: 'search', pattern: 'cut' } });
    projectAgentEvent(state, run, {
      type: 'item.completed',
      turnId: 'turn-1',
      item: { ...call, status: 'completed', info: { type: 'search', pattern: 'cut', files: 2, matches: 5 } },
    });
    expect(stored()).toMatchObject({ status: 'completed', info: { type: 'search', pattern: 'cut', files: 2, matches: 5 } });
    projectAgentEvent(state, run, { type: 'item.completed', turnId: 'turn-1', item: { ...call, status: 'completed' } });
    expect(stored()).toMatchObject({ info: { files: 2, matches: 5 } });

    projectAgentEvent(state, run, { type: 'item.completed', turnId: 'turn-1', item: { ...call, id: 'b1', tool: 'command', title: 'ls' } });
    expect(state.items().find((i) => i.kind === 'tool-call' && i.title === 'ls')).not.toHaveProperty('info');
  });
});

describe('tool-call parentId', () => {
  it('子智能体的步骤把父级的回合内 id 换成会话条目 id；主智能体的步骤没有', () => {
    const state = make();
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    const call = {
      kind: 'tool-call' as const,
      tool: 'other' as const,
      title: 'x',
      detail: null,
      output: null,
      status: 'running' as const,
      exitCode: null,
      durationMs: null,
    };
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'task' } });
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'child', parentId: 'task' } });
    const [parent, child] = state.items().filter((i) => i.kind === 'tool-call');
    expect(parent).not.toHaveProperty('parentId');
    expect(child).toMatchObject({ id: 'turn-1/child', parentId: parent?.id });
    expect(parent?.id).toBe('turn-1/task');
  });
});

describe('子智能体', () => {
  const call = {
    kind: 'tool-call' as const,
    tool: 'other' as const,
    title: 'x',
    detail: null,
    output: null,
    status: 'running' as const,
    exitCode: null,
    durationMs: null,
  };
  const task = (id: string) => ({
    kind: 'task' as const,
    id,
    createdAt: '2026-01-01T00:00:00.000Z',
    taskId: id,
    goal: 'g',
    status: 'running' as const,
    startedAt: '2026-01-01T00:00:00.000Z',
    endedAt: null,
    error: null,
  });
  const toolCall = (state: ConversationState, id: string) => {
    const item = state.item(id);
    return item?.kind === 'tool-call' ? item : undefined;
  };

  it('subagent.updated 把进展补到那一步的 info 上，完成事件不冲掉；不是子智能体的步骤与还没有的条目不管', () => {
    const state = make();
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    projectAgentEvent(state, run, { type: 'subagent.updated', turnId: 'turn-1', itemId: 'a', patch: { state: 'running' } });
    expect(state.items()).toEqual([]);
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'a', info: { type: 'subAgent', description: 'Draft', state: 'running' } } });
    projectAgentEvent(state, run, { type: 'subagent.updated', turnId: 'turn-1', itemId: 'a', patch: { prompt: 'Write it', tokens: 300 } });
    expect(toolCall(state, 'turn-1/a')?.info).toEqual({ type: 'subAgent', description: 'Draft', state: 'running', prompt: 'Write it', tokens: 300 });
    projectAgentEvent(state, run, {
      type: 'item.completed',
      turnId: 'turn-1',
      item: { ...call, id: 'a', status: 'completed', info: { type: 'subAgent', description: 'Draft', state: 'completed', tokens: 400 } },
    });
    expect(toolCall(state, 'turn-1/a')?.info).toEqual({ type: 'subAgent', description: 'Draft', state: 'completed', prompt: 'Write it', tokens: 400 });

    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'g', info: { type: 'search', pattern: 'x' } } });
    projectAgentEvent(state, run, { type: 'subagent.updated', turnId: 'turn-1', itemId: 'g', patch: { state: 'failed' } });
    expect(toolCall(state, 'turn-1/g')?.info).toEqual({ type: 'search', pattern: 'x' });
  });

  it('subagent.updated 把没有 info 的一步记成子智能体（续跑子智能体的 SendMessage），之后不带 info 的完成事件不冲掉', () => {
    const state = make();
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 's', title: 'SendMessage agent_1' } });
    projectAgentEvent(state, run, {
      type: 'subagent.updated',
      turnId: 'turn-1',
      itemId: 's',
      patch: { state: 'running', background: true, description: 'Shoot G1', prompt: 'Also shoot G2' },
    });
    projectAgentEvent(state, run, { type: 'item.completed', turnId: 'turn-1', item: { ...call, id: 's', title: 'SendMessage agent_1', status: 'completed', output: '{}' } });
    expect(toolCall(state, 'turn-1/s')).toMatchObject({
      status: 'completed',
      info: { type: 'subAgent', state: 'running', background: true, description: 'Shoot G1', prompt: 'Also shoot G2' },
    });
  });

  it('子智能体说的话是 subagent-message，挂在父级那一步、记在父级的任务上；空话不留', () => {
    const state = make();
    state.upsert(task('task_1'));
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'b', info: { type: 'subAgent', background: true, state: 'running' } } });
    // 回合结束之后（没有 run，或者已经是下一个任务）到的子步骤与话，照样记在原来的任务上。
    const later: RunContext = { taskId: 'task_2', runGeneration: 1, turnId: 'turn-2', stopRequested: false };
    projectAgentEvent(state, later, { type: 'item.completed', turnId: 'turn-1', item: { kind: 'agent-message', id: 'm1/text-0', text: 'Starting', parentId: 'b' } });
    projectAgentEvent(state, null, { type: 'item.started', turnId: 'turn-1', item: { ...call, id: 'b_bash', parentId: 'b' } });
    projectAgentEvent(state, null, { type: 'item.completed', turnId: 'turn-1', item: { kind: 'agent-message', id: 'm2/text-0', text: '', parentId: 'b' } });
    expect(state.item('turn-1/m1/text-0')).toMatchObject({ kind: 'subagent-message', taskId: 'task_1', parentId: 'turn-1/b', text: 'Starting' });
    expect(state.item('turn-1/m1/text-0')).not.toHaveProperty('streaming');
    expect(state.item('turn-1/b_bash')).toMatchObject({ taskId: 'task_1', parentId: 'turn-1/b' });
    expect(state.item('turn-1/m2/text-0')).toBeUndefined();
  });

  it('任务结束：前台在跑的子智能体记为停止；后台的与它在跑的步骤留着；进程没了（stopSubagents）才一并停下', () => {
    const state = make();
    state.upsert(task('task_1'));
    const run: RunContext = { taskId: 'task_1', runGeneration: 1, turnId: 'turn-1', stopRequested: false };
    const start = (id: string, extra: Record<string, unknown>) =>
      projectAgentEvent(state, run, { type: 'item.started', turnId: 'turn-1', item: { ...call, id, ...extra } });
    start('fg', { info: { type: 'subAgent', state: 'running' } });
    start('fg_read', { parentId: 'fg' });
    start('bg', { info: { type: 'subAgent', state: 'running', background: true } });
    projectAgentEvent(state, run, {
      type: 'item.completed',
      turnId: 'turn-1',
      item: { ...call, id: 'bg', status: 'completed', info: { type: 'subAgent', state: 'running', background: true } },
    });
    start('bg_bash', { parentId: 'bg' });
    start('ls', {});

    finishTask(state, run, 'completed', null);
    expect(toolCall(state, 'turn-1/fg')).toMatchObject({ status: 'interrupted', info: { state: 'stopped' } });
    expect(toolCall(state, 'turn-1/fg')?.info).toHaveProperty('endedAt');
    expect(toolCall(state, 'turn-1/fg_read')?.status).toBe('interrupted');
    expect(toolCall(state, 'turn-1/ls')?.status).toBe('interrupted');
    expect(toolCall(state, 'turn-1/bg')).toMatchObject({ status: 'completed', info: { state: 'running' } });
    expect(toolCall(state, 'turn-1/bg_bash')?.status).toBe('running');

    stopSubagents(state);
    expect(toolCall(state, 'turn-1/bg')).toMatchObject({ status: 'completed', info: { state: 'stopped' } });
    expect(toolCall(state, 'turn-1/bg_bash')?.status).toBe('interrupted');
  });
});
