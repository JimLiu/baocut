// i18n-ignore-file: Internal errors returned to agent tools.
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { CodeBundleError, computeContentHash, listBundleFiles, readRootAttributes, scanNetworkReferences } from '@baocut/code-runtime';
import { refuseVideoDirectory } from '../agent-tools/artifact-save.ts';
import { ToolError } from '../agent-tools/tool-catalog.ts';

const idPattern = /^el_[0-9a-f]{24}$/;
const generatedFile = /^(?:data\.js|bundle\.manifest\.json|files\.manifest\.json|verification\.json|build\.recipe\.json|dependency\.lock)$/i;
const nameSchema = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]+$/u);
const keySchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).refine((key) => key !== 'constructor' && key !== 'prototype');
const field = z.union([
  z.strictObject({ type: z.enum(['text', 'image', 'color', 'number']), required: z.literal(true) }),
  z.strictObject({ type: z.literal('text'), default: z.string() }),
  z.strictObject({ type: z.literal('color'), default: z.string().regex(/^#[0-9a-f]{6}$/i) }),
  z.strictObject({ type: z.literal('number'), default: z.number() }),
]);
const description = z.string().max(500).trim().min(1);
const template = z.strictObject({
  format: z.literal('baocut.element-template/1'),
  description,
  fields: z.record(keySchema, field).refine((fields) => {
    const count = Object.keys(fields).length;
    const d = fields.duration;
    return count > 0 && count <= 64 && (!d || (d.type === 'number' && (!('default' in d) || (d.default > 0 && d.default <= 3600))));
  }),
});

const summarySchema = z.strictObject({
  id: z.string().regex(idPattern),
  name: nameSchema,
  description,
  fields: z.array(keySchema).min(1).max(64),
  contentHash: z.string().regex(/^sha256-[0-9a-f]{64}$/),
});
export type ElementSummary = z.infer<typeof summarySchema>;

function idFor(name: string): string {
  return 'el_' + createHash('sha256').update(name.normalize('NFC')).digest('hex').slice(0, 24);
}

async function stat(file: string) {
  return fs.lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function directory(dir: string): Promise<boolean> {
  const info = await stat(dir);
  if (!info) return false;
  if (info.isSymbolicLink()) throw new ToolError('PATH_IS_SYMLINK', 'Template paths cannot cross symbolic links.');
  if (!info.isDirectory()) throw new ToolError('INVALID_PATH', 'Expected a directory.');
  return true;
}

// Resolve each component again after approval, including the previously missing tail of a copy destination.
async function workspaceDirectory(root: string, relative: string): Promise<string> {
  const parts = relative.split(/[\\/]/).filter((part) => part && part !== '.');
  if (!parts.length || /^[\\/]/.test(relative) || parts.some((part) => part === '..' || /[:\p{Cc}]|[ .]$/u.test(part)))
    throw new ToolError('PATH_OUTSIDE_WORKSPACE', 'Use a path relative to the working directory without .. or a drive prefix.');
  const base = await fs.realpath(root);
  let dir = base;
  for (const part of parts) {
    if (['.bcut', 'video.db', 'video.lock'].includes(part.toLowerCase()))
      throw new ToolError('PATH_INSIDE_VIDEO', 'Cannot use a reserved video or project path.');
    dir = path.join(dir, part);
    await directory(dir);
  }
  await refuseVideoDirectory(base, dir, []);
  return dir;
}

function invalid(reason: string): never {
  throw new ToolError('ELEMENT_INVALID', reason);
}

async function readJson(file: string) {
  const info = await stat(file);
  if (!info?.isFile() || info.size > 64 * 1024) invalid('Expected a regular JSON file up to 64 KiB.');
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as unknown;
  } catch (error) {
    if (error instanceof SyntaxError) invalid('Invalid JSON in ' + path.basename(file));
    throw error;
  }
}

// Only inspect bytes here. Neither saving nor copying executes any code from the template.
async function inspect(dir: string, name: string): Promise<ElementSummary> {
  if (!(await directory(dir))) throw new ToolError('ELEMENT_NOT_FOUND', 'The template directory does not exist.');
  const names = await fs.readdir(dir);
  if (names.length !== 2 || !names.includes('bundle') || !names.includes('template.json'))
    invalid('The template directory must contain only template.json and bundle/.');
  const result = template.safeParse(await readJson(path.join(dir, 'template.json')));
  if (!result.success) invalid('Invalid template.json: ' + result.error.issues.map((v) => v.path.join('.') + ' ' + v.message).join(', '));
  const entries = await listBundleFiles(dir).catch((error: unknown) => {
    if (error instanceof CodeBundleError) throw new ToolError(error.code, error.message);
    throw error;
  });
  if (!entries.some((f) => f.path === 'bundle/index.html')) invalid('Missing bundle/index.html.');
  // listBundleFiles omits empty directories. A reserved directory would still block instantiation.
  const bundle = path.join(dir, 'bundle');
  for (const child of await fs.readdir(bundle, { withFileTypes: true })) {
    if (generatedFile.test(child.name)) invalid('Remove generated inputs and published manifests before saving.');
    if (child.name.toLowerCase() === 'assets' && (!child.isDirectory() ||
      (await fs.readdir(path.join(bundle, child.name))).some((part) => part.toLowerCase() === 'inputs')))
      invalid('Keep assets/inputs out of the reusable template.');
  }
  if (entries.some((f) => /[\\:]/.test(f.path))) invalid('Use portable file names in templates.');
  const html = await fs.readFile(path.join(bundle, 'index.html'), 'utf8');
  const root = readRootAttributes(html);
  if (!root.compositionId || !root.width || !root.height || !root.durationSeconds || !root.fps ||
    !/<script\b[^>]*\ssrc\s*=\s*["'](?:\.\/)?data\.js["']/i.test(html))
    invalid('Set the composition id, dimensions, fps and duration in index.html and load data.js by relative path.');
  if ((await scanNetworkReferences(dir, entries)).length) invalid('Templates must use offline files only.');
  return {
    id: idFor(name),
    name,
    description: result.data.description,
    fields: Object.keys(result.data.fields),
    contentHash: computeContentHash(entries),
  };
}

function checkHash(summary: ElementSummary, expected: ElementSummary) {
  if (summary.contentHash !== expected.contentHash) throw new ToolError('ELEMENT_CHANGED', 'Template contents changed. Check the source and retry.');
}

// Staging and destination are siblings. A conflicting save or copy never merges two trees.
async function publish(source: string, target: string, summary: ElementSummary, saving: boolean): Promise<boolean> {
  const checkExisting = async () => {
    if (!(await directory(target))) return false;
    const existing = await inspect(saving ? path.join(target, 'source') : target, summary.name);
    if (existing.contentHash !== summary.contentHash)
      throw new ToolError(saving ? 'ELEMENT_NAME_CONFLICT' : 'PATH_EXISTS', saving ? 'Choose a different template name.' : 'Choose a new destination.');
    return true;
  };
  if (await checkExisting()) return true;
  const parent = path.dirname(target);
  await fs.mkdir(parent, { recursive: true });
  const stage = await fs.mkdtemp(path.join(parent, '.element-'));
  try {
    const copy = path.join(stage, 'source');
    await fs.cp(source, copy, { recursive: true, force: false, errorOnExist: true });
    checkHash(await inspect(copy, summary.name), summary);
    if (saving) await fs.writeFile(path.join(stage, 'summary.json'), JSON.stringify(summary));
    if (await checkExisting()) return true;
    try {
      await fs.rename(saving ? stage : copy, target);
    } catch (error) {
      if (await checkExisting()) return true;
      throw error;
    }
    return false;
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}

/** Immutable, per-Runtime-Home source templates. Only summaries are read when listing. */
export class ElementStore {
  readonly #dir: string;

  constructor(home: string) {
    this.#dir = path.join(home, 'element-templates');
  }

  async #summary(id: string): Promise<ElementSummary> {
    if (!idPattern.test(id) || !(await directory(this.#dir)) || !(await directory(path.join(this.#dir, id))))
      throw new ToolError('ELEMENT_NOT_FOUND', 'Use an id from elements_list.');
    const parsed = summarySchema.safeParse(await readJson(path.join(this.#dir, id, 'summary.json')));
    if (!parsed.success || parsed.data.id !== id || idFor(parsed.data.name) !== id) invalid('Invalid stored template summary.');
    return parsed.data;
  }

  async list(query?: string) {
    const elements: ElementSummary[] = [];
    if (await directory(this.#dir)) {
      const needle = query?.normalize('NFC').toLowerCase();
      for (const id of await fs.readdir(this.#dir)) {
        if (!idPattern.test(id)) continue;
        const entry = await this.#summary(id);
        if (!needle || [entry.name, entry.description].some((text) => text.normalize('NFC').toLowerCase().includes(needle))) elements.push(entry);
      }
      elements.sort((a, b) => a.name.localeCompare(b.name));
    }
    return { elements };
  }

  async prepareSave(root: string, relative: string, name: string) {
    const parsed = nameSchema.safeParse(name.normalize('NFC'));
    if (!parsed.success) invalid('Use a single-line template name of 1 to 200 characters.');
    const summary = await inspect(await workspaceDirectory(root, relative), parsed.data);
    return {
      summary,
      commit: async () => {
        const source = await workspaceDirectory(root, relative);
        checkHash(await inspect(source, summary.name), summary);
        await directory(this.#dir);
        const reused = await publish(source, path.join(this.#dir, summary.id), summary, true);
        return { ...summary, reused };
      },
    };
  }

  async prepareCopy(root: string, relative: string, id: string) {
    const summary = await this.#summary(id);
    await workspaceDirectory(root, relative);
    return {
      summary,
      commit: async () => {
        const target = await workspaceDirectory(root, relative);
        checkHash(await this.#summary(id), summary);
        const source = path.join(this.#dir, id, 'source');
        checkHash(await inspect(source, summary.name), summary);
        const reused = await publish(source, target, summary, false);
        return { ...summary, path: path.relative(await fs.realpath(root), target), reused };
      },
    };
  }
}
