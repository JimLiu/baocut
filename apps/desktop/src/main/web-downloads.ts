import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 网页标签里的下载落在哪里（内置浏览器设计 §7「下载」，架构设计 §12.10）。
 *
 * - 智能体的动作引出的：应用自己的临时目录下，每个下载一个文件夹（`AgentDownloadDir`）。超过 24 小时的、应用退出时，整个删掉。
 * - 用户在网页标签里点的：用户的下载目录（同 `downloads_save`），不覆盖已有的文件（`uniqueDownloadPath`）。
 *
 * Electron 的 `setSavePath` 要在 `will-download` 里同步调用（不然会弹保存窗口），这里都是同步的文件操作。
 */

/** 智能体下载的文件夹留多久。 */
export const AGENT_DOWNLOAD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** 文件名最多多少个字符（契约 `BrowserDownloadRecord.filename` 1–255）。 */
const MAX_FILENAME = 255;

/**
 * 页面给的文件名变成能直接放进目录的：去掉路径部分、控制字符与各平台不许的字符，不以点开头，不超过 255 个字符（保留扩展名）。
 * 什么都不剩时用 `download`。
 */
export function safeDownloadName(name: string): string {
  let base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  base = base.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim();
  base = base.replace(/^[.\s]+/, '').replace(/[.\s]+$/, '');
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(base)) base = `_${base}`;
  if (!base) base = 'download';
  if (base.length > MAX_FILENAME) {
    const ext = path.extname(base);
    const keep = ext.length > 0 && ext.length < 32 ? ext : '';
    base = base.slice(0, MAX_FILENAME - keep.length) + keep;
  }
  return base;
}

/**
 * 目录里一个不撞名的路径：`name.ext`，已有（或 `taken` 里有）就 `name (1).ext`、`name (2).ext`……
 */
export function uniqueDownloadPath(dir: string, filename: string, taken: ReadonlySet<string> = new Set(), exists: (file: string) => boolean = fs.existsSync): string {
  const ext = path.extname(filename);
  const stem = ext ? filename.slice(0, -ext.length) : filename;
  for (let n = 0; n < 10_000; n++) {
    const candidate = path.join(dir, n === 0 ? filename : `${stem} (${n})${ext}`);
    if (!taken.has(candidate) && !exists(candidate)) return candidate;
  }
  return path.join(dir, `${stem} (${randomUUID()})${ext}`);
}

/** 智能体下载的临时目录：每个下载一个文件夹。 */
export class AgentDownloadDir {
  readonly root: string;
  readonly #maxAgeMs: number;

  constructor(root: string, maxAgeMs = AGENT_DOWNLOAD_MAX_AGE_MS) {
    this.root = root;
    this.#maxAgeMs = maxAgeMs;
  }

  /** 给一个下载建文件夹，交回文件的完整路径。 */
  reserve(filename: string): string {
    const folder = path.join(this.root, randomUUID());
    fs.mkdirSync(folder, { recursive: true });
    return path.join(folder, filename);
  }

  /** 删掉一个下载的文件夹（没下完、超限的）。 */
  discard(file: string): void {
    const folder = path.dirname(file);
    if (path.dirname(folder) !== this.root) return;
    fs.rmSync(folder, { recursive: true, force: true });
  }

  /** 删掉超过时限的文件夹。 */
  sweep(now = Date.now()): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(this.root, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const folder = path.join(this.root, entry.name);
      try {
        if (now - fs.statSync(folder).mtimeMs > this.#maxAgeMs) fs.rmSync(folder, { recursive: true, force: true });
      } catch {
        // 正被删或没有权限：下次再说。
      }
    }
  }

  /** 应用退出：整个删掉。 */
  clear(): void {
    try {
      fs.rmSync(this.root, { recursive: true, force: true });
    } catch {
      // 删不掉的留给下次启动的 `sweep`。
    }
  }
}
