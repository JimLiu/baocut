import fs from 'node:fs/promises';
import path from 'node:path';
import { BrowserWindow, Menu, app, dialog, ipcMain, nativeTheme, powerMonitor, session, shell } from 'electron';
import { MCP_INTERFACE_VERSION, PROTOCOL_VERSION, RUNTIME_VERSION, onLocaleChange, setLocale } from '@baocut/protocol';
import { injectedBuild, installEntryOf, resolveRuntimeHome } from '@baocut/runtime-storage';
import { appMenuTemplate } from './app-menu.ts';
import { installAppUpdates } from './app-update-ipc.ts';
import type { AppUpdateService } from './app-update-service.ts';
import { M } from './main-copy.ts';
import { messageFileProperties, messageFiles } from './message-files.ts';
import { localeFromRenderer, startupLocale } from './main-locale.ts';
import { packagedResources } from './packaged-resources.ts';
import { quitChoice, quitPrompt, relaunchPrompt, restartChoice, type QuitChoice } from './quit-prompt.ts';
import { openFullDiskAccess, relaunchForAccess } from './system-access.ts';
import { RuntimeSupervisor } from './runtime-supervisor.ts';
import { installWebTabs } from './web-tabs.ts';
import { installBrowserHost, type BrowserHost } from './browser-host/host-channel.ts';
import { installNotifications } from './notifications.ts';
import { installSessionLinks } from './session-links.ts';
import { BUNDLE_ID } from './app-update-rules.ts';
import { openLocalFile } from './open-local-file.ts';
import { trashProjectBrand } from './trash-brand.ts';
import { showInFolder } from './reveal-path.ts';
import { installStdioErrorGuards } from './stdio-errors.ts';
import { saveDialogPath, saveFileData } from './save-dialog-path.ts';
import { downloadToFile, runtimeMediaUrl } from './save-url.ts';
import { writeImageRef } from './image-ref-file.ts';
import { captureRect } from './capture-frame.ts';
import { writeRecording } from './recording-file.ts';
import { desktopRuntimeHeaders, desktopRuntimeResponseHeaders, isDesktopRuntimeRequest } from './runtime-origin.ts';
import { installBotService, type BotService } from './bot/bot-service.ts';
import { afterHiddenLaunch, launchedHidden, opensAtLogin } from './bot/login-item.ts';
import { installRecordingService, type RecordingService } from './recording/recording-service.ts';

/**
 * 桌面端主进程：找到或启动 Runtime、开窗口、提供少量原生能力（选目录、在文件夹中显示）。
 * 业务逻辑都在 Runtime 里；界面经 WebSocket 直连 Runtime，主进程不转发业务请求（架构设计 §11.1）。
 *
 * 只做定义、没有副作用：入口（`index.ts`）先判断这次是不是离屏宿主，不是才调 `startDesktopApp`。
 */
export function startDesktopApp(): void {
  installStdioErrorGuards();
  // 只留一个应用实例（Bot 技术方案 §15.2）：Bot 常驻托盘时再次打开应用（或开机启动之后用户再点图标），交给已有的实例开窗口。
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  const devServerUrl = process.env.ELECTRON_RENDERER_URL;
  const isDev = !app.isPackaged;
  // 开发态（`npm run dev` / 未打包运行）用带「DEV」标记的图标，和装好的正式版一眼区分；打包后 macOS / Windows
  // 从包里的 .icns / .ico 读，不走这里。开发时 app.getAppPath() 是 apps/desktop，图标由 `npm run icons` 生成（tools/app-icon）。
  const devIcon = isDev ? path.join(app.getAppPath(), 'build', 'icon-dev.png') : undefined;

  // 开发时用仓库里的 .dev/baocut-home，不碰 ~/.baocut。BAOCUT_HOME 可以覆盖。
  const home = resolveRuntimeHome({
    ...process.env,
    BAOCUT_HOME: process.env.BAOCUT_HOME || (isDev ? path.resolve(app.getAppPath(), '../../.dev/baocut-home') : ''),
  });

  const runtimeScript = path.join(__dirname, 'runtime.js');
  const supervisor = new RuntimeSupervisor({
    home,
    // 默认开发态也迁移历史数据；只有调用者显式给出的 Home 才默认保持沙盒隔离。
    legacyAutoDetect: !process.env.BAOCUT_HOME,
    script: runtimeScript,
    allowedOrigins: devServerUrl ? [new URL(devServerUrl).origin] : [],
    echoLogs: isDev,
    // 正式版本的密钥与节点令牌存在系统的安全存储里（没有实现的平台如实报告不可用，不回退到文件）；开发时用明文文件，
    // 不写钥匙串；首次历史迁移可以只读旧凭据（架构设计 §2.7、§6.8）。
    credentialStore: app.isPackaged ? 'keychain' : 'file',
    // Worker、凭据助手、内置模板与 skill、模型数据、Web 客户端：打包脚本（tools/package-desktop.mjs）把它们放进 resources；
    // 开发时 Runtime 从仓库里找。
    resources: app.isPackaged ? packagedResources(process.resourcesPath) : null,
    // 从链接导入的默认下载目录：系统的下载文件夹（Windows 的已知文件夹、Linux 的 XDG 目录），取不到时 Runtime 用 ~/Downloads。
    downloadsDir: systemDownloadsDir(),
    // 旧版项目导入询问的默认目录在系统的文稿 / 文档文件夹下（Windows 的已知文件夹可能被移到别的盘）。
    documentsDir: systemDocumentsDir(),
    systemLanguages: () => app.getPreferredSystemLanguages(),
    // 这一份安装的版本与位置：同一个 Home 上版本不同的 CLI Runtime 空闲时换成自己的，更新前停下从本包拉起的那个
    // （CLI 独立使用与发布 §4.2、§4.3）。Runtime 入口对同一个文件算出同样的 `entry` 与 `build`。
    identity: {
      own: { runtimeVersion: RUNTIME_VERSION, protocolVersion: PROTOCOL_VERSION, interfaceVersion: MCP_INTERFACE_VERSION, build: injectedBuild() },
      entry: installEntryOf(runtimeScript),
    },
  });

  /** 应用更新的服务；就绪之前退出时还没有。 */
  let updates: AppUpdateService | null = null;
  /** Bot 后台服务（技术方案 §15.2）：托盘、通知、常驻判断。就绪之前还没有。 */
  let bot: BotService | null = null;
  /** 录制的小窗、菜单栏图标与全局快捷键（屏幕录制设计 §11）。就绪之前还没有。 */
  let recording: RecordingService | null = null;
  const appContents = new Set<number>();
  const hasSessionLink = installSessionLinks(appContents, showWindow);
  let runtimeEndpoint: string | null = null;

  async function connection() {
    const target = await supervisor.connection();
    runtimeEndpoint = target.endpoint;
    return target;
  }

  function createWindow(): BrowserWindow {
    const win = new BrowserWindow({
      width: 1280,
      height: 820,
      minWidth: 960,
      minHeight: 600,
      show: false,
      title: 'BaoCut',
      icon: devIcon,
      titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
      trafficLightPosition: { x: 18, y: 14 },
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1d1d1d' : '#f8f8f8',
      webPreferences: {
        preload: path.join(__dirname, '../preload/index.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: false,
      },
    });
    win.once('ready-to-show', () => win.show());
    const contentsId = win.webContents.id;
    appContents.add(contentsId);
    win.webContents.once('destroyed', () => appContents.delete(contentsId));

    // 开发时把渲染进程的警告和错误也打到终端。
    if (isDev) {
      win.webContents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
        if (level === 'warning' || level === 'error') console.error(`[renderer:${level}] ${message} (${sourceId}:${lineNumber})`);
      });
      // i18n-ignore: 开发时打到终端的诊断日志
      win.webContents.on('render-process-gone', (_event, details) => console.error('[renderer] 进程退出', details));
    }

    // 窗口里只跑自己的页面；外部链接交给系统浏览器。
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (event, url) => {
      if (devServerUrl && url.startsWith(devServerUrl)) return;
      event.preventDefault();
      if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    });

    if (devServerUrl) void win.loadURL(devServerUrl);
    else void win.loadFile(path.join(__dirname, '../renderer/index.html'));
    // 有窗口了：Windows / Linux 上窗口全关时代为入口挂上的托盘可以拿掉（设置里开着图标的照旧）。
    bot?.monitor.syncTray();
    return win;
  }

  /** 应用自己的窗口：不含录制控制条之类主进程另开的小窗口。 */
  function appWindows(): BrowserWindow[] {
    return BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && appContents.has(win.webContents.id));
  }

  /** 打开应用窗口并带到前台；没有窗口时新开一个（托盘、通知把应用从后台叫回来）。 */
  function showWindow(): BrowserWindow {
    const existing = appWindows()[0];
    if (!existing) return createWindow();
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }

  ipcMain.handle('baocut:connection', () => connection());

  // 选目录：默认是打开项目目录；界面给了标题（例如选保存位置）时用它，按钮写「选择」。标题来自渲染进程，只收短字符串。
  ipcMain.handle('baocut:pick-directory', async (event, request?: { title?: unknown }) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const title = typeof request?.title === 'string' && request.title.trim() ? request.title.trim().slice(0, 200) : null;
    const options: Electron.OpenDialogOptions = {
      title: title ?? M.openProjectTitle,
      buttonLabel: title ? M.choose : M.open,
      properties: ['openDirectory', 'createDirectory'],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle('baocut:pick-media', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: M.importAssetsTitle,
      buttonLabel: M.importButton,
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: M.mediaFilter,
          extensions: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'png', 'jpg', 'jpeg', 'gif', 'webp'],
        },
        { name: M.allFilesFilter, extensions: ['*'] },
      ],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('baocut:pick-files', async (event, raw: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const opts = (raw ?? {}) as { title?: unknown; buttonLabel?: unknown; filters?: unknown; multiple?: unknown };
    const options: Electron.OpenDialogOptions = {
      title: dialogText(opts.title) ?? M.openFileTitle,
      buttonLabel: dialogText(opts.buttonLabel) ?? M.open,
      properties: opts.multiple === true ? ['openFile', 'multiSelections'] : ['openFile'],
      filters: dialogFilters(opts.filters),
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle('baocut:pick-message-files', async (event, raw: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return [];
    const opts = (raw ?? {}) as { title?: unknown; filesLabel?: unknown; foldersLabel?: unknown; cancelLabel?: unknown; images?: unknown };
    const title = dialogText(opts.title) ?? M.openFileTitle;
    let folders = false;
    if (process.platform !== 'darwin') {
      const { response } = await dialog.showMessageBox(win, {
        title,
        message: title,
        buttons: [
          dialogText(opts.filesLabel) ?? M.openFileTitle,
          dialogText(opts.foldersLabel) ?? M.openProjectTitle,
          dialogText(opts.cancelLabel) ?? M.close,
        ],
        defaultId: 0,
        cancelId: 2,
      });
      if (response === 2) return [];
      folders = response === 1;
    }
    const result = await dialog.showOpenDialog(win, {
      title,
      buttonLabel: M.choose,
      properties: messageFileProperties(process.platform, folders),
    });
    return result.canceled ? [] : messageFiles(result.filePaths, opts.images === true);
  });

  /** 系统存储对话框：选保存位置与保存文件共用。取消时 null。 */
  const showSaveDialog = async (event: Electron.IpcMainInvokeEvent, raw: unknown): Promise<string | null> => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const opts = (raw ?? {}) as { title?: unknown; buttonLabel?: unknown; defaultName?: unknown; defaultDir?: unknown; filters?: unknown };
    const defaultPath = saveDialogPath(opts.defaultName, opts.defaultDir);
    const options: Electron.SaveDialogOptions = {
      title: dialogText(opts.title) ?? M.save,
      buttonLabel: dialogText(opts.buttonLabel) ?? M.save,
      filters: dialogFilters(opts.filters),
      properties: ['createDirectory', 'showOverwriteConfirmation'],
      ...(defaultPath ? { defaultPath } : {}),
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  };

  ipcMain.handle('baocut:pick-save-path', (event, raw: unknown) => showSaveDialog(event, raw));

  // 把界面手上的文件存到用户在对话框里选的位置（设计稿的导出，docs/design/canvas §8.3）。只收应用窗口主框架发来的；
  // 路径只由对话框给，渲染进程只给内容与建议的文件名。
  ipcMain.handle('baocut:save-file', async (event, raw: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) return null;
    const data = saveFileData((raw as { data?: unknown } | null)?.data);
    const file = await showSaveDialog(event, raw);
    if (file) await fs.writeFile(file, data);
    return file;
  });

  // 下载 Runtime 媒体通道里的文件（图片、音视频、生成的结果）：主进程按地址流式写到用户在对话框里选的位置，不经渲染进程的内存，
  // 也不交给系统浏览器（句柄就是凭证）。只收应用窗口主框架发来的、这个 Runtime 的媒体地址；路径只由对话框给，
  // 界面没给初始目录时从系统的下载文件夹开始。
  ipcMain.handle('baocut:save-url', async (event, raw: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) return null;
    const opts = (raw ?? {}) as { url?: unknown; defaultDir?: unknown };
    const url = runtimeMediaUrl(opts.url, runtimeEndpoint);
    if (!url) throw new Error('not a BaoCut media address');
    const file = await showSaveDialog(event, { ...opts, defaultDir: opts.defaultDir ?? systemDownloadsDir() });
    if (file) await downloadToFile(url, file);
    return file;
  });

  // 我的声音 › 克隆新音色：界面录好的 WAV 写进系统临时目录，返回路径给 Runtime 拷进用户库。只收应用窗口主框架发来的，
  // 文件名由主进程起，内容只收 WAV 且有上限。
  ipcMain.handle('baocut:write-recording', async (event, raw: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    return writeRecording(raw);
  });

  // 生成图片的参考图：粘贴或从浏览器拖进来的图片只有字节，写进系统临时目录，返回路径给 Runtime。只收应用窗口主框架发来的，
  // 文件名与扩展名由主进程按文件头起，只收 PNG、JPEG、WebP 且有上限。
  ipcMain.handle('baocut:write-image-ref', async (event, raw: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    return writeImageRef(raw);
  });

  // 轻量编辑器的标记截图：截应用窗口里预览画面那一块此刻的像素（HTML 动画的实时合成层只有这样截得到）。只收应用窗口主框架发来的，
  // 位置在主进程里重新校验；窗口没画出来时（最小化、遮住）给 null。
  ipcMain.handle('baocut:capture-frame', async (event, raw: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    const image = await event.sender.capturePage(captureRect(raw));
    return image.isEmpty() ? null : new Uint8Array(image.toPNG());
  });

  // macOS 的完全磁盘访问权限（架构设计 §12.11）：打开系统设置里的那一页（地址写死），以及为让授权生效重新启动。
  // 只收应用窗口主框架发来的；重新启动先确认（有活时），并把自己起的 Runtime 一起停掉：后台留着的旧 Runtime 拿不到新授权。
  ipcMain.handle('baocut:open-full-disk-access', async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    await openFullDiskAccess((url) => shell.openExternal(url));
  });
  ipcMain.handle('baocut:relaunch-for-access', async (event) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    return relaunchForAccess({
      platform: process.platform,
      confirm: async () => {
        const options = relaunchPrompt(await supervisor.activeWork().catch(() => null), workingBotTasks());
        if (!options) return true;
        const parent = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
        return restartChoice(response) === 'restart';
      },
      prepare: () => {
        quitWithoutAsking = true;
        relaunching = true;
      },
      relaunch: () => app.relaunch(),
      quit: () => app.quit(),
    });
  });

  ipcMain.handle('baocut:reveal', (_event, target: unknown) => {
    showInFolder(target, (file) => shell.showItemInFolder(file));
  });

  // 删除项目品牌：BRAND.md 与 brand/ 移到废纸篓 / 回收站。只收应用窗口主框架发来的，路径在主进程里重新校验。
  ipcMain.handle('baocut:trash-project-brand', async (event, projectPath: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) throw new Error('not allowed');
    await trashProjectBrand(projectPath, (target) => shell.trashItem(target));
  });

  ipcMain.handle('baocut:open-file', (event, target: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender) || event.senderFrame !== event.sender.mainFrame) return null;
    return openLocalFile(target, (file) => shell.openPath(file));
  });

  // 界面语言：界面换语言（启动时也一次）时告诉主进程，只认出货语言；只收应用窗口发来的（网页标签没有预加载脚本，发不了）。
  ipcMain.on('baocut:set-locale', (event, value: unknown) => {
    if (!BrowserWindow.fromWebContents(event.sender)) return;
    const locale = localeFromRenderer(value);
    if (locale) setLocale(locale);
  });

  /** 按当前语言设应用菜单；已经显示的菜单换掉。对话框在打开时取文案，不用重建。 */
  function installAppMenu(): void {
    Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(process.platform, app.name)));
  }

  onLocaleChange(() => {
    if (app.isReady()) installAppMenu();
  });

  // 网页标签：独立分区的原生网页视图（架构设计 §12.10）。界面与浏览器宿主共用这张表。
  const webOrigins = devServerUrl ? [new URL(devServerUrl).origin] : [];
  // 用户在网页标签里点的下载存进下载目录：设置 `downloads.directory`（浏览器宿主连上 Runtime 后报来），没设时是系统的下载文件夹，
  // 与 `downloads_save` 同一个（Runtime 那边没设置时用 `BAOCUT_DOWNLOADS_DIR`，即这里的 `systemDownloadsDir()`）。
  let configuredDownloadsDir: string | null = null;
  const webTabs = installWebTabs({
    appOrigins: webOrigins,
    // Runtime 网关（`ws://127.0.0.1:<端口>`）：用户也不能在网页标签里允许它的端口（#146）。Runtime 重启后端口会变，每次现取。
    protectedOrigins: () => (runtimeEndpoint ? [runtimeEndpoint.replace(/^ws(s?):/, 'http$1:')] : []),
    downloadsDirectory: () => configuredDownloadsDir ?? systemDownloadsDir(),
    agentDownloadsRoot: path.join(app.getPath('userData'), 'browser-downloads'),
  });
  /** 浏览器宿主（内置浏览器设计 §3）：主进程自己连 Runtime，替智能体开、读、截图网页标签。就绪之前还没有。 */
  let browserHost: BrowserHost | null = null;
  // 系统通知与徽标（产品设计 §3.1「提醒」）。Windows 的通知认进程的 AppUserModelID，要与安装器给开始菜单快捷方式设的 appId 一致。
  installNotifications();
  if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId(BUNDLE_ID);

  app.whenReady().then(() => {
    if (isDev && devServerUrl) {
      const appOrigin = new URL(devServerUrl).origin;
      const requests = session.defaultSession.webRequest;
      requests.onBeforeSendHeaders((details, callback) => {
        const trusted = isDesktopRuntimeRequest(details, runtimeEndpoint, appOrigin, appContents);
        callback({ requestHeaders: trusted ? desktopRuntimeHeaders(details.requestHeaders) : details.requestHeaders });
      });
      requests.onHeadersReceived((details, callback) => {
        const trusted = isDesktopRuntimeRequest(details, runtimeEndpoint, appOrigin, appContents);
        callback({ responseHeaders: trusted ? desktopRuntimeResponseHeaders(details.responseHeaders ?? {}, appOrigin) : details.responseHeaders });
      });
    }
    // 界面还没告诉主进程语言之前，菜单与对话框按系统的首选语言（BAOCUT_LOCALE 设了时以它为准）。
    setLocale(startupLocale(app.getPreferredSystemLanguages()));
    installAppMenu();
    // 先把 Runtime 拉起来，窗口加载期间并行进行。
    // i18n-ignore: 诊断日志，只打到主进程的终端
    void connection().catch((error) => console.error('[baocut] Runtime 启动失败', error));
    // 应用自动更新（架构设计 §2.6）：检查、下载、校验都在 Main 里，Runtime 不参与。
    updates = installAppUpdates({
      // 换包程序已经起了、在等应用退出：这次退出不能取消，不问手上的活。
      quit: () => {
        quitWithoutAsking = true;
        quitInHurry = true;
        app.quit();
      },
    });
    // 系统关机、重启或注销（macOS、Linux）：退出对话框会挡住系统，不问，照常停。Windows 上这时不发 `before-quit`，用不着。
    powerMonitor.on('shutdown', () => {
      quitWithoutAsking = true;
      quitInHurry = true;
    });
    // macOS 的 Dock 图标不认 BrowserWindow 的 icon，开发态单独设。
    if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon);
    // Bot 后台服务（技术方案 §15.2）：主进程自己连 Runtime，管托盘、通知、常驻与开机启动。
    bot = installBotService({
      connection,
      version: app.getVersion(),
      platform: process.platform,
      appWindows,
      showWindow,
      quitCompletely: () => {
        quitWithoutAsking = true;
        app.quit();
      },
      onResidency: (resident, status) => {
        supervisor.setResident(resident);
        // 常驻结束（没有活要等了）且窗口都关着：回到普通的生命周期，Windows / Linux 上退出。暂停了自动运行的不退，
        // 留着托盘好恢复。
        if (!resident && !status?.paused && quitState === 'idle' && process.platform !== 'darwin' && BrowserWindow.getAllWindows().length === 0) {
          app.quit();
        }
      },
      loginItemApi: app,
    });
    browserHost = installBrowserHost({
      connection,
      version: app.getVersion(),
      tabs: webTabs,
      appOrigins: webOrigins,
      onDownloadsDirectory: (dir) => {
        configuredDownloadsDir = dir;
      },
    });
    // 开机自动启动（隐藏方式）：只起 Runtime，不开窗口（托盘按设置挂，Windows / Linux 上没有窗口时总会挂上）；没有活要等就直接退出，
    // 不是 Bot 登记的登录项（用户自己加的）照普通启动开窗口。
    if (!hasSessionLink() && launchedHidden(process.platform, process.argv, app)) {
      void bot.monitor.ready.then(() => {
        if (!bot || BrowserWindow.getAllWindows().length > 0 || quitState !== 'idle') return;
        const next = afterHiddenLaunch(process.argv, bot.monitor.settings ? opensAtLogin(bot.monitor.settings) : undefined, bot.monitor.resident);
        if (next === 'window') createWindow();
        else if (next === 'quit') app.quit();
      });
    } else {
      createWindow();
    }
    // 录制（屏幕录制设计 §11）：主进程自己连 Runtime，开录制的小窗，管菜单栏图标、全局快捷键与收起、放回应用窗口。
    recording = installRecordingService({
      connection,
      version: app.getVersion(),
      platform: process.platform,
      appWindows,
      showWindow,
      page: devServerUrl ? { url: devServerUrl } : { file: path.join(__dirname, '../renderer/index.html') },
      preload: path.join(__dirname, '../preload/recording-surface.js'),
      quit: () => app.quit(),
    });
    app.on('activate', () => {
      if (appWindows().length === 0) createWindow();
    });
  });

  function onAllWindowsClosed(): void {
    // Bot 后台服务常驻时窗口全关不退出（所有平台）。Windows / Linux 上这时托盘是回来的唯一入口，设置里没开也挂上。
    if (bot?.monitor.resident) {
      bot.monitor.syncTray();
      return;
    }
    if (process.platform !== 'darwin') app.quit();
  }
  app.on('window-all-closed', onAllWindowsClosed);
  // 停放窗口（内置浏览器设计 §10）是 BaseWindow：Electron 的 `window-all-closed` 数它，它在时不发。最后一个 BrowserWindow
  // 关掉而它还在时代发一次。
  app.on('browser-window-created', (_event, win) => {
    win.once('closed', () => {
      setImmediate(() => {
        if (webTabs.parking.alive && BrowserWindow.getAllWindows().length === 0) onAllWindowsClosed();
      });
    });
  });

  /** `asking`：退出对话框开着；`stopping`：在停 Runtime，之后的退出（再按一次退出，或最后的 `app.quit`）直接放行。 */
  let quitState: 'idle' | 'asking' | 'stopping' = 'idle';
  /** 这次退出不问手上的活：换包程序已在等应用退出，或系统在关机。 */
  let quitWithoutAsking = false;
  /** 这次退出等不得（换包程序在等、系统在关机）：录制不等收尾，停成下次可以恢复的。 */
  let quitInHurry = false;
  /** 这次退出是为了重新启动（授权生效）：不把待装的更新交给换包程序，换包程序不会重新打开应用。 */
  let relaunching = false;
  app.on('before-quit', (event) => {
    if (quitState === 'stopping') return;
    event.preventDefault();
    if (quitState === 'asking') return;
    quitState = 'asking';
    // 按下退出那一刻的录制：对话框开着时倒计时会走完，按下时还在倒数的照样丢掉（屏幕录制设计 §11「退出」）。
    const recordingAsked = recording?.quitSnapshot() ?? null;
    void (async () => {
      // 对话框出了错也要能退出，不卡在 asking。
      const choice = quitWithoutAsking ? 'stop' : await confirmQuit().catch((): AppQuitChoice => 'stop');
      if (choice === 'keep') {
        // Bot 常驻、用户选了保持后台：关掉窗口，主进程与 Runtime 留着（托盘）。
        quitState = 'idle';
        // 正在录的那次照录，它的小窗留着；还没开始的启动器一起收掉。
        recording?.cancelSession();
        for (const win of BrowserWindow.getAllWindows()) if (!recording?.isSurfaceWindow(win)) win.close();
        return;
      }
      if (choice === 'cancel') {
        quitState = 'idle';
        // Windows / Linux 上关掉最后一个窗口会退出：取消之后不能留下一个没有窗口的应用。
        if (process.platform !== 'darwin' && BrowserWindow.getAllWindows().length === 0) createWindow();
        return;
      }
      quitState = 'stopping';
      bot?.dispose();
      // 网页标签与停放窗口先关：停放窗口在，Electron 不认为窗口都关了。
      browserHost?.dispose();
      webTabs.dispose();
      // 录制中退出（屏幕录制设计 §11「退出」）：先停止并保存，停下 Runtime 时就不是「没收完」。选了停止时等它导入完（有上限）；
      // 留在后台时 Runtime 自己导完。等不得的退出不在这里停，Runtime 停下时把它留成可以恢复的。
      if (!quitInHurry) await recording?.stopForQuit({ wait: choice === 'stop', asked: recordingAsked });
      recording?.dispose();
      if (choice === 'background') await supervisor.detach();
      await supervisor.stop().catch(() => {});
      // 要装更新（「重启并更新」或退出即安装）：同一个 Home 上从本包拉起的 CLI Runtime 空闲时也请它停下（CLI 独立使用与发布 §4.3）。
      if (choice === 'stop' && !relaunching && updatePending(updates)) await supervisor.releaseForUpdate();
      // 退出即安装（架构设计 §2.6）：Runtime 停下之后把已下载、已就位的更新交给换包程序，换完不重新打开。有时限、不抛；
      // 「重启并更新」引起的退出已在安装中，这里什么都不做。留在后台继续的 Runtime 还在用旧包里的文件，更新留到下次退出再装。
      // 之后停掉还在跑的下载与校验。
      if (choice === 'stop' && !relaunching) await updates?.installOnQuit();
      updates?.dispose();
      app.quit();
    })();
  });

  /** 正在做的 bot 任务的标题；功能开关关着、还没取到时是空的。 */
  function workingBotTasks(): string[] {
    return bot?.monitor.status?.workingThreads.map((task) => task.title) ?? [];
  }

  /**
   * 自己起的 Runtime 手上还有活时问用户（架构设计 §2.2、产品设计 §7.8）：在后台继续、停止并退出，或取消。没有活、问不到或
   * 连的是别人的 Runtime 时不问，照常停。
   */
  async function confirmQuit(): Promise<AppQuitChoice> {
    // Bot 常驻：Bot 会在后台继续工作；保持后台 / 彻底退出 / 取消（技术方案 §15.2）。
    if (bot?.monitor.resident) {
      const choice = await bot.confirmResidentQuit(BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? null);
      return choice === 'quit' ? 'stop' : choice;
    }
    const options = quitPrompt(await supervisor.activeWork(), workingBotTasks());
    if (!options) return 'stop';
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    if (parent?.isMinimized()) parent.restore();
    const { response } = parent ? await dialog.showMessageBox(parent, options) : await dialog.showMessageBox(options);
    return quitChoice(response);
  }
}

/** 退出时的选择：`keep` 是 Bot 常驻时的「保持后台」（主进程不退，只关窗口）。 */
type AppQuitChoice = QuitChoice | 'keep';

function systemDownloadsDir(): string | null {
  try {
    return app.getPath('downloads');
  } catch {
    return null;
  }
}

function systemDocumentsDir(): string | null {
  try {
    return app.getPath('documents');
  } catch {
    return null;
  }
}

/** 渲染进程给的对话框参数：只收认得的字段，类型不对的丢掉。 */
function dialogFilters(value: unknown): Electron.FileFilter[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const filters = value.flatMap((f: unknown) => {
    const { name, extensions } = (f ?? {}) as { name?: unknown; extensions?: unknown };
    if (typeof name !== 'string' || !Array.isArray(extensions)) return [];
    const exts = extensions.filter((e): e is string => typeof e === 'string' && /^(\*|[A-Za-z0-9]{1,16})$/.test(e));
    return exts.length ? [{ name: name.slice(0, 100), extensions: exts }] : [];
  });
  return filters.length ? filters : undefined;
}

function dialogText(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.slice(0, 100) : undefined;
}

/** 有一份已下载、等着装的更新，或「重启并更新」已在安装中。 */
function updatePending(updates: AppUpdateService | null): boolean {
  const kind = updates?.snapshot().state.k;
  return kind === 'ready' || kind === 'installing';
}
