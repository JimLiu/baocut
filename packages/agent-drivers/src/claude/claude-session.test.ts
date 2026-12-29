import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentMode } from '@baocut/protocol';
import { silentLogger, type AgentEvent, type AgentItem, type CreateSessionOptions, type Logger, type TurnSettings } from '@baocut/harness';
import type { PermissionResult, SDKAssistantMessageError, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { createFakeClaude, createFakeClaudeCli, systemMessage, type FakeClaude } from '../testing/fake-claude.ts';
import type { ClaudeInstall } from './claude-binary.ts';
import { ClaudeDriver } from './claude-driver.ts';
import { ClaudeSession, approvalRequest, claudeAnswers, claudeMcpServers, claudeMcpServersDelivery, claudePermissionMode, claudeQuestions, claudeSettingsOptions } from './claude-session.ts';

/**
 * Claude 会话对着假 Query（`testing/fake-claude.ts`）：不起 claude 进程、不联网、不花额度。
 * 与真实 CLI 的差别（消息的确切形状、中断后是否一定发 result 等）见 claude-session.ts 里标「未验证」的注释。
 */

async function until<T>(read: () => T | undefined | null | false, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/** 恢复句柄里记的指令指纹。 */
const promptHash = (instructions = '') => createHash('sha256').update(instructions).digest('hex');

const INSTALL: ClaudeInstall = { command: '/fake/bin/claude', version: '2.1.284', env: { PATH: '/usr/bin:/bin' } };

type Event<T extends AgentEvent['type']> = Extract<AgentEvent, { type: T }>;

function settings(patch: Partial<TurnSettings> = {}): TurnSettings {
  return { accessMode: 'ask', model: null, effort: null, ...patch };
}

function open(fake: FakeClaude, options: Partial<CreateSessionOptions> = {}, log: Logger = silentLogger) {
  const session = new ClaudeSession(
    INSTALL,
    { cwd: '/work', accessMode: 'ask', model: null, effort: null, resume: null, ...options },
    log,
    fake.factory,
  );
  const events: AgentEvent[] = [];
  session.subscribe((event) => events.push(event));
  const of = <T extends AgentEvent['type']>(type: T) => events.filter((e): e is Event<T> => e.type === type);
  return {
    session,
    events,
    of,
    completed: (turnId: string) => until(() => of('turn.completed').find((e) => e.turnId === turnId)),
    /** 第 n 个（从 0 起）审批请求。 */
    approval: (n = 0) => until(() => of('approval.requested')[n]),
    items: () => of('item.completed').map((e) => e.item),
  };
}

type ToolItem = Extract<AgentItem, { kind: 'tool-call' }>;

let sessions: ClaudeSession[] = [];
function track<T extends { session: ClaudeSession }>(opened: T): T {
  sessions.push(opened.session);
  return opened;
}

afterEach(async () => {
  for (const session of sessions) await session.close();
  sessions = [];
});

describe('ClaudeSession：回合与条目', () => {
  it('文字回合：流式 delta 与完成的条目同一个 id；Query 的选项；第二轮复用同一个 Query', async () => {
    const fake = createFakeClaude({
      sessionId: 'sess-1',
      turn: (t) => {
        t.thinking('想一想');
        t.text('你好，世界');
        t.result();
      },
    });
    const s = track(open(fake, { developerInstructions: '你在 BaoCut 里剪视频。' }));
    expect(s.session.describePersistence()).toBeNull();
    expect(fake.queries).toHaveLength(0);

    const { turnId } = await s.session.startTurn({ text: '你好' }, settings());
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed', error: null, errorCode: null });
    expect(s.events[0]).toEqual({ type: 'turn.started', turnId });

    const [reasoning, message] = s.items();
    expect(reasoning).toMatchObject({ kind: 'reasoning', text: '想一想' });
    expect(message).toMatchObject({ kind: 'agent-message', text: '你好，世界' });
    expect(reasoning!.id).not.toBe(message!.id);
    const deltas = s.of('item.delta');
    expect(deltas.filter((d) => d.itemId === message!.id && d.channel === 'text').map((d) => d.delta).join('')).toBe('你好，世界');
    expect(deltas.filter((d) => d.itemId === reasoning!.id && d.channel === 'reasoning').map((d) => d.delta).join('')).toBe('想一想');
    expect(deltas.every((d) => d.turnId === turnId)).toBe(true);

    const query = fake.last();
    expect(query.options).toMatchObject({
      pathToClaudeCodeExecutable: '/fake/bin/claude',
      cwd: '/work',
      // 只加载 user 层；hooks 关掉，user 层的权限规则不生效（见 claudeSettingsOptions）。
      settingSources: ['user'],
      settings: { disableAllHooks: true },
      managedSettings: { allowManagedPermissionRulesOnly: true },
      systemPrompt: { type: 'preset', preset: 'claude_code', append: '你在 BaoCut 里剪视频。' },
      permissionMode: 'default',
      allowDangerouslySkipPermissions: true,
      includePartialMessages: true,
      forwardSubagentText: true,
    });
    // 子进程的环境就是 install.env（agentEnv() 的结果，去掉了宿主 Claude Code 的会话变量）。
    expect(query.options.env).toEqual(INSTALL.env);
    for (const key of ['model', 'effort', 'resume', 'mcpServers', 'allowedTools', 'sandbox']) expect(query.options).not.toHaveProperty(key);
    expect(query.inputs[0]).toMatchObject({ type: 'user', parent_tool_use_id: null, message: { role: 'user', content: [{ type: 'text', text: '你好' }] } });
    expect(query.inputs[0]!.priority).toBeUndefined();
    expect(s.session.describePersistence()).toEqual({ driverId: 'claude', data: { sessionId: 'sess-1', promptHash: promptHash('你在 BaoCut 里剪视频。') } });

    const second = await s.session.startTurn({ text: '再来' }, settings());
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.queries).toHaveLength(1);
    expect(query.inputs).toHaveLength(2);
  });

  it('上一轮没结束时不能开新的一轮', async () => {
    const fake = createFakeClaude({ turn: () => new Promise(() => {}) });
    const s = track(open(fake));
    await s.session.startTurn({ text: '一' }, settings());
    await expect(s.session.startTurn({ text: '二' }, settings())).rejects.toThrow(/还没有结束/);
  });

  it('工具调用：命令成功记退出码 0，失败从「Exit code N」取；读文件的标题带工具名；改文件的输出是 diff', async () => {
    const fake = createFakeClaude({
      turn: (t) => {
        const ok = t.toolUse('Bash', { command: 'npm test', description: '跑测试' });
        t.toolResult(ok, 'all passed');
        const bad = t.toolUse('Bash', { command: 'false' });
        t.toolResult(bad, 'Exit code 2\nboom', true);
        const read = t.toolUse('Read', { file_path: '/work/a.ts' });
        t.toolResult(read, [{ type: 'text', text: '文件内容' }] as unknown as string);
        const edit = t.toolUse('Edit', { file_path: '/work/a.ts', old_string: 'a', new_string: 'b' });
        t.toolResult(edit, 'ok');
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: '跑一下' }, settings());
    await s.completed(turnId);

    const started = s.of('item.started').map((e) => e.item as ToolItem);
    expect(started.map((i) => [i.tool, i.title, i.detail, i.status])).toEqual([
      ['command', 'npm test', '跑测试', 'running'],
      ['command', 'false', null, 'running'],
      ['other', 'Read /work/a.ts', null, 'running'],
      ['file-change', '/work/a.ts', 'Edit /work/a.ts', 'running'],
    ]);
    const done = s.items() as ToolItem[];
    expect(done.map((i) => [i.id, i.status, i.exitCode, i.output])).toEqual([
      [started[0]!.id, 'completed', 0, 'all passed'],
      [started[1]!.id, 'failed', 2, 'Exit code 2\nboom'],
      [started[2]!.id, 'completed', null, '文件内容'],
      // 改文件的工具：output 是从输入合成的 diff，路径相对会话的 cwd。
      [started[3]!.id, 'completed', null, '--- a/a.ts\n+++ b/a.ts\n@@ -0,0 +0,0 @@\n-a\n+b'],
    ]);
    expect(done.every((i) => typeof i.durationMs === 'number')).toBe(true);
  });

  it('子智能体的帧不进时间线', async () => {
    const fake = createFakeClaude({
      turn: (t) => {
        t.emit({
          type: 'assistant',
          message: { id: 'sub', role: 'assistant', content: [{ type: 'text', text: '子智能体的话' }] },
          parent_tool_use_id: 'toolu_task',
          session_id: t.query.sessionId,
        } as unknown as SDKMessage);
        t.text('主回复');
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'x' }, settings());
    await s.completed(turnId);
    expect(s.items().map((i) => (i.kind === 'agent-message' ? i.text : i.kind))).toEqual(['主回复']);
  });
  it('后台子智能体：回合结束之后，进展从原生记录里读出来、结束补上结论，都记在原来的回合上', async () => {
    const transcript: Array<{ type: string; message: unknown }> = [
      { type: 'assistant', message: { id: 'a1', content: [{ type: 'tool_use', id: 'b_bash', name: 'Bash', input: { command: 'ls' } }] } },
      { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b_bash', content: 'g1.mp4' }] } },
      { type: 'assistant', message: { id: 'a2', content: [{ type: 'text', text: 'G1 is ready.' }] } },
    ];
    const reads: Array<{ sessionId: string; agentId: string; offset: number }> = [];
    const task = (subtype: string, sessionId: string, fields: Record<string, unknown>) =>
      ({ type: 'system', subtype, session_id: sessionId, uuid: 'u', ...fields }) as unknown as SDKMessage;
    const fake = createFakeClaude({
      turn: (t) => {
        const id = t.toolUse('Agent', { description: 'Shoot G1', prompt: 'p', run_in_background: true }, 'toolu_bg');
        t.emit(task('task_started', t.query.sessionId, { task_id: 'agent_1', tool_use_id: id, description: 'Shoot G1', task_type: 'local_agent', is_backgrounded: true }));
        t.emit({
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Async agent launched' }] },
          parent_tool_use_id: null,
          tool_use_result: { isAsync: true, status: 'async_launched', agentId: 'agent_1' },
          session_id: t.query.sessionId,
        } as unknown as SDKMessage);
        t.result();
      },
    });
    const session = new ClaudeSession(
      INSTALL,
      { cwd: '/work', accessMode: 'ask', model: null, effort: null, resume: null },
      silentLogger,
      fake.factory,
      async (sessionId, agentId, offset) => {
        reads.push({ sessionId, agentId, offset });
        return transcript.slice(offset);
      },
    );
    sessions.push(session);
    const events: AgentEvent[] = [];
    session.subscribe((event) => events.push(event));
    const { turnId } = await session.startTurn({ text: 'go' }, settings());
    await until(() => events.find((e) => e.type === 'turn.completed'));
    const launched = events.find((e): e is Event<'item.completed'> => e.type === 'item.completed' && e.item.id === 'toolu_bg');
    expect(launched?.item).toMatchObject({ status: 'completed', output: null, info: { type: 'subAgent', background: true, state: 'running' } });

    const sid = fake.last().sessionId;
    fake.last().emit(task('task_notification', sid, { task_id: 'agent_1', tool_use_id: 'toolu_bg', status: 'completed', summary: '', output_file: '', usage: { total_tokens: 800, tool_uses: 1, duration_ms: 9 } }));
    const done = await until(() => events.find((e): e is Event<'subagent.updated'> => e.type === 'subagent.updated' && e.patch.state === 'completed'));
    expect(done).toMatchObject({ turnId, itemId: 'toolu_bg', patch: { tokens: 800, toolUses: 1, result: 'G1 is ready.' } });
    expect(reads[0]).toEqual({ sessionId: sid, agentId: 'agent_1', offset: 0 });
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'item.completed', turnId, item: expect.objectContaining({ id: 'b_bash', parentId: 'toolu_bg', status: 'completed' }) }),
    );
  });
});

describe('ClaudeSession：Claude 自己起的一轮', () => {
  const notification = (sessionId: string, toolUseId: string) =>
    ({
      type: 'system',
      subtype: 'task_notification',
      session_id: sessionId,
      uuid: 'u',
      task_id: 'b1',
      tool_use_id: toolUseId,
      status: 'completed',
      summary: 'Background command "sleep 30" completed',
      output_file: '',
    }) as unknown as SDKMessage;

  /** 第一轮派一个后台命令（`toolu_bg`）就结束，之后的回合只回一句。 */
  async function launched() {
    const fake = createFakeClaude({
      turn: (t) => {
        const id = t.toolUse('Bash', { command: 'sleep 30', run_in_background: true }, 'toolu_bg');
        t.toolResult(id, 'Command running in background with ID: b1');
        t.result();
      },
    });
    const s = track(open(fake));
    const first = await s.session.startTurn({ text: 'render it in the background' }, settings());
    await s.completed(first.turnId);
    fake.onTurn((t) => {
      t.text('ok');
      t.result();
    });
    return { fake, s, query: fake.last(), first: first.turnId };
  }

  it('后台的事在回合之外做完：照常映射成一个回合，turn.started 带上做完的那一步；子智能体转来的帧不起回合', async () => {
    const { s, query, first } = await launched();
    query.emit({
      type: 'assistant',
      message: { id: 'sub', role: 'assistant', content: [{ type: 'text', text: 'sub' }] },
      parent_tool_use_id: 'toolu_task',
      session_id: query.sessionId,
    } as unknown as SDKMessage);
    query.emit(notification(query.sessionId, 'toolu_bg'));
    await query.ownTurn((t) => {
      t.text('The render finished.');
      t.result();
    });

    const own = await until(() => s.of('turn.started')[1]);
    expect(own).toEqual({ type: 'turn.started', turnId: expect.any(String), selfStarted: { after: { turnId: first, itemId: 'toolu_bg' } } });
    expect(own.turnId).not.toBe(first);
    expect(await s.completed(own.turnId)).toMatchObject({ outcome: 'completed', error: null });
    expect(s.of('item.completed').filter((e) => e.turnId === own.turnId).map((e) => e.item)).toEqual([
      expect.objectContaining({ kind: 'agent-message', text: 'The render finished.' }),
    ]);
    expect(s.of('item.delta').filter((d) => d.turnId === own.turnId).map((d) => d.delta).join('')).toBe('The render finished.');
    expect(s.of('turn.started')).toHaveLength(2);
    expect(query.inputs).toHaveLength(1);

    // 之后照常开下一轮，不带 selfStarted。
    const next = await s.session.startTurn({ text: 'thanks' }, settings());
    await s.completed(next.turnId);
    expect(s.of('turn.started')[2]).toEqual({ type: 'turn.started', turnId: next.turnId });
  });

  it('做完的通知被下一轮收走：用户先开了一轮，之后 Claude 自己起的那一轮认不出做完的是哪一步', async () => {
    const { s, query } = await launched();
    query.emit(notification(query.sessionId, 'toolu_bg'));
    const next = await s.session.startTurn({ text: 'is it done?' }, settings());
    await s.completed(next.turnId);
    await query.ownTurn((t) => {
      t.text('Also finished the thumbnails.');
      t.result();
    });
    const own = await until(() => s.of('turn.started')[2]);
    expect(own.selfStarted).toEqual({ after: null });
  });

  it('它在跑时开新的一轮：这句话以 priority:next 插进这一轮，同一个 turnId，不另起', async () => {
    const { s, query } = await launched();
    query.emit(notification(query.sessionId, 'toolu_bg'));
    let steered: string | null = null;
    const running = query.ownTurn(async (t) => {
      t.text('The render finished.');
      const steer = await t.nextSteer();
      steered = (steer.message.content as Array<{ text: string }>).at(-1)!.text;
      t.text('Here is the link.');
      t.result();
    });
    const own = await until(() => s.of('turn.started')[1]);
    const joined = await s.session.startTurn({ text: 'send me the link' }, settings());
    expect(joined.turnId).toBe(own.turnId);
    await running;
    expect(await s.completed(own.turnId)).toMatchObject({ outcome: 'completed' });
    expect(steered).toBe('send me the link');
    expect(query.inputs.at(-1)).toMatchObject({ priority: 'next', message: { content: [{ type: 'text', text: 'send me the link' }] } });
    expect(s.of('turn.started')).toHaveLength(2);
    expect(s.of('turn.completed')).toHaveLength(2);
  });

  it('它也走审批、能中断；在停的时候开新的一轮报回合进行中', async () => {
    const { s, query } = await launched();
    const answers: Array<PermissionResult | null> = [];
    query.emit(notification(query.sessionId, 'toolu_bg'));
    const running = query.ownTurn(async (t) => {
      const id = t.toolUse('Bash', { command: 'rm -rf build' });
      // 真实 CLI 先流出这一步再来问；假 Query 直接调 canUseTool，等会话读到这一步（这一轮已经起了）再问。
      await until(() => s.of('item.started').some((e) => e.item.id === id));
      answers.push(await t.ask('Bash', { command: 'rm -rf build' }, id));
      await t.interrupted();
      t.toolResult(id, 'Interrupted by user', true);
      t.result({ subtype: 'error_during_execution', terminal_reason: 'aborted_tools' });
    });
    const own = await until(() => s.of('turn.started')[1]);
    const request = await s.approval(0);
    expect(request.turnId).toBe(own.turnId);

    const stopping = s.session.interrupt(own.turnId);
    await expect(s.session.startTurn({ text: 'x' }, settings())).rejects.toThrow(/还没有结束/);
    expect(await stopping).toEqual({ status: 'requested' });
    await running;
    expect(await s.completed(own.turnId)).toMatchObject({ outcome: 'interrupted' });
    expect(s.of('approval.resolved').map((e) => e.approvalId)).toEqual([request.approvalId]);
    expect(answers[0]).toMatchObject({ behavior: 'deny' });
  });
});

describe('ClaudeSession：后台命令', () => {
  const changed = (sessionId: string, tasks: Array<Record<string, unknown>>) => systemMessage(sessionId, 'background_tasks_changed', { tasks });
  const lists = (s: ReturnType<typeof open>) => s.of('background.updated').map((e) => e.items);

  /** 一轮里起一个后台命令（b1）与一个 Monitor（m1），另有后台子智能体与 ambient 的任务。清单先到，`task_started` 后到。 */
  async function running() {
    const tasks = [
      { task_id: 'b1', task_type: 'local_bash', description: 'npm run dev' },
      { task_id: 'm1', task_type: 'local_bash', description: 'tail -f log' },
      { task_id: 'agent_1', task_type: 'local_agent', description: 'Shoot G1' },
      { task_id: 'w1', task_type: 'local_bash', description: 'watcher', ambient: true },
    ];
    const fake = createFakeClaude({
      turn: (t) => {
        const sid = t.query.sessionId;
        t.toolUse('Bash', { command: 'npm run dev', description: 'Start the dev server', run_in_background: true }, 'toolu_b');
        t.emit(changed(sid, tasks.slice(0, 1)));
        t.emit(systemMessage(sid, 'task_started', { task_id: 'b1', tool_use_id: 'toolu_b', task_type: 'local_bash', description: 'npm run dev' }));
        t.toolUse('Monitor', { command: 'tail -f log', description: 'errors in the log' }, 'toolu_m');
        t.emit(systemMessage(sid, 'task_started', { task_id: 'm1', tool_use_id: 'toolu_m', task_type: 'local_bash', description: 'tail -f log' }));
        t.emit(changed(sid, tasks));
        t.emit(changed(sid, tasks));
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    return { fake, s, query: fake.last() };
  }

  const DEV = { id: 'b1', kind: 'shell', description: 'Start the dev server', command: 'npm run dev', canStop: true };
  const LOG = { id: 'm1', kind: 'monitor', description: 'errors in the log', command: 'tail -f log', canStop: true };

  it('报整份清单，说明与命令取自起它的那次调用；子智能体与 ambient 的不列，一样的不重复报', async () => {
    const { s } = await running();
    expect(lists(s)).toEqual([[{ ...DEV, description: 'npm run dev', command: null }], [DEV], [DEV, LOG]]);
  });

  it('停止：等 CLI 确认结束才算；不在清单里的不发请求；停不下来时返回 unknown', async () => {
    const { s, query } = await running();
    expect(await s.session.stopBackground('agent_1')).toBe('not-running');
    expect(query.callsOf('stopTask')).toEqual([]);

    const real = query.stopTask;
    query.stopTask = async () => Promise.reject(new Error('No such task'));
    expect(await s.session.stopBackground('b1')).toBe('unknown');
    query.stopTask = real;

    expect(await s.session.stopBackground('b1')).toBe('stopped');
    expect(query.callsOf('stopTask')).toEqual([['b1']]);
    expect(lists(s).at(-1)).toEqual([]);
    expect(await s.session.stopBackground('b1')).toBe('not-running');
  });

  it('停止的时候它自己先结束了：不算停下的', async () => {
    const { s, query } = await running();
    query.stopTask = async (id) =>
      query.emit(systemMessage(query.sessionId, 'task_notification', { task_id: id, status: 'completed', summary: '', output_file: '' }));
    expect(await s.session.stopBackground('b1')).toBe('not-running');
  });

  it('进程没了就清空，先于 session.exited 报出来', async () => {
    const { s, query } = await running();
    query.end();
    await until(() => s.of('session.exited')[0]);
    expect(s.events.slice(-2)).toEqual([{ type: 'background.updated', items: [] }, { type: 'session.exited', error: null }]);
  });
});

describe('ClaudeSession：审批', () => {
  /** 每次 ask 的答复按顺序记下。 */
  function asking(commands: Array<{ name: string; input: Record<string, unknown> }>) {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        for (const { name, input } of commands) {
          const id = t.toolUse(name, input);
          const answer = await t.ask(name, input, id);
          answers.push(answer);
          if (answer?.behavior === 'allow') t.toolResult(id, 'ok');
          else t.toolResult(id, answer?.message ?? 'denied', true);
        }
        t.result();
      },
    });
    return { fake, answers };
  }

  it('命令：请求的形状；accept 放行且原样带回输入，decline 拒绝且条目记为 declined', async () => {
    const input = { command: 'npm install', description: '安装依赖' };
    const { fake, answers } = asking([{ name: 'Bash', input }]);
    const s = track(open(fake));

    const first = await s.session.startTurn({ text: '装依赖' }, settings());
    const request = await s.approval(0);
    expect(request).toMatchObject({
      turnId: first.turnId,
      request: { kind: 'command', command: 'npm install', cwd: '/work', reason: '安装依赖', rule: 'npm install' },
    });
    await s.session.respondToApproval(request.approvalId, { decision: 'accept' });
    expect(await s.completed(first.turnId)).toMatchObject({ outcome: 'completed' });
    expect(answers[0]).toEqual({ behavior: 'allow', updatedInput: input });
    expect((s.items()[0] as ToolItem).status).toBe('completed');

    const second = await s.session.startTurn({ text: '再装一次' }, settings());
    const again = await s.approval(1);
    await s.session.respondToApproval(again.approvalId, { decision: 'decline' });
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(answers[1]).toMatchObject({ behavior: 'deny' });
    expect(answers[1]).not.toHaveProperty('interrupt');
    const declined = s.items()[1] as ToolItem;
    expect([declined.status, declined.exitCode]).toEqual(['declined', null]);
    // 同一个审批答两次：第二次无效。
    await s.session.respondToApproval(again.approvalId, { decision: 'accept' });
  });

  it('本会话允许：同一条规则不再问，不同的命令照样问', async () => {
    const { fake, answers } = asking([
      { name: 'Bash', input: { command: 'npm install' } },
      { name: 'Bash', input: { command: 'npm install lodash' } },
      { name: 'Bash', input: { command: 'git status' } },
    ]);
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval(0)).approvalId, { decision: 'accept-for-session' });
    const next = await s.approval(1);
    expect(next.request).toMatchObject({ kind: 'command', command: 'git status' });
    await s.session.respondToApproval(next.approvalId, { decision: 'accept' });
    await s.completed(turnId);
    expect(s.of('approval.requested')).toHaveLength(2);
    expect(answers.map((a) => a?.behavior)).toEqual(['allow', 'allow', 'allow']);
  });

  it('总是允许：只在会话里放行，绝不回传 updatedPermissions（不写 Claude 的设置文件）', async () => {
    const { fake, answers } = asking([
      { name: 'WebFetch', input: { url: 'https://example.com/a', prompt: '读一下' } },
      { name: 'WebFetch', input: { url: 'https://example.com/b', prompt: '再读' } },
    ]);
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval(0)).approvalId, { decision: 'accept-always' });
    await s.completed(turnId);
    expect(s.of('approval.requested')).toHaveLength(1);
    for (const answer of answers) {
      expect(answer).toMatchObject({ behavior: 'allow' });
      expect(answer).not.toHaveProperty('updatedPermissions');
    }
  });

  it('文件修改、Agent 自带工具、其他 MCP 工具的请求形状', async () => {
    const { fake } = asking([
      { name: 'Write', input: { file_path: '/work/out.txt', content: 'x' } },
      { name: 'WebFetch', input: { url: 'https://example.com', prompt: '读一下' } },
      { name: 'mcp__github__create_issue', input: { title: 'Bug' } },
    ]);
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    const requests = [];
    for (let n = 0; n < 3; n++) {
      const request = await s.approval(n);
      requests.push(request.request);
      await s.session.respondToApproval(request.approvalId, { decision: 'accept' });
    }
    await s.completed(turnId);
    expect(requests).toEqual([
      { kind: 'file-change', reason: null, files: ['/work/out.txt'], rule: null },
      { kind: 'tool', tool: 'WebFetch', server: null, reason: 'https://example.com', files: [], rule: 'WebFetch' },
      { kind: 'tool', tool: 'create_issue', server: 'github', reason: 'github.create_issue', files: [], rule: 'mcp__github__create_issue' },
    ]);
  });

  it('AskUserQuestion：任何模式下都发提问；回答按题目全文放进 updatedInput.answers，多选用逗号连接', async () => {
    const input = {
      questions: [
        {
          question: 'Which aspect ratio should the export use?',
          header: 'Ratio',
          options: [
            { label: '16:9', description: 'Landscape' },
            { label: '9:16', description: 'Vertical' },
          ],
          multiSelect: false,
        },
        { question: 'Which tracks? ', header: 'Tracks', options: ['Voice', 'Music'], multiSelect: true },
      ],
    };
    const { fake, answers } = asking([{ name: 'AskUserQuestion', input }]);
    for (const accessMode of ['ask', 'fullAccess'] as AgentMode[]) {
      const s = track(open(fake, { accessMode }));
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ accessMode }));
      const asked = await s.approval(0);
      expect(asked.request).toEqual({
        kind: 'question',
        reason: null,
        rule: null,
        questions: [
          {
            id: 'q1',
            header: 'Ratio',
            question: 'Which aspect ratio should the export use?',
            options: [
              { label: '16:9', description: 'Landscape' },
              { label: '9:16', description: 'Vertical' },
            ],
            multiSelect: false,
            allowOther: true,
          },
          {
            id: 'q2',
            header: 'Tracks',
            question: 'Which tracks?',
            options: [
              { label: 'Voice', description: null },
              { label: 'Music', description: null },
            ],
            multiSelect: true,
            allowOther: true,
          },
        ],
      });
      await s.session.respondToApproval(asked.approvalId, { decision: 'accept', answers: { q1: ['9:16'], q2: ['Voice', 'Music'] } });
      await s.completed(turnId);
      const step = s.items().find((i): i is ToolItem => i.kind === 'tool-call')!;
      expect(step).toMatchObject({ title: 'AskUserQuestion Which aspect ratio should the export use?', status: 'completed' });
    }
    // 键是输入里原样的题目全文（含尾随空格）；用 header 当键时 CLI 只会告诉 Claude「用户没有回答」。
    const expected = { ...input, answers: { 'Which aspect ratio should the export use?': '9:16', 'Which tracks? ': 'Voice, Music' } };
    expect(answers).toEqual([
      { behavior: 'allow', updatedInput: expected },
      { behavior: 'allow', updatedInput: expected },
    ]);
  });

  it('AskUserQuestion：拒绝带 Harness 给的说明（没有时用默认说明）；受限调用里不发提问、直接拒绝', async () => {
    const input = { questions: [{ question: 'Pick one', header: 'Pick', options: [{ label: 'A' }, { label: 'B' }] }] };
    const { fake, answers } = asking([
      { name: 'AskUserQuestion', input },
      { name: 'AskUserQuestion', input },
    ]);
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval(0)).approvalId, { decision: 'decline', message: 'The user replied with a message.' });
    await s.session.respondToApproval((await s.approval(1)).approvalId, { decision: 'decline' });
    await s.completed(turnId);
    expect(answers[0]).toEqual({ behavior: 'deny', message: 'The user replied with a message.' });
    expect(answers[1]).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/declined to answer/) });
    expect((s.items() as ToolItem[]).map((i) => i.status)).toEqual(['declined', 'declined']);

    const confined: Array<PermissionResult | null> = [];
    const fake2 = createFakeClaude({
      turn: async (t) => {
        confined.push(await t.ask('AskUserQuestion', input));
        t.result();
      },
    });
    const c = track(open(fake2, { cwd: '/work', confinement: 'cwd-write-only' }));
    const second = await c.session.startTurn({ text: 'go' }, settings());
    await c.completed(second.turnId);
    expect(c.of('approval.requested')).toEqual([]);
    expect(confined[0]).toMatchObject({ behavior: 'deny', message: expect.stringMatching(/Nobody can answer/) });
  });

  it('claudeQuestions / claudeAnswers：没有题目的项丢掉，题号按原位置；没答的题不放键', () => {
    const input = { questions: [{ header: 'x' }, { question: 'Real?', options: [] }] };
    const questions = claudeQuestions(input);
    expect(questions).toEqual([{ id: 'q2', header: '', question: 'Real?', options: [], multiSelect: false, allowOther: true }]);
    expect(claudeAnswers(new Map([['q2', 'Real?'], ['q3', 'Other?']]), { q2: ['Yes'] })).toEqual({ 'Real?': 'Yes' });
  });

  it('ExitPlanMode：映射成方案审批（带全文），不记会话级放行；批准不再提示切换模式，没给说明的拒绝带默认说明', async () => {
    const plan = '# 方案\n\n1. 剪掉开头的静音\n2. 加字幕';
    const { fake, answers } = asking([
      { name: 'ExitPlanMode', input: { plan } },
      { name: 'ExitPlanMode', input: { plan } },
    ]);
    const s = track(open(fake, { accessMode: 'plan' }));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'plan' }));
    const first = await s.approval(0);
    expect(first.request).toEqual({ kind: 'plan', plan, reason: null, rule: null });
    await s.session.respondToApproval(first.approvalId, { decision: 'accept-for-session' });
    // 会话级放行对它不生效：下一个方案照样要问。
    const second = await s.approval(1);
    await s.session.respondToApproval(second.approvalId, { decision: 'decline' });
    await s.completed(turnId);
    expect(answers.map((a) => a?.behavior)).toEqual(['allow', 'deny']);
    expect(answers[1]).toMatchObject({ message: expect.stringMatching(/didn't approve the plan/) });
    // 访问模式由 Harness 在批准时切换，Driver 不再提示用户自己切。
    expect(s.of('session.warning')).toEqual([]);
    // 时间线上那一步的 detail 是计划全文。
    const steps = s.items().filter((i): i is ToolItem => i.kind === 'tool-call');
    expect(steps[0]).toMatchObject({ detail: plan, status: 'completed' });
  });

  it('ExitPlanMode：批准带了访问模式时先把 CLI 切到对应的权限模式再放行，下一轮不再重切；没带模式或拒绝时不切', async () => {
    const plan = '# 方案\n\n1. 加字幕';
    const switchedBeforeAnswer: unknown[][] = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        const id = t.toolUse('ExitPlanMode', { plan });
        const answer = await t.ask('ExitPlanMode', { plan }, id);
        switchedBeforeAnswer.push(fake.last().callsOf('setPermissionMode'));
        if (answer?.behavior === 'allow') t.toolResult(id, 'ok');
        else t.toolResult(id, answer?.message ?? 'denied', true);
        t.result();
      },
    });
    const s = track(open(fake, { accessMode: 'plan' }));
    const first = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'plan' }));
    await s.session.respondToApproval((await s.approval(0)).approvalId, { decision: 'accept', accessMode: 'autoAcceptEdits' });
    await s.completed(first.turnId);
    // 实测只放行时 CLI 退到 default：先切再放行，本回合余下的修改才按「自动接受修改」走。
    expect(switchedBeforeAnswer[0]).toEqual([['acceptEdits']]);
    const second = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'autoAcceptEdits' }));
    await s.session.respondToApproval((await s.approval(1)).approvalId, { decision: 'accept' });
    await s.completed(second.turnId);
    const third = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'autoAcceptEdits' }));
    await s.session.respondToApproval((await s.approval(2)).approvalId, { decision: 'decline' });
    await s.completed(third.turnId);
    expect(fake.last().callsOf('setPermissionMode')).toEqual([['acceptEdits']]);
  });

  it('approvalRequest：越界路径并进文件列表，decisionReason 作为理由；复合命令没有规则，只按原文放行', () => {
    const signal = new AbortController().signal;
    expect(
      approvalRequest('Edit', { file_path: '/work/a.ts' }, { signal, toolUseID: 't', requestId: 'r', blockedPath: '/etc/hosts', decisionReason: '路径在工作目录之外' }, '/work'),
    ).toEqual({ request: { kind: 'file-change', reason: '路径在工作目录之外', files: ['/work/a.ts', '/etc/hosts'], rule: null }, grantKey: 'file-change' });
    const compound = approvalRequest('Bash', { command: 'npm install > log.txt' }, { signal, toolUseID: 't', requestId: 'r' }, '/work');
    if (compound.request.kind !== 'command') throw new Error('应是命令');
    // 规则算法归 approval-rule.ts：认不出规则时，「本会话允许」只放行一模一样的命令。
    expect(compound.grantKey).toBe(`command:${compound.request.rule ?? 'npm install > log.txt'}`);
  });

  it('BaoCut 自己的工具预先放行：allowedTools 与 canUseTool 都不拦；mcpServers 转成 http 配置；令牌不进日志', async () => {
    const lines: string[] = [];
    const recording: Logger = {
      debug: (m, f) => lines.push(m + JSON.stringify(f ?? {})),
      info: (m, f) => lines.push(m + JSON.stringify(f ?? {})),
      warn: (m, f) => lines.push(m + JSON.stringify(f ?? {})),
      error: (m, f) => lines.push(m + JSON.stringify(f ?? {})),
      child: () => recording,
    };
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        answers.push(await t.ask('mcp__baocut__timeline_apply', { ops: [] }));
        t.result();
      },
    });
    const mcpServers = { baocut: { url: 'http://127.0.0.1:4100/mcp', headers: { Authorization: 'Bearer secret-token' } } };
    const s = track(open(fake, { mcpServers }, recording));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ effort: 'turbo' }));
    await s.completed(turnId);
    expect(answers).toEqual([{ behavior: 'allow', updatedInput: { ops: [] } }]);
    expect(s.of('approval.requested')).toHaveLength(0);
    expect(fake.last().options).toMatchObject({
      mcpServers: {
        baocut: { type: 'http', url: 'http://127.0.0.1:4100/mcp', headers: { Authorization: 'Bearer secret-token' }, timeout: 86_400_000 },
      },
      allowedTools: ['mcp__baocut__*'],
      // INSTALL 是 2.1.284：早于 stdin 交付，仍走命令行。
      mcpServersDelivery: 'argv',
    });
    expect(claudeMcpServers(mcpServers)).toEqual(fake.last().options.mcpServers);
    await s.session.close();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toContain('secret-token');
  });
});

describe('claudeSettingsOptions', () => {
  it('只在这个会话里关掉与 BaoCut 的工具重复的插件：写在 flag 层，不改用户的设置；没有要关的就不写', async () => {
    const fake = createFakeClaude({ turn: (t) => t.result() });
    const s = track(open(fake, { disabledPlugins: ['open-artifacts@open-artifacts'], env: { SESSION_ENV: 'on' } }));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    expect(fake.last().options.settings).toEqual({ disableAllHooks: true, enabledPlugins: { 'open-artifacts@open-artifacts': false } });
    expect(fake.last().options.settingSources).toEqual(['user']);
    expect(fake.last().options.env).toEqual({ ...INSTALL.env, SESSION_ENV: 'on' });
    expect(claudeSettingsOptions().settings).toEqual({ disableAllHooks: true });
  });
});

describe('claudeMcpServersDelivery', () => {
  it('2.1.326 起与读不出版本时经 stdin 交付，更旧的走命令行', () => {
    expect(claudeMcpServersDelivery('2.1.326')).toBe('initialize');
    expect(claudeMcpServersDelivery('2.2.0')).toBe('initialize');
    expect(claudeMcpServersDelivery(null)).toBe('initialize');
    expect(claudeMcpServersDelivery('2.1.325')).toBe('argv');
  });
});

describe('ClaudeSession：中断与插话', () => {
  it('中断：挂着的审批结清，Query 收到 interrupt，回合记为 interrupted；不在跑时 not-running', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        const id = t.toolUse('Bash', { command: 'sleep 100' });
        answers.push(await t.ask('Bash', { command: 'sleep 100' }, id));
        await t.interrupted();
        t.toolResult(id, 'Interrupted by user', true);
        t.result({ subtype: 'error_during_execution', terminal_reason: 'aborted_tools' });
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    const request = await s.approval(0);
    expect(await s.session.interrupt('turn_other')).toEqual({ status: 'not-running' });
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'requested' });
    expect(fake.last().callsOf('interrupt')).toHaveLength(1);
    expect(s.of('approval.resolved')).toEqual([{ type: 'approval.resolved', approvalId: request.approvalId }]);
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'interrupted', error: null, errorCode: null });
    expect(answers[0]).toMatchObject({ behavior: 'deny' });
    expect((s.items()[0] as ToolItem).status).toBe('interrupted');
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'not-running' });
  });

  it('进程还在起的时候停止：消息没交出去，回合当场停下；下一轮照常等它起好', async () => {
    let started!: () => void;
    const startup = new Promise<void>((resolve) => (started = resolve));
    const fake = createFakeClaude({ startup: () => startup });
    const s = track(open(fake));
    const first = await s.session.startTurn({ text: '停掉的' }, settings());
    const steer = s.session.steer(first.turnId, { text: '补一句' });
    expect(await s.session.interrupt(first.turnId)).toEqual({ status: 'requested' });
    expect(await s.completed(first.turnId)).toMatchObject({ outcome: 'interrupted', error: null, errorCode: null });
    expect(fake.last().callsOf('interrupt')).toHaveLength(0);

    const second = await s.session.startTurn({ text: '接着来' }, settings());
    expect(fake.last().inputs).toHaveLength(0);
    started();
    expect(await steer).toBe('unavailable');
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.queries).toHaveLength(1);
    expect(fake.last().inputs.map((m) => m.message.content)).toEqual([[{ type: 'text', text: '接着来' }]]);
    expect(s.of('turn.completed')).toHaveLength(2);
  });

  it('消息交出去了、Claude 还没开始：撤回成功就由这边结束；撤不回来照常中断', async () => {
    for (const withdrawn of [true, false]) {
      const fake = createFakeClaude({
        withdraw: () => withdrawn,
        turn: async (t) => {
          await t.interrupted();
          if (!withdrawn) t.result({ subtype: 'error_during_execution', terminal_reason: 'aborted_streaming' });
        },
      });
      const s = track(open(fake));
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
      await until(() => fake.last().inputs[0]);
      expect(await s.session.interrupt(turnId)).toEqual({ status: 'requested' });
      expect(await s.completed(turnId)).toMatchObject({ outcome: 'interrupted', error: null });
      expect(fake.last().callsOf('cancelAsyncMessage')).toEqual([[fake.last().inputs[0]!.uuid]]);
      expect(fake.last().callsOf('interrupt')).toHaveLength(withdrawn ? 0 : 1);
      expect(s.of('turn.completed')).toHaveLength(1);
    }
  });

  it('消息撤回了，但 Claude 自己起的一轮正占着这一轮：照样中断它，等它报结果', async () => {
    const fake = createFakeClaude({
      withdraw: () => true,
      turn: async (t) => {
        t.text('后台的事做完了');
        await t.interrupted();
        t.result({ subtype: 'error_during_execution', terminal_reason: 'aborted_streaming' });
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await until(() => s.items()[0]);
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'requested' });
    expect(fake.last().callsOf('interrupt')).toHaveLength(1);
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'interrupted' });
    expect(s.of('turn.completed')).toHaveLength(1);
  });

  it('中断请求失败：回执为 unknown', async () => {
    const fake = createFakeClaude({ turn: () => new Promise(() => {}) });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    fake.last().interrupt = () => Promise.reject(new Error('stdin closed'));
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'unknown' });
  });

  it('停止屏障的 cancel：拒绝并要求 Claude 结束本回合', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        answers.push(await t.ask('Bash', { command: 'rm -rf build' }));
        t.result({ subtype: 'error_during_execution', terminal_reason: 'aborted_tools' });
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval(0)).approvalId, { decision: 'cancel' });
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'interrupted' });
    expect(answers[0]).toMatchObject({ behavior: 'deny', interrupt: true });
  });

  it('插话：以 priority:next 推进同一个输入流；回合不对或已结束时 unavailable', async () => {
    const fake = createFakeClaude({
      turn: async (t) => {
        t.text('先这样');
        const steer = await t.nextSteer();
        t.text(`收到：${(steer.message.content as Array<{ text: string }>).at(-1)!.text}`);
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await until(() => s.items().length === 1);
    expect(await s.session.steer('turn_other', { text: 'x' })).toBe('unavailable');
    expect(await s.session.steer(turnId, { text: '改用 B 方案' })).toBe('accepted');
    await s.completed(turnId);
    const steer = fake.last().inputs[1]!;
    expect(steer).toMatchObject({ priority: 'next', message: { content: [{ type: 'text', text: '改用 B 方案' }] } });
    expect(fake.last().callsOf('streamInput')).toHaveLength(0);
    expect(s.items().map((i) => (i.kind === 'agent-message' ? i.text : ''))).toEqual(['先这样', '收到：改用 B 方案']);
    expect(await s.session.steer(turnId, { text: '晚了' })).toBe('unavailable');
  });

  it('插话会结清挂着的审批', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        answers.push(await t.ask('Bash', { command: 'npm publish' }));
        await t.nextSteer();
        t.text('好的，不发布了');
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    const request = await s.approval(0);
    expect(await s.session.steer(turnId, { text: '先别发布' })).toBe('accepted');
    expect(s.of('approval.resolved').map((e) => e.approvalId)).toEqual([request.approvalId]);
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    expect(answers[0]).toMatchObject({ behavior: 'deny' });
  });

  it('插话没赶上、作为下一轮排着（queued_turn_count > 0）：BaoCut 的回合等它跑完才结束', async () => {
    const fake = createFakeClaude({
      turn: async (t) => {
        t.text('第一段');
        await t.nextSteer();
        t.result({ queued_turn_count: 1 });
        t.text('第二段');
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await until(() => s.items().length === 1);
    await s.session.steer(turnId, { text: '补充一句' });
    await s.completed(turnId);
    expect(s.of('turn.completed')).toHaveLength(1);
    const texts = s.events.map((e) => (e.type === 'item.completed' && e.item.kind === 'agent-message' ? e.item.text : e.type));
    expect(texts.indexOf('第二段')).toBeLessThan(texts.indexOf('turn.completed'));
  });
});

describe('ClaudeSession：访问模式、模型与强度', () => {
  const MODES: Array<[AgentMode, string]> = [
    ['plan', 'plan'],
    ['ask', 'default'],
    ['autoAcceptEdits', 'acceptEdits'],
    ['auto', 'auto'],
    ['fullAccess', 'bypassPermissions'],
  ];

  it('访问模式（含先给方案）与 Claude 权限模式的对照，旧值先换成新值', () => {
    for (const [mode, permission] of MODES) expect(claudePermissionMode(mode)).toBe(permission);
    expect(claudePermissionMode('controlled')).toBe('default');
    expect(claudePermissionMode('authorized')).toBe('bypassPermissions');
  });

  it.each(MODES)('起 Query 时的权限模式：%s', async (mode, permission) => {
    const fake = createFakeClaude();
    const s = track(open(fake, { accessMode: mode }));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ accessMode: mode }));
    await s.completed(turnId);
    const query = fake.last();
    expect(query.options.allowDangerouslySkipPermissions).toBe(true);
    if (mode === 'auto') {
      // auto 先按 default 起，问过模型支持 auto 再切过去。
      expect(query.options.permissionMode).toBe('default');
      expect(query.callsOf('setPermissionMode')).toEqual([['auto']]);
      expect(query.callsOf('supportedModels')).toHaveLength(1);
    } else {
      expect(query.options.permissionMode).toBe(permission);
      expect(query.callsOf('setPermissionMode')).toEqual([]);
    }
  });

  it('换档：同一个 Query 上 setPermissionMode', async () => {
    const fake = createFakeClaude();
    const s = track(open(fake));
    for (const mode of ['ask', 'fullAccess', 'autoAcceptEdits', 'auto', 'plan', 'ask'] as AgentMode[]) {
      const { turnId } = await s.session.startTurn({ text: mode }, settings({ accessMode: mode }));
      await s.completed(turnId);
    }
    expect(fake.queries).toHaveLength(1);
    expect(fake.last().callsOf('setPermissionMode')).toEqual([['bypassPermissions'], ['acceptEdits'], ['auto'], ['plan'], ['default']]);
  });

  it('auto 遇到不支持的模型：退回逐项询问并提示一次', async () => {
    const fake = createFakeClaude();
    const s = track(open(fake, { accessMode: 'auto', model: 'haiku' }));
    for (let i = 0; i < 2; i++) {
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'auto', model: 'haiku' }));
      expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    }
    expect(fake.last().options).toMatchObject({ model: 'haiku', permissionMode: 'default' });
    expect(fake.last().callsOf('setPermissionMode')).toEqual([]);
    const warnings = s.of('session.warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toMatch(/haiku.*「自动」.*「逐项询问」/);
  });

  it('auto 被 CLI 拒绝（setPermissionMode 抛错）：退回逐项询问并提示，回合照常进行', async () => {
    const fake = createFakeClaude({ rejectModes: ['auto'] });
    const s = track(open(fake, { accessMode: 'fullAccess' }));
    const first = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'fullAccess' }));
    await s.completed(first.turnId);
    const second = await s.session.startTurn({ text: 'go' }, settings({ accessMode: 'auto' }));
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.last().callsOf('setPermissionMode')).toEqual([['auto'], ['default']]);
    expect(s.of('session.warning')[0]!.message).toMatch(/permission mode auto is not available/);
  });

  it('模型：变了就 setModel，回到默认传 undefined；切换失败时以 AGENT_MODEL_UNAVAILABLE 拒绝这一轮', async () => {
    const fake = createFakeClaude();
    const s = track(open(fake));
    for (const model of [null, 'sonnet', 'sonnet', null]) {
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings({ model }));
      await s.completed(turnId);
    }
    expect(fake.last().callsOf('setModel')).toEqual([['sonnet'], [undefined]]);

    fake.last().setModel = () => Promise.reject(new Error('unknown model'));
    await expect(s.session.startTurn({ text: 'go' }, settings({ model: 'claude-nope' }))).rejects.toMatchObject({
      agentCode: 'AGENT_MODEL_UNAVAILABLE',
    });
    expect(s.of('turn.started')).toHaveLength(4);
  });

  it('强度：起 Query 时给；变了就带恢复句柄重启 Query；认不出的强度按默认', async () => {
    const fake = createFakeClaude({ sessionId: 'sess-e' });
    const s = track(open(fake));
    const first = await s.session.startTurn({ text: 'go' }, settings({ effort: 'high', model: 'sonnet' }));
    await s.completed(first.turnId);
    expect(fake.last().options).toMatchObject({ effort: 'high', model: 'sonnet' });

    const second = await s.session.startTurn({ text: 'go' }, settings({ effort: 'max', model: 'sonnet' }));
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.queries).toHaveLength(2);
    const [old, current] = fake.queries;
    expect(old!.closed).toBe(true);
    await until(() => old!.inputEnded);
    expect(old!.inputs).toHaveLength(1);
    expect(current!.options).toMatchObject({ effort: 'max', model: 'sonnet', resume: 'sess-e' });
    expect(current!.inputs).toHaveLength(1);

    const third = await s.session.startTurn({ text: 'go' }, settings({ effort: 'turbo', model: 'sonnet' }));
    await s.completed(third.turnId);
    expect(fake.queries).toHaveLength(3);
    expect(fake.last().options).not.toHaveProperty('effort');
    expect(s.session.describePersistence()).toEqual({ driverId: 'claude', data: { sessionId: 'sess-e', promptHash: promptHash() } });
  });
  it('强度：后台任务还在跑时不重启 Query（重启会结束它们），跑完之后的第一轮再换', async () => {
    let turns = 0;
    const fake = createFakeClaude({
      sessionId: 'sess-b',
      turn: (t) => {
        if (turns++ === 0) {
          t.emit({
            type: 'system',
            subtype: 'background_tasks_changed',
            tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'npm run dev' }],
            session_id: t.query.sessionId,
            uuid: 'u',
          } as unknown as SDKMessage);
        }
        t.result();
      },
    });
    const s = track(open(fake));
    const first = await s.session.startTurn({ text: 'go' }, settings({ effort: 'high' }));
    await s.completed(first.turnId);
    expect(await s.session.canRelease!()).toBe(false);

    const second = await s.session.startTurn({ text: 'go' }, settings({ effort: 'max' }));
    expect(await s.completed(second.turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.queries).toHaveLength(1);
    expect(fake.last().closed).toBe(false);

    fake.last().emit({ type: 'system', subtype: 'background_tasks_changed', tasks: [], session_id: 'sess-b', uuid: 'u' } as unknown as SDKMessage);
    for (let i = 0; i < 200 && !(await s.session.canRelease!()); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(await s.session.canRelease!()).toBe(true);
    const third = await s.session.startTurn({ text: 'go' }, settings({ effort: 'max' }));
    await s.completed(third.turnId);
    expect(fake.queries).toHaveLength(2);
    expect(fake.last().options).toMatchObject({ effort: 'max', resume: 'sess-b' });
  });
});

describe('ClaudeSession：恢复、错误与退出', () => {
  it('恢复句柄：第一轮之前就能给出；起 Query 时带 resume；别的 Driver 的句柄不认', async () => {
    const fake = createFakeClaude();
    const s = track(open(fake, { resume: { driverId: 'claude', data: { sessionId: 'old-1' } } }));
    expect(s.session.describePersistence()).toEqual({ driverId: 'claude', data: { sessionId: 'old-1' } });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.last().options.resume).toBe('old-1');
    expect(s.session.describePersistence()).toEqual({ driverId: 'claude', data: { sessionId: 'old-1', promptDetached: true } });

    const other = track(open(createFakeClaude(), { resume: { driverId: 'codex', data: { threadId: 'thr-1' } } }));
    expect(other.session.describePersistence()).toBeNull();
  });

  it('系统提示词：指令没变时恢复沿用原生会话里记下的那份；变了、不知道记的是哪份时重新拼，之后一直重新拼', async () => {
    const resumed = async (data: Record<string, unknown>, developerInstructions: string) => {
      const fake = createFakeClaude();
      const s = track(open(fake, { resume: { driverId: 'claude', data }, developerInstructions }));
      await s.completed((await s.session.startTurn({ text: 'go' }, settings())).turnId);
      return { prompt: fake.last().options.systemPrompt, data: s.session.describePersistence()!.data as Record<string, unknown> };
    };
    const preset = { type: 'preset', preset: 'claude_code' };
    const same = await resumed({ sessionId: 'a', promptHash: promptHash('v1') }, 'v1');
    expect(same).toEqual({ prompt: { ...preset, append: 'v1' }, data: { sessionId: 'a', promptHash: promptHash('v1') } });

    const changed = await resumed(same.data, 'v2');
    expect(changed).toEqual({ prompt: { ...preset, append: 'v2', snapshot: false }, data: { sessionId: 'a', promptDetached: true } });
    // 改回去也不行：原生会话里留着的那份早就不是上一次用的了。
    expect(await resumed(changed.data, 'v1')).toEqual({ prompt: { ...preset, append: 'v1', snapshot: false }, data: { sessionId: 'a', promptDetached: true } });
    // 以前存的句柄、导入的会话：不知道记的是哪一份。
    expect((await resumed({ sessionId: 'b' }, 'v1')).prompt).toMatchObject({ snapshot: false });
  });

  it('原生会话恢复不了：提示，换新会话重发这一轮，句柄换成新的', async () => {
    const fake = createFakeClaude({ sessionId: 'new-1', resumable: () => false });
    const s = track(open(fake, { resume: { driverId: 'claude', data: { sessionId: 'gone-1' } } }));
    const { turnId } = await s.session.startTurn({ text: '继续' }, settings());
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    expect(fake.queries).toHaveLength(2);
    const [failed, fresh] = fake.queries;
    expect(failed!.options.resume).toBe('gone-1');
    expect(failed!.closed).toBe(true);
    expect(fresh!.options).not.toHaveProperty('resume');
    expect(fresh!.inputs[0]!.uuid).toBe(failed!.inputs[0]!.uuid);
    expect(s.of('session.warning')[0]!.message).toMatch(/无法恢复.*No conversation found with session ID: gone-1/);
    expect(s.of('turn.started')).toHaveLength(1);
    expect(s.of('turn.completed')).toHaveLength(1);
    expect(s.session.describePersistence()).toEqual({ driverId: 'claude', data: { sessionId: 'new-1', promptHash: promptHash() } });
  });

  it('恢复时进程没建立会话就退了：说了没有这个会话才换新的，别的原因按进程退出结束、不另开', async () => {
    const exitWith = async (stderr: string) => {
      // 一直停在启动里：进程在建立会话之前就没了。
      const fake = createFakeClaude({ sessionId: 'new-1', startup: () => new Promise(() => undefined) });
      const s = track(open(fake, { resume: { driverId: 'claude', data: { sessionId: 'old-1' } } }));
      void s.session.startTurn({ text: '继续' }, settings()).catch(() => undefined);
      await until(() => fake.queries[0]);
      fake.queries[0]!.options.stderr!(stderr);
      fake.queries[0]!.crash(new Error('Claude Code process exited with code 1'));
      return { fake, s };
    };
    const gone = await exitWith('No conversation found with session ID: old-1\n');
    await until(() => gone.fake.queries[1]);
    expect(gone.fake.queries[1]!.options).not.toHaveProperty('resume');
    expect(gone.s.of('session.warning')[0]!.message).toMatch(/无法恢复.*No conversation found with session ID: old-1/);

    const kept = await exitWith('Error: settings file is locked\n');
    expect((await until(() => kept.s.of('session.exited')[0])).error).toContain('exited with code 1');
    expect(kept.fake.queries).toHaveLength(1);
    expect(kept.s.of('session.warning')).toHaveLength(0);
    expect(kept.s.session.describePersistence()).toMatchObject({ data: { sessionId: 'old-1' } });
  });

  it('clears a recovered main-turn error and preserves a rejected rate limit on failure', async () => {
    const fake = createFakeClaude({
      turn: (t) => {
        t.apiError('overloaded', 'retrying');
        t.text('recovered');
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    const done = await s.completed(turnId);
    expect(done).toMatchObject({ outcome: 'completed', error: null, errorCode: null });
    expect(done).not.toHaveProperty('providerErrorCode');

    const rejected = track(open(createFakeClaude({
      turn: (t) => {
        t.emit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' }, uuid: crypto.randomUUID(), session_id: t.query.sessionId });
        t.result({ is_error: true, result: 'Limit reached' });
      },
    })));
    const next = await rejected.session.startTurn({ text: 'go' }, settings());
    expect(await rejected.completed(next.turnId)).toMatchObject({ outcome: 'failed', errorCode: 'AGENT_RATE_LIMITED', providerErrorCode: 'rate_limit' });
  });

  const ERRORS: Array<[SDKAssistantMessageError, string | null]> = [
    ['authentication_failed', 'AGENT_AUTH_REQUIRED'],
    ['oauth_org_not_allowed', 'AGENT_AUTH_REQUIRED'],
    ['account_on_hold', 'AGENT_AUTH_REQUIRED'],
    ['verification_required', 'AGENT_AUTH_REQUIRED'],
    ['cloud_credential_error', 'AGENT_AUTH_REQUIRED'],
    ['billing_error', 'AGENT_BILLING_REQUIRED'],
    ['model_not_found', 'AGENT_MODEL_UNAVAILABLE'],
    ['rate_limit', 'AGENT_RATE_LIMITED'],
    ['overloaded', 'AGENT_RATE_LIMITED'],
    ['invalid_request', null],
    ['server_error', null],
    ['unknown', null],
    ['max_output_tokens', null],
  ];

  it.each(ERRORS)('出错的回合：%s → %s；错误原文随 turn.completed 带出，不重复成一条回复', async (error, code) => {
    const fake = createFakeClaude({
      turn: (t) => {
        t.apiError(error, `API Error: ${error}`);
        t.result({ is_error: true, result: `API Error: ${error}` });
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    expect(await s.completed(turnId)).toEqual({ type: 'turn.completed', turnId, outcome: 'failed', error: `API Error: ${error}`, errorCode: code, providerErrorCode: error });
    expect(s.items()).toEqual([]);
  });

  it('API 重试发 session.error（willRetry）；启动就失败的结果按 startup_failure_reason 分类', async () => {
    const fake = createFakeClaude({
      turn: (t) => {
        t.emit({
          type: 'system',
          subtype: 'api_retry',
          attempt: 1,
          max_retries: 10,
          retry_delay_ms: 500,
          error_status: 529,
          error: 'overloaded',
          session_id: t.query.sessionId,
          uuid: 'u',
        } as unknown as SDKMessage);
        t.result({ subtype: 'error_during_execution', errors: ['Claude Code 版本太旧'], startup_failure_reason: 'cli_version_too_old' });
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'failed', error: 'Claude Code 版本太旧', errorCode: 'AGENT_OUTDATED' });
    expect(s.of('session.error')).toEqual([
      {
        type: 'session.error',
        turnId,
        message: expect.stringContaining('overloaded'),
        messageRef: expect.objectContaining({ key: 'driversClaude.apiRetry' }),
        willRetry: true,
        code: 'AGENT_RATE_LIMITED',
      },
    ]);
  });

  it('压缩边界（compact_boundary）发 context.compacted，带当前回合', async () => {
    const fake = createFakeClaude({
      turn: (t) => {
        t.emit({
          type: 'system',
          subtype: 'compact_boundary',
          compact_metadata: { trigger: 'auto', pre_tokens: 150000 },
          session_id: t.query.sessionId,
          uuid: 'u',
        } as unknown as SDKMessage);
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    expect(s.of('context.compacted')).toEqual([{ type: 'context.compacted', turnId }]);
  });

  it('系统提示（notification）：high / immediate 作为会话警告，去掉 stop hook 的「ctrl+o」；别的只记日志', async () => {
    const notification = (key: string, text: string, priority: string, sessionId: string) =>
      ({ type: 'system', subtype: 'notification', key, text, priority, timeout_ms: 8000, session_id: sessionId, uuid: `u-${key}` }) as unknown as SDKMessage;
    const fake = createFakeClaude({
      turn: (t) => {
        t.emit(notification('code-mode-opt-in', "Code Mode isn't available.", 'medium', t.query.sessionId));
        t.emit(notification('urgent', 'Something needs attention.', 'immediate', t.query.sessionId));
        t.emit(notification('stop-hook-error', 'stop hook problem · ctrl+o to see', 'high', t.query.sessionId));
        t.result();
      },
    });
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    expect(s.of('session.warning').map((e) => e.message)).toEqual(['Something needs attention.', 'stop hook problem']);
  });

  it('后台任务（background_tasks_changed，整份替换、ambient 不算）还在跑时 canRelease 为 false，跑完了为 true', async () => {
    const changed = (tasks: Array<{ task_id: string; ambient?: boolean }>, sessionId: string) =>
      ({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: tasks.map((task) => ({ task_type: 'local_bash', description: 'npm run dev', ...task })),
        session_id: sessionId,
        uuid: 'u',
      }) as unknown as SDKMessage;
    const fake = createFakeClaude({
      turn: (t) => {
        t.emit(changed([{ task_id: 'b1' }, { task_id: 'w1', ambient: true }], t.query.sessionId));
        t.result();
      },
    });
    const s = track(open(fake));
    expect(await s.session.canRelease!()).toBe(true);
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    expect(await s.session.canRelease!()).toBe(false);
    fake.last().emit(changed([{ task_id: 'w1', ambient: true }], fake.last().sessionId));
    let released = false;
    for (let i = 0; i < 200 && !released; i++) {
      released = await s.session.canRelease!();
      if (!released) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(released).toBe(true);
  });

  it('待办：TodoWrite 整份发 todo.updated；TaskCreate 建的任务在下一个回合被 TaskUpdate 改，清单跨回合累加', async () => {
    let round = 0;
    const fake = createFakeClaude({
      turn: (t) => {
        round += 1;
        if (round === 1) {
          t.toolResult(t.toolUse('TodoWrite', { todos: [{ content: 'Read the brief', status: 'in_progress', activeForm: 'Reading' }] }), 'ok');
          const id = t.toolUse('TaskCreate', { subject: 'Cut the intro', description: 'd' });
          t.emit({
            type: 'user',
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'Task #1 created' }] },
            parent_tool_use_id: null,
            tool_use_result: { task: { id: '1', subject: 'Cut the intro' } },
            session_id: t.query.sessionId,
          } as unknown as SDKMessage);
        } else {
          t.toolResult(t.toolUse('TaskUpdate', { taskId: '1', status: 'completed' }), 'Updated task #1');
        }
        t.result();
      },
    });
    const s = track(open(fake));
    const first = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(first.turnId);
    const second = await s.session.startTurn({ text: 'again' }, settings());
    await s.completed(second.turnId);
    // TodoWrite 整份替换；TaskCreate 加在后面（id 来自结果）；第二个回合的 TaskUpdate 改的是第一个回合建的任务。
    expect(s.of('todo.updated')).toEqual([
      { type: 'todo.updated', turnId: first.turnId, items: [{ text: 'Read the brief', status: 'inProgress', activeForm: 'Reading' }] },
      {
        type: 'todo.updated',
        turnId: first.turnId,
        items: [
          { text: 'Read the brief', status: 'inProgress', activeForm: 'Reading' },
          { text: 'Cut the intro', status: 'pending' },
        ],
      },
      {
        type: 'todo.updated',
        turnId: second.turnId,
        items: [
          { text: 'Read the brief', status: 'inProgress', activeForm: 'Reading' },
          { text: 'Cut the intro', status: 'completed' },
        ],
      },
    ]);
  });

  it('进程出错退出：挂着的审批结清，发 session.exited 带原因', async () => {
    const fake = createFakeClaude({ turn: async (t) => void (await t.ask('Bash', { command: 'ls' })) });
    const s = track(open(fake));
    await s.session.startTurn({ text: 'go' }, settings());
    const request = await s.approval(0);
    fake.last().crash(new Error('Claude Code process exited with code 1'));
    const exited = await until(() => s.of('session.exited')[0]);
    expect(exited.error).toBe('Claude Code process exited with code 1');
    // 输出流抛错时进程未必已经退出：Query 照样关掉。
    expect(fake.last().closed).toBe(true);
    expect(s.of('approval.resolved').map((e) => e.approvalId)).toEqual([request.approvalId]);
    // 进程退出即会话结束：之后的 close() 不再发第二条 session.exited，也不能再开回合。
    await s.session.close();
    expect(s.of('session.exited')).toHaveLength(1);
    await expect(s.session.startTurn({ text: 'go' }, settings())).rejects.toThrow(/已关闭/);
  });

  it('进程自己结束：session.exited 带 stderr 的最后一行', async () => {
    const fake = createFakeClaude();
    const s = track(open(fake));
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.completed(turnId);
    fake.last().options.stderr!('warming up\nfatal: lost connection\n');
    fake.last().end();
    expect(await until(() => s.of('session.exited')[0])).toEqual({ type: 'session.exited', error: 'fatal: lost connection' });
  });

  it('close：结清审批、关掉 Query、只发一次 session.exited；之后不能再开回合', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({ turn: async (t) => void answers.push(await t.ask('Bash', { command: 'ls' })) });
    const s = open(fake);
    await s.session.startTurn({ text: 'go' }, settings());
    const request = await s.approval(0);
    await s.session.close();
    await s.session.close();
    expect(s.of('approval.resolved').map((e) => e.approvalId)).toEqual([request.approvalId]);
    expect(answers[0]).toMatchObject({ behavior: 'deny' });
    expect(fake.last().closed).toBe(true);
    await until(() => fake.last().inputEnded);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(s.of('session.exited')).toEqual([{ type: 'session.exited', error: null }]);
    await expect(s.session.startTurn({ text: 'go' }, settings())).rejects.toThrow(/已关闭/);
  });
});

describe('ClaudeSession：图片与受限调用', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-claude-session-'));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('图片读成 base64 的 image 块放在文字前面；image/jpg 归一成 image/jpeg；不支持的格式直接拒绝', async () => {
    const png = path.join(dir, 'a.png');
    const jpg = path.join(dir, 'b.jpg');
    await fs.writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    await fs.writeFile(jpg, Buffer.from([0xff, 0xd8, 0xff]));
    const fake = createFakeClaude();
    const s = track(open(fake));

    await expect(
      s.session.startTurn({ text: '看图', images: [{ path: path.join(dir, 'c.bmp'), mimeType: 'image/bmp' }] }, settings()),
    ).rejects.toThrow(/不支持这种图片格式/);
    expect(fake.queries).toHaveLength(0);
    expect(s.events).toEqual([]);

    const { turnId } = await s.session.startTurn(
      { text: '看图', images: [{ path: png, mimeType: 'image/png' }, { path: jpg, mimeType: 'image/jpg' }] },
      settings(),
    );
    await s.completed(turnId);
    expect(fake.last().inputs[0]!.message.content).toEqual([
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64') } },
      { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from([0xff, 0xd8, 0xff]).toString('base64') } },
      { type: 'text', text: '看图' },
    ]);
  });

  it('读图片的时候会话关了：这一轮被拒，不再起 Query', async () => {
    const png = path.join(dir, 'a.png');
    await fs.writeFile(png, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const fake = createFakeClaude();
    const s = track(open(fake));
    const started = s.session.startTurn({ text: '看图', images: [{ path: png, mimeType: 'image/png' }] }, settings());
    await s.session.close();
    await expect(started).rejects.toThrow(/已关闭/);
    expect(fake.queries).toHaveLength(0);
  });

  it('受限调用（cwd-write-only）：acceptEdits 加沙箱，不给 MCP 服务，要问的一律拒绝、不发审批', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        answers.push(await t.ask('Bash', { command: 'curl https://example.com' }));
        answers.push(await t.ask('Write', { file_path: '/etc/hosts', content: '' }));
        t.result();
      },
    });
    const s = track(
      open(fake, {
        cwd: dir,
        accessMode: 'fullAccess',
        confinement: 'cwd-write-only',
        mcpServers: { baocut: { url: 'http://127.0.0.1:4100/mcp', headers: {} } },
      }),
    );
    const { turnId } = await s.session.startTurn({ text: '生成一张图' }, settings({ accessMode: 'fullAccess' }));
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    const query = fake.last();
    expect(query.options).toMatchObject({
      cwd: dir,
      permissionMode: 'acceptEdits',
      allowDangerouslySkipPermissions: false,
      sandbox: { enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
    });
    expect(query.options).not.toHaveProperty('mcpServers');
    expect(query.callsOf('setPermissionMode')).toEqual([]);
    expect(answers.map((a) => a?.behavior)).toEqual(['deny', 'deny']);
    expect(s.of('approval.requested')).toEqual([]);
  });

  it('只要文字的调用（no-tools）：没有内置工具、不接 MCP、不落盘、不要沙箱，来问的工具一律拒绝', async () => {
    const answers: Array<PermissionResult | null> = [];
    const fake = createFakeClaude({
      turn: async (t) => {
        answers.push(await t.ask('Bash', { command: 'ls' }));
        answers.push(await t.ask('AskUserQuestion', { questions: [{ question: 'q', options: [{ label: 'a' }] }] }));
        t.text('译文');
        t.result();
      },
    });
    const s = track(
      open(fake, {
        cwd: dir,
        accessMode: 'fullAccess',
        confinement: 'no-tools',
        developerInstructions: 'Translate.',
        mcpServers: { baocut: { url: 'http://127.0.0.1:4100/mcp', headers: {} } },
      }),
    );
    const { turnId } = await s.session.startTurn({ text: '你好' }, settings({ accessMode: 'fullAccess' }));
    expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    const query = fake.last();
    expect(query.options).toMatchObject({
      cwd: dir,
      permissionMode: 'default',
      allowDangerouslySkipPermissions: false,
      tools: [],
      strictMcpConfig: true,
      persistSession: false,
      systemPrompt: 'Translate.',
    });
    expect(query.options).not.toHaveProperty('sandbox');
    expect(query.options).not.toHaveProperty('mcpServers');
    expect(query.callsOf('setPermissionMode')).toEqual([]);
    expect(answers.map((a) => a?.behavior)).toEqual(['deny', 'deny']);
    expect(s.of('approval.requested')).toEqual([]);
  });
});

describe('ClaudeDriver → ClaudeSession', () => {
  it('经 Driver 建的会话用找到的 claude 与它的环境', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-claude-wire-'));
    try {
      const cli = await createFakeClaudeCli(path.join(dir, 'fake'));
      const fake = createFakeClaude();
      const driver = new ClaudeDriver(silentLogger, { locate: cli.locate, queryFactory: fake.factory });
      const session = await driver.createSession({ cwd: dir, accessMode: 'ask', model: null, effort: null, resume: null });
      const events: AgentEvent[] = [];
      session.subscribe((e) => events.push(e));
      const { turnId } = await session.startTurn({ text: 'hi' }, settings());
      await until(() => events.find((e) => e.type === 'turn.completed' && e.turnId === turnId));
      expect(fake.last().options.pathToClaudeCodeExecutable).toBe(cli.command);
      expect(fake.last().options.env).toMatchObject({ FAKE_CLAUDE_DIR: cli.dir });
      await session.close();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
