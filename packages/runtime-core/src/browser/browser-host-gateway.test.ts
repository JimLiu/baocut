import { WebSocket } from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { PROTOCOL_VERSION, RUNTIME_VERSION, type RuntimeInfo } from '@baocut/protocol';
import { Gateway } from '../gateway.ts';
import type { RpcHandlers } from '../handlers.ts';
import { browserMethods, subscribeBrowser } from './browser-methods.ts';
import { BrowserService } from './browser-service.ts';

const runtime: RuntimeInfo = {
  instanceId: 'rt_test',
  epoch: 'rt_test',
  runtimeVersion: RUNTIME_VERSION,
  protocolVersion: PROTOCOL_VERSION,
  home: '/nonexistent',
  projectsDir: '/nonexistent/projects',
  logsDir: '/nonexistent/logs',
  pid: process.pid,
  startedAt: new Date().toISOString(),
  launchedBy: null,
};

type Frame = Record<string, unknown> & { type: string };

/** 一个真的 WebSocket 客户端：发请求、等回答，收到的事件按主题记下。 */
async function client(endpoint: string, kind: 'desktop' | 'cli') {
  const socket = new WebSocket(endpoint);
  const frames: Frame[] = [];
  const waiters: Array<() => void> = [];
  socket.on('message', (data) => {
    frames.push(JSON.parse(data.toString()) as Frame);
    for (const wake of waiters.splice(0)) wake();
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.once('open', () => resolve());
  });
  socket.send(JSON.stringify({ type: 'hello', token: 'token', protocolVersion: PROTOCOL_VERSION, client: { kind, name: 'fixture', version: RUNTIME_VERSION } }));
  const until = async (match: (f: Frame) => boolean): Promise<Frame> => {
    const deadline = Date.now() + 2_000;
    for (;;) {
      const found = frames.find(match);
      if (found) return found;
      if (Date.now() > deadline) throw new Error('no matching frame within 2000 ms');
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
        setTimeout(resolve, 50);
      });
    }
  };
  const welcome = await until((f) => f.type === 'welcome');
  let next = 0;
  const call = async (method: string, params: unknown = {}): Promise<Frame> => {
    const id = `r${++next}`;
    socket.send(JSON.stringify({ type: 'request', id, method, params }));
    return until((f) => f.type === 'response' && f.id === id);
  };
  return { socket, frames, until, call, connectionId: welcome.connectionId as string, events: (topic: string) => frames.filter((f) => f.type === 'event' && f.topic === topic) };
}

describe('浏览器宿主通道（经网关）', () => {
  let gateway: Gateway | null = null;
  let browser: BrowserService;
  afterEach(async () => {
    await gateway?.close();
    browser?.close();
  });

  async function start(): Promise<string> {
    browser = new BrowserService({ log: silentLogger, enabled: () => true });
    const handlers = {
      methods: browserMethods(() => browser),
      subscribe: (topic, afterSeq, listener, _tail, principal) => subscribeBrowser(browser, topic as 'browser' | 'browser-host', afterSeq, listener, principal),
    } as RpcHandlers;
    gateway = new Gateway({ token: 'token', runtime, handlers, log: silentLogger, onDisconnect: (p) => browser.hostGone(p.connectionId) });
    return gateway.listen();
  }

  it('只有桌面连接能当宿主；请求只发给登记的那条连接；断线时没回答的请求以可重试的 BROWSER_NO_HOST 失败', async () => {
    const endpoint = await start();
    const cli = await client(endpoint, 'cli');
    expect(await cli.call('browserHost.attach', { capabilities: { ops: ['open'] }, tabs: [] })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await cli.call('subscribe', { topic: 'browser-host' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });

    const desktop = await client(endpoint, 'desktop');
    const bystander = await client(endpoint, 'desktop');
    expect(await desktop.call('subscribe', { topic: 'browser-host' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await desktop.call('browserHost.attach', { capabilities: { ops: ['open', 'read', 'snapshot', 'screenshot', 'close'] }, tabs: [] })).toMatchObject({
      ok: true,
      result: { hostId: desktop.connectionId },
    });
    expect(await desktop.call('subscribe', { topic: 'browser-host' })).toMatchObject({ ok: true, result: { mode: 'snapshot', snapshot: { requests: [] } } });
    // 交给智能体是用户在应用里的显式动作：CLI 列不了、交不了用户的标签，也订不了 browser 主题。
    expect(await cli.call('subscribe', { topic: 'browser' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await cli.call('browser.tabs', {})).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await cli.call('browser.share', { tab: 'web_x', conversationId: 'conv_a' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await cli.call('browser.takeover', { tab: 'web_x' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    expect(await cli.call('browser.handback', { tab: 'web_x' })).toMatchObject({ ok: false, error: { code: 'forbidden' } });
    const ui = await client(endpoint, 'desktop');
    expect(await ui.call('subscribe', { topic: 'browser' })).toMatchObject({ ok: true, result: { snapshot: { hosts: 1, tabs: [] } } });

    const opening = browser.open('conv_a', { url: 'https://example.com/' });
    const request = (await desktop.until((f) => f.type === 'event' && f.topic === 'browser-host')).event as { type: string; request: { id: string; op: string } };
    expect(request).toMatchObject({ type: 'request', request: { op: 'open' } });
    const tab = { tab: 'web_t1', url: 'https://example.com/', title: 'Example', owner: { agent: 'conv_a' }, loading: false, shown: false, touched: false };
    expect(await desktop.call('browserHost.respond', { id: request.request.id, result: { tab } })).toMatchObject({ ok: true, result: { accepted: true } });
    expect(await opening).toMatchObject({ tab: 'web_t1' });
    // UI 主题收到了标签；别的桌面连接收不到宿主请求。
    await ui.until((f) => f.type === 'event' && f.topic === 'browser');
    expect(await ui.call('browser.takeover', { tab: 'web_t1' })).toMatchObject({ ok: true, result: { tab: { tab: 'web_t1', control: 'user' } } });
    expect(await ui.call('browser.handback', { tab: 'web_t1' })).toMatchObject({ ok: true, result: { tab: { tab: 'web_t1' } } });
    expect(await ui.call('browser.takeover', { tab: 'web_nope' })).toMatchObject({ ok: false, error: { code: 'not-found' } });
    expect(bystander.events('browser-host')).toEqual([]);
    expect(await bystander.call('browserHost.respond', { id: request.request.id, result: { tab } })).toMatchObject({ ok: false, error: { code: 'forbidden' } });

    const reading = browser.read('conv_a', { tab: 'web_t1' }).catch((error: unknown) => error);
    await desktop.until((f) => f.type === 'event' && (f.event as { request?: { op: string } }).request?.op === 'read');
    desktop.socket.terminate();
    expect(await reading).toMatchObject({ code: 'BROWSER_NO_HOST', extra: { retryable: true } });
    expect(browser.snapshot()).toMatchObject({ hosts: 0, tabs: [{ tab: 'web_t1', available: false }] });

    // 再登记：报告的标签回来，可用。
    const again = await client(endpoint, 'desktop');
    await again.call('browserHost.attach', { capabilities: { ops: ['open', 'read', 'snapshot', 'screenshot', 'close'] }, tabs: [tab] });
    await again.call('subscribe', { topic: 'browser-host' });
    expect(browser.snapshot()).toMatchObject({ hosts: 1, tabs: [{ tab: 'web_t1', available: true }] });
    for (const c of [cli, ui, bystander, again]) c.socket.terminate();
  });
});
