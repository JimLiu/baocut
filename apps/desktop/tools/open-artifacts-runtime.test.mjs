import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runtimeInfo } from '@openartifactsai/harness-kit';
import { missingOpenArtifactsFiles, openArtifactsProblems, packOpenArtifacts } from './open-artifacts-runtime.mjs';

const CLI = fileURLToPath(new URL('../../../node_modules/@openartifactsai/cli', import.meta.url));
const root = mkdtempSync(path.join(tmpdir(), 'baocut-open-artifacts-'));
after(() => rmSync(root, { recursive: true, force: true }));

test('裁出的运行时只含 BaoCut 提供的类型，没有动画，版本与原包一样', () => {
  const to = path.join(root, 'packed');
  const packed = packOpenArtifacts(CLI, to);
  assert.deepEqual(packed.left, ['motion']);
  assert.ok(packed.bytes < packed.sourceBytes);
  assert.deepEqual(openArtifactsProblems(to), []);
  assert.equal(runtimeInfo(to).version, runtimeInfo(CLI).version);
  assert.ok(existsSync(path.join(to, 'vendor/artifact-types/docs/SKILL.md')));
  assert.ok(!existsSync(path.join(to, 'vendor/artifact-types/motion/SKILL.md')));
});

test('没裁过的整包、少了类型或文件的包都核对不过', () => {
  assert.match(openArtifactsProblems(CLI)[0], /whole package/);
  const broken = path.join(root, 'broken');
  cpSync(path.join(root, 'packed'), broken, { recursive: true });
  writeFileSync(path.join(broken, 'vendor/runtime.json'), JSON.stringify({ version: '0.0.0', types: ['docs', 'motion'] }));
  const problems = openArtifactsProblems(broken);
  assert.ok(problems.includes('type slides is offered but not in the package'));
  assert.ok(problems.includes('type motion is in the package but not offered'));
  rmSync(path.join(broken, 'LICENSE'));
  assert.deepEqual(openArtifactsProblems(broken), ['missing LICENSE']);
  assert.deepEqual(missingOpenArtifactsFiles(CLI), []);
});
