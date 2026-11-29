import { LOCALES, setLocale, type BrowserTabView, type Locale, type TimelineItem } from '@baocut/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { M } from './browser-copy.ts';
import { browserMark, browserNotice, browserResult, browserSite, browserStep, browserStepTarget, resolveStepView, shareMenuItem } from './browser.ts';
import { stepsSummary, toolStep } from './thread.ts';

/** 智能体用内置浏览器在界面上的样子（docs/design/browser §5、§7、§9）。 */

type ToolCall = Extract<TimelineItem, { kind: 'tool-call' }>;

const use = (locale: Locale) => {
  vi.stubEnv('BAOCUT_LOCALE', locale);
  setLocale(locale);
};

const step = (op: string, args: { url?: string; tab?: string } = {}, extra: Partial<ToolCall> = {}): ToolCall => ({
  kind: 'tool-call',
  id: `t-${op}`,
  createdAt: '2026-11-28T00:00:00.000Z',
  taskId: 'task-1',
  tool: 'mcp',
  title: `baocut.browser_${op}`,
  detail: null,
  output: '',
  status: 'completed',
  exitCode: null,
  durationMs: null,
  info: { type: 'browser', op, ...args },
  ...extra,
});

const tab = (patch: Partial<BrowserTabView> = {}): BrowserTabView => ({
  tab: 'web_1_a',
  url: 'https://guide.example/video',
  title: 'Guide',
  owner: 'user',
  loading: false,
  shown: true,
  touched: false,
  sharedWith: [],
  available: true,
  busy: false,
  ...patch,
});

afterEach(() => {
  vi.unstubAllEnvs();
  setLocale('zh-Hans');
});

describe('步骤行的念法', () => {
  it('网址念主机名加路径，根路径不写', () => {
    expect(browserSite('https://guide.example/video?x=1')).toBe('guide.example/video');
    expect(browserSite('https://news.example/')).toBe('news.example');
    expect(browserSite('not a url')).toBe('not a url');
    expect(browserSite(undefined)).toBe('');
  });

  it('做完念「读了」，在跑念「正在读」；看标签不写网址；认不出的动作念「操作了页面」', () => {
    use('zh-Hans');
    expect(browserStep({ type: 'browser', op: 'read', url: 'https://guide.example/video' }, 'completed')).toEqual({ label: '读了', summary: 'guide.example/video' });
    expect(browserStep({ type: 'browser', op: 'read', url: 'https://guide.example/video' }, 'running').label).toBe('正在读');
    expect(browserStep({ type: 'browser', op: 'open', url: 'https://a.example/' }, 'completed').label).toBe('打开了');
    expect(browserStep({ type: 'browser', op: 'screenshot', tab: 'web_1' }, 'running').label).toBe('正在截图');
    expect(browserStep({ type: 'browser', op: 'screenshot', tab: 'web_1' }, 'completed', 'https://a.example/x')).toEqual({ label: '截了一张图', summary: 'a.example/x' });
    expect(browserStep({ type: 'browser', op: 'snapshot', tab: 'web_1' }, 'completed').label).toBe('看了页面上的控件');
    expect(browserStep({ type: 'browser', op: 'tabs' }, 'completed', 'https://a.example/')).toEqual({ label: '看了能用的标签', summary: '' });
    expect(browserStep({ type: 'browser', op: 'close', tab: 'web_1' }, 'completed').label).toBe('关掉了标签');
    expect(browserStep({ type: 'browser', op: 'click' }, 'completed').label).toBe('操作了页面');
    use('en');
    expect(browserStep({ type: 'browser', op: 'read', url: 'https://guide.example/' }, 'completed')).toEqual({ label: 'Read', summary: 'guide.example' });
    expect(browserStep({ type: 'browser', op: 'open' }, 'running').label).toBe('Opening');
  });

  it('线程里是「内置浏览器」一类，组头写「用了内置浏览器」', () => {
    use('zh-Hans');
    expect(toolStep(step('read', { url: 'https://guide.example/video' }))).toEqual({ kind: 'browser', label: '读了', summary: 'guide.example/video' });
    expect(stepsSummary([step('read', { url: 'https://a.example/' }), step('open', { url: 'https://b.example/' })])).toBe('用了内置浏览器');
    use('en');
    expect(stepsSummary([step('read', { url: 'https://a.example/' })])).toBe('Used the built-in browser');
  });

  it('每种界面语言都有自己的念法', () => {
    for (const locale of LOCALES) {
      use(locale);
      const read = browserStep({ type: 'browser', op: 'read' }, 'completed').label;
      if (locale === 'en') expect(read).toBe('Read');
      else expect(read, locale).not.toBe('Read');
      expect(M.share, locale).toBeTruthy();
      expect(M.notice.login.title, locale).toBeTruthy();
    }
  });
});

describe('工具结果里的标签、网址与 barrier', () => {
  it('Claude 的结果是 JSON；Codex 包在 content 数组里；被截断或解析不了就当没有', () => {
    const open = { tab: 'web_2_b', url: 'https://shop.example/login', title: 'Sign in', barrier: 'login', source: 'web_2_b' };
    expect(browserResult({ output: JSON.stringify(open) })).toEqual({ tab: 'web_2_b', url: 'https://shop.example/login', barrier: 'login' });
    expect(browserResult({ output: JSON.stringify([{ type: 'text', text: JSON.stringify(open) }]) })).toEqual({ tab: 'web_2_b', url: 'https://shop.example/login', barrier: 'login' });
    expect(browserResult({ output: `…\n${JSON.stringify(open).slice(10)}` })).toEqual({});
    expect(browserResult({ output: 'Error: BROWSER_DISABLED' })).toEqual({});
  });

  it('读多个页面时取挡住的那一页', () => {
    const read = { pages: [{ url: 'https://a.example/', text: '' }, { url: 'https://b.example/', tab: 'web_3', barrier: 'human-verification' }] };
    expect(browserResult({ output: JSON.stringify(read) })).toEqual({ url: 'https://b.example/', tab: 'web_3', barrier: 'human-verification' });
  });
});

describe('「查看」', () => {
  const ctx = { embedded: true, views: { web_item: 'web_1_a' }, tabs: [tab()], agentTab: () => ({ available: false }) };

  it('打开网页那一步的标签在结果里；看标签那一步没有「查看」', () => {
    expect(browserStepTarget(step('open', { url: 'https://a.example/' }, { output: JSON.stringify({ tab: 'web_9', url: 'https://a.example/' }) }))).toEqual({
      tab: 'web_9',
      url: 'https://a.example/',
    });
    expect(browserStepTarget(step('snapshot', { tab: 'web_1_a' }))).toEqual({ tab: 'web_1_a' });
    expect(browserStepTarget(step('tabs'))).toBeNull();
  });

  it('标签在这个窗口就切过去；只有网址就开新的网页标签', () => {
    expect(resolveStepView({ tab: 'web_1_a' }, ctx)).toEqual({ kind: 'select', itemId: 'web_item' });
    expect(resolveStepView({ url: 'https://a.example/' }, ctx)).toEqual({ kind: 'open', url: 'https://a.example/' });
    expect(resolveStepView({ tab: 'web_gone', url: 'https://a.example/' }, ctx)).toEqual({ kind: 'open', url: 'https://a.example/' });
    expect(resolveStepView({ tab: 'web_gone' }, ctx)).toBeNull();
  });

  it('智能体开的标签还挪不进来、Web 没有内嵌网页：灰掉并说明', () => {
    use('zh-Hans');
    const agent = { ...ctx, tabs: [tab({ tab: 'web_7', owner: { agent: 'c1' } })] };
    expect(resolveStepView({ tab: 'web_7', url: 'https://a.example/' }, agent)).toEqual({ kind: 'unavailable', note: '智能体开的标签暂时不能在这里显示' });
    expect(resolveStepView({ url: 'https://a.example/' }, { ...ctx, embedded: false })).toEqual({ kind: 'unavailable', note: '在桌面应用里可以查看' });
  });
});

describe('要用户来的提示', () => {
  const login = (output: object, patch: Partial<ToolCall> = {}) => step('open', { url: 'https://shop.example/' }, { output: JSON.stringify(output), ...patch });

  it('最后一步浏览器调用要登录：提示带网址与标签', () => {
    use('zh-Hans');
    expect(browserNotice([login({ tab: 'web_5', url: 'https://shop.example/login', barrier: 'login' })])).toEqual({
      barrier: 'login',
      title: '这个页面要登录',
      body: '请在标签里登录，登录好了告诉智能体继续。',
      site: 'shop.example/login',
      tab: 'web_5',
      url: 'https://shop.example/login',
    });
  });

  it('之后又读成了、还在跑、别的挡法、或标签此刻已经不挡了：不提示', () => {
    const blocked = login({ tab: 'web_5', url: 'https://shop.example/login', barrier: 'login' });
    expect(browserNotice([blocked, step('read', { tab: 'web_5' }, { output: JSON.stringify({ pages: [{ url: 'https://shop.example/' }] }) })])).toBeNull();
    expect(browserNotice([{ ...blocked, status: 'running' }])).toBeNull();
    expect(browserNotice([login({ tab: 'web_5', barrier: 'crashed' })])).toBeNull();
    expect(browserNotice([blocked], [tab({ tab: 'web_5' })])).toBeNull();
    expect(browserNotice([blocked], [tab({ tab: 'web_5', barrier: 'login' })])?.barrier).toBe('login');
  });
});

describe('标签条上的标记与「交给智能体」', () => {
  it('交给了智能体或智能体开的标签有标记，智能体在干活时转动', () => {
    use('zh-Hans');
    expect(browserMark(undefined)).toBeNull();
    expect(browserMark(tab())).toBeNull();
    expect(browserMark(tab({ sharedWith: ['c1'] }))).toEqual({ label: '已交给智能体', spinning: false });
    expect(browserMark(tab({ owner: { agent: 'c1' }, busy: true }))).toEqual({ label: '由智能体打开', spinning: true });
  });

  it('没交给这条会话念「交给智能体」，交过了念「收回」', () => {
    use('zh-Hans');
    const url = 'https://guide.example/';
    expect(shareMenuItem({ view: tab(), url, conversationId: 'c1' })).toEqual({ key: 'share', label: '交给智能体', disabled: false });
    expect(shareMenuItem({ view: tab({ sharedWith: ['c1'] }), url, conversationId: 'c1' })).toEqual({ key: 'revoke', label: '收回', disabled: false });
    expect(shareMenuItem({ view: tab({ sharedWith: ['c2'] }), url, conversationId: 'c1' })?.key).toBe('share');
  });

  it('浏览器那边不知道这个标签或宿主离线：灰掉并说明；没有会话、没有网址、智能体的标签：不出现', () => {
    use('zh-Hans');
    const url = 'https://guide.example/';
    expect(shareMenuItem({ view: undefined, url, conversationId: 'c1' })).toEqual({ key: 'share', label: '交给智能体', disabled: true, note: '内置浏览器没有连上' });
    expect(shareMenuItem({ view: tab({ available: false }), url, conversationId: 'c1' })?.disabled).toBe(true);
    expect(shareMenuItem({ view: tab(), url, conversationId: null })).toBeNull();
    expect(shareMenuItem({ view: tab(), url: undefined, conversationId: 'c1' })).toBeNull();
    expect(shareMenuItem({ view: tab({ owner: { agent: 'c1' } }), url, conversationId: 'c1' })).toBeNull();
  });
});
