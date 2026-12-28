import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startFakeDaemon } from '@openartifactsai/harness-kit/testing';
import { UI_LANGUAGES } from '@openartifactsai/protocol';
import { LOCALES } from '@baocut/protocol';
import { PAGE_LANGUAGE, removeOldRuntimes, writePageLanguage } from './artifact-home.ts';

let home: string;

beforeEach(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-artifact-home-'));
});

afterEach(async () => {
  await fs.rm(home, { recursive: true, force: true });
});

describe('writePageLanguage', () => {
  const file = () => path.join(home, 'settings.json');
  const read = async () => JSON.parse(await fs.readFile(file(), 'utf8')) as Record<string, unknown>;

  it('每种界面语言都对应作品页有的一种；没有对应的是英语', () => {
    // 上游加了语言时这里失败：把新的一种对应上。
    expect([...UI_LANGUAGES].sort()).toEqual(['en', 'ko', 'pt-BR', 'zh-CN']);
    expect(Object.keys(PAGE_LANGUAGE).sort()).toEqual([...LOCALES].sort());
    expect(LOCALES.filter((locale) => PAGE_LANGUAGE[locale] !== 'en').sort()).toEqual(['ko', 'pt-BR', 'zh-Hans', 'zh-Hant']);
  });

  it('没有这个 home 时建好再写；语言一样时不重写', async () => {
    home = path.join(home, 'open-artifacts');
    expect(writePageLanguage(home, 'zh-Hans')).toBe(true);
    expect(await read()).toEqual({ language: 'zh-CN' });
    expect(writePageLanguage(home, 'zh-Hant')).toBe(false);
    expect(writePageLanguage(home, 'ja')).toBe(true);
    expect(await read()).toEqual({ language: 'en' });
    expect(await fs.readdir(home)).toEqual(['settings.json']);
  });

  it('只改语言，别的设置与文件权限不动', async () => {
    await fs.writeFile(file(), JSON.stringify({ sharing: { enabled: false }, language: 'en', later: [1] }), { mode: 0o600 });
    writePageLanguage(home, 'ko');
    expect(await read()).toEqual({ sharing: { enabled: false }, language: 'ko', later: [1] });
    if (process.platform !== 'win32') expect((await fs.stat(file())).mode & 0o777).toBe(0o600);
  });

  it('读不懂的文件不覆盖', async () => {
    for (const text of ['{ "sharing": ', '[]', 'null']) {
      await fs.writeFile(file(), text);
      expect(() => writePageLanguage(home, 'ko')).toThrow();
      expect(await fs.readFile(file(), 'utf8')).toBe(text);
    }
  });
});

describe('removeOldRuntimes', () => {
  const runtimes = () => path.join(home, 'runtime');
  const names = async () => (await fs.readdir(runtimes())).sort();

  async function plant(...versions: string[]): Promise<void> {
    for (const version of versions) {
      await fs.mkdir(path.join(runtimes(), version, 'scripts'), { recursive: true });
      await fs.writeFile(path.join(runtimes(), version, 'scripts', 'open-artifacts.mjs'), '');
    }
  }

  async function withDaemon<T>(version: string, run: () => Promise<T>): Promise<T> {
    const fake = await startFakeDaemon({ home, version });
    try {
      return await run();
    } finally {
      await fake.close();
    }
  }

  it('删掉比随应用带的更旧的；同版本、更新的与不是版本的目录留着', async () => {
    await plant('0.14.2', '0.39.0', '0.40.1', '0.41.0', 'notes');
    const removed = await withDaemon('0.40.1', () => removeOldRuntimes(home, '0.40.1'));
    expect(removed.sort()).toEqual(['0.14.2', '0.39.0']);
    expect(await names()).toEqual(['0.40.1', '0.41.0', 'notes']);
  });

  it('正在跑的那一版不删，哪怕它更旧', async () => {
    await plant('0.38.0', '0.39.0', '0.40.1');
    expect(await withDaemon('0.39.0', () => removeOldRuntimes(home, '0.40.1'))).toEqual(['0.38.0']);
    expect(await names()).toEqual(['0.39.0', '0.40.1']);
  });

  it('没有 daemon 在跑、或用户给运行时定了版本时什么都不删；没有副本时也不出错', async () => {
    expect(await removeOldRuntimes(home, '0.40.1')).toEqual([]);
    await plant('0.39.0', '0.40.1');
    expect(await removeOldRuntimes(home, '0.40.1')).toEqual([]);
    await fs.writeFile(path.join(home, 'settings.json'), JSON.stringify({ runtime: { pin: '0.39.x' } }));
    expect(await withDaemon('0.40.1', () => removeOldRuntimes(home, '0.40.1'))).toEqual([]);
    expect(await names()).toEqual(['0.39.0', '0.40.1']);
  });

  it('上次没删完的与放了一小时以上的半份副本一起清掉，刚开始复制的留着', async () => {
    await plant('0.40.1', '.trash-0.39.0-x', '.staging-0.40.1-1-a', '.staging-0.41.0-2-b');
    const old = new Date(Date.now() - 2 * 60 * 60_000);
    await fs.utimes(path.join(runtimes(), '.staging-0.40.1-1-a'), old, old);
    expect(await withDaemon('0.40.1', () => removeOldRuntimes(home, '0.40.1'))).toEqual([]);
    expect(await names()).toEqual(['.staging-0.41.0-2-b', '0.40.1']);
  });
});
