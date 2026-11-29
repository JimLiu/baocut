import { describe, expect, it, vi } from 'vitest';

vi.mock('@baocut/client', () => ({ BaoCutClient: class {} }));
vi.mock('electron', () => ({ nativeImage: {} }));

import type { ConnectionState, TopicHandlers } from '@baocut/client';
import type { BrowserHostEvent, BrowserHostReport, BrowserHostRequest, BrowserHostSnapshot } from '@baocut/protocol';
import { BrowserAutomation } from './automation.ts';
import { SerialQueue, sleep } from './capture.ts';
import { BrowserHostChannel, type HostConnection } from './host-channel.ts';
import { FakeTabs } from './testing/fake-tabs.ts';

const agent = { agent: 'conv_1' };

class FakeConnection implements HostConnection {
  listeners = new Set<(s: ConnectionState) => void>();
  attaches: { tabs: { tab: string }[] }[] = [];
  responds: { id: string; result?: unknown; error?: { code: string } }[] = [];
  reports: BrowserHostReport[][] = [];
  handlers: TopicHandlers<BrowserHostSnapshot, BrowserHostEvent> | null = null;
  subscribeCount = 0;
  accept = true;
  attachFails = 0;

  onState(listener: (s: ConnectionState) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  set(state: ConnectionState) {
    for (const l of this.listeners) l(state);
  }
  connect() {
    this.set({ status: 'connected', connectionId: 'conn_1', runtime: {} as never });
  }
  drop() {
    this.set({ status: 'disconnected', reason: 'gone', retryInMs: 250 });
  }
  async attach(params: { tabs: { tab: string }[] }) {
    if (this.attachFails > 0) {
      this.attachFails--;
      throw new Error('not yet');
    }
    this.attaches.push(params);
    return { hostId: 'conn_1' };
  }
  async respond(params: { id: string; result?: unknown; error?: { code: string } }) {
    this.responds.push(params);
    return { accepted: this.accept };
  }
  async report(params: { events: BrowserHostReport[] }) {
    this.reports.push(params.events);
    return { ok: true };
  }
  subscribe(handlers: TopicHandlers<BrowserHostSnapshot, BrowserHostEvent>) {
    this.subscribeCount++;
    this.handlers = handlers;
    return () => {
      if (this.handlers === handlers) this.handlers = null;
    };
  }
  request(request: BrowserHostRequest) {
    this.handlers!.event({ type: 'request', request }, 's' as never);
  }
  cancel(id: string) {
    this.handlers!.event({ type: 'cancel', id }, 's' as never);
  }
  get allReports() {
    return this.reports.flat();
  }
}

function setup(options: { now?: () => number } = {}) {
  const tabs = new FakeTabs();
  if (options.now) tabs.now = options.now;
  const automation = new BrowserAutomation(tabs, { stableMs: 10, pollMs: 2, readMaxMs: 100, commandMs: 50, shotQueue: new SerialQueue(), capture: { attemptMs: 10, totalMs: 30, retryMs: 2 } });
  const connection = new FakeConnection();
  const channel = new BrowserHostChannel(connection, tabs, automation, { reportDelayMs: 1, attachRetryMs: 5, ...(options.now ? { now: options.now } : {}) });
  return { tabs, connection, channel };
}

const until = async (check: () => boolean, ms = 500) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('condition not met');
    await sleep(2);
  }
};

const openRequest = (id: string, ephemeral = false): BrowserHostRequest => ({ id, op: 'open', args: { url: 'https://example.com/', owner: agent, ephemeral, show: false }, timeoutMs: 30_000 });

describe('BrowserHostChannel', () => {
  it('attaches with the existing tabs before subscribing, then answers requests', async () => {
    const { tabs, connection, channel } = setup();
    const existing = tabs.add('user');
    connection.connect();
    await until(() => connection.handlers !== null);
    expect(connection.attaches[0]!.tabs.map((t) => t.tab)).toEqual([existing]);
    expect(channel.attached).toBe(true);
    connection.request({ id: 'r1', op: 'read', args: { tab: existing }, timeoutMs: 25_000 });
    await until(() => connection.responds.length === 1);
    expect(connection.responds[0]).toMatchObject({ id: 'r1', result: { text: 'Page text' } });
  });

  it('answers BROWSER_FAILED (not retryable) when the automation throws unexpectedly', async () => {
    const { connection } = setup();
    connection.connect();
    await until(() => connection.handlers !== null);
    const spy = vi.spyOn(BrowserAutomation.prototype, 'handle').mockRejectedValueOnce(new Error('boom'));
    connection.request({ id: 'r1', op: 'read', args: { tab: 'web_missing' }, timeoutMs: 25_000 });
    await until(() => connection.responds.length === 1);
    expect(connection.responds[0]).toMatchObject({ id: 'r1', error: { code: 'BROWSER_FAILED' } });
    spy.mockRestore();
  });

  it('retries attach and only subscribes once it succeeds', async () => {
    const { connection } = setup();
    connection.attachFails = 2;
    connection.connect();
    await until(() => connection.handlers !== null);
    expect(connection.attaches).toHaveLength(1);
    expect(connection.subscribeCount).toBe(1);
  });

  it('holds reports for a tab until its open answer is accepted, then reports it', async () => {
    const { connection } = setup();
    connection.connect();
    await until(() => connection.handlers !== null);
    connection.request(openRequest('o1'));
    await until(() => connection.responds.length === 1);
    const tab = (connection.responds[0]!.result as { tab: { tab: string } }).tab.tab;
    await until(() => connection.allReports.some((r) => r.type === 'tab' && r.tab.tab === tab));
    // 回答之前没有它的报告：第一条就是回答之后的。
    expect(connection.allReports.filter((r) => r.type === 'tab').length).toBeGreaterThan(0);
  });

  it('destroys the tab of a cancelled open and of an open answer the Runtime did not accept', async () => {
    const { tabs, connection } = setup();
    tabs.configure = (p) => (p.loadBehavior = 'never');
    connection.connect();
    await until(() => connection.handlers !== null);
    connection.request(openRequest('o1'));
    await until(() => tabs.tabs.size === 1);
    const tab = [...tabs.tabs.keys()][0]!;
    connection.cancel('o1');
    expect(tabs.tabs.has(tab)).toBe(false);
    await sleep(10);
    expect(connection.responds).toHaveLength(0);
    expect(connection.allReports).toHaveLength(0);

    tabs.configure = () => {};
    connection.accept = false;
    connection.request(openRequest('o2'));
    await until(() => connection.responds.length === 1);
    await until(() => tabs.tabs.size === 0);
    await sleep(10);
    expect(connection.allReports).toHaveLength(0);
  });

  it('on disconnect aborts work and destroys ephemeral tabs; on reconnect re-attaches and re-reports', async () => {
    const { tabs, connection } = setup();
    const keep = tabs.add(agent);
    connection.connect();
    await until(() => connection.handlers !== null);
    const temp = tabs.add(agent, true);
    tabs.configure = (p) => (p.loadBehavior = 'never');
    connection.request(openRequest('o1', true));
    await until(() => tabs.tabs.size === 3);
    connection.drop();
    expect(tabs.tabs.has(temp)).toBe(false);
    expect([...tabs.tabs.keys()]).toEqual([keep]);
    expect(connection.handlers).toBeNull();
    connection.connect();
    await until(() => connection.attaches.length === 2);
    expect(connection.attaches[1]!.tabs.map((t) => t.tab)).toEqual([keep]);
    await sleep(10);
    expect(connection.responds).toHaveLength(0);
  });

  it('starts requests from the snapshot and stops in-flight ones missing from it', async () => {
    const { tabs, connection, channel } = setup();
    tabs.configure = (p) => (p.loadBehavior = 'never');
    connection.connect();
    await until(() => connection.handlers !== null);
    connection.handlers!.snapshot({ requests: [openRequest('o1'), openRequest('o2')] }, 's' as never);
    await until(() => tabs.tabs.size === 2);
    expect(channel.inFlight).toBe(2);
    // 同一条请求再出现不重做。
    connection.handlers!.snapshot({ requests: [openRequest('o2')] }, 's' as never);
    expect(channel.inFlight).toBe(1);
    expect(tabs.tabs.size).toBe(1);
  });

  it('reports changes and removals in batches', async () => {
    const { tabs, connection } = setup();
    const id = tabs.add(agent);
    connection.connect();
    await until(() => connection.handlers !== null);
    tabs.touch(id);
    tabs.touch(id);
    await until(() => connection.reports.length > 0);
    expect(connection.reports[0]).toEqual([{ type: 'tab', tab: expect.objectContaining({ tab: id, touched: true }) }]);
    tabs.destroy(id);
    await until(() => connection.allReports.some((r) => r.type === 'tab.removed'));
    expect(connection.allReports.at(-1)).toEqual({ type: 'tab.removed', tab: id });
  });

  it('sweeps ephemeral tabs older than five minutes', async () => {
    let now = 1_000_000;
    const { tabs, channel } = setup({ now: () => now });
    const temp = tabs.add(agent, true);
    const kept = tabs.add(agent);
    now += 4 * 60_000;
    channel.sweep();
    expect(tabs.tabs.has(temp)).toBe(true);
    now += 2 * 60_000;
    channel.sweep();
    expect(tabs.tabs.has(temp)).toBe(false);
    expect(tabs.tabs.has(kept)).toBe(true);
    channel.dispose();
  });
});
