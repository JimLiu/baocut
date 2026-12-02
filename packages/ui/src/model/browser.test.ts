import { LOCALES, setLocale, type BrowserTabView, type Locale, type TimelineItem } from '@baocut/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { M } from './browser-copy.ts';
import {
  browserBarrierMeta,
  browserMark,
  browserNotice,
  browserSite,
  browserStep,
  browserStepMeta,
  browserStepTarget,
  browserStrip,
  resolveStepView,
  shareMenuItem,
} from './browser.ts';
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

  it('操作页面按动作念（原型 ACTS），有元素的名字时摘要写「名字」，没有时写标签此刻的网址', () => {
    use('zh-Hans');
    const act = (kind: string | undefined, extra: { target?: string; url?: string } = {}) =>
      ({ type: 'browser', op: 'act', tab: 'web_1', ...(kind ? { kind } : {}), ...extra }) as Parameters<typeof browserStep>[0];
    expect(browserStep(act('click', { target: '发布' }), 'completed')).toEqual({ label: '点了', summary: '「发布」' });
    expect(browserStep(act('click', { target: '发布' }), 'running')).toEqual({ label: '正在点', summary: '「发布」' });
    expect(browserStep(act('type', { target: '搜索' }), 'completed').label).toBe('输入了');
    expect(browserStep(act('type'), 'running').label).toBe('正在输入');
    expect(browserStep(act('scroll'), 'completed', 'https://a.example/list')).toEqual({ label: '滚动了页面', summary: 'a.example/list' });
    expect(browserStep(act('select', { target: '城市' }), 'completed').label).toBe('选了');
    expect(browserStep(act('navigate', { url: 'https://b.example/x' }), 'running')).toEqual({ label: '正在打开', summary: 'b.example/x' });
    // 整体设值也念输入。
    expect(browserStep(act('fill', { target: '标题' }), 'completed')).toEqual({ label: '输入了', summary: '「标题」' });
    expect(browserStep(act('fill'), 'running').label).toBe('正在输入');
    for (const kind of ['press', 'hover', 'back', 'forward', 'reload', 'wait', undefined]) {
      expect(browserStep(act(kind), 'completed').label, kind).toBe('操作了页面');
      expect(browserStep(act(kind), 'running').label, kind).toBe('正在操作页面');
    }
    use('en');
    expect(browserStep(act('click', { target: 'Publish' }), 'completed')).toEqual({ label: 'Clicked', summary: '“Publish”' });
    expect(browserStep(act('type', { target: 'Search' }), 'running')).toEqual({ label: 'Typing in', summary: '“Search”' });
    expect(browserStep(act('scroll'), 'completed').label).toBe('Scrolled the page');
    expect(browserStep(act('select'), 'running').label).toBe('Selecting');
    expect(browserStep(act('wait'), 'completed').label).toBe('Worked in the page');
    expect(browserStep(act('fill'), 'completed').label).toBe('Typed in');
    // 线程里的一步（model/thread.ts toolStep）用同一套念法。
    use('zh-Hans');
    expect(toolStep(step('act', {}, { info: act('click', { target: '发布' }) }))).toEqual({ kind: 'browser', label: '点了', summary: '「发布」' });
  });

  it('被拦下、页面崩了、用户接管着：行尾一个标签；要登录、人机验证：不在行尾写（有提示）', () => {
    use('zh-Hans');
    expect(browserBarrierMeta({ type: 'browser', op: 'act', barrier: 'blocked' })).toBe('被拦下了');
    expect(browserBarrierMeta({ type: 'browser', op: 'read', barrier: 'crashed' })).toBe('页面崩溃了');
    expect(browserBarrierMeta({ type: 'browser', op: 'act', barrier: 'user-control' })).toBe('你接管了');
    for (const barrier of ['login', 'human-verification', undefined] as const) {
      expect(browserBarrierMeta({ type: 'browser', op: 'act', ...(barrier ? { barrier } : {}) }), barrier).toBeNull();
    }
    use('en');
    expect(browserBarrierMeta({ type: 'browser', op: 'act', barrier: 'blocked' })).toBe('Blocked');
    expect(browserBarrierMeta({ type: 'browser', op: 'act', barrier: 'crashed' })).toBe('Page crashed');
    expect(browserBarrierMeta({ type: 'browser', op: 'act', barrier: 'user-control' })).toBe('You took over');
  });

  it('上传念「上传了」「正在上传」，摘要写文件框的名字；顺带存下了文件时行尾写「下载了 N 个文件」，卡住的原因优先', () => {
    use('zh-Hans');
    const upload = { type: 'browser', op: 'act', tab: 'web_1', kind: 'upload', target: '头像' } as Parameters<typeof browserStep>[0];
    expect(browserStep(upload, 'completed')).toEqual({ label: '上传了', summary: '「头像」' });
    expect(browserStep(upload, 'running').label).toBe('正在上传');
    expect(browserStepMeta({ type: 'browser', op: 'act', kind: 'click', downloads: 2 })).toBe('下载了 2 个文件');
    expect(browserStepMeta({ type: 'browser', op: 'act', kind: 'click', downloads: 2, barrier: 'blocked' })).toBe('被拦下了');
    expect(browserStepMeta({ type: 'browser', op: 'act', kind: 'click' })).toBeNull();
    use('en');
    expect(browserStep(upload, 'completed').label).toBe('Uploaded to');
    expect(browserStepMeta({ type: 'browser', op: 'act', downloads: 1 })).toBe('Downloaded 1 file');
    expect(browserStepMeta({ type: 'browser', op: 'act', downloads: 3 })).toBe('Downloaded 3 files');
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
      const click = browserStep({ type: 'browser', op: 'act', kind: 'click', target: 'X' }, 'completed');
      if (locale !== 'en') expect(click.label, locale).not.toBe('Clicked');
      expect(click.summary, locale).toContain('X');
      expect(click.summary, locale).not.toBe('X');
      for (const text of [M.strip.agent, M.strip.stop, M.strip.idle, M.strip.takeover, M.strip.user, M.strip.resume, M.barrier.blocked, M.barrier.crashed]) expect(text, locale).toBeTruthy();
      expect(M.strip.idle, locale).not.toBe(M.strip.agent);
      expect(M.strip.takeover, locale).not.toBe(M.strip.stop);
      if (locale !== 'en') expect(M.strip.idle, locale).not.toBe('The agent can work in this page');
      expect(M.takeoverFailed('E'), locale).toContain('E');
      expect(M.handbackFailed('E'), locale).toContain('E');
    }
  });
});

describe('「查看」', () => {
  const ctx = { embedded: true, views: { web_item: 'web_1_a' }, tabs: [tab()], agentTab: () => ({ available: false }) };

  it('打开网页那一步的标签由驱动从结果里补上（info.tab），不再读 output；看标签那一步没有「查看」', () => {
    expect(browserStepTarget(step('open', { url: 'https://a.example/', tab: 'web_9' }))).toEqual({
      tab: 'web_9',
      url: 'https://a.example/',
    });
    expect(browserStepTarget(step('open', { url: 'https://a.example/' }, { output: JSON.stringify({ tab: 'web_9' }) }))).toEqual({ url: 'https://a.example/' });
    expect(browserStepTarget(step('snapshot', { tab: 'web_1_a' }))).toEqual({ tab: 'web_1_a' });
    expect(browserStepTarget(step('tabs'))).toBeNull();
  });

  it('标签在这个窗口就切过去；只有网址就开新的网页标签', () => {
    expect(resolveStepView({ tab: 'web_1_a' }, ctx)).toEqual({ kind: 'select', itemId: 'web_item' });
    expect(resolveStepView({ url: 'https://a.example/' }, ctx)).toEqual({ kind: 'open', url: 'https://a.example/' });
    expect(resolveStepView({ tab: 'web_gone', url: 'https://a.example/' }, ctx)).toEqual({ kind: 'open', url: 'https://a.example/' });
    expect(resolveStepView({ tab: 'web_gone' }, ctx)).toBeNull();
  });

  it('智能体开的标签显示得了就在标签条上选中它（即使它登记在 views 里）；显示不了、没了就按网址开新标签', () => {
    const agent = { ...ctx, views: { agent_web_7: 'web_7' }, tabs: [tab({ tab: 'web_7', owner: { agent: 'c1' } })] };
    expect(resolveStepView({ tab: 'web_7', url: 'https://a.example/' }, { ...agent, agentTab: () => ({ available: true }) })).toEqual({ kind: 'agent', tab: 'web_7' });
    expect(resolveStepView({ tab: 'web_7', url: 'https://a.example/' }, agent)).toEqual({ kind: 'open', url: 'https://a.example/' });
    expect(resolveStepView({ tab: 'web_7' }, agent)).toBeNull();
    expect(resolveStepView({ tab: 'web_gone', url: 'https://a.example/' }, { ...agent, agentTab: () => ({ available: true }) })).toEqual({ kind: 'open', url: 'https://a.example/' });
  });

  it('Web 没有内嵌网页：灰掉并说明', () => {
    use('zh-Hans');
    expect(resolveStepView({ url: 'https://a.example/' }, { ...ctx, embedded: false })).toEqual({ kind: 'unavailable', note: '在桌面应用里可以查看' });
  });
});

describe('要用户来的提示', () => {
  const login = (barrier: string, patch: Partial<ToolCall> = {}) =>
    step('open', { url: 'https://shop.example/', tab: 'web_5', ...({ barrier } as object) }, patch);

  it('最后一步浏览器调用要登录（info.barrier）：提示带网址与标签，标签还在时用它此刻的网址', () => {
    use('zh-Hans');
    expect(browserNotice([login('login')])).toEqual({
      barrier: 'login',
      title: '这个页面要登录',
      body: '请在标签里登录，登录好了告诉智能体继续。',
      site: 'shop.example',
      tab: 'web_5',
      url: 'https://shop.example/',
    });
    const live = tab({ tab: 'web_5', url: 'https://shop.example/login', barrier: 'login' });
    expect(browserNotice([login('login')], [live])).toMatchObject({ site: 'shop.example/login', url: 'https://shop.example/login' });
    // 结果文字不再看：只有 output 里写着 barrier 不算。
    expect(browserNotice([step('open', { url: 'https://shop.example/' }, { output: JSON.stringify({ tab: 'web_5', barrier: 'login' }) })])).toBeNull();
  });

  it('之后又读成了、还在跑、别的挡法、或标签此刻已经不挡了：不提示', () => {
    const blocked = login('login');
    expect(browserNotice([blocked, step('read', { tab: 'web_5' })])).toBeNull();
    expect(browserNotice([{ ...blocked, status: 'running' }])).toBeNull();
    expect(browserNotice([login('crashed')])).toBeNull();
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
    // 用户接管了：标记还在，不转。
    expect(browserMark(tab({ owner: { agent: 'c1' }, busy: true, control: 'user' }))).toEqual({ label: '由智能体打开', spinning: false });
  });

  it('地址栏下面的提示条：在操作时「停止」，没在操作时「我来操作」，接管后「你在操作 · 交还给智能体」', () => {
    use('zh-Hans');
    const stop = { action: 'stop', text: '智能体正在操作这个页面', label: '停止' };
    const takeover = { action: 'takeover', text: '智能体可以操作这个页面', label: '我来操作' };
    const resume = { action: 'resume', text: '你在操作', label: '交还给智能体' };
    expect(browserStrip(undefined)).toBeNull();
    expect(browserStrip(tab())).toBeNull();
    // 一直在，不随智能体一停一动出现、消失（网页视图不跟着上下跳），只换说法。
    expect(browserStrip(tab({ owner: { agent: 'c1' } }))).toEqual(takeover);
    expect(browserStrip(tab({ owner: { agent: 'c1' }, busy: true }))).toEqual(stop);
    expect(browserStrip(tab({ sharedWith: ['c1'], control: 'agent' }))).toEqual(takeover);
    expect(browserStrip(tab({ sharedWith: ['c1'], control: 'agent', busy: true }))).toEqual(stop);
    expect(browserStrip(tab({ sharedWith: ['c1'], control: 'user' }))).toEqual(resume);
    expect(browserStrip(tab({ owner: { agent: 'c1' }, control: 'user', busy: true }))).toEqual(resume);
    // 浏览器那边不知道这个标签：按了也到不了，不出现。
    expect(browserStrip(tab({ owner: { agent: 'c1' }, available: false }))).toBeNull();
    expect(M.takeoverFailed('x')).toBe('没能接管这个标签：x');
    use('en');
    expect(browserStrip(tab({ owner: { agent: 'c1' }, busy: true }))).toEqual({ action: 'stop', text: 'The agent is working in this page', label: 'Stop' });
    expect(browserStrip(tab({ owner: { agent: 'c1' } }))).toEqual({ action: 'takeover', text: 'The agent can work in this page', label: 'Take over' });
    expect(browserStrip(tab({ owner: { agent: 'c1' }, control: 'user' }))).toEqual({ action: 'resume', text: 'You’re in control', label: 'Hand back to the agent' });
    expect(M.takeoverFailed('x')).toBe('Couldn’t take over this tab: x');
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

  it('本机网页（#146）不能交给智能体：不出现「交给智能体」；之前交过的仍可收回', () => {
    use('zh-Hans');
    const url = 'http://localhost:3000/';
    expect(shareMenuItem({ view: tab(), url, conversationId: 'c1', local: true })).toBeNull();
    expect(shareMenuItem({ view: undefined, url, conversationId: 'c1', local: true })).toBeNull();
    expect(shareMenuItem({ view: tab({ sharedWith: ['c1'] }), url, conversationId: 'c1', local: true })).toEqual({ key: 'revoke', label: '收回', disabled: false });
  });
});
