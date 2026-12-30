import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';

/**
 * 把 HTTP 上的文件下载到磁盘：模型（架构设计 §6.3）、受管工具与在线素材（§12.9）、字体（§9.1）、桌面应用的更新（§2.6）、独立
 * CLI 包的更新（CLI 独立使用与发布 §9.5）共用的一份。CLI 只经子路径 `@baocut/runtime-storage/http-download` 引它，所以这里
 * 只用 Node 自带的模块。
 *
 * 这里管的是各处相同的部分：
 * - 一次请求（`DownloadAttempts`）：停滞计时、外部取消、连不上与读到一半断开的归类，以及有界的退避重试；
 * - 续传到 `.part` 并核对大小与 sha256（`downloadVerified`）。
 *
 * 不同的部分由各处给：错误码与给人看的文字（`DownloadFailures`）、重试次数与停滞时限、重定向与请求头。错误信息里不带地址
 * （地址里可能有查询参数）。
 */

export interface DownloadPolicy {
  fetch?: typeof fetch;
  /** 连续失败几次后放弃（不含第一次），默认 3。 */
  retries?: number;
  /** 第 n 次重试前等多久（毫秒），默认 1、2、4、8 秒封顶。 */
  backoffMs?: (attempt: number) => number;
  /** 多久没有收到字节算停滞（毫秒），默认 60 秒。 */
  stallMs?: number;
}

/**
 * 可以再试一次的失败。`reason` 是写进错误信息的短语（`connect`、`stalled`、`HTTP 503`…）；连不上与断流时 `cause` 是原来的
 * 错误，可能带地址，只用来写诊断日志。
 */
export class RetryableDownload extends Error {
  readonly reason: string;
  readonly status: number | null;

  constructor(reason: string, status: number | null = null, options?: ErrorOptions) {
    super(reason, options);
    this.reason = reason;
    this.status = status;
  }
}

/** 读正文时不该再试的失败：`error` 原样交给调用方。读正文时抛出的别的错误都算断流。 */
export class FatalDownload extends Error {
  readonly error: Error;

  constructor(error: Error) {
    super(error.message);
    this.error = error;
  }
}

/** 429 与 5xx 值得再试，别的状态不值得。 */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

/** 写盘；磁盘满时交出 `noSpace` 的错误，不重试。 */
export async function writeChunk(handle: fs.FileHandle, chunk: Uint8Array, noSpace: () => Error): Promise<void> {
  try {
    await handle.write(chunk);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new FatalDownload(noSpace());
    throw error;
  }
}

/** 一次请求期间能做的事。 */
export interface DownloadAttempt {
  /** 发请求；连不上抛可重试的失败，状态码由调用方判断。 */
  request: (url: string, init?: { headers?: Record<string, string>; redirect?: RequestRedirect }) => Promise<Response>;
  /** 逐块读正文，每块重新计停滞。`sink` 里抛 `FatalDownload` 之外的错误都算断流。 */
  read: (response: Response, sink: (chunk: Uint8Array) => void | Promise<void>) => Promise<void>;
}

/** 一个文件的若干次请求：同一份失败计数与退避。 */
export class DownloadAttempts {
  readonly #fetch: typeof fetch;
  readonly #retries: number;
  readonly #backoff: (attempt: number) => number;
  readonly #stallMs: number;
  readonly #signal: AbortSignal;
  readonly #giveUp: (failure: RetryableDownload, attempts: number) => Error;
  #failures = 0;

  constructor(policy: DownloadPolicy, signal: AbortSignal, giveUp: (failure: RetryableDownload, attempts: number) => Error) {
    this.#fetch = policy.fetch ?? fetch;
    this.#retries = policy.retries ?? 3;
    this.#backoff = policy.backoffMs ?? ((attempt) => Math.min(8_000, 1_000 * 2 ** (attempt - 1)));
    this.#stallMs = policy.stallMs ?? 60_000;
    this.#signal = signal;
    this.#giveUp = giveUp;
  }

  /** 做一次。取消时抛出取消的原因，`FatalDownload` 换回它包着的错误。 */
  async run<T>(body: (attempt: DownloadAttempt) => Promise<T>): Promise<T> {
    const signal = this.#signal;
    signal.throwIfAborted();
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
    let stalled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        stalled = true;
        controller.abort(new Error('stalled'));
      }, this.#stallMs);
    };
    try {
      arm();
      return await body({
        request: async (url, init = {}) => {
          try {
            return await this.#fetch(url, { headers: init.headers ?? {}, signal: controller.signal, redirect: init.redirect ?? 'follow' });
          } catch (error) {
            if (signal.aborted) throw signal.reason;
            throw stalled ? new RetryableDownload('stalled') : new RetryableDownload('connect', null, { cause: error });
          }
        },
        read: async (response, sink) => {
          if (!response.body) throw new RetryableDownload('empty-body', response.status);
          try {
            for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
              arm();
              await sink(chunk);
            }
          } catch (error) {
            if (error instanceof FatalDownload) throw error;
            if (signal.aborted) throw signal.reason;
            throw stalled ? new RetryableDownload('stalled', response.status) : new RetryableDownload('stream-broken', response.status, { cause: error });
          }
        },
      });
    } catch (error) {
      throw error instanceof FatalDownload ? error.error : error;
    } finally {
      if (timer) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  /**
   * 一次失败之后：可重试的等一会儿再返回，次数用完抛 `giveUp` 的错误；别的错误原样抛出。`progressed` 表示断开之前有进展，
   * 重新计数：慢而不稳的连接只要还在前进就继续续传。
   */
  async failed(error: unknown, progressed = false): Promise<void> {
    if (this.#signal.aborted) throw this.#signal.reason ?? error;
    if (!(error instanceof RetryableDownload)) throw error;
    this.#failures = progressed ? 1 : this.#failures + 1;
    if (this.#failures > this.#retries) throw this.#giveUp(error, this.#failures);
    await sleep(this.#backoff(this.#failures), this.#signal);
  }
}

/** 各处自己的错误（错误码与文字）。 */
export interface DownloadFailures {
  /** 重试用完。 */
  network: (failure: RetryableDownload, attempts: number) => Error;
  /** 来源没有这个文件或拒绝访问（不值得重试的状态码）。 */
  source: (status: number) => Error;
  noSpace: () => Error;
  /** 大小或 sha256 不符；`detail` 是哪一项、各是多少，写诊断日志用。 */
  integrity: (detail: string) => Error;
  /** 内容比声明的大时立刻报的错；不给时按不符处理（续传出来的再从头下一次）。 */
  oversize?: () => Error;
}

export interface VerifiedDownload {
  url: string;
  /** 写到这里，核对过也留在这里，由调用方改名发布。取消与断流时留着，下次续传。 */
  part: string;
  /** 未知时只按 sha256 核对。 */
  size: number | null;
  /** 十六进制。 */
  sha256: string;
  signal: AbortSignal;
  /** `part` 里现在有多少字节：每次请求之前、每写一块、作废重来（0）时各报一次。 */
  onBytes: (received: number) => void;
  failures: DownloadFailures;
  /**
   * 来源对续传请求回 200，或已有的部分不超过这么多字节时回 5xx：不读那个回复，不带 Range 从头再要一次（ModelScope 的小文件对
   * `bytes=n-` 回 200 却只发一截，或回 502）。不给时把 200 当作完整的内容从头写，5xx 照常重试。
   */
  restartBelow?: number;
  /** 续传出来的文件不符时要不要从头再下一次，默认要。为 false 时直接报校验失败（几百 MB 的文件不替用户重下）。 */
  redownload?: boolean;
}

/**
 * 下载到 `part` 并核对大小与 sha256。
 *
 * - `part` 已有 n 字节时带 `Range: bytes=n-`；206 且 `Content-Range` 从 n 开始就接着写。
 * - 连不上、429、5xx 与断流按退避重试（每次从已经写下的字节续传），别的状态码不重试。
 * - 续传出来的文件不符时删掉从头再下一次；从头下的仍不符就是校验失败，坏文件删掉。
 */
export async function downloadVerified(file: VerifiedDownload, policy: DownloadPolicy = {}): Promise<void> {
  const { part, size, signal, onBytes, failures } = file;
  const attempts = new DownloadAttempts(policy, signal, failures.network);
  const discard = async () => {
    await fs.rm(part, { force: true });
    onBytes(0);
  };
  let resumed = false;
  let cleanRetried = false;
  for (;;) {
    signal.throwIfAborted();
    let offset = await sizeOf(part);
    onBytes(offset);
    if (size !== null && offset > size) {
      await discard();
      offset = 0;
    }
    if (offset > 0) resumed = true;
    let bad: string | null = null;
    if (size === null || offset < size) {
      try {
        await attempts.run((attempt) => fetchInto(file, offset, attempt, discard));
      } catch (error) {
        if (error instanceof Oversize) bad = `larger than ${size} bytes`;
        else {
          await attempts.failed(error, (await sizeOf(part)) > offset);
          continue;
        }
      }
    }
    if (bad !== null && failures.oversize) {
      await discard();
      throw failures.oversize();
    }
    bad ??= await mismatch(file);
    if (bad === null) return;
    await discard();
    // 续传出来的文件不符：可能是旧的 `part` 不对，从头再下一次。
    if (!resumed || cleanRetried || file.redownload === false) throw failures.integrity(bad);
    cleanRetried = true;
    resumed = false;
  }
}

/** `part` 与声明的哪里不符；相符时为 null。 */
async function mismatch({ part, size, sha256 }: VerifiedDownload): Promise<string | null> {
  const written = await sizeOf(part);
  if (size !== null && written !== size) return `size ${written} != ${size}`;
  const actual = await sha256File(part);
  return actual === sha256 ? null : `sha256 ${actual} != ${sha256}`;
}

/** 内容比声明的大。 */
class Oversize extends Error {}

/** 从 `from` 起取剩下的部分写进 `part`。 */
async function fetchInto(file: VerifiedDownload, from: number, attempt: DownloadAttempt, discard: () => Promise<void>): Promise<void> {
  const { part, size, onBytes, failures, restartBelow } = file;
  const request = (start: number) => attempt.request(file.url, { headers: start > 0 ? { Range: `bytes=${start}-` } : {} });
  let offset = from;
  let response = await request(offset);
  if (offset > 0 && restartBelow !== undefined && (response.status === 200 || (response.status >= 500 && offset <= restartBelow))) {
    await drop(response);
    await discard();
    offset = 0;
    response = await request(0);
  }
  const { status } = response;
  if (status === 206) {
    const range = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(response.headers.get('content-range') ?? '');
    if (!range || Number(range[1]) !== offset) {
      await drop(response);
      await discard();
      throw new RetryableDownload('range-mismatch', status);
    }
  } else if (status === 416) {
    await drop(response);
    // 大小未知时可能已经收全，由 sha256 决定；否则从头来。
    if (size === null && offset > 0) return;
    await discard();
    throw new RetryableDownload('range-not-satisfiable', status);
  } else if (status !== 200) {
    await drop(response);
    if (isRetryableStatus(status)) throw new RetryableDownload(`HTTP ${status}`, status);
    throw failures.source(status);
  }
  let written = status === 206 ? offset : 0;
  const length = bodyLength(response);
  const declared = length !== null ? written + length : null;
  if (size !== null && declared !== null && declared > size) {
    await drop(response);
    throw new Oversize();
  }
  const handle = await fs.open(part, written > 0 ? 'a' : 'w');
  try {
    await attempt.read(response, async (chunk) => {
      if (size !== null && written + chunk.byteLength > size) throw new FatalDownload(new Oversize());
      await writeChunk(handle, chunk, failures.noSpace);
      written += chunk.byteLength;
      onBytes(written);
    });
  } finally {
    await handle.close();
  }
  if (declared !== null && written < declared) throw new RetryableDownload('truncated', status);
}

/** 正文有多少字节；没写或压缩过时为 null（`Content-Length` 是压缩后的长度，读到的是解开的）。 */
export function bodyLength(response: Response): number | null {
  const length = response.headers.get('content-length')?.trim() ?? '';
  const encoding = (response.headers.get('content-encoding') ?? 'identity').trim().toLowerCase();
  return encoding === 'identity' && /^\d+$/.test(length) ? Number(length) : null;
}

/** 不要这个回复了：关掉连接。 */
async function drop(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {});
}

/** 文件内容的 sha256（十六进制）。 */
export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function sizeOf(file: string): Promise<number> {
  const stat = await fs.stat(file).catch(() => null);
  return stat?.isFile() ? stat.size : 0;
}

/** 等一会儿；取消时立即抛出取消的原因。 */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
