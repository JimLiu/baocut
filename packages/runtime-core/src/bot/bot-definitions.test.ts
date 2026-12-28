import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOT_DEFINITION_STARTERS, BOT_LIMITS, LOCALES, type Channel } from '@baocut/protocol';
import { silentLogger, type Logger } from '@baocut/harness';
import { BotDefinitions, builtinBotDefinitions, customizedAfter, followDefinition, loadBotDefinitions, localizeDefinition, resolveBuiltinBotsDir, type BotDefinition } from './bot-definitions.ts';

/** 内置 bot 的定义：随应用分发的那一份合法，语言挑选、坏目录跳过、跟随规则（docs/design/bots §6，验收 BOTS-08、09）。 */

const BOTS = resolveBuiltinBotsDir({})!;
const SKILLS = path.join(path.dirname(BOTS), 'skills', 'baocut', 'built-in-skills');

describe('BOTS-09 the built-in bots that ship', () => {
  it('are all valid, with one default bot first and the two enabled ones after it', async () => {
    const { definitions, problems } = await loadBotDefinitions(BOTS);
    expect(problems).toEqual([]);
    expect(definitions.filter((d) => d.manifest.default).map((d) => d.manifest.id)).toEqual(['general']);
    const all = new BotDefinitions(builtinBotDefinitions(BOTS), silentLogger);
    await all.load();
    expect(all.list().map((d) => d.id)).toEqual(['general', 'subtitle-translate', 'video-edit', 'short-clips', 'video-maker', 'meeting-notes', 'screen-recording']);
    expect(all.enabledByDefault()).toEqual(['subtitle-translate', 'video-edit']);
    expect(all.default()?.id).toBe('general');
  });

  it('name skills that exist and say nothing about a model', async () => {
    const { definitions } = await loadBotDefinitions(BOTS);
    for (const { manifest } of definitions) {
      for (const skill of manifest.skills) expect(existsSync(path.join(SKILLS, skill, 'SKILL.md')), `${manifest.id}: ${skill}`).toBe(true);
      const raw = JSON.parse(await fs.readFile(path.join(BOTS, manifest.id, 'bot.json'), 'utf8')) as Record<string, unknown>;
      for (const field of ['agents', 'driverId', 'model', 'effort', 'provider']) expect(raw).not.toHaveProperty(field);
    }
  });

  it('are written in every language of the interface, each with its own name, starters and instructions', async () => {
    const { definitions } = await loadBotDefinitions(BOTS);
    const others = LOCALES.filter((locale) => locale !== 'zh-Hans');
    for (const definition of definitions) {
      const { id } = definition.manifest;
      expect([...definition.translations.keys()].sort(), id).toEqual([...others].sort());
      for (const locale of LOCALES) {
        const shown = localizeDefinition(definition, locale);
        expect(shown.name.length, `${id} ${locale}`).toBeLessThanOrEqual(BOT_LIMITS.channelName);
        expect(shown.starters.length, `${id} ${locale}`).toBeLessThanOrEqual(BOT_DEFINITION_STARTERS);
        expect(shown.purpose.length, `${id} ${locale}`).toBeGreaterThan(80);
        // 中文以外不留中文说明（日文的汉字不算）。
        if (!['zh-Hans', 'zh-Hant', 'ja'].includes(locale)) expect(`${shown.name}${shown.summary}${shown.purpose}`, `${id} ${locale}`).not.toMatch(/\p{Script=Han}/u);
      }
    }
    // 同一种语言里没有重名。
    for (const locale of LOCALES) expect(new Set(definitions.map((d) => localizeDefinition(d, locale).name)).size).toBe(definitions.length);
  });
});

describe('loading a folder of definitions', () => {
  let root: string;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-bots-'));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const MANIFEST = { schema: 1, id: 'tidy', version: '1.0.0', language: 'de', order: 10, name: 'Aufräumen', summary: 'Räumt auf.', accepts: ['text'], starters: ['Räum auf:'], skills: [], needs: [], asksOutputLanguage: false };

  async function write(dir: string, manifest: Record<string, unknown> = {}, files: Record<string, string> = {}): Promise<void> {
    await fs.mkdir(path.join(root, dir, 'locales'), { recursive: true });
    await fs.writeFile(path.join(root, dir, 'bot.json'), JSON.stringify({ ...MANIFEST, id: dir, ...manifest }));
    await fs.writeFile(path.join(root, dir, 'instructions.md'), 'Du räumst auf.\n');
    for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(root, dir, name), text);
  }

  const translation = (name: string) => JSON.stringify({ name, summary: `${name}.`, starters: [`${name}:`] });

  it('uses the interface language, then English, then the original text', async () => {
    await write('tidy', {}, { 'locales/en.json': translation('Tidy'), 'locales/en.md': 'You tidy.', 'locales/zh-hant.json': translation('整理'), 'locales/zh-hant.md': '你負責整理。' });
    await write('plain');
    const { definitions, problems } = await loadBotDefinitions(root);
    expect(problems).toEqual([]);
    const [plain, tidy] = definitions as [(typeof definitions)[0], (typeof definitions)[0]];
    expect(localizeDefinition(tidy, 'en')).toMatchObject({ name: 'Tidy', purpose: 'You tidy.', starters: ['Tidy:'] });
    expect(localizeDefinition(tidy, 'fr')).toMatchObject({ name: 'Tidy', purpose: 'You tidy.' });
    expect(localizeDefinition(tidy, 'de')).toMatchObject({ name: 'Aufräumen', purpose: 'Du räumst auf.' });
    expect(localizeDefinition(tidy, 'zh-Hans').name).toBe('整理');
    expect(localizeDefinition(plain, 'fr')).toMatchObject({ name: 'Aufräumen', purpose: 'Du räumst auf.' });
  });

  it('skips the broken ones one by one and says why', async () => {
    await write('good');
    await write('first', { default: true });
    await write('second', { default: true });
    await write('renamed', { id: 'other' });
    await write('model', { model: 'gpt' });
    await write('both', { default: true, enabledByDefault: true });
    await write('half', {}, { 'locales/en.json': translation('Half') });
    await write('starters', {}, { 'locales/en.json': JSON.stringify({ name: 'S', summary: 'S.', starters: [] }), 'locales/en.md': 'You.' });
    await write('language', {}, { 'locales/xx.md': 'You.' });
    await fs.mkdir(path.join(root, 'empty'));
    const warned: unknown[] = [];
    const all = new BotDefinitions(builtinBotDefinitions(root), { ...silentLogger, warn: (_m: string, fields?: Record<string, unknown>) => void warned.push(fields?.dir) } as Logger);
    await all.load();
    expect(all.list().map((d) => d.id)).toEqual(['first', 'good']);
    expect(warned.sort()).toEqual(['both', 'empty', 'half', 'language', 'model', 'renamed', 'second', 'starters']);
  });

  it('a missing folder means no built-in bots, not a crash', async () => {
    for (const dir of [path.join(root, 'nowhere'), null]) {
      const all = new BotDefinitions(builtinBotDefinitions(dir), silentLogger);
      await all.load();
      expect(all.list()).toEqual([]);
      expect(all.default()).toBeUndefined();
      expect(all.enabledByDefault()).toEqual([]);
    }
  });

  it('BAOCUT_BOTS_DIR wins over the folder that ships', () => {
    expect(resolveBuiltinBotsDir({ BAOCUT_BOTS_DIR: root })).toBe(root);
  });
});

describe('BOTS-08 following the definition', () => {
  const definition = { id: 'tidy', version: '1.1.0', name: 'Tidy', purpose: 'You tidy.', icon: 'Star', color: 'blue' } as unknown as BotDefinition;
  const channel = (customized: string[], fields: Partial<Channel> = {}) =>
    ({ name: 'Old', purpose: 'Old.', icon: null, color: 'red', updatedAt: 'then', definition: { id: 'tidy', version: '1.0.0', customized }, ...fields }) as unknown as Channel;

  it('updates only the fields nobody changed, without touching the time of the last change', () => {
    expect(followDefinition(channel(['name', 'color']), definition)).toMatchObject({
      name: 'Old',
      purpose: 'You tidy.',
      icon: 'Star',
      color: 'red',
      updatedAt: 'then',
      definition: { version: '1.1.0', customized: ['name', 'color'] },
    });
  });

  it('returns the same bot when nothing changes, and leaves copies and other bots alone', () => {
    const same = channel([], { name: 'Tidy', purpose: 'You tidy.', icon: 'Star', color: 'blue', definition: { id: 'tidy', version: '1.1.0', customized: [] } });
    expect(followDefinition(same, definition)).toBe(same);
    const copy = channel([], { definition: null });
    expect(followDefinition(copy, definition)).toBe(copy);
    const other = channel([], { definition: { id: 'other', version: '1.0.0', customized: [] } });
    expect(followDefinition(other, definition)).toBe(other);
  });

  it('a field changed back to the built-in text follows again; fields that were not written keep their state', () => {
    const fields = { name: 'Mine', purpose: 'You tidy.', icon: 'Star', color: 'blue' } as never;
    expect(customizedAfter(definition, fields, ['purpose', 'icon'], ['name', 'purpose'])).toEqual(['name', 'icon']);
  });
});
