import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOT_DEFINITION_FIELDS,
  BOT_LIMITS,
  LOCALES,
  getLocale,
  pickTemplateLanguage,
  templateTranslationFile,
  templateTranslationFiles,
  type BotDefinitionField,
  type BotDefinitionManifest,
  type BotDefinitionSummary,
  type BotDefinitionTranslation,
  type Channel,
  type Locale,
} from '@baocut/protocol';
import { parseBotDefinitionManifest, parseBotDefinitionTranslation, type BotDefinitionParseResult } from '@baocut/protocol/schemas';
import type { Logger } from '@baocut/harness';

/*
 * 内置 bot 的定义（docs/design/bots §6.2、§6.3）：从随应用分发的 `bots/<id>/` 读入、按界面语言取好文字，以及「没改过的字段跟随
 * 定义」这条规则。都是查询与纯函数；建 bot、启用、删除在 BotService。
 *
 * - 启动时读一次。逐个目录校验，坏的跳过并记一条日志，不影响其余。
 * - 译文与创作模板同一套规则：同一种语言，其次同一主语言的另一种写法，再其次英文，都没有时用原文。
 */

const MANIFEST_FILE = 'bot.json';
const INSTRUCTIONS_FILE = 'instructions.md';
const LOCALES_DIR = 'locales';
const MANIFEST_MAX_BYTES = 64 * 1024;

interface LoadedTranslation {
  translation: BotDefinitionTranslation;
  instructions: string;
}

/** 一个目录里读出来的定义，原文与全部译文。 */
export interface LoadedBotDefinition {
  manifest: BotDefinitionManifest;
  instructions: string;
  translations: ReadonlyMap<Locale, LoadedTranslation>;
}

/** 给 Runtime 用的定义：文字已按界面语言取好。 */
export type BotDefinition = Omit<BotDefinitionSummary, 'enabled' | 'channelId'>;

/** 随应用分发的内置 bot 目录：环境变量、打包后的资源目录，再往上找仓库里的 `bots/`。 */
export function resolveBuiltinBotsDir(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.BAOCUT_BOTS_DIR) return env.BAOCUT_BOTS_DIR;
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  if (resources) {
    const bundled = path.join(resources, 'bots');
    if (isDirectory(bundled)) return bundled;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = path.join(dir, 'bots');
    if (fs.existsSync(path.join(dir, 'package.json')) && isDirectory(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** 读入一个目录下的全部定义。一个都不认的问题写进 `problems`，不抛。 */
export async function loadBotDefinitions(root: string): Promise<{ definitions: LoadedBotDefinition[]; problems: { dir: string; message: string }[] }> {
  const definitions: LoadedBotDefinition[] = [];
  const problems: { dir: string; message: string }[] = [];
  let entries: fs.Dirent[];
  try {
    entries = await fsp.readdir(root, { withFileTypes: true });
  } catch (error) {
    return { definitions, problems: [{ dir: root, message: String(error) }] };
  }
  const dirs = entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name);
  for (const dir of dirs.sort()) {
    try {
      const definition = await loadDefinition(path.join(root, dir));
      if (definition.manifest.id !== dir) throw new Error(`${MANIFEST_FILE}: id must be the folder name`);
      if (definition.manifest.default && definitions.some((d) => d.manifest.default)) throw new Error('there is already a default bot');
      definitions.push(definition);
    } catch (error) {
      problems.push({ dir, message: error instanceof Error ? error.message : String(error) });
    }
  }
  return { definitions, problems };
}

async function loadDefinition(dir: string): Promise<LoadedBotDefinition> {
  const manifest = unwrap(MANIFEST_FILE, parseBotDefinitionManifest(await readJson(dir, MANIFEST_FILE)));
  const instructions = await readInstructions(dir, INSTRUCTIONS_FILE);
  const files = await fsp.readdir(path.join(dir, LOCALES_DIR)).catch(() => [] as string[]);
  const found = new Set<Locale>();
  for (const name of files) {
    if (name.startsWith('.')) continue;
    const entry = templateTranslationFile(`${LOCALES_DIR}/${name}`);
    if (!entry) throw new Error(`${LOCALES_DIR}/${name}: not a translation of a supported language`);
    found.add(entry.locale);
  }
  const translations = new Map<Locale, LoadedTranslation>();
  for (const locale of LOCALES) {
    if (!found.has(locale)) continue;
    const { text, prompt } = templateTranslationFiles(locale);
    translations.set(locale, {
      translation: unwrap(text, parseBotDefinitionTranslation(await readJson(dir, text), manifest.starters.length)),
      instructions: await readInstructions(dir, prompt),
    });
  }
  return { manifest, instructions, translations };
}

function unwrap<T>(file: string, result: BotDefinitionParseResult<T>): T {
  if (!result.ok) throw new Error(`${file}: ${result.message}`);
  return result.value;
}

async function readText(dir: string, file: string, maxBytes: number): Promise<string> {
  const full = path.join(dir, file);
  const stat = await fsp.stat(full).catch(() => null);
  if (!stat?.isFile()) throw new Error(`${file}: missing`);
  if (stat.size > maxBytes) throw new Error(`${file}: larger than ${maxBytes} bytes`);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(await fsp.readFile(full));
  } catch {
    throw new Error(`${file}: not valid UTF-8`);
  }
}

async function readJson(dir: string, file: string): Promise<unknown> {
  const text = await readText(dir, file, MANIFEST_MAX_BYTES);
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${file}: not valid JSON`);
  }
}

async function readInstructions(dir: string, file: string): Promise<string> {
  // 说明的上限按字符算，一个字符最多 4 字节。
  const text = (await readText(dir, file, BOT_LIMITS.channelPurpose * 4)).trim();
  if (!text) throw new Error(`${file}: empty`);
  if (text.length > BOT_LIMITS.channelPurpose) throw new Error(`${file}: longer than ${BOT_LIMITS.channelPurpose} characters`);
  return text;
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** 定义按一种语言取好文字。 */
export function localizeDefinition({ manifest, instructions, translations }: LoadedBotDefinition, locale: Locale): BotDefinition {
  const language = pickTemplateLanguage(manifest.language, [...translations.keys()], locale);
  const entry = language ? translations.get(language) : undefined;
  const text = entry?.translation ?? manifest;
  return {
    id: manifest.id,
    version: manifest.version,
    order: manifest.order,
    isDefault: manifest.default === true,
    name: text.name,
    summary: text.summary,
    purpose: entry?.instructions ?? instructions,
    icon: manifest.icon ?? null,
    color: manifest.color ?? null,
    accepts: [...manifest.accepts],
    starters: [...text.starters],
    skills: [...manifest.skills],
    needs: [...manifest.needs],
    asksOutputLanguage: manifest.asksOutputLanguage,
  };
}

export type BotDefinitionSource = () => Promise<Awaited<ReturnType<typeof loadBotDefinitions>>>;

/** 随应用分发的那一份；找不到目录时一个内置 bot 也没有，功能照常。 */
export function builtinBotDefinitions(dir: string | null = resolveBuiltinBotsDir()): BotDefinitionSource {
  return async () => (dir ? loadBotDefinitions(dir) : { definitions: [], problems: [{ dir: 'bots', message: 'not found' }] });
}

/** 这次运行认得的内置 bot。查询都按此刻的界面语言。 */
export class BotDefinitions {
  readonly #source: BotDefinitionSource;
  readonly #log: Logger;
  #loaded: LoadedBotDefinition[] = [];

  constructor(source: BotDefinitionSource, log: Logger) {
    this.#source = source;
    this.#log = log;
  }

  async load(): Promise<void> {
    const { definitions, problems } = await this.#source();
    for (const { dir, message } of problems) this.#log.warn('Skipped a built-in bot', { dir, message });
    this.#loaded = [...definitions].sort((a, b) => Number(b.manifest.default ?? false) - Number(a.manifest.default ?? false) || a.manifest.order - b.manifest.order || a.manifest.id.localeCompare(b.manifest.id));
  }

  /** 默认 bot 第一，其余按清单的顺序。 */
  list(): BotDefinition[] {
    const locale = getLocale();
    return this.#loaded.map((d) => localizeDefinition(d, locale));
  }

  get(id: string): BotDefinition | undefined {
    const loaded = this.#loaded.find((d) => d.manifest.id === id);
    return loaded && localizeDefinition(loaded, getLocale());
  }

  default(): BotDefinition | undefined {
    const loaded = this.#loaded.find((d) => d.manifest.default);
    return loaded && localizeDefinition(loaded, getLocale());
  }

  /** 第一次用时就启用的那几个。 */
  enabledByDefault(): string[] {
    return this.#loaded.flatMap((d) => (d.manifest.enabledByDefault ? [d.manifest.id] : []));
  }
}

type DefinitionFields = Pick<Channel, BotDefinitionField>;

/**
 * 用户改了哪几个字段（之后不再跟随定义）：这次写到的字段按「和定义一不一样」重算，改回一样就又跟随；没写到的照旧。
 */
export function customizedAfter(definition: DefinitionFields, fields: DefinitionFields, before: readonly BotDefinitionField[], written: readonly BotDefinitionField[]): BotDefinitionField[] {
  return BOT_DEFINITION_FIELDS.filter((field) => (written.includes(field) ? fields[field] !== definition[field] : before.includes(field)));
}

/** 没改过的字段换成定义此刻的内容（应用升级、换了界面语言）；一样时返回原来那个对象。`updatedAt` 不动：这不是用户的动静。 */
export function followDefinition(channel: Channel, definition: BotDefinition): Channel {
  if (!channel.definition || channel.definition.id !== definition.id) return channel;
  const { customized, version } = channel.definition;
  const changed: Partial<Channel> = {};
  for (const field of BOT_DEFINITION_FIELDS) {
    if (!customized.includes(field) && channel[field] !== definition[field]) Object.assign(changed, { [field]: definition[field] });
  }
  if (version !== definition.version) changed.definition = { id: definition.id, version: definition.version, customized };
  return Object.keys(changed).length ? { ...channel, ...changed } : channel;
}
