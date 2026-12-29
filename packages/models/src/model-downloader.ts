import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadVerified, type DownloadPolicy } from '@baocut/runtime-storage';
import { MANIFEST_FILE, type BcutManifest } from './model-catalog.ts';
import { modelFileUrl, repoEndpoint } from './download-source.ts';
import { STAGING_DIR, removeEmptyParents, stagingDirOf } from './model-staging.ts';
import { live, type MessageRef } from '@baocut/protocol';
import { ModelsModelDownloader as M } from '@baocut/protocol/messages/models/model-downloader.ts';
import { modelTextRef, type ModelText } from './model-text.ts';

/**
 * 模型文件的下载器（架构设计 §6.3）：按清单逐个文件下载到暂存区，逐个核对大小与 sha256，整个仓库齐了再原子地发布。
 *
 * 暂存区：`<models-root>/.bcut-staging/<owner>/<repo>@<revision>/`，与模型目录在同一个卷上（发布是改名）。
 * - 没下完的文件是 `<path>.part`；核对过 sha256 的文件改名为 `<path>`。暂存区里已经核对过的文件不再下载。
 * - 续传：`.part` 已有 n 字节时带 `Range: bytes=n-`；206 且 `Content-Range` 从 n 开始就接着写。200 表示来源不支持
 *   续传：丢掉这个回复（它的内容不一定完整），不带 Range 从头再要一次；已有的部分不超过 `RESTART_BELOW` 时 5xx 也这样处理
 *   （ModelScope 的小文件对 `bytes=n-` 回 200 却只发一截，或回 502）。续传出来的文件 sha256 不符时，删掉从头再下一次；
 *   从头下的仍不符就是校验失败。
 * - 连不上、5xx、429 与读到一半断开按有界的退避重试（每次从已经写下的字节续传；断开前有进展时重新计数）；
 *   404、401、403 不重试。
 * - 取消（信号中止）立即停下，`.part` 留在暂存区，下次续传。
 * - 发布：把 `.bcut-manifest.json` 写进暂存目录，旧的仓库目录（如果有）改名挪开，暂存目录改名为仓库目录，再删掉旧目录。
 *
 * 错误码各带一条补救说明：`MODEL_DOWNLOAD_NO_SPACE`（磁盘空间不足）、`MODEL_DOWNLOAD_NETWORK`（网络，重试用完）、
 * `MODEL_DOWNLOAD_INTEGRITY`（大小或 sha256 不符）、`MODEL_DOWNLOAD_SOURCE`（来源没有这个文件或拒绝访问）、
 * `MODEL_MANIFEST_INCOMPLETE`（内置清单缺可信的哈希）。
 */

export type DownloadErrorCode =
  'MODEL_DOWNLOAD_NO_SPACE' | 'MODEL_DOWNLOAD_NETWORK' | 'MODEL_DOWNLOAD_INTEGRITY' | 'MODEL_DOWNLOAD_SOURCE' | 'MODEL_MANIFEST_INCOMPLETE';

// 每次读都按当前语言生成（`DownloadError.remedy` 在构造时取）。
export const DOWNLOAD_REMEDIES: Readonly<Record<DownloadErrorCode, string>> = live(() => ({
  MODEL_DOWNLOAD_NO_SPACE: M.remedyNoSpace().text,
  MODEL_DOWNLOAD_NETWORK: M.remedyNetwork().text,
  MODEL_DOWNLOAD_INTEGRITY: M.remedyIntegrity().text,
  MODEL_DOWNLOAD_SOURCE: M.remedySource().text,
  MODEL_MANIFEST_INCOMPLETE: M.remedyManifestIncomplete().text,
}));

export class DownloadError extends Error {
  readonly code: DownloadErrorCode;
  readonly remedy: string;
  readonly details: Record<string, unknown>;

  /** 用目录文字构造时的消息引用。 */
  readonly messageRef: MessageRef | undefined;

  constructor(code: DownloadErrorCode, message: ModelText, details: Record<string, unknown> = {}) {
    super(String(message));
    this.messageRef = modelTextRef(message);
    this.name = 'DownloadError';
    this.code = code;
    this.remedy = DOWNLOAD_REMEDIES[code];
    this.details = details;
  }
}

/** 要下载的一个文件。`size` 未知时只按 sha256 核对。 */
export interface DownloadFile {
  path: string;
  size: number | null;
  sha256: string;
}

/** 重试默认 4 次，停滞默认 60 秒。 */
export interface DownloaderOptions extends DownloadPolicy {
  /** 模型目录的根。 */
  root: string;
  /** 下载来源的基址（见 `download-source.ts`）。 */
  endpoint: string;
}

/** 续传请求回 5xx 时，已有的部分不超过这么多字节就从头下载（重下的代价小于卡在不能续传的来源上）。 */
const RESTART_BELOW = 64 * 1024 * 1024;

export class ModelDownloader {
  readonly #root: string;
  readonly #endpoint: string;
  readonly #policy: DownloadPolicy;

  constructor(options: DownloaderOptions) {
    this.#root = options.root;
    this.#endpoint = options.endpoint;
    this.#policy = { ...options, retries: options.retries ?? 4 };
  }

  get endpoint(): string {
    return this.#endpoint;
  }

  /**
   * 把一个仓库版本的这些文件下载进暂存目录（已经核对过的跳过）。`onBytes` 收到写入的增量；从头重写一个文件时是负数
   * （扣掉作废的字节）。`sourceRepo` 是下载来源的仓库，与模型目录里的位置 `repo` 不同时才给（仓库清单的 `sourceRepo`）。
   */
  async download(
    repo: string,
    revision: string,
    files: readonly DownloadFile[],
    signal: AbortSignal,
    onBytes: (delta: number) => void = () => {},
    sourceRepo: string = repo,
  ): Promise<void> {
    const stage = stagingDirOf(this.#root, repo, revision);
    await fs.mkdir(stage, { recursive: true });
    for (const file of files) {
      signal.throwIfAborted();
      await this.#downloadFile(stage, modelFileUrl(this.#endpoint, sourceRepo, revision, file.path), file, signal, onBytes);
    }
  }

  /**
   * 按地址下载一个文件到 `stage`（不经模型仓库的地址规则；发布页组件的压缩包，见 `release-component.ts`）：续传、重试、核对大小与
   * sha256 都与 `download` 相同，核对过的文件留在 `<stage>/<file.path>`，不符时删掉（`MODEL_DOWNLOAD_INTEGRITY`）。
   */
  async downloadUrl(
    stage: string,
    url: string,
    file: DownloadFile,
    signal: AbortSignal,
    onBytes: (delta: number) => void = () => {},
  ): Promise<void> {
    await fs.mkdir(stage, { recursive: true });
    signal.throwIfAborted();
    await this.#downloadFile(stage, url, file, signal, onBytes);
  }

  /** 修复：把仓库目录里核对过的好文件硬链接（不行就复制）进暂存目录，发布时连同新下载的一起换上。 */
  async reuse(repo: string, revision: string, repoDir: string, files: readonly string[]): Promise<void> {
    const stage = stagingDirOf(this.#root, repo, revision);
    for (const file of files) {
      const target = path.join(stage, file);
      if (await exists(target)) continue;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rm(`${target}.part`, { force: true });
      await fs.link(path.join(repoDir, file), target).catch(() => fs.copyFile(path.join(repoDir, file), target));
    }
  }

  /**
   * 发布：暂存目录里的文件写成清单，原子地换到 `<root>/<owner>/<repo>/`。`files` 是清单要列出的全部文件（含复用的），
   * 都应已在暂存目录里。清单的 `source` 记这个仓库实际的下载基址（`sourceRepo` 同 `download`）。
   */
  async publish(
    repo: string,
    revision: string,
    files: ReadonlyArray<{ path: string; sha256: string }>,
    sourceRepo: string = repo,
  ): Promise<BcutManifest> {
    const stage = stagingDirOf(this.#root, repo, revision);
    const entries: BcutManifest['files'] = [];
    for (const file of files) {
      const stat = await fs.stat(path.join(stage, file.path));
      entries.push({ path: file.path, size: stat.size, sha256: file.sha256, source_verified: true });
    }
    const manifest: BcutManifest = { format_version: 1, repo, revision, source: repoEndpoint(this.#endpoint, sourceRepo), files: entries };
    await fs.writeFile(path.join(stage, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
    const target = path.join(this.#root, ...repo.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    const aside = `${stage}.old-${process.pid}-${Date.now()}`;
    const hadOld = await exists(target);
    if (hadOld) await fs.rename(target, aside);
    try {
      await fs.rename(stage, target);
    } catch (error) {
      if (hadOld) await fs.rename(aside, target).catch(() => {});
      throw error;
    }
    if (hadOld) await fs.rm(aside, { recursive: true, force: true });
    await removeEmptyParents(path.dirname(stage), path.join(this.#root, STAGING_DIR));
    return manifest;
  }

  async #downloadFile(
    stage: string,
    url: string,
    file: DownloadFile,
    signal: AbortSignal,
    onBytes: (delta: number) => void,
  ): Promise<void> {
    const final = path.join(stage, file.path);
    if (await exists(final)) return;
    const part = `${final}.part`;
    await fs.mkdir(path.dirname(final), { recursive: true });
    // 内核报的是 `.part` 里的字节数，这里换成增量；一开始就在的部分由调用方自己算过，不报。
    let known: number | null = null;
    const details = { file: file.path };
    await downloadVerified(
      {
        url,
        part,
        size: file.size,
        sha256: file.sha256,
        signal,
        onBytes: (received) => {
          if (known !== null && received !== known) onBytes(received - known);
          known = received;
        },
        restartBelow: RESTART_BELOW,
        failures: {
          network: ({ reason, status }, attempts) =>
            new DownloadError('MODEL_DOWNLOAD_NETWORK', M.downloadFailed({ file: file.path, reason }), {
              ...details,
              reason,
              ...(status !== null ? { status } : {}),
              attempts,
            }),
          source: (status) => new DownloadError('MODEL_DOWNLOAD_SOURCE', M.sourceHttp({ file: file.path, status }), { ...details, status }),
          noSpace: () => new DownloadError('MODEL_DOWNLOAD_NO_SPACE', M.diskFull(), details),
          integrity: () =>
            new DownloadError('MODEL_DOWNLOAD_INTEGRITY', M.integrityMismatch({ file: file.path }), {
              ...details,
              expectedSha256: file.sha256,
              ...(file.size !== null ? { expectedSize: file.size } : {}),
            }),
        },
      },
      this.#policy,
    );
    await fs.rename(part, final);
  }
}

/** 默认的可用空间：`statfs` 取最近的已存在的上级目录；查不到时 null。 */
export async function diskFreeBytes(dir: string): Promise<number | null> {
  let current = path.resolve(dir);
  for (;;) {
    try {
      const stats = await fs.statfs(current);
      return Number(stats.bavail) * Number(stats.bsize);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return null;
      current = parent;
    }
  }
}

async function exists(file: string): Promise<boolean> {
  return (await fs.stat(file).catch(() => null)) !== null;
}
