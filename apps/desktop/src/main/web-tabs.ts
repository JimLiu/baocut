import {
  BrowserWindow,
  WebContentsView,
  ipcMain,
  session,
  shell,
  type IpcMainEvent,
  type DownloadItem,
  type IpcMainInvokeEvent,
  type Session,
  type WebContents,
} from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BROWSER_LIMITS, type BrowserBarrier, type BrowserDownloadRecord, type BrowserTabOwner, type BrowserTabState } from '@baocut/protocol';
import type { HostDownload, HostTabInfo, PageContents, TabHost } from './browser-host/automation.ts';
import { AgentDownloadDir, safeDownloadName, uniqueDownloadPath } from './web-downloads.ts';
import { ParkingLot } from './browser-host/parking.ts';
import type { TabAnnotations } from './browser-host/picker.ts';
import { NOTE_LIMITS, parseNotes } from './browser-host/annotate.ts';
import type { HostBridge } from '@baocut/ui';
import { M } from './main-copy.ts';
import { OpenThrottle, browserUserAgent, checkTabUrl, checkWebUrl, childWindowTitle, clampZoom, isLoopbackHost, isRequestAllowed, isWebTabId, parseBounds, parseDeviceSize, parseFindRequest, nativeWebShortcut, popupKind, type LocalAccess, type TabUrlCheck } from './web-policy.ts';

/** 页面已提交的主框架来源；还没有页面或地址不合法时为 null。 */
function committedOrigin(wc: WebContents): string | null {
  try {
    return new URL(wc.getURL()).origin;
  } catch {
    return null;
  }
}

/**
 * 网页标签的宿主一侧（架构设计 §12.10）。
 *
 * 每个标签一个 WebContentsView：独立的 `persist:web` 分区，沙箱、上下文隔离、没有 Node、没有预加载脚本，网页拿不到任何 BaoCut
 * 能力。只允许 http/https；回环地址、`file:` 与应用自己的页面默认拒绝（导航前拦一次，分区的每个请求按发起它的标签再拦一次）。权限请求一律拒绝
 * 并提示。网页标签都关掉 `focusOnNavigation`（页面加载不抢走应用里的键盘焦点）与后台节流。
 *
 * 本机网页（#146）：用户开的标签被拦在一个回环来源上时，界面可以请主进程「在此标签页允许」（`baocut:web-allow-local`）。许可只记在
 * 这个标签上（`localOrigin`，一个来源：协议、主机、端口），范围由主进程从被拦下的地址推出；同一来源换路径保留，主框架离开这个来源、
 * 撤销（`baocut:web-revoke-local`）、关掉标签就没了；新标签、子窗口、智能体与临时标签都不继承。应用自己的服务（`protectedOrigins`）
 * 不能允许。撤销时把页面换成空白页，正在连着的 WebSocket 随文档一起断。浏览器宿主不读、不操作停在回环地址上的标签。
 *
 * 页面想另开窗口（§7）：普通链接请界面开成新的网页标签（`baocut:web-new-tab`，界面没挂监听时提示「拦下了弹窗」）；带窗口特性、
 * 命名目标或表单提交的（第三方登录）开成一个子窗口，与标签同分区、同沙箱。下载（§7）不交给系统浏览器：用户点的存进用户的下载
 * 目录（不覆盖，提示里带存到的路径）；智能体的动作引出的存进应用的临时目录，交给浏览器宿主。
 *
 * 标签有两种来源（内置浏览器设计 §4、§10）：
 * - **用户开的**（界面经 `baocut:web-*` IPC）：挂在发起它的窗口上，随窗口关闭、界面重新加载而销毁；每个窗口最多 24 个。
 *   智能体要用它而它此刻不在绘制时（视图隐藏，或窗口隐藏、最小化），临时挪进停放窗口，界面下次显示它时挪回来。
 * - **智能体开的与临时标签**（浏览器宿主经 `WebTabs` 的方法）：不属于哪个窗口，放在停放窗口里；窗口关闭、界面重新加载都不销毁。
 *   界面在标签条里显示智能体的标签时用 `baocut:web-adopt` 接过现成的视图（不新建），之后位置、可见性、导航、缩放与查找同用户的标签；
 *   不再显示时 `baocut:web-release`（或隐藏、窗口关闭、界面重新加载）把它挪回停放窗口，不销毁。用户在标签条里关掉它才
 *   `baocut:web-destroy`。`browser_open` 带 `show` 时向各个窗口发 `baocut:web-show-request`，显不显示由界面判断（§9）。
 *
 * 渲染进程传来的每个参数都重新校验；标签 id 由这里生成，只认发起窗口自己的标签。
 *
 * 智能体操作页面（§7）时：智能体与临时标签开 `disableDialogs`（Electron 当场关掉页面的对话框，不弹原生窗口、不抢焦点；
 * 宿主经 CDP 记下它们）；宿主往页面里发输入期间（`agentInput`）这些输入不算用户碰过、按键不当成应用快捷键；这期间开始的下载由宿主
 * 认领（`onDownload`），存进临时目录（每个一个文件夹，有大小上限）；页面想另开的窗口不开，地址交给宿主记下（`onPopup`），不提示用户。
 */

type WebTabState = Parameters<Parameters<NonNullable<HostBridge['web']>['onState']>[0]>[0];

export const WEB_PARTITION = 'persist:web';
/** 每个窗口最多开多少个用户的网页视图（智能体的标签不算）。 */
const MAX_TABS_PER_WINDOW = 24;

interface Tab {
  id: string;
  owner: BrowserTabOwner;
  ephemeral: boolean;
  /** 匿名的临时标签（§5，CLI 与 MCP 的读）：自己的、只在内存里的分区，关掉时清空。 */
  anonymous: boolean;
  /** 标签所在的分区：`persist:web`，匿名标签是它自己的。 */
  session: Session;
  createdAt: number;
  /** 所在的应用窗口：用户的标签是开它的窗口；智能体的标签是正显示它的窗口，没在显示时为 null。 */
  window: BrowserWindow | null;
  view: WebContentsView;
  /** 视图此刻在停放窗口里。 */
  parked: boolean;
  /** 界面要它显示（`baocut:web-visible`）。 */
  visible: boolean;
  /** 显示过、用户操作过（§10 空闲关闭据此不关）。 */
  shown: boolean;
  touched: boolean;
  /** 智能体正往页面里发输入（嵌套计数）。 */
  agentInput: number;
  crashed: boolean;
  barrier: BrowserBarrier | undefined;
  zoom: number;
  error: WebTabState['error'];
  ready: boolean;
  emulating: boolean;
  device: { width: number; height: number } | null;
  bounds: { x: number; y: number; width: number; height: number };
  find: { query: string; active: number; matches: number };
  findRequest: number;
  notice: Notice | null;
  /** 用户在这个标签里允许的本机来源（#146）；没有时为 null。 */
  localOrigin: string | null;
  /** 撤销或拦下时正在把页面换成空白页：空白页提交后显示的状态。 */
  unloadError: WebTabState['error'];
  /** 页面开出的子窗口（第三方登录的小窗口，§7）：一个标签同时只有一个。 */
  child: BrowserWindow | null;
  /** 子窗口要打开的地址（它还没导航时用来报主机名）。 */
  childUrl: string;
}

export interface WebTabsOptions {
  /** 应用自己的来源（开发时的渲染服务器）；网页标签不许打开。 */
  appOrigins: readonly string[];
  /**
   * 应用自己在本机开的服务（Runtime 网关等，#146）：用户也不能在网页标签里允许它们。会随 Runtime 重启变，每次判定时现取。
   */
  protectedOrigins?: () => readonly string[];
  /** 停放窗口；测试里换成假的。 */
  parking?: ParkingLot;
  /** 子窗口建好就显示（默认）；真实 Electron 的测试设成假，窗口不出现在用户面前。 */
  showChildWindows?: boolean;
  /**
   * 用户在网页标签里点的下载存到哪里（同 `downloads_save` 的下载目录）。交回 null 时不下载、提示失败。
   * 默认 `~/Downloads`。
   */
  downloadsDirectory?: () => string | null;
  /** 智能体下载的临时目录（应用自己的数据目录下）；默认系统临时目录下的 `baocut-browser-downloads`。 */
  agentDownloadsRoot?: string;
}

type Notice = NonNullable<WebTabState['notice']>;
type NoticeBody = Notice extends infer N ? (N extends unknown ? Omit<N, 'serial'> : never) : never;

/** 多久查一次过期的智能体下载。 */
const AGENT_DOWNLOAD_SWEEP_MS = 60 * 60 * 1000;

/** 用户在页面里操作过：这些输入事件来自真人（宿主自己发输入时由 `agentInput` 挡开）。 */
const TOUCH_INPUTS = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'char', 'mouseWheel', 'touchStart', 'gestureTap', 'gestureScrollBegin']);

const clip = (text: string, max: number): string => (text.length > max ? text.slice(0, max) : text);

/** 网址的主机名；解析不了时为空字符串。 */
const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
};

/**
 * 网页标签表：界面的 IPC 与浏览器宿主共用。`installWebTabs` 建好并注册 IPC。
 */
export class WebTabs implements TabHost {
  readonly #appOrigins: readonly string[];
  readonly #protectedOrigins: () => readonly string[];
  readonly parking: ParkingLot;
  readonly #tabs = new Map<string, Tab>();
  readonly #watchedWindows = new WeakSet<BrowserWindow>();
  readonly #popups = new OpenThrottle(1000);
  readonly #changeListeners = new Set<(id: string) => void>();
  readonly #removeListeners = new Set<(id: string) => void>();
  readonly #navigationListeners = new Set<(id: string) => void>();
  readonly #downloadListeners = new Set<(id: string, download: HostDownload) => boolean>();
  readonly #popupListeners = new Set<(id: string, url: string) => boolean>();
  /** 界面挂了 `web.onNewTab` 的窗口（预加载经 `baocut:web-new-tab-listening` 报来；界面重新加载时作废）。 */
  readonly #newTabWindows = new WeakSet<WebContents>();
  readonly #newTabWatched = new WeakSet<WebContents>();
  readonly #showChildWindows: boolean;
  readonly #downloadsDirectory: () => string | null;
  readonly #agentDownloads: AgentDownloadDir;
  readonly #agentRuns = new Set<AgentDownload>();
  /** 用户的下载正写着的路径（还没下完的不在磁盘上占名字）。 */
  readonly #userDownloadPaths = new Set<string>();
  readonly #sweepTimer: ReturnType<typeof setInterval>;
  #counter = 0;
  #anonymousCounter = 0;
  /** 清空过、没有标签在用的匿名分区（Electron 不能销毁分区，所以重用，不每个标签新建一个）。 */
  readonly #freeAnonymous: Session[] = [];
  #partition: Session | null = null;
  #disposed = false;
  /** 网页标注（浏览器宿主建好后交来，`attachAnnotations`）；没有时标注的 IPC 失败。 */
  #annotations: TabAnnotations | null = null;

  constructor(options: WebTabsOptions) {
    this.#appOrigins = options.appOrigins;
    this.#protectedOrigins = options.protectedOrigins ?? (() => []);
    this.parking = options.parking ?? new ParkingLot();
    this.#showChildWindows = options.showChildWindows ?? true;
    this.#downloadsDirectory = options.downloadsDirectory ?? (() => path.join(os.homedir(), 'Downloads'));
    this.#agentDownloads = new AgentDownloadDir(options.agentDownloadsRoot ?? path.join(os.tmpdir(), 'baocut-browser-downloads'));
    this.#agentDownloads.sweep();
    this.#sweepTimer = setInterval(() => this.#agentDownloads.sweep(), AGENT_DOWNLOAD_SWEEP_MS);
    this.#sweepTimer.unref?.();
  }

  // ---- 浏览器宿主用（TabHost） ----

  list(): HostTabInfo[] {
    return [...this.#tabs.values()].filter((t) => !t.view.webContents.isDestroyed()).map((t) => ({ id: t.id, owner: t.owner, ephemeral: t.ephemeral, createdAt: t.createdAt }));
  }

  state(id: string): BrowserTabState | null {
    const tab = this.#tabs.get(id);
    if (!tab || tab.view.webContents.isDestroyed()) return null;
    const wc = tab.view.webContents;
    const barrier = tab.crashed ? 'crashed' : tab.barrier;
    return {
      tab: tab.id,
      url: clip(wc.getURL(), 8192),
      title: clip(wc.getTitle(), 2000),
      owner: tab.owner,
      loading: wc.isLoading(),
      shown: tab.shown,
      touched: tab.touched,
      ...(barrier ? { barrier } : {}),
      ...(tab.ephemeral ? { ephemeral: true } : {}),
    };
  }

  contents(id: string): PageContents | null {
    const tab = this.#tabs.get(id);
    return tab && !tab.view.webContents.isDestroyed() ? tab.view.webContents : null;
  }

  crashed(id: string): boolean {
    return this.#tabs.get(id)?.crashed ?? false;
  }

  setBarrier(id: string, barrier: BrowserBarrier | undefined): void {
    const tab = this.#tabs.get(id);
    if (!tab || tab.barrier === barrier) return;
    tab.barrier = barrier;
    this.#changed(tab);
  }

  /**
   * 开一个智能体的标签或临时标签：放在停放窗口里。地址由调用方加载。`show`（`browser_open` 请界面显示）只对智能体的
   * 非临时标签有效：告诉各个应用窗口哪个标签想显示，窗口自己判断该不该（§9「不抢界面」）。
   */
  create(options: { owner: BrowserTabOwner; ephemeral: boolean; show?: boolean; anonymous?: boolean }): string {
    const anonymous = options.anonymous === true;
    if (anonymous && !options.ephemeral) throw new Error('Anonymous tabs are ephemeral');
    const tab = this.#newTab(options.owner, options.ephemeral, null, anonymous);
    this.#park(tab);
    this.#changed(tab);
    if (options.show && options.owner !== 'user' && !options.ephemeral) {
      const request = { tab: tab.id, conversationId: options.owner.agent };
      for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('baocut:web-show-request', request);
    }
    return tab.id;
  }

  destroy(id: string): void {
    const tab = this.#tabs.get(id);
    if (tab) this.#destroy(tab);
  }

  /**
   * 要读、要截图之前：视图此刻不在绘制（隐藏的视图，或窗口隐藏、最小化、关了）就挪进停放窗口。界面下次显示它时挪回去。
   */
  ensurePainting(id: string): void {
    const tab = this.#tabs.get(id);
    if (!tab || tab.parked || this.#painting(tab)) return;
    this.#park(tab);
  }

  onChange(listener: (id: string) => void): () => void {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  onRemoved(listener: (id: string) => void): () => void {
    this.#removeListeners.add(listener);
    return () => this.#removeListeners.delete(listener);
  }

  /** 主框架换了文档（不是页内导航）：元素编号作废。 */
  onNavigated(listener: (id: string) => void): () => void {
    this.#navigationListeners.add(listener);
    return () => this.#navigationListeners.delete(listener);
  }

  onDownload(listener: (id: string, download: HostDownload) => boolean): () => void {
    this.#downloadListeners.add(listener);
    return () => this.#downloadListeners.delete(listener);
  }

  onPopup(listener: (id: string, url: string) => boolean): () => void {
    this.#popupListeners.add(listener);
    return () => this.#popupListeners.delete(listener);
  }

  agentInput(id: string, active: boolean): void {
    const tab = this.#tabs.get(id);
    if (tab) tab.agentInput = Math.max(0, tab.agentInput + (active ? 1 : -1));
  }

  /**
   * 把智能体的标签显示在一个窗口里。窗口隐藏或最小化时不挪进去，等它回来；之后 `hideFromWindow` 把它挪回停放窗口。
   * 界面经 `baocut:web-adopt` 接过来、再用 `baocut:web-visible` 显示，走的是同一条路（`#adopt` + `#unpark`）。
   */
  showInWindow(id: string, win: BrowserWindow, bounds: { x: number; y: number; width: number; height: number }): void {
    const tab = this.#tabs.get(id);
    if (!tab || tab.owner === 'user' || tab.anonymous || win.isDestroyed()) return;
    this.#adopt(tab, win);
    tab.bounds = bounds;
    tab.visible = true;
    if (win.isVisible() && !win.isMinimized()) this.#unpark(tab);
  }

  /** 智能体的标签不再显示，挪回停放窗口（不销毁）。 */
  hideFromWindow(id: string): void {
    const tab = this.#tabs.get(id);
    if (!tab || tab.owner === 'user') return;
    tab.visible = false;
    if (!tab.parked) this.#park(tab);
    tab.window = null;
  }

  /**
   * 一个窗口接过智能体的标签：先挪回停放窗口（正显示在别的窗口里时从那里拿下来），再记在这个窗口名下，等界面给位置、
   * 要它显示。之后这个窗口的 `baocut:web-*` 请求够得着它，别的窗口够不着。
   */
  #adopt(tab: Tab, win: BrowserWindow): void {
    if (tab.window !== win) {
      this.#park(tab);
      tab.visible = false;
    }
    this.#watchWindow(win);
    tab.window = win;
  }

  /**
   * 网页标注（§9）：选中的元素、选取模式结束、点了徽标只发给显示这个标签的窗口；进出选取模式推一次状态（`picking`）。
   */
  attachAnnotations(annotations: TabAnnotations): void {
    this.#annotations = annotations;
    const send = (id: string, channel: string, body: object, focusUi = false) => {
      const tab = this.#tabs.get(id);
      const win = tab?.window;
      if (!tab || !win || win.isDestroyed()) return;
      // 用户刚在网页视图里点了一下，界面接着藏起视图、显示带输入框的卡片：键盘焦点要回到界面自己的页面，不然打的字进了藏起来的网页。
      // 只在这个窗口本来就是系统层面的焦点窗口时挪（同一窗口里的两个 webContents 之间），不把应用从别的应用后面拉到前面。
      if (focusUi && win.isFocused() && !win.webContents.isDestroyed()) win.webContents.focus();
      win.webContents.send(channel, { id, ...body });
    };
    annotations.onPick((id, event) => send(id, 'baocut:web-pick', event, event.type === 'picked'));
    annotations.onNoteClick((id, event) => send(id, 'baocut:web-note-click', event, true));
    annotations.onPickingChange((id) => {
      const tab = this.#tabs.get(id);
      if (tab) this.#emit(tab);
    });
  }

  /** 应用退出前：关掉所有网页标签，销毁停放窗口，取消智能体的下载并删掉临时目录。 */
  dispose(): void {
    this.#disposed = true;
    this.#freeAnonymous.length = 0;
    for (const tab of [...this.#tabs.values()]) this.#destroy(tab);
    this.parking.dispose();
    clearInterval(this.#sweepTimer);
    for (const run of [...this.#agentRuns]) run.cancel('failed');
    this.#agentDownloads.clear();
  }

  // ---- 内部 ----

  /** 网页分区只配置一次：权限、下载、请求拦截、User-Agent。 */
  #webSession(): Session {
    if (this.#partition) return this.#partition;
    this.#partition = this.#configure(session.fromPartition(WEB_PARTITION));
    return this.#partition;
  }

  /**
   * 匿名标签的分区（§5）：名字不带 `persist:`，只在内存里；同一时刻一个分区只给一个标签。Electron 不能销毁分区，所以分区放进
   * 一个池子重用：标签关掉时清空（`#releaseAnonymous`），清空全部完成才放回空闲表；空闲表空着才新建一个分区。规则与
   * `persist:web` 完全一样（同一个 `#configure`，每个分区只装一次）。
   */
  #anonymousSession(): Session {
    const reused = this.#freeAnonymous.pop();
    if (reused) return reused;
    return this.#configure(session.fromPartition(`baocut-anonymous-${++this.#anonymousCounter}-${Math.random().toString(36).slice(2, 10)}`));
  }

  /**
   * 匿名标签关掉了：清空它的分区（存储、缓存、认证缓存、在途连接、主机名解析缓存），全部成功才放回空闲表；有一步失败就丢掉这个分区，
   * 不再给别的标签用。
   */
  #releaseAnonymous(ses: Session): void {
    void Promise.resolve()
      .then(() => ses.clearStorageData())
      .then(() => ses.clearCache())
      .then(() => ses.clearAuthCache())
      .then(() => (typeof ses.closeAllConnections === 'function' ? ses.closeAllConnections() : undefined))
      .then(() => (typeof ses.clearHostResolverCache === 'function' ? ses.clearHostResolverCache() : undefined))
      .then(
        () => {
          if (!this.#disposed && !this.#freeAnonymous.includes(ses)) this.#freeAnonymous.push(ses);
        },
        () => {},
      );
  }

  /** 给一个网页分区装上规则：权限一律拒绝、下载、每个请求的地址检查、User-Agent。 */
  #configure(ses: Session): Session {
    const appOrigins = this.#appOrigins;
    ses.setPermissionRequestHandler((wc, _permission, callback) => {
      callback(false);
      const tab = this.#byContents(wc);
      if (tab) this.#notice(tab, 'permission');
    });
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', (event, item, wc) => this.#onDownload(event, item, wc));
    // 不带过滤条件：每个请求自己判，挡住网页里对本机服务（包括 Runtime 网关）的子资源与 WebSocket 请求。本机许可按发起请求的标签
    // 页（主视图，不含子窗口）判；找不到标签的（Service Worker 等）不带许可。主框架以外的请求还要标签已提交的页面就在允许的来源上：
    // 刚允许、本机页面还没提交时，标签里旧的外部页面够不着这个来源。主框架被拦在回环地址上（后退、前进、重新加载不经过
    // `will-navigate`）时，标签显示「被拒绝」，用户可以在那里允许。
    ses.webRequest.onBeforeRequest((details, callback) => {
      const tab = details.webContentsId === undefined ? undefined : this.#byViewId(details.webContentsId);
      const allowed = isRequestAllowed(details.url, appOrigins, this.#localAccess(tab, details.resourceType === 'mainFrame'));
      callback({ cancel: !allowed });
      if (!allowed && tab && details.resourceType === 'mainFrame') {
        const check = this.#check(tab, details.url);
        if (!check.ok) this.#blocked(tab, check, details.url);
      }
    });
    ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
    return ses;
  }

  /** 主视图是这个 webContents 的标签（子窗口不算：子窗口不带本机许可）。 */
  #byViewId(id: number): Tab | undefined {
    for (const tab of this.#tabs.values()) if (!tab.view.webContents.isDestroyed() && tab.view.webContents.id === id) return tab;
    return undefined;
  }

  /**
   * 标签此刻的本机许可；受保护的来源每次现取（Runtime 重启后端口会变）。`mainFrame` 为假（子资源、子框架、WebSocket）时，
   * 已提交的页面不在允许的来源上就不带许可。
   */
  #localAccess(tab: Tab | undefined, mainFrame = true): LocalAccess {
    const origin = tab?.localOrigin ?? null;
    const allowed = tab && origin !== null && (mainFrame || committedOrigin(tab.view.webContents) === origin) ? origin : null;
    return { allowed, protectedOrigins: this.#protectedOrigins() };
  }


  /** 这个标签能不能打开这个地址（带它的本机许可）。 */
  #check(tab: Tab, url: unknown): TabUrlCheck {
    return checkTabUrl(url, this.#appOrigins, this.#localAccess(tab));
  }

  /** 用户能在这个标签里允许本机来源：用户开的、不是临时或匿名的。 */
  #canAllowLocal(tab: Tab): boolean {
    return tab.owner === 'user' && !tab.ephemeral && !tab.anonymous;
  }

  /** 推一条「被拒绝」：回环来源在用户能允许时带上 `origin`，界面据此给「在此标签页允许」。 */
  #blocked(tab: Tab, check: Extract<TabUrlCheck, { ok: false }>, url: string): void {
    const origin = check.reason === 'loopback' && check.origin && this.#canAllowLocal(tab) ? check.origin : undefined;
    tab.error = { kind: 'blocked', reason: check.reason, url: clip(url, 2048), ...(origin ? { origin } : {}) };
    this.#emit(tab);
  }

  /**
   * 把页面换成空白页（撤销本机许可、主框架停在没有许可的回环地址上）：文档卸掉，它连着的 WebSocket 一起断。空白页提交后显示 `error`。
   */
  #unload(tab: Tab, error: WebTabState['error']): void {
    tab.localOrigin = null;
    tab.unloadError = error;
    tab.error = error;
    this.#emit(tab);
    tab.view.webContents.loadURL('about:blank').catch(() => {});
  }

  /** 页面所在的标签；子窗口里的页面算开它的那个标签。 */
  #byContents(wc: WebContents | null | undefined): Tab | undefined {
    if (!wc) return undefined;
    for (const tab of this.#tabs.values()) {
      if (tab.view.webContents === wc) return tab;
      if (tab.child && !tab.child.isDestroyed() && tab.child.webContents === wc) return tab;
    }
    return undefined;
  }

  #rendererState(tab: Tab): WebTabState {
    const wc = tab.view.webContents;
    return {
      id: tab.id,
      url: wc.getURL(),
      title: wc.getTitle(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      loading: wc.isLoading(),
      error: tab.error,
      find: tab.find,
      notice: tab.notice,
      localOrigin: tab.localOrigin,
      picking: this.#annotations?.picking(tab.id) ?? false,
      child: tab.child && !tab.child.isDestroyed() ? { host: hostOf(tab.child.webContents.getURL() || tab.childUrl) } : null,
    };
  }

  /** 状态变了：推给显示它的界面，并告诉浏览器宿主。 */
  #emit(tab: Tab): void {
    if (tab.view.webContents.isDestroyed()) return;
    this.#sendState(tab);
    this.#changed(tab);
  }

  #sendState(tab: Tab): void {
    const win = tab.window;
    if (win && !win.isDestroyed() && !tab.view.webContents.isDestroyed()) win.webContents.send('baocut:web-state', this.#rendererState(tab));
  }

  #changed(tab: Tab): void {
    for (const listener of this.#changeListeners) listener(tab.id);
  }

  #notice(tab: Tab, body: NoticeBody | 'popup' | 'permission'): void {
    const next = typeof body === 'string' ? { kind: body } : body;
    tab.notice = { serial: (tab.notice?.serial ?? 0) + 1, ...next } as Notice;
    this.#emit(tab);
  }

  /**
   * 下载开始了（§7「下载」）。地址不过规则的、找不到标签的不下。智能体的动作期间开始的（主框架页面里的，监听者认领）存进临时目录，
   * 交给浏览器宿主；别的算用户的：存进下载目录，提示里带路径。临时标签、没在显示的智能体标签没有用户在看，不下。
   * 都不交给系统浏览器。`setSavePath` 必须在这个事件里同步调用，不然 Electron 弹保存窗口。
   */
  #onDownload(event: Electron.Event, item: DownloadItem, wc: WebContents): void {
    const tab = this.#byContents(wc);
    // 本机许可只给标签的主视图：子窗口里的下载不带。
    const target = tab && wc === tab.view.webContents ? this.#check(tab, item.getURL()) : checkWebUrl(item.getURL(), { appOrigins: this.#appOrigins });
    const filename = safeDownloadName(item.getFilename());
    const run = new AgentDownload(item, filename, clip(target.ok ? target.url : item.getURL(), 8192), this.#agentDownloads);
    const claimed = Boolean(tab && wc === tab.view.webContents && [...this.#downloadListeners].some((listener) => listener(tab.id, run)));
    if (!tab || !target.ok) {
      event.preventDefault();
      run.refuse();
      return;
    }
    if (claimed) {
      this.#agentRuns.add(run);
      void run.done.finally(() => this.#agentRuns.delete(run));
      run.start(event);
      return;
    }
    run.refuse();
    const seen = !tab.ephemeral && (tab.owner === 'user' || (tab.window !== null && !tab.window.isDestroyed()));
    if (!seen) {
      event.preventDefault();
      return;
    }
    const dir = this.#popups.allow(tab.id, Date.now()) ? this.#downloadsDirectory() : null;
    let file: string | null = null;
    if (dir) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        file = uniqueDownloadPath(dir, filename, this.#userDownloadPaths);
      } catch {
        file = null;
      }
    }
    if (!file) {
      event.preventDefault();
      this.#notice(tab, { kind: 'download-failed', filename });
      return;
    }
    const saved = file;
    this.#userDownloadPaths.add(saved);
    item.setSavePath(saved);
    this.#notice(tab, { kind: 'downloading', filename: path.basename(saved) });
    item.once('done', (_event, state) => {
      this.#userDownloadPaths.delete(saved);
      if (this.#tabs.get(tab.id) !== tab) return;
      if (state === 'completed') this.#notice(tab, { kind: 'downloaded', filename: path.basename(saved), path: saved });
      else this.#notice(tab, { kind: 'download-failed', filename: path.basename(saved) });
    });
  }

  #applyDevice(tab: Tab): void {
    const wc = tab.view.webContents;
    if (!tab.ready) return;
    if (!tab.device) {
      if (tab.emulating) wc.disableDeviceEmulation();
      tab.emulating = false;
      return;
    }
    const size = tab.device;
    const scale = Math.min(1, tab.bounds.width / size.width, tab.bounds.height / size.height);
    if (scale <= 0) return;
    wc.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: size, viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 1, viewSize: size, scale });
    tab.emulating = true;
  }

  /** 视图此刻在一个看得见的窗口里绘制。 */
  #painting(tab: Tab): boolean {
    if (tab.parked) return true;
    const win = tab.window;
    return Boolean(win && !win.isDestroyed() && win.isVisible() && !win.isMinimized() && tab.visible);
  }

  #detachFromWindow(tab: Tab): void {
    const win = tab.window;
    if (!tab.parked && win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(tab.view);
      } catch {
        // 窗口已经在销毁。
      }
    }
  }

  #park(tab: Tab): void {
    if (tab.parked) return;
    // 选取模式只在用户看得见的标签上：挪去停放就结束。
    void this.#annotations?.pickStop(tab.id, 'stopped');
    this.#detachFromWindow(tab);
    tab.parked = this.parking.park(tab.view);
  }

  /** 从停放窗口挪回所在的窗口（只往看得见的窗口里挪），按界面给的位置与可见性摆好。 */
  #unpark(tab: Tab): void {
    const win = tab.window;
    if (!tab.parked || !win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    this.parking.release(tab.view);
    tab.parked = false;
    win.contentView.addChildView(tab.view);
    tab.view.setBounds(tab.bounds);
    tab.view.setVisible(tab.visible);
  }

  #destroy(tab: Tab): void {
    if (!this.#tabs.delete(tab.id)) return;
    this.#popups.forget(tab.id);
    if (tab.parked) this.parking.release(tab.view);
    else this.#detachFromWindow(tab);
    tab.parked = false;
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close();
    // 子窗口跟着标签走（页面的离开确认拦不住）。
    const child = tab.child;
    tab.child = null;
    if (child && !child.isDestroyed()) child.destroy();
    // 匿名标签的分区清空后放回池子（`#releaseAnonymous`）。
    if (tab.anonymous) this.#releaseAnonymous(tab.session);
    for (const listener of this.#removeListeners) listener(tab.id);
  }

  /**
   * 窗口关掉、界面重新加载或崩溃时：它开的用户标签没人管了，一并销毁；显示在它里面的智能体标签挪回停放窗口。
   * 窗口隐藏或最小化时：显示在里面的智能体标签挪回停放窗口；回来时，界面要显示的标签挪回去。
   */
  #watchWindow(win: BrowserWindow): void {
    if (this.#watchedWindows.has(win)) return;
    this.#watchedWindows.add(win);
    const release = () => {
      for (const tab of [...this.#tabs.values()]) {
        if (tab.window !== win) continue;
        if (tab.owner === 'user') this.#destroy(tab);
        else {
          this.#park(tab);
          tab.window = null;
          tab.visible = false;
        }
      }
    };
    win.on('closed', release);
    win.webContents.on('did-navigate', release);
    win.webContents.on('render-process-gone', release);
    const away = () => {
      for (const tab of this.#tabs.values()) if (tab.window === win && tab.owner !== 'user') this.#park(tab);
    };
    const back = () => {
      for (const tab of this.#tabs.values()) if (tab.window === win && tab.visible) this.#unpark(tab);
    };
    win.on('hide', away);
    win.on('minimize', away);
    win.on('show', back);
    win.on('restore', back);
  }

  /** 只认窗口主框架里的界面发来的请求；网页视图（没有预加载脚本）和子框架都不行。 */
  #ownerOf(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindow | null {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.webContents !== event.sender) return null;
    if (!event.senderFrame || event.senderFrame.parent !== null) return null;
    return win;
  }

  /** 界面只够得着自己窗口里的用户标签。 */
  #tabOf(event: IpcMainEvent | IpcMainInvokeEvent, id: unknown): Tab | null {
    const win = this.#ownerOf(event);
    if (!win || !isWebTabId(id)) return null;
    const tab = this.#tabs.get(id);
    return tab && tab.window === win && !tab.view.webContents.isDestroyed() ? tab : null;
  }

  #newTab(owner: BrowserTabOwner, ephemeral: boolean, win: BrowserWindow | null, anonymous = false): Tab {
    const ses = anonymous ? this.#anonymousSession() : this.#webSession();
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        nodeIntegrationInWorker: false,
        webviewTag: false,
        safeDialogs: true,
        navigateOnDragDrop: false,
        spellcheck: false,
        // 智能体与临时标签：页面的对话框当场关掉，不弹原生窗口（停放窗口上弹出来的会抢走应用的焦点）；宿主经 CDP 记下（§7）。
        disableDialogs: owner !== 'user',
        // 页面加载不抢焦点：不关的话用户正在会话输入框里打的字会打进页面（§7）。
        focusOnNavigation: false,
        // 智能体要在后台读、截图（§10）。
        backgroundThrottling: false,
      },
    });
    const tab: Tab = {
      id: `web_${++this.#counter}_${Math.random().toString(36).slice(2, 10)}`,
      owner,
      ephemeral,
      anonymous,
      session: ses,
      createdAt: Date.now(),
      window: win,
      view,
      parked: false,
      visible: false,
      shown: false,
      touched: false,
      agentInput: 0,
      crashed: false,
      barrier: undefined,
      zoom: 100,
      error: null,
      ready: false,
      emulating: false,
      device: null,
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      find: { query: '', active: 0, matches: 0 },
      findRequest: 0,
      notice: null,
      localOrigin: null,
      unloadError: null,
      child: null,
      childUrl: '',
    };
    this.#tabs.set(tab.id, tab);
    this.#wire(tab, view.webContents);
    return tab;
  }

  #wire(tab: Tab, wc: WebContents): void {
    const appOrigins = this.#appOrigins;
    // 页面想另开窗口（§7，三种）：智能体的动作引出的不开、交给宿主记进结果；用户点出来的普通链接请界面开成新的网页标签；
    // 带窗口特性、命名目标或表单提交的（第三方登录）开成一个子窗口。地址不过规则的什么都不开；弹得太密的拦下并提示。
    wc.setWindowOpenHandler((details) => {
      const target = checkWebUrl(details.url, { appOrigins });
      if (!target.ok) {
        // 允许过本机来源的页面里点出来的本机链接：请界面开成新标签（新标签不继承许可，在那里重新询问）。别的不开。
        const local = target.reason === 'loopback' && tab.localOrigin !== null && !tab.ephemeral && popupKind(details) === 'tab';
        const win = tab.window;
        if (local && win && !win.isDestroyed() && this.#newTabWindows.has(win.webContents) && this.#popups.allow(tab.id, Date.now())) {
          const url = checkWebUrl(details.url, { appOrigins, allowLoopback: true });
          if (url.ok) win.webContents.send('baocut:web-new-tab', { id: tab.id, url: url.url });
        }
        return { action: 'deny' };
      }
      if ([...this.#popupListeners].some((listener) => listener(tab.id, target.url))) return { action: 'deny' };
      // 临时标签（含匿名的）不显示给用户：不开、不提示。
      if (tab.ephemeral) return { action: 'deny' };
      if (!this.#popups.allow(tab.id, Date.now())) {
        this.#notice(tab, 'popup');
        return { action: 'deny' };
      }
      const win = tab.window;
      if (popupKind(details) === 'tab') {
        if (win && !win.isDestroyed() && this.#newTabWindows.has(win.webContents)) win.webContents.send('baocut:web-new-tab', { id: tab.id, url: target.url });
        else this.#notice(tab, 'popup');
        return { action: 'deny' };
      }
      // 子窗口：标签要正显示在一个窗口里（用户看得见它，才会是用户点的）；同时只留一个。
      if (!win || win.isDestroyed() || (tab.child && !tab.child.isDestroyed())) {
        this.#notice(tab, 'popup');
        return { action: 'deny' };
      }
      return {
        action: 'allow',
        outlivesOpener: false,
        overrideBrowserWindowOptions: {
          show: this.#showChildWindows,
          title: childWindowTitle(target.url, ''),
          autoHideMenuBar: true,
          webPreferences: {
            // 分区跟开它的页面一样（Electron 子窗口沿用开它的页面的分区）；其余写明，不靠继承。
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            nodeIntegrationInWorker: false,
            webviewTag: false,
            safeDialogs: true,
            navigateOnDragDrop: false,
            spellcheck: false,
          },
        },
      };
    });
    wc.on('did-create-window', (child, details) => this.#wireChild(tab, child, details?.url ?? ''));
    // 网页自己发起的导航与重定向：主框架按规则判，拒绝时停下并推一条「被拒绝」状态。子框架交给请求拦截。
    const guard = (details: Electron.Event<{ url: string; isMainFrame: boolean }>): void => {
      if (!details.isMainFrame) return;
      const check = this.#check(tab, details.url);
      if (check.ok) return;
      details.preventDefault();
      this.#blocked(tab, check, details.url);
    };
    wc.on('will-navigate', (details) => guard(details));
    wc.on('will-redirect', (details) => guard(details));
    wc.on('found-in-page', (_event, result) => {
      if (result.requestId !== tab.findRequest) return;
      tab.find = { ...tab.find, active: result.activeMatchOrdinal, matches: result.matches };
      this.#emit(tab);
    });
    wc.on('before-input-event', (event, input) => {
      // 选取模式里 Esc 退出，不进页面（按下与抬起都拦）。
      if (input.key === 'Escape' && tab.agentInput === 0 && this.#annotations?.picking(tab.id)) {
        event.preventDefault();
        if (input.type === 'keyDown') void this.#annotations.pickStop(tab.id, 'escape');
        return;
      }
      // 宿主发的按键只进页面，不当成应用的快捷键。
      if (input.type !== 'keyDown' || tab.agentInput > 0) return;
      const win = tab.window;
      if (!win || win.isDestroyed()) return;
      const action = nativeWebShortcut(input, process.platform === 'darwin');
      if (!action) return;
      event.preventDefault();
      win.webContents.focus();
      win.webContents.send('baocut:web-shortcut', { id: tab.id, action });
    });
    wc.on('input-event', (_event, input) => {
      if (tab.touched || tab.agentInput > 0 || !TOUCH_INPUTS.has(input.type)) return;
      tab.touched = true;
      this.#changed(tab);
    });
    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      tab.ready = false;
      tab.barrier = undefined;
      for (const listener of this.#navigationListeners) listener(tab.id);
    });
    wc.on('dom-ready', () => {
      tab.ready = true;
      tab.crashed = false;
      this.#applyDevice(tab);
      this.#emit(tab);
      // 重新加载、换页后回到标注过的网址：重画徽标。
      this.#annotations?.pageReady(tab.id);
    });
    wc.on('did-start-loading', () => this.#emit(tab));
    wc.on('did-stop-loading', () => this.#emit(tab));
    wc.on('did-navigate', () => {
      // 本机许可（#146）：主框架换到别的来源就没了；停在回环地址上却没有这个来源的许可（缓存里恢复的页面等绕过了请求拦截）时，换成空白页。
      const committed = wc.getURL();
      let loopback: URL | null = null;
      try {
        const url = new URL(committed);
        if ((url.protocol === 'http:' || url.protocol === 'https:') && isLoopbackHost(url.hostname)) loopback = url;
      } catch {
        loopback = null;
      }
      if (loopback) {
        const check = this.#check(tab, committed);
        if (!check.ok) {
          this.#unload(tab, { kind: 'blocked', reason: check.reason, url: clip(committed, 2048), ...(check.reason === 'loopback' && check.origin && this.#canAllowLocal(tab) ? { origin: check.origin } : {}) });
          return;
        }
      } else tab.localOrigin = null;
      // 缩放按来源记在分区里：换了站点要把这个标签的缩放重新放上去。
      wc.setZoomFactor(tab.zoom / 100);
      this.#applyDevice(tab);
      tab.findRequest = 0;
      tab.find = { query: '', active: 0, matches: 0 };
      tab.error = tab.unloadError;
      tab.unloadError = null;
      this.#emit(tab);
    });
    wc.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
      if (!isMainFrame) return;
      this.#emit(tab);
      this.#annotations?.pageReady(tab.id);
    });
    wc.on('page-title-updated', () => this.#emit(tab));
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      // -3（ERR_ABORTED）是停止、被拦下或换了导航，不算失败；-20（ERR_BLOCKED_BY_CLIENT）是请求拦截拦下的，已经推过「被拒绝」。
      if (!isMainFrame || code === -3) return;
      if (code === -20 && tab.error?.kind === 'blocked') return;
      tab.error = { kind: 'failed', code, description, url };
      this.#emit(tab);
    });
    wc.on('render-process-gone', () => {
      tab.error = { kind: 'crashed' };
      tab.crashed = true;
      this.#emit(tab);
    });
    // 页面自己关掉（或被别处销毁）时把记录也去掉。
    wc.once('destroyed', () => {
      if (this.#tabs.get(tab.id) === tab) this.#destroy(tab);
    });
  }

  /**
   * 页面开出的子窗口（§7）：与标签同一个分区（请求规则、权限、下载跟着分区走）、同样的沙箱；里面再弹的一律拒绝；导航按同样的规则；
   * 标题前写主机名；`window.opener` 留着，登录页好回传；标签没了它也关掉。
   */
  #wireChild(tab: Tab, child: BrowserWindow, url: string): void {
    if (tab.child && tab.child !== child && !tab.child.isDestroyed()) {
      child.destroy();
      return;
    }
    tab.child = child;
    tab.childUrl = url;
    // 界面在标签上显示「登录窗口开着」（`child.host` 跟着它换页），关掉后去掉。
    this.#emit(tab);
    const appOrigins = this.#appOrigins;
    const wc = child.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guard = (details: Electron.Event<{ url: string; isMainFrame: boolean }>): void => {
      if (details.isMainFrame && !checkWebUrl(details.url, { appOrigins }).ok) details.preventDefault();
    };
    wc.on('will-navigate', (details) => guard(details));
    wc.on('will-redirect', (details) => guard(details));
    const retitle = () => {
      if (!child.isDestroyed()) child.setTitle(childWindowTitle(wc.getURL(), wc.getTitle()));
    };
    child.on('page-title-updated', (event) => {
      event.preventDefault();
      retitle();
    });
    wc.on('did-navigate', () => {
      retitle();
      if (this.#tabs.get(tab.id) === tab) this.#emit(tab);
    });
    child.once('closed', () => {
      if (tab.child !== child) return;
      tab.child = null;
      if (this.#tabs.get(tab.id) === tab) this.#emit(tab);
    });
  }

  /** 注册界面的 `baocut:web-*` IPC。 */
  installIpc(): void {
    const appOrigins = this.#appOrigins;
    // 界面挂上、摘掉 `web.onNewTab`。只认窗口主框架的界面；界面重新加载时作废，等它再挂。
    ipcMain.on('baocut:web-new-tab-listening', (event, listening: unknown) => {
      const win = this.#ownerOf(event);
      if (!win) return;
      const wc = win.webContents;
      if (listening === true) this.#newTabWindows.add(wc);
      else this.#newTabWindows.delete(wc);
      if (!this.#newTabWatched.has(wc)) {
        this.#newTabWatched.add(wc);
        wc.on('did-start-navigation', (details) => {
          if (details.isMainFrame && !details.isSameDocument) this.#newTabWindows.delete(wc);
        });
      }
    });
    ipcMain.handle('baocut:web-create', (event) => {
      const win = this.#ownerOf(event);
      if (!win) throw new Error(M.webCreateNotWindow);
      const own = [...this.#tabs.values()].filter((t) => t.window === win && t.owner === 'user').length;
      if (own >= MAX_TABS_PER_WINDOW) throw new Error(M.webTooManyTabs);
      this.#watchWindow(win);
      const tab = this.#newTab('user', false, win);
      tab.view.setVisible(false);
      tab.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      win.contentView.addChildView(tab.view);
      this.#changed(tab);
      return tab.id;
    });

    ipcMain.handle('baocut:web-navigate', (event, id: unknown, url: unknown) => {
      const tab = this.#tabOf(event, id);
      if (!tab) throw new Error(M.webTabMissing);
      // 主进程的 loadURL 不经过 will-navigate：这里是一道门，分区的请求拦截是另一道。
      const check = this.#check(tab, url);
      if (!check.ok) {
        this.#blocked(tab, check, typeof url === 'string' ? url : '');
        return { ok: false, reason: check.reason };
      }
      tab.error = null;
      // 失败由 did-fail-load 报给界面；这里不再抛。
      tab.view.webContents.loadURL(check.url).catch(() => {});
      return check;
    });

    const onTab = (channel: string, act: (tab: Tab, value: unknown) => void): void => {
      ipcMain.on(channel, (event, id: unknown, value: unknown) => {
        const tab = this.#tabOf(event, id);
        if (tab) act(tab, value);
      });
    };

    // 本机网页（#146）：用户在「被拒绝」里点了「在此标签页允许」。只认用户开的、不是临时或匿名的标签，且它此刻正拦在一个可以允许的
    // 回环来源上；允许的来源取主进程记下的那个，不收界面传来的值。允许后打开被拦下的地址。
    ipcMain.handle('baocut:web-allow-local', (event, id: unknown) => {
      const tab = this.#tabOf(event, id);
      if (!tab) throw new Error(M.webTabMissing);
      const error = tab.error;
      if (!this.#canAllowLocal(tab) || error?.kind !== 'blocked' || error.reason !== 'loopback' || !error.origin) return false;
      const check = checkTabUrl(error.url, appOrigins, { allowed: error.origin, protectedOrigins: this.#protectedOrigins() });
      if (!check.ok) return false;
      tab.localOrigin = error.origin;
      tab.error = null;
      tab.unloadError = null;
      this.#emit(tab);
      tab.view.webContents.loadURL(check.url).catch(() => {});
      return true;
    });
    // 撤销允许：页面换成空白页，显示「被拒绝」（可以再允许）。
    onTab('baocut:web-revoke-local', (tab) => {
      const origin = tab.localOrigin;
      if (!origin) return;
      const url = tab.view.webContents.getURL();
      const onOrigin = (() => {
        try {
          return new URL(url).origin === origin;
        } catch {
          return false;
        }
      })();
      this.#unload(tab, { kind: 'blocked', reason: 'loopback', url: clip(onOrigin ? url : `${origin}/`, 2048), origin });
    });

    onTab('baocut:web-back', (tab) => { if (tab.view.webContents.navigationHistory.canGoBack()) tab.view.webContents.navigationHistory.goBack(); });
    onTab('baocut:web-forward', (tab) => { if (tab.view.webContents.navigationHistory.canGoForward()) tab.view.webContents.navigationHistory.goForward(); });
    onTab('baocut:web-reload', (tab, ignoreCache) => {
      tab.error = null;
      if (ignoreCache === true) tab.view.webContents.reloadIgnoringCache();
      else tab.view.webContents.reload();
    });
    onTab('baocut:web-find', (tab, raw) => {
      const request = parseFindRequest(raw);
      if (!request || !tab.ready) return;
      tab.find = { query: request.query, active: 0, matches: 0 };
      tab.findRequest = tab.view.webContents.findInPage(request.query, { forward: request.forward, findNext: !request.next });
      this.#emit(tab);
    });
    onTab('baocut:web-find-stop', (tab) => {
      if (tab.findRequest) tab.view.webContents.stopFindInPage('clearSelection');
      tab.findRequest = 0;
      tab.find = { query: '', active: 0, matches: 0 };
      this.#emit(tab);
    });
    onTab('baocut:web-viewport', (tab, raw) => {
      if (raw !== null) {
        const size = parseDeviceSize(raw);
        if (!size) return;
        tab.device = size;
      } else tab.device = null;
      this.#applyDevice(tab);
    });
    onTab('baocut:web-stop', (tab) => tab.view.webContents.stop());
    onTab('baocut:web-zoom', (tab, value) => {
      const zoom = clampZoom(value);
      if (zoom === null) return;
      tab.zoom = zoom;
      tab.view.webContents.setZoomFactor(zoom / 100);
    });
    onTab('baocut:web-bounds', (tab, value) => {
      const bounds = parseBounds(value);
      if (!bounds) return;
      tab.bounds = bounds;
      // 停放着的视图按停放窗口的大小排版，回到窗口时再用这个位置。
      if (!tab.parked) tab.view.setBounds(bounds);
      this.#applyDevice(tab);
    });
    onTab('baocut:web-visible', (tab, value) => {
      if (typeof value !== 'boolean') return;
      // 智能体的标签藏起来就回停放窗口：在窗口里藏着的视图不绘制，读与截图都要它照常绘制。
      if (tab.owner !== 'user' && !value) {
        tab.visible = false;
        this.#park(tab);
        return;
      }
      tab.visible = value;
      if (!value) void this.#annotations?.pickStop(tab.id, 'stopped');
      if (value) {
        tab.view.webContents.setZoomFactor(tab.zoom / 100);
        this.#applyDevice(tab);
        if (!tab.shown) {
          tab.shown = true;
          this.#changed(tab);
        }
        // 接过来的智能体标签在界面订阅之前就推过一次状态：显示时再推一次。
        if (tab.owner !== 'user') this.#sendState(tab);
      }
      // 借去停放的标签：界面要显示它时挪回窗口（窗口看不见时等它回来）；要隐藏时留在停放窗口里，反正看不见。
      if (tab.parked) {
        if (value) this.#unpark(tab);
        return;
      }
      tab.view.setVisible(value);
    });
    onTab('baocut:web-destroy', (tab) => this.#destroy(tab));

    // 界面在标签条里显示智能体开的标签：接过现成的视图。只给主框架的界面；标签要在、归智能体、不是临时标签。
    ipcMain.handle('baocut:web-adopt', (event, id: unknown) => {
      const win = this.#ownerOf(event);
      if (!win || !isWebTabId(id)) throw new Error(M.webTabMissing);
      const tab = this.#tabs.get(id);
      if (!tab || tab.view.webContents.isDestroyed() || tab.owner === 'user' || tab.ephemeral || tab.anonymous) throw new Error(M.webTabMissing);
      this.#adopt(tab, win);
      this.#emit(tab);
      return tab.id;
    });
    // 不再显示（换了标签、功能区收起、换了会话、标签视图卸载）：挪回停放窗口，不销毁。只认这个窗口接过的智能体标签。
    onTab('baocut:web-release', (tab) => {
      if (tab.owner !== 'user') this.hideFromWindow(tab.id);
    });

    // ---- 网页标注（§9）：只认显示这个标签的窗口；选取模式还要标签此刻显示着、不是临时或匿名的。 ----
    const annotated = (event: IpcMainInvokeEvent, id: unknown): { tab: Tab; annotations: TabAnnotations } => {
      const tab = this.#tabOf(event, id);
      const annotations = this.#annotations;
      if (!tab || !annotations) throw new Error(M.webTabMissing);
      return { tab, annotations };
    };
    ipcMain.handle('baocut:web-pick-start', async (event, id: unknown) => {
      const { tab, annotations } = annotated(event, id);
      const win = tab.window;
      const shown = !tab.parked && tab.visible && win !== null && !win.isDestroyed() && win.isVisible() && !win.isMinimized();
      // 本机网页只供用户使用（#146）：不标注，标注会交给智能体。
      if (!shown || tab.ephemeral || tab.anonymous || tab.crashed || !tab.ready || tab.localOrigin !== null) throw new Error(M.webPickUnavailable);
      try {
        await annotations.pickStart(tab.id);
      } catch {
        throw new Error(M.webPickUnavailable);
      }
    });
    ipcMain.handle('baocut:web-pick-stop', async (event, id: unknown) => {
      const { tab, annotations } = annotated(event, id);
      await annotations.pickStop(tab.id, 'stopped');
    });
    ipcMain.handle('baocut:web-notes-set', async (event, id: unknown, raw: unknown) => {
      const { tab, annotations } = annotated(event, id);
      const notes = parseNotes(raw);
      if (!notes) throw new Error(M.webTabMissing);
      await annotations.notesSet(tab.id, notes).catch(() => {
        // 页面在换文档：dom-ready 时按存下的列表重画。
      });
    });
    ipcMain.handle('baocut:web-note-reveal', async (event, id: unknown, noteId: unknown) => {
      const { tab, annotations } = annotated(event, id);
      if (typeof noteId !== 'string' || noteId.length === 0 || noteId.length > NOTE_LIMITS.noteId) return false;
      return annotations.noteReveal(tab.id, noteId).catch(() => false);
    });
    // 用户点了「登录窗口」：把子窗口显示出来并给它焦点（是用户要的，所以抢焦点）。
    ipcMain.handle('baocut:web-child-focus', (event, id: unknown) => {
      const tab = this.#tabOf(event, id);
      const child = tab?.child;
      if (!child || child.isDestroyed()) return;
      if (child.isMinimized()) child.restore();
      child.show();
      child.focus();
    });

    ipcMain.handle('baocut:web-clear-data', async (event) => {
      if (!this.#ownerOf(event)) throw new Error(M.webClearNotWindow);
      const ses = this.#webSession();
      await ses.clearStorageData();
      await ses.clearCache();
      await ses.clearAuthCache();
    });

    // 界面主动「在浏览器中打开」：只收 http/https，去掉账号密码；本机地址（用户自己的开发服务器）可以交给系统浏览器。
    ipcMain.handle('baocut:open-external', async (event, url: unknown) => {
      if (!this.#ownerOf(event)) throw new Error(M.webOpenNotWindow);
      const target = checkWebUrl(url, { allowLoopback: true });
      if (!target.ok) throw new Error(M.webOpenScheme);
      await shell.openExternal(target.url);
    });
  }
}

/** 建网页标签表并注册界面的 IPC。浏览器宿主拿返回的对象开、读、关标签。 */
export function installWebTabs(options: WebTabsOptions): WebTabs {
  const tabs = new WebTabs(options);
  tabs.installIpc();
  return tabs;
}

/**
 * 智能体的动作引出的一次下载（§7「下载」）：网页标签表在 `will-download` 里建好交给监听者；认领了才 `start`（存进临时目录里它自己的
 * 文件夹）。超过 `BROWSER_LIMITS.downloadBytes`（先看总大小，再看收到的字节）以 `too-large` 取消。没存成的删掉文件夹。
 */
class AgentDownload implements HostDownload {
  readonly filename: string;
  readonly url: string;
  readonly done: Promise<BrowserDownloadRecord>;
  readonly #item: DownloadItem;
  readonly #dir: AgentDownloadDir;
  #resolve!: (record: BrowserDownloadRecord) => void;
  #reason: NonNullable<BrowserDownloadRecord['error']> | null = null;
  #started = false;
  #settled = false;
  #file: string | null = null;

  constructor(item: DownloadItem, filename: string, url: string, dir: AgentDownloadDir) {
    this.#item = item;
    this.#dir = dir;
    this.filename = filename;
    this.url = url;
    this.done = new Promise((resolve) => (this.#resolve = resolve));
  }

  cancel(reason: NonNullable<BrowserDownloadRecord['error']>): void {
    if (this.#settled || this.#reason) return;
    this.#reason = reason;
    if (this.#started) this.#item.cancel();
  }

  /** 没人认领、或不下的：结束掉（没人等它）。 */
  refuse(): void {
    this.#settle({ error: 'failed' });
  }

  start(event: Electron.Event): void {
    if (this.#reason) {
      event.preventDefault();
      this.#settle({ error: this.#reason });
      return;
    }
    try {
      this.#file = this.#dir.reserve(this.filename);
    } catch {
      event.preventDefault();
      this.#settle({ error: 'failed' });
      return;
    }
    this.#started = true;
    this.#item.setSavePath(this.#file);
    const limit = BROWSER_LIMITS.downloadBytes;
    this.#item.on('updated', () => {
      if (this.#item.getReceivedBytes() > limit) this.cancel('too-large');
    });
    this.#item.once('done', (_event, state) => {
      const bytes = this.#item.getReceivedBytes();
      if (state === 'completed' && !this.#reason && bytes <= limit && this.#file) {
        this.#settle({ path: this.#file, bytes });
        return;
      }
      if (this.#file) {
        try {
          this.#dir.discard(this.#file);
        } catch {
          // 留给 24 小时的清理。
        }
      }
      this.#settle({ error: this.#reason ?? (bytes > limit ? 'too-large' : 'failed') });
    });
    // 总大小已知且超了：当场取消（监听先装好，`done` 才接得住）。
    if (this.#item.getTotalBytes() > limit) this.cancel('too-large');
  }

  #settle(outcome: Pick<BrowserDownloadRecord, 'path' | 'bytes' | 'error'>): void {
    if (this.#settled) return;
    this.#settled = true;
    this.#resolve({ filename: this.filename, url: this.url, ...outcome });
  }
}
