import { execFile } from 'node:child_process';
import { BaoCutClient, type ConnectionTarget } from '@baocut/client';
import { RpcError, RUNTIME_VERSION, mismatchFacts, type FoundActivity, type MismatchFacts } from '@baocut/protocol';
import { isRecordedProcessAlive } from '@baocut/runtime-storage';

/**
 * 与发现文件指向的 Runtime 说话（CLI 独立使用与发布 §4.2、§4.3）：问它忙不忙、请它停下。每次开一条短的桌面端连接，用完就关；
 * `runtime.status` 是被动请求，问一次不让它变成「在用」。协议版本不同时握不上手，忙闲取自握手的拒绝，请它停下靠信号。
 */
export interface FoundRuntimeProbe {
  /** `runtime.status`：连不上、协议版本不同或超时时 null。 */
  activity(target: ConnectionTarget): Promise<FoundActivity | null>;
  /** 运行中或停止中的 Agent 任务数（`runtime.status` 的 `activeJobs` 不含它们）；问不到时 null。 */
  agentTasks(target: ConnectionTarget): Promise<number | null>;
  /** 拉起这个进程的一方已经不在了（见 `isOrphanProcess`）。 */
  orphaned(pid: number): Promise<boolean>;
  /** 协议版本不同的 Runtime 在握手的拒绝里报的忙闲（`mismatchFacts`）：旧版没报的那项是 null。 */
  mismatch(target: ConnectionTarget): Promise<MismatchFacts>;
  /**
   * 请协议版本不同的 Runtime 停下：发 SIGTERM，它照架构设计 §2.4 的顺序收尾（Windows 上等于直接结束进程）。发出了或它已经
   * 不在时 true。
   */
  signal(pid: number, startedAt: string): boolean;
  /** `runtime.stop`：它答应停下时 true；拒绝（有任务或别的 CLI 连接，或不是 CLI 拉起的）或问不到时 false。 */
  stop(target: ConnectionTarget): Promise<boolean>;
}

const PROBE_TIMEOUT_MS = 5_000;

async function withClient<T>(target: ConnectionTarget, use: (client: BaoCutClient) => Promise<T>): Promise<T> {
  const client = new BaoCutClient({
    resolve: async () => target,
    client: { kind: 'desktop', name: 'BaoCut runtime supervisor', version: RUNTIME_VERSION },
    reconnect: false,
    requestTimeoutMs: PROBE_TIMEOUT_MS,
  });
  try {
    await withTimeout(client.connect(), PROBE_TIMEOUT_MS);
    return await use(client);
  } finally {
    client.close();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * 进程的父进程已经退出：macOS 与 Linux 上它被交给 1 号进程。Windows 不改父进程号，注销时也会结束会话里的全部进程，这里总是
 * false；查不出时也是 false，照旧复用。
 */
export function isOrphanProcess(pid: number, platform: NodeJS.Platform = process.platform): Promise<boolean> {
  if (platform === 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-o', 'ppid=', '-p', String(pid)], { timeout: PROBE_TIMEOUT_MS }, (error, stdout) => resolve(!error && stdout.trim() === '1'));
  });
}

export const clientProbe: FoundRuntimeProbe = {
  activity: (target) => withClient(target, (client) => client.request('runtime.status', {})).catch(() => null),
  agentTasks: (target) =>
    withClient(target, (client) =>
      withTimeout(
        new Promise<number>((resolve) => {
          client.subscribeTasks({
            snapshot: ({ tasks }) => resolve(tasks.filter((task) => task.status === 'running' || task.status === 'stopping').length),
            event: () => {},
          });
        }),
        PROBE_TIMEOUT_MS,
      ),
    ).catch(() => null),
  orphaned: (pid) => isOrphanProcess(pid),
  async mismatch(target) {
    try {
      await withClient(target, async () => undefined);
      return mismatchFacts(undefined);
    } catch (error) {
      return mismatchFacts(error instanceof RpcError && error.code === 'protocol-mismatch' ? error.details : undefined);
    }
  },
  signal(pid, startedAt) {
    if (!isRecordedProcessAlive(pid, startedAt)) return true;
    try {
      process.kill(pid, 'SIGTERM');
      return true;
    } catch {
      return false;
    }
  },
  stop: (target) =>
    withClient(target, (client) => client.request('runtime.stop', {})).then(
      () => true,
      () => false,
    ),
};
