import { BROWSER_LIMITS, type BrowserDialogRecord, type BrowserDownloadRecord } from '@baocut/protocol';
import { MAX_DIALOGS, dialogHandling, dialogRecord, isDialogType } from './actions.ts';

/**
 * 一个动作期间页面弹出的东西（docs/design/browser/browser-design.md §7「页面对话框不阻塞」「卡住了怎么说」）：
 * 对话框、选文件、下载。
 *
 * 对话框的应答不进标签的命令队列：`Page.javascriptDialogOpening` 来的时候引出它的那次点击还没返回，排进队列就互相等。
 * 这里直接在调试器的 `message` 事件里应答。
 *
 * - 智能体与临时标签开了 `disableDialogs`：Electron 当场关掉对话框（`alert` 返回、`confirm` 为假），不弹原生窗口、
 *   不抢焦点，CDP 照样报一条。`onDialog: 'accept'` 时 `confirm` 的真值靠宿主在主世界里换掉的 `confirm`（`EXPR_ACCEPT_CONFIRM`）。
 * - 用户开的标签用原生对话框：宿主经 `Page.handleJavaScriptDialog` 应答，页面就不卡了；Electron 弹出的那个原生窗口
 *   不会跟着关掉（2026-11-28 macOS 实测），要用户点掉。
 * - `prompt`：Electron 不支持，页面里调用时直接返回，CDP 不报，这里也就不记。
 * - 离开页面的确认不弹窗：Electron 发 `will-prevent-unload`，不处理就留在原页（取消）；`accept` 时宿主 `preventDefault()` 放行。
 * - 没有动作在进行时弹的对话框这里不管：智能体的标签上 Electron 已经按取消关掉了（页面不会卡住），记录丢掉，不挂到下一个动作上；
 *   用户的标签上那是用户自己的对话框，由用户回答。
 * - 选文件：动作期间开着 `Page.setInterceptFileChooserDialog`，原生的选文件窗口不弹，记成 `blocked`。
 * - 下载：动作期间开始的由宿主认领（`markDownload`），网页标签表把它存进应用的临时目录；至多 `downloadsPerAction` 个，多的取消。
 *   动作做完时在剩下的时限里等它们下完，作为结果的 `downloads`（`HostDownload`）。不再记成 `blocked`。
 * - 另开窗口（`target="_blank"`、`window.open`）：网页标签照旧不开；动作期间网页标签表把过了 `checkWebUrl` 的地址交过来
 *   （`markPopup`），不同的至多记 `MAX_POPUPS` 个，作为结果的 `popups`；也不发「拦下了弹窗」的提示。
 */

/** 一个动作的结果里最多报几个另开窗口的地址（契约 `popups`）。 */
export const MAX_POPUPS = 5;

export interface DialogDebugger {
  on(event: 'message', listener: (event: unknown, method: string, params: Record<string, unknown>) => void): unknown;
  removeListener(event: 'message', listener: (event: unknown, method: string, params: Record<string, unknown>) => void): unknown;
  sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

export interface ScopeOptions {
  /** 动作带 `onDialog: 'accept'`。 */
  accept: boolean;
  /** 标签用原生对话框（用户开的标签）。 */
  nativeDialogs: boolean;
  /** 动作开始时主框架的来源（判断换掉的 `confirm` 有没有管到弹窗的那个框架）。 */
  mainOrigin: string | null;
}

/**
 * 一次下载（网页标签表建的）：`done` 在下完、失败或取消时给出契约里的记录；`cancel` 让它以给定的原因结束。
 */
export interface HostDownload {
  readonly filename: string;
  readonly url: string;
  readonly done: Promise<BrowserDownloadRecord>;
  cancel(reason: NonNullable<BrowserDownloadRecord['error']>): void;
}

export class ActionScope {
  readonly options: ScopeOptions;
  readonly dialogs: BrowserDialogRecord[] = [];
  blocked: 'file-chooser' | null = null;
  readonly popups: string[] = [];
  readonly downloads: HostDownload[] = [];

  constructor(options: ScopeOptions) {
    this.options = options;
  }
}

/** 一个标签的调试器上的监听：同一时刻至多一个进行中的动作（标签的命令队列保证）。 */
export class DialogWatch {
  readonly #debugger: DialogDebugger;
  #scope: ActionScope | null = null;
  readonly #listener = (_event: unknown, method: string, params: Record<string, unknown>) => this.#onMessage(method, params);

  constructor(dbg: DialogDebugger) {
    this.#debugger = dbg;
    dbg.on('message', this.#listener);
  }

  get scope(): ActionScope | null {
    return this.#scope;
  }

  begin(options: ScopeOptions): ActionScope {
    this.#scope = new ActionScope(options);
    return this.#scope;
  }

  end(scope: ActionScope): void {
    if (this.#scope === scope) this.#scope = null;
  }

  /**
   * 下载开始了：动作期间的算这个动作的，交回真（网页标签表就存进临时目录，不当成用户的下载）。超过 `downloadsPerAction` 个的
   * 也认领，但当场取消、不报。
   */
  markDownload(download: HostDownload): boolean {
    const scope = this.#scope;
    if (!scope) return false;
    if (scope.downloads.length < BROWSER_LIMITS.downloadsPerAction) scope.downloads.push(download);
    else download.cancel('failed');
    return true;
  }

  /** 页面想另开窗口：动作期间的记下（去重，至多 `MAX_POPUPS` 个），交回真（网页标签表就不再提示用户）。 */
  markPopup(url: string): boolean {
    const scope = this.#scope;
    if (!scope) return false;
    if (scope.popups.length < MAX_POPUPS && !scope.popups.includes(url)) scope.popups.push(url);
    return true;
  }

  dispose(): void {
    this.#debugger.removeListener('message', this.#listener);
    this.#scope = null;
  }

  #onMessage(method: string, params: Record<string, unknown>): void {
    const scope = this.#scope;
    if (!scope) return;
    if (method === 'Page.javascriptDialogOpening') {
      const type = params.type;
      if (!isDialogType(type)) return;
      const handled = dialogHandling(type, typeof params.url === 'string' ? params.url : undefined, scope.options);
      if (scope.dialogs.length < MAX_DIALOGS) scope.dialogs.push(dialogRecord(type, params.message, handled));
      // 原生对话框要应答才会放开页面；`disableDialogs` 的标签上已经关了，离开页面的确认走 `will-prevent-unload`。
      if (scope.options.nativeDialogs && type !== 'beforeunload') {
        this.#debugger.sendCommand('Page.handleJavaScriptDialog', { accept: handled === 'accepted' }).catch(() => {});
      }
    } else if (method === 'Page.fileChooserOpened') {
      scope.blocked ??= 'file-chooser';
    }
  }
}
