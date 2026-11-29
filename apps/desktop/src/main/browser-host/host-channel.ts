import { nativeImage } from 'electron';
import { BaoCutClient, type ConnectionState, type TopicHandlers } from '@baocut/client';
import {
  BROWSER_HOST_OPS,
  type BrowserHostCapabilities,
  type BrowserHostEvent,
  type BrowserHostReport,
  type BrowserHostRequest,
  type BrowserHostSnapshot,
  type BrowserRpcMethods,
  type SettingsEvent,
  type SettingsSnapshot,
} from '@baocut/protocol';
import { AbortedError } from './capture.ts';
import { BrowserAutomation, type HostOutcome, type TabHost } from './automation.ts';

/**
 * 浏览器宿主通道（docs/design/browser/browser-design.md §3）：桌面主进程到 Runtime 的第二条连接，`desktop` 种类，与界面的连接用同一个地址
 * 与令牌（`RuntimeSupervisor.connection()`）。它只托管网页：收 Runtime 派来的请求、交回结果、报告标签的变化，不替渲染进程转发业务请求
 * （架构设计 §11.1）。
 *
 * - 连上后先 `browserHost.attach`（带上现存的标签），成功了才订阅 `browser-host`：没登记就订阅会被拒，客户端不会再试。
 * - 快照是还没回答的请求：没在做的开始做；在做而快照里没有的，Runtime 已经不等了，停下。事件是新请求与 `cancel`。
 * - 断线：停下所有在做的请求（Runtime 那边已经以 `BROWSER_NO_HOST` 失败），关掉所有临时标签，退订；重连后重新 attach、重新报告。
 * - `open` 被取消，或回答时 Runtime 说不收（`accepted: false`）：关掉它开的标签，Runtime 不知道这个标签。回答被收下之前，这个标签的
 *   变化先不报告。
 * - 兜底：临时标签开了 5 分钟还在就关掉（正常是 `browser_read` 读完就关）。
 */

type AttachParams = BrowserRpcMethods['browserHost.attach']['params'];
type RespondParams = BrowserRpcMethods['browserHost.respond']['params'];
type ReportParams = BrowserRpcMethods['browserHost.report']['params'];

/** 到 Runtime 的连接里这里用得到的部分（测试里换成假的）。 */
export interface HostConnection {
  onState(listener: (state: ConnectionState) => void): () => void;
  attach(params: AttachParams): Promise<{ hostId: string }>;
  respond(params: RespondParams): Promise<{ accepted: boolean }>;
  report(params: ReportParams): Promise<unknown>;
  subscribe(handlers: TopicHandlers<BrowserHostSnapshot, BrowserHostEvent>): () => void;
}

export interface HostChannelOptions {
  /** 临时标签最长活多久（兜底）。 */
  ephemeralMaxMs?: number;
  /** 多久查一次。 */
  sweepMs?: number;
  /** attach 失败后多久再试。 */
  attachRetryMs?: number;
  /** 标签的变化攒多久一起报（毫秒）。 */
  reportDelayMs?: number;
  /** 登记时报的能力；默认全部请求种类。无窗口宿主报 `open`、`read`、`close` 加 `windowless`。 */
  capabilities?: BrowserHostCapabilities;
  now?: () => number;
}

/** 做事的那一半里这里用得到的部分（无窗口宿主包一层只放行匿名临时标签读的）。 */
export type HostAutomation = Pick<BrowserAutomation, 'handle'>;

interface InFlight {
  request: BrowserHostRequest;
  controller: AbortController;
  /** `open` 开出的标签。 */
  opened?: string;
  timer: ReturnType<typeof setTimeout>;
}

/** 一次 report 最多带几条（契约上限）。 */
const MAX_REPORTS = 500;

export class BrowserHostChannel {
  readonly #connection: HostConnection;
  readonly #tabs: TabHost;
  readonly #automation: HostAutomation;
  readonly #options: Required<HostChannelOptions>;
  readonly #inFlight = new Map<string, InFlight>();
  /** `open` 开出、回答还没被 Runtime 收下的标签：它们的变化先不报。 */
  readonly #unannounced = new Set<string>();
  /** 攒着要报的变化：标签 → 变了还是没了。报的时候再取状态。 */
  readonly #pendingReports = new Map<string, 'tab' | 'removed'>();
  /** 正在关、不报告「没了」的标签（Runtime 本来就不知道它）。 */
  readonly #silent = new Set<string>();
  readonly #disposers: (() => void)[] = [];
  #attached = false;
  /** 每次连上加一：旧连接上晚到的结果作废。 */
  #generation = 0;
  #unsubscribe: (() => void) | null = null;
  #reportTimer: ReturnType<typeof setTimeout> | null = null;
  #attachTimer: ReturnType<typeof setTimeout> | null = null;
  #sweepTimer: ReturnType<typeof setInterval> | null = null;
  #disposed = false;

  constructor(connection: HostConnection, tabs: TabHost, automation: HostAutomation, options: HostChannelOptions = {}) {
    this.#connection = connection;
    this.#tabs = tabs;
    this.#automation = automation;
    this.#options = {
      ephemeralMaxMs: options.ephemeralMaxMs ?? 5 * 60_000,
      sweepMs: options.sweepMs ?? 30_000,
      attachRetryMs: options.attachRetryMs ?? 2_000,
      reportDelayMs: options.reportDelayMs ?? 50,
      capabilities: options.capabilities ?? { ops: [...BROWSER_HOST_OPS] },
      now: options.now ?? Date.now,
    };
    this.#disposers.push(tabs.onChange((id) => this.#queueReport(id, false)));
    this.#disposers.push(tabs.onRemoved((id) => this.#queueReport(id, true)));
    this.#disposers.push(connection.onState((state) => this.#onState(state)));
    this.#sweepTimer = setInterval(() => this.sweep(), this.#options.sweepMs);
    this.#sweepTimer.unref?.();
  }

  get attached(): boolean {
    return this.#attached;
  }

  /** 正在做的请求数（测试用）。 */
  get inFlight(): number {
    return this.#inFlight.size;
  }

  /** 关掉开得太久的临时标签。 */
  sweep(): void {
    const now = this.#options.now();
    for (const tab of this.#tabs.list()) {
      if (tab.ephemeral && now - tab.createdAt > this.#options.ephemeralMaxMs) this.#tabs.destroy(tab.id);
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#detach();
    for (const dispose of this.#disposers) dispose();
    if (this.#sweepTimer) clearInterval(this.#sweepTimer);
  }

  // ---- 连接 ----

  #onState(state: ConnectionState): void {
    if (this.#disposed) return;
    if (state.status === 'connected') {
      this.#detach();
      this.#generation++;
      void this.#attach(this.#generation);
    } else if (state.status !== 'connecting') {
      this.#detach();
    }
  }

  async #attach(generation: number): Promise<void> {
    if (generation !== this.#generation || this.#disposed) return;
    // 在 attach 之前攒下的变化都已包含在这次的列表里。
    this.#pendingReports.clear();
    const tabs = this.#tabs
      .list()
      .filter((t) => !this.#unannounced.has(t.id))
      .map((t) => this.#tabs.state(t.id))
      .filter((s) => s !== null);
    try {
      await this.#connection.attach({ capabilities: this.#options.capabilities, tabs });
    } catch {
      if (generation !== this.#generation || this.#disposed) return;
      this.#attachTimer = setTimeout(() => void this.#attach(generation), this.#options.attachRetryMs);
      return;
    }
    if (generation !== this.#generation || this.#disposed) return;
    this.#attached = true;
    this.#unsubscribe = this.#connection.subscribe({
      snapshot: (snapshot) => this.#onSnapshot(snapshot),
      event: (event) => this.#onEvent(event),
    });
    this.#flushSoon();
  }

  /** 断线、换了连接或关闭：停下在做的请求，关掉临时标签，退订。 */
  #detach(): void {
    this.#attached = false;
    this.#generation++;
    if (this.#attachTimer) clearTimeout(this.#attachTimer);
    this.#attachTimer = null;
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const id of [...this.#inFlight.keys()]) this.#abort(id);
    for (const tab of this.#tabs.list()) if (tab.ephemeral) this.#tabs.destroy(tab.id);
    this.#pendingReports.clear();
    if (this.#reportTimer) clearTimeout(this.#reportTimer);
    this.#reportTimer = null;
  }

  // ---- 请求 ----

  #onSnapshot(snapshot: BrowserHostSnapshot): void {
    const waiting = new Set(snapshot.requests.map((r) => r.id));
    for (const id of [...this.#inFlight.keys()]) if (!waiting.has(id)) this.#abort(id);
    for (const request of snapshot.requests) this.#start(request);
  }

  #onEvent(event: BrowserHostEvent): void {
    if (event.type === 'request') this.#start(event.request);
    else if (event.type === 'cancel') this.#abort(event.id);
  }

  #start(request: BrowserHostRequest): void {
    if (this.#inFlight.has(request.id) || !this.#attached) return;
    const generation = this.#generation;
    const controller = new AbortController();
    // Runtime 到点会发 cancel；这里也按它的时限停，免得 cancel 丢了还一直做。
    const timer = setTimeout(() => this.#abort(request.id), Math.max(1_000, request.timeoutMs));
    const entry: InFlight = { request, controller, timer };
    this.#inFlight.set(request.id, entry);
    const hooks = {
      onCreated: (tab: string) => {
        entry.opened = tab;
        this.#unannounced.add(tab);
      },
    };
    this.#automation.handle(request, controller.signal, hooks).then(
      (outcome) => void this.#finish(entry, generation, outcome),
      (error: unknown) => {
        // 取消：不回答（#abort 已经收拾过）。
        if (!(error instanceof AbortedError)) void this.#finish(entry, generation, { error: { code: 'BROWSER_FAILED', message: error instanceof Error ? error.message : String(error) } });
      },
    );
  }

  /** 停下一条请求；它是 `open` 的话关掉它开的标签。 */
  #abort(id: string): void {
    const entry = this.#inFlight.get(id);
    if (!entry) return;
    this.#inFlight.delete(id);
    clearTimeout(entry.timer);
    entry.controller.abort();
    this.#discardOpened(entry);
  }

  #discardOpened(entry: InFlight): void {
    const tab = entry.opened;
    if (!tab) return;
    entry.opened = undefined;
    this.#unannounced.delete(tab);
    this.#pendingReports.delete(tab);
    // Runtime 不知道这个标签：关掉它，也不报告它没了。
    this.#silent.add(tab);
    try {
      this.#tabs.destroy(tab);
    } finally {
      this.#silent.delete(tab);
    }
  }

  async #finish(entry: InFlight, generation: number, outcome: HostOutcome): Promise<void> {
    if (this.#inFlight.get(entry.request.id) !== entry) return;
    this.#inFlight.delete(entry.request.id);
    clearTimeout(entry.timer);
    if (generation !== this.#generation || !this.#attached) {
      this.#discardOpened(entry);
      return;
    }
    let accepted = false;
    try {
      accepted = (await this.#connection.respond({ id: entry.request.id, ...outcome })).accepted;
    } catch {
      accepted = false;
    }
    if (!accepted || generation !== this.#generation) {
      this.#discardOpened(entry);
      return;
    }
    const tab = entry.opened;
    if (tab) {
      this.#unannounced.delete(tab);
      // 回答收下之后的变化照常报；回答到这之间攒下的报一次当前状态。
      if (this.#tabs.state(tab)) this.#queueReport(tab, false);
    }
  }

  // ---- 报告 ----

  #queueReport(id: string, removed: boolean): void {
    if (this.#unannounced.has(id) || this.#silent.has(id)) return;
    this.#pendingReports.set(id, removed ? 'removed' : 'tab');
    this.#flushSoon();
  }

  #flushSoon(): void {
    if (this.#reportTimer || !this.#attached) return;
    this.#reportTimer = setTimeout(() => {
      this.#reportTimer = null;
      this.#flush();
    }, this.#options.reportDelayMs);
  }

  #flush(): void {
    if (!this.#attached || this.#pendingReports.size === 0) return;
    const events: BrowserHostReport[] = [];
    for (const [id, kind] of this.#pendingReports) {
      if (kind === 'removed') events.push({ type: 'tab.removed', tab: id });
      else {
        // 报的是发出这一刻的状态；标签已经没了的不报（它的 tab.removed 会跟上）。
        const state = this.#tabs.state(id);
        if (state) events.push({ type: 'tab', tab: state });
      }
    }
    this.#pendingReports.clear();
    for (let i = 0; i < events.length; i += MAX_REPORTS) {
      this.#connection.report({ events: events.slice(i, i + MAX_REPORTS) }).catch(() => {
        // 断线时丢掉：重连后 attach 会重新报告全部标签。
      });
    }
  }
}

export interface InstallBrowserHostOptions {
  connection: () => Promise<{ endpoint: string; token: string }>;
  version: string;
  tabs: TabHost;
  appOrigins: readonly string[];
  /**
   * 设置 `downloads.directory`（同 `downloads_save` 的下载目录）：连上时与每次改动时报一次，没设时是 null（用系统的下载文件夹）。
   * 网页标签表把用户的下载存到那里。
   */
  onDownloadsDirectory?: (dir: string | null) => void;
}

export interface BrowserHost {
  channel: BrowserHostChannel;
  dispose(): void;
}

/** 建浏览器宿主：自己的一条 `desktop` 连接（带重连与退避），加上做事的那一半。 */
export function installBrowserHost(options: InstallBrowserHostOptions): BrowserHost {
  const client = new BaoCutClient({
    resolve: () => options.connection(),
    client: { kind: 'desktop', name: 'BaoCut browser host', version: options.version },
  });
  const connection: HostConnection = {
    onState: (listener) => client.onState(listener),
    attach: (params) => client.request('browserHost.attach', params),
    respond: (params) => client.request('browserHost.respond', params),
    report: (params) => client.request('browserHost.report', params),
    subscribe: (handlers) => client.subscribe<BrowserHostSnapshot, BrowserHostEvent>('browser-host', handlers),
  };
  const automation = new BrowserAutomation(options.tabs, { appOrigins: options.appOrigins, decodeImage: (png) => nativeImage.createFromBuffer(png) });
  const channel = new BrowserHostChannel(connection, options.tabs, automation);
  const onDirectory = options.onDownloadsDirectory;
  if (onDirectory) {
    client.subscribe<SettingsSnapshot, SettingsEvent>('settings', {
      snapshot: (snapshot) => onDirectory(snapshot.settings['downloads.directory'] ?? null),
      event: (event) => {
        if (event.type === 'settings.updated' && 'downloads.directory' in event.changed) onDirectory(event.changed['downloads.directory'] ?? null);
      },
    });
  }
  client.connect().catch(() => {
    // 连不上时客户端自己按退避重连；状态经 onState 进来。
  });
  return {
    channel,
    dispose: () => {
      channel.dispose();
      client.close();
    },
  };
}
