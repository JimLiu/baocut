import type {
  BrowserDownloadRecord,
  BrowserElementFacts,
  BrowserHostArgs,
  BrowserHostError,
  BrowserHostEvent,
  BrowserHostOp,
  BrowserHostRequest,
  BrowserHostResult,
  BrowserTabState,
  SequencedEvent,
} from '@baocut/protocol';
import type { BrowserService } from '../browser-service.ts';

/** 一种请求的做法：回结果、回错误，或返回 `'hang'` 不回答（测超时与断线）。 */
type Handler<O extends BrowserHostOp> = (args: BrowserHostArgs<O>, request: BrowserHostRequest) =>
  | BrowserHostResult<O>
  | { error: BrowserHostError }
  | 'hang'
  | Promise<BrowserHostResult<O> | { error: BrowserHostError } | 'hang'>;

/**
 * 测试用的浏览器宿主（内置浏览器设计 §12「用假宿主测归属、超时与断线」）：直接调 `BrowserService` 的宿主一侧，像桌面主进程那样
 * 登记、订阅、回答。标签存在内存里；`pages` 是每个地址的正文与标题。
 */
export class FakeBrowserHost {
  readonly id: string;
  readonly requests: BrowserHostRequest[] = [];
  readonly cancelled: string[] = [];
  readonly tabs = new Map<string, BrowserTabState>();
  pages: Record<string, { title: string; text: string; format?: 'markdown' }> = {};
  /** 每次 `open` 的地址与是不是不带登录状态（`anonymous`）。 */
  readonly opened: { url: string; anonymous: boolean }[] = [];
  /** 默认的 `act` 回答里带的下载记录（宿主存好的文件），给了才带。 */
  downloads: BrowserDownloadRecord[] = [];
  /** 默认的 `act` 收到的 `upload` 路径（每次一组）。 */
  readonly uploads: string[][] = [];
  /** `facts` 的答案：按编号；`focused` 是不带 `ref` 时（有焦点的元素），不给就是没有。 */
  elements: Record<string, BrowserElementFacts> = {};
  focused: BrowserElementFacts | null = null;
  /** 默认的 `act` 回答里带的 `popups`（页面想另开窗口的地址），给了才带。 */
  popups: string[] = [];
  /** 登记时报告的能力；测旧宿主时去掉 `facts` / `act`。 */
  capabilities: BrowserHostOp[] = ['open', 'read', 'snapshot', 'screenshot', 'close', 'facts', 'act'];
  /** 当无窗口宿主登记（`capabilities.windowless`）：测 Runtime 只派匿名临时标签读给它。 */
  windowless = false;
  readonly handlers: { [O in BrowserHostOp]?: Handler<O> } = {};
  #next = 0;
  #popups(): { popups?: string[]; downloads?: BrowserDownloadRecord[] } {
    return {
      ...(this.popups.length ? { popups: [...this.popups] } : {}),
      ...(this.downloads.length ? { downloads: this.downloads.map((d) => ({ ...d })) } : {}),
    };
  }
  #unsubscribe: (() => void) | null = null;

  readonly service: BrowserService;

  constructor(service: BrowserService, id = 'conn_host') {
    this.service = service;
    this.id = id;
  }

  attach(tabs: BrowserTabState[] = [...this.tabs.values()]): this {
    for (const tab of tabs) this.tabs.set(tab.tab, tab);
    this.service.attach(this.id, { capabilities: { ops: this.capabilities, ...(this.windowless ? { windowless: true } : {}) }, tabs });
    const sub = this.service.subscribeHost(this.id, undefined, (event: SequencedEvent<BrowserHostEvent>) => this.#onEvent(event.event));
    this.#unsubscribe = sub.unsubscribe;
    return this;
  }

  /** 连接断开：网关先退订，再报告断线。 */
  disconnect(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    this.service.hostGone(this.id);
  }

  /** 用户开的标签（报告给 Runtime）。 */
  userTab(tab: string, url = 'https://example.com/', title = 'Example'): BrowserTabState {
    const state: BrowserTabState = { tab, url, title, owner: 'user', loading: false, shown: true, touched: true };
    this.tabs.set(tab, state);
    if (this.#unsubscribe) this.service.report(this.id, [{ type: 'tab', tab: state }]);
    return state;
  }

  ops(): BrowserHostOp[] {
    return this.requests.map((r) => r.op);
  }

  #onEvent(event: BrowserHostEvent): void {
    if (event.type === 'cancel') {
      this.cancelled.push(event.id);
      return;
    }
    this.requests.push(event.request);
    void this.#answer(event.request);
  }

  async #answer(request: BrowserHostRequest): Promise<void> {
    const custom = this.handlers[request.op] as Handler<BrowserHostOp> | undefined;
    const outcome = custom ? await custom(request.args as never, request) : this.#default(request);
    if (outcome === 'hang') return;
    // 像网关那样异步到达。
    await Promise.resolve();
    if (outcome && typeof outcome === 'object' && 'error' in outcome) this.service.respond(this.id, { id: request.id, error: outcome.error as BrowserHostError });
    else this.service.respond(this.id, { id: request.id, result: outcome });
  }

  #default(request: BrowserHostRequest): unknown {
    switch (request.op) {
      case 'open': {
        const tab = `web_fake${++this.#next}`;
        this.opened.push({ url: request.args.url, anonymous: request.args.anonymous === true });
        const page = this.pages[request.args.url];
        const state: BrowserTabState = {
          tab,
          url: request.args.url,
          title: page?.title ?? 'Untitled',
          owner: request.args.owner,
          loading: false,
          shown: false,
          touched: false,
          ...(request.args.ephemeral ? { ephemeral: true } : {}),
        };
        this.tabs.set(tab, state);
        return { tab: state };
      }
      case 'read': {
        const state = this.tabs.get(request.args.tab);
        if (!state) return { error: { code: 'BROWSER_TAB_NOT_FOUND', message: 'gone' } };
        const page = this.pages[state.url] ?? { title: state.title, text: '' };
        return { url: state.url, title: page.title, text: page.text, ...(page.format ? { format: page.format } : {}) };
      }
      case 'snapshot': {
        const state = this.tabs.get(request.args.tab)!;
        return { url: state.url, title: state.title, text: '- link "Next" [ref=e1]', truncated: false };
      }
      case 'screenshot':
        // 一个最小的 JPEG 头就够：Runtime 只认开头的标记。
        return { data: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString('base64'), width: 1280, height: 800 };
      case 'close':
        this.tabs.delete(request.args.tab);
        return {};
      case 'facts': {
        const state = this.tabs.get(request.args.tab)!;
        const ref = request.args.ref;
        if (ref === undefined) return { url: state.url, facts: this.focused };
        const facts = this.elements[ref];
        if (!facts) return { error: { code: 'BROWSER_REF_STALE', message: `No element ${ref}` } };
        return { url: state.url, facts };
      }
      case 'act': {
        const state = this.tabs.get(request.args.tab)!;
        const action = request.args.action;
        if (action.kind === 'navigate') {
          const next = { ...state, url: action.url, title: this.pages[action.url]?.title ?? 'Untitled' };
          this.tabs.set(state.tab, next);
          this.service.report(this.id, [{ type: 'tab', tab: next }]);
          return { url: next.url, title: next.title, ...this.#popups() };
        }
        if (action.kind === 'upload') this.uploads.push([...action.paths]);
        return { url: state.url, title: state.title, ...this.#popups() };
      }
    }
  }
}
