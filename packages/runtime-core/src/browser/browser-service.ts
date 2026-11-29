// i18n-ignore-file: 给模型的错误与下一步（英文），给宿主的拒绝
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  BROWSER_ERROR_RETRYABLE,
  BROWSER_LIMITS,
  BROWSER_OP_TIMEOUT_MS,
  RpcError,
  checkWebUrl,
  newId,
  type BrowserAction,
  type BrowserBarrier,
  type BrowserDialogRecord,
  type BrowserElementFacts,
  type BrowserErrorCode,
  type BrowserEvent,
  type BrowserHostArgs,
  type BrowserHostCapabilities,
  type BrowserHostError,
  type BrowserHostEvent,
  type BrowserHostOp,
  type BrowserHostReport,
  type BrowserHostRequest,
  type BrowserHostResult,
  type BrowserHostSnapshot,
  type BrowserSnapshot,
  type BrowserTabState,
  type BrowserTabView,
  type Id,
  type Seq,
  type SequencedEvent,
  type WebBlockReason,
} from '@baocut/protocol';
import { BROWSER_HOST_RESULT_SCHEMAS } from '@baocut/protocol/schemas';
import { TopicLog, type Logger, type TopicSubscription } from '@baocut/harness';
import { ToolError } from '../agent-tools/tool-catalog.ts';
import { framesDirectory } from '../agent-tools/video-frames.ts';
import { actionNeedsFacts, isClipboardShortcut, gradeBrowserAction, type BrowserActionReason } from './action-risk.ts';
import { collectDownloads, resolveUploadPaths, type BrowserDownloadResult, type UploadFile } from './browser-files.ts';

/**
 * 内置浏览器的 Runtime 一侧（docs/design/browser/browser-design.md §3、§4、§6、§10）：
 *
 * - **宿主登记与派发**。桌面主进程经 `browserHost.attach` 登记、订阅 `browser-host` 收请求、`browserHost.respond` 回答。
 *   每种请求有自己的时限（`BROWSER_OP_TIMEOUT_MS`），到点以 `BROWSER_TIMEOUT` 失败并告诉宿主不用做了；宿主断线时没回答的请求以
 *   `BROWSER_NO_HOST` 失败，它的标签记为不可用，重新登记时以报告为准。
 * - **归属**。智能体只看得到自己这条会话开的标签与用户交给这条会话的标签；别的一律 `BROWSER_TAB_NOT_FOUND`。临时标签
 *   （`browser_read` 给地址时）不进标签条，谁都按编号够不着它。
 * - **读的结果**。分页（`offset`、`maxChars`、`nextOffset`）、一次调用 200 KB 的总量、快照的字符上限、来源标注与截图落盘都在这里；
 *   宿主只交原始材料。
 * - **上限与空闲关闭**（§10）：每条会话 5 个智能体标签，同时 4 个临时标签（多的排队），智能体开的、没被看过也没被碰过的标签在
 *   回合结束 10 分钟后关掉。
 * - **无窗口宿主**（§3）：给地址读时没有桌面宿主连着，就用 Runtime 自己拉起的无窗口宿主（`useWindowless`）读，结果带
 *   `anonymous: true`。它只做不带登录状态的临时标签读；开标签、按编号读、快照、截图、操作仍回 `BROWSER_NO_HOST`。桌面宿主刚断开
 *   （重连中）时先等一小会儿（`reconnectGraceMs`）再退回去用它。
 */

export interface BrowserServiceOptions {
  log: Logger;
  /** 设置 `browser.agentAccess`：关掉时智能体的调用一律 `BROWSER_DISABLED`。 */
  enabled: () => boolean;
  /** 应用自己的来源（开发时的渲染服务器）：智能体打不开。 */
  appOrigins?: readonly string[];
  /** 每种请求的时限，测试里改短。 */
  timeouts?: Partial<Record<BrowserHostOp, number>>;
  /** 桌面宿主断开后，给地址读先等它重连多久，再改用无窗口宿主（毫秒，默认 4 秒）。 */
  reconnectGraceMs?: number;
}

/**
 * Runtime 自己拉起的无窗口宿主（§3，`windowless-host.ts`）：桌面应用没开时给地址读用。
 */
export interface WindowlessHostSource {
  /** 现在能不能试着拉起：能时 null；不能时是给模型的说明与下一步（没有 Electron、刚崩过在等）。 */
  unavailable(): { message: string; next: string } | null;
  /** 拉起或复用；登记并订阅好之后交回它的宿主 ID。`release` 之前它不会因为空闲退出。拉不起来时抛 `BROWSER_NO_HOST`。 */
  acquire(): Promise<{ hostId: string; release: () => void }>;
}

/** 智能体看到的一个标签（`browser_tabs`）：`owner` 从这条会话看，`agent` 是它自己开的，`user` 是用户交给它的。 */
export interface AgentBrowserTab {
  tab: string;
  url: string;
  title: string;
  owner: 'agent' | 'user';
  loading: boolean;
  available: boolean;
  barrier?: BrowserBarrier;
}

export interface WebSource {
  kind: 'web';
  url: string;
}

/** `browser_read` 的一页。 */
export interface BrowserReadPage {
  url: string;
  title: string;
  text: string;
  /** 这一段从正文的第几个字符起。 */
  offset: number;
  /** 正文一共多少字符。 */
  totalChars: number;
  /** 还有没读的：下一次从这里接着读。 */
  nextOffset?: number;
  /** 等内容稳定超时，取的是当时有的。 */
  partial?: boolean;
  barrier?: BrowserBarrier;
  /** 一次调用的总量满了，这一页被截短（`nextOffset` 接着读）。 */
  capped?: boolean;
  /** 给了 `urls` 时一页失败不连累别的页：这一页的错误。 */
  error?: { code: string; message: string; retryable: boolean };
  /** 给 `tab` 读时是哪个标签。 */
  tab?: string;
  /** `markdown`：`text` 是正文转成的 Markdown；没有是纯文本。 */
  format?: 'markdown';
  source: WebSource;
}

export interface BrowserReadArgs {
  url?: string;
  urls?: string[];
  tab?: string;
  offset?: number;
  maxChars?: number;
  /** 用一个不带用户登录状态的临时标签读（命令行与 MCP 服务读页面时）。只用于给地址读。 */
  anonymous?: boolean;
}

/** `browser_act` 的参数（工具已按 `kind` 校验过）。 */
export interface BrowserActArgs {
  tab: string;
  action: BrowserAction;
  onDialog?: 'accept';
  snapshot?: boolean;
  /** 会话工作目录：`upload` 的文件只能从这里来，引出的下载挪进这里的 `.baocut-out/browser/downloads/`。 */
  workDir?: string;
}

/**
 * 动手之前交给工具去问用户的东西（§8）：动作、目标元素的事实、分级与站点。工具据此写审批摘要、按风险问；问不过就抛错，
 * 动作不做。
 */
export interface BrowserActPlan {
  tab: string;
  /** 标签此刻的地址（`navigate` 时是要去的地址）与站点（标签此刻的主机名）。 */
  url: string;
  site: string;
  action: BrowserAction;
  facts: BrowserElementFacts | null;
  risk: 'command' | 'high';
  reason: BrowserActionReason;
  onDialog?: 'accept';
  /** `upload` 时核对过的文件（与 `action.paths` 同序），审批卡片按它列出相对工作目录的路径与大小。 */
  uploads?: UploadFile[];
}

/** `browser_act` 的结果（§5）。`ok` 为 false 是页面挡住了（`barrier`，`login` 除外：动作做了，页面要登录）。 */
export interface BrowserActResult {
  ok: boolean;
  tab: string;
  url: string;
  title: string;
  target?: { role: string; name: string };
  dialogs?: BrowserDialogRecord[];
  /** 页面想另开窗口或标签的地址：没有打开，要看用 `navigate` 或 `browser_open`。 */
  popups?: string[];
  /** 动作引出的下载：挪进了工作目录的给 `file`，没成的给 `error`。 */
  downloads?: BrowserDownloadResult[];
  snapshot?: Record<string, unknown>;
  snapshotError?: { code: string; message: string; retryable: boolean };
  barrier?: BrowserBarrier;
  source: WebSource;
}

interface TabRecord {
  state: BrowserTabState;
  /** 托管它的宿主（连接 ID）；宿主断线时为 null（不可用）。 */
  hostId: string | null;
  ephemeral: boolean;
  sharedWith: Set<Id>;
  busy: number;
  idle: ReturnType<typeof setTimeout> | null;
  /** 用户接管了（§9「提示条与接管」）：智能体的调用不问宿主，带 `barrier: 'user-control'` 回去。 */
  userControl: boolean;
}

/** 标签在用户手里：`#onTab` 抛出、接管时没回答的请求以它结束，各个工具方法把它换成带 `barrier: 'user-control'` 的结果。 */
class UserControl extends Error {
  constructor() {
    super('The user took over this tab');
  }
}

interface HostRecord {
  id: string;
  capabilities: BrowserHostCapabilities;
  /** 无窗口宿主：只收不带登录状态的临时标签读（`capabilities.windowless`）。 */
  windowless: boolean;
  topic: TopicLog<BrowserHostSnapshot, BrowserHostEvent>;
  subscribers: number;
  attachedAt: number;
}

interface Pending {
  request: BrowserHostRequest;
  hostId: string;
  /** 为哪条会话发的：回合停下或会话删除时取消它的请求。 */
  conversationId: Id;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: unknown) => void;
  reject: (error: unknown) => void;
}

const NEXT_NO_HOST = 'Ask the user to open the BaoCut desktop app on this computer; the built-in browser lives there. Then try again.';
/** 无窗口宿主只读不带登录状态的临时标签：别的请求一律不发给它。 */
const WINDOWLESS_OPS: ReadonlySet<BrowserHostOp> = new Set(['open', 'read', 'close']);
const DEFAULT_RECONNECT_GRACE_MS = 4_000;
const NEXT_NOT_FOUND = 'Call browser_tabs to see the tabs this conversation can use, or open one with browser_open.';
/** 宿主回的错误码带上的下一步。 */
const NEXT_FOR: Partial<Record<BrowserErrorCode, string>> = {
  BROWSER_NO_HOST: NEXT_NO_HOST,
  BROWSER_REF_STALE: 'The page changed since your snapshot. Call browser_snapshot again and use the new refs.',
  BROWSER_NOT_ACTIONABLE: 'The element is covered, hidden, disabled or still moving. Take a new snapshot (it may have changed) or wait, then try again.',
};
const NEXT_SENSITIVE =
  'Never type passwords, one-time codes or card numbers. Ask the user to type it in that tab themselves (they can open it from the browser step), then continue.';
const OUT_DIR = path.join('.baocut-out', 'browser');
const BLOCK_TEXT: Record<WebBlockReason, string> = {
  invalid: 'is not a valid web address',
  scheme: 'is not an http or https address',
  loopback: 'points at this computer (localhost or a loopback address), which the built-in browser never opens for the agent',
  'app-origin': "is BaoCut's own page",
};

/** 无窗口宿主收得下的请求：`open` 只限不带登录状态的临时标签，另外只有 `read` 与 `close`。 */
function windowlessAllows(op: BrowserHostOp, args: unknown): boolean {
  if (!WINDOWLESS_OPS.has(op)) return false;
  if (op !== 'open') return true;
  const open = args as BrowserHostArgs<'open'>;
  return open.ephemeral === true && open.anonymous === true && open.show === false;
}

/** §11 的错误：工具错误带 `retryable`，`next` 写下一步。 */
export function browserError(code: BrowserErrorCode, message: string, extra: Record<string, unknown> = {}): ToolError {
  return new ToolError(code, message, { retryable: BROWSER_ERROR_RETRYABLE[code], ...extra });
}

function errorBody(error: unknown): { code: string; message: string; retryable: boolean } {
  if (error instanceof ToolError) {
    const retryable = typeof error.extra.retryable === 'boolean' ? error.extra.retryable : false;
    return { code: error.code, message: error.message, retryable };
  }
  return { code: 'INTERNAL', message: error instanceof Error ? error.message : String(error), retryable: false };
}

/** 从 `offset` 起取至多 `chars` 个字符、至多 `bytes` 个 UTF-8 字节，不切开代理对。返回取到的结束位置。 */
export function sliceText(text: string, offset: number, chars: number, bytes: number): number {
  let end = Math.min(text.length, offset + chars);
  if (end < text.length && end > offset && isHighSurrogate(text.charCodeAt(end - 1))) end--;
  if (Buffer.byteLength(text.slice(offset, end), 'utf8') <= bytes) return end;
  let used = 0;
  let i = offset;
  while (i < end) {
    const code = text.codePointAt(i)!;
    const width = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
    if (used + width > bytes) break;
    used += width;
    i += code >= 0x10000 ? 2 : 1;
  }
  return i;
}

/** 地址的主机名（审批摘要里的站点）；不是地址时原样。 */
export function siteOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** 可访问名里的换行、连串空白与首尾空白收成一行。 */
function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clip(text: string, chars: number): string {
  const all = [...text];
  return all.length > chars ? `${all.slice(0, chars - 1).join('')}…` : text;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** 同一时刻的临时标签不超过上限：多的排队。 */
class Slots {
  readonly #limit: number;
  #used = 0;
  readonly #waiting: Array<() => void> = [];

  constructor(limit: number) {
    this.#limit = limit;
  }

  get used(): number {
    return this.#used;
  }

  async take(): Promise<() => void> {
    if (this.#used >= this.#limit) await new Promise<void>((resolve) => this.#waiting.push(resolve));
    else this.#used++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.#waiting.shift();
      if (next) next();
      else this.#used--;
    };
  }
}

export class BrowserService {
  readonly #log: Logger;
  readonly #enabled: () => boolean;
  readonly #appOrigins: readonly string[];
  readonly #timeouts: Record<BrowserHostOp, number>;
  readonly #hosts = new Map<string, HostRecord>();
  readonly #tabs = new Map<string, TabRecord>();
  readonly #pending = new Map<Id, Pending>();
  /** 正在开、还没登记进 `#tabs` 的智能体标签：按会话数，上限一起算。 */
  readonly #opening = new Map<Id, number>();
  /** 每条会话在跑的任务：一个都不剩才开始算空闲、取消没回答的请求。 */
  readonly #running = new Map<Id, Set<Id>>();
  readonly #ephemeral = new Slots(BROWSER_LIMITS.ephemeralTabs);
  readonly #shots = new Map<string, number>();
  readonly topic: TopicLog<BrowserSnapshot, BrowserEvent>;
  #attachSeq = 0;
  #closed = false;
  readonly #reconnectGraceMs: number;
  #windowless: WindowlessHostSource | null = null;
  /** 最近一个桌面宿主断开的时刻：之后 `reconnectGraceMs` 之内给地址读先等它回来。 */
  #desktopGoneAt = -Infinity;
  /** 等桌面宿主订阅上的给地址读。 */
  readonly #desktopWaiters = new Set<() => void>();

  constructor(options: BrowserServiceOptions) {
    this.#log = options.log;
    this.#enabled = options.enabled;
    this.#appOrigins = options.appOrigins ?? [];
    this.#timeouts = { ...BROWSER_OP_TIMEOUT_MS, ...options.timeouts };
    this.#reconnectGraceMs = options.reconnectGraceMs ?? DEFAULT_RECONNECT_GRACE_MS;
    this.topic = new TopicLog<BrowserSnapshot, BrowserEvent>(() => this.snapshot(), '0');
  }

  /** 接上无窗口宿主（Runtime 启动时；嵌入式与测试里没有）。 */
  useWindowless(source: WindowlessHostSource | null): void {
    this.#windowless = source;
  }

  // ---- 宿主通道 ----

  /** `browserHost.attach`：登记（或重新报告）一个宿主。现存的标签以这份报告为准，交给会话的记录按标签 ID 留着。 */
  attach(hostId: string, params: { capabilities: BrowserHostCapabilities; tabs: BrowserTabState[] }): { hostId: string } {
    let host = this.#hosts.get(hostId);
    const windowless = params.capabilities.windowless === true;
    if (host) {
      // 一个宿主不能换身份：无窗口宿主重新登记也还是无窗口宿主。
      if (host.windowless !== windowless) throw new RpcError('conflict', 'A browser host cannot change whether it is windowless');
      host.capabilities = params.capabilities;
    } else {
      host = {
        id: hostId,
        capabilities: params.capabilities,
        windowless,
        topic: new TopicLog<BrowserHostSnapshot, BrowserHostEvent>(() => this.#hostSnapshot(hostId), '0', 256),
        subscribers: 0,
        attachedAt: ++this.#attachSeq,
      };
      this.#hosts.set(hostId, host);
      if (!windowless) this.topic.publish({ type: 'hosts', hosts: this.#desktopHostCount() });
      this.#log.info('Browser host attached', { hostId, tabs: params.tabs.length, ...(windowless ? { windowless: true } : {}) });
    }
    // 无窗口宿主不托管任何留着的标签：它报来的一律不收。
    if (windowless) return { hostId };
    const reported = new Set(params.tabs.map((tab) => tab.tab));
    // 这个宿主以前报告过、这次没报告的，与没人托管的（宿主断线时留下的），都没了。
    for (const [tabId, record] of this.#tabs) {
      if (reported.has(tabId)) continue;
      if (record.hostId === hostId || record.hostId === null) this.#removeTab(tabId);
    }
    for (const state of params.tabs) this.#upsertTab(hostId, state, false);
    return { hostId };
  }

  /** `browser-host` 主题：只给已登记的那条连接，快照是还没回答的请求。 */
  subscribeHost(
    hostId: string,
    afterSeq: Seq | undefined,
    listener: (event: SequencedEvent<BrowserHostEvent>) => void,
  ): TopicSubscription<BrowserHostSnapshot, BrowserHostEvent> {
    const host = this.#hosts.get(hostId);
    if (!host) throw new RpcError('forbidden', 'Call browserHost.attach on this connection before subscribing to browser-host');
    const subscription = host.topic.subscribe(afterSeq, listener);
    host.subscribers++;
    if (!host.windowless) for (const wake of [...this.#desktopWaiters]) wake();
    let done = false;
    return {
      result: subscription.result,
      unsubscribe: () => {
        if (done) return;
        done = true;
        host.subscribers--;
        subscription.unsubscribe();
      },
    };
  }

  /** `browserHost.respond`：回答一条请求。不是这个宿主的、已经超时或取消的回 `accepted: false`。 */
  respond(hostId: string, params: { id: Id; result?: unknown; error?: BrowserHostError }): { accepted: boolean } {
    if (!this.#hosts.has(hostId)) throw new RpcError('forbidden', 'This connection is not a browser host');
    const pending = this.#pending.get(params.id);
    if (!pending || pending.hostId !== hostId) return { accepted: false };
    this.#settle(params.id);
    if (params.error) {
      const { code, message } = params.error;
      const next = code === 'BROWSER_SENSITIVE_FIELD' ? NEXT_SENSITIVE : NEXT_FOR[code];
      pending.reject(browserError(code, message, next ? { next } : {}));
      return { accepted: true };
    }
    const parsed = BROWSER_HOST_RESULT_SCHEMAS[pending.request.op].safeParse(params.result);
    if (!parsed.success) {
      this.#log.warn('Browser host sent a malformed result', { op: pending.request.op, error: parsed.error.message });
      pending.reject(new ToolError('INTERNAL', `The browser host sent a malformed ${pending.request.op} result`, { retryable: false }));
      throw new RpcError('invalid-request', `Malformed ${pending.request.op} result: ${parsed.error.message}`);
    }
    pending.resolve(parsed.data);
    return { accepted: true };
  }

  /** `browserHost.report`：标签变了。 */
  report(hostId: string, events: BrowserHostReport[]): { ok: true } {
    const host = this.#hosts.get(hostId);
    if (!host) throw new RpcError('forbidden', 'This connection is not a browser host');
    // 无窗口宿主的临时标签由 `#readEphemeral` 自己记；它报来的变化不进标签表。
    if (host.windowless) return { ok: true };
    for (const event of events) {
      if (event.type === 'tab') this.#upsertTab(hostId, event.tab, false);
      else if (this.#tabs.get(event.tab)?.hostId === hostId) this.#removeTab(event.tab);
    }
    return { ok: true };
  }

  /** 宿主的连接断了：没回答的请求以 `BROWSER_NO_HOST` 失败，它的标签记为不可用（临时标签直接去掉）。 */
  hostGone(hostId: string): void {
    const host = this.#hosts.get(hostId);
    if (!host) return;
    this.#hosts.delete(hostId);
    if (!host.windowless) this.#desktopGoneAt = Date.now();
    this.#log.info('Browser host detached', { hostId });
    for (const [id, pending] of [...this.#pending]) {
      if (pending.hostId !== hostId) continue;
      this.#settle(id);
      pending.reject(browserError('BROWSER_NO_HOST', 'The browser host disconnected before answering', { next: NEXT_NO_HOST }));
    }
    for (const [tabId, record] of [...this.#tabs]) {
      if (record.hostId !== hostId) continue;
      if (record.ephemeral) {
        this.#removeTab(tabId);
        continue;
      }
      record.hostId = null;
      this.#clearIdle(record);
      this.#publishTab(record);
    }
    if (!host.windowless) this.topic.publish({ type: 'hosts', hosts: this.#desktopHostCount() });
  }

  // ---- 界面 ----

  snapshot(): BrowserSnapshot {
    return { hosts: this.#desktopHostCount(), tabs: [...this.#tabs.values()].filter((r) => !r.ephemeral).map((r) => this.#view(r)) };
  }

  /** `browser.share`：把用户开的标签交给一条会话。智能体开的标签本来就归它的会话，不能转交。 */
  share(tabId: string, conversationId: Id): { tab: BrowserTabView } {
    const record = this.#userTab(tabId);
    if (!record.sharedWith.has(conversationId)) {
      record.sharedWith.add(conversationId);
      this.#publishTab(record);
    }
    return { tab: this.#view(record) };
  }

  /** `browser.revoke`：收回。之后这条会话的调用回 `BROWSER_TAB_NOT_FOUND`；再没有会话够得着它时接管随之清掉。 */
  revoke(tabId: string, conversationId: Id): { tab: BrowserTabView } {
    const record = this.#userTab(tabId);
    if (record.sharedWith.delete(conversationId)) {
      this.#dropUnreachableControl(record);
      this.#publishTab(record);
    }
    return { tab: this.#view(record) };
  }

  /**
   * `browser.takeover`：用户按了「停止」（§9）。只对智能体够得着的标签（智能体开的、交给了会话的），别的 `not-found`。
   * 这个标签上没回答的智能体请求以 `user-control` 结束（结果照常回，带 `barrier`），宿主收到 `cancel`；关标签的请求照常等。
   */
  takeover(tabId: string): { tab: BrowserTabView } {
    const record = this.#reachableTab(tabId);
    if (!record.userControl) {
      record.userControl = true;
      for (const [id, pending] of [...this.#pending]) {
        if (pending.request.op === 'close' || pending.request.op === 'open') continue;
        if ((pending.request.args as { tab?: string }).tab !== tabId) continue;
        this.#settle(id);
        this.#hosts.get(pending.hostId)?.topic.publish({ type: 'cancel', id });
        pending.reject(new UserControl());
      }
      this.#publishTab(record);
    }
    return { tab: this.#view(record) };
  }

  /** `browser.handback`：交还给智能体。 */
  handback(tabId: string): { tab: BrowserTabView } {
    const record = this.#reachableTab(tabId);
    if (record.userControl) {
      record.userControl = false;
      this.#publishTab(record);
    }
    return { tab: this.#view(record) };
  }

  /**
   * 任务中心的任务变了。按任务记：一条会话可以同时有几个任务在跑。
   * - 有任务在跑（`running`）：停下这条会话的标签的空闲计时。
   * - 任务停下（`stopping`）或结束，而这条会话再没有在跑的任务：没回答的请求以 `CANCELLED` 失败、给宿主发 `cancel`
   *   （关标签的请求除外，临时标签照样关掉），它开的、没被看过也没被碰过的标签开始算空闲。
   * 别的任务还在跑时不取消：请求不知道是哪个任务发的。
   */
  taskChanged(task: { taskId: Id; conversationId: Id; status: string }): void {
    if (task.status === 'running') {
      let set = this.#running.get(task.conversationId);
      if (!set) this.#running.set(task.conversationId, (set = new Set()));
      set.add(task.taskId);
      for (const record of this.#tabs.values()) if (this.#ownedBy(record, task.conversationId)) this.#clearIdle(record);
      return;
    }
    const set = this.#running.get(task.conversationId);
    set?.delete(task.taskId);
    if (set && set.size > 0) return;
    this.#running.delete(task.conversationId);
    this.#turnEnded(task.conversationId);
  }

  /** 任务记录删掉了：当它结束处理。 */
  taskRemoved(taskId: Id): void {
    for (const [conversationId, set] of [...this.#running]) {
      if (!set.delete(taskId) || set.size > 0) continue;
      this.#running.delete(conversationId);
      this.#turnEnded(conversationId);
    }
  }

  /** 会话删掉了：关掉它的智能体开的标签，把它从交出去的标签上去掉，取消它没回答的请求。 */
  conversationRemoved(conversationId: Id): void {
    this.#running.delete(conversationId);
    this.#cancelRequests(conversationId, 'The conversation was deleted', true);
    for (const record of [...this.#tabs.values()]) {
      if (this.#ownedBy(record, conversationId)) {
        const tabId = record.state.tab;
        const host = record.hostId !== null ? this.#hosts.get(record.hostId) : undefined;
        this.#removeTab(tabId);
        if (host && host.subscribers > 0) {
          void this.#dispatch(host, conversationId, 'close', { tab: tabId }).catch((error: unknown) =>
            this.#log.warn('Closing a deleted conversation\'s browser tab failed', { tab: tabId, error: errorBody(error).message }),
          );
        }
      } else if (record.sharedWith.delete(conversationId)) {
        this.#dropUnreachableControl(record);
        this.#publishTab(record);
      }
    }
  }

  close(): void {
    this.#closed = true;
    for (const [id, pending] of [...this.#pending]) {
      this.#settle(id);
      pending.reject(browserError('BROWSER_NO_HOST', 'BaoCut is shutting down'));
    }
    for (const record of this.#tabs.values()) this.#clearIdle(record);
    for (const wake of [...this.#desktopWaiters]) wake();
  }

  // ---- 智能体（`browser_*` 工具） ----

  /** 地址过 `checkWebUrl`（与网页标签同一份）：只 http/https，不开回环地址与应用自己的页面，去掉账号密码。在问宿主之前。 */
  checkUrl(raw: string): string {
    this.#ensureEnabled();
    const checked = checkWebUrl(raw, { appOrigins: this.#appOrigins });
    if (checked.ok) return checked.url;
    throw browserError('BROWSER_URL_BLOCKED', `The address ${raw.length > 200 ? `${raw.slice(0, 200)}…` : raw} ${BLOCK_TEXT[checked.reason]}`, {
      details: { reason: checked.reason },
    });
  }

  /**
   * 给地址读、开标签之前（工具在问用户之前）：总开关开着、有宿主连着，开标签时还没到上限。做不了的调用不生成审批。
   * 给地址读时没有桌面宿主也行：桌面宿主正在重连，或无窗口宿主拉得起来。
   */
  preflight(conversationId: Id, op: 'read' | 'open'): void {
    this.#ensureEnabled();
    if (op === 'open') {
      this.#pickHost();
      this.#checkTabLimit(conversationId);
      return;
    }
    if (this.#desktopHost() || !this.#windowless) {
      this.#pickHost();
      return;
    }
    const blocked = this.#windowless.unavailable();
    if (blocked && !this.#desktopReconnecting()) throw browserError('BROWSER_NO_HOST', blocked.message, { next: blocked.next });
  }

  /** 这条会话能用的标签。 */
  tabs(conversationId: Id): { tabs: AgentBrowserTab[]; hostAvailable: boolean } {
    this.#ensureEnabled();
    const tabs = [...this.#tabs.values()].filter((r) => this.#visible(r, conversationId)).map((r) => this.#agentTab(r, conversationId));
    return { tabs, hostAvailable: this.#desktopHostCount() > 0 };
  }

  /** 判定一个已打开的标签能不能被这条会话用（工具在问用户之前先查）。 */
  requireTab(conversationId: Id, tabId: string): AgentBrowserTab {
    this.#ensureEnabled();
    return this.#agentTab(this.#visibleTab(conversationId, tabId), conversationId);
  }

  /**
   * `browser_read`：给 `tab` 时读已打开的标签，给地址时每个地址用一个临时标签：打开、读、关掉（出错也关）。给地址读而没有桌面宿主时
   * 用无窗口宿主，结果带 `anonymous: true`（读的是不带用户登录状态的临时标签）。
   */
  async read(conversationId: Id, args: BrowserReadArgs): Promise<{ pages: BrowserReadPage[]; anonymous?: true }> {
    this.#ensureEnabled();
    const offset = args.offset ?? 0;
    const chars = Math.min(args.maxChars ?? BROWSER_LIMITS.readChars, BROWSER_LIMITS.readCharsMax);
    const budget = { bytes: BROWSER_LIMITS.callBytes };
    if (args.tab !== undefined) {
      const record = this.#visibleTab(conversationId, args.tab);
      try {
        const raw = await this.#onTab(record, conversationId, 'read', { tab: record.state.tab });
        return { pages: [{ tab: record.state.tab, ...this.#page(raw, offset, chars, budget) }] };
      } catch (error) {
        if (!(error instanceof UserControl)) throw error;
        const { url, title } = record.state;
        return { pages: [{ tab: record.state.tab, url, title, text: '', offset, totalChars: 0, barrier: 'user-control', source: { kind: 'web', url } }] };
      }
    }
    const urls = args.urls ?? (args.url !== undefined ? [args.url] : []);
    if (urls.length === 0) throw new ToolError('INVALID_ARGUMENT', 'Give url, urls or tab');
    // 先全部查过地址：一个不行整次拒绝，不先读别的。
    const checked = urls.map((url) => this.checkUrl(url));
    const route = await this.#readHost();
    let raws: Array<{ ok: true; raw: BrowserHostResult<'read'>; url: string } | { ok: false; error: unknown; url: string }>;
    try {
      const anonymous = route.windowless || args.anonymous === true;
      raws = await Promise.all(
        checked.map((url) =>
          this.#readEphemeral(route.host, conversationId, url, anonymous).then(
            (raw) => ({ ok: true as const, raw, url }),
            (error: unknown) => ({ ok: false as const, error, url }),
          ),
        ),
      );
    } finally {
      route.release();
    }
    if (raws.length === 1 && !raws[0]!.ok) throw raws[0]!.error;
    const pages = raws.map((entry): BrowserReadPage => {
      if (entry.ok) return this.#page(entry.raw, offset, chars, budget);
      return { url: entry.url, title: '', text: '', offset, totalChars: 0, error: errorBody(entry.error), source: { kind: 'web', url: entry.url } };
    });
    return route.windowless ? { pages, anonymous: true } : { pages };
  }

  /** `browser_open`：开一个归这条会话的标签，留着。 */
  async open(conversationId: Id, args: { url: string; show?: boolean; snapshot?: boolean }): Promise<Record<string, unknown>> {
    this.#ensureEnabled();
    const url = this.checkUrl(args.url);
    const host = this.#pickHost();
    this.#checkTabLimit(conversationId);
    this.#opening.set(conversationId, (this.#opening.get(conversationId) ?? 0) + 1);
    let opened: BrowserHostResult<'open'>;
    try {
      opened = await this.#dispatch(host, conversationId, 'open', { url, owner: { agent: conversationId }, ephemeral: false, show: args.show === true });
    } finally {
      const left = (this.#opening.get(conversationId) ?? 1) - 1;
      if (left > 0) this.#opening.set(conversationId, left);
      else this.#opening.delete(conversationId);
    }
    const record = this.#upsertTab(host.id, { ...opened.tab, owner: { agent: conversationId } }, false);
    if (!this.#running.has(conversationId)) this.#armIdle(record);
    const barrier = opened.barrier ?? record.state.barrier;
    const result: Record<string, unknown> = {
      tab: record.state.tab,
      url: record.state.url,
      title: record.state.title,
      ...(barrier ? { barrier } : {}),
      source: { kind: 'web', url: record.state.url },
    };
    // 要登录时照样取快照（同 browser_read）；崩了的页面不取。
    if (args.snapshot && barrier !== 'crashed') {
      // 标签已经开好了：快照失败不让整次失败，智能体可以再调 browser_snapshot。
      try {
        result.snapshot = await this.snapshotOf(conversationId, { tab: record.state.tab, mode: 'interactive' });
      } catch (error) {
        result.snapshotError = errorBody(error);
      }
    }
    return result;
  }

  /** `browser_snapshot`：元素快照，按模式的字符上限截短。 */
  async snapshotOf(conversationId: Id, args: { tab: string; mode?: 'interactive' | 'full'; frame?: string }): Promise<Record<string, unknown>> {
    this.#ensureEnabled();
    const record = this.#visibleTab(conversationId, args.tab);
    const mode = args.mode ?? 'interactive';
    let raw: BrowserHostResult<'snapshot'>;
    try {
      raw = await this.#onTab(record, conversationId, 'snapshot', { tab: record.state.tab, mode, ...(args.frame ? { frame: args.frame } : {}) });
    } catch (error) {
      if (!(error instanceof UserControl)) throw error;
      return { ...this.#controlled(record), mode, text: '', truncated: false };
    }
    const limit = BROWSER_LIMITS.snapshotChars[mode];
    const end = sliceText(raw.text, 0, limit, BROWSER_LIMITS.callBytes);
    const cut = end < raw.text.length;
    // 截在行尾：半行的元素不留编号。
    const kept = cut ? raw.text.slice(0, Math.max(0, raw.text.lastIndexOf('\n', end))) : raw.text;
    const text = cut ? `${kept}\n- [truncated: the snapshot is longer than ${limit} characters; elements past this line have no ref]` : kept;
    return {
      tab: record.state.tab,
      url: raw.url,
      title: raw.title,
      mode,
      text,
      truncated: cut || raw.truncated,
      ...(raw.barrier ? { barrier: raw.barrier } : {}),
      source: { kind: 'web', url: raw.url },
    };
  }

  /** `browser_screenshot`：宿主交回 JPEG 字节，写成 `<root>/.baocut-out/browser/<tab>/shot-<n>.jpg`。 */
  async screenshot(conversationId: Id, args: { tab: string; ref?: string }, root: string): Promise<Record<string, unknown>> {
    this.#ensureEnabled();
    const record = this.#visibleTab(conversationId, args.tab);
    let raw: BrowserHostResult<'screenshot'>;
    try {
      raw = await this.#onTab(record, conversationId, 'screenshot', { tab: record.state.tab, ...(args.ref ? { ref: args.ref } : {}) });
    } catch (error) {
      if (!(error instanceof UserControl)) throw error;
      return this.#controlled(record);
    }
    const data = Buffer.from(raw.data, 'base64');
    if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) {
      throw new ToolError('INTERNAL', 'The browser host did not send a JPEG image', { retryable: false });
    }
    const dir = await framesDirectory(root, record.state.tab, null, OUT_DIR);
    const n = await this.#nextShot(dir, record.state.tab);
    const file = path.join(dir, `shot-${n}.jpg`);
    const tmp = `${file}.${randomUUID()}.tmp`;
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file).catch(async (error: unknown) => {
      await fs.rm(tmp, { force: true });
      throw error;
    });
    return { tab: record.state.tab, file, width: raw.width, height: raw.height, source: { kind: 'web', url: record.state.url } };
  }

  /**
   * `browser_act`（§7、§8）：问宿主之前先查总开关、标签、宿主、`navigate` 的地址与接管；带 `ref` 的动作与 `press` 先向宿主要
   * 目标元素的事实（`facts`），敏感输入框里输入回 `BROWSER_SENSITIVE_FIELD`（不生成审批）；然后分级，交给 `confirm` 问用户
   * （问不过就抛错，动作不做），再让宿主做（`act`）。`snapshot` 为真时做完取一份交互快照，快照失败不让动作失败。
   * 用户接管着时（之前或中途）不问宿主，结果带 `barrier: 'user-control'`。
   */
  async act(conversationId: Id, args: BrowserActArgs, confirm: (plan: BrowserActPlan) => Promise<void>): Promise<BrowserActResult> {
    this.#ensureEnabled();
    const record = this.#visibleTab(conversationId, args.tab);
    if (args.action.kind === 'press' && isClipboardShortcut(args.action.key)) {
      throw new ToolError('INVALID_ARGUMENT', `Clipboard shortcuts (${args.action.key}) are not available in the built-in browser; use type or fill to enter text`);
    }
    let action: BrowserAction = args.action.kind === 'navigate' ? { kind: 'navigate', url: this.checkUrl(args.action.url) } : args.action;
    let uploads: UploadFile[] | undefined;
    // 上传的文件在问宿主、问用户之前核对：查不过不生成审批。宿主拿到解开符号链接之后的绝对路径。
    if (action.kind === 'upload') {
      if (!args.workDir) throw new ToolError('FORBIDDEN', 'This conversation has no working directory to upload files from', { retryable: false });
      uploads = await resolveUploadPaths(action.paths, args.workDir);
      action = { kind: 'upload', ref: action.ref, paths: uploads.map((f) => f.real) };
    }
    if (record.userControl) return this.#actControlled(record);
    const host = this.#hostOf(record);
    if (!host.capabilities.ops.includes('act') || !host.capabilities.ops.includes('facts')) {
      throw browserError('BROWSER_FAILED', 'The desktop app on this computer cannot act on pages yet', { next: 'Tell the user to update BaoCut.' });
    }
    let facts: BrowserElementFacts | null = null;
    try {
      if (actionNeedsFacts(action)) {
        const ref = 'ref' in action ? action.ref : undefined;
        facts = (await this.#onTab(record, conversationId, 'facts', { tab: record.state.tab, ...(ref ? { ref } : {}) })).facts;
      }
    } catch (error) {
      if (error instanceof UserControl) return this.#actControlled(record);
      throw error;
    }
    if (action.kind === 'upload' && (facts?.tag !== 'input' || facts.type !== 'file')) {
      throw new ToolError('INVALID_ARGUMENT', `${action.ref} is not a file input; upload only sets files on <input type="file">`, {
        next: 'Take a fresh snapshot and pick the file input (it may be hidden behind a styled button; look for a file or upload control).',
      });
    }
    const grade = gradeBrowserAction(action, facts, args.onDialog);
    if ('refused' in grade) {
      const name = oneLine(facts?.name ?? '');
      throw browserError('BROWSER_SENSITIVE_FIELD', `${name ? `"${clip(name, 80)}"` : 'This field'} is a password, one-time code or card field; the agent never types into it`, {
        next: NEXT_SENSITIVE,
      });
    }
    const url = action.kind === 'navigate' ? action.url : record.state.url;
    await confirm({
      tab: record.state.tab,
      url,
      site: siteOf(record.state.url || url),
      action,
      facts,
      risk: grade.risk,
      reason: grade.reason,
      ...(args.onDialog ? { onDialog: args.onDialog } : {}),
      ...(uploads ? { uploads } : {}),
    });
    const target = facts ? { role: facts.role, name: oneLine(facts.name) } : undefined;
    let done: BrowserHostResult<'act'>;
    try {
      done = await this.#onTab(record, conversationId, 'act', { tab: record.state.tab, action, ...(args.onDialog ? { onDialog: args.onDialog } : {}) });
    } catch (error) {
      if (error instanceof UserControl) return { ...this.#actControlled(record), ...(target ? { target } : {}) };
      throw error;
    }
    const downloads = done.downloads?.length ? await collectDownloads(done.downloads, args.workDir) : [];
    const result: BrowserActResult = {
      ok: !done.barrier || done.barrier === 'login',
      tab: record.state.tab,
      url: done.url,
      title: done.title,
      ...(target ? { target } : {}),
      ...(done.dialogs?.length ? { dialogs: done.dialogs } : {}),
      ...(done.popups?.length ? { popups: done.popups } : {}),
      ...(downloads.length ? { downloads } : {}),
      ...(done.barrier ? { barrier: done.barrier } : {}),
      source: { kind: 'web', url: done.url },
    };
    // 崩了的页面与人机验证不取快照（取不到，或验证消失之前什么也不该做）；要登录时照取（同 browser_read）。
    if (args.snapshot && done.barrier !== 'crashed' && done.barrier !== 'human-verification') {
      try {
        const snapshot = await this.snapshotOf(conversationId, { tab: record.state.tab, mode: 'interactive' });
        if (snapshot.barrier === 'user-control') {
          result.barrier = 'user-control';
          result.ok = false;
        } else result.snapshot = snapshot;
      } catch (error) {
        result.snapshotError = errorBody(error);
      }
    }
    return result;
  }

  /**
   * `browser_close`：只关这条会话自己开的标签；用户交来的用 `browser.revoke` 由用户收回。用户接管着的标签不关（不从用户手里
   * 拿走页面）：回 `ok: false` 带 `barrier: 'user-control'`。
   */
  async closeTab(conversationId: Id, tabId: string): Promise<Record<string, unknown>> {
    this.#ensureEnabled();
    const record = this.#visibleTab(conversationId, tabId);
    if (!this.#ownedBy(record, conversationId)) {
      throw new ToolError('FORBIDDEN', 'This tab belongs to the user; only tabs this conversation opened can be closed', { retryable: false });
    }
    if (record.userControl) return { ok: false, tab: tabId, barrier: 'user-control' };
    await this.#closeOnHost(record, conversationId);
    return { ok: true, tab: tabId };
  }

  // ---- 内部 ----

  #checkTabLimit(conversationId: Id): void {
    const owned = [...this.#tabs.values()].filter((r) => this.#ownedBy(r, conversationId)).length + (this.#opening.get(conversationId) ?? 0);
    if (owned >= BROWSER_LIMITS.agentTabsPerConversation) {
      throw browserError('BROWSER_TOO_MANY_TABS', `This conversation already has ${BROWSER_LIMITS.agentTabsPerConversation} browser tabs open`, {
        next: 'Close a tab you no longer need with browser_close, or reuse one: browser_tabs lists them.',
      });
    }
  }

  /** 回合结束（这条会话再没有在跑的任务）：取消没回答的请求，智能体的标签开始算空闲。 */
  #turnEnded(conversationId: Id): void {
    this.#cancelRequests(conversationId, 'The turn was stopped before the browser answered', false);
    for (const record of this.#tabs.values()) if (this.#ownedBy(record, conversationId)) this.#armIdle(record);
  }

  /** 取消这条会话没回答的请求：以 `CANCELLED`（不可重试）失败，给宿主发 `cancel`。`close` 是收尾，只在会话删除时一起取消。 */
  #cancelRequests(conversationId: Id, message: string, includeClose: boolean): void {
    for (const [id, pending] of [...this.#pending]) {
      if (pending.conversationId !== conversationId) continue;
      if (pending.request.op === 'close' && !includeClose) continue;
      this.#settle(id);
      this.#hosts.get(pending.hostId)?.topic.publish({ type: 'cancel', id });
      pending.reject(new ToolError('CANCELLED', message, { retryable: false }));
    }
  }

  /** 关一个标签：宿主已经没有它（`BROWSER_TAB_NOT_FOUND`）也算关掉了。 */
  async #closeOnHost(record: TabRecord, conversationId: Id): Promise<void> {
    try {
      await this.#onTab(record, conversationId, 'close', { tab: record.state.tab });
    } catch (error) {
      if (!(error instanceof ToolError && error.code === 'BROWSER_TAB_NOT_FOUND')) throw error;
    }
    this.#removeTab(record.state.tab);
  }

  #ensureEnabled(): void {
    if (this.#closed) throw browserError('BROWSER_NO_HOST', 'BaoCut is shutting down');
    if (!this.#enabled()) {
      throw browserError('BROWSER_DISABLED', 'The user turned off agent access to the built-in browser', {
        next: 'Tell the user; it is the setting browser.agentAccess. Do not try to work around it.',
      });
    }
  }

  /** 新开标签用哪个宿主：订阅着的、最近登记的桌面宿主。无窗口宿主从不托管留着的标签。 */
  #pickHost(): HostRecord {
    const host = this.#desktopHost();
    if (!host) throw browserError('BROWSER_NO_HOST', 'The built-in browser is not available: the BaoCut desktop app is not open', { next: NEXT_NO_HOST });
    return host;
  }

  #desktopHost(): HostRecord | undefined {
    return [...this.#hosts.values()].filter((h) => !h.windowless && h.subscribers > 0).sort((a, b) => b.attachedAt - a.attachedAt)[0];
  }

  #desktopHostCount(): number {
    return [...this.#hosts.values()].filter((h) => !h.windowless).length;
  }

  /** 桌面宿主像是在重连：刚断开不久，或登记了还没订阅。 */
  #desktopReconnecting(): boolean {
    if (Date.now() - this.#desktopGoneAt < this.#reconnectGraceMs) return true;
    return [...this.#hosts.values()].some((h) => !h.windowless && h.subscribers === 0);
  }

  /**
   * 给地址读用哪个宿主：有桌面宿主用它；桌面宿主在重连时先等至多 `reconnectGraceMs`；还没有就用无窗口宿主（拉起或复用，读完
   * `release`）。都不行时 `BROWSER_NO_HOST`。
   */
  async #readHost(): Promise<{ host: HostRecord; windowless: boolean; release: () => void }> {
    const none = () => undefined;
    let desktop = this.#desktopHost();
    if (desktop || !this.#windowless) return { host: this.#pickHost(), windowless: false, release: none };
    if (this.#desktopReconnecting()) {
      const left = Math.max(this.#reconnectGraceMs - (Date.now() - this.#desktopGoneAt), 0) || this.#reconnectGraceMs;
      await this.#waitForDesktop(left);
      this.#ensureEnabled();
      desktop = this.#desktopHost();
      if (desktop) return { host: desktop, windowless: false, release: none };
    }
    const source = this.#windowless;
    const blocked = source.unavailable();
    if (blocked) throw browserError('BROWSER_NO_HOST', blocked.message, { next: blocked.next });
    const lease = await source.acquire();
    const host = this.#hosts.get(lease.hostId);
    if (!host || !host.windowless || host.subscribers === 0) {
      lease.release();
      throw browserError('BROWSER_NO_HOST', 'The windowless browser started but did not connect', { next: NEXT_NO_HOST });
    }
    return { host, windowless: true, release: lease.release };
  }

  /** 等一个桌面宿主订阅上，至多 `ms` 毫秒。 */
  #waitForDesktop(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.#desktopWaiters.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      timer.unref?.();
      this.#desktopWaiters.add(wake);
    });
  }

  #visible(record: TabRecord, conversationId: Id): boolean {
    if (record.ephemeral) return false;
    return this.#ownedBy(record, conversationId) || (record.state.owner === 'user' && record.sharedWith.has(conversationId));
  }

  #ownedBy(record: TabRecord, conversationId: Id): boolean {
    const owner = record.state.owner;
    return !record.ephemeral && owner !== 'user' && owner.agent === conversationId;
  }

  #visibleTab(conversationId: Id, tabId: string): TabRecord {
    const record = this.#tabs.get(tabId);
    if (!record || !this.#visible(record, conversationId)) {
      throw browserError('BROWSER_TAB_NOT_FOUND', `No browser tab ${tabId} in this conversation`, { next: NEXT_NOT_FOUND });
    }
    return record;
  }

  #userTab(tabId: string): TabRecord {
    const record = this.#tabs.get(tabId);
    if (!record || record.ephemeral) throw new RpcError('not-found', `No browser tab ${tabId}`, { code: 'BROWSER_TAB_NOT_FOUND' });
    if (record.state.owner !== 'user') {
      throw new RpcError('conflict', 'Only tabs the user opened can be shared; an agent tab already belongs to its conversation', { code: 'BROWSER_TAB_NOT_FOUND' });
    }
    return record;
  }

  #agentTab(record: TabRecord, conversationId: Id): AgentBrowserTab {
    const { tab, url, title, loading } = record.state;
    const barrier = record.userControl ? 'user-control' : record.state.barrier;
    return {
      tab,
      url,
      title,
      owner: this.#ownedBy(record, conversationId) ? 'agent' : 'user',
      loading,
      available: record.hostId !== null && this.#hosts.has(record.hostId),
      ...(barrier ? { barrier } : {}),
    };
  }

  #view(record: TabRecord): BrowserTabView {
    return {
      ...record.state,
      sharedWith: [...record.sharedWith],
      available: record.hostId !== null && this.#hosts.has(record.hostId),
      busy: record.busy > 0,
      ...(record.userControl ? { control: 'user' as const } : {}),
    };
  }

  #actControlled(record: TabRecord): BrowserActResult {
    return { ok: false, ...this.#controlled(record) };
  }

  /** 托管这个标签、此刻连着的宿主；不在时 `BROWSER_NO_HOST`。 */
  #hostOf(record: TabRecord): HostRecord {
    const host = record.hostId !== null ? this.#hosts.get(record.hostId) : undefined;
    if (!host || host.subscribers === 0) {
      throw browserError('BROWSER_NO_HOST', `Browser tab ${record.state.tab} is not available right now: the desktop app is not connected`, { next: NEXT_NO_HOST });
    }
    return host;
  }

  /** 用户接管着的标签上，智能体的调用拿到的结果（不问宿主）。 */
  #controlled(record: TabRecord): { tab: string; url: string; title: string; barrier: 'user-control'; source: WebSource } {
    const { tab, url, title } = record.state;
    return { tab, url, title, barrier: 'user-control', source: { kind: 'web', url } };
  }

  /** 接管与交还的对象：智能体够得着的标签（智能体开的，或交给了至少一条会话的用户标签）。 */
  #reachableTab(tabId: string): TabRecord {
    const record = this.#tabs.get(tabId);
    if (!record || record.ephemeral || (record.state.owner === 'user' && record.sharedWith.size === 0)) {
      throw new RpcError('not-found', `No browser tab ${tabId} that an agent can reach`, { code: 'BROWSER_TAB_NOT_FOUND' });
    }
    return record;
  }

  /** 再没有会话够得着的用户标签，接管没有意义：清掉。 */
  #dropUnreachableControl(record: TabRecord): void {
    if (record.state.owner === 'user' && record.sharedWith.size === 0) record.userControl = false;
  }

  #upsertTab(hostId: string, state: BrowserTabState, ephemeral: boolean): TabRecord {
    let record = this.#tabs.get(state.tab);
    if (record) {
      record.state = state;
      record.hostId = hostId;
    } else {
      record = { state, hostId, ephemeral: ephemeral || state.ephemeral === true, sharedWith: new Set(), busy: 0, idle: null, userControl: false };
      this.#tabs.set(state.tab, record);
    }
    // 交给会话只对用户开的标签有意义。
    if (state.owner !== 'user') record.sharedWith.clear();
    if (state.shown || state.touched) this.#clearIdle(record);
    if (!record.ephemeral) this.#publishTab(record);
    return record;
  }

  #removeTab(tabId: string): void {
    const record = this.#tabs.get(tabId);
    if (!record) return;
    this.#clearIdle(record);
    this.#tabs.delete(tabId);
    this.#shots.delete(tabId);
    if (!record.ephemeral) this.topic.publish({ type: 'tab.removed', tab: tabId });
  }

  #publishTab(record: TabRecord): void {
    if (!record.ephemeral) this.topic.publish({ type: 'tab', tab: this.#view(record) });
  }

  #armIdle(record: TabRecord): void {
    if (record.idle || record.ephemeral || record.state.shown || record.state.touched || record.state.owner === 'user') return;
    record.idle = setTimeout(() => {
      record.idle = null;
      const current = this.#tabs.get(record.state.tab);
      if (current !== record || record.state.shown || record.state.touched) return;
      const owner = record.state.owner;
      if (owner === 'user' || this.#running.has(owner.agent)) return;
      this.#log.info('Closing an idle agent browser tab', { tab: record.state.tab });
      void this.#closeOnHost(record, owner.agent).catch(
        (error: unknown) => this.#log.warn('Closing an idle browser tab failed', { tab: record.state.tab, error: errorBody(error).message }),
      );
    }, BROWSER_LIMITS.idleCloseMs);
    record.idle.unref?.();
  }

  #clearIdle(record: TabRecord): void {
    if (record.idle) clearTimeout(record.idle);
    record.idle = null;
  }

  /** 一个临时标签：占一个名额，打开、读、关掉；读失败也关，宿主断线时随宿主去掉。 */
  async #readEphemeral(host: HostRecord, conversationId: Id, url: string, anonymous: boolean): Promise<BrowserHostResult<'read'>> {
    const release = await this.#ephemeral.take();
    let tabId: string | null = null;
    try {
      const opened = await this.#dispatch(host, conversationId, 'open', {
        url,
        owner: { agent: conversationId },
        ephemeral: true,
        show: false,
        ...(anonymous ? { anonymous: true } : {}),
      });
      tabId = opened.tab.tab;
      const record = this.#upsertTab(host.id, { ...opened.tab, owner: { agent: conversationId } }, true);
      // 只有崩了的页面不读。要登录、人机验证时照样读：宿主看到页面上有密码框就报 login，页头侧栏的登录框也算，正文多半还在。
      if (opened.barrier === 'crashed') return { url: opened.tab.url, title: opened.tab.title, text: '', barrier: opened.barrier };
      const raw = await this.#onTab(record, conversationId, 'read', { tab: tabId });
      const barrier = raw.barrier ?? opened.barrier;
      return barrier ? { ...raw, barrier } : raw;
    } finally {
      if (tabId !== null) {
        const id = tabId;
        if (this.#tabs.get(id)?.hostId === host.id && this.#hosts.has(host.id)) {
          await this.#dispatch(host, conversationId, 'close', { tab: id }).catch((error: unknown) =>
            this.#log.warn('Closing a temporary browser tab failed', { tab: id, error: errorBody(error).message }),
          );
        }
        this.#removeTab(id);
      }
      release();
    }
  }

  #page(raw: BrowserHostResult<'read'>, offset: number, chars: number, budget: { bytes: number }): BrowserReadPage {
    const start = Math.min(offset, raw.text.length);
    const wanted = Math.min(raw.text.length, start + chars);
    const end = sliceText(raw.text, start, chars, Math.max(0, budget.bytes));
    const text = raw.text.slice(start, end);
    budget.bytes -= Buffer.byteLength(text, 'utf8');
    return {
      url: raw.url,
      title: raw.title,
      text,
      offset: start,
      totalChars: raw.text.length,
      ...(end < raw.text.length ? { nextOffset: end } : {}),
      ...(end < wanted ? { capped: true } : {}),
      ...(raw.partial ? { partial: true } : {}),
      ...(raw.barrier ? { barrier: raw.barrier } : {}),
      ...(raw.format === 'markdown' ? { format: 'markdown' as const } : {}),
      source: { kind: 'web', url: raw.url },
    };
  }

  /** 在一个标签上派一条请求：托管它的宿主不在时 `BROWSER_NO_HOST`；进行中标签带 `busy`。 */
  async #onTab<O extends BrowserHostOp>(record: TabRecord, conversationId: Id, op: O, args: BrowserHostArgs<O>): Promise<BrowserHostResult<O>> {
    // 用户接管着：除了关标签（收尾），都不问宿主。
    if (record.userControl && op !== 'close') throw new UserControl();
    const host = this.#hostOf(record);
    record.busy++;
    if (record.busy === 1) this.#publishTab(record);
    try {
      return await this.#dispatch(host, conversationId, op, args);
    } finally {
      record.busy--;
      if (record.busy === 0 && this.#tabs.get(record.state.tab) === record) this.#publishTab(record);
    }
  }

  #dispatch<O extends BrowserHostOp>(host: HostRecord, conversationId: Id, op: O, args: BrowserHostArgs<O>): Promise<BrowserHostResult<O>> {
    if (!this.#hosts.has(host.id) || host.subscribers === 0) {
      return Promise.reject(browserError('BROWSER_NO_HOST', 'The browser host is not connected', { next: NEXT_NO_HOST }));
    }
    // 无窗口宿主只读不带登录状态的临时标签（§3）：别的请求从不发给它。
    if (host.windowless && !windowlessAllows(op, args)) {
      return Promise.reject(browserError('BROWSER_NO_HOST', 'The built-in browser is not available: the BaoCut desktop app is not open', { next: NEXT_NO_HOST }));
    }
    const timeoutMs = this.#timeouts[op];
    const request = { id: newId('breq'), op, args, timeoutMs } as BrowserHostRequest;
    return new Promise<BrowserHostResult<O>>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.#pending.has(request.id)) return;
        this.#settle(request.id);
        host.topic.publish({ type: 'cancel', id: request.id });
        reject(browserError('BROWSER_TIMEOUT', `The browser did not answer ${op} within ${Math.round(timeoutMs / 1000)} seconds`));
      }, timeoutMs);
      timer.unref?.();
      this.#pending.set(request.id, { request, hostId: host.id, conversationId, timer, resolve: resolve as (r: unknown) => void, reject });
      host.topic.publish({ type: 'request', request });
    });
  }

  #settle(id: Id): void {
    const pending = this.#pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#pending.delete(id);
  }

  #hostSnapshot(hostId: string): BrowserHostSnapshot {
    return { requests: [...this.#pending.values()].filter((p) => p.hostId === hostId).map((p) => p.request) };
  }

  /** 截图的序号：同一个标签从 1 起递增；Runtime 重启后接着目录里已有的最大号往下，不覆盖。 */
  async #nextShot(dir: string, tabId: string): Promise<number> {
    let last = this.#shots.get(tabId);
    if (last === undefined) {
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      last = names.reduce((max, name) => {
        const match = /^shot-(\d+)\.jpg$/.exec(name);
        return match ? Math.max(max, Number(match[1])) : max;
      }, 0);
    }
    const next = last + 1;
    this.#shots.set(tabId, next);
    return next;
  }
}
