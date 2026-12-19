#!/usr/bin/env node
// Run from the project folder. Only copy bytes and write JSON data; never import or run template code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const usage = 'node instantiate-element.mjs --template DIR --values FILE.json --out NEW_DIR [--width PX --height PX --fps RATE]';
const record = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function checkValue(name, type, value) {
  if (type === 'number') assert(Number.isFinite(value), `${name} must be a finite number`);
  else assert(typeof value === 'string', `${name} must be a string`);
  if (type === 'color') assert(/^#[\da-f]{6}$/i.test(value), `${name} must be a #RRGGBB color`);
  if (name === 'duration') assert(value > 0 && value <= 3600, 'duration must be in (0, 3600] seconds');
}

export function validateTemplate(t) {
  assert(t?.format === 'baocut.element-template/1' && Object.keys(t).length === 3, 'Invalid element template');
  assert(typeof t.description === 'string' && t.description.trim() && t.description.length <= 500, 'Invalid template description');
  assert(record(t.fields) && Object.keys(t.fields).length >= 1 && Object.keys(t.fields).length <= 64, 'Expected 1 to 64 fields');
  for (const [name, field] of Object.entries(t.fields)) {
    assert(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(name) && !['constructor', 'prototype'].includes(name), `Invalid field name: ${name}`);
    assert(record(field) && ['text', 'color', 'number', 'image'].includes(field.type), `Invalid field type for ${name}`);
    if (name === 'duration') assert(field.type === 'number', 'duration must have type number');
    assert(Object.keys(field).length === 2 && (field.required === true || Object.hasOwn(field, 'default')),
      `${name} needs either required: true or a default`);
    if (field.type === 'image') assert(field.required === true, `${name} requires a local image`);
    if (Object.hasOwn(field, 'default')) checkValue(name, field.type, field.default);
  }
  return t;
}

function readText(file, maxBytes = 64 * 1024 * 1024) {
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && stat.size <= maxBytes, `Expected a regular file up to ${maxBytes} bytes: ${file}`);
  return fs.readFileSync(file, 'utf8');
}

function imageFile(folder, value) {
  const parts = value.split(/[\\/]/).filter((part) => part !== '.');
  assert(parts.every((part) => part && !/[:\0]|[ .]$/.test(part)), 'Use an image path relative to the values file');
  assert(/\.(png|jpe?g|webp|gif|avif)$/i.test(value), 'Unsupported image extension');
  let file = folder;
  for (const part of parts) {
    file = path.join(file, part);
    assert(!fs.lstatSync(file).isSymbolicLink(), 'Image paths cannot cross symbolic links');
  }
  const stat = fs.lstatSync(file);
  assert(stat.isFile() && stat.size > 0 && stat.size <= 64 * 1024 * 1024, `Expected a non-empty image up to 64 MiB: ${value}`);
  return file;
}

// Match the same first composition root read by the code-bundle inspector. Its static metadata
// has to agree with the animation even when the player has not loaded data.js yet.
function prepareHtml(html, settings) {
  const root = /<[a-zA-Z][\w-]*\b[^>]*?\sdata-composition-id\s*=[^>]*>/.exec(html)?.[0];
  assert(root, 'Missing data-composition-id');
  assert(/<script\b[^>]*\ssrc\s*=\s*["'](?:\.\/)?data\.js["']/i.test(html), 'Load data.js from the entry HTML');
  let tag = root;
  const dimensions = {};
  for (const [name, replacement] of Object.entries(settings)) {
    const pattern = new RegExp(`(\\sdata-${name}\\s*=\\s*)(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`);
    const match = pattern.exec(tag);
    assert(match, `Missing data-${name}`);
    const input = replacement ?? match[2] ?? match[3] ?? match[4];
    const ratio = name === 'fps' && /^\s*(\d+)\s*\/\s*(\d+)\s*$/.exec(input);
    const value = ratio ? Number(ratio[1]) / Number(ratio[2]) : Number(input);
    if (name === 'duration') checkValue('duration', 'number', value);
    else if (name === 'fps') assert(value > 0 && value <= 240, 'Expected fps in (0, 240]');
    else assert(Number.isInteger(value) && value >= 16 && value <= 8192, `Invalid ${name}`);
    dimensions[name] = value;
    tag = tag.replace(pattern, () => `${match[1]}"${value}"`);
  }
  assert(Math.round(dimensions.fps * dimensions.duration) >= 1, 'The card must last at least one frame');
  return html.replace(root, () => tag);
}

// Never copy a previous instance's files, a published manifest or a link to anything outside the template.
function collectStaticFiles(dir, files, prefix = '') {
  assert(fs.lstatSync(dir).isDirectory(), `Expected a regular directory: ${dir}`);
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix + entry.name;
    const source = path.join(dir, entry.name);
    const reserved = /^(?:assets\/inputs|data\.js|bundle\.manifest\.json|files\.manifest\.json|verification\.json|build\.recipe\.json|dependency\.lock)$/i;
    assert(!entry.name.startsWith('.') && entry.name !== 'node_modules' && !/[\\:]/.test(rel) && !reserved.test(rel), `Unexpected template file: ${rel}`);
    if (entry.isDirectory()) collectStaticFiles(source, files, rel + '/');
    else {
      assert(entry.isFile(), `Expected a regular file: ${rel}`);
      if (rel !== 'index.html') files.set(rel, source);
    }
  }
}

function createOutput(out, template) {
  let current = process.cwd();
  const fromTemplate = path.relative(template, out);
  assert(path.isAbsolute(fromTemplate) || fromTemplate.split(path.sep)[0] === '..', 'Do not write inside the source template');
  const rel = path.relative(current, out);
  assert(rel && !path.isAbsolute(rel), 'Output must be inside the working directory');
  for (const part of rel.split(path.sep)) {
    assert(!/[:\0]|[ .]$/.test(part), 'Output must be inside the working directory');
    assert(!['.bcut', 'video.db', 'video.lock'].includes(part.toLowerCase()) && !fs.existsSync(path.join(current, 'video.db')),
      'Do not write inside a video or use reserved project paths');
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    assert(!stat || stat.isDirectory(), `Expected a regular directory: ${current}`);
    assert(!stat || fs.realpathSync(current) !== template, 'Do not write inside the source template');
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(out); // Exclusive. The agent must choose a fresh directory for each revision.
}

export function instantiateElement({ template, values, out: output, width, height, fps }) {
  const dir = fs.realpathSync(template);
  const out = path.resolve(output);
  const { fields } = validateTemplate(JSON.parse(readText(path.join(dir, 'template.json'), 64 * 1024)));
  const supplied = JSON.parse(readText(values));
  assert(record(supplied), 'Expected a JSON object of field values');
  for (const key of Object.keys(supplied)) assert(Object.hasOwn(fields, key), `Unknown field: ${key}`);
  const files = new Map();
  const data = Object.create(null);
  for (const [name, field] of Object.entries(fields)) {
    const value = Object.hasOwn(supplied, name) ? supplied[name] : field.default;
    assert(value !== undefined, `Missing required field: ${name}`);
    checkValue(name, field.type, value);
    if (field.type === 'image') {
      const source = imageFile(path.dirname(values), value);
      const rel = `assets/inputs/${files.size + 1}${path.extname(source).toLowerCase()}`;
      files.set(rel, source);
      data[name] = rel;
    } else data[name] = value;
  }

  const bundle = path.join(dir, 'bundle');
  collectStaticFiles(bundle, files);
  const html = prepareHtml(readText(path.join(bundle, 'index.html')), { width, height, fps, duration: data.duration });
  createOutput(out, dir);
  try {
    for (const [rel, source] of files) {
      const target = path.join(out, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    }
    fs.writeFileSync(path.join(out, 'index.html'), html, { flag: 'wx' });
    // Literal labels may contain a URL. Keep it data, separate from the bundle's own resource references.
    const json = JSON.stringify(data).replaceAll('<', '\\u003c').replaceAll('://', ':\\/\\/');
    fs.writeFileSync(path.join(out, 'data.js'), `window.ELEMENT_DATA = ${json};\n`, { flag: 'wx' });
  } catch (error) {
    fs.rmSync(out, { recursive: true, force: true });
    throw error;
  }
  return { path: path.relative(process.cwd(), out), fields: Object.keys(data) };
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const options = Object.fromEntries(['template', 'values', 'out', 'width', 'height', 'fps'].map((key) => [key, { type: 'string' }]));
    const { values } = parseArgs({ options: { ...options, help: { type: 'boolean' } } });
    if (values.help) console.log(usage);
    else {
      assert(values.template && values.values && values.out, usage);
      console.log(JSON.stringify(instantiateElement(values)));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
