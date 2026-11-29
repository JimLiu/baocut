import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUNDLES, platformBundles } from './bundle-registry.ts';
import { LocalProviderSource } from './local-source.ts';
import { ModelCatalog } from './model-catalog.ts';
import { repoManifestFor } from './repo-manifests.ts';
import { UPSCALE_BUNDLES } from './upscale-bundles.ts';

/** 本地图片放大的模型包登记、平台上列哪一个与 Worker 的峰值（架构设计 §6.3、§6.5、§7.9）。 */

const bundle = (bundleId: string) => UPSCALE_BUNDLES.find((b) => b.bundleId === bundleId)!;
const MLX = bundle('kandinsky-image-sr-2.0@mlx');
const CANDLE = bundle('kandinsky-image-sr-2.0@candle');
const GiB = 1024 * 1024 * 1024;

describe('本地图片放大的模型包', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-upscale-bundles-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('MLX 与 candle 两个，在总登记里，是 upscale；仓库整个是一个 upscale 组件，原生 1、2、4 倍，创意 0–8 默认 4，MIT 可商用', () => {
    expect(UPSCALE_BUNDLES.map((b) => b.bundleId)).toEqual([MLX.bundleId, CANDLE.bundleId]);
    for (const def of UPSCALE_BUNDLES) {
      expect(BUNDLES).toContain(def);
      expect(def.capability).toBe('upscale');
      expect(Object.keys(def.components)).toEqual(['upscale']);
      expect(def.upscale).toMatchObject({ family: 'kandinsky-image-sr', factors: [1, 2, 4], creativity: { min: 0, max: 8, default: 4 }, maxOutputEdge: 8192 });
      expect(def.license).toMatchObject({ name: 'MIT', commercialUse: true });
      expect(def.license!.summary).toEqual(expect.any(String));
    }
    expect(CANDLE.components).toEqual(MLX.components);
  });

  it('内置清单：只有 transformer 与 vae 的文件，都有 sha256 与大小，没有文本编码器', () => {
    const source = MLX.components.upscale!;
    const manifest = repoManifestFor(source.repo, source.revision)!;
    expect(manifest).not.toBeNull();
    expect(manifest.files.length).toBeGreaterThan(0);
    for (const file of manifest.files) {
      expect(file.path).toMatch(/^(transformer|vae)\//);
      expect(file.sha256, file.path).toMatch(/^[0-9a-f]{64}$/);
      expect(file.size, file.path).toBeGreaterThan(0);
    }
  });

  it('每个平台只列一个：Apple Silicon 是 MLX 的，别处是 candle 的', () => {
    const ids = (platform: NodeJS.Platform, arch: string) => platformBundles(platform, arch, UPSCALE_BUNDLES).map((b) => b.bundleId);
    expect(ids('darwin', 'arm64')).toEqual([MLX.bundleId]);
    expect(ids('win32', 'x64')).toEqual([CANDLE.bundleId]);
    expect(ids('linux', 'x64')).toEqual([CANDLE.bundleId]);
  });

  it('Worker 的峰值：MLX 12 GiB 计 GPU 内存；candle 的 CPU 20 GiB 计内存、CUDA 16 GiB 计 GPU 内存；别的模型包没有', () => {
    const mac = new ModelCatalog({ root: dir, platform: 'darwin', arch: 'arm64', workerAvailable: () => true });
    expect(mac.upscalePeak(MLX.bundleId)).toEqual({ bytes: 12 * GiB, pool: 'gpuMemory' });
    expect(mac.upscalePeak('qwen-image-2.1@mlx-4bit')).toBeNull();
    expect(mac.upscalePeak('no-such-bundle')).toBeNull();
    const win = new ModelCatalog({ root: dir, platform: 'win32', arch: 'x64', workerAvailable: () => true });
    expect(win.upscalePeak(CANDLE.bundleId)).toEqual({ bytes: 20 * GiB, pool: 'memory' });
    win.setWorkerDevice('candle', 'cuda');
    expect(win.upscalePeak(CANDLE.bundleId)).toEqual({ bytes: 16 * GiB, pool: 'gpuMemory' });
  });

  it('不是对外的生成能力：本地 Provider 的能力视图里不列它', async () => {
    const catalog = new ModelCatalog({ root: dir, platform: 'darwin', arch: 'arm64', workerAvailable: () => true });
    const view = await new LocalProviderSource({ catalog, transcriber: null }).describe('local', 'view');
    const listed = Object.values(view!.capabilities).flatMap((c) => (c?.models ?? []).map((m) => m.modelId));
    expect(listed).not.toContain(MLX.bundleId);
  });
});
