import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import { refOf, type FontDownloadErrorCode, type Localized, type MessageRef } from '@baocut/protocol';
import { RcFonts } from '@baocut/protocol/messages/runtime-core';
import {
  DownloadAttempts,
  FatalDownload,
  RetryableDownload,
  isRetryableStatus,
  writeChunk,
  type DownloadPolicy,
} from '@baocut/runtime-storage';

/**
 * 字体的 HTTP 下载（架构设计 §9.1）：CSS 与字体文件都按大小上限读，连不上、5xx、429 与读到一半断开按有界的退避重试，
 * 别的 HTTP 状态不重试；不跟随重定向（文件只从配置的文件主机取）。错误信息与日志里不带地址（地址里有查询参数）。
 * 取消（信号中止）立即停下。
 */

/** 每个错误码的补救（按当前语言）。 */
export function fontDownloadRemedy(code: FontDownloadErrorCode): Localized {
  switch (code) {
    case 'FONT_DOWNLOAD_NETWORK':
      return RcFonts.remedyNetwork();
    case 'FONT_DOWNLOAD_SOURCE':
      return RcFonts.remedySource();
    case 'FONT_DOWNLOAD_INTEGRITY':
      return RcFonts.remedyIntegrity();
    case 'FONT_DOWNLOAD_NO_SPACE':
      return RcFonts.remedyNoSpace();
  }
}

/** 补救文字表（读取时按当前语言取）。 */
export const FONT_DOWNLOAD_REMEDIES: Readonly<Record<FontDownloadErrorCode, string>> = {
  get FONT_DOWNLOAD_NETWORK() {
    return fontDownloadRemedy('FONT_DOWNLOAD_NETWORK').text;
  },
  get FONT_DOWNLOAD_SOURCE() {
    return fontDownloadRemedy('FONT_DOWNLOAD_SOURCE').text;
  },
  get FONT_DOWNLOAD_INTEGRITY() {
    return fontDownloadRemedy('FONT_DOWNLOAD_INTEGRITY').text;
  },
  get FONT_DOWNLOAD_NO_SPACE() {
    return fontDownloadRemedy('FONT_DOWNLOAD_NO_SPACE').text;
  },
};

export class FontDownloadError extends Error {
  readonly code: FontDownloadErrorCode;
  readonly remedy: string;
  readonly remedyRef: MessageRef;
  readonly messageRef?: MessageRef;
  readonly details: Record<string, unknown>;

  constructor(code: FontDownloadErrorCode, message: string | Localized, details: Record<string, unknown> = {}) {
    super(typeof message === 'string' ? message : message.text);
    this.name = 'FontDownloadError';
    this.code = code;
    const remedy = fontDownloadRemedy(code);
    this.remedy = remedy.text;
    this.remedyRef = refOf(remedy);
    if (typeof message !== 'string') this.messageRef = refOf(message);
    this.details = details;
  }
}

/** 重试默认 3 次，停滞默认 30 秒。 */
export type FontDownloadOptions = DownloadPolicy;

interface Request {
  url: string;
  headers?: Record<string, string>;
  /** 给人看的名字（错误信息用，不是地址）。 */
  what: string | Localized;
  maxBytes: number;
  signal: AbortSignal;
  onBytes?: (received: number, total: number | null) => void;
}

/** 取一段文字（CSS）。 */
export async function fetchFontText(request: Request, options: FontDownloadOptions = {}): Promise<string> {
  return fetchFont(request, options, async (read) => {
    const chunks: Buffer[] = [];
    await read((chunk) => {
      chunks.push(Buffer.from(chunk));
    });
    return Buffer.concat(chunks).toString('utf8');
  });
}

/** 取一个文件写到 `file`（覆盖），返回字节数与 sha256（十六进制）。 */
export async function fetchFontFile(
  request: Request,
  file: string,
  options: FontDownloadOptions = {},
): Promise<{ size: number; sha256: string }> {
  return fetchFont(request, options, async (read) => {
    const hash = createHash('sha256');
    let size = 0;
    const handle = await fs.open(file, 'w');
    try {
      await read(async (chunk) => {
        await writeChunk(handle, chunk, () => new FontDownloadError('FONT_DOWNLOAD_NO_SPACE', RcFonts.diskFullWriting({ what: request.what })));
        hash.update(chunk);
        size += chunk.byteLength;
      });
    } finally {
      await handle.close();
    }
    return { size, sha256: hash.digest('hex') };
  });
}

/** 读正文：按上限逐块交给 `sink`。 */
type ReadBody = (sink: (chunk: Uint8Array) => void | Promise<void>) => Promise<void>;

/** 请求到 200 为止，把正文交给 `consume`；每次重试 `consume` 从头来。 */
async function fetchFont<T>(request: Request, options: FontDownloadOptions, consume: (read: ReadBody) => Promise<T>): Promise<T> {
  const { what, maxBytes, signal } = request;
  const attempts = new DownloadAttempts({ ...options, stallMs: options.stallMs ?? 30_000 }, signal, ({ reason, status }, count) => {
    return new FontDownloadError('FONT_DOWNLOAD_NETWORK', RcFonts.downloadFailed({ what, reason }), {
      reason,
      ...(status !== null ? { status } : {}),
      attempts: count,
    });
  });
  const overLimit = () => new FontDownloadError('FONT_DOWNLOAD_INTEGRITY', RcFonts.overByteLimit({ what, limit: maxBytes }), { maxBytes });
  for (;;) {
    try {
      return await attempts.run(async (attempt) => {
        const response = await attempt.request(request.url, { headers: request.headers, redirect: 'manual' });
        const { status } = response;
        const declared = Number(response.headers.get('content-length'));
        const total = Number.isFinite(declared) && declared > 0 ? declared : null;
        if (status !== 200 || (total !== null && total > maxBytes)) await response.body?.cancel().catch(() => {});
        if (isRetryableStatus(status)) throw new RetryableDownload(`HTTP ${status}`, status);
        if (status !== 200) throw new FontDownloadError('FONT_DOWNLOAD_SOURCE', RcFonts.sourceHttpStatus({ what, status }), { status });
        if (total !== null && total > maxBytes) throw overLimit();
        return consume(async (sink) => {
          let received = 0;
          request.onBytes?.(0, total);
          await attempt.read(response, async (chunk) => {
            received += chunk.byteLength;
            if (received > maxBytes) throw new FatalDownload(overLimit());
            await sink(chunk);
            request.onBytes?.(received, total);
          });
        });
      });
    } catch (error) {
      await attempts.failed(error);
    }
  }
}
