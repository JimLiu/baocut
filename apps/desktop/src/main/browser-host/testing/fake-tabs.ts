import { EventEmitter } from 'node:events';
import type { BrowserBarrier, BrowserDownloadRecord, BrowserTabOwner, BrowserTabState } from '@baocut/protocol';
import type { HostDownload, HostTabInfo, PageContents, TabHost } from '../automation.ts';
import type { FrameImage } from '../capture.ts';
import type { StillImage } from '../picker.ts';

/** 假图：`alpha` 为 0 是全透明。 */
export function fakeImage(width: number, height: number, alpha = 255): StillImage {
  const bitmap = new Uint8Array(Math.max(0, width * height * 4));
  for (let i = 3; i < bitmap.length; i += 4) bitmap[i] = alpha;
  return {
    isEmpty: () => width === 0 || height === 0,
    getSize: () => ({ width, height }),
    toBitmap: () => bitmap,
    resize: ({ width: w, height: h }) => fakeImage(w, h ?? Math.round((height * w) / width), alpha),
    toJPEG: () => new Uint8Array([0xff, 0xd8, width & 0xff, height & 0xff]),
    crop: (rect) => fakeImage(rect.width, rect.height, alpha),
    toPNG: () => new Uint8Array([0x89, 0x50, width & 0xff, height & 0xff]),
  };
}

export type CdpHandler = (method: string, params: Record<string, unknown>) => unknown;

/** 假的调试器：命令交给 `handler`；`attach` 两次会抛（与真的一样）。 */
export class FakeDebugger extends EventEmitter {
  attached = false;
  attachCount = 0;
  commands: { method: string; params: Record<string, unknown> }[] = [];
  handler: CdpHandler = () => ({});

  attach(): void {
    if (this.attached) throw new Error('Debugger is already attached to the target');
    this.attached = true;
    this.attachCount++;
  }

  isAttached(): boolean {
    return this.attached;
  }

  detach(): void {
    this.attached = false;
  }

  /** 像 DevTools 抢走连接那样断开。 */
  forceDetach(reason = 'target closed'): void {
    this.attached = false;
    this.emit('detach', {}, reason);
  }

  async sendCommand(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    if (!this.attached) throw new Error('Debugger is not attached');
    this.commands.push({ method, params });
    return this.handler(method, params);
  }
}

export interface FakePageScripts {
  /** `read` 每次探测时页面的状态。 */
  probe?: () => { state: string; length: number };
  text?: () => string;
  barrier?: () => string | null;
  /** `wait` 看到的正文。 */
  waitText?: () => string;
  /** 转 Markdown 的脚本：没给时抛错（`read` 退回纯文本）；返回 `null` 或空文字也退回。 */
  markdown?: () => { text: string; truncated: boolean; root: string } | null;
}

export type FakeInput = { type: string; keyCode: string; modifiers?: string[] };

/** 假的页面。`loadURL` 之后按 `loadBehavior` 发事件。 */
export class FakePage extends EventEmitter {
  url = '';
  title = '';
  loading = false;
  destroyed = false;
  crashed = false;
  zoom = 1;
  readonly debugger = new FakeDebugger();
  scripts: FakePageScripts = {};
  /** `dom-ready`：加载后马上发；`never`：不发；`fail`：主框架加载失败。 */
  loadBehavior: 'dom-ready' | 'never' | 'fail' = 'dom-ready';
  capture: (rect?: { x: number; y: number; width: number; height: number }) => Promise<FrameImage> = async () => fakeImage(800, 600);
  captureRects: ({ x: number; y: number; width: number; height: number } | undefined)[] = [];
  loads: string[] = [];
  /** `insertText` 与 `sendInputEvent` 收到的（测试据此判断输入只进了页面）。 */
  inserted: string[] = [];
  keys: FakeInput[] = [];
  onInsertText: (text: string) => void = () => {};
  onKey: (input: FakeInput) => void = () => {};
  history = { back: [] as string[], forward: [] as string[] };
  readonly navigationHistory = {
    canGoBack: () => this.history.back.length > 0,
    canGoForward: () => this.history.forward.length > 0,
    goBack: () => {
      const url = this.history.back.pop();
      if (url === undefined) return;
      this.history.forward.push(this.url);
      this.#navigateTo(url);
    },
    goForward: () => {
      const url = this.history.forward.pop();
      if (url === undefined) return;
      this.history.back.push(this.url);
      this.#navigateTo(url);
    },
  };

  async insertText(text: string): Promise<void> {
    this.inserted.push(text);
    this.onInsertText(text);
  }

  sendInputEvent(input: FakeInput): void {
    this.keys.push(input);
    this.onKey(input);
  }

  reload(): void {
    this.#navigateTo(this.url);
  }

  #navigateTo(url: string): void {
    this.url = url;
    this.loading = true;
    queueMicrotask(() => {
      if (this.destroyed) return;
      this.emit('did-start-loading');
      this.emit('did-navigate', {}, url);
      this.loading = false;
      this.emit('did-stop-loading');
    });
  }

  async loadURL(url: string): Promise<void> {
    this.loads.push(url);
    if (this.url) this.history.back.push(this.url);
    this.url = url;
    this.loading = true;
    queueMicrotask(() => {
      if (this.destroyed) return;
      if (this.loadBehavior === 'dom-ready') {
        this.title = `Title of ${url}`;
        this.emit('dom-ready');
        this.loading = false;
        this.emit('did-stop-loading');
      } else if (this.loadBehavior === 'fail') {
        this.loading = false;
        this.emit('did-fail-load', {}, -105, 'NAME_NOT_RESOLVED', url, true);
      }
    });
  }

  getURL(): string {
    return this.url;
  }
  getTitle(): string {
    return this.title;
  }
  isLoading(): boolean {
    return this.loading;
  }
  isDestroyed(): boolean {
    return this.destroyed;
  }
  isCrashed(): boolean {
    return this.crashed;
  }
  getZoomFactor(): number {
    return this.zoom;
  }
  capturePage(rect?: { x: number; y: number; width: number; height: number }): Promise<FrameImage> {
    this.captureRects.push(rect);
    return this.capture(rect);
  }

  async executeJavaScriptInIsolatedWorld(_world: number, scripts: { code: string }[]): Promise<unknown> {
    const code = scripts[0]?.code ?? '';
    if (code.includes('baocut:markdown')) {
      if (!this.scripts.markdown) throw new Error('markdown not scripted');
      return this.scripts.markdown();
    }
    if (code.includes('readyState')) return this.scripts.probe?.() ?? { state: 'complete', length: 10 };
    if (code.includes("querySelector('main')")) return this.scripts.text?.() ?? 'Page text';
    if (code.includes('challenge')) return this.scripts.barrier?.() ?? null;
    if (code.includes('baocut:wait-text')) return this.scripts.waitText?.() ?? '';
    throw new Error(`Unexpected script: ${code.slice(0, 40)}`);
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.emit('destroyed');
  }
}

interface FakeTab {
  info: HostTabInfo;
  page: FakePage;
  shown: boolean;
  touched: boolean;
  barrier: BrowserBarrier | undefined;
}

/** 假的网页标签表。 */
export class FakeTabs implements TabHost {
  readonly tabs = new Map<string, FakeTab>();
  readonly painted: string[] = [];
  readonly destroyed: string[] = [];
  /** 新开的标签的页面怎么表现。 */
  configure: (page: FakePage) => void = () => {};
  #counter = 0;
  readonly #change = new Set<(id: string) => void>();
  readonly #removed = new Set<(id: string) => void>();
  readonly #navigated = new Set<(id: string) => void>();
  readonly #download = new Set<(id: string, download: HostDownload) => boolean>();
  readonly #popup = new Set<(id: string, url: string) => boolean>();
  /** `agentInput` 的调用（`[id, active]`）。 */
  readonly agentInputs: [string, boolean][] = [];
  now: () => number = Date.now;

  add(owner: BrowserTabOwner, ephemeral = false, url = 'https://example.com/'): string {
    const id = this.create({ owner, ephemeral });
    const page = this.page(id);
    page.url = url;
    page.title = 'Existing';
    return id;
  }

  page(id: string): FakePage {
    const tab = this.tabs.get(id);
    if (!tab) throw new Error(`no tab ${id}`);
    return tab.page;
  }

  list(): HostTabInfo[] {
    return [...this.tabs.values()].map((t) => t.info);
  }

  state(id: string): BrowserTabState | null {
    const tab = this.tabs.get(id);
    if (!tab) return null;
    const barrier = tab.page.crashed ? 'crashed' : tab.barrier;
    return {
      tab: id,
      url: tab.page.url,
      title: tab.page.title,
      owner: tab.info.owner,
      loading: tab.page.loading,
      shown: tab.shown,
      touched: tab.touched,
      ...(barrier ? { barrier } : {}),
      ...(tab.info.ephemeral ? { ephemeral: true } : {}),
    };
  }

  contents(id: string): PageContents | null {
    const tab = this.tabs.get(id);
    return tab && !tab.page.destroyed ? (tab.page as unknown as PageContents) : null;
  }

  /** `create` 收到的参数（测试看 `anonymous`）。 */
  readonly created: { owner: BrowserTabOwner; ephemeral: boolean; show?: boolean; anonymous?: boolean }[] = [];

  create(options: { owner: BrowserTabOwner; ephemeral: boolean; show?: boolean; anonymous?: boolean }): string {
    this.created.push(options);
    const id = `web_${++this.#counter}_fake`;
    const page = new FakePage();
    this.configure(page);
    this.tabs.set(id, { info: { id, owner: options.owner, ephemeral: options.ephemeral, createdAt: this.now() }, page, shown: false, touched: false, barrier: undefined });
    this.changed(id);
    return id;
  }

  destroy(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    this.tabs.delete(id);
    this.destroyed.push(id);
    tab.page.destroy();
    for (const l of this.#removed) l(id);
  }

  ensurePainting(id: string): void {
    this.painted.push(id);
  }

  setBarrier(id: string, barrier: BrowserBarrier | undefined): void {
    const tab = this.tabs.get(id);
    if (!tab || tab.barrier === barrier) return;
    tab.barrier = barrier;
    this.changed(id);
  }

  crashed(id: string): boolean {
    return this.tabs.get(id)?.page.crashed ?? false;
  }

  touch(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    tab.touched = true;
    this.changed(id);
  }

  navigate(id: string, url: string): void {
    this.page(id).url = url;
    for (const l of this.#navigated) l(id);
    this.changed(id);
  }

  changed(id: string): void {
    for (const l of this.#change) l(id);
  }

  onChange(listener: (id: string) => void): () => void {
    this.#change.add(listener);
    return () => this.#change.delete(listener);
  }
  onRemoved(listener: (id: string) => void): () => void {
    this.#removed.add(listener);
    return () => this.#removed.delete(listener);
  }
  onNavigated(listener: (id: string) => void): () => void {
    this.#navigated.add(listener);
    return () => this.#navigated.delete(listener);
  }
  onDownload(listener: (id: string, download: HostDownload) => boolean): () => void {
    this.#download.add(listener);
    return () => this.#download.delete(listener);
  }
  /** 像网页标签表那样报一次下载：交回有没有人认领。 */
  download(id: string, download: HostDownload = new FakeDownload('file.bin')): boolean {
    return [...this.#download].some((l) => l(id, download));
  }
  onPopup(listener: (id: string, url: string) => boolean): () => void {
    this.#popup.add(listener);
    return () => this.#popup.delete(listener);
  }
  /** 像网页标签表那样报一次另开窗口（地址当作已过 `checkWebUrl`）：交回有没有人认领。 */
  popup(id: string, url: string): boolean {
    return [...this.#popup].some((l) => l(id, url));
  }
  agentInput(id: string, active: boolean): void {
    this.agentInputs.push([id, active]);
  }
}

/** 一次假的下载：测试里 `finish` 让它下完，`cancel` 记下原因并以那个原因结束。 */
export class FakeDownload implements HostDownload {
  readonly filename: string;
  readonly url: string;
  readonly done: Promise<BrowserDownloadRecord>;
  readonly cancels: string[] = [];
  #resolve!: (record: BrowserDownloadRecord) => void;
  #settled = false;

  constructor(filename: string, url = `https://example.com/${filename}`) {
    this.filename = filename;
    this.url = url;
    this.done = new Promise((resolve) => (this.#resolve = resolve));
  }

  finish(record: Partial<BrowserDownloadRecord> = {}): void {
    if (this.#settled) return;
    this.#settled = true;
    this.#resolve({ filename: this.filename, url: this.url, ...record });
  }

  cancel(reason: NonNullable<BrowserDownloadRecord['error']>): void {
    this.cancels.push(reason);
    this.finish({ error: reason });
  }
}
