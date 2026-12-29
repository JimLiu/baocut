import { refOf, type Localized, type MessageRef } from '@baocut/protocol';
import { RcExternalTools } from '@baocut/protocol/messages/runtime-core';
import { downloadVerified, type DownloadPolicy } from '@baocut/runtime-storage';

/**
 * 受管工具的单文件下载（架构设计 §12.9）：写进 `<文件>.part`，核对大小与 sha256 之后才交出。
 *
 * - 续传：`.part` 已有 n 字节时带 `Range: bytes=n-`；206 且 `Content-Range` 从 n 开始就接着写，200 表示来源不支持续传，从头写。
 * - 连不上、5xx、429 与读到一半断开按有界的退避重试；404、401、403 不重试。
 * - 续传出来的文件不符时删掉从头再下一次；从头下的仍不符就是校验失败（坏文件删掉）。
 * - 取消（信号中止）立即停下，`.part` 留着，下次续传。
 */

export type ToolDownloadErrorCode = 'TOOL_DOWNLOAD_NO_SPACE' | 'TOOL_DOWNLOAD_NETWORK' | 'TOOL_DOWNLOAD_INTEGRITY' | 'TOOL_DOWNLOAD_SOURCE';

/** 各错误码的补救说明（按当前语言）。 */
export function toolDownloadRemedy(code: ToolDownloadErrorCode): Localized {
  switch (code) {
    case 'TOOL_DOWNLOAD_NO_SPACE':
      return RcExternalTools.remedyNoSpace();
    case 'TOOL_DOWNLOAD_NETWORK':
      return RcExternalTools.remedyNetwork();
    case 'TOOL_DOWNLOAD_INTEGRITY':
      return RcExternalTools.remedyIntegrity();
    case 'TOOL_DOWNLOAD_SOURCE':
      return RcExternalTools.remedySource();
  }
}

/** 各错误码的补救说明的文字：读取时按当前语言生成。 */
export const TOOL_DOWNLOAD_REMEDIES: Readonly<Record<ToolDownloadErrorCode, string>> = {
  get TOOL_DOWNLOAD_NO_SPACE() {
    return toolDownloadRemedy('TOOL_DOWNLOAD_NO_SPACE').text;
  },
  get TOOL_DOWNLOAD_NETWORK() {
    return toolDownloadRemedy('TOOL_DOWNLOAD_NETWORK').text;
  },
  get TOOL_DOWNLOAD_INTEGRITY() {
    return toolDownloadRemedy('TOOL_DOWNLOAD_INTEGRITY').text;
  },
  get TOOL_DOWNLOAD_SOURCE() {
    return toolDownloadRemedy('TOOL_DOWNLOAD_SOURCE').text;
  },
};

export class ToolDownloadError extends Error {
  readonly code: ToolDownloadErrorCode;
  readonly remedy: string;
  readonly remedyRef: MessageRef;
  readonly messageRef: MessageRef | undefined;
  readonly details: Record<string, unknown>;

  constructor(code: ToolDownloadErrorCode, message: string | Localized, details: Record<string, unknown> = {}) {
    super(String(message));
    this.name = 'ToolDownloadError';
    this.code = code;
    const remedy = toolDownloadRemedy(code);
    this.remedy = remedy.text;
    this.remedyRef = refOf(remedy);
    this.messageRef = typeof message === 'string' ? undefined : refOf(message);
    this.details = details;
  }
}

/** 重试默认 3 次，停滞默认 60 秒。 */
export type ToolDownloadOptions = DownloadPolicy;

/** 下载 `url` 到 `part`，核对之后保留在 `part`（由调用方改名发布）。`onBytes` 收到目前的字节数。 */
export async function downloadToolFile(
  url: string,
  part: string,
  expected: { size: number | null; sha256: string; fileName: string },
  run: { signal: AbortSignal; onBytes: (received: number) => void },
  options: ToolDownloadOptions = {},
): Promise<void> {
  const { size, sha256, fileName: file } = expected;
  await downloadVerified(
    {
      url,
      part,
      size,
      sha256,
      ...run,
      failures: {
        network: ({ reason, status }, attempts) =>
          new ToolDownloadError('TOOL_DOWNLOAD_NETWORK', RcExternalTools.downloadFailed({ file, reason }), {
            file,
            reason,
            ...(status !== null ? { status } : {}),
            attempts,
          }),
        source: (status) => new ToolDownloadError('TOOL_DOWNLOAD_SOURCE', RcExternalTools.sourceHttpStatus({ file, status }), { file, status }),
        noSpace: () => new ToolDownloadError('TOOL_DOWNLOAD_NO_SPACE', RcExternalTools.diskFull(), { file }),
        integrity: () =>
          new ToolDownloadError('TOOL_DOWNLOAD_INTEGRITY', RcExternalTools.integrityMismatch({ file }), {
            file,
            expectedSha256: sha256,
            ...(size !== null ? { expectedSize: size } : {}),
          }),
        oversize: () => new ToolDownloadError('TOOL_DOWNLOAD_INTEGRITY', RcExternalTools.largerThanManifest({ file }), { file, expectedSize: size }),
      },
    },
    options,
  );
}
