// 随应用带的 Open Artifacts 运行时（docs/design/artifacts §2）：从 `@openartifactsai/cli` 的包目录裁出只含 BaoCut 提供的类型的一份。
// 类型表与 Runtime 声明用的是同一份（`OFFERED_TYPES`），改了那边，这边跟着变。

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { packRuntime } from '@openartifactsai/harness-kit';
import { OFFERED_TYPES } from '../../../packages/runtime-core/src/artifacts/artifact-texts.ts';

const FILES = ['package.json', 'scripts/open-artifacts.mjs', 'vendor/open-artifacts.mjs', 'vendor/runtime.json', 'LICENSE', 'NOTICE'];

/** `from` 里缺什么，返回说明；都在时是空数组。 */
export function missingOpenArtifactsFiles(from) {
  return FILES.filter((file) => !existsSync(path.join(from, file)));
}

/** 裁一份到 `to`（新的或空的目录），返回 `{ version, types, left, bytes, sourceBytes }`。提供的类型在上游已经没有时抛错。 */
export function packOpenArtifacts(from, to) {
  const packed = packRuntime({ from, to, types: OFFERED_TYPES });
  const problems = openArtifactsProblems(to);
  if (problems.length > 0) throw new Error(`The packed Open Artifacts runtime is not what BaoCut offers:\n- ${problems.join('\n- ')}`);
  return packed;
}

/** 核对一份裁好的运行时：文件齐全，带的类型与 BaoCut 提供的正好一样。返回问题列表。 */
export function openArtifactsProblems(dir) {
  const missing = missingOpenArtifactsFiles(dir);
  if (missing.length > 0) return missing.map((file) => `missing ${file}`);
  const { types } = JSON.parse(readFileSync(path.join(dir, 'vendor/runtime.json'), 'utf8'));
  const has = Array.isArray(types) ? types : null;
  if (!has) return ['vendor/runtime.json lists no types: it is the whole package, not a packed one'];
  return [
    ...OFFERED_TYPES.filter((type) => !has.includes(type)).map((type) => `type ${type} is offered but not in the package`),
    ...has.filter((type) => !OFFERED_TYPES.includes(type)).map((type) => `type ${type} is in the package but not offered`),
  ];
}
