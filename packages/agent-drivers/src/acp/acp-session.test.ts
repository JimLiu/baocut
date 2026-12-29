import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMode } from '@baocut/protocol';
import { silentLogger, type AgentEvent, type AgentPersistenceHandle, type AgentSession, type CreateSessionOptions } from '@baocut/harness';
import { createFakeAcp, type FakeAcp, type FakeAcpScenario } from '../testing/fake-acp.ts';
import { AcpDriver } from './acp-driver.ts';

/**
 * ACP 会话对着假智能体：新建与恢复、消息与工具事件、三种审批答复与本会话放行、取消、访问模式、MCP 不支持 HTTP 的提示。
 * 假智能体在进程启动时读场景，所以改场景之后要新开会话。
 */

async function until<T>(read: () => T | undefined | null | false, timeoutMs = 5_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

type Completed = Extract<AgentEvent, { type: 'turn.completed' }>;
type Approval = Extract<AgentEvent, { type: 'approval.requested' }>;

describe('AcpSession（假 ACP 智能体）', () => {
  let dir: string;
  let cwd: string;
  let fake: FakeAcp;
  let driver: AcpDriver;
  const open: AgentSession[] = [];

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-acp-session-'));
    cwd = path.join(dir, 'project');
    await fs.mkdir(cwd);
    fake = await createFakeAcp(path.join(dir, 'fake'));
    driver = new AcpDriver('gemini', silentLogger, { locate: fake.locate });
  });

  afterEach(async () => {
    vi.useRealTimers();
    await Promise.all(open.splice(0).map((s) => s.close()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function start(scenario: Partial<FakeAcpScenario> = {}, extra: Partial<CreateSessionOptions> = {}) {
    fake.scenario(scenario);
    const session = await driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null, ...extra });
    open.push(session);
    const events: AgentEvent[] = [];
    session.subscribe((event) => events.push(event));
    const completed = (turnId: string) =>
      until(() => events.find((e): e is Completed => e.type === 'turn.completed' && e.turnId === turnId));
    const approval = (n = 1) => until(() => events.filter((e): e is Approval => e.type === 'approval.requested')[n - 1]);
    return { session, events, completed, approval };
  }

  const settings = (accessMode: AgentMode = 'ask', model: string | null = null) => ({ accessMode, model, effort: null });

  it('Qwen Code：默认模型会话保留 MCP、逐次审批与原生恢复', async () => {
    driver = new AcpDriver('qwen', silentLogger, { locate: fake.locate });
    const first = await start({ models: 'none', turn: { reply: '你好', tool: { kind: 'edit', title: 'edit file' }, ask: 1 } }, {
      mcpServers: { baocut: { url: 'http://127.0.0.1:9/mcp', headers: {} } },
    });
    expect(fake.requests('session/new').at(-1)!.params.mcpServers).toEqual([
      { type: 'http', name: 'baocut', url: 'http://127.0.0.1:9/mcp', headers: [] },
    ]);
    const { turnId } = await first.session.startTurn({ text: 'hello' }, settings());
    const approval = await first.approval();
    await first.session.respondToApproval(approval.approvalId, { decision: 'accept' });
    expect(await first.completed(turnId)).toMatchObject({ outcome: 'completed' });
    const handle = first.session.describePersistence()!;
    expect(handle.driverId).toBe('qwen');
    const second = await start({ models: 'none' }, { resume: handle });
    expect(second.session.describePersistence()).toEqual(handle);
    expect(fake.requests('session/load')).toHaveLength(1);
  });

  it('新建会话：cwd 与 MCP 服务（Streamable HTTP）照传，第一轮前附开发者指令，消息与思考按增量到达', async () => {
    const { session, events, completed } = await start(
      { turn: { thought: 'thinking…', reply: 'hello world', plan: ['read', 'cut'] } },
      {
        mcpServers: { baocut: { url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer t' } } },
        developerInstructions: 'Use bcut.',
        env: { SESSION_ENV: 'on', NO_BROWSER: '0' },
      },
    );
    expect(session.capabilities).toEqual({ steer: false, approvals: true, resume: true, images: true });
    const created = fake.requests('session/new').at(-1)!.params;
    expect(created.cwd).toBe(cwd);
    expect(created.mcpServers).toEqual([
      { type: 'http', name: 'baocut', url: 'http://127.0.0.1:9/mcp', headers: [{ name: 'Authorization', value: 'Bearer t' }] },
    ]);
    const realCwd = await fs.realpath(cwd);
    expect(fake.log().find((e) => e.kind === 'start' && e.cwd === realCwd)?.env).toEqual({ NO_BROWSER: '1', NO_OPEN_BROWSER: '1', SESSION_ENV: 'on' });

    const { turnId } = await session.startTurn({ text: 'hi' }, settings());
    const done = await completed(turnId);
    expect(done).toMatchObject({ outcome: 'completed', error: null });
    const prompt = fake.requests('session/prompt').at(-1)!.params.prompt as Array<{ type: string; text?: string }>;
    expect(prompt[0]!.text).toContain('Use bcut.');
    expect(prompt[1]).toEqual({ type: 'text', text: 'hi' });

    const deltas = events.filter((e) => e.type === 'item.delta');
    expect(deltas.map((e) => (e as { channel: string }).channel)).toEqual(['reasoning', 'text', 'text']);
    const items = events.filter((e) => e.type === 'item.completed').map((e) => (e as { item: { kind: string; text?: string } }).item);
    expect(items).toContainEqual(expect.objectContaining({ kind: 'reasoning', text: 'thinking…' }));
    expect(items).toContainEqual(expect.objectContaining({ kind: 'agent-message', text: '- [x] read\n- [ ] cut' }));
    expect(events.filter((e) => e.type === 'todo.updated')).toEqual([
      {
        type: 'todo.updated',
        turnId,
        items: [
          { text: 'read', status: 'completed' },
          { text: 'cut', status: 'pending' },
        ],
      },
    ]);
    expect(items).toContainEqual(expect.objectContaining({ kind: 'agent-message', text: 'hello world' }));
    expect(events.indexOf(done)).toBe(events.length - 1);

    // 第二轮不再附指令。
    const second = await session.startTurn({ text: 'again' }, settings());
    await completed(second.turnId);
    expect(fake.requests('session/prompt').at(-1)!.params.prompt).toEqual([{ type: 'text', text: 'again' }]);
    expect(session.describePersistence()).toEqual({ driverId: 'gemini', data: { sessionId: created.sessionId ?? expect.any(String) } });
  });

  it('智能体不支持经 HTTP 连 MCP：不传服务，提示用不了 BaoCut 的工具', async () => {
    const { events } = await start({ mcpHttp: false }, { mcpServers: { baocut: { url: 'http://127.0.0.1:9/mcp', headers: {} } } });
    expect(fake.requests('session/new').at(-1)!.params.mcpServers).toEqual([]);
    const warning = await until(() => events.find((e) => e.type === 'session.warning'));
    expect((warning as { message: string }).message).toContain('BaoCut 的工具');
  });

  it('Antigravity：没声明 HTTP MCP 也传 BaoCut 的工具通道，开发者指令经 _meta 进系统提示，不附在第一句话前', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    const { session, events, completed } = await start(
      { mcpHttp: 'undeclared', systemPromptMeta: true, modes: ['default', 'accept-edits', 'plan'] },
      { mcpServers: { baocut: { url: 'http://127.0.0.1:9/mcp', headers: { Authorization: 'Bearer t' } } }, developerInstructions: 'Use bcut.' },
    );
    const created = fake.requests('session/new').at(-1)!.params;
    expect(created.mcpServers).toEqual([
      { type: 'http', name: 'baocut', url: 'http://127.0.0.1:9/mcp', headers: [{ name: 'Authorization', value: 'Bearer t' }] },
    ]);
    expect(created._meta).toEqual({ antigravity: { systemPrompt: { append: 'Use bcut.' } } });
    const { turnId } = await session.startTurn({ text: 'hi' }, settings('fullAccess'));
    await completed(turnId);
    expect(fake.requests('session/prompt').at(-1)!.params.prompt).toEqual([{ type: 'text', text: 'hi' }]);
    expect(events.some((e) => e.type === 'session.warning')).toBe(false);
    // 完全访问留在 default（由 Harness 放行），不发 set_mode；计划模式用 plan。
    expect(fake.requests('session/set_mode')).toEqual([]);
    const plan = await session.startTurn({ text: 'plan' }, settings('plan'));
    await completed(plan.turnId);
    expect(fake.requests('session/set_mode').map((r) => r.params.modeId)).toEqual(['plan']);
  });

  it('Antigravity：恢复时不再传 _meta 指令；旧的原生句柄（version 1 + conversationId）经 session/load 载入', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    const first = await start({ systemPromptMeta: true }, { developerInstructions: 'Use bcut.' });
    const handle = first.session.describePersistence()!;
    await start({ systemPromptMeta: true }, { resume: handle, developerInstructions: 'Use bcut.' });
    expect(fake.requests('session/load').at(-1)!.params).not.toHaveProperty('_meta');
    const legacy = { driverId: 'antigravity', data: { version: 1, conversationId: 'conv-legacy' } };
    const migrated = await start({ systemPromptMeta: true }, { resume: legacy });
    expect(fake.requests('session/load').at(-1)!.params.sessionId).toBe('conv-legacy');
    expect(migrated.session.describePersistence()).toEqual({ driverId: 'antigravity', data: { sessionId: 'conv-legacy' } });
    // 别的预设不认这种句柄。
    await start({}, { resume: { driverId: 'gemini', data: { version: 1, conversationId: 'conv-legacy' } } });
    expect(fake.requests('session/load')).toHaveLength(2);
  });

  it('恢复：支持 session/load 时加载，回放的历史不当成新内容', async () => {
    const first = await start();
    const handle = first.session.describePersistence() as AgentPersistenceHandle;
    const { session, events } = await start({}, { resume: handle });
    const loaded = fake.requests('session/load').at(-1)!.params;
    expect(loaded).toMatchObject({ sessionId: (handle.data as { sessionId: string }).sessionId, cwd, mcpServers: [] });
    expect(fake.requests('session/new')).toHaveLength(1);
    expect(session.describePersistence()).toEqual(handle);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events.filter((e) => e.type === 'item.delta' || e.type === 'session.warning')).toEqual([]);
  });

  it('恢复：没有 session/load 时用 session/resume；都不支持或会话不在了时新建并如实提示', async () => {
    const handle: AgentPersistenceHandle = { driverId: 'gemini', data: { sessionId: 'old-session' } };
    await start({ loadSession: false, resume: true }, { resume: handle });
    expect(fake.requests('session/resume').at(-1)!.params).toMatchObject({ sessionId: 'old-session', cwd });

    for (const loadFails of ['gone', 'gone-text'] as const) {
      const before = fake.requests('session/new').length;
      const { events } = await start({ loadSession: true, loadFails }, { resume: handle });
      const warning = await until(() => events.find((e) => e.type === 'session.warning'));
      expect((warning as { message: string }).message, loadFails).toContain('无法恢复');
      expect(fake.requests('session/new'), loadFails).toHaveLength(before + 1);
    }
    const { events } = await start({ loadSession: false, resume: false }, { resume: handle });
    await until(() => events.find((e) => e.type === 'session.warning' && e.message.includes('无法恢复')));
  });

  it('恢复：原生会话还在、这次读不出来时按失败结束，不另开一个；再试一次就接上', async () => {
    const handle: AgentPersistenceHandle = { driverId: 'gemini', data: { sessionId: 'old-session' } };
    await expect(start({ loadFails: 'busy' }, { resume: handle })).rejects.toThrow(/没有另开新会话/);
    expect(fake.requests('session/new')).toHaveLength(0);
    const { session } = await start({ loadFails: false }, { resume: handle });
    expect(session.describePersistence()).toEqual(handle);
  });

  it('开会话的请求一直没有应答：到时失败并结束进程；恢复没应答时不另开一个会话', async () => {
    const handle: AgentPersistenceHandle = { driverId: 'gemini', data: { sessionId: 'old-session' } };
    const arrived = async (method: string) => {
      while (!fake.requests(method).length) await new Promise((resolve) => setImmediate(resolve));
    };
    for (const [method, resume] of [['session/new', null], ['session/load', handle]] as const) {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      let settled = false;
      const failed = expect(start({ silent: [method] }, { resume })).rejects.toThrow(`${method} timed out`).finally(() => (settled = true));
      await arrived(method);
      await vi.advanceTimersByTimeAsync(179_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      // 收尾也靠定时器轮询进程组：推着它走完。
      while (!settled) {
        await vi.advanceTimersByTimeAsync(20);
        await new Promise((resolve) => setImmediate(resolve));
      }
      vi.useRealTimers();
      await failed;
      expect(() => process.kill(fake.requests(method).at(-1)!.pid, 0)).toThrow();
    }
    // 只有第一轮要的那一个：恢复没应答之后没有再开。
    expect(fake.requests('session/new')).toHaveLength(1);
  });

  it('换模式一直没有应答：到时这一轮失败，不按没换成的模式跑', async () => {
    const { session } = await start({ silent: ['session/set_mode'] });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const failed = expect(session.startTurn({ text: 'go' }, settings('fullAccess'))).rejects.toThrow('session/set_mode timed out');
    await vi.advanceTimersByTimeAsync(60_000);
    vi.useRealTimers();
    await failed;
    expect(fake.requests('session/prompt')).toHaveLength(0);
  });

  it('一段话说到一半时来的工具进展不把它切成两条；换了消息号才是另一条', async () => {
    const tool = { kind: 'execute', title: 'Run ls', rawInput: { command: 'ls' }, output: 'a.mp4' };
    const said = async (turn: FakeAcpScenario['turn']) => {
      const { session, events, completed } = await start({ turn });
      const { turnId } = await session.startTurn({ text: 'go' }, settings());
      await completed(turnId);
      return events.flatMap((e) => (e.type === 'item.completed' && e.item.kind === 'agent-message' ? [e.item.text] : []));
    };
    expect(await said({ tool, reply: 'one reply', progressMidReply: true })).toEqual(['one reply']);
    expect(await said({ reply: 'aabb', replyIds: ['m1', 'm1'] })).toEqual(['aabb']);
    expect(await said({ reply: 'aabb', replyIds: ['m1', 'm2'] })).toEqual(['aa', 'bb']);
  });

  it('工具调用：开始与结束各一条，命令的标题、详情与输出', async () => {
    const { session, events, completed } = await start({
      turn: { tool: { kind: 'execute', title: 'Run ls', rawInput: { command: 'ls -la' }, output: 'a.mp4' }, reply: 'ok' },
    });
    const { turnId } = await session.startTurn({ text: 'list' }, settings());
    await completed(turnId);
    const started = events.find((e) => e.type === 'item.started') as Extract<AgentEvent, { type: 'item.started' }>;
    expect(started.item).toMatchObject({ kind: 'tool-call', id: 'tool-1', tool: 'command', status: 'running', detail: 'ls -la' });
    const finished = events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call') as Extract<
      AgentEvent,
      { type: 'item.completed' }
    >;
    expect(finished.item).toMatchObject({ status: 'completed', output: 'a.mp4', exitCode: 0 });
  });

  it('审批：允许只选「只这一次」，拒绝选 reject_once 并记成 declined', async () => {
    const turn = { tool: { kind: 'execute', title: 'Run rm', rawInput: { command: 'rm a.txt' } }, ask: 1, reply: 'ok' };
    const a = await start({ turn });
    const t1 = await a.session.startTurn({ text: 'go' }, settings());
    const first = await a.approval();
    expect(first.request).toMatchObject({ kind: 'command', command: 'rm a.txt', cwd, rule: 'rm' });
    await a.session.respondToApproval(first.approvalId, { decision: 'accept' });
    await a.completed(t1.turnId);
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'selected', optionId: 'allow' });

    const t2 = await a.session.startTurn({ text: 'again' }, settings());
    const second = await a.approval(2);
    await a.session.respondToApproval(second.approvalId, { decision: 'decline' });
    await a.completed(t2.turnId);
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'selected', optionId: 'reject' });
    const declined = a.events.filter((e) => e.type === 'item.completed' && e.item.kind === 'tool-call').at(-1) as Extract<
      AgentEvent,
      { type: 'item.completed' }
    >;
    expect(declined.item).toMatchObject({ status: 'declined' });
  });

  it('审批：本会话放行与「总是允许」由 Driver 记住，之后同类请求直接答应，从不选原生的 allow_always', async () => {
    for (const decision of ['accept-for-session', 'accept-always'] as const) {
      const s = await start({
        turn: { tool: { kind: 'execute', title: 'Run bcut', rawInput: { command: 'bcut info a.mp4' } }, ask: 3, reply: 'ok' },
      });
      const before = fake.permissionAnswers().length;
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
      const first = await s.approval();
      await s.session.respondToApproval(first.approvalId, { decision });
      await s.completed(turnId);
      expect(s.events.filter((e) => e.type === 'approval.requested')).toHaveLength(1);
      expect(fake.permissionAnswers().slice(before)).toEqual(Array(3).fill({ outcome: 'selected', optionId: 'allow' }));
    }
  });

  it('审批：智能体不等答复就结束了这次工具调用，挂着的卡片随之收起', async () => {
    const { session, events, completed, approval } = await start({
      turn: { tool: { kind: 'execute', title: 'run' }, ask: 1, abandonApproval: true },
    });
    const { turnId } = await session.startTurn({ text: 'x' }, settings());
    const asked = await approval();
    await completed(turnId);
    // 工具调用一结束就收起，不拖到回合结束。
    const resolvedAt = events.findIndex((e) => e.type === 'approval.resolved' && e.approvalId === asked.approvalId);
    const toolDoneAt = events.findIndex((e) => e.type === 'item.completed' && e.item.kind !== 'agent-message');
    expect(resolvedAt).toBeGreaterThan(-1);
    expect(resolvedAt).toBeLessThan(toolDoneAt);
  });

  it('审批：cancel 以 cancelled 作答并取消回合', async () => {
    const s = await start({ turn: { tool: { kind: 'edit', title: 'Edit a.txt', locations: ['/p/a.txt'] }, ask: 1, reply: 'ok' } });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    const approval = await s.approval();
    expect(approval.request).toMatchObject({ kind: 'file-change', files: ['/p/a.txt'] });
    await s.session.respondToApproval(approval.approvalId, { decision: 'cancel' });
    const done = await s.completed(turnId);
    expect(done.outcome).toBe('interrupted');
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'cancelled' });
    expect(fake.requests('session/cancel')).toHaveLength(1);
  });

  it('选择请求（同一种允许出现两次以上）：转成提问，完全访问下也不自动放行；回答选中对应的候选，跳过选拒绝的选项', async () => {
    const options = [
      { optionId: 'q0_opt_0', name: 'Narrow fix', kind: 'allow_once' },
      { optionId: 'q0_opt_1', name: 'Protocol fix', kind: 'allow_once' },
      { optionId: 'q0_skip', name: 'Skip', kind: 'reject_once' },
    ];
    const s = await start({ turn: { chooser: { title: 'AskUserQuestion', text: 'Which path?', options }, reply: 'ok' } });
    const t1 = await s.session.startTurn({ text: 'go' }, settings('fullAccess'));
    const first = await s.approval();
    expect(first.request).toEqual({
      kind: 'question',
      questions: [
        {
          id: 'q1',
          header: '',
          question: 'Which path?',
          options: [
            { label: 'Narrow fix', description: null },
            { label: 'Protocol fix', description: null },
          ],
          multiSelect: false,
          allowOther: false,
        },
      ],
      reason: null,
      rule: null,
    });
    await s.session.respondToApproval(first.approvalId, { decision: 'accept', answers: { q1: ['Protocol fix'] } });
    expect((await s.completed(t1.turnId)).outcome).toBe('completed');
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'selected', optionId: 'q0_opt_1' });

    const t2 = await s.session.startTurn({ text: 'again' }, settings('fullAccess'));
    const second = await s.approval(2);
    await s.session.respondToApproval(second.approvalId, { decision: 'decline' });
    await s.completed(t2.turnId);
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'selected', optionId: 'q0_skip' });

    // 没有问题文字也没有标题时用通用说法。
    const bare = await start({ turn: { chooser: { options: options.slice(0, 2) }, reply: 'ok' } });
    const t3 = await bare.session.startTurn({ text: 'go' }, settings());
    const third = await bare.approval();
    if (third.request.kind !== 'question') throw new Error('not a question');
    expect(third.request.questions[0]!.question).not.toBe('');
    await bare.session.respondToApproval(third.approvalId, { decision: 'decline' });
    // 没有拒绝的选项：按取消作答。
    await bare.completed(t3.turnId);
    expect(fake.permissionAnswers().at(-1)).toEqual({ outcome: 'cancelled' });
  });

  it('表单征询（agy 的 ask_question）：声明 elicitation.form，转成提问，完全访问下也等用户；回答换回表单内容，跳过答 decline', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    const schema = {
      type: 'object',
      properties: {
        q1: { type: 'string', title: 'Pick a color:', oneOf: [{ const: '1', title: 'Red' }, { const: '2', title: 'Blue' }] },
        q1_other: { type: 'string', title: 'Other', description: 'Optional free-form answer to: Pick a color:' },
      },
    };
    const s = await start({ turn: { form: { schema }, reply: 'ok' } });
    expect(fake.requests('initialize').at(-1)!.params.clientCapabilities).toMatchObject({ elicitation: { form: {} } });

    const t1 = await s.session.startTurn({ text: 'ask me' }, settings('fullAccess'));
    const first = await s.approval();
    expect(first.request).toEqual({
      kind: 'question',
      questions: [
        {
          id: 'q1',
          header: '',
          question: 'Pick a color:',
          options: [
            { label: 'Red', description: null },
            { label: 'Blue', description: null },
          ],
          multiSelect: false,
          allowOther: true,
        },
      ],
      reason: null,
      rule: null,
    });
    await s.session.respondToApproval(first.approvalId, { decision: 'accept', answers: { q1: ['Blue'] } });
    expect((await s.completed(t1.turnId)).outcome).toBe('completed');
    expect(fake.elicitationAnswers().at(-1)).toEqual({ action: 'accept', content: { q1: '2' } });
    const asked = s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call');
    expect(asked).toMatchObject({ item: { status: 'completed' } });

    const t2 = await s.session.startTurn({ text: 'again' }, settings());
    const second = await s.approval(2);
    await s.session.respondToApproval(second.approvalId, { decision: 'accept', answers: { q1: ['Green'] } });
    await s.completed(t2.turnId);
    expect(fake.elicitationAnswers().at(-1)).toEqual({ action: 'accept', content: { q1_other: 'Green' } });

    const t3 = await s.session.startTurn({ text: 'once more' }, settings());
    const third = await s.approval(3);
    await s.session.respondToApproval(third.approvalId, { decision: 'decline' });
    expect((await s.completed(t3.turnId)).outcome).toBe('completed');
    expect(fake.elicitationAnswers().at(-1)).toEqual({ action: 'decline' });
  });

  it('表单征询：等回答时中断，以 cancel 作答、收起卡片，回合以 interrupted 结束；转不成提问的表单直接 decline', async () => {
    const color = { type: 'string', title: 'Pick a color:', enum: ['Red', 'Blue'] };
    const s = await start({ turn: { form: { schema: { type: 'object', properties: { q1: color } } }, reply: 'ok' } });
    const t1 = await s.session.startTurn({ text: 'ask me' }, settings());
    const asked = await s.approval();
    await s.session.interrupt(t1.turnId);
    expect((await s.completed(t1.turnId)).outcome).toBe('interrupted');
    expect(fake.elicitationAnswers().at(-1)).toEqual({ action: 'cancel' });
    expect(s.events).toContainEqual({ type: 'approval.resolved', approvalId: asked.approvalId });

    const numbers = await start({ turn: { form: { schema: { type: 'object', properties: { n: { type: 'number' } } } }, reply: 'ok' } });
    const t2 = await numbers.session.startTurn({ text: 'ask me' }, settings());
    expect((await numbers.completed(t2.turnId)).outcome).toBe('completed');
    expect(fake.elicitationAnswers().at(-1)).toEqual({ action: 'decline' });
    expect(numbers.events.some((e) => e.type === 'approval.requested')).toBe(false);
  });

  it('改文件成功：output 是由 diff 内容块生成的 unified diff（路径相对工作目录，新建的旧侧是 /dev/null）', async () => {
    const s = await start({
      turn: {
        tool: {
          kind: 'edit',
          title: 'Write',
          diffs: [
            { path: path.join(cwd, 'a.txt'), oldText: 'l1\nl2\nl3\nl4\nl5\nl6\n', newText: 'l1\nl2\nl3\nl4 changed\nl5\nl6\n' },
            { path: path.join(cwd, 'sub/new.txt'), oldText: null, newText: 'hello\n' },
          ],
        },
        ask: 1,
        reply: 'ok',
      },
    });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval()).approvalId, { decision: 'accept' });
    await s.completed(turnId);
    const started = s.events.find((e) => e.type === 'item.started' && e.item.kind === 'tool-call');
    expect(started).toMatchObject({ item: { tool: 'file-change', status: 'running', output: null } });
    const done = s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call');
    expect(done).toMatchObject({ item: { tool: 'file-change', status: 'completed' } });
    expect((done as Extract<AgentEvent, { type: 'item.completed' }>).item).toHaveProperty(
      'output',
      [
        '--- a/a.txt',
        '+++ b/a.txt',
        '@@ -1,6 +1,6 @@',
        ' l1',
        ' l2',
        ' l3',
        '-l4',
        '+l4 changed',
        ' l5',
        ' l6',
        '--- /dev/null',
        '+++ b/sub/new.txt',
        '@@ -0,0 +1,1 @@',
        '+hello',
      ].join('\n'),
    );
  });

  it('改文件被拒：declined，output 不是 diff', async () => {
    const s = await start({
      turn: { tool: { kind: 'edit', title: 'Write', diffs: [{ path: path.join(cwd, 'a.txt'), oldText: null, newText: 'x\n' }] }, ask: 1 },
    });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await s.session.respondToApproval((await s.approval()).approvalId, { decision: 'decline' });
    await s.completed(turnId);
    const done = s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call');
    expect(done).toMatchObject({ item: { status: 'declined', output: null } });
  });

  it('BaoCut 自己的 MCP 工具：原生审批直接放行（由工具通道按访问模式把关），不出审批卡；别的 MCP 服务照常询问', async () => {
    const mcpServers = { baocut: { url: 'http://127.0.0.1:9/mcp', headers: {} } };
    for (const title of ['mcp__baocut__videos_list', 'videos_list (baocut MCP Server)', 'Run mcp_baocut_videos_list']) {
      const s = await start({ turn: { tool: { kind: 'other', title }, ask: 1, reply: 'ok' } }, { mcpServers });
      const before = fake.permissionAnswers().length;
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
      await s.completed(turnId);
      expect(s.events.filter((e) => e.type === 'approval.requested')).toHaveLength(0);
      expect(fake.permissionAnswers().slice(before)).toEqual([{ outcome: 'selected', optionId: 'allow' }]);
    }
    const other = await start(
      { turn: { tool: { kind: 'other', title: 'mcp__github__create_issue' }, ask: 1, reply: 'ok' } },
      { mcpServers },
    );
    const { turnId } = await other.session.startTurn({ text: 'go' }, settings());
    const approval = await other.approval();
    expect(approval.request).toMatchObject({ kind: 'tool', tool: 'create_issue', server: 'github' });
    await other.session.respondToApproval(approval.approvalId, { decision: 'accept' });
    await other.completed(turnId);
    // agy 的命名：别的服务照常询问，服务名与工具名分开显示。
    const agy = await start({ turn: { tool: { kind: 'other', title: 'Run mcp_github_create_issue' }, ask: 1, reply: 'ok' } }, { mcpServers });
    const agyTurn = await agy.session.startTurn({ text: 'go' }, settings());
    const asked = await agy.approval();
    expect(asked.request).toMatchObject({ kind: 'tool', tool: 'create_issue', server: 'github' });
    await agy.session.respondToApproval(asked.approvalId, { decision: 'accept' });
    await agy.completed(agyTurn.turnId);
  });

  it('agy 1.5.31 的通用 MCP 调用（MCP Tool <工具>，种类 execute）：按输入里的服务名认，自己的直接放行并记成 MCP 步骤；别的服务按工具询问', async () => {
    const mcpServers = { baocut: { url: 'http://127.0.0.1:9/mcp', headers: {} } };
    const call = (server: string, tool: string, args: unknown) => ({
      kind: 'execute',
      title: `MCP Tool ${tool}`,
      rawInput: { ServerName: server, ToolName: tool, Arguments: args },
      output: 'PONG',
    });
    const own = await start({ turn: { tool: call('baocut', 'videos_list', { limit: 5 }), ask: 1, reply: 'ok' } }, { mcpServers });
    const before = fake.permissionAnswers().length;
    const { turnId } = await own.session.startTurn({ text: 'go' }, settings());
    await own.completed(turnId);
    expect(own.events.filter((e) => e.type === 'approval.requested')).toHaveLength(0);
    expect(fake.permissionAnswers().slice(before)).toEqual([{ outcome: 'selected', optionId: 'allow' }]);
    const step = own.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call');
    expect(step).toMatchObject({ item: { tool: 'mcp', title: 'baocut.videos_list', detail: '{"limit":5}', output: 'PONG', status: 'completed' } });

    // 别的服务：工具审批（不是一条「MCP Tool …」命令），服务名取输入；规则带服务名，不是第一个词「MCP」。
    const other = await start({ turn: { tool: call('github', 'create_issue', { title: 'x' }), ask: 1, reply: 'ok' } }, { mcpServers });
    const otherTurn = await other.session.startTurn({ text: 'go' }, settings());
    const asked = await other.approval();
    expect(asked.request).toEqual({
      kind: 'tool',
      tool: 'create_issue',
      reason: '{"title":"x"}',
      files: [],
      server: 'github',
      rule: 'mcp__github__create_issue',
    });
    await other.session.respondToApproval(asked.approvalId, { decision: 'accept' });
    await other.completed(otherTurn.turnId);
  });

  it('中断：session/cancel，回合以 interrupted 结束；没在跑的回合报 not-running', async () => {
    const s = await start({ turn: { hang: true } });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    await until(() => fake.requests('session/prompt').length > 0);
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'requested' });
    expect((await s.completed(turnId)).outcome).toBe('interrupted');
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'not-running' });
  });

  it('Antigravity：end_turn 时还有后台命令在跑，回合等它结束、续写说完再结束；续写另起一条消息', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    for (const usageFirst of [false, true]) {
      const s = await start({ turn: { reply: 'started', background: { title: 'sleep 1', rawInput: { CommandLine: 'sleep 1' }, afterMs: 400, followUp: 'build finished', usageFirst } } });
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings('fullAccess'));
      const messages = () => s.events.filter((e) => e.type === 'item.completed' && e.item.kind === 'agent-message').map((e) => (e as { item: { text: string } }).item.text);
      await until(() => messages().includes('started'));
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(s.events.some((e) => e.type === 'turn.completed')).toBe(false);
      expect((await s.completed(turnId)).outcome).toBe('completed');
      expect(messages()).toEqual(['started', 'build finished']);
      const tool = s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call');
      expect(tool).toMatchObject({ turnId, item: { status: 'completed' } });
    }
  });

  it('Antigravity：常驻服务（IsDaemon）、定时任务与等回答的 ask_question 不留回合；别的 ACP 智能体也不延后', async () => {
    const cases: Array<['antigravity' | 'gemini', unknown, string?]> = [
      ['antigravity', { CommandLine: 'npm run dev', IsDaemon: true }],
      ['antigravity', { CronExpression: '0 * * * *', Prompt: 'check' }],
      // agy 没收到表单征询能力时：选项写成文字，工具留在 pending，答案在下一条消息里。
      ['antigravity', { questions: [{ question: 'Pick a color:', options: ['Red', 'Blue'] }] }, 'Run ask_question'],
      ['gemini', { CommandLine: 'sleep 1' }],
    ];
    for (const [id, rawInput, title = 'bg'] of cases) {
      driver = new AcpDriver(id, silentLogger, { locate: fake.locate });
      const s = await start({ turn: { reply: 'started', background: { title, rawInput, afterMs: 3000, followUp: 'late' } } });
      const started = Date.now();
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings('fullAccess'));
      expect((await s.completed(turnId)).outcome).toBe('completed');
      expect(Date.now() - started).toBeLessThan(2000);
      expect(s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call')).toMatchObject({ item: { status: 'interrupted' } });
    }
  });

  it('Antigravity：等后台命令时中断，发 session/cancel 并以 interrupted 结束，不等智能体再回', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    const s = await start({ turn: { reply: 'started', background: { title: 'sleep 30', rawInput: { CommandLine: 'sleep 30' }, afterMs: 30_000, followUp: 'never' } } });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings('fullAccess'));
    await until(() => s.events.some((e) => e.type === 'item.completed' && e.item.kind === 'agent-message'));
    expect(await s.session.interrupt(turnId)).toEqual({ status: 'requested' });
    expect((await s.completed(turnId)).outcome).toBe('interrupted');
    // Local completion can precede the child recording the cancel notification.
    await until(() => fake.requests('session/cancel').length > 0);
    expect(fake.requests('session/cancel')).toHaveLength(1);
    expect(s.events.find((e) => e.type === 'item.completed' && e.item.kind === 'tool-call')).toMatchObject({ item: { status: 'interrupted' } });
    // 智能体随后报的 failed 不会再开一轮或改写结果。
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(s.events.filter((e) => e.type === 'turn.completed')).toHaveLength(1);
  });

  it('Antigravity：最后一段回复是执行器错误或服务错误的 end_turn 回合记为失败；引用这句话的回复与别的智能体照常完成', async () => {
    const executor = 'agent executor error: expected pending tool step at index 67, got status CORTEX_STEP_STATUS_DONE';
    const quota = 'RESOURCE_EXHAUSTED (code 429): Quota exceeded for model.';
    const cases: Array<['antigravity' | 'gemini', string, string | null]> = [
      ['antigravity', `\n⚠ ${executor}\n`, executor],
      ['antigravity', `Checking files.\n⚠ ${executor}\n`, executor],
      ['antigravity', '\n⚠ failed to construct executor: plan model not specified\n', 'failed to construct executor: plan model not specified'],
      ['antigravity', `I investigated:\n⚠ ${executor}\nRoot cause is fixed.`, null],
      ['antigravity', `Checking files.\r\n⚠\ufe0f ${quota}\r\n`, quota],
      ['antigravity', `⚠ ${quota}`, quota],
      ['antigravity', `Checking files.\n⚠ ${quota}`, null],
      ['antigravity', quota, null],
      ['gemini', `\n⚠ ${executor}\n`, null],
    ];
    for (const [id, reply, error] of cases) {
      driver = new AcpDriver(id, silentLogger, { locate: fake.locate });
      const s = await start({ turn: { reply } });
      const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
      expect(await s.completed(turnId)).toMatchObject(error ? { outcome: 'failed', error } : { outcome: 'completed' });
    }
  });

  it('回合失败：需要登录的错误带 AGENT_AUTH_REQUIRED', async () => {
    const s = await start({ turn: { error: { code: -32000, message: 'Authentication required' } } });
    const { turnId } = await s.session.startTurn({ text: 'go' }, settings());
    expect(await s.completed(turnId)).toMatchObject({
      outcome: 'failed',
      error: 'Authentication required',
      errorCode: 'AGENT_AUTH_REQUIRED',
    });
  });

  it('开会话时没登录：抛出带 AGENT_AUTH_REQUIRED 的错误', async () => {
    fake.scenario({ loggedIn: false });
    await expect(driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null })).rejects.toMatchObject({
      code: 'driver-unavailable',
      agentCode: 'AGENT_AUTH_REQUIRED',
    });
  });

  it('访问模式取更严的原生模式；模型经 session/set_model 或配置项切换', async () => {
    const s = await start();
    const expected: Array<[AgentMode, string]> = [
      ['plan', 'plan'],
      ['ask', 'default'],
      ['autoAcceptEdits', 'default'],
      ['auto', 'default'],
      ['fullAccess', 'yolo'],
    ];
    for (const [mode, native] of expected) {
      const { turnId } = await s.session.startTurn({ text: mode }, settings(mode, 'fake-flash'));
      await s.completed(turnId);
      const set = fake.requests('session/set_mode');
      // 和当前模式相同时不发。
      if (set.length > 0) expect(set.at(-1)!.params.modeId).toBe(native);
    }
    expect(fake.requests('session/set_mode').map((r) => r.params.modeId)).toEqual(['plan', 'default', 'yolo']);
    expect(fake.requests('session/set_model').map((r) => r.params.modelId)).toEqual(['fake-flash']);

    const c = await start({ models: 'config', modesVia: 'config' });
    const { turnId } = await c.session.startTurn({ text: 'x' }, settings('plan', 'fake-flash'));
    await c.completed(turnId);
    expect(fake.requests('session/set_config_option').map((r) => [r.params.configId, r.params.value])).toEqual([
      ['mode', 'plan'],
      ['model', 'fake-flash'],
    ]);
  });

  it('旧版模型表与配置项两套 id：表里的模型走 session/set_model，配置项报回的基础 id 不让下一轮再切', async () => {
    const s = await start({ models: 'both' });
    for (let i = 0; i < 2; i++) {
      const { turnId } = await s.session.startTurn({ text: `t${i}` }, settings('ask', 'fake-flash-low'));
      expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
    }
    expect(fake.requests('session/set_model').map((r) => r.params.modelId)).toEqual(['fake-flash-low']);
    expect(fake.requests('session/set_config_option').filter((r) => r.params.configId === 'model')).toEqual([]);
  });

  it('智能体自己换了模式（config_option_update）：下一轮按实际模式重设，不按比 BaoCut 更宽的模式运行', async () => {
    const { session, completed } = await start({ modesVia: 'config', turn: { selfMode: 'yolo', reply: 'ok' } });
    let { turnId } = await session.startTurn({ text: 'a' }, settings('ask'));
    await completed(turnId);
    // 当前就是 default：第一轮不设；回合里智能体自己切到 yolo。
    expect(fake.requests('session/set_config_option')).toEqual([]);
    ({ turnId } = await session.startTurn({ text: 'b' }, settings('ask')));
    await completed(turnId);
    expect(fake.requests('session/set_config_option').map((r) => [r.params.configId, r.params.value])).toEqual([['mode', 'default']]);
  });

  it('session/new 应答之前推来的模式更新：知道会话号后照样生效', async () => {
    const { session, completed } = await start({ earlyMode: 'yolo' });
    const { turnId } = await session.startTurn({ text: 'a' }, settings('ask'));
    await completed(turnId);
    expect(fake.requests('session/set_mode').map((r) => r.params.modeId)).toEqual(['default']);
  });

  it('Copilot：URL 形式的模式 id，完全访问是 #agent 加 allow_all=on，离开时先关掉', async () => {
    const agent = 'https://agentclientprotocol.com/protocol/session-modes#agent';
    const plan = 'https://agentclientprotocol.com/protocol/session-modes#plan';
    const autopilot = 'https://agentclientprotocol.com/protocol/session-modes#autopilot';
    driver = new AcpDriver('copilot', silentLogger, { locate: fake.locate });
    const s = await start({ modes: [agent, plan, autopilot], allowAll: true });
    for (const mode of ['ask', 'fullAccess', 'ask', 'plan', 'fullAccess'] as const) {
      const { turnId } = await s.session.startTurn({ text: mode }, settings(mode));
      await s.completed(turnId);
    }
    // 假智能体的当前模式是 'default'，第一轮 ask 也要设到 #agent；之后 ask ↔ fullAccess 只动 allow_all。
    expect(fake.requests('session/set_mode').map((r) => r.params.modeId)).toEqual([agent, plan, agent]);
    expect(fake.requests('session/set_config_option').map((r) => [r.params.configId, r.params.value])).toEqual([
      ['allow_all', 'on'],
      ['allow_all', 'off'],
      ['allow_all', 'on'],
    ]);
    expect(s.events.filter((e) => e.type === 'session.warning')).toEqual([]);
    // 离开完全访问时先关 allow_all 再换模式。
    const order = fake
      .log()
      .filter((e) => e.kind === 'in' && (e.msg?.method === 'session/set_mode' || e.msg?.method === 'session/set_config_option'))
      .map((e) => e.msg!.method);
    expect(order).toEqual([
      'session/set_mode',
      'session/set_config_option',
      'session/set_config_option',
      'session/set_mode',
      'session/set_mode',
      'session/set_config_option',
    ]);

    // 没有 allow_all 配置项：完全访问不设开关，提示一次，按 #agent 运行。
    const before = fake.requests('session/set_config_option').length;
    const n = await start({ modes: [agent, plan], allowAll: false });
    const { turnId } = await n.session.startTurn({ text: 'x' }, settings('fullAccess'));
    await n.completed(turnId);
    expect(fake.requests('session/set_config_option')).toHaveLength(before);
    expect(n.events.filter((e) => e.type === 'session.warning')).toHaveLength(1);
  });

  it('Copilot：选的模型就是当前模型时，第一轮前也明确设一次，之后不再设；别的智能体不设', async () => {
    for (const [id, expected] of [['copilot', ['fake-pro']], ['gemini', []]] as const) {
      driver = new AcpDriver(id, silentLogger, { locate: fake.locate });
      const before = fake.requests('session/set_config_option').length;
      const s = await start({ models: 'config' });
      for (let i = 0; i < 2; i++) {
        const { turnId } = await s.session.startTurn({ text: `t${i}` }, settings('ask', 'fake-pro'));
        expect(await s.completed(turnId)).toMatchObject({ outcome: 'completed' });
      }
      const set = fake.requests('session/set_config_option').slice(before).filter((r) => r.params.configId === 'model');
      expect(set.map((r) => r.params.value)).toEqual(expected);
    }
  });

  it('Antigravity：update_steps 换成待办，不占一行；读不出步骤的照常显示', async () => {
    driver = new AcpDriver('antigravity', silentLogger, { locate: fake.locate });
    const steps = [
      { title: 'Read files', status: 'done' },
      { title: ' Write tests ', status: 'in_progress' },
      { title: 'Ship', status: 'pending' },
      { title: 'Docs', status: 'skipped' },
      { title: '', status: 'pending' },
    ];
    const s = await start({ turn: { tool: { kind: 'other', title: 'Run update_steps', rawInput: { steps } }, reply: 'ok' } });
    await s.completed((await s.session.startTurn({ text: 'go' }, settings())).turnId);
    expect(s.events.filter((e) => e.type === 'todo.updated').map((e) => e.items)).toEqual([
      [
        { text: 'Read files', status: 'completed' },
        { text: 'Write tests', status: 'inProgress' },
        { text: 'Ship', status: 'pending' },
        { text: 'Docs', status: 'completed' },
      ],
    ]);
    const tools = (events: AgentEvent[]) => events.filter((e) => (e.type === 'item.started' || e.type === 'item.completed') && e.item.kind === 'tool-call');
    expect(tools(s.events)).toEqual([]);

    const odd = await start({ turn: { tool: { kind: 'other', title: 'Run update_steps', rawInput: {} }, reply: 'ok' } });
    await odd.completed((await odd.session.startTurn({ text: 'go' }, settings())).turnId);
    expect(tools(odd.events)).toMatchObject([{ type: 'item.completed', item: { status: 'completed' } }]);
  });

  it('没有会话模式：不设模式，提示一次', async () => {
    const s = await start({ modes: null });
    for (const mode of ['plan', 'fullAccess'] as const) {
      const { turnId } = await s.session.startTurn({ text: mode }, settings(mode));
      await s.completed(turnId);
    }
    expect(fake.requests('session/set_mode')).toEqual([]);
    expect(s.events.filter((e) => e.type === 'session.warning')).toHaveLength(1);
  });

  it('图片按 base64 内容块发送', async () => {
    const image = path.join(dir, 'a.png');
    await fs.writeFile(image, Buffer.from([1, 2, 3]));
    const s = await start();
    const { turnId } = await s.session.startTurn({ text: 'look', images: [{ path: image, mimeType: 'image/png' }] }, settings());
    await s.completed(turnId);
    expect(fake.requests('session/prompt').at(-1)!.params.prompt).toContainEqual({ type: 'image', mimeType: 'image/png', data: 'AQID' });
  });

  it('受限的一次性调用不支持', async () => {
    await expect(
      driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null, confinement: 'cwd-write-only' }),
    ).rejects.toMatchObject({ code: 'driver-unavailable' });
  });

  it('关闭：先 session/close 再结束进程，报 session.exited 且没有错误', async () => {
    const s = await start();
    await s.session.close();
    expect(fake.requests('session/close')).toHaveLength(1);
    expect(await until(() => s.events.find((e) => e.type === 'session.exited'))).toEqual({ type: 'session.exited', error: null });
  });
});
