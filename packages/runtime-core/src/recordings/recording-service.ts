import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TopicLog, type Logger, type TopicSubscription } from '@baocut/harness';
import type { HostedJob, JobManager, PipelineTargets, VideoLease, VideoPlace } from '@baocut/jobs';
import { findBundledBinary, JsonLineWorker, WorkerRequestError, type WorkerCommand } from '@baocut/process-host';
import {
  newId,
  refOf,
  RECORDING_DEFAULTS,
  RpcError,
  type Id,
  type JobError,
  type JobPhase,
  type JobRecord,
  type JobSubmitter,
  type Localized,
  type RecordingOptions,
  type RecordingPermissions,
  type RecordingSources,
  type RecordingState,
  type RecordingStreamStatus,
  type RecordingSummary,
  type RecordingTarget,
  type RecordingUnavailableCode,
  type RecordingsEvent,
  type RecordingsSnapshot,
  type SystemAccessNeed,
} from '@baocut/protocol';
import { RcRecordings } from '@baocut/protocol/messages/runtime-core';
import type { VideoService } from '../videos/video-service.ts';
import { importRecording } from './recording-import.ts';
import type { RecordingListener } from './listening.ts';
import { buildPackage, RecordingPackageError, type ProbeDuration } from './recording-package.ts';
import {
  excludeResult,
  helloResult,
  RECORDING_WORKER_PROTOCOL,
  SETTINGS_PATHS,
  sourcesResult,
  startResult,
  workerEvent,
  type WorkerHello,
  type WorkerSources,
  type WorkerExclusion,
  type WorkerStartParams,
} from './worker-protocol.ts';

/**
 * 录制会话（屏幕录制设计 §7、§11–§13）：同一时刻只有一次录制，状态机、Recording Worker 的启停与崩溃、收尾与导入、没收完的恢复。
 *
 * - 目录：`<root>/<recordingId>/session.json`（摘要、新视频占下的位置、发起者），`capture/`（Worker 写的文件与日志），
 *   `package/`（换算出的指针轨与键盘轨）。导入成功之后整个目录删掉（素材已经以 `managed` 复制进视频）。
 * - 任务：每次录制一个托管任务（`kind: 'recording'`）。等待开始时是 `running` + `queued`，采集时 `recording` / `paused`，
 *   收尾 `finalizing`，导入 `applying`；进度是已录秒数，没有总量。
 * - 取消（`jobs.cancel`）与 Runtime 停止（中断）在采集中途时：停下 Worker、保留文件，录制变成可恢复的 `importable`。
 * - 启动时扫描目录：上次没收完的（采集中、收尾中、导入中）记成 `importable` + `unfinished`，等用户恢复或删除，不自动删。
 * - 开始采集之前就失败的（权限在开始时被拒、Worker 起不来）：状态 `failed` 带着错误，`recordings.status` / `list` 查得到，
 *   直到用户丢弃或 Runtime 重启（最多留最近 10 次）；不能恢复。取消与丢弃的从此查不到（`RECORDING_NOT_FOUND`）。
 */

const ACTIVE: ReadonlySet<RecordingState> = new Set(['waiting', 'preparing', 'countdown', 'recording', 'paused', 'stopping', 'finalizing', 'importing']);
const CAPTURING: ReadonlySet<RecordingState> = new Set(['recording', 'paused']);
const BEFORE_CAPTURE: ReadonlySet<RecordingState> = new Set(['waiting', 'preparing', 'countdown']);
const RECOVERABLE: ReadonlySet<RecordingState> = new Set(['importable', 'failed']);

const RECORDING_WORKER_ENV = 'BAOCUT_RECORDING_WORKER';
/** 开始之前要求的最少剩余空间；低于 `warnFreeBytes`（约十分钟）只记警告。 */
const MIN_FREE_BYTES = 512 * 1024 * 1024;
const WARN_FREE_BYTES = 2 * 1024 * 1024 * 1024;
const DISK_POLL_MS = 5000;
/** 开始采集之前就失败的录制在内存里留几次（`recordings.status` 查得到原因）。 */
const KEPT_EARLY_FAILURES = 10;
/** 打包的桌面端的 bundle id（`apps/desktop` 的 App ID）：整屏录制缺省排除它的窗口。 */
export const DESKTOP_BUNDLE_ID = 'com.baocut.app';

/**
 * 什么都没留下的失败：开始采集之前就失败了，或者停下时一帧也没录成（`RECORDING_EMPTY`）。目录已经删掉，只剩状态与错误，
 * 不能恢复。
 */
function neverCaptured(session: { summary: RecordingSummary }): boolean {
  return session.summary.state === 'failed' && (session.summary.startedAt === null || session.summary.error?.code === 'RECORDING_EMPTY');
}

const PERMISSION_LABELS: Record<keyof RecordingPermissions, () => Localized> = {
  screen: RcRecordings.permScreen,
  camera: RcRecordings.permCamera,
  microphone: RcRecordings.permMicrophone,
  inputMonitoring: RcRecordings.permInputMonitoring,
};

/** Worker 在开始时被系统拒绝的错误码，对应缺的那项权限。 */
const WORKER_PERMISSION_CODES: Partial<Record<string, keyof RecordingPermissions>> = {
  SCREEN_PERMISSION_DENIED: 'screen',
  CAMERA_PERMISSION_DENIED: 'camera',
  MICROPHONE_PERMISSION_DENIED: 'microphone',
  INPUT_MONITORING_UNAVAILABLE: 'inputMonitoring',
};

export function resolveRecordingWorkerCommand(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env[RECORDING_WORKER_ENV]) return env[RECORDING_WORKER_ENV];
  return findBundledBinary('recording-worker', path.dirname(fileURLToPath(import.meta.url)), env);
}

/** ffprobe 读文件的时长（秒）；读不出时 null（崩溃留下的半截文件）。 */
export function ffprobeDuration(command: () => Promise<{ command: string; env?: NodeJS.ProcessEnv }>): ProbeDuration {
  return async (file) => {
    const tool = await command();
    return new Promise((resolve) => {
      execFile(
        tool.command,
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', file],
        { env: tool.env ?? process.env, timeout: 30_000 },
        (error, stdout) => {
          const seconds = Number.parseFloat(String(stdout).trim());
          resolve(error || !Number.isFinite(seconds) ? null : seconds);
        },
      );
    });
  };
}

export interface RecordingServiceOptions {
  /** 录制目录的根（Runtime Home 的 `recordings/`）。 */
  root: string;
  jobs: JobManager;
  videos: VideoService;
  targets: PipelineTargets;
  /** 已有视频的位置（`--video`、编辑器入口）：开着的视频直接取，没开的从 Space 找；找不到时 null。 */
  placeOf(videoId: Id): VideoPlace | null;
  /** Worker 的命令；null 时这台电脑不能录（`RECORDING_UNAVAILABLE`）。 */
  worker: () => WorkerCommand | null;
  probe: ProbeDuration;
  /** 这台电脑上开着 BaoCut 的桌面端（屏幕录制设计 §14：没有窗口的 Runtime 先不录）。 */
  hasWindow: () => boolean;
  /**
   * 整屏与区域录制时排除的 BaoCut 窗口（`RecordingOptions.includeSelf` 不是 true 时传给 Worker 的 `exclude`）。
   * 不给时不排除；Runtime 缺省给桌面端的 bundle id 与拉起它的进程。
   */
  selfExclusion?: () => WorkerExclusion | null;
  /** 提词器的「跟随语音」：录制收尾之前停下它，把识别模型让出来。 */
  listener: RecordingListener;
  log: Logger;
  platform?: NodeJS.Platform;
  /** 测试用：剩余空间与倒计时的一秒。 */
  freeBytes?: (dir: string) => Promise<number>;
  secondMs?: number;
  /** 测试用：导入的某一笔提交之后抛错（模拟导入中途退出）。 */
  faults?: { afterImportStep?: (step: 'assets' | 'timeline' | 'link') => void };
}

interface StoredSession {
  summary: RecordingSummary;
  place: VideoPlace | null;
  submitter: JobSubmitter;
  /** 导入每一笔第一次提交时用的版本与标签（`recording-import.ts`）：重做时原样再发，引擎才认作重放。 */
  importSteps?: Record<string, { expectedRevision: string; label: string }>;
}

interface Session extends StoredSession {
  job: HostedJob | null;
  worker: JsonLineWorker | null;
  /** 当前一段开始采集的时刻（`Date.now()`）；暂停与停止时 null。 */
  activeSince: number | null;
  /** 之前各段累计的秒数。 */
  accumulated: number;
  timers: Set<NodeJS.Timeout>;
  /** 正在走的收尾（停止、取消、崩溃都等同一份）。 */
  finishing: Promise<void> | null;
  /** 用户或 Runtime 正在停这个 Worker：退出不算崩溃。 */
  expectingExit: boolean;
  /** 已经让 Worker 开始了（它一次做一件事：之后送的请求排在开始后面）。 */
  startSent: boolean;
  /** 正在走的暂停或继续（Worker 还没回复）：同一时刻只走一个，停止不等它。 */
  switching: Promise<unknown> | null;
}

export interface RecordingRequest {
  options?: Partial<RecordingOptions>;
  target?: RecordingTarget;
  submitter: JobSubmitter;
  /** 智能体在会话里发起：停在等待开始，界面按开始才采集。 */
  requestedBy?: { conversationId: Id } | null;
  /** 同一个会话里还有一次在等开始的：作废它，换成这一次（bot 的任务重新填一遍，docs/design/bots §10.4）。 */
  replaceWaiting?: boolean;
}

export class RecordingService {
  readonly topic: TopicLog<RecordingsSnapshot, RecordingsEvent>;
  readonly #o: RecordingServiceOptions;
  readonly #sessions = new Map<Id, Session>();
  readonly #platform: NodeJS.Platform;
  /** 按窗口排除的名单，是哪个桌面端连接给的（`excludeWindows`）。 */
  #excluded: { connectionId: string; windowIds: string[] } | null = null;
  #closing = false;

  constructor(options: RecordingServiceOptions) {
    this.#o = options;
    this.#platform = options.platform ?? process.platform;
    this.topic = new TopicLog(() => ({ recordings: this.list() }), '0');
  }

  /** 读入上次留下的录制：没收完的记成可以恢复的，开始之前就停了的与一帧也没录成的（什么都没留下）删掉。 */
  async init(): Promise<void> {
    let names: string[];
    try {
      names = await fs.readdir(this.#o.root);
    } catch {
      return;
    }
    for (const name of names) {
      const dir = path.join(this.#o.root, name);
      let stored: StoredSession;
      try {
        stored = JSON.parse(await fs.readFile(path.join(dir, 'session.json'), 'utf8')) as StoredSession;
      } catch {
        continue;
      }
      const { summary } = stored;
      // 一帧也没录成的（旧版本留下了目录）同样删掉：没有可恢复的东西。
      if (summary.state === 'in-timeline' || summary.state === 'discarded' || BEFORE_CAPTURE.has(summary.state) || neverCaptured(stored)) {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        continue;
      }
      const session = this.#session({ ...stored, summary: { ...summary, dir } });
      if (ACTIVE.has(summary.state)) {
        session.summary.state = 'importable';
        session.summary.unfinished = true;
        session.summary.jobId = null;
        session.summary.error ??= this.#jobError('RECORDING_INTERRUPTED', RcRecordings.interrupted());
        session.summary.streams = session.summary.streams.map((s) => ({ ...s, active: false }));
      }
      this.#sessions.set(summary.recordingId, session);
      await this.#persist(session);
    }
  }

  list(): RecordingSummary[] {
    return [...this.#sessions.values()]
      .map((s) => this.#view(s))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  subscribe(afterSeq: string | undefined, listener: (event: never) => void): TopicSubscription<unknown, unknown> {
    return this.topic.subscribe(afterSeq, listener as never) as TopicSubscription<unknown, unknown>;
  }

  status(recordingId?: Id): RecordingSummary | null {
    if (recordingId) return this.#view(this.#get(recordingId));
    const current = this.#current();
    return current ? this.#view(current) : null;
  }

  /**
   * 能录什么、各项权限的状态、落点所在磁盘的剩余空间。只问状态，不触发系统的授权窗口。不能录时 `available` 是 false，
   * `unavailable` 给出原因；没开桌面端（`no-desktop`）时 Worker 照样问，来源照样列出。
   */
  async sources(): Promise<RecordingSources> {
    const disk = await this.#disk();
    const empty: RecordingSources = {
      platform: this.#platform,
      available: false,
      reason: null,
      permissions: { screen: 'unknown', camera: 'unknown', microphone: 'unknown', inputMonitoring: 'unknown' },
      displays: [],
      windows: [],
      cameras: [],
      microphones: [],
      ...(disk ? { disk } : {}),
    };
    const command = this.#o.worker();
    if (!command) return { ...empty, ...notAvailable('no-worker', RcRecordings.noWorker()) };
    const current = this.#current();
    const worker = current?.worker ?? (await JsonLineWorker.start(command));
    try {
      const hello = helloResult.parse(await worker.request('hello', {}, { timeoutMs: 15_000 }));
      if (!hello.capture.supported) return { ...empty, platform: hello.platform, ...notAvailable('unsupported', RcRecordings.unsupportedPlatform()) };
      const sources = sourcesResult.parse(await worker.request('sources', {}, { timeoutMs: 30_000 }));
      const listed = { ...empty, platform: hello.platform, ...sources };
      if (!this.#o.hasWindow()) return { ...listed, ...notAvailable('no-window', RcRecordings.noWindow()) };
      return { ...listed, available: true, reason: null };
    } finally {
      if (worker !== current?.worker) await worker.close().catch(() => {});
    }
  }

  /** 落点所在磁盘的剩余空间；目录还没有时先建好，读不出时 null。 */
  async #disk(): Promise<{ freeBytes: number } | null> {
    try {
      await fs.mkdir(this.#o.root, { recursive: true });
      const freeBytes = await this.#freeBytes();
      return Number.isFinite(freeBytes) && freeBytes >= 0 ? { freeBytes } : null;
    } catch {
      return null;
    }
  }

  /**
   * 预检（`record --dry-run` 与开始之前）：Worker 在、平台能录、开着桌面端、必需的权限没有被拒、磁盘够。不对时抛
   * `RECORDING_UNAVAILABLE` / 权限错误 / `RECORDING_DISK_FULL`；返回解析过的选项与将要用的设备。要的摄像头或麦克风不在时不算错：
   * 返回的选项里那一项是 null，这次录制没有那一路。
   */
  async precheck(partial: Partial<RecordingOptions> = {}): Promise<{ options: RecordingOptions; sources: RecordingSources; freeBytes: number }> {
    const sources = await this.#reachable();
    const options = withoutMissingDevices({ ...RECORDING_DEFAULTS, ...partial }, sources);
    this.#checkPermissions(options, sources.permissions);
    this.#checkSource(options, sources);
    await fs.mkdir(this.#o.root, { recursive: true });
    const freeBytes = await this.#freeBytes();
    if (freeBytes < MIN_FREE_BYTES) {
      throw new RpcError('conflict', RcRecordings.diskFull({ free: formatBytes(freeBytes) }), { code: 'RECORDING_DISK_FULL', freeBytes });
    }
    return { options, sources, freeBytes };
  }

  /** 这台电脑此刻能不能录：开着桌面端、Worker 在、平台支持。不对时抛 `RECORDING_UNAVAILABLE`（`reason` 说明是哪一项）。 */
  async #reachable(): Promise<RecordingSources> {
    if (!this.#o.hasWindow()) throw unavailable('no-window', RcRecordings.noWindow());
    const sources = await this.sources();
    if (!sources.available) {
      const reason = REASON_OF[sources.unavailable?.code ?? 'platform-unsupported'];
      throw unavailable(reason, MESSAGE_OF[reason]());
    }
    return sources;
  }

  /**
   * 开一次录制。智能体发起的（`requestedBy`）停在等待开始；别的直接准备、倒计时、开始采集，预检不过时抛错、不留下会话。
   * 已有一次没有结束的录制时 `RECORDING_BUSY`。
   */
  async request(request: RecordingRequest): Promise<RecordingSummary> {
    if (this.#closing) throw new RpcError('busy', RcRecordings.busy(), { code: 'RECORDING_BUSY' });
    const busyWith = (session: Session) => new RpcError('conflict', RcRecordings.busy(), { code: 'RECORDING_BUSY', recordingId: session.summary.recordingId });
    const busy = this.#current();
    const replaceable = (session: Session) =>
      !!request.replaceWaiting && session.summary.state === 'waiting' && !!request.requestedBy && session.summary.requestedBy?.conversationId === request.requestedBy.conversationId;
    if (busy && !replaceable(busy)) throw busyWith(busy);
    const target = request.target ?? null;
    if (!target) throw new RpcError('invalid-request', RcRecordings.targetNeeded(), { code: 'RECORDING_TARGET_NEEDED' });
    if ('videoId' in target && !this.#o.placeOf(target.videoId)) {
      throw new RpcError('not-found', RcRecordings.videoNotFound({ id: target.videoId }), { code: 'VIDEO_NOT_FOUND', videoId: target.videoId });
    }
    if ('create' in target && !target.create.projectId && !target.create.conversationId) {
      throw new RpcError('invalid-request', RcRecordings.targetNeeded(), { code: 'RECORDING_TARGET_NEEDED' });
    }
    let options = { ...RECORDING_DEFAULTS, ...request.options };
    const waiting = Boolean(request.requestedBy);
    // 等待开始的只核对能不能录（缺权限在面板上显示，用户按开始时再查）；直接开始的走完整的预检。
    if (waiting) await this.#reachable();
    else options = (await this.precheck(options)).options;
    // 新的这次站得住了才作废旧的；等的这会儿用户按了开始就不换。
    const waitingHere = this.#current();
    if (waitingHere) {
      if (!replaceable(waitingHere)) throw busyWith(waitingHere);
      await this.#dropBeforeCapture(waitingHere, 'cancelled', this.#jobError('RECORDING_REPLACED', RcRecordings.closedBeforeStart()));
    }
    const recordingId = newId('rec');
    const dir = path.join(this.#o.root, recordingId);
    await fs.mkdir(path.join(dir, 'capture'), { recursive: true });
    const now = new Date().toISOString();
    const session = this.#session({
      summary: {
        recordingId,
        state: waiting ? 'waiting' : 'preparing',
        jobId: null,
        options,
        target,
        requestedBy: request.requestedBy ?? null,
        createdAt: now,
        startedAt: null,
        elapsed: 0,
        streams: [],
        videoId: 'videoId' in target ? target.videoId : null,
        unfinished: false,
        dir,
        error: null,
        result: null,
      },
      place: null,
      submitter: request.submitter,
    });
    this.#sessions.set(recordingId, session);
    this.#hostJob(session);
    await this.#changed(session);
    if (!waiting) this.#begin(session);
    return this.#view(session);
  }

  /** `recordings.start`：开始等待中的那一次（可以改选项与落点），或者新开一次。 */
  async start(
    params: { recordingId?: Id; options?: Partial<RecordingOptions>; target?: RecordingTarget },
    submitter: JobSubmitter,
  ): Promise<RecordingSummary> {
    if (!params.recordingId) return this.request({ options: params.options, target: params.target, submitter });
    const session = this.#get(params.recordingId);
    if (session.summary.state !== 'waiting') throw notState('RECORDING_NOT_WAITING', RcRecordings.notWaiting(), session);
    // 预检不过时会话留在等待开始：面板上改一改还可以再按开始。
    const { options } = await this.precheck({ ...session.summary.options, ...params.options });
    session.summary.options = options;
    if (params.target) session.summary.target = params.target;
    session.summary.state = 'preparing';
    await this.#changed(session);
    this.#begin(session);
    return this.#view(session);
  }

  /** 面板关掉（还没开始采集）：任务以取消结束，什么都没录，目录删掉。 */
  async cancel(recordingId: Id): Promise<RecordingSummary> {
    const session = this.#get(recordingId);
    if (!BEFORE_CAPTURE.has(session.summary.state)) throw notState('RECORDING_NOT_WAITING', RcRecordings.notWaiting(), session);
    await this.#dropBeforeCapture(session, 'cancelled', this.#jobError('RECORDING_CANCELLED', RcRecordings.closedBeforeStart()));
    return this.#view(session);
  }

  /**
   * 暂停与继续：上一次还没等到 Worker 回复时先等它，再按那时的状态判断（连按两下暂停，第二下报不在录制中）。等回复的时候
   * 停止、丢弃或 Worker 退出了，以那一边为准：不再改回暂停或录制中，也不再计时。
   */
  async pause(recordingId?: Id): Promise<RecordingSummary> {
    const session = this.#capturing(recordingId);
    while (session.switching) await session.switching.catch(() => {});
    // 从这里到 `#switch` 占住之间不能再有 await：同时到的两次请求要在这里分出先后。
    this.#capturing(session.summary.recordingId);
    if (session.summary.state !== 'recording') throw notState('RECORDING_NOT_RECORDING', RcRecordings.notRecording(), session);
    await this.#switch(session, 'pause', 'recording');
    if (session.summary.state !== 'recording') return this.#view(session);
    this.#closeSegment(session);
    session.summary.state = 'paused';
    session.summary.streams = session.summary.streams.map((s) => ({ ...s, active: false }));
    await this.#changed(session);
    return this.#view(session);
  }

  async resume(recordingId?: Id): Promise<RecordingSummary> {
    const session = this.#capturing(recordingId);
    while (session.switching) await session.switching.catch(() => {});
    this.#capturing(session.summary.recordingId);
    if (session.summary.state !== 'paused') throw notState('RECORDING_NOT_PAUSED', RcRecordings.notPaused(), session);
    await this.#switch(session, 'resume', 'paused');
    if (session.summary.state !== 'paused') return this.#view(session);
    session.activeSince = Date.now();
    session.summary.state = 'recording';
    await this.#changed(session);
    return this.#view(session);
  }

  /** 发暂停或继续。Worker 回复失败而会话已经不在 `from`（停止、丢弃抢先了）时不算错，由调用方按新状态返回。 */
  async #switch(session: Session, method: 'pause' | 'resume', from: RecordingState): Promise<void> {
    const pending = session.worker!.request(method, {}, { timeoutMs: 30_000 });
    session.switching = pending;
    try {
      await pending;
    } catch (error) {
      if (session.summary.state === from) throw error;
    } finally {
      if (session.switching === pending) session.switching = null;
    }
  }

  /** 停止并保留：返回只表示收到了（`stopping`），收尾与导入在任务里走完。倒计时中停止等于取消（什么都没录）。 */
  async stop(recordingId?: Id): Promise<RecordingSummary> {
    const session = recordingId ? this.#get(recordingId) : this.#current();
    if (!session) throw new RpcError('conflict', RcRecordings.notRecording(), { code: 'RECORDING_NOT_RECORDING' });
    if (BEFORE_CAPTURE.has(session.summary.state)) return this.cancel(session.summary.recordingId);
    if (!CAPTURING.has(session.summary.state)) throw notState('RECORDING_NOT_RECORDING', RcRecordings.notRecording(), session);
    void this.#finish(session, { import: true });
    return this.#view(session);
  }

  /** 丢弃：删掉录下的文件。已经进了视频的不在这里删（用撤销或在视频里删）。 */
  async discard(recordingId: Id): Promise<{ recordingId: Id; removed: true }> {
    const session = this.#get(recordingId);
    const state = session.summary.state;
    if (state === 'in-timeline') throw notState('RECORDING_IMPORTED', RcRecordings.alreadyImported(), session);
    if (state === 'importing' || state === 'finalizing' || state === 'stopping') {
      throw notState('RECORDING_BUSY', RcRecordings.stillActive(), session);
    }
    if (BEFORE_CAPTURE.has(state)) {
      await this.#dropBeforeCapture(session, 'cancelled', null);
    } else if (neverCaptured(session)) {
      // 开始之前就失败的：任务早已结束，目录也没有了，只把它从列表里去掉。
      session.summary.state = 'discarded';
      this.#sessions.delete(recordingId);
      this.topic.publish({ type: 'recording.upsert', recording: this.#view(session) });
    } else {
      if (CAPTURING.has(state)) await this.#stopWorker(session, 'kill');
      this.#clearTimers(session);
      session.summary.state = 'discarded';
      await session.job?.finish('cancelled');
      await fs.rm(session.summary.dir, { recursive: true, force: true });
      this.#sessions.delete(recordingId);
      this.topic.publish({ type: 'recording.upsert', recording: this.#view(session) });
    }
    this.topic.publish({ type: 'recording.removed', recordingId });
    return { recordingId, removed: true };
  }

  /** 恢复：把没收完的（崩溃、取消、导入失败）重新收尾并导入，一个新的任务；导入按同样的命令 ID 重做，不会重复。 */
  async recover(recordingId: Id, submitter: JobSubmitter): Promise<RecordingSummary> {
    const session = this.#get(recordingId);
    if (ACTIVE.has(session.summary.state)) throw notState('RECORDING_BUSY', RcRecordings.stillActive(), session);
    if (!RECOVERABLE.has(session.summary.state) || neverCaptured(session)) {
      throw notState('RECORDING_NOT_RECOVERABLE', RcRecordings.notRecoverable(), session);
    }
    const busy = this.#current();
    if (busy) throw new RpcError('conflict', RcRecordings.busy(), { code: 'RECORDING_BUSY', recordingId: busy.summary.recordingId });
    session.submitter = submitter;
    session.summary.error = null;
    session.summary.state = 'finalizing';
    this.#hostJob(session);
    await this.#changed(session);
    void this.#finish(session, { import: true, captured: true });
    return this.#view(session);
  }

  /** 等一次录制走到不再变的状态（测试与 `record` 的等待）。 */
  async settled(recordingId: Id): Promise<RecordingSummary> {
    const session = this.#get(recordingId);
    while (session.finishing || (ACTIVE.has(session.summary.state) && !CAPTURING.has(session.summary.state) && session.summary.state !== 'waiting')) {
      if (session.finishing) await session.finishing;
      else await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return this.#view(session);
  }

  /** Runtime 停止：采集中的停下并保留（下次启动可以恢复），等待开始的取消。 */
  async shutdown(): Promise<void> {
    this.#closing = true;
    await this.#o.listener.close();
    for (const session of this.#sessions.values()) {
      if (BEFORE_CAPTURE.has(session.summary.state)) {
        await this.#dropBeforeCapture(session, 'interrupted', null);
      } else if (CAPTURING.has(session.summary.state)) {
        await this.#finish(session, { import: false, end: 'interrupted' });
      } else if (session.finishing) {
        await session.finishing.catch(() => {});
      }
    }
  }

  // ---- 内部 ----

  #session(stored: StoredSession): Session {
    return { ...stored, job: null, worker: null, activeSince: null, accumulated: stored.summary.elapsed, timers: new Set(), finishing: null, expectingExit: false, startSent: false, switching: null };
  }

  #get(recordingId: Id): Session {
    const session = this.#sessions.get(recordingId);
    if (!session) throw new RpcError('not-found', RcRecordings.notFound({ id: recordingId }), { code: 'RECORDING_NOT_FOUND', recordingId });
    return session;
  }

  /** 当前没有结束的那一次（同一时刻最多一次）。 */
  #current(): Session | null {
    for (const session of this.#sessions.values()) if (ACTIVE.has(session.summary.state)) return session;
    return null;
  }

  #capturing(recordingId?: Id): Session {
    const session = recordingId ? this.#get(recordingId) : this.#current();
    if (!session || !CAPTURING.has(session.summary.state) || !session.worker) {
      throw new RpcError('conflict', RcRecordings.notRecording(), { code: 'RECORDING_NOT_RECORDING' });
    }
    return session;
  }

  #elapsed(session: Session): number {
    const live = session.activeSince === null ? 0 : (Date.now() - session.activeSince) / 1000;
    return Math.round((session.accumulated + live) * 1000) / 1000;
  }

  #closeSegment(session: Session): void {
    if (session.activeSince !== null) session.accumulated += (Date.now() - session.activeSince) / 1000;
    session.activeSince = null;
  }

  #view(session: Session): RecordingSummary {
    return structuredClone({ ...session.summary, elapsed: this.#elapsed(session) });
  }

  async #persist(session: Session): Promise<void> {
    // 已进时间线、已丢弃或什么都没留下的录制目录已经删掉，不再写回去。
    if (session.summary.state === 'discarded' || session.summary.state === 'in-timeline' || neverCaptured(session)) return;
    const stored: StoredSession = {
      summary: { ...session.summary, elapsed: this.#elapsed(session) },
      place: session.place,
      submitter: session.submitter,
      ...(session.importSteps ? { importSteps: session.importSteps } : {}),
    };
    await fs.mkdir(session.summary.dir, { recursive: true }).catch(() => {});
    await fs.writeFile(path.join(session.summary.dir, 'session.json'), JSON.stringify(stored, null, 2)).catch((error) => {
      this.#o.log.warn('Writing the recording session failed', { recordingId: session.summary.recordingId, error: String(error) });
    });
  }

  async #changed(session: Session, options: { persist?: boolean } = {}): Promise<void> {
    this.#syncJob(session);
    if (options.persist !== false) await this.#persist(session);
    this.topic.publish({ type: 'recording.upsert', recording: this.#view(session) });
  }

  #hostJob(session: Session): void {
    const now = new Date().toISOString();
    const { recordingId } = session.summary;
    const record: JobRecord = {
      jobId: newId('job'),
      kind: 'recording',
      state: 'running',
      phase: phaseOf(session.summary.state),
      progress: { done: this.#elapsed(session), total: null, unit: 'seconds' },
      videoId: session.summary.videoId,
      assetId: null,
      assetRevision: null,
      contentHash: `sha256:${'0'.repeat(64)}`,
      providerId: 'local',
      modelId: 'recording-worker',
      bundleId: null,
      inputHash: `sha256:${'0'.repeat(64)}`,
      submitter: session.submitter,
      attempt: 1,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      endedAt: null,
      error: null,
      result: null,
      warnings: [],
      recording: { recordingId, result: null },
    };
    session.job = this.#o.jobs.host(record, {
      hosted: 'recording',
      control: {
        cancel: () => void this.#jobStopped(session, 'cancelled'),
        interrupt: () => void this.#jobStopped(session, 'interrupted'),
      },
    });
    session.summary.jobId = session.job.jobId;
  }

  /** 任务被取消或中断：开始之前的丢掉；采集中的停下并保留（可以恢复）。 */
  async #jobStopped(session: Session, end: 'cancelled' | 'interrupted'): Promise<void> {
    if (BEFORE_CAPTURE.has(session.summary.state)) {
      await this.#dropBeforeCapture(session, end, end === 'cancelled' ? this.#jobError('RECORDING_CANCELLED', RcRecordings.closedBeforeStart()) : null);
    } else if (CAPTURING.has(session.summary.state)) {
      await this.#finish(session, { import: false, end });
    } else if (!session.finishing) {
      await session.job?.finish(end);
    }
  }

  #syncJob(session: Session): void {
    const job = session.job;
    if (!job || isDone(job.record().state)) return;
    job.update(
      {
        phase: phaseOf(session.summary.state),
        progress: { done: this.#elapsed(session), total: null, unit: 'seconds' },
        videoId: session.summary.videoId,
        recording: { recordingId: session.summary.recordingId, result: session.summary.result },
      },
      { persist: true },
    );
  }

  #jobError(code: string, message: Localized, details?: unknown): JobError {
    return { code, message: message.text, messageRef: refOf(message), ...(details !== undefined ? { details } : {}) };
  }

  /**
   * 开始采集之前就结束了：什么都没录，目录删掉。取消与中断的会话随之去掉（`recordings.status` 查不到）；失败的留在内存里，
   * `recordings.status` / `list` 照样查得到状态与错误（`--no-wait` 之后才知道为什么没录成），直到用户丢弃它或 Runtime 重启；
   * 这样的失败最多留最近的 [`KEPT_EARLY_FAILURES`] 次。
   */
  async #dropBeforeCapture(session: Session, end: 'cancelled' | 'interrupted' | 'failed', error: JobError | null): Promise<void> {
    this.#clearTimers(session);
    if (session.worker) await this.#stopWorker(session, 'kill');
    // 先删目录再改状态：看到终态的一方不会再看到目录。
    await fs.rm(session.summary.dir, { recursive: true, force: true }).catch(() => {});
    session.summary.state = end === 'failed' ? 'failed' : 'discarded';
    session.summary.error = error;
    delete session.summary.countdownLeft;
    await session.job?.finish(end, error ? { error } : undefined);
    this.topic.publish({ type: 'recording.upsert', recording: this.#view(session) });
    if (end === 'failed') {
      this.#pruneEarlyFailures();
      return;
    }
    this.#sessions.delete(session.summary.recordingId);
    this.topic.publish({ type: 'recording.removed', recordingId: session.summary.recordingId });
  }

  /** 开始之前就失败的（没有采集过、目录已删）：只留最近的几次。 */
  #pruneEarlyFailures(): void {
    const early = [...this.#sessions.values()].filter(neverCaptured).sort((a, b) => b.summary.createdAt.localeCompare(a.summary.createdAt));
    for (const old of early.slice(KEPT_EARLY_FAILURES)) {
      this.#sessions.delete(old.summary.recordingId);
      this.topic.publish({ type: 'recording.removed', recordingId: old.summary.recordingId });
    }
  }

  #clearTimers(session: Session): void {
    for (const timer of session.timers) clearTimeout(timer);
    session.timers.clear();
  }

  #later(session: Session, ms: number, run: () => void): void {
    const timer = setTimeout(() => {
      session.timers.delete(timer);
      run();
    }, ms);
    session.timers.add(timer);
  }

  /** 准备、倒计时、开始采集（在后台走；失败时会话以 `failed` 结束、目录删掉，什么都还没录，状态与错误仍查得到）。 */
  #begin(session: Session): void {
    void (async () => {
      const { options } = session.summary;
      const command = this.#o.worker();
      try {
        if (!command) throw unavailable('no-worker', RcRecordings.noWorker());
        const worker = await JsonLineWorker.start({ ...command, onStderrLine: (line) => this.#o.log.debug('recording-worker', { line }) });
        session.worker = worker;
        worker.onEvent((event) => void this.#onWorkerEvent(session, event));
        worker.onExit((exit) => {
          if (session.worker !== worker) return;
          session.worker = null;
          if (session.expectingExit || exit.expected) return;
          void this.#onWorkerCrashed(session, exit.code);
        });
        const hello: WorkerHello = helloResult.parse(await worker.request('hello', {}, { timeoutMs: 15_000 }));
        if (hello.protocol !== RECORDING_WORKER_PROTOCOL || !hello.capture.supported) throw unavailable('unsupported', RcRecordings.unsupportedPlatform());
        // 倒计时（Runtime 数，Worker 只管采集）。
        for (let left = options.countdown; left > 0; left--) {
          if (!BEFORE_CAPTURE.has(session.summary.state)) return;
          session.summary.state = 'countdown';
          session.summary.countdownLeft = left;
          await this.#changed(session, { persist: false });
          await new Promise<void>((resolve) => this.#later(session, this.#o.secondMs ?? 1000, resolve));
        }
        if (!BEFORE_CAPTURE.has(session.summary.state)) return;
        delete session.summary.countdownLeft;
        const params: WorkerStartParams = {
          dir: path.join(session.summary.dir, 'capture'),
          source: options.source,
          camera: options.camera,
          microphone: options.microphone,
          systemAudio: options.systemAudio,
          cursor: options.cursor,
          keys: options.keys,
          fps: options.fps,
        };
        const exclude = this.#exclusion(options);
        if (exclude && Object.values(exclude).some((list) => list?.length)) params.exclude = exclude;
        session.startSent = true;
        startResult.parse(await worker.request('start', params, { timeoutMs: 60_000 }));
        if (!BEFORE_CAPTURE.has(session.summary.state)) return;
        session.activeSince = Date.now();
        session.summary.startedAt = new Date().toISOString();
        session.summary.state = 'recording';
        await this.#changed(session);
        this.#tick(session);
        if (options.duration !== null) this.#later(session, options.duration * 1000, () => void this.stop(session.summary.recordingId).catch(() => {}));
        this.#later(session, DISK_POLL_MS, () => void this.#checkDisk(session));
      } catch (error) {
        if (!BEFORE_CAPTURE.has(session.summary.state)) return;
        this.#o.log.warn('Starting the recording failed', { recordingId: session.summary.recordingId, error: String(error) });
        await this.#dropBeforeCapture(session, 'failed', this.#errorOf(error));
      }
    })();
  }

  /** 不录进画面的：缺省是整个 BaoCut；把 BaoCut 也录进去时只剩桌面端点名的那几扇窗；录单个窗口时别的本来就不进画面。 */
  #exclusion(options: RecordingOptions): WorkerExclusion | null {
    if (options.source.kind === 'window') return null;
    if (options.includeSelf !== true) return this.#o.selfExclusion?.() ?? null;
    return { windowIds: this.#excluded?.windowIds ?? [] };
  }

  /**
   * 桌面端换了按窗口排除的名单。正在录、而且是按窗口排除的那种时马上交给 Worker；返回名单里的窗口是不是都不会被录进去。
   * 失败不影响录制。
   */
  async excludeWindows(connectionId: string, windowIds: string[]): Promise<boolean> {
    this.#excluded = { connectionId, windowIds };
    const session = this.#current();
    const exclusion = session && this.#exclusion(session.summary.options);
    // 停下之后的状态不必再换；开始之前的由 `start` 带过去。
    const live = session?.startSent && (BEFORE_CAPTURE.has(session.summary.state) || CAPTURING.has(session.summary.state));
    if (!live || !session?.worker || !exclusion?.windowIds) return true;
    try {
      const done = excludeResult.parse(await session.worker.request('exclude', { windowIds }, { timeoutMs: 10_000 }));
      return windowIds.every((id) => done.windowIds.includes(id));
    } catch (error) {
      this.#o.log.warn('Changing the windows left out of the recording failed', { recordingId: session.summary.recordingId, error: String(error) });
      return false;
    }
  }

  get listener(): RecordingListener {
    return this.#o.listener;
  }

  /** 桌面端断开了：它的窗口 ID 不再作数，也不再听它的麦克风。 */
  connectionClosed(connectionId: string): void {
    this.#o.listener.stop(connectionId);
    if (this.#excluded?.connectionId === connectionId) this.#excluded = null;
  }

  /** 录制中每秒更新一次任务的进度与主题（不写盘）。 */
  #tick(session: Session): void {
    this.#later(session, this.#o.secondMs ?? 1000, () => {
      if (!CAPTURING.has(session.summary.state)) return;
      void this.#changed(session, { persist: false });
      this.#tick(session);
    });
  }

  /**
   * 采集中每 [`DISK_POLL_MS`] 看一次剩余空间：记进 `freeBytes`（控制条按它估还能录多久），低于开始门槛的一半时停下并保留。
   * Worker 的 `disk-low` 只是提醒，不停。
   */
  async #checkDisk(session: Session): Promise<void> {
    if (!CAPTURING.has(session.summary.state)) return;
    const free = await this.#freeBytes().catch(() => Number.POSITIVE_INFINITY);
    if (!CAPTURING.has(session.summary.state)) return;
    if (Number.isFinite(free) && free !== session.summary.freeBytes) {
      session.summary.freeBytes = free;
      await this.#changed(session, { persist: false });
    }
    if (free < MIN_FREE_BYTES / 2) {
      this.#o.log.warn('Disk almost full, stopping the recording', { recordingId: session.summary.recordingId, free });
      session.job?.update({ warnings: [{ code: 'RECORDING_DISK_LOW', detail: RcRecordings.diskLowStopped().text, detailRef: refOf(RcRecordings.diskLowStopped()) }] }, { persist: true });
      await this.#finish(session, { import: true });
      return;
    }
    this.#later(session, DISK_POLL_MS, () => void this.#checkDisk(session));
  }

  async #onWorkerEvent(session: Session, raw: { event: string; params: unknown }): Promise<void> {
    const parsed = workerEvent.safeParse(raw);
    if (!parsed.success) return;
    const event = parsed.data;
    if (event.event === 'stream') {
      const others = session.summary.streams.filter((s) => s.role !== event.params.role);
      const before = session.summary.streams.find((s) => s.role === event.params.role);
      session.summary.streams = [...others, { role: event.params.role, device: before?.device ?? null, active: true, ...(before?.lost ? { lost: true } : {}) }];
      await this.#changed(session, { persist: false });
    } else if (event.event === 'device-lost') {
      session.summary.streams = session.summary.streams.map((s) => (s.role === event.params.role ? { ...s, active: false, lost: true } : s));
      session.job?.update({ warnings: [...(session.job.record().warnings ?? []), { code: 'RECORDING_DEVICE_LOST', detail: event.params.role }] }, { persist: true });
      await this.#changed(session);
    } else if (event.event === 'disk-low') {
      // 只是提醒（Worker 的线比 Runtime 停录的线高）：记下剩余空间，控制条显示还能录多久；真正停在 `#checkDisk`。
      if (!CAPTURING.has(session.summary.state)) return;
      session.summary.freeBytes = event.params.freeBytes;
      await this.#changed(session, { persist: false });
    } else if (event.event === 'failed') {
      this.#o.log.warn('The recording worker reported a failure', { ...event.params });
      session.summary.error = this.#jobError('RECORDING_WORKER_FAILED', RcRecordings.workerFailed({ reason: event.params.message }));
      await this.#finish(session, { import: true });
    }
  }

  /** Worker 在采集中途退出：已经写下的保留，录制变成可以恢复的。 */
  async #onWorkerCrashed(session: Session, code: number | null): Promise<void> {
    this.#o.log.warn('The recording worker exited unexpectedly', { recordingId: session.summary.recordingId, code });
    if (BEFORE_CAPTURE.has(session.summary.state)) return; // `#begin` 的请求会失败，由它收拾。
    if (!CAPTURING.has(session.summary.state)) return;
    this.#clearTimers(session);
    this.#closeSegment(session);
    const error = this.#jobError('RECORDING_WORKER_CRASHED', RcRecordings.workerCrashed(), { exitCode: code });
    session.summary.state = 'importable';
    session.summary.unfinished = true;
    session.summary.error = error;
    session.summary.streams = session.summary.streams.map((s) => ({ ...s, active: false }));
    await session.job?.finish('failed', { error });
    await this.#changed(session);
  }

  async #stopWorker(session: Session, how: 'stop' | 'kill'): Promise<void> {
    const worker = session.worker;
    if (!worker) return;
    session.expectingExit = true;
    try {
      if (how === 'stop') await worker.request('stop', {}, { timeoutMs: 120_000 });
      await worker.close();
    } catch (error) {
      this.#o.log.warn('Stopping the recording worker failed', { error: String(error) });
      await worker.kill().catch(() => {});
    } finally {
      session.worker = null;
      session.expectingExit = false;
    }
  }

  /**
   * 收尾：停下 Worker（还在采集时），读日志换算成录制包，再导入。`import: false`（任务取消、Runtime 停止）只停下与保留，
   * 录制变成可以恢复的 `importable`。
   */
  #finish(session: Session, how: { import: boolean; end?: 'cancelled' | 'interrupted'; captured?: boolean }): Promise<void> {
    if (session.finishing) return session.finishing;
    const run = async () => {
      // 收尾与导入之后的转录要用内存：先让出提词器占着的识别模型。
      this.#o.listener.stop();
      this.#clearTimers(session);
      if (CAPTURING.has(session.summary.state)) {
        session.summary.state = 'stopping';
        session.summary.streams = session.summary.streams.map((s) => ({ ...s, active: false }));
        await this.#changed(session);
        // 刚开始（或刚继续）就停：这一段至少录满一秒再停，太短的段落在录制包里会被丢掉，整次录制可能什么都不剩。
        const segment = session.activeSince === null ? Infinity : Date.now() - session.activeSince;
        const least = this.#o.secondMs ?? 1000;
        if (segment < least && session.worker) await new Promise((resolve) => setTimeout(resolve, least - segment));
        this.#closeSegment(session);
        await this.#stopWorker(session, 'stop');
      }
      if (!how.import) {
        session.summary.state = 'importable';
        session.summary.unfinished = true;
        const error = this.#jobError('RECORDING_INTERRUPTED', RcRecordings.interrupted());
        session.summary.error = error;
        await session.job?.finish(how.end ?? 'interrupted', { error });
        await this.#changed(session);
        return;
      }
      await this.#finalizeAndImport(session);
    };
    session.finishing = run().finally(() => {
      session.finishing = null;
    });
    return session.finishing;
  }

  async #finalizeAndImport(session: Session): Promise<void> {
    const { recordingId, dir, target } = session.summary;
    let lease: VideoLease | null = null;
    try {
      session.summary.state = 'finalizing';
      await this.#changed(session);
      const pkg = await buildPackage(path.join(dir, 'capture'), path.join(dir, 'package'), this.#o.probe);
      session.summary.state = 'importable';
      await this.#changed(session);
      session.summary.state = 'importing';
      await this.#changed(session);
      lease = await this.#leaseTarget(session, target);
      session.summary.videoId = lease.videoId;
      await this.#changed(session);
      const at = 'videoId' in target ? (target.at ?? 0) : 0;
      const result = await importRecording(this.#o.videos, {
        videoId: lease.videoId,
        recordingId,
        pkg,
        at,
        actor: { kind: 'user', id: 'user_local' },
        onStep: (step) => this.#o.faults?.afterImportStep?.(step),
        steps: (session.importSteps ??= {}),
        persist: () => this.#persist(session),
        autoZoom: session.summary.options.autoZoom,
        onWarning: (detail) => pkg.warnings.push(detail),
      });
      session.summary.unfinished = false;
      session.summary.error = null;
      session.summary.result = result;
      // 素材已经复制进视频：录制目录不再需要，先删掉再报告完成。
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
      this.#syncJob(session);
      if (pkg.warnings.length) {
        session.job?.update({ warnings: [...(session.job.record().warnings ?? []), ...pkg.warnings.map((detail) => ({ code: 'RECORDING_WARNING', detail }))] }, { persist: true });
      }
      await session.job?.finish('completed');
      // 任务先结束再改状态、广播：看到 in-timeline 的一方查任务就是完成态。
      session.summary.state = 'in-timeline';
      await this.#changed(session);
    } catch (error) {
      this.#o.log.warn('Finishing the recording failed', { recordingId, error: String(error) });
      const jobError = this.#errorOf(error);
      if (jobError.code === 'RECORDING_EMPTY') {
        // 一帧也没录成：没有可恢复的东西，目录删掉，像开始之前就失败的一样只留状态与错误。
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        session.summary.state = 'failed';
        session.summary.unfinished = false;
        session.summary.error = jobError;
        await session.job?.finish('failed', { error: jobError });
        await this.#changed(session);
        this.#pruneEarlyFailures();
        return;
      }
      session.summary.state = 'importable';
      session.summary.unfinished = true;
      session.summary.error = jobError;
      await session.job?.finish('failed', { error: jobError });
      await this.#changed(session);
    } finally {
      lease?.release();
    }
  }

  /** 落点：已有的视频以租约打开；新建的先占下目录（记进会话），重做时认回同一个。 */
  async #leaseTarget(session: Session, target: RecordingTarget): Promise<VideoLease> {
    if ('videoId' in target) {
      const place = this.#o.placeOf(target.videoId);
      if (!place) throw new RpcError('not-found', RcRecordings.videoNotFound({ id: target.videoId }), { code: 'VIDEO_NOT_FOUND', videoId: target.videoId });
      return this.#o.targets.lease(place);
    }
    const { projectId, conversationId } = target.create;
    const scope = projectId ? { projectId } : { conversationId: conversationId! };
    const name = target.create.name ?? RcRecordings.videoName({ stamp: stampOf(session.summary.startedAt ?? session.summary.createdAt) }).text;
    if (!session.place) {
      session.place = await this.#o.targets.reserve({ ...scope, name });
      await this.#persist(session);
    }
    return this.#o.targets.create({ ...scope, name, commandId: `${session.summary.recordingId}_video`, place: session.place });
  }

  #errorOf(error: unknown): JobError {
    if (error instanceof RpcError) {
      const details = (error.details ?? {}) as { code?: string };
      return { code: details.code ?? error.code, message: error.message, ...(error.messageRef ? { messageRef: error.messageRef } : {}), details: error.details };
    }
    if (error instanceof RecordingPackageError) {
      return this.#jobError(error.code, error.code === 'RECORDING_EMPTY' ? RcRecordings.empty() : RcRecordings.journalInvalid(), { reason: error.message });
    }
    if (error instanceof WorkerRequestError) {
      // 预检只挡「拒绝过」的权限：屏幕权限分不出拒绝与没问过，还没问过的又可能在开始时被拒，Worker 这时报出是哪一项。
      const permission = Object.hasOwn(WORKER_PERMISSION_CODES, error.code) ? WORKER_PERMISSION_CODES[error.code] : undefined;
      if (permission) {
        const paths = SETTINGS_PATHS[this.#platform] ?? SETTINGS_PATHS.darwin!;
        const systemAccess: SystemAccessNeed[] = [{ permission, state: 'denied', settingsPath: paths[permission] }];
        return this.#jobError('RECORDING_PERMISSION_DENIED', RcRecordings.permissionDenied({ names: PERMISSION_LABELS[permission]().text }), {
          systemAccess,
          workerCode: error.code,
        });
      }
      // 窗口此刻没有画面（隐藏、最小化、在别的桌面上）：Worker 在开始时等不到第一帧就拒绝，不只录声音。
      if (error.code === 'SOURCE_NOT_CAPTURABLE') {
        return this.#jobError('RECORDING_SOURCE_NOT_CAPTURABLE', RcRecordings.sourceNotCapturable(), { workerCode: error.code });
      }
      return this.#jobError('RECORDING_WORKER_FAILED', RcRecordings.workerFailed({ reason: error.message }), { workerCode: error.code });
    }
    const reason = error instanceof Error ? error.message : String(error);
    return this.#jobError('RECORDING_IMPORT_FAILED', RcRecordings.importFailed({ reason }));
  }

  #checkPermissions(options: RecordingOptions, permissions: RecordingPermissions): void {
    const wanted: Array<keyof RecordingPermissions> = ['screen'];
    if (options.camera) wanted.push('camera');
    if (options.microphone) wanted.push('microphone');
    if (options.keys !== 'off') wanted.push('inputMonitoring');
    // 拒绝与受限的才挡；还没问过的（not-determined）让系统在开始时弹它自己的授权窗口。
    const missing = wanted.filter((p) => permissions[p] === 'denied' || permissions[p] === 'restricted');
    if (missing.length === 0) return;
    const paths = SETTINGS_PATHS[this.#platform] ?? SETTINGS_PATHS.darwin!;
    const systemAccess: SystemAccessNeed[] = missing.map((permission) => ({ permission, state: permissions[permission], settingsPath: paths[permission] }));
    const names = missing.map((p) => PERMISSION_LABELS[p]().text).join(', ');
    throw new RpcError('forbidden', RcRecordings.permissionDenied({ names }), { code: 'RECORDING_PERMISSION_DENIED', systemAccess });
  }

  #checkSource(options: RecordingOptions, sources: RecordingSources): void {
    const source = options.source;
    const missing =
      (source.kind === 'window' && !sources.windows.some((w) => w.id === source.windowId)) ||
      (source.kind !== 'window' && source.displayId !== undefined && !sources.displays.some((d) => d.id === source.displayId));
    if (missing) throw new RpcError('not-found', RcRecordings.sourceNotFound(), { code: 'RECORDING_SOURCE_NOT_FOUND' });
  }

  async #freeBytes(): Promise<number> {
    if (this.#o.freeBytes) return this.#o.freeBytes(this.#o.root);
    const stats = await fs.statfs(this.#o.root);
    return stats.bavail * stats.bsize;
  }
}

/**
 * 要的摄像头或麦克风不在这台电脑上（指定的设备不在了，或者要系统缺省而一个都没有）时不录那一路：录制照常，只是没有这一路画面或声音。
 */
export function withoutMissingDevices(options: RecordingOptions, sources: RecordingSources): RecordingOptions {
  const found = (id: string | null, devices: ReadonlyArray<{ id: string }>) => id === null || (id === 'default' ? devices.length > 0 : devices.some((d) => d.id === id));
  const camera = found(options.camera, sources.cameras) ? options.camera : null;
  const microphone = found(options.microphone, sources.microphones) ? options.microphone : null;
  return camera === options.camera && microphone === options.microphone ? options : { ...options, camera, microphone };
}

/** 磁盘不到十分钟的录制时（`record --dry-run` 与面板的警告）。 */
export function lowDiskWarning(freeBytes: number): boolean {
  return freeBytes < WARN_FREE_BYTES;
}

/** `RECORDING_UNAVAILABLE` 的 `details.reason`（早先的写法，界面按它分支）与协议里的 `unavailable.code` 一一对应。 */
type UnavailableReason = 'no-worker' | 'unsupported' | 'no-window' | 'remote';
const CODE_OF: Record<UnavailableReason, RecordingUnavailableCode> = {
  'no-worker': 'worker-missing',
  unsupported: 'platform-unsupported',
  'no-window': 'no-desktop',
  remote: 'remote-runtime',
};
const REASON_OF = Object.fromEntries(Object.entries(CODE_OF).map(([reason, code]) => [code, reason])) as Record<RecordingUnavailableCode, UnavailableReason>;
const MESSAGE_OF: Record<UnavailableReason, () => Localized> = {
  'no-worker': RcRecordings.noWorker,
  unsupported: RcRecordings.unsupportedPlatform,
  'no-window': RcRecordings.noWindow,
  remote: RcRecordings.remote,
};

/** `sources` 里不能录的那几项：`reason` 是给人看的文字，`unavailable` 带上机器可读的代码。 */
function notAvailable(reason: UnavailableReason, message: Localized): Pick<RecordingSources, 'available' | 'reason' | 'unavailable'> {
  return { available: false, reason: message.text, unavailable: { code: CODE_OF[reason], message: message.text } };
}

/** 不能录的错误：`details.reason` 是早先的原因码，`details.unavailable` 是协议里的代码与说明。 */
export function unavailable(reason: UnavailableReason, message: Localized): RpcError {
  return new RpcError('unsupported', message, { code: 'RECORDING_UNAVAILABLE', reason, unavailable: { code: CODE_OF[reason], message: message.text } });
}

function notState(code: string, message: Localized, session: Session): RpcError {
  return new RpcError('conflict', message, { code, recordingId: session.summary.recordingId, state: session.summary.state });
}

function phaseOf(state: RecordingState): JobPhase {
  switch (state) {
    case 'waiting':
      return 'queued';
    case 'preparing':
    case 'countdown':
      return 'starting';
    case 'recording':
      return 'recording';
    case 'paused':
      return 'paused';
    case 'stopping':
    case 'finalizing':
      return 'finalizing';
    case 'importable':
    case 'importing':
      return 'applying';
    default:
      return 'done';
  }
}

function isDone(state: JobRecord['state']): boolean {
  return state !== 'queued' && state !== 'running';
}

function stampOf(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}.${pad(d.getMinutes())}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  return `${Math.max(0, Math.round(bytes / 1024 ** 2))} MB`;
}

export type { WorkerSources };
