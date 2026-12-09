import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COHERE_TRANSCRIBE_LANGUAGES } from './asr-languages.ts';
import { BUILTIN_PACKAGES, catalogFamily } from './audio-cpp-catalog.ts';
import { BUNDLES, platformBundles } from './bundle-registry.ts';
import { LocalProviderSource } from './local-source.ts';
import { MANIFEST_FILE, ModelCatalog } from './model-catalog.ts';
import { repoManifestFor } from './repo-manifests.ts';
import {
  AUDIO_CPP_TRANSCRIBE_BUNDLES,
  COHERE_TRANSCRIBE_2_BUNDLE,
  COHERE_TRANSCRIBE_2_NANO_BUNDLE,
} from './transcribe-audio-cpp-bundles.ts';

/**
 * audio.cpp 的本地识别模型包（Cohere Transcribe 2 与 Nano，Model Worker 协议规范 §4.4「本地转写」）：登记、清单、在模型列表里的
 * 描述与资源估计。
 */

const GiB = 1024 ** 3;
const ids = AUDIO_CPP_TRANSCRIBE_BUNDLES.map((b) => b.bundleId);

describe('audio.cpp 的识别模型包', () => {
  it('两个模型包：只有一个 asr 组件，不用 VAD、对齐器与说话人模型，转写由引擎按登记的模型族与文件执行', () => {
    expect(ids).toEqual([COHERE_TRANSCRIBE_2_NANO_BUNDLE, COHERE_TRANSCRIBE_2_BUNDLE]);
    for (const def of AUDIO_CPP_TRANSCRIBE_BUNDLES) {
      expect(BUNDLES).toContain(def);
      expect(def).toMatchObject({ capability: 'transcribe', backend: 'audio-cpp', device: 'auto' });
      expect(Object.keys(def.components)).toEqual(['asr']);
      expect(def.components.asr!.family).toBe('cohere-transcribe-2');
      expect(def.transcription!.family).toBe('cohere_asr2');
      expect(def.diarization).toBeUndefined();
      expect(def.license).toMatchObject({ name: 'Apache-2.0', commercialUse: true });
    }
    expect(AUDIO_CPP_TRANSCRIBE_BUNDLES.map((b) => [b.label, b.transcription!.peakBytes])).toEqual([
      ['Cohere Transcribe 2 Nano', 2 * GiB],
      ['Cohere Transcribe 2', 4 * GiB],
    ]);
    // 排在别的识别模型包之后：没有装好的模型包时默认的那一个不变。
    const transcribe = BUNDLES.filter((b) => b.capability === 'transcribe').map((b) => b.bundleId);
    expect(transcribe.slice(-2)).toEqual(ids);
  });

  it('上游目录里内置的两个包；清单只下自己那个 GGUF，路径与登记的文件一致', () => {
    expect(Object.entries(BUILTIN_PACKAGES).filter(([, bundle]) => ids.includes(bundle))).toEqual([
      ['cohere_transcribe_2_nano_q8_0', COHERE_TRANSCRIBE_2_NANO_BUNDLE],
      ['cohere_transcribe_2_q8_0', COHERE_TRANSCRIBE_2_BUNDLE],
    ]);
    expect(catalogFamily('cohere_asr2')!.languages.toSorted()).toEqual([...COHERE_TRANSCRIBE_LANGUAGES]);
    for (const def of AUDIO_CPP_TRANSCRIBE_BUNDLES) {
      const asr = def.components.asr!;
      const manifest = repoManifestFor(asr.repo, asr.revision)!;
      expect(manifest.sourceRepo).toBe('audio-cpp/audio.cpp-gguf');
      expect(manifest.files.map((f) => f.path)).toEqual([def.transcription!.file]);
      expect(manifest.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256 ?? '') && f.size === manifest.estimatedBytes)).toBe(true);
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
  });
});
