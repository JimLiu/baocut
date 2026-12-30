import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FatalDownload, downloadVerified, writeChunk, type DownloadPolicy, type RetryableDownload, type VerifiedDownload } from './http-download.ts';

const CONTENT = Buffer.from(Array.from({ length: 5_000 }, (_, i) => (i * 31) % 251));
const SHA = createHash('sha256').update(CONTENT).digest('hex');

const FAILURES: VerifiedDownload['failures'] = {
  network: ({ reason }, attempts) => new Error(`network ${reason} x${attempts}`),
  source: (code) => new Error(`source ${code}`),
  noSpace: () => new Error('no space'),
  integrity: (detail) => new Error(`integrity: ${detail}`),
};

type Reply = (from: number, signal: AbortSignal) => Response;

const whole: Reply = () => new Response(CONTENT, { status: 200, headers: { 'content-length': String(CONTENT.length) } });
const rest: Reply = (from) =>
  from === 0
    ? whole(from, AbortSignal.abort())
    : new Response(CONTENT.subarray(from), {
        status: 206,
        headers: { 'content-range': `bytes ${from}-${CONTENT.length - 1}/${CONTENT.length}`, 'content-length': String(CONTENT.length - from) },
      });
const status = (code: number): Reply => () => new Response('', { status: code });
/** 再给 `bytes` 字节，然后断开（`end` 为 `hang` 时一直不再给）。 */
const partial =
  (bytes: number, end: 'break' | 'hang' = 'break'): Reply =>
  (from, signal) => {
    let sent = false;
    const body = new ReadableStream<Uint8Array>({
      start: (c) => signal.addEventListener('abort', () => c.error(signal.reason), { once: true }),
      pull: (c) => {
        if (!sent) {
          sent = true;
          c.enqueue(new Uint8Array(CONTENT.subarray(from, from + bytes)));
        } else if (end === 'break') c.error(new Error('reset'));
        else return new Promise(() => {});
      },
    });
    const headers = from > 0 ? { 'content-range': `bytes ${from}-${CONTENT.length - 1}/${CONTENT.length}` } : undefined;
    return new Response(body, { status: from > 0 ? 206 : 200, headers });
  };

describe('downloadVerified', () => {
  let dir: string;
  let part: string;
  let ranges: (string | null)[];
  let seen: number[];

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-http-'));
    part = path.join(dir, 'file.part');
    ranges = [];
    seen = [];
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  /** 按次序回 `replies`，用完后照正常的续传回。 */
  const run = (replies: Reply[], file: Partial<VerifiedDownload> = {}, policy: DownloadPolicy = {}) =>
    downloadVerified(
      {
        url: 'http://source/file',
        part,
        size: CONTENT.length,
        sha256: SHA,
        signal: new AbortController().signal,
        onBytes: (received) => seen.push(received),
        failures: FAILURES,
        ...file,
      },
      {
        backoffMs: () => 0,
        ...policy,
        fetch: (async (_url: string, init: RequestInit) => {
          const range = (init.headers as Record<string, string>).Range ?? null;
          ranges.push(range);
          return (replies.shift() ?? rest)(Number(/^bytes=(\d+)-$/.exec(range ?? '')?.[1] ?? 0), init.signal!);
        }) as typeof fetch,
      },
    );

  const written = () => fs.readFile(part).catch(() => null);

  it('断流后从已有的字节续传，报的是目前的总字节数', async () => {
    await run([partial(1_000), partial(500)]);
    expect(await written()).toEqual(CONTENT);
    expect(ranges).toEqual([null, 'bytes=1000-', 'bytes=1500-']);
    expect(seen.at(-1)).toBe(CONTENT.length);
  });

  it('有进展就重新计数；没有进展时次数用完报网络错误，已下的部分留着', async () => {
    await run([partial(10), partial(10), partial(10), partial(10)], {}, { retries: 1 });
    expect(await written()).toEqual(CONTENT);

    await fs.writeFile(part, CONTENT.subarray(0, 100));
    await expect(run([status(503), status(429), status(500)], {}, { retries: 2 })).rejects.toThrow('network HTTP 500 x3');
    expect((await written())?.length).toBe(100);
  });

  it('很久没有新字节算停滞', async () => {
    await expect(run([partial(10, 'hang')], {}, { retries: 0, stallMs: 20 })).rejects.toThrow('network stalled x1');
  });

  it('不值得重试的状态码只请求一次', async () => {
    await expect(run([status(404)])).rejects.toThrow('source 404');
    expect(ranges).toHaveLength(1);
  });

  it('来源不认 Range：默认把整份内容从头写，给了 restartBelow 时不读那个回复、重新请求', async () => {
    await fs.writeFile(part, 'stale');
    await run([whole]);
    expect(await written()).toEqual(CONTENT);
    expect(ranges).toEqual(['bytes=5-']);

    ranges = [];
    await fs.writeFile(part, 'stale');
    await run([status(502)], { restartBelow: 1_000 });
    expect(await written()).toEqual(CONTENT);
    expect(ranges).toEqual(['bytes=5-', null]);
  });

  it('续传出来的不符时从头再下一次，从头下的不符就是校验失败、坏文件删掉', async () => {
    await fs.writeFile(part, Buffer.alloc(1_000, 1));
    await run([]);
    expect(await written()).toEqual(CONTENT);
    expect(ranges).toEqual(['bytes=1000-', null]);

    await fs.rm(part);
    await expect(run([], { sha256: '0'.repeat(64) })).rejects.toThrow(`integrity: sha256 ${SHA} != ${'0'.repeat(64)}`);
    expect(await written()).toBeNull();
    expect(seen.at(-1)).toBe(0);
  });

  it('redownload 为 false 时续传出来的不符直接报校验失败', async () => {
    await fs.writeFile(part, Buffer.alloc(1_000, 1));
    await expect(run([], { redownload: false })).rejects.toThrow('integrity: sha256');
    expect(ranges).toEqual(['bytes=1000-']);
    expect(await written()).toBeNull();
  });

  it('连不上与断流时带着原来的错误', async () => {
    const causes: unknown[] = [];
    const failures = { ...FAILURES, network: (failure: RetryableDownload) => (causes.push(failure.cause), new Error('network')) };
    const refused: Reply = () => {
      throw new Error('ECONNREFUSED');
    };
    await expect(run([refused], { failures }, { retries: 0 })).rejects.toThrow('network');
    await expect(run([partial(10)], { failures }, { retries: 0 })).rejects.toThrow('network');
    expect(causes).toEqual([new Error('ECONNREFUSED'), new Error('reset')]);
  });

  it('压缩过的回复不拿 Content-Length 当正文长度', async () => {
    await run([() => new Response(CONTENT, { headers: { 'content-length': String(CONTENT.length + 1), 'content-encoding': 'gzip' } })]);
    expect(await written()).toEqual(CONTENT);
    expect(ranges).toHaveLength(1);
  });

  it('比声明的大时不写下去，报 oversize（没给时按不符处理）', async () => {
    await expect(run([], { size: 100 })).rejects.toThrow('integrity');
    await expect(run([], { size: 100, failures: { ...FAILURES, oversize: () => new Error('oversize') } })).rejects.toThrow('oversize');
    expect(await written()).toBeNull();
  });

  it('大小未知、什么都没下时回 416：当作可重试的失败', async () => {
    await run([status(416)], { size: null });
    expect(await written()).toEqual(CONTENT);
  });

  it('取消立即抛出取消的原因，不等退避', async () => {
    const controller = new AbortController();
    const running = run([status(503)], { signal: controller.signal }, { backoffMs: () => 60_000 });
    setTimeout(() => controller.abort(new Error('cancelled')), 10);
    await expect(running).rejects.toThrow('cancelled');
  });
});

it('写盘时磁盘满不重试', async () => {
  const handle = { write: () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })) } as unknown as fs.FileHandle;
  const error = await writeChunk(handle, new Uint8Array(1), () => new Error('no space')).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(FatalDownload);
  expect((error as FatalDownload).error.message).toBe('no space');
});
