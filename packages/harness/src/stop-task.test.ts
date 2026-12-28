import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Id, TimelineItem } from '@baocut/protocol';
import { ConversationStore, ProjectStore, resolveRuntimeHome } from '@baocut/runtime-storage';
import { DriverRegistry } from './agent-manager.ts';
import { Harness } from './harness.ts';
import { silentLogger } from './logger.ts';
import { ScriptedDriver, testToolAccess } from './testing.ts';

/** 停止任务（产品设计 §3.2.6）：用户自己停下的不标未读；智能体不答中断请求时到时收尾。 */

let dir: string;
let driver: ScriptedDriver;
let harness: Harness;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-stop-')));
  const home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
  driver = new ScriptedDriver();
  const drivers = new DriverRegistry();
  drivers.register(driver);
  harness = await Harness.open({
    home,
    conversations: new ConversationStore(home.conversationsDir),
    projects: new ProjectStore(home.projectsFile),
    drivers,
    log: silentLogger,
    tools: testToolAccess('GUIDE', async () => ''),
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await harness.shutdown();
  await fs.rm(dir, { recursive: true, force: true });
});

const conv = (id: Id) => harness.getConversation(id).conversation;
const items = (id: Id) => harness.getConversation(id).items;
const lastTask = (id: Id) => items(id).filter((i): i is Extract<TimelineItem, { kind: 'task' }> => i.kind === 'task').at(-1)!;

/** 起一轮不会自己结束的回合。 */
async function running(): Promise<{ id: Id; taskId: Id }> {
  driver.script = async (turn) => turn.hold();
  const { id } = await harness.createConversation({ title: 'Main' });
  await harness.send({ conversationId: id, text: 'go', commandId: 'cmd-1' });
  await vi.waitFor(() => expect(driver.sessionOf(id)?.turnId).toBeTruthy());
  await vi.waitFor(() => expect(lastTask(id).status).toBe('running'));
  return { id, taskId: lastTask(id).id };
}

describe('停止任务', () => {
  it('用户自己停下的任务与回复不标未读；智能体自己中断、失败的照旧标', async () => {
    const { id, taskId } = await running();
    await harness.stopTask(taskId);
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(conv(id)).toMatchObject({ activity: 'idle', unread: false });

    await harness.send({ conversationId: id, text: 'again', commandId: 'cmd-2' });
    await vi.waitFor(() => expect(driver.sessionOf(id)?.turnId).toBeTruthy());
    await harness.interrupt(id);
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(conv(id).unread).toBe(false);

    await harness.send({ conversationId: id, text: 'once more', commandId: 'cmd-3' });
    await vi.waitFor(() => expect(driver.sessionOf(id)?.turnId).toBeTruthy());
    const session = driver.sessionOf(id)!;
    session.emit({ type: 'turn.completed', turnId: session.turnId!, outcome: 'interrupted', error: null });
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(conv(id).unread).toBe(true);
  });

  it('没读过的会话接着跑、又被停下：还是未读', async () => {
    const { id } = await harness.createConversation({ title: 'Main' });
    await harness.send({ conversationId: id, text: 'go', commandId: 'cmd-1' });
    await vi.waitFor(() => expect(lastTask(id)?.status).toBe('completed'));
    expect(conv(id).unread).toBe(true);
    driver.script = async (turn) => turn.hold();
    await harness.send({ conversationId: id, text: 'again', commandId: 'cmd-2' });
    await vi.waitFor(() => expect(driver.sessionOf(id)?.turnId).toBeTruthy());
    const before = conv(id).unread;
    await harness.stopTask(lastTask(id).id);
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(conv(id).unread).toBe(before);
  });

  it('智能体连中断请求都不答：从请求发出算起 10 秒后放掉原生会话，按停止收尾', async () => {
    const { id, taskId } = await running();
    const session = driver.sessionOf(id)!;
    Object.assign(session, { interrupt: () => new Promise(() => {}) });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    void harness.stopTask(taskId);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(lastTask(id).status).toBe('stopping');
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(session.closed).toBe(true);
    expect(conv(id)).toMatchObject({ activity: 'idle', activeTaskId: null });
    expect(items(id).filter((i) => i.kind === 'notice')).toHaveLength(1);
  });

  it('原生会话还没建好就停：同样 10 秒收尾；下一条消息另建一个，迟到的那个直接关掉', async () => {
    const create = driver.createSession.bind(driver);
    let late!: () => Promise<void>;
    const opening = vi.fn();
    driver.createSession = (options) => {
      opening();
      return new Promise((resolve) => {
        late = async () => resolve(await create(options));
      });
    };
    const { id } = await harness.createConversation({ title: 'Main' });
    await harness.send({ conversationId: id, text: 'go', commandId: 'cmd-1' });
    await vi.waitFor(() => expect(opening).toHaveBeenCalled());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await harness.stopTask(lastTask(id).id);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(lastTask(id).status).toBe('stopping');
    await vi.advanceTimersByTimeAsync(1_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(conv(id)).toMatchObject({ activity: 'idle', activeTaskId: null });

    driver.createSession = create;
    driver.script = async (turn) => turn.hold();
    await harness.send({ conversationId: id, text: 'again', commandId: 'cmd-2' });
    await vi.waitFor(() => expect(lastTask(id).status).toBe('running'));
    await vi.waitFor(() => expect(driver.sessions).toHaveLength(1));
    const current = driver.sessions[0]!;
    await vi.waitFor(() => expect(current.turnId).toBeTruthy());

    await late();
    await vi.waitFor(() => expect(driver.sessions[1]?.closed).toBe(true));
    expect(current.closed).toBe(false);
    expect(lastTask(id).status).toBe('running');
    expect(items(id).filter((i): i is Extract<TimelineItem, { kind: 'task' }> => i.kind === 'task').map((t) => t.status)).toEqual(['stopped', 'running']);
  });

  it('会话开好了、起回合的请求没有应答时停：10 秒后放掉它', async () => {
    const create = driver.createSession.bind(driver);
    const starting = vi.fn(() => new Promise<never>(() => {}));
    driver.createSession = async (options) => Object.assign(await create(options), { startTurn: starting });
    const { id } = await harness.createConversation({ title: 'Main' });
    await harness.send({ conversationId: id, text: 'go', commandId: 'cmd-1' });
    await vi.waitFor(() => expect(starting).toHaveBeenCalled());
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await harness.stopTask(lastTask(id).id);
    await vi.advanceTimersByTimeAsync(10_000);
    vi.useRealTimers();
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(driver.sessions[0]!.closed).toBe(true);
  });
});

describe('同一个命令号的消息只交一次', () => {
  const said = (id: Id) => items(id).flatMap((i) => (i.kind === 'user-message' ? [i.text] : []));

  it('插话的应答丢了，任务结束后拿同一个号直接发：认出来，不再交', async () => {
    const { id, taskId } = await running();
    await harness.steer({ conversationId: id, text: 'and this', commandId: 'queue-1' });
    await harness.stopTask(taskId);
    await vi.waitFor(() => expect(lastTask(id).status).toBe('stopped'));
    expect(await harness.send({ conversationId: id, text: 'and this', commandId: 'queue-1' })).toMatchObject({ taskId });
    expect(said(id)).toEqual(['go', 'and this']);
    expect(conv(id).activeTaskId).toBeNull();
  });

  it('发送的应答丢了，那一轮还在跑时拿同一个号插话：认出来，不再交', async () => {
    const { id } = await running();
    expect(await harness.steer({ conversationId: id, text: 'go', commandId: 'cmd-1' })).toEqual({ status: 'steered' });
    expect(said(id)).toEqual(['go']);
  });
});
