// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BackgroundWorkItem } from '@baocut/protocol';
import { describe, expect, it, vi } from 'vitest';
import { backgroundTitle, latestBackground } from '../../model/background-work.ts';
import { BACKGROUND_COPY } from './background-copy.ts';
import { BackgroundDock } from './background-dock.tsx';

vi.mock('../../runtime/context.tsx', () => ({ useRuntime: () => ({}) }));

const work = (id: string, patch: Partial<BackgroundWorkItem> = {}): BackgroundWorkItem => ({
  id,
  kind: 'shell',
  description: null,
  command: `run ${id}`,
  canStop: true,
  startedAt: '2026-01-01T00:00:00.000Z',
  ...patch,
});
const render = (items: BackgroundWorkItem[] | undefined) => renderToStaticMarkup(createElement(BackgroundDock, { items, conversationId: 'c1' }));

describe('BackgroundDock', () => {
  it('有后台命令才出现，收起的一行写几项与最近开始的那一项', () => {
    expect(render(undefined)).toBe('');
    expect(render([])).toBe('');
    expect(render([work('a')])).toContain(`aria-label="${BACKGROUND_COPY.dock}"`);
    expect(render([work('a', { startedAt: '2026-01-01T00:01:00.000Z' }), work('b')])).toContain('2 · run a');
  });

  it('能单独停的才有「停止」；说明与命令不同时两行都写', () => {
    const html = render([work('a', { description: 'Dev server' }), work('b', { canStop: false })]);
    expect(html).toContain(BACKGROUND_COPY.stopLabel('Dev server'));
    expect(html).toContain('run a');
    expect(html).not.toContain(BACKGROUND_COPY.stopLabel('run b'));
  });

  it('名字：说明，没有就是命令的第一行，都没有时按种类叫', () => {
    expect(backgroundTitle(work('a', { description: ' Dev ' }))).toBe('Dev');
    expect(backgroundTitle(work('a', { command: 'cd x\nnpm start' }))).toBe('cd x');
    expect(backgroundTitle(work('a', { kind: 'monitor', command: null }))).toBe(BACKGROUND_COPY.kind.monitor);
    expect(latestBackground([work('a'), work('b')])?.id).toBe('b');
  });
});
