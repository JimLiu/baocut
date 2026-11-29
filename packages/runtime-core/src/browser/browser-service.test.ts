import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { BROWSER_LIMITS, BROWSER_OP_TIMEOUT_MS, type BrowserEvent, type BrowserTabOwner } from '@baocut/protocol';
import { ToolError } from '../agent-tools/tool-catalog.ts';
import { BrowserService, sliceText } from './browser-service.ts';
import { FakeBrowserHost } from './testing/fake-browser-host.ts';

function service(options: { enabled?: () => boolean } = {}) {
  return new BrowserService({ log: silentLogger, enabled: options.enabled ?? (() => true), appOrigins: ['http://app.test:5173'] });
}

async function rejection(promise: Promise<unknown> | (() => unknown)): Promise<ToolError> {
  try {
    await (typeof promise === 'function' ? promise() : promise);
  } catch (error) {
    if (error instanceof ToolError) return error;
    throw error;
  }
  throw new Error('expected a rejection');
}

describe('BrowserService', () => {
  let browser: BrowserService;
  let host: FakeBrowserHost;

  beforeEach(() => {
    browser = service();
    host = new FakeBrowserHost(browser);
  });

  afterEach(() => {
    browser.close();
    vi.useRealTimers();
  });

  describe('归属', () => {
    it('智能体只看得到自己开的与用户交给它的标签，别的会话的一律 BROWSER_TAB_NOT_FOUND', async () => {
      host.attach();
      host.userTab('web_user1');
      const opened = (await browser.open('conv_a', { url: 'https://example.com/a' })) as { tab: string };

      expect(browser.tabs('conv_a').tabs.map((t) => [t.tab, t.owner])).toEqual([[opened.tab, 'agent']]);
      expect(browser.tabs('conv_b').tabs).toEqual([]);
      const error = await rejection(browser.read('conv_b', { tab: opened.tab }));
      expect(error.code).toBe('BROWSER_TAB_NOT_FOUND');
      expect(error.extra.retryable).toBe(false);
      expect((await rejection(browser.read('conv_a', { tab: 'web_user1' }))).code).toBe('BROWSER_TAB_NOT_FOUND');
    });

    it('交给会话之后这条会话能读，收回之后又看不到；智能体的标签不能转交', async () => {
      host.attach();
      host.pages['https://example.com/'] = { title: 'Example', text: 'Signed-in page' };
      host.userTab('web_user1');

      browser.share('web_user1', 'conv_a');
      expect(browser.tabs('conv_a').tabs).toMatchObject([{ tab: 'web_user1', owner: 'user' }]);
      expect(browser.tabs('conv_b').tabs).toEqual([]);
      const read = await browser.read('conv_a', { tab: 'web_user1' });
      expect(read.pages[0]).toMatchObject({ tab: 'web_user1', text: 'Signed-in page', source: { kind: 'web', url: 'https://example.com/' } });

      browser.revoke('web_user1', 'conv_a');
      expect((await rejection(browser.read('conv_a', { tab: 'web_user1' }))).code).toBe('BROWSER_TAB_NOT_FOUND');

      const opened = (await browser.open('conv_a', { url: 'https://example.com/a' })) as { tab: string };
      expect(() => browser.share(opened.tab, 'conv_b')).toThrow(/Only tabs the user opened/);
    });

    it('智能体关不了用户交来的标签', async () => {
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      expect((await rejection(browser.closeTab('conv_a', 'web_user1'))).code).toBe('FORBIDDEN');
      expect(host.ops()).not.toContain('close');
    });

    it('browser 主题报告标签、交给了谁与有没有调用在进行；临时标签不进主题', async () => {
      host.attach();
      const events: BrowserEvent[] = [];
      browser.topic.subscribe(undefined, (e) => events.push(e.event));
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      host.pages['https://example.com/x'] = { title: 'X', text: 'x' };
      await browser.read('conv_a', { url: 'https://example.com/x' });

      expect(events.filter((e) => e.type === 'tab').map((e) => (e as { tab: { tab: string } }).tab.tab)).toEqual(['web_user1', 'web_user1']);
      expect(browser.snapshot()).toMatchObject({ hosts: 1, tabs: [{ tab: 'web_user1', sharedWith: ['conv_a'], available: true, busy: false }] });

      const busy: boolean[] = [];
      browser.topic.subscribe(undefined, (e) => {
        if (e.event.type === 'tab') busy.push(e.event.tab.busy);
      });
      await browser.read('conv_a', { tab: 'web_user1' });
      expect(busy).toEqual([true, false]);
    });
  });

  describe('宿主通道', () => {
    it('没有宿主时回 BROWSER_NO_HOST（可重试），带下一步', async () => {
      const error = await rejection(browser.read('conv_a', { url: 'https://example.com/' }));
      expect(error.code).toBe('BROWSER_NO_HOST');
      expect(error.extra).toMatchObject({ retryable: true, next: expect.stringContaining('desktop app') });
    });

    it('登记了但没订阅的宿主收不到请求', async () => {
      browser.attach('conn_x', { capabilities: { ops: ['open'] }, tabs: [] });
      expect((await rejection(browser.open('conv_a', { url: 'https://example.com/' }))).code).toBe('BROWSER_NO_HOST');
    });

    it('没登记的连接订阅不了 browser-host，也回答不了', () => {
      expect(() => browser.subscribeHost('conn_other', undefined, () => {})).toThrow(/browserHost.attach/);
      expect(() => browser.respond('conn_other', { id: 'breq_1', result: {} })).toThrow(/not a browser host/);
    });

    it('别的宿主回答不了这个宿主的请求；快照里有还没回答的请求', async () => {
      host.attach();
      host.handlers.open = () => 'hang';
      const other = new FakeBrowserHost(browser, 'conn_other');
      other.handlers.open = () => 'hang';
      other.attach();
      const pending = browser.open('conv_a', { url: 'https://example.com/' });
      await Promise.resolve();
      // 最近登记的宿主接新标签。
      expect(host.requests).toEqual([]);
      const request = other.requests[0]!;
      const owner = other;
      const stranger = host;
      expect(browser.respond(stranger.id, { id: request.id, result: {} })).toEqual({ accepted: false });
      expect(browser.subscribeHost(owner.id, undefined, () => {}).result).toMatchObject({ mode: 'snapshot', snapshot: { requests: [request] } });
      owner.disconnect();
      await expect(pending).rejects.toMatchObject({ code: 'BROWSER_NO_HOST' });
    });

    it('宿主中途断线：没回答的请求以可重试的 BROWSER_NO_HOST 失败，标签记为不可用', async () => {
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      host.handlers.read = () => 'hang';
      const pending = browser.read('conv_a', { tab: 'web_user1' });
      await Promise.resolve();
      expect(host.ops()).toEqual(['read']);
      host.disconnect();

      const error = await rejection(pending);
      expect(error.code).toBe('BROWSER_NO_HOST');
      expect(error.extra.retryable).toBe(true);
      expect(browser.tabs('conv_a').tabs).toMatchObject([{ tab: 'web_user1', available: false }]);
      expect(browser.snapshot()).toMatchObject({ hosts: 0, tabs: [{ tab: 'web_user1', available: false }] });
      expect((await rejection(browser.read('conv_a', { tab: 'web_user1' }))).code).toBe('BROWSER_NO_HOST');
    });

    it('重新登记：以报告为准，交给会话的记录留着，没报告的标签没了', async () => {
      host.attach();
      host.userTab('web_user1');
      host.userTab('web_user2');
      browser.share('web_user1', 'conv_a');
      host.disconnect();

      const again = new FakeBrowserHost(browser, 'conn_host2');
      again.pages['https://example.com/'] = { title: 'Example', text: 'back' };
      again.attach([{ ...host.tabs.get('web_user1')! }]);
      expect(browser.snapshot().tabs.map((t) => [t.tab, t.available, t.sharedWith])).toEqual([['web_user1', true, ['conv_a']]]);
      const read = await browser.read('conv_a', { tab: 'web_user1' });
      expect(read.pages[0]!.text).toBe('back');
    });

    it('超时：BROWSER_TIMEOUT（可重试），宿主收到 cancel，晚到的回答不算数', async () => {
      vi.useFakeTimers();
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      host.handlers.read = () => 'hang';
      const pending = browser.read('conv_a', { tab: 'web_user1' });
      const caught = rejection(pending);
      await vi.advanceTimersByTimeAsync(BROWSER_OP_TIMEOUT_MS.read + 1);
      const error = await caught;
      expect(error.code).toBe('BROWSER_TIMEOUT');
      expect(error.extra.retryable).toBe(true);
      expect(host.cancelled).toEqual([host.requests[0]!.id]);
      expect(browser.respond(host.id, { id: host.requests[0]!.id, result: { url: 'x', title: '', text: '' } })).toEqual({ accepted: false });
    });

    it('宿主回答的错误照原样交给智能体，带 retryable', async () => {
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      host.handlers.screenshot = () => ({ error: { code: 'BROWSER_SCREENSHOT_NO_FRAME', message: 'blank' } });
      const error = await rejection(browser.screenshot('conv_a', { tab: 'web_user1' }, os.tmpdir()));
      expect(error.code).toBe('BROWSER_SCREENSHOT_NO_FRAME');
      expect(error.extra.retryable).toBe(true);
    });

    it('形状不对的结果：调用失败，宿主收到 invalid-request', async () => {
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      host.handlers.read = () => 'hang';
      const pending = rejection(browser.read('conv_a', { tab: 'web_user1' }));
      await Promise.resolve();
      expect(() => browser.respond(host.id, { id: host.requests[0]!.id, result: { text: 42 } })).toThrow(/Malformed read result/);
      expect((await pending).code).toBe('INTERNAL');
    });
  });

  describe('地址', () => {
    it.each([
      ['http://localhost:3000/', 'loopback'],
      ['http://127.0.0.1/', 'loopback'],
      ['http://[::1]/', 'loopback'],
      ['file:///etc/passwd', 'scheme'],
      ['javascript:alert(1)', 'scheme'],
      ['http://app.test:5173/index.html', 'app-origin'],
      ['not a url', 'invalid'],
    ])('拒绝 %s（%s），不问宿主', async (url, reason) => {
      host.attach();
      const error = await rejection(browser.read('conv_a', { url }));
      expect(error.code).toBe('BROWSER_URL_BLOCKED');
      expect(error.extra).toMatchObject({ retryable: false, details: { reason } });
      expect(host.requests).toEqual([]);
    });

    it('去掉地址里的账号密码再交给宿主', async () => {
      host.attach();
      await browser.open('conv_a', { url: 'https://user:secret@example.com/private' });
      expect(host.requests[0]).toMatchObject({ op: 'open', args: { url: 'https://example.com/private', owner: { agent: 'conv_a' }, ephemeral: false } });
    });

    it('几个地址里有一个不行，整次拒绝，一个都不读', async () => {
      host.attach();
      expect((await rejection(browser.read('conv_a', { urls: ['https://example.com/', 'http://localhost/'] }))).code).toBe('BROWSER_URL_BLOCKED');
      expect(host.requests).toEqual([]);
    });
  });

  describe('读', () => {
    it('临时标签：打开、读、关掉，不进标签列表', async () => {
      host.attach();
      host.pages['https://example.com/'] = { title: 'Example', text: 'Hello web' };
      const read = await browser.read('conv_a', { url: 'https://example.com/' });
      expect(read.pages).toEqual([
        { url: 'https://example.com/', title: 'Example', text: 'Hello web', offset: 0, totalChars: 9, source: { kind: 'web', url: 'https://example.com/' } },
      ]);
      expect(host.ops()).toEqual(['open', 'read', 'close']);
      expect(host.requests[0]).toMatchObject({ args: { ephemeral: true, show: false } });
      expect(browser.tabs('conv_a').tabs).toEqual([]);
      expect(browser.snapshot().tabs).toEqual([]);
    });

    it('读失败也关掉临时标签', async () => {
      host.attach();
      host.handlers.read = () => ({ error: { code: 'BROWSER_TIMEOUT', message: 'slow' } });
      expect((await rejection(browser.read('conv_a', { url: 'https://example.com/' }))).code).toBe('BROWSER_TIMEOUT');
      expect(host.ops()).toEqual(['open', 'read', 'close']);
      expect(host.tabs.size).toBe(0);
    });

    it('几个地址：一页失败不连累别的页', async () => {
      host.attach();
      host.pages['https://example.com/a'] = { title: 'A', text: 'aaa' };
      host.handlers.read = (args) => {
        const state = host.tabs.get(args.tab)!;
        return state.url.endsWith('/b') ? { error: { code: 'BROWSER_NOT_ACTIONABLE', message: 'nope' } } : { url: state.url, title: 'A', text: 'aaa' };
      };
      const read = await browser.read('conv_a', { urls: ['https://example.com/a', 'https://example.com/b'] });
      expect(read.pages[0]).toMatchObject({ text: 'aaa' });
      expect(read.pages[1]).toMatchObject({ url: 'https://example.com/b', error: { code: 'BROWSER_NOT_ACTIONABLE', retryable: true } });
      expect(host.ops().filter((op) => op === 'close')).toHaveLength(2);
    });

    it('分页：默认 8000 字符，nextOffset 接着读，maxChars 最多 20000', async () => {
      host.attach();
      host.pages['https://example.com/'] = { title: 'Long', text: 'x'.repeat(30_000) };
      const first = await browser.read('conv_a', { url: 'https://example.com/' });
      expect(first.pages[0]).toMatchObject({ offset: 0, nextOffset: 8_000, totalChars: 30_000 });
      expect(first.pages[0]!.text).toHaveLength(8_000);
      const next = await browser.read('conv_a', { url: 'https://example.com/', offset: 8_000, maxChars: 50_000 });
      expect(next.pages[0]).toMatchObject({ offset: 8_000, nextOffset: 28_000 });
      const last = await browser.read('conv_a', { url: 'https://example.com/', offset: 28_000, maxChars: 20_000 });
      expect(last.pages[0]!.text).toHaveLength(2_000);
      expect(last.pages[0]!.nextOffset).toBeUndefined();
    });

    it('一次调用的结果总量不超过 200 KB：后面的页截短，capped 并给 nextOffset', async () => {
      host.attach();
      const urls = Array.from({ length: 8 }, (_, i) => `https://example.com/${i}`);
      // 每页 20000 个汉字 = 60 KB：第四页就满了。
      for (const url of urls) host.pages[url] = { title: url, text: '字'.repeat(20_000) };
      const read = await browser.read('conv_a', { urls, maxChars: 20_000 });
      const bytes = read.pages.reduce((sum, page) => sum + Buffer.byteLength(page.text, 'utf8'), 0);
      expect(bytes).toBeLessThanOrEqual(BROWSER_LIMITS.callBytes);
      expect(read.pages.slice(0, 3).every((p) => !p.capped && p.text.length === 20_000)).toBe(true);
      expect(read.pages[3]).toMatchObject({ capped: true, nextOffset: read.pages[3]!.text.length });
      expect(read.pages[7]).toMatchObject({ text: '', capped: true, nextOffset: 0 });
    });

    it('sliceText 不切开代理对', () => {
      const text = `a${'😀'.repeat(3)}`;
      expect(sliceText(text, 0, 2, 100)).toBe(1);
      expect(sliceText(text, 0, 3, 100)).toBe(3);
      // 5 个字节只放得下 a 和一个表情（UTF-16 下标 3）。
      expect(sliceText(text, 0, 10, 5)).toBe(3);
    });

    const blockedOpen = (barrier: 'login' | 'crashed') => (args: { url: string; owner: BrowserTabOwner }) => {
      const tab = { tab: 'web_login', url: args.url, title: 'Sign in', owner: args.owner, loading: false, shown: false, touched: false, ephemeral: true };
      host.tabs.set(tab.tab, tab);
      return { tab, barrier };
    };

    it('页面上有登录框（login）：照样读，正文与 barrier 一起回', async () => {
      host.attach();
      host.pages['https://example.com/article'] = { title: 'Article', text: 'Article body' };
      host.handlers.open = blockedOpen('login');
      const read = await browser.read('conv_a', { url: 'https://example.com/article' });
      expect(read.pages[0]).toMatchObject({ barrier: 'login', text: 'Article body' });
      expect(host.ops()).toEqual(['open', 'read', 'close']);
    });

    it('页面崩了（crashed）：不读，只回 barrier', async () => {
      host.attach();
      host.handlers.open = blockedOpen('crashed');
      const read = await browser.read('conv_a', { url: 'https://example.com/private' });
      expect(read.pages[0]).toMatchObject({ barrier: 'crashed', text: '' });
      expect(host.ops()).toEqual(['open', 'close']);
    });
  });

  describe('上限', () => {
    it('每条会话最多 5 个智能体标签，别的会话不受影响', async () => {
      host.attach();
      await Promise.all(Array.from({ length: 5 }, (_, i) => browser.open('conv_a', { url: `https://example.com/${i}` })));
      const error = await rejection(browser.open('conv_a', { url: 'https://example.com/6' }));
      expect(error.code).toBe('BROWSER_TOO_MANY_TABS');
      expect(error.extra.retryable).toBe(false);
      await browser.open('conv_b', { url: 'https://example.com/' });
      const first = browser.tabs('conv_a').tabs[0]!.tab;
      await browser.closeTab('conv_a', first);
      await browser.open('conv_a', { url: 'https://example.com/6' });
    });

    it('同时开着的临时标签不超过 4 个，多的排队', async () => {
      host.attach();
      const releases: Array<() => void> = [];
      let open = 0;
      let peak = 0;
      host.handlers.read = (args) =>
        new Promise((resolve) => {
          open++;
          peak = Math.max(peak, open);
          releases.push(() => {
            open--;
            resolve({ url: host.tabs.get(args.tab)!.url, title: '', text: 'ok' });
          });
        });
      const urls = Array.from({ length: 8 }, (_, i) => `https://example.com/${i}`);
      const pending = browser.read('conv_a', { urls });
      for (let round = 0; round < 20 && releases.length < 4; round++) await new Promise((r) => setTimeout(r, 0));
      expect(releases).toHaveLength(4);
      expect(host.ops().filter((op) => op === 'open')).toHaveLength(4);
      while (releases.length) {
        releases.shift()!();
        for (let round = 0; round < 10; round++) await new Promise((r) => setTimeout(r, 0));
      }
      const read = await pending;
      expect(read.pages.every((p) => p.text === 'ok')).toBe(true);
      expect(peak).toBe(4);
    });

    it('没被看过也没被碰过的智能体标签，回合结束 10 分钟后关掉；看过的留着', async () => {
      vi.useFakeTimers();
      host.attach();
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'running' });
      const idle = (await browser.open('conv_a', { url: 'https://example.com/idle' })) as { tab: string };
      const seen = (await browser.open('conv_a', { url: 'https://example.com/seen' })) as { tab: string };
      browser.report(host.id, [{ type: 'tab', tab: { ...host.tabs.get(seen.tab)!, shown: true } }]);

      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs * 2);
      expect(browser.tabs('conv_a').tabs).toHaveLength(2);

      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'completed' });
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs - 1000);
      expect(browser.tabs('conv_a').tabs).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(2000);
      expect(browser.tabs('conv_a').tabs.map((t) => t.tab)).toEqual([seen.tab]);
      expect(host.requests.filter((r) => r.op === 'close').map((r) => r.args)).toEqual([{ tab: idle.tab }]);
    });

    it('新回合开始时停下空闲计时', async () => {
      vi.useFakeTimers();
      host.attach();
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'running' });
      await browser.open('conv_a', { url: 'https://example.com/' });
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'completed' });
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs / 2);
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'running' });
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs);
      expect(browser.tabs('conv_a').tabs).toHaveLength(1);
    });
  });

  describe('回合与会话', () => {
    it('一条会话有两个任务在跑：先结束的那个不让标签开始算空闲，都结束了才算', async () => {
      vi.useFakeTimers();
      host.attach();
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'running' });
      browser.taskChanged({ taskId: 'task_2', conversationId: 'conv_a', status: 'running' });
      await browser.open('conv_a', { url: 'https://example.com/' });
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'completed' });
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs * 2);
      expect(browser.tabs('conv_a').tabs).toHaveLength(1);
      browser.taskRemoved('task_2');
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs + 1000);
      expect(browser.tabs('conv_a').tabs).toEqual([]);
    });

    it('回合停下：这条会话没回答的请求以 CANCELLED 失败、宿主收到 cancel，临时标签照样关掉；别的会话不受影响', async () => {
      host.attach();
      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'running' });
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_b');
      host.handlers.read = () => 'hang';
      const mine = rejection(browser.read('conv_a', { url: 'https://example.com/' }));
      const theirs = browser.read('conv_b', { tab: 'web_user1' }).catch((e: unknown) => e);
      for (let i = 0; i < 10 && host.ops().filter((op) => op === 'read').length < 2; i++) await new Promise((r) => setTimeout(r, 0));
      const tabOf = (r: { args: unknown }) => (r.args as { tab?: string }).tab;
      const myRead = host.requests.find((r) => r.op === 'read' && tabOf(r) !== 'web_user1')!;

      browser.taskChanged({ taskId: 'task_1', conversationId: 'conv_a', status: 'stopping' });
      const error = await mine;
      expect(error.code).toBe('CANCELLED');
      expect(error.extra.retryable).toBe(false);
      expect(host.cancelled).toEqual([myRead.id]);
      expect(host.ops().at(-1)).toBe('close');
      expect(host.requests.at(-1)!.args).toEqual({ tab: tabOf(myRead) });
      expect(browser.respond(host.id, { id: myRead.id, result: { url: 'x', title: '', text: '' } })).toEqual({ accepted: false });
      // 别的会话的请求还在等。
      const theirRead = host.requests.find((r) => r.op === 'read' && tabOf(r) === 'web_user1')!;
      browser.respond(host.id, { id: theirRead.id, result: { url: 'https://example.com/', title: 'Example', text: 'ok' } });
      expect(await theirs).toMatchObject({ pages: [{ text: 'ok' }] });
    });

    it('会话删掉：关掉它开的标签，把它从交出去的标签上去掉', async () => {
      host.attach();
      host.userTab('web_user1');
      browser.share('web_user1', 'conv_a');
      browser.share('web_user1', 'conv_b');
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const kept = (await browser.open('conv_b', { url: 'https://example.com/b' })) as { tab: string };
      browser.conversationRemoved('conv_a');
      await new Promise((r) => setTimeout(r, 0));
      expect(host.requests.filter((r) => r.op === 'close').map((r) => r.args)).toEqual([{ tab: opened.tab }]);
      expect(browser.snapshot().tabs.map((t) => [t.tab, t.sharedWith])).toEqual([
        ['web_user1', ['conv_b']],
        [kept.tab, []],
      ]);
    });

    it('宿主已经没有这个标签（关时回 BROWSER_TAB_NOT_FOUND）：算关掉了', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      host.tabs.delete(opened.tab);
      host.handlers.close = () => ({ error: { code: 'BROWSER_TAB_NOT_FOUND', message: 'gone' } });
      expect(await browser.closeTab('conv_a', opened.tab)).toEqual({ ok: true, tab: opened.tab });
      expect(browser.tabs('conv_a').tabs).toEqual([]);
    });

    it('空闲关闭时宿主已经没有这个标签：记录照样去掉', async () => {
      vi.useFakeTimers();
      host.attach();
      await browser.open('conv_a', { url: 'https://example.com/' });
      host.handlers.close = () => ({ error: { code: 'BROWSER_TAB_NOT_FOUND', message: 'gone' } });
      await vi.advanceTimersByTimeAsync(BROWSER_LIMITS.idleCloseMs + 1000);
      expect(browser.tabs('conv_a').tabs).toEqual([]);
    });
  });

  describe('问之前先查', () => {
    it('preflight：总开关、宿主与标签上限', async () => {
      expect((await rejection(() => browser.preflight('conv_a', 'read'))).code).toBe('BROWSER_NO_HOST');
      host.attach();
      browser.preflight('conv_a', 'read');
      for (let i = 0; i < 5; i++) await browser.open('conv_a', { url: `https://example.com/${i}` });
      browser.preflight('conv_a', 'read');
      expect((await rejection(() => browser.preflight('conv_a', 'open'))).code).toBe('BROWSER_TOO_MANY_TABS');
      browser.preflight('conv_b', 'open');
    });
  });

  describe('总开关', () => {
    it('browser.agentAccess 关掉时一律 BROWSER_DISABLED，不问宿主', async () => {
      let enabled = false;
      browser = service({ enabled: () => enabled });
      host = new FakeBrowserHost(browser).attach();
      for (const call of [
        () => browser.read('conv_a', { url: 'https://example.com/' }),
        () => browser.open('conv_a', { url: 'https://example.com/' }),
        () => browser.tabs('conv_a'),
        () => browser.snapshotOf('conv_a', { tab: 'web_x' }),
        () => browser.screenshot('conv_a', { tab: 'web_x' }, os.tmpdir()),
        () => browser.closeTab('conv_a', 'web_x'),
      ]) {
        const error = await rejection(call);
        expect(error.code).toBe('BROWSER_DISABLED');
        expect(error.extra.retryable).toBe(false);
      }
      expect(host.requests).toEqual([]);
      enabled = true;
      await browser.open('conv_a', { url: 'https://example.com/' });
    });
  });

  describe('快照与截图', () => {
    it('快照按模式的字符上限截在行尾，末尾写明', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const lines = Array.from({ length: 2000 }, (_, i) => `- button "Item ${i}" [ref=e${i}]`).join('\n');
      host.handlers.snapshot = () => ({ url: 'https://example.com/', title: 'Example', text: lines, truncated: false });
      const snap = await browser.snapshotOf('conv_a', { tab: opened.tab });
      expect(snap.truncated).toBe(true);
      const text = snap.text as string;
      expect(text.length).toBeLessThanOrEqual(BROWSER_LIMITS.snapshotChars.interactive + 200);
      expect(text.split('\n').at(-1)).toMatch(/^- \[truncated:/);
      expect(text.split('\n').at(-2)).toMatch(/\[ref=e\d+\]$/);
      expect(snap.source).toEqual({ kind: 'web', url: 'https://example.com/' });
    });

    it('browser_open 带 snapshot 时一起回快照', async () => {
      host.attach();
      const opened = await browser.open('conv_a', { url: 'https://example.com/', snapshot: true });
      expect(opened).toMatchObject({ snapshot: { mode: 'interactive', text: '- link "Next" [ref=e1]' }, source: { kind: 'web' } });
      expect(host.ops()).toEqual(['open', 'snapshot']);
    });

    it('截图写成 <工作目录>/.baocut-out/browser/<tab>/shot-<n>.jpg，序号递增，重启后接着往下', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-browser-shot-'));
      try {
        host.attach();
        const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
        const first = await browser.screenshot('conv_a', { tab: opened.tab }, root);
        const second = await browser.screenshot('conv_a', { tab: opened.tab, ref: 'e3' }, root);
        const dir = await fs.realpath(path.join(root, '.baocut-out', 'browser', opened.tab));
        expect(first).toMatchObject({ tab: opened.tab, file: path.join(dir, 'shot-1.jpg'), width: 1280, height: 800 });
        expect(second.file).toBe(path.join(dir, 'shot-2.jpg'));
        expect(host.requests.at(-1)).toMatchObject({ op: 'screenshot', args: { tab: opened.tab, ref: 'e3' } });
        expect((await fs.readFile(first.file as string))[0]).toBe(0xff);

        const restarted = service();
        const again = new FakeBrowserHost(restarted, 'conn_again');
        again.attach([{ ...host.tabs.get(opened.tab)! }]);
        const third = await restarted.screenshot('conv_a', { tab: opened.tab }, root);
        expect(third.file).toBe(path.join(dir, 'shot-3.jpg'));
        restarted.close();
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    });

    it('不是 JPEG 的截图不写文件', async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-browser-shot-'));
      try {
        host.attach();
        const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
        host.handlers.screenshot = () => ({ data: Buffer.from('<svg/>').toString('base64'), width: 10, height: 10 });
        expect((await rejection(browser.screenshot('conv_a', { tab: opened.tab }, root))).code).toBe('INTERNAL');
        await expect(fs.readdir(path.join(root, '.baocut-out'))).rejects.toThrow();
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    });
  });
  describe('接管', () => {
    const tick = () => new Promise((r) => setTimeout(r, 0));

    it('接管：没回答的调用带着 user-control 照常结束、宿主收到 cancel；之后不问宿主，交还后照常', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      host.handlers.snapshot = () => 'hang';
      const pending = browser.snapshotOf('conv_a', { tab: opened.tab });
      for (let i = 0; i < 10 && !host.ops().includes('snapshot'); i++) await tick();
      const request = host.requests.find((r) => r.op === 'snapshot')!;

      const events: BrowserEvent[] = [];
      browser.topic.subscribe(undefined, (e) => events.push(e.event));
      expect(browser.takeover(opened.tab).tab).toMatchObject({ tab: opened.tab, control: 'user' });
      expect(await pending).toMatchObject({ tab: opened.tab, barrier: 'user-control', text: '' });
      expect(host.cancelled).toEqual([request.id]);
      expect(events.some((e) => e.type === 'tab' && e.tab.control === 'user')).toBe(true);

      const before = host.requests.length;
      expect((await browser.read('conv_a', { tab: opened.tab })).pages[0]).toMatchObject({ barrier: 'user-control', text: '' });
      expect(await browser.snapshotOf('conv_a', { tab: opened.tab })).toMatchObject({ barrier: 'user-control' });
      expect(await browser.screenshot('conv_a', { tab: opened.tab }, os.tmpdir())).toMatchObject({ barrier: 'user-control' });
      expect(await browser.closeTab('conv_a', opened.tab)).toEqual({ ok: false, tab: opened.tab, barrier: 'user-control' });
      expect(browser.tabs('conv_a').tabs[0]).toMatchObject({ tab: opened.tab, barrier: 'user-control' });
      expect(host.requests.length).toBe(before);

      expect(browser.handback(opened.tab).tab.control).toBeUndefined();
      delete host.handlers.snapshot;
      expect(await browser.snapshotOf('conv_a', { tab: opened.tab })).not.toHaveProperty('barrier');
    });

    it('只接管智能体够得着的标签：没交出去的用户标签与不存在的回 not-found；收回、会话删掉清掉接管', async () => {
      host.attach();
      host.userTab('web_user1');
      expect(() => browser.takeover('web_user1')).toThrow(expect.objectContaining({ code: 'not-found' }));
      expect(() => browser.takeover('web_nope')).toThrow(expect.objectContaining({ code: 'not-found' }));

      browser.share('web_user1', 'conv_a');
      browser.takeover('web_user1');
      expect(browser.revoke('web_user1', 'conv_a').tab.control).toBeUndefined();

      browser.share('web_user1', 'conv_a');
      browser.share('web_user1', 'conv_b');
      browser.takeover('web_user1');
      browser.conversationRemoved('conv_a');
      // 还交给了 conv_b：接管留着。
      expect(browser.snapshot().tabs[0]).toMatchObject({ tab: 'web_user1', control: 'user' });
      browser.conversationRemoved('conv_b');
      expect(browser.snapshot().tabs[0]!.control).toBeUndefined();
      browser.share('web_user1', 'conv_c');
      expect((await browser.read('conv_c', { tab: 'web_user1' })).pages[0]).not.toHaveProperty('barrier');
    });

    it('接管不碰别的标签与关标签的请求', async () => {
      host.attach();
      const a = (await browser.open('conv_a', { url: 'https://example.com/a' })) as { tab: string };
      const b = (await browser.open('conv_a', { url: 'https://example.com/b' })) as { tab: string };
      host.handlers.read = () => 'hang';
      const other = browser.read('conv_a', { tab: b.tab }).catch((e: unknown) => e);
      for (let i = 0; i < 10 && !host.ops().includes('read'); i++) await tick();
      browser.takeover(a.tab);
      expect(host.cancelled).toEqual([]);
      const read = host.requests.find((r) => r.op === 'read')!;
      browser.respond(host.id, { id: read.id, result: { url: 'https://example.com/b', title: 'B', text: 'still here' } });
      expect(await other).toMatchObject({ pages: [{ text: 'still here' }] });
    });
  });

  describe('操作页面', () => {
    const tick = () => new Promise((r) => setTimeout(r, 0));
    const link = { role: 'link', name: 'Docs', tag: 'a', href: 'https://example.com/docs', inForm: false, submits: false, editable: false, sensitive: false, disabled: false };
    const allow = async () => {};

    it('先要事实、分级、问，再做；结果带目标、对话框；snapshot 一起回，快照失败不让动作失败', async () => {
      host.attach();
      host.elements = { e1: link };
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const plans: unknown[] = [];
      host.handlers.act = () => ({ url: 'https://example.com/docs', title: 'Docs', dialogs: [{ type: 'confirm', message: 'Leave?', handled: 'dismissed' }] });
      const result = await browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' }, snapshot: true }, async (plan) => {
        plans.push(plan);
      });
      expect(plans).toMatchObject([{ tab: opened.tab, site: 'example.com', risk: 'command', reason: 'control', facts: { name: 'Docs' } }]);
      expect(host.ops().slice(-3)).toEqual(['facts', 'act', 'snapshot']);
      expect(result).toMatchObject({
        ok: true,
        url: 'https://example.com/docs',
        target: { role: 'link', name: 'Docs' },
        dialogs: [{ type: 'confirm', handled: 'dismissed' }],
        snapshot: { text: '- link "Next" [ref=e1]' },
        source: { kind: 'web', url: 'https://example.com/docs' },
      });

      host.handlers.snapshot = () => ({ error: { code: 'BROWSER_TIMEOUT', message: 'slow' } });
      const partial = await browser.act('conv_a', { tab: opened.tab, action: { kind: 'scroll', dy: 300 }, snapshot: true }, allow);
      expect(partial).toMatchObject({ ok: true, snapshotError: { code: 'BROWSER_TIMEOUT', retryable: true } });
      expect(partial).not.toHaveProperty('snapshot');
    });

    it('页面想开的新窗口没开，地址放在 popups 里；没有就不带', async () => {
      host.attach();
      host.elements = { e1: { ...link, name: ' Open in\n new tab ' } };
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      host.popups = ['https://example.org/new'];
      expect(await browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, allow)).toMatchObject({ ok: true, target: { name: 'Open in new tab' }, popups: ['https://example.org/new'] });
      host.popups = [];
      expect(await browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, allow)).not.toHaveProperty('popups');
    });

    it('剪贴板快捷键在要事实、问用户之前就拒绝', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const before = host.requests.length;
      const asked = vi.fn(allow);
      for (const key of ['Control+V', 'Meta+C', 'Shift+Insert']) {
        const error = await rejection(browser.act('conv_a', { tab: opened.tab, action: { kind: 'press', key } }, asked));
        expect(error).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('type or fill') });
      }
      expect(host.requests.length).toBe(before);
      expect(asked).not.toHaveBeenCalled();
    });

    it('问不过：动作不做', async () => {
      host.attach();
      host.elements = { e1: link };
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const denied = new ToolError('APPROVAL_DENIED', 'no');
      await expect(browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, async () => Promise.reject(denied))).rejects.toBe(denied);
      expect(host.ops()).not.toContain('act');
    });

    it('页面挡住：ok 为 false 带 barrier；要登录时动作照算做了', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      host.handlers.act = () => ({ url: 'https://example.com/', title: 'Check', barrier: 'human-verification' });
      expect(await browser.act('conv_a', { tab: opened.tab, action: { kind: 'reload' }, snapshot: true }, allow)).toMatchObject({ ok: false, barrier: 'human-verification' });
      expect(host.ops()).not.toContain('snapshot');
      host.handlers.act = () => ({ url: 'https://example.com/login', title: 'Sign in', barrier: 'login' });
      expect(await browser.act('conv_a', { tab: opened.tab, action: { kind: 'back' } }, allow)).toMatchObject({ ok: true, barrier: 'login' });
    });

    it('宿主的错误带下一步；看不到的标签、不认 act 的旧宿主在问之前就失败', async () => {
      host.capabilities = ['open', 'read', 'snapshot', 'screenshot', 'close'];
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const asked = vi.fn(allow);
      expect((await rejection(browser.act('conv_a', { tab: opened.tab, action: { kind: 'reload' } }, asked))).code).toBe('BROWSER_FAILED');
      expect((await rejection(browser.act('conv_b', { tab: opened.tab, action: { kind: 'reload' } }, asked))).code).toBe('BROWSER_TAB_NOT_FOUND');
      expect(asked).not.toHaveBeenCalled();

      host.capabilities = ['open', 'read', 'snapshot', 'screenshot', 'close', 'facts', 'act'];
      host.attach();
      const stale = await rejection(browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e9' } }, asked));
      expect(stale).toMatchObject({ code: 'BROWSER_REF_STALE', extra: { retryable: false, next: expect.stringContaining('browser_snapshot') } });
      expect(asked).not.toHaveBeenCalled();
    });

    it('navigate 的地址先查（去掉账号密码），不行的不问宿主', async () => {
      host.attach();
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
      const before = host.requests.length;
      expect((await rejection(browser.act('conv_a', { tab: opened.tab, action: { kind: 'navigate', url: 'file:///etc/passwd' } }, allow))).code).toBe('BROWSER_URL_BLOCKED');
      expect(host.requests.length).toBe(before);
      await browser.act('conv_a', { tab: opened.tab, action: { kind: 'navigate', url: 'https://me:pw@example.org/' } }, allow);
      expect(host.requests.at(-1)!.args).toMatchObject({ action: { kind: 'navigate', url: 'https://example.org/' } });
      expect(browser.tabs('conv_a').tabs[0]).toMatchObject({ url: 'https://example.org/' });
    });

    it('接管：之后的操作不问宿主；问用户时被接管，动作不做；做到一半被接管，带 user-control 回来', async () => {
      host.attach();
      host.elements = { e1: link };
      const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };

      // 等用户同意的时候用户接管了。
      const waiting = browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, async () => {
        browser.takeover(opened.tab);
      });
      expect(await waiting).toMatchObject({ ok: false, barrier: 'user-control', target: { name: 'Docs' } });
      expect(host.ops()).not.toContain('act');

      // 接管着：facts 也不问。
      const before = host.requests.length;
      expect(await browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, allow)).toMatchObject({ ok: false, barrier: 'user-control' });
      expect(host.requests.length).toBe(before);

      // 交还之后，做到一半被接管：宿主收到 cancel。
      browser.handback(opened.tab);
      host.handlers.act = () => 'hang';
      const running = browser.act('conv_a', { tab: opened.tab, action: { kind: 'click', ref: 'e1' } }, allow);
      for (let i = 0; i < 10 && !host.ops().includes('act'); i++) await tick();
      const request = host.requests.find((r) => r.op === 'act')!;
      browser.takeover(opened.tab);
      expect(await running).toMatchObject({ ok: false, barrier: 'user-control' });
      expect(host.cancelled).toContain(request.id);
    });
  });

  describe('上传与下载', () => {
    const fileInput = { role: 'button', name: 'Cover image', tag: 'input', type: 'file', inForm: true, submits: false, editable: false, sensitive: false, disabled: false };
    let work: string;
    let outside: string;

    beforeEach(async () => {
      const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-browser-files-')));
      work = path.join(base, 'work');
      outside = path.join(base, 'outside');
      await fs.mkdir(work);
      await fs.mkdir(outside);
    });

    afterEach(async () => {
      await fs.rm(path.dirname(work), { recursive: true, force: true });
    });

    async function openTab(): Promise<string> {
      host.attach();
      host.elements = { e1: fileInput, e2: { ...fileInput, tag: 'button', type: 'button' } };
      return ((await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string }).tab;
    }

    it('上传：相对路径按工作目录解析，宿主拿到绝对路径；总是 high（reason upload）', async () => {
      const tab = await openTab();
      await fs.mkdir(path.join(work, 'img'));
      await fs.writeFile(path.join(work, 'img', 'cover.png'), 'png');
      await fs.writeFile(path.join(work, 'b.txt'), 'b');
      const plans: { risk: string; reason: string; action: unknown }[] = [];
      const result = await browser.act('conv_a', { tab, action: { kind: 'upload', ref: 'e1', paths: ['img/cover.png', path.join(work, 'b.txt')] }, workDir: work }, async (plan) => {
        plans.push(plan);
      });
      expect(plans).toMatchObject([{ risk: 'high', reason: 'upload' }]);
      expect(host.uploads).toEqual([[path.join(work, 'img', 'cover.png'), path.join(work, 'b.txt')]]);
      expect(result).toMatchObject({ ok: true, target: { name: 'Cover image' } });
    });

    it('上传：工作目录以外、经符号链接出去、不存在、目录、不是文件输入框，都在问之前拒绝', async () => {
      const tab = await openTab();
      await fs.writeFile(path.join(outside, 'secret.txt'), 'secret');
      await fs.symlink(path.join(outside, 'secret.txt'), path.join(work, 'link.txt'));
      await fs.writeFile(path.join(work, 'ok.txt'), 'ok');
      await fs.mkdir(path.join(work, 'dir'));
      const asked = vi.fn(async () => {});
      const upload = (paths: string[], ref = 'e1') => rejection(browser.act('conv_a', { tab, action: { kind: 'upload', ref, paths }, workDir: work }, asked));

      expect(await upload([path.join(outside, 'secret.txt')])).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining('outside the conversation working directory') });
      expect(await upload(['../outside/secret.txt'])).toMatchObject({ code: 'FORBIDDEN' });
      expect(await upload(['link.txt'])).toMatchObject({ code: 'FORBIDDEN' });
      expect(await upload(['missing.txt'])).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('No such file') });
      expect(await upload(['dir'])).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('not a regular file') });
      expect(await upload(['ok.txt'], 'e2')).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('not a file input') });
      expect((await rejection(browser.act('conv_a', { tab, action: { kind: 'upload', ref: 'e1', paths: ['ok.txt'] } }, asked))).code).toBe('FORBIDDEN');
      expect(asked).not.toHaveBeenCalled();
      expect(host.ops()).not.toContain('act');
    });

    it('上传：超过大小上限的文件拒绝', async () => {
      const tab = await openTab();
      const big = path.join(work, 'big.bin');
      const handle = await fs.open(big, 'w');
      await handle.truncate(BROWSER_LIMITS.uploadBytes + 1);
      await handle.close();
      const error = await rejection(browser.act('conv_a', { tab, action: { kind: 'upload', ref: 'e1', paths: ['big.bin'] }, workDir: work }, async () => {}));
      expect(error).toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('upload limit') });
    });

    it('下载挪进工作目录的 downloads/：站点给的文件名只当文件名，重名加序号，失败的记成错误', async () => {
      const tab = await openTab();
      host.elements.e3 = { role: 'link', name: 'Get', tag: 'a', href: 'https://example.com/f', inForm: false, submits: false, editable: false, sensitive: false, disabled: false };
      const temp = path.join(outside, 'host-temp');
      await fs.mkdir(temp);
      const stage = async (name: string, body: string) => {
        const file = path.join(temp, `${name}.part`);
        await fs.writeFile(file, body);
        return file;
      };
      host.downloads = [
        { filename: '../../x', url: 'https://example.com/x', path: await stage('a', 'hostile') },
        { filename: 'report.pdf', url: 'https://example.com/r', bytes: 5, path: await stage('b', 'first') },
        { filename: 'big.iso', url: 'https://example.com/big', error: 'too-large' },
      ];
      const first = await browser.act('conv_a', { tab, action: { kind: 'click', ref: 'e3' }, workDir: work }, async () => {});
      const dir = path.join(work, '.baocut-out', 'browser', 'downloads');
      expect(first.downloads).toEqual([
        { file: path.join(dir, 'x'), filename: 'x', bytes: 7, url: 'https://example.com/x' },
        { file: path.join(dir, 'report.pdf'), filename: 'report.pdf', bytes: 5, url: 'https://example.com/r' },
        { filename: 'big.iso', url: 'https://example.com/big', error: 'too-large' },
      ]);
      expect(await fs.readFile(path.join(dir, 'x'), 'utf8')).toBe('hostile');
      expect(await fs.readdir(temp)).toEqual([]);
      expect(await fs.readdir(path.dirname(work))).toEqual(['outside', 'work']);

      // 重名不覆盖；宿主给的路径不是普通文件（符号链接）的记成失败，动作照样成功。
      await fs.symlink(path.join(outside, 'host-temp'), path.join(outside, 'dir-link'));
      host.downloads = [
        { filename: 'report.pdf', url: 'https://example.com/r', path: await stage('c', 'second') },
        { filename: 'linked.txt', url: 'https://example.com/l', path: path.join(outside, 'dir-link') },
      ];
      const second = await browser.act('conv_a', { tab, action: { kind: 'click', ref: 'e3' }, workDir: work }, async () => {});
      expect(second.ok).toBe(true);
      expect(second.downloads).toEqual([
        { file: path.join(dir, 'report (1).pdf'), filename: 'report (1).pdf', bytes: 6, url: 'https://example.com/r' },
        { filename: 'linked.txt', url: 'https://example.com/l', error: 'failed' },
      ]);
      expect(await fs.readFile(path.join(dir, 'report.pdf'), 'utf8')).toBe('first');

      host.downloads = [];
      expect(await browser.act('conv_a', { tab, action: { kind: 'click', ref: 'e3' }, workDir: work }, async () => {})).not.toHaveProperty('downloads');
    });

    it('下载：超过大小上限的不挪、删掉宿主的临时文件；.baocut-out 经符号链接出了工作目录时一个也不挪', async () => {
      const tab = await openTab();
      host.elements.e3 = { role: 'link', name: 'Get', tag: 'a', href: 'https://example.com/f', inForm: false, submits: false, editable: false, sensitive: false, disabled: false };
      const temp = path.join(outside, 'host-temp');
      await fs.mkdir(temp);
      const big = path.join(temp, 'big.part');
      const handle = await fs.open(big, 'w');
      await handle.truncate(BROWSER_LIMITS.downloadBytes + 1);
      await handle.close();
      host.downloads = [{ filename: 'big.iso', url: 'https://example.com/big', bytes: 1, path: big }];
      const tooBig = await browser.act('conv_a', { tab, action: { kind: 'click', ref: 'e3' }, workDir: work }, async () => {});
      expect(tooBig.downloads).toEqual([{ filename: 'big.iso', url: 'https://example.com/big', error: 'too-large' }]);
      expect(await fs.readdir(temp)).toEqual([]);

      const elsewhere = path.join(outside, 'elsewhere');
      await fs.mkdir(elsewhere);
      await fs.symlink(elsewhere, path.join(work, '.baocut-out'));
      const small = path.join(temp, 'a.part');
      await fs.writeFile(small, 'a');
      host.downloads = [
        { filename: 'a.txt', url: 'https://example.com/a', path: small },
        { filename: 'b.txt', url: 'https://example.com/b', error: 'timeout' },
      ];
      const escaped = await browser.act('conv_a', { tab, action: { kind: 'click', ref: 'e3' }, workDir: work }, async () => {});
      expect(escaped.ok).toBe(true);
      expect(escaped.downloads).toEqual([
        { filename: 'a.txt', url: 'https://example.com/a', error: 'failed' },
        { filename: 'b.txt', url: 'https://example.com/b', error: 'timeout' },
      ]);
      expect(await fs.readdir(path.join(elsewhere, 'browser', 'downloads'))).toEqual([]);
      expect(await fs.readFile(small, 'utf8')).toBe('a');
    });
  });

  describe('Markdown 与不带登录状态的读', () => {
    it('宿主给了 format: markdown 就带上，分页照字符算；anonymous 交给临时标签的 open', async () => {
      host.attach();
      const text = `# Title\n\n${'word '.repeat(100)}`;
      host.pages['https://example.com/md'] = { title: 'MD', text, format: 'markdown' };
      host.pages['https://example.com/plain'] = { title: 'Plain', text: 'plain' };
      const md = await browser.read('conv_a', { url: 'https://example.com/md', maxChars: 100 });
      expect(md.pages[0]).toMatchObject({ format: 'markdown', text: text.slice(0, 100), totalChars: text.length, nextOffset: 100 });
      const plain = await browser.read('conv_a', { url: 'https://example.com/plain' });
      expect(plain.pages[0]).not.toHaveProperty('format');
      await browser.read('cli_conn1', { url: 'https://example.com/plain', anonymous: true });
      expect(host.opened.map((o) => o.anonymous)).toEqual([false, false, true]);
    });
  });
});
