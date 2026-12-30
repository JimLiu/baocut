import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COHERE_TRANSCRIBE_LANGUAGES, SENSEVOICE_LANGUAGES, TINYASR_LANGUAGES } from './asr-languages.ts';
import { transcribeLanguageRequired } from './audio-cpp-asr-language.ts';
import { BUILTIN_PACKAGES, catalogFamily } from './audio-cpp-catalog.ts';
import { BUNDLES, platformBundles, type BundleDefinition } from './bundle-registry.ts';
import { LocalProviderSource } from './local-source.ts';
import { MANIFEST_FILE, ModelCatalog } from './model-catalog.ts';
import { repoManifestFor } from './repo-manifests.ts';
import {
  AUDIO_CPP_TRANSCRIBE_BUNDLES,
  COHERE_TRANSCRIBE_2_BUNDLE,
  COHERE_TRANSCRIBE_2_NANO_BUNDLE,
  SENSEVOICE_SMALL_BUNDLE,
  TINYASR_BUNDLE_PREFIX,
} from './transcribe-audio-cpp-bundles.ts';

/**
 * audio.cpp 的本地识别模型包（Cohere Transcribe 2 与 Nano、SenseVoice Small、TinyASR，Model Worker 协议规范 §4.4「本地转写」）：登记、清单、在模型列表里的
 * 描述与资源估计。
 */

const GiB = 1024 ** 3;
const ids = AUDIO_CPP_TRANSCRIBE_BUNDLES.map((b) => b.bundleId);
const tiny = AUDIO_CPP_TRANSCRIBE_BUNDLES.filter((b) => b.bundleId.startsWith(TINYASR_BUNDLE_PREFIX));

describe('audio.cpp 的识别模型包', () => {
  it('都只有一个 asr 组件，不用 Model Worker 的 VAD、对齐器与说话人模型，转写由引擎按登记的模型族与文件执行', () => {
    expect(ids.slice(0, 3)).toEqual([COHERE_TRANSCRIBE_2_NANO_BUNDLE, COHERE_TRANSCRIBE_2_BUNDLE, SENSEVOICE_SMALL_BUNDLE]);
    expect(tiny.map((b) => b.bundleId)).toEqual(ids.slice(3));
    for (const def of AUDIO_CPP_TRANSCRIBE_BUNDLES) {
      expect(BUNDLES).toContain(def);
      expect(def).toMatchObject({ capability: 'transcribe', backend: 'audio-cpp', device: 'auto' });
      expect(Object.keys(def.components)).toEqual(['asr']);
      expect(def.diarization).toBeUndefined();
    }
    const familyOf = (def: BundleDefinition) => [def.components.asr!.family, def.transcription!.family, def.license!.name, def.license!.commercialUse];
    const [nano, cohere, sense] = AUDIO_CPP_TRANSCRIBE_BUNDLES;
    expect(familyOf(nano!)).toEqual(['cohere-transcribe-2', 'cohere_asr2', 'Apache-2.0', true]);
    expect(familyOf(cohere!)).toEqual(['cohere-transcribe-2', 'cohere_asr2', 'Apache-2.0', true]);
    expect(familyOf(sense!)).toEqual(['sensevoice', 'sense_asr', 'FunASR Model Open Source License v1.1', true]);
    for (const def of tiny) expect(familyOf(def), def.bundleId).toEqual(['tinyasr', 'tinyasr', 'GPL-3.0-or-later', true]);
    expect(AUDIO_CPP_TRANSCRIBE_BUNDLES.slice(0, 4).map((b) => [b.label, b.transcription!.peakBytes])).toEqual([
      ['Cohere Transcribe 2 Nano', 2 * GiB],
      ['Cohere Transcribe 2', 4 * GiB],
      ['SenseVoice Small', 3 * GiB],
      ['TinyASR Arabic', 2 * GiB],
    ]);
    // 排在别的识别模型包之后：没有装好的模型包时默认的那一个不变。
    const transcribe = BUNDLES.filter((b) => b.capability === 'transcribe').map((b) => b.bundleId);
    expect(transcribe.slice(-ids.length)).toEqual(ids);
  });

  it('TinyASR：每个包登记自己的语言，合起来是这一族的 23 种；认几种的要给语言；不认英文的包检查时不比对文字', () => {
    expect(tiny).toHaveLength(12);
    const languages = tiny.flatMap((def) => def.transcription!.languages!);
    expect([...new Set(languages)].toSorted()).toEqual([...TINYASR_LANGUAGES].toSorted());
    for (const def of tiny) {
      const pack = def.transcription!;
      expect(def.bundleId).toBe(`tinyasr-${pack.languages!.join('-')}@audio-cpp-q4`);
      expect(pack.selfTest).toEqual(
        pack.languages!.includes('en') ? { language: 'en', expected: 'one two three' } : { language: pack.languages![0], expected: null },
      );
    }
    expect(tiny.filter((def) => !transcribeLanguageRequired(def)).map((def) => def.transcription!.languages)).toEqual([['ar'], ['uz'], ['zh']]);
  });

  it('上游目录里内置的包；清单只下自己那个 GGUF，路径、大小与校验和同目录里的一致', () => {
    const builtin = Object.entries(BUILTIN_PACKAGES).filter(([, bundle]) => ids.includes(bundle));
    expect(builtin.map(([, bundle]) => bundle).toSorted()).toEqual(ids.toSorted());
    expect(catalogFamily('cohere_asr2')!.languages.toSorted()).toEqual([...COHERE_TRANSCRIBE_LANGUAGES]);
    for (const def of AUDIO_CPP_TRANSCRIBE_BUNDLES) {
      const asr = def.components.asr!;
      const manifest = repoManifestFor(asr.repo, asr.revision)!;
      expect(manifest.files.map((f) => f.path)).toEqual([def.transcription!.file]);
      expect(manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256 ?? '') && f.size === manifest.estimatedBytes)).toBe(true);
      const packageId = builtin.find(([, bundle]) => bundle === def.bundleId)![0];
      const listed = catalogFamily(def.transcription!.family)!.packages.find((p) => p.id === packageId)!;
      expect(listed, packageId).toBeDefined();
      expect(manifest.sourceRepo ?? manifest.repo).toBe(listed.repo);
      if (def.transcription!.family !== 'cohere_asr2') expect(asr.revision).toBe(listed.revision);
      expect(listed.files.map((f) => [f.size, f.sha256]), packageId).toEqual(manifest.files.map((f) => [f.size, f.sha256]));
    }
  });

  it('全平台列出（引擎按构建选设备）', () => {
    for (const [platform, arch] of [
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['win32', 'x64'],
      ['linux', 'x64'],
    ] as const) {
      expect(platformBundles(platform, arch).map((b) => b.bundleId), `${platform}/${arch}`).toEqual(expect.arrayContaining(ids));
    }
  });
});

describe('audio.cpp 的识别模型包在模型目录里', () => {
  let root: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-asr-audiocpp-'));
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  async function install(bundleId: string): Promise<void> {
    const source = BUNDLES.find((b) => b.bundleId === bundleId)!.components.asr!;
    const dir = path.join(root, ...source.repo.split('/'));
    await fs.mkdir(dir, { recursive: true });
    const content = `weights of ${source.repo}`;
    await fs.writeFile(path.join(dir, 'model.gguf'), content);
    const sha256 = crypto.createHash('sha256').update(content).digest('hex');
    await fs.writeFile(
      path.join(dir, MANIFEST_FILE),
      JSON.stringify({ format_version: 1, repo: source.repo, revision: source.revision, files: [{ path: 'model.gguf', size: content.length, sha256 }] }),
    );
  }

  it('不经 Model Worker：没有要加载的权重；资源按登记的峰值计，Apple Silicon 在 GPU 内存，别的平台在内存', async () => {
    const mac = new ModelCatalog({ root, platform: 'darwin', arch: 'arm64', workerAvailable: () => false });
    const win = new ModelCatalog({ root, platform: 'win32', arch: 'x64', workerAvailable: () => false });
    expect(await mac.workerWeightBytes(COHERE_TRANSCRIBE_2_NANO_BUNDLE)).toBeNull();
    expect(await mac.workerFootprint(COHERE_TRANSCRIBE_2_NANO_BUNDLE)).toEqual({ bytes: 2 * GiB, pool: 'gpuMemory' });
    expect(await win.workerFootprint(COHERE_TRANSCRIBE_2_BUNDLE)).toEqual({ bytes: 4 * GiB, pool: 'memory' });
    expect(await mac.speakers(COHERE_TRANSCRIBE_2_NANO_BUNDLE)).toBe('none');
    // 没有 Model Worker 也能用；没有内置引擎时不支持。
    await install(COHERE_TRANSCRIBE_2_NANO_BUNDLE);
    expect(await mac.status(COHERE_TRANSCRIBE_2_NANO_BUNDLE)).toMatchObject({ state: 'installed' });
    const noEngine = new ModelCatalog({ root, platform: 'darwin', arch: 'arm64', engineAvailable: () => false });
    expect(await noEngine.status(COHERE_TRANSCRIBE_2_NANO_BUNDLE)).toMatchObject({ state: 'error', reason: 'unsupported' });
  });

  it('本机 Provider 的描述：原生词时间、14 种语言、不收识别提示、不区分说话人', async () => {
    const catalog = new ModelCatalog({ root, platform: 'darwin', arch: 'arm64', bundles: AUDIO_CPP_TRANSCRIBE_BUNDLES });
    await install(COHERE_TRANSCRIBE_2_NANO_BUNDLE);
    const view = await new LocalProviderSource({ catalog, transcriber: null }).describe('local', 'view');
    const models = view!.capabilities.transcribe!.models;
    expect(models.map((m) => m.modelId)).toEqual(ids);
    expect(models[0]).toMatchObject({
      label: 'Cohere Transcribe 2 Nano',
      wordTimestamps: 'native',
      languages: [...COHERE_TRANSCRIBE_LANGUAGES],
      acceptsHint: false,
      speakers: 'none',
      available: true,
    });
    expect(models[0]).not.toHaveProperty('diarizationPack');
    expect(models[1]).toMatchObject({ available: false, unavailableReason: 'not-installed' });
    expect(models[0]).not.toHaveProperty('languageRequired');
    // SenseVoice 自己认语言；TinyASR 认几种语言的包要给语言，只认一种的不用。
    const byId = (id: string) => models.find((m) => m.modelId === id)!;
    expect(byId(SENSEVOICE_SMALL_BUNDLE)).toMatchObject({ languages: [...SENSEVOICE_LANGUAGES], wordTimestamps: 'native', speakers: 'none' });
    expect(byId(SENSEVOICE_SMALL_BUNDLE)).not.toHaveProperty('languageRequired');
    expect(byId('tinyasr-fr-de@audio-cpp-q4')).toMatchObject({ languages: ['fr', 'de'], languageRequired: true });
    expect(byId('tinyasr-zh@audio-cpp-q4').languages).toEqual(['zh']);
    expect(byId('tinyasr-zh@audio-cpp-q4')).not.toHaveProperty('languageRequired');
  });
});
