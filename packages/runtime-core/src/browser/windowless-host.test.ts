import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { ToolError } from '../agent-tools/tool-catalog.ts';
import type { TrustedPrincipal } from '../gateway.ts';
import { browserMethods } from './browser-methods.ts';
import { BrowserService, type WindowlessHostSource } from './browser-service.ts';
import { FakeBrowserHost } from './testing/fake-browser-host.ts';
import { spawnBrowserHost, WindowlessBrowserHost, type BrowserHostProcess, type SpawnContext } from './windowless-host.ts';

async function rejection(promise: Promise<unknown> | (() => unknown)): Promise<ToolError> {
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (error) {
    if (error instanceof ToolError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** 一个假的无窗口宿主来源：`acquire` 时登记一个带 `windowless` 的假宿主。 */
function fakeSource(browser: BrowserService) {
  const helper = new FakeBrowserHost(browser, 'bhost_fake');
  helper.windowless = true;
  helper.capabilities = ['open', 'read', 'close'];
  let attached = false;
  const state = { blocked: null as { message: string; next: string } | null, acquired: 0, released: 0 };
  const source: WindowlessHostSource = {
    unavailable: () => state.blocked,
    acquire: async () => {
      if (state.blocked) throw new ToolError('BROWSER_NO_HOST', state.blocked.message, { retryable: true, next: state.blocked.next });
      state.acquired++;
      if (!attached) {
        helper.attach([]);
        attached = true;
      }
      return { hostId: helper.id, release: () => void state.released++ };
    },
  };
  return { helper, source, state };
}

describe('BrowserService 与无窗口宿主', () => {
  let browser: BrowserService;
  afterEach(() => browser.close());

  function setup(options: { grace?: number; enabled?: () => boolean } = {}) {
    browser = new BrowserService({ log: silentLogger, enabled: options.enabled ?? (() => true), reconnectGraceMs: options.grace ?? 50 });
    const fake = fakeSource(browser);
    browser.useWindowless(fake.source);
    fake.helper.pages['https://example.com/'] = { title: 'Example', text: 'Hello', format: 'markdown' };
    return fake;
  }

  it('桌面宿主连着时给地址读去桌面，不拉起无窗口宿主，结果不带 anonymous', async () => {
    const { state } = setup();
    const desktop = new FakeBrowserHost(browser).attach();
    desktop.pages['https://example.com/'] = { title: 'Example', text: 'Signed in' };
    const read = await browser.read('conv_a', { url: 'https://example.com/' });
    expect(read.pages[0]).toMatchObject({ text: 'Signed in' });
    expect(read.anonymous).toBeUndefined();
    expect(desktop.opened).toEqual([{ url: 'https://example.com/', anonymous: false }]);
    expect(state.acquired).toBe(0);
  });

  it('没有桌面宿主时给地址读用无窗口宿主：匿名临时标签，结果带 anonymous，读完 release', async () => {
    const { helper, state } = setup();
    expect(() => browser.preflight('conv_a', 'read')).not.toThrow();
    const read = await browser.read('conv_a', { url: 'https://example.com/' });
    expect(read).toMatchObject({ anonymous: true, pages: [{ text: 'Hello', format: 'markdown' }] });
    expect(helper.opened).toEqual([{ url: 'https://example.com/', anonymous: true }]);
    expect(helper.ops()).toEqual(['open', 'read', 'close']);
    expect(helper.requests[0]).toMatchObject({ op: 'open', args: { ephemeral: true, anonymous: true, show: false } });
    expect(state).toMatchObject({ acquired: 1, released: 1 });
    // 多个地址：一次 acquire。
    helper.pages['https://example.org/'] = { title: 'Org', text: 'Org' };
    await browser.read('conv_a', { urls: ['https://example.com/', 'https://example.org/'] });
    expect(state).toMatchObject({ acquired: 2, released: 2 });
  });

  it('无窗口宿主不托管留着的标签：开标签、按编号读、快照仍是 BROWSER_NO_HOST，界面不算它', async () => {
    const { helper, source } = setup();
    await source.acquire();
    expect(browser.snapshot().hosts).toBe(0);
    expect(browser.tabs('conv_a').hostAvailable).toBe(false);
    expect((await rejection(() => browser.preflight('conv_a', 'open'))).code).toBe('BROWSER_NO_HOST');
    expect((await rejection(browser.open('conv_a', { url: 'https://example.com/' }))).code).toBe('BROWSER_NO_HOST');
    expect((await rejection(browser.read('conv_a', { tab: 'web_x' }))).code).toBe('BROWSER_TAB_NOT_FOUND');
    expect((await rejection(browser.snapshotOf('conv_a', { tab: 'web_x' }))).code).toBe('BROWSER_TAB_NOT_FOUND');
    // 它报来的标签不进标签表（也不会被交给会话）。
    browser.report(helper.id, [{ type: 'tab', tab: { tab: 'web_planted', url: 'https://example.com/', title: 'x', owner: 'user', loading: false, shown: true, touched: true } }]);
    expect(browser.snapshot().tabs).toEqual([]);
    expect(helper.requests).toEqual([]);
  });

  it('不带 anonymous 的读经无窗口宿主时也强制匿名', async () => {
    const { helper } = setup();
    await browser.read('conv_a', { url: 'https://example.com/', anonymous: false });
    expect(helper.opened).toEqual([{ url: 'https://example.com/', anonymous: true }]);
  });

  it('桌面宿主刚断开：先等它重连（宽限期内回来就用桌面），过了宽限期才用无窗口宿主', async () => {
    const { state } = setup({ grace: 400 });
    const desktop = new FakeBrowserHost(browser, 'conn_desktop').attach();
    desktop.pages['https://example.com/'] = { title: 'Example', text: 'Signed in' };
    desktop.disconnect();
    const reading = browser.read('conv_a', { url: 'https://example.com/' });
    await sleep(50);
    desktop.attach();
    expect((await reading).anonymous).toBeUndefined();
    expect(state.acquired).toBe(0);

    desktop.disconnect();
    const started = Date.now();
    const fallback = await browser.read('conv_a', { url: 'https://example.com/' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(350);
    expect(fallback.anonymous).toBe(true);
    expect(state.acquired).toBe(1);
  });

  it('无窗口宿主拉不起来（没有 Electron、退避中）：预检与读都是 BROWSER_NO_HOST，带它的下一步', async () => {
    const { state } = setup();
    state.blocked = { message: 'no electron', next: 'Ask the user to open or install the BaoCut desktop app' };
    const pre = await rejection(() => browser.preflight('conv_a', 'read'));
    expect(pre).toMatchObject({ code: 'BROWSER_NO_HOST', message: 'no electron', extra: { retryable: true, next: expect.stringContaining('open or install') } });
    expect((await rejection(browser.read('conv_a', { url: 'https://example.com/' }))).code).toBe('BROWSER_NO_HOST');
    expect(state.acquired).toBe(0);
  });

  it('总开关关着：BROWSER_DISABLED，什么都不拉起', async () => {
    const { state } = setup({ enabled: () => false });
    expect((await rejection(() => browser.preflight('conv_a', 'read'))).code).toBe('BROWSER_DISABLED');
    expect((await rejection(browser.read('conv_a', { url: 'https://example.com/' }))).code).toBe('BROWSER_DISABLED');
    expect(state.acquired).toBe(0);
  });

  it('经网关登记的宿主带不了 windowless：当桌面宿主', () => {
    browser = new BrowserService({ log: silentLogger, enabled: () => true });
    const methods = browserMethods(() => browser);
    const principal = { kind: 'desktop', connectionId: 'conn_gw' } as unknown as TrustedPrincipal;
    void methods['browserHost.attach']({ capabilities: { ops: ['open', 'read', 'close'], windowless: true }, tabs: [] }, principal);
    expect(browser.snapshot().hosts).toBe(1);
  });
});

/** 测生命周期用的假子进程：登记一个无窗口的假宿主，`crash()` 模拟崩溃。 */
function fakeSpawner(browser: BrowserService, options: { fail?: () => boolean } = {}) {
  const children: Array<BrowserHostProcess & { crash(): void; stopped: boolean; context: SpawnContext }> = [];
  const spawn = vi.fn(async (_launch: unknown, context: SpawnContext) => {
    await sleep(10);
    if (options.fail?.()) throw new Error('Electron crashed at start');
    const helper = new FakeBrowserHost(browser, context.hostId);
    helper.windowless = true;
    helper.capabilities = ['open', 'read', 'close'];
    helper.pages['https://example.com/'] = { title: 'Example', text: 'Hello' };
    helper.attach([]);
    let exit!: (value: { expected: boolean }) => void;
    const exited = new Promise<{ expected: boolean }>((resolve) => (exit = resolve));
    const child = {
      hostId: context.hostId,
      pid: 1000 + children.length,
      exited,
      context,
      stopped: false,
      stop: async () => {
        child.stopped = true;
        helper.disconnect();
        exit({ expected: true });
      },
      crash: () => {
        helper.disconnect();
        exit({ expected: false });
      },
    };
    children.push(child);
    return child;
  });
  return { spawn, children };
}

describe('WindowlessBrowserHost', () => {
  let browser: BrowserService;
  let root: string;
  let manager: WindowlessBrowserHost | null = null;

  beforeEach(() => {
    browser = new BrowserService({ log: silentLogger, enabled: () => true });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-bhost-'));
  });
  afterEach(async () => {
    await manager?.close();
    manager = null;
    browser.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  function setup(options: { idleMs?: number; launch?: () => { command: string; args: string[] } | null; fail?: () => boolean } = {}) {
    const fake = fakeSpawner(browser, { fail: options.fail });
    manager = new WindowlessBrowserHost({
      browser,
      log: silentLogger,
      dataRoot: root,
      launch: options.launch ?? (() => ({ command: '/fake/electron', args: ['--browser-host'] })),
      idleMs: options.idleMs ?? 60_000,
      backoffBaseMs: 80,
      spawn: fake.spawn,
    });
    browser.useWindowless(manager);
    return fake;
  }

  it('同时来的读只拉起一个，活着就复用', async () => {
    const { spawn } = setup();
    const [a, b] = await Promise.all([manager!.acquire(), manager!.acquire()]);
    expect(a.hostId).toBe(b.hostId);
    a.release();
    b.release();
    const read = await browser.read('cli_1', { url: 'https://example.com/', anonymous: true });
    expect(read).toMatchObject({ anonymous: true, pages: [{ text: 'Hello' }] });
    await browser.read('cli_1', { url: 'https://example.com/', anonymous: true });
    expect(spawn).toHaveBeenCalledTimes(1);
    expect(manager!.starts).toBe(1);
  });

  it('空闲满时限就关掉；有读在用时不关；之后再读重新拉起', async () => {
    const { spawn, children } = setup({ idleMs: 60 });
    const lease = await manager!.acquire();
    await sleep(120);
    expect(children[0]!.stopped).toBe(false);
    lease.release();
    await sleep(120);
    expect(children[0]!.stopped).toBe(true);
    expect(manager!.running).toBe(false);
    await browser.read('cli_1', { url: 'https://example.com/', anonymous: true });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('崩了之后退避：退避期间 BROWSER_NO_HOST（可重试），过后再拉起', async () => {
    const { spawn, children } = setup();
    (await manager!.acquire()).release();
    children[0]!.crash();
    await sleep(5);
    expect(manager!.unavailable()).toMatchObject({ message: expect.stringContaining('could not start a moment ago') });
    const blocked = await rejection(browser.read('cli_1', { url: 'https://example.com/', anonymous: true }));
    expect(blocked).toMatchObject({ code: 'BROWSER_NO_HOST', extra: { retryable: true } });
    await sleep(100);
    expect(manager!.unavailable()).toBeNull();
    await browser.read('cli_1', { url: 'https://example.com/', anonymous: true });
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('启动失败：BROWSER_NO_HOST（可重试），然后退避', async () => {
    let fail = true;
    setup({ fail: () => fail });
    const error = await rejection(manager!.acquire());
    expect(error).toMatchObject({ code: 'BROWSER_NO_HOST', extra: { retryable: true }, message: expect.stringContaining('Electron crashed at start') });
    expect(manager!.unavailable()).not.toBeNull();
    fail = false;
    await sleep(100);
    (await manager!.acquire()).release();
  });

  it('没有 Electron（只装了命令行）：BROWSER_NO_HOST，下一步是打开或安装桌面应用，不拉起', async () => {
    const { spawn } = setup({ launch: () => null });
    expect(manager!.unavailable()).toMatchObject({ next: expect.stringContaining('open or install the BaoCut desktop app') });
    const error = await rejection(() => browser.preflight('cli_1', 'read'));
    expect(error).toMatchObject({ code: 'BROWSER_NO_HOST', extra: { retryable: true } });
    expect(spawn).not.toHaveBeenCalled();
  });

  it('总开关关着时不拉起', async () => {
    browser.close();
    browser = new BrowserService({ log: silentLogger, enabled: () => false });
    const { spawn } = setup();
    expect((await rejection(browser.read('cli_1', { url: 'https://example.com/', anonymous: true }))).code).toBe('BROWSER_DISABLED');
    expect(spawn).not.toHaveBeenCalled();
  });

  it('每次启动一个新的数据目录，退出后删掉，启动前清掉上次留下的', async () => {
    const stale = path.join(root, 'run-stale');
    fs.mkdirSync(stale);
    const { children } = setup({ idleMs: 20 });
    (await manager!.acquire()).release();
    const dir = children[0]!.context.dataDir;
    expect(path.dirname(dir)).toBe(root);
    expect(fs.existsSync(dir)).toBe(true);
    expect(fs.existsSync(stale)).toBe(false);
    await sleep(80);
    expect(fs.existsSync(dir)).toBe(false);
  });

  it('Runtime 停下时关掉它，之后不再拉起', async () => {
    const { children, spawn } = setup();
    (await manager!.acquire()).release();
    await manager!.close();
    expect(children[0]!.stopped).toBe(true);
    expect((await rejection(manager!.acquire())).code).toBe('BROWSER_NO_HOST');
    expect(spawn).toHaveBeenCalledTimes(1);
  });
});

/**
 * 真的子进程（用 Node 代替 Electron 跑一段脚本）经认证 socket 接上：凭据只在环境变量里、读到就删；能力在 Runtime 一侧强制成
 * 只读匿名临时标签；读一页；通道关了子进程自己退出。
 */
describe('spawnBrowserHost', () => {
  let browser: BrowserService;
  let dir: string;
  beforeEach(() => {
    browser = new BrowserService({ log: silentLogger, enabled: () => true });
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-bhost-spawn-'));
  });
  afterEach(() => {
    browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('凭据不在参数里；能力强制成 open/read/close 加 windowless；读完关通道子进程退出', async () => {
    const script = path.join(dir, 'child.mjs');
    fs.writeFileSync(
      script,
      `
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const port = Number(process.env.BAOCUT_WORKER_PORT);
const token = process.env.BAOCUT_WORKER_TOKEN;
const data = process.env.BAOCUT_BROWSER_HOST_DATA;
delete process.env.BAOCUT_WORKER_TOKEN;
fs.writeFileSync(path.join(data, 'seen.json'), JSON.stringify({ argv: process.argv, tokenLength: token.length, origins: process.env.BAOCUT_BROWSER_HOST_ORIGINS }));
const socket = net.connect({ host: '127.0.0.1', port });
const send = (m) => socket.write(JSON.stringify(m) + '\\n');
let call = 0;
socket.on('connect', () => {
  send({ token });
  send({ event: 'call', params: { callId: ++call, method: 'attach', params: { capabilities: { ops: ['open', 'read', 'close', 'act', 'snapshot'] }, tabs: [] } } });
});
socket.on('close', () => process.exit(0));
readline.createInterface({ input: socket }).on('line', (line) => {
  const m = JSON.parse(line);
  send({ id: m.id, result: true });
  if (m.method === 'reply' && m.params.callId === 1) send({ event: 'subscribe', params: {} });
  if (m.method === 'topic' && m.params.event?.type === 'request') {
    const r = m.params.event.request;
    const result =
      r.op === 'open' ? { tab: { tab: 'web_child1', url: r.args.url, title: 'Child', owner: r.args.owner, loading: false, shown: false, touched: false, ephemeral: true } }
      : r.op === 'read' ? { url: 'https://example.com/', title: 'Child', text: 'from child' }
      : {};
    send({ event: 'call', params: { callId: ++call, method: 'respond', params: { id: r.id, result } } });
  }
});
`,
    );
    const dataDir = path.join(dir, 'data');
    fs.mkdirSync(dataDir);
    const child = await spawnBrowserHost(
      { command: process.execPath, args: [script, '--browser-host'] },
      { hostId: 'bhost_real', dataDir, timeoutMs: 10_000 },
      { browser, log: silentLogger, env: process.env, appOrigins: ['http://app.test:5173'] },
    );
    const seen = JSON.parse(fs.readFileSync(path.join(dataDir, 'seen.json'), 'utf8')) as { argv: string[]; tokenLength: number; origins: string };
    expect(seen.tokenLength).toBe(64);
    expect(seen.argv.slice(2)).toEqual(['--browser-host']);
    expect(seen.origins).toBe(JSON.stringify(['http://app.test:5173']));
    // 当无窗口宿主登记：界面不算它，开标签仍然没有宿主。
    expect(browser.snapshot().hosts).toBe(0);
    expect((await rejection(() => browser.preflight('conv_a', 'open'))).code).toBe('BROWSER_NO_HOST');
    const source: WindowlessHostSource = { unavailable: () => null, acquire: async () => ({ hostId: child.hostId, release: () => {} }) };
    browser.useWindowless(source);
    const read = await browser.read('cli_1', { url: 'https://example.com/', anonymous: true });
    expect(read).toMatchObject({ anonymous: true, pages: [{ text: 'from child' }] });
    await child.stop();
    expect(await child.exited).toEqual({ expected: true });
    // 宿主走了：再读没有可用的宿主。
    browser.useWindowless(null);
    expect((await rejection(browser.read('cli_1', { url: 'https://example.com/' }))).code).toBe('BROWSER_NO_HOST');
  });
});
