const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const {buildSync} = require('esbuild');
const root = path.resolve(__dirname, '..');
test('all shipping catalogs are complete, live, and fall back to English; Web excludes the workflow', () => {
  const protocol = path.resolve(root, '../../packages/protocol');
  const entry = JSON.parse(fs.readFileSync(path.join(protocol, 'package.json'))).exports['./i18n'];
  const result = buildSync({stdin: {contents: "import * as copy from './app/subtitle-workbench-copy.ts'; globalThis.copy = copy;", resolveDir: root}, bundle: true, write: false, format: 'iife', alias: {'@baocut/protocol/i18n': path.resolve(protocol, entry)}});
  const ctx = {Intl}; vm.createContext(ctx);vm.runInContext(result.outputFiles[0].text, ctx);
  const {COPY, LOCALES, setLocale} = ctx.copy;
  setLocale('en');const english = COPY.batch;
  assert.equal(LOCALES.length, 15);
  for (const locale of LOCALES) {
    const file = path.join(root, 'app', 'subtitle-workbench-copy' + (locale === 'en' ? '' : '.' + locale) + '.ts');
    const source = fs.readFileSync(file, 'utf8');
    for (const key of Object.keys(COPY)) assert.ok(source.includes('"' + key + '"'), locale + ':' + key);
    setLocale(locale);assert.ok(COPY.batch && COPY.demo && COPY.consent);
    if (locale !== 'en') assert.notEqual(COPY.batch, english);
  }
  setLocale('zz');assert.equal(COPY.batch, english);
  const web = fs.readFileSync(path.join(root, 'build/entries/web.html'), 'utf8');
  assert.doesNotMatch(web, /subtitle-workbench/);
});
