import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResourceCapacity, ResourcePriority } from '@baocut/protocol';
import { COHERE_TRANSCRIBE_2_BUNDLE, EMBEDDING_VISION_OVERHEAD_BYTES, EMBEDDING_WORKER_OVERHEAD_BYTES, IMAGE_BUNDLES, ModelCatalog, requiredSources, weightBytes, type WorkerFootprint } from '@baocut/models';
import { unifiedGpuEstimate } from './machine-capacity.ts';
import {
  MODEL_WORKER_DEMAND,
  defaultReserves,
  localImageResources,
  localTranscribeResources,
  localEngineTranscribeResources,
  LOCAL_TRANSCRIBE_DEMAND,
  modelWorkerDemand,
  modelWorkerHolder,
} from './resource-profiles.ts';
import { ResourceScheduler } from './resource-scheduler.ts';

const GiB = 1024 * 1024 * 1024;

afterEach(() => vi.unstubAllGlobals());

/** 按默认预留：这个模型包的 Model Worker 能不能被准入。统一内存的 Mac 有 GPU 的估计；别的机器不知道 GPU 有多少。 */
function admitted(
  bundleId: string,
  footprint: WorkerFootprint | null,
  totalMemory: number,
  priority: ResourcePriority,
  unified = true,
): boolean {
  const capacity: ResourceCapacity = {
    memory: totalMemory,
    gpuMemory: unified ? unifiedGpuEstimate(totalMemory) : null,
    cpuThreads: 8,
    scratchDisk: null,
    unifiedMemory: unified,
    sources: { memory: 'system', gpuMemory: unified ? 'unified-estimate' : 'unknown', cpuThreads: 'system', scratchDisk: 'unknown' },
  };
  const scheduler = new ResourceScheduler({ capacity: { current: () => capacity }, reserves: defaultReserves });
  // audio.cpp 的识别模型包（Cohere Transcribe 2）按峰值计入这一步、不挂 holder，与 JobManager 相同。
  const resources = bundleId.endsWith('@audio-cpp-q8') && bundleId.startsWith('cohere-') && footprint
    ? localEngineTranscribeResources(footprint)
    : localTranscribeResources(bundleId, footprint);
  return scheduler.check({ owner: 'job', label: 'model', priority, ...resources }) === null;
}

const noModels = path.join(os.tmpdir(), 'baocut-no-such-models-dir');

describe('Model Worker 的需求', () => {
  it('GPU 上的常驻量计 GPU 内存，CPU 上的计内存；都是加 1 GiB，至少固定值；不知道时用固定值', () => {
    expect(MODEL_WORKER_DEMAND).toEqual({ memory: 1 * GiB, gpuMemory: 2 * GiB, cpuThreads: 2 });
    expect(modelWorkerDemand(null)).toEqual(MODEL_WORKER_DEMAND);
    expect(modelWorkerDemand({ bytes: 0.5 * GiB, pool: 'gpuMemory' })).toEqual(MODEL_WORKER_DEMAND);
    expect(modelWorkerDemand({ bytes: 4 * GiB, pool: 'gpuMemory' })).toEqual({ ...MODEL_WORKER_DEMAND, gpuMemory: 5 * GiB });
    expect(modelWorkerDemand({ bytes: 4 * GiB, pool: 'memory' })).toEqual({ memory: 5 * GiB, gpuMemory: 0, cpuThreads: 2 });
    expect(modelWorkerDemand({ bytes: 0, pool: 'memory' })).toEqual({ memory: 1 * GiB, gpuMemory: 0, cpuThreads: 2 });
    expect(localTranscribeResources('a@mlx', { bytes: 4 * GiB, pool: 'gpuMemory' }).holder).toEqual({
      id: modelWorkerHolder('a@mlx'),
      demand: { ...MODEL_WORKER_DEMAND, gpuMemory: 5 * GiB },
    });
    expect(localTranscribeResources('a@mlx').holder.demand).toEqual(MODEL_WORKER_DEMAND);
  });

  it.each(['darwin', 'linux', 'win32'] as const)(
    'Apple Silicon 模型需求与准入不依赖测试主机 %s',
    async (hostPlatform) => {
      vi.stubGlobal('process', Object.create(process, {
        platform: { value: hostPlatform },
        arch: { value: hostPlatform === 'darwin' ? 'arm64' : 'x64' },
      }));
      // 模型目录是空的：可选组件都没装。
      const catalog = new ModelCatalog({ root: noModels, platform: 'darwin', arch: 'arm64' });
      for (const def of catalog.definitions()) {
        const footprint = await catalog.workerFootprint(def.bundleId);
        const demand = localTranscribeResources(def.bundleId, footprint).holder.demand;
        // 识别与已有转写的说话人区分（单独加载「说话人区分」模型包）都按必需组件的权重估计。
        if (def.transcription) {
          // audio.cpp 的识别（Cohere Transcribe 2）不经 Model Worker：按登记的实测峰值，没有常驻的权重。
          expect(footprint, def.bundleId).toEqual({ bytes: def.transcription.peakBytes, pool: 'gpuMemory' });
          expect(await catalog.workerWeightBytes(def.bundleId), def.bundleId).toBeNull();
        } else if (def.capability === 'transcribe' || def.capability === 'diarize') {
          expect(footprint, def.bundleId).toEqual({ bytes: weightBytes(requiredSources(def)), pool: 'gpuMemory' });
          expect(await catalog.workerWeightBytes(def.bundleId), def.bundleId).toBe(footprint!.bytes);
          expect(demand.gpuMemory, def.bundleId).toBeGreaterThanOrEqual(MODEL_WORKER_DEMAND.gpuMemory!);
        } else if (def.capability === 'separate') {
          // 登记了实测峰值的（Stem Fission）用峰值，其余按文件的两倍。
          const bytes = def.workerPeakBytes ?? 2 * weightBytes(requiredSources(def))!;
          expect(footprint, def.bundleId).toEqual({ bytes, pool: 'gpuMemory' });
          expect(await catalog.workerWeightBytes(def.bundleId), def.bundleId).toBe(footprint!.bytes);
        } else if (def.capability === 'embed') {
          // 文本嵌入跑在 CPU 上：模型文件 + LiteRT-LM 动态库压缩包 + 工作区；有图像编码器时还计其内存余量。
          // 目录模拟 Apple Silicon；发布页组件的大小也按目录平台算，不能取 CI 主机的平台。
          const bytes = weightBytes(requiredSources(def), undefined, 'darwin-arm64');
          expect(bytes, def.bundleId).not.toBeNull();
          const vision = def.embedding?.vision ? EMBEDDING_VISION_OVERHEAD_BYTES : 0;
          expect(footprint, def.bundleId).toEqual({
            bytes: bytes! + EMBEDDING_WORKER_OVERHEAD_BYTES + vision,
            pool: 'memory',
          });
          expect(demand.gpuMemory, def.bundleId).toBe(0);
        } else if (def.capability === 'synthesize') {
          // audio.cpp 的合成服务：GGUF 的存储字节 × 1.5（权重、激活与工作区），统一内存的 Mac 上计在 GPU 内存。
          const bytes = def.speech?.residentBytes ?? Math.ceil(weightBytes(requiredSources(def), undefined, 'darwin-arm64')! * 1.5);
          expect(footprint, def.bundleId).toEqual({ bytes, pool: 'gpuMemory' });
          expect(demand.gpuMemory, def.bundleId).toBe(Math.max(MODEL_WORKER_DEMAND.gpuMemory!, bytes + GiB));
        } else {
          expect(footprint, def.bundleId).toBeNull();
          expect(demand, def.bundleId).toEqual({ memory: 1 * GiB, gpuMemory: 2 * GiB, cpuThreads: 2 });
        }
        for (const total of [8 * GiB, 16 * GiB]) {
          for (const priority of ['background', 'interactive'] as const) {
            // 合成模型在 8 GiB 的机器上放不放得下看大小（见下）；16 GiB 的都放得下。
            if (def.capability === 'synthesize' && total === 8 * GiB) continue;
            // Stem Fission v1-Large 实测峰值约 6.5 GiB：同样只在 16 GiB 起放得下。
            if (def.bundleId === 'stem-fission-v1-large@mlx' && total === 8 * GiB) continue;
            expect(admitted(def.bundleId, footprint, total, priority), `${def.bundleId} ${total / GiB} GiB ${priority}`).toBe(true);
          }
        }
      }
      // 8 GiB 的 Mac：小的合成模型（Qwen3-TTS 0.6B、OmniVoice）放得下，IndexTTS 2、Fish S2 Pro 与 Stem Fission v1-Large 放不下。
      for (const [bundleId, fits] of [
        ['qwen3-tts-0.6b-base@audio-cpp-q8', true],
        ['omnivoice@audio-cpp-q8', true],
        ['indextts2@audio-cpp-q8', false],
        ['fish-s2-pro@audio-cpp-q8', false],
        ['stem-fission-v1-small@mlx', true],
        ['stem-fission-v1-large@mlx', false],
      ] as const) {
        expect(admitted(bundleId, await catalog.workerFootprint(bundleId), 8 * GiB, 'interactive'), bundleId).toBe(fits);
      }
      // Cohere Transcribe 2（2B）：峰值 4 GiB 直接计入这一步，没有 holder，也不另加 Model Worker 的 1 GiB。
      const cohere = await catalog.workerFootprint(COHERE_TRANSCRIBE_2_BUNDLE);
      expect(localEngineTranscribeResources(cohere!)).toEqual({
        demand: { scratchDisk: LOCAL_TRANSCRIBE_DEMAND.scratchDisk, cpuThreads: 2, gpuMemory: 4 * GiB, memory: 1 * GiB },
      });
      const large = await catalog.workerFootprint('qwen3-asr-1.7b@mlx-8bit');
      expect(localTranscribeResources('qwen3-asr-1.7b@mlx-8bit', large).holder.demand.gpuMemory).toBeGreaterThan(3.2 * GiB);
    },
  );

  it('candle：CPU 上按参数个数 × 4 计在内存，CUDA 上按 × 2 计在 GPU 内存；16 GiB 的机器放得下 0.6B 与 MOSS', async () => {
    const catalog = new ModelCatalog({ root: noModels, platform: 'linux', arch: 'x64' });
    const cpu = (await catalog.workerFootprint('qwen3-asr-0.6b@candle'))!;
    // Qwen3-ASR 0.6B 与 Silero：约 7.8 亿参数，f32 约 3.1 GB（实测加载后约 3.7 GiB，含解码缓冲）。
    expect(cpu).toEqual({ bytes: (782_426_112 + 309_121) * 4, pool: 'memory' });
    expect(localTranscribeResources('qwen3-asr-0.6b@candle', cpu).holder.demand).toEqual({
      memory: cpu.bytes + 1 * GiB,
      gpuMemory: 0,
      cpuThreads: 2,
    });
    for (const bundleId of ['qwen3-asr-0.6b@candle', 'moss-transcribe-diarize@candle']) {
      const footprint = await catalog.workerFootprint(bundleId);
      expect(admitted(bundleId, footprint, 16 * GiB, 'background', false), bundleId).toBe(true);
    }
    // 1.7B 在 CPU 上约 8 GB：8 GiB 的机器放不下。
    const large = await catalog.workerFootprint('qwen3-asr-1.7b@candle');
    expect(large!.bytes).toBeGreaterThan(8 * GiB * 0.9);
    expect(admitted('qwen3-asr-1.7b@candle', large, 8 * GiB, 'background', false)).toBe(false);

    catalog.setWorkerDevice('candle', 'cuda');
    expect(await catalog.workerFootprint('qwen3-asr-0.6b@candle')).toEqual({ bytes: (782_426_112 + 309_121) * 2, pool: 'gpuMemory' });
    expect((await catalog.status('qwen3-asr-0.6b@candle'))!.device).toBe('cuda');
  });

  it('GGML：Whisper 权重按存储字节、加 candle 上的 VAD；CPU 上计在内存，CUDA 或 Vulkan 上计在 GPU 内存；8 GiB 的机器放得下', async () => {
    const catalog = new ModelCatalog({ root: noModels, platform: 'win32', arch: 'x64' });
    for (const [bundleId, mib] of [
      ['whisper-large-v3@ggml', 1031],
      ['whisper-large-v3-turbo@ggml', 834],
    ] as const) {
      const footprint = (await catalog.workerFootprint(bundleId))!;
      expect(footprint, bundleId).toEqual({ bytes: mib * 1024 * 1024 + 309_121 * 4, pool: 'memory' });
      expect(admitted(bundleId, footprint, 8 * GiB, 'background', false), bundleId).toBe(true);
    }
    catalog.setWorkerDevice('ggml', 'vulkan');
    expect((await catalog.workerFootprint('whisper-large-v3-turbo@ggml'))!.pool).toBe('gpuMemory');
    expect((await catalog.status('whisper-large-v3-turbo@ggml'))!.device).toBe('vulkan');
    // CUDA 安装包的 Worker 报 `cuda`：同样计在 GPU 内存。
    catalog.setWorkerDevice('ggml', 'cuda');
    expect((await catalog.workerFootprint('whisper-large-v3-turbo@ggml'))!.pool).toBe('gpuMemory');
    expect((await catalog.status('whisper-large-v3-turbo@ggml'))!.device).toBe('cuda');
  });

  it('文生图按登记的峰值计 Model Worker（至少固定需求），不按约 10 GB 的权重；8 GiB 的 Mac 也放得下', () => {
    const def = IMAGE_BUNDLES.find((b) => b.bundleId === 'qwen-image-2.1@mlx-4bit')!;
    const catalog = new ModelCatalog({ root: noModels, platform: 'darwin', arch: 'arm64' });
    const resources = localImageResources(def.bundleId, catalog.imagePeak(def.bundleId));
    expect(resources.holder).toEqual({
      id: modelWorkerHolder(def.bundleId),
      demand: { ...MODEL_WORKER_DEMAND, gpuMemory: def.image!.peakBytes },
    });
    expect(resources.demand).toEqual({ scratchDisk: 64 * 1024 * 1024 });
    expect(localImageResources('x', null).holder.demand).toEqual(MODEL_WORKER_DEMAND);
    expect(localImageResources('x', { bytes: 6 * GiB, pool: 'gpuMemory' }).holder.demand.gpuMemory).toBe(6 * GiB);
    // 峰值已含激活：不像识别那样另加 1 GiB。
    expect(localImageResources('x', { bytes: 0.5 * GiB, pool: 'gpuMemory' }).holder.demand).toEqual(MODEL_WORKER_DEMAND);
    const capacity: ResourceCapacity = {
      memory: 8 * GiB,
      gpuMemory: unifiedGpuEstimate(8 * GiB),
      cpuThreads: 8,
      scratchDisk: null,
      unifiedMemory: true,
      sources: { memory: 'system', gpuMemory: 'unified-estimate', cpuThreads: 'system', scratchDisk: 'unknown' },
    };
    const scheduler = new ResourceScheduler({ capacity: { current: () => capacity }, reserves: defaultReserves });
    for (const priority of ['background', 'interactive'] as const) {
      expect(scheduler.check({ owner: 'job', label: 'image', priority, ...resources }), priority).toBeNull();
    }
  });

  it('指令改图的输入图按张数计在任务上、与 Worker 同一个池，holder 的需求不变', () => {
    const def = IMAGE_BUNDLES.find((b) => b.bundleId === 'qwen-image-2.1@mlx-4bit')!;
    const catalog = new ModelCatalog({ root: noModels, platform: 'darwin', arch: 'arm64' });
    const each = def.image!.inputs!.peakBytesEach;
    expect(catalog.imageEditBytes(def.bundleId, 2)).toBe(2 * each);
    expect(catalog.imageEditBytes(def.bundleId, 0)).toBe(0);
    expect(catalog.imageEditBytes('no-such-bundle', 2)).toBe(0);
    const plain = localImageResources(def.bundleId, catalog.imagePeak(def.bundleId));
    const edit = localImageResources(def.bundleId, catalog.imagePeak(def.bundleId), catalog.imageEditBytes(def.bundleId, 2));
    expect(edit.holder).toEqual(plain.holder);
    expect(edit.demand).toEqual({ scratchDisk: 64 * 1024 * 1024, gpuMemory: 2 * each });
    // 不收输入图的 candle 模型包不加；池跟着 Worker（CPU 上计内存）。
    const candle = IMAGE_BUNDLES.find((b) => b.backend === 'candle')!;
    expect(catalog.imageEditBytes(candle.bundleId, 2)).toBe(0);
    expect(localImageResources('x', { bytes: 6 * GiB, pool: 'memory' }, GiB).demand).toEqual({ scratchDisk: 64 * 1024 * 1024, memory: GiB });
    // 16 GiB 的 Mac 在后台放得下上限张数的改图（Worker 与输入图合计 9.5 GiB）；8 GiB 的放得下文生图（上一条），改图一张也放不下。
    const mac = (total: number) => {
      const capacity: ResourceCapacity = {
        memory: total,
        gpuMemory: unifiedGpuEstimate(total),
        cpuThreads: 8,
        scratchDisk: null,
        unifiedMemory: true,
        sources: { memory: 'system', gpuMemory: 'unified-estimate', cpuThreads: 'system', scratchDisk: 'unknown' },
      };
      return new ResourceScheduler({ capacity: { current: () => capacity }, reserves: defaultReserves });
    };
    const request = (images: number) => ({
      owner: 'job',
      label: 'image',
      priority: 'background' as const,
      ...localImageResources(def.bundleId, catalog.imagePeak(def.bundleId), catalog.imageEditBytes(def.bundleId, images)),
    });
    expect(mac(16 * GiB).check(request(def.image!.inputs!.max))).toBeNull();
    expect(mac(8 * GiB).check(request(0))).toBeNull();
    expect(mac(8 * GiB).check(request(1))).not.toBeNull();
  });

  it('candle 的文生图在 CPU 上按峰值计内存、不占 GPU 内存，在 CUDA 上计 GPU 内存；16 GiB 的机器放得下，8 GiB 的后台放不下', () => {
    const candle = IMAGE_BUNDLES.find((b) => b.backend === 'candle')!;
    const catalog = new ModelCatalog({ root: noModels, platform: 'win32', arch: 'x64' });
    const cpu = localImageResources(candle.bundleId, catalog.imagePeak(candle.bundleId));
    expect(cpu.holder.demand).toEqual({ memory: candle.image!.peakBytes, gpuMemory: 0, cpuThreads: 2 });
    catalog.setWorkerDevice('candle', 'cuda');
    expect(localImageResources(candle.bundleId, catalog.imagePeak(candle.bundleId)).holder.demand).toEqual({
      ...MODEL_WORKER_DEMAND,
      gpuMemory: candle.image!.devicePeakBytes!.cuda,
    });
    // 非统一内存、不知道 GPU 有多少：系统预留 25%（至少 2 GiB），交互预留 1 GiB。
    const check = (totalMemory: number, priority: ResourcePriority) => {
      const capacity: ResourceCapacity = {
        memory: totalMemory,
        gpuMemory: null,
        cpuThreads: 8,
        scratchDisk: null,
        unifiedMemory: false,
        sources: { memory: 'system', gpuMemory: 'unknown', cpuThreads: 'system', scratchDisk: 'unknown' },
      };
      const scheduler = new ResourceScheduler({ capacity: { current: () => capacity }, reserves: defaultReserves });
      return scheduler.check({ owner: 'job', label: 'image', priority, ...cpu }) === null;
    };
    for (const priority of ['background', 'interactive'] as const) expect(check(16 * GiB, priority), priority).toBe(true);
    // 8 GiB：后台只剩 5 GiB，放不下；交互不扣交互预留，剩 6 GiB，刚好放下。
    expect(check(8 * GiB, 'background')).toBe(false);
    expect(check(8 * GiB, 'interactive')).toBe(true);
  });
});
