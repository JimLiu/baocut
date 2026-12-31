import { execFile } from 'node:child_process';

/**
 * Runtime 还够不够得着 macOS 的会话服务（架构设计 §2.2）。够不着时端点照样通，但它拉起的程序读不到钥匙串、打不开应用、认不出
 * 当前用户，智能体因此误报未登录。`login-session.ts` 只管「登录会话的进程没了」；这里直接问系统，不管是什么原因。
 *
 * `launchctl manageruid` 经同一条通道问当前会话归谁：正常时退出码 0，够不着时非 0，一次约十毫秒。
 */

const QUERY_TIMEOUT_MS = 5_000;
const CONFIRM_MS = 1_000;
const CHECK_MS = 60_000;
const IDLE_POLL_MS = 5_000;

/** true 够得着，false 够不着，null 没问出来（超时、命令不在）。 */
export type SessionQuery = () => Promise<boolean | null>;

export const queryLaunchctl: SessionQuery = () =>
  new Promise((resolve) => {
    execFile('/bin/launchctl', ['manageruid'], { timeout: QUERY_TIMEOUT_MS }, (error) => {
      if (!error) resolve(true);
      else resolve(typeof error.code === 'number' ? false : null);
    });
  });

export interface SessionServicesOptions {
  query?: SessionQuery;
  confirmMs?: number;
  checkMs?: number;
  idlePollMs?: number;
}

export class SessionServices {
  readonly #query: SessionQuery;
  readonly #confirmMs: number;
  readonly #checkMs: number;
  readonly #idlePollMs: number;
  #lost = false;
  #running: Promise<boolean> | null = null;

  constructor(options: SessionServicesOptions = {}) {
    this.#query = options.query ?? queryLaunchctl;
    this.#confirmMs = options.confirmMs ?? CONFIRM_MS;
    this.#checkMs = options.checkMs ?? CHECK_MS;
    this.#idlePollMs = options.idlePollMs ?? IDLE_POLL_MS;
  }

  /** 最近一次检查的结论。 */
  get lost(): boolean {
    return this.#lost;
  }

  /** 查一次，返回是不是够不着了。第一次说够不着时隔一会儿再问一次才算；没问出来时维持原来的结论。同时来的共用一次。 */
  check(): Promise<boolean> {
    return (this.#running ??= this.#check().finally(() => {
      this.#running = null;
    }));
  }

  async #check(): Promise<boolean> {
    let reachable = await this.#query();
    if (reachable === false && !this.#lost) {
      await new Promise((resolve) => setTimeout(resolve, this.#confirmMs));
      reachable = await this.#query();
    }
    if (reachable !== null) this.#lost = !reachable;
    return this.#lost;
  }

  /**
   * 定时检查；够不着了就等 `busy` 说没活时调一次 `onIdle`。只用于启动时还够得着的 Runtime：启动时就够不着，说明拉起它的一方
   * 也在失效的会话里，退出后重新拉起还是一样，会反复重启。定时器不留住进程。
   */
  watch(options: { busy: () => boolean; onLost: () => void; onIdle: () => void }): () => void {
    let stopped = false;
    let reported = false;
    let timer: NodeJS.Timeout;
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(() => void tick(), reported ? this.#idlePollMs : this.#checkMs);
      timer.unref();
    };
    const tick = async () => {
      const lost = await this.check();
      if (stopped) return;
      if (lost && !reported) options.onLost();
      reported = lost;
      if (lost && !options.busy()) {
        stopped = true;
        options.onIdle();
        return;
      }
      schedule();
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }
}
