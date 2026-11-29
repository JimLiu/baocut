import type { BrowserTabView } from '@baocut/protocol';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { agentTabItem, itemKey } from '../model/workspace.ts';
import { agentTabViewer, agentTabsOf, honourShowRequest, staleAgentPane, useBrowser } from './browser-store.ts';
import { useShell } from './shell-store.ts';

// Node 里没有可用的 localStorage：给 shell-store 的持久化一个内存版本，先于 store 模块加载。
vi.hoisted(() => {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    },
  });
});

/** `browser` 主题的镜像与网页标签的对照表（docs/design/browser §4、§9）。 */

const tab = (id: string, patch: Partial<BrowserTabView> = {}): BrowserTabView => ({
  tab: id,
  url: 'https://a.example/',
  title: 'A',
  owner: 'user',
  loading: false,
  shown: true,
  touched: false,
  sharedWith: [],
  available: true,
  busy: false,
  ...patch,
});

describe('useBrowser', () => {
  beforeEach(() => useBrowser.setState({ ready: false, hosts: 0, tabs: [], views: {}, closing: {} }));

  it('快照整份换掉，事件逐个改：交出去、收回来都是同一个标签换新', () => {
    const s = useBrowser.getState();
    s.replace({ hosts: 1, tabs: [tab('web_1')] });
    s.apply({ type: 'tab', tab: tab('web_1', { sharedWith: ['c1'] }) });
    expect(useBrowser.getState().tabs).toEqual([tab('web_1', { sharedWith: ['c1'] })]);
    s.apply({ type: 'tab', tab: tab('web_1', { sharedWith: [] }) });
    s.apply({ type: 'tab', tab: tab('web_2') });
    expect(useBrowser.getState().tabs.map((t) => [t.tab, t.sharedWith.length])).toEqual([
      ['web_1', 0],
      ['web_2', 0],
    ]);
    s.apply({ type: 'tab.removed', tab: 'web_1' });
    s.apply({ type: 'hosts', hosts: 0 });
    expect(useBrowser.getState()).toMatchObject({ ready: true, hosts: 0, tabs: [tab('web_2')] });
  });

  it('网页标签挂上时登记视图 ID，卸下时去掉', () => {
    const s = useBrowser.getState();
    s.setView('web_item', 'web_1');
    expect(useBrowser.getState().views).toEqual({ web_item: 'web_1' });
    s.setView('web_item', null);
    expect(useBrowser.getState().views).toEqual({});
  });

  it('用户在标签条里关掉的智能体标签先拿掉，宿主报「没了」或快照里没有它时忘掉', () => {
    const s = useBrowser.getState();
    s.replace({ hosts: 1, tabs: [tab('web_7', { owner: { agent: 'c1' } }), tab('web_8', { owner: { agent: 'c1' } })] });
    s.markClosing('web_7');
    s.markClosing('web_8');
    expect(agentTabsOf(useBrowser.getState().tabs, 'c1', useBrowser.getState().closing)).toEqual([]);
    s.apply({ type: 'tab.removed', tab: 'web_7' });
    expect(useBrowser.getState().closing).toEqual({ web_8: true });
    s.replace({ hosts: 1, tabs: [] });
    expect(useBrowser.getState().closing).toEqual({});
  });
});

describe('智能体开的标签（§9）', () => {
  const agent = (id: string, patch: Partial<BrowserTabView> = {}) => tab(id, { owner: { agent: 'c1' }, url: `https://${id}.example/`, ...patch });
  const home = (patch: Record<string, unknown> = {}) =>
    useShell.setState({ route: { tab: 'home', conversationId: 'c1', projectId: null }, workspaces: {}, views: {}, workspaceNarrow: false, ...patch });

  beforeEach(() => {
    useBrowser.setState({ ready: true, hosts: 1, tabs: [], views: {}, closing: {} });
    home();
  });

  it('标签条上只多出这条会话的、不是临时的、没被关掉的', () => {
    const tabs = [agent('web_1'), agent('web_2', { ephemeral: true }), agent('web_3', { owner: { agent: 'c2' } }), tab('web_4'), agent('web_5')];
    expect(agentTabsOf(tabs, 'c1').map((t) => t.tab)).toEqual(['web_1', 'web_5']);
    expect(agentTabsOf(tabs, 'c1', { web_5: true }).map((t) => t.tab)).toEqual(['web_1']);
    expect(agentTabsOf(tabs, null)).toEqual([]);
  });

  it('「查看」：用户在它那条会话里才显示得了；显示就是在标签条上选中它，不存进标签组', () => {
    useBrowser.setState({ tabs: [agent('web_7'), agent('web_8', { available: false }), tab('web_9'), agent('web_6', { ephemeral: true })] });
    for (const id of ['web_8', 'web_9', 'web_6', 'web_gone']) expect(agentTabViewer(id).available, id).toBe(false);
    const viewer = agentTabViewer('web_7');
    expect(viewer.available).toBe(true);
    if (viewer.available) viewer.show();
    const { route, workspaces } = useShell.getState();
    expect(route).toMatchObject({ pane: { kind: 'web', id: 'agent_web_7', agentTab: 'web_7' } });
    expect(workspaces.c1).toEqual({ tabs: [], active: itemKey(agentTabItem({ tab: 'web_7', url: '' })) });
    home({ route: { tab: 'home', conversationId: 'c2', projectId: null } });
    expect(agentTabViewer('web_7').available).toBe(false);
  });

  it('browser_open 带 show：只在看着这条会话、没在显示视频编辑器、单条标签条没选着会话时显示', () => {
    useBrowser.setState({ tabs: [agent('web_7')] });
    const request = { tab: 'web_7', conversationId: 'c1' };
    expect(honourShowRequest(request, false)).toBe(false);
    expect(honourShowRequest({ ...request, conversationId: 'c2' }, true)).toBe(false);
    const video = { kind: 'video' as const, target: { conversationId: 'c1', path: 'a.mp4' } };
    home({ route: { tab: 'home', conversationId: 'c1', projectId: null, pane: video }, workspaces: { c1: { tabs: [video], active: itemKey(video) } } });
    expect(honourShowRequest(request, true)).toBe(false);
    // 视频标签在、功能区收起：编辑器没在显示，可以显示。
    home({ route: { tab: 'home', conversationId: 'c1', projectId: null, pane: video }, workspaces: { c1: { tabs: [video], active: itemKey(video) } }, views: { c1: { hidden: true, full: false } } });
    expect(honourShowRequest(request, true)).toBe(true);
    expect(useShell.getState().route).toMatchObject({ pane: { agentTab: 'web_7' } });
    expect(useShell.getState().views.c1).toBeUndefined();
    // 窄窗口里选着会话那一格：不切走。
    home({ workspaceNarrow: true, views: { c1: { hidden: true, full: false } } });
    expect(honourShowRequest(request, true)).toBe(false);
    home();
    expect(honourShowRequest(request, true)).toBe(true);
  });

  it('当前那一格的智能体标签没了：交回它的 key 让调用方关掉；还没拿到快照时不动', () => {
    const pane = agentTabItem({ tab: 'web_7', url: '' });
    expect(staleAgentPane(pane, [], true)).toBe(itemKey(pane));
    expect(staleAgentPane(pane, [agentTabItem({ tab: 'web_7', url: 'https://x.example/' })], true)).toBeNull();
    expect(staleAgentPane(pane, [], false)).toBeNull();
    expect(staleAgentPane({ kind: 'web', id: 'w1', url: '' }, [], true)).toBeNull();
  });
});
