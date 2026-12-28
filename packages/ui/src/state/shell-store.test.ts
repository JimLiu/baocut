import { beforeEach, describe, expect, it, vi } from 'vitest';
import { webVideoHref, type FileTarget } from '@baocut/protocol';
import { BOT_HOME, HOME, hasSidebar, hrefFor, migrateShell, parseHref, railTabOf, routeWithoutBot, sessionLink, useShell, type Route } from './shell-store.ts';
import { itemKey } from '../model/workspace.ts';

// Node 里没有可用的 localStorage：给持久化一个内存版本，先于 store 模块加载。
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

const routes: Route[] = [
  HOME,
  { tab: 'home', conversationId: 'c1', projectId: null },
  { tab: 'home', conversationId: null, projectId: 'p1' },
  { tab: 'space', category: 'all', projectId: null },
  { tab: 'space', category: 'favorite', projectId: 'p1' },
  { tab: 'space', category: 'loose', projectId: 'p1', group: 'g:project:p1' },
  { tab: 'space', category: 'trash', projectId: null, group: 'sha256:a/b c' },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'video', target: { projectId: 'p1', path: '我的 视频/第一部' } } },
  { tab: 'home', conversationId: null, projectId: null, pane: { kind: 'video', target: { conversationId: 'c1', path: 'a?b=c&d' } } },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'file', target: { conversationId: 'c1', path: 'notes.md' } } },
  { tab: 'home', conversationId: null, projectId: 'p1', pane: { kind: 'files' } },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'web', id: 'w1', url: 'https://example.com/a?b=1&c=2' } },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'web', id: 'agent_web_1_x', url: 'https://example.com/', agentTab: 'web_1_x' } },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'artifact', url: 'open-artifact://artifact/abc123', title: '季度 回顾', conversationId: 'c1' } },
  { tab: 'home', conversationId: 'c1', projectId: null, pane: { kind: 'subagent', itemId: 'toolu_1', conversationId: 'c1', title: '构建 G1 & 打样' } },
  { tab: 'space', category: 'video', projectId: null, video: { entryId: 'e1' } },
  { tab: 'settings', section: 'diagnostics' },
  { tab: 'settings', section: 'agent' },
  { tab: 'skills' },
  { tab: 'skills', view: 'external' },
  { tab: 'skills', id: 'brand-kit' },
  { tab: 'skills', id: '剪口播', view: 'files', file: 'assets/logo 1.svg' },
  { tab: 'skills', brand: 'p1' },
  { tab: 'skills', brand: 'p1', view: 'files', file: 'brand/a&b.png' },
  { tab: 'settings', section: 'privacy' },
  { tab: 'models', category: 'asr' },
  { tab: 'models', category: 'tts', page: 'voices' },
  { tab: 'tasks' },
  { tab: 'tasks', taskId: 't/1' },
  { tab: 'tasks', scheduleId: 'sch/1' },
  { tab: 'tools' },
  { tab: 'tools', tool: 'translate-subtitles' },
  { tab: 'services' },
  { tab: 'services', service: 'runtime' },
  { tab: 'archived' },
  { tab: 'archived', focus: 'c/1' },
  { tab: 'bot', channelId: null, workItemId: null, view: 'channel' },
  { tab: 'bot', channelId: null, workItemId: 'w/1', view: 'channel' },
  { tab: 'bot', channelId: 'chan_1', workItemId: null, view: 'channel' },
  { tab: 'bot', channelId: 'chan_1', workItemId: 'w1', view: 'channel' },
  { tab: 'bot', channelId: 'chan_1', workItemId: 'w1', view: 'channel', output: 'file:/Users/me/out/cover 1.png' },
  { tab: 'bot', channelId: null, workItemId: 'w1', view: 'channel', output: 'video:v1' },
  { tab: 'bot', channelId: 'chan_1', workItemId: 'w1', view: 'task' },
  { tab: 'bot', channelId: 'chan_1', workItemId: null, view: 'memory' },
  { tab: 'bot', channelId: null, workItemId: null, view: 'add' },
  { tab: 'bot', channelId: null, workItemId: null, view: 'all' },
  { tab: 'bot', channelId: null, definitionId: 'subtitle-translate', workItemId: null, view: 'channel' },
  {
    tab: 'home',
    conversationId: 'c1',
    projectId: null,
    pane: { kind: 'video', target: { conversationId: 'c1', path: 'v.mp4' } },
    view: 'lite',
  },
  { tab: 'space', category: 'all', projectId: null, video: { projectId: 'p1', path: 'v.mp4' }, view: 'timeline' },
];

describe('界面内链接', () => {
  it('copies a desktop deep link or a same-origin Web link to the session alone', () => {
    expect(sessionLink('conv_42')).toBe('baocut://sessions/conv_42');
    const link = sessionLink('conv_42', 'http://127.0.0.1:8181/home?video=v1#code=secret');
    expect(link).toBe('http://127.0.0.1:8181/c/conv_42');
    expect(parseHref(new URL(link).pathname)).toEqual({ tab: 'home', conversationId: 'conv_42', projectId: null });
  });

  it('hrefFor 与 parseHref 互逆', () => {
    for (const route of routes) expect(parseHref(hrefFor(route))).toEqual(route);
  });

  it('Web 访问链接的视频地址（webVideoHref）经 parseHref 落到 Home 功能区的这个视频，再 hrefFor 得到同一个地址', () => {
    const targets: FileTarget[] = [
      { projectId: 'p1', path: '我的 视频/第一部' },
      { conversationId: 'c1', path: 'a?b=c&d#e' },
      { entryId: 'e1' },
    ];
    for (const target of targets) {
      const href = webVideoHref(target);
      const route = parseHref(href);
      expect(route).toEqual({ tab: 'home', conversationId: null, projectId: null, pane: { kind: 'video', target } });
      expect(hrefFor(route)).toBe(href);
    }
  });

  it('认不出的链接回到 Home 或该入口的起点', () => {
    expect(parseHref('/nope')).toEqual(HOME);
    expect(parseHref('/space/bogus')).toEqual({ tab: 'space', category: 'all', projectId: null });
    expect(parseHref('/settings/bogus')).toEqual({ tab: 'settings', section: 'general' });
    expect(parseHref('/tools/bogus')).toEqual({ tab: 'tools' });
    // Skills：列表上没有文件页签，详情上没有「在终端里用」
    expect(parseHref('/skills?tab=files&file=SKILL.md')).toEqual({ tab: 'skills' });
    expect(parseHref('/skills/x?tab=external')).toEqual({ tab: 'skills', id: 'x' });
  });

  it('旧链接迁移：设置里的模型页去模型页签，工具里的远端算力去服务', () => {
    expect(parseHref('/settings/voices')).toEqual({ tab: 'models', category: 'tts', page: 'voices' });
    expect(parseHref('/tools/remote')).toEqual({ tab: 'services', service: 'remote' });
  });

  it('旧链接迁移：/settings/agent/<页签> 去新的位置，认不出的页落到 Agent 提供方', () => {
    expect(parseHref('/settings/agent/skills')).toEqual({ tab: 'skills' });
    expect(parseHref('/settings/agent/permissions')).toEqual({ tab: 'settings', section: 'privacy' });
    expect(parseHref('/settings/agent/advanced')).toEqual({ tab: 'settings', section: 'agent' });
    expect(parseHref('/settings/agent/connect')).toEqual({ tab: 'settings', section: 'agent' });
    expect(parseHref('/settings/agent/bogus')).toEqual({ tab: 'settings', section: 'agent' });
    expect(parseHref('/settings/agent')).toEqual({ tab: 'settings', section: 'agent' });
    expect(parseHref('/settings/skills')).toEqual({ tab: 'skills' });
    expect(parseHref('/settings/integrations')).toEqual({ tab: 'skills' });
  });

  it('旧链接迁移：Bot 收件箱已去掉，/bot/inbox 落到主频道，开着的任务不跟过去', () => {
    const main = { tab: 'bot', channelId: null, workItemId: null, view: 'channel' };
    expect(parseHref('/bot/inbox')).toEqual(main);
    expect(parseHref('/bot/inbox?task=w1&out=video%3Av1')).toEqual(main);
    // 旧地址 /bot/… 自动转到新地址 /bots/…。
    for (const old of ['/bot', '/bot/chan_1', '/bot/chan_1?task=w1&out=video%3Av1', '/bot/chan_1/memory', '/bot/chan_1/task/w1']) {
      expect(hrefFor(parseHref(old))).toBe(old.replace('/bot', '/bots'));
    }
  });

  it('旧链接迁移：工具的旧短名落到注册表 ID 的新页', () => {
    expect(parseHref('/tools/translate')).toEqual({ tab: 'tools', tool: 'translate-subtitles' });
    expect(parseHref('/tools/compress')).toEqual({ tab: 'tools', tool: 'compress-video' });
    expect(parseHref('/tools/tts')).toEqual({ tab: 'tools', tool: 'synthesize-speech' });
    expect(parseHref('/tools/link-import')).toEqual({ tab: 'tools', tool: 'link-import' });
  });

  it('除了设置与 Skills，每个入口都有页面侧栏；打开视频时侧栏还在', () => {
    expect(hasSidebar({ tab: 'space', category: 'video', projectId: null, video: { entryId: 'e1' } })).toBe(true);
    expect(hasSidebar({ tab: 'tasks', taskId: 't1' })).toBe(true);
    expect(hasSidebar({ tab: 'settings', section: 'about' })).toBe(false);
    expect(hasSidebar({ tab: 'models', category: 'llm' })).toBe(false);
    expect(hasSidebar({ tab: 'skills', id: 'x' })).toBe(false);
  });
});

describe('Bot 功能开关关着时的路由', () => {
  it('Bot 页面落到 Home，Bot 设置节落到通用页，别的路由不动', () => {
    expect(routeWithoutBot(BOT_HOME)).toEqual(HOME);
    expect(routeWithoutBot({ tab: 'bot', channelId: 'chan_a', workItemId: 'wi_a', view: 'task' })).toEqual(HOME);
    expect(routeWithoutBot({ tab: 'settings', section: 'bot' })).toEqual({ tab: 'settings', section: 'general' });
    expect(routeWithoutBot({ tab: 'settings', section: 'agent' })).toBeNull();
    expect(routeWithoutBot(HOME)).toBeNull();
    expect(routeWithoutBot({ tab: 'tasks' })).toBeNull();
  });
});

describe('前进后退与入口', () => {
  beforeEach(() => useShell.setState({ route: HOME, back: [], forward: [], lastRoute: {} }));

  it('模型配置属于设置：离开后返回设置恢复分类，再次点击回通用', () => {
    const { go, goTab, replace, goBack, goForward } = useShell.getState();
    const model = { tab: 'models' as const, category: 'tts' as const, page: 'voices' as const };
    go(model);
    expect(useShell.getState().lastRoute.settings).toEqual(model);
    goTab('tools');
    goTab('settings');
    expect(useShell.getState().route).toEqual(model);
    goTab('settings');
    expect(useShell.getState().route).toEqual({ tab: 'settings', section: 'general' });
    replace(model);
    goTab('tools');
    goBack();
    expect(useShell.getState().lastRoute.settings).toEqual(model);
    goForward();
    expect(useShell.getState().route).toEqual({ tab: 'tools' });
  });

  it('go 进历史，goBack / goForward 来回走，新的 go 清掉前进', () => {
    const { go, goBack, goForward } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    go({ tab: 'tasks' });
    goBack();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null });
    goForward();
    expect(useShell.getState().route).toEqual({ tab: 'tasks' });
    goBack();
    go({ tab: 'tools' });
    expect(useShell.getState().forward).toEqual([]);
  });

  it('同一个位置不重复进历史；replace 不进历史', () => {
    const { go, replace } = useShell.getState();
    go({ tab: 'tasks' });
    go({ tab: 'tasks' });
    replace({ tab: 'space', category: 'image', projectId: null });
    expect(useShell.getState().back).toEqual([HOME]);
  });

  it('点 rail 回到那个入口上次停留的地方；已经在那个入口时回到起点', () => {
    const { go, goTab } = useShell.getState();
    go({ tab: 'space', category: 'image', projectId: 'p1' });
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    goTab('space');
    expect(useShell.getState().route).toEqual({ tab: 'space', category: 'image', projectId: 'p1' });
    goTab('space');
    expect(useShell.getState().route).toEqual({ tab: 'space', category: 'all', projectId: null });
  });

  it('已归档会话页属于 Home：亮 Home 一格、有 Home 侧栏；在这页上点 Home 回到新会话', () => {
    const { go, goTab } = useShell.getState();
    go({ tab: 'archived', focus: 'c1' });
    expect([railTabOf(useShell.getState().route), hasSidebar(useShell.getState().route)]).toEqual(['home', true]);
    goTab('space');
    goTab('home');
    expect(useShell.getState().route).toEqual({ tab: 'archived', focus: 'c1' });
    goTab('home');
    expect(useShell.getState().route).toEqual(HOME);
  });
});

describe('Home 功能区标签', () => {
  beforeEach(() => useShell.setState({ route: HOME, back: [], forward: [], lastRoute: {}, workspaces: {} }));
  const video = { kind: 'video', target: { projectId: 'p1', path: 'v' } } as const;
  const files = { kind: 'files' } as const;

  it('打开的标签记在会话下；换会话再回来，标签还在', () => {
    const { go, openPane } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    openPane(files);
    go({ tab: 'home', conversationId: 'c2', projectId: null });
    expect(useShell.getState().workspaces.c2).toBeUndefined();
    useShell.getState().goBack();
    expect(useShell.getState().workspaces.c1?.tabs).toEqual([video, files]);
  });

  it('关掉当前标签，旁边的接上；关掉最后一个回到只有会话', () => {
    const { go, openPane, closePane } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    openPane(files);
    closePane('files');
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: video });
    useShell.getState().closeVideo();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null });
    expect(useShell.getState().workspaces.c1).toEqual({ tabs: [], active: null });
  });

  const view = (key = 'c1') => useShell.getState().views[key];
  const hidden = (key = 'c1') => view(key)?.hidden ?? false;

  it('显示 / 隐藏标签页：显示着就收起，再点回来；路由上没有标签时回到收起前的那个', () => {
    useShell.setState({ views: {}, workspaceNarrow: false, hiddenBeforeNarrow: false });
    const { go, openPane, toggleWorkspace } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    openPane(files);
    toggleWorkspace();
    expect(view()).toEqual({ hidden: true, full: false });
    toggleWorkspace();
    expect(view()).toBeUndefined();
    // 从侧栏点回只有会话的位置：标签组记下 files；再显示时回到它。
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    expect(useShell.getState().workspaces.c1).toEqual({ tabs: [video, files], active: null, last: 'files' });
    useShell.getState().toggleWorkspace();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
  });

  it('没有标签时标签页按钮打开一个空白网页标签并显示分屏；完整视图按钮不动', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, toggleWorkspace, toggleWorkspaceFull } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    toggleWorkspaceFull();
    expect(view()).toBeUndefined();
    toggleWorkspace();
    const route = useShell.getState().route;
    expect(route.tab === 'home' && route.pane).toMatchObject({ kind: 'web', url: '' });
    expect(useShell.getState().workspaces.c1?.tabs).toHaveLength(1);
    expect(view()).toBeUndefined();
  });

  it('视图按工作区记住：换会话不带过去，回来还在', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, toggleWorkspace } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    toggleWorkspace();
    go({ tab: 'home', conversationId: 'c2', projectId: null });
    openPane(files);
    expect(view('c2')).toBeUndefined();
    useShell.getState().goBack();
    useShell.getState().goBack();
    expect(view()).toEqual({ hidden: true, full: false });
  });

  it('进入完整视图保留屏幕上的那一格；退出时会话回到左边、上次的标签回到右边', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, toggleWorkspace, toggleWorkspaceFull } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    openPane(files);
    // 分屏可见：完整视图里是当前标签。
    toggleWorkspaceFull();
    expect(view()).toEqual({ hidden: false, full: true });
    // 完整视图里标签页按钮回到分屏。
    toggleWorkspace();
    expect(view()).toBeUndefined();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
    // 功能区收起：完整视图里是会话；退出后分屏回来。
    toggleWorkspace();
    toggleWorkspaceFull();
    expect(view()).toEqual({ hidden: true, full: true });
    toggleWorkspaceFull();
    expect(view()).toBeUndefined();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
    // 路由上没有标签时进入完整视图选着会话，退出时回到记下的标签。
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    toggleWorkspaceFull();
    expect(view()).toEqual({ hidden: true, full: true });
    toggleWorkspaceFull();
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
  });

  it('标签列表：一行在分屏里打开，行尾在完整视图里打开；关掉最后一个标签离开完整视图', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, toggleWorkspace, showWorkspaceTab, closePane } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(video);
    openPane(files);
    toggleWorkspace();
    const back = useShell.getState().back.length;
    showWorkspaceTab(itemKey(video), false);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: video });
    expect(view()).toBeUndefined();
    expect(useShell.getState().back.length).toBe(back);
    toggleWorkspace();
    showWorkspaceTab('files', true);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
    expect(view()).toEqual({ hidden: false, full: true });
    showWorkspaceTab('missing', false);
    expect(view()).toEqual({ hidden: false, full: true });
    closePane('files');
    expect(view()).toEqual({ hidden: false, full: true });
    closePane(itemKey(video));
    expect(view()).toBeUndefined();
  });

  it('起始页的工具卡原地换掉新标签页：位置与标签数不变、路由换到新标签、不进历史；新标签已开着就挪过来', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, replaceWorkspaceTab } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: 'p1' });
    const start = { kind: 'web', id: 'w1', url: '' } as const;
    const page = { kind: 'file', target: { projectId: 'p1', path: '新网页.html' } } as const;
    openPane(video);
    openPane(start);
    openPane({ kind: 'web', id: 'w2', url: 'https://example.com/' });
    useShell.getState().selectPane(itemKey(start));
    const back = useShell.getState().back.length;
    replaceWorkspaceTab(itemKey(start), files);
    expect(useShell.getState().workspaces.c1).toMatchObject({ tabs: [video, files, { id: 'w2' }], active: 'files' });
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: 'p1', pane: files });
    expect(useShell.getState().back.length).toBe(back);

    // 再开一个新标签页，换成一个已经开着的标签：挪到起始页的位置，不留两份。
    const second = { kind: 'web', id: 'w3', url: '' } as const;
    openPane(second);
    useShell.getState().movePane(itemKey(second), itemKey(video), false);
    replaceWorkspaceTab(itemKey(second), files);
    expect(useShell.getState().workspaces.c1?.tabs.map(itemKey)).toEqual(['files', itemKey(video), 'web:w2']);
    expect(useShell.getState().route).toMatchObject({ pane: files });

    // 起始页已经不在（比如被关掉）：照常打开。
    replaceWorkspaceTab('web:gone', page);
    expect(useShell.getState().workspaces.c1?.tabs.map(itemKey)).toEqual(['files', itemKey(video), 'web:w2', itemKey(page)]);
    expect(useShell.getState().route).toMatchObject({ pane: page });
  });

  it('草稿开了标签再建成会话：标签与视图一起带过去', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, toggleWorkspaceFull, carryWorkspace } = useShell.getState();
    go({ tab: 'home', conversationId: null, projectId: 'p1' });
    openPane(files);
    toggleWorkspaceFull();
    carryWorkspace('new:p1', 'c9');
    expect(view('new:p1')).toBeUndefined();
    expect(view('c9')).toEqual({ hidden: false, full: true });
    expect(useShell.getState().workspaces.c9?.tabs).toEqual([files]);
  });

  it('要露出会话时：完整视图退回分屏，窄窗口选会话标签', () => {
    useShell.setState({ views: {}, workspaceNarrow: false });
    const { go, openPane, toggleWorkspaceFull, revealConversation } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(files);
    toggleWorkspaceFull();
    revealConversation();
    expect(view()).toBeUndefined();
    useShell.setState({ workspaceNarrow: true });
    revealConversation();
    expect(view()).toEqual({ hidden: true, full: false });
    useShell.setState({ workspaceNarrow: false });
  });

  it('视频卡第一次出现：分屏在右侧打开（收起的也展开），不进历史；单条标签条只加标签，仍是原来那一格；别的会话不动', () => {
    useShell.setState({ views: {}, workspaceNarrow: false, hiddenBeforeNarrow: false });
    const { go, openPane, toggleWorkspace, toggleWorkspaceFull, openVideoBeside } = useShell.getState();
    const second = { kind: 'video', target: { projectId: 'p1', path: 'w' } } as const;
    const third = { kind: 'video', target: { projectId: 'p1', path: 'x' } } as const;
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(files);
    toggleWorkspace();
    const back = useShell.getState().back.length;
    openVideoBeside(video.target, 'c1');
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: video });
    expect(view()).toBeUndefined();
    expect(useShell.getState().back).toHaveLength(back);
    expect(useShell.getState().workspaces.c1?.tabs).toEqual([files, video]);
    // 不是正看着的会话、不在 Home：不动。
    openVideoBeside(second.target, 'c2');
    expect(useShell.getState().workspaces.c1?.tabs).toEqual([files, video]);
    expect(useShell.getState().workspaces.c2).toBeUndefined();
    // 完整视图里选着会话：只加标签，会话仍是当前的那一格。
    toggleWorkspace();
    toggleWorkspaceFull();
    expect(view()).toEqual({ hidden: true, full: true });
    openVideoBeside(second.target, 'c1');
    expect(view()).toEqual({ hidden: true, full: true });
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: video });
    expect(useShell.getState().workspaces.c1).toMatchObject({ tabs: [files, video, second], active: itemKey(video) });
    // 窄窗口同样只加标签。
    useShell.setState({ views: {}, workspaceNarrow: true });
    openVideoBeside(third.target, 'c1');
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: video });
    expect(useShell.getState().workspaces.c1?.tabs).toEqual([files, video, second, third]);
    useShell.setState({ workspaceNarrow: false });
  });

  it('外部 Agent 新建的视频：Home 上没开着视频时在功能区打开（起始页也算，收起的也展开），不进历史；功能区显示着视频或不在 Home 时不动；单条标签条只加标签，会话空闲且输入框为空时切过去', () => {
    useShell.setState({ views: {}, workspaceNarrow: false, hiddenBeforeNarrow: false });
    const { go, openPane, toggleWorkspace, openExternalVideo } = useShell.getState();
    const cli = { kind: 'video', target: { projectId: 'p2', path: 'cli' } } as const;
    const other = { kind: 'video', target: { projectId: 'p2', path: 'other' } } as const;
    const third = { kind: 'video', target: { projectId: 'p2', path: 'third' } } as const;
    const fourth = { kind: 'video', target: { projectId: 'p2', path: 'fourth' } } as const;
    go({ tab: 'home', conversationId: null, projectId: null });
    const back = useShell.getState().back.length;
    openExternalVideo(cli.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: null, projectId: null, pane: cli });
    expect(useShell.getState().back).toHaveLength(back);
    expect(useShell.getState().workspaces.new?.tabs).toEqual([cli]);
    // 编辑器里开着别的视频：不动。
    openExternalVideo(other.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: null, projectId: null, pane: cli });
    expect(useShell.getState().workspaces.new?.tabs).toEqual([cli]);
    // 会话里开着别的标签、功能区收起：打开并展开。
    go({ tab: 'home', conversationId: 'c3', projectId: null });
    openPane(files);
    toggleWorkspace();
    expect(view('c3')).toEqual({ hidden: true, full: false });
    openExternalVideo(other.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c3', projectId: null, pane: other });
    expect(view('c3')).toBeUndefined();
    // 不在 Home：不动。
    go({ tab: 'space', category: 'all', projectId: null });
    openExternalVideo(third.target);
    expect(useShell.getState().route).toEqual({ tab: 'space', category: 'all', projectId: null });
    expect(useShell.getState().workspaces.c3?.tabs).toEqual([files, other]);
    // 窄窗口：会话有任务在跑时只加标签，仍停在原来那一格；空闲且输入框为空时切到视频。
    go({ tab: 'home', conversationId: 'c4', projectId: null });
    openPane(files);
    useShell.setState({ workspaceNarrow: true });
    useShell.getState().showConversation();
    openExternalVideo(third.target, true);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c4', projectId: null, pane: files });
    expect(view('c4')).toEqual({ hidden: true, full: false });
    expect(useShell.getState().workspaces.c4?.tabs).toEqual([files, third]);
    useShell.getState().selectPane(itemKey(files));
    useShell.getState().showConversation();
    openExternalVideo(cli.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c4', projectId: null, pane: cli });
    expect(view('c4')).toBeUndefined();
    expect(useShell.getState().workspaces.c4?.tabs).toEqual([files, third, cli]);
    // 那一格正显示着视频：不动；选回会话页签后视频只是藏在后面，照常打开（忙时只加标签，空闲时切过去）。
    openExternalVideo(other.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c4', projectId: null, pane: cli });
    useShell.getState().showConversation();
    openExternalVideo(other.target, true);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c4', projectId: null, pane: cli });
    expect(view('c4')).toEqual({ hidden: true, full: false });
    expect(useShell.getState().workspaces.c4?.tabs).toEqual([files, third, cli, other]);
    openExternalVideo(fourth.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c4', projectId: null, pane: fourth });
    expect(view('c4')).toBeUndefined();
    // 窄窗口的起始页：输入框里有字时只加标签；空的时切到视频。
    go({ tab: 'home', conversationId: null, projectId: 'p5' });
    useShell.getState().setDraft('new:p5', '做一部片子');
    openExternalVideo(other.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: null, projectId: 'p5' });
    expect(useShell.getState().workspaces['new:p5']?.tabs).toEqual([other]);
    useShell.getState().setDraft('new:p5', '');
    openExternalVideo(third.target);
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: null, projectId: 'p5', pane: third });
    expect(view('new:p5')).toBeUndefined();
    expect(useShell.getState().workspaces['new:p5']?.tabs).toEqual([other, third]);
    useShell.setState({ workspaceNarrow: false });
  });

  describe('窄窗口：会话是固定的第一个标签', () => {
    const wide = () => useShell.setState({ workspaceNarrow: false, views: {}, hiddenBeforeNarrow: false });
    const at = () => {
      const { go, openPane } = useShell.getState();
      go({ tab: 'home', conversationId: 'c1', projectId: null });
      openPane(video);
    };

    it('挂载后第一次量只记下模式，深链的标签照样显示', () => {
      wide();
      at();
      useShell.getState().setWorkspaceNarrow(true, { initial: true });
      expect(useShell.getState().workspaceNarrow).toBe(true);
      expect(hidden()).toBe(false);
    });

    it('并排切到单列：焦点在会话区选会话标签，焦点在右侧停在当前标签', () => {
      wide();
      at();
      useShell.getState().setWorkspaceNarrow(true, { focusInConversation: true });
      expect(useShell.getState().workspaceNarrow).toBe(true);
      expect(hidden()).toBe(true);
      wide();
      useShell.getState().setWorkspaceNarrow(true, { focusInConversation: false });
      expect(useShell.getState().workspaceNarrow).toBe(true);
      expect(hidden()).toBe(false);
    });

    it('功能区本来就收起时选会话标签；一直停在那里，切回并排仍收起', () => {
      wide();
      at();
      useShell.getState().toggleWorkspace();
      useShell.getState().setWorkspaceNarrow(true);
      expect(hidden()).toBe(true);
      useShell.getState().setWorkspaceNarrow(false);
      expect(useShell.getState().workspaceNarrow).toBe(false);
      expect(hidden()).toBe(true);
    });

    it('收起后在单列里点过标签：切回并排时会话列与那个标签都回来', () => {
      wide();
      at();
      useShell.getState().toggleWorkspace();
      useShell.getState().setWorkspaceNarrow(true);
      useShell.getState().selectPane(itemKey(video));
      useShell.getState().showConversation();
      useShell.getState().setWorkspaceNarrow(false);
      expect(useShell.getState().workspaceNarrow).toBe(false);
      expect(hidden()).toBe(false);
    });

    it('因为焦点选了会话标签：切回并排时恢复双栏', () => {
      wide();
      at();
      useShell.getState().setWorkspaceNarrow(true, { focusInConversation: true });
      useShell.getState().setWorkspaceNarrow(false);
      expect(useShell.getState().workspaceNarrow).toBe(false);
      expect(hidden()).toBe(false);
    });

    it('选中会话标签后点标签才切过去', () => {
      wide();
      at();
      useShell.getState().setWorkspaceNarrow(true, { focusInConversation: true });
      expect(hidden()).toBe(true);
      useShell.getState().selectPane(itemKey(video));
      expect(hidden()).toBe(false);
      wide();
    });
  });

  it('网页换地址：后台标签只改标签组，不切换也不进历史；当前标签就地换掉路由', () => {
    const web = { kind: 'web', id: 'w1', url: '' } as const;
    const { go, openPane, selectPane, setWebUrl } = useShell.getState();
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(web);
    openPane(files);
    const back = useShell.getState().back.length;
    setWebUrl('c1', 'w1', 'https://example.com/');
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: files });
    expect(useShell.getState().workspaces.c1).toMatchObject({ tabs: [{ ...web, url: 'https://example.com/' }, files], active: 'files' });
    selectPane('web:w1');
    setWebUrl('c1', 'w1', 'https://example.com/next');
    expect(useShell.getState().route).toEqual({ tab: 'home', conversationId: 'c1', projectId: null, pane: { ...web, url: 'https://example.com/next' } });
    expect(useShell.getState().back.length).toBe(back);
    useShell.getState().setWebTitle('w1', '示例');
    expect(useShell.getState().webTitles.w1).toBe('示例');
  });

  it('拖动收起保留宽度、路由与标签，回拉或按钮能重新展开', () => {
    const { go, openPane, resizeWorkspace, toggleWorkspace } = useShell.getState();
    useShell.setState({ workspaceNarrow: false, views: {} });
    go({ tab: 'home', conversationId: 'c1', projectId: null });
    openPane(files);
    const route = useShell.getState().route;
    const workspaces = useShell.getState().workspaces;
    resizeWorkspace(1000, 1400);
    expect(useShell.getState()).toMatchObject({ dockWidth: 1000, workspaceNarrow: false });
    expect(view()).toBeUndefined();
    resizeWorkspace(1241, 1400);
    expect(useShell.getState().dockWidth).toBe(1000);
    expect(view()).toEqual({ hidden: true, full: false });
    expect(useShell.getState().route).toBe(route);
    expect(useShell.getState().workspaces).toBe(workspaces);
    resizeWorkspace(950, 1400);
    expect(useShell.getState().dockWidth).toBe(950);
    expect(view()).toBeUndefined();
    resizeWorkspace(1500, 1400);
    toggleWorkspace();
    expect(useShell.getState().dockWidth).toBe(950);
    expect(view()).toBeUndefined();
    resizeWorkspace(NaN, 1400);
    expect(useShell.getState().dockWidth).toBe(950);
    const saved = JSON.parse(localStorage.getItem('baocut.shell')!) as { state: Record<string, unknown> };
    expect(saved.state.views).toEqual({});
  });

  it('会话列宽至少 320，不再卡在 560，记在本机', () => {
    useShell.getState().setDockWidth(900);
    expect(useShell.getState().dockWidth).toBe(900);
    useShell.getState().setDockWidth(200);
    expect(useShell.getState().dockWidth).toBe(320);
    const saved = JSON.parse(localStorage.getItem('baocut.shell')!) as { state: Record<string, unknown> };
    expect(saved.state.dockWidth).toBe(320);
    expect(saved.state.workspaceNarrow).toBeUndefined();
  });
});

describe('视频的悬浮会话', () => {
  it('按视频记着会话，「新会话」清掉；最小化记在本机，会话不记', () => {
    useShell.getState().setVideoChat('p1/a.baocut', 'c1');
    useShell.getState().setVideoChat('p1/b.baocut', 'c2');
    expect(useShell.getState().videoChats).toEqual({ 'p1/a.baocut': 'c1', 'p1/b.baocut': 'c2' });
    useShell.getState().setVideoChat('p1/a.baocut', null);
    expect(useShell.getState().videoChats).toEqual({ 'p1/b.baocut': 'c2' });
    useShell.getState().setVideoChatMin(true);
    const saved = JSON.parse(localStorage.getItem('baocut.shell')!) as { state: Record<string, unknown> };
    expect(saved.state.videoChatMin).toBe(true);
    expect(saved.state.videoChats).toBeUndefined();
    useShell.getState().setVideoChatMin(false);
    useShell.getState().setVideoChat('p1/b.baocut', null);
  });

  it('读回的最小化不是布尔值就丢掉', () => {
    expect(migrateShell({ videoChatMin: 'yes' }, 4)).toEqual({ draftAccessModes: {} });
    expect(migrateShell({ videoChatMin: true }, 4)).toEqual({ draftAccessModes: {}, videoChatMin: true });
    expect(migrateShell({ spaceGroup: 'none', spaceSort: 'size' }, 5)).toEqual({ draftAccessModes: {}, spaceGroup: 'none', spaceSort: 'size' });
    expect(migrateShell({ spaceGroup: 'folder', spaceSort: 'mood' }, 5)).toEqual({ draftAccessModes: {} });
  });
});

describe('本机界面状态的迁移', () => {
  it('2 → 3：旧的自主模式丢掉，草稿上的访问模式只留认识的', () => {
    expect(migrateShell({ drafts: { a: 'hi' }, autonomy: { a: 'authorized' } }, 2)).toEqual({ drafts: { a: 'hi' }, draftAccessModes: {} });
    expect(migrateShell({ draftAccessModes: { a: 'auto', b: 'controlled', c: 3 } }, 3)).toEqual({ draftAccessModes: { a: 'auto' } });
  });

  it('3 → 4：旧数据里没有 Agent 选择与排队，取默认；有的逐条校验', () => {
    expect(migrateShell({ drafts: { a: 'hi' }, draftAccessModes: { a: 'ask' } }, 3)).toEqual({ drafts: { a: 'hi' }, draftAccessModes: { a: 'ask' } });
    const queued = { id: 'q1', text: '下一步', attachments: [], queuedAt: '2026-10-03T00:00:00Z' };
    expect(
      migrateShell(
        {
          draftAgents: { new: { driverId: 'codex', model: null, effort: 'high' }, p1: { driverId: 'Not Valid' }, p2: 'claude' },
          queues: { c1: [queued, { id: 'bad' }], c2: [{ text: 'x' }], c3: 'oops' },
        },
        3,
      ),
    ).toEqual({ draftAccessModes: {}, draftAgents: { new: { driverId: 'codex', model: null, effort: 'high' } }, queues: { c1: [queued] } });
    expect(migrateShell({ draftAgents: null, queues: [] }, 3)).toEqual({ draftAccessModes: {}, draftAgents: {}, queues: {} });
  });

  it('4 → 5：全局的收起 / 最大化丢掉，按工作区的视图只留有效的', () => {
    expect(migrateShell({ drafts: { a: 'hi' }, workspaceHidden: true, workspaceFull: true }, 4)).toEqual({ drafts: { a: 'hi' }, draftAccessModes: {} });
    expect(
      migrateShell(
        { views: { c1: { hidden: true }, c2: { hidden: false, full: false }, c3: 'x', new: { full: true, hidden: 'yes' }, 'new:p1': null } },
        4,
      ),
    ).toEqual({ draftAccessModes: {}, views: { c1: { hidden: true, full: false }, new: { hidden: false, full: true } } });
    expect(migrateShell({ views: [] }, 5)).toEqual({ draftAccessModes: {}, views: {} });
  });

  it('读回 v3 的本机状态：原有的照用，新字段是空的，写回时是 v5', async () => {
    localStorage.setItem(
      'baocut.shell',
      JSON.stringify({ state: { drafts: { new: '草稿' }, draftAccessModes: { new: 'auto' }, sidebarWidth: 300 }, version: 3 }),
    );
    await useShell.persist.rehydrate();
    const s = useShell.getState();
    expect(s.drafts).toEqual({ new: '草稿' });
    expect(s.draftAccessModes).toEqual({ new: 'auto' });
    expect(s.sidebarWidth).toBe(300);
    expect(s.draftAgents).toEqual({});
    expect(s.queues).toEqual({});
    s.setDraftAgent('new', { driverId: 'claude', model: 'opus' });
    const saved = JSON.parse(localStorage.getItem('baocut.shell')!) as { version: number; state: Record<string, unknown> };
    expect(saved.version).toBe(5);
    expect(saved.state.draftAgents).toEqual({ new: { driverId: 'claude', model: 'opus' } });
    expect(saved.state.views).toEqual({});
  });
});

describe('草稿上的 Agent 选择与排队', () => {
  beforeEach(() => useShell.setState({ draftAgents: {}, queues: {} }));

  it('setDraftAgent 记下或清掉一个草稿的选择', () => {
    useShell.getState().setDraftAgent('p1', { driverId: 'codex' });
    expect(useShell.getState().draftAgents).toEqual({ p1: { driverId: 'codex' } });
    useShell.getState().setDraftAgent('p1', null);
    expect(useShell.getState().draftAgents).toEqual({});
  });

  it('setQueue 按最新的队列改，改空了就删掉这条会话', () => {
    const item = (id: string) => ({ id, text: id, attachments: [], queuedAt: '2026-10-03T00:00:00Z' });
    useShell.getState().setQueue('c1', (q) => [...q, item('a')]);
    useShell.getState().setQueue('c1', (q) => [...q, item('b')]);
    expect(useShell.getState().queues.c1!.map((m) => m.id)).toEqual(['a', 'b']);
    useShell.getState().setQueue('c1', () => []);
    expect(useShell.getState().queues).toEqual({});
  });
});

it('候选图切换原位替换文件标签，去重并同步路由', () => {
  const a = { kind: 'file' as const, target: { conversationId: 'c1', path: 'a.png' } };
  const b = { kind: 'file' as const, target: { conversationId: 'c1', path: 'b.png' } };
  const other = { kind: 'files' as const };
  useShell.setState({ route: { tab: 'home', conversationId: 'c1', projectId: null, pane: a }, workspaces: { c1: { tabs: [other, a, b], active: itemKey(a) } } });
  useShell.getState().replaceFilePane(itemKey(a), b.target);
  expect(useShell.getState().workspaces.c1).toMatchObject({ tabs: [other, b], active: itemKey(b) });
  expect(useShell.getState().route).toMatchObject({ pane: b });
});

it('已发送附件的文件标签保留会话权限定位及显示名称',()=>{
  const route = {tab:'home' as const,conversationId:'c1',projectId:null,pane:{kind:'file' as const,target:{conversationId:'c1',attachmentId:'att_a'},name:'报告.pdf'}};
  expect(parseHref(hrefFor(route))).toEqual(route);
});
