import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ElementStore } from './element-store.ts';

const sample = fileURLToPath(new URL('../../../../skills/baocut/built-in-skills/motion-graphics/examples/now-playing/', import.meta.url));
let work: string;
let source: string;
let store: ElementStore;

beforeEach(async () => {
  work = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-elements-')));
  source = path.join(work, 'card');
  await fs.cp(sample, source, { recursive: true });
  store = new ElementStore(path.join(work, 'home'));
});

afterEach(() => fs.rm(work, { recursive: true, force: true }));

const save = async () => (await store.prepareSave(work, './card/', 'Tour')).commit();
const copy = async (id: string, dest = 'copies/tour') => (await store.prepareCopy(work, dest, id)).commit();

describe('reusable element store', () => {
  it('persists the real sample, lists it after a restart and copies independent, retryable snapshots', async () => {
    const [a, b] = await Promise.all([save(), save()]);
    expect([a.reused, b.reused].sort()).toEqual([false, true]);
    expect(a.id).toBe(b.id);
    store = new ElementStore(path.join(work, 'home'));
    await expect(store.list('TOU')).resolves.toMatchObject({ elements: [{ id: a.id, fields: expect.arrayContaining(['artwork']) }] });
    await expect(store.list('absent')).resolves.toEqual({ elements: [] });
    await expect(copy(a.id, 'copies\\tour')).resolves.toMatchObject({ reused: false, path: path.join('copies', 'tour') });
    await expect(copy(a.id)).resolves.toMatchObject({ reused: true });
    const old = path.join(work, 'copies/tour/bundle/index.html');
    await fs.appendFile(old, 'changed');
    await expect(copy(a.id)).rejects.toMatchObject({ code: 'PATH_EXISTS' });
    await expect(fs.readFile(old, 'utf8')).resolves.toMatch(/changed$/);
    await fs.appendFile(path.join(source, 'bundle/index.html'), 'other');
    await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_NAME_CONFLICT' });
    await copy(a.id, 'new');
    expect(await fs.readFile(path.join(work, 'new/bundle/index.html'))).toEqual(await fs.readFile(path.join(sample, 'bundle/index.html')));
  });

  it('checks the files again after approval and refuses changes to a stored copy', async () => {
    const plan = await store.prepareSave(work, 'card', 'Tour');
    await fs.appendFile(path.join(source, 'bundle/index.html'), ' ');
    await expect(plan.commit()).rejects.toMatchObject({ code: 'ELEMENT_CHANGED' });
    expect(await store.list()).toEqual({ elements: [] });
    const { id } = await save();
    const pending = await store.prepareCopy(work, 'out', id);
    await fs.appendFile(path.join(work, 'home/element-templates', id, 'source/bundle/index.html'), ' ');
    await expect(pending.commit()).rejects.toMatchObject({ code: 'ELEMENT_CHANGED' });
    await expect(fs.stat(path.join(work, 'out'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('rejects path traversal, hidden bookkeeping and video directories on both platforms', async () => {
    const { id } = await save();
    for (const dest of ['../card', '/card', 'C:\\card', '\\\\server\\share', 'dir\\..\\card', '.bcut/card', 'dir/.BCUT/card', 'VIDEO.DB', 'video.lock']) {
      await expect(copy(id, dest)).rejects.toMatchObject({ code: expect.stringMatching(/^PATH_/) });
    }
    await expect(copy('../admin')).rejects.toMatchObject({ code: 'ELEMENT_NOT_FOUND' });
    await fs.mkdir(path.join(work, 'video'));
    await fs.writeFile(path.join(work, 'video/video.db'), '');
    await expect(copy(id, 'video/card')).rejects.toMatchObject({ code: 'PATH_INSIDE_VIDEO' });
    await expect(store.prepareSave(work, 'video', 'Test')).rejects.toMatchObject({ code: 'PATH_INSIDE_VIDEO' });
  });

  it('refuses links in templates and links introduced while approval is pending', async () => {
    const { id } = await save();
    const pending = await store.prepareCopy(work, 'linked/new', id);
    await fs.symlink(source, path.join(work, 'linked'), 'junction');
    await expect(pending.commit()).rejects.toMatchObject({ code: 'PATH_IS_SYMLINK' });
    await fs.symlink(work, path.join(source, 'bundle/link'), 'junction');
    await expect(save()).rejects.toMatchObject({ code: 'BUNDLE_SYMLINK' });
  });

  it.each(['data.js', 'assets/inputs/song.png', 'bundle.manifest.json', 'files.manifest.json'])('keeps %s out of reusable templates', async (file) => {
    const target = path.join(source, 'bundle', file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, 'private');
    await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_INVALID' });
  });

  it('rejects even an empty input directory that would block instantiation', async () => {
    await fs.mkdir(path.join(source, 'bundle/assets/inputs'), { recursive: true });
    await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_INVALID' });
  });

  it('rejects undeclared formats, unsafe fields, mismatched defaults and URLs without writing to the store', async () => {
    const manifest = path.join(source, 'template.json');
    const original = JSON.parse(await fs.readFile(manifest, 'utf8'));
    for (const fields of [{}, { constructor: { type: 'text', required: true } }, { duration: { type: 'number', default: 0 } },
      { cover: { type: 'image', default: 'cover.jpg' } }, { accent: { type: 'color', default: '#aaa' } }]) {
      await fs.writeFile(manifest, JSON.stringify({ ...original, fields }));
      await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_INVALID' });
    }
    await fs.writeFile(manifest, JSON.stringify({ ...original, format: 'other' }));
    await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_INVALID' });
    await fs.writeFile(manifest, JSON.stringify(original));
    await fs.appendFile(path.join(source, 'bundle/index.html'), '<img src="https://example.invalid/song.jpg">');
    await expect(save()).rejects.toMatchObject({ code: 'ELEMENT_INVALID' });
    expect(await store.list()).toEqual({ elements: [] });
  });
});
