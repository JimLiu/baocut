import { afterEach, describe, expect, it, vi } from 'vitest';
import { readQueuedMessage, type QueuedMessage } from '../model/message-queue.ts';
import { useShell } from '../state/shell-store.ts';
import { drainQueue, sendQueuedMessageNow } from './message-queue-runner.ts';
import type { RuntimeSession } from './session.ts';

/** 排队消息的命令号：再发一次时是同一个，Runtime 才认得出已经交过的那条。 */

const CONV = 'conv_queue_runner';
const queued = (id: string): QueuedMessage => ({ id, text: 'later', attachments: [], queuedAt: '2026-12-27T00:00:00Z' });

afterEach(() => useShell.getState().setQueue(CONV, () => []));

function fakeRuntime(steer: 'steered' | 'no-active-turn') {
  const commands: string[] = [];
  let lost = true;
  const answer = <T>(value: T): T => {
    if (lost) {
      lost = false;
      throw new Error('connection closed');
    }
    return value;
  };
  const runtime = {
    steer: vi.fn(async (...args: Parameters<RuntimeSession['steer']>) => {
      commands.push(`steer ${args[4]}`);
      return steer === 'steered' ? answer(steer) : steer;
    }),
    send: vi.fn(async (...args: Parameters<RuntimeSession['send']>) => {
      commands.push(`send ${args[7]?.commandId}`);
      return answer('task_1');
    }),
  };
  return { runtime: runtime as unknown as RuntimeSession, commands };
}

describe('排队消息的命令号', () => {
  it('发送的应答丢了：回到队列，再发一次还是同一个号', async () => {
    const { runtime, commands } = fakeRuntime('no-active-turn');
    useShell.getState().setQueue(CONV, () => [queued('queue_1')]);
    expect(await drainQueue(runtime, CONV)).toEqual({ status: 'failed', error: 'connection closed' });
    expect(await sendQueuedMessageNow(runtime, CONV, 'queue_1')).toEqual({ status: 'sent' });
    expect(commands).toEqual(['send queue_1', 'steer queue_1', 'send queue_1']);
  });

  it('插话的应答丢了，任务结束后自动发时也用同一个号', async () => {
    const { runtime, commands } = fakeRuntime('steered');
    useShell.getState().setQueue(CONV, () => [queued('queue_2')]);
    expect(await sendQueuedMessageNow(runtime, CONV, 'queue_2')).toMatchObject({ status: 'failed' });
    expect(await drainQueue(runtime, CONV)).toEqual({ status: 'sent' });
    expect(commands).toEqual(['steer queue_2', 'send queue_2']);
  });
});

describe('排队消息带的本机文件', () => {
  const localPaths = ['/clips/a.mp4', '/clips/b.mp4'];

  it('直接发与插话都带上', async () => {
    const { runtime } = fakeRuntime('no-active-turn');
    vi.mocked(runtime.send).mockResolvedValue('task_1');
    useShell.getState().setQueue(CONV, () => [{ ...queued('queue_3'), localPaths }]);
    expect(await sendQueuedMessageNow(runtime, CONV, 'queue_3')).toEqual({ status: 'sent' });
    expect(vi.mocked(runtime.steer).mock.calls[0]![5]).toEqual(localPaths);
    expect(vi.mocked(runtime.send).mock.calls[0]![7]).toMatchObject({ localPaths });
  });

  it('存盘后读回还在；形状不对的整条不要', () => {
    const message = { ...queued('queue_4'), localPaths };
    expect(readQueuedMessage(JSON.parse(JSON.stringify(message)))).toEqual(message);
    expect(readQueuedMessage({ ...message, localPaths: [1] })).toBeNull();
  });
});

describe('给新 bot 选的智能体', () => {
  it('排队的到时候带着发出，不插进正在跑的回合；形状不对的整条不要', async () => {
    const newBotAgents = { coordinator: { kind: 'custom' as const, driverId: 'codex' as const, model: 'gpt-6-sol', effort: 'low' }, threads: { kind: 'default' as const } };
    const { runtime } = fakeRuntime('steered');
    vi.mocked(runtime.send).mockResolvedValue('task_1');
    const message = { ...queued('queue_5'), newBotAgents };
    expect(readQueuedMessage(JSON.parse(JSON.stringify(message)))).toEqual(message);
    expect(readQueuedMessage({ ...message, newBotAgents: 'codex' })).toBeNull();
    useShell.getState().setQueue(CONV, () => [message]);
    expect(await sendQueuedMessageNow(runtime, CONV, 'queue_5')).toEqual({ status: 'sent' });
    expect(runtime.steer).not.toHaveBeenCalled();
    expect(vi.mocked(runtime.send).mock.calls[0]![7]).toMatchObject({ newBotAgents });
  });
});
