const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {build} = require('esbuild');
const root = path.resolve(__dirname, '..');
const pkg = path.resolve(root, '../../packages/protocol');
const publicI18n = path.join(pkg, JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')).exports['./i18n']);
test('the subagent catalog covers all shipping locales, switches live and falls back to English', async () => {
  const result = await build({stdin: {contents: "import {M, configure} from './app/subagent-copy.ts'; import {LOCALES} from '@baocut/protocol/i18n'; globalThis.COPY = {M, configure, LOCALES};", resolveDir: root},
    bundle: true, write: false, format: 'iife', platform: 'browser', alias: {'@baocut/protocol/i18n': publicI18n}});
  const context = vm.createContext({});
  vm.runInContext(result.outputFiles[0].text, context);
  const {M, configure, LOCALES} = context.COPY;
  configure('en'); const english = Object.fromEntries(Object.keys(M).map(key => [key, M[key]]));
  assert.equal(LOCALES.length, 15);
  for (const locale of LOCALES) {
    configure(locale);
    for (const key of Object.keys(english)) assert.ok(typeof M[key] === 'string' && M[key].trim(), `${locale}/${key}`);
  }
  configure('zh-Hant'); assert.equal(M.title, '子智慧體');
  configure('ja-JP'); assert.equal(M.title, 'サブエージェント');
  configure('xx-unknown'); assert.equal(M.title, english.title);
  configure('zh-Hans'); assert.equal(M.title, '子智能体');
  configure('en'); assert.equal(M.title, english.title);
});
test('the inspector and its locale bundle stay out of the editor-only Web entry', () => {
  const web = fs.readFileSync(path.join(root, 'build/entries/web.html'), 'utf8');
  assert.ok(!/subagent-copy|model-subagents|agent-subagents/.test(web));
});
