import { create } from 'zustand';
import type { BrowserEvent, BrowserSnapshot, BrowserTabView } from '@baocut/protocol';

/**
 * 内置浏览器（`browser` 主题，docs/design/browser §4、§9）的镜像，加上这个窗口里网页标签的对照表。
 * 只有桌面订阅（会话里有 `host.web` 时，runtime/session.ts）；Web 一直是空的、`ready` 为 false。
 *
 * `views`：功能区条目 id（`web_<uuid>`，工作区里存的）→ 主进程给这个网页视图的 ID（`web_<n>_<…>`，`browser` 主题里的 `tab`）。
 * 网页标签挂载、拿到视图时登记，卸载时去掉，所以这张表就是「此刻在这个窗口里的网页标签」。
 */
export interface BrowserStore {
  ready: boolean;
  hosts: number;
  tabs: BrowserTabView[];
  views: Readonly<Record<string, string>>;
  replace(snapshot: BrowserSnapshot): void;
  apply(event: BrowserEvent): void;
  setView(itemId: string, viewId: string | null): void;
}

export const useBrowser = create<BrowserStore>()((set) => ({
  ready: false,
  hosts: 0,
  tabs: [],
  views: {},
  replace: (snapshot) => set({ ready: true, hosts: snapshot.hosts, tabs: snapshot.tabs }),
  apply: (event) =>
    set((s) => {
      if (event.type === 'hosts') return { hosts: event.hosts };
      if (event.type === 'tab.removed') return { tabs: s.tabs.filter((t) => t.tab !== event.tab) };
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
}));

/** 功能区条目对应的那个标签在 `browser` 主题里的样子（还没拿到视图、或 Runtime 不知道它时为 undefined）。 */
export function useBrowserTab(itemId: string): BrowserTabView | undefined {
  return useBrowser((s) => {
    const viewId = s.views[itemId];
    return viewId ? s.tabs.find((t) => t.tab === viewId) : undefined;
  });
}

/**
 * 把智能体自己开的标签挪进这个窗口给用户看（§9「查看」，§4 停放窗口 → 主窗口）——还没做。
 * 接上之后：主进程把停放窗口里的那个视图挪进功能区，功能区为它建一个网页条目，返回 `{ available: true, show }`。
 * 现在一律不行，「查看」按钮灰掉并说明一句（browser-copy.ts 的 `viewAgentTab`）。
 */
export function agentTabViewer(_tab: string): { available: false } | { available: true; show(): void } {
  return { available: false };
}
