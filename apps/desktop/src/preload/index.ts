import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { AppUpdateNotice, AppUpdateSnapshot, HostBridge, RecordingSessionEvent, RecordingShortcutKey, UpdatesHost } from '@baocut/ui';
import { BOT_ROUTE_CHANNEL, BOT_TAKE_ROUTE_CHANNEL, botRoute, type BotRoute } from '../main/bot/bot-route.ts';

type WebHost = NonNullable<HostBridge['web']>;
type WebTabState = Parameters<Parameters<WebHost['onState']>[0]>[0];

/**
 * 网页标签（架构设计 §12.10）：视图在主进程里，这里只转发调用与状态。参数在主进程里重新校验。
 */
let newTabListeners = 0;
const web: WebHost = {
  create: () => ipcRenderer.invoke('baocut:web-create'),
  navigate: (id, url) => ipcRenderer.invoke('baocut:web-navigate', id, url),
  back: (id) => ipcRenderer.send('baocut:web-back', id),
  forward: (id) => ipcRenderer.send('baocut:web-forward', id),
  reload: (id, ignoreCache) => ipcRenderer.send('baocut:web-reload', id, ignoreCache === true),
  find: (id, query, options) => ipcRenderer.send('baocut:web-find', id, { query, forward: options?.forward, next: options?.next }),
  stopFind: (id) => ipcRenderer.send('baocut:web-find-stop', id),
  setViewport: (id, size) => ipcRenderer.send('baocut:web-viewport', id, size ? { width: size.width, height: size.height } : null),
  onShortcut: (listener) => {
    const handler = (_event: IpcRendererEvent, value: Parameters<typeof listener>[0]) => listener(value);
    ipcRenderer.on('baocut:web-shortcut', handler);
    return () => void ipcRenderer.removeListener('baocut:web-shortcut', handler);
  },
  stop: (id) => ipcRenderer.send('baocut:web-stop', id),
  setZoom: (id, percent) => ipcRenderer.send('baocut:web-zoom', id, percent),
  setBounds: (id, bounds) =>
    ipcRenderer.send('baocut:web-bounds', id, { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }),
  setVisible: (id, visible) => ipcRenderer.send('baocut:web-visible', id, visible),
  destroy: (id) => ipcRenderer.send('baocut:web-destroy', id),
  adopt: (id) => ipcRenderer.invoke('baocut:web-adopt', id),
  release: (id) => ipcRenderer.send('baocut:web-release', id),
  onShowRequest: (listener) => {
    const handler = (_event: IpcRendererEvent, request: { tab: string; conversationId: string }) => listener(request);
    ipcRenderer.on('baocut:web-show-request', handler);
    return () => void ipcRenderer.removeListener('baocut:web-show-request', handler);
  },
  onState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: WebTabState) => listener(state);
    ipcRenderer.on('baocut:web-state', handler);
    return () => void ipcRenderer.removeListener('baocut:web-state', handler);
  },
  clearData: () => ipcRenderer.invoke('baocut:web-clear-data'),
  onNewTab: (listener) => {
    const handler = (_event: IpcRendererEvent, request: { id: string; url: string }) => listener({ id: request.id, url: request.url });
    ipcRenderer.on('baocut:web-new-tab', handler);
    // 主进程据此知道界面接得住：没有人接时它照旧提示「页面想开新窗口」。
    if (++newTabListeners === 1) ipcRenderer.send('baocut:web-new-tab-listening', true);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      ipcRenderer.removeListener('baocut:web-new-tab', handler);
      if (--newTabListeners === 0) ipcRenderer.send('baocut:web-new-tab-listening', false);
    };
  },
  // 网页标注（内置浏览器设计 §9）：选取模式、徽标、点徽标；登录子窗口。
  pickStart: (id) => ipcRenderer.invoke('baocut:web-pick-start', id),
  pickStop: (id) => ipcRenderer.invoke('baocut:web-pick-stop', id),
  onPick: (listener) => {
    const handler = (_event: IpcRendererEvent, event: Parameters<typeof listener>[0]) => listener(event);
    ipcRenderer.on('baocut:web-pick', handler);
    return () => void ipcRenderer.removeListener('baocut:web-pick', handler);
  },
  notesSet: (id, notes) =>
    ipcRenderer.invoke(
      'baocut:web-notes-set',
      id,
      notes.map((n) => ({ noteId: n.noteId, number: n.number, selector: n.selector, url: n.url })),
    ),
  noteReveal: (id, noteId) => ipcRenderer.invoke('baocut:web-note-reveal', id, noteId),
  onNoteClick: (listener) => {
    const handler = (_event: IpcRendererEvent, event: Parameters<typeof listener>[0]) => listener(event);
    ipcRenderer.on('baocut:web-note-click', handler);
    return () => void ipcRenderer.removeListener('baocut:web-note-click', handler);
  },
  childFocus: (id) => ipcRenderer.invoke('baocut:web-child-focus', id),
  // 本机网页（#146）：在这个标签里允许、撤销一个回环来源。
  allowLocal: (id) => ipcRenderer.invoke('baocut:web-allow-local', id),
  revokeLocal: (id) => ipcRenderer.send('baocut:web-revoke-local', id),
};

/**
 * 应用自动更新（架构设计 §2.6）：检查、下载、校验、换包都在主进程里，这里只转发调用并订阅状态与提醒。
 */
const updates: UpdatesHost = {
  get: () => ipcRenderer.invoke('baocut:updates-get'),
  onState: (listener) => {
    const handler = (_event: IpcRendererEvent, snapshot: AppUpdateSnapshot) => listener(snapshot);
    ipcRenderer.on('baocut:updates-state', handler);
    return () => void ipcRenderer.removeListener('baocut:updates-state', handler);
  },
  onNotice: (listener) => {
    const handler = (_event: IpcRendererEvent, notice: AppUpdateNotice) => listener(notice);
    ipcRenderer.on('baocut:updates-notice', handler);
    return () => void ipcRenderer.removeListener('baocut:updates-notice', handler);
  },
  configure: (prefs) => ipcRenderer.send('baocut:updates-configure', { autoCheck: prefs.autoCheck, autoDownload: prefs.autoDownload }),
  check: () => ipcRenderer.invoke('baocut:updates-check'),
  download: () => ipcRenderer.invoke('baocut:updates-download'),
  cancel: () => ipcRenderer.invoke('baocut:updates-cancel'),
  install: () => ipcRenderer.invoke('baocut:updates-install'),
  openDownloadPage: () => ipcRenderer.invoke('baocut:updates-open-download-page'),
};

/** 系统通知与徽标（产品设计 §3.1「提醒」）：参数在主进程里重新校验。 */
const notifications: NonNullable<HostBridge['notifications']> = {
  show: (notification) =>
    ipcRenderer.send('baocut:notify', { title: notification.title, body: notification.body, conversationId: notification.conversationId }),
  setBadge: (count) => ipcRenderer.send('baocut:set-badge', count),
  onClick: (listener) => {
    const handler = (_event: IpcRendererEvent, conversationId: string) => listener(conversationId);
    ipcRenderer.on('baocut:notification-click', handler);
    return () => void ipcRenderer.removeListener('baocut:notification-click', handler);
  },
};

/**
 * 录制（屏幕录制设计 §11）：启动器、选取覆盖层、控制条、摄像头浮窗、菜单栏图标与全局快捷键都在主进程开的小窗里；界面只打开启动器、
 * 把设置交过去、打开系统设置的隐私页（参数在主进程里重新校验）。可不可用由 Runtime 说。
 */
const recording: NonNullable<HostBridge['recording']> = {
  openSystemSettings: (permission) => ipcRenderer.invoke('baocut:recording-open-settings', permission),
  configure: (settings) => ipcRenderer.send('baocut:recording-configure', settings),
  open: (request) => ipcRenderer.send('baocut:recording-open', request),
  onSession: (listener) => {
    const handler = (_event: IpcRendererEvent, event: RecordingSessionEvent) => listener(event);
    ipcRenderer.on('baocut:recording-session', handler);
    return () => void ipcRenderer.removeListener('baocut:recording-session', handler);
  },
  // 启动器的齿轮（主进程已把这个窗口带到前台）：界面打开设置 › 通用 › 屏幕录制。
  onOpenSettings: (listener) => {
    const handler = () => listener();
    ipcRenderer.on('baocut:recording-open-app-settings', handler);
    return () => void ipcRenderer.removeListener('baocut:recording-open-app-settings', handler);
  },
  onShortcutFailed: (listener) => {
    const handler = (_event: IpcRendererEvent, failed: RecordingShortcutKey[]) => listener(failed);
    ipcRenderer.on('baocut:recording-shortcut-failed', handler);
    return () => void ipcRenderer.removeListener('baocut:recording-shortcut-failed', handler);
  },
};

/**
 * 渲染进程能用的全部原生能力。保持最小：业务请求不经过这里，界面直连 Runtime。
 * 形状与 @baocut/ui 的 HostBridge 一致。
 */
contextBridge.exposeInMainWorld('baocut', {
  platform: process.platform,
  onSessionLink: (listener) => {
    const take = () =>
      void ipcRenderer.invoke('baocut:take-session-link').then(
        (id: unknown) => {
          if (typeof id === 'string') listener(id);
        },
        () => {},
      );
    ipcRenderer.on('baocut:session-link', take);
    take();
    return () => void ipcRenderer.removeListener('baocut:session-link', take);
  },
  // 主进程说明连不上的原因（Runtime 起不来、在等旧版做完）：去掉 Electron 加的「Error invoking remote method …」前缀，界面直接显示。
  getConnection: () =>
    ipcRenderer.invoke('baocut:connection').catch((error: unknown) => {
      throw new Error(String(error instanceof Error ? error.message : error).replace(/^Error invoking remote method '[^']*': (?:Error: )?/, ''));
    }),
  pickDirectory: (options?: { title?: string }) => ipcRenderer.invoke('baocut:pick-directory', options),
  pickMediaFiles: () => ipcRenderer.invoke('baocut:pick-media'),
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  revealPath: (target: string) => ipcRenderer.invoke('baocut:reveal', target),
  openFile: (target: string) => ipcRenderer.invoke('baocut:open-file', target),
  // 删除项目品牌：BRAND.md 与 brand/ 移到废纸篓（路径在主进程里重新校验）。
  trashProjectBrand: (projectPath: string) => ipcRenderer.invoke('baocut:trash-project-brand', projectPath),
  web,
  updates,
  notifications,
  recording,
  openExternal: (url: string) => ipcRenderer.invoke('baocut:open-external', url),
  // macOS 的完全磁盘访问权限（架构设计 §12.11）：只在 macOS 提供；地址与确认都在主进程里。
  ...(process.platform === 'darwin'
    ? {
        systemAccess: {
          openFullDiskAccess: () => ipcRenderer.invoke('baocut:open-full-disk-access'),
          relaunch: () => ipcRenderer.invoke('baocut:relaunch-for-access'),
        },
      }
    : {}),
  pickMessageFiles: (options) => ipcRenderer.invoke('baocut:pick-message-files', options),
  pickFiles: (options) => ipcRenderer.invoke('baocut:pick-files', options),
  pickSavePath: (options) => ipcRenderer.invoke('baocut:pick-save-path', options),
  saveFile: (options) => ipcRenderer.invoke('baocut:save-file', options),
  // 下载 Runtime 媒体通道里的文件：主进程弹存储对话框并流式写盘（地址在主进程里重新校验）。
  saveUrl: (options) => ipcRenderer.invoke('baocut:save-url', options),
  // 我的声音 › 克隆新音色：录好的 WAV 写进临时目录，路径交给 Runtime（内容在主进程里重新校验）。
  writeRecording: (data) => ipcRenderer.invoke('baocut:write-recording', data),
  // 生成图片：粘贴或拖进来、没有本机路径的参考图写进临时目录，路径交给 Runtime（内容在主进程里重新校验）。
  writeImageRef: (data) => ipcRenderer.invoke('baocut:write-image-ref', data),
  // 轻量编辑器的标记截图：截窗口里预览画面那一块此刻的像素（位置在主进程里重新校验）。
  captureFrame: (rect) => ipcRenderer.invoke('baocut:capture-frame', rect),
  // 界面语言：主进程据此换应用菜单与对话框的语言（参数在主进程里重新校验）。
  setLocale: (locale) => ipcRenderer.send('baocut:set-locale', locale),
} satisfies HostBridge);

/**
 * Bot 后台服务把界面带到 Bot 页的某处（点系统通知、托盘里的任务，技术方案 §15.2）。主进程把路由存成待取并发提醒；这里在订阅时
 * 与每次提醒时去取，取到就交给界面，同一个路由只交付一次（`main/bot/bot-route.ts`）。`HostBridge` 还没有这一项，先单独挂在
 * `window.baocutBot` 上，界面接上 Bot 页时再并进去。
 */
contextBridge.exposeInMainWorld('baocutBot', {
  onRoute: (listener: (route: BotRoute) => void) => {
    const take = () =>
      void ipcRenderer.invoke(BOT_TAKE_ROUTE_CHANNEL).then(
        (raw: unknown) => {
          const route = botRoute(raw);
          if (route) listener(route);
        },
        () => {},
      );
    const handler = () => take();
    ipcRenderer.on(BOT_ROUTE_CHANNEL, handler);
    take();
    return () => void ipcRenderer.removeListener(BOT_ROUTE_CHANNEL, handler);
  },
});
