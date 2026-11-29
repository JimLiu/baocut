// i18n-ignore-file: 给模型的错误与下一步（英文），日志
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { RpcError, type BrowserHostEvent, type BrowserHostOp, type BrowserRpcMethods, type SequencedEvent } from '@baocut/protocol';
import { methodParamSchemas } from '@baocut/protocol/schemas';
import { resolveElectronBinary } from '@baocut/code-runtime';
import { JsonLineWorker, type WorkerEvent, type WorkerExit } from '@baocut/process-host';
import type { Logger, TopicSubscription } from '@baocut/harness';
import { ToolError } from '../agent-tools/tool-catalog.ts';
import type { BrowserService, WindowlessHostSource } from './browser-service.ts';

/**
 * 无窗口浏览器宿主（docs/design/browser/browser-design.md §3、§13 第四阶段）：桌面应用没开时，Runtime 自己拉起一个不开任何窗口的
 * Electron（`<Electron> --browser-host`，入口 `apps/desktop/src/main/browser-host-entry.ts`），只做不带登录状态的临时标签读。
 *
 * - **什么时候起**：给地址读而没有桌面宿主时才起（`BrowserService` 调 `acquire`）；同一时刻只起一个（并发的调用等同一次启动），
 *   活着就复用。没有读在用它满 `idleMs`（默认 5 分钟，`BAOCUT_BROWSER_HOST_IDLE_MS`）就关掉；桌面宿主连上后新的读都去桌面，
 *   它自然空闲退出。Runtime 停下时关掉它。
 * - **崩了、起不来**：退避（2 秒起翻倍，至多 1 分钟）之后才再试；退避期间给地址读回 `BROWSER_NO_HOST`（可重试）。
 * - **凭据**：子进程经 `JsonLineWorker` 的认证 socket 连回来（本机回环、随机端口、一次性令牌，只经环境变量，认证后监听关闭）。
 *   这条连接不是网关连接：它只说 `browserHost.attach/respond/report` 与订阅这一个宿主的 `browser-host`，且只能是无窗口宿主
 *   （能力在这里强制成 `open`/`read`/`close` 加 `windowless`）。命令行参数里没有任何凭据。
 * - **数据目录**：每次启动一个新的一次性目录 `<cacheDir>/browser-host/run-<随机>`（Electron 的 userData、sessionData、日志、
 *   崩溃转储都在里面），退出后删掉；启动前清掉上次留下的。两个 Runtime（两个 `BAOCUT_HOME`）各用各的缓存目录，不会撞。
 * - **子进程自己退出**：连接断了（Runtime 退出、被杀）就退；macOS、Linux 上 stdin 关了也退。
 */

/** 子进程能用的请求种类：只读不带登录状态的临时标签。 */
const WINDOWLESS_OPS: BrowserHostOp[] = ['open', 'read', 'close'];
const DEFAULT_IDLE_MS = 5 * 60_000;
const DEFAULT_START_TIMEOUT_MS = 30_000;
const BACKOFF_BASE_MS = 2_000;
const BACKOFF_MAX_MS = 60_000;
/** 子进程的数据目录在这个环境变量里（参数里不放路径以外的东西，也不放凭据）。 */
export const BROWSER_HOST_DATA_ENV = 'BAOCUT_BROWSER_HOST_DATA';
/** 应用自己的来源（开发时的渲染服务器），JSON 数组：无窗口宿主也不许打开。 */
export const BROWSER_HOST_ORIGINS_ENV = 'BAOCUT_BROWSER_HOST_ORIGINS';
export const BROWSER_HOST_IDLE_ENV = 'BAOCUT_BROWSER_HOST_IDLE_MS';
/** 开发时的桌面应用目录（含 `package.json` 与构建好的 `out/main/index.js`）；不给时从 Runtime 的代码位置往上找。 */
export const BROWSER_HOST_APP_ENV = 'BAOCUT_BROWSER_HOST_APP';
export const BROWSER_HOST_SWITCH = '--browser-host';

const NEXT_INSTALL = 'Ask the user to open or install the BaoCut desktop app on this computer, then try again.';

/** 怎么拉起子进程。 */
export interface BrowserHostLaunch {
  command: string;
  args: string[];
}

/**
 * 找无窗口宿主的可执行文件与参数；找不到时 null（只装了命令行、没有 Electron）。
 *
 * - 打包后的应用：Runtime 跑在应用自己的可执行文件里（`ELECTRON_RUN_AS_NODE`），用同一个文件、只加开关，入口见到开关就只跑宿主。
 *   只用 Runtime 自己的这一个：`BAOCUT_ELECTRON` 指向的别的应用可能是不认这个开关的旧版本，会当成普通启动打开整个应用。
 * - 开发时的 Electron（带 `default_app.asar`）：要给桌面应用目录（`BAOCUT_BROWSER_HOST_APP`，或从这个文件往上找 `apps/desktop`），
 *   且要构建过（`out/main/index.js`）。找不到就当没有，不让 default_app 开出它自己的窗口。
 */
export function resolveBrowserHostLaunch(env: NodeJS.ProcessEnv = process.env, from: string = import.meta.url): BrowserHostLaunch | null {
  const binary = resolveElectronBinary(env, from);
  if (!binary) return null;
  if (!isBareElectron(binary)) {
    if (process.versions.electron && path.resolve(binary) === path.resolve(process.execPath)) return { command: binary, args: [BROWSER_HOST_SWITCH] };
    return null;
  }
  const app = desktopAppDir(env, from);
  return app ? { command: binary, args: [BROWSER_HOST_SWITCH, app] } : null;
}

/** 没打包的 Electron：旁边有 `default_app.asar`。 */
function isBareElectron(binary: string): boolean {
  const candidates =
    process.platform === 'darwin'
      ? [path.resolve(binary, '..', '..', 'Resources', 'default_app.asar')]
      : [path.join(path.dirname(binary), 'resources', 'default_app.asar')];
  return candidates.some((file) => fs.existsSync(file));
}

function desktopAppDir(env: NodeJS.ProcessEnv, from: string): string | null {
  const usable = (dir: string): boolean => {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: unknown; main?: unknown };
      return pkg.name === '@baocut/desktop' && typeof pkg.main === 'string' && fs.existsSync(path.join(dir, pkg.main));
    } catch {
      return false;
    }
  };
  if (env[BROWSER_HOST_APP_ENV]) {
    const dir = path.resolve(env[BROWSER_HOST_APP_ENV]);
    return usable(dir) ? dir : null;
  }
  let dir: string;
  try {
    dir = path.dirname(fileURLToPath(from));
  } catch {
    return null;
  }
  for (;;) {
    if (usable(dir)) return dir;
    const nested = path.join(dir, 'apps', 'desktop');
    if (usable(nested)) return nested;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** 拉起的一个子进程：`spawn` 兑现时它已登记并订阅好。 */
export interface BrowserHostProcess {
  readonly hostId: string;
  readonly pid: number | null;
  /** 退出时兑现；`expected` 是由 `stop` 引起的。 */
  readonly exited: Promise<{ expected: boolean }>;
  /** 让它退出（先关通道，超过宽限期再杀）。 */
  stop(): Promise<void>;
}

export interface SpawnContext {
  hostId: string;
  /** 这一次的一次性数据目录（已建好）。 */
  dataDir: string;
  timeoutMs: number;
}

export interface WindowlessBrowserHostOptions {
  browser: BrowserService;
  log: Logger;
  /** 各次启动的数据目录放在这里（`<cacheDir>/browser-host`）。 */
  dataRoot: string;
  /** 怎么拉起；返回 null 是没有 Electron。每次要用时再查（装上、构建好之后不用重启 Runtime）。 */
  launch?: () => BrowserHostLaunch | null;
  appOrigins?: readonly string[];
  env?: NodeJS.ProcessEnv;
  idleMs?: number;
  startTimeoutMs?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  /** 测试里换成假的子进程。 */
  spawn?: (launch: BrowserHostLaunch, context: SpawnContext) => Promise<BrowserHostProcess>;
}

interface Running {
  process: BrowserHostProcess;
  dataDir: string;
}

export class WindowlessBrowserHost implements WindowlessHostSource {
  readonly #browser: BrowserService;
  readonly #log: Logger;
  readonly #dataRoot: string;
  readonly #launch: () => BrowserHostLaunch | null;
  readonly #spawn: (launch: BrowserHostLaunch, context: SpawnContext) => Promise<BrowserHostProcess>;
  readonly #idleMs: number;
  readonly #startTimeoutMs: number;
  readonly #backoffBaseMs: number;
  readonly #backoffMaxMs: number;
  #running: Running | null = null;
  #starting: Promise<Running> | null = null;
  #users = 0;
  #idle: ReturnType<typeof setTimeout> | null = null;
  #failures = 0;
  #retryAt = 0;
  #closed = false;
  #starts = 0;

  constructor(options: WindowlessBrowserHostOptions) {
    const env = options.env ?? process.env;
    this.#browser = options.browser;
    this.#log = options.log;
    this.#dataRoot = options.dataRoot;
    this.#launch = options.launch ?? (() => resolveBrowserHostLaunch(env));
    const origins = options.appOrigins ?? [];
    this.#spawn = options.spawn ?? ((launch, context) => spawnBrowserHost(launch, context, { browser: this.#browser, log: this.#log, env, appOrigins: origins }));
    const fromEnv = Number(env[BROWSER_HOST_IDLE_ENV]);
    this.#idleMs = options.idleMs ?? (Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_IDLE_MS);
    this.#startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS;
    this.#backoffBaseMs = options.backoffBaseMs ?? BACKOFF_BASE_MS;
    this.#backoffMaxMs = options.backoffMaxMs ?? BACKOFF_MAX_MS;
  }

  /** 正在跑的子进程（测试与诊断用）。 */
  get pid(): number | null {
    return this.#running?.process.pid ?? null;
  }

  get running(): boolean {
    return this.#running !== null;
  }

  /** 一共启动过几次（测试用）。 */
  get starts(): number {
    return this.#starts;
  }

  unavailable(): { message: string; next: string } | null {
    if (this.#closed) return { message: 'BaoCut is shutting down', next: 'Try again after BaoCut restarts.' };
    if (this.#running || this.#starting) return null;
    if (!this.#launch()) {
      return {
        message: 'The built-in browser is not available: the BaoCut desktop app is not open, and this install has no Electron to read pages without it',
        next: NEXT_INSTALL,
      };
    }
    const wait = this.#retryAt - Date.now();
    if (wait > 0) {
      return {
        message: `The built-in browser could not start a moment ago; it tries again in ${Math.ceil(wait / 1000)} seconds`,
        next: `Try again in a few seconds. If it keeps failing, ${NEXT_INSTALL.charAt(0).toLowerCase()}${NEXT_INSTALL.slice(1)}`,
      };
    }
    return null;
  }

  async acquire(): Promise<{ hostId: string; release: () => void }> {
    const blocked = this.unavailable();
    if (blocked) throw new ToolError('BROWSER_NO_HOST', blocked.message, { retryable: true, next: blocked.next });
    this.#users++;
    this.#clearIdle();
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      this.#users--;
      this.#armIdle();
    };
    try {
      const running = this.#running ?? (await (this.#starting ??= this.#start()));
      return { hostId: running.process.hostId, release };
    } catch (error) {
      release();
      throw error;
    }
  }

  /** Runtime 停下：关掉子进程，删掉它的目录。之后 `acquire` 一律失败。 */
  async close(): Promise<void> {
    this.#closed = true;
    this.#clearIdle();
    const starting = this.#starting;
    if (starting) await starting.catch(() => undefined);
    await this.#stop();
  }

  async #start(): Promise<Running> {
    try {
      const launch = this.#launch();
      if (!launch) throw new Error('No Electron executable was found');
      this.#sweep();
      const dataDir = path.join(this.#dataRoot, `run-${crypto.randomBytes(6).toString('hex')}`);
      fs.mkdirSync(dataDir, { recursive: true });
      const hostId = `bhost_${crypto.randomBytes(8).toString('hex')}`;
      this.#starts++;
      let child: BrowserHostProcess;
      try {
        child = await this.#spawn(launch, { hostId, dataDir, timeoutMs: this.#startTimeoutMs });
      } catch (error) {
        removeDir(dataDir);
        throw error;
      }
      const running: Running = { process: child, dataDir };
      if (this.#closed) {
        await child.stop().catch(() => undefined);
        removeDir(dataDir);
        throw new Error('BaoCut is shutting down');
      }
      this.#running = running;
      this.#log.info('Windowless browser host started', { pid: child.pid, hostId });
      void child.exited.then(({ expected }) => this.#exited(running, expected));
      return running;
    } catch (error) {
      this.#failed();
      const message = error instanceof Error ? error.message : String(error);
      this.#log.warn('Windowless browser host failed to start', { error: message });
      throw new ToolError('BROWSER_NO_HOST', `The built-in browser could not start without the desktop app: ${message}`, {
        retryable: true,
        next: `Try again in a few seconds. If it keeps failing, ${NEXT_INSTALL.charAt(0).toLowerCase()}${NEXT_INSTALL.slice(1)}`,
      });
    } finally {
      this.#starting = null;
    }
  }

  #exited(running: Running, expected: boolean): void {
    if (this.#running === running) this.#running = null;
    removeDir(running.dataDir);
    if (expected) {
      this.#failures = 0;
      this.#log.info('Windowless browser host exited', { pid: running.process.pid });
    } else {
      this.#failed();
      this.#log.warn('Windowless browser host exited unexpectedly', { pid: running.process.pid });
    }
  }

  #failed(): void {
    this.#failures++;
    const delay = Math.min(this.#backoffBaseMs * 2 ** (this.#failures - 1), this.#backoffMaxMs);
    this.#retryAt = Date.now() + delay;
  }

  async #stop(): Promise<void> {
    const running = this.#running;
    if (!running) return;
    this.#running = null;
    await running.process.stop().catch(() => undefined);
    await running.process.exited.catch(() => undefined);
    removeDir(running.dataDir);
  }

  #armIdle(): void {
    if (this.#users > 0 || this.#idle || this.#closed) return;
    this.#idle = setTimeout(() => {
      this.#idle = null;
      if (this.#users > 0) return;
      this.#log.info('Windowless browser host idle; stopping it');
      void this.#stop();
    }, this.#idleMs);
    this.#idle.unref?.();
  }

  #clearIdle(): void {
    if (this.#idle) clearTimeout(this.#idle);
    this.#idle = null;
  }

  /** 清掉以前留下的数据目录（上次没来得及删的、崩掉的）。正在用的不动。 */
  #sweep(): void {
    let names: string[];
    try {
      names = fs.readdirSync(this.#dataRoot);
    } catch {
      return;
    }
    for (const name of names) {
      const dir = path.join(this.#dataRoot, name);
      if (name.startsWith('run-') && dir !== this.#running?.dataDir) removeDir(dir);
    }
  }
}

function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    // 下一次启动前的清扫再删。
  }
}

// ---- 真正的子进程与它的通道 ----

type AttachParams = BrowserRpcMethods['browserHost.attach']['params'];

interface SpawnDeps {
  browser: BrowserService;
  log: Logger;
  env: NodeJS.ProcessEnv;
  appOrigins: readonly string[];
}

/**
 * 拉起子进程，经认证 socket 把它接到 `BrowserService` 上，等它登记并订阅好。
 *
 * 通道（JSON 行，同 `JsonLineWorker`）：
 * - 子进程 → Runtime 事件 `call {callId, method, params}`（`method` 是 `attach`、`respond`、`report`），Runtime 以请求
 *   `reply {callId, result | error}` 回答；事件 `subscribe` / `unsubscribe` 订阅这个宿主的 `browser-host`。
 * - Runtime → 子进程请求 `topic {snapshot}` 与 `topic {event}`：主题的快照与之后的事件，按顺序。
 */
export async function spawnBrowserHost(launch: BrowserHostLaunch, context: SpawnContext, deps: SpawnDeps): Promise<BrowserHostProcess> {
  const env: NodeJS.ProcessEnv = { ...deps.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_ENABLE_LOGGING;
  env[BROWSER_HOST_DATA_ENV] = context.dataDir;
  env[BROWSER_HOST_ORIGINS_ENV] = JSON.stringify(deps.appOrigins);
  const worker = await JsonLineWorker.start({
    command: launch.command,
    args: launch.args,
    env,
    socket: { timeoutMs: context.timeoutMs },
    onStderrLine: (line) => deps.log.debug('browser host', { line: line.slice(0, 2000) }),
  });
  const bridge = new BrowserHostBridge(worker, deps.browser, context.hostId, deps.log);
  const ready = await Promise.race([
    bridge.subscribed.then(() => true),
    worker.exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), context.timeoutMs).unref?.()),
  ]);
  if (!ready) {
    const tail = worker.stderrTail().slice(-2000);
    await worker.kill();
    throw new Error(`The windowless browser did not connect${tail ? `: ${tail.trim().split('\n').at(-1)}` : ''}`);
  }
  return {
    hostId: context.hostId,
    pid: worker.pid,
    exited: worker.exited.then((exit: WorkerExit) => ({ expected: exit.expected })),
    stop: async () => {
      await worker.close(3_000);
    },
  };
}

/** 子进程那头的工作者里这里用得到的部分（测试里换成假的）。 */
export interface BridgeWorker {
  request<T>(method: string, params: unknown, options?: { timeoutMs?: number }): Promise<T>;
  onEvent(listener: (event: WorkerEvent) => void): () => void;
  onExit(listener: (exit: WorkerExit) => void): () => void;
}

/** 子进程的调用转给 `BrowserService`：只当无窗口宿主，只有这四样。 */
export class BrowserHostBridge {
  readonly #worker: BridgeWorker;
  readonly #browser: BrowserService;
  readonly #hostId: string;
  readonly #log: Logger;
  #subscription: TopicSubscription<unknown, BrowserHostEvent> | null = null;
  #attached = false;
  #gone = false;
  readonly subscribed: Promise<void>;
  #onSubscribed!: () => void;

  constructor(worker: BridgeWorker, browser: BrowserService, hostId: string, log: Logger) {
    this.#worker = worker;
    this.#browser = browser;
    this.#hostId = hostId;
    this.#log = log;
    this.subscribed = new Promise((resolve) => (this.#onSubscribed = resolve));
    worker.onEvent((event) => this.#onEvent(event));
    worker.onExit(() => this.#gone_());
  }

  #onEvent(event: WorkerEvent): void {
    if (this.#gone) return;
    if (event.event === 'call') this.#call(event.params);
    else if (event.event === 'subscribe') this.#subscribe();
    else if (event.event === 'unsubscribe') this.#unsubscribe();
  }

  #call(raw: unknown): void {
    const { callId, method, params } = (raw && typeof raw === 'object' ? raw : {}) as { callId?: unknown; method?: unknown; params?: unknown };
    if (typeof callId !== 'number') return;
    let result: unknown;
    try {
      result = this.#handle(method, params);
    } catch (error) {
      const code = error instanceof RpcError ? error.code : 'internal';
      const message = error instanceof Error ? error.message : String(error);
      this.#send('reply', { callId, error: { code, message } });
      return;
    }
    this.#send('reply', { callId, result });
  }

  #handle(method: unknown, params: unknown): unknown {
    switch (method) {
      case 'attach': {
        const parsed = methodParamSchemas['browserHost.attach'].safeParse(params);
        if (!parsed.success) throw new RpcError('invalid-request', parsed.error.message);
        const p = parsed.data as AttachParams;
        // 能力在这里定：只读不带登录状态的临时标签，不管子进程报了什么。也不收它报来的标签。
        const ops = WINDOWLESS_OPS.filter((op) => p.capabilities.ops.includes(op));
        const result = this.#browser.attach(this.#hostId, { capabilities: { ops, windowless: true }, tabs: [] });
        this.#attached = true;
        return result;
      }
      case 'respond': {
        if (!this.#attached) throw new RpcError('forbidden', 'Attach first');
        const parsed = methodParamSchemas['browserHost.respond'].safeParse(params);
        if (!parsed.success) throw new RpcError('invalid-request', parsed.error.message);
        return this.#browser.respond(this.#hostId, parsed.data as BrowserRpcMethods['browserHost.respond']['params']);
      }
      case 'report': {
        if (!this.#attached) throw new RpcError('forbidden', 'Attach first');
        const parsed = methodParamSchemas['browserHost.report'].safeParse(params);
        if (!parsed.success) throw new RpcError('invalid-request', parsed.error.message);
        return this.#browser.report(this.#hostId, (parsed.data as BrowserRpcMethods['browserHost.report']['params']).events);
      }
      default:
        throw new RpcError('not-found', `Unknown browser host call ${String(method).slice(0, 40)}`);
    }
  }

  #subscribe(): void {
    if (this.#subscription || !this.#attached) return;
    let subscription: TopicSubscription<unknown, BrowserHostEvent>;
    try {
      subscription = this.#browser.subscribeHost(this.#hostId, undefined, (event: SequencedEvent<BrowserHostEvent>) =>
        this.#send('topic', { event: event.event }),
      ) as TopicSubscription<unknown, BrowserHostEvent>;
    } catch (error) {
      this.#log.warn('Windowless browser host could not subscribe', { error: error instanceof Error ? error.message : String(error) });
      return;
    }
    this.#subscription = subscription;
    const initial = subscription.result;
    if (initial.mode === 'snapshot') this.#send('topic', { snapshot: initial.snapshot });
    this.#onSubscribed();
  }

  #unsubscribe(): void {
    this.#subscription?.unsubscribe();
    this.#subscription = null;
  }

  #gone_(): void {
    if (this.#gone) return;
    this.#gone = true;
    this.#unsubscribe();
    this.#browser.hostGone(this.#hostId);
  }

  #send(method: 'reply' | 'topic', params: unknown): void {
    this.#worker.request(method, params).catch(() => {
      // 子进程走了：退出由 onExit 收拾。
    });
  }
}
