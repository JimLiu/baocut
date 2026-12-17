import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newId, type DriverProbe, type Id, type TaskContractInput, type TasksEvent, type TimelineItem } from '@baocut/protocol';
import { ConversationStore, ProjectStore, resolveRuntimeHome, type RuntimeHome } from '@baocut/runtime-storage';
import { DriverRegistry } from './agent-manager.ts';
import type { AgentDriver, AgentEvent, AgentItem, AgentSession } from './driver.ts';
import { Harness, type JobFinished, type UnfinishedWork } from './harness.ts';
import { silentLogger } from './logger.ts';

/**
 * 完成收件箱（架构设计 §7.2）：后台任务结束时插话、唤醒、等回合结束或不告诉；回合结束时的「没做完」检查（§3.2）；
 * 智能体在后台的事做完之后自己起的一轮（§3.1「智能体自己接着做」）；以及原生会话的空闲回收（§2.5）。假 Driver，全部在临时目录里。
 */

let steerable = true;
/** Runtime 报的没做完的事（`HarnessOptions.work`）。 */
let work: UnfinishedWork = { runningJobs: 0, items: [] };

/** 回合开始后一直开着，直到测试 `finish()`；`steerable` 为 false 时没有插话。 */
class Session implements AgentSession {
  readonly id = newId('fake');
  readonly capabilities: DriverProbe['capabilities'] = { steer: steerable, approvals: true, resume: false, images: false };
  readonly inputs: string[] = [];
  readonly turns: string[] = [];
  readonly #listeners = new Set<(event: AgentEvent) => void>();
  turnId: string | null = null;
  steer?: AgentSession['steer'];
  /** 原生侧还有没有回合之外的活：false 时不让空闲回收。 */
  releasable = true;
  closed = false;
  /** 收到的中断（turnId）。 */
  readonly interrupts: string[] = [];
  /** 已经报了 turn.started 的回合。 */
  readonly started: string[] = [];
  /** 下一次 startTurn 时智能体正好自己起了一轮：那句话并进这一轮，返回它的 turnId（Claude 的 Driver 就是这样）。 */
  joinNext = false;
  #own = 0;

  constructor() {
    if (steerable) {
      this.steer = async (_turnId, input) => {
        this.inputs.push(input.text);
        return 'accepted';
      };
    }
  }

  startTurn(input: { text: string }): Promise<{ turnId: string }> {
    if (this.joinNext) {
      this.joinNext = false;
      const turnId = this.selfStart(null);
      this.inputs.push(input.text);
      return Promise.resolve({ turnId });
    }
    const turnId = `turn-${this.turns.length + 1}`;
    this.turns.push(input.text);
    this.turnId = turnId;
    this.inputs.push(input.text);
    setTimeout(() => {
      this.started.push(turnId);
      this.emit({ type: 'turn.started', turnId });
    }, 1);
    return Promise.resolve({ turnId });
  }

  finish() {
    if (this.turnId) this.emit({ type: 'turn.completed', turnId: this.turnId, outcome: 'completed', error: null });
    this.turnId = null;
  }

  /** 智能体自己起一轮（Claude Code 在后台的事做完之后）：回合之外直接来 turn.started，`after` 是做完的那一步。 */
  selfStart(after: { turnId: string; itemId: string } | null): string {
    const turnId = `own-${++this.#own}`;
    this.turnId = turnId;
    this.emit({ type: 'turn.started', turnId, selfStarted: { after } });
    return turnId;
  }

  /** 当前回合里完成一个条目。 */
  item(item: AgentItem) {
    this.emit({ type: 'item.completed', turnId: this.turnId!, item });
  }

  async interrupt(turnId: string) {
    this.interrupts.push(turnId);
    setTimeout(() => {
      if (this.turnId === turnId) {
        this.turnId = null;
        this.emit({ type: 'turn.completed', turnId, outcome: 'interrupted', error: null });
      }
    }, 5);
    return { status: 'requested' as const };
  }

  async respondToApproval() {}

  subscribe(listener: (event: AgentEvent) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  describePersistence() {
    return null;
  }

  async canRelease() {
    return this.releasable;
  }

  async close() {
    this.closed = true;
  }

  emit(event: AgentEvent) {
    for (const listener of this.#listeners) listener(event);
  }
}

class Driver implements AgentDriver {
  readonly id = 'codex' as const;
  readonly sessions: Session[] = [];

  async probe(): Promise<DriverProbe> {
    return {
      id: 'codex',
      name: 'Fake',
      command: 'fake',
      state: 'ready',
      status: 'available',
      version: '0',
      minVersion: '0',
      latestVersion: null,
      unavailableReason: null,
      detail: null,
      executable: null,
      realExecutable: null,
      account: null,
      plan: '',
      loginCommand: null,
      install: [],
      models: [],
      configModel: null,
      configModelKnown: null,
      checkedAt: new Date().toISOString(),
      verified: true,
      tested: true,
      capabilities: { steer: steerable, approvals: true, resume: false, images: false },
    };
  }

  async createSession(): Promise<AgentSession> {
    const session = new Session();
    this.sessions.push(session);
    return session;
  }
}

let dir: string;
let home: RuntimeHome;
let driver: Driver;
let harness: Harness;

async function open(): Promise<Harness> {
  const drivers = new DriverRegistry();
  drivers.register(driver);
  return Harness.open({
    home,
    conversations: new ConversationStore(home.conversationsDir),
    projects: new ProjectStore(home.projectsFile),
    drivers,
    work: { pending: () => work },
    log: silentLogger,
  });
}

async function until<T>(read: () => T | undefined | null | false, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const taskOf = (conversationId: Id, taskId: Id) =>
  harness
    .getConversation(conversationId)
    .items.find((i): i is Extract<TimelineItem, { kind: 'task' }> => i.id === taskId && i.kind === 'task');
const notices = (conversationId: Id) =>
  harness
    .getConversation(conversationId)
    .items.filter((i): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice' && i.job !== undefined);

/** 发一条消息、等回合开始；`done` 时让回合结束、等任务完成。 */
async function started(text: string, done: boolean, extra: { contract?: TaskContractInput; accessMode?: 'plan' } = {}) {
  const conversation = await harness.createConversation({ title: text });
  const { taskId } = await harness.send({ conversationId: conversation.id, text, commandId: newId('cmd'), ...extra });
  const session = await until(() => driver.sessions.at(-1));
  await until(() => harness.agentRun(conversation.id).taskId && session.turnId);
  if (done) {
    session.finish();
    await until(() => taskOf(conversation.id, taskId)?.status === 'completed');
  }
  return { conversationId: conversation.id, taskId, session };
}

const finished = (conversationId: Id, taskId: Id, over: Partial<JobFinished> = {}): JobFinished => ({
  conversationId,
  taskId,
  jobId: 'job_1',
  kind: 'music',
  attempt: 1,
  state: 'completed',
  ...over,
});

beforeEach(async () => {
  steerable = true;
  work = { runningJobs: 0, items: [] };
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-job-inbox-')));
  home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
  driver = new Driver();
  harness = await open();
});

afterEach(async () => {
  await harness.shutdown();
  await fs.rm(dir, { recursive: true, force: true });
});

it('ignores a repeated finish before the next start and a late start from the same session', async () => {
  const { conversationId, session } = await started('one', true);
  const { taskId } = await harness.send({ conversationId, text: 'two', commandId: newId('cmd') });
  session.emit({ type: 'turn.completed', turnId: 'turn-1', outcome: 'completed', error: null });
  expect(taskOf(conversationId, taskId)?.status).toBe('running');
  await until(() => session.started.includes('turn-2'));
  session.emit({ type: 'turn.started', turnId: 'turn-1' });
  session.finish();
  expect(taskOf(conversationId, taskId)?.status).toBe('completed');
});

it('matches early completions to the acknowledged turn, including a fast finish without a start event', async () => {
  const { conversationId, session } = await started('one', true);
  const start = session.startTurn.bind(session);
  let acknowledge!: () => void;
  const ack = new Promise<void>((resolve) => { acknowledge = resolve; });
  vi.spyOn(session, 'startTurn').mockImplementationOnce(async (input) => {
    const pending = start(input);
    session.emit({ type: 'turn.started', turnId: 'foreign' });
    session.emit({ type: 'turn.completed', turnId: 'foreign', outcome: 'failed', error: 'unrelated' });
    session.finish();
    await ack;
    return pending;
  });
  const { taskId } = await harness.send({ conversationId, text: 'two', commandId: newId('cmd') });
  await until(() => session.turns[1]);
  expect(taskOf(conversationId, taskId)?.status).toBe('running');
  acknowledge();
  await until(() => taskOf(conversationId, taskId)?.status === 'completed');
  expect(session.turns).toHaveLength(2);
});

it('keeps native failure codes on the task without waking a failed turn', async () => {
  work = { runningJobs: 0, items: ['pending'] };
  const { conversationId, taskId, session } = await started('translate', false);
  session.emit({ type: 'turn.completed', turnId: session.turnId!, outcome: 'failed', error: 'limit', providerErrorCode: 'contextWindowExceeded' });
  expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'failed', error: 'limit', providerErrorCode: 'contextWindowExceeded' });
  expect(session.turns).toHaveLength(1);
});

describe('Harness.jobFinished', () => {
  it('空闲、任务已完成：重新打开同一个任务、起一个回合，交给它结束通知段；重复交来不再起回合', async () => {
    const { conversationId, taskId, session } = await started('做一段配乐', true);
    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('woke');
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'running', endedAt: null });
    expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: taskId, activity: 'running' });
    const input = await until(() => session.turns[1]);
    expect(input.startsWith('<baocut-job-finished>\njob: job_1\nkind: music\nstate: completed\nattempt: 1\n')).toBe(true);
    expect(input).toContain('jobs_inspect');
    expect(notices(conversationId)).toEqual([
      expect.objectContaining({
        id: 'job_job_1_1',
        taskId,
        level: 'info',
        job: { jobId: 'job_1', attempt: 1, state: 'completed', delivery: 'woke' },
      }),
    ]);

    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('woke');
    expect(session.turns).toHaveLength(2);
    await until(() => session.turnId);
    session.finish();
    await until(() => taskOf(conversationId, taskId)?.status === 'completed');
    expect(notices(conversationId)).toHaveLength(1);
  });

  it('回合进行中、能插话：插进当前回合，不另起回合', async () => {
    const { conversationId, taskId, session } = await started('做一段配乐', false);
    expect(await harness.jobFinished(finished(conversationId, taskId, { state: 'failed' }))).toBe('steered');
    expect(session.inputs.at(-1)).toContain('state: failed');
    expect(session.turns).toHaveLength(1);
    expect(notices(conversationId)[0]).toMatchObject({ level: 'warning', job: { delivery: 'steered' } });
  });

  it('回合进行中、不能插话：等回合结束再唤醒，提示还是同一条', async () => {
    steerable = false;
    const { conversationId, taskId, session } = await started('做一段配乐', false);
    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('held');
    expect(notices(conversationId)[0]?.job?.delivery).toBe('held');
    session.finish();
    const input = await until(() => session.turns[1]);
    expect(input).toContain('<baocut-job-finished>');
    expect(notices(conversationId)).toEqual([
      expect.objectContaining({ id: 'job_job_1_1', job: expect.objectContaining({ delivery: 'woke' }) }),
    ]);
    expect(taskOf(conversationId, taskId)?.status).toBe('running');
  });

  it('任务被停止：不告诉智能体，提示不挂在任务上', async () => {
    const { conversationId, taskId, session } = await started('做一段配乐', false);
    await harness.stopTask(taskId);
    await until(() => taskOf(conversationId, taskId)?.status === 'stopped');
    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('dropped');
    expect(session.turns).toHaveLength(1);
    expect(notices(conversationId)[0]).toMatchObject({ taskId: null, job: { delivery: 'dropped' } });
    expect(harness.getConversation(conversationId).conversation.activeTaskId).toBeNull();
  });

  it('归档的会话不唤醒；重启前还在等回合结束的标为没有告诉', async () => {
    const idle = await started('归档的', true);
    await harness.updateConversation({ conversationId: idle.conversationId, archived: true });
    expect(await harness.jobFinished(finished(idle.conversationId, idle.taskId))).toBe('dropped');

    steerable = false;
    const running = await started('等着的', false);
    expect(await harness.jobFinished(finished(running.conversationId, running.taskId, { jobId: 'job_2' }))).toBe('held');
    await harness.shutdown();
    harness = await open();
    expect(notices(running.conversationId)[0]?.job?.delivery).toBe('dropped');
  });
});

describe('回合结束时没做完（§3.2）', () => {
  const bilingual: TaskContractInput = {
    acceptanceChecks: [
      { checkId: 'check_subs', kind: 'review', description: 'Bilingual subtitles cover every sentence', required: true },
      { checkId: 'check_style', kind: 'quality', description: 'Optional polish', required: false },
    ],
  };
  const unfinishedNotices = (conversationId: Id) =>
    harness.getConversation(conversationId).items.filter((i) => i.kind === 'notice' && i.id.startsWith('unfinished_'));

  it('stops after two follow-ups without progress and never claims success', async () => {
    const { conversationId, taskId, session } = await started('转写并翻译成双语字幕', false, { contract: bilingual });
    session.finish();
    const input = await until(() => session.turns[1]);
    expect(input.startsWith('<baocut-unfinished>\n')).toBe(true);
    expect(input).toContain('check_subs');
    expect(input).toContain('Bilingual subtitles cover every sentence');
    expect(input).not.toContain('check_style');
    expect(input).toContain('tasks_record_check');
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'running', endedAt: null });
    expect(unfinishedNotices(conversationId)).toEqual([
      expect.objectContaining({ id: `unfinished_${taskId}`, taskId, level: 'info', textRef: { key: 'harnessRuns.unfinishedNudged' } }),
    ]);

    session.finish();
    expect(taskOf(conversationId, taskId)?.status).toBe('running');
    await until(() => session.turns[2]);
    session.finish();
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'failed', errorRef: { key: 'harnessRuns.unfinishedStalled' } });
    expect(session.turns).toHaveLength(3);
    expect(unfinishedNotices(conversationId)).toHaveLength(1);
  });

  it('keeps a single task through failed verification, 20/577, 60/577, full coverage and subtitle verification', async () => {
    const { conversationId, taskId, session } = await started('make bilingual subtitles', false, { contract: bilingual });
    const finished: string[] = [];
    harness.onRun((event) => { if (event.type === 'finished') finished.push(event.status); });
    const states: string[] = [];
    harness.subscribe('tasks', undefined, (message) => {
      const event = message.event as TasksEvent;
      if (event.type === 'task.upsert' && event.task.taskId === taskId) states.push(event.task.status);
    });
    session.finish();
    await until(() => session.turns[1]);
    harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'failed', note: 'only source captions' }, 'agent');
    session.finish();
    expect(taskOf(conversationId, taskId)?.status).toBe('running');
    expect(await until(() => session.turns[2])).toContain('only source captions');
    for (const done of [20, 60, 120, 240, 480, 577]) {
      work = { runningJobs: 0, items: done === 577 ? [] : [{ key: 'doc:zh', done, text: `resume at sentence ${done + 1}` }] };
      const next = session.turns.length;
      session.finish();
      expect(harness.agentRun(conversationId).taskId).toBe(taskId);
      const input = await until(() => session.turns[next]);
      expect(input).toContain('check_subs');
      if (done < 577) expect(input).toContain(`resume at sentence ${done + 1}`);
      else expect(input).not.toContain('resume at sentence');
    }
    expect(finished).toEqual([]);
    expect(states).not.toContain('completed');
    expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: taskId, activity: 'running', unread: false });
    harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'passed', note: 'checked both layers' }, 'agent');
    session.finish();
    expect(finished).toEqual(['completed']);
    expect(taskOf(conversationId, taskId)?.status).toBe('completed');
    expect(unfinishedNotices(conversationId)).toHaveLength(1);
  });

  it('continues partial translations even without a contract and stops on a repeated high water mark', async () => {
    const { conversationId, taskId, session } = await started('continue', false);
    for (const [index, done] of [20, 60, 90, 80, 90].entries()) {
      work = { runningJobs: 0, items: [{ key: 'doc:fr', done, text: `batch ${index}` }] };
      session.finish();
      if (index < 4) expect(await until(() => session.turns[index + 1])).toContain(`batch ${index}`);
    }
    expect(taskOf(conversationId, taskId)?.status).toBe('failed');
    expect(session.turns).toHaveLength(5);
  });

  it('必过检查最新结果是不通过：也催，带上那条说明', async () => {
    const { taskId, session } = await started('转写并翻译成双语字幕', false, { contract: bilingual });
    harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'failed', note: 'only 38 of 984 sentences translated' }, 'agent');
    session.finish();
    const input = await until(() => session.turns[1]);
    expect(input).toContain('check_subs was recorded as failed (only 38 of 984 sentences translated)');
    expect(input).toContain('A failed required check is still unfinished');
  });

  it('最新结果是通过或跳过，或只有非必过检查：不催', async () => {
    for (const outcome of ['passed', 'skipped'] as const) {
      const { conversationId, taskId, session } = await started('转写并翻译成双语字幕', false, { contract: bilingual });
      harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'failed', note: 'two sentences missing' }, 'agent');
      harness.recordCheck({ taskId, checkId: 'check_subs', outcome, ...(outcome === 'skipped' ? { note: 'user dropped it' } : {}) }, 'agent');
      session.finish();
      await until(() => taskOf(conversationId, taskId)?.status === 'completed');
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(session.turns).toHaveLength(1);
      expect(unfinishedNotices(conversationId)).toEqual([]);
    }
  });

  it('Runtime 报的没做完的事也催；任务还有后台 Job 在跑时不催', async () => {
    work = { runningJobs: 0, items: ['You read transcript doc_1 of video vid_1 with translateTo "zh-Hans" but have not written that translation.'] };
    const first = await started('翻译', false);
    first.session.finish();
    const input = await until(() => first.session.turns[1]);
    expect(input).toContain('translateTo "zh-Hans"');

    work = { runningJobs: 1, items: work.items };
    const second = await started('翻译', false, { contract: bilingual });
    second.session.finish();
    expect(taskOf(second.conversationId, second.taskId)?.status).toBe('running');
    expect(second.session.turns).toHaveLength(1);
    work = { runningJobs: 0, items: [] };
    expect(await harness.jobFinished(finished(second.conversationId, second.taskId))).toBe('woke');
    expect(await until(() => second.session.turns[1])).toContain('<baocut-job-finished>');
    second.session.finish();
    expect(await until(() => second.session.turns[2])).toContain('check_subs');
    harness.recordCheck({ taskId: second.taskId, checkId: 'check_subs', outcome: 'passed' });
    second.session.finish();
    expect(taskOf(second.conversationId, second.taskId)?.status).toBe('completed');
  });

  it('does not count the job wake as a reminder or reset progress for a changed failure note', async () => {
    work = { runningJobs: 1, items: [] };
    const { conversationId, taskId, session } = await started('download and translate', false, { contract: bilingual });
    session.finish();
    work = { runningJobs: 0, items: [] };
    const job = finished(conversationId, taskId);
    expect(await harness.jobFinished(job)).toBe('woke');
    expect(await until(() => session.turns[1])).toContain('<baocut-job-finished>');
    session.finish();
    for (const index of [2, 3]) {
      expect(await until(() => session.turns[index])).toContain('check_subs');
      harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'failed', note: `attempt ${index}` }, 'agent');
      session.finish();
    }
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'failed', errorRef: { key: 'harnessRuns.unfinishedStalled' } });
    expect(await harness.jobFinished(job)).toBe('woke');
    expect(session.turns).toHaveLength(4);
  });

  it('rechecks work when jobs_wait consumes the last pending result after the turn closes', async () => {
    work = { runningJobs: 2, items: [] };
    const { conversationId, taskId, session } = await started('translate', false, { contract: bilingual });
    session.finish();
    session.emit({ type: 'turn.started', turnId: 'stray' });
    session.emit({ type: 'turn.completed', turnId: 'stray', outcome: 'failed', error: 'unrelated' });
    expect(taskOf(conversationId, taskId)?.status).toBe('running');
    work = { runningJobs: 1, items: [] };
    harness.jobNotDelivered(conversationId, taskId, 'seen');
    expect(taskOf(conversationId, taskId)?.status).toBe('running');
    expect(session.turns).toHaveLength(1);
    work = { runningJobs: 0, items: [] };
    harness.jobNotDelivered(conversationId, taskId, 'seen');
    expect(await until(() => session.turns[1])).toContain('check_subs');
    harness.jobNotDelivered(conversationId, taskId, 'seen');
    harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'passed' });
    session.finish();
    expect(taskOf(conversationId, taskId)?.status).toBe('completed');
    expect(session.turns).toHaveLength(2);
  });

  it('respects Stop while parked and never wakes cancelled, interrupted or stopped work', async () => {
    work = { runningJobs: 1, items: [] };
    for (const action of ['stop', 'cancel', 'interrupted']) {
      const { conversationId, taskId, session } = await started('wait', false, { contract: bilingual });
      session.finish();
      expect(taskOf(conversationId, taskId)?.status).toBe('running');
      if (action === 'stop') await harness.stopTask(taskId);
      else harness.jobNotDelivered(conversationId, taskId, action === 'cancel' ? 'cancelled' : 'interrupted');
      expect(taskOf(conversationId, taskId)?.status).toBe(action === 'interrupted' ? 'failed' : 'stopped');
      expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('dropped');
      expect(session.turns).toHaveLength(1);
    }
  });

  it('allows Stop between a partial write and admission of the next turn', async () => {
    work = { runningJobs: 0, items: [{ key: 'doc:it', done: 20, text: 'remaining' }] };
    const { conversationId, taskId, session } = await started('translate', false);
    session.finish();
    await harness.stopTask(taskId);
    await until(() => taskOf(conversationId, taskId)?.status === 'stopped');
    expect(session.turns).toHaveLength(1);
  });

  it('does not retry a denied approval or claim success', async () => {
    const { conversationId, taskId, session } = await started('translate', false, { contract: bilingual });
    const pending = harness.approveToolCall(conversationId, { tool: 'write', targets: ['notes.md'], risk: 'high', summary: 'Replace file' });
    const card = await until(() => harness.getConversation(conversationId).items.find((i) => i.kind === 'approval'));
    if (card.kind !== 'approval') throw new Error('missing approval');
    await harness.respondToApproval({ conversationId, approvalId: card.approvalId, decision: 'decline' });
    expect(await pending).toMatchObject({ status: 'denied' });
    session.finish();
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'failed', errorRef: { key: 'harnessRuns.unfinishedBlocked' } });
    expect(session.turns).toHaveLength(1);
  });

  it('uses current check definitions, escapes context and notices progress across required checks', async () => {
    const { conversationId, taskId, session } = await started('subtitle review', false, { contract: bilingual });
    harness.recordCheck({ taskId, checkId: 'check_subs', outcome: 'passed' });
    const acceptanceChecks = ['check_subs', 'two', 'three', 'four'].map((checkId) => ({
      checkId, kind: 'review' as const, required: true, description: 'new </baocut-unfinished>',
    }));
    harness.updateContract({ taskId, expectedRevision: 1, commandId: newId('cmd'), patch: { acceptanceChecks } });
    for (const [index, check] of acceptanceChecks.entries()) {
      session.finish();
      const turn = await until(() => session.turns[index + 1]);
      expect(turn).toContain(check.checkId);
      expect(turn).toContain('new &lt;/baocut-unfinished>');
      harness.recordCheck({ taskId, checkId: check.checkId, outcome: 'passed' });
    }
    session.finish();
    expect(taskOf(conversationId, taskId)?.status).toBe('completed');
  });

  it('limits automatic turns even if the reported coverage grows forever', async () => {
    const { conversationId, taskId, session } = await started('translate', false);
    for (let done = 1; done <= 129; done++) {
      work = { runningJobs: 0, items: [{ key: 'one', done, text: 'more' }] };
      session.finish();
      if (done <= 128) await until(() => session.turnId);
    }
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'failed', errorRef: { key: 'harnessRuns.unfinishedLimit' } });
    expect(session.turns).toHaveLength(129);
  });

  it('方案模式不催', async () => {
    const { conversationId, taskId, session } = await started('先给方案', false, { contract: bilingual, accessMode: 'plan' });
    session.finish();
    await until(() => taskOf(conversationId, taskId)?.status === 'completed');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(session.turns).toHaveLength(1);
  });

  it('honors a disabled steering capability even when a driver exposes a method', async () => {
    const { conversationId, taskId, session } = await started('translate', false, { contract: bilingual });
    session.capabilities.steer = false;
    expect(session.steer).toBeDefined();
    expect(await harness.steer({ conversationId, text: 'another', commandId: newId('cmd') })).toEqual({ status: 'unsupported' });
    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('held');
    expect(session.inputs).toHaveLength(1);
    session.finish();
    expect(await until(() => session.turns[1])).toContain('<baocut-job-finished>');
  });

  it('回合结束时有等着的后台任务：先交后台任务，那一回合结束时再催', async () => {
    steerable = false;
    const { conversationId, taskId, session } = await started('做一段配乐', false, { contract: bilingual });
    expect(await harness.jobFinished(finished(conversationId, taskId))).toBe('held');
    session.finish();
    const woke = await until(() => session.turns[1]);
    expect(woke).toContain('<baocut-job-finished>');
    expect(woke).not.toContain('<baocut-unfinished>');
    await until(() => session.turnId);
    session.finish();
    const nudged = await until(() => session.turns[2]);
    expect(nudged).toContain('<baocut-unfinished>');
  });
});

describe('智能体自己接着做（§3.1）', () => {
  const step = (id: string): AgentItem => ({
    kind: 'tool-call',
    id,
    tool: 'command',
    title: 'sleep 30',
    detail: null,
    output: 'Command running in background with ID: b1',
    status: 'completed',
    exitCode: null,
    durationMs: 5,
  });
  const said = (conversationId: Id, text: string) =>
    harness.getConversation(conversationId).items.find((i) => i.kind === 'agent-message' && i.text === text);

  /** 同一条会话里再做一个任务，等它完成。 */
  async function another(conversationId: Id, session: Session, text: string): Promise<Id> {
    const { taskId } = await harness.send({ conversationId, text, commandId: newId('cmd') });
    await until(() => harness.agentRun(conversationId).taskId === taskId && session.turnId && session.started.includes(session.turnId));
    session.finish();
    await until(() => taskOf(conversationId, taskId)?.status === 'completed');
    return taskId;
  }

  it('空闲时：重开做完的那一步所在的任务（不是最近的），回复记在它下面；不另起回合；结束时任务再完成、会话标未读', async () => {
    const { conversationId, taskId, session } = await started('后台渲染', false);
    session.item(step('toolu_bg'));
    session.finish();
    await until(() => taskOf(conversationId, taskId)?.status === 'completed');
    const later = await another(conversationId, session, '再配个标题');
    harness.markRead(conversationId);

    const own = session.selfStart({ turnId: 'turn-1', itemId: 'toolu_bg' });
    expect(taskOf(conversationId, taskId)).toMatchObject({ status: 'running', endedAt: null });
    expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: taskId, activity: 'running' });
    session.item({ kind: 'agent-message', id: 'm1', text: 'The render finished.' });
    expect(said(conversationId, 'The render finished.')).toMatchObject({ taskId });

    session.finish();
    await until(() => taskOf(conversationId, taskId)?.status === 'completed');
    expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: null, activity: 'idle', unread: true });
    expect(taskOf(conversationId, later)?.status).toBe('completed');
    expect(session.turns).toHaveLength(2);
    expect(session.interrupts).not.toContain(own);
  });

  it('认不出做完的是哪一步：记在最近的任务上；这一轮照常能停', async () => {
    const { conversationId, session } = await started('后台渲染', true);
    const later = await another(conversationId, session, '再配个标题');
    const own = session.selfStart(null);
    expect(harness.getConversation(conversationId).conversation.activeTaskId).toBe(later);
    await harness.stopTask(later);
    expect(session.interrupts).toEqual([own]);
    await until(() => taskOf(conversationId, later)?.status === 'stopped');
    expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: null });
  });

  it('那个任务被停了，或会话归档了：不接，打断这一轮，它的输出不进会话', async () => {
    const stopped = await started('后台渲染', false);
    stopped.session.item(step('toolu_bg'));
    await harness.stopTask(stopped.taskId);
    await until(() => taskOf(stopped.conversationId, stopped.taskId)?.status === 'stopped' && !stopped.session.turnId);

    const archived = await started('归档的', true);
    await harness.updateConversation({ conversationId: archived.conversationId, archived: true });

    for (const [{ conversationId, taskId, session }, status] of [
      [stopped, 'stopped'],
      [archived, 'completed'],
    ] as const) {
      const count = harness.getConversation(conversationId).items.length;
      const own = session.selfStart({ turnId: 'turn-1', itemId: 'toolu_bg' });
      session.item({ kind: 'agent-message', id: 'm1', text: 'The render finished.' });
      expect(session.interrupts).toContain(own);
      await until(() => !session.turnId);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(harness.getConversation(conversationId).items).toHaveLength(count);
      expect(taskOf(conversationId, taskId)?.status).toBe(status);
      expect(harness.getConversation(conversationId).conversation).toMatchObject({ activeTaskId: null, activity: 'idle' });
    }
  });

  it('Harness 起回合的那一刻它刚好开始：就是这一轮，记在新任务上，不重开旧任务', async () => {
    const { conversationId, taskId, session } = await started('后台渲染', true);
    session.joinNext = true;
    const { taskId: next } = await harness.send({ conversationId, text: '好了吗', commandId: newId('cmd') });
    await until(() => session.turnId?.startsWith('own-'));
    session.item({ kind: 'agent-message', id: 'm1', text: 'The render finished.' });
    expect(said(conversationId, 'The render finished.')).toMatchObject({ taskId: next });
    expect(taskOf(conversationId, taskId)?.status).toBe('completed');
    session.finish();
    await until(() => taskOf(conversationId, next)?.status === 'completed');
    expect(session.turns).toHaveLength(1);
    expect(session.inputs.at(-1)).toBe('好了吗');
  });
});

describe('空闲回收', () => {
  it('Driver 说还有后台任务时不收起原生会话，过 10 分钟再问，能放了才关', async () => {
    const { session } = await started('跑个后台命令', false);
    session.releasable = false;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      session.finish();
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
      expect(session.closed).toBe(false);
      session.releasable = true;
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 1);
      expect(session.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
