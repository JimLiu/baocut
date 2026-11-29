import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { app, nativeImage } from 'electron';
import type { ConnectionState, TopicHandlers } from '@baocut/client';
import type { BrowserHostEvent, BrowserHostSnapshot } from '@baocut/protocol';
import { BrowserAutomation } from './browser-host/automation.ts';
import { anonymousOnly, WINDOWLESS_HOST_OPS } from './browser-host/anonymous-only.ts';
import { BrowserHostChannel, type HostConnection } from './browser-host/host-channel.ts';
import { ParkingLot } from './browser-host/parking.ts';
import { WebTabs } from './web-tabs.ts';

/**
 * 主进程的第三种身份：无窗口浏览器宿主（docs/design/browser/browser-design.md §3）。桌面应用没开时，Runtime 以
 * `<Electron> --browser-host`（开发时再加桌面应用目录）拉起它（`packages/runtime-core/src/browser/windowless-host.ts`），
 * 只做不带登录状态的临时标签读。
 *
 * - **不开窗口、不抢焦点**：macOS 上 ready 之前就藏起 Dock 图标、设成 accessory；网页视图不挂进任何窗口（`new ParkingLot(null)`），
 *   从不调 `focus`、`show`。不取单实例锁，不起 Runtime、托盘、更新、IPC。
 * - **数据目录**：Electron 的 userData、sessionData、日志、崩溃转储都在 Runtime 给的一次性目录里（`BAOCUT_BROWSER_HOST_DATA`），
 *   从不碰应用自己的数据目录；退出时删掉（删不干净的由下次启动清扫）。
 * - **通道**：连 Runtime 的认证 socket（`BAOCUT_WORKER_PORT` 与一次性的 `BAOCUT_WORKER_TOKEN`，读到就从环境变量里删掉，
 *   渲染进程拿不到）。上面跑的是同一个 `BrowserHostChannel`，只是 attach、respond、report 与订阅经这条 socket 转给 Runtime。
 * - **只读匿名临时标签**：能力报 `open`、`read`、`close` 加 `windowless`；`anonymousOnly` 再拒一次别的请求。弹窗、新窗口、
 *   下载、权限请求在临时标签上本来就一律拒绝（`WebTabs`）。
 * - **自己退出**：socket 断了（Runtime 退出或被杀）就退；macOS、Linux 上 stdin 关了也退（Windows 的 Chromium 可能在 ready 之前
 *   关掉继承的 stdin，那边只看 socket）。
 */

export const BROWSER_HOST_SWITCH = '--browser-host';

export function isBrowserHost(argv: readonly string[]): boolean {
  return argv.includes(BROWSER_HOST_SWITCH);
}

const EXIT_GRACE_MS = 2_000;

function log(message: string): void {
  try {
    process.stderr.write(`[browser-host] ${message}\n`);
  } catch {
    // stderr 关了。
  }
}

export function runBrowserHost(): void {
  const port = Number(process.env.BAOCUT_WORKER_PORT);
  const token = process.env.BAOCUT_WORKER_TOKEN ?? '';
  const dataDir = process.env.BAOCUT_BROWSER_HOST_DATA ?? '';
  let appOrigins: string[] = [];
  try {
    const parsed: unknown = JSON.parse(process.env.BAOCUT_BROWSER_HOST_ORIGINS ?? '[]');
    if (Array.isArray(parsed)) appOrigins = parsed.filter((o): o is string => typeof o === 'string');
  } catch {
    // 没给或不是 JSON：没有要另外拦的来源。
  }
  for (const name of ['BAOCUT_WORKER_PORT', 'BAOCUT_WORKER_TOKEN', 'BAOCUT_BROWSER_HOST_DATA', 'BAOCUT_BROWSER_HOST_ORIGINS']) delete process.env[name];
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !/^[a-f0-9]{64}$/.test(token) || !path.isAbsolute(dataDir)) {
    log('Missing the authenticated Runtime socket or the data directory');
    process.exit(2);
  }

  if (process.platform === 'darwin') {
    // 在 ready 之前：不出现在 Dock 里，不成为前台应用。
    app.dock?.hide();
    try {
      app.setActivationPolicy('accessory');
    } catch {
      // 旧版本在 ready 之前不让设：Dock 已经藏了。
    }
  }
  fs.mkdirSync(dataDir, { recursive: true });
  for (const name of ['userData', 'sessionData', 'logs', 'crashDumps'] as const) app.setPath(name, path.join(dataDir, name));
  // 从不开窗口；万一有，也不因为「窗口都关了」退出（退出只看 Runtime 的连接）。
  app.on('window-all-closed', () => {});

  let dispose: (() => void) | null = null;
  let quitting = false;
  const quit = (reason: string): void => {
    if (quitting) return;
    quitting = true;
    log(`exiting: ${reason}`);
    setTimeout(() => process.exit(0), EXIT_GRACE_MS).unref();
    try {
      dispose?.();
    } catch {
      // 收拾失败也照样退。
    }
    try {
      fs.rmSync(dataDir, { recursive: true, force: true });
    } catch {
      // 下次启动前的清扫再删。
    }
    app.exit(0);
  };

  // Runtime 被杀后 stdout、stderr 的管道断了：写日志会报 EPIPE。主进程未捕获的异常 Electron 会弹窗，这里一律吞掉并退出。
  process.stdout.on('error', () => {});
  process.stderr.on('error', () => {});
  process.on('uncaughtException', (error) => quit(`uncaught: ${error instanceof Error ? error.message : String(error)}`));
  process.on('unhandledRejection', () => {});

  if (process.platform !== 'win32') {
    process.stdin.on('error', () => {});
    process.stdin.on('end', () => quit('stdin closed'));
    process.stdin.on('close', () => quit('stdin closed'));
    process.stdin.resume();
  }

  void app.whenReady().then(() => {
    if (quitting) return;
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.on('error', (error) => quit(`Runtime socket failed: ${error.message}`));
    socket.on('close', () => quit('Runtime socket closed'));
    socket.on('connect', () => {
      socket.write(`${JSON.stringify({ token })}\n`);
      const connection = new SocketHostConnection(socket);
      const tabs = new WebTabs({
        appOrigins,
        parking: new ParkingLot(null),
        showChildWindows: false,
        downloadsDirectory: () => null,
        agentDownloadsRoot: path.join(dataDir, 'browser-downloads'),
      });
      const automation = new BrowserAutomation(tabs, { appOrigins, decodeImage: (png) => nativeImage.createFromBuffer(png) });
      const channel = new BrowserHostChannel(connection, tabs, anonymousOnly(automation, (listener) => tabs.onRemoved(listener)), {
        capabilities: { ops: [...WINDOWLESS_HOST_OPS], windowless: true },
      });
      dispose = () => {
        channel.dispose();
        tabs.dispose();
        socket.destroy();
      };
      connection.start();
    });
  });
}

/**
 * `HostConnection` 经 Runtime 的认证 socket（协议见 `windowless-host.ts` 的 `spawnBrowserHost`）：
 * attach、respond、report 发成 `call` 事件，等 Runtime 的 `reply` 请求；订阅发 `subscribe` 事件，主题经 `topic` 请求来。
 */
class SocketHostConnection implements HostConnection {
  readonly #socket: net.Socket;
  readonly #calls = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  readonly #stateListeners = new Set<(state: ConnectionState) => void>();
  #handlers: TopicHandlers<BrowserHostSnapshot, BrowserHostEvent> | null = null;
  #nextCall = 1;
  #seq = 0;

  constructor(socket: net.Socket) {
    this.#socket = socket;
    const lines = readline.createInterface({ input: socket, crlfDelay: Infinity });
    lines.on('error', () => socket.destroy());
    lines.on('line', (line) => this.#onLine(line));
    socket.on('close', () => {
      for (const call of this.#calls.values()) call.reject(new Error('The Runtime connection closed'));
      this.#calls.clear();
    });
  }

  /** 告诉通道已经连上：它接着 attach、订阅。 */
  start(): void {
    const state = { status: 'connected', connectionId: 'windowless' } as unknown as ConnectionState;
    for (const listener of this.#stateListeners) listener(state);
  }

  onState(listener: (state: ConnectionState) => void): () => void {
    this.#stateListeners.add(listener);
    return () => this.#stateListeners.delete(listener);
  }

  attach(params: Parameters<HostConnection['attach']>[0]): Promise<{ hostId: string }> {
    return this.#call('attach', params) as Promise<{ hostId: string }>;
  }

  respond(params: Parameters<HostConnection['respond']>[0]): Promise<{ accepted: boolean }> {
    return this.#call('respond', params) as Promise<{ accepted: boolean }>;
  }

  report(params: Parameters<HostConnection['report']>[0]): Promise<unknown> {
    return this.#call('report', params);
  }

  subscribe(handlers: TopicHandlers<BrowserHostSnapshot, BrowserHostEvent>): () => void {
    this.#handlers = handlers;
    this.#write({ event: 'subscribe', params: {} });
    return () => {
      if (this.#handlers !== handlers) return;
      this.#handlers = null;
      this.#write({ event: 'unsubscribe', params: {} });
    };
  }

  #call(method: 'attach' | 'respond' | 'report', params: unknown): Promise<unknown> {
    if (this.#socket.destroyed) return Promise.reject(new Error('The Runtime connection closed'));
    const callId = this.#nextCall++;
    return new Promise((resolve, reject) => {
      this.#calls.set(callId, { resolve, reject });
      this.#write({ event: 'call', params: { callId, method, params } });
    });
  }

  #onLine(line: string): void {
    let message: { id?: unknown; method?: unknown; params?: unknown };
    try {
      message = JSON.parse(line) as typeof message;
    } catch {
      return;
    }
    if (!message || typeof message.id !== 'number') return;
    const params = (message.params && typeof message.params === 'object' ? message.params : {}) as Record<string, unknown>;
    if (message.method === 'reply') {
      const call = typeof params.callId === 'number' ? this.#calls.get(params.callId) : undefined;
      if (call) {
        this.#calls.delete(params.callId as number);
        const error = params.error as { message?: unknown } | undefined;
        if (error) call.reject(new Error(typeof error.message === 'string' ? error.message : 'The Runtime refused the call'));
        else call.resolve(params.result);
      }
    } else if (message.method === 'topic') {
      const handlers = this.#handlers;
      const seq = String(++this.#seq);
      if (handlers && params.snapshot) handlers.snapshot(params.snapshot as BrowserHostSnapshot, seq);
      else if (handlers && params.event) handlers.event(params.event as BrowserHostEvent, seq);
    }
    this.#write({ id: message.id, result: true });
  }

  #write(message: unknown): void {
    if (this.#socket.destroyed) return;
    this.#socket.write(`${JSON.stringify(message)}\n`);
  }
}
