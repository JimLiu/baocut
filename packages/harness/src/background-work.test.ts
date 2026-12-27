import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Conversation, DirectoryEvent, Id, TimelineItem } from '@baocut/protocol';
import { ConversationStore, ProjectStore, resolveRuntimeHome, type RuntimeHome } from '@baocut/runtime-storage';
import { DriverRegistry } from './agent-manager.ts';
import { mergeBackgroundWork } from './background-work.ts';
import type { AgentBackgroundWork } from './driver.ts';
import { Harness } from './harness.ts';
import { silentLogger } from './logger.ts';
import { ScriptedDriver, testToolAccess } from './testing.ts';

/** 后台命令（架构设计 §3.1「后台命令」）：Driver 报整份清单，Harness 记在会话摘要里，原生会话没了就清空。 */

let dir: string;
let home: RuntimeHome;
let driver: ScriptedDriver;
let harness: Harness;
let extra: string;

const work = (id: string, over: Partial<AgentBackgroundWork> = {}): AgentBackgroundWork => ({
  id,
  kind: 'shell',
  description: 'Dev server',
  command: 'npm run dev',
  canStop: true,
  ...over,
});

async function open(): Promise<void> {
  driver = new ScriptedDriver();
  const drivers = new DriverRegistry();
  drivers.register(driver);
  harness = await Harness.open({
    home,
    conversations: new ConversationStore(home.conversationsDir),
    projects: new ProjectStore(home.projectsFile),
    drivers,
    log: silentLogger,
    tools: testToolAccess('GUIDE', async () => extra),
  });
}

async function until<T>(read: () => T | undefined | null | false, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('timeout');
    await new Promise((resolve) => setTimeout(resolve, 3));
  }
}

const conv = (id: Id): Conversation => harness.getConversation(id).conversation;
const tasks = (id: Id) => harness.getConversation(id).items.filter((i): i is Extract<TimelineItem, { kind: 'task' }> => i.kind === 'task');

/** 跑完一轮、看过，原生会话还活着。 */
async function settled(): Promise<Id> {
  const { id } = await harness.createConversation({ title: 'Main' });
  await harness.send({ conversationId: id, text: 'start the dev server', commandId: 'cmd-1' });
  await until(() => tasks(id)[0]?.status === 'completed');
  harness.markRead(id);
  return id;
}

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-background-')));
  home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
  extra = 'v1';
  await open();
});

afterEach(async () => {
  await harness.shutdown();
  await fs.rm(dir, { recursive: true, force: true });
});

describe('mergeBackgroundWork', () => {
  it('已有的沿用开始时间，新的记现在，重复的 id 只留第一个；没有变化返回 null', () => {
    const first = mergeBackgroundWork([], [work('a')], 't1')!;
    expect(first).toEqual([{ ...work('a'), startedAt: 't1' }]);
    expect(mergeBackgroundWork(first, [work('a')], 't2')).toBeNull();
    expect(mergeBackgroundWork(first, [work('b'), work('a', { description: 'Renamed' }), work('b', { command: 'x' })], 't2')).toEqual([
      { ...work('b'), startedAt: 't2' },
      { ...work('a', { description: 'Renamed' }), startedAt: 't1' },
    ]);
    expect(mergeBackgroundWork(first, [], 't2')).toEqual([]);
    expect(mergeBackgroundWork([], [], 't2')).toBeNull();
  });
});

describe('会话的后台命令', () => {
  it('回合之外报的清单也记上，经目录推给侧栏；不改最近活动、不标未读，一样的不再发，空清单去掉字段', async () => {
    const id = await settled();
    const session = driver.sessionOf(id)!;
    const before = conv(id);
    const published: Conversation[] = [];
    harness.subscribe('directory', undefined, (e) => {
      const event = e.event as DirectoryEvent;
      if (event.type === 'conversation.upsert') published.push(event.conversation);
    });

    session.emit({ type: 'background.updated', items: [work('a')] });
    expect(conv(id).backgroundWork).toEqual([{ ...work('a'), startedAt: expect.any(String) }]);
    expect(conv(id)).toMatchObject({ activity: 'idle', unread: false, updatedAt: before.updatedAt });
    expect(published).toHaveLength(1);

    session.emit({ type: 'background.updated', items: [work('a')] });
    expect(published).toHaveLength(1);

    session.emit({ type: 'background.updated', items: [] });
    expect(conv(id).backgroundWork).toBeUndefined();
    expect(conv(id)).toMatchObject({ unread: false, updatedAt: before.updatedAt });
    expect(published).toHaveLength(2);
  });

  it('原生会话重建或退出时清空，跑在里面的后台子智能体一起记为停止', async () => {
    const id = await settled();
    const first = driver.sessionOf(id)!;
    driver.script = (turn) => {
      turn.session.emit({
        type: 'item.completed',
        turnId: turn.session.turnId!,
        item: {
          kind: 'tool-call', id: 'agent', tool: 'mcp', title: 'Shoot', detail: null, output: null, status: 'completed', exitCode: null, durationMs: null,
          info: { type: 'subAgent', state: 'running', background: true, prompt: null, model: null, agentType: null } as never,
        },
      });
    };
    await harness.send({ conversationId: id, text: 'shoot in the background', commandId: 'cmd-2' });
    await until(() => tasks(id)[1]?.status === 'completed');
    const agent = () => harness.getConversation(id).items.find((i) => i.kind === 'tool-call' && i.info?.type === 'subAgent');
    first.emit({ type: 'background.updated', items: [work('a')] });
    expect(agent()).toMatchObject({ info: { state: 'running' } });

    // 指导变了：下一轮开始时重建原生会话。先退订再关，旧会话之后报的清单到不了。
    driver.script = (turn) => turn.hold();
    extra = 'v2';
    harness.instructionsChanged();
    await harness.send({ conversationId: id, text: 'go on', commandId: 'cmd-3' });
    const second = await until(() => (driver.sessionOf(id) !== first ? driver.sessionOf(id) : null));
    expect(conv(id).backgroundWork).toBeUndefined();
    expect(agent()).toMatchObject({ info: { state: 'stopped' } });
    first.emit({ type: 'background.updated', items: [work('late')] });
    expect(conv(id).backgroundWork).toBeUndefined();

    second.emit({ type: 'background.updated', items: [work('b')] });
    expect(conv(id).backgroundWork).toHaveLength(1);
    second.emit({ type: 'session.exited', error: 'crashed' });
    expect(conv(id).backgroundWork).toBeUndefined();
  });

  it('停止：交给 Driver 并如实转告结果；不在清单里、不能单独停的不去问它；同时按几次只问一次', async () => {
    const id = await settled();
    const session = driver.sessionOf(id)!;
    expect(await harness.stopBackgroundWork(id, 'a')).toEqual({ status: 'not-running' });
    session.emit({ type: 'background.updated', items: [work('a'), work('b', { canStop: false })] });
    expect(await harness.stopBackgroundWork(id, 'a')).toEqual({ status: 'unsupported' });

    const asked: string[] = [];
    let settle: (status: 'stopped') => void = () => {};
    Object.assign(session, {
      stopBackground: (workId: string) => {
        asked.push(workId);
        return new Promise((resolve) => (settle = resolve));
      },
    });
    expect(await harness.stopBackgroundWork(id, 'b')).toEqual({ status: 'unsupported' });
    const stops = [harness.stopBackgroundWork(id, 'a'), harness.stopBackgroundWork(id, 'a')];
    settle('stopped');
    expect(await Promise.all(stops)).toEqual([{ status: 'stopped' }, { status: 'stopped' }]);
    expect(asked).toEqual(['a']);

    Object.assign(session, { stopBackground: async () => Promise.reject(new Error('pipe closed')) });
    expect(await harness.stopBackgroundWork(id, 'a')).toEqual({ status: 'unknown' });
    // 清单只听 Driver 的：停止没有确认时它还在。
    expect(conv(id).backgroundWork).toHaveLength(2);
  });

  it('分叉不带走，重启 Runtime 之后不保留', async () => {
    const id = await settled();
    driver.sessionOf(id)!.emit({ type: 'background.updated', items: [work('a')] });
    const taskId = tasks(id)[0]!.id;
    const fork = await harness.forkConversation({ conversationId: id, taskId, commandId: 'cmd-fork' });
    expect(fork.backgroundWork).toBeUndefined();

    // Runtime 崩溃时磁盘上可能留着上次的清单：正常关闭会清掉，这里写回去。
    await harness.shutdown();
    const store = new ConversationStore(home.conversationsDir);
    const record = (await store.load()).find((r) => r.conversation.id === id)!;
    expect(record.conversation.backgroundWork).toBeUndefined();
    store.put({ ...record, conversation: { ...record.conversation, backgroundWork: [{ ...work('a'), startedAt: '2026-01-01T00:00:00.000Z' }] } });
    await store.flush();
    await open();
    expect(conv(id).backgroundWork).toBeUndefined();
  });
});
