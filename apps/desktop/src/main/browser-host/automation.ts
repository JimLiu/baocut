import type { WebContents } from 'electron';
import {
  BROWSER_LIMITS,
  checkWebUrl,
  type BrowserBarrier,
  type BrowserErrorCode,
  type BrowserHostError,
  type BrowserHostOps,
  type BrowserHostRequest,
  type BrowserTabOwner,
  type BrowserTabState,
} from '@baocut/protocol';
import { AbortedError, NoFrameError, SerialQueue, TimeoutError, captureShot, elementRect, isBlankBitmap, sleep, throwIfAborted, withTimeout, type CaptureOptions, type FrameImage } from './capture.ts';
import { RefTable, domFacts, fingerprintMatches, renderSnapshot, type AXNode, type DomNode } from './snapshot.ts';

/**
 * 浏览器宿主做事的那一半（docs/design/browser/browser-design.md §3、§6）：拿到 Runtime 派来的一条请求，在网页标签上做完，交回结果或
 * `{ code: BROWSER_*, message }`。阶段一只读：`open`、`read`、`snapshot`、`screenshot`、`close`。
 *
 * - 每个标签一条命令队列，一条做完再做下一条；`close` 不排队。
 * - CDP 经 `webContents.debugger`：第一次要用时连上，已经连着的沿用；被断开（`detach`）后下次重连，编号作废。
 *   每条 CDP 命令、每次 `capturePage` 都带超时。
 * - 页面里的脚本都在隔离环境（isolated world）里跑，页面自己的脚本看不到、改不了。
 * - 挡住页面的情况（要登录、人机验证、页面崩了）不是错误：结果照常回，带 `barrier`。
 */

/** 标签的页面里这里用得到的部分（测试里换成假的）。 */
export type PageContents = Pick<
  WebContents,
  | 'debugger'
  | 'loadURL'
  | 'getURL'
  | 'getTitle'
  | 'isLoading'
  | 'isDestroyed'
  | 'isCrashed'
  | 'getZoomFactor'
  | 'capturePage'
  | 'executeJavaScriptInIsolatedWorld'
  | 'on'
  | 'removeListener'
>;

export interface HostTabInfo {
  id: string;
  owner: BrowserTabOwner;
  ephemeral: boolean;
  createdAt: number;
}

/** 网页标签表里宿主用得到的部分（`WebTabs` 实现它）。 */
export interface TabHost {
  list(): HostTabInfo[];
  state(id: string): BrowserTabState | null;
  contents(id: string): PageContents | null;
  /** 开一个智能体的标签或临时标签（放在停放窗口里），返回 ID。`show` 是 `browser_open` 请界面显示（§9，界面自己判断）。 */
  create(options: { owner: BrowserTabOwner; ephemeral: boolean; show?: boolean }): string;
  destroy(id: string): void;
  /** 视图此刻不在绘制就挪进停放窗口。 */
  ensurePainting(id: string): void;
  setBarrier(id: string, barrier: BrowserBarrier | undefined): void;
  crashed(id: string): boolean;
  onChange(listener: (id: string) => void): () => void;
  onRemoved(listener: (id: string) => void): () => void;
  onNavigated(listener: (id: string) => void): () => void;
}

/** 带错误码的失败。 */
export class HostError extends Error {
  readonly code: BrowserErrorCode;
  constructor(code: BrowserErrorCode, message: string) {
    super(message);
    this.name = 'HostError';
    this.code = code;
  }
}

export type HostOutcome = { result: unknown } | { error: BrowserHostError };

export interface AutomationOptions {
  /** 应用自己的来源：智能体也不许打开。 */
  appOrigins?: readonly string[];
  /** `read` 等内容稳定：多久不变算稳定、最多等多久、多久看一次（§6：500 ms、15 s）。 */
  stableMs?: number;
  readMaxMs?: number;
  pollMs?: number;
  /** 一条 CDP 命令、一次页面脚本的时限。 */
  commandMs?: number;
  capture?: Omit<CaptureOptions, 'signal'>;
  /** 截图排队用的队列；缺省是全局那一条。 */
  shotQueue?: SerialQueue;
  /**
   * 把 PNG 解成图（Electron 的 `nativeImage.createFromBuffer`）。给了才有 CDP 截图这条后路：屏幕锁着时 `capturePage` 对
   * 子视图报「Current display surface not available for capture」，`Page.captureScreenshot` 照常能截（2026-11-28 macOS 实测）。
   */
  decodeImage?: (png: Buffer) => FrameImage;
}

export interface HandleHooks {
  /** `open` 建好标签、还没加载时：宿主通道据此在取消时关掉它。 */
  onCreated?(tab: string): void;
}

type Rect = { x: number; y: number; width: number; height: number };

/** 页面脚本跑在这个隔离环境里（与页面、扩展的都不同）。 */
const WORLD_ID = 4242;
/** 正文最多交回多少字符：分页与上限在 Runtime，这里只防一条回答大得离谱。 */
const MAX_TEXT_CHARS = 1_000_000;

const PROBE_SCRIPT = `(() => {
  const el = document.body;
  return { state: document.readyState, length: el ? (el.innerText || '').length : 0 };
})()`;

/** 正文：main / [role=main] / article 里的文字，太短（不到 200 字符）就用整个 body。 */
const EXTRACT_SCRIPT = `(() => {
  const body = document.body;
  const pick = document.querySelector('main') || document.querySelector('[role="main"]') || document.querySelector('article');
  const text = (el) => (el ? (el.innerText || '') : '');
  let out = text(pick);
  if (out.trim().length < 200) out = text(body);
  return out;
})()`;

/**
 * 挡住页面的情况（§7），从严判：看得见的人机验证框（Cloudflare、reCAPTCHA、hCaptcha、DataDome、Arkose 的挑战框，不算隐形的），
 * 或 Cloudflare 的挑战页；看得见的密码框或一次性验证码框是要登录。
 */
const BARRIER_SCRIPT = `(() => {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0.05;
  };
  const challenge = /challenges\\.cloudflare\\.com|(google\\.com|recaptcha\\.net)\\/recaptcha\\/[^?]*\\/(anchor|bframe)|hcaptcha\\.com\\/captcha|captcha-delivery\\.com|arkoselabs\\.com|funcaptcha\\.com/;
  for (const frame of document.querySelectorAll('iframe')) {
    const src = frame.src || '';
    if (!challenge.test(src) || /[?&]size=invisible/.test(src)) continue;
    const r = frame.getBoundingClientRect();
    if (r.width >= 100 && r.height >= 40 && visible(frame)) return 'human-verification';
  }
  if (document.querySelector('#challenge-form, #challenge-stage, #cf-challenge-running')) return 'human-verification';
  for (const field of document.querySelectorAll('input[type="password" i], input[autocomplete~="one-time-code" i]')) {
    if (visible(field)) return 'login';
  }
  return null;
})()`;

interface TabSession {
  queue: SerialQueue;
  refs: RefTable;
  /** 这个标签的调试器由这里连上并在听 `detach`。 */
  wired: boolean;
}

export class BrowserAutomation {
  readonly #tabs: TabHost;
  readonly #options: Required<Omit<AutomationOptions, 'capture' | 'shotQueue' | 'decodeImage'>> & Pick<AutomationOptions, 'capture' | 'shotQueue' | 'decodeImage'>;
  readonly #sessions = new Map<string, TabSession>();

  constructor(tabs: TabHost, options: AutomationOptions = {}) {
    this.#tabs = tabs;
    this.#options = {
      appOrigins: options.appOrigins ?? [],
      stableMs: options.stableMs ?? 500,
      readMaxMs: options.readMaxMs ?? 15_000,
      pollMs: options.pollMs ?? 100,
      commandMs: options.commandMs ?? 5_000,
      capture: options.capture,
      shotQueue: options.shotQueue,
      decodeImage: options.decodeImage,
    };
    tabs.onNavigated((id) => this.#sessions.get(id)?.refs.clear());
    tabs.onRemoved((id) => this.#sessions.delete(id));
  }

  /** 这个标签的编号表（测试用）。 */
  refs(tab: string): RefTable | undefined {
    return this.#sessions.get(tab)?.refs;
  }

  /**
   * 做一条请求。取消（`signal`）时以 `AbortedError` 失败，调用方不回答；别的失败都变成 `{ error }`。
   */
  async handle(request: BrowserHostRequest, signal: AbortSignal, hooks: HandleHooks = {}): Promise<HostOutcome> {
    const tabId = 'tab' in request.args ? request.args.tab : undefined;
    try {
      throwIfAborted(signal);
      switch (request.op) {
        case 'open':
          return { result: await this.#open(request.args, request.timeoutMs, signal, hooks) };
        case 'close':
          return { result: this.#close(request.args.tab) };
        case 'read':
          return { result: await this.#queued(request.args.tab, signal, (wc) => this.#read(request.args.tab, wc, request.timeoutMs, signal)) };
        case 'snapshot':
          return { result: await this.#queued(request.args.tab, signal, (wc) => this.#snapshot(request.args, wc, signal)) };
        case 'screenshot':
          return { result: await this.#queued(request.args.tab, signal, (wc) => this.#screenshot(request.args, wc, signal)) };
        default:
          return { error: { code: 'BROWSER_FAILED', message: `Unknown browser host op: ${(request as { op: string }).op}` } };
      }
    } catch (error) {
      if (error instanceof AbortedError || signal.aborted) throw error instanceof AbortedError ? error : new AbortedError();
      return { error: this.#toError(error, tabId) };
    }
  }

  #toError(error: unknown, tab: string | undefined): BrowserHostError {
    if (error instanceof HostError) return { code: error.code, message: error.message };
    if (tab !== undefined && !this.#tabs.contents(tab)) return { code: 'BROWSER_TAB_NOT_FOUND', message: `Tab ${tab} is gone` };
    if (error instanceof NoFrameError) return { code: 'BROWSER_SCREENSHOT_NO_FRAME', message: error.message };
    if (error instanceof TimeoutError) return { code: 'BROWSER_TIMEOUT', message: error.message };
    // 意料之外的宿主错误：不可重试。
    return { code: 'BROWSER_FAILED', message: error instanceof Error ? error.message : String(error) };
  }

  #session(tab: string): TabSession {
    let session = this.#sessions.get(tab);
    if (!session) {
      session = { queue: new SerialQueue(), refs: new RefTable(), wired: false };
      this.#sessions.set(tab, session);
    }
    return session;
  }

  #page(tab: string): PageContents {
    const wc = this.#tabs.contents(tab);
    if (!wc || wc.isDestroyed()) throw new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${tab} is not open`);
    return wc;
  }

  /** 在这个标签的队列里做一件事；做之前确认标签还在，视图不在绘制就挪进停放窗口。 */
  #queued<T>(tab: string, signal: AbortSignal, task: (wc: PageContents) => Promise<T>): Promise<T> {
    this.#page(tab);
    return this.#session(tab).queue.run(async () => {
      const wc = this.#page(tab);
      this.#tabs.ensurePainting(tab);
      return task(wc);
    }, signal);
  }

  // ---- CDP ----

  /** 连上调试器（已经连着就沿用）。被断开时编号作废，下次用时重连。 */
  #attach(tab: string, wc: PageContents): void {
    const session = this.#session(tab);
    if (!session.wired) {
      session.wired = true;
      wc.debugger.on('detach', () => {
        session.refs.clear();
      });
    }
    if (wc.debugger.isAttached()) return;
    try {
      wc.debugger.attach('1.3');
    } catch (error) {
      // 别人刚连上（同一个调试器只能连一次）：沿用。
      if (!wc.debugger.isAttached()) throw error;
    }
  }

  async #cdp<T>(tab: string, wc: PageContents, method: string, params: Record<string, unknown> = {}): Promise<T> {
    this.#attach(tab, wc);
    return (await withTimeout(wc.debugger.sendCommand(method, params) as Promise<T>, this.#options.commandMs, method)) as T;
  }

  async #evaluate<T>(wc: PageContents, code: string): Promise<T> {
    return (await withTimeout(wc.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code }]) as Promise<T>, this.#options.commandMs, 'page script')) as T;
  }

  /** 看一眼页面有没有挡住智能体的情况，记到标签上。崩了的页面不再跑脚本。 */
  async #barrier(tab: string, wc: PageContents): Promise<BrowserBarrier | undefined> {
    if (this.#tabs.crashed(tab) || wc.isCrashed()) {
      this.#tabs.setBarrier(tab, 'crashed');
      return 'crashed';
    }
    let barrier: BrowserBarrier | undefined;
    try {
      const found = await this.#evaluate<string | null>(wc, BARRIER_SCRIPT);
      barrier = found === 'login' || found === 'human-verification' ? found : undefined;
    } catch {
      // 页面正在换文档：这次不判。
      barrier = undefined;
    }
    this.#tabs.setBarrier(tab, barrier);
    return barrier;
  }

  // ---- open ----

  async #open(args: BrowserHostOps['open']['args'], timeoutMs: number, signal: AbortSignal, hooks: HandleHooks): Promise<BrowserHostOps['open']['result']> {
    const check = checkWebUrl(args.url, { appOrigins: this.#options.appOrigins });
    if (!check.ok) throw new HostError('BROWSER_URL_BLOCKED', `The address is not allowed (${check.reason})`);
    const id = this.#tabs.create({ owner: args.owner, ephemeral: args.ephemeral, show: args.show });
    hooks.onCreated?.(id);
    const wc = this.#page(id);
    // 等主框架 dom-ready；加载失败、停止加载、页面崩了也回答（标签开着，页面上是错误页）。比 Runtime 的时限早一点交回。
    const waitMs = Math.max(1_000, timeoutMs - 2_000);
    await new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        clearTimeout(timer);
        wc.removeListener('dom-ready', done);
        wc.removeListener('did-fail-load', failed);
        wc.removeListener('did-stop-loading', done);
        wc.removeListener('render-process-gone', done);
        wc.removeListener('destroyed', gone);
        signal.removeEventListener('abort', aborted);
      };
      const finish = () => {
        done();
        resolve();
      };
      const failed = (_event: unknown, code: number, _description: string, _url: string, isMainFrame: boolean) => {
        if (isMainFrame && code !== -3) finish();
      };
      const gone = () => {
        done();
        reject(new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${id} closed while loading`));
      };
      const aborted = () => {
        done();
        reject(new AbortedError());
      };
      wc.on('dom-ready', finish);
      wc.on('did-fail-load', failed);
      wc.on('did-stop-loading', finish);
      wc.on('render-process-gone', finish);
      wc.on('destroyed', gone);
      signal.addEventListener('abort', aborted, { once: true });
      timer = setTimeout(finish, waitMs);
      wc.loadURL(check.url).catch(() => {});
    });
    throwIfAborted(signal);
    const barrier = await this.#barrier(id, wc);
    const state = this.#tabs.state(id);
    if (!state) throw new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${id} closed while loading`);
    return { tab: state, ...(barrier ? { barrier } : {}) };
  }

  // ---- close ----

  #close(tab: string): Record<string, never> {
    const state = this.#tabs.state(tab);
    if (!state) throw new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${tab} is not open`);
    // 用户的标签只由用户关。
    if (state.owner === 'user') throw new HostError('BROWSER_FAILED', 'Tabs the user opened are closed by the user');
    this.#tabs.destroy(tab);
    return {};
  }

  // ---- read ----

  async #read(tab: string, wc: PageContents, timeoutMs: number, signal: AbortSignal): Promise<BrowserHostOps['read']['result']> {
    if (this.#tabs.crashed(tab) || wc.isCrashed()) {
      this.#tabs.setBarrier(tab, 'crashed');
      return { url: wc.getURL(), title: wc.getTitle(), text: '', partial: true, barrier: 'crashed' };
    }
    const { stableMs, pollMs } = this.#options;
    const maxMs = Math.max(pollMs, Math.min(this.#options.readMaxMs, timeoutMs - 8_000));
    const deadline = Date.now() + maxMs;
    let lastLength = -1;
    let stableSince = Date.now();
    let partial = true;
    for (;;) {
      throwIfAborted(signal);
      let probe: { state: string; length: number } | null = null;
      try {
        probe = await this.#evaluate<{ state: string; length: number }>(wc, PROBE_SCRIPT);
      } catch {
        probe = null;
      }
      const now = Date.now();
      if (probe && probe.state === 'complete' && !wc.isLoading()) {
        if (probe.length !== lastLength) {
          lastLength = probe.length;
          stableSince = now;
        } else if (now - stableSince >= stableMs) {
          partial = false;
          break;
        }
      } else {
        lastLength = -1;
        stableSince = now;
      }
      if (now >= deadline) break;
      await sleep(Math.min(pollMs, Math.max(0, deadline - now)), signal);
    }
    let text = '';
    try {
      text = String((await this.#evaluate<string>(wc, EXTRACT_SCRIPT)) ?? '');
    } catch (error) {
      if (!this.#tabs.contents(tab)) throw error;
      partial = true;
    }
    if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);
    const barrier = await this.#barrier(tab, wc);
    return { url: wc.getURL(), title: wc.getTitle(), text, ...(partial ? { partial: true } : {}), ...(barrier ? { barrier } : {}) };
  }

  // ---- snapshot ----

  async #snapshot(args: BrowserHostOps['snapshot']['args'], wc: PageContents, signal: AbortSignal): Promise<BrowserHostOps['snapshot']['result']> {
    const tab = args.tab;
    if (this.#tabs.crashed(tab) || wc.isCrashed()) {
      this.#tabs.setBarrier(tab, 'crashed');
      return { url: wc.getURL(), title: wc.getTitle(), text: '', truncated: false, barrier: 'crashed' };
    }
    const session = this.#session(tab);
    const doc = await this.#cdp<{ root: DomNode }>(tab, wc, 'DOM.getDocument', { depth: -1, pierce: true });
    throwIfAborted(signal);
    const facts = domFacts(doc.root);
    if (args.frame !== undefined) {
      const known = [...facts.values()].some((f) => f.frameId === args.frame);
      if (!known) throw new HostError('BROWSER_REF_STALE', `Frame ${args.frame} is not on the page any more; take a new snapshot`);
    }
    let tree: { nodes: AXNode[] };
    try {
      tree = await this.#cdp<{ nodes: AXNode[] }>(tab, wc, 'Accessibility.getFullAXTree', args.frame !== undefined ? { frameId: args.frame } : {});
    } catch (error) {
      // 跨进程的子框架（阶段一不支持）也走到这里。
      if (args.frame !== undefined && !(error instanceof TimeoutError)) throw new HostError('BROWSER_REF_STALE', `Frame ${args.frame} cannot be read: ${error instanceof Error ? error.message : String(error)}`);
      throw error;
    }
    throwIfAborted(signal);
    const out = renderSnapshot(tree.nodes, facts, session.refs, { mode: args.mode, maxChars: BROWSER_LIMITS.snapshotChars[args.mode] });
    const barrier = await this.#barrier(tab, wc);
    return { url: wc.getURL(), title: wc.getTitle(), text: out.text, truncated: out.truncated, ...(barrier ? { barrier } : {}) };
  }

  // ---- screenshot ----

  async #screenshot(args: BrowserHostOps['screenshot']['args'], wc: PageContents, signal: AbortSignal): Promise<BrowserHostOps['screenshot']['result']> {
    const tab = args.tab;
    if (this.#tabs.crashed(tab) || wc.isCrashed()) throw new HostError('BROWSER_SCREENSHOT_NO_FRAME', 'The page crashed; reload it first');
    const element = args.ref !== undefined ? await this.#elementRect(tab, wc, args.ref, signal) : undefined;
    const viaPage = (): Promise<FrameImage> => (element ? wc.capturePage(element.rect) : wc.capturePage()) as unknown as Promise<FrameImage>;
    const decode = this.#options.decodeImage;
    if (!decode) return captureShot(viaPage, { ...this.#options.capture, signal }, this.#options.shotQueue);
    // 先用 capturePage；报错或是空图就改用 CDP 截（同一块区域，CSS 像素、文档坐标）。
    const grab = async (): Promise<FrameImage> => {
      try {
        const image = await withTimeout(viaPage(), 1_500, 'capturePage');
        if (!image.isEmpty() && !isBlankBitmap(image.toBitmap())) return image;
      } catch {
        // 往下走 CDP。
      }
      const shot = await this.#cdp<{ data: string }>(tab, wc, 'Page.captureScreenshot', { format: 'png', ...(element ? { clip: { ...element.clip, scale: 1 } } : {}) });
      return decode(Buffer.from(shot.data, 'base64'));
    };
    return captureShot(grab, { attemptMs: 6_000, totalMs: 10_000, ...this.#options.capture, signal }, this.#options.shotQueue);
  }

  /** 编号 → 截图区域：先核对编号还是原来那个元素（只查这一个节点的无障碍信息），再滚进视口、取盒子、乘缩放。 */
  async #elementRect(tab: string, wc: PageContents, ref: string, signal: AbortSignal): Promise<{ rect: Rect; clip: Rect }> {
    const entry = this.#session(tab).refs.get(ref);
    const stale = (why: string) => new HostError('BROWSER_REF_STALE', `Ref ${ref} ${why}; take a new snapshot`);
    if (!entry) throw stale('is not from the current page');
    const backendNodeId = entry.backendNodeId;
    let node: AXNode | undefined;
    let described: DomNode | undefined;
    try {
      const partial = await this.#cdp<{ nodes: AXNode[] }>(tab, wc, 'Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false });
      node = partial.nodes.find((n) => n.backendDOMNodeId === backendNodeId) ?? partial.nodes[0];
      described = (await this.#cdp<{ node: DomNode }>(tab, wc, 'DOM.describeNode', { backendNodeId })).node;
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      throw stale('points at an element that is gone');
    }
    const facts = described ? domFacts({ ...described, backendNodeId, children: [], shadowRoots: [], contentDocument: undefined }).get(backendNodeId) : undefined;
    if (!fingerprintMatches(entry, node, facts)) throw stale('points at a different element now');
    throwIfAborted(signal);
    await this.#cdp(tab, wc, 'DOM.scrollIntoViewIfNeeded', { backendNodeId }).catch(() => {});
    let quad: number[];
    try {
      quad = (await this.#cdp<{ model: { border: number[] } }>(tab, wc, 'DOM.getBoxModel', { backendNodeId })).model.border;
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      throw new HostError('BROWSER_NOT_ACTIONABLE', `Ref ${ref} has no box on the page (it is not rendered)`);
    }
    const metrics = await this.#cdp<{
      cssLayoutViewport?: { clientWidth: number; clientHeight: number };
      layoutViewport?: { clientWidth: number; clientHeight: number };
      cssVisualViewport?: { pageX: number; pageY: number };
    }>(tab, wc, 'Page.getLayoutMetrics');
    const layout = metrics.cssLayoutViewport ?? metrics.layoutViewport;
    const zoom = wc.getZoomFactor() || 1;
    const viewport = layout ? { width: layout.clientWidth * zoom, height: layout.clientHeight * zoom } : { width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY };
    const rect = elementRect(quad, zoom, viewport);
    if (!rect) throw new HostError('BROWSER_NOT_ACTIONABLE', `Ref ${ref} is outside the visible part of the page`);
    // CDP 截图的区域：CSS 像素、相对文档。
    const page = metrics.cssVisualViewport ?? { pageX: 0, pageY: 0 };
    const clip = { x: rect.x / zoom + page.pageX, y: rect.y / zoom + page.pageY, width: rect.width / zoom, height: rect.height / zoom };
    return { rect, clip };
  }
}
