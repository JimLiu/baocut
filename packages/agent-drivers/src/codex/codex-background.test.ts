import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger, type AgentBackgroundWork } from '@baocut/harness';
import { CodexBackground } from './codex-background.ts';
import type { CodexBackgroundTerminal, CodexThreadItem } from './codex-protocol.ts';

/** 后台终端的轮询、停不下来与读失败（用假时钟，不起进程）；接到会话上的部分见 codex-session.test.ts。 */
describe('CodexBackground', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const DEV: CodexBackgroundTerminal = { itemId: 'cmd', processId: '1', command: 'npm run dev' };

  function open(rows: CodexBackgroundTerminal[]) {
    const state = { rows, fail: false };
    const calls: string[] = [];
    const reported: AgentBackgroundWork[][] = [];
    const background = new CodexBackground({
      request: async <T>(method: string) => {
        calls.push(method.split('/').at(-1)!);
        if (state.fail) throw new Error('timeout');
        return (method.endsWith('list') ? { data: state.rows, nextCursor: null } : { terminated: true }) as T;
      },
      threadId: () => 'thr',
      report: (items) => reported.push(items),
      log: silentLogger,
    });
    background.commandStarted('t1', { type: 'commandExecution', id: 'cmd' } as CodexThreadItem);
    background.turnSettled('t1');
    return { background, state, calls, reported };
  }

  it('还有后台终端时隔一会儿再问，自己结束了就清空，之后不再问；一样的不重复报', async () => {
    const { state, calls, reported } = open([DEV]);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(calls).toEqual(['list', 'list', 'list']);
    expect(reported).toHaveLength(1);
    state.rows = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(4);
    expect(reported.at(-1)).toEqual([]);
  });

  it('停止之后一直还在：到时限返回 unknown，清单照旧', async () => {
    const { background, reported } = open([DEV]);
    await vi.advanceTimersByTimeAsync(0);
    const stopped = background.stop('1');
    await vi.advanceTimersByTimeAsync(16_000);
    expect(await stopped).toBe('unknown');
    expect(reported).toHaveLength(1);
    expect(await background.none()).toBe(false);
  });

  it('问不到时保留上一次的清单、继续问，不当成都结束了', async () => {
    const { background, state, reported } = open([DEV]);
    await vi.advanceTimersByTimeAsync(0);
    state.fail = true;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await background.none()).toBe(false);
    state.fail = false;
    state.rows = [];
    await vi.advanceTimersByTimeAsync(5_000);
    expect(reported).toHaveLength(2);
  });
});
