import { useMemo } from 'react';
import { create } from 'zustand';
import type { BrowserEvent, BrowserSnapshot, BrowserTabView, Id } from '@baocut/protocol';
import { agentTabItem, isAgentTabItem, itemKey, type WorkspaceItem } from '../model/workspace.ts';
import { homeMode, useShell } from './shell-store.ts';

/**
 * 内置浏览器（`browser` 主题，docs/design/browser §4、§9）的镜像，加上这个窗口里网页标签的对照表。
 * 只有桌面订阅（会话里有 `host.web` 时，runtime/session.ts）；Web 一直是空的、`ready` 为 false。
 *
 * `views`：功能区条目 id（`web_<uuid>`，工作区里存的）→ 主进程给这个网页视图的 ID（`web_<n>_<…>`，`browser` 主题里的 `tab`）。
 * 网页标签挂载、拿到视图时登记，卸载时去掉，所以这张表就是「此刻在这个窗口里的网页标签」。
 *
 * `closing`：用户在标签条里关掉、宿主还没报「没了」的智能体标签，先从标签条上拿掉。
 */
export interface BrowserStore {
  ready: boolean;
  hosts: number;
  tabs: BrowserTabView[];
  views: Readonly<Record<string, string>>;
  closing: Readonly<Record<string, true>>;
  replace(snapshot: BrowserSnapshot): void;
  apply(event: BrowserEvent): void;
  setView(itemId: string, viewId: string | null): void;
  markClosing(tab: string): void;
}

export const useBrowser = create<BrowserStore>()((set) => ({
  ready: false,
  hosts: 0,
  tabs: [],
  views: {},
  closing: {},
  replace: (snapshot) =>
    set((s) => ({
      ready: true,
      hosts: snapshot.hosts,
      tabs: snapshot.tabs,
      closing: Object.fromEntries(Object.keys(s.closing).filter((id) => snapshot.tabs.some((t) => t.tab === id)).map((id) => [id, true as const])),
    })),
  apply: (event) =>
    set((s) => {
      if (event.type === 'hosts') return { hosts: event.hosts };
      if (event.type === 'tab.removed') {
        const { [event.tab]: _gone, ...closing } = s.closing;
        return { tabs: s.tabs.filter((t) => t.tab !== event.tab), ...(_gone ? { closing } : {}) };
      }
      const at = s.tabs.findIndex((t) => t.tab === event.tab.tab);
      if (at < 0) return { tabs: [...s.tabs, event.tab] };
      const tabs = s.tabs.slice();
      tabs[at] = event.tab;
      return { tabs };
    }),
  setView: (itemId, viewId) =>
    set((s) => {
      if (viewId) return s.views[itemId] === viewId ? s : { views: { ...s.views, [itemId]: viewId } };
      if (!(itemId in s.views)) return s;
      const views = { ...s.views };
      delete views[itemId];
      return { views };
    }),
  markClosing: (tab) => set((s) => (s.closing[tab] ? s : { closing: { ...s.closing, [tab]: true } })),
}));

/** 一条会话的智能体开的标签（§9）：归它、不是临时标签、用户没刚关掉。按 Runtime 报来的顺序。 */
export function agentTabsOf(
  tabs: readonly BrowserTabView[],
  conversationId: Id | null | undefined,
  closing: Readonly<Record<string, true>> = {},
): BrowserTabView[] {
  if (!conversationId) return [];
  return tabs.filter((t) => t.owner !== 'user' && t.owner.agent === conversationId && !t.ephemeral && !closing[t.tab]);
}

/**
 * 这条会话的标签条上要多出来的智能体标签（`agentTabItem`）。只在标签或网址变了时换新数组，标签条与面板不跟着别的变化重画。
 */
export function useAgentTabItems(conversationId: Id | null | undefined): WorkspaceItem[] {
  const key = useBrowser((s) =>
    agentTabsOf(s.tabs, conversationId, s.closing)
      .map((t) => `${t.tab}\u0000${t.url}`)
      .join('\u0001'),
  );
  return useMemo(
    () =>
      key
        ? key.split('\u0001').map((entry) => {
            const [tab = '', url = ''] = entry.split('\u0000');
            return agentTabItem({ tab, url });
          })
        : [],
    [key],
  );
}

/**
 * 功能区条目对应的那个标签在 `browser` 主题里的样子（还没拿到视图、或 Runtime 不知道它时为 undefined）。
 * 智能体的标签（`agentTab`）不用等视图挂上，直接按宿主 ID 找。
 */
export function useBrowserTab(itemId: string, agentTab?: string): BrowserTabView | undefined {
  return useBrowser((s) => {
    const viewId = agentTab ?? s.views[itemId];
    return viewId ? s.tabs.find((t) => t.tab === viewId) : undefined;
  });
}

/**
 * 把智能体自己开的标签显示在功能区（§9「查看」）：标签要在、归智能体、不是临时标签、宿主连着，而且用户此刻就在它那条会话的
 * Home 里。`show` 选中标签条上它那一格（展开收起的功能区）；网页视图挂上时经 `host.web.adopt` 从停放窗口接过来。
 */
export function agentTabViewer(tab: string): { available: false } | { available: true; show(): void } {
  const view = useBrowser.getState().tabs.find((t) => t.tab === tab);
  if (!view || view.owner === 'user' || view.ephemeral || !view.available) return { available: false };
  const route = useShell.getState().route;
  if (route.tab !== 'home' || route.conversationId !== view.owner.agent) return { available: false };
  const item = agentTabItem(view);
  return { available: true, show: () => useShell.getState().selectPane(itemKey(item), item) };
}

/**
 * `browser_open` 带 `show`（§9「不抢界面」）：用户正看着这条会话，功能区没在显示视频编辑器，单条标签条里也没选着会话那一格时
 * 才显示；否则什么都不做（步骤行照样有「查看」）。`looking` 是这个窗口此刻在前台、看得见。显示了返回 true。
 */
export function honourShowRequest(request: { tab: string; conversationId: Id }, looking: boolean): boolean {
  if (!looking) return false;
  const shell = useShell.getState();
  const { route } = shell;
  if (route.tab !== 'home' || route.conversationId !== request.conversationId) return false;
  const mode = homeMode(shell);
  if (route.pane?.kind === 'video' && mode?.visible) return false;
  if (mode?.single && !mode.visible) return false;
  const viewer = agentTabViewer(request.tab);
  if (!viewer.available) return false;
  viewer.show();
  return true;
}

/** 路由上的智能体标签已经不在这条会话的标签条上（智能体关了、空闲关掉了、用户刚关掉）：返回它的 key，让调用方关掉这一格。 */
export function staleAgentPane(pane: WorkspaceItem | null | undefined, items: readonly WorkspaceItem[], ready: boolean): string | null {
  if (!ready || !isAgentTabItem(pane)) return null;
  const key = itemKey(pane);
  return items.some((item) => itemKey(item) === key) ? null : key;
}
