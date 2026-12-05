// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { TimelineItem } from '@baocut/protocol';
import { describe, expect, it } from 'vitest';
import { SUBAGENT_COPY } from '../../model/subagent-copy.ts';
import { SubagentDock } from './subagent-dock.tsx';

const at = '2026-01-01T00:00:00.000Z';
const agent = (id: string, state: 'running' | 'completed', description: string): TimelineItem => ({
  kind: 'tool-call',
  id,
  createdAt: at,
  taskId: 't1',
  tool: 'other',
  title: 'Agent',
  detail: null,
  output: '',
  status: 'completed',
  exitCode: null,
  durationMs: 10,
  info: { type: 'subAgent', description, state, background: true, startedAt: at },
});
const user: TimelineItem = { kind: 'user-message', id: 'u', createdAt: at, taskId: null, text: 'hi' };

const render = (items: TimelineItem[]) => renderToStaticMarkup(createElement(SubagentDock, { items, conversationId: 'c1' }));

describe('SubagentDock', () => {
  it('有在跑的子智能体时出一行「子智能体 · 1 个在运行 · 交给它的事」，带无障碍标签', () => {
    const html = render([user, agent('a', 'running', 'Shoot G1')]);
    expect(html).toContain(`aria-label="${SUBAGENT_COPY.dock}"`);
    expect(html).toContain(`${SUBAGENT_COPY.running(1)} · Shoot G1`);
  });

  it('没有子智能体、或都结束在最近一句用户消息之前时不显示', () => {
    expect(render([user])).toBe('');
    expect(render([agent('a', 'completed', 'Old'), user])).toBe('');
  });
});
