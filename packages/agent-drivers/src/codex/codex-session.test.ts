import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentMode } from '@baocut/protocol';
import { silentLogger, type AgentEvent, type AgentSession } from '@baocut/harness';
import { createFakeCodex, type FakeCodex, type FakeCodexScenario } from '../testing/fake-codex.ts';
import { CodexDriver } from './codex-driver.ts';

/**
 * Codex 会话对着假 codex：每个访问模式实际发出的审批策略与审批人、图片输入、插话（turn/steer）与错误码。
 * 假 codex 在进程启动时读场景，所以改场景之后要新开会话。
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

describe('CodexSession（假 codex）', () => {
  let dir: string;
  let cwd: string;
  let fake: FakeCodex;
  let driver: CodexDriver;
  const open: AgentSession[] = [];

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-codex-session-'));
    cwd = path.join(dir, 'project');
    await fs.mkdir(cwd);
    fake = await createFakeCodex(path.join(dir, 'fake'));
    driver = new CodexDriver(silentLogger, { locate: fake.locate });
  });

  afterEach(async () => {
    await Promise.all(open.splice(0).map((s) => s.close()));
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function start(scenario: Partial<FakeCodexScenario> = {}, accessMode: AgentMode = 'ask') {
    fake.scenario(scenario);
    const session = await driver.createSession({ cwd, accessMode, model: null, effort: null, resume: null });
    open.push(session);
    const events: AgentEvent[] = [];
    session.subscribe((event) => events.push(event));
    const completed = (turnId: string) =>
      until(() => events.find((e): e is Extract<AgentEvent, { type: 'turn.completed' }> => e.type === 'turn.completed' && e.turnId === turnId));
    return { session, events, completed };
  }

  const lastParams = (method: string) => fake.requests(method).at(-1)!.params;

  it('恢复：按 id 接回线程；线程不在了才另开并提示，别的失败按失败结束、不另开，再试一次就接上', async () => {
    const resume = { driverId: 'codex' as const, data: { threadId: 'thr_old' } };
    const again = async (scenario: Partial<FakeCodexScenario>) => {
      fake.scenario(scenario);
      const session = await driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume });
      open.push(session);
      const events: AgentEvent[] = [];
      session.subscribe((event) => events.push(event));
      return { session, events };
    };
    expect((await again({})).session.describePersistence()).toEqual(resume);
    expect(lastParams('thread/resume')).toMatchObject({ threadId: 'thr_old', cwd });

    for (const outcome of ['archived', 'exit'] as const) {
      await expect(again({ resume: outcome }), outcome).rejects.toThrow(/没有另开新会话/);
    }
    expect(fake.requests('thread/start')).toHaveLength(0);
    expect((await again({ resume: 'accept' })).session.describePersistence()).toEqual(resume);

    const fresh = await again({ resume: 'gone' });
    expect(fake.requests('thread/start')).toHaveLength(1);
    expect(fresh.session.describePersistence()).not.toEqual(resume);
    await until(() => fresh.events.find((e) => e.type === 'session.warning' && e.message.includes('no rollout found')));
  });

  it('访问模式 → thread/start 与 turn/start 的 approvalPolicy、审批人（一律 user）与沙箱', async () => {
    const expected: Array<[AgentMode, string, string]> = [
      ['plan', 'untrusted', 'read-only'],
      ['ask', 'untrusted', 'workspace-write'],
      ['autoAcceptEdits', 'untrusted', 'workspace-write'],
      ['auto', 'on-request', 'workspace-write'],
      ['fullAccess', 'never', 'workspace-write'],
    ];
    for (const [mode, approvalPolicy, sandbox] of expected) {
      const { session, completed } = await start({}, mode);
      expect(lastParams('thread/start'), mode).toEqual({
        cwd,
        approvalPolicy,
        approvalsReviewer: 'user',
        sandbox,
        developerInstructions: null,
      });
      const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: mode, model: 'fake-sol', effort: 'high' });
      // 沙箱和线程的一样：这一轮不另带 sandboxPolicy。
      expect(lastParams('turn/start'), mode).toEqual({
        threadId: 'thr_fake',
        input: [{ type: 'text', text: 'hi', text_elements: [] }],
        approvalPolicy,
        approvalsReviewer: 'user',
        model: 'fake-sol',
        effort: 'high',
      });
      await completed(turnId);
    }
  });

  it('同一个会话里换访问模式，下一轮按新的带；进出「先给方案」时才带 sandboxPolicy', async () => {
    const { session, completed } = await start({}, 'auto');
    for (const [text, accessMode] of [
      ['a', 'auto'],
      ['b', 'plan'],
      ['c', 'plan'],
      ['d', 'ask'],
    ] as const) {
      await completed((await session.startTurn({ text }, { accessMode, model: null, effort: null })).turnId);
    }
    const turns = fake.requests('turn/start').map((r) => [r.params.approvalPolicy, r.params.sandboxPolicy]);
    expect(turns).toEqual([
      ['on-request', undefined],
      ['untrusted', { type: 'readOnly', networkAccess: false }],
      ['untrusted', undefined],
      [
        'untrusted',
        { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
      ],
    ]);
  });

  it('中断已经结束的回合：not-running，不发 turn/interrupt', async () => {
    const { session, completed } = await start();
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    await completed(turnId);
    expect(await session.interrupt(turnId)).toEqual({ status: 'not-running' });
    expect(fake.requests('turn/interrupt')).toHaveLength(0);
  });

  it('中断与回合结束赛跑（Codex 回 no active turn to interrupt）：not-running，不是没停住', async () => {
    const { session, events, completed } = await start({ turn: { status: 'hang' }, interrupt: 'finished-first' });
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    await until(() => events.some((e) => e.type === 'turn.started' && e.turnId === turnId));
    expect(await session.interrupt(turnId)).toEqual({ status: 'not-running' });
    expect(await completed(turnId)).toMatchObject({ outcome: 'completed' });
  });

  it('config.toml 的 developer_instructions 放在 BaoCut 的指令前面一起交（线程的会顶替配置里的）', async () => {
    fake.scenario({ configDeveloperInstructions: '  Always answer in French.\n' });
    const withConfig = await driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null, developerInstructions: 'Use BaoCut tools.' });
    open.push(withConfig);
    expect(lastParams('thread/start').developerInstructions).toBe('Always answer in French.\n\nUse BaoCut tools.');
    expect(lastParams('config/read')).toEqual({ cwd });

    // 旧版本没有 config/read：只交 BaoCut 的；BaoCut 没有指令时不读配置，也不顶替它。
    fake.scenario({ configDeveloperInstructions: undefined });
    open.push(await driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null, developerInstructions: 'Use BaoCut tools.' }));
    expect(lastParams('thread/start').developerInstructions).toBe('Use BaoCut tools.');
    const reads = fake.requests('config/read').length;
    open.push(await driver.createSession({ cwd, accessMode: 'ask', model: null, effort: null, resume: null }));
    expect(lastParams('thread/start').developerInstructions).toBeNull();
    expect(fake.requests('config/read')).toHaveLength(reads);
  });

  it('图片按 localImage 给路径，文字在前；只有图片时不发空文字', async () => {
    const { session, completed } = await start();
    expect(session.capabilities).toMatchObject({ images: true, steer: true });
    const images = [
      { path: '/work/a.png', mimeType: 'image/png' },
      { path: '/work/b.jpg', mimeType: 'image/jpeg' },
    ];
    await completed((await session.startTurn({ text: '看看这两张', images }, { accessMode: 'ask', model: null, effort: null })).turnId);
    expect(lastParams('turn/start').input).toEqual([
      { type: 'text', text: '看看这两张', text_elements: [] },
      { type: 'localImage', path: '/work/a.png' },
      { type: 'localImage', path: '/work/b.jpg' },
    ]);
    await completed((await session.startTurn({ text: '', images: [images[0]!] }, { accessMode: 'ask', model: null, effort: null })).turnId);
    expect(lastParams('turn/start').input).toEqual([{ type: 'localImage', path: '/work/a.png' }]);
  });

  it('提问（request_user_input）：映射成 question，题号沿用；回答按题号回 answers，拒绝回空答案', async () => {
    const questions = [
      { id: 'ratio', header: 'Ratio', question: 'Which ratio?', options: [{ label: '16:9', description: 'Wide' }, { label: '9:16' }], isOther: true },
      { id: 'name', header: 'Name', question: 'Project name?', options: null },
      { header: 'broken' },
    ];
    for (const [decision, expected] of [
      ['accept', 'answered {"answers":{"ratio":{"answers":["9:16"]},"name":{"answers":["Demo"]}}}'],
      ['decline', 'answered {"answers":{}}'],
    ] as const) {
      const { session, events, completed } = await start({ turn: { askQuestions: questions, reply: 'unused' } });
      const { turnId } = await session.startTurn({ text: 'go' }, { accessMode: 'ask', model: null, effort: null });
      const asked = await until(() => events.find((e): e is Extract<AgentEvent, { type: 'approval.requested' }> => e.type === 'approval.requested'));
      expect(asked.request).toEqual({
        kind: 'question',
        reason: null,
        rule: null,
        questions: [
          {
            id: 'ratio',
            header: 'Ratio',
            question: 'Which ratio?',
            options: [
              { label: '16:9', description: 'Wide' },
              { label: '9:16', description: null },
            ],
            multiSelect: false,
            allowOther: true,
          },
          { id: 'name', header: 'Name', question: 'Project name?', options: [], multiSelect: false, allowOther: true },
        ],
      });
      await session.respondToApproval(asked.approvalId, decision === 'accept' ? { decision, answers: { ratio: ['9:16'], name: ['Demo'] } } : { decision });
      await completed(turnId);
      const reply = events.find((e) => e.type === 'item.completed' && e.item.kind === 'agent-message');
      expect(reply?.type === 'item.completed' && reply.item.kind === 'agent-message' && reply.item.text).toBe(expected);
    }
  });

  it('回复里含 U+2028 / U+2029：消息不被切断，回合照常结束', async () => {
    const text = 'line\u2028sep\u2029end';
    const { session, events, completed } = await start({ turn: { status: 'completed', reply: text } });
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: 'fake-sol', effort: 'high' });
    await completed(turnId);
    const reply = events.find((e) => e.type === 'item.completed' && e.item.kind === 'agent-message');
    expect(reply?.type === 'item.completed' && reply.item.kind === 'agent-message' && reply.item.text).toBe(text);
  });

  it('插话：正在跑的回合 accepted（带 expectedTurnId）；别的回合、已经结束的回合 unavailable，不发请求', async () => {
    const { session, events, completed } = await start({ turn: { status: 'hang' } });
    const { turnId } = await session.startTurn({ text: '开始' }, { accessMode: 'ask', model: null, effort: null });
    await until(() => events.some((e) => e.type === 'turn.started' && e.turnId === turnId));
    const image = { path: '/work/c.png', mimeType: 'image/png' };
    expect(await session.steer!(turnId, { text: '顺便看这张', images: [image] })).toBe('accepted');
    expect(fake.requests('turn/steer').map((r) => r.params)).toEqual([
      {
        threadId: 'thr_fake',
        input: [
          { type: 'text', text: '顺便看这张', text_elements: [] },
          { type: 'localImage', path: '/work/c.png' },
        ],
        expectedTurnId: turnId,
      },
    ]);
    expect(await session.steer!('turn_other', { text: 'x' })).toBe('unavailable');
    await session.interrupt(turnId);
    expect(await completed(turnId)).toMatchObject({ outcome: 'interrupted' });
    expect(await session.steer!(turnId, { text: '晚了' })).toBe('unavailable');
    expect(fake.requests('turn/steer')).toHaveLength(1);
  });

  it('插话：Codex 明确拒绝（没有活动回合、不支持这个方法）为 unavailable；说不清送没送到的抛错', async () => {
    for (const steer of ['no-active-turn', 'unsupported'] as const) {
      const { session, events } = await start({ turn: { status: 'hang' }, steer });
      const { turnId } = await session.startTurn({ text: '开始' }, { accessMode: 'ask', model: null, effort: null });
      await until(() => events.some((e) => e.type === 'turn.started'));
      expect(await session.steer!(turnId, { text: 'x' }), steer).toBe('unavailable');
    }
    const { session, events } = await start({ turn: { status: 'hang' }, steer: 'error' });
    const { turnId } = await session.startTurn({ text: '开始' }, { accessMode: 'ask', model: null, effort: null });
    await until(() => events.some((e) => e.type === 'turn.started'));
    await expect(session.steer!(turnId, { text: 'x' })).rejects.toThrow(/internal error/);
    expect(fake.requests('turn/steer')).toHaveLength(3);
  });

  it('错误：会重试的发 session.error 不结束回合；不再重试的只随 turn.completed 报一次，带错误码', async () => {
    const { session, events, completed } = await start({
      turn: {
        status: 'failed',
        errors: [
          { message: 'Reconnecting... 1/5', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: null } }, willRetry: true },
          { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded', willRetry: false },
        ],
        error: "You've hit your usage limit.",
        errorInfo: 'usageLimitExceeded',
      },
    });
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    expect(await completed(turnId)).toMatchObject({ outcome: 'failed', error: "You've hit your usage limit.", errorCode: 'AGENT_RATE_LIMITED', providerErrorCode: 'usageLimitExceeded' });
    expect(events.filter((e) => e.type === 'session.error')).toEqual([
      { type: 'session.error', turnId, message: 'Reconnecting... 1/5', willRetry: true, code: null },
    ]);
  });

  it('错误码：重试中的 429 带码而回合照常完成；回合失败按结构化原因与原文分类', async () => {
    const failed = await start({
      turn: {
        status: 'failed',
        error: 'connection closed',
        errors: [{ message: 'connection closed', codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 429 } }, willRetry: false }],
      },
    });
    const request = await failed.session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    expect(await failed.completed(request.turnId)).toMatchObject({
      outcome: 'failed', errorCode: 'AGENT_RATE_LIMITED', providerErrorCode: 'responseStreamDisconnected',
    });
    const retrying = await start({
      turn: {
        status: 'completed',
        errors: [{ message: 'exceeded retry limit', codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 429 } }, willRetry: true }],
      },
    });
    const first = await retrying.session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    expect(await retrying.completed(first.turnId)).toMatchObject({ outcome: 'completed', errorCode: null });
    expect(retrying.events.find((e) => e.type === 'session.error')).toMatchObject({ willRetry: true, code: 'AGENT_RATE_LIMITED' });

    const cases: Array<[FakeCodexScenario['turn'], string | null]> = [
      [{ status: 'failed', error: 'unexpected status 401 Unauthorized: token revoked', errorInfo: 'other' }, 'AGENT_AUTH_REQUIRED'],
      [{ status: 'failed', error: 'Your access token could not be refreshed.', errorInfo: 'unauthorized' }, 'AGENT_AUTH_REQUIRED'],
      [{ status: 'failed', error: 'unexpected status 404 Not Found: Model not found gpt-x', errorInfo: 'other' }, 'AGENT_MODEL_UNAVAILABLE'],
      [{ status: 'failed', error: "The 'gpt-9' model requires a newer version of Codex." }, 'AGENT_MODEL_UNAVAILABLE'],
      [{ status: 'failed', error: 'Codex ran out of room in the model context window.', errorInfo: 'contextWindowExceeded' }, null],
    ];
    for (const [turn, code] of cases) {
      const { session, completed } = await start({ turn });
      const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
      expect(await completed(turnId), turn.error).toMatchObject({ outcome: 'failed', error: turn.error, errorCode: code });
    }
  });

  it('压缩：thread/compacted 与完成的 contextCompaction 条目是同一次，只报一次；只有一个通道的照样报', async () => {
    const compactionItem = { method: 'item/completed', params: { item: { type: 'contextCompaction', id: 'item_cmp' } } };
    const { session, events, completed } = await start({
      turn: {
        notifications: [
          { method: 'item/started', params: { item: { type: 'contextCompaction', id: 'item_cmp' } } },
          { method: 'thread/compacted' },
          compactionItem,
          compactionItem,
          { method: 'thread/compacted' },
          { method: 'thread/compacted' },
        ],
      },
    });
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    await completed(turnId);
    // 三次：通知在前的一对、条目在前的一对、只有通知的一次。
    expect(events.filter((e) => e.type === 'context.compacted')).toEqual([
      { type: 'context.compacted', turnId },
      { type: 'context.compacted', turnId },
      { type: 'context.compacted', turnId },
    ]);
  });

  it('待办：turn/plan/updated 整份发 todo.updated，状态照搬，空步骤丢掉；plan 条目不算', async () => {
    const { session, events, completed } = await start({
      turn: {
        notifications: [
          {
            method: 'turn/plan/updated',
            params: {
              explanation: null,
              plan: [
                { step: 'Read the brief', status: 'completed' },
                { step: 'Cut the intro', status: 'inProgress' },
                { step: ' ', status: 'pending' },
                { step: 'Export', status: 'pending' },
              ],
            },
          },
          { method: 'item/completed', params: { item: { type: 'plan', id: 'item_plan', text: '1. Cut' } } },
          { method: 'turn/plan/updated', params: { explanation: null, plan: [] } },
        ],
      },
    });
    const { turnId } = await session.startTurn({ text: 'hi' }, { accessMode: 'ask', model: null, effort: null });
    await completed(turnId);
    expect(events.filter((e) => e.type === 'todo.updated')).toEqual([
      {
        type: 'todo.updated',
        turnId,
        items: [
          { text: 'Read the brief', status: 'completed' },
          { text: 'Cut the intro', status: 'inProgress' },
          { text: 'Export', status: 'pending' },
        ],
      },
      { type: 'todo.updated', turnId, items: [] },
    ]);
  });

  describe('用户配置的 UserPromptSubmit hook', () => {
    const settings = { accessMode: 'ask' as const, model: null, effort: null };
    const hook = (status: string, entries: Array<{ kind: string; text: string }> = [], eventName = 'userPromptSubmit') => ({
      method: 'hook/completed',
      params: { run: { id: 'h1', eventName, status, entries } },
    });

    it('拦下起这一轮的消息：Codex 报「完成」，这边算失败并带上它给的理由', async () => {
      const { session, completed } = await start({
        turn: { notifications: [hook('blocked', [{ kind: 'warning', text: '不算' }, { kind: 'feedback', text: ' No secrets, please. ' }])], reply: '' },
      });
      const done = await completed((await session.startTurn({ text: 'hi' }, settings)).turnId);
      expect(done).toMatchObject({ outcome: 'failed', errorCode: null, errorRef: { params: { reason: 'No secrets, please.' } } });
      expect(done.error).toMatch(/UserPromptSubmit[^]*\nNo secrets, please\.$/);
    });

    it('没给理由也说是 hook 拦的；放行的、别的 hook 不算', async () => {
      const blocked = await start({ turn: { notifications: [hook('stopped')], reply: '' } });
      const done = await blocked.completed((await blocked.session.startTurn({ text: 'hi' }, settings)).turnId);
      expect(done.outcome).toBe('failed');
      expect(done.error).toMatch(/UserPromptSubmit[^\n]*$/);

      const fine = await start({ turn: { notifications: [hook('completed'), hook('blocked', [], 'preToolUse')], reply: '' } });
      expect(await fine.completed((await fine.session.startTurn({ text: 'hi' }, settings)).turnId)).toMatchObject({ outcome: 'completed', error: null });
    });

    it('已经在干活的回合里插的话被拦下：提醒一句，回合照常完成', async () => {
      const { session, events, completed } = await start({
        turn: {
          notifications: [
            { method: 'item/completed', params: { item: { type: 'agentMessage', id: 'm0', text: 'On it.' } } },
            hook('blocked', [{ kind: 'feedback', text: 'Not now.' }]),
          ],
        },
      });
      expect(await completed((await session.startTurn({ text: 'hi' }, settings)).turnId)).toMatchObject({ outcome: 'completed', error: null });
      expect(events.filter((e) => e.type === 'session.warning').map((e) => e.message)).toEqual([expect.stringContaining('Not now.')]);
    });
  });

  describe('后台命令', () => {
    const settings = { accessMode: 'ask', model: null, effort: null } as const;
    /** 要审批的命令开始时还没有进程号，同真实的 codex。 */
    const started = (itemId: string, patch: Record<string, unknown> = {}) => ({
      method: 'item/started',
      params: {
        item: { type: 'commandExecution', id: itemId, command: 'x', cwd: '/', processId: null, source: 'unifiedExecStartup', status: 'inProgress', ...patch },
      },
    });
    const DEV = { itemId: 'cmd_dev', processId: '101', command: "/bin/zsh -lc 'npm run dev'" };
    const LOG = { itemId: 'cmd_log', processId: '102', command: 'tail -f log' };
    const work = (id: string, command: string) => ({ id, kind: 'shell', description: null, command, canStop: true });
    const lists = (events: AgentEvent[]) => events.flatMap((e) => (e.type === 'background.updated' ? [e.items] : []));

    it('回合结束后还开着的终端报成后台命令（去掉外层 shell）；还有它们时 canRelease 为 false', async () => {
      const { session, events, completed } = await start({ terminals: [DEV, LOG], turn: { notifications: [started('cmd_dev'), started('cmd_log')] } });
      const { turnId } = await session.startTurn({ text: 'go' }, settings);
      await completed(turnId);
      await until(() => lists(events).length > 0);
      expect(lists(events)).toEqual([[work('101', 'npm run dev'), work('102', 'tail -f log')]]);
      expect(await session.canRelease!()).toBe(false);
      expect(fake.requests('initialize')).toMatchObject([{ params: { capabilities: { experimentalApi: true } } }]);
    });

    it('没起过命令的会话不问；旧版本没有这个方法时当没有后台命令，之后不再问', async () => {
      const quiet = await start({ terminals: [] });
      await quiet.completed((await quiet.session.startTurn({ text: 'go' }, settings)).turnId);
      expect(await quiet.session.canRelease!()).toBe(true);
      expect(fake.requests('thread/backgroundTerminals/list')).toEqual([]);

      const old = await start({ terminals: undefined, turn: { notifications: [started('cmd_dev')] } });
      for (let i = 0; i < 2; i++) await old.completed((await old.session.startTurn({ text: 'go' }, settings)).turnId);
      expect(await old.session.canRelease!()).toBe(true);
      expect(fake.requests('thread/backgroundTerminals/list')).toHaveLength(1);
      expect(lists(old.events)).toEqual([]);
    });

    it('正在跑的回合自己的命令不算；停止等它从清单里消失才算，停完可以回收', async () => {
      const { session, events } = await start({ terminals: [DEV, LOG], turn: { status: 'hang', notifications: [started('cmd_log')] } });
      await session.startTurn({ text: 'go' }, settings);
      await until(() => events.some((e) => e.type === 'item.started'));
      expect(await session.canRelease!()).toBe(false);
      expect(lists(events)).toEqual([[work('101', 'npm run dev')]]);

      expect(await session.stopBackground!('102')).toBe('not-running');
      expect(await session.stopBackground!('101')).toBe('stopped');
      expect(lists(events).at(-1)).toEqual([]);
      expect(fake.requests('thread/backgroundTerminals/terminate').map((r) => r.params)).toEqual([{ threadId: 'thr_fake', processId: '101' }]);
      expect(await session.canRelease!()).toBe(true);
    });

    it('打断：逐个停掉这个回合起的、还没退出的命令，更早留下的与只是往里写输入的不动；停完才开下一轮', async () => {
      const { session, events, completed } = await start({
        terminals: [DEV, LOG],
        turn: {
          status: 'hang',
          notifications: [
            started('cmd_log'),
            started('cmd_done'),
            started('cmd_write', { source: 'unifiedExecInteraction' }),
          ],
        },
      });
      const { turnId } = await session.startTurn({ text: 'go' }, settings);
      await until(() => events.filter((e) => e.type === 'item.started').length === 3);
      expect(await session.interrupt(turnId)).toEqual({ status: 'requested' });
      await session.startTurn({ text: 'next' }, settings);
      const order = fake.log().flatMap((e) => (e.kind === 'in' && /terminate|turn\/(start|interrupt)/.test(e.msg?.method ?? '') ? [[e.msg!.method, (e.msg!.params as { processId?: string }).processId]] : []));
      expect(order).toEqual([
        ['turn/start', undefined],
        ['turn/interrupt', undefined],
        ['thread/backgroundTerminals/terminate', '102'],
        ['turn/start', undefined],
      ]);
      expect((await completed(turnId)).outcome).toBe('interrupted');
      await until(() => lists(events).length > 0);
      expect(lists(events)).toEqual([[work('101', 'npm run dev')]]);
    });

    it('关闭会话时清空清单', async () => {
      const { session, events, completed } = await start({ terminals: [DEV], turn: { notifications: [started('cmd_dev')] } });
      await completed((await session.startTurn({ text: 'go' }, settings)).turnId);
      await until(() => lists(events).length > 0);
      await session.close();
      expect(lists(events).at(-1)).toEqual([]);
    });
  });
});
