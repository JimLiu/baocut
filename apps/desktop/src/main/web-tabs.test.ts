import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({ handlers: new Map<string, Function>(), listeners: new Map<string, Function>(), views: [] as any[], owner: null as any,
  session: null as any, partitions: new Map<string, any>(), openExternal: vi.fn(async () => {}) }));
vi.mock('electron', () => ({
  ipcMain: { handle: (key: string, fn: Function) => env.handlers.set(key, fn), on: (key: string, fn: Function) => env.listeners.set(key, fn) },
  BrowserWindow: { fromWebContents: (wc: any) => wc === env.owner.webContents ? env.owner : null, getAllWindows: () => [env.owner] },
  WebContentsView: class { webContents = makeContents(); setVisible = vi.fn(); setBounds = vi.fn(); options: any; constructor(options: any) { this.options = options; env.views.push(this); } },
  session: { fromPartition: (name: string) => {
    if (name === 'persist:web') return env.session;
    const ses = makeSession(); env.partitions.set(name, ses); return ses;
  } }, shell: { openExternal: env.openExternal },
}));
import { installWebTabs, type WebTabs } from './web-tabs.ts';
import { ParkingLot } from './browser-host/parking.ts';
import { nativeWebShortcut, parseDeviceSize, parseFindRequest } from './web-policy.ts';

function makeContents() {
  let request = 0;
  return Object.assign(new EventEmitter(), {
    mainFrame: { parent: null }, destroyed: false, isDestroyed() { return this.destroyed; }, getURL: () => 'https://example.com/', getTitle: () => 'Example', isLoading: () => false,
    navigationHistory: { canGoBack: () => true, canGoForward: () => false, goBack: vi.fn(), goForward: vi.fn() },
    send: vi.fn(), close: vi.fn(function (this: any) { this.destroyed = true; this.emit('destroyed'); }), setWindowOpenHandler: vi.fn(), setZoomFactor: vi.fn(), loadURL: vi.fn(async () => {}),
    reload: vi.fn(), reloadIgnoringCache: vi.fn(), stop: vi.fn(), enableDeviceEmulation: vi.fn(), disableDeviceEmulation: vi.fn(),
    findInPage: vi.fn(() => ++request), stopFindInPage: vi.fn(), focus: vi.fn(),
  });
}
function makeSession() {
  return Object.assign(new EventEmitter(), { setPermissionRequestHandler: vi.fn(), setPermissionCheckHandler: vi.fn(), setDevicePermissionHandler: vi.fn(),
    webRequest: { onBeforeRequest: vi.fn() }, setUserAgent: vi.fn(), getUserAgent: () => 'Chrome/140', clearStorageData: vi.fn(async () => {}), clearCache: vi.fn(async () => {}), clearAuthCache: vi.fn(async () => {}),
    closeAllConnections: vi.fn(async () => {}), clearHostResolverCache: vi.fn(async () => {}) });
}
const event = () => ({ sender: env.owner.webContents, senderFrame: env.owner.webContents.mainFrame });
const invoke = (name: string, ...args: unknown[]) => env.handlers.get(`baocut:web-${name}`)!(event(), ...args);
const send = (name: string, ...args: unknown[]) => env.listeners.get(`baocut:web-${name}`)!(event(), ...args);

beforeEach(() => {
  env.views = []; env.handlers.clear(); env.listeners.clear(); env.openExternal.mockClear();
  env.owner = Object.assign(new EventEmitter(), { webContents: makeContents(), contentView: { addChildView: vi.fn(), removeChildView: vi.fn() }, isDestroyed: () => false,
    visible: true, minimized: false, isVisible() { return this.visible; }, isMinimized() { return this.minimized; } });
  env.session = makeSession();
  env.partitions.clear();
  installWebTabs({ appOrigins: ['http://localhost:5173'] });
});

describe('原生浏览器能力', () => {
  it('原生文档就绪前不调用设备模拟或查找清理，跨页导航后重新等待就绪', () => {
    const id = invoke('create'), wc = env.views[0].webContents;
    send('viewport', id, null); send('find-stop', id);
    send('bounds', id, { x: 0, y: 0, width: 390, height: 844 });
    send('viewport', id, { width: 390, height: 844 });
    expect(wc.disableDeviceEmulation).not.toHaveBeenCalled();
    expect(wc.enableDeviceEmulation).not.toHaveBeenCalled();
    expect(wc.stopFindInPage).not.toHaveBeenCalled();
    wc.emit('dom-ready'); expect(wc.enableDeviceEmulation).toHaveBeenCalledOnce();
    wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    send('bounds', id, { x: 0, y: 0, width: 390, height: 844 });
    expect(wc.enableDeviceEmulation).toHaveBeenCalledOnce();
    wc.emit('dom-ready'); expect(wc.enableDeviceEmulation).toHaveBeenCalledTimes(2);
  });
  it('查找只接受当前请求的结果；停止后忽略在途结果', () => {
    const id = invoke('create'), wc = env.views[0].webContents;
    wc.emit('dom-ready');
    send('find', id, { query: '字幕' });
    expect(wc.findInPage).toHaveBeenLastCalledWith('字幕', { forward: true, findNext: true });
    send('find', id, { query: 'caption', next: true, forward: false });
    expect(wc.findInPage).toHaveBeenLastCalledWith('caption', { forward: false, findNext: false });
    wc.emit('found-in-page', {}, { requestId: 1, activeMatchOrdinal: 9, matches: 10 });
    expect(env.owner.webContents.send.mock.lastCall[1].find).toEqual({ query: 'caption', active: 0, matches: 0 });
    wc.emit('found-in-page', {}, { requestId: 2, activeMatchOrdinal: 2, matches: 3 });
    expect(env.owner.webContents.send.mock.lastCall[1].find).toEqual({ query: 'caption', active: 2, matches: 3 });
    send('find-stop', id);
    wc.emit('found-in-page', {}, { requestId: 2, activeMatchOrdinal: 2, matches: 3 });
    expect(env.owner.webContents.send.mock.lastCall[1].find.matches).toBe(0);
  });
  it('真实忽略缓存刷新、视口模拟、原生网页快捷键；子框架不能控制视图', () => {
    const id = invoke('create'), wc = env.views[0].webContents;
    wc.emit('dom-ready');
    send('reload', id, true); expect(wc.reloadIgnoringCache).toHaveBeenCalledOnce();
    send('bounds', id, { x: 100, y: 200, width: 390, height: 844 });
    send('viewport', id, { width: 390, height: 844 });
    expect(wc.enableDeviceEmulation).toHaveBeenLastCalledWith(expect.objectContaining({ viewSize: { width: 390, height: 844 }, scale: 1 }));
    send('viewport', id, { width: 1, height: 1 }); expect(wc.enableDeviceEmulation).toHaveBeenCalledTimes(1);
    send('viewport', id, null); expect(wc.disableDeviceEmulation).toHaveBeenCalled();
    const preventDefault = vi.fn();
    wc.emit('before-input-event', { preventDefault }, { type: 'keyDown', key: 'f', code: 'KeyF', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false });
    expect(env.owner.webContents.send).toHaveBeenLastCalledWith('baocut:web-shortcut', { id, action: 'find' });
    env.listeners.get('baocut:web-reload')!({ sender: env.owner.webContents, senderFrame: { parent: {} } }, id, true);
    expect(wc.reloadIgnoringCache).toHaveBeenCalledOnce();
  });
  it('弹窗和权限拒绝有状态提示，关闭标签销毁原生视图', () => {
    const id = invoke('create'), wc = env.views[0].webContents;
    wc.emit('dom-ready');
    expect(wc.setWindowOpenHandler.mock.lastCall[0]({ url: 'https://example.org/' })).toEqual({ action: 'deny' });
    expect(env.openExternal).not.toHaveBeenCalled();
    expect(env.owner.webContents.send.mock.lastCall[1].notice.kind).toBe('popup');
    const cb = vi.fn(); env.session.setPermissionRequestHandler.mock.lastCall[0](wc, 'camera', cb);
    expect(cb).toHaveBeenCalledWith(false);
    expect(env.owner.webContents.send.mock.lastCall[1].notice.kind).toBe('permission');
    send('destroy', id); expect(wc.close).toHaveBeenCalledOnce();
  });
  it('跨平台输入和尺寸参数严格校验', () => {
    expect(parseDeviceSize({ width: Infinity, height: 400 })).toBeNull();
    expect(parseFindRequest({ query: 'x'.repeat(4097) })).toBeNull();
    expect(nativeWebShortcut({ key: 'r', meta: false, control: true, alt: false, shift: true }, false)).toBe('force-reload');
  });
});

function childWindow(): any {
  return Object.assign(new EventEmitter(), { webContents: makeContents(), destroyed: false, isDestroyed() { return this.destroyed; },
    setTitle: vi.fn(), destroy: vi.fn(function (this: any) { this.destroyed = true; this.emit('closed'); }) });
}

describe('页面想另开窗口（§7 三种）', () => {
  const open = (wc: any, details: Record<string, unknown>) => wc.setWindowOpenHandler.mock.lastCall[0]({ disposition: 'foreground-tab', features: '', frameName: '', ...details });
  const listening = (on: boolean) => env.listeners.get('baocut:web-new-tab-listening')!(event(), on);
  const sentNewTab = () => env.owner.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'baocut:web-new-tab');
  const notices = () => env.owner.webContents.send.mock.calls.filter((c: any[]) => c[0] === 'baocut:web-state' && c[1].notice?.kind === 'popup').length;
  let now = 1_000_000;
  beforeEach(() => {
    now += 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });

  it('普通的新标签交给挂了监听的界面，不开窗口；没人接时照旧提示', () => {
    const id = invoke('create'), wc = env.views[0].webContents;
    expect(open(wc, { url: 'https://example.org/a' })).toEqual({ action: 'deny' });
    expect(sentNewTab()).toEqual([]);
    expect(notices()).toBe(1);
    listening(true);
    now += 2_000;
    expect(open(wc, { url: 'https://example.org/b', features: 'noopener,noreferrer' })).toEqual({ action: 'deny' });
    expect(sentNewTab()).toEqual([['baocut:web-new-tab', { id, url: 'https://example.org/b' }]]);
    expect(notices()).toBe(1);
    // 界面重新加载：监听作废，等它再挂。
    env.owner.webContents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    now += 2_000;
    open(wc, { url: 'https://example.org/c' });
    expect(sentNewTab()).toHaveLength(1);
    expect(notices()).toBe(2);
    listening(true);
    listening(false);
    now += 2_000;
    open(wc, { url: 'https://example.org/d' });
    expect(sentNewTab()).toHaveLength(1);
  });

  it('不过地址规则的什么都不开、不提示；弹得太密的拦下并提示；临时标签不开', () => {
    invoke('create');
    const wc = env.views[0].webContents;
    listening(true);
    expect(open(wc, { url: 'file:///etc/passwd' })).toEqual({ action: 'deny' });
    expect(open(wc, { url: 'http://127.0.0.1:8080/' })).toEqual({ action: 'deny' });
    expect(sentNewTab()).toEqual([]);
    expect(notices()).toBe(0);
    open(wc, { url: 'https://example.org/1' });
    open(wc, { url: 'https://example.org/2' });
    expect(sentNewTab()).toHaveLength(1);
    expect(notices()).toBe(1);
  });

  it('智能体动作期间的交给宿主记下，不开、不提示', () => {
    const tabs = installWebTabs({ appOrigins: [] });
    const seen: string[] = [];
    tabs.onPopup((_id, url) => (seen.push(url), true));
    invoke('create');
    const wc = env.views.at(-1).webContents;
    listening(true);
    expect(open(wc, { url: 'https://example.org/x', features: 'width=400,height=500' })).toEqual({ action: 'deny' });
    expect(seen).toEqual(['https://example.org/x']);
    expect(sentNewTab()).toEqual([]);
    expect(notices()).toBe(0);
  });

  it('带窗口特性、命名目标或表单提交的开成一个子窗口：同样的沙箱、里面不再弹、导航守规则、标题带主机名、随标签关闭', () => {
    const tabs = installWebTabs({ appOrigins: [], showChildWindows: false });
    const id = invoke('create'), wc = env.views.at(-1).webContents;
    const allowed = open(wc, { url: 'https://accounts.example/oauth', features: 'popup,width=480,height=640', disposition: 'new-window' });
    expect(allowed).toMatchObject({ action: 'allow', outlivesOpener: false, overrideBrowserWindowOptions: { show: false, title: 'accounts.example', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } } });
    expect(allowed.overrideBrowserWindowOptions.webPreferences).not.toHaveProperty('preload');
    const child = childWindow();
    wc.emit('did-create-window', child);
    // 同时只留一个：再要一个拒绝并提示。
    now += 2_000;
    expect(open(wc, { url: 'https://accounts.example/again', frameName: 'login' })).toEqual({ action: 'deny' });
    expect(notices()).toBe(1);
    expect(child.webContents.setWindowOpenHandler.mock.lastCall[0]({ url: 'https://ads.example/' })).toEqual({ action: 'deny' });
    const blocked = { url: 'http://localhost:3000/', isMainFrame: true, preventDefault: vi.fn() };
    child.webContents.emit('will-navigate', blocked);
    expect(blocked.preventDefault).toHaveBeenCalled();
    const fine = { url: 'https://accounts.example/consent', isMainFrame: true, preventDefault: vi.fn() };
    child.webContents.emit('will-redirect', fine);
    expect(fine.preventDefault).not.toHaveBeenCalled();
    child.webContents.getURL = () => 'https://accounts.example/oauth';
    child.webContents.getTitle = () => 'Sign in';
    const titled = { preventDefault: vi.fn() };
    child.emit('page-title-updated', titled, 'Sign in');
    expect(titled.preventDefault).toHaveBeenCalled();
    expect(child.setTitle).toHaveBeenLastCalledWith('accounts.example — Sign in');
    tabs.destroy(id);
    expect(child.destroy).toHaveBeenCalledOnce();
  });

  it('子窗口关掉后可以再开；表单提交与命名目标也算子窗口；没在显示的标签不开', () => {
    installWebTabs({ appOrigins: [], showChildWindows: false });
    invoke('create');
    const wc = env.views.at(-1).webContents;
    expect(open(wc, { url: 'https://pay.example/', postBody: { data: [] } }).action).toBe('allow');
    const child = childWindow();
    wc.emit('did-create-window', child);
    child.destroy();
    now += 2_000;
    expect(open(wc, { url: 'https://pay.example/2', frameName: 'checkout' }).action).toBe('allow');
    const tabs = installWebTabs({ appOrigins: [], showChildWindows: false, parking: parkingLot().lot });
    const agentTab = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    expect(open(env.views.at(-1).webContents, { url: 'https://accounts.example/', features: 'width=400' })).toEqual({ action: 'deny' });
    expect(tabs.state(agentTab)).not.toBeNull();
  });
});

function parkingLot() {
  const parked = new Set<unknown>();
  const lot = new ParkingLot(() => ({ contentView: { addChildView: (v: unknown) => parked.add(v), removeChildView: (v: unknown) => parked.delete(v) }, isDestroyed: () => false, destroy: () => {} }));
  return { lot, parked };
}

describe('网页标签表（浏览器宿主用）', () => {
  let tabs: WebTabs;
  let parked: Set<unknown>;
  beforeEach(() => {
    const parking = parkingLot();
    parked = parking.parked;
    tabs = installWebTabs({ appOrigins: [], parking: parking.lot });
  });

  it('网页视图不抢焦点、不在后台节流', () => {
    invoke('create');
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    for (const view of env.views) expect(view.options.webPreferences).toMatchObject({ focusOnNavigation: false, backgroundThrottling: false, sandbox: true });
  });

  it('每个窗口 24 个只数用户的标签', () => {
    for (let i = 0; i < 3; i++) tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    for (let i = 0; i < 24; i++) invoke('create');
    expect(() => invoke('create')).toThrow();
    expect(tabs.list()).toHaveLength(27);
  });

  it('匿名标签各用一个内存分区，规则与 persist:web 相同；不能接过、不能显示；关掉时清空', async () => {
    const user = tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    const a = tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    const b = tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    expect(() => tabs.create({ owner: { agent: 'c1' }, ephemeral: false, anonymous: true })).toThrow();
    const names = [...env.partitions.keys()];
    expect(names).toHaveLength(2);
    for (const name of names) expect(name.startsWith('persist:')).toBe(false);
    expect(env.views[0].options.webPreferences.session).toBe(env.session);
    const [sa, sb] = names.map((n) => env.partitions.get(n));
    expect(env.views[1].options.webPreferences.session).toBe(sa);
    expect(env.views[2].options.webPreferences.session).toBe(sb);
    for (const ses of [env.session, sa, sb]) {
      expect(ses.setPermissionRequestHandler).toHaveBeenCalledOnce();
      expect(ses.setPermissionCheckHandler).toHaveBeenCalledOnce();
      expect(ses.setDevicePermissionHandler).toHaveBeenCalledOnce();
      expect(ses.webRequest.onBeforeRequest).toHaveBeenCalledOnce();
      expect(ses.setUserAgent).toHaveBeenCalledWith(expect.stringContaining('Chrome/140'));
      expect(ses.listenerCount('will-download')).toBe(1);
    }
    expect(() => invoke('adopt', a)).toThrow();
    tabs.showInWindow(a, env.owner, { x: 0, y: 0, width: 100, height: 100 });
    expect(env.owner.contentView.addChildView).not.toHaveBeenCalled();
    tabs.destroy(a);
    await new Promise((r) => setTimeout(r, 0));
    expect(sa.clearStorageData).toHaveBeenCalledOnce();
    expect(sa.clearCache).toHaveBeenCalledOnce();
    expect(sb.clearStorageData).not.toHaveBeenCalled();
    tabs.destroy(user);
    await new Promise((r) => setTimeout(r, 0));
    expect(env.session.clearStorageData).not.toHaveBeenCalled();
    expect(tabs.list().map((t) => t.id)).toEqual([b]);
  });

  it('reuses an anonymous partition only after its clear finished, never for two live tabs, and never after a failed clear', async () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));
    const sessionOf = (index: number) => env.views[index].options.webPreferences.session;
    const a = tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    const [sa, sb] = [sessionOf(0), sessionOf(1)];
    expect(sa).not.toBe(sb);
    // 清空还没完：新标签拿新的分区。
    let finish!: () => void;
    sa.clearCache.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)));
    tabs.destroy(a);
    await flush();
    const c = tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    const sc = sessionOf(2);
    expect([sa, sb]).not.toContain(sc);
    finish();
    await flush();
    expect(sa.closeAllConnections).toHaveBeenCalledOnce();
    expect(sa.clearHostResolverCache).toHaveBeenCalledOnce();
    // 清空完了：下一个标签重用它，规则不再装一次。
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    expect(sessionOf(3)).toBe(sa);
    expect(sa.listenerCount('will-download')).toBe(1);
    expect(sa.setPermissionRequestHandler).toHaveBeenCalledOnce();
    expect(env.partitions.size).toBe(3);
    // 清空失败：丢掉，不再重用。
    sc.clearStorageData.mockImplementationOnce(async () => { throw new Error('nope'); });
    tabs.destroy(c);
    await flush();
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true, anonymous: true });
    expect(sessionOf(4)).not.toBe(sc);
    expect(env.partitions.size).toBe(4);
  });

  it('智能体的标签放在停放窗口里，状态带归属、临时、显示过与碰过', () => {
    const changes: string[] = [];
    tabs.onChange((id) => changes.push(id));
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    expect(parked.has(env.views[0])).toBe(true);
    expect(tabs.state(id)).toMatchObject({ tab: id, owner: { agent: 'c1' }, ephemeral: true, shown: false, touched: false, loading: false });
    env.views[0].webContents.emit('input-event', {}, { type: 'mouseMove' });
    expect(tabs.state(id)!.touched).toBe(false);
    env.views[0].webContents.emit('input-event', {}, { type: 'mouseDown' });
    expect(tabs.state(id)!.touched).toBe(true);
    expect(changes).toContain(id);
  });

  it('窗口关掉或界面重新加载：用户的标签销毁，智能体的标签回到停放窗口', () => {
    const user = invoke('create');
    const mine = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const shown = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    tabs.showInWindow(shown, env.owner, { x: 0, y: 0, width: 400, height: 300 });
    expect(parked.has(env.views[2])).toBe(false);
    expect(env.owner.contentView.addChildView).toHaveBeenCalledWith(env.views[2]);
    env.owner.webContents.emit('did-navigate');
    expect(tabs.state(user)).toBeNull();
    expect(env.views[0].webContents.close).toHaveBeenCalled();
    expect(tabs.state(mine)).not.toBeNull();
    expect(tabs.state(shown)).not.toBeNull();
    expect(parked.has(env.views[2])).toBe(true);
  });

  it('用户的标签不在绘制时借去停放，界面再显示时挪回窗口（窗口最小化时等它恢复）', () => {
    const id = invoke('create');
    const view = env.views[0];
    send('bounds', id, { x: 10, y: 20, width: 300, height: 200 });
    tabs.ensurePainting(id);
    expect(parked.has(view)).toBe(true);
    expect(env.owner.contentView.removeChildView).toHaveBeenCalledWith(view);
    env.owner.minimized = true;
    send('visible', id, true);
    expect(parked.has(view)).toBe(true);
    expect(tabs.state(id)!.shown).toBe(true);
    env.owner.minimized = false;
    env.owner.emit('restore');
    expect(parked.has(view)).toBe(false);
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 10, y: 20, width: 300, height: 200 });
    // 显示着、窗口看得见：不用挪。
    tabs.ensurePainting(id);
    expect(parked.has(view)).toBe(false);
  });

  it('关掉的标签从表里去掉并通知', () => {
    const removed: string[] = [];
    tabs.onRemoved((id) => removed.push(id));
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    tabs.destroy(id);
    expect(removed).toEqual([id]);
    expect(tabs.contents(id)).toBeNull();
    expect(parked.size).toBe(0);
  });

  it('界面接过智能体的标签：只认归智能体、不是临时、还在的；之后位置与可见性照用户标签走，藏起来、放手都回停放窗口', async () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const temp = tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    const user = invoke('create');
    const view = env.views[0];
    expect(() => invoke('adopt', temp)).toThrow();
    expect(() => invoke('adopt', user)).toThrow();
    expect(() => invoke('adopt', 'web_9_nope')).toThrow();
    expect(() => invoke('adopt', 42)).toThrow();
    // 子框架不行。
    expect(() => env.handlers.get('baocut:web-adopt')!({ sender: env.owner.webContents, senderFrame: { parent: {} } }, id)).toThrow();
    // 接过来之前，这个窗口够不着它。
    send('visible', id, true);
    expect(parked.has(view)).toBe(true);
    expect(tabs.state(id)!.shown).toBe(false);

    expect(invoke('adopt', id)).toBe(id);
    expect(parked.has(view)).toBe(true);
    expect(env.owner.webContents.send).toHaveBeenLastCalledWith('baocut:web-state', expect.objectContaining({ id }));
    send('bounds', id, { x: 10, y: 20, width: 300, height: 200 });
    send('visible', id, true);
    expect(parked.has(view)).toBe(false);
    expect(env.owner.contentView.addChildView).toHaveBeenCalledWith(view);
    expect(view.setBounds).toHaveBeenLastCalledWith({ x: 10, y: 20, width: 300, height: 200 });
    expect(tabs.state(id)!.shown).toBe(true);
    send('zoom', id, 150);
    expect(view.webContents.setZoomFactor).toHaveBeenLastCalledWith(1.5);
    send('back', id);
    expect(view.webContents.navigationHistory.goBack).toHaveBeenCalled();

    // 换了标签：藏起来就回停放窗口（藏在窗口里的视图不绘制）。
    send('visible', id, false);
    expect(parked.has(view)).toBe(true);
    expect(env.owner.contentView.removeChildView).toHaveBeenCalledWith(view);
    send('visible', id, true);
    expect(parked.has(view)).toBe(false);
    // 标签视图卸下：放手，回停放窗口，不销毁；之后这个窗口够不着它。
    send('release', id);
    expect(parked.has(view)).toBe(true);
    expect(tabs.state(id)).not.toBeNull();
    send('visible', id, true);
    expect(parked.has(view)).toBe(true);
    // 放手只对智能体的标签：用户的标签不受影响。
    send('release', user);
    expect(tabs.state(user)).not.toBeNull();
  });

  it('接过来的标签：界面重新加载回停放窗口不销毁，用户在标签条里关掉才销毁', () => {
    const removed: string[] = [];
    tabs.onRemoved((t) => removed.push(t));
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const view = env.views[0];
    invoke('adopt', id);
    send('visible', id, true);
    expect(parked.has(view)).toBe(false);
    env.owner.webContents.emit('did-navigate');
    expect(parked.has(view)).toBe(true);
    expect(tabs.state(id)).not.toBeNull();
    invoke('adopt', id);
    send('destroy', id);
    expect(tabs.state(id)).toBeNull();
    expect(removed).toEqual([id]);
  });

  it('窗口最小化时不挪进去，恢复后再挪', () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const view = env.views[0];
    invoke('adopt', id);
    env.owner.minimized = true;
    send('visible', id, true);
    expect(parked.has(view)).toBe(true);
    env.owner.minimized = false;
    env.owner.emit('restore');
    expect(parked.has(view)).toBe(false);
    env.owner.emit('minimize');
    expect(parked.has(view)).toBe(true);
  });

  it('browser_open 带 show：只为智能体的非临时标签告诉各个窗口', () => {
    const shown = tabs.create({ owner: { agent: 'c1' }, ephemeral: false, show: true });
    expect(env.owner.webContents.send).toHaveBeenCalledWith('baocut:web-show-request', { tab: shown, conversationId: 'c1' });
    env.owner.webContents.send.mockClear();
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true, show: true });
    tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    expect(env.owner.webContents.send).not.toHaveBeenCalledWith('baocut:web-show-request', expect.anything());
  });
});

describe('网页标签表：智能体操作页面（§7）', () => {
  let tabs: WebTabs;
  beforeEach(() => {
    tabs = installWebTabs({ appOrigins: [], parking: parkingLot().lot });
  });

  it('只有用户的标签用原生对话框', () => {
    invoke('create');
    tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    expect(env.views.map((view) => view.options.webPreferences.disableDialogs)).toEqual([false, true, true]);
  });

  it('宿主发输入期间不算碰过、按键不当成应用快捷键；计数配对', () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const wc = env.views[0].webContents;
    wc.emit('dom-ready');
    tabs.agentInput(id, true);
    tabs.agentInput(id, true);
    tabs.agentInput(id, false);
    wc.emit('input-event', {}, { type: 'mouseDown' });
    expect(tabs.state(id)!.touched).toBe(false);
    tabs.agentInput(id, false);
    tabs.agentInput(id, false);
    wc.emit('input-event', {}, { type: 'mouseDown' });
    expect(tabs.state(id)!.touched).toBe(true);

    // 快捷键只在有窗口的标签上起作用：用用户的标签看。
    const user = invoke('create');
    const uwc = env.views[1].webContents;
    uwc.emit('dom-ready');
    const findKey = { type: 'keyDown', key: 'f', code: 'KeyF', meta: process.platform === 'darwin', control: process.platform !== 'darwin', alt: false, shift: false };
    tabs.agentInput(user, true);
    const held = vi.fn();
    uwc.emit('before-input-event', { preventDefault: held }, findKey);
    expect(held).not.toHaveBeenCalled();
    tabs.agentInput(user, false);
    const free = vi.fn();
    uwc.emit('before-input-event', { preventDefault: free }, findKey);
    expect(free).toHaveBeenCalledOnce();
  });

  it('动作期间另开的窗口照样不开：过了地址检查的交给宿主，认领了就不提示；没人认领照旧提示', () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const user = invoke('create');
    const uwc = env.views[1].webContents;
    uwc.emit('dom-ready');
    let claim = true;
    const seen: [string, string][] = [];
    tabs.onPopup((tab, url) => (seen.push([tab, url]), claim));
    const open = (wc: any, url: string) => wc.setWindowOpenHandler.mock.lastCall[0]({ url });
    expect(open(env.views[0].webContents, 'https://docs.example/a')).toEqual({ action: 'deny' });
    expect(open(env.views[0].webContents, 'file:///etc/passwd')).toEqual({ action: 'deny' });
    expect(seen).toEqual([[id, 'https://docs.example/a']]);
    const notices = () => env.owner.webContents.send.mock.calls.filter((c: any[]) => c[1]?.notice?.kind === 'popup').length;
    expect(open(uwc, 'https://docs.example/b')).toEqual({ action: 'deny' });
    expect(notices()).toBe(0);
    claim = false;
    expect(open(uwc, 'https://docs.example/c')).toEqual({ action: 'deny' });
    expect(notices()).toBe(1);
    expect(seen.map(([tab]) => tab)).toEqual([id, user, user]);
  });

});

function downloadItem(url: string, filename: string, total = 10) {
  return Object.assign(new EventEmitter(), {
    savePath: '', received: 0, getURL: () => url, getFilename: () => filename, getTotalBytes: () => total, getReceivedBytes() { return this.received; },
    setSavePath: vi.fn(function (this: any, file: string) { this.savePath = file; }),
    cancel: vi.fn(function (this: any) { this.emit('done', {}, 'cancelled'); }),
    finish(this: any, bytes: number) { this.received = bytes; fs.mkdirSync(path.dirname(this.savePath), { recursive: true }); fs.writeFileSync(this.savePath, 'x'.repeat(bytes)); this.emit('done', {}, 'completed'); },
  });
}

describe('网页标签里的下载（§7）', () => {
  let root: string, downloads: string, temp: string, tabs: WebTabs;
  const willDownload = (item: any, wc: any) => {
    const ev = { preventDefault: vi.fn() };
    env.session.emit('will-download', ev, item, wc);
    return ev;
  };
  const lastNotice = () => env.owner.webContents.send.mock.calls.filter((c: any[]) => c[0] === 'baocut:web-state').at(-1)?.[1].notice;
  let now = 2_000_000;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-web-dl-'));
    downloads = path.join(root, 'Downloads');
    temp = path.join(root, 'agent');
    tabs = installWebTabs({ appOrigins: [], parking: parkingLot().lot, downloadsDirectory: () => downloads, agentDownloadsRoot: temp });
    now += 10_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });

  it('saves a download the agent action claimed into its own temp folder and reports the bytes', async () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const wc = env.views.at(-1).webContents;
    const runs: any[] = [];
    tabs.onDownload((tab, run) => (tab === id ? (runs.push(run), true) : false));
    const item = downloadItem('https://example.com/r.csv', '../../r.csv');
    const ev = willDownload(item, wc);
    expect(ev.preventDefault).not.toHaveBeenCalled();
    expect(path.dirname(path.dirname(item.savePath))).toBe(temp);
    expect(path.basename(item.savePath)).toBe('r.csv');
    item.finish(12);
    expect(await runs[0].done).toEqual({ filename: 'r.csv', url: 'https://example.com/r.csv', path: item.savePath, bytes: 12 });
    expect(fs.readFileSync(item.savePath, 'utf8')).toBe('x'.repeat(12));
    expect(env.openExternal).not.toHaveBeenCalled();
    // 退出时整个临时目录删掉。
    tabs.dispose();
    expect(fs.existsSync(temp)).toBe(false);
  });

  it('refuses an oversize agent download by its total size or by the bytes received, and removes the folder', async () => {
    const id = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const wc = env.views.at(-1).webContents;
    const runs: any[] = [];
    tabs.onDownload((tab, run) => (tab === id ? (runs.push(run), true) : false));
    const big = downloadItem('https://example.com/big.iso', 'big.iso', 300 * 1024 * 1024);
    willDownload(big, wc);
    expect(big.cancel).toHaveBeenCalledOnce();
    expect(await runs[0].done).toEqual({ filename: 'big.iso', url: 'https://example.com/big.iso', error: 'too-large' });
    expect(fs.existsSync(path.dirname(big.savePath))).toBe(false);
    const unknown = downloadItem('https://example.com/stream.bin', 'stream.bin', 0);
    willDownload(unknown, wc);
    expect(unknown.cancel).not.toHaveBeenCalled();
    unknown.received = 201 * 1024 * 1024;
    unknown.emit('updated', {}, 'progressing');
    expect(await runs[1].done).toMatchObject({ error: 'too-large' });
    // 动作做完时被宿主以 timeout 取消。
    const slow = downloadItem('https://example.com/slow.bin', 'slow.bin');
    willDownload(slow, wc);
    runs[2].cancel('timeout');
    expect(await runs[2].done).toMatchObject({ filename: 'slow.bin', error: 'timeout' });
  });

  it('saves a user download into the downloads directory without overwriting, with notices carrying the path', () => {
    const id = invoke('create'), wc = env.views.at(-1).webContents;
    fs.mkdirSync(downloads, { recursive: true });
    fs.writeFileSync(path.join(downloads, 'report.pdf'), 'old');
    const first = downloadItem('https://example.com/report.pdf', 'report.pdf');
    willDownload(first, wc);
    expect(first.savePath).toBe(path.join(downloads, 'report (1).pdf'));
    expect(lastNotice()).toMatchObject({ kind: 'downloading', filename: 'report (1).pdf' });
    // 同名的第二个还没下完的第一个也不撞。
    now += 2_000;
    const second = downloadItem('https://example.com/report.pdf', 'report.pdf');
    willDownload(second, wc);
    expect(second.savePath).toBe(path.join(downloads, 'report (2).pdf'));
    first.finish(5);
    expect(lastNotice()).toMatchObject({ kind: 'downloaded', filename: 'report (1).pdf', path: path.join(downloads, 'report (1).pdf') });
    second.emit('done', {}, 'interrupted');
    expect(lastNotice()).toMatchObject({ kind: 'download-failed', filename: 'report (2).pdf' });
    expect(fs.readFileSync(path.join(downloads, 'report.pdf'), 'utf8')).toBe('old');
    expect(env.openExternal).not.toHaveBeenCalled();
    expect(id).toMatch(/^web_/);
  });

  it('keeps the address check and the throttle, and does not download where nobody is looking', () => {
    invoke('create');
    const wc = env.views.at(-1).webContents;
    const blocked = downloadItem('http://127.0.0.1:8787/secret', 'secret');
    expect(willDownload(blocked, wc).preventDefault).toHaveBeenCalled();
    expect(blocked.setSavePath).not.toHaveBeenCalled();
    const a = downloadItem('https://example.com/a.zip', 'a.zip');
    willDownload(a, wc);
    const b = downloadItem('https://example.com/b.zip', 'b.zip');
    expect(willDownload(b, wc).preventDefault).toHaveBeenCalled();
    expect(lastNotice()).toMatchObject({ kind: 'download-failed', filename: 'b.zip' });
    // 临时标签、没在显示的智能体标签：不下、不提示。
    tabs.create({ owner: { agent: 'c1' }, ephemeral: true });
    const eph = downloadItem('https://example.com/e.zip', 'e.zip');
    expect(willDownload(eph, env.views.at(-1).webContents).preventDefault).toHaveBeenCalled();
    tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    const hidden = downloadItem('https://example.com/h.zip', 'h.zip');
    expect(willDownload(hidden, env.views.at(-1).webContents).preventDefault).toHaveBeenCalled();
    expect(fs.existsSync(path.join(downloads, 'e.zip')) || fs.existsSync(path.join(downloads, 'h.zip'))).toBe(false);
  });
});

describe('网页标注（§9）', () => {
  function fakeAnnotations() {
    const pick = new Set<Function>(), click = new Set<Function>(), change = new Set<Function>();
    const picking = new Set<string>();
    const a = {
      busy: false,
      picking: (id: string) => picking.has(id),
      pickStart: vi.fn(async (id: string) => { if (a.busy) throw new Error('busy'); picking.add(id); for (const l of change) l(id); }),
      pickStop: vi.fn(async (id: string, reason: string) => { if (!picking.delete(id)) return; for (const l of pick) l(id, { type: 'ended', reason }); for (const l of change) l(id); }),
      notesSet: vi.fn(async () => {}),
      noteReveal: vi.fn(async () => true),
      pageReady: vi.fn(),
      onPick: (l: Function) => { pick.add(l); return () => pick.delete(l); },
      onNoteClick: (l: Function) => { click.add(l); return () => click.delete(l); },
      onPickingChange: (l: Function) => { change.add(l); return () => change.delete(l); },
      firePick: (id: string, e: unknown) => { for (const l of pick) l(id, e); },
      fireClick: (id: string, e: unknown) => { for (const l of click) l(id, e); },
    };
    return a;
  }
  const sent = (channel: string) => env.owner.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === channel).map((c: unknown[]) => c[1]);
  function shownTab() {
    const tabs = installWebTabs({ appOrigins: [], showChildWindows: false });
    const a = fakeAnnotations();
    tabs.attachAnnotations(a as never);
    env.owner.focused = true;
    env.owner.isFocused = () => env.owner.focused;
    const id = invoke('create'), wc = env.views.at(-1).webContents;
    wc.emit('dom-ready');
    send('visible', id, true);
    return { tabs, a, id, wc };
  }

  it('进选取模式要标签正显示着、加载好了；不显示、窗口最小化、智能体在做事都拒绝', async () => {
    const { a, id, wc } = shownTab();
    send('visible', id, false);
    await expect(invoke('pick-start', id)).rejects.toThrow(/标注|annotated/);
    send('visible', id, true);
    env.owner.minimized = true;
    await expect(invoke('pick-start', id)).rejects.toThrow(/标注|annotated/);
    env.owner.minimized = false;
    wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    await expect(invoke('pick-start', id)).rejects.toThrow(/标注|annotated/);
    wc.emit('dom-ready');
    a.busy = true;
    await expect(invoke('pick-start', id)).rejects.toThrow(/标注|annotated/);
    a.busy = false;
    await invoke('pick-start', id);
    expect(a.picking(id)).toBe(true);
    expect(sent('baocut:web-state').at(-1).picking).toBe(true);
    await expect(invoke('pick-start', 'web_nope')).rejects.toThrow();
  });

  it('Esc 在选取模式里不进页面并结束；平时照常进页面；藏起标签结束选取模式', async () => {
    const { a, id, wc } = shownTab();
    const esc = (type: string) => { const preventDefault = vi.fn(); wc.emit('before-input-event', { preventDefault }, { type, key: 'Escape', code: 'Escape', meta: false, control: false, alt: false, shift: false }); return preventDefault; };
    expect(esc('keyDown')).not.toHaveBeenCalled();
    await invoke('pick-start', id);
    expect(esc('keyDown')).toHaveBeenCalled();
    expect(a.pickStop).toHaveBeenLastCalledWith(id, 'escape');
    await invoke('pick-start', id);
    send('visible', id, false);
    expect(a.pickStop).toHaveBeenLastCalledWith(id, 'stopped');
    expect(sent('baocut:web-pick').map((e: any) => e.reason)).toEqual(['escape', 'stopped']);
  });

  it('选中与点徽标发给显示这个标签的窗口，带上标签编号', () => {
    const { a, id } = shownTab();
    a.firePick(id, { type: 'picked', pick: { pickId: 'p1' } });
    a.fireClick(id, { noteId: 'n1', still: 'data:', rect: { x: 0, y: 0, width: 1, height: 1 } });
    expect(sent('baocut:web-pick')).toEqual([{ id, type: 'picked', pick: { pickId: 'p1' } }]);
    expect(sent('baocut:web-note-click')).toEqual([{ id, noteId: 'n1', still: 'data:', rect: { x: 0, y: 0, width: 1, height: 1 } }]);
  });

  it('选中与点徽标之后把键盘焦点挪回界面自己的页面；窗口不是焦点窗口、标签不在这个窗口里、选取模式结束时不挪', () => {
    const { tabs, a, id, wc } = shownTab();
    const ui = env.owner.webContents.focus;
    a.firePick(id, { type: 'picked', pick: { pickId: 'p1' } });
    expect(ui).toHaveBeenCalledTimes(1);
    a.fireClick(id, { noteId: 'n1', still: 'data:', rect: { x: 0, y: 0, width: 1, height: 1 } });
    expect(ui).toHaveBeenCalledTimes(2);
    a.firePick(id, { type: 'ended', reason: 'escape' });
    expect(ui).toHaveBeenCalledTimes(2);
    env.owner.focused = false;
    a.firePick(id, { type: 'picked', pick: { pickId: 'p2' } });
    a.fireClick(id, { noteId: 'n1', still: 'data:', rect: { x: 0, y: 0, width: 1, height: 1 } });
    expect(ui).toHaveBeenCalledTimes(2);
    expect(sent('baocut:web-pick')).toHaveLength(3);
    env.owner.focused = true;
    // 标签已经不在这个窗口里：什么都不发，也不挪焦点。
    tabs.destroy(id);
    a.firePick(id, { type: 'picked', pick: { pickId: 'p3' } });
    expect(ui).toHaveBeenCalledTimes(2);
    expect(wc.focus).not.toHaveBeenCalled();
  });

  it('标注列表在主进程里再校验一遍：不对的整个不收', async () => {
    const { a, id } = shownTab();
    const ok = { noteId: 'n1', number: 1, selector: '#a', url: 'https://example.com/' };
    await invoke('notes-set', id, [ok]);
    expect(a.notesSet).toHaveBeenLastCalledWith(id, [ok]);
    await expect(invoke('notes-set', id, [{ ...ok, url: 'javascript:alert(1)' }])).rejects.toThrow();
    await expect(invoke('notes-set', id, 'nope')).rejects.toThrow();
    expect(a.notesSet).toHaveBeenCalledOnce();
    expect(await invoke('note-reveal', id, 'n1')).toBe(true);
    expect(await invoke('note-reveal', id, 42)).toBe(false);
    expect(await invoke('note-reveal', id, 'x'.repeat(200))).toBe(false);
    expect(a.noteReveal).toHaveBeenCalledOnce();
  });

  it('登录子窗口：开着时状态里有它的主机名，跟着换页，关掉后去掉；childFocus 显示并聚焦它', async () => {
    const { id, wc } = shownTab();
    const child = Object.assign(childWindow(), { isMinimized: () => true, restore: vi.fn(), show: vi.fn(), focus: vi.fn() });
    child.webContents.getURL = () => '';
    await invoke('child-focus', id);
    wc.emit('did-create-window', child, { url: 'https://accounts.example/oauth' });
    expect(sent('baocut:web-state').at(-1).child).toEqual({ host: 'accounts.example' });
    child.webContents.getURL = () => 'https://login.other.example/consent';
    child.webContents.emit('did-navigate');
    expect(sent('baocut:web-state').at(-1).child).toEqual({ host: 'login.other.example' });
    await invoke('child-focus', id);
    expect(child.restore).toHaveBeenCalledOnce();
    expect(child.show).toHaveBeenCalledOnce();
    expect(child.focus).toHaveBeenCalledOnce();
    child.destroy();
    expect(sent('baocut:web-state').at(-1).child).toBeNull();
  });
});

describe('本机网页：在此标签页允许（#146）', () => {
  let tabs: WebTabs;
  let nextId = 100;
  const states = () => env.owner.webContents.send.mock.calls.filter((c: any[]) => c[0] === 'baocut:web-state').map((c: any[]) => c[1]);
  const lastState = (id: string) => states().filter((s: any) => s.id === id).at(-1);
  const request = (wc: any, url: string, resourceType = 'script') => {
    const callback = vi.fn();
    env.session.webRequest.onBeforeRequest.mock.lastCall[0]({ url, webContentsId: wc.id, resourceType }, callback);
    return !(callback.mock.lastCall as any)[0].cancel;
  };
  const userTab = () => {
    const id = invoke('create'), wc = env.views.at(-1).webContents;
    wc.id = nextId++;
    return { id, wc };
  };
  beforeEach(() => {
    tabs = installWebTabs({ appOrigins: ['http://localhost:5173'], protectedOrigins: () => ['http://127.0.0.1:7777'], parking: parkingLot().lot });
  });

  it('拦下时带上可以允许的来源；允许后只放行这个标签、这个来源的请求与 WebSocket', async () => {
    const a = userTab(), b = userTab();
    expect(await invoke('navigate', a.id, 'http://localhost:3000/dashboard')).toEqual({ ok: false, reason: 'loopback' });
    expect(lastState(a.id).error).toEqual({ kind: 'blocked', reason: 'loopback', url: 'http://localhost:3000/dashboard', origin: 'http://localhost:3000' });
    expect(request(a.wc, 'http://localhost:3000/app.js')).toBe(false);

    expect(await invoke('allow-local', a.id)).toBe(true);
    expect(a.wc.loadURL).toHaveBeenLastCalledWith('http://localhost:3000/dashboard');
    expect(lastState(a.id)).toMatchObject({ error: null, localOrigin: 'http://localhost:3000' });
    // 本机页面还没提交：标签里旧的外部页面够不着刚允许的来源，主框架照常放行。
    expect(a.wc.getURL()).toBe('https://example.com/');
    expect(request(a.wc, 'http://localhost:3000/app.js')).toBe(false);
    expect(request(a.wc, 'ws://localhost:3000/live')).toBe(false);
    expect(request(a.wc, 'http://localhost:3000/frame', 'subFrame')).toBe(false);
    expect(request(a.wc, 'http://localhost:3000/dashboard', 'mainFrame')).toBe(true);
    a.wc.getURL = () => 'http://localhost:3000/dashboard';
    expect(request(a.wc, 'http://localhost:3000/app.js')).toBe(true);
    expect(request(a.wc, 'ws://localhost:3000/live')).toBe(true);
    expect(request(a.wc, 'http://localhost:3001/api')).toBe(false);
    expect(request(a.wc, 'http://127.0.0.1:3000/api')).toBe(false);
    // 别的标签、找不到标签的请求（Service Worker 等）不带许可。
    expect(request(b.wc, 'http://localhost:3000/app.js')).toBe(false);
    expect(request({ id: undefined }, 'http://localhost:3000/app.js')).toBe(false);
    // 允许过的标签里直接打开同来源的地址；换端口要重新问。
    expect(await invoke('navigate', a.id, 'http://localhost:3000/other')).toMatchObject({ ok: true });
    expect(await invoke('navigate', a.id, 'http://localhost:3001/')).toEqual({ ok: false, reason: 'loopback' });
    expect(lastState(a.id).error.origin).toBe('http://localhost:3001');
  });

  it('应用自己的服务不给允许：Runtime 网关按端口认，开发时的渲染服务器也算', async () => {
    const { id } = userTab();
    for (const url of ['http://localhost:7777/', 'http://127.0.0.1:7777/x', 'http://127.0.0.1:5173/']) {
      expect(await invoke('navigate', id, url)).toEqual({ ok: false, reason: 'app-origin' });
      expect(lastState(id).error.origin).toBeUndefined();
      expect(await invoke('allow-local', id)).toBe(false);
    }
    // 不是拦在回环地址上时没有可允许的。
    expect(await invoke('allow-local', id)).toBe(false);
  });

  it('主框架离开这个来源许可就没了；撤销把页面换成空白页并显示可以再允许的「被拒绝」', async () => {
    const { id, wc } = userTab();
    await invoke('navigate', id, 'http://localhost:3000/a');
    await invoke('allow-local', id);
    wc.getURL = () => 'http://localhost:3000/a';
    wc.emit('did-navigate');
    expect(lastState(id).localOrigin).toBe('http://localhost:3000');

    send('revoke-local', id);
    expect(wc.loadURL).toHaveBeenLastCalledWith('about:blank');
    const blocked = { kind: 'blocked', reason: 'loopback', url: 'http://localhost:3000/a', origin: 'http://localhost:3000' };
    expect(lastState(id)).toMatchObject({ localOrigin: null, error: blocked });
    expect(request(wc, 'ws://localhost:3000/live')).toBe(false);
    // 空白页提交后照旧显示「被拒绝」。
    wc.getURL = () => 'about:blank';
    wc.emit('did-navigate');
    expect(lastState(id).error).toEqual(blocked);

    // 再允许一次，然后点到外面的网站：许可去掉。
    expect(await invoke('allow-local', id)).toBe(true);
    wc.getURL = () => 'https://example.com/';
    wc.emit('did-navigate');
    expect(lastState(id)).toMatchObject({ localOrigin: null, error: null });
    expect(request(wc, 'http://localhost:3000/app.js')).toBe(false);
  });

  it('后退回到本机页面（不经过 will-navigate）：没有许可就换成空白页；主框架请求被拦时也给允许', () => {
    const { id, wc } = userTab();
    expect(request(wc, 'http://localhost:3000/', 'mainFrame')).toBe(false);
    expect(lastState(id).error).toMatchObject({ reason: 'loopback', origin: 'http://localhost:3000' });
    wc.loadURL.mockClear();
    wc.getURL = () => 'http://localhost:3000/';
    wc.emit('did-navigate');
    expect(wc.loadURL).toHaveBeenLastCalledWith('about:blank');
    expect(lastState(id).error).toMatchObject({ reason: 'loopback', origin: 'http://localhost:3000' });
    // 请求拦截拦下的（-20）不再改成「加载失败」。
    wc.emit('did-fail-load', {}, -20, 'ERR_BLOCKED_BY_CLIENT', 'http://localhost:3000/', true);
    expect(lastState(id).error.kind).toBe('blocked');
  });

  it('页面自己导航到别的本机来源照样拦下；智能体的标签（接过来的也算）不给允许', async () => {
    const user = userTab();
    const prevent = vi.fn();
    user.wc.emit('will-navigate', { url: 'http://localhost:4000/', isMainFrame: true, preventDefault: prevent });
    expect(prevent).toHaveBeenCalled();
    expect(lastState(user.id).error.origin).toBe('http://localhost:4000');

    const agent = tabs.create({ owner: { agent: 'c1' }, ephemeral: false });
    expect(invoke('adopt', agent)).toBe(agent);
    expect(await invoke('navigate', agent, 'http://localhost:3000/')).toEqual({ ok: false, reason: 'loopback' });
    expect(lastState(agent).error).toEqual({ kind: 'blocked', reason: 'loopback', url: 'http://localhost:3000/' });
    expect(await invoke('allow-local', agent)).toBe(false);
  });

  it('允许过的页面里点出的本机链接请界面开新标签（新标签不继承许可）；没允许过的页面不开；标注不进本机页面', async () => {
    env.listeners.get('baocut:web-new-tab-listening')!(event(), true);
    const { id, wc } = userTab();
    const open = (url: string) => wc.setWindowOpenHandler.mock.lastCall[0]({ url, disposition: 'foreground-tab', features: '', frameName: '' });
    const newTabs = () => env.owner.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'baocut:web-new-tab');
    expect(open('http://localhost:3000/b')).toEqual({ action: 'deny' });
    expect(newTabs()).toEqual([]);
    await invoke('navigate', id, 'http://localhost:3000/');
    await invoke('allow-local', id);
    expect(open('http://localhost:3000/b')).toEqual({ action: 'deny' });
    expect(newTabs()).toEqual([['baocut:web-new-tab', { id, url: 'http://localhost:3000/b' }]]);
    const fresh = userTab();
    expect(lastState(fresh.id)?.localOrigin ?? null).toBeNull();
    expect(request(fresh.wc, 'http://localhost:3000/b')).toBe(false);
  });
});
