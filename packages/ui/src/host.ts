import type { Id, ListenHeard, Locale, MessageRef, RecordingOptions, RecordingSources, RecordingSummary, RecordingTarget, WebBuildNote } from '@baocut/protocol';
import type { FollowModel, PrompterBox } from './model/recording-prompter.ts';
import type { RecordingChoice, RecordingNotice } from './model/recording.ts';

/** 宿主（Electron 预加载脚本）提供的原生能力。界面包不直接依赖 Electron。 */
export interface HostBridge {
  platform: string;
  /** Session links opened by the desktop OS, including the initial launch. */
  onSessionLink?(listener: (conversationId: Id) => void): () => void;
  /** Web 服务未开放附件上传时为 false；桌面网关默认支持。 */
  supportsImageAttachments?: boolean;
  /** Same-origin, authenticated upload support for ordinary documents/media. */
  supportsFileAttachments?: boolean;
  getConnection(): Promise<{ endpoint: string; token: string }>;
  /**
   * 选一个本机目录；取消时 null。`title` 是对话框标题（例如选保存位置时），不给时是「打开项目目录」。
   * 浏览器里不能选，提示之后返回 null。
   */
  pickDirectory(options?: { title?: string }): Promise<string | null>;
  /** 选要导入的素材文件（视频、音频、图片）。取消时返回空数组。 */
  pickMediaFiles(): Promise<string[]>;
  /** 拖进窗口的文件在磁盘上的路径；不是本地文件时返回空字符串。 */
  pathForFile(file: File): string;
  revealPath(target: string): Promise<void>;
  /** 系统默认应用打开本地文档或媒体；null 不支持，空串成功，其余为系统错误。Web 没有此能力。 */
  openFile?(target: string): Promise<string | null>;
  /**
   * 删除项目品牌：把项目根目录的 `BRAND.md` 与 `brand/` 移到系统废纸篓 / 回收站（产品设计 §6.9）。桌面端才有；
   * Web 没有它，界面里没有删除入口。
   */
  trashProjectBrand?(projectPath: string): Promise<void>;
  /** 内嵌网页（桌面端才有）。浏览器预览里没有：网页标签显示「这个环境不能内嵌网页」。 */
  web?: WebHost;
  /** 用系统浏览器打开 http/https 网址（桌面端才有）。 */
  openExternal?(url: string): Promise<void>;
  /**
   * macOS 的完全磁盘访问权限（架构设计 §12.11）：只有 macOS 桌面端有。`openFullDiskAccess` 打开系统设置里的那一页；
   * `relaunch` 为让授权生效重新启动应用（手上有活时先确认，用户取消时返回 false）。Web 与别的系统没有它，界面不显示按钮。
   */
  systemAccess?: {
    openFullDiskAccess(): Promise<void>;
    relaunch(): Promise<boolean>;
  };
  /** 按类型选要打开的文件（系统的打开对话框）。取消时返回空数组。没有它的宿主里，界面把要用它的入口置灰。 */
  pickFiles?(options: PickFilesOptions): Promise<string[]>;
  /** 会话附件的统一选择器：本机文件和目录；支持的图片可附带原始字节。Web 没有本机路径能力。 */
  pickMessageFiles?(options: PickMessageFilesOptions): Promise<MessageFile[]>;
  /** 选一个保存位置（系统的存储对话框）。取消时返回 null。没有它时，原生另存为不可用；视频导出仍可交给 Runtime 保存。 */
  pickSavePath?(options: PickSavePathOptions): Promise<string | null>;
  /**
   * 把界面手上的文件字节存到用户在系统存储对话框里选的位置（对话框与写入都在主进程里），返回存下的路径；取消时 null，写不进去时抛错。
   * 桌面端才有；Web 没有它，界面改为交给浏览器下载（设计稿的导出，docs/design/canvas §8.3）。
   */
  saveFile?(options: SaveFileOptions): Promise<string | null>;
  /**
   * 下载 Runtime 媒体通道里的一个文件（`MediaHandle.url`）：系统存储对话框选位置，主进程按地址流式写盘，返回存下的路径；
   * 取消时 null，取不到或写不进去时抛错。没给 `defaultDir` 时对话框从系统的下载文件夹开始。地址只能是这个 Runtime 签发的句柄。
   * 桌面端才有；Web 没有它，界面改为交给浏览器下载（同源地址按 `download` 属性存）。
   */
  saveUrl?(options: SaveUrlOptions): Promise<string | null>;
  /**
   * 把界面里录好（或解码好）的一段 WAV 写进本机的临时目录，返回它的绝对路径，交给 Runtime 的 `library.put` 拷进用户库。
   * 桌面端才有（我的声音 › 克隆新音色）；Web 没有它，那一页本来也不在浏览器里。
   */
  writeRecording?(data: Uint8Array): Promise<string>;
  /**
   * 把粘贴或拖进来、没有本机路径的一张参考图（PNG、JPEG、WebP 字节）写进本机的临时目录，返回它的绝对路径，交给 Runtime 的
   * `generateImage` 当输入图。桌面端才有（生成图片的参考图）；Web 没有它，浏览器里的参考图只能从 Space 或素材库里选。
   */
  writeImageRef?(data: Uint8Array): Promise<string>;
  /**
   * 截下窗口里的一块画面（轻量编辑器的标记截图，lite-editor §4.1）：`rect` 是那块在窗口视口里的位置与大小（CSS 像素），返回这块此刻
   * 在屏幕上的像素（PNG 字节，按屏幕缩放比放大）；截不到时 null。预览里 HTML 动画的实时合成层画在沙箱 iframe 里、不在画布上，
   * 只有这样才截得到。桌面端才有；Web 没有它，界面退回拷预览画布。
   */
  captureFrame?(rect: CaptureRect): Promise<Uint8Array | null>;
  /**
   * 屏幕录制（屏幕录制设计 §11）：只有桌面端、Runtime 就在这台电脑上时才有；没有它的宿主（Web）不显示录制入口。
   * 启动器、选取覆盖层、控制条、摄像头浮窗、菜单栏图标与全局快捷键都在主进程开的小窗里；主界面只打开启动器、交设置。
   */
  recording?: RecordingHost;
  /** 应用自动更新（架构设计 §2.6，桌面端才有）。没有它的宿主里，更新相关的界面一概不出现。 */
  updates?: UpdatesHost;
  /** 系统通知与徽标（产品设计 §3.1「提醒」，桌面端才有）。没有它的宿主（Web）只在应用里提示。 */
  notifications?: NotificationsHost;
  /** 界面语言变了（启动时也调一次）：宿主据此换原生菜单与对话框的语言。没有它的宿主不管。 */
  setLocale?(locale: Locale): void;
  /**
   * 正在服务这个页面的构建与源码不一致的那些（CLI 独立使用与发布 §7.4，`GET /_build`）；问不到时空列表。Web 才有：桌面端的界面
   * 在开发时来自开发服务器、出货时与 Runtime 同一次构建，没有这个问题。
   */
  buildNotes?(): Promise<WebBuildNote[]>;
}

/** 录制在宿主一侧的部分（apps/desktop 的 `recording/`）。 */
export interface RecordingHost {
  /** 打开系统设置里对应的隐私页（屏幕录制、摄像头、麦克风、输入监控）；BaoCut 不替用户改。 */
  openSystemSettings(permission: RecordingPermissionPane): Promise<void>;
  /** 设置 › 通用 › 屏幕录制里交给主进程的几项，与菜单栏、快捷键打开启动器时用的落点。启动时与每次改动时调用。 */
  configure(settings: RecordingHostConfig): void;
  /** 打开录制启动器（`direct` 时直接进那种选取覆盖层）。启动器或覆盖层已经开着、或正在录时只把它带到前面。 */
  open(request: RecordingSessionRequest): void;
  /** 启动器开着、关了（取消、开始了、智能体那次被别处处理了）。 */
  onSession?(listener: (event: RecordingSessionEvent) => void): () => void;
  /** 启动器的齿轮：主窗口已带到前台，界面打开设置 › 通用 › 屏幕录制。 */
  onOpenSettings?(listener: () => void): () => void;
  /** 快捷键注册不上（被别的应用占了）时通知界面：给出没注册上的那几个（只在改了它们时才报）。 */
  onShortcutFailed?(listener: (failed: RecordingShortcutKey[]) => void): () => void;
}

export type RecordingPermissionPane = 'screen' | 'camera' | 'microphone' | 'inputMonitoring';

/** 十个全局快捷键（设计 §11「全局快捷键」）：缺省都不设。后三个是提词窗的，只在它开着时占用。 */
export type RecordingShortcutKey =
  | 'launcher'
  | 'display'
  | 'window'
  | 'area'
  | 'stop'
  | 'pause'
  | 'restart'
  | 'prompterToggle'
  | 'prompterPrev'
  | 'prompterNext';
export type RecordingShortcuts = Record<RecordingShortcutKey, string>;

export interface RecordingHostConfig {
  /** Electron accelerator；空串不用。 */
  shortcuts: RecordingShortcuts;
  /** 开始录制时主窗口：收到后台，或最小化（这次要把 BaoCut 录进去时都不动）。 */
  mainWindow: 'background' | 'minimize';
  /** 丢弃一次录制之后：什么也不做，或重新打开启动器（同一个落点）。 */
  afterDiscard: 'none' | 'launcher';
  /** 菜单栏（托盘）图标；关掉时录制中仍有停止图标。 */
  trayIcon: boolean;
  /** 菜单栏与快捷键打开时用的落点：此刻 Home 用的项目里的一个新视频。还不能录（远程、不支持）时 null。 */
  home: RecordingSessionRequest | null;
  /** 提词窗上次开没开、摆在哪（记在界面的本机存储里，主进程据此在启动器打开时一并打开它）。 */
  prompter: { open: boolean; box: PrompterBox | null };
}

/** 启动器从哪里打开：落点、落点那一行的字，智能体发起的那次（预先填好它的选项）。 */
export interface RecordingSessionRequest {
  /** `home`：Home 的项目（null 时开始时新建一个，名字是 `name`）。 */
  target: RecordingTarget | { home: { projectId: Id | null; name: string } };
  recordingId?: Id;
  /** 落点行：「新视频 · 项目名」、「加进 视频名」或「智能体请求录制」。 */
  landing: { text: string; note?: string; kind: 'new' | 'into' | 'agent' };
  /** 跳过启动器、直接进这种覆盖层（菜单栏与快捷键）。 */
  direct?: RecordingPickerKind;
}

export type RecordingPickerKind = 'display' | 'window' | 'area';

export type RecordingSessionEvent =
  | { type: 'opened' }
  | { type: 'closed'; outcome: 'cancelled' | 'started' | 'gone'; recordingId: Id | null };

// ---- 录制的小窗（apps/desktop 的 preload `recording-surface.ts` 交给页面的 `window.recordingSurface`） ----

export type RecordingSurfaceKind = 'launcher' | 'picker' | 'bar' | 'camera' | 'prompter';

/** 小窗打开时从主进程拿到的：哪一种、覆盖层盖着哪块屏幕（Electron 的全局坐标与对上的 Worker 屏幕 ID）。 */
export interface RecordingSurfaceInit {
  kind: RecordingSurfaceKind;
  platform: string;
  display: { bounds: { x: number; y: number; width: number; height: number }; workerDisplayId: string | null } | null;
}

/** 主进程推给每个小窗的同一份状态。 */
export interface RecordingSurfaceState {
  session: RecordingSessionView | null;
  /** 正在录的那一次（准备、倒计时、录制中、收尾）。 */
  recording: RecordingSummary | null;
  sources: { status: 'loading' | 'ready' | 'error'; sources: RecordingSources | null; message: string | null };
  /** 控制条要的设置。 */
  afterDiscard: 'none' | 'launcher';
  /** 正在录的那一次是电脑睡眠时自动暂停的，用户还没有继续（控制条提示一次）。 */
  pausedBySleep: boolean;
  prompter: RecordingPrompterState;
}

/** 提词窗（录制提词器设计）里归主进程管的那部分；稿子、念到哪、外观归提词窗的页面。 */
export interface RecordingPrompterState {
  open: boolean;
  /** 铺满它所在的那块屏幕；选取录制对象时先收回原来的大小。 */
  full: boolean;
  /** 开着时摆在哪（屏幕全局坐标，不含铺满与临时加高）：选区域时的工具条据此让开；没开时 null。 */
  box: PrompterBox | null;
  /** 这次会把提词窗录进画面：选了「也录进 BaoCut」，而录制程序没能把它单独排除。 */
  captured: boolean;
  /** 有当前视频的文稿可以带入（录进已有视频时）。 */
  video: boolean;
  /** 全局快捷键送来的动作；`seq` 每次加一，页面只认没见过的。 */
  command: { seq: number; key: 'toggle' | 'prev' | 'next' } | null;
  /** 跟随语音用的识别模型；还没问到时 null。 */
  follow: RecordingPrompterFollow | null;
}

/** 跟随语音能不能用、为什么（设计 §5.5）。 */
export interface RecordingPrompterFollow {
  model: FollowModel;
  /** 模型认得的语言（BCP-47）。 */
  languages: string[];
  /** 没装时要下载多少字节。 */
  bytes: number | null;
  /** 正在下载时的进度，0–1。 */
  progress: number | null;
}

export interface RecordingSessionView {
  /** 每次打开加一：小窗据此重置自己的局部状态。 */
  id: number;
  phase: 'launcher' | 'picker';
  picker: RecordingPickerKind;
  landing: RecordingSessionRequest['landing'];
  /** 智能体在 `waiting` 里填好的选项。 */
  agent: { recordingId: Id; options: RecordingOptions } | null;
  /** 还没落到这台电脑的设备上时 null（第一个拿到来源的小窗落一次，`resolve`）。 */
  choice: RecordingChoice | null;
  notices: RecordingNotice[];
  starting: boolean;
  error: string | null;
}

export type RecordingBarAction = 'pause' | 'resume' | 'stop' | 'restart' | 'discard';

export type RecordingSurfaceAction =
  | { type: 'resolve'; choice: RecordingChoice; notices: RecordingNotice[] }
  | { type: 'choose'; choice: RecordingChoice }
  /** 启动器里点一格或在列表里选定：打开那种覆盖层；覆盖层开着时再点同一格回到启动器。 */
  | { type: 'pick'; kind: RecordingPickerKind }
  /** 覆盖层：Esc 或录制卡的关闭，回到启动器。 */
  | { type: 'escape' }
  /** 关掉启动器（智能体发起的就是 `recordings.cancel`）。 */
  | { type: 'close' }
  | { type: 'start'; options: Partial<RecordingOptions> }
  | { type: 'permission'; permission: RecordingPermissionPane }
  | { type: 'settings' }
  | { type: 'refresh' }
  | { type: 'bar'; action: RecordingBarAction }
  /** 控制条小窗要的高度（警示卡、确认卡出现时变高，底边不动）。 */
  | { type: 'bar-height'; height: number }
  /** 摄像头浮窗：画面的大小与位置（屏幕全局坐标；null 是缺省位置），`pad` 是画面外留给工具条与把手的边。 */
  | { type: 'camera-bounds'; box: { width: number; height: number }; pos: { x: number; y: number } | null; pad: { side: number; top: number } }
  | { type: 'camera-close' }
  /** 打开或收起提词窗（启动器、控制条、提词窗自己）。 */
  | { type: 'prompter-open'; open: boolean }
  /** 拖着移动或缩放提词窗（屏幕全局坐标）；松手那一下 `final`，主进程把它收进屏幕，回话里是实际的位置。 */
  | { type: 'prompter-bounds'; box: PrompterBox; final: boolean }
  | { type: 'prompter-full'; full: boolean }
  /** 菜单与弹层画在窗里面，窗太矮放不下：打开前把窗往下（`up` 时往上）加高这么多，关掉后给 0 收回。提词窗自己的大小不变。 */
  | { type: 'prompter-room'; height: number; up: boolean }
  /** 提词窗里按了 Esc：把键盘交还给别的窗口。 */
  | { type: 'prompter-blur' }
  /** 带入稿子：当前视频的文稿，或用系统对话框选的文本文件。取消时回话里没有 `script`。 */
  | { type: 'prompter-script'; from: 'video' | 'file' }
  /** 跟随语音要不要听着：说要听就开始加载模型（`language` 是稿子的语言，null 让模型自己判断）。 */
  | { type: 'prompter-listen'; on: boolean; language: string | null }
  /** 麦克风的一小段声音（16 kHz 单声道、16 位小端），`at` 是它末尾的时刻；轮到识别的那一次回话里有听到的文字。 */
  | { type: 'prompter-voice'; pcm: Uint8Array; at: number }
  /** 下载跟随语音用的识别模型。 */
  | { type: 'prompter-download' };

/** 带入的稿子：视频文稿是已经排好段的文字（不含剪掉的部分与说话人）；文件给原始字节，编码与 Markdown 由页面处理。 */
export type RecordingPrompterScript = { from: 'video'; text: string } | { from: 'file'; name: string; bytes: Uint8Array };

export type RecordingSurfaceReply = { ok: true; box?: PrompterBox; script?: RecordingPrompterScript; heard?: ListenHeard | null } | { ok: false; message: string; messageRef?: MessageRef };

export interface RecordingSurfaceBridge {
  init(): Promise<RecordingSurfaceInit>;
  onState(listener: (state: RecordingSurfaceState) => void): () => void;
  act(action: RecordingSurfaceAction): Promise<RecordingSurfaceReply>;
}

/**
 * 系统通知与徽标：要不要提醒由界面决定（`model/attention.ts`），宿主只交给系统。平台差异见 apps/desktop 的 `notifications.ts`。
 */
export interface NotificationsHost {
  /** 发一条系统通知；系统不支持时什么都不做。点它时窗口回到前台，`onClick` 收到这条的 `conversationId`。 */
  show(notification: { title: string; body: string; conversationId: string }): void;
  /** 徽标上的数（macOS 的 Dock、Linux 的启动器），0 清掉。Windows 没有数字徽标，不管。 */
  setBadge(count: number): void;
  onClick(listener: (conversationId: string) => void): () => void;
}

/** `captureFrame` 要截的那块：相对窗口视口左上角的 CSS 像素。 */
export interface CaptureRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 打开 / 存储对话框里的一组文件类型：扩展名不带点，`*` 表示所有文件。 */
export interface FileFilter {
  name: string;
  extensions: string[];
}

export interface PickFilesOptions {
  title?: string;
  buttonLabel?: string;
  filters?: FileFilter[];
  /** 允许多选；默认单选。 */
  multiple?: boolean;
}

export interface MessageFile {
  path: string;
  kind: 'file' | 'directory';
  /** 仅用户刚选中的、符合附图大小与格式上限的图片。 */
  image?: { mimeType: string; bytes: Uint8Array };
}

export interface PickMessageFilesOptions {
  title: string;
  filesLabel: string;
  foldersLabel: string;
  cancelLabel: string;
  /** Agent 能收图片时才读取图片字节；否则只传本机引用。 */
  images: boolean;
}

export interface PickSavePathOptions {
  title?: string;
  buttonLabel?: string;
  /** 建议的文件名（只取文件名部分，目录由系统对话框决定）。 */
  defaultName?: string;
  /** 系统保存对话框初始打开的绝对目录；不给时沿用系统的位置。 */
  defaultDir?: string;
  filters?: FileFilter[];
}

export interface SaveFileOptions extends PickSavePathOptions {
  /** 要写进去的内容。 */
  data: Uint8Array;
}

export interface SaveUrlOptions extends PickSavePathOptions {
  /** 要下载的媒体地址（`MediaHandle.url`）。 */
  url: string;
}

/**
 * 网页标签（架构设计 §12.10）：宿主给每个标签一个独立的原生网页视图（`persist:web` 分区、沙箱、没有预加载脚本）。
 * 视图盖在界面之上，位置由界面经 `setBounds` 报给宿主（窗口内的 CSS 像素）。
 */
export interface WebHost {
  /** 新建一个网页视图，先隐藏；返回标签 id。 */
  create(): Promise<string>;
  /** 打开一个网址。被规则拒绝时不打开，同时推一条带 `blocked` 的状态。 */
  navigate(id: string, url: string): Promise<WebNavigateResult>;
  back(id: string): void;
  forward(id: string): void;
  reload(id: string, ignoreCache?: boolean): void;
  find(id: string, query: string, options?: { forward?: boolean; next?: boolean }): void;
  stopFind(id: string): void;
  setViewport(id: string, size: { width: number; height: number } | null): void;
  onShortcut(listener: (event: { id: string; action: 'focus-address' | 'find' | 'reload' | 'force-reload' }) => void): () => void;
  stop(id: string): void;
  /** 缩放百分比，宿主收进 50–200。 */
  setZoom(id: string, percent: number): void;
  setBounds(id: string, bounds: { x: number; y: number; width: number; height: number }): void;
  setVisible(id: string, visible: boolean): void;
  destroy(id: string): void;
  /**
   * 接过智能体开的标签（内置浏览器设计 §9）：不新建视图，用宿主现成的那个；之后这个窗口的请求够得着它。
   * 标签不在、不归智能体、是临时标签时失败。返回标签 id。
   */
  adopt(id: string): Promise<string>;
  /** 智能体的标签不再显示：挪回停放窗口，不销毁（用户关掉它用 `destroy`）。 */
  release(id: string): void;
  /** `browser_open` 带 `show`：宿主告诉界面哪条会话的哪个标签想显示，显不显示由界面判断；返回取消订阅。 */
  onShowRequest(listener: (request: { tab: string; conversationId: string }) => void): () => void;
  /** 所有标签的状态变化；返回取消订阅。 */
  onState(listener: (state: WebTabState) => void): () => void;
  /** 清掉网页分区里的 Cookie、存储与缓存（给设置页的按钮用）。 */
  clearData(): Promise<void>;
  /**
   * 用户在网页里点出来的普通新标签（`target="_blank"` 的链接、不带窗口特性的 `window.open`，内置浏览器设计 §7）：宿主不开窗口，
   * 告诉显示来源标签（`id`）的窗口要开的地址（已过地址规则）。界面在同一个标签条上开成新的网页标签。挂了监听的窗口才收到；
   * 没有人挂时宿主照旧推 `notice: popup`。返回取消订阅。
   */
  onNewTab?(listener: (request: { id: string; url: string }) => void): () => void;
  /**
   * 进入选取模式（网页标注，内置浏览器设计 §9）：指针停在元素上时宿主在页面上画出高亮和标签名、尺寸，点一下选中它，页面收不到这次点击。
   * 选中后仍留在选取模式（可以连着选几个），直到 `pickStop`、用户按 Esc（Esc 不到页面）、主框架换页、标签关掉，或智能体对这个标签
   * 开始做事；每种结束都推一条 `ended`。标签必须显示在调用的窗口里、不是临时或匿名标签、智能体没在操作它，否则失败。
   */
  pickStart?(id: string): Promise<void>;
  /** 退出选取模式（推 `ended`，`reason: 'stopped'`）；不在选取模式时什么都不做。 */
  pickStop?(id: string): Promise<void>;
  /** 选取模式的事件：选中一个元素（`picked`）、选取模式结束（`ended`）。只发给显示这个标签的窗口；返回取消订阅。 */
  onPick?(listener: (event: WebPickEvent) => void): () => void;
  /**
   * 这个标签上的全部标注（每次给完整的列表）：宿主在网址（不算 `#` 后面）与 `url` 相同的页面上，给 `selector` 找到的元素画编号徽标和外框；
   * 页面重载、换页后回到这个网址时重画，列表变短时去掉多出来的。标注的文字不进页面，页面里只有编号和选择器。
   */
  notesSet?(id: string, notes: WebNoteAnchor[]): Promise<void>;
  /** 把标注的元素滚进视野并闪一下；元素不在当前页面上时返回 false。 */
  noteReveal?(id: string, noteId: string): Promise<boolean>;
  /** 用户在页面上点了标注的徽标：带一张那一刻的整页截图和元素位置。只发给显示这个标签的窗口；返回取消订阅。 */
  onNoteClick?(listener: (event: WebNoteClickEvent) => void): () => void;
  /**
   * 本机网页（#146）：标签此刻拦在一个可以允许的回环来源上（`error.origin`）时，在这个标签里允许这个来源并打开被拦下的地址。
   * 允许的范围由宿主记下的那个来源决定；只在这个标签、只到它离开这个来源、撤销或关掉为止；智能体不能读、不能操作这个标签。
   * 不能允许时交回 false。
   */
  allowLocal?(id: string): Promise<boolean>;
  /** 撤销这个标签的本机许可：页面换成空白页，显示「被拒绝」（可以再允许）。 */
  revokeLocal?(id: string): void;
  /** 把标签开着的登录子窗口（`WebTabState.child`）显示出来并给它焦点。是用户点的，所以要抢焦点；没有子窗口时什么都不做。 */
  childFocus?(id: string): Promise<void>;
}

/** `onPick` 的事件。`ended.reason`：`escape` 用户按了 Esc；`navigated` 主框架换页；`agent` 智能体开始操作这个标签；`closed` 标签关了；`stopped` 调了 `pickStop`。 */
export type WebPickEvent =
  | { id: string; type: 'picked'; pick: WebPick }
  | { id: string; type: 'ended'; reason: 'escape' | 'navigated' | 'agent' | 'closed' | 'stopped' };

/** 选中元素的大致类别（宿主按标签名和角色归类，认不出的是 `element`）。 */
export type WebPickKind = 'heading' | 'paragraph' | 'link' | 'button' | 'image' | 'input' | 'list-item' | 'element';

/** 选中的一个元素。 */
export interface WebPick {
  /** 这次选取的 id（宿主生成，每次不同）。 */
  pickId: string;
  /** 选中时页面的网址。 */
  url: string;
  /** 尽量唯一的 CSS 选择器：元素的 id 唯一时用 id，否则是一段短的 `nth-of-type` 路径；最长 300 个字符。 */
  selector: string;
  kind: WebPickKind;
  /** 小写标签名，如 `h2`、`input`。 */
  tag: string;
  /** 无障碍角色（显式的或隐含的），没有时是空字符串。 */
  role: string;
  /** 无障碍名称，去掉首尾空白，最多 80 个字符。 */
  name: string;
  /** 看得见的文字，最多 500 个字符。输入框、文本域、下拉框从不带用户填的值，只有它的标签文字。 */
  text: string;
  /** 元素在视口里的位置（CSS 像素）。 */
  rect: { x: number; y: number; width: number; height: number };
  /** 选中那一刻整个视口的 PNG（data URL），不带选取高亮和标注徽标；按设备像素，宽高都不超过 2560。 */
  still: string;
  /** 只有这个元素的 PNG（data URL），不带高亮和徽标：元素在视口里的部分，缩到长边不超过 1024 像素；元素不在视口里或是敏感输入框（密码框、`autocomplete` 为 `cc-*`、`one-time-code`、`current-password`、`new-password`）时是空字符串。 */
  crop: string;
}

/** `notesSet` 的一条：哪个网址上的哪个元素，画第几号。 */
export interface WebNoteAnchor {
  noteId: string;
  number: number;
  selector: string;
  url: string;
}

/** `onNoteClick` 的事件：`still` 是点击那一刻的视口截图（同 `WebPick.still`，不带徽标），`rect` 是元素此刻在视口里的位置。 */
export interface WebNoteClickEvent {
  id: string;
  noteId: string;
  still: string;
  rect: { x: number; y: number; width: number; height: number };
}

/** 被宿主拒绝的原因：不是网址、不是 http/https、本机回环地址、应用自己的页面。 */
export type WebBlockReason = 'invalid' | 'scheme' | 'loopback' | 'app-origin';

export type WebNavigateResult = { ok: true; url: string } | { ok: false; reason: WebBlockReason };

export type WebTabError =
  /**
   * `origin`：拦下的是本机回环来源，且用户可以在这个标签里允许它（用户开的标签，不是应用自己的服务，#146）。界面据此给
   * 「在此标签页允许」（`allowLocal`）；没有时只能交给系统浏览器。
   */
  | { kind: 'blocked'; reason: WebBlockReason; url: string; origin?: string }
  | { kind: 'failed'; code: number; description: string; url: string }
  | { kind: 'crashed' };

export interface WebTabState {
  id: string;
  url: string;
  title: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  error: WebTabError | null;
  find?: { query: string; active: number; matches: number };
  notice?: WebTabNotice | null;
  /** 在选取模式里（`pickStart` 到 `ended`）。 */
  picking?: boolean;
  /** 用户在这个标签里允许的本机来源（`allowLocal`，#146）；没有时为 null 或不带。 */
  localOrigin?: string | null;
  /** 页面开着的登录子窗口（内置浏览器设计 §7）：`host` 是它此刻的主机名，跟着它换页；关掉后是 null。`childFocus` 把它叫到前面。 */
  child?: { host: string } | null;
}

/**
 * 网页标签上的一条提示（`serial` 每条递增，界面据此判断是不是新的、关掉的是哪条）：
 * - `popup`：拦下了页面想开的窗口（太密，或界面没挂 `onNewTab`）；`permission`：拒绝了页面要的权限。
 * - `downloading`、`downloaded`、`download-failed`：用户在这个标签里点的下载开始了、存好了（`path` 是存到的绝对路径，在用户的
 *   下载目录里，不覆盖已有的文件）、没存成（太密、目录不能写、中断）。`filename` 是存下的文件名。
 * - `download`：旧版把下载交给系统浏览器时用的，宿主不再发。
 */
export type WebTabNotice =
  | { serial: number; kind: 'popup' | 'download' | 'permission' }
  | { serial: number; kind: 'downloading' | 'download-failed'; filename: string }
  | { serial: number; kind: 'downloaded'; filename: string; path: string };

/**
 * 应用自动更新（架构设计 §2.6、设计稿 §17.7）：检查更新源、后台下载、校验大小与摘要、换包都在宿主的主进程里，
 * Runtime 不参与。状态机也在主进程（`apps/desktop/src/main/app-update-rules.ts`）；界面只镜像它推来的状态、
 * 发起动作，并在安装前过停止屏障（有活动任务时先问用户）。下载完成从不自动重启；已下载时正常退出应用，主进程在退出途中
 * 装好、不重新打开。
 */
export interface UpdatesHost {
  /** 现在的状态。 */
  get(): Promise<AppUpdateSnapshot>;
  /** 状态变了就推一份完整的；返回取消订阅。 */
  onState(listener: (snapshot: AppUpdateSnapshot) => void): () => void;
  /** 自动检查之后要提醒的事（toast）；返回取消订阅。 */
  onNotice(listener: (notice: AppUpdateNotice) => void): () => void;
  /** 更新偏好（Runtime 持有的 `updates.autoCheck` / `updates.autoDownload`，§5.10）。收到之前主进程不做自动检查。 */
  configure(prefs: AppUpdatePrefs): void;
  /** 手动检查（关于页的「检查更新」与出错后的「重试」）。 */
  check(): Promise<void>;
  /** 下载并校验（「下载并安装」与下载出错后的「重试」）：下载到 100% 后先校验、就位，再进「已下载」。 */
  download(): Promise<void>;
  /** 取消在下的下载（含 100% 之后的校验段），回到「有新版本」。 */
  cancel(): Promise<void>;
  /** 「重启并更新」：起换包程序，然后应用正常退出，换完重新打开。停止屏障由界面在调用前过完。 */
  install(): Promise<void>;
  /** 用系统浏览器打开下载页。 */
  openDownloadPage(): Promise<void>;
}

export interface AppUpdatePrefs {
  autoCheck: boolean;
  autoDownload: boolean;
}

/** 安装包的形态：macOS 的公证 ZIP（主路径）与 DMG（兼容），Windows 的安装器。 */
export type AppUpdateFormat = 'zip' | 'dmg' | 'exe';

/** schema-1 更新清单里这一版的信息（主进程校验过）。说明的语言由界面挑。 */
export interface AppUpdateInfo {
  version: string;
  build: number;
  date: string;
  /** 新版本要求的最低系统版本（只在 macOS 上比较）。 */
  minimumSystemVersion: string | null;
  notes: string;
  /** 各语言的说明，键是语言码（`zh-Hans`、`en`…）。 */
  notesLocalized: Record<string, string>;
  format: AppUpdateFormat;
  url: string;
  size: number;
  /** 64 位十六进制，小写。 */
  sha256: string;
}

/**
 * 出错的类别，界面按它出文案：检查失败、下载没完成、校验不过（文件已删）、签名与当前应用不一致、
 * 安装没完成、这台机器不能自己换包（已显示安装包并打开下载页）。
 */
export type AppUpdateFailure = 'check' | 'download' | 'verify' | 'signature' | 'install' | 'manual';

/**
 * 更新的状态（设计稿 model-app-update.js 的状态机）。`available.bg` / `ready.bg` 是在途的静默检查（自动检查发起时
 * 已有新版本或已下载，显示态不变）；`systemUnmet` 是新版本要求、本机达不到的 macOS 版本。`downloading` 的 `pct` 到 100
 * 之后是校验段（核对、解开、验签），完了才进 `ready`。
 */
export type AppUpdateState =
  | { k: 'unsupported'; why: 'dev' | 'appStore' }
  | { k: 'idle' }
  | { k: 'checking' }
  | { k: 'upToDate' }
  | { k: 'available'; info: AppUpdateInfo; systemUnmet?: string; bg?: boolean }
  | { k: 'downloading'; info: AppUpdateInfo; pct: number }
  | { k: 'ready'; info: AppUpdateInfo; path: string; bg?: boolean }
  | { k: 'installing'; info: AppUpdateInfo }
  | { k: 'error'; failure: AppUpdateFailure; info: AppUpdateInfo | null };

export interface AppUpdateSnapshot {
  state: AppUpdateState;
  /** 上次检查的时刻（unix 秒）；这次启动还没检查过时 null。 */
  lastCheckAt: number | null;
  /** 正在运行的版本。 */
  current: { version: string; build: number };
}

/** 自动检查之后的提醒：自动下载关着时「可以更新了」，后台下载好了「已下载」（每个 build 一次）。 */
export type AppUpdateNotice = { kind: 'available'; info: AppUpdateInfo } | { kind: 'ready'; info: AppUpdateInfo };
