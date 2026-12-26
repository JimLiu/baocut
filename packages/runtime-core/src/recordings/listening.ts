import type { Logger } from '@baocut/harness';
import { localTranscribeResources, type LocalTranscribeProvider, type ResourceLease, type ResourceScheduler } from '@baocut/jobs';
import { ProviderFailure, transcribeLanguages, type ModelCatalog } from '@baocut/models';
import { LISTEN_SAMPLE_RATE, newId, type ListenHeard, type ListenModel, type ListenState } from '@baocut/protocol';

/**
 * 听人念稿（录制提词器设计 §5）：桌面端把麦克风的声音一小段一小段送来，这里在内存里留最近 4 秒，隔一会儿交给本机的识别模型听一次，
 * 听到的文字随那一次「送声音」带回去。对到稿子的哪里由提词窗自己算，稿子不到这里来。
 *
 * - 同一时刻只有一个会话，属于一个连接；连接断开、录制收尾、5 秒没有动静都会结束它，占着的模型随之让出来。
 * - 模型经资源调度拿租约（与转录同一个队列、同一个常驻进程）：别的任务正用着时是 `busy`，空出来自动接上。
 * - 不排队：上一次还没听完时，新来的声音只存着；跟不上（连着几次都太慢）就是 `slow`，出错就是 `failed`，两种都马上让出模型，
 *   这个会话不再试，要重来得先停下再开始。
 * - 声音与文字不写盘、不进日志。
 */

export interface RecordingListenerOptions {
  /** 用哪个识别模型包（`listenBundle`）。 */
  bundleId: string;
  catalog: Pick<ModelCatalog, 'status' | 'definition' | 'workerFootprint'>;
  provider: Pick<LocalTranscribeProvider, 'hear'>;
  resources: Pick<ResourceScheduler, 'acquire'>;
  /** 装好它还要下载多少（安装计划的 `confirmBytes`）；算不出时抛错。 */
  downloadBytes: (bundleId: string) => Promise<number>;
  log: Logger;
  /** 测试用：墙上时钟（毫秒），量一次识别用了多久。 */
  now?: () => number;
  /** 测试用：多久没有动静就结束。 */
  idleMs?: number;
}

const PER_MS = LISTEN_SAMPLE_RATE / 1000;
/** 每次听最近这么长。 */
const WINDOW_MS = 4000;
/** 至少隔这么久听一次；上一次用得久时按它的两倍，给别的工作留出一半时间。 */
const BEAT_MS = 800;
const BEAT_FACTOR = 2;
/** 一次听了这么久就算慢，连着这么多次就不再试：再晚，窗口里的位置已经跟不上人。 */
const SLOW_MS = 1200;
const SLOW_TIMES = 3;
/** 两段声音之间差了这么多就不算连着的：之前的不要了。 */
const GAP_MS = 50;
const IDLE_MS = 5000;
/** 加载模型时听的一小段静音。 */
const WARM_UP = new Int16Array(LISTEN_SAMPLE_RATE / 10);

interface Session {
  connectionId: string;
  language: string | undefined;
  state: ListenState;
  abort: AbortController;
  lease: ResourceLease | null;
  /** 正在 Worker 里的那一次（加载时的静音也算）；租约等它完了才还。 */
  running: Promise<unknown> | null;
  /** 最近的声音，和它末尾的时刻（送来的 `at`）。 */
  pcm: Int16Array;
  end: number | null;
  /** 听过的到哪一刻；上一次听是哪一刻、用了多久。 */
  heardTo: number;
  beatAt: number;
  took: number;
  slow: number;
  idle: NodeJS.Timeout | null;
}

export class RecordingListener {
  readonly #o: RecordingListenerOptions;
  readonly #now: () => number;
  #session: Session | null = null;
  #closed = false;

  constructor(options: RecordingListenerOptions) {
    this.#o = options;
    this.#now = options.now ?? (() => performance.now());
  }

  /** 识别模型装了没有、能听哪些语言；没装时还要下载多少。 */
  async model(): Promise<ListenModel> {
    const { bundleId, catalog } = this.#o;
    const family = catalog.definition(bundleId)?.components.asr?.family;
    const status = await catalog.status(bundleId);
    const model = (state: ListenModel['state'], extra: Partial<ListenModel> = {}): ListenModel => ({
      bundleId,
      state,
      languages: [...((family && transcribeLanguages(family)) ?? [])],
      bytes: null,
      progress: null,
      ...extra,
    });
    if (!status || (status.state === 'error' && status.reason === 'unsupported')) return model('unsupported');
    if (status.state === 'error') return model('failed');
    if (status.state === 'downloading') {
      const { receivedBytes = 0, totalBytes = null } = status.install ?? {};
      return model('downloading', { bytes: totalBytes, progress: totalBytes ? Math.min(1, receivedBytes / totalBytes) : null });
    }
    if (status.state === 'not-installed') {
      return model('missing', { bytes: await this.#o.downloadBytes(bundleId).catch(() => null) });
    }
    return model('ready');
  }

  /** 开始听，或者说一声还在听（同一个连接重复调用不会重来，只换语言）。返回此刻的状态。 */
  start(connectionId: string, language?: string): ListenState {
    if (this.#closed) return 'idle';
    let session = this.#session;
    if (session?.connectionId === connectionId) {
      session.language = language;
    } else {
      this.stop();
      session = {
        connectionId,
        language,
        state: 'loading',
        abort: new AbortController(),
        lease: null,
        running: null,
        pcm: new Int16Array(0),
        end: null,
        heardTo: 0,
        beatAt: 0,
        took: 0,
        slow: 0,
        idle: null,
      };
      this.#session = session;
      void this.#open(session);
    }
    this.#touch(session);
    return session.state;
  }

  /**
   * 送来一小段声音，`at` 是它末尾的时刻（毫秒，送的一方按已经收到的样本数算）。该听一次时等听完，把文字带回去；别的时候马上返回。
   * 没有新的人声时没有文字。
   */
  async push(connectionId: string, pcm: Int16Array, at: number): Promise<{ state: ListenState; heard: ListenHeard | null }> {
    const session = this.#session;
    if (!session || session.connectionId !== connectionId) return { state: 'idle', heard: null };
    this.#touch(session);
    if (session.state === 'slow' || session.state === 'failed') return { state: session.state, heard: null };
    append(session, pcm, at);
    if (session.state !== 'ready' || session.running || at - session.beatAt < Math.max(BEAT_MS, session.took * BEAT_FACTOR)) {
      return { state: session.state, heard: null };
    }
    const heard = await this.#hear(session, at);
    return { state: session.state, heard };
  }

  /** 不听了：让出模型。不给连接时谁的都停（录制收尾之前）。 */
  stop(connectionId?: string): void {
    const session = this.#session;
    if (!session || (connectionId !== undefined && session.connectionId !== connectionId)) return;
    this.#session = null;
    this.#end(session, 'idle');
  }

  async close(): Promise<void> {
    this.#closed = true;
    const running = this.#session?.running;
    this.stop();
    await running?.catch(() => {});
  }

  /** 拿租约、加载模型：排着队时是 `busy`，拿到了是 `loading`，听过一小段静音（模型在内存里了）才是 `ready`。 */
  async #open(session: Session): Promise<void> {
    const { bundleId, catalog, provider, resources } = this.#o;
    const { signal } = session.abort;
    try {
      const footprint = await catalog.workerFootprint(bundleId);
      signal.throwIfAborted();
      session.lease = await resources.acquire(
        { owner: newId('listen'), label: 'listen', priority: 'interactive', queue: { key: bundleId, concurrency: 1 }, ...localTranscribeResources(bundleId, footprint) },
        { signal, onWait: (wait) => { if (!signal.aborted) session.state = wait ? 'busy' : 'loading'; } },
      );
      signal.throwIfAborted();
      session.state = 'loading';
      await this.#run(session, provider.hear(bundleId, { pcm: WARM_UP }, signal));
      if (!signal.aborted) session.state = 'ready';
    } catch (error) {
      if (signal.aborted) this.#release(session);
      else this.#fail(session, error);
    }
  }

  async #hear(session: Session, at: number): Promise<ListenHeard | null> {
    const { signal } = session.abort;
    const freshFromMs = Math.max(0, Math.round(session.heardTo - (at - session.pcm.length / PER_MS)));
    const started = this.#now();
    session.beatAt = at;
    session.heardTo = at;
    try {
      const result = await this.#run(
        session,
        this.#o.provider.hear(this.#o.bundleId, { pcm: session.pcm, freshFromMs, ...(session.language !== undefined ? { language: session.language } : {}) }, signal),
      );
      if (signal.aborted) return null;
      session.took = this.#now() - started;
      if (!result.speech) return null;
      session.slow = session.took > SLOW_MS ? session.slow + 1 : 0;
      if (session.slow >= SLOW_TIMES) {
        this.#o.log.info('Listening for the teleprompter is too slow on this computer', { bundleId: this.#o.bundleId, tookMs: Math.round(session.took) });
        this.#end(session, 'slow');
      }
      return { text: result.text, at };
    } catch (error) {
      if (signal.aborted) return null;
      // 不经调度的一次性工作（模型自检）占着 Worker：这一拍算了，下一拍再听。
      if (error instanceof ProviderFailure && error.details.reason === 'worker-busy') return null;
      this.#fail(session, error);
      return null;
    }
  }

  async #run<T>(session: Session, work: Promise<T>): Promise<T> {
    session.running = work;
    try {
      return await work;
    } finally {
      session.running = null;
    }
  }

  /** 只记错误的种类：Worker 的原话可能带着路径，声音与文字从来不在里面。 */
  #fail(session: Session, error: unknown): void {
    const failure = error instanceof ProviderFailure ? { kind: error.kind, reason: error.details.reason, workerCode: error.details.workerCode } : { kind: error instanceof Error ? error.name : 'unknown' };
    this.#o.log.warn('Listening for the teleprompter failed', { bundleId: this.#o.bundleId, ...failure });
    this.#end(session, 'failed');
  }

  #end(session: Session, state: ListenState): void {
    session.state = state;
    session.pcm = new Int16Array(0);
    session.end = null;
    if (state === 'idle') {
      if (session.idle) clearTimeout(session.idle);
      session.abort.abort(new Error('listening stopped'));
    }
    const { running } = session;
    if (running) running.then(() => this.#release(session), () => this.#release(session));
    else this.#release(session);
  }

  #release(session: Session): void {
    session.lease?.release();
    session.lease = null;
  }

  #touch(session: Session): void {
    if (session.idle) clearTimeout(session.idle);
    session.idle = setTimeout(() => {
      if (this.#session === session) this.stop();
    }, this.#o.idleMs ?? IDLE_MS);
    session.idle.unref();
  }
}

/** 接在后面，只留最近的 [`WINDOW_MS`]；和前面不连着时从这一段重新开始。 */
function append(session: Session, pcm: Int16Array, at: number): void {
  const from = at - pcm.length / PER_MS;
  if (session.end === null || Math.abs(from - session.end) > GAP_MS) {
    session.pcm = new Int16Array(0);
    session.heardTo = from;
    session.beatAt = from;
  }
  const keep = Math.max(0, Math.min(session.pcm.length, WINDOW_MS * PER_MS - pcm.length));
  const next = new Int16Array(keep + pcm.length);
  next.set(session.pcm.subarray(session.pcm.length - keep));
  next.set(pcm, keep);
  session.pcm = next;
  session.end = at;
}

/** `recordings.listenPush` 的 `pcm`：base64 的 16 位小端样本。 */
export function decodePcm(base64: string): Int16Array {
  const bytes = Buffer.from(base64, 'base64');
  const pcm = new Int16Array(bytes.length >> 1);
  for (let i = 0; i < pcm.length; i++) pcm[i] = bytes.readInt16LE(i * 2);
  return pcm;
}
