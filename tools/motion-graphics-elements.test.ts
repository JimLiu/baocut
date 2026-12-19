import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inspectBundle } from '@baocut/code-runtime';
import { validateTemplate } from '../skills/baocut/built-in-skills/motion-graphics/scripts/instantiate-element.mjs';

const skill = fileURLToPath(new URL('../skills/baocut/built-in-skills/motion-graphics/', import.meta.url));
const script = path.join(skill, 'scripts/instantiate-element.mjs');
const example = path.join(skill, 'examples/now-playing');
const sample = JSON.parse(fs.readFileSync(path.join(example, 'template.json'), 'utf8'));
const song = { title: 'Sí, "Luz"\n</script>', artist: 'Sol', album: 'Tierra', artwork: './my art.png' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

describe('reusable motion graphics', () => {
  let cwd: string;
  beforeEach(() => {
    cwd = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-mg-element-')));
    fs.mkdirSync(path.join(cwd, 'input'));
    fs.writeFileSync(path.join(cwd, 'input/my art.png'), png);
  });
  afterEach(() => fs.rmSync(cwd, { recursive: true, force: true }));

  function run(out: string, data: object, template = example) {
    fs.writeFileSync(path.join(cwd, 'input/song.json'), JSON.stringify(data));
    return spawnSync(process.execPath, [
      script, '--template', template, '--values', 'input/song.json', '--out', out, '--width', '1280', '--height', '720', '--fps', '30000/1001',
    ], { cwd, encoding: 'utf8' });
  }
  const read = (file: string) => fs.readFileSync(path.join(cwd, file), 'utf8');

  it('generates a separate source bundle for each song and preserves the last successful revision', () => {
    const first = run('cards/first', song);
    expect(first.status, first.stderr).toBe(0);
    expect(JSON.parse(first.stdout).path).toBe(path.join('cards', 'first'));
    const data = read('cards/first/data.js');
    expect(data).not.toContain('</script>');
    expect(JSON.parse(data.match(/^window\.ELEMENT_DATA = (.+);\s*$/)![1]!)).toEqual({
      ...song, artwork: 'assets/inputs/1.png', accentColor: sample.fields.accentColor.default, duration: 8,
    });
    expect(fs.readFileSync(path.join(cwd, 'cards/first/assets/inputs/1.png'))).toEqual(png);
    expect(fs.existsSync(path.join(cwd, 'cards/first/template.json'))).toBe(false);
    expect(run('cards/first', { ...song, title: 'New' }).status).toBe(1);
    const second = run('cards/second', { ...song, title: 'New', duration: 4.25 });
    expect(second.status, second.stderr).toBe(0);
    expect(read('cards/first/data.js')).toBe(data);
    expect(read('cards/second/data.js')).toContain('"duration":4.25');
    const entry = read('cards/second/index.html');
    for (const attribute of ['data-width="1280"', 'data-height="720"', 'data-fps="29.97', 'data-duration="4.25"'])
      expect(entry).toContain(attribute);
    expect(fs.existsSync(path.join(example, 'bundle/data.js'))).toBe(false);
  });

  it('requires exactly one of a typed default and required: true', () => {
    expect(validateTemplate(sample)).toBe(sample);
    for (const spec of [
      { type: 'text' }, { type: 'image', default: 'file.jpg' }, { type: 'text', required: true, default: '' },
      { type: 'number', required: true, extra: true }, { type: 'color', default: '#abc' },
    ]) expect(() => validateTemplate({ ...sample, fields: { test: spec } })).toThrow();
    expect(() => validateTemplate({ ...sample, extra: 1 })).toThrow();
  });

  it('imports a label containing a URL as literal text without introducing a network dependency', async () => {
    const title = 'Tour dates at https://example.org';
    const result = run('card', { ...song, title });
    expect(result.status, result.stderr).toBe(0);
    const bundle = await inspectBundle(path.join(cwd, 'card'), { stagingDir: path.join(cwd, 'published') });
    expect(bundle.networkReferences).toEqual([]);
    expect(bundle.manifest.output.alpha).toBe(true);
    expect(JSON.parse(read('card/data.js').match(/^window\.ELEMENT_DATA = (.+);\s*$/)![1]!).title).toBe(title);
  });

  it('keeps local assets and the original duration of a template without a duration field', () => {
    fs.mkdirSync(path.join(cwd, 'score/bundle/styles'), { recursive: true });
    const template = { format: sample.format, description: 'Score', fields: { points: { type: 'number', default: 0 } } };
    fs.writeFileSync(path.join(cwd, 'score/template.json'), JSON.stringify(template));
    fs.writeFileSync(path.join(cwd, 'score/bundle/styles/card.css'), 'body { margin: 0; }');
    fs.writeFileSync(path.join(cwd, 'score/bundle/index.html'), [
      '<div data-composition-id="score" data-width="1920" data-height="1080" data-fps="30" data-duration="3"></div>',
      '<script src="./data.js"></script>',
    ].join('\n'));
    const result = run('score-v1', {}, 'score');
    expect(result.status, result.stderr).toBe(0);
    expect(read('score-v1/data.js')).toContain('{"points":0}');
    expect(read('score-v1/index.html')).toContain('data-duration="3"');
    expect(read('score-v1/styles/card.css')).toBe('body { margin: 0; }');
  });

  it('fails before creating output on bad metadata, missing images or image paths outside the input folder', () => {
    fs.writeFileSync(path.join(cwd, 'private.png'), png);
    for (const changes of [
      { title: undefined }, { unexpected: true }, { duration: -1 }, { duration: 0.01 }, { artist: false }, { accentColor: '#1' },
      { artwork: '../private.png' }, { artwork: '..\\private.png' }, { artwork: 'C:\\private.png' }, { artwork: 'missing.png' },
    ]) {
      const result = run('bad', { ...song, ...changes });
      expect(result.status).toBe(1);
      expect(fs.existsSync(path.join(cwd, 'bad'))).toBe(false);
    }
  });

  it('rejects published files, links, protected video paths and writes into the template', () => {
    fs.cpSync(example, path.join(cwd, 'design'), { recursive: true });
    fs.writeFileSync(path.join(cwd, 'design/bundle/data.js'), 'old');
    expect(run('out', song, 'design').stderr).toContain('Unexpected template file');
    fs.unlinkSync(path.join(cwd, 'design/bundle/data.js'));
    expect(run('design/out', song, 'design').stderr).toContain('source template');
    fs.mkdirSync(path.join(cwd, 'video'));
    fs.writeFileSync(path.join(cwd, 'video/video.db'), '');
    expect(run('video/out', song).status).toBe(1);
    expect(run('.bcut/out', song).status).toBe(1);
    expect(run('video.db', song).status).toBe(1);
    fs.symlinkSync(path.join(cwd, 'input'), path.join(cwd, 'design/bundle/link'), 'junction');
    expect(run('out', song, 'design').status).toBe(1);
    expect(fs.existsSync(path.join(cwd, 'out'))).toBe(false);
  });
});
