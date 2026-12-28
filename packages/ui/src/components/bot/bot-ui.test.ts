// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RuntimeContext } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import type { AwaySummary, TimelineItem } from '@baocut/protocol';
import { BotThreadExtrasContext } from '../thread/bot-items.ts';
import { Thread } from '../thread/thread.tsx';
import { AwayBanner, ChannelSpend, ReplyTarget, useAwayAndSeen } from './channel-view.tsx';
import { RelayRow } from './timeline/relay-row.tsx';
import { WorkItemRefCard } from './timeline/work-item-ref-card.tsx';
import { BotDialogs } from './bot-dialogs.tsx';
import { BotOverviewPage } from './bot-overview.tsx';
import { BotSectionActions, useBotNavItems } from './bot-rows.tsx';
import { useBotLayout, type BotDialog } from '../../state/bot-layout-store.ts';
import { drainQueue, sendQueuedMessageNow } from '../../runtime/message-queue-runner.ts';
import { TaskPanel } from './task-panel.tsx';
import { useWorkItems } from '../../state/work-items-store.ts';
import { DeleteRecordDialog, RevertDialog, ThreadChips, dateFact, menuActions } from './task-detail.tsx';
import { TaskRefs, resourceLabel } from './task-refs.tsx';
import { fileRefTarget, refOutput } from '../../model/bot-refs.ts';
import { useDirectory } from '../../state/directory-store.ts';
import { useEditor } from '../../state/editor-store.ts';
import { useJobs } from '../../state/jobs-store.ts';
import { TaskEditDialog, taskPatch, validAmount } from './task-edit-dialog.tsx';
import { canAddToBot } from './session-to-bot-dialog.tsx';
import { moveTargets } from './task-move-dialog.tsx';
import type { BotDirectory } from '../../model/bots.ts';
import { TaskSchedule } from './task-parts.tsx';
import { Reactions, UserMessageExtras } from './timeline/message-extras.tsx';
import { ScheduleDialog } from '../agent-schedule/schedule-dialog.tsx';
import { DialogContainer, SideNav, SideNavSection, ToastQueue } from '@react-spectrum/s2';
import { useTimeline } from '../../state/timeline-store.ts';
import { BotSettings } from '../settings/bot-settings.tsx';
import { useChannels } from '../../state/channels-store.ts';
import { useTasks } from '../../state/tasks-store.ts';
import { methodParamSchemas } from '@baocut/protocol/schemas';
import { DEFAULT_BOT_AGENTS, DEFAULT_BOT_SETTINGS, RpcError, isApprovalQuestion, type JobRecord, type SpaceEntry, type ThreadReport, type WorkItem } from '@baocut/protocol';
import { ProposalCard, SuggestionButtons } from './timeline/proposal-card.tsx';
import { respondApproval, useBotCall, useNextLine, useScopedState } from './bot-actions.ts';
import { ChannelMemoryPage } from './channel-memory-page.tsx';
import { MakePanel } from './make-panel.tsx';
import { BotOutputLink } from './bot-output-link.tsx';
import { BotOutputView } from './bot-output-view.tsx';
import { OutputCard } from '../thread/output-card.tsx';
import { outputKey } from '../../model/bot.ts';
import { BOT_ADD, BOT_ALL, useShell, type Route } from '../../state/shell-store.ts';
import { useSpace } from '../../state/space-store.ts';

/*
 * Bot 页组件的行为测试（docs/design/bot-mode 需求 §11）：假的 Runtime 按协议校验参数、记下发了哪些 RPC，按方法给出结果。
 */

type Handler = (params: Record<string, unknown>) => unknown;

let container: HTMLDivElement;
let root: Root;
let handlers: Record<string, Handler>;
const request = vi.fn(async (method: string, params: Record<string, unknown>) => {
  const handler = handlers[method];
  if (!handler) throw new Error(`unexpected ${method}`);
  // 与真的 Runtime 一样先按协议校验：参数不合法的调用在这里就要失败，不能只在实际运行里才发现。
  methodParamSchemas[method as keyof typeof methodParamSchemas].parse(params);
  return handler(params);
});
const host = { platform: 'darwin' };
/** 任务主题的快照，按频道给；订阅立即回一份。 */
let tasks: Record<string, unknown[]> = {};
const subscribeWorkItems = vi.fn((channelId: string, on: { snapshot(s: unknown): void }) => {
  on.snapshot({ items: tasks[channelId] ?? [], resolvedTail: 20, reports: [] });
  return () => {};
});
const runtime = { client: { request, subscribeWorkItems }, host } as unknown as RuntimeSession;

async function render(element: ReactElement) {
  await act(() => root.render(createElement(RuntimeContext.Provider, { value: runtime }, element)));
}

function calls(method: string): Record<string, unknown>[] {
  return request.mock.calls.filter(([m]) => m === method).map(([, p]) => p);
}

function button(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label || b.getAttribute('aria-label') === label);
}

async function press(label: string) {
  const target = button(label);
  if (!target) throw new Error(`no button ${label}`);
  await act(async () => target.click());
}

async function typeInto(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// happy-dom 没有 Web Animations；SegmentedControl 的选中滑块要用它。
Element.prototype.getAnimations ??= () => [];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  handlers = {};
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
  request.mockClear();
  subscribeWorkItems.mockClear();
  tasks = {};
  vi.unstubAllGlobals();
});

describe('侧栏的 Bots 段（docs/design/bots §11.1）', () => {
  const row = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    channel: { id, name, kind: 'topic', purpose: '', pinned: false, muted: false, private: false, archived: false, icon: null, color: null, groupId: null, definition: null, ...extra },
    unread: false,
    counts: { needsYou: 0, working: 0, upNext: 0, suggested: 0, scheduled: 0, open: 0 },
    lastActivityAt: '2026-10-31T00:00:00.000Z',
    spend: null,
  });
  const definition = (id: string, name: string, enabled: boolean, order: number) => ({ id, name, version: 1, order, isDefault: id === 'general', enabled, channelId: null, icon: 'Chat', color: null });
  const Nav = ({ go, expanded = [] }: { go: (route: Route) => void; expanded?: string[] }) =>
    createElement(
      'div',
      null,
      createElement(BotSectionActions, { go }),
      createElement(
        SideNav,
        { 'aria-label': 'nav', selectedRoute: '', expandedKeys: expanded } as never,
        createElement(SideNavSection, { id: 'bots' } as never, useBotNavItems(go, new Set(expanded))),
      ),
    );
  afterEach(() => useChannels.setState({ channels: [], definitions: [] }));

  it('行尾只有一颗点不写数：数目留在读屏的行名里；没用过的内置 bot 也有一行，没启用的不列', async () => {
    useChannels.setState({
      ready: true,
      definitions: [definition('general', '通用助手', true, 0), definition('subtitle', '字幕翻译', true, 1), definition('minutes', '会议纪要', false, 5)] as never,
      channels: [
        { ...row('chan_main', '通用助手', { kind: 'main', definition: { id: 'general', version: 1, customized: [] } }), counts: { needsYou: 3, working: 0 } },
        { ...row('chan_notes', 'Notes'), unread: true },
        row('chan_old', 'Old', { archived: true }),
      ] as never,
    });
    await render(createElement(Nav, { go: () => {} }));
    const names = [...document.querySelectorAll('[data-bc-row] a')].map((a) => a.getAttribute('aria-label'));
    expect(names).toEqual(['通用助手 · 3 个任务等你', '字幕翻译', 'Notes · 有新结果']);
    expect(document.querySelector('[data-bc-row]')!.textContent).not.toContain('3');
  });

  it('段头的「＋」开「添加 bot」页；有归档的 bot 时多一枚菜单', async () => {
    const go = vi.fn();
    useChannels.setState({ ready: true, definitions: [], channels: [row('c1', '剪辑')] as never });
    await render(createElement(Nav, { go }));
    expect(button('已归档的 bot')).toBeUndefined();
    await press('添加 bot');
    expect(go).toHaveBeenCalledWith(BOT_ADD);
    await act(() => useChannels.setState({ channels: [row('c1', '剪辑'), row('chan_old', 'Old', { archived: true })] as never }));
    expect(button('已归档的 bot')).toBeDefined();
    await press('全部 bot 的任务');
    expect(go).toHaveBeenLastCalledWith(BOT_ALL);
  });

  it('有等你处理或正在做的任务才能展开；展开的才订阅，列的就是这些任务，点了右栏打开它', async () => {
    const task = (id: string, state: string) => ({ id, channelId: 'c1', title: `任务 ${id}`, status: 'active', owner: 'agent', priority: 'medium', dueOn: null, updatedAt: '', active: { state } });
    tasks = { c1: [task('run', 'working'), task('ask', 'needsInput'), task('stop', 'blocked')] };
    const counts = { needsYou: 1, working: 1, upNext: 0, suggested: 0, scheduled: 0, open: 3 };
    useChannels.setState({ ready: true, definitions: [], channels: [{ ...row('c1', '剪辑'), counts }, row('c2', '笔记')] as never });
    await render(createElement(Nav, { go: () => {} }));
    expect(subscribeWorkItems).not.toHaveBeenCalled();
    expect(document.querySelectorAll('[data-bc-tasks]')).toHaveLength(1);
    await render(createElement(Nav, { go: () => {}, expanded: ['bot:c1', 'bot:c2'] }));
    expect(subscribeWorkItems.mock.calls.map(([id]) => id)).toEqual(['c1']);
    const links = () => [...document.querySelectorAll('[data-bc-row] a')].map((a) => [a.getAttribute('aria-label'), a.getAttribute('href')]);
    expect(links().slice(1, 3)).toEqual([
      ['任务 ask · 等你处理', '/bots/c1?task=ask'],
      ['任务 run · 进行中', '/bots/c1?task=run'],
    ]);
    // 任务都做完了：不能再展开，子行一起去掉。
    await act(() => useChannels.setState({ channels: [row('c1', '剪辑'), row('c2', '笔记')] as never }));
    expect(links().map(([label]) => label)).toEqual(['剪辑', '笔记']);
  });
});

describe('总览页（docs/design/bots §7.2）', () => {
  const summary = (id: string, name: string, archived = false) => ({
    channel: { id, name, kind: 'topic', archived, icon: null, color: null },
    unread: false,
    counts: { needsYou: 0, working: 0, upNext: 0, suggested: 0, scheduled: 0, open: 0 },
  });
  const task = (id: string, channelId: string, patch: Record<string, unknown>) => ({
    id, channelId, title: `任务 ${id}`, status: 'active', owner: 'agent', priority: 'medium', dueOn: null, updatedAt: new Date().toISOString(), active: null, resolution: null,
    question: null, steps: [], outputs: [], outcome: null, description: '', ...patch,
  });
  const headings = () => [...document.querySelectorAll('h2')].map((h) => h.textContent);
  afterEach(() => useChannels.setState({ channels: [], definitions: [], ready: false }));

  it('没归档的 bot 都订上，按等你处理、已停下、进行中、最近完成分组；点任务与点产物各到各的地方', async () => {
    const file = (n: number) => ({ kind: 'file', path: `/out/片段${n}.mp4`, label: null });
    tasks = {
      c1: [
        task('look', 'c1', { active: { state: 'needsReview', reason: null }, outputs: [1, 2, 3, 4].map(file) }),
        task('a', 'c1', { active: { state: 'blocked', reason: '上次退出 BaoCut 时被打断', code: 'BOT_INTERRUPTED' } }),
      ],
      c2: [
        task('b', 'c2', { active: { state: 'blocked', reason: '上次退出 BaoCut 时被打断', code: 'BOT_INTERRUPTED' } }),
        task('run', 'c2', { active: { state: 'working', reason: null } }),
        task('done', 'c2', { status: 'resolved', resolution: { kind: 'done', at: new Date().toISOString() } }),
      ],
      old: [task('gone', 'old', { active: { state: 'needsReview', reason: null } })],
    };
    useChannels.setState({ ready: true, definitions: [], channels: [summary('c1', '剪辑'), summary('c2', '翻译'), summary('old', '旧的', true)] as never });
    await render(createElement(BotOverviewPage));
    expect(subscribeWorkItems.mock.calls.map(([id]) => id).sort()).toEqual(['c1', 'c2']);
    expect(headings()).toEqual(['等你处理1', '已停下2', '进行中1', '最近完成1']);
    expect(document.body.textContent).not.toContain('任务 gone');
    // 两个 bot 各断了一件，合起来有两件，能一次接着做。
    handlers['workItems.transition'] = ({ id }) => ({ item: { id } });
    await press('全部继续');
    expect(calls('workItems.transition').map((p) => p.id)).toEqual(['a', 'b']);
    expect(document.body.textContent).toContain('还有 1 个');
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent?.includes('任务 run'))!.click());
    expect(useShell.getState().route).toMatchObject({ tab: 'bot', channelId: 'c2', workItemId: 'run', view: 'channel' });
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === '片段1.mp4')!.click());
    expect(useShell.getState().route).toMatchObject({ channelId: 'c1', workItemId: 'look', output: expect.any(String) });
  });

  it('一件任务都没有时说明这里会有什么，带一枚去默认 bot 的按钮', async () => {
    useChannels.setState({ ready: true, definitions: [], channels: [summary('c1', '剪辑')] as never });
    await render(createElement(BotOverviewPage));
    expect(headings()).toEqual([]);
    expect(document.body.textContent).toContain('还没有任务');
    await press('去默认 bot');
    expect(useShell.getState().route).toMatchObject({ tab: 'bot', channelId: null, view: 'channel' });
  });
});

describe('bot 的对话框（docs/design/bots §9.4、§11.5）', () => {
  const summary = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
    channel: { id, name, kind: 'custom', purpose: '', archived: false, pinned: false, muted: false, private: false, icon: null, color: null, groupId: null, conversationId: 'conv_c1', projectId: null, projectOwned: true, definition: null, agents: DEFAULT_BOT_AGENTS, outputLanguage: null, defaultAccessMode: null, maxAccessMode: null, stallMinutes: null, limits: { concurrentThreads: 3, dailyBudget: null, monthlyBudget: null }, ...extra },
    unread: false,
    counts: { needsYou: 0, working: 0, open: 2, scheduled: 1 },
    lastActivityAt: '2026-10-31T00:00:00.000Z',
    spend: null,
  });
  const open = async (dialog: BotDialog) => {
    useChannels.setState({ ready: true, channels: [summary('c1', '剪辑')] as never });
    useBotLayout.setState({ dialog });
    await render(createElement(BotDialogs));
  };
  const field = () => document.querySelector<HTMLInputElement>('input[type="text"], input:not([type])')!;
  afterEach(() => {
    useChannels.setState({ channels: [], groups: [] });
    useBotLayout.setState({ dialog: null });
  });

  it('重命名只交名字；名字没变就直接关掉', async () => {
    handlers['channels.update'] = () => ({ channel: {} });
    await open({ kind: 'rename', channelId: 'c1' });
    expect(field().value).toBe('剪辑');
    await typeInto(field(), '  粗剪  ');
    await press('保存');
    expect(calls('channels.update')).toEqual([{ id: 'c1', patch: { name: '粗剪' } }]);
    expect(useBotLayout.getState().dialog).toBeNull();
  });

  it('名字是空的不能存', async () => {
    await open({ kind: 'rename', channelId: 'c1' });
    await typeInto(field(), '  ');
    expect(button('保存')?.disabled || button('保存')?.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('归档确认写明没解决的任务、定时任务与周期任务怎么办，确认后交 channels.archive', async () => {
    handlers['channels.archive'] = () => ({ channel: {} });
    const recurring = (id: string, channelId: string, status = 'active') => ({ id, target: 'work-item', status, workItem: { channelId } });
    useTasks.setState({
      schedules: [recurring('s1', 'c1'), recurring('s2', 'c1'), recurring('s3', 'c1', 'paused'), recurring('s4', 'c2')] as never,
    });
    try {
      await open({ kind: 'archive', channelId: 'c1' });
      const text = document.body.textContent ?? '';
      expect(text).toContain('2 个没做完的任务照样留着，正在做的会停下，恢复后可以继续');
      expect(text).toContain('1 个定时任务在归档期间不会开始，恢复后照常开始');
      // 只数这个频道里还在跑的：已经暂停的与别的频道的不算。
      expect(text).toContain('2 个周期任务会暂停，恢复后要你手动继续');
      await press('归档');
      expect(calls('channels.archive')).toEqual([{ id: 'c1' }]);
    } finally {
      useTasks.setState({ schedules: [] });
    }
  });

  it('没有周期任务时，归档确认不提周期任务', async () => {
    await open({ kind: 'archive', channelId: 'c1' });
    expect(document.body.textContent).not.toContain('周期任务');
  });

  it('删除确认里可以改为归档', async () => {
    handlers['channels.delete'] = () => {
      throw new RpcError('conflict', 'counts changed', { threads: 4, schedules: 1 });
    };
    handlers['channels.archive'] = () => ({ channel: {} });
    await open({ kind: 'delete', channelId: 'c1' });
    // 开着时只问数（不会真的删），框里写的是 Runtime 给的实时数。
    expect(calls('channels.delete')).toEqual([{ id: 'c1', confirm: { threads: Number.MAX_SAFE_INTEGER, schedules: Number.MAX_SAFE_INTEGER } }]);
    expect(document.body.textContent).toContain('4 个任务');
    await press('改为归档');
    expect(calls('channels.archive')).toEqual([{ id: 'c1' }]);
    expect(calls('channels.delete')).toHaveLength(1);
  });

  it('新建：名字必填，说明与两份智能体一起交，建好打开它', async () => {
    handlers['channels.create'] = () => ({ channel: { id: 'c9', name: '访谈' } });
    await open({ kind: 'new' });
    await press('建立');
    expect(calls('channels.create')).toEqual([]);
    await typeInto(field(), '访谈');
    await typeInto(document.querySelector('textarea')!, '只做访谈剪辑');
    await press('建立');
    expect(calls('channels.create')).toEqual([expect.objectContaining({ name: '访谈', purpose: '只做访谈剪辑' })]);
    expect(useShell.getState().route).toMatchObject({ tab: 'bot', channelId: 'c9' });
  });

  it('设置里改说明：只交改过的字段', async () => {
    handlers['channels.update'] = () => ({ channel: {} });
    await open({ kind: 'settings', channelId: 'c1' });
    await typeInto(document.querySelector('textarea')!, '只做播客剪辑');
    await press('保存');
    expect(calls('channels.update')).toEqual([{ id: 'c1', patch: { purpose: '只做播客剪辑' } }]);
  });

  it('设置的「权限与预算」里「导出对话与任务…」：选文件夹后交 channels.export', async () => {
    const pickDirectory = vi.fn(async () => '/Users/me/Exports');
    Object.assign(runtime, { host: { platform: 'darwin', pickDirectory, revealPath: vi.fn(async () => {}) } });
    handlers['channels.export'] = () => ({ path: '/Users/me/Exports/剪辑-c1' });
    try {
      await open({ kind: 'settings', channelId: 'c1', section: 'access' });
      await press('导出对话与任务…');
    } finally {
      Object.assign(runtime, { host });
    }
    expect(pickDirectory).toHaveBeenCalledTimes(1);
    expect(calls('channels.export')).toEqual([{ id: 'c1', dir: '/Users/me/Exports' }]);
  });
});

describe('新建任务（需求 §4.4）', () => {
  const selectedTab = () => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

  it('面板头下面直接输入：默认「我来做」、不马上开始；添加后切到新任务所在的页签，输入行留着', async () => {
    useWorkItems.setState({ byChannel: { c1: { items: [], resolvedTail: 20, reports: [] } } });
    handlers['workItems.create'] = (p) => ({ item: { ...resolvedItem(9), id: 'wi_new', title: p.title, owner: p.owner, status: 'upNext', resolution: null } });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      // 空的 bot 停在「进行中」，写的是任务从哪儿来。
      expect(selectedTab()).toBe('进行中');
      expect(container.textContent).toContain('你在对话里提到的活会出现在这里。');
      expect(container.querySelector('form')).toBeNull();
      await press('新任务');
      expect(button('谁来做：我来做')).toBeDefined();
      await typeInto(container.querySelector<HTMLInputElement>('form input')!, '录第 12 期口播');
      await press('添加');
      expect(calls('workItems.create')).toEqual([expect.objectContaining({ channelId: 'c1', title: '录第 12 期口播', owner: 'user', start: false })]);
      expect(selectedTab()).toBe('接下来');
      expect(container.querySelector<HTMLInputElement>('form input')?.value).toBe('');
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('上次退出时被打断的有两件以上才给「全部继续」，点了一件件接着做（Bots 设计 §12）', async () => {
    const at = '2026-12-27T09:00:00Z';
    const stopped = (id: string, code?: string) =>
      ({ ...resolvedItem(1), id, title: id, status: 'active', resolution: null, active: { state: 'blocked', since: at, reason: null, ...(code ? { code } : {}) }, updatedAt: at }) as unknown as WorkItem;
    const show = (items: WorkItem[]) => act(async () => useWorkItems.setState({ byChannel: { c1: { items, resolvedTail: 20, reports: [] } } }));
    handlers['workItems.transition'] = () => ({});
    try {
      await show([stopped('w1', 'BOT_INTERRUPTED'), stopped('w2')]);
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      expect(container.textContent).not.toContain('全部继续');
      await show([stopped('w1', 'BOT_INTERRUPTED'), stopped('w2'), stopped('w3', 'BOT_INTERRUPTED')]);
      expect(container.textContent).toContain('上次退出时有 2 件被打断');
      await press('全部继续');
      expect(calls('workItems.transition')).toEqual(['w1', 'w3'].map((id) => expect.objectContaining({ id, event: { type: 'unblocked', cause: 'user' } })));
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('没选过页签时停在第一个有任务的页签，页签上带条数；进行中按子状态分组', async () => {
    const at = '2026-10-30T09:00:00Z';
    const active = (id: string, state: string) =>
      ({ ...resolvedItem(1), id, title: id, status: 'active', resolution: null, active: { state, since: at }, updatedAt: at }) as unknown as WorkItem;
    useWorkItems.setState({ byChannel: { c1: { items: [active('审片', 'needsReview'), active('剪辑', 'working'), resolvedItem(2)], resolvedTail: 20, reports: [] } } });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      expect([...document.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual(['进行中 2', '接下来', '定时', '已解决']);
      expect(selectedTab()).toBe('进行中 2');
      expect([...container.querySelectorAll('section h3')].map((h) => h.textContent)).toEqual(['待你审阅1', '工作中1']);
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });
});

const AWAY: AwaySummary = {
  since: '2026-10-31T08:00:00Z',
  done: [{ id: 'wi_done', title: '第 11 期字幕', headline: '中英字幕都加好了' }],
  needsYou: [{ id: 'wi_review', title: '竖版短视频', headline: null }],
  stopped: [],
  firstUnreadItemId: 'msg2',
};

function AwayProbe() {
  const away = useAwayAndSeen({ id: 'c1', conversationId: 'conv_c1' });
  return createElement('span', { 'data-testid': 'away' }, away.summary ? `${away.summary.done.length}/${away.firstUnread}` : 'none');
}

describe('你不在时（BOT-BH-08、需求 §11.4）', () => {
  it('人一直停在频道里：切走窗口时记下看到的位置，回到窗口时重取摘要', async () => {
    let summary: AwaySummary = { ...AWAY, done: [], needsYou: [], firstUnreadItemId: null };
    handlers['bot.awaySummary'] = () => summary;
    handlers['channels.markSeen'] = () => ({ channel: {} });
    await render(createElement(AwayProbe));
    expect(calls('bot.awaySummary')).toHaveLength(1);
    expect(document.querySelector('[data-testid="away"]')?.textContent).toBe('none');
    await act(async () => window.dispatchEvent(new Event('blur')));
    expect(calls('channels.markSeen')).toHaveLength(1);
    summary = AWAY;
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(calls('bot.awaySummary')).toHaveLength(2);
    expect(document.querySelector('[data-testid="away"]')?.textContent).toBe('1/msg2');
  });

  it('每件一行结论，点了打开那条任务', async () => {
    const opened: string[] = [];
    await render(createElement(AwayBanner, { summary: AWAY, onOpen: (row: { id: string }) => opened.push(row.id) }));
    const text = container.textContent ?? '';
    expect(text).toContain('你不在时：1 个已完成 · 1 个等你');
    expect(text).toContain('第 11 期字幕：中英字幕都加好了');
    expect(text).toContain('竖版短视频');
    await act(async () => [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('竖版短视频'))!.click());
    expect(opened).toEqual(['wi_review']);
  });

  it('上次看到之后的第一条前面画「以下是新消息」细线', async () => {
    const items: TimelineItem[] = [
      { kind: 'user-message', id: 'msg1', createdAt: '2026-10-31T07:00:00Z', taskId: null, text: '旧的' },
      { kind: 'user-message', id: 'msg2', createdAt: '2026-10-31T09:00:00Z', taskId: null, text: '新的' },
    ] as TimelineItem[];
    const extras = { unread: { itemId: 'msg2', node: createElement('hr', { 'data-testid': 'unread' }) }, userMessage: null, agentMessage: null };
    await render(createElement(BotThreadExtrasContext.Provider, { value: extras }, createElement(Thread, { items, conversationId: 'conv_c1', running: false })));
    const rule = container.querySelector('[data-testid="unread"]');
    expect(rule).not.toBeNull();
    const html = container.innerHTML;
    expect(html.indexOf('旧的')).toBeLessThan(html.indexOf('data-testid="unread"'));
    expect(html.indexOf('data-testid="unread"')).toBeLessThan(html.indexOf('新的'));
  });

  it('智能体的消息不画头像，正文放进气泡（需求 §11.4）；不在 Bot 里时照旧带头像', async () => {
    const items = [{ kind: 'agent-message', id: 'am1', createdAt: '2026-10-31T09:00:00Z', taskId: null, text: '好的，开始剪。' }] as TimelineItem[];
    const extras = { unread: null, userMessage: null, agentMessage: () => null };
    await render(createElement(BotThreadExtrasContext.Provider, { value: extras }, createElement(Thread, { items, conversationId: 'conv_c1', running: false })));
    const row = container.querySelector('[data-role="agent"]')!;
    expect(row.querySelector('[data-bubble]')?.textContent).toContain('好的，开始剪。');
    expect(row.querySelector(':scope > [aria-hidden]')).toBeNull();
    await render(createElement(Thread, { items, conversationId: 'conv_c1', running: false }));
    const plain = container.querySelector('[data-role="agent"]')!;
    expect(plain.querySelector('[data-bubble]')).toBeNull();
    expect(plain.querySelector(':scope > [aria-hidden]')).not.toBeNull();
  });
});

describe('设置里的 Bot 一节（需求 §11.8）', () => {
  it('有 Make 自动触发与补充提示两个开关，切换时只改这一项', async () => {
    useChannels.setState({ ready: true, settings: DEFAULT_BOT_SETTINGS });
    handlers['bot.settings'] = (p) => ({ settings: { ...DEFAULT_BOT_SETTINGS, ...(p.patch as object) } });
    await render(createElement(BotSettings));
    const toggle = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
    expect(document.querySelector('input[aria-label="Make 自动触发"]')).toBeNull();
    await act(async () => useChannels.setState({ settings: { ...DEFAULT_BOT_SETTINGS, makeAutoTrigger: true } }));
    expect(toggle('Make 自动触发').checked).toBe(true);
    expect(toggle('补充提示').checked).toBe(true);
    await act(async () => toggle('Make 自动触发').click());
    await act(async () => toggle('补充提示').click());
    expect(calls('bot.settings')).toEqual([{ patch: { makeAutoTrigger: false } }, { patch: { supplementHints: false } }]);
    expect(useChannels.getState().settings.supplementHints).toBe(false);
  });

  it('后台运行默认关，图标与开机启动随它一起出现；图标默认关，要在这里打开，Windows 叫通知区域，网页版没有这一项', async () => {
    handlers['bot.settings'] = (p) => ({ settings: { ...DEFAULT_BOT_SETTINGS, ...(p.patch as object) } });
    const toggle = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
    try {
      useChannels.setState({ ready: true, settings: { ...DEFAULT_BOT_SETTINGS, background: true } });
      await render(createElement(BotSettings));
      expect(toggle('在菜单栏显示图标')!.checked).toBe(false);
      await act(async () => toggle('在菜单栏显示图标')!.click());
      expect(calls('bot.settings')).toEqual([{ patch: { trayIcon: true } }]);
      expect(useChannels.getState().settings.trayIcon).toBe(true);

      await act(async () => useChannels.setState({ settings: { ...DEFAULT_BOT_SETTINGS, background: false } }));
      expect(toggle('在菜单栏显示图标')).toBeNull();
      expect(toggle('登录时启动')).toBeNull();
      await act(async () => useChannels.setState({ settings: { ...DEFAULT_BOT_SETTINGS, background: true } }));

      host.platform = 'win32';
      await render(createElement('div', null, createElement(BotSettings)));
      expect(toggle('在菜单栏显示图标')).toBeNull();
      expect(toggle('在通知区域显示图标')).not.toBeNull();
      expect(document.body.textContent).toContain('窗口全部关掉时总会显示');

      host.platform = 'web';
      await render(createElement('section', null, createElement(BotSettings)));
      expect(toggle('在通知区域显示图标')).toBeNull();
      expect(toggle('在菜单栏显示图标')).toBeNull();
    } finally {
      host.platform = 'darwin';
    }
  });
});

describe('线程的提示芯片（BOT-SG-01/02）', () => {
  it('任务详情的输入框上方显示线程最新一条消息下的提示，点了发出完整的句子', async () => {
    handlers['conversations.send'] = () => ({ taskId: 't2' });
    const items = [
      { kind: 'agent-message', id: 'am1', createdAt: '2026-10-31T09:00:00Z', taskId: 't1', text: '要我把第 2 段也剪短吗？', streaming: false },
      {
        kind: 'suggestions',
        id: 'sg1',
        createdAt: '2026-10-31T09:00:01Z',
        taskId: null,
        forItemId: 'am1',
        source: 'system',
        state: 'open',
        usedChipId: null,
        chips: [
          { id: 'ch_yes', label: '是', text: '是', kind: 'confirm', kindTag: null, fillOnly: false, recommended: false, answers: null, target: null, action: null },
          { id: 'ch_no', label: '否', text: '否', kind: 'decline', kindTag: null, fillOnly: false, recommended: false, answers: null, target: null, action: null },
        ],
      },
    ] as TimelineItem[];
    useTimeline.setState({ byConversationId: { conv_thread: { items, offset: 0 } as never } });
    await render(createElement(ThreadChips, { threadId: 'conv_thread' }));
    expect(container.querySelector('[role="group"]')?.textContent).toBe('是否');
    await press('是');
    expect(calls('conversations.send')).toEqual([expect.objectContaining({ conversationId: 'conv_thread', text: '是', via: 'suggestion', suggestionChipId: 'ch_yes' })]);
  });
});

function SuggestionProbe({ item }: { item: WorkItem }) {
  const call = useBotCall();
  return createElement(SuggestionButtons, { item, pending: false, run: async (fn: () => Promise<unknown>) => void (await fn()), call });
}

const SUGGESTED = {
  id: 'wi_s',
  channelId: 'c1',
  title: '给第 12 期加字幕',
  owner: 'agent',
  status: 'suggested',
  suggestion: {
    reason: '还没有字幕',
    owner: 'agent',
    evidence: [
      { kind: 'video', projectId: 'p1', videoId: 'v12' },
      { kind: 'file', path: '/work/notes/brief.txt' },
    ],
    trigger: 'manual',
    kindTag: 'add-captions',
    subjectKey: 'k',
    expiresAt: '2026-11-14T00:00:00Z',
  },
} as unknown as WorkItem;

describe('建议卡（BOT-MK-04）', () => {
  it('归属可切成我来做（这时没有「现在做」），采纳前可改标题，改动随采纳一起交出', async () => {
    handlers['workItems.transition'] = () => ({ item: SUGGESTED });
    await render(createElement(SuggestionProbe, { item: SUGGESTED }));
    expect(button('现在做')).toBeDefined();
    await press('我来做');
    expect(button('现在做')).toBeUndefined();
    await press('改标题');
    const field = container.querySelector<HTMLInputElement>('input')!;
    expect(field.value).toBe('给第 12 期加字幕');
    await typeInto(field, '给第 12 期加中英字幕');
    await press('加入');
    expect(calls('workItems.transition')).toEqual([
      { id: 'wi_s', event: { type: 'accept', start: false, owner: 'user', title: '给第 12 期加中英字幕' } },
    ]);
  });

  it('默认交给智能体；没改标题时不带 title', async () => {
    handlers['workItems.transition'] = () => ({ item: SUGGESTED });
    await render(createElement(SuggestionProbe, { item: SUGGESTED }));
    await press('现在做');
    expect(calls('workItems.transition')).toEqual([{ id: 'wi_s', event: { type: 'accept', start: true, owner: 'agent' } }]);
  });

  it('依据链接：视频在编辑器里打开，文件只写名字', async () => {
    const openVideo = vi.fn();
    const shell = useShell.getState().openVideo;
    useShell.setState({ openVideo });
    useSpace.setState({
      entries: [
        {
          id: 'e12',
          kind: 'video',
          name: '第 12 期',
          fileName: 'ep12.baocut',
          source: { projectId: 'p1', conversationId: null },
          relPath: 'ep12.baocut',
          user: { favorite: false, displayName: null, trashedAt: null },
          ref: { videoId: 'v12' },
        } as unknown as SpaceEntry,
      ],
    });
    try {
      await render(createElement(SuggestionProbe, { item: SUGGESTED }));
      const text = container.textContent ?? '';
      expect(text).toContain('依据');
      expect(text).toContain('文件 · brief.txt');
      await press('视频 · 第 12 期');
      expect(openVideo).toHaveBeenCalledWith({ projectId: 'p1', path: 'ep12.baocut' });
    } finally {
      useShell.setState({ openVideo: shell });
      useSpace.setState({ entries: [] });
    }
  });
});

describe('新 bot 的草稿卡（docs/design/bots §5.3、§11.4）', () => {
  const item = {
    kind: 'proposal',
    id: 'pr1',
    createdAt: '2026-10-31T09:00:00Z',
    taskId: null,
    proposal: { type: 'channel', name: '剪辑', purpose: '剪第 12 期', icon: null, color: null, templateId: null },
    agents: null,
    status: 'pending',
    resultId: null,
  } as unknown as Extract<TimelineItem, { kind: 'proposal' }>;
  afterEach(() => useBotLayout.setState({ dialog: null }));

  it('说明写全文；点「建立」回这张卡并打开新 bot', async () => {
    handlers['bot.proposals.respond'] = () => ({ resultId: 'c2' });
    await render(createElement(ProposalCard, { item, conversationId: 'conv_main', channelId: null }));
    expect(container.textContent).toContain('剪第 12 期');
    await press('建立');
    expect(calls('bot.proposals.respond')).toEqual([{ conversationId: 'conv_main', itemId: 'pr1', accept: true }]);
    expect(useShell.getState().route).toMatchObject({ tab: 'bot', channelId: 'c2' });
  });

  it('「先改再建」开新建对话框：名字与说明填好，存的时候随 edits 交给这张卡', async () => {
    handlers['bot.proposals.respond'] = () => ({ resultId: 'c2' });
    await render(createElement('div', null, createElement(ProposalCard, { item, conversationId: 'conv_main', channelId: null }), createElement(BotDialogs)));
    await press('先改再建');
    const name = document.querySelector<HTMLInputElement>('[role="dialog"] input')!;
    expect(name.value).toBe('剪辑');
    await typeInto(name, '第 12 期剪辑');
    const create = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find((b) => b.textContent?.trim() === '建立')!;
    await act(async () => create.click());
    expect(calls('bot.proposals.respond')).toEqual([{ conversationId: 'conv_main', itemId: 'pr1', accept: true, edits: expect.objectContaining({ name: '第 12 期剪辑' }) }]);
  });
});

const RUNNING = {
  id: 'wi_run',
  channelId: 'c1',
  title: '第 12 期字幕改成黄色',
  owner: 'agent',
  status: 'active',
  active: { state: 'working' },
  threadId: 'conv_thread',
  outputs: [{ kind: 'video', projectId: 'p1', videoId: 'v12', label: '第 12 期', version: null }],
  resources: [],
  baseVersions: [],
} as unknown as WorkItem;

describe('撤销与删除记录（BOT-EX-19、BOT-EX-20）', () => {
  it('进行中的任务也能删除记录：菜单里有，对话框写明先停线程', async () => {
    expect(menuActions(RUNNING)).toContain('deleteRecord');
    expect(menuActions({ ...RUNNING, status: 'upNext', active: null } as unknown as WorkItem)).toContain('deleteRecord');
    handlers['workItems.deleteRecord'] = () => ({ files: ['notes/a.txt'], keptShared: [], deleted: false });
    await render(createElement(DeleteRecordDialog, { item: RUNNING, onClose: () => {}, onDeleted: () => {} }));
    expect(document.body.textContent).toContain('这个任务还在进行，会先停下来。');
    expect(document.body.textContent).toContain('notes/a.txt');
  });

  it('移到另一个 bot：列出别的没归档的 bot 与没用过的内置 bot，在跑或等回答的任务不给这一项（BOT-TK-09）', () => {
    const channel = (id: string, archived = false) => ({ channel: { id, name: id, kind: 'topic', archived, pinned: false, createdAt: id }, counts: { needsYou: 0, working: 0 }, unread: false });
    const definition = (id: string, enabled: boolean) => ({ id, name: id, enabled, isDefault: false, order: 1 });
    const directory = {
      channels: [channel('c1'), channel('c2'), channel('c3', true)],
      definitions: [definition('clips', true), definition('minutes', false)],
    } as unknown as BotDirectory;
    expect(moveTargets({ channelId: 'c1' }, directory).map((row) => row.key).sort()).toEqual(['bot:c2', 'def:clips']);
    const at = (state: string) => ({ ...RUNNING, status: 'active', active: { ...RUNNING.active, state } }) as unknown as WorkItem;
    expect(menuActions(at('needsReview'))).toContain('move');
    expect(menuActions(at('blocked'))).toContain('move');
    expect(menuActions(at('working'))).not.toContain('move');
    expect(menuActions(at('needsInput'))).not.toContain('move');
  });

  it('offers to add a session to a bot only while nothing runs in it (BOT-TK-10)', () => {
    const session = (activity: string, activeTaskId: string | null = null) => canAddToBot({ activity, activeTaskId } as never);
    expect(session('idle')).toBe(true);
    expect(session('running', 'task_1')).toBe(false);
    expect(session('stopping')).toBe(false);
    expect(session('awaiting-approval')).toBe(false);
  });

  it('整体撤销列出你在每部视频里改了什么，同名操作合计次数', async () => {
    handlers['workItems.revertAll'] = () => ({
      plan: {
        videos: [
          {
            projectId: 'p1',
            videoId: 'v12',
            baseVersion: 3,
            userEdits: [
              { version: 4, at: '2026-10-31T09:00:00Z', changes: [{ label: '改字幕', count: 1 }] },
              { version: 6, at: '2026-10-31T10:00:00Z', changes: [{ label: '改字幕', count: 1 }, { label: '删除片段', count: 1 }] },
            ],
            agentOnlyPossible: false,
            reason: 'video v12 has your own edits since version 3',
          },
        ],
      },
    });
    await render(createElement(RevertDialog, { item: RUNNING, onClose: () => {} }));
    const text = document.body.textContent ?? '';
    expect(text).toContain('第 12 期：之后你改过 2 次');
    expect(text).toContain('改字幕（2 次）');
    expect(text).toContain('删除片段');
  });
});

describe('任务详情可改（BOT-TK-06）', () => {
  const item = { ...RUNNING, priority: 'medium', dueOn: null, eventOn: null } as unknown as WorkItem;

  it('改标题、优先级与截止日，只交改过的字段', async () => {
    handlers['workItems.update'] = (p) => ({ item: { ...item, ...(p.patch as object) } });
    await render(createElement(TaskEditDialog, { item, onClose: () => {} }));
    const fields = [...document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')];
    expect(fields.map((f) => f.value)).toEqual(['第 12 期字幕改成黄色', '', '', '']);
    await typeInto(fields[0]!, '第 12 期字幕改成白色');
    await typeInto(fields[1]!, '2026-11-07');
    await press('保存');
    expect(calls('workItems.update')).toEqual([{ id: 'wi_run', patch: { title: '第 12 期字幕改成白色', dueOn: '2026-11-07' } }]);
  });

  it('只给这一件设访问模式与花费上限；清空就回到跟随 bot（BOT-EX-16）', () => {
    const draft = { title: item.title, priority: 'medium' as const, dueOn: '', eventOn: '', accessMode: null, budget: '' };
    const none = { accessMode: null, driverId: null, model: null, effort: null, budget: null, outputLanguage: null };
    expect(taskPatch(item, draft, 'USD')).toEqual({});
    expect(taskPatch(item, { ...draft, accessMode: 'ask', budget: '2.5' }, 'CNY')).toEqual({ overrides: { ...none, accessMode: 'ask', budget: { amount: '2.5', currency: 'CNY' } } });
    // 已经换过的智能体不被这张表单抹掉。
    const kept = { ...item, overrides: { ...none, driverId: 'other', model: 'o-fast', budget: { amount: '2.5', currency: 'CNY' } } } as unknown as WorkItem;
    expect(taskPatch(kept, { ...draft, budget: '2.5' }, 'CNY')).toEqual({});
    expect(taskPatch(kept, draft, 'CNY')).toEqual({ overrides: { ...none, driverId: 'other', model: 'o-fast' } });
    expect(['', '2', '0.5'].map(validAmount)).toEqual([true, true, true]);
    expect(['0', '-1', '1e3', 'abc', '2,5'].map(validAmount)).toEqual([false, false, false, false, false]);
  });

  it('接下来的任务写明在等哪一件（BOT-EX-14）', async () => {
    const Line = ({ of }: { of: WorkItem }) => createElement('p', null, useNextLine(of));
    const dep = { ...RUNNING, id: 'wi_dep', title: '先做好翻译' } as WorkItem;
    const next = { ...RUNNING, id: 'wi_next', status: 'upNext', active: null, question: null, steps: [], description: '烧录字幕', dependsOn: ['wi_dep'] } as unknown as WorkItem;
    const put = (items: WorkItem[]) => useWorkItems.setState({ byChannel: { c1: { items, resolvedTail: 20, reports: [] } } });
    try {
      put([dep, next]);
      await render(createElement(Line, { of: next }));
      expect(container.textContent).toBe('等「先做好翻译」做完');
      await act(async () => put([{ ...dep, status: 'resolved' } as WorkItem, next]));
      expect(container.textContent).toBe('烧录字幕');
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('定时建的任务能看到多久一次，就地暂停与恢复', async () => {
    const updateSchedule = vi.fn(async (_params: Record<string, unknown>) => {});
    Object.assign(runtime, { updateSchedule });
    const schedule = { id: 's1', name: '整理评论', cadence: { type: 'daily', time: '09:00' }, target: 'work-item', status: 'active', nextAt: null, pauseReason: null, maxRuns: null, runCount: 1 };
    const made = { ...RUNNING, source: { kind: 'schedule', scheduleId: 's1' } } as unknown as WorkItem;
    try {
      useTasks.setState({ schedules: [schedule] as never });
      await render(createElement(TaskSchedule, { item: made }));
      expect(container.textContent).toContain('重复：');
      await press('暂停这个定时');
      expect(updateSchedule).toHaveBeenLastCalledWith({ scheduleId: 's1', paused: true });
      await act(async () => useTasks.setState({ schedules: [{ ...schedule, status: 'paused' }] as never }));
      await press('恢复这个定时');
      expect(updateSchedule).toHaveBeenLastCalledWith({ scheduleId: 's1', paused: false });
    } finally {
      useTasks.setState({ schedules: [] });
    }
  });

  it('日期写错时不能保存', async () => {
    await render(createElement(TaskEditDialog, { item, onClose: () => {} }));
    const fields = [...document.querySelectorAll<HTMLInputElement>('input[type="text"], input:not([type])')];
    await typeInto(fields[2]!, '2026-02-30');
    expect(button('保存')?.disabled || button('保存')?.getAttribute('aria-disabled') === 'true').toBe(true);
  });

  it('截止日旁写明是谁定的', () => {
    expect(dateFact('截止', '2026-11-07', 'user')).toMatch(/· 你定的$/);
    expect(dateFact('截止', '2026-11-07', 'agent')).toMatch(/· 来自你的消息$/);
    expect(dateFact('截止', '2026-11-07', undefined)).not.toContain('·');
  });

  it('资源与产物写出是哪个：没名字的文件用文件名（BOT-TK-06）', () => {
    expect(resourceLabel({ kind: 'file', path: 'drafts/outline.md' })).toBe('文件 · outline.md');
    expect(resourceLabel({ kind: 'file', path: 'C:\\clips\\take 2.mov' })).toBe('文件 · take 2.mov');
    expect(resourceLabel({ kind: 'file', path: 'script.md', label: '旁白稿', version: null })).toBe('文件 · 旁白稿');
    expect(resourceLabel({ kind: 'video', projectId: 'p1', videoId: 'v1' })).toBe('视频');
  });
});

describe('任务的产物与资源卡（BOT-VE-03、需求 §11.6）', () => {
  const user = { favorite: false, displayName: null, trashedAt: null };
  const VIDEO = {
    id: 'e12',
    kind: 'video',
    name: '第 12 期',
    fileName: 'ep12.baocut',
    source: { projectId: 'p1', conversationId: null },
    relPath: 'ep12.baocut',
    user,
    ref: { videoId: 'v12' },
    media: { durationSec: 65 },
    status: null,
    size: 0,
    lastActivityAt: '2026-10-31T09:00:00Z',
  } as unknown as SpaceEntry;
  const EXPORT = {
    id: 'e_mp4',
    kind: 'export',
    name: 'ep12-final.mp4',
    fileName: 'ep12-final.mp4',
    source: { projectId: 'p1', conversationId: null },
    relPath: 'exports/ep12-final.mp4',
    user,
    ref: null,
    status: null,
    size: 12_000_000,
    lastActivityAt: '2026-10-31T09:00:00Z',
  } as unknown as SpaceEntry;
  const dirs = { projects: [{ id: 'p1', path: '/Users/me/Shows' }], conversations: [{ id: 'conv_thread', cwd: '/Users/me/BaoCut/channels/c1' }] };

  it('视频对到 Space 条目：名字、时长与打开的位置；片段写出起止；文件按位置找到条目', () => {
    const entries = [VIDEO, EXPORT];
    expect(refOutput({ kind: 'video', projectId: 'p1', videoId: 'v12' }, entries, dirs, 'conv_thread', '视频')).toMatchObject({
      id: 'v12',
      kind: 'video',
      name: '第 12 期',
      durationSeconds: 65,
      entry: VIDEO,
      video: { projectId: 'p1', path: 'ep12.baocut' },
    });
    const range = refOutput({ kind: 'video-range', projectId: 'p1', videoId: 'v12', startMs: 12_000, endMs: 30_500 }, entries, dirs, 'conv_thread', '视频');
    expect(range?.name).toBe('第 12 期 · 0:12–0:30');
    // Space 里还没有：卡照画，打开置灰。
    expect(refOutput({ kind: 'video', projectId: 'p1', videoId: 'v_new' }, entries, dirs, 'conv_thread', '视频')).toMatchObject({ name: '视频', video: null, entry: null });
    // 导出到项目目录里的成片：绝对路径相对项目，对上 Space 条目。
    expect(refOutput({ kind: 'file', path: '/Users/me/Shows/exports/ep12-final.mp4', label: '成片', version: null }, entries, dirs, 'conv_thread', '视频')).toMatchObject({
      kind: 'export',
      name: '成片',
      entry: EXPORT,
      file: { target: { projectId: 'p1', path: 'exports/ep12-final.mp4' } },
    });
    // 频道文件目录里生成的素材：相对路径落在线程会话的工作目录。
    expect(refOutput({ kind: 'file', path: './covers/cover.png' }, entries, dirs, 'conv_thread', '视频')).toMatchObject({
      kind: 'image',
      name: 'cover.png',
      entry: null,
      file: { target: { conversationId: 'conv_thread', path: 'covers/cover.png' } },
    });
    expect(refOutput({ kind: 'space', entryId: 'e_mp4' }, entries, dirs, 'conv_thread', '视频')).toMatchObject({ entry: EXPORT, file: { target: { entryId: 'e_mp4' } } });
    expect(refOutput({ kind: 'message', conversationId: 'conv_c1', itemId: 'm1' }, entries, dirs, 'conv_thread', '视频')).toBeNull();
  });

  it('文件的位置：频道目录里的绝对路径相对线程会话，盘符路径不分大小写，哪里都不在时交给会话', () => {
    expect(fileRefTarget('/Users/me/BaoCut/channels/c1/notes.md', [], dirs, 'conv_thread')).toEqual({ conversationId: 'conv_thread', path: 'notes.md' });
    expect(fileRefTarget('C:\\Shows\\out\\a.mp4', [], { projects: [{ id: 'p2', path: 'c:\\shows' }], conversations: [] }, null)).toEqual({ projectId: 'p2', path: 'out/a.mp4' });
    expect(fileRefTarget('/tmp/elsewhere.mp4', [], dirs, 'conv_thread')).toEqual({ conversationId: 'conv_thread', path: '/tmp/elsewhere.mp4' });
    expect(fileRefTarget('/tmp/elsewhere.mp4', [], dirs, null)).toBeNull();
  });

  it('详情里画成卡：视频有缩略图、时长与状态，「打开编辑器」在功能区打开；文件卡在单文件标签里打开；画不了的写一行字', async () => {
    const shell = useShell.getState();
    const openVideo = vi.fn();
    const openPane = vi.fn();
    useShell.setState({ openVideo, openPane });
    useSpace.setState({ entries: [VIDEO, EXPORT], ready: true, scanning: false, issues: [] });
    useDirectory.setState({ projects: [{ id: 'p1', name: 'Shows', path: '/Users/me/Shows' }] as never, conversations: [] });
    const transcribing = {
      jobId: 'job_t',
      kind: 'transcribe',
      state: 'running',
      videoId: 'v12',
      progress: null,
      submitter: { kind: 'user', id: null, taskId: null },
      createdAt: '2026-10-31T09:00:00Z',
      updatedAt: '2026-10-31T09:00:00Z',
    } as unknown as JobRecord;
    useJobs.setState({ jobs: [transcribing] });
    Object.assign(runtime, {
      spaceThumbnails: { retain: () => () => {}, subscribe: () => () => {}, version: () => 0, peek: () => ({ kind: 'image', url: 'blob:poster', width: 640, height: 360 }) },
      videos: { media: { subscribe: () => () => {}, version: () => 0, thumbnail: () => null } },
    });
    const item = {
      ...RUNNING,
      outputs: [
        { kind: 'video', projectId: 'p1', videoId: 'v12', label: '第 12 期 · 黄色字幕', version: null },
        { kind: 'file', path: '/Users/me/Shows/exports/ep12-final.mp4', label: '成片 MP4', version: null },
      ],
      resources: [
        { kind: 'video-range', projectId: 'p1', videoId: 'v12', startMs: 12_000, endMs: 30_000 },
        { kind: 'message', conversationId: 'conv_c1', itemId: 'm1' },
      ],
    } as unknown as WorkItem;
    try {
      await render(createElement(TaskRefs, { refs: item.outputs, item }));
      expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:poster');
      const text = container.textContent ?? '';
      expect(text).toContain('第 12 期 · 黄色字幕');
      expect(text).toContain('1:05');
      expect(text).toContain('转录中');
      await press('打开编辑器');
      expect(openVideo).toHaveBeenCalledWith({ projectId: 'p1', path: 'ep12.baocut' });
      const file = [...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('成片 MP4'));
      await act(async () => file!.click());
      expect(openPane).toHaveBeenCalledWith({ kind: 'file', target: { projectId: 'p1', path: 'exports/ep12-final.mp4' } });

      await render(createElement(TaskRefs, { refs: item.resources, item }));
      expect(container.textContent).toContain('第 12 期 · 0:12–0:30');
      expect(container.textContent).toContain('消息');
      await press('打开编辑器');
      expect(useEditor.getState().videoId).toBe('v12');
      expect(useEditor.getState().playhead).toBe(12);
      expect(openVideo).toHaveBeenLastCalledWith({ projectId: 'p1', path: 'ep12.baocut' });
    } finally {
      useShell.setState({ openVideo: shell.openVideo, openPane: shell.openPane });
      useSpace.setState({ entries: [], ready: false, scanning: true, issues: [] });
      useDirectory.setState({ projects: [], conversations: [] });
      useJobs.setState({ jobs: [] });
    }
  });

  it('主会话的报告行下面直接放视频卡，只跟着最后一份提到它的报告；「打开编辑器」在右栏开产物页签', async () => {
    const shell = useShell.getState();
    const go = vi.fn();
    const openVideo = vi.fn();
    useShell.setState({ go, openVideo });
    useSpace.setState({ entries: [VIDEO], ready: true, scanning: false, issues: [] });
    Object.assign(runtime, {
      spaceThumbnails: { retain: () => () => {}, subscribe: () => () => {}, version: () => 0, peek: () => ({ kind: 'image', url: 'blob:poster', width: 640, height: 360 }) },
      videos: { media: { subscribe: () => () => {}, version: () => 0, thumbnail: () => null } },
    });
    const report = (id: string, createdAt: string) => ({ id, workItemId: 'wi_run', outputs: RUNNING.outputs, appliedRules: id === 'rp2' ? ['片头不超过 5 秒'] : [], createdAt, delivery: 'delivered' }) as unknown as ThreadReport;
    const row = (reportId: string) => ({ id: `it_${reportId}`, type: 'relay', direction: 'report', workItemId: 'wi_run', reportId, from: 'thread', text: '做好了', cited: [] }) as never;
    try {
      useWorkItems.setState({ byChannel: { c1: { items: [RUNNING], resolvedTail: 20, reports: [report('rp1', '2026-10-31T09:00:00Z')] } } });
      await render(createElement(RelayRow, { item: row('rp1'), channelId: 'c1' }));
      expect(container.querySelector('img')?.getAttribute('src')).toBe('blob:poster');
      await press('打开编辑器');
      expect(go).toHaveBeenCalledWith({ tab: 'bot', channelId: 'c1', workItemId: 'wi_run', view: 'channel', output: 'video:v12' });
      expect(openVideo).not.toHaveBeenCalled();

      useWorkItems.setState({
        byChannel: { c1: { items: [RUNNING], resolvedTail: 20, reports: [report('rp1', '2026-10-31T09:00:00Z'), report('rp2', '2026-10-31T10:00:00Z')] } },
      });
      await render(createElement(RelayRow, { item: row('rp1'), channelId: 'c1' }));
      expect(button('打开编辑器')).toBeUndefined();
      expect(container.textContent).not.toContain('按你说的');
      await render(createElement(RelayRow, { item: row('rp2'), channelId: 'c1' }));
      expect(button('打开编辑器')).toBeDefined();
      // 照着哪条记忆规则做的（BOT-EX-11）：点开是记忆。
      await press('按你说的：片头不超过 5 秒');
      expect(go).toHaveBeenLastCalledWith({ tab: 'bot', channelId: 'c1', workItemId: null, view: 'memory' });
    } finally {
      useShell.setState({ go: shell.go, openVideo: shell.openVideo });
      useSpace.setState({ entries: [], ready: false, scanning: true, issues: [] });
      useWorkItems.setState({ byChannel: {} });
    }
  });
});

function resolvedItem(n: number): WorkItem {
  // 已解决的只列最近 30 天，时间跟着当前日期走，不写死日期。
  const at = new Date(Date.now() - n * 86_400_000).toISOString();
  return {
    id: `wi_r${n}`,
    channelId: 'c1',
    title: `第 ${n} 期`,
    owner: 'agent',
    status: 'resolved',
    priority: 'medium',
    resolution: { kind: 'done', by: 'user', at, evidence: null, confirmedBy: null, mergedInto: null },
    updatedAt: at,
    dueOn: null,
    question: null,
    steps: [],
    active: null,
  } as unknown as WorkItem;
}

describe('任务面板的已完成段（I19）', () => {
  it('快照里已解决的到了上限：给「显示更早的」，取回 Runtime 的全部已解决任务补进来', async () => {
    useWorkItems.setState({ byChannel: { c1: { items: [resolvedItem(1), resolvedItem(2)], resolvedTail: 2, reports: [] } } });
    handlers['workItems.list'] = () => ({ items: [resolvedItem(1), resolvedItem(2), resolvedItem(3)] });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      expect(container.textContent).not.toContain('第 3 期');
      await press('显示更早的');
      expect(calls('workItems.list')).toEqual([{ channelId: 'c1', status: 'resolved' }]);
      expect(container.textContent).toContain('第 3 期');
      expect(button('显示更早的')).toBeUndefined();
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('按频道保存的状态（回复目标等）换了频道就回到初始值，换回来也不带旧值', async () => {
    let setReply: (next: string | null) => void = () => {};
    function Probe({ channelId }: { channelId: string }) {
      const [replyTo, set] = useScopedState<string | null>(channelId, null);
      setReply = set;
      return createElement('span', null, replyTo ?? '无');
    }
    await render(createElement(Probe, { channelId: 'A' }));
    await act(async () => setReply('card1'));
    expect(container.textContent).toBe('card1');
    await render(createElement(Probe, { channelId: 'B' }));
    expect(container.textContent).toBe('无');
    await render(createElement(Probe, { channelId: 'A' }));
    expect(container.textContent).toBe('无');
  });

  it('切到别的频道：「显示更早的」照常出现，不沿用上一个频道已经点开的状态', async () => {
    useWorkItems.setState({
      byChannel: {
        c1: { items: [resolvedItem(1), resolvedItem(2)], resolvedTail: 2, reports: [] },
        c2: { items: [resolvedItem(4), resolvedItem(5)], resolvedTail: 2, reports: [] },
      },
    });
    handlers['workItems.list'] = () => ({ items: [resolvedItem(1), resolvedItem(2), resolvedItem(3)] });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      await press('显示更早的');
      expect(button('显示更早的')).toBeUndefined();
      await render(createElement(TaskPanel, { channelId: 'c2', selectedId: null }));
      expect(button('显示更早的')).toBeDefined();
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('没到上限时不给，也不去取', async () => {
    useWorkItems.setState({ byChannel: { c1: { items: [resolvedItem(1)], resolvedTail: 2, reports: [] } } });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      expect(button('显示更早的')).toBeUndefined();
      expect(calls('workItems.list')).toEqual([]);
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });
});

describe('频道花费（I16、BOT-NF-04）', () => {
  it('频道头部写今天与本月的花费；这个月没花钱时不写', async () => {
    const summary = (month: string) => ({
      channel: { id: 'c1' },
      spend: { today: { amount: '0.42', currency: 'USD' }, month: { amount: month, currency: 'USD' } },
    });
    useChannels.setState({ channels: [summary('3.10')] as never });
    await render(createElement(ChannelSpend, { channelId: 'c1' }));
    expect(container.textContent).toBe('今天花了 $0.42 · 本月 $3.10');
    useChannels.setState({ channels: [summary('0')] as never });
    await render(createElement(ChannelSpend, { channelId: 'c1' }));
    expect(container.textContent).toBe('');
    useChannels.setState({ channels: [] });
  });
});

describe('任务的花费（BOT-NF-04）', () => {
  it('任务卡写这项任务累计花了多少；没花过的不写', async () => {
    useChannels.setState({
      channels: [{ channel: { id: 'c1' }, spend: { today: null, month: { amount: '1.25', currency: 'USD' }, tasks: { wi_r1: { amount: '1.25', currency: 'USD' } } } }] as never,
    });
    useWorkItems.setState({ byChannel: { c1: { items: [resolvedItem(1), resolvedItem(2)], resolvedTail: 20, reports: [] } } });
    try {
      await render(createElement(TaskPanel, { channelId: 'c1', selectedId: null }));
      const rows = [...container.querySelectorAll('li')];
      expect(rows.find((r) => r.textContent?.includes('第 1 期'))?.textContent).toContain('已花 $1.25');
      expect(rows.find((r) => r.textContent?.includes('第 2 期'))?.textContent).not.toContain('已花');
    } finally {
      useWorkItems.setState({ byChannel: {} });
      useChannels.setState({ channels: [] });
    }
  });
});

describe('周期任务建到频道里（Bot 技术方案 §14.1）', () => {
  it('从频道头部打开：目标默认这个频道，建立时交频道对话与任务模板', async () => {
    useChannels.setState({ channels: [{ channel: { id: 'c1', name: '剪辑', conversationId: 'conv_c1', archived: false } }] as never });
    const createSchedule = vi.fn(async (params: { name?: string }) => ({ schedule: { id: 's1', name: params.name || '每周一整理评论', cadence: { type: 'daily', time: '09:00' } } }));
    Object.assign(runtime, { createSchedule });
    try {
      await render(createElement(DialogContainer, { onDismiss: () => {}, children: createElement(ScheduleDialog, { channelId: 'c1', onClose: () => {} }) }));
      // 从 bot 打开没有别的去处可选：只问在哪个 bot 里建，不列停用的「原来那条会话」。
      expect(document.querySelector('input[type="radio"][value="work-item"]')).toBeNull();
      expect(document.querySelector('[role=dialog]')?.textContent ?? document.body.textContent).toContain('每次在一个 bot 里建一个任务');
      const prompt = document.querySelector<HTMLTextAreaElement>('textarea')!;
      await typeInto(prompt, '每周一整理评论\n挑出要回复的');
      await press('建立');
      expect(createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({
          conversationId: 'conv_c1',
          target: 'work-item',
          workItem: { channelId: 'c1', template: { title: '每周一整理评论', description: '', owner: 'agent', prompt: '每周一整理评论\n挑出要回复的', resources: [] } },
        }),
      );
    } finally {
      useChannels.setState({ channels: [] });
    }
  });

  it('编辑频道任务的周期任务：目标固定，不交 target', async () => {
    useChannels.setState({ channels: [{ channel: { id: 'c1', name: '剪辑', conversationId: 'conv_c1', archived: false } }] as never });
    const updateSchedule = vi.fn(async (_params: Record<string, unknown>) => {});
    Object.assign(runtime, { updateSchedule });
    const schedule = {
      id: 's1',
      name: '整理评论',
      prompt: '每周一整理评论',
      cadence: { type: 'daily', time: '09:00' },
      conversationId: 'conv_c1',
      target: 'work-item',
      projectId: null,
      agent: { driverId: 'claude', model: null, effort: null, accessMode: null },
      maxRuns: null,
      workItem: { channelId: 'c1', template: { title: '整理评论', description: '', owner: 'agent', prompt: '每周一整理评论', resources: [] } },
    };
    try {
      await render(createElement(DialogContainer, { onDismiss: () => {}, children: createElement(ScheduleDialog, { schedule: schedule as never, onClose: () => {} }) }));
      expect(document.querySelector('input[type="radio"]')).toBeNull();
      expect(document.body.textContent).toContain('每次在「剪辑」里建一个任务');
      await press('保存');
      expect(updateSchedule).toHaveBeenCalledTimes(1);
      expect(updateSchedule.mock.calls[0]![0]).not.toHaveProperty('target');
    } finally {
      useChannels.setState({ channels: [] });
    }
  });

  it('从 Make 模板打开：名字、指令与频率填好，目标是这个频道，确认才建（BOT-MK-05）', async () => {
    useChannels.setState({ channels: [{ channel: { id: 'c1', name: '剪辑', conversationId: 'conv_c1', archived: false } }] as never });
    const createSchedule = vi.fn(async (params: { name?: string }) => ({ schedule: { id: 's1', name: params.name, cadence: { type: 'daily', time: '08:00' } } }));
    Object.assign(runtime, { createSchedule });
    const initial = { name: '每日素材整理', prompt: '整理关注的文件夹里新进的文件，按视频归好。', cadence: { type: 'daily' as const, time: '08:00' } };
    try {
      await render(createElement(DialogContainer, { onDismiss: () => {}, children: createElement(ScheduleDialog, { channelId: 'c1', initial, onClose: () => {} }) }));
      expect(document.querySelector('input[type="radio"][value="work-item"]')).toBeNull();
      expect(document.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe(initial.prompt);
      expect(createSchedule).not.toHaveBeenCalled();
      await press('建立');
      expect(createSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ name: '每日素材整理', cadence: initial.cadence, conversationId: 'conv_c1', target: 'work-item' }),
      );
    } finally {
      useChannels.setState({ channels: [] });
    }
  });
});

describe('Make 面板（BOT-MK-01、04、05，需求 §11.11）', () => {
  const suggestion = (id: string, title: string, owner: 'agent' | 'user', updatedAt: string, kindTag: string) =>
    ({
      ...resolvedItem(1),
      id,
      title,
      owner,
      status: 'suggested',
      resolution: null,
      outputs: [],
      updatedAt,
      suggestion: { reason: '还没有字幕', owner, evidence: [], trigger: 'manual', kindTag, subjectKey: id, expiresAt: '2026-11-14T00:00:00Z' },
    }) as unknown as WorkItem;
  const items = [
    suggestion('wi_a', '切三条竖版', 'agent', '2026-10-31T03:00:00Z', 'derive-shorts'),
    suggestion('wi_b', '补字幕', 'agent', '2026-10-31T02:00:00Z', 'add-captions'),
    suggestion('wi_c', '自己录口播', 'user', '2026-10-31T01:00:00Z', 'tidy'),
  ];
  const rowOf = (title: string) => [...container.querySelectorAll('li')].find((li) => li.textContent?.includes(title))!;

  beforeEach(() => {
    useChannels.setState({ ready: true, channels: [{ channel: { id: 'c1', name: '剪辑', conversationId: 'conv_c1', archived: false } }] as never });
    useWorkItems.setState({ byChannel: { c1: { items, resolvedTail: 20, reports: [] } } });
    handlers['workItems.transition'] = (p) => ({ item: items.find((i) => i.id === p.id) });
  });
  afterEach(() => {
    useWorkItems.setState({ byChannel: {} });
    useChannels.setState({ channels: [] });
  });

  const panel = () => createElement(MakePanel, { channelId: 'c1', scope: 'channel', onScope: () => {} });

  it('第一条是带预览的大卡，右上角 ✕ 忽略；还没有产物时写明会出现什么', async () => {
    await render(panel());
    const hero = container.querySelector('section[aria-label="建议：切三条竖版"]')!;
    expect(hero.textContent).toContain('竖版短视频');
    expect([...hero.querySelectorAll('button')].some((b) => b.textContent?.trim() === '忽略')).toBe(false);
    await press('忽略「切三条竖版」');
    expect(calls('workItems.transition')).toEqual([{ id: 'wi_a', event: { type: 'dismiss' } }]);
    expect(container.textContent).toContain('任务做出来的视频、字幕和文档会出现在这里。');
  });

  it('其余一行一条：「现在做」按建议的归属开工，我来做的建议行尾不给「现在做」，点标题展开完整处理', async () => {
    await render(panel());
    expect(rowOf('自己录口播').textContent).not.toContain('现在做');
    const doNow = [...rowOf('补字幕').querySelectorAll('button')].find((b) => b.textContent?.trim() === '现在做')!;
    await act(async () => doNow.click());
    expect(calls('workItems.transition')).toEqual([{ id: 'wi_b', event: { type: 'accept', start: true, owner: 'agent' } }]);
    const title = rowOf('自己录口播').querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    await act(async () => title.click());
    expect(title.getAttribute('aria-expanded')).toBe('true');
    expect(rowOf('自己录口播').querySelector('[aria-label="改标题"]')).not.toBeNull();
  });

  it('「给点建议」交给这个频道；没有新建议时说一声', async () => {
    handlers['bot.make.run'] = () => ({ runId: 'r1', shown: 0 });
    const toast = vi.spyOn(ToastQueue, 'neutral').mockImplementation(() => () => {});
    try {
      await render(panel());
      await press('给点建议');
      await act(async () => {});
      expect(calls('bot.make.run')).toEqual([{ channelId: 'c1' }]);
      expect(toast).toHaveBeenCalledWith('现在没有新的建议', expect.anything());
    } finally {
      toast.mockRestore();
    }
  });

  it('模板「＋」打开周期任务对话框，填好名字与指令', async () => {
    await render(panel());
    await press('建立「每日素材整理」');
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe('整理关注的文件夹里新进的文件，按视频归好。');
  });
});

describe('产物页签（需求 §11.6 的修订稿）', () => {
  const SRT = { kind: 'file', path: '/Users/me/Shows/exports/ep12.srt', label: '第 12 期字幕', version: null } as const;
  const SLIDES = { kind: 'slides', id: 'deck1', label: '提纲', version: null } as const;
  const done = { ...resolvedItem(1), id: 'wi_out', title: '做字幕', outputs: [SRT, SLIDES] } as unknown as WorkItem;

  beforeEach(() => {
    useChannels.setState({ ready: true, channels: [{ channel: { id: 'c1', name: '剪辑', conversationId: 'conv_c1', archived: false } }] as never });
    useWorkItems.setState({ byChannel: { c1: { items: [done], resolvedTail: 20, reports: [] } } });
    useDirectory.setState({ projects: [{ id: 'p1', name: 'Shows', path: '/Users/me/Shows' }] as never, conversations: [] });
    handlers['workItems.get'] = () => ({ item: done, transitions: [] });
  });
  afterEach(() => {
    useWorkItems.setState({ byChannel: {} });
    useChannels.setState({ channels: [] });
    useDirectory.setState({ projects: [], conversations: [] });
  });

  it('产物按引用取键：同一个文件的新版本还是同一个页签', () => {
    expect(outputKey(SRT)).toBe('file:/Users/me/Shows/exports/ep12.srt');
    const v2 = { ...SRT, version: '2' };
    expect(outputKey(v2)).toBe(outputKey(SRT));
  });

  it('任务详情的产物行：种类图标、名字，读屏名称带种类，按下交出去', async () => {
    const onOpen = vi.fn();
    await render(createElement(BotOutputLink, { output: SRT, onOpen }));
    await press('打开「第 12 期字幕」，字幕');
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it('Make 面板的产物卡在频道里推开那个产物的页签', async () => {
    const go = vi.fn();
    const shell = useShell.getState();
    useShell.setState({ go });
    try {
      await render(createElement(MakePanel, { channelId: 'c1', scope: 'channel', onScope: () => {} }));
      const card = [...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('第 12 期字幕'))!;
      await act(async () => card.click());
      expect(go).toHaveBeenCalledWith({ tab: 'bot', channelId: 'c1', workItemId: 'wi_out', view: 'channel', output: outputKey(SRT) });
    } finally {
      useShell.setState({ go: shell.go });
    }
  });

  it('字幕产物一句一行；头部的任务名切回任务', async () => {
    const fetch = vi.fn(async () => new Response('1\n00:00:01,000 --> 00:00:02,500\n大家好\n\n2\n00:01:05,000 --> 00:01:07,000\n今天讲剪辑\n'));
    vi.stubGlobal('fetch', fetch);
    const resolveMedia = vi.fn(async () => ({ url: 'blob:srt', size: 80 }));
    Object.assign(runtime, { resolveMedia });
    const onOpenTask = vi.fn();
    const tab = { key: `out:wi_out:${outputKey(SRT)}`, kind: 'output', workItemId: 'wi_out', output: outputKey(SRT) } as const;
    await render(createElement(BotOutputView, { tab, onOpenTask }));
    await act(async () => {});
    expect(resolveMedia).toHaveBeenCalledWith({ projectId: 'p1', path: 'exports/ep12.srt' });
    const cues = [...container.querySelectorAll('ol[aria-label="字幕"] li')].map((li) => li.textContent);
    expect(cues).toEqual(['0:01大家好', '1:05今天讲剪辑']);
    await press('打开任务「做字幕」');
    expect(onOpenTask).toHaveBeenCalledTimes(1);
  });

  it('任务里已经没有这个产物：如实说，给「打开任务」', async () => {
    const onOpenTask = vi.fn();
    const tab = { key: 'out:wi_out:file:/gone.png', kind: 'output', workItemId: 'wi_out', output: 'file:/gone.png' } as const;
    await render(createElement(BotOutputView, { tab, onOpenTask }));
    await act(async () => {});
    expect(container.textContent).toContain('这个产物已经不在了。');
    await press('打开任务');
    expect(onOpenTask).toHaveBeenCalledTimes(1);
  });

  // 2026-11-01：任务没把线程里的文件列成产物，线程里的卡开出的页签按 Space 条目找，头部写条目名与它的种类。
  it('线程里不是任务产物的文件：页签按 Space 条目找，写条目名与种类', async () => {
    const zh = {
      id: 'e_srt',
      kind: 'subtitle',
      name: 'ep12.zh.srt',
      fileName: 'ep12.zh.srt',
      source: { projectId: null, conversationId: 'conv_thread' },
      relPath: 'ep12.zh.srt',
      user: { trashedAt: null },
      ref: null,
      status: null,
      size: 60,
      lastActivityAt: '2026-11-01T09:00:00Z',
    } as unknown as SpaceEntry;
    useSpace.setState({ entries: [zh], ready: true, scanning: false, issues: [] });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('1\n00:00:01,000 --> 00:00:02,500\n大家好\n')));
    const resolveMedia = vi.fn(async () => ({ url: 'blob:srt', size: 60 }));
    Object.assign(runtime, { resolveMedia });
    try {
      const tab = { key: 'out:wi_out:space:e_srt', kind: 'output', workItemId: 'wi_out', output: 'space:e_srt' } as const;
      await render(createElement(BotOutputView, { tab, onOpenTask: () => {} }));
      await act(async () => {});
      expect(resolveMedia).toHaveBeenCalledWith({ entryId: 'e_srt' });
      expect(container.querySelector('h2')?.textContent).toBe('ep12.zh.srt');
      expect(container.textContent).toContain('字幕 · 做字幕');
      expect([...container.querySelectorAll('ol[aria-label="字幕"] li')].map((li) => li.textContent)).toEqual(['0:01大家好']);
    } finally {
      useSpace.setState({ entries: [] });
    }
  });

  it('任务线程里的产物卡交给右栏开产物页签，不去功能区；不认的照常去功能区', async () => {
    const shell = useShell.getState();
    const openPane = vi.fn();
    useShell.setState({ openPane });
    Object.assign(runtime, {
      spaceThumbnails: { retain: () => () => {}, subscribe: () => () => {}, version: () => 0, peek: () => null },
      videos: { media: { subscribe: () => () => {}, version: () => 0, thumbnail: () => null } },
    });
    const cover = {
      id: '/Users/me/Shows/exports/cover.png',
      kind: 'image',
      name: '封面',
      video: null,
      entry: null,
      durationSeconds: null,
      file: { target: { projectId: 'p1', path: 'exports/cover.png' } },
      at: '',
      taskId: null,
    } as const;
    const card = () => [...container.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('封面'))!;
    try {
      const openOutput = vi.fn(() => true);
      const extras = { unread: null, agentMessage: null, openOutput } as never;
      await render(createElement(BotThreadExtrasContext.Provider, { value: extras }, createElement(OutputCard, { output: cover, conversationId: 'conv_thread' })));
      await act(async () => card().click());
      expect(openOutput).toHaveBeenCalledWith(cover);
      expect(openPane).not.toHaveBeenCalled();

      const declined = { unread: null, agentMessage: null, openOutput: () => false } as never;
      await render(createElement(BotThreadExtrasContext.Provider, { value: declined }, createElement(OutputCard, { output: cover, conversationId: 'conv_thread' })));
      await act(async () => card().click());
      expect(openPane).toHaveBeenCalledWith({ kind: 'file', target: { projectId: 'p1', path: 'exports/cover.png' } });
    } finally {
      useShell.setState({ openPane: shell.openPane });
    }
  });

  it('链接指到开不了页签的产物（幻灯片）：当作不在，给「打开任务」', async () => {
    const tab = { key: `out:wi_out:${outputKey(SLIDES)}`, kind: 'output', workItemId: 'wi_out', output: outputKey(SLIDES) } as const;
    await render(createElement(BotOutputView, { tab, onOpenTask: () => {} }));
    await act(async () => {});
    expect(container.textContent).toContain('这个产物已经不在了。');
    expect(button('打开任务')).toBeDefined();
  });
});

describe('改已发的消息与表情回应（BOT-EX-06、BOT-EX-10）', () => {
  const typed = { kind: 'user-message', id: 'msg1', createdAt: '2026-10-31T09:00:00Z', taskId: null, text: '剪 3 条' } as Extract<TimelineItem, { kind: 'user-message' }>;

  it('亲手打的消息可以改：交 conversations.editMessage；改过的标「已编辑」', async () => {
    handlers['conversations.editMessage'] = (p) => ({ item: { ...typed, text: p.text } });
    await render(createElement(UserMessageExtras, { item: typed, conversationId: 'conv_c1' }));
    expect(container.textContent).not.toContain('已编辑');
    await press('编辑消息');
    const field = document.querySelector<HTMLTextAreaElement>('textarea')!;
    expect(field.value).toBe('剪 3 条');
    await typeInto(field, '剪 5 条');
    await press('保存');
    expect(calls('conversations.editMessage')).toEqual([{ conversationId: 'conv_c1', itemId: 'msg1', text: '剪 5 条' }]);

    await render(createElement(UserMessageExtras, { item: { ...typed, text: '剪 5 条', history: [{ text: '剪 3 条', editedAt: '2026-10-31T09:01:00Z' }] }, conversationId: 'conv_c1' }));
    expect(container.textContent).toContain('已编辑');
  });

  it('点提示、点表情发的消息不能改', async () => {
    await render(createElement(UserMessageExtras, { item: { ...typed, via: 'suggestion' }, conversationId: 'conv_c1' }));
    expect(button('编辑消息')).toBeUndefined();
  });

  it('智能体的消息下 ✅ 👍 👎 交 bot.react；点过的高亮且不再重复', async () => {
    handlers['bot.react'] = () => ({ taskId: 't1' });
    const agent = { kind: 'agent-message', id: 'am1', createdAt: '2026-10-31T09:00:00Z', taskId: 't0', text: '要我把第 2 段也剪短吗？', streaming: false } as Extract<TimelineItem, { kind: 'agent-message' }>;
    await render(createElement(Reactions, { item: agent, conversationId: 'conv_c1' }));
    const up = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('赞'))!;
    await act(async () => up.click());
    expect(calls('bot.react')).toEqual([{ conversationId: 'conv_c1', itemId: 'am1', emoji: '\u{1F44D}' }]);

    await render(createElement(Reactions, { item: { ...agent, reactions: ['\u{1F44D}'] }, conversationId: 'conv_c1' }));
    const pressed = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label')?.startsWith('赞'))!;
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    // 回应过了另一个也不能再点：不然协调者先后收到相反的两个回答。
    const down = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') && !b.getAttribute('aria-label')!.startsWith('赞'))!;
    expect(down.disabled || down.getAttribute('aria-disabled') === 'true').toBe(true);
  });
});

describe('回复线程卡（BOT-EX-09）', () => {
  const task = { ...RUNNING, title: '第 12 期字幕', steps: [], finishedSteps: [], question: null } as unknown as WorkItem;

  it('频道里的线程卡有「回复」；输入框上方写明回复哪条，可取消；发出的消息标「回复：任务名」', async () => {
    useWorkItems.setState({ byChannel: { c1: { items: [task], resolvedTail: 20, reports: [] } } });
    useTimeline.setState({ byConversationId: { conv_c1: { items: [{ kind: 'work-item-ref', id: 'card1', createdAt: '2026-10-31T09:00:00Z', taskId: null, workItemId: 'wi_run' }], offset: 0 } as never } });
    try {
      const replies: string[] = [];
      await render(createElement(WorkItemRefCard, { workItemId: 'wi_run', channelId: 'c1', onReply: (id: string) => replies.push(id) }));
      await press('回复');
      expect(replies).toEqual(['wi_run']);

      let cancelled = false;
      await render(createElement(ReplyTarget, { workItemId: 'wi_run', onCancel: () => (cancelled = true) }));
      expect(container.textContent).toContain('回复「第 12 期字幕」');
      await press('不回复这个任务');
      expect(cancelled).toBe(true);

      const sent = { kind: 'user-message', id: 'msg9', createdAt: '2026-10-31T09:05:00Z', taskId: null, text: '加上英文', replyToItemId: 'card1' } as Extract<TimelineItem, { kind: 'user-message' }>;
      await render(createElement(UserMessageExtras, { item: sent, conversationId: 'conv_c1' }));
      expect(container.textContent).toContain('回复「第 12 期字幕」');
    } finally {
      useWorkItems.setState({ byChannel: {} });
      useTimeline.setState({ byConversationId: {} });
    }
  });

  it('一个视频要几种语言：几件任务合成一张进度卡，每种语言一行、各自回复，成果都列出（BOT-VE-09）', async () => {
    const mate = (index: number, language: string, over: Partial<WorkItem>) =>
      ({ ...task, id: `wi_${language}`, title: `发布会 · ${language}`, batch: { id: 'b1', index, language, title: '发布会' }, dependsOn: [], outputs: [], ...over }) as unknown as WorkItem;
    const items = [
      mate(2, 'es', { status: 'upNext', active: null }),
      mate(0, 'en', { active: { state: 'needsReview' } as never, outputs: [1, 2].map((n) => ({ kind: 'video', projectId: 'p', videoId: `v${n}`, label: `成片 ${n}`, version: null })) as never }),
      mate(1, 'ja', {}),
    ];
    useWorkItems.setState({ byChannel: { c1: { items, resolvedTail: 20, reports: [] } } });
    try {
      const replies: string[] = [];
      const cards = ['wi_en', 'wi_ja', 'wi_es'].map((workItemId) =>
        createElement(WorkItemRefCard, { key: workItemId, workItemId, channelId: 'c1', onReply: (id: string) => replies.push(id) }),
      );
      await render(createElement('div', null, ...cards));
      expect(container.textContent!.match(/发布会/g)).toHaveLength(1);
      expect(container.textContent).toContain('3 种语言，做好了 1 种');
      const rows = [...container.querySelectorAll('[data-work-item]')];
      expect(rows.map((r) => r.getAttribute('data-work-item'))).toEqual(['wi_en', 'wi_ja', 'wi_es']);
      expect(rows[0]!.textContent).toContain('成片 1');
      expect(rows[0]!.textContent).toContain('成片 2');
      expect(rows[1]!.textContent).toContain('日语');
      const reply = [...rows[2]!.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '回复')!;
      await act(async () => reply.click());
      expect(replies).toEqual(['wi_es']);
      // 先做的那件还没做出视频时，排着的写在等哪一件。
      useWorkItems.setState({ byChannel: { c1: { items: [items[0]!, mate(0, 'en', {})], resolvedTail: 20, reports: [] } } });
      await render(createElement(WorkItemRefCard, { workItemId: 'wi_en', channelId: 'c1' }));
      expect(container.querySelector('[data-work-item="wi_es"]')!.textContent).toContain('等「发布会 · en」做完');
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('没有回复入口时卡片上不给「回复」', async () => {
    useWorkItems.setState({ byChannel: { c1: { items: [task], resolvedTail: 20, reports: [] } } });
    try {
      await render(createElement(WorkItemRefCard, { workItemId: 'wi_run', channelId: 'c1' }));
      expect(button('回复')).toBeUndefined();
    } finally {
      useWorkItems.setState({ byChannel: {} });
    }
  });

  it('排队的回复：到时候带 replyToItemId 发出，不插进正在跑的回合', async () => {
    const send = vi.fn(async () => 't9');
    const steer = vi.fn(async () => 'steered');
    Object.assign(runtime, { send, steer });
    const queued = { id: 'q1', text: '加上英文', attachments: [], replyToItemId: 'card1', queuedAt: '2026-10-31T09:05:00Z' };
    useShell.getState().setQueue('conv_c1', () => [queued]);
    expect(await sendQueuedMessageNow(runtime, 'conv_c1', 'q1')).toEqual({ status: 'sent' });
    expect(steer).not.toHaveBeenCalled();
    expect(send.mock.calls[0]).toEqual(['conv_c1', '加上英文', undefined, [], undefined, undefined, undefined, { commandId: 'q1', replyToItemId: 'card1' }]);
    useShell.getState().setQueue('conv_c1', () => [queued]);
    await drainQueue(runtime, 'conv_c1');
    expect(send.mock.calls[1]!.at(-1)).toEqual({ commandId: 'q1', replyToItemId: 'card1' });
  });
});

describe('任务卡（docs/design/bots §11.3、§4.5、§10.3）', () => {
  const steps = {
    finishedSteps: [{ text: '下载视频', result: null, at: '2026-10-31T09:00:00Z' }],
    steps: [
      { text: '转写并校对', state: 'active' },
      { text: '翻译', state: 'pending' },
    ],
  };
  const base = { ...RUNNING, ...steps, outputs: [], question: null, description: '', updatedAt: '2026-10-31T09:00:00Z' };
  const card = async (patch: object) => {
    useWorkItems.setState({ byChannel: { c1: { items: [{ ...base, ...patch } as unknown as WorkItem], resolvedTail: 20, reports: [] } } });
    await render(createElement(WorkItemRefCard, { workItemId: 'wi_run', channelId: 'c1' }));
    return container.textContent ?? '';
  };
  afterEach(() => useWorkItems.setState({ byChannel: {} }));

  it('正做着：列出步骤，能停；步骤已经看得见时不再写一遍当前这一步', async () => {
    handlers['workItems.stop'] = () => ({ item: {} });
    const text = await card({});
    expect([...container.querySelectorAll('ol li')].map((li) => li.textContent)).toEqual(['下载视频', '转写并校对', '翻译']);
    expect(text.split('转写并校对')).toHaveLength(2);
    await press('停止');
    expect(calls('workItems.stop')).toEqual([{ id: 'wi_run' }]);
  });

  it('你叫停之后：写停下的原因，给「接着做」不给「停止」', async () => {
    handlers['workItems.transition'] = () => ({ item: {} });
    const text = await card({
      active: { state: 'blocked', reason: '你停下了它' },
      question: { askedBy: 'system', text: '继续还是停止？', options: [{ label: '继续' }, { label: '停止' }] },
    });
    expect(text).toContain('你停下了它');
    expect(text).not.toContain('继续还是停止？');
    expect(button('停止')).toBeUndefined();
    await press('接着做');
    expect(calls('workItems.transition')).toEqual([{ id: 'wi_run', event: { type: 'unblocked', cause: 'user' } }]);
  });

  it('模型用不了：去 bot 设置的智能体一段，或者重试', async () => {
    await card({ active: { state: 'blocked', reason: '没登录', code: 'BOT_AGENT_UNAVAILABLE' } });
    expect(button('重试')).toBeDefined();
    await press('打开 bot 设置');
    expect(useBotLayout.getState().dialog).toMatchObject({ kind: 'settings', channelId: 'c1', section: 'agents' });
    useBotLayout.setState({ dialog: null });
  });

  it('缺准备项停下：给补上它的按钮；待你审阅时没有在跑的可停', async () => {
    handlers['channels.readiness'] = () => ({
      ownVideos: 0,
      items: [
        { kind: 'transcription', state: 'missing', detail: null, action: 'download-model' },
        { kind: 'downloads', state: 'ready', detail: null, action: null },
      ],
    });
    await card({ active: { state: 'blocked', reason: '没有转写模型' } });
    expect(calls('channels.readiness')).toEqual([{ channelId: 'c1' }]);
    expect([...container.querySelectorAll('button')].map((b) => b.textContent).filter((t) => t && t !== '打开')).toHaveLength(1);
    await card({ active: { state: 'needsReview' } });
    expect(button('停止')).toBeUndefined();
  });

  it('产物是一张卡：写名字与种类', async () => {
    const text = await card({ active: { state: 'needsReview' }, outputs: [{ kind: 'file', path: '/Users/me/a.md', label: '标题与简介', version: null }] });
    expect(text).toContain('标题与简介');
  });
});

describe('频道记忆页', () => {
  it('保存还没回来时接着打的字不会被存下的旧内容盖掉，仍算没保存的修改', async () => {
    let finish: (v: { version: number }) => void = () => {};
    handlers['channels.readMemory'] = () => ({ content: '## Rules\n', version: 1 });
    handlers['channels.writeMemory'] = () => new Promise((resolve) => (finish = resolve));
    await render(createElement(ChannelMemoryPage, { channel: { id: 'c1', name: '剪辑' } as never }));
    const field = document.querySelector('textarea')!;
    await typeInto(field, '## Rules\n- 字幕用白色\n');
    await press('保存');
    await typeInto(field, '## Rules\n- 字幕用白色\n- 片头 5 秒\n');
    await act(async () => finish({ version: 2 }));
    expect(calls('channels.writeMemory')).toEqual([{ id: 'c1', content: '## Rules\n- 字幕用白色\n', ifVersion: 1 }]);
    expect(document.querySelector('textarea')!.value).toBe('## Rules\n- 字幕用白色\n- 片头 5 秒\n');
    expect(button('放弃修改')!.disabled || button('放弃修改')!.getAttribute('aria-disabled') === 'true').toBe(false);
  });
});

describe('任务停在工具审批（docs/design/bots §10.1）', () => {
  const question = (patch: object) => ({ text: '下载视频', kind: 'approval', options: [], askedBy: 'system', approvalId: 'ap1', ...patch }) as never;

  it('只有等着批准的才给「允许 / 拒绝」：带选项的提问、智能体自己问的不算', () => {
    expect(isApprovalQuestion(question({}))).toBe(true);
    expect(isApprovalQuestion(question({ options: [{ label: '重做' }] }))).toBe(false);
    expect(isApprovalQuestion(question({ approvalId: null }))).toBe(false);
    expect(isApprovalQuestion(question({ askedBy: 'thread' }))).toBe(false);
  });

  it('按任务会话与审批号答复，允许是 accept，拒绝是 decline', async () => {
    const respondToApproval = vi.fn(async () => {});
    const session = { respondToApproval } as unknown as RuntimeSession;
    await respondApproval(session, 'conv_thread', 'ap1', true);
    await respondApproval(session, 'conv_thread', 'ap1', false);
    expect(respondToApproval.mock.calls).toEqual([
      ['conv_thread', 'ap1', 'accept'],
      ['conv_thread', 'ap1', 'decline'],
    ]);
  });
});
