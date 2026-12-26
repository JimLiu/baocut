import type { Id } from './domain.ts';
import type { JobError } from './jobs.ts';

/**
 * 屏幕录制（屏幕录制设计 §7、§11–§13）：Runtime 持有录制会话，Recording Worker 采集，停止之后收尾、导入成视频里的素材、
 * 录制清单、屏幕取景文档、实例与联动组。
 *
 * - 同一时刻只有一次录制（`RECORDING_BUSY`）。每次录制有自己的 `recordingId`（不是清单的文档 ID）：会话目录、导入的幂等键都按它。
 * - 会话里的智能体调 `record` 时录制停在 `waiting`：界面在 `recordings` 主题上看到它（`requestedBy` 是会话），弹出预先填好的面板；
 *   用户按开始（`recordings.start` 带 `recordingId`）才采集，关掉面板（`recordings.cancel`）任务以取消结束。
 * - 桌面端自己的入口直接 `recordings.start`（不带 `recordingId`）。
 * - 只录 Runtime 所在的这台电脑：Web 服务不开放 `recordings.*` 与这个主题。
 */

/** 录制的状态（屏幕录制设计 §7）。`in-timeline` 才算成功；`failed` 与 `discarded` 之前写下的文件留到用户恢复或删除。 */
export type RecordingState =
  | 'waiting'
  | 'preparing'
  | 'countdown'
  | 'recording'
  | 'paused'
  | 'stopping'
  | 'finalizing'
  | 'importable'
  | 'importing'
  | 'in-timeline'
  | 'failed'
  | 'discarded';

export const RECORDING_STATES: readonly RecordingState[] = [
  'waiting',
  'preparing',
  'countdown',
  'recording',
  'paused',
  'stopping',
  'finalizing',
  'importable',
  'importing',
  'in-timeline',
  'failed',
  'discarded',
];

/** 录什么：一块屏幕（不给 ID 是主屏幕）、一个窗口、屏幕上的一块区域（逻辑点，`displayId` 不给是主屏幕）。 */
export type RecordingSource =
  | { kind: 'display'; displayId?: string }
  | { kind: 'window'; windowId: string }
  | { kind: 'area'; displayId?: string; rect: { x: number; y: number; width: number; height: number } };

export type RecordingCursorMode = 'separate' | 'baked' | 'none';
export type RecordingKeysMode = 'off' | 'shortcuts' | 'all';

/** 一次录制的选项（`record` 的参数，§12）。缺省见 `RECORDING_DEFAULTS`。 */
export interface RecordingOptions {
  source: RecordingSource;
  /** 摄像头的设备 ID；null 不录。 */
  camera: string | null;
  /** 麦克风的设备 ID；`'default'` 是系统缺省的麦克风；null 不录。 */
  microphone: string | null;
  systemAudio: boolean;
  cursor: RecordingCursorMode;
  keys: RecordingKeysMode;
  /** 屏幕的目标帧率。 */
  fps: number;
  /** 倒计时秒数；0 不倒计时。 */
  countdown: number;
  /** 到时自动停止（秒）；null 不限。 */
  duration: number | null;
  /** 收尾时按点击生成自动缩放（引擎的 `regenerateAutoZooms`）；鼠标模式是 `none` 时不生成。 */
  autoZoom: boolean;
  /** 完成后让桌面端打开编辑器。 */
  open: boolean;
  /**
   * 整屏与区域录制时也录进 BaoCut 自己的窗口。缺省（不给或 false）排除桌面端的窗口；选单个窗口时不起作用。
   * 后加的可选字段：旧的调用方不给。
   */
  includeSelf?: boolean;
}

export const RECORDING_DEFAULTS: RecordingOptions = {
  source: { kind: 'display' },
  camera: null,
  microphone: 'default',
  systemAudio: false,
  cursor: 'separate',
  keys: 'off',
  fps: 30,
  countdown: 3,
  duration: null,
  autoZoom: true,
  open: true,
};

/**
 * 录进哪个视频：已有的视频（素材入库，联动组放在 `at` 秒处的新轨道上，缺省 0），或新建一个（在项目或会话的来源目录里）。
 */
export type RecordingTarget =
  | { videoId: Id; at?: number }
  | { create: { name?: string; projectId?: Id; conversationId?: Id } };

/** 一路流此刻的样子（§12 `recordings status`）。 */
export interface RecordingStreamStatus {
  role: 'screen' | 'camera' | 'microphone' | 'system-audio' | 'pointer' | 'keyboard';
  device: { id?: string; name?: string } | null;
  /** 正在录（暂停与设备断开时 false）。 */
  active: boolean;
  /** 设备中途断开过（清单用 `coverage` 照实记下）。 */
  lost?: boolean;
}

/** 导入完成后的结果（`record` 与任务的结果）。 */
export interface RecordingResult {
  videoId: Id;
  /** 这次录制的会话 ID（`recordings status` 的参数）。后加的字段：之前落盘的结果里没有。 */
  recordingId?: Id;
  /** 录制清单的文档 ID。 */
  manifestDocumentId: Id;
  screenViewDocumentId: Id;
  groupId: Id;
  itemIds: Id[];
  /** 有效录制长度（秒）。 */
  duration: number;
  /**
   * @deprecated 恒为 false：导入时已经按点击生成自动缩放（`regenerateAutoZooms`）。只为旧的读取方留着，不要再读。
   */
  autoZoomPending: boolean;
}

export interface RecordingSummary {
  recordingId: Id;
  state: RecordingState;
  /** 收尾与导入的后台任务（`kind: 'recording'`）；还没建（等待开始之前不会没有）时 null。 */
  jobId: Id | null;
  options: RecordingOptions;
  target: RecordingTarget;
  /** 智能体在会话里发起的（等界面按开始）。 */
  requestedBy: { conversationId: Id } | null;
  createdAt: string;
  /** 第一段开始采集的时刻；还没开始时 null。 */
  startedAt: string | null;
  /** 已录时长（秒，不含暂停）。 */
  elapsed: number;
  /** 倒计时剩下的秒数（只在 `countdown` 时有）。 */
  countdownLeft?: number;
  /** 采集中落点磁盘的剩余空间（字节，约每 5 秒更新）；还没量过时没有。 */
  freeBytes?: number;
  streams: RecordingStreamStatus[];
  /** 新建或录进的视频；新建的还没建出来时 null。 */
  videoId: Id | null;
  /** 上次 Runtime 退出时没有收完：可以 `recordings.recover` 或 `recordings.discard`。 */
  unfinished: boolean;
  /** 磁盘写下的文件（录制目录）。 */
  dir: string;
  error: JobError | null;
  result: RecordingResult | null;
}

/** 系统权限的状态。`unknown` 是这个平台问不出来。 */
export type SystemAccessState = 'granted' | 'denied' | 'not-determined' | 'restricted' | 'unknown';

export interface RecordingPermissions {
  screen: SystemAccessState;
  camera: SystemAccessState;
  microphone: SystemAccessState;
  inputMonitoring: SystemAccessState;
}

/** 缺的系统权限（错误的 `details.systemAccess`）：哪一项、在系统设置里的位置（英文的路径，界面按自己的语言另说）。 */
export interface SystemAccessNeed {
  permission: keyof RecordingPermissions;
  state: SystemAccessState;
  settingsPath: string;
}

export interface RecordingDisplay {
  id: string;
  name: string;
  width: number;
  height: number;
  scale: number;
  primary: boolean;
}

export interface RecordingWindow {
  id: string;
  title: string;
  app: string;
  width: number;
  height: number;
  /** 窗口此刻在屏幕上的位置（逻辑点，相对所在屏幕的左上角）与所在屏幕；问不出时没有这一项。后加的可选字段。 */
  bounds?: { displayId: string; x: number; y: number; width: number; height: number };
  /** 窗口从前到后的次序（0 在最前）；问不出时没有。 */
  order?: number;
}

export interface RecordingDevice {
  id: string;
  name: string;
  default?: boolean;
}

/**
 * 这台电脑不能录的机器可读原因（`RecordingSources.unavailable.code`，以及 `recordings.*` 方法的 `RECORDING_UNAVAILABLE` 错误的
 * `details.unavailable.code`；`recordings` 主题与智能体工具的同名错误只有 `details.reason`）：
 * - `platform-unsupported`：这个系统还不能录（Worker 回答不支持，或 Runtime 没有录制服务）。
 * - `remote-runtime`：请求来自远程或对外的连接（Web、对外服务）；`recordings.*` 以 `RECORDING_UNAVAILABLE` 拒绝，只出现在错误里。
 * - `no-desktop`：这台电脑上没开着 BaoCut 桌面端（命令行自己拉起的 Runtime，屏幕录制设计 §14）。
 * - `worker-missing`：找不到 Recording Worker。
 * 以后可能加新的代码：不认识的按「不能录」处理，显示 `message`。
 */
export type RecordingUnavailableCode = 'platform-unsupported' | 'remote-runtime' | 'no-desktop' | 'worker-missing';

export interface RecordingUnavailable {
  code: RecordingUnavailableCode;
  /** 给人看的说明，Runtime 按自己的语言写好（与 `reason` 同一段文字）。 */
  message: string;
}

/** `recordings_sources` 的结果（§12）。窗口的名字可能带出隐私：只在本机用，不进对外服务。 */
export interface RecordingSources {
  platform: string;
  /** 这台电脑此刻能不能录。不能时 `unavailable` 给出原因；能列出的来源（`no-desktop` 时）照样列出。 */
  available: boolean;
  /** 不能录时给人看的原因（Runtime 的语言）；能录时 null。机器可读的原因在 `unavailable.code`。 */
  reason: string | null;
  /** 不能录时的原因；能录时没有这一项。 */
  unavailable?: RecordingUnavailable;
  /** 录制落点（Runtime Home 的 `recordings/`）所在磁盘的剩余空间；读不出时没有这一项。 */
  disk?: { freeBytes: number };
  permissions: RecordingPermissions;
  displays: RecordingDisplay[];
  /**
   * 按从前到后排好（有 `order` 的在前）。`bounds.displayId` 与 `displays[].id` 同一套；跨屏的窗口归到与它相交面积最大的
   * 屏幕，坐标仍相对那块屏幕的左上角，可以为负或越界。
   */
  windows: RecordingWindow[];
  cameras: RecordingDevice[];
  microphones: RecordingDevice[];
}

/** `recordings` 主题：快照是当前的与没有收完的录制（新的在前），变了逐条送整条摘要。 */
export interface RecordingsSnapshot {
  recordings: RecordingSummary[];
}

export type RecordingsEvent =
  | { type: 'recording.upsert'; recording: RecordingSummary }
  | { type: 'recording.removed'; recordingId: Id };

/** `recordings.start`：带 `recordingId` 时开始等待中的那一次（可以改选项），不带时新开一次（桌面端的入口）。 */
export interface RecordingStartParams {
  recordingId?: Id;
  options?: Partial<RecordingOptions>;
  target?: RecordingTarget;
}

/** `recordings.listenPush` 的声音：16 kHz 单声道、16 位小端样本；一次至多这么多秒。 */
export const LISTEN_SAMPLE_RATE = 16_000;
export const LISTEN_PUSH_MAX_SECONDS = 1;

/**
 * 听人念稿（录制提词器设计 §5）用的识别模型（`recordings.listenModel`）：`ready` 装好了；`missing` 没装；`downloading` 正在装；
 * `failed` 装了但用不了（Worker 不在、反复崩溃、正在挪模型目录）；`unsupported` 这台电脑跑不了。
 */
export interface ListenModel {
  bundleId: string;
  state: 'ready' | 'missing' | 'downloading' | 'failed' | 'unsupported';
  /** 能听的语言（BCP 47）。 */
  languages: string[];
  /** `missing` 时还要下载多少，就是 `models.install` 要确认的 `confirmBytes`；`downloading` 时一共多少。不知道时 null。 */
  bytes: number | null;
  /** `downloading` 时装到哪了（0–1）；不知道时 null。 */
  progress: number | null;
}

/**
 * 一个监听会话的状态：`idle` 没有（没开始、停了、断过）；`loading` 在加载模型；`busy` 别的任务正用着模型，空出来自动接上；`ready`
 * 在听；`slow` 这台电脑跟不上，`failed` 出错了——这两种已经让出模型，不会自己恢复，要先停下再开始。
 */
export type ListenState = 'idle' | 'loading' | 'busy' | 'ready' | 'slow' | 'failed';

/** 听到的最近几秒：`at` 是这几秒末尾的时刻，就是那次送声音时给的 `at`。 */
export interface ListenHeard {
  text: string;
  at: number;
}
