import fs from 'node:fs/promises';
import path from 'node:path';
import { JobsLocalProvider as L } from '@baocut/protocol/messages/jobs/local-provider.ts';
import { ModelsGenerationOptions as GO } from '@baocut/protocol/messages/models/generation-options.ts';
import { ModelsEmbedding as E } from '@baocut/protocol/messages/models/embedding.ts';
import { errorText, jobWarning, type JobText } from './job-text.ts';

import {
  CRASH_CODES,
  EMBED_MAX_BATCH,
  EMBED_MAX_IMAGE_BATCH,
  INPUT_TOO_LONG,
  IMAGE_OUTPUT_FILE,
  IMAGE_PNG_CONTRACT,
  MUSIC_OUTPUT_FILE,
  MUSIC_WAV_CONTRACT,
  OUTPUT_INVALID,
  OUTPUT_WRITE_FAILED,
  ProviderFailure,
  SPEAKERS_CONTRACT,
  SPEAKERS_OUTPUT_FILE,
  STEM_OUTPUT_FILES,
  STEMS_WAV_CONTRACT,
  UPSCALE_OUTPUT_FILE,
  WORKER_CONTRACT_VERSION,
  ASR_RESULT_SCHEMA,
  imageRunOf,
  musicRunOf,
  readFrozenImage,
  type GenerationAttempt,
  type GenerationProvider,
  type GenerationRun,
  type GenerationSink,
  type DiarizeRunResult,
  type GenerationOutputFile,
  type EmbedRunParams,
  type EmbedRunResult,
  type ImageRunResult,
  type JobOutput,
  type JobRunParams,
  type JobRunResult,
  type ListenRunParams,
  type ListenRunResult,
  type ModelCatalog,
  type ModelLoadResult,
  type MusicRunResult,
  type SeparateRunResult,
  type TranscribeAttempt,
  type TranscribeJobPhase,
  type TranscribeProvider,
  type TranscribeRun,
  type TranscribeSink,
  type UpscaleRunResult,
  type WorkerEventParams,
  type WorkerHello,
} from '@baocut/models';
import {
  JsonLineWorker,
  WorkerExitedError,
  WorkerRequestError,
  WorkerSpawnError,
  WorkerTimeoutError,
  type WorkerEvent,
  type WorkerExit,
} from '@baocut/process-host';
import type { FrozenImageInput } from '@baocut/protocol';
import { silentLog, type JobsLogger } from './jobs-logger.ts';
import { modelWorkerHolder } from './resource-profiles.ts';

/** `worker.hello` 里 mlx / coreml 报不可用的原因之一：进程拿不到 Metal 设备（model-runtime 的 `REASON_NO_METAL_DEVICE`）。 */
const NO_METAL_DEVICE = 'no-metal-device';

/**
 * 本地 Provider：按模型包管理 Model Worker 进程（架构设计 §6.5）。
 *
 * - 一个模型包最多一个进程，按需启动：`worker.hello`（60 秒）→ `model.load`（不限时）→ `job.run`；
 *   一个进程一次只跑一个任务（排队在 JobManager）。
 * - 空闲 `idleMs`（默认 10 分钟）后 `model.unload` 再关 stdin；下一个任务等它真的退出后再起新进程。
 * - 取消：`job.cancel`，期限（默认 5 秒）内 `job.run` 没有以 `cancelled` 返回就结束进程；进程下次按需再起。
 * - 崩溃：任务进行中进程退出，或 `job.run` 返回 `WORKER_PANIC` / `INFERENCE_FAILED` / `DECODE_FAILED`，
 *   计一次崩溃；`crashWindowMs` 内达到 `crashLimit` 次就停用模型包（`error` / `resource`），直到 `enable`。
 *   输出写不进 staging（`OUTPUT_WRITE_FAILED`）是磁盘的问题，是 `output-unwritable`，不计崩溃。
 * - 加载失败（`MODEL_NOT_INSTALLED` / `MODEL_UNSUPPORTED` / `MODEL_RESOURCE`）记到模型目录，不重试。
 * - 资源（§7.7）：进程从启动起持有这个模型包在调度里的 holder 的一份，进程真的退出后才归还；空闲时被要求让位就卸载模型包。
 * - 识别（`transcribe`）与本地文生图（`image`，经 `imageGenerator()`）共用同一套进程管理。识别的模型包要求 `worker.hello`
 *   报告 `transcribe` 且 `transcribeFamilies` 列出它的 `asr` family，文生图的模型包要求报告 `image` 且
 *   `imageFamilies` 列出它的 `image` family，否则是 `load-failed`（`unsupported` / `capability-missing`），不发
 *   `model.load`，也不停用模型包（换了 Worker 就能用）。
 * - 人声分离（`separate`，经 `separate()`，翻译配音的分离一步直接调用）同样共用：分离的模型包（只带 `separator` 组件）要求
 *   报告 `separate` 且 `separateFamilies` 列出它的 family，规则同上。
 * - 本地图片放大（`upscale`，经 `upscale()`，「图片超分」流程的 `kandinsky` 直接调用）同样共用：放大的模型包（只带 `upscale`
 *   组件）要求报告 `upscale` 且 `upscaleFamilies` 列出它的 family，规则同上。
 * - 本地音乐生成（`music`，经 `generateMusic()`）同样共用：MLX 的音乐模型包（只带 `music` 组件）要求报告 `music` 且 `musicFamilies`
 *   列出它的 family，规则同上。audio.cpp 的音乐模型包不经这里（`LocalMusicProvider`，按模型包分派见 `routeLocalMusic`）。
 * - 已有转写的说话人区分（`diarize`，经 `diarize()`，识别说话人的流程直接调用）同样共用：「说话人区分」模型包单独加载（只带
 *   `segmentation` 与 `speaker` 组件），要求报告 `diarize`，规则同上。
 * - 本地语音合成不经 Model Worker：由 audio.cpp 引擎的常驻服务执行（`LocalSpeechProvider`）。
 * - 本机 embedding（`embed`，经 `embed()`，语义检索的 Provider 直接调用，不是任务）同样共用：embedding 模型包要求报告 `embed` 且
 *   `embeddingCapabilities.families` 列出它的 `embedding` family，规则同上。一批几百毫秒，Worker 忙时排队等它空下来，不报 `worker-busy`。
 * - 听一小段正在说的话（`listen`，经 `hear()`，录制提词器的「跟随语音」直接调用，不是任务）用识别的模型包，另外要求报告 `listen`，
 *   没有时是 `load-failed`（`unsupported` / `capability-missing`）。隔一会儿就来一次，Worker 忙时不排队，直接报 `worker-busy`。
 */

/** 进程持有资源调度里的 holder（`ResourceScheduler.retain`）。 */
export interface ProcessResources {
  retain(holder: string, evict?: () => void): (() => void) | null;
}

export interface LocalProviderOptions {
  catalog: ModelCatalog;
  /** Worker 可执行文件；null 表示本地推理不可用。 */
  command: () => { command: string; args?: readonly string[] } | null;
  /** 启动 Worker 的环境（登录 shell 的 PATH，与 Engine Host 相同）。 */
  env: () => Promise<NodeJS.ProcessEnv>;
  log?: JobsLogger;
  idleMs?: number;
  cancelGraceMs?: number;
  /** 默认等 60 秒，留出首次 GPU 初始化、内核编译与系统负载的余量。 */
  helloTimeoutMs?: number;
  closeGraceMs?: number;
  crashLimit?: number;
  crashWindowMs?: number;
  /** 资源调度：不给时进程不计入（单独使用、测试）。 */
  resources?: ProcessResources;
}

interface Loaded {
  worker: JsonLineWorker;
  hello: WorkerHello;
  /** 加载时打开了 embedding 模型包的图像编码器（`ModelBundle.vision`）；`visionRequested` 是加载时要没要。 */
  vision: boolean;
  visionRequested: boolean;
}

interface ActiveJob {
  jobId: string;
  /** 这个任务的 Worker 事件（`job.*`）。 */
  route(event: WorkerEventParams): void;
}

/**
 * 一次 `job.run`：Worker 以 `cancelled` 返回或在途被取消，或者完成（输出已核对不为空）。`loadMs` 是等到 Worker 启动并加载好
 * 模型包用的毫秒数，已经加载好时接近 0。
 */
type RunOutcome<R, O = JobOutput> =
  | { outcome: 'cancelled'; workerVersion: string | null }
  | { outcome: 'completed'; result: R; output: O; workerVersion: string; loadMs: number };

/** 本地人声分离的一次调用（`job.run` 的 `separate`，Model Worker 协议规范 §2.5.4）。 */
export interface LocalSeparateRun {
  bundleId: string;
  jobId: string;
  /** 整段输入：文件的绝对路径与内容摘要，`track` 是第几条音轨。 */
  input: { file: string; contentHash: string; track: number };
  /** 输出的采样率；null 为模型的工作采样率。 */
  sampleRate: number | null;
  /** 输出写在这里（绝对路径，已存在的目录）。 */
  staging: string;
  /** 另写鼓、贝斯与其他三轨（只有 HTDemucs 系与 Stem Fission 的模型能出）。 */
  allStems?: boolean;
}

export type LocalSeparateOutcome =
  | { outcome: 'cancelled' }
  | {
      outcome: 'completed';
      vocals: string;
      background: string;
      /** `allStems` 时的另外三轨。 */
      extraStems?: { drums: string; bass: string; other: string };
      result: SeparateRunResult;
      workerVersion: string;
    };

/** 本地图片放大的一次调用（`job.run` 的 `upscale`，Model Worker 协议规范 §2.5.7）。 */
export interface LocalUpscaleRun {
  bundleId: string;
  jobId: string;
  /** 输入图（PNG、JPEG、WebP）的绝对路径。 */
  image: string;
  /** 模型的原生倍数（Kandinsky ImageSR：1、2、4）。 */
  factor: number;
  creativity: number;
  /** 输出写在这里（绝对路径，已存在的目录）。 */
  staging: string;
}

export type LocalUpscaleOutcome =
  | { outcome: 'cancelled' }
  | { outcome: 'completed'; file: string; width: number; height: number; result: UpscaleRunResult; workerVersion: string };

/** 已有转写的说话人区分的一次调用（`job.run` 的 `diarize`，Model Worker 协议规范 §2.5.5）。 */
export interface LocalDiarizeRun {
  bundleId: string;
  jobId: string;
  input: { file: string; contentHash: string; track: number };
  /** 转写的词在素材时间上的起止（`timescale` 下的刻度），按转写里的次序。 */
  timescale: number;
  words: Array<[number, number]>;
  staging: string;
}

export type LocalDiarizeOutcome =
  { outcome: 'cancelled' } | { outcome: 'completed'; file: string; sha256: string; result: DiarizeRunResult; workerVersion: string };

interface RunSpec {
  bundleId: string | null;
  jobId: string;
  route(event: WorkerEventParams): void;
  loading(): void;
  expectedWorkerVersion?: string | undefined;
  params: JobRunParams;
  /** 转写检查点（`TranscribeRun.checkpoint`）：Worker 的 `checkpoints` 含这个能力时才并进 `params`。 */
  checkpoint?: string | undefined;
  /** `INPUT_UNREADABLE` 时的说明（识别的素材、合成的参考录音）；函数时按 Worker 的 `details` 定（生图的第几张输入图）。 */
  inputLabel: JobText | ((details: unknown) => JobText);
  /** `INPUT_UNREADABLE` 时并进 `details` 的内容（内置音色的录音读不出来时带 `code: 'APP_FILE_MISSING'`）。 */
  inputDetails?: Record<string, unknown>;
  /** `INPUT_TOO_LONG` 时的说明（音乐的风格与歌词放不下）；不给时按协议错误报。 */
  tooLong?: JobText;
}

/**
 * 一次 `embed.run`（Model Worker 协议规范 §2.5.6）：文本已加好任务前缀，至多 `EMBED_MAX_BATCH` 条；或者一批图片
 * （`{ images }`，绝对路径，至多 `EMBED_MAX_IMAGE_BATCH` 张）。
 */
export type LocalEmbedInput = readonly string[] | { images: readonly string[] };

export interface LocalEmbedOptions {
  outputSize: number;
  insertSpecialTokens: boolean;
}

/** `embed.run` 的结果，向量已解码。 */
export interface LocalEmbedResult {
  vectors: Float32Array[];
  dims: number;
  device: string;
  elapsedMs: number;
  workerVersion: string;
}

/** 一次 `listen.run`（Model Worker 协议规范 §2.5.8）：16 kHz 单声道的样本，至多 `LISTEN_MAX_SECONDS` 秒。 */
export interface LocalListenInput {
  pcm: Int16Array;
  language?: string;
  /** 从第几毫秒起是没听过的：之后没有人声时不识别。 */
  freshFromMs?: number;
}

/** 听到了什么：没有新的人声时 `speech` 是 false，`text` 为空。 */
export interface LocalListenResult {
  speech: boolean;
  text: string;
  elapsedMs: number;
}

interface Slot {
  bundleId: string;
  /** 等 `job` 空下来的 `embed()`（按到达次序）。 */
  waiters: Array<() => void>;
  loaded: Loaded | null;
  acquiring: Promise<Loaded> | null;
  /** 空闲卸载或取消时结束的进程：新进程要等它真的退出。 */
  retiring: Promise<unknown> | null;
  job: ActiveJob | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
  crashes: number[];
  /** 下次加载时打开图像编码器：有过图片请求后置上，空闲卸载时放下（图像编码器多占约 1 GB）。 */
  vision: boolean;
}

const LOAD_REASON: Record<string, { state: 'not-installed' | 'error'; reason: 'load-failed' | 'unsupported' | 'resource'; label: string }> =
  {
    MODEL_NOT_INSTALLED: { state: 'not-installed', reason: 'load-failed', label: 'not-installed' },
    MODEL_UNSUPPORTED: { state: 'error', reason: 'unsupported', label: 'unsupported' },
    MODEL_RESOURCE: { state: 'error', reason: 'resource', label: 'resource' },
  };

export class LocalTranscribeProvider implements TranscribeProvider {
  readonly id = 'local';
  readonly #options: LocalProviderOptions;
  readonly #catalog: ModelCatalog;
  readonly #log: JobsLogger;
  readonly #slots = new Map<string, Slot>();
  readonly #idleMs: number;
  readonly #cancelGraceMs: number;
  readonly #helloTimeoutMs: number;
  readonly #closeGraceMs: number;
  readonly #crashLimit: number;
  readonly #crashWindowMs: number;
  #closed = false;
  #embedSeq = 0;
  #listenSeq = 0;

  constructor(options: LocalProviderOptions) {
    this.#options = options;
    this.#catalog = options.catalog;
    this.#log = options.log ?? silentLog;
    this.#idleMs = options.idleMs ?? 10 * 60_000;
    this.#cancelGraceMs = options.cancelGraceMs ?? 5_000;
    this.#helloTimeoutMs = options.helloTimeoutMs ?? 60_000;
    this.#closeGraceMs = options.closeGraceMs ?? 5_000;
    this.#crashLimit = options.crashLimit ?? 3;
    this.#crashWindowMs = options.crashWindowMs ?? 5 * 60_000;
  }

  /**
   * 起一个 Model Worker 只做握手（不加载模型包），把各后端的可用性记进模型目录（`setWorkerBackends`），然后让它退出。
   * Runtime 启动时与界面的「重新检测」用它：拿不到这台 Mac 的 GPU 时，MLX / Core ML 的模型包在用到之前就标成用不了，
   * GPU 回来了就恢复。返回握手报告的后端；没有 Worker、起不来、握手失败或超时时返回 null，模型目录不变。
   */
  async probeWorker(): Promise<WorkerHello['backends'] | null> {
    if (this.#closed) return null;
    const resolved = this.#options.command();
    if (!resolved) return null;
    let worker: JsonLineWorker;
    try {
      worker = await JsonLineWorker.start({
        command: resolved.command,
        args: [...(resolved.args ?? []), '--parent-pid', String(process.pid)],
        env: await this.#options.env(),
      });
    } catch (error) {
      this.#log.warn('Model Worker probe could not start', { message: error instanceof Error ? error.message : String(error) });
      return null;
    }
    try {
      const hello = await worker.request<WorkerHello>(
        'worker.hello',
        { contractVersion: WORKER_CONTRACT_VERSION },
        { timeoutMs: this.#helloTimeoutMs },
      );
      if (hello.contractVersion !== WORKER_CONTRACT_VERSION) return null;
      const backends = hello.backends ?? [];
      this.#catalog.setWorkerBackends(backends);
      const blocked = backends.filter((b) => !b.available).map((b) => `${b.id}:${b.reason ?? 'unavailable'}`);
      this.#log.info('Model Worker probe', { workerVersion: hello.workerVersion, unavailableBackends: blocked });
      return backends;
    } catch (error) {
      this.#log.warn('Model Worker probe handshake failed', {
        message: error instanceof Error ? error.message : String(error),
        stderrTail: worker.stderrTail(),
      });
      return null;
    } finally {
      await worker.close(this.#closeGraceMs).catch(() => worker.kill().catch(() => {}));
    }
  }

  /** 测试与诊断：某个模型包的 Worker 进程号。 */
  workerPid(bundleId: string): number | null {
    return this.#slots.get(bundleId)?.loaded?.worker.pid ?? null;
  }

  enable(bundleId: string): void {
    const slot = this.#slots.get(bundleId);
    if (slot) slot.crashes = [];
  }

  /**
   * 卸载一个模型包（删除模型包之前，架构设计 §6.3）：空闲的 Worker 按 `model.unload` 正常退出，等它真的退出。
   * 正在执行任务时不动它，返回 false；没有任务、只是还在加载（任务在加载时被取消）时等加载结束再卸载。
   */
  async unload(bundleId: string): Promise<boolean> {
    const slot = this.#slots.get(bundleId);
    if (!slot) return true;
    if (slot.job) return false;
    if (slot.acquiring) await slot.acquiring.catch(() => {});
    if (slot.job) return false;
    this.#clearIdle(slot);
    slot.vision = false;
    const loaded = slot.loaded;
    if (loaded) await this.#retire(slot, loaded.worker, 'unload');
    await slot.retiring;
    return true;
  }

  async transcribe(run: TranscribeRun, sink: TranscribeSink, signal: AbortSignal): Promise<TranscribeAttempt> {
    const outcome = await this.#run<JobRunResult>(
      {
        bundleId: run.bundleId,
        jobId: run.jobId,
        loading: () => sink.loading(),
        route: (event) => routeTranscribe(sink, event),
        expectedWorkerVersion: run.expectedWorkerVersion,
        params: {
          jobId: run.jobId,
          runGeneration: run.runGeneration,
          capability: 'transcribe',
          input: run.input,
          options: run.options,
          staging: run.staging,
          outputContract: ASR_RESULT_SCHEMA,
        },
        checkpoint: run.checkpoint,
        inputLabel: L.assetUnreadable(),
      },
      signal,
    );
    if (outcome.outcome === 'cancelled') return outcome;
    const { output, workerVersion, loadMs, result } = outcome;
    return { outcome: 'completed', output, workerVersion, timing: { loadMs, ...result.stats } };
  }

  /**
   * 本地人声分离（架构设计 §6.1 `separateAudio`）：整段输入分成人声与背景，两个 WAV 写在 `run.staging` 里。
   * 输出必须正好是 staging 里的 `vocals.wav` 与 `background.wav`，否则是协议错误。
   */
  async separate(
    run: LocalSeparateRun,
    signal: AbortSignal,
    onProgress?: (done: number, total: number) => void,
  ): Promise<LocalSeparateOutcome> {
    const outcome = await this.#runWith<SeparateRunResult, NonNullable<SeparateRunResult['stems']>>(
      {
        bundleId: run.bundleId,
        jobId: run.jobId,
        loading: () => {},
        route: (event) => {
          if (event.event === 'job.progress' && event.params.phase === 'separating' && event.params.total !== null) {
            onProgress?.(event.params.done, event.params.total);
          }
        },
        params: {
          jobId: run.jobId,
          runGeneration: 1,
          capability: 'separate',
          input: run.input,
          options: { sampleRate: run.sampleRate, ...(run.allStems ? { allStems: true } : {}) },
          staging: run.staging,
          outputContract: STEMS_WAV_CONTRACT,
        },
        inputLabel: L.assetUnreadable(),
        inputDetails: { file: run.input.file },
      },
      signal,
      (result) => result.stems,
    );
    if (outcome.outcome === 'cancelled') return { outcome: 'cancelled' };
    const located = (name: keyof typeof STEM_OUTPUT_FILES): string => {
      const output = outcome.output[name];
      const file = output ? path.resolve(run.staging, output.path) : null;
      if (file === null || path.relative(run.staging, file) !== STEM_OUTPUT_FILES[name]) {
        throw new ProviderFailure('protocol', L.stemOutputWrong({ file: STEM_OUTPUT_FILES[name] }), { path: output?.path ?? null });
      }
      return file;
    };
    return {
      outcome: 'completed',
      vocals: located('vocals'),
      background: located('background'),
      ...(run.allStems ? { extraStems: { drums: located('drums'), bass: located('bass'), other: located('other') } } : {}),
      result: outcome.result,
      workerVersion: outcome.workerVersion,
    };
  }

  /**
   * 本地图片放大（架构设计 §7.9「图片超分」的 `kandinsky`）：一张图按模型的原生倍数放大，结果是 staging 里的 `upscaled.png`；
   * 不是它时是协议错误。`onProgress` 报告算完的块数（开始时 `0/n`）。
   */
  async upscale(
    run: LocalUpscaleRun,
    signal: AbortSignal,
    onProgress?: (done: number, total: number) => void,
  ): Promise<LocalUpscaleOutcome> {
    const outcome = await this.#runWith<UpscaleRunResult, JobOutput>(
      {
        bundleId: run.bundleId,
        jobId: run.jobId,
        loading: () => {},
        route: (event) => {
          if (event.event === 'job.progress' && event.params.phase === 'upscaling' && event.params.total !== null) {
            onProgress?.(event.params.done, event.params.total);
          }
        },
        params: {
          jobId: run.jobId,
          runGeneration: 1,
          capability: 'upscale',
          options: { image: { file: run.image }, factor: run.factor, creativity: run.creativity },
          staging: run.staging,
          outputContract: IMAGE_PNG_CONTRACT,
        },
        inputLabel: L.assetUnreadable(),
        inputDetails: { file: run.image },
      },
      signal,
      (result) => result.output,
    );
    if (outcome.outcome === 'cancelled') return { outcome: 'cancelled' };
    const file = path.resolve(run.staging, outcome.output.path);
    const image = outcome.result.image;
    if (path.relative(run.staging, file) !== UPSCALE_OUTPUT_FILE || !image) {
      throw new ProviderFailure('protocol', L.upscaleOutputWrong({ file: UPSCALE_OUTPUT_FILE }), { path: outcome.output.path });
    }
    return { outcome: 'completed', file, width: image.width, height: image.height, result: outcome.result, workerVersion: outcome.workerVersion };
  }

  /**
   * 给已有转写区分说话人（架构设计 §6.6）：加载「说话人区分」模型包本身，词时间交给 Worker，结果是 staging 里的
   * `speakers.json`；不是它时是协议错误。`onProgress` 报告区分的窗口进度。
   */
  async diarize(
    run: LocalDiarizeRun,
    signal: AbortSignal,
    onProgress?: (done: number, total: number | null, phase: 'decoding' | 'diarizing' | 'finalizing') => void,
  ): Promise<LocalDiarizeOutcome> {
    const outcome = await this.#runWith<DiarizeRunResult, JobOutput>(
      {
        bundleId: run.bundleId,
        jobId: run.jobId,
        loading: () => {},
        route: (event) => {
          if (event.event === 'job.phase' && isDiarizePhase(event.params.phase)) onProgress?.(0, null, event.params.phase);
          if (event.event === 'job.progress' && isDiarizePhase(event.params.phase)) {
            onProgress?.(event.params.done, event.params.total, event.params.phase);
          }
        },
        params: {
          jobId: run.jobId,
          runGeneration: 1,
          capability: 'diarize',
          input: run.input,
          options: { timescale: run.timescale, words: run.words },
          staging: run.staging,
          outputContract: SPEAKERS_CONTRACT,
        },
        inputLabel: L.assetUnreadable(),
        inputDetails: { file: run.input.file },
      },
      signal,
      (result) => result.output,
    );
    if (outcome.outcome === 'cancelled') return { outcome: 'cancelled' };
    const file = path.resolve(run.staging, outcome.output.path);
    if (path.relative(run.staging, file) !== SPEAKERS_OUTPUT_FILE) {
      throw new ProviderFailure('protocol', L.speakersOutputWrong({ file: SPEAKERS_OUTPUT_FILE }), { path: outcome.output.path });
    }
    return {
      outcome: 'completed',
      file,
      sha256: outcome.output.sha256.replace(/^sha256:/, ''),
      result: outcome.result,
      workerVersion: outcome.workerVersion,
    };
  }

  /**
   * 本地生图的一次尝试（架构设计 §6.1、§6.5）：冻结的参数（尺寸与 seed 都在提交时决定）换成 `job.run`（`image`），输出是
   * staging 里的 `image.png`，由 JobManager 按生成任务的规则校验与发布。`steps` 只有模型包自检会给。
   *
   * 输入图先按冻结的摘要核对（读不出或变了就失败，不换图），核对过的那份字节写进 staging 的 `inputs/` 交给 Worker，Worker
   * 读到的就是核对过的内容。改图（`ref`）所有输入图进同一次运行；以图为底重画（`img2img`）每张底图各跑一次（模型一次吃一张），
   * 第 i 次的输出在 `<i>/image.png`，进度按总步数累计。
   */
  async generateImage(
    run: GenerationRun,
    sink: GenerationSink,
    signal: AbortSignal,
    options: { steps?: number | null } = {},
  ): Promise<GenerationAttempt> {
    const parameters = run.parameters;
    if (parameters.capability !== 'generateImage') {
      throw new ProviderFailure('protocol', L.notHandled({ capability: parameters.capability }));
    }
    if (signal.aborted) return { outcome: 'cancelled' };
    const images = parameters.images ?? [];
    const files = await stageImageInputs(run.staging, images);
    const groups = parameters.imageMode === 'img2img' ? files.map((file) => [file]) : [files];
    const outputs: GenerationOutputFile[] = [];
    let workerVersion = '';
    for (const [index, group] of groups.entries()) {
      const single = groups.length === 1;
      const staging = single ? run.staging : path.join(run.staging, String(index + 1));
      if (!single) await fs.mkdir(staging, { recursive: true });
      const names = (single ? images : [images[index]!]).map((image) => image.name);
      const outcome = await this.#run<ImageRunResult>(
        {
          bundleId: run.modelId,
          jobId: run.jobId,
          loading: () => {},
          route: (event) => routeImage(sink, event, (done, total) => [index * total + done, groups.length * total]),
          params: {
            jobId: run.jobId,
            runGeneration: run.attempt,
            capability: 'image',
            options: imageRunOf(parameters, options.steps ?? null, group),
            staging,
            outputContract: IMAGE_PNG_CONTRACT,
          },
          // Worker 解不开输入图时 `details.index` 是这次运行里的序号。
          inputLabel: names.length ? (details) => GO.imageUnreadable({ name: names[imageIndexOf(details)] ?? names[0]! }) : L.imageNoInput(),
        },
        signal,
      );
      if (outcome.outcome === 'cancelled') return { outcome: 'cancelled' };
      const output = outcome.output;
      const relative = path.relative(run.staging, path.resolve(staging, output.path));
      if (path.relative(staging, path.resolve(staging, output.path)) !== IMAGE_OUTPUT_FILE) {
        throw new ProviderFailure('protocol', L.imageOutputWrong({ file: IMAGE_OUTPUT_FILE }), { path: output.path });
      }
      outputs.push({ path: relative, sha256: output.sha256.replace(/^sha256:/, ''), byteLength: output.byteLength, mediaType: 'image/png' });
      workerVersion = outcome.workerVersion;
    }
    return { outcome: 'completed', outputs, workerVersion };
  }

  /**
   * 本地音乐生成的一次尝试（架构设计 §6.1、§6.5）：冻结的风格、歌词、上限与 seed 换成 `job.run`（`music`），输出是 staging 里的
   * `music.wav`，由 JobManager 按生成任务的规则校验与发布。歌多长由模型决定，进度只有已经写出的秒数、没有总数；到了上限还没写完时记
   * `output-truncated` 警告，任务照样完成。`steps` 只有模型包自检会给。
   */
  async generateMusic(
    run: GenerationRun,
    sink: GenerationSink,
    signal: AbortSignal,
    options: { steps?: number | null } = {},
  ): Promise<GenerationAttempt> {
    const parameters = run.parameters;
    if (parameters.capability !== 'generateMusic') {
      throw new ProviderFailure('protocol', L.notHandled({ capability: parameters.capability }));
    }
    const outcome = await this.#run<MusicRunResult>(
      {
        bundleId: run.modelId,
        jobId: run.jobId,
        loading: () => {},
        route: (event) => routeMusic(sink, event),
        params: {
          jobId: run.jobId,
          runGeneration: run.attempt,
          capability: 'music',
          options: musicRunOf(parameters, options.steps ?? null),
          staging: run.staging,
          outputContract: MUSIC_WAV_CONTRACT,
        },
        inputLabel: L.imageNoInput(),
        tooLong: L.musicTextTooLong(),
      },
      signal,
    );
    if (outcome.outcome === 'cancelled') return { outcome: 'cancelled' };
    const { output, result } = outcome;
    const file = path.relative(run.staging, path.resolve(run.staging, output.path));
    if (file !== MUSIC_OUTPUT_FILE) {
      throw new ProviderFailure('protocol', L.musicOutputWrong({ file: MUSIC_OUTPUT_FILE }), { path: output.path });
    }
    if (result.audio?.truncated) {
      sink.warning?.(jobWarning('output-truncated', L.musicTruncated({ seconds: parameters.maxDurationSec })));
    }
    return {
      outcome: 'completed',
      outputs: [{ path: file, sha256: output.sha256.replace(/^sha256:/, ''), byteLength: output.byteLength, mediaType: 'audio/wav' }],
      workerVersion: outcome.workerVersion,
    };
  }

  /** 生成类能力的门面：`local` Provider 的 `generateImage`。进程由识别的 Provider 一起关闭。 */
  imageGenerator(): GenerationProvider {
    return {
      id: this.id,
      generate: (run, sink, signal) => this.generateImage(run, sink, signal),
      close: async () => {},
    };
  }

  /**
   * 本机 embedding 的一批（EmbeddingGemma 2 检索集成方案 v0.1 §4、§16.1）：按需起 Worker、加载模型包，`embed.run` 后解码向量。
   * Worker 正在跑别的（检查任务、另一批）时排队等它空下来。`embed.run` 中途不响应取消：`signal` 只在等待与加载时生效，
   * 已经交给 Worker 的一批算完再丢弃。失败是 `ProviderFailure`：超长是 `protocol`，`details.workerCode` 为 `INPUT_TOO_LONG`、
   * `details.index` 指出哪一条。
   *
   * 图片要打开图像编码器：Worker 没带它加载时先卸下、再带 `vision` 重新加载（之后的文字也由它编码，直到空闲卸载）。
   */
  async embed(bundleId: string, input: LocalEmbedInput, options: LocalEmbedOptions, signal?: AbortSignal): Promise<LocalEmbedResult> {
    const images = 'images' in input ? input.images : null;
    const count = images ? images.length : (input as readonly string[]).length;
    const max = images ? EMBED_MAX_IMAGE_BATCH : EMBED_MAX_BATCH;
    if (count === 0 || count > max) {
      throw new ProviderFailure('protocol', E.embedReturned({ code: 'INVALID_PARAMS' }), { count, max });
    }
    signal?.throwIfAborted();
    if (this.#closed) throw new ProviderFailure('unavailable', L.runtimeStopping());
    if (this.#catalog.blocked(bundleId)) {
      const status = await this.#catalog.status(bundleId);
      throw new ProviderFailure('unavailable', L.bundleDisabled(), { reason: status?.reason ?? 'resource', state: status?.state });
    }
    const slot = this.#slot(bundleId);
    while (slot.job) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          slot.waiters.splice(slot.waiters.indexOf(wake), 1);
          reject(signal!.reason);
        };
        const wake = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        slot.waiters.push(wake);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
      if (this.#closed) throw new ProviderFailure('unavailable', L.runtimeStopping());
    }
    this.#clearIdle(slot);
    const requestId = `embed-${++this.#embedSeq}`;
    slot.job = { jobId: requestId, route: () => {} };
    let loaded: Loaded;
    try {
      if (images) slot.vision = true;
      for (;;) {
        // 没带图像编码器加载的（或正在这样加载的）先等它好、再卸下重来。
        if (images && slot.loaded && !slot.loaded.vision) await this.#retire(slot, slot.loaded.worker, 'unload');
        const acquiring = this.#acquire(slot, () => {});
        const raced = signal ? await raceAbort(acquiring, signal) : await acquiring;
        if (raced === ABORTED) {
          this.#release(slot);
          acquiring.then(
            () => this.#scheduleIdle(slot),
            () => {},
          );
          throw signal!.reason;
        }
        if (images && !raced.vision) {
          // 要了 `vision` 加载的还是没有：这个模型包没有图像编码器。
          if (raced.visionRequested) {
            this.#release(slot);
            this.#scheduleIdle(slot);
            throw new ProviderFailure('load-failed', E.cannotEmbed(), { reason: 'unsupported', detail: 'no-image-encoder' });
          }
          continue;
        }
        loaded = raced;
        break;
      }
    } catch (error) {
      if (slot.job?.jobId === requestId) this.#release(slot);
      throw error;
    }
    const { worker, hello } = loaded;
    this.#catalog.setRuntimeState(slot.bundleId, 'busy');
    const params: EmbedRunParams = images
      ? { requestId, images: [...images], ...options }
      : { requestId, texts: [...(input as readonly string[])], ...options };
    try {
      const result = await worker.request<EmbedRunResult>('embed.run', params);
      if (result.vectors.length !== count) {
        throw new ProviderFailure('protocol', E.countMismatch({ expected: count, actual: result.vectors.length }));
      }
      const vectors = result.vectors.map((vector) => decodeF32(vector));
      if (vectors.some((v) => v.length !== result.dims)) {
        throw new ProviderFailure('protocol', E.wrongDims({ expected: result.dims, actual: vectors.find((v) => v.length !== result.dims)!.length }));
      }
      return { vectors, dims: result.dims, device: result.device, elapsedMs: result.elapsedMs, workerVersion: hello.workerVersion };
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      if (error instanceof WorkerExitedError) {
        this.#recordCrash(slot);
        throw new ProviderFailure('crashed', L.workerExitedDuringJob(), {
          exitCode: error.exit?.code ?? null,
          signal: error.exit?.signal ?? null,
          stderrTail: worker.stderrTail(),
          workerVersion: hello.workerVersion,
        });
      }
      if (error instanceof WorkerRequestError) {
        const details = {
          workerCode: error.code,
          workerMessage: error.body.message,
          workerVersion: hello.workerVersion,
          ...(error.body.details !== undefined ? { workerDetails: error.body.details } : {}),
        };
        if (error.code === INPUT_TOO_LONG || error.code === 'INPUT_UNREADABLE') {
          const index = (error.body.details as { index?: unknown } | undefined)?.index;
          throw new ProviderFailure('protocol', E.embedReturned({ code: error.code }), { ...details, ...(typeof index === 'number' ? { index } : {}) });
        }
        if ((CRASH_CODES as readonly string[]).includes(error.code)) {
          this.#recordCrash(slot);
          throw new ProviderFailure('crashed', L.inferenceFailed({ code: error.code }), { ...details, stderrTail: worker.stderrTail() });
        }
        throw new ProviderFailure('protocol', E.embedReturned({ code: error.code }), details);
      }
      throw error;
    } finally {
      this.#release(slot);
      if (slot.loaded?.worker === worker && worker.alive) {
        this.#catalog.setRuntimeState(slot.bundleId, 'ready');
        this.#scheduleIdle(slot);
      }
    }
  }

  /**
   * 听最近几秒正在说的话（录制提词器设计 §5.2）：按需起 Worker、加载模型包，`listen.run` 给出文字。声音与文字只在内存里，不写日志，
   * 失败的 `details` 里也没有。`signal` 只在加载时生效，已经交给 Worker 的听完再丢弃。
   */
  async hear(bundleId: string, input: LocalListenInput, signal?: AbortSignal): Promise<LocalListenResult> {
    signal?.throwIfAborted();
    if (this.#closed) throw new ProviderFailure('unavailable', L.runtimeStopping());
    if (this.#catalog.blocked(bundleId)) {
      const status = await this.#catalog.status(bundleId);
      throw new ProviderFailure('unavailable', L.bundleDisabled(), { reason: status?.reason ?? 'resource', state: status?.state });
    }
    const slot = this.#slot(bundleId);
    if (slot.job) throw new ProviderFailure('crashed', L.workerBusy(), { reason: 'worker-busy' });
    this.#clearIdle(slot);
    const requestId = `listen-${++this.#listenSeq}`;
    slot.job = { jobId: requestId, route: () => {} };
    let loaded: Loaded;
    try {
      const acquiring = this.#acquire(slot, () => {});
      const raced = signal ? await raceAbort(acquiring, signal) : await acquiring;
      if (raced === ABORTED) {
        this.#release(slot);
        acquiring.then(
          () => this.#scheduleIdle(slot),
          () => {},
        );
        throw signal!.reason;
      }
      loaded = raced;
    } catch (error) {
      if (slot.job?.jobId === requestId) this.#release(slot);
      throw error;
    }
    const { worker, hello } = loaded;
    try {
      if (!hello.capabilities.includes('listen')) {
        throw new ProviderFailure('load-failed', L.cannotTranscribe(), { reason: 'unsupported', detail: 'capability-missing', workerVersion: hello.workerVersion });
      }
      // 模型包的状态留在 `ready`：不到一秒就来一次，来回切成 `busy` 只会让 `models` 主题一直在发。
      const params: ListenRunParams = {
        requestId,
        pcm: Buffer.from(input.pcm.buffer, input.pcm.byteOffset, input.pcm.byteLength).toString('base64'),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.freshFromMs ? { freshFromMs: input.freshFromMs } : {}),
      };
      const result = await worker.request<ListenRunResult>('listen.run', params);
      return { speech: result.speech, text: result.text, elapsedMs: result.elapsedMs };
    } catch (error) {
      if (error instanceof WorkerExitedError) {
        this.#recordCrash(slot);
        throw new ProviderFailure('crashed', L.workerExitedDuringJob(), {
          exitCode: error.exit?.code ?? null,
          signal: error.exit?.signal ?? null,
          stderrTail: worker.stderrTail(),
          workerVersion: hello.workerVersion,
        });
      }
      if (error instanceof WorkerRequestError) {
        const details = {
          workerCode: error.code,
          workerMessage: error.body.message,
          workerVersion: hello.workerVersion,
          ...(error.body.details !== undefined ? { workerDetails: error.body.details } : {}),
        };
        if ((CRASH_CODES as readonly string[]).includes(error.code)) {
          this.#recordCrash(slot);
          throw new ProviderFailure('crashed', L.inferenceFailed({ code: error.code }), { ...details, stderrTail: worker.stderrTail() });
        }
        if (error.code === 'MODEL_UNSUPPORTED') {
          throw new ProviderFailure('load-failed', L.workerUnsupported({ message: error.body.message }), { reason: 'unsupported', ...details });
        }
        throw new ProviderFailure('protocol', L.jobRunReturned({ code: error.code }), details);
      }
      throw error;
    } finally {
      this.#release(slot);
      if (slot.loaded?.worker === worker && worker.alive) this.#scheduleIdle(slot);
    }
  }

  /** 任务结束：清掉 `job`，叫醒下一个等着的 `embed()`。 */
  #release(slot: Slot): void {
    slot.job = null;
    slot.waiters.shift()?.();
  }

  async #run<R extends { outcome: 'completed' | 'cancelled'; output: JobOutput | null }>(
    spec: RunSpec,
    signal: AbortSignal,
  ): Promise<RunOutcome<R>> {
    return this.#runWith<R, JobOutput>(spec, signal, (result) => result.output);
  }

  /** `#run` 的一般形式：`outputOf` 取出完成结果里的输出，为 null 时是协议错误。 */
  async #runWith<R extends { outcome: 'completed' | 'cancelled' }, O>(
    spec: RunSpec,
    signal: AbortSignal,
    outputOf: (result: R) => O | null,
  ): Promise<RunOutcome<R, O>> {
    if (signal.aborted) return { outcome: 'cancelled', workerVersion: null };
    if (this.#closed) throw new ProviderFailure('unavailable', L.runtimeStopping());
    const bundleId = spec.bundleId;
    if (bundleId === null) throw new ProviderFailure('unavailable', L.bundleRequired());
    if (this.#catalog.blocked(bundleId)) {
      const status = await this.#catalog.status(bundleId);
      throw new ProviderFailure('unavailable', L.bundleDisabled(), { reason: status?.reason ?? 'resource', state: status?.state });
    }
    const slot = this.#slot(bundleId);
    if (slot.job) throw new ProviderFailure('crashed', L.workerBusy(), { reason: 'worker-busy' });
    this.#clearIdle(slot);
    slot.job = { jobId: spec.jobId, route: spec.route };

    let loaded: Loaded;
    const loadStarted = Date.now();
    try {
      const acquiring = this.#acquire(slot, spec.loading);
      const raced = await raceAbort(acquiring, signal);
      if (raced === ABORTED) {
        // 加载在后台继续：模型留在内存里，下一个任务直接用。
        this.#release(slot);
        acquiring.then(
          () => this.#scheduleIdle(slot),
          () => {},
        );
        return { outcome: 'cancelled', workerVersion: null };
      }
      loaded = raced;
    } catch (error) {
      this.#release(slot);
      throw error;
    }
    const loadMs = Date.now() - loadStarted;

    const { worker, hello } = loaded;
    if (spec.expectedWorkerVersion && hello.workerVersion !== spec.expectedWorkerVersion) {
      this.#release(slot);
      this.#scheduleIdle(slot);
      throw new ProviderFailure('version-changed', L.workerVersionChanged(), {
        expected: spec.expectedWorkerVersion,
        actual: hello.workerVersion,
      });
    }

    this.#catalog.setRuntimeState(slot.bundleId, 'busy');
    let killedForCancel = false;
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;
    const onAbort = () => {
      worker.request('job.cancel', { jobId: spec.jobId }, { timeoutMs: this.#cancelGraceMs }).catch(() => {});
      cancelTimer = setTimeout(() => {
        killedForCancel = true;
        this.#log.warn('Cancellation timed out; killing Model Worker', { bundleId: slot.bundleId, jobId: spec.jobId });
        this.#retire(slot, worker, 'kill');
      }, this.#cancelGraceMs);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    // 旧的 Worker 不认 `checkpoint`（参数多一个字段即 `INVALID_PARAMS`）：没声明的不发。
    const params =
      spec.checkpoint && hello.checkpoints?.includes(spec.params.capability)
        ? { ...spec.params, checkpoint: spec.checkpoint }
        : spec.params;
    try {
      const result = await worker.request<R>('job.run', params);
      if (result.outcome === 'cancelled') return { outcome: 'cancelled', workerVersion: hello.workerVersion };
      const output = outputOf(result);
      if (!output) throw new ProviderFailure('protocol', L.noOutput());
      return { outcome: 'completed', result, output, workerVersion: hello.workerVersion, loadMs };
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      if (killedForCancel || (signal.aborted && error instanceof WorkerExitedError)) {
        return { outcome: 'cancelled', workerVersion: hello.workerVersion };
      }
      if (error instanceof WorkerExitedError) {
        this.#recordCrash(slot);
        throw new ProviderFailure('crashed', L.workerExitedDuringJob(), {
          exitCode: error.exit?.code ?? null,
          signal: error.exit?.signal ?? null,
          stderrTail: worker.stderrTail(),
          workerVersion: hello.workerVersion,
        });
      }
      if (error instanceof WorkerRequestError) {
        const details = { workerCode: error.code, workerMessage: error.body.message, workerVersion: hello.workerVersion };
        // 结果没过 Worker 的自检：与 Runtime 校验不过同类，不重试、不计崩溃；问题清单在 `workerDetails.problems`。
        if (error.code === OUTPUT_INVALID) {
          throw new ProviderFailure('protocol', L.jobRunReturned({ code: error.code }), {
            ...details,
            ...(error.body.details !== undefined ? { workerDetails: error.body.details } : {}),
          });
        }
        if ((CRASH_CODES as readonly string[]).includes(error.code)) {
          this.#recordCrash(slot);
          throw new ProviderFailure('crashed', L.inferenceFailed({ code: error.code }), { ...details, stderrTail: worker.stderrTail() });
        }
        if (error.code === 'INPUT_UNREADABLE') {
          const label = typeof spec.inputLabel === 'function' ? spec.inputLabel(error.body.details) : spec.inputLabel;
          throw new ProviderFailure('input-unreadable', label, { ...details, ...spec.inputDetails });
        }
        if (error.code === OUTPUT_WRITE_FAILED) {
          const file = (error.body.details as { file?: unknown } | undefined)?.file;
          throw new ProviderFailure('output-unwritable', L.stagingUnwritable(), {
            ...details,
            ...(typeof file === 'string' ? { file } : {}),
          });
        }
        const workerDetails = error.body.details !== undefined ? { workerDetails: error.body.details } : {};
        // 文本放不进模型的上限：参数的问题，与在线 Provider 拒绝参数一样报，直说怎么改。
        if (error.code === INPUT_TOO_LONG && spec.tooLong) {
          throw new ProviderFailure('rejected', spec.tooLong, { code: INPUT_TOO_LONG, ...details, ...workerDetails });
        }
        // 加载过的模型包却不支持这次任务（例如合成还没接上推理）：与加载失败同类，不重试，也不停用模型包。
        if (error.code === 'MODEL_UNSUPPORTED') {
          throw new ProviderFailure('load-failed', L.workerUnsupported({ message: error.body.message }), {
            reason: 'unsupported',
            ...details,
            ...workerDetails,
          });
        }
        throw new ProviderFailure('protocol', L.jobRunReturned({ code: error.code }), { ...details, ...workerDetails });
      }
      throw error;
    } finally {
      signal.removeEventListener('abort', onAbort);
      if (cancelTimer) clearTimeout(cancelTimer);
      this.#release(slot);
      if (slot.loaded?.worker === worker && worker.alive) {
        this.#catalog.setRuntimeState(slot.bundleId, 'ready');
        this.#scheduleIdle(slot);
      }
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    await Promise.all(
      [...this.#slots.values()].map(async (slot) => {
        this.#clearIdle(slot);
        const loaded = slot.loaded ?? (await slot.acquiring?.catch(() => null)) ?? null;
        if (loaded) await this.#retire(slot, loaded.worker, 'close');
        await slot.retiring;
      }),
    );
  }

  // ---- 进程 ----

  #slot(bundleId: string): Slot {
    let slot = this.#slots.get(bundleId);
    if (!slot) {
      slot = { bundleId, loaded: null, acquiring: null, retiring: null, job: null, idleTimer: null, crashes: [], waiters: [], vision: false };
      this.#slots.set(bundleId, slot);
    }
    return slot;
  }

  #acquire(slot: Slot, loading: () => void): Promise<Loaded> {
    if (slot.loaded?.worker.alive) return Promise.resolve(slot.loaded);
    loading();
    slot.acquiring ??= this.#spawnAndLoad(slot).finally(() => {
      slot.acquiring = null;
    });
    return slot.acquiring;
  }

  async #spawnAndLoad(slot: Slot): Promise<Loaded> {
    // 在任何 await 之前、任务还拿着租约时持有 holder 的一份：任务在加载时被取消、先归还了租约，正在启动的进程照样计入。
    const share = this.#options.resources?.retain(modelWorkerHolder(slot.bundleId), () => void this.unload(slot.bundleId)) ?? null;
    let started = false;
    try {
      const loaded = await this.#startAndLoad(slot, (worker) => {
        started = true;
        // 进程真的退出（`close`）之后才归还。
        void worker.exited.then(() => share?.());
      });
      return loaded;
    } finally {
      if (!started) share?.();
    }
  }

  async #startAndLoad(slot: Slot, onStarted: (worker: JsonLineWorker) => void): Promise<Loaded> {
    await slot.retiring;
    const resolved = this.#options.command();
    if (!resolved) {
      throw new ProviderFailure('load-failed', L.workerNotFound(), { reason: 'worker-missing' });
    }
    this.#catalog.setRuntimeState(slot.bundleId, 'loading');
    let worker: JsonLineWorker;
    try {
      worker = await JsonLineWorker.start({
        command: resolved.command,
        args: [...(resolved.args ?? []), '--parent-pid', String(process.pid)],
        env: await this.#options.env(),
      });
    } catch (error) {
      this.#catalog.setRuntimeState(slot.bundleId, null);
      throw new ProviderFailure('load-failed', error instanceof WorkerSpawnError ? error.message : L.workerCannotStart(), {
        reason: 'worker-missing',
      });
    }
    onStarted(worker);
    const log = this.#log;
    worker.onEvent((event) => this.#onEvent(slot, event));
    worker.onExit((exit) => this.#onExit(slot, worker, exit));

    const fail = async (failure: ProviderFailure): Promise<never> => {
      await worker.kill().catch(() => {});
      if (!this.#catalog.blocked(slot.bundleId)) this.#catalog.setRuntimeState(slot.bundleId, null);
      throw failure;
    };

    let hello: WorkerHello;
    // 握手用时记进加载日志：平时几十毫秒，电脑忙时会拉长，超时前就能在日志里看出来。
    const helloStarted = Date.now();
    try {
      hello = await worker.request<WorkerHello>(
        'worker.hello',
        { contractVersion: WORKER_CONTRACT_VERSION },
        { timeoutMs: this.#helloTimeoutMs },
      );
    } catch (error) {
      if (error instanceof WorkerExitedError) {
        return fail(new ProviderFailure('crashed', L.workerExitedOnStart(), { stderrTail: worker.stderrTail() }));
      }
      if (error instanceof WorkerTimeoutError) {
        const details = { detail: 'hello-timeout', timeoutMs: error.timeoutMs, stderrTail: worker.stderrTail() };
        log.warn('Model Worker handshake timed out', { bundleId: slot.bundleId, pid: worker.pid, ...details });
        return fail(new ProviderFailure('crashed', L.handshakeFailed(), details));
      }
      const detail = error instanceof WorkerRequestError ? error.code : 'hello-failed';
      return fail(new ProviderFailure('load-failed', L.handshakeFailed(), { reason: 'unsupported', detail }));
    }
    const helloMs = Date.now() - helloStarted;
    if (hello.contractVersion !== WORKER_CONTRACT_VERSION) {
      return fail(
        new ProviderFailure('load-failed', L.contractMismatch(), {
          reason: 'unsupported',
          detail: 'CONTRACT_MISMATCH',
          workerContract: hello.contractVersion,
        }),
      );
    }

    // 后端与设备以握手为准（架构设计 §6.5）：Worker 没编进或用不了这个后端时不去加载（也不停用模型包，换了 Worker 就能用）；
    // candle 与 GGML 用 Worker 报告的首选设备（有 CUDA 时是 `cuda`；GGML 另可能是 `vulkan`），并记进模型目录给状态显示。
    // LiteRT-LM 也交首选设备（macOS 上是 `metal`），但不记进模型目录：GPU 起不来时 Worker 在加载里退回 CPU，实际设备看
    // `embed.run` 的结果；登记的 `cpu` 是向量身份里的数值类别（GPU 用 FP32 激活，与 CPU 同一空间，协议规范 §4.5）。
    const def = this.#catalog.definition(slot.bundleId);
    // 各后端的可用性记进模型目录：拿不到这台 Mac 的 GPU 时，同一后端的其他模型包也标成用不了，不再被自动选上（GitHub issue 148）。
    this.#catalog.setWorkerBackends(hello.backends ?? []);
    const backend = def ? hello.backends?.find((b) => b.id === def.backend) : undefined;
    if (def && backend) this.#catalog.setWorkerDevice(def.backend, backend.available ? (backend.devices[0] ?? null) : null);
    if (def && backend && !backend.available) {
      return fail(
        // `no-metal-device` 是进程拿不到这台 Mac 的 GPU（没有 GPU 的虚拟机、Runtime 继承了沙箱），换哪个本机模型都一样：
        // 直说是 GPU，不说后端，免得用户去换别的同样要 GPU 的本机模型（#148）。
        new ProviderFailure('load-failed', backend.reason === NO_METAL_DEVICE ? L.noMetalDevice() : L.backendUnavailable({ backend: def.backend }), {
          reason: 'unsupported',
          detail: 'backend-unavailable',
          backend: def.backend,
          ...(backend.reason ? { backendReason: backend.reason } : {}),
        }),
      );
    }
    const device = backend?.available ? backend.devices[0] : undefined;

    const vision = slot.vision;
    let visionLoaded = false;
    try {
      const bundle = await this.#catalog.bundleFor(slot.bundleId, {
        ...(device && (def?.backend === 'candle' || def?.backend === 'ggml' || def?.backend === 'litert-lm') ? { device } : {}),
        ...(vision ? { vision: true } : {}),
      });
      // 分离的模型包要 Worker 声明 `separate` 且列出 `separator` 的 family，文生图的要声明 `image` 且列出 `image` 的 family，
      // 放大的要声明 `upscale` 且列出 `upscale` 的 family，音乐的要声明 `music` 且列出 `music` 的 family，
      // 识别的要声明 `transcribe` 且列出 `asr` 的 family：不认识的 Worker 不去试
      // （`model.load` 的 `MODEL_UNSUPPORTED` 会停用模型包），也不停用模型包（换了 Worker 就能用）。
      if (bundle.components.embedding) {
        const family = bundle.components.embedding.family;
        const families = hello.embeddingCapabilities?.families ?? [];
        if (!hello.capabilities.includes('embed') || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', E.cannotEmbed(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              embeddingFamilies: families,
            }),
          );
        }
        if (vision && !(hello.embeddingCapabilities?.inputs ?? ['text']).includes('image')) {
          return fail(
            new ProviderFailure('load-failed', E.cannotEmbed(), { reason: 'unsupported', detail: 'image-input-missing', family }),
          );
        }
      } else if (bundle.components.separator) {
        const family = bundle.components.separator.family;
        const families = hello.separateFamilies ?? [];
        if (!hello.capabilities.includes('separate') || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', L.cannotSeparate(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              separateFamilies: families,
            }),
          );
        }
      } else if (bundle.components.image) {
        const family = bundle.components.image.family;
        const families = hello.imageFamilies ?? [];
        if (!hello.capabilities.includes('image') || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', L.cannotGenerateImage(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              imageFamilies: families,
            }),
          );
        }
      } else if (bundle.components.upscale) {
        const family = bundle.components.upscale.family;
        const families = hello.upscaleFamilies ?? [];
        if (!hello.capabilities.includes('upscale') || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', L.cannotUpscale(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              upscaleFamilies: families,
            }),
          );
        }
      } else if (bundle.components.music) {
        const family = bundle.components.music.family;
        const families = hello.musicFamilies ?? [];
        if (!hello.capabilities.includes('music') || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', L.cannotGenerateMusic(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              musicFamilies: families,
            }),
          );
        }
      } else if (!bundle.components.asr && bundle.components.segmentation) {
        // 「说话人区分」模型包单独加载（给已有转写区分说话人，§2.5.5）。
        if (!hello.capabilities.includes('diarize')) {
          return fail(
            new ProviderFailure('load-failed', L.cannotDiarize(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family: bundle.components.segmentation.family,
              capabilities: hello.capabilities,
            }),
          );
        }
      } else {
        const family = bundle.components.asr?.family ?? null;
        const families = hello.transcribeFamilies ?? [];
        if (!hello.capabilities.includes('transcribe') || family === null || !families.includes(family)) {
          return fail(
            new ProviderFailure('load-failed', L.cannotTranscribe(), {
              reason: 'unsupported',
              detail: 'capability-missing',
              family,
              capabilities: hello.capabilities,
              transcribeFamilies: families,
            }),
          );
        }
      }
      visionLoaded = bundle.vision !== undefined;
      const loadResult = await worker.request<ModelLoadResult>('model.load', { bundle });
      log.info('Model Worker loaded model bundle', {
        bundleId: slot.bundleId,
        pid: worker.pid,
        workerVersion: hello.workerVersion,
        helloMs,
        ...loadResult,
      });
    } catch (error) {
      if (error instanceof WorkerRequestError) {
        const mapped = LOAD_REASON[error.code];
        if (mapped) this.#catalog.block(slot.bundleId, mapped.state, mapped.reason, error.body.message);
        return fail(
          new ProviderFailure('load-failed', L.loadFailed({ reason: error.code }), {
            reason: mapped?.label ?? 'error',
            workerCode: error.code,
            ...(error.body.details !== undefined ? { workerDetails: error.body.details } : {}),
          }),
        );
      }
      if (error instanceof WorkerExitedError) {
        this.#recordCrash(slot);
        return fail(new ProviderFailure('crashed', L.workerExitedOnLoad(), { stderrTail: worker.stderrTail() }));
      }
      return fail(new ProviderFailure('load-failed', L.loadFailed({ reason: errorText(error) }), { reason: 'not-installed' }));
    }

    this.#catalog.setRuntimeState(slot.bundleId, 'ready');
    const loaded = { worker, hello, vision: visionLoaded, visionRequested: vision };
    slot.loaded = loaded;
    return loaded;
  }

  #onEvent(slot: Slot, event: WorkerEvent): void {
    const typed = event as WorkerEventParams;
    if (typed.event === 'model.phase') return;
    const job = slot.job;
    const params = typed.params as { jobId?: unknown };
    if (!job || params.jobId !== job.jobId) return;
    job.route(typed);
  }

  #onExit(slot: Slot, worker: JsonLineWorker, exit: WorkerExit): void {
    if (slot.loaded?.worker !== worker) return;
    slot.loaded = null;
    this.#clearIdle(slot);
    if (!this.#catalog.blocked(slot.bundleId)) this.#catalog.setRuntimeState(slot.bundleId, null);
    if (!exit.expected && !slot.job) this.#log.warn('Idle Model Worker exited', { bundleId: slot.bundleId, ...exit });
  }

  /** 让一个进程退出：先从槽位上摘下来，新任务等它真的退出后再起新进程（架构设计 §6.5「加载新的模型包之前」）。 */
  #retire(slot: Slot, worker: JsonLineWorker, how: 'kill' | 'unload' | 'close'): Promise<unknown> {
    if (slot.loaded?.worker === worker) slot.loaded = null;
    this.#clearIdle(slot);
    const done = (async () => {
      if (how === 'kill') return worker.kill();
      if (how === 'unload') {
        this.#catalog.setRuntimeState(slot.bundleId, 'unloading');
        await worker.request('model.unload', {}, { timeoutMs: this.#closeGraceMs }).catch(() => {});
      }
      return worker.close(this.#closeGraceMs);
    })().finally(() => {
      if (slot.retiring === done) slot.retiring = null;
      if (!slot.loaded && !slot.acquiring && !this.#catalog.blocked(slot.bundleId)) this.#catalog.setRuntimeState(slot.bundleId, null);
    });
    slot.retiring = done;
    return done;
  }

  #scheduleIdle(slot: Slot): void {
    this.#clearIdle(slot);
    if (this.#closed || slot.job || !slot.loaded) return;
    const worker = slot.loaded.worker;
    slot.idleTimer = setTimeout(() => {
      slot.idleTimer = null;
      if (slot.job || slot.loaded?.worker !== worker) return;
      this.#log.info('Model Worker idle; unloading model bundle', { bundleId: slot.bundleId, pid: worker.pid });
      slot.vision = false;
      void this.#retire(slot, worker, 'unload');
    }, this.#idleMs);
    slot.idleTimer.unref?.();
  }

  #clearIdle(slot: Slot): void {
    if (slot.idleTimer) clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }

  #recordCrash(slot: Slot): void {
    const now = Date.now();
    slot.crashes = slot.crashes.filter((t) => now - t < this.#crashWindowMs);
    slot.crashes.push(now);
    this.#log.warn('Model Worker crashed', { bundleId: slot.bundleId, recent: slot.crashes.length });
    if (slot.crashes.length >= this.#crashLimit) {
      this.#log.error('Model Worker crashed repeatedly; disabling model bundle', { bundleId: slot.bundleId });
      this.#catalog.block(
        slot.bundleId,
        'error',
        'resource',
        L.crashedRepeatedly({ minutes: Math.round(this.#crashWindowMs / 60_000), count: slot.crashes.length }),
      );
      const loaded = slot.loaded;
      if (loaded) void this.#retire(slot, loaded.worker, 'kill');
    }
  }
}

const TRANSCRIBE_PHASES = new Set<string>(['decoding', 'vad', 'transcribing', 'aligning', 'diarizing', 'finalizing']);

function routeTranscribe(sink: TranscribeSink, event: WorkerEventParams): void {
  switch (event.event) {
    case 'job.phase':
      if (TRANSCRIBE_PHASES.has(event.params.phase)) sink.phase(event.params.phase as TranscribeJobPhase);
      return;
    case 'job.progress': {
      const { phase, done, total, unit } = event.params;
      if (TRANSCRIBE_PHASES.has(phase) && (unit === 'seconds' || unit === 'segments')) sink.progress({ phase: phase as TranscribeJobPhase, done, total, unit });
      return;
    }
    case 'job.segment':
      return sink.segment(event.params.segment);
    case 'job.warning':
      return sink.warning(event.params.warning);
    case 'job.language':
      return sink.language(event.params.tag, event.params.confidence);
  }
}

/** `overall` 把这次运行的步数换成整个任务的（以图为底重画逐张各跑一次，进度累计）。 */
function routeImage(sink: GenerationSink, event: WorkerEventParams, overall: (done: number, total: number) => [number, number]): void {
  if (event.event === 'job.phase' && event.params.phase === 'encoding-prompt') sink.generating();
  else if (
    event.event === 'job.progress' &&
    event.params.phase === 'denoising' &&
    event.params.unit === 'steps' &&
    event.params.total !== null
  ) {
    const [done, total] = overall(event.params.done, event.params.total);
    sink.progress(done, total, 'steps');
  }
}

/** 音乐：写乐谱与写音频都是「生成」，只有写音频报已经写出的秒数。 */
function routeMusic(sink: GenerationSink, event: WorkerEventParams): void {
  if (event.event === 'job.phase' && (event.params.phase === 'planning' || event.params.phase === 'generating')) sink.generating();
  else if (event.event === 'job.progress' && event.params.phase === 'generating' && event.params.unit === 'seconds') {
    sink.progress(Math.floor(event.params.done), null, 'seconds');
  }
}

/**
 * 输入图按冻结的摘要核对后写进 staging 的 `inputs/`（`1.png`、`2.jpg`……），返回这些文件的绝对路径。核对不过由
 * `readFrozenImage` 报 `input-unreadable`。
 */
async function stageImageInputs(staging: string, images: readonly FrozenImageInput[]): Promise<string[]> {
  if (!images.length) return [];
  const dir = path.join(staging, 'inputs');
  await fs.mkdir(dir, { recursive: true });
  const files: string[] = [];
  for (const [index, image] of images.entries()) {
    const bytes = await readFrozenImage(image);
    const file = path.join(dir, `${index + 1}.${IMAGE_INPUT_EXTENSION[image.mediaType]}`);
    await fs.writeFile(file, bytes).catch((error: unknown) => {
      throw new ProviderFailure('output-unwritable', L.stagingUnwritable(), { file, error: String(error) });
    });
    files.push(file);
  }
  return files;
}

const IMAGE_INPUT_EXTENSION: Record<FrozenImageInput['mediaType'], string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

function imageIndexOf(details: unknown): number {
  const index = (details as { index?: unknown } | undefined)?.index;
  return typeof index === 'number' ? index : 0;
}

const ABORTED = Symbol('aborted');

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T | typeof ABORTED> {
  if (signal.aborted) return Promise.resolve(ABORTED);
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(ABORTED);
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function isDiarizePhase(phase: string): phase is 'decoding' | 'diarizing' | 'finalizing' {
  return phase === 'decoding' || phase === 'diarizing' || phase === 'finalizing';
}

/** `embed.run` 的向量：little-endian `float32` 的标准 base64。 */
function decodeF32(base64: string): Float32Array {
  const bytes = Buffer.from(base64, 'base64');
  const out = new Float32Array(bytes.length >> 2);
  for (let i = 0; i < out.length; i++) out[i] = bytes.readFloatLE(i * 4);
  return out;
}
