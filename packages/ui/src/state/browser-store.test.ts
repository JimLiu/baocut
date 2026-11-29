import type { BrowserTabView } from '@baocut/protocol';
import { beforeEach, describe, expect, it } from 'vitest';
import { agentTabViewer, useBrowser } from './browser-store.ts';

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
  beforeEach(() => useBrowser.setState({ ready: false, hosts: 0, tabs: [], views: {} }));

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

  it('智能体开的标签还不能挪进窗口', () => {
    expect(agentTabViewer('web_9')).toEqual({ available: false });
  });
});
