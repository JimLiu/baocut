import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { compareVersions, parseVersion, readDaemon, readRuntimePin, sharedRuntimesOf } from '@openartifactsai/harness-kit';
import type { ArtifactRecord, UiLanguage } from '@openartifactsai/protocol';
import type { Locale } from '@baocut/protocol';

/**
 * 直接读写 Open Artifacts home 的几处（docs/design/artifacts §2、§5）。写的只有两样，都只在 BaoCut 自己的 home 里：作品页的语言与
 * 旧版本的运行时副本。共用的 home 归用户的其他应用，对它只读：里面有没有这份作品（`holdsArtifact`）、作品的记录（`artifactRecord`）。
 */

/** 作品页的语言只有这几种；没有对应的用英语。繁体中文用简体，和页面自己按浏览器语言选时一样。 */
export const PAGE_LANGUAGE: Readonly<Record<Locale, UiLanguage>> = {
  'zh-Hans': 'zh-CN',
  'zh-Hant': 'zh-CN',
  en: 'en',
  ja: 'en',
  ko: 'ko',
  es: 'en',
  fr: 'en',
  de: 'en',
  nl: 'en',
  'pt-BR': 'pt-BR',
  it: 'en',
  ru: 'en',
  pl: 'en',
  tr: 'en',
  vi: 'en',
};

/**
 * 把作品页的语言写进 home 的 `settings.json`，返回有没有写。daemon 每次给出页面时现读这个文件，不用重启。
 *
 * daemon 改自己的设置时也是读出、合并、写回这一个文件，所以这里全程同步，中间不让出，尽量不和它交错；只动 `language`，其余原样留着。
 * 文件读不懂时抛出，不覆盖。
 */
export function writePageLanguage(home: string, locale: Locale): boolean {
  const file = path.join(home, 'settings.json');
  const language = PAGE_LANGUAGE[locale];
  let saved: unknown = {};
  let mode = 0o644;
  try {
    saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    mode = fs.statSync(file).mode & 0o777;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) throw new Error(`${file} is not a JSON object`);
  if ((saved as { language?: unknown }).language === language) return false;
  fs.mkdirSync(home, { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify({ ...saved, language }, null, 2)}\n`, { mode });
    fs.renameSync(tmp, file);
  } catch (error) {
    fs.rmSync(tmp, { force: true });
    throw error;
  }
  return true;
}

/** 这个 home 的作品库里有没有这份作品。 */
export function holdsArtifact(home: string, id: string): boolean {
  return fs.existsSync(recordFile(home, id));
}

/** 作品记录里 BaoCut 用得到的：类型、做它时用的模板（id），与页面上的评论交给哪条 BaoCut 会话。读不到、没有时类型是空串，别的是 null。 */
export function artifactRecord(home: string, id: string): { type: string; template: string | null; owner: string | null } {
  try {
    const record = JSON.parse(fs.readFileSync(recordFile(home, id), 'utf8')) as Partial<Pick<ArtifactRecord, 'type' | 'template' | 'owner'>>;
    const { type, template, owner } = record;
    return {
      type: typeof type === 'string' ? type : '',
      template: typeof template?.slug === 'string' && template.slug ? template.slug : null,
      owner: owner?.harness === 'baocut' && typeof owner.session === 'string' ? owner.session : null,
    };
  } catch {
    return { type: '', template: null, owner: null };
  }
}

function recordFile(home: string, id: string): string {
  return path.join(home, 'artifacts', `${id}.json`);
}

/** 正在删的副本改成这个开头的名字：找运行时的一方跳过点开头的目录。 */
const TRASH = '.trash-';
/** kit 复制到一半的副本。 */
const STAGING = '.staging-';
const STAGING_MAX_AGE_MS = 60 * 60_000;

/**
 * 删掉 home 里比随应用带的那一版更旧、daemon 也没在用的运行时副本（`<home>/runtime/<version>/`，每份约 150 MB），返回删掉的版本。
 * Open Artifacts 只在自己更新时清理，而 BaoCut 的运行时跟着应用走（`bundled`），走不到那一步。
 *
 * - 更新的副本留着：装过更新的 BaoCut 时，daemon 下次就从那一份起。没有 daemon 在跑、或用户给运行时定了版本（`runtime.pin`）时什么都不删。
 * - 先改名再删：kit 只看入口在不在就认一份副本，删到一半停下的目录不能还叫那个版本。改不了名（Windows 上还有进程在用）就留到下次。
 * - 上次没删完的，以及一小时前复制到一半留下的，顺手删掉。
 */
export async function removeOldRuntimes(home: string, bundled: string): Promise<string[]> {
  const root = sharedRuntimesOf(home);
  const names = await fsp.readdir(root).catch(() => [] as string[]);
  for (const name of names) {
    if (name.startsWith(TRASH) || (name.startsWith(STAGING) && (await olderThan(path.join(root, name), STAGING_MAX_AGE_MS)))) await remove(path.join(root, name));
  }
  const old = names.filter((name) => parseVersion(name) && compareVersions(name, bundled) < 0);
  if (!old.length || !parseVersion(bundled) || readRuntimePin(home)) return [];
  const running = (await readDaemon(home))?.version;
  if (!running) return [];
  const removed: string[] = [];
  for (const name of old) {
    if (name === running) continue;
    const trash = path.join(root, `${TRASH}${name}-${randomUUID()}`);
    try {
      await fsp.rename(path.join(root, name), trash);
    } catch {
      continue;
    }
    removed.push(name);
    await remove(trash);
  }
  return removed;
}

async function olderThan(dir: string, ms: number): Promise<boolean> {
  const stat = await fsp.stat(dir).catch(() => null);
  return !!stat && Date.now() - stat.mtimeMs > ms;
}

/** 删不干净不算错：名字已经不会被认成运行时，下次再删。 */
async function remove(dir: string): Promise<void> {
  await fsp.rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
}
