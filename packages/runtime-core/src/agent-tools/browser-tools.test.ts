import { afterEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '@baocut/harness';
import { AGENT_MODES, decideApproval, type AgentMode, type RiskLevel } from '@baocut/protocol';
import { BrowserService } from '../browser/browser-service.ts';
import { FakeBrowserHost } from '../browser/testing/fake-browser-host.ts';
import { BrowserTools, browserRisk } from './browser-tools.ts';
import { ToolError } from './tool-catalog.ts';
import type { ToolPrincipal, ToolScope } from './tool-scope.ts';

const agent = { kind: 'agent', conversationId: 'conv_a' } as unknown as ToolPrincipal;

describe('browserRisk', () => {
  it('读已打开的标签是 read；给地址读、开标签是 command；其余是 read', () => {
    expect(browserRisk('browser_read', { tab: 'web_1' })).toBe('read');
    expect(browserRisk('browser_read', { url: 'https://example.com/' })).toBe('command');
    expect(browserRisk('browser_read', { urls: ['https://example.com/'] })).toBe('command');
    expect(browserRisk('browser_open', { url: 'https://example.com/' })).toBe('command');
    for (const name of ['browser_tabs', 'browser_snapshot', 'browser_screenshot', 'browser_close']) expect(browserRisk(name, {})).toBe('read');
  });
});

describe('BrowserTools.dispatch', () => {
  let browser: BrowserService;
  afterEach(() => browser?.close());

  /** 像 ToolScope 那样按访问模式定：自动就放行，问就记下来并放行（当用户同意了），拒绝就抛。 */
  const setup = (mode: AgentMode = 'auto', options: { enabled?: () => boolean; attach?: boolean } = {}) => {
    browser = new BrowserService({ log: silentLogger, enabled: options.enabled ?? (() => true) });
    const host = new FakeBrowserHost(browser);
    if (options.attach !== false) host.attach();
    host.pages['https://example.com/'] = { title: 'Example', text: 'Hello' };
    const asked: Array<{ tool: string; risk: RiskLevel; targets?: string[] }> = [];
    const authorize = vi.fn((principal: ToolPrincipal, write: boolean) => ({ principal, write, mode }));
    const confirm = vi.fn(async (_access: unknown, request: { tool: string; risk: RiskLevel; targets?: string[] }) => {
      const verdict = decideApproval(mode, request.risk);
      if (verdict === 'deny') throw new ToolError('PLAN_ONLY', 'denied');
      if (verdict === 'ask') {
        asked.push(request);
        return { decision: 'approved' } as never;
      }
      return undefined;
    });
    const tools = new BrowserTools({ browser: () => browser, scope: { authorize, confirm, saveRoot: () => process.cwd() } as unknown as ToolScope });
    return { tools, host, authorize, confirm, asked };
  };

  it.each(AGENT_MODES)('%s 模式：给地址读按 command 定，读已打开的标签不问；授权一律按不写', async (mode) => {
    const { tools, host, authorize, asked } = setup(mode);
    const read = (await tools.dispatch('browser_read', { url: 'https://example.com/' }, agent)) as { pages: Array<{ text: string; source: unknown }> };
    expect(read.pages[0]).toMatchObject({ text: 'Hello', source: { kind: 'web', url: 'https://example.com/' } });
    expect(authorize).toHaveBeenLastCalledWith(agent, false);
    expect(asked.length).toBe(decideApproval(mode, 'command') === 'ask' ? 1 : 0);
    if (asked.length) expect(asked[0]).toMatchObject({ tool: 'browser_read', risk: 'command', targets: ['https://example.com/'] });

    host.userTab('web_user1');
    browser.share('web_user1', 'conv_a');
    const before = asked.length;
    await tools.dispatch('browser_read', { tab: 'web_user1' }, agent);
    await tools.dispatch('browser_tabs', {}, agent);
    expect(asked.length).toBe(before);
  });

  it('打开标签按 command 问，结果带上审批；规划模式下也能开（command 在 plan 下是询问）', async () => {
    const { tools, asked } = setup('plan');
    const opened = (await tools.dispatch('browser_open', { url: 'https://example.com/' }, agent)) as Record<string, unknown>;
    expect(asked).toMatchObject([{ tool: 'browser_open', risk: 'command' }]);
    expect(opened).toMatchObject({ tab: expect.stringMatching(/^web_/), approval: { decision: 'approved' } });
  });

  it('不行的地址在问用户之前就拒绝，也不问宿主', async () => {
    const { tools, host, confirm } = setup('ask');
    await expect(tools.dispatch('browser_read', { url: 'http://127.0.0.1:8080/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_URL_BLOCKED' });
    await expect(tools.dispatch('browser_open', { url: 'file:///etc/hosts' }, agent)).rejects.toMatchObject({ code: 'BROWSER_URL_BLOCKED' });
    await expect(tools.dispatch('browser_read', { urls: ['https://example.com/', 'http://localhost/'] }, agent)).rejects.toMatchObject({ code: 'BROWSER_URL_BLOCKED' });
    expect(confirm).not.toHaveBeenCalled();
    expect(host.requests).toEqual([]);
  });

  it('做不了的调用不生成审批：总开关关着、没有宿主、标签到了上限', async () => {
    const off = setup('ask', { enabled: () => false });
    await expect(off.tools.dispatch('browser_read', { url: 'https://example.com/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_DISABLED' });
    await expect(off.tools.dispatch('browser_open', { url: 'https://example.com/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_DISABLED' });
    expect(off.confirm).not.toHaveBeenCalled();
    browser.close();

    const hostless = setup('ask', { attach: false });
    await expect(hostless.tools.dispatch('browser_read', { urls: ['https://example.com/', 'https://example.org/'] }, agent)).rejects.toMatchObject({ code: 'BROWSER_NO_HOST' });
    await expect(hostless.tools.dispatch('browser_open', { url: 'https://example.com/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_NO_HOST' });
    expect(hostless.confirm).not.toHaveBeenCalled();
    browser.close();

    const full = setup('ask');
    for (let i = 0; i < 5; i++) await browser.open('conv_a', { url: `https://example.com/${i}` });
    await expect(full.tools.dispatch('browser_open', { url: 'https://example.com/6' }, agent)).rejects.toMatchObject({ code: 'BROWSER_TOO_MANY_TABS' });
    expect(full.confirm).not.toHaveBeenCalled();
    // 读不开新标签，不受这个上限。
    await full.tools.dispatch('browser_read', { url: 'https://example.com/' }, agent);
    expect(full.confirm).toHaveBeenCalledTimes(1);
  });

  it('问的是去掉账号密码后的地址', async () => {
    const { tools, asked, host } = setup('ask');
    await tools.dispatch('browser_read', { url: 'https://me:pw@example.com/' }, agent);
    expect(asked[0]!.targets).toEqual(['https://example.com/']);
    expect(host.requests[0]!.args).toMatchObject({ url: 'https://example.com/' });
  });

  it('看不到的标签在问之前就回 BROWSER_TAB_NOT_FOUND', async () => {
    const { tools, confirm } = setup('ask');
    await expect(tools.dispatch('browser_read', { tab: 'web_nope' }, agent)).rejects.toMatchObject({ code: 'BROWSER_TAB_NOT_FOUND' });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('只给会话里的智能体；没有浏览器服务时 BROWSER_NO_HOST', async () => {
    const { tools } = setup();
    await expect(tools.dispatch('browser_tabs', {}, { kind: 'service' } as unknown as ToolPrincipal)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const bare = new BrowserTools({ browser: () => null, scope: {} as ToolScope });
    await expect(bare.dispatch('browser_tabs', {}, agent)).rejects.toMatchObject({ code: 'BROWSER_NO_HOST' });
  });

  it('六个工具只在智能体的面上', () => {
    const { tools } = setup();
    expect(Object.keys(tools.definitions).sort()).toEqual(['browser_close', 'browser_open', 'browser_read', 'browser_screenshot', 'browser_snapshot', 'browser_tabs']);
    for (const info of Object.values(tools.definitions)) expect(info.surfaces).toEqual(['agent']);
  });
});
