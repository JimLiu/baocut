// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Conversation, TimelineItem } from '@baocut/protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeContext } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import { useConnection } from '../../state/connection-store.ts';
import { useTimeline, useTimelineItems } from '../../state/timeline-store.ts';
import { StepsGroup } from './steps-group.tsx';

type ToolCall = Extract<TimelineItem, { kind: 'tool-call' }>;

const step = (over: Partial<ToolCall>): ToolCall => ({
  kind: 'tool-call',
  id: 'item_1',
  createdAt: '2026-12-17T00:00:00.000Z',
  taskId: 'task_1',
  tool: 'command',
  title: 'ls',
  detail: null,
  output: '',
  status: 'completed',
  exitCode: 0,
  durationMs: 5,
  ...over,
});

const connected = (on: boolean) =>
  useConnection.setState({ state: on ? ({ status: 'connected' } as never) : { status: 'disconnected', reason: '', retryInMs: 250 } });

/** 同线程一样从镜像里读条目。 */
function Harness() {
  const items = useTimelineItems('conv_1') as ToolCall[];
  return createElement(StepsGroup, { items, undone: new Set<string>(), substeps: new Map(), live: false, conversationId: 'conv_1' });
}

let root: Root;
let container: HTMLElement;
const loadItem = vi.fn<(id: string, itemId: string) => Promise<void>>();

async function mount(item: ToolCall) {
  useTimeline.getState().replace('conv_1', { conversation: {} as Conversation, items: [item] });
  const runtime = { host: { platform: 'darwin' }, loadItem } as unknown as RuntimeSession;
  await act(async () => root.render(createElement(RuntimeContext.Provider, { value: runtime }, createElement(Harness))));
  await click('.bc-work__head');
}
const click = (selector: string) => act(async () => container.querySelector<HTMLElement>(selector)!.click());

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  loadItem.mockReset().mockImplementation(async (id) => useTimeline.getState().fill(id, step({ output: 'the whole output' })));
  connected(true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('快照里没带输出的步骤', () => {
  it('展开那一步才取，取到后显示完整输出；收起再展开不再取', async () => {
    await mount(step({ outputOmitted: 16 }));
    expect(loadItem).not.toHaveBeenCalled();
    await click('.bc-step__row');
    expect(loadItem).toHaveBeenCalledExactlyOnceWith('conv_1', 'item_1');
    expect(container.querySelector('.bc-step__detail')?.textContent).toContain('the whole output');
    await click('.bc-step__row');
    await click('.bc-step__row');
    expect(loadItem).toHaveBeenCalledTimes(1);
  });

  it('断着连接时显示载入骨架、不写「没有输出」，连上后接着取', async () => {
    connected(false);
    await mount(step({ outputOmitted: 16 }));
    await click('.bc-step__row');
    expect(loadItem).not.toHaveBeenCalled();
    expect(container.querySelector('.bc-step__skel')).not.toBeNull();
    expect(container.querySelector('.bc-step__none')).toBeNull();
    await act(async () => connected(true));
    expect(container.querySelector('.bc-step__detail')?.textContent).toContain('the whole output');
  });

  it('输出在快照里的步骤不取', async () => {
    await mount(step({ output: 'short' }));
    await click('.bc-step__row');
    expect(container.querySelector('.bc-step__detail')?.textContent).toContain('short');
    expect(loadItem).not.toHaveBeenCalled();
  });
});
