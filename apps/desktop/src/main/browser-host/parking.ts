import { BaseWindow, type BaseWindowConstructorOptions, type View } from 'electron';

/**
 * 停放窗口（docs/design/browser/browser-design.md §10）：智能体用得到、又没在显示的网页视图放在这里，照常排版、绘制，可读、可截图。
 *
 * - 无边框、透明、不透明度 0、不能聚焦、不接鼠标、不进任务栏与调度中心，`showInactive` 显示（不抢焦点）。视图按 1280 × 800 摆。
 * - 用 `BaseWindow`：它没有自己的页面，`BrowserWindow.getAllWindows()` 也不数它，所以界面的广播、对话框的父窗口、
 *   「还有没有窗口」的判断都碰不到它。Electron 的 `window-all-closed` 仍然数它：应用窗口都关了而它还在时，由 `app-main.ts`
 *   代发（`onAllAppWindowsClosed`），应用退出前销毁它。
 * - 几个视图叠在同一个停放窗口里，下面的照常绘制、截图与鼠标事件都正常（2026-11-28 macOS 实测），所以只要一个窗口。
 * - 用到时才建，里面没有视图了就销毁。
 *
 * macOS 上用 `type: 'panel'`（实测过的做法）。Windows 与 Linux 没有这种窗口类型，只用同样的透明、不透明度 0、不能聚焦、
 * 不接鼠标、不进任务栏：**没有实测过**（§13「还没试的」第 1 条），任务栏、Alt+Tab 与绘制是否正常都要在那边再过一遍。
 *
 * 无窗口宿主（`browser-host-entry.ts`）用 `new ParkingLot(null)`：不建任何窗口，视图不挂进窗口，只按 1280 × 800 设好大小。
 * 这样的视图照常排版、跑脚本（2026-11-29 macOS 实测：`innerWidth` 1280、`visibilityState` 为 visible），够读正文；截图没有试过，
 * 无窗口宿主也不截图。
 */

export const PARKING_SIZE = { width: 1280, height: 800 } as const;

/** 停放窗口的构造参数。只在 macOS 上用 `panel`；别的平台的分支没有实测过。 */
export function parkingWindowOptions(platform: NodeJS.Platform): BaseWindowConstructorOptions {
  const common: BaseWindowConstructorOptions = {
    x: 0,
    y: 0,
    width: PARKING_SIZE.width,
    height: PARKING_SIZE.height,
    show: false,
    frame: false,
    transparent: true,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    title: '',
  };
  if (platform === 'darwin') return { ...common, type: 'panel', hiddenInMissionControl: true };
  // 未实测（Windows / Linux）：不设窗口类型，只靠不透明度 0、不能聚焦、不接鼠标、不进任务栏。
  return common;
}

/** 停放窗口里调用方用到的部分（测试里换成假的）。 */
export interface ParkingWindow {
  readonly contentView: { addChildView(view: View): void; removeChildView(view: View): void };
  isDestroyed(): boolean;
  destroy(): void;
}

/** 建一个真正的停放窗口。 */
export function createParkingWindow(platform: NodeJS.Platform = process.platform): ParkingWindow {
  const win = new BaseWindow(parkingWindowOptions(platform));
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  if (platform === 'darwin') win.excludedFromShownWindowsMenu = true;
  win.showInactive();
  return win;
}

/** 停放的视图在里面的样子：整个窗口大小、可见。 */
export interface ParkableView {
  setBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  setVisible(visible: boolean): void;
}

export class ParkingLot {
  readonly #create: (() => ParkingWindow) | null;
  readonly #views = new Set<View>();
  #window: ParkingWindow | null = null;
  #closing = false;

  /** `create` 为 null：不建窗口（无窗口宿主），视图只设大小。 */
  constructor(create: (() => ParkingWindow) | null = () => createParkingWindow()) {
    this.#create = create;
  }

  /** 停放窗口在不在（还有视图停着）。 */
  get alive(): boolean {
    return this.#window !== null && !this.#window.isDestroyed();
  }

  get size(): number {
    return this.#views.size;
  }

  has(view: View): boolean {
    return this.#views.has(view);
  }

  /** 是不是停放窗口本身（判断「窗口」时排除它）。 */
  isParkingWindow(win: unknown): boolean {
    return win !== null && win === this.#window;
  }

  /** 把视图放进停放窗口（调用方先把它从原来的窗口拿下来）。应用退出途中不再建窗口，返回 false。 */
  park(view: View & ParkableView): boolean {
    if (this.#closing) return false;
    if (this.#create === null) this.#views.add(view);
    else {
      if (!this.#window || this.#window.isDestroyed()) this.#window = this.#create();
      if (!this.#views.has(view)) {
        this.#window.contentView.addChildView(view);
        this.#views.add(view);
      }
    }
    view.setBounds({ x: 0, y: 0, width: PARKING_SIZE.width, height: PARKING_SIZE.height });
    view.setVisible(true);
    return true;
  }

  /** 把视图从停放窗口拿下来（要挪进应用窗口或销毁）。里面空了就销毁窗口。 */
  release(view: View): void {
    if (!this.#views.delete(view)) return;
    const win = this.#window;
    if (win && !win.isDestroyed()) {
      try {
        win.contentView.removeChildView(view);
      } catch {
        // 视图已经销毁：窗口那边也没有它了。
      }
    }
    if (this.#views.size === 0) this.#destroyWindow();
  }

  /** 应用退出：销毁停放窗口，之后不再建。视图由调用方销毁。 */
  dispose(): void {
    this.#closing = true;
    this.#views.clear();
    this.#destroyWindow();
  }

  #destroyWindow(): void {
    const win = this.#window;
    this.#window = null;
    if (win && !win.isDestroyed()) win.destroy();
  }
}
