import { describe, expect, it } from 'vitest';
import type { BrowserHostRequest } from '@baocut/protocol';
import { BrowserAutomation } from './automation.ts';
import { AbortedError, SerialQueue, sleep } from './capture.ts';
import { FakeTabs, fakeImage, type FakePage } from './testing/fake-tabs.ts';

const agent = { agent: 'conv_1' };
let nextId = 0;
const req = (op: BrowserHostRequest['op'], args: Record<string, unknown>, timeoutMs = 25_000) => ({ id: `req_${++nextId}`, op, args, timeoutMs }) as BrowserHostRequest;

function setup() {
  const tabs = new FakeTabs();
  const automation = new BrowserAutomation(tabs, {
    stableMs: 30,
    pollMs: 5,
    readMaxMs: 300,
    commandMs: 100,
    capture: { attemptMs: 20, totalMs: 80, retryMs: 5 },
    shotQueue: new SerialQueue(),
  });
  return { tabs, automation, signal: new AbortController().signal };
}

/** 一个有按钮的页面：无障碍树、DOM 与盒模型。 */
function wirePage(page: FakePage, button = 'Buy') {
  page.debugger.handler = (method, params) => {
    switch (method) {
      case 'DOM.getDocument':
        return { root: { backendNodeId: 1, nodeType: 9, children: [{ backendNodeId: 10, nodeType: 1, localName: 'button', attributes: [] }] } };
      case 'Accessibility.getFullAXTree':
        return {
          nodes: [
            { nodeId: '1', role: { value: 'RootWebArea' }, name: { value: 'Shop' }, childIds: ['2'], backendDOMNodeId: 1 },
            { nodeId: '2', role: { value: 'button' }, name: { value: button }, parentId: '1', backendDOMNodeId: 10 },
          ],
        };
      case 'Accessibility.getPartialAXTree':
        return { nodes: [{ nodeId: '2', role: { value: 'button' }, name: { value: button }, backendDOMNodeId: params.backendNodeId }] };
      case 'DOM.describeNode':
        return { node: { backendNodeId: params.backendNodeId, nodeType: 1, localName: 'button', attributes: [] } };
      case 'DOM.getBoxModel':
        return { model: { border: [10, 20, 110, 20, 110, 60, 10, 60] } };
      case 'Page.getLayoutMetrics':
        return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600 } };
      default:
        return {};
    }
  };
}

describe('BrowserAutomation open', () => {
  it('creates the tab with the owner and answers at dom-ready', async () => {
    const { tabs, automation, signal } = setup();
    let created: string | undefined;
    const out = await automation.handle(req('open', { url: 'https://example.com/a', owner: agent, ephemeral: false, show: true }), signal, { onCreated: (t) => (created = t) });
    expect('result' in out).toBe(true);
    const result = (out as { result: { tab: { tab: string; owner: unknown; url: string; title: string } } }).result;
    expect(result.tab.tab).toBe(created);
    expect(result.tab.owner).toEqual(agent);
    expect(result.tab.title).toBe('Title of https://example.com/a');
    expect(tabs.page(created!).loads).toEqual(['https://example.com/a']);
  });

  it('opens anonymous tabs only as ephemeral ones', async () => {
    const { tabs, automation, signal } = setup();
    const out = await automation.handle(req('open', { url: 'https://example.com/a', owner: agent, ephemeral: true, show: false, anonymous: true }), signal);
    expect('result' in out).toBe(true);
    expect(tabs.created.at(-1)).toEqual({ owner: agent, ephemeral: true, show: false, anonymous: true });
    await automation.handle(req('open', { url: 'https://example.com/b', owner: agent, ephemeral: true, show: false }), signal);
    expect(tabs.created.at(-1)).not.toHaveProperty('anonymous');
    const refused = await automation.handle(req('open', { url: 'https://example.com/c', owner: agent, ephemeral: false, show: false, anonymous: true }), signal);
    expect(refused).toEqual({ error: { code: 'BROWSER_FAILED', message: expect.stringContaining('ephemeral') } });
    expect(tabs.created).toHaveLength(2);
  });

  it('refuses blocked addresses before creating a tab', async () => {
    const { tabs, automation, signal } = setup();
    const out = await automation.handle(req('open', { url: 'http://127.0.0.1:9/', owner: agent, ephemeral: true, show: false }), signal);
    expect(out).toEqual({ error: { code: 'BROWSER_URL_BLOCKED', message: expect.any(String) } });
    expect(tabs.tabs.size).toBe(0);
  });

  it('answers on a failed main-frame load too', async () => {
    const { tabs, automation, signal } = setup();
    tabs.configure = (p) => (p.loadBehavior = 'fail');
    const out = await automation.handle(req('open', { url: 'https://nowhere.example/', owner: agent, ephemeral: false, show: false }), signal);
    expect('result' in out).toBe(true);
  });

  it('rejects with AbortedError when cancelled while loading', async () => {
    const { tabs, automation } = setup();
    tabs.configure = (p) => (p.loadBehavior = 'never');
    const controller = new AbortController();
    const pending = automation.handle(req('open', { url: 'https://slow.example/', owner: agent, ephemeral: true, show: false }), controller.signal);
    await sleep(5);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
  });

  it('reports a login barrier', async () => {
    const { tabs, automation, signal } = setup();
    tabs.configure = (p) => (p.scripts.barrier = () => 'login');
    const out = (await automation.handle(req('open', { url: 'https://login.example/', owner: agent, ephemeral: false, show: false }), signal)) as { result: { barrier?: string; tab: { barrier?: string } } };
    expect(out.result.barrier).toBe('login');
    expect(out.result.tab.barrier).toBe('login');
  });
});

describe('BrowserAutomation read', () => {
  it('waits until the text length is stable and returns the main text', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    let length = 0;
    page.scripts = { probe: () => ({ state: 'complete', length: length < 30 ? (length += 10) : length }), text: () => 'Hello world' };
    const out = (await automation.handle(req('read', { tab: id }), signal)) as { result: Record<string, unknown> };
    expect(out.result).toEqual({ url: 'https://example.com/', title: 'Existing', text: 'Hello world' });
    expect(tabs.painted).toContain(id);
  });

  it('returns Markdown with format markdown, and plain text without format when the conversion throws or is empty', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    page.scripts = { text: () => 'Plain text', markdown: () => ({ text: '# Title\n\nBody', truncated: false, root: 'main' }) };
    const md = (await automation.handle(req('read', { tab: id }), signal)) as { result: Record<string, unknown> };
    expect(md.result).toEqual({ url: 'https://example.com/', title: 'Existing', text: '# Title\n\nBody', format: 'markdown' });
    page.scripts = { text: () => 'Plain text', markdown: () => ({ text: '  ', truncated: false, root: 'body' }) };
    expect(((await automation.handle(req('read', { tab: id }), signal)) as { result: Record<string, unknown> }).result).toEqual({ url: 'https://example.com/', title: 'Existing', text: 'Plain text' });
    page.scripts = { text: () => 'Plain text' };
    expect(((await automation.handle(req('read', { tab: id }), signal)) as { result: Record<string, unknown> }).result).toEqual({ url: 'https://example.com/', title: 'Existing', text: 'Plain text' });
  });

  it('marks partial when the page never settles', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    let n = 0;
    tabs.page(id).scripts = { probe: () => ({ state: 'interactive', length: n++ }) };
    const out = (await automation.handle(req('read', { tab: id }), signal)) as { result: { partial?: boolean } };
    expect(out.result.partial).toBe(true);
  });

  it('returns the crashed barrier without running scripts', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    tabs.page(id).crashed = true;
    const out = (await automation.handle(req('read', { tab: id }), signal)) as { result: { barrier?: string; text: string } };
    expect(out.result).toMatchObject({ barrier: 'crashed', text: '' });
  });

  it('refuses a tab that shows a local page the user allowed, even a user tab shared with it (#146)', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add('user');
    const page = tabs.page(id);
    page.scripts = { text: () => 'Secret dashboard' };
    for (const url of ['http://localhost:3000/', 'http://127.0.0.1:8080/x', 'http://[::1]:5000/']) {
      page.url = url;
      for (const op of ['read', 'snapshot', 'screenshot'] as const) {
        expect(await automation.handle(req(op, { tab: id }), signal)).toEqual({ error: { code: 'BROWSER_URL_BLOCKED', message: expect.stringContaining('loopback') } });
      }
    }
    page.url = 'https://example.com/';
    expect(await automation.handle(req('read', { tab: id }), signal)).toMatchObject({ result: { text: 'Secret dashboard' } });
  });

  it('fails with TAB_NOT_FOUND for an unknown tab', async () => {
    const { automation, signal } = setup();
    const out = await automation.handle(req('read', { tab: 'web_9_none' }), signal);
    expect(out).toMatchObject({ error: { code: 'BROWSER_TAB_NOT_FOUND' } });
  });

  it('runs commands on one tab one at a time', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    let active = 0;
    let peak = 0;
    page.scripts = {
      probe: () => {
        active++;
        peak = Math.max(peak, active);
        queueMicrotask(() => active--);
        return { state: 'complete', length: 5 };
      },
    };
    wirePage(page);
    const order: string[] = [];
    const a = automation.handle(req('read', { tab: id }), signal).then(() => order.push('read'));
    const b = automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal).then(() => order.push('snapshot'));
    await Promise.all([a, b]);
    expect(order).toEqual(['read', 'snapshot']);
    expect(peak).toBe(1);
  });
});

describe('BrowserAutomation snapshot and screenshot', () => {
  it('snapshots with refs and screenshots an element by ref', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    wirePage(page);
    page.zoom = 1.5;
    const snap = (await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal)) as { result: { text: string; truncated: boolean } };
    expect(snap.result.text).toBe('- button "Buy" [ref=e1]');
    const shot = (await automation.handle(req('screenshot', { tab: id, ref: 'e1' }), signal)) as { result: { width: number } };
    expect(shot.result.width).toBe(800);
    expect(page.captureRects.at(-1)).toEqual({ x: 15, y: 30, width: 150, height: 60 });
    expect(page.debugger.attachCount).toBe(1);
  });

  it('reports a stale ref after the element changed, after navigation, and for unknown refs', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    wirePage(page);
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    wirePage(page, 'Delete');
    expect(await automation.handle(req('screenshot', { tab: id, ref: 'e1' }), signal)).toMatchObject({ error: { code: 'BROWSER_REF_STALE' } });
    wirePage(page);
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    tabs.navigate(id, 'https://example.com/other');
    expect(await automation.handle(req('screenshot', { tab: id, ref: 'e1' }), signal)).toMatchObject({ error: { code: 'BROWSER_REF_STALE' } });
    expect(await automation.handle(req('screenshot', { tab: id, ref: 'e99' }), signal)).toMatchObject({ error: { code: 'BROWSER_REF_STALE' } });
  });

  it('clears refs and reattaches after the debugger is detached', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    wirePage(page);
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    page.debugger.forceDetach();
    expect(await automation.handle(req('screenshot', { tab: id, ref: 'e1' }), signal)).toMatchObject({ error: { code: 'BROWSER_REF_STALE' } });
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    expect(page.debugger.attachCount).toBe(2);
  });

  it('reuses a debugger someone else attached', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    wirePage(page);
    page.debugger.attach();
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    expect(page.debugger.attachCount).toBe(1);
  });

  it('refuses an unknown frame as stale', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    wirePage(tabs.page(id));
    expect(await automation.handle(req('snapshot', { tab: id, mode: 'full', frame: 'F00' }), signal)).toMatchObject({ error: { code: 'BROWSER_REF_STALE' } });
  });

  it('answers SCREENSHOT_NO_FRAME for blank and hanging captures', async () => {
    const { tabs, automation, signal } = setup();
    const id = tabs.add(agent);
    const page = tabs.page(id);
    page.capture = async () => fakeImage(800, 600, 0);
    expect(await automation.handle(req('screenshot', { tab: id }), signal)).toMatchObject({ error: { code: 'BROWSER_SCREENSHOT_NO_FRAME' } });
    page.capture = () => new Promise(() => {});
    expect(await automation.handle(req('screenshot', { tab: id }), signal)).toMatchObject({ error: { code: 'BROWSER_SCREENSHOT_NO_FRAME' } });
    expect(tabs.painted).toContain(id);
  });
});

describe('BrowserAutomation screenshot fallback', () => {
  it('falls back to CDP Page.captureScreenshot when capturePage fails (locked screen)', async () => {
    const tabs = new FakeTabs();
    const decoded: number[] = [];
    const automation = new BrowserAutomation(tabs, {
      commandMs: 100,
      shotQueue: new SerialQueue(),
      capture: { attemptMs: 2_000, totalMs: 3_000, retryMs: 5 },
      decodeImage: (png) => {
        decoded.push(png.length);
        return fakeImage(640, 480);
      },
    });
    const id = tabs.add(agent);
    const page = tabs.page(id);
    wirePage(page);
    page.capture = async () => {
      throw new Error('Current display surface not available for capture');
    };
    const base = page.debugger.handler;
    page.debugger.handler = (method, params) => (method === 'Page.captureScreenshot' ? { data: Buffer.from('png').toString('base64') } : base(method, params));
    const signal = new AbortController().signal;
    const shot = (await automation.handle(req('screenshot', { tab: id }), signal)) as { result: { width: number } };
    expect(shot.result.width).toBe(640);
    await automation.handle(req('snapshot', { tab: id, mode: 'interactive' }), signal);
    await automation.handle(req('screenshot', { tab: id, ref: 'e1' }), signal);
    const clip = page.debugger.commands.filter((c) => c.method === 'Page.captureScreenshot').at(-1)!.params.clip;
    expect(clip).toEqual({ x: 10, y: 20, width: 100, height: 40, scale: 1 });
    expect(decoded).toHaveLength(2);
  });
});

describe('BrowserAutomation unknown op', () => {
  it('answers BROWSER_FAILED for an op it does not know', async () => {
    const { automation, signal } = setup();
    expect(await automation.handle(req('fly' as BrowserHostRequest['op'], {}), signal)).toMatchObject({ error: { code: 'BROWSER_FAILED' } });
  });
});

describe('BrowserAutomation close', () => {
  it('closes agent tabs, refuses user tabs, and reports missing ones', async () => {
    const { tabs, automation, signal } = setup();
    const mine = tabs.add(agent);
    const users = tabs.add('user');
    expect(await automation.handle(req('close', { tab: mine }), signal)).toEqual({ result: {} });
    expect(tabs.tabs.has(mine)).toBe(false);
    expect(await automation.handle(req('close', { tab: users }), signal)).toMatchObject({ error: { code: 'BROWSER_FAILED' } });
    expect(await automation.handle(req('close', { tab: mine }), signal)).toMatchObject({ error: { code: 'BROWSER_TAB_NOT_FOUND' } });
  });
});
