import { BrowserWindow, Menu, Tray, dialog, globalShortcut, ipcMain, nativeImage, powerMonitor, powerSaveBlocker, screen, shell, type Display, type MenuItemConstructorOptions, type NativeImage } from 'electron';
import { BaoCutClient } from '@baocut/client';
import { LISTEN_PUSH_MAX_SECONDS, LISTEN_SAMPLE_RATE, newId, onLocaleChange, RpcError, type Id, type RecordingOptions, type RecordingSources, type RecordingState, type RecordingSummary, type RecordingTarget } from '@baocut/protocol';
import type { RecordingChoice, RecordingNotice, RecordingSurfaceAction, RecordingSurfaceInit, RecordingPrompterScript, RecordingSurfaceKind, RecordingSurfaceReply, RecordingSurfaceState } from '@baocut/ui';
import { appTrayImage, macTrayImage } from '../bot/bot-service.ts';
import { createPrompterListening } from './prompter-listening.ts';
import { createPrompterWindow } from './prompter-window.ts';
import { readScriptFile, transcriptText } from './prompter-script.ts';
import { RB } from './recording-bar-copy.ts';
import { createWindowExclusion, windowIdOf } from './window-exclusion.ts';
import {
  BAR,
  barPlacement,
  CAPTURE_SHORTCUTS,
  cameraPlacement,
  canRestart,
  captureShortcutsWanted,
  clearOf,
  clock,
  closeStep,
  currentRecording,
  DEFAULT_HOST_SETTINGS,
  defaultPrompterBox,
  hideForRecording,
  isCapturing,
  isPrompterShortcut,
  OPEN_SHORTCUTS,
  openShortcutsWanted,
  parseBounds,
  parseHostSettings,
  parseSessionRequest,
  privacyUrl,
  PROMPTER,
  PROMPTER_COMMANDS,
  quitStep,
  SHORTCUT_KEYS,
  sleepStep,
  stillFinishing,
  toggleMethod,
  windowPlan,
  workerDisplayFor,
  type Bounds,
  type PickerKind,
  type RecordingHostSettings,
  type SessionRequest,
  type ShortcutKey,
} from './recording-rules.ts';

/*
 * 录制在主进程的部分（屏幕录制设计 §11）：自己连 Runtime、订阅 `recordings` 主题，开着录制的五种小窗，管应用窗口、菜单栏图标与全局快捷键。
 * - 一次「打开启动器」到「开始」之间的状态（落点、此刻的选择、在启动器还是在覆盖层）在这里，推给每扇小窗；开始之后的状态归 Runtime。
 * - 小窗：启动器、选取覆盖层（每块屏幕一扇）、控制条、摄像头预览、提词窗（提词器设计，窗的开关与摆放在 prompter-window.ts）。都是透明、无边框、置顶的窗口，同一个页面
 *   （`index.html?surface=<种类>`，界面在 @baocut/ui 的 `recording-surface`）。都开了内容保护（`setContentProtection`）：Windows 上
 *   不被截进画面；macOS 上它设的是 `NSWindowSharingNone`，macOS 27 上 ScreenCaptureKit 截不到（实机录过），更早的系统没有试过，所以还要 Worker 把
 *   BaoCut 排除在外：缺省整个应用，`includeSelf` 时按窗口排除提词窗、控制条与摄像头预览（window-exclusion.ts）。
 * - 应用窗口：开始采集时收到后台或最小化（看设置；这次要把 BaoCut 录进去时不动），采集结束时放回来；断线时也放回来。
 * - 菜单栏图标：不录时是菜单（打开 BaoCut、录制屏幕 / 窗口 / 区域、设置、退出；设置里能关掉）；录制中换成停止图标，点一下就停，
 *   关掉了图标时也有。
 * - 全局快捷键：十个，缺省都不设。打开启动器与直接选屏幕、窗口、区域的四个在不录时占着；停止、暂停与继续、重新开始只在采集时占着；
 *   提词的继续与暂停、上一句、下一句只在提词窗开着时占着。
 *   改了某个之后注册不上（被别的应用占了）时告诉界面。
 * - 电源：采集中不让显示器睡眠；电脑要睡眠时暂停录制（倒计时里取消），醒来时控制条提示一次。退出之前先停止并保存（`stopForQuit`）。
 * - 来源：启动器或覆盖层开着时每 5 秒静默再问一次（窗口开关、设备插拔），不闪「正在载入」，问不到时留着上一次的。
 * 规则在 recording-rules.ts 并有单测；这里是 Electron 调用。录完之后打开编辑器由应用窗口的界面做（它看着状态走到「已进时间线」）。
 */

export const RECORDING_CONFIGURE_CHANNEL = 'baocut:recording-configure';
export const RECORDING_SETTINGS_CHANNEL = 'baocut:recording-open-settings';
export const RECORDING_OPEN_CHANNEL = 'baocut:recording-open';
export const RECORDING_SESSION_CHANNEL = 'baocut:recording-session';
export const RECORDING_APP_SETTINGS_CHANNEL = 'baocut:recording-open-app-settings';
export const RECORDING_SHORTCUT_FAILED_CHANNEL = 'baocut:recording-shortcut-failed';
export const SURFACE_INIT_CHANNEL = 'baocut:recording-surface-init';
export const SURFACE_STATE_CHANNEL = 'baocut:recording-surface-state';
export const SURFACE_READY_CHANNEL = 'baocut:recording-surface-ready';
export const SURFACE_ACT_CHANNEL = 'baocut:recording-surface-act';

export interface RecordingServiceOptions {
  connection(): Promise<{ endpoint: string; token: string }>;
  version: string;
  platform: NodeJS.Platform;
  /** 应用自己的窗口（不含录制小窗与网页标签）。 */
  appWindows(): BrowserWindow[];
  /** 打开（必要时新建）应用窗口并带到前台。 */
  showWindow(): BrowserWindow;
  /** 小窗的页面：开发时开发服务器的地址，打包后 `out/renderer/index.html`。 */
  page: { url: string } | { file: string };
  preload: string;
  /** 菜单栏菜单的「退出」。 */
  quit(): void;
}

export interface RecordingService {
  /** 这个窗口是不是录制的小窗（`showWindow` 之类找应用窗口时跳过它）。 */
  isSurfaceWindow(win: BrowserWindow): boolean;
  /** 应用窗口都关掉、留在后台时：启动器与覆盖层一起收掉。正在录的那次不动，它的小窗都留着。 */
  cancelSession(): void;
  /**
   * 按下退出那一刻正在进行的那次（问退出之前记下，交回 `stopForQuit`）。
   */
  quitSnapshot(): QuitSnapshot | null;
  /**
   * 应用退出之前（屏幕录制设计 §11「退出」）：采集中的停止并保存，准备与倒计时里的丢掉；`asked` 是按下退出时记下的，那时还在
   * 倒数的，对话框开着时开始录了也丢掉。`wait` 时再等它收尾、导入完（最多 `timeoutMs`），Runtime 随后停下也不必下次恢复。从不抛。
   */
  stopForQuit(options: { wait: boolean; timeoutMs?: number; asked?: QuitSnapshot | null }): Promise<void>;
  dispose(): void;
}

export interface QuitSnapshot {
  recordingId: string;
  state: RecordingState;
}

interface Session {
  id: number;
  phase: 'launcher' | 'picker';
  picker: PickerKind;
  request: SessionRequest;
  agent: { recordingId: Id; options: RecordingOptions } | null;
  choice: RecordingChoice | null;
  notices: RecordingNotice[];
  starting: boolean;
  error: string | null;
}

interface Surface {
  win: BrowserWindow;
  kind: RecordingSurfaceKind;
  display: Display | null;
}

/** 提词窗一次送来的声音至多一秒（`recordings.listenPush` 的上限）。 */
const MAX_VOICE_BYTES = LISTEN_SAMPLE_RATE * 2 * LISTEN_PUSH_MAX_SECONDS;

/** 同在「屏幕保护」那一层时谁压着谁（macOS）：点一下覆盖层不会盖住摄像头预览与提词窗，控制条一直够得着。 */
const LEVEL: Record<RecordingSurfaceKind, number> = { launcher: 0, picker: 0, camera: 1, prompter: 1, bar: 2 };
/** 把 BaoCut 也录进去时仍然不录的小窗。 */
const KEPT_OUT: ReadonlySet<RecordingSurfaceKind> = new Set(['bar', 'camera', 'prompter']);
const LAUNCHER = { width: 330, height: 440 } as const;
/** 启动器缺省位置被提词窗压住时，让到它下面多远。 */
const PROMPTER_GAP = 12;
/** 开始之后到 Runtime 报来第一条采集中的状态之前，摄像头预览不关（免得关了又开）。 */
const HANDOFF_MS = 5000;
/** 开始之后小窗先藏起来，过一会儿再关：页面要在 `start` 的结果回来后记下这次的选择。 */
const CLOSE_DELAY_MS = 400;
/** 启动器或覆盖层开着时多久再问一次来源。每次问都要拉起一个 Worker 进程，所以不更勤。 */
const SOURCES_REFRESH_MS = 5000;
/** 退出时等收尾与导入的上限；Runtime 被停下时没导完的下次可以恢复。 */
const QUIT_WAIT_MS = 30_000;

export function installRecordingService(options: RecordingServiceOptions): RecordingService {
  const client = new BaoCutClient({
    resolve: () => options.connection(),
    client: { kind: 'desktop', name: 'BaoCut recording controls', version: options.version },
  });
  let settings: RecordingHostSettings = DEFAULT_HOST_SETTINGS;
  let configured = false;
  let connected = false;
  const recordings = new Map<Id, RecordingSummary>();
  const seen = new Map<Id, RecordingState>();
  let sources: RecordingSurfaceState['sources'] = { status: 'loading', sources: null, message: null };
  let sourcesLoad: Promise<void> | null = null;
  let session: Session | null = null;
  let sessionSeq = 0;
  /** 上一次从启动器开始的落点：丢弃之后「重新打开启动器」用它。 */
  let lastRequest: SessionRequest | null = null;
  let reopenAfter: SessionRequest | null = null;
  /** 正要重新打开启动器（下一拍）：这之间提词窗不关。 */
  let reopening = false;
  let restarting = false;
  let handoffUntil = 0;
  let handoffTimer: NodeJS.Timeout | null = null;
  /** 录制中收起了预览的那几次。 */
  const cameraHidden = new Set<Id>();
  let camera: { box: { width: number; height: number }; pos: { x: number; y: number } | null; pad: { side: number; top: number } } = {
    box: { width: 230, height: 230 },
    pos: null,
    pad: { side: 8, top: 56 },
  };
  let barHeight: number = BAR.height;
  let hidden: BrowserWindow[] = [];
  /** 电脑睡眠时自动暂停的那一次（用户继续之前控制条提示）。 */
  let sleptId: Id | null = null;
  let awakeBlocker: number | null = null;
  /** 应用在退出：小窗的关闭不再拦，再按一次退出要能立刻走。 */
  let leaving = false;
  let sourcesTimer: NodeJS.Timeout | null = null;

  const surfaces = new Map<number, Surface>();
  const ready = new Set<number>();
  let launcher: BrowserWindow | null = null;
  const pickers = new Map<number, BrowserWindow>();
  let bar: BrowserWindow | null = null;
  let cameraWin: BrowserWindow | null = null;

  let tray: Tray | null = null;
  let trayMode: 'idle' | 'stop' | null = null;
  const registered = new Map<ShortcutKey, string>();
  const refused = new Map<ShortcutKey, string>();

  const current = () => currentRecording([...recordings.values()]);
  const call = (method: string, params: Record<string, unknown>) =>
    (client.request as (m: string, p: Record<string, unknown>) => Promise<unknown>)(method, params);
  const quietly = (method: string, params: Record<string, unknown>) =>
    call(method, params).catch((error: unknown) => console.error(`[recording] ${method} failed`, error));

  // ---- 来源 ----
  /** `quiet`（定时的再问）：不先推「正在载入」，问不到时留着上一次的列表；上一次还没问完时不再问。 */
  const loadSources = (quiet = false) => {
    if (quiet && sourcesLoad) return sourcesLoad;
    if (!quiet) {
      sources = { status: 'loading', sources: sources.sources, message: null };
      push();
    }
    const load = (client.request('recordings.sources', {}) as Promise<RecordingSources>).then(
      (s) => {
        sources = { status: 'ready', sources: s, message: null };
      },
      (error: unknown) => {
        if (quiet && sources.sources) return;
        sources = { status: 'error', sources: null, message: error instanceof Error ? error.message : String(error) };
      },
    );
    const done: Promise<void> = load.then(() => {
      if (sourcesLoad === done) sourcesLoad = null;
      push();
      syncCamera();
    });
    sourcesLoad = done;
    return done;
  };

  // ---- 屏幕 ----
  const isPrimary = (d: Display) => d.id === screen.getPrimaryDisplay().id;
  const workerIdOf = (d: Display) =>
    sources.sources ? workerDisplayFor({ id: d.id, bounds: d.bounds, primary: isPrimary(d) }, sources.sources.displays) : null;
  /** Worker 的屏幕 ID 对上 Electron 的哪块；对不上时主屏。 */
  const displayOfWorker = (workerId: string | null | undefined): Display => {
    if (workerId) {
      const found = screen.getAllDisplays().find((d) => workerIdOf(d) === workerId);
      if (found) return found;
    }
    return screen.getPrimaryDisplay();
  };
  const cursorDisplay = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint());

  // ---- 不录进画面的小窗 ----
  const exclusion = createWindowExclusion({
    send: async (windowIds) => (await client.request('recordings.excludeWindows', { windowIds })).applied,
    onChange: () => push(),
  });
  const syncExclusion = () => {
    if (options.platform !== 'darwin' || !connected) return;
    const windowIds = [...surfaces.values()].flatMap((s) => (KEPT_OUT.has(s.kind) && !s.win.isDestroyed() ? (windowIdOf(s.win.getMediaSourceId()) ?? []) : []));
    const r = current();
    const inFrame = r && isCapturing(r.state) && !hideForRecording(r);
    exclusion.sync({ windowIds, recording: inFrame ? { id: r.recordingId, on: r.state === 'recording' || r.state === 'paused' } : null });
  };

  // ---- 提词窗 ----
  const prompter = createPrompterWindow({
    create: (bounds) => createSurface('prompter', bounds, null),
    areaOf: (box) => (box ? screen.getDisplayMatching(box) : cursorDisplay()).workArea,
    whenKeptOut: exclusion.whenKeptOut,
    onRaise: () => {
      // 铺满时整块屏幕都被它盖着：启动器与控制条要够得着。
      if (launcher && !launcher.isDestroyed()) {
        const over = prompter.active() && prompter.view().full;
        launcher.setAlwaysOnTop(true, over ? 'screen-saver' : 'floating', over ? LEVEL.bar : 0);
      }
      if (bar && !bar.isDestroyed() && bar.isVisible()) bar.moveTop();
    },
  });
  const syncPrompter = () => {
    const r = current();
    const alive = !!session || (!!r && isCapturing(r.state)) || restarting || !!reopenAfter || reopening || Date.now() < handoffUntil;
    prompter.sync({ alive, picking: session?.phase === 'picker' });
    listening.sync({ connected, alive: alive && prompter.active(), recordingId: r?.recordingId ?? null, finishing: !!r && stillFinishing(r) });
  };
  /** 打开或收起提词窗。 */
  const openPrompter = (open: boolean) => {
    prompter.setOpen(open, session?.phase === 'launcher');
    syncPrompter();
    syncShortcuts();
    push();
  };
  /** 跟随语音：识别在 Runtime 里，这里替提词窗问与送。 */
  const listening = createPrompterListening({
    model: async () => (await client.request('recordings.listenModel', {})).model,
    start: async (language) => (await client.request('recordings.listenStart', language ? { language } : {})).state,
    push: (pcm, at) => client.request('recordings.listenPush', { pcm, at }),
    stop: () => client.request('recordings.listenStop', {}),
    install: (bundleId, confirmBytes) => client.request('models.install', { bundleId, ...(confirmBytes === null ? {} : { confirmBytes }) }),
    watchModels: (onBundle) =>
      client.subscribeModels({
        snapshot: (snapshot) => snapshot.bundles.forEach(onBundle),
        event: (event) => {
          if (event.type === 'bundle.updated') onBundle(event.bundle);
        },
      }),
    onChange: () => push(),
  });
  /** 录进已有视频时那部视频（稿子可以从它的文稿带入）。 */
  const prompterVideo = (): Id | null => {
    const target = session?.request.target ?? current()?.target;
    return target && 'videoId' in target ? target.videoId : null;
  };
  /** 录进项目时项目的目录：选稿子文件从这里开始。 */
  const prompterDir = async (): Promise<string | undefined> => {
    const target = session?.request.target ?? current()?.target;
    const projectId = target && ('create' in target ? target.create.projectId : 'home' in target ? target.home.projectId : null);
    if (!projectId) return undefined;
    const { projects } = await client.request('projects.list', {});
    return projects.find((p) => p.id === projectId && !p.missing)?.path;
  };
  /** Runtime 的错误连引用一起给：文字按界面的语言显示，不按 Runtime 的。 */
  const refusal = (error: unknown): RecordingSurfaceReply => {
    if (error instanceof RpcError) return { ok: false, message: error.message, ...(error.messageRef ? { messageRef: error.messageRef } : {}) };
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  };
  const prompterScript = async (from: 'video' | 'file'): Promise<RecordingSurfaceReply> => {
    try {
      let script: RecordingPrompterScript | null = null;
      if (from === 'video') {
        const videoId = prompterVideo();
        if (videoId) script = { from: 'video', text: await transcriptText(client, videoId) };
      } else {
        const parent = prompter.window();
        const defaultPath = await prompterDir().catch(() => undefined);
        const request: Electron.OpenDialogOptions = {
          title: RB.scriptTitle,
          properties: ['openFile'],
          filters: [{ name: RB.scriptFilter, extensions: ['md', 'markdown', 'txt'] }],
          ...(defaultPath ? { defaultPath } : {}),
        };
        const picked = parent ? await dialog.showOpenDialog(parent, request) : await dialog.showOpenDialog(request);
        const file = picked.canceled ? null : picked.filePaths[0];
        if (file) script = { from: 'file', ...(await readScriptFile(file)) };
      }
      return script ? { ok: true, script } : { ok: true };
    } catch (error) {
      return refusal(error);
    }
  };

  // ---- 小窗 ----
  const view = (): RecordingSurfaceState => ({
    session: session
      ? {
          id: session.id,
          phase: session.phase,
          picker: session.picker,
          landing: session.request.landing,
          agent: session.agent,
          choice: session.choice,
          notices: session.notices,
          starting: session.starting,
          error: session.error,
        }
      : null,
    recording: current(),
    sources,
    afterDiscard: settings.afterDiscard,
    pausedBySleep: !!sleptId && current()?.recordingId === sleptId && current()?.state === 'paused',
    prompter: { ...prompter.view(), captured: exclusion.captured(), video: prompterVideo() !== null, follow: listening.view() },
  });
  function push() {
    const state = view();
    for (const [id, s] of surfaces) if (ready.has(id) && !s.win.isDestroyed()) s.win.webContents.send(SURFACE_STATE_CHANNEL, state);
  }

  const titleOf = (kind: RecordingSurfaceKind) =>
    ({ launcher: RB.launcherTitle, picker: RB.pickerTitle, bar: RB.barTitle, camera: RB.cameraTitle, prompter: RB.prompterTitle })[kind];

  const createSurface = (kind: RecordingSurfaceKind, bounds: Bounds, display: Display | null): BrowserWindow => {
    const win = new BrowserWindow({
      ...bounds,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: kind === 'launcher' || kind === 'bar',
      resizable: false,
      movable: kind !== 'picker',
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      enableLargerThanScreen: kind === 'picker',
      show: false,
      title: titleOf(kind),
      // 提词窗：点一下就按得到上面的按钮，BaoCut 不在前台时也一样；macOS 上用面板，拿键盘时不把 BaoCut 带到前台。
      ...(kind === 'prompter' ? { acceptFirstMouse: true, ...(options.platform === 'darwin' ? { type: 'panel' } : {}) } : {}),
      webPreferences: { preload: options.preload, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false },
    });
    // 内容保护：Windows 上不被截进画面；macOS 上见文件头。
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, kind === 'launcher' ? 'floating' : 'screen-saver', LEVEL[kind]);
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    if (kind === 'picker') win.setBounds(bounds);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    // ⌘W 与菜单「关闭窗口」落在小窗上：按窗上的关闭按钮办，不让窗自己没了、状态还说它开着。自己拆窗用 destroy()，不经过这里。
    win.on('close', (event) => {
      if (leaving) return;
      event.preventDefault();
      closeAsked(kind);
    });
    const id = win.webContents.id;
    surfaces.set(id, { win, kind, display });
    syncExclusion();
    win.on('closed', () => {
      surfaces.delete(id);
      ready.delete(id);
      if (launcher === win) launcher = null;
      if (bar === win) bar = null;
      if (cameraWin === win) cameraWin = null;
      for (const [k, w] of pickers) if (w === win) pickers.delete(k);
      syncExclusion();
    });
    if ('url' in options.page) {
      const url = new URL(options.page.url);
      url.searchParams.set('surface', kind);
      void win.loadURL(url.href);
    } else {
      void win.loadFile(options.page.file, { query: { surface: kind } });
    }
    return win;
  };
  const destroy = (win: BrowserWindow | null) => {
    if (win && !win.isDestroyed()) win.destroy();
  };
  /** 用户要关这扇小窗。 */
  const closeAsked = (kind: RecordingSurfaceKind) => {
    const step = closeStep(kind);
    if (step === 'cancel-session') endSession('cancelled');
    else if (step === 'camera-off') closeCamera();
    else if (step === 'prompter-away') openPrompter(false);
  };
  /** 先藏起来（不再挡着、不被录进去），稍后再关。 */
  const retire = (win: BrowserWindow | null) => {
    if (!win || win.isDestroyed()) return;
    win.hide();
    setTimeout(() => destroy(win), CLOSE_DELAY_MS);
  };

  const showLauncher = () => {
    if (!launcher || launcher.isDestroyed()) {
      const area = cursorDisplay().workArea;
      const centered = {
        x: Math.round(area.x + (area.width - LAUNCHER.width) / 2),
        y: Math.round(area.y + (area.height - LAUNCHER.height) / 2),
        ...LAUNCHER,
      };
      // 提词窗缺省在屏幕顶部居中：不管它此刻开没开，都先给它让出地方，打开时启动器不用挪。
      const bounds = clearOf(centered, defaultPrompterBox(area), area, PROMPTER_GAP);
      const win = createSurface('launcher', bounds, null);
      win.once('ready-to-show', () => {
        if (launcher === win && session?.phase === 'launcher') {
          win.show();
          win.focus();
        }
      });
      launcher = win;
      return;
    }
    launcher.show();
    launcher.focus();
  };
  const showPickers = () => {
    const displays = screen.getAllDisplays();
    const under = cursorDisplay();
    for (const d of displays) {
      if (pickers.has(d.id)) continue;
      const win = createSurface('picker', d.bounds, d);
      pickers.set(d.id, win);
      win.once('ready-to-show', () => {
        if (pickers.get(d.id) !== win || session?.phase !== 'picker') return;
        if (d.id === under.id) {
          win.show();
          win.focus();
        } else {
          win.showInactive();
        }
        cameraWin?.moveTop();
        if (prompter.active()) prompter.window()?.moveTop();
      });
    }
    const front = pickers.get(under.id);
    if (front?.isVisible()) front.focus();
  };
  const closePickers = (later = false) => {
    for (const w of [...pickers.values()]) (later ? retire : destroy)(w);
    pickers.clear();
  };

  // ---- 一次打开 ----
  const emit = (event: { type: 'opened' } | { type: 'closed'; outcome: 'cancelled' | 'started' | 'gone'; recordingId: Id | null }) => {
    for (const w of options.appWindows()) if (!w.isDestroyed()) w.webContents.send(RECORDING_SESSION_CHANNEL, event);
  };

  const open = (request: SessionRequest) => {
    const r = current();
    if (r) {
      if (bar && !bar.isDestroyed()) bar.showInactive();
      return;
    }
    if (session) {
      if (request.direct) toPicker(request.direct);
      else if (session.phase === 'launcher') showLauncher();
      else pickers.get(cursorDisplay().id)?.focus();
      return;
    }
    let agent: Session['agent'] = null;
    if (request.recordingId) {
      const waiting = recordings.get(request.recordingId);
      if (!waiting || waiting.state !== 'waiting') return;
      agent = { recordingId: waiting.recordingId, options: waiting.options };
    }
    session = {
      id: ++sessionSeq,
      phase: request.direct ? 'picker' : 'launcher',
      picker: request.direct ?? 'display',
      request,
      agent,
      choice: null,
      notices: [],
      starting: false,
      error: null,
    };
    void loadSources();
    if (sourcesTimer) clearInterval(sourcesTimer);
    sourcesTimer = setInterval(() => {
      if (session && !session.starting) void loadSources(true);
    }, SOURCES_REFRESH_MS);
    if (session.phase === 'launcher') showLauncher();
    else showPickers();
    syncPrompter();
    emit({ type: 'opened' });
    push();
  };

  const toPicker = (kind: PickerKind) => {
    if (!session) return;
    session.phase = 'picker';
    session.picker = kind;
    if (session.choice) session.choice = { ...session.choice, source: kind };
    if (launcher && !launcher.isDestroyed()) launcher.hide();
    showPickers();
    syncPrompter();
    push();
  };
  const toLauncher = () => {
    if (!session) return;
    session.phase = 'launcher';
    closePickers();
    showLauncher();
    syncPrompter();
    push();
  };
  const endSession = (outcome: 'cancelled' | 'started' | 'gone') => {
    const s = session;
    if (!s) return;
    session = null;
    if (sourcesTimer) clearInterval(sourcesTimer);
    sourcesTimer = null;
    const later = outcome === 'started';
    (later ? retire : destroy)(launcher);
    launcher = null;
    closePickers(later);
    emit({ type: 'closed', outcome, recordingId: s.agent?.recordingId ?? null });
    if (outcome === 'cancelled' && s.agent) void quietly('recordings.cancel', { recordingId: s.agent.recordingId });
    syncPrompter();
    syncShortcuts();
    push();
    syncCamera();
  };

  const resolveTarget = async (target: SessionRequest['target']): Promise<RecordingTarget> => {
    if (!('home' in target)) return target;
    if (target.home.projectId) return { create: { projectId: target.home.projectId } };
    const { project } = (await call('projects.create', { name: target.home.name.trim() || undefined, commandId: newId('cmd') })) as { project: { id: Id } };
    return { create: { projectId: project.id } };
  };

  const start = async (startOptions: Partial<RecordingOptions>): Promise<{ ok: true } | { ok: false; message: string }> => {
    const s = session;
    if (!s || s.starting) return { ok: false, message: 'No recorder is open' };
    s.starting = true;
    s.error = null;
    push();
    try {
      if (s.agent) {
        await call('recordings.start', { recordingId: s.agent.recordingId, options: startOptions });
      } else {
        const target = await resolveTarget(s.request.target);
        await call('recordings.start', { options: startOptions, target });
        const { direct: _direct, ...rest } = s.request;
        lastRequest = rest;
      }
      beginHandoff();
      if (session === s) endSession('started');
      return { ok: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (session === s) {
        s.starting = false;
        s.error = message;
        push();
        void loadSources();
      }
      return { ok: false, message };
    }
  };

  const beginHandoff = () => {
    handoffUntil = Date.now() + HANDOFF_MS;
    if (handoffTimer) clearTimeout(handoffTimer);
    handoffTimer = setTimeout(() => {
      handoffUntil = 0;
      handoffTimer = null;
      sync();
    }, HANDOFF_MS);
  };

  // ---- 控制条 ----
  const barAnchor = (r: RecordingSummary): { kind: PickerKind; target: Bounds | null; display: Bounds } => {
    const src = r.options.source;
    if (src.kind === 'window') {
      const w = sources.sources?.windows.find((x) => x.id === src.windowId);
      if (w?.bounds) {
        const d = displayOfWorker(w.bounds.displayId);
        return { kind: 'window', target: { x: d.bounds.x + w.bounds.x, y: d.bounds.y + w.bounds.y, width: w.bounds.width, height: w.bounds.height }, display: d.workArea };
      }
      return { kind: 'window', target: null, display: screen.getPrimaryDisplay().workArea };
    }
    return { kind: src.kind, target: null, display: displayOfWorker(src.displayId).workArea };
  };
  const syncBar = () => {
    const r = current();
    if (!r) {
      destroy(bar);
      bar = null;
      barHeight = BAR.height;
      return;
    }
    if (bar && !bar.isDestroyed()) return;
    const a = barAnchor(r);
    const p = barPlacement(a.kind, a.target, a.display, barHeight);
    const win = createSurface('bar', { ...p, width: BAR.width, height: barHeight }, null);
    win.once('ready-to-show', () =>
      exclusion.whenKeptOut(() => {
        if (bar === win) win.showInactive();
      }),
    );
    bar = win;
  };
  const setBarHeight = (height: number) => {
    barHeight = height;
    if (!bar || bar.isDestroyed()) return;
    const b = bar.getBounds();
    if (b.height === height) return;
    // 底边不动。
    bar.setBounds({ x: b.x, y: b.y + b.height - height, width: BAR.width, height });
  };

  const stopOrCancel = (r: RecordingSummary) => {
    // 倒计时里按停止就是取消：什么都还没录。
    if (r.state === 'countdown' || r.state === 'preparing') return quietly('recordings.discard', { recordingId: r.recordingId });
    if (isCapturing(r.state)) return quietly('recordings.stop', { recordingId: r.recordingId });
    return Promise.resolve();
  };
  const restart = async (r: RecordingSummary) => {
    if (restarting) return;
    restarting = true;
    try {
      await call('recordings.discard', { recordingId: r.recordingId });
      await call('recordings.start', { options: r.options, target: r.target });
      beginHandoff();
    } catch (error) {
      console.error('[recording] restart failed', error);
    } finally {
      restarting = false;
      if (!current() && hidden.length) restoreApp();
      sync();
    }
  };
  const barAction = async (action: unknown) => {
    const r = current();
    if (!r) return;
    if (action === 'stop') await stopOrCancel(r);
    else if (action === 'pause' && r.state === 'recording') await quietly('recordings.pause', { recordingId: r.recordingId });
    else if (action === 'resume' && r.state === 'paused') await quietly('recordings.resume', { recordingId: r.recordingId });
    else if (action === 'restart' && canRestart(r.state)) await restart(r);
    else if (action === 'discard' && isCapturing(r.state)) {
      if (settings.afterDiscard === 'launcher') reopenAfter = lastRequest ?? settings.home;
      await quietly('recordings.discard', { recordingId: r.recordingId });
    }
  };

  // ---- 摄像头预览 ----
  const cameraWanted = (): boolean => {
    const r = current();
    if (r) return !!r.options.camera && isCapturing(r.state) && !cameraHidden.has(r.recordingId);
    if (session) return !!session.choice?.camera;
    return Date.now() < handoffUntil && !!cameraWin;
  };
  const cameraBounds = (): Bounds => {
    const { box, pad } = camera;
    const ref = camera.pos ? screen.getDisplayNearestPoint({ x: Math.round(camera.pos.x), y: Math.round(camera.pos.y) }) : cursorDisplay();
    const p = cameraPlacement(camera.pos, box, ref.workArea);
    return { x: p.x - pad.side, y: p.y - pad.top, width: box.width + pad.side * 2, height: box.height + pad.top + pad.side };
  };
  function syncCamera() {
    if (!cameraWanted()) {
      destroy(cameraWin);
      cameraWin = null;
      return;
    }
    if (cameraWin && !cameraWin.isDestroyed()) return;
    const win = createSurface('camera', cameraBounds(), null);
    win.once('ready-to-show', () =>
      exclusion.whenKeptOut(() => {
        if (cameraWin === win) win.showInactive();
      }),
    );
    cameraWin = win;
  }
  const setCameraBounds = (next: typeof camera) => {
    camera = next;
    if (cameraWin && !cameraWin.isDestroyed()) cameraWin.setBounds(cameraBounds());
  };
  const closeCamera = () => {
    const r = current();
    if (r) cameraHidden.add(r.recordingId);
    else if (session?.choice) session.choice = { ...session.choice, camera: null, cameraName: null };
    push();
    syncCamera();
  };

  // ---- 应用窗口 ----
  const hideApp = () => {
    const shown = options.appWindows().filter((w) => !w.isDestroyed() && w.isVisible() && !w.isMinimized());
    hidden = [...hidden.filter((w) => !w.isDestroyed() && !shown.includes(w)), ...shown];
    for (const w of shown) {
      if (settings.mainWindow === 'minimize') w.minimize();
      else w.hide();
    }
  };
  function restoreApp() {
    const windows = hidden.filter((w) => !w.isDestroyed());
    hidden = [];
    if (windows.length === 0) return void options.showWindow();
    for (const w of windows) {
      if (w.isMinimized()) w.restore();
      w.show();
    }
    windows[0]!.focus();
  }

  // ---- 菜单栏 ----
  const idleMenu = (): MenuItemConstructorOptions[] => {
    const can = !!settings.home;
    return [
      { label: RB.trayOpen, click: () => void options.showWindow() },
      { type: 'separator' },
      { label: RB.trayDisplay, enabled: can, click: () => openHome('display') },
      { label: RB.trayWindow, enabled: can, click: () => openHome('window') },
      { label: RB.trayArea, enabled: can, click: () => openHome('area') },
      { type: 'separator' },
      { label: RB.traySettings, click: () => openAppSettings() },
      { label: RB.trayQuit, click: () => options.quit() },
    ];
  };
  const syncTray = (rebuild = false) => {
    const r = current();
    const mode = r ? 'stop' : configured && settings.trayIcon ? 'idle' : null;
    if (!mode) {
      tray?.destroy();
      tray = null;
      trayMode = null;
      return;
    }
    if (!tray) {
      tray = new Tray(mode === 'stop' ? stopImage(options.platform) : idleImage(options.platform));
      tray.on('click', () => {
        if (trayMode === 'stop') {
          const now = current();
          if (now) void stopOrCancel(now);
        } else if (options.platform !== 'darwin') {
          tray?.popUpContextMenu();
        }
      });
      trayMode = null;
    }
    if (mode !== trayMode || rebuild) {
      if (mode !== trayMode) tray.setImage(mode === 'stop' ? stopImage(options.platform) : idleImage(options.platform));
      trayMode = mode;
      tray.setContextMenu(mode === 'stop' ? null : Menu.buildFromTemplate(idleMenu()));
    }
    tray.setToolTip(r ? (isCapturing(r.state) ? RB.trayStopTip(clock(r.elapsed)) : RB.trayFinishing) : RB.trayTip);
  };

  const openHome = (direct?: PickerKind) => {
    if (!settings.home) return void options.showWindow();
    const { direct: _direct, ...home } = settings.home;
    open(direct ? { ...home, direct } : home);
  };
  const openAppSettings = () => {
    const win = options.showWindow();
    const send = () => win.webContents.send(RECORDING_APP_SETTINGS_CHANNEL);
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(send, 500));
    else send();
  };

  // ---- 快捷键 ----
  const runShortcut = (key: ShortcutKey) => {
    const r = current();
    if (key === 'stop') {
      if (r) void stopOrCancel(r);
    } else if (key === 'pause') {
      const method = toggleMethod(r);
      if (r && method) void quietly(method, { recordingId: r.recordingId });
    } else if (key === 'restart') {
      if (r && canRestart(r.state)) void restart(r);
    } else if (isPrompterShortcut(key)) {
      prompter.command(PROMPTER_COMMANDS[key]);
      push();
    } else {
      openHome(key === 'launcher' ? undefined : key);
    }
  };
  /** 让快捷键的占用跟上此刻的状态与设置；`report` 里的那几个注册不上时告诉界面（只在用户改了它们时，不在每次启动时）。 */
  const syncShortcuts = (report: ReadonlySet<ShortcutKey> = new Set()) => {
    const r = current();
    const openOn = openShortcutsWanted(r, connected, configured);
    const captureOn = captureShortcutsWanted(r);
    // 先放掉这次不要的，再注册要的（同一组键可能从一组换到另一组）。
    const want = new Map<ShortcutKey, string>();
    for (const key of SHORTCUT_KEYS) {
      const on = OPEN_SHORTCUTS.includes(key) ? openOn : CAPTURE_SHORTCUTS.includes(key) ? captureOn : prompter.active();
      want.set(key, on ? settings.shortcuts[key] : '');
    }
    for (const [key, accel] of [...registered]) {
      if (want.get(key) === accel) continue;
      globalShortcut.unregister(accel);
      registered.delete(key);
    }
    const failed: ShortcutKey[] = [];
    const used = new Set(registered.values());
    for (const key of SHORTCUT_KEYS) {
      const accel = want.get(key) ?? '';
      if (!accel || registered.get(key) === accel) continue;
      // 注册不上的那组键不在每次状态变化时再试；改了设置才重试。
      if (refused.get(key) === accel && !report.has(key)) continue;
      let ok = false;
      if (!used.has(accel)) {
        try {
          ok = globalShortcut.register(accel, () => runShortcut(key));
        } catch {
          ok = false;
        }
      }
      if (ok) {
        registered.set(key, accel);
        used.add(accel);
        refused.delete(key);
      } else {
        refused.set(key, accel);
        if (report.has(key)) failed.push(key);
      }
    }
    if (failed.length) for (const w of options.appWindows()) if (!w.isDestroyed()) w.webContents.send(RECORDING_SHORTCUT_FAILED_CHANNEL, failed);
  };
  const unregisterAll = () => {
    for (const accel of registered.values()) globalShortcut.unregister(accel);
    registered.clear();
  };

  // ---- 电源 ----
  /** 采集中（准备到暂停）不让显示器睡眠；结束、失败、断线时放开。 */
  const syncAwake = () => {
    const r = current();
    const want = !!r && isCapturing(r.state);
    if (want && awakeBlocker === null) awakeBlocker = powerSaveBlocker.start('prevent-display-sleep');
    if (!want && awakeBlocker !== null) {
      if (powerSaveBlocker.isStarted(awakeBlocker)) powerSaveBlocker.stop(awakeBlocker);
      awakeBlocker = null;
    }
  };
  /** 电脑要睡眠：录制中暂停，倒计时里取消。系统不等应用，暂停可能来不及落下，醒来时再补一次。 */
  const onSuspend = () => {
    const r = current();
    const step = r ? sleepStep(r.state) : null;
    if (!r || !step) return;
    if (step === 'pause') {
      sleptId = r.recordingId;
      void quietly('recordings.pause', { recordingId: r.recordingId });
    } else {
      void quietly('recordings.discard', { recordingId: r.recordingId });
    }
  };
  const onWake = () => {
    const r = current();
    if (!r || r.recordingId !== sleptId) return;
    if (r.state === 'recording') void quietly('recordings.pause', { recordingId: r.recordingId });
    push();
  };
  powerMonitor.on('suspend', onSuspend);
  powerMonitor.on('resume', onWake);

  // ---- 状态变化 ----
  const sync = () => {
    const r = current();
    // 睡眠暂停的那一次：用户继续了或者录制结束了，提示就不再要。
    if (sleptId && r?.recordingId !== sleptId) sleptId = null;
    syncAwake();
    if (!r && reopenAfter && !session) {
      const next = reopenAfter;
      reopenAfter = null;
      reopening = true;
      setTimeout(() => {
        reopening = false;
        open(next);
        sync();
      }, 0);
    }
    syncBar();
    syncCamera();
    syncPrompter();
    syncExclusion();
    syncTray();
    syncShortcuts();
    push();
  };

  const onRecording = (r: RecordingSummary) => {
    const before = seen.get(r.recordingId);
    seen.set(r.recordingId, r.state);
    recordings.set(r.recordingId, r);
    if (r.recordingId === sleptId && before === 'paused' && r.state === 'recording') sleptId = null;
    if (isCapturing(r.state) && handoffTimer) {
      clearTimeout(handoffTimer);
      handoffTimer = null;
      handoffUntil = 0;
    }
    const plan = windowPlan(before, r.state, hideForRecording(r));
    if (plan === 'hide') hideApp();
    // 重新开始时上一次的结束不放回窗口：下一次马上又要收起。
    const another = [...recordings.values()].some((x) => x.recordingId !== r.recordingId && isCapturing(x.state));
    if (plan === 'restore' && !restarting && !another) restoreApp();
    // 智能体那次被别处开始或取消了：启动器跟着关。
    if (session?.agent?.recordingId === r.recordingId && r.state !== 'waiting' && !session.starting) endSession('gone');
  };

  const stopTopic = client.subscribeRecordings({
    snapshot: (snapshot) => {
      recordings.clear();
      // 快照里的状态当作「上次看到的」：重连时正在录的不再收一次窗口；收起过的照旧等结束时放回来。
      for (const r of snapshot.recordings) {
        if (!seen.has(r.recordingId)) seen.set(r.recordingId, r.state);
        onRecording(r);
      }
      sync();
    },
    event: (event) => {
      if (event.type === 'recording.removed') recordings.delete(event.recordingId);
      else onRecording(event.recording);
      sync();
    },
  });
  // 断线（Runtime 退出或重启）：窗口放回来，小窗与快捷键拿掉，等重连后的快照。
  const stopState = client.onState((state) => {
    connected = state.status === 'connected';
    exclusion.reset();
    if (connected) return void sync();
    if (hidden.length) restoreApp();
    recordings.clear();
    if (session) endSession('gone');
    sync();
  });
  // 订阅不会自己连上：先连一次，之后断线由客户端重连。
  void client.connect().catch((error: unknown) => console.error('[recording] connect failed', error));
  const stopLocale = onLocaleChange(() => syncTray(true));

  // ---- 应用窗口来的 ----
  const fromApp = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) =>
    event.senderFrame === event.sender.mainFrame && options.appWindows().some((w) => !w.isDestroyed() && w.webContents === event.sender);

  ipcMain.on(RECORDING_CONFIGURE_CHANNEL, (event, raw: unknown) => {
    if (!fromApp(event)) return;
    const next = parseHostSettings(raw);
    const changed = new Set<ShortcutKey>(configured ? SHORTCUT_KEYS.filter((k) => next.shortcuts[k] !== settings.shortcuts[k]) : []);
    settings = next;
    if (!configured) prompter.seed(next.prompter);
    configured = true;
    syncShortcuts(changed);
    syncTray(true);
    push();
  });
  ipcMain.on(RECORDING_OPEN_CHANNEL, (event, raw: unknown) => {
    if (!fromApp(event)) return;
    const request = parseSessionRequest(raw);
    if (request) open(request);
  });
  ipcMain.handle(RECORDING_SETTINGS_CHANNEL, async (event, permission: unknown) => {
    if (!fromApp(event)) throw new Error('Only app windows can open system settings');
    const url = privacyUrl(permission, options.platform);
    if (!url) throw new Error('No system settings page for this permission on this platform');
    await shell.openExternal(url);
  });

  // ---- 小窗来的 ----
  const surfaceOf = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): Surface | null => {
    const s = surfaces.get(event.sender.id);
    return s && !s.win.isDestroyed() && s.win.webContents === event.sender && event.senderFrame === event.sender.mainFrame ? s : null;
  };
  ipcMain.handle(SURFACE_INIT_CHANNEL, async (event): Promise<RecordingSurfaceInit> => {
    const s = surfaceOf(event);
    if (!s) throw new Error('Not a recording surface');
    // 覆盖层要知道自己盖着 Worker 的哪块屏幕：等这一轮来源问完。
    if (s.display && sourcesLoad) await sourcesLoad.catch(() => {});
    return {
      kind: s.kind,
      platform: options.platform,
      display: s.display ? { bounds: { ...s.display.bounds }, workerDisplayId: workerIdOf(s.display) } : null,
    };
  });
  ipcMain.on(SURFACE_READY_CHANNEL, (event) => {
    const s = surfaceOf(event);
    if (!s) return;
    ready.add(event.sender.id);
    s.win.webContents.send(SURFACE_STATE_CHANNEL, view());
  });
  ipcMain.handle(SURFACE_ACT_CHANNEL, async (event, raw: unknown): Promise<RecordingSurfaceReply> => {
    const from = surfaceOf(event);
    if (!from) return { ok: false, message: 'Not a recording surface' };
    const a = raw as RecordingSurfaceAction | null;
    if (!a || typeof a !== 'object' || typeof a.type !== 'string') return { ok: false, message: 'Bad action' };
    // 声音与监听只有提词窗送得来。
    if ((a.type === 'prompter-listen' || a.type === 'prompter-voice') && from.kind !== 'prompter') return { ok: false, message: 'Bad action' };
    switch (a.type) {
      case 'resolve':
        if (session && !session.choice && isObject(a.choice)) {
          session.choice = session.phase === 'picker' ? { ...a.choice, source: session.picker } : a.choice;
          session.notices = Array.isArray(a.notices) ? a.notices : [];
          push();
          syncCamera();
        }
        break;
      case 'choose':
        if (session && isObject(a.choice)) {
          session.choice = a.choice;
          push();
          syncCamera();
        }
        break;
      case 'pick':
        if (!session || !isPicker(a.kind)) break;
        if (session.phase === 'picker' && session.picker === a.kind) toLauncher();
        else toPicker(a.kind);
        break;
      case 'escape':
        toLauncher();
        break;
      case 'close':
        endSession('cancelled');
        break;
      case 'start':
        return start(isObject(a.options) ? (a.options as Partial<RecordingOptions>) : {});
      case 'permission': {
        const url = privacyUrl(a.permission, options.platform);
        if (url) await shell.openExternal(url);
        break;
      }
      case 'settings':
        openAppSettings();
        break;
      case 'refresh':
        await loadSources();
        break;
      case 'bar':
        await barAction(a.action);
        break;
      case 'bar-height':
        if (finite(a.height) && a.height >= 32 && a.height <= 600) setBarHeight(Math.ceil(a.height));
        break;
      case 'camera-bounds': {
        const box = a.box;
        const pad = a.pad;
        const pos = a.pos;
        if (!isObject(box) || !finite(box.width) || !finite(box.height) || box.width < 50 || box.height < 50 || box.width > 1200 || box.height > 1200) break;
        if (!isObject(pad) || !finite(pad.side) || !finite(pad.top) || pad.side < 0 || pad.top < 0 || pad.side > 100 || pad.top > 100) break;
        if (pos !== null && (!isObject(pos) || !finite(pos.x) || !finite(pos.y))) break;
        setCameraBounds({ box: { width: Math.round(box.width), height: Math.round(box.height) }, pos: pos ? { x: pos.x, y: pos.y } : null, pad: { side: pad.side, top: pad.top } });
        break;
      }
      case 'camera-close':
        closeCamera();
        break;
      case 'prompter-open':
        openPrompter(a.open === true);
        break;
      case 'prompter-bounds': {
        const box = parseBounds(a.box);
        if (!box || box.width < PROMPTER.minWidth || box.height < PROMPTER.minHeight) break;
        const at = prompter.setBox(box, a.final === true);
        if (a.final !== true) break;
        push();
        return { ok: true, box: at };
      }
      case 'prompter-full':
        prompter.setFull(a.full === true);
        push();
        break;
      case 'prompter-room':
        if (finite(a.height) && a.height >= 0 && a.height <= 600) prompter.setRoom(Math.ceil(a.height), a.up === true);
        break;
      case 'prompter-blur':
        prompter.window()?.blur();
        break;
      case 'prompter-script':
        return prompterScript(a.from === 'video' ? 'video' : 'file');
      case 'prompter-listen':
        listening.listen(a.on === true, typeof a.language === 'string' && a.language ? a.language : null);
        break;
      case 'prompter-voice': {
        const pcm: unknown = a.pcm;
        if (!(pcm instanceof Uint8Array) || !pcm.byteLength || pcm.byteLength > MAX_VOICE_BYTES || !finite(a.at) || a.at < 0) break;
        return { ok: true, heard: await listening.push(pcm, a.at) };
      }
      case 'prompter-download':
        return listening.download().then(() => ({ ok: true }), refusal);
      default:
        return { ok: false, message: 'Unknown action' };
    }
    return { ok: true };
  });

  const quitSnapshot = (): QuitSnapshot | null => {
    const r = current();
    return r ? { recordingId: r.recordingId, state: r.state } : null;
  };

  const stopForQuit = async ({ wait, timeoutMs = QUIT_WAIT_MS, asked }: { wait: boolean; timeoutMs?: number; asked?: QuitSnapshot | null }) => {
    leaving = true;
    const r = current();
    const step = r ? quitStep(r.state, asked?.recordingId === r.recordingId ? asked.state : r.state) : null;
    if (!r || !step) return;
    if (step === 'discard') return void (await quietly('recordings.discard', { recordingId: r.recordingId }));
    await quietly('recordings.stop', { recordingId: r.recordingId });
    if (!wait) return;
    const deadline = Date.now() + timeoutMs;
    // 停止的回复先到，主题上的状态后到：还看着录制中的也要等。
    const busy = () => {
      const now = recordings.get(r.recordingId);
      return !!now && (now.state === 'recording' || now.state === 'paused' || stillFinishing(now));
    };
    while (connected && busy() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };

  return {
    isSurfaceWindow: (win) => [...surfaces.values()].some((s) => s.win === win),
    cancelSession: () => endSession('cancelled'),
    quitSnapshot,
    stopForQuit,
    dispose() {
      listening.dispose();
      stopTopic();
      stopState();
      stopLocale();
      unregisterAll();
      powerMonitor.off('suspend', onSuspend);
      powerMonitor.off('resume', onWake);
      if (awakeBlocker !== null && powerSaveBlocker.isStarted(awakeBlocker)) powerSaveBlocker.stop(awakeBlocker);
      awakeBlocker = null;
      if (sourcesTimer) clearInterval(sourcesTimer);
      sourcesTimer = null;
      if (handoffTimer) clearTimeout(handoffTimer);
      for (const s of [...surfaces.values()]) destroy(s.win);
      surfaces.clear();
      tray?.destroy();
      tray = null;
      ipcMain.removeAllListeners(RECORDING_CONFIGURE_CHANNEL);
      ipcMain.removeAllListeners(RECORDING_OPEN_CHANNEL);
      ipcMain.removeAllListeners(SURFACE_READY_CHANNEL);
      ipcMain.removeHandler(RECORDING_SETTINGS_CHANNEL);
      ipcMain.removeHandler(SURFACE_INIT_CHANNEL);
      ipcMain.removeHandler(SURFACE_ACT_CHANNEL);
      client.close();
    },
  };
}

function isObject(v: unknown): v is Record<string, never> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finite(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isPicker(v: unknown): v is PickerKind {
  return v === 'display' || v === 'window' || v === 'area';
}

function idleImage(platform: NodeJS.Platform): NativeImage {
  return platform === 'darwin' ? macTrayImage() : appTrayImage();
}

/** 录制中的菜单栏图标：圆角方块（macOS 是模板图，跟着菜单栏变色；别的系统是红色）。 */
function stopImage(platform: NodeJS.Platform): NativeImage {
  const size = 32;
  const inset = 7;
  const radius = 4;
  const [r, g, b] = platform === 'darwin' ? [0, 0, 0] : [0xd7, 0x37, 0x3f];
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.max(inset + radius - (x + 0.5), 0, x + 0.5 - (size - inset - radius));
      const dy = Math.max(inset + radius - (y + 0.5), 0, y + 0.5 - (size - inset - radius));
      const d = Math.hypot(dx, dy) - radius;
      const alpha = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d)));
      const i = (y * size + x) * 4;
      // BGRA
      buf[i] = b;
      buf[i + 1] = g;
      buf[i + 2] = r;
      buf[i + 3] = alpha;
    }
  }
  const image = nativeImage.createFromBitmap(buf, { width: size, height: size, scaleFactor: 2 });
  if (platform === 'darwin') image.setTemplateImage(true);
  return image;
}
