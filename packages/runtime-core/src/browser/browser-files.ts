// i18n-ignore-file: 给模型的错误（英文）
import fs from 'node:fs/promises';
import path from 'node:path';
import { BROWSER_LIMITS, type BrowserDownloadRecord } from '@baocut/protocol';
import { ToolError } from '../agent-tools/tool-catalog.ts';

/**
 * 内置浏览器与本机文件之间的两件事（docs/design/browser/browser-design.md §7「上传」「下载」）：
 *
 * - **上传的文件**只能来自会话工作目录：每个路径（相对的按工作目录解析）解开符号链接之后仍在工作目录里、是普通文件、不超过
 *   `BROWSER_LIMITS.uploadBytes`。在问用户之前查，查不过不生成审批；宿主拿到的是解开之后的绝对路径。
 * - **下载的文件**由宿主存进它自己的临时目录，这里挪进 `<工作目录>/.baocut-out/browser/downloads/`：文件名只取站点给的名字的
 *   最后一段并去掉不安全的字符，重名加序号、不覆盖；超过 `BROWSER_LIMITS.downloadBytes` 的不挪（`too-large`，删掉宿主的临时文件），
 *   下载目录经符号链接指到工作目录以外时一个也不挪。挪不成的记成这一项的错误，不让动作失败。
 */

export const DOWNLOADS_DIR = path.join('.baocut-out', 'browser', 'downloads');

/** 结果里的一项下载：挪好的给 `file`（绝对路径）与大小；没成的给 `error`。 */
export type BrowserDownloadResult =
  | { file: string; filename: string; bytes: number; url: string }
  | { filename: string; url: string; error: 'too-large' | 'timeout' | 'failed' };

function inside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === '' ? false : !relative.startsWith('..') && !path.isAbsolute(relative);
}

/** 一个核对过的上传文件：解开符号链接之后的绝对路径，相对工作目录（解开之后）的路径（用 `/` 分隔）、文件名与字节数。 */
export interface UploadFile {
  real: string;
  path: string;
  name: string;
  bytes: number;
}

/** 核对要上传的文件，与给的顺序相同。 */
export async function resolveUploadPaths(paths: readonly string[], workDir: string): Promise<UploadFile[]> {
  if (paths.length === 0 || paths.length > BROWSER_LIMITS.uploadFiles) {
    throw new ToolError('INVALID_ARGUMENT', `upload takes 1 to ${BROWSER_LIMITS.uploadFiles} files`);
  }
  const root = await fs.realpath(workDir);
  const resolved: UploadFile[] = [];
  for (const given of paths) {
    const absolute = path.resolve(workDir, given);
    let real: string;
    try {
      real = await fs.realpath(absolute);
    } catch {
      throw new ToolError('INVALID_ARGUMENT', `No such file: ${given}`, { next: 'Give a file in the conversation working directory (relative paths resolve against it).' });
    }
    if (!inside(root, real)) {
      throw new ToolError('FORBIDDEN', `${given} is outside the conversation working directory; only files in it can be uploaded`, {
        retryable: false,
        next: 'Copy or create the file in the working directory first, or ask the user to choose it in the tab themselves.',
      });
    }
    const stat = await fs.stat(real);
    if (!stat.isFile()) throw new ToolError('INVALID_ARGUMENT', `${given} is not a regular file`);
    if (stat.size > BROWSER_LIMITS.uploadBytes) {
      throw new ToolError('INVALID_ARGUMENT', `${given} is larger than ${BROWSER_LIMITS.uploadBytes / 1024 / 1024} MB, the upload limit`);
    }
    resolved.push({ real, path: path.relative(root, real).split(path.sep).join('/'), name: path.basename(real), bytes: stat.size });
  }
  return resolved;
}

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** 站点给的文件名 → 只是一个文件名：最后一段，去掉控制字符与保留字符、开头的点与结尾的点和空格；空了叫 `download`。 */
export function safeDownloadName(filename: string): string {
  const last = filename.split(/[\\/]/).filter(Boolean).at(-1) ?? '';
  let name = last
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '')
    .trim();
  if (!name || name === '.' || name === '..') name = 'download';
  if (RESERVED.test(name)) name = `_${name}`;
  const chars = [...name];
  if (chars.length > 200) {
    const ext = path.extname(name).slice(0, 20);
    name = `${chars.slice(0, 200 - ext.length).join('')}${ext}`;
  }
  return name;
}

/** 目录里还没有的名字：`a.pdf`、`a (1).pdf`、`a (2).pdf`……；用 `wx` 占住，免得两个同时挪的撞上。 */
async function claim(dir: string, name: string): Promise<string> {
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  for (let n = 0; n < 1000; n++) {
    const candidate = path.join(dir, n === 0 ? name : `${stem} (${n})${ext}`);
    try {
      await (await fs.open(candidate, 'wx')).close();
      return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('No free file name');
}

async function move(from: string, to: string): Promise<void> {
  try {
    await fs.rename(from, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await fs.copyFile(from, to);
    await fs.rm(from, { force: true });
  }
}

/**
 * 把宿主存好的下载挪进工作目录。宿主给的 `path` 要是绝对路径、指向一个普通文件（不跟符号链接）；`filename` 只当文件名用。
 * 没有工作目录（不该发生）时一律记成失败。
 */
export async function collectDownloads(records: readonly BrowserDownloadRecord[], workDir: string | undefined): Promise<BrowserDownloadResult[]> {
  const out: BrowserDownloadResult[] = [];
  // 下载目录建一次；它（或它上面的 `.baocut-out`）经符号链接指到工作目录以外时，一个也不挪。
  let dir: Promise<string | null> | null = null;
  const downloadsDir = (root: string) =>
    (dir ??= (async () => {
      const target = path.join(root, DOWNLOADS_DIR);
      await fs.mkdir(target, { recursive: true });
      const [realRoot, realTarget] = await Promise.all([fs.realpath(root), fs.realpath(target)]);
      return inside(realRoot, realTarget) ? realTarget : null;
    })().catch(() => null));
  for (const record of records.slice(0, BROWSER_LIMITS.downloadsPerAction)) {
    const filename = safeDownloadName(record.filename);
    if (record.error || !record.path) {
      out.push({ filename, url: record.url, error: record.error ?? 'failed' });
      continue;
    }
    let claimed: string | null = null;
    try {
      if (!workDir || !path.isAbsolute(record.path)) throw new Error('No place for the download');
      const stat = await fs.lstat(record.path);
      if (!stat.isFile()) throw new Error('The download is not a regular file');
      // 大小不靠宿主把关：超过上限的删掉宿主的临时文件，不挪。
      if (stat.size > BROWSER_LIMITS.downloadBytes) {
        await fs.rm(record.path, { force: true }).catch(() => {});
        out.push({ filename, url: record.url, error: 'too-large' });
        continue;
      }
      const target = await downloadsDir(workDir);
      if (!target) throw new Error('The downloads folder leads outside the working directory');
      claimed = await claim(target, filename);
      await move(record.path, claimed);
      out.push({ file: claimed, filename: path.basename(claimed), bytes: (await fs.stat(claimed)).size, url: record.url });
    } catch {
      if (claimed) await fs.rm(claimed, { force: true }).catch(() => {});
      out.push({ filename, url: record.url, error: 'failed' });
    }
  }
  return out;
}
