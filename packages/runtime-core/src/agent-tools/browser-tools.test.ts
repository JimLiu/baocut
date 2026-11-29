import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { silentLogger, unattendedMode } from '@baocut/harness';
import { RcAgentTools } from '@baocut/protocol/messages/runtime-core';
import { AGENT_MODES, decideApproval, parseApprovalDetails, type AgentMode, type ApprovalDetails, type BrowserElementFacts, type RiskLevel } from '@baocut/protocol';
import { BrowserService } from '../browser/browser-service.ts';
import { FakeBrowserHost } from '../browser/testing/fake-browser-host.ts';
import { BrowserTools, browserRisk } from './browser-tools.ts';
import { PAID_TOOLS } from './paid-calls.ts';
import { ToolError } from './tool-catalog.ts';
import { confirmRisk, type ToolPrincipal, type ToolScope } from './tool-scope.ts';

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
  const setup = (mode: AgentMode = 'auto', options: { enabled?: () => boolean; attach?: boolean; unattended?: boolean } = {}) => {
    browser = new BrowserService({ log: silentLogger, enabled: options.enabled ?? (() => true) });
    const host = new FakeBrowserHost(browser);
    if (options.attach !== false) host.attach();
    host.pages['https://example.com/'] = { title: 'Example', text: 'Hello' };
    const asked: Array<{ tool: string; risk: RiskLevel; targets?: string[]; summary?: string }> = [];
    const authorize = vi.fn((principal: ToolPrincipal, write: boolean) => ({ principal, write, mode }));
    // 无人在场的回合：Harness 把模式降到不高于 auto（Bot 技术方案 §14.2），付费调用另升 `high`（`confirmRisk`）。
    const effective = options.unattended ? unattendedMode(mode) : mode;
    const confirm = vi.fn(async (_access: unknown, request: { tool: string; risk: RiskLevel; targets?: string[]; summary?: string }) => {
      const risk = confirmRisk(request as never, options.unattended ? { role: 'thread', attended: false } : null);
      const verdict = decideApproval(effective, risk);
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

  it('终端与 MCP 服务只能给地址读：不带登录状态的临时标签，结果写明；会话里的读带登录状态', async () => {
    const { tools, host } = setup('ask');
    const cli = { kind: 'local', client: 'cli', connectionId: 'conn_1', cwd: process.cwd(), projectDir: null } as unknown as ToolPrincipal;
    const service = { kind: 'service', serviceId: 'svc_1', clientId: 'client_1', clientName: 'Claude', signal: new AbortController().signal } as unknown as ToolPrincipal;
    host.pages['https://example.com/account'] = { title: 'Account', text: 'Please sign in' };
    host.handlers.read = (args) => {
      const state = host.tabs.get(args.tab)!;
      const page = host.pages[state.url]!;
      return { url: state.url, title: page.title, text: page.text, ...(state.url.endsWith('/account') ? { barrier: 'login' as const } : {}) };
    };

    await tools.dispatch('browser_read', { url: 'https://example.com/' }, agent);
    const read = (await tools.dispatch('browser_read', { urls: ['https://example.com/', 'https://example.com/account'] }, cli)) as Record<string, unknown> & { pages: Array<Record<string, unknown>> };
    expect(read).toMatchObject({ anonymous: true, note: expect.stringContaining("without the user's sign-ins") });
    expect(read.pages[0]).toMatchObject({ text: 'Hello' });
    expect(read.pages[0]).not.toHaveProperty('next');
    expect(read.pages[1]).toMatchObject({ barrier: 'login', next: expect.stringContaining('BaoCut conversation') });
    await tools.dispatch('browser_read', { url: 'https://example.com/' }, service);
    expect(host.opened.map((o) => o.anonymous)).toEqual([false, true, true, true]);

    for (const principal of [cli, service]) {
      await expect(tools.dispatch('browser_read', { tab: 'web_user1' }, principal)).rejects.toMatchObject({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('Give url or urls') });
      await expect(tools.dispatch('browser_open', { url: 'https://example.com/' }, principal)).rejects.toMatchObject({ code: 'FORBIDDEN' });
      await expect(tools.dispatch('browser_act', { tab: 'web_x', kind: 'back' }, principal)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('终端读时没有宿主：BROWSER_NO_HOST，下一步是打开桌面应用；不生成审批', async () => {
    const { tools, confirm } = setup('ask', { attach: false });
    const cli = { kind: 'local', client: 'cli', connectionId: 'conn_1', cwd: process.cwd(), projectDir: null } as unknown as ToolPrincipal;
    await expect(tools.dispatch('browser_read', { url: 'https://example.com/' }, cli)).rejects.toMatchObject({
      code: 'BROWSER_NO_HOST',
      extra: { next: expect.stringContaining('Open or install the BaoCut desktop app') },
    });
    expect(confirm).not.toHaveBeenCalled();
  });

  it('会话里读、桌面应用没开：用无窗口宿主，结果带 anonymous 与说明，要登录的页面的下一步是打开桌面应用；风险与审批照旧', async () => {
    const { tools, host, asked } = setup('ask', { attach: false });
    host.windowless = true;
    host.capabilities = ['open', 'read', 'close'];
    let attached = false;
    browser.useWindowless({
      unavailable: () => null,
      acquire: async () => {
        if (!attached) host.attach([]);
        attached = true;
        return { hostId: host.id, release: () => {} };
      },
    });
    host.pages['https://example.com/account'] = { title: 'Account', text: 'Please sign in' };
    host.handlers.read = (args) => {
      const state = host.tabs.get(args.tab)!;
      const page = host.pages[state.url]!;
      return { url: state.url, title: page.title, text: page.text, ...(state.url.endsWith('/account') ? { barrier: 'login' as const } : {}) };
    };
    const read = (await tools.dispatch('browser_read', { urls: ['https://example.com/', 'https://example.com/account'] }, agent)) as Record<string, unknown> & {
      pages: Array<Record<string, unknown>>;
    };
    expect(read).toMatchObject({ anonymous: true, note: expect.stringContaining("without the user's sign-ins"), approval: { decision: 'approved' } });
    expect(read.pages[0]).not.toHaveProperty('next');
    expect(read.pages[1]).toMatchObject({ barrier: 'login', next: expect.stringContaining('open the BaoCut desktop app') });
    expect(asked).toMatchObject([{ tool: 'browser_read', risk: 'command' }]);
    expect(host.opened.map((o) => o.anonymous)).toEqual([true, true]);
    // 开标签仍然要桌面应用。
    await expect(tools.dispatch('browser_open', { url: 'https://example.com/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_NO_HOST' });
    await expect(tools.dispatch('browser_read', { url: 'http://localhost:3000/' }, agent)).rejects.toMatchObject({ code: 'BROWSER_URL_BLOCKED' });
  });

  it('只有 browser_read 也在终端与 MCP 服务的面上，别的只在智能体的面上', () => {
    const { tools } = setup();
    expect(Object.keys(tools.definitions).sort()).toEqual([
      'browser_act',
      'browser_close',
      'browser_open',
      'browser_read',
      'browser_screenshot',
      'browser_snapshot',
      'browser_tabs',
    ]);
    for (const [name, info] of Object.entries(tools.definitions)) expect(info.surfaces).toEqual(name === 'browser_read' ? ['agent', 'mcp', 'cli'] : ['agent']);
    const read = tools.definitions.browser_read!;
    expect(read.positional).toBe('url');
    expect(read.surfaceDescriptions?.cli).toMatch(/^Read the text of public web pages in BaoCut's built-in browser, without the user's sign-ins\./);
    expect(read.surfaceDescriptions?.mcp).toContain('ask level');
    // 示例在三个面上都能用：不给 tab。
    for (const example of read.examples) expect(example.args).not.toHaveProperty('tab');
  });
});

describe('browser_act', () => {
  let browser: BrowserService;
  afterEach(() => browser?.close());

  const facts = (over: Partial<BrowserElementFacts>): BrowserElementFacts => ({
    role: 'button',
    name: '',
    tag: 'button',
    inForm: false,
    submits: false,
    editable: false,
    sensitive: false,
    disabled: false,
    ...over,
  });

  const setup = async (mode: AgentMode = 'auto', options: { unattended?: boolean; workDir?: string } = {}) => {
    browser = new BrowserService({ log: silentLogger, enabled: () => true });
    const host = new FakeBrowserHost(browser).attach();
    host.elements = {
      e1: facts({ role: 'link', name: 'Docs', tag: 'a', href: 'https://example.com/docs' }),
      e2: facts({ name: 'Publish', submits: true, inForm: true, form: [
        { name: 'Title', value: 'Hello world', sensitive: false },
        { name: 'Password', value: '', sensitive: true },
      ] }),
      e3: facts({ role: 'textbox', name: ' Password \n', tag: 'input', type: 'password', editable: true, sensitive: true, inForm: true }),
      e4: facts({ role: 'textbox', name: 'Search', tag: 'input', type: 'text', editable: true }),
      e5: facts({ name: 'Next' }),
      e6: facts({ role: 'searchbox', name: 'Search videos', tag: 'input', type: 'search', editable: true, inForm: true, search: true }),
      e7: facts({ name: 'Cover image', tag: 'input', type: 'file', inForm: true }),
    };
    const asked: Array<{ tool: string; risk: RiskLevel; targets?: string[]; summary: string; details?: ApprovalDetails }> = [];
    const effective = options.unattended ? unattendedMode(mode) : mode;
    let answer: 'approved' | 'declined' = 'approved';
    const confirm = vi.fn(async (_access: unknown, request: { tool: string; risk: RiskLevel; targets?: string[]; summary: string; details?: ApprovalDetails }) => {
      const risk = confirmRisk(request as never, options.unattended ? { role: 'thread', attended: false } : null);
      const verdict = decideApproval(effective, risk);
      if (verdict === 'deny') throw new ToolError('PLAN_ONLY', 'denied');
      if (verdict === 'ask') {
        asked.push(request);
        if (answer === 'declined') throw new ToolError('APPROVAL_DENIED', 'declined');
        return { mode: effective, risk, decidedBy: 'user' } as never;
      }
      return { mode: effective, risk, decidedBy: 'auto' } as never;
    });
    const tools = new BrowserTools({
      browser: () => browser,
      scope: { authorize: (principal: ToolPrincipal) => ({ principal }), confirm, saveRoot: () => options.workDir ?? process.cwd() } as unknown as ToolScope,
    });
    const opened = (await browser.open('conv_a', { url: 'https://example.com/' })) as { tab: string };
    const act = (args: Record<string, unknown>) => tools.dispatch('browser_act', { tab: opened.tab, ...args }, agent) as Promise<Record<string, unknown>>;
    return { tools, host, confirm, asked, tab: opened.tab, act, decline: () => (answer = 'declined') };
  };

  it('普通操作在 auto 下不问；提交类每次都问，摘要写站点、动作、目标与要交出去的字段（敏感字段只写名字）', async () => {
    const { act, asked, host } = await setup('auto');
    expect(await act({ kind: 'click', ref: 'e1' })).toMatchObject({ ok: true, target: { role: 'link', name: 'Docs' }, approval: { risk: 'command', decidedBy: 'auto' } });
    await act({ kind: 'click', ref: 'e5' });
    await act({ kind: 'type', ref: 'e4', text: 'baocut' });
    await act({ kind: 'scroll', dy: 500 });
    await act({ kind: 'navigate', url: 'https://example.com/search?q=baocut' });
    expect(asked).toEqual([]);

    const published = await act({ kind: 'click', ref: 'e2' });
    expect(published).toMatchObject({ ok: true, approval: { risk: 'high', decidedBy: 'user' } });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ tool: 'browser_act', risk: 'high', targets: ['https://example.com/search?q=baocut'] });
    const sep = RcAgentTools.listSeparator().text;
    expect(asked[0]!.summary).toBe(
      RcAgentTools.browserActSends({
        summary: RcAgentTools.browserActClick({ site: 'example.com', target: 'Publish' }),
        fields: [RcAgentTools.browserActField({ name: 'Title', value: 'Hello world' }).text, RcAgentTools.browserActFieldHidden({ name: 'Password' }).text].join(sep),
      }).text,
    );
    // 字段的值用各语言自己的引号，不用直引号。
    expect(asked[0]!.summary).not.toContain('"');
    // 一次同意只管这一个动作：同样的点击再问一次。
    await act({ kind: 'click', ref: 'e2' });
    expect(asked).toHaveLength(2);
    await act({ kind: 'type', ref: 'e4', text: 'baocut', submit: true });
    expect(asked).toHaveLength(3);
    expect(asked[2]!.summary).toBe(RcAgentTools.browserActTypeSubmit({ site: 'example.com', target: 'Search', text: 'baocut' }).text);
    await act({ kind: 'click', ref: 'e1', onDialog: 'accept' });
    expect(asked[3]!.summary).toBe(RcAgentTools.browserActAcceptDialog({ summary: RcAgentTools.browserActClick({ site: 'example.com', target: 'Docs' }) }).text);
    // 结构化内容只有上传有：别的动作只带摘要。
    expect(asked.every((a) => !('details' in a))).toBe(true);
    expect(host.ops().filter((op) => op === 'act')).toHaveLength(9);
  });

  it('在搜索框里打字带 submit 在 auto 下不问；同样的动作在普通输入框里问', async () => {
    const { act, asked } = await setup('auto');
    expect(await act({ kind: 'type', ref: 'e6', text: 'baocut', submit: true })).toMatchObject({ ok: true, approval: { risk: 'command', decidedBy: 'auto' } });
    expect(asked).toEqual([]);
    await act({ kind: 'type', ref: 'e4', text: 'baocut', submit: true });
    expect(asked).toMatchObject([{ risk: 'high' }]);
  });

  it('剪贴板快捷键：参数错误，不问也不做', async () => {
    const { act, confirm, host } = await setup('fullAccess');
    await expect(act({ kind: 'press', key: 'Control+V' })).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(confirm).not.toHaveBeenCalled();
    expect(host.ops()).not.toContain('facts');
  });

  it('敏感输入框：不生成审批、不发 act，带下一步', async () => {
    const { act, confirm, host } = await setup('fullAccess');
    const error = await act({ kind: 'type', ref: 'e3', text: 'hunter2' }).catch((e: unknown) => e as ToolError);
    expect(error).toMatchObject({ code: 'BROWSER_SENSITIVE_FIELD', extra: { retryable: false, next: expect.stringContaining('Ask the user') } });
    expect((error as ToolError).message).toMatch(/^"Password" is a password/);
    host.focused = host.elements.e3!;
    await expect(act({ kind: 'press', key: 'a' })).rejects.toMatchObject({ code: 'BROWSER_SENSITIVE_FIELD' });
    expect(confirm).not.toHaveBeenCalled();
    expect(host.ops()).not.toContain('act');
  });

  it('用户拒绝了：动作不做', async () => {
    const { act, host, decline } = await setup('ask');
    decline();
    await expect(act({ kind: 'click', ref: 'e1' })).rejects.toMatchObject({ code: 'APPROVAL_DENIED' });
    expect(host.ops()).not.toContain('act');
  });

  it('plan：打开与普通操作问，提交类拒绝', async () => {
    const { act, asked, host } = await setup('plan');
    await act({ kind: 'click', ref: 'e1' });
    expect(asked).toMatchObject([{ risk: 'command' }]);
    await expect(act({ kind: 'click', ref: 'e2' })).rejects.toMatchObject({ code: 'PLAN_ONLY' });
    await expect(act({ kind: 'press', key: 'Enter', ref: 'e4' })).rejects.toMatchObject({ code: 'PLAN_ONLY' });
    expect(host.ops().filter((op) => op === 'act')).toHaveLength(1);
  });

  it('fullAccess 不问；无人在场的回合里 fullAccess 降到 auto：普通操作照做，提交类要问', async () => {
    const full = await setup('fullAccess');
    await full.act({ kind: 'click', ref: 'e2' });
    expect(full.asked).toEqual([]);
    browser.close();

    const unattended = await setup('fullAccess', { unattended: true });
    await unattended.act({ kind: 'click', ref: 'e1' });
    expect(unattended.asked).toEqual([]);
    await unattended.act({ kind: 'click', ref: 'e2' });
    expect(unattended.asked).toMatchObject([{ risk: 'high' }]);
    // 操作页面不花钱：不在付费工具里，无人在场时不另升。
    expect(PAID_TOOLS.has('browser_act')).toBe(false);
  });

  it('上传：每次都问（high），摘要写站点、输入框与文件名；规划模式下拒绝；路径不行时不问', async () => {
    const work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-browser-upload-')));
    try {
      await fs.mkdir(path.join(work, 'img'));
      await fs.writeFile(path.join(work, 'img', 'cover.png'), 'png');
      await fs.writeFile(path.join(work, 'notes.txt'), 'notes');
      const { act, asked, host } = await setup('auto', { workDir: work });
      expect(await act({ kind: 'upload', ref: 'e7', paths: ['img/cover.png', 'notes.txt'] })).toMatchObject({ ok: true, target: { name: 'Cover image' }, approval: { risk: 'high' } });
      expect(asked).toHaveLength(1);
      expect(asked[0]!.summary).toBe(
        RcAgentTools.browserActUpload({ site: 'example.com', target: 'Cover image', files: ['cover.png', 'notes.txt'].join(RcAgentTools.listSeparator().text) }).text,
      );
      expect(asked[0]!.summary).not.toContain(work);
      // 卡片的结构化内容：网站、文件框（与摘要同一个名字）、每个文件相对工作目录的路径与字节数，不带绝对路径。
      expect(asked[0]!.details).toEqual({
        kind: 'browser-upload',
        site: 'example.com',
        field: 'Cover image',
        files: [
          { name: 'cover.png', path: 'img/cover.png', bytes: 3 },
          { name: 'notes.txt', path: 'notes.txt', bytes: 5 },
        ],
      });
      expect(JSON.stringify(asked[0]!.details)).not.toContain(work);
      expect(parseApprovalDetails(JSON.parse(JSON.stringify(asked[0]!.details)))).toEqual(asked[0]!.details);
      expect(host.uploads).toEqual([[path.join(work, 'img', 'cover.png'), path.join(work, 'notes.txt')]]);
      await expect(act({ kind: 'upload', ref: 'e7', paths: ['/etc/hosts'] })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(asked).toHaveLength(1);
      browser.close();

      const plan = await setup('plan', { workDir: work });
      await expect(plan.act({ kind: 'upload', ref: 'e7', paths: ['notes.txt'] })).rejects.toMatchObject({ code: 'PLAN_ONLY' });
      expect(plan.host.ops()).not.toContain('act');
    } finally {
      await fs.rm(work, { recursive: true, force: true });
    }
  });

  it('navigate 到不行的地址：问之前就拒绝，不问宿主', async () => {
    const { act, confirm, host } = await setup('ask');
    await expect(act({ kind: 'navigate', url: 'http://localhost:3000/' })).rejects.toMatchObject({ code: 'BROWSER_URL_BLOCKED' });
    expect(confirm).not.toHaveBeenCalled();
    expect(host.ops().filter((op) => op === 'act' || op === 'facts')).toEqual([]);
  });

  it('按 kind 校验参数', () => {
    const schema = new BrowserTools({ browser: () => null, scope: {} as ToolScope }).schemas.browser_act!;
    const tab = 'web_x';
    expect(schema.safeParse({ tab, kind: 'click', ref: 'e1' }).success).toBe(true);
    expect(schema.safeParse({ tab, kind: 'click' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'click', ref: 'e1', text: 'x' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'type', ref: 'e1' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'scroll', dy: 100 }).success).toBe(true);
    expect(schema.safeParse({ tab, kind: 'wait' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'wait', ms: 500 }).success).toBe(true);
    expect(schema.safeParse({ tab, kind: 'back', snapshot: true, onDialog: 'accept' }).success).toBe(true);
    expect(schema.safeParse({ tab, kind: 'drag', ref: 'e1' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'upload', ref: 'e1', paths: ['a.png'] }).success).toBe(true);
    expect(schema.safeParse({ tab, kind: 'upload', ref: 'e1' }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'upload', ref: 'e1', paths: [] }).success).toBe(false);
    expect(schema.safeParse({ tab, kind: 'upload', ref: 'e1', paths: Array.from({ length: 11 }, (_, i) => `${i}.png`) }).success).toBe(false);
  });
});
