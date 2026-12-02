import path from 'node:path';
import type { WebContents } from 'electron';
import {
  BROWSER_ACTION_KINDS,
  BROWSER_LIMITS,
  checkWebUrl,
  isLoopbackHost,
  type BrowserAction,
  type BrowserBarrier,
  type BrowserDownloadRecord,
  type BrowserElementFacts,
  type BrowserErrorCode,
  type BrowserHostError,
  type BrowserHostOps,
  type BrowserHostRequest,
  type BrowserTabOwner,
  type BrowserTabState,
} from '@baocut/protocol';
import {
  AFTER_INPUT_GRACE_MS,
  EXPR_ACCEPT_CONFIRM,
  EXPR_ACTIVE_ELEMENT,
  FN_CONTAINS,
  FN_FACTS,
  FN_FILL,
  FN_FOCUS,
  FN_FOCUS_END,
  FN_PROBE,
  FN_READ_VALUE,
  FN_SCROLL_INTO_VIEW,
  FN_SELECT,
  FN_SELECT_ALL_TEXT,
  FN_UPLOAD_AFTER,
  FN_UPLOAD_BEFORE,
  INTERACTION_KINDS,
  NAVIGATION_KINDS,
  isClipboardShortcut,
  isNavigationKey,
  WAIT_TEXT_SCRIPT,
  elementFacts,
  normalizeText,
  parseKey,
  quadBox,
  sameBox,
  waitSatisfied,
  type KeyStroke,
  type PageFacts,
  type ProbeResult,
  type SelectResult,
  type UploadAfter,
  type UploadBefore,
} from './actions.ts';
import { AbortedError, NoFrameError, SerialQueue, TimeoutError, captureShot, elementRect, frameWithFallback, sleep, throwIfAborted, withTimeout, type CaptureOptions, type FrameImage } from './capture.ts';
import { DialogWatch, type ActionScope, type HostDownload } from './dialogs.ts';

export type { HostDownload } from './dialogs.ts';
import { MARKDOWN_SCRIPT, type MarkdownResult } from './markdown.ts';
import { PageAnnotations, type StillImage, type TabAnnotations } from './picker.ts';
import { RefTable, domFacts, fingerprintMatches, renderSnapshot, type AXNode, type DomNode } from './snapshot.ts';

/**
 * 浏览器宿主做事的那一半（docs/design/browser/browser-design.md §3、§6、§7）：拿到 Runtime 派来的一条请求，在网页标签上做完，交回结果或
 * `{ code: BROWSER_*, message }`。阶段一只读：`open`、`read`、`snapshot`、`screenshot`、`close`；阶段二加 `facts`（元素的事实，
 * 给 Runtime 定风险）与 `act`（做一个动作）。
 *
 * - 每个标签一条命令队列，一条做完再做下一条；`close` 不排队。
 * - CDP 经 `webContents.debugger`：第一次要用时连上，已经连着的沿用；被断开（`detach`）后下次重连，编号作废。
 *   每条 CDP 命令、每次 `capturePage` 都带超时。
 * - 页面里的脚本都在隔离环境（isolated world）里跑，页面自己的脚本看不到、改不了。
 * - 挡住页面的情况（要登录、人机验证、页面崩了）不是错误：结果照常回，带 `barrier`。
 * - 动作（§7）：带编号的先核对编号、等元素可用；鼠标走 CDP `Input.dispatchMouseEvent`，文字走 `webContents.insertText`，按键走
 *   `webContents.sendInputEvent`（回车补一个 `char`）。都只进这个标签自己的页面，不碰应用窗口的焦点。动作期间网页标签表不把这些
 *   输入算作用户碰过（`agentInput`），也不把它们当成应用的快捷键。对话框、选文件、下载见 `dialogs.ts`。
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
  | 'insertText'
  | 'sendInputEvent'
  | 'navigationHistory'
  | 'reload'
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
  create(options: { owner: BrowserTabOwner; ephemeral: boolean; show?: boolean; anonymous?: boolean }): string;
  destroy(id: string): void;
  /** 视图此刻不在绘制就挪进停放窗口。 */
  ensurePainting(id: string): void;
  setBarrier(id: string, barrier: BrowserBarrier | undefined): void;
  crashed(id: string): boolean;
  onChange(listener: (id: string) => void): () => void;
  onRemoved(listener: (id: string) => void): () => void;
  onNavigated(listener: (id: string) => void): () => void;
  /**
   * 标签开始下载：监听者交回真就是「这是智能体动作引出的，归这个动作」，标签表把它存进应用的临时目录（有大小上限），
   * 不当成用户的下载；交回假的按用户的下载存进下载目录。
   */
  onDownload(listener: (id: string, download: HostDownload) => boolean): () => void;
  /**
   * 页面想另开窗口或标签，地址已过 `checkWebUrl`（不过的不报）：监听者交回真就是「动作期间的，记下了」，标签表不再提示用户。
   * 窗口照样不开。
   */
  onPopup(listener: (id: string, url: string) => boolean): () => void;
  /**
   * 智能体正往这个标签里发输入（可以嵌套）：期间的输入事件不算用户碰过（§10 空闲关闭据此判断），按键也不当成应用的快捷键
   * （不然 Cmd+R 一类会被应用接走、焦点被拉回应用窗口）。
   */
  agentInput(id: string, active: boolean): void;
  /** 网页标注（`picker.ts`）：`BrowserAutomation` 建好后交给标签表，界面的 IPC 经它进选取模式、画徽标。 */
  attachAnnotations?(annotations: TabAnnotations): void;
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
  /**
   * 要页面出一帧才返回的输入（鼠标事件、`insertText`）过了多久还没返回，就用一张很小的 CDP 截图让页面出一帧（`wakeAfterMs`），
   * 那张截图自己的时限（`wakeMs`）。屏幕锁着、显示器睡着时新开的停放标签几十秒不出帧，这期间输入不返回（2026-11-29 macOS 实测）。
   */
  wakeAfterMs?: number;
  wakeMs?: number;
  /** 带编号的动作等元素可用最多多久、多久看一次（§7：5 秒；用定时器，不用动画帧）。 */
  actionableMs?: number;
  actionablePollMs?: number;
  /** 动作做完再留多久看选文件、下载（`AFTER_INPUT_GRACE_MS`）。 */
  afterInputMs?: number;
  /** 导航类动作等内容最多多久、`wait` 最多等多久（§7：60 秒、30 秒）。 */
  navigateMaxMs?: number;
  waitMaxMs?: number;
  capture?: Omit<CaptureOptions, 'signal'>;
  /** 截图排队用的队列；缺省是全局那一条。 */
  shotQueue?: SerialQueue;
  /**
   * 把 PNG 解成图（Electron 的 `nativeImage.createFromBuffer`）。给了才有 CDP 截图这条后路：屏幕锁着时 `capturePage` 对
   * 子视图报「Current display surface not available for capture」，`Page.captureScreenshot` 照常能截（2026-11-28 macOS 实测）。
   */
  decodeImage?: (png: Buffer) => StillImage;
}

export interface HandleHooks {
  /** `open` 建好标签、还没加载时：宿主通道据此在取消时关掉它。 */
  onCreated?(tab: string): void;
}

type Rect = { x: number; y: number; width: number; height: number };

/** 一次请求里解析出来的东西：各框架的隔离环境、远程对象组。 */
interface PageCall {
  tab: string;
  wc: PageContents;
  group: string;
  /** 框架 ID → 宿主在它里面建的隔离环境。 */
  worlds: Map<string, number>;
  frames: string[] | null;
}

/** 解析好的目标元素：节点、核对编号时取到的无障碍节点、隔离环境里的远程对象。 */
interface Target {
  ref?: string;
  backendNodeId: number;
  ax: AXNode | undefined;
  objectId: string;
  /** 它所在框架的隔离环境。 */
  contextId: number;
}

/** 宿主自己的隔离环境的名字（`Page.createIsolatedWorld`）。 */
const HOST_WORLD = 'baocut-host';
/** 子框架最多找多少个。 */
const MAX_FRAMES = 50;
let groupCounter = 0;

/** 页面脚本跑在这个隔离环境里（与页面、扩展的都不同）。 */
const WORLD_ID = 4242;
/** 动作的下载要在请求时限之前这么久停下来回答（Runtime 那边到点就不等了）。 */
const ACT_ANSWER_MARGIN_MS = 1_000;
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
  /** 对话框与选文件的监听（第一次连调试器时装上）。 */
  watch: DialogWatch | null;
  /** 这次连接上开过 `Page.enable`（对话框、选文件的事件要它）。 */
  pageEnabled: boolean;
}

export class BrowserAutomation {
  readonly #tabs: TabHost;
  readonly #options: Required<Omit<AutomationOptions, 'capture' | 'shotQueue' | 'decodeImage'>> & Pick<AutomationOptions, 'capture' | 'shotQueue' | 'decodeImage'>;
  readonly #sessions = new Map<string, TabSession>();
  /** 网页标注：与智能体共用每个标签的调试器连接。 */
  readonly annotations: PageAnnotations;

  constructor(tabs: TabHost, options: AutomationOptions = {}) {
    this.#tabs = tabs;
    this.#options = {
      appOrigins: options.appOrigins ?? [],
      stableMs: options.stableMs ?? 500,
      readMaxMs: options.readMaxMs ?? 15_000,
      pollMs: options.pollMs ?? 100,
      commandMs: options.commandMs ?? 5_000,
      wakeAfterMs: options.wakeAfterMs ?? 300,
      wakeMs: options.wakeMs ?? 1_000,
      actionableMs: options.actionableMs ?? 5_000,
      actionablePollMs: options.actionablePollMs ?? 50,
      afterInputMs: options.afterInputMs ?? AFTER_INPUT_GRACE_MS,
      navigateMaxMs: options.navigateMaxMs ?? 60_000,
      waitMaxMs: options.waitMaxMs ?? 30_000,
      capture: options.capture,
      shotQueue: options.shotQueue,
      decodeImage: options.decodeImage,
    };
    tabs.onNavigated((id) => this.#sessions.get(id)?.refs.clear());
    tabs.onRemoved((id) => {
      this.#sessions.get(id)?.watch?.dispose();
      this.#sessions.delete(id);
    });
    tabs.onDownload((id, download) => this.#sessions.get(id)?.watch?.markDownload(download) ?? false);
    tabs.onPopup((id, url) => this.#sessions.get(id)?.watch?.markPopup(url) ?? false);
    this.annotations = new PageAnnotations({
      tabs,
      cdp: (tab, method, params) => this.#cdp(tab, this.#page(tab), method, params),
      busy: (tab) => (this.#sessions.get(tab)?.queue.length ?? 0) > 0,
      decodeImage: options.decodeImage,
      shotQueue: options.shotQueue,
      capture: options.capture,
    });
    tabs.attachAnnotations?.(this.annotations);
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
        case 'facts':
          return { result: await this.#queued(request.args.tab, signal, (wc) => this.#facts(request.args, wc, signal)) };
        case 'act':
          return { result: await this.#queued(request.args.tab, signal, (wc) => this.#act(request.args, wc, request.timeoutMs, signal)) };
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
      session = { queue: new SerialQueue(), refs: new RefTable(), wired: false, watch: null, pageEnabled: false };
      this.#sessions.set(tab, session);
    }
    return session;
  }

  #page(tab: string): PageContents {
    const wc = this.#tabs.contents(tab);
    if (!wc || wc.isDestroyed()) throw new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${tab} is not open`);
    return wc;
  }

  /**
   * 本机网页只供用户使用（#146）：标签的主框架停在回环地址上（用户在这个标签里允许过本机来源）时，智能体不能读、截图或操作它，
   * 交给了会话也一样。
   */
  #refuseLocal(tab: string, wc: PageContents): void {
    let host = '';
    try {
      const url = new URL(wc.getURL());
      if (url.protocol === 'http:' || url.protocol === 'https:') host = url.hostname;
    } catch {
      host = '';
    }
    if (host && isLoopbackHost(host)) throw new HostError('BROWSER_URL_BLOCKED', `Tab ${tab} shows a local page that only the user can use (loopback)`);
  }

  /** 在这个标签的队列里做一件事；做之前确认标签还在、不是本机网页，视图不在绘制就挪进停放窗口。 */
  #queued<T>(tab: string, signal: AbortSignal, task: (wc: PageContents) => Promise<T>): Promise<T> {
    this.#refuseLocal(tab, this.#page(tab));
    return this.#session(tab).queue.run(async () => {
      const wc = this.#page(tab);
      this.#refuseLocal(tab, wc);
      this.#tabs.ensurePainting(tab);
      // 智能体开始操作这个标签：用户的选取模式结束（`agent`），徽标藏起来（不进截图、不挡点击），做完再放出来。
      await this.annotations.agentStarted(tab);
      try {
        return await task(wc);
      } finally {
        await this.annotations.agentFinished(tab);
      }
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
        session.pageEnabled = false;
      });
      session.watch = new DialogWatch(wc.debugger);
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

  /**
   * 等一条要页面出帧才返回的输入（鼠标事件、`insertText`），时限同 `#cdp`。`wakeAfterMs` 后还没返回，就截一张 4×4 的 CDP 截图让页面
   * 出帧，接着等同一条输入：输入只发一次（一次点击就是一次）。截图失败、超时都不管（可能开着对话框、标签在关）。
   */
  async #framed<T>(tab: string, wc: PageContents, pending: Promise<T>, label: string): Promise<T> {
    let settled = false;
    const done = pending.then(
      (value) => {
        settled = true;
        return value;
      },
      (error: unknown) => {
        settled = true;
        throw error;
      },
    );
    const timer = setTimeout(() => {
      if (settled || wc.isDestroyed()) return;
      void withTimeout(
        wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: 4, height: 4, scale: 1 } }) as Promise<unknown>,
        this.#options.wakeMs,
        'wake-up screenshot',
      ).catch(() => {});
    }, this.#options.wakeAfterMs);
    try {
      return await withTimeout(done, this.#options.commandMs, label);
    } finally {
      clearTimeout(timer);
    }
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
    // 匿名（§5）只和临时标签一起：CLI 与 MCP 的读，不带用户的登录状态。
    if (args.anonymous === true && !args.ephemeral) throw new HostError('BROWSER_FAILED', 'anonymous tabs must be ephemeral');
    const id = this.#tabs.create({ owner: args.owner, ephemeral: args.ephemeral, show: args.show, ...(args.anonymous === true ? { anonymous: true } : {}) });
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
    const maxMs = Math.max(this.#options.pollMs, Math.min(this.#options.readMaxMs, timeoutMs - 8_000));
    let partial = !(await this.#waitContent(wc, maxMs, signal));
    // 先转 Markdown（§6）；脚本出错或转出来是空的，退回纯文本、不带 `format`。
    let text = '';
    let markdown = false;
    try {
      const converted = await this.#evaluate<MarkdownResult | null>(wc, MARKDOWN_SCRIPT);
      if (converted && typeof converted.text === 'string' && converted.text.trim()) {
        text = converted.text;
        markdown = true;
      }
    } catch (error) {
      if (!this.#tabs.contents(tab)) throw error;
    }
    if (!markdown) {
      try {
        text = String((await this.#evaluate<string>(wc, EXTRACT_SCRIPT)) ?? '');
      } catch (error) {
        if (!this.#tabs.contents(tab)) throw error;
        partial = true;
      }
    }
    if (text.length > MAX_TEXT_CHARS) text = text.slice(0, MAX_TEXT_CHARS);
    const barrier = await this.#barrier(tab, wc);
    return { url: wc.getURL(), title: wc.getTitle(), text, ...(markdown ? { format: 'markdown' as const } : {}), ...(partial ? { partial: true } : {}), ...(barrier ? { barrier } : {}) };
  }

  /**
   * §6 的内容条件：`document.readyState` 为 `complete`、不在加载，而且正文长度连续 `stableMs` 不变。等到了交回真，到点没等到交回假。
   */
  async #waitContent(wc: PageContents, maxMs: number, signal: AbortSignal): Promise<boolean> {
    const { stableMs, pollMs } = this.#options;
    const deadline = Date.now() + Math.max(0, maxMs);
    let lastLength = -1;
    let stableSince = Date.now();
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
          return true;
        }
      } else {
        lastLength = -1;
        stableSince = now;
      }
      if (now >= deadline) return false;
      await sleep(Math.min(pollMs, Math.max(0, deadline - now)), signal);
    }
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
    const grab = () =>
      frameWithFallback(viaPage, async () => {
        const shot = await this.#cdp<{ data: string }>(tab, wc, 'Page.captureScreenshot', { format: 'png', ...(element ? { clip: { ...element.clip, scale: 1 } } : {}) });
        return decode(Buffer.from(shot.data, 'base64'));
      });
    return captureShot(grab, { attemptMs: 6_000, totalMs: 10_000, ...this.#options.capture, signal }, this.#options.shotQueue);
  }

  /** 编号 → 截图区域：先核对编号还是原来那个元素（只查这一个节点的无障碍信息），再滚进视口、取盒子、乘缩放。 */
  /**
   * 核对编号（§6）：只对这一个节点取无障碍信息与 DOM 描述，取不到、已被忽略或不再渲染、指纹变了都是 `BROWSER_REF_STALE`。
   */
  async #checkRef(tab: string, wc: PageContents, ref: string): Promise<{ backendNodeId: number; ax: AXNode | undefined }> {
    const entry = this.#session(tab).refs.get(ref);
    if (!entry) throw staleRef(ref, 'is not from the current page');
    const backendNodeId = entry.backendNodeId;
    let node: AXNode | undefined;
    let described: DomNode | undefined;
    try {
      const partial = await this.#cdp<{ nodes: AXNode[] }>(tab, wc, 'Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false });
      node = partial.nodes.find((n) => n.backendDOMNodeId === backendNodeId) ?? partial.nodes[0];
      described = (await this.#cdp<{ node: DomNode }>(tab, wc, 'DOM.describeNode', { backendNodeId })).node;
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      throw staleRef(ref, 'points at an element that is gone');
    }
    const facts = described ? domFacts({ ...described, backendNodeId, children: [], shadowRoots: [], contentDocument: undefined }).get(backendNodeId) : undefined;
    if (!fingerprintMatches(entry, node, facts)) throw staleRef(ref, 'points at a different element now');
    return { backendNodeId, ax: node };
  }

  async #elementRect(tab: string, wc: PageContents, ref: string, signal: AbortSignal): Promise<{ rect: Rect; clip: Rect }> {
    const { backendNodeId } = await this.#checkRef(tab, wc, ref);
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
  // ---- 页面里的元素（facts 与 act 共用） ----

  #pageCall(tab: string, wc: PageContents): PageCall {
    return { tab, wc, group: `baocut-${++groupCounter}`, worlds: new Map(), frames: null };
  }

  async #release(call: PageCall): Promise<void> {
    if (call.worlds.size === 0) return;
    await this.#cdp(call.tab, call.wc, 'Runtime.releaseObjectGroup', { objectGroup: call.group }).catch(() => {});
  }

  /** 页面的框架，主框架在前。 */
  async #frames(call: PageCall): Promise<string[]> {
    if (call.frames) return call.frames;
    type FrameTree = { frame: { id: string }; childFrames?: FrameTree[] };
    const { frameTree } = await this.#cdp<{ frameTree: FrameTree }>(call.tab, call.wc, 'Page.getFrameTree');
    const out: string[] = [];
    const queue: FrameTree[] = [frameTree];
    while (queue.length > 0 && out.length < MAX_FRAMES) {
      const next = queue.shift()!;
      out.push(next.frame.id);
      queue.push(...(next.childFrames ?? []));
    }
    call.frames = out;
    return out;
  }

  /** 宿主在这个框架里的隔离环境（页面自己的脚本看不到）。 */
  async #world(call: PageCall, frameId: string): Promise<number> {
    const known = call.worlds.get(frameId);
    if (known !== undefined) return known;
    const { executionContextId } = await this.#cdp<{ executionContextId: number }>(call.tab, call.wc, 'Page.createIsolatedWorld', { frameId, worldName: HOST_WORLD, grantUniveralAccess: false });
    call.worlds.set(frameId, executionContextId);
    return executionContextId;
  }

  async #mainWorld(call: PageCall): Promise<number> {
    const [main] = await this.#frames(call);
    if (!main) throw new HostError('BROWSER_FAILED', 'The page has no main frame');
    return this.#world(call, main);
  }

  /**
   * 节点 → 它所在框架的隔离环境里的远程对象。先试主框架；对象的 `ownerDocument` 不是那个环境的 `document` 就换下一个框架
   * （`DOM.resolveNode` 给错了环境也不一定报错）。都不行就是编号失效。
   */
  async #resolve(call: PageCall, backendNodeId: number, ref: string | undefined): Promise<{ objectId: string; contextId: number }> {
    for (const frameId of await this.#frames(call)) {
      let contextId: number;
      try {
        contextId = await this.#world(call, frameId);
      } catch (error) {
        if (error instanceof TimeoutError) throw error;
        continue; // 跨进程的子框架建不了。
      }
      let objectId: string | undefined;
      try {
        const resolved = await this.#cdp<{ object: { objectId?: string } }>(call.tab, call.wc, 'DOM.resolveNode', { backendNodeId, executionContextId: contextId, objectGroup: call.group });
        objectId = resolved.object.objectId;
      } catch (error) {
        if (error instanceof TimeoutError) throw error;
        continue;
      }
      if (!objectId) continue;
      const here = await this.#call<boolean>(call, objectId, 'function () { return this.ownerDocument === document; }').catch(() => false);
      if (here) return { objectId, contextId };
    }
    throw ref !== undefined ? staleRef(ref, 'points at an element that is gone') : new HostError('BROWSER_FAILED', 'The focused element cannot be reached');
  }

  /** 在隔离环境里对着一个远程对象调一个页面函数，交回值。页面函数抛错时以 `PageScriptError` 失败。 */
  async #call<T>(call: PageCall, objectId: string, fn: string, args: unknown[] = []): Promise<T> {
    const res = await this.#cdp<{ result?: { value?: unknown }; exceptionDetails?: { text?: string; exception?: { description?: string } } }>(call.tab, call.wc, 'Runtime.callFunctionOn', {
      objectId,
      functionDeclaration: fn,
      arguments: args.map((arg) => (arg !== null && typeof arg === 'object' && 'objectId' in arg ? arg : { value: arg })),
      returnByValue: true,
      awaitPromise: false,
    });
    if (res.exceptionDetails) throw new PageScriptError(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text ?? 'Page script failed');
    return res.result?.value as T;
  }

  /** 编号 → 解析好的目标元素。 */
  async #target(call: PageCall, ref: string): Promise<Target> {
    const { backendNodeId, ax } = await this.#checkRef(call.tab, call.wc, ref);
    const { objectId, contextId } = await this.#resolve(call, backendNodeId, ref);
    return { ref, backendNodeId, ax, objectId, contextId };
  }

  /** 此刻有焦点的元素（没有就是 null）。 */
  async #focused(call: PageCall): Promise<Target | null> {
    const contextId = await this.#mainWorld(call);
    const res = await this.#cdp<{ result?: { objectId?: string; subtype?: string } }>(call.tab, call.wc, 'Runtime.evaluate', {
      expression: EXPR_ACTIVE_ELEMENT,
      contextId,
      objectGroup: call.group,
      returnByValue: false,
    });
    const objectId = res.result?.objectId;
    if (!objectId || res.result?.subtype === 'null') return null;
    const { node } = await this.#cdp<{ node: DomNode }>(call.tab, call.wc, 'DOM.describeNode', { objectId });
    let ax: AXNode | undefined;
    try {
      const partial = await this.#cdp<{ nodes: AXNode[] }>(call.tab, call.wc, 'Accessibility.getPartialAXTree', { backendNodeId: node.backendNodeId, fetchRelatives: false });
      ax = partial.nodes.find((n) => n.backendDOMNodeId === node.backendNodeId) ?? partial.nodes[0];
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      ax = undefined;
    }
    return { backendNodeId: node.backendNodeId, ax, objectId, contextId };
  }

  async #factsOf(call: PageCall, target: Target): Promise<BrowserElementFacts> {
    let page: PageFacts;
    try {
      page = await this.#call<PageFacts>(call, target.objectId, FN_FACTS);
    } catch (error) {
      if (error instanceof TimeoutError || target.ref === undefined) throw error;
      throw staleRef(target.ref, 'points at an element that is gone');
    }
    const role = typeof target.ax?.role?.value === 'string' ? target.ax.role.value : undefined;
    const name = typeof target.ax?.name?.value === 'string' ? target.ax.name.value : undefined;
    return elementFacts(page, { role, name });
  }

  // ---- facts ----

  async #facts(args: BrowserHostOps['facts']['args'], wc: PageContents, signal: AbortSignal): Promise<BrowserHostOps['facts']['result']> {
    const tab = args.tab;
    if (this.#tabs.crashed(tab) || wc.isCrashed()) return { url: wc.getURL(), facts: null };
    const call = this.#pageCall(tab, wc);
    try {
      const target = args.ref !== undefined ? await this.#target(call, args.ref) : await this.#focused(call);
      throwIfAborted(signal);
      return { url: wc.getURL(), facts: target ? await this.#factsOf(call, target) : null };
    } finally {
      await this.#release(call);
    }
  }

  // ---- act ----

  async #ensurePage(tab: string, wc: PageContents): Promise<void> {
    const session = this.#session(tab);
    this.#attach(tab, wc);
    if (session.pageEnabled) return;
    await this.#cdp(tab, wc, 'Page.enable');
    session.pageEnabled = true;
  }

  async #act(args: BrowserHostOps['act']['args'], wc: PageContents, timeoutMs: number, signal: AbortSignal): Promise<BrowserHostOps['act']['result']> {
    const tab = args.tab;
    const action = args.action;
    if (!action || typeof action !== 'object' || !BROWSER_ACTION_KINDS.includes(action.kind)) {
      throw new HostError('BROWSER_FAILED', `Unknown action kind: ${String((action as { kind?: unknown } | undefined)?.kind)}`);
    }
    const started = Date.now();
    const finish = (barrier?: BrowserBarrier, scope?: ActionScope, downloads?: BrowserDownloadRecord[]): BrowserHostOps['act']['result'] => ({
      url: wc.getURL(),
      title: wc.getTitle(),
      ...(scope && scope.dialogs.length > 0 ? { dialogs: [...scope.dialogs] } : {}),
      ...(scope && scope.popups.length > 0 ? { popups: [...scope.popups] } : {}),
      ...(downloads && downloads.length > 0 ? { downloads } : {}),
      ...(barrier ? { barrier } : {}),
    });
    if (this.#tabs.crashed(tab) || wc.isCrashed()) {
      this.#tabs.setBarrier(tab, 'crashed');
      return finish('crashed');
    }
    // 页面上有人机验证：不动它，请用户自己过（§7）。
    if (INTERACTION_KINDS.has(action.kind) && (await this.#barrier(tab, wc)) === 'human-verification') return finish('human-verification');
    await this.#ensurePage(tab, wc);
    const watch = this.#session(tab).watch!;
    const accept = args.onDialog === 'accept';
    const nativeDialogs = this.#tabs.state(tab)?.owner === 'user';
    const scope = watch.begin({ accept, nativeDialogs, mainOrigin: originOf(wc.getURL()) });
    const call = this.#pageCall(tab, wc);
    // 离开页面的确认：Electron 不弹窗，发这个事件；不处理就留在原页（取消），`accept` 时放行。
    const onUnload = (event: Electron.Event) => {
      if (accept) event.preventDefault();
    };
    wc.on('will-prevent-unload', onUnload);
    this.#tabs.agentInput(tab, true);
    let intercepting = false;
    let restoreConfirm: string | undefined;
    try {
      if (INTERACTION_KINDS.has(action.kind)) {
        await this.#cdp(tab, wc, 'Page.setInterceptFileChooserDialog', { enabled: true });
        intercepting = true;
      }
      if (accept && !nativeDialogs) restoreConfirm = await this.#acceptConfirm(call);
      await this.#perform(call, action, timeoutMs, signal);
      // 点击与按键引出的选文件、下载是异步到的：留一会儿。
      if (INTERACTION_KINDS.has(action.kind) && action.kind !== 'hover' && action.kind !== 'scroll' && action.kind !== 'fill' && action.kind !== 'select') {
        await sleep(this.#options.afterInputMs, signal);
      }
    } finally {
      if (restoreConfirm) await this.#cdp(tab, wc, 'Runtime.callFunctionOn', { objectId: restoreConfirm, functionDeclaration: 'function () { this(); }' }).catch(() => {});
      if (intercepting && !wc.isDestroyed()) await this.#cdp(tab, wc, 'Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {});
      await this.#release(call);
      wc.removeListener('will-prevent-unload', onUnload);
      this.#tabs.agentInput(tab, false);
      watch.end(scope);
    }
    const downloads = await this.#settleDownloads(scope.downloads, started + timeoutMs - ACT_ANSWER_MARGIN_MS, signal);
    if (scope.blocked) return finish('blocked', scope, downloads);
    return finish(await this.#barrier(tab, wc), scope, downloads);
  }

  /**
   * 动作引出的下载：在动作剩下的时限里等它们下完；到点还没完的以 `timeout` 取消。取消（`signal`）时全部取消再抛出。
   */
  async #settleDownloads(downloads: readonly HostDownload[], deadline: number, signal: AbortSignal): Promise<BrowserDownloadRecord[]> {
    if (downloads.length === 0) return [];
    const all = Promise.all(downloads.map((d) => d.done));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      for (const d of downloads) d.cancel('failed');
    };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const timedOut = await Promise.race([
        all.then(() => false),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(true), Math.max(0, deadline - Date.now()));
        }),
      ]);
      throwIfAborted(signal);
      if (timedOut) for (const d of downloads) d.cancel('timeout');
      // 取消之后 Electron 很快给出 `done`；万一不给，不把回答拖住。
      return await withTimeout(all, this.#options.commandMs, 'download cancel').catch(() =>
        downloads.map((d) => ({ filename: d.filename, url: d.url, error: 'timeout' as const })),
      );
    } finally {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  /** 主世界里换掉 `confirm`，交回还原函数的远程对象（见 `EXPR_ACCEPT_CONFIRM`）。 */
  async #acceptConfirm(call: PageCall): Promise<string | undefined> {
    try {
      const res = await this.#cdp<{ result?: { objectId?: string } }>(call.tab, call.wc, 'Runtime.evaluate', { expression: EXPR_ACCEPT_CONFIRM, returnByValue: false });
      return res.result?.objectId;
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      return undefined;
    }
  }

  async #perform(call: PageCall, action: BrowserAction, timeoutMs: number, signal: AbortSignal): Promise<void> {
    const { tab, wc } = call;
    switch (action.kind) {
      case 'click': {
        const target = await this.#target(call, requireString(action.ref, 'ref'));
        const point = await this.#actionable(call, target, false, signal);
        await this.#click(call, point, action.double === true);
        return;
      }
      case 'hover': {
        const target = await this.#target(call, requireString(action.ref, 'ref'));
        const point = await this.#actionable(call, target, false, signal);
        await this.#mouse(call, { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
        return;
      }
      case 'type': {
        const text = requireString(action.text, 'text', true);
        const target = await this.#target(call, requireString(action.ref, 'ref'));
        await this.#refuseSensitive(call, target);
        const point = await this.#actionable(call, target, true, signal);
        await this.#click(call, point, false);
        const before = await this.#call<{ focused: boolean; value: string; text: boolean }>(call, target.objectId, FN_FOCUS_END);
        if (!before.focused) throw new HostError('BROWSER_NOT_ACTIONABLE', `Ref ${target.ref} did not take the keyboard focus`);
        // 点进去之后页面可能换了输入框的类型（显示密码之类）：输入之前再查一次。
        await this.#refuseSensitive(call, target);
        if (text.length > 0) await this.#framed(call.tab, wc, wc.insertText(text), 'insertText');
        const after = await this.#call<{ value: string; text: boolean }>(call, target.objectId, FN_READ_VALUE);
        const ok = after.text ? normalizeText(after.value).includes(normalizeText(text)) : after.value === before.value + text;
        if (!ok) throw new HostError('BROWSER_FAILED', `Typed into ${target.ref} but the field now holds ${JSON.stringify(clipValue(after.value))} instead of ${JSON.stringify(clipValue(before.value + text))}`);
        if (action.submit === true) this.#sendKey(wc, parseKey('Enter')!);
        return;
      }
      case 'fill': {
        const value = requireString(action.value, 'value', true);
        const target = await this.#target(call, requireString(action.ref, 'ref'));
        await this.#refuseSensitive(call, target);
        await this.#actionable(call, target, true, signal);
        const current = await this.#call<{ value: string; text: boolean }>(call, target.objectId, FN_READ_VALUE);
        let after: string;
        if (current.text) {
          await this.#call(call, target.objectId, FN_SELECT_ALL_TEXT);
          await this.#framed(call.tab, wc, wc.insertText(value), 'insertText');
          after = (await this.#call<{ value: string }>(call, target.objectId, FN_READ_VALUE)).value;
          if (normalizeText(after) !== normalizeText(value)) throw fillMismatch(target, after, value);
        } else {
          after = (await this.#call<{ value: string }>(call, target.objectId, FN_FILL, [value])).value;
          // 受控输入框可能在事件之后把值改回去：再读一次。
          after = (await this.#call<{ value: string }>(call, target.objectId, FN_READ_VALUE)).value;
          if (after !== value) throw fillMismatch(target, after, value);
        }
        return;
      }
      case 'select': {
        const values = Array.isArray(action.values) ? action.values.filter((v): v is string => typeof v === 'string') : [];
        if (values.length === 0 || values.length !== action.values.length) throw new HostError('BROWSER_FAILED', 'select needs a non-empty list of values');
        const target = await this.#target(call, requireString(action.ref, 'ref'));
        const facts = await this.#factsOf(call, target);
        if (facts.tag !== 'select') {
          throw new HostError('BROWSER_FAILED', `Ref ${target.ref} is not a native select (it is ${facts.role} <${facts.tag}>); click it to open the list, then click the option`);
        }
        if (facts.sensitive) throw sensitiveField(target.ref);
        await this.#actionable(call, target, false, signal);
        const out = await this.#call<SelectResult>(call, target.objectId, FN_SELECT, [values]);
        if (!out.ok) {
          const why = out.reason === 'single' ? 'takes one value' : out.reason === 'disabled-option' ? `has the option ${JSON.stringify(out.value)} disabled` : out.reason === 'missing' ? `has no option ${JSON.stringify(out.value)}` : 'is not a native select';
          throw new HostError('BROWSER_FAILED', `Ref ${target.ref} ${why}`);
        }
        return;
      }
      case 'press': {
        const stroke = parseKey(requireString(action.key, 'key'));
        if (!stroke) throw new HostError('BROWSER_FAILED', `Unknown key ${JSON.stringify(String(action.key).slice(0, 64))}; use names like Enter, Escape, Tab, ArrowDown or Control+A`);
        // 粘贴会把用户的剪贴板放进页面（Runtime 先拒，这里是第二道）。
        if (isClipboardShortcut(stroke)) throw new HostError('BROWSER_FAILED', 'Clipboard shortcuts are not available; use type or fill');
        // 敏感输入框上只放纯导航键，组合键也不行。
        const guarded = !isNavigationKey(stroke);
        if (action.ref !== undefined) {
          const target = await this.#target(call, requireString(action.ref, 'ref'));
          if (guarded) await this.#refuseSensitive(call, target);
          await this.#actionable(call, target, false, signal);
          await this.#call(call, target.objectId, FN_FOCUS);
        } else if (guarded) {
          const focused = await this.#focused(call);
          if (focused && (await this.#factsOf(call, focused)).sensitive) throw sensitiveField(undefined);
        }
        this.#sendKey(wc, stroke);
        return;
      }
      case 'scroll': {
        const dy = finiteNumber(action.dy, 'dy');
        const dx = action.dx === undefined ? 0 : finiteNumber(action.dx, 'dx');
        let point: { x: number; y: number };
        if (action.ref !== undefined) {
          const target = await this.#target(call, requireString(action.ref, 'ref'));
          point = await this.#actionable(call, target, false, signal);
        } else {
          const metrics = await this.#cdp<{ cssLayoutViewport?: { clientWidth: number; clientHeight: number } }>(tab, wc, 'Page.getLayoutMetrics');
          const vp = metrics.cssLayoutViewport ?? { clientWidth: 1280, clientHeight: 800 };
          point = { x: Math.round(vp.clientWidth / 2), y: Math.round(vp.clientHeight / 2) };
        }
        await this.#mouse(call, { type: 'mouseMoved', x: point.x, y: point.y, button: 'none' });
        await this.#mouse(call, { type: 'mouseWheel', x: point.x, y: point.y, deltaX: dx, deltaY: dy, button: 'none' });
        return;
      }
      case 'navigate': {
        const check = checkWebUrl(action.url, { appOrigins: this.#options.appOrigins });
        if (!check.ok) throw new HostError('BROWSER_URL_BLOCKED', `The address is not allowed (${check.reason})`);
        await this.#navigation(call, () => wc.loadURL(check.url), timeoutMs, signal);
        return;
      }
      case 'back':
      case 'forward': {
        const history = wc.navigationHistory;
        const can = action.kind === 'back' ? history.canGoBack() : history.canGoForward();
        if (!can) throw new HostError('BROWSER_FAILED', action.kind === 'back' ? 'There is no earlier page in this tab' : 'There is no later page in this tab');
        await this.#navigation(call, () => (action.kind === 'back' ? history.goBack() : history.goForward()), timeoutMs, signal);
        return;
      }
      case 'reload':
        await this.#navigation(call, () => wc.reload(), timeoutMs, signal);
        return;
      case 'wait':
        await this.#wait(call, action, timeoutMs, signal);
        return;
      case 'upload':
        await this.#upload(call, action);
        return;
    }
  }

  /**
   * 上传（§7「上传」）：把文件直接设进文件输入框（`DOM.setFileInputFiles`），不点它、不弹选文件窗口。路径 Runtime 核对过
   * （会话工作目录里的普通文件、个数与大小上限），这里再查是绝对路径、个数不超。Chromium 设文件时自己发 `input` 与 `change`；
   * 没发的补发。设完读回框里的文件个数，对不上就报失败。
   */
  async #upload(call: PageCall, action: Extract<BrowserAction, { kind: 'upload' }>): Promise<void> {
    const raw: unknown = action.paths;
    const paths = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string' && p.length > 0) : [];
    if (paths.length === 0 || paths.length !== (raw as unknown[]).length || !paths.every((p) => path.isAbsolute(p))) {
      throw new HostError('BROWSER_FAILED', 'upload needs a non-empty list of absolute file paths');
    }
    if (paths.length > BROWSER_LIMITS.uploadFiles) throw new HostError('BROWSER_FAILED', `upload takes at most ${BROWSER_LIMITS.uploadFiles} files`);
    const target = await this.#target(call, requireString(action.ref, 'ref'));
    const before = await this.#call<UploadBefore>(call, target.objectId, FN_UPLOAD_BEFORE);
    if (!before.file) {
      const what = before.type ? `<${before.tag} type=${before.type}>` : `<${before.tag}>`;
      throw new HostError('BROWSER_FAILED', `Ref ${target.ref} is not a file input (it is ${what}); upload needs an <input type=file>`);
    }
    if (before.disabled) throw new HostError('BROWSER_NOT_ACTIONABLE', `Ref ${target.ref} is a disabled file input`);
    if (!before.multiple && paths.length > 1) throw new HostError('BROWSER_FAILED', `Ref ${target.ref} takes one file, not ${paths.length}`);
    await this.#cdp(call.tab, call.wc, 'DOM.setFileInputFiles', { files: paths, backendNodeId: target.backendNodeId });
    const after = await this.#call<UploadAfter>(call, target.objectId, FN_UPLOAD_AFTER);
    if (after.files.length !== paths.length) {
      throw new HostError('BROWSER_FAILED', `Ref ${target.ref} holds ${after.files.length} files after the upload instead of ${paths.length}`);
    }
  }

  async #refuseSensitive(call: PageCall, target: Target): Promise<void> {
    if ((await this.#factsOf(call, target)).sensitive) throw sensitiveField(target.ref);
  }

  /**
   * 等元素可用（§7）：看得见、可用、要输入的可编辑、中心在视口里（不在就滚过去）、位置连续两次取样不变、中心的命中测试落在它
   * 自己或它里面。用定时器，不用动画帧。交回点击的位置（主框架视口里的 CSS 像素）。
   */
  async #actionable(call: PageCall, target: Target, editable: boolean, signal: AbortSignal): Promise<{ x: number; y: number }> {
    const deadline = Date.now() + this.#options.actionableMs;
    const ref = target.ref ?? 'the element';
    let last: ReturnType<typeof quadBox> = null;
    let reason = 'not visible';
    for (;;) {
      throwIfAborted(signal);
      let probe: ProbeResult;
      try {
        probe = await this.#call<ProbeResult>(call, target.objectId, FN_PROBE);
      } catch (error) {
        if (error instanceof TimeoutError) throw error;
        throw staleRef(ref, 'points at an element that is gone');
      }
      if (!probe || !probe.connected) throw staleRef(ref, 'points at an element that was removed from the page');
      if (!probe.visible) reason = 'not visible';
      else if (!probe.enabled) reason = 'disabled';
      else if (editable && !probe.editable) reason = 'not editable';
      else if (!probe.inView) {
        reason = 'outside the visible part of the page';
        await this.#call(call, target.objectId, FN_SCROLL_INTO_VIEW).catch(() => {});
        last = null;
      } else {
        const quads = await this.#cdp<{ quads: number[][] }>(call.tab, call.wc, 'DOM.getContentQuads', { backendNodeId: target.backendNodeId }).catch((error: unknown) => {
          if (error instanceof TimeoutError) throw error;
          return { quads: [] };
        });
        const box = quads.quads.map(quadBox).find((b) => b !== null) ?? null;
        if (!box) {
          reason = 'not rendered';
          last = null;
        } else if (!sameBox(last, box)) {
          reason = 'still moving';
          last = box;
        } else {
          const point = { x: Math.round(box.cx), y: Math.round(box.cy) };
          if (await this.#hits(call, target, point)) return point;
          reason = 'covered by another element';
        }
      }
      if (Date.now() >= deadline) throw new HostError('BROWSER_NOT_ACTIONABLE', `Ref ${ref} is ${reason}`);
      await sleep(this.#options.actionablePollMs, signal);
    }
  }

  /** 中心的命中测试：落在目标自己或它里面（穿过 shadow DOM）。 */
  async #hits(call: PageCall, target: Target, point: { x: number; y: number }): Promise<boolean> {
    let hit: { backendNodeId?: number };
    try {
      hit = await this.#cdp<{ backendNodeId?: number }>(call.tab, call.wc, 'DOM.getNodeForLocation', { x: point.x, y: point.y, includeUserAgentShadowDOM: false, ignorePointerEventsNone: false });
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      return false;
    }
    if (hit.backendNodeId === undefined) return false;
    if (hit.backendNodeId === target.backendNodeId) return true;
    try {
      const resolved = await this.#cdp<{ object: { objectId?: string } }>(call.tab, call.wc, 'DOM.resolveNode', {
        backendNodeId: hit.backendNodeId,
        executionContextId: target.contextId,
        objectGroup: call.group,
      });
      if (!resolved.object.objectId) return false;
      return await this.#call<boolean>(call, target.objectId, FN_CONTAINS, [{ objectId: resolved.object.objectId }]);
    } catch (error) {
      if (error instanceof TimeoutError) throw error;
      return false;
    }
  }

  /** 一条鼠标事件（CDP，可信事件）。页面不在绘制时它不报错、只是不返回，所以带超时（`#cdp`）。 */
  async #mouse(call: PageCall, params: Record<string, unknown>): Promise<void> {
    this.#attach(call.tab, call.wc);
    await this.#framed(call.tab, call.wc, call.wc.debugger.sendCommand('Input.dispatchMouseEvent', params), 'Input.dispatchMouseEvent');
  }

  async #click(call: PageCall, point: { x: number; y: number }, double: boolean): Promise<void> {
    const at = { x: point.x, y: point.y };
    await this.#mouse(call, { type: 'mouseMoved', ...at, button: 'none' });
    await this.#mouse(call, { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 1 });
    await this.#mouse(call, { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 1 });
    if (double) {
      await this.#mouse(call, { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount: 2 });
      await this.#mouse(call, { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount: 2 });
    }
  }

  /** 一个按键：按下、（回车与可打印字符）`char`、抬起。只进这个标签的页面。 */
  #sendKey(wc: PageContents, stroke: KeyStroke): void {
    const modifiers = stroke.modifiers;
    wc.sendInputEvent({ type: 'keyDown', keyCode: stroke.keyCode, modifiers });
    if (stroke.char !== undefined) wc.sendInputEvent({ type: 'char', keyCode: stroke.char, modifiers });
    wc.sendInputEvent({ type: 'keyUp', keyCode: stroke.keyCode, modifiers });
  }

  /**
   * 导航类动作：开始导航，等它提交或结束（加载失败、页内导航、页面崩了也算；1 秒内没开始就是被拦下或被离开页面的确认取消了），
   * 再等 §6 的内容条件，合起来最多 `navigateMaxMs`，并比 Runtime 的时限早一点交回。
   */
  async #navigation(call: PageCall, start: () => unknown, timeoutMs: number, signal: AbortSignal): Promise<void> {
    const { wc } = call;
    const budget = Math.max(1_000, Math.min(this.#options.navigateMaxMs, timeoutMs - 10_000));
    const deadline = Date.now() + budget;
    await new Promise<void>((resolve) => {
      let started = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const events: [string, (...args: unknown[]) => void][] = [];
      const done = () => {
        for (const timer of timers) clearTimeout(timer);
        for (const [name, fn] of events) wc.removeListener(name as never, fn as never);
        signal.removeEventListener('abort', done);
        resolve();
      };
      const on = (name: string, fn: (...args: unknown[]) => void) => {
        events.push([name, fn]);
        wc.on(name as never, fn as never);
      };
      on('did-start-loading', () => {
        started = true;
      });
      on('did-navigate', done);
      on('did-stop-loading', done);
      on('did-navigate-in-page', (_event, _url, isMainFrame) => {
        if (isMainFrame !== false) done();
      });
      on('did-fail-load', (_event, _code, _description, _url, isMainFrame) => {
        if (isMainFrame !== false) done();
      });
      on('render-process-gone', done);
      on('destroyed', done);
      signal.addEventListener('abort', done, { once: true });
      timers.push(setTimeout(done, Math.max(0, deadline - Date.now())));
      timers.push(
        setTimeout(() => {
          if (!started && !wc.isLoading()) done();
        }, 1_000),
      );
      try {
        const out = start();
        if (out && typeof (out as Promise<unknown>).catch === 'function') (out as Promise<unknown>).catch(() => {});
      } catch {
        done();
      }
    });
    throwIfAborted(signal);
    if (wc.isDestroyed()) throw new HostError('BROWSER_TAB_NOT_FOUND', `Tab ${call.tab} closed while loading`);
    if (this.#tabs.crashed(call.tab) || wc.isCrashed()) return;
    await this.#waitContent(wc, deadline - Date.now(), signal);
  }

  /** `wait`：等文字出现或消失、地址里出现一段字符，或只等一段时间；最多 `waitMaxMs`，到点没等到回 `BROWSER_TIMEOUT`。 */
  async #wait(call: PageCall, action: Extract<BrowserAction, { kind: 'wait' }>, timeoutMs: number, signal: AbortSignal): Promise<void> {
    const { wc } = call;
    const budget = Math.max(0, Math.min(this.#options.waitMaxMs, timeoutMs - 10_000));
    const ms = action.ms === undefined ? undefined : Math.max(0, finiteNumber(action.ms, 'ms'));
    const condition = {
      ...(action.text !== undefined ? { text: requireString(action.text, 'text') } : {}),
      ...(action.gone !== undefined ? { gone: requireString(action.gone, 'gone') } : {}),
      ...(action.url !== undefined ? { url: requireString(action.url, 'url') } : {}),
    };
    const hasCondition = Object.keys(condition).length > 0;
    if (!hasCondition) {
      if (ms === undefined) throw new HostError('BROWSER_FAILED', 'wait needs text, gone, url or ms');
      await sleep(Math.min(ms, budget), signal);
      return;
    }
    // 给了条件时 `ms` 是最多等多久。
    const limit = ms === undefined ? budget : Math.min(ms, budget);
    const deadline = Date.now() + limit;
    const needsText = condition.text !== undefined || condition.gone !== undefined;
    for (;;) {
      throwIfAborted(signal);
      let text: string | null = '';
      if (needsText) {
        try {
          text = String((await this.#evaluate<string>(wc, WAIT_TEXT_SCRIPT)) ?? '');
        } catch {
          text = null; // 页面正在换文档：这次不算。
        }
      }
      if (text !== null && waitSatisfied(condition, { text, url: wc.getURL() })) return;
      if (Date.now() >= deadline) {
        const what = condition.text !== undefined ? `the text ${JSON.stringify(condition.text.slice(0, 100))} to appear` : condition.gone !== undefined ? `the text ${JSON.stringify(condition.gone.slice(0, 100))} to go away` : `the address to contain ${JSON.stringify(String(condition.url).slice(0, 200))}`;
        throw new HostError('BROWSER_TIMEOUT', `Waited ${Math.round(limit / 100) / 10} s for ${what}`);
      }
      await sleep(Math.min(this.#options.pollMs, Math.max(0, deadline - Date.now())), signal);
    }
  }
}

/** 页面函数抛了错。 */
class PageScriptError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PageScriptError';
  }
}

function staleRef(ref: string, why: string): HostError {
  return new HostError('BROWSER_REF_STALE', `Ref ${ref} ${why}; take a new snapshot`);
}

function sensitiveField(ref: string | undefined): HostError {
  return new HostError('BROWSER_SENSITIVE_FIELD', `${ref ? `Ref ${ref}` : 'The focused element'} is a password, one-time code or card field; the user fills it in themselves`);
}

function fillMismatch(target: Target, actual: string, wanted: string): HostError {
  return new HostError('BROWSER_FAILED', `Set ${target.ref} but the field now holds ${JSON.stringify(clipValue(actual))} instead of ${JSON.stringify(clipValue(wanted))}`);
}

function clipValue(value: string): string {
  return value.length > 200 ? `${value.slice(0, 200)}…` : value;
}

function requireString(value: unknown, name: string, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && value.length === 0)) throw new HostError('BROWSER_FAILED', `The action needs ${name}`);
  return value;
}

function finiteNumber(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new HostError('BROWSER_FAILED', `${name} must be a number`);
  return value;
}

function originOf(url: string): string | null {
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
}
