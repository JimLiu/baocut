import { describe, expect, it } from 'vitest';
import type { SubAgentInfo, TimelineItem } from '@baocut/protocol';
import {
  dockSubagents,
  dockSummary,
  isSubagent,
  subagentChildren,
  subagentLine,
  subagentMeta,
  subagentNow,
  subagentPaneItems,
  subagentResult,
  subagentState,
  subagentStatusLine,
  subagentTook,
  tokensLabel,
  type Subagent,
  type SubagentChild,
} from './subagents.ts';

const at = '2026-10-02T00:00:00.000Z';
const later = '2026-10-02T00:01:05.000Z';

function agent(id: string, info: Partial<SubAgentInfo> = {}, fields: Partial<Subagent> = {}): Subagent {
  return {
    kind: 'tool-call',
    id,
    createdAt: at,
    taskId: 't1',
    tool: 'other',
    title: 'Agent',
    status: 'completed',
    detail: null,
    output: '',
    exitCode: null,
    durationMs: 4000,
    info: { type: 'subAgent', description: '构建 G1 打样镜头', agentType: 'general-purpose', ...info },
    ...fields,
  } as Subagent;
}
const step = (id: string, parentId: string, command = 'ls'): SubagentChild =>
  ({
    kind: 'tool-call',
    id,
    createdAt: at,
    taskId: 't1',
    parentId,
    tool: 'command',
    title: command,
    status: 'completed',
    detail: null,
    output: '',
    exitCode: null,
    durationMs: 10,
  }) as SubagentChild;
const said = (id: string, parentId: string, text: string): SubagentChild => ({ kind: 'subagent-message', id, createdAt: at, taskId: 't1', parentId, text });
const user = (id: string): TimelineItem => ({ kind: 'user-message', id, createdAt: at, taskId: null, text: '你好' });

describe('子智能体', () => {
  it('只认主智能体交出去的那一步；状态跟子智能体本身走，没有时按那一步', () => {
    expect(isSubagent(agent('a'))).toBe(true);
    expect(isSubagent({ ...agent('a'), parentId: 'p' })).toBe(false);
    expect(isSubagent(step('s', 'a'))).toBe(false);
    // 后台：那一步当场返回，子智能体还在跑。
    expect(subagentState(agent('a', { state: 'running', background: true }))).toBe('running');
    expect(subagentState(agent('a', {}, { status: 'running' }))).toBe('running');
    expect(subagentState(agent('a', {}, { status: 'interrupted' }))).toBe('stopped');
    expect(subagentState(agent('a'))).toBe('completed');
  });

  it('标签：类型、后台、步数、结束后的用时；后台的没有结束时刻时不写用时', () => {
    const children = [step('s1', 'a'), said('m', 'a', '看看'), step('s2', 'a')];
    expect(subagentMeta(agent('a', { state: 'completed', startedAt: at, endedAt: later }), children)).toEqual([
      { text: 'general-purpose', optional: true },
      { text: '2 步' },
      { text: '1:05' },
    ]);
    expect(subagentMeta(agent('b', { state: 'running', background: true }), [])).toEqual([
      { text: 'general-purpose', optional: true },
      { text: '后台', optional: true },
    ]);
    expect(subagentTook(agent('c'))).toBe(4000);
    expect(subagentTook(agent('d', { background: true, state: 'completed' }))).toBeNull();
  });

  it('此刻在做的、一行说明与头部状态', () => {
    const running = agent('a', { state: 'running', background: true });
    expect(subagentNow(running, [])).toBe('刚开始');
    expect(subagentNow(running, [step('s1', 'a', 'ffmpeg -i g1.mp4')])).toBe('运行命令 · ffmpeg -i g1.mp4');
    expect(subagentNow(running, [said('m', 'a', '**先看素材**\n再剪')])).toBe('先看素材');
    expect(subagentNow(agent('b'), [step('s1', 'b')])).toBe('');
    expect(subagentStatusLine(running)).toBe('在后台运行');
    expect(subagentStatusLine(agent('c', { state: 'failed', error: 'Rate limited' }))).toContain('Rate limited');
    expect(subagentLine(agent('d', { state: 'completed', result: 'G1 好了\n细节……' }), [])).toBe('G1 好了');
    expect(subagentLine(agent('e', { state: 'stopped' }), [])).toBe('已停止');
  });

  it('结论：驱动报的优先；旧记录里前台的用输出，后台的没有', () => {
    expect(subagentResult(agent('a', { result: '好了' }, { output: 'raw' }))).toBe('好了');
    expect(subagentResult(agent('b', {}, { output: '找到 3 处' }))).toBe('找到 3 处');
    expect(subagentResult(agent('c', { background: true }, { output: 'launched' }))).toBeNull();
    expect(subagentResult(agent('d', { state: 'failed' }, { output: 'x' }))).toBeNull();
  });

  it('输入框上方列在跑的与最近一句用户消息之后派出的；收起时一句话', () => {
    const items: TimelineItem[] = [
      agent('old_done', { state: 'completed' }),
      agent('old_running', { state: 'running', background: true }),
      user('u'),
      agent('new_failed', { state: 'failed' }),
      step('s', 'new_failed'),
    ];
    expect(dockSubagents(items).map((i) => i.id)).toEqual(['old_running', 'new_failed']);
    expect(dockSubagents([agent('x'), user('u')])).toEqual([]);

    expect(dockSummary([agent('a', { state: 'running' })])).toBe('1 个在运行 · 构建 G1 打样镜头');
    expect(dockSummary([agent('a', { state: 'running' }), agent('b', { state: 'running' }), agent('c', { state: 'failed' })])).toBe(
      '2 个在运行、1 个失败',
    );
    expect(dockSummary([agent('a'), agent('b', { state: 'stopped' })])).toBe('2 个都已结束');
    expect(dockSummary([agent('a'), agent('b', { state: 'failed' })])).toBe('1 个已结束、1 个失败');
    expect(subagentChildren(items, 'new_failed').map((i) => i.id)).toEqual(['s']);
  });

  it('功能区标签的条目：交给它的话在前，说的话是回复，步骤去掉父级；结论不重复最后一句', () => {
    const children = [said('m1', 'a', '先看素材'), step('s1', 'a'), said('m2', 'a', 'G1 好了')];
    const done = agent('a', { state: 'completed', prompt: '构建 G1', result: 'G1 好了' });
    const items = subagentPaneItems(done, children);
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual(['user-message:a/prompt', 'agent-message:m1', 'tool-call:s1', 'agent-message:m2']);
    expect(items.every((i) => i.taskId === null && !('parentId' in i))).toBe(true);
    expect(subagentPaneItems(agent('b', { state: 'completed', result: '结论' }), [step('s1', 'b')]).at(-1)).toMatchObject({
      kind: 'agent-message',
      id: 'b/result',
      text: '结论',
    });
  });

  it('token 数按界面语言写', () => {
    expect(tokensLabel(0)).toBeNull();
    expect(tokensLabel(8400)).toContain('8,400');
  });
});
