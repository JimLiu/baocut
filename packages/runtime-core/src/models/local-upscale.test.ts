import { describe, expect, it } from 'vitest';
import type { ModelCatalog } from '@baocut/models';
import { localUpscaler } from './local-upscale.ts';

/**
 * 本机超分（`kandinsky`）在 Runtime 里的执行者：按 family 找这台机器上列出的模型包、看它下好了没有；资源按登记的峰值计在
 * 模型包的 holder 上；放大交给本地 Provider，取消时抛出 `signal.reason`。模型目录与 Provider 都是假的。
 */

const BUNDLE = 'kandinsky-image-sr-2.0@candle';
const GiB = 1024 * 1024 * 1024;

function harness(state: string | null, pool: 'memory' | 'gpuMemory' = 'memory') {
  const runs: unknown[] = [];
  const catalog = {
    definitions: () => [
      { bundleId: 'qwen-image-2.1@candle', capability: 'image' },
      { bundleId: BUNDLE, label: 'Kandinsky ImageSR 2.0', capability: 'upscale', upscale: { family: 'kandinsky-image-sr' } },
    ],
    status: async () => (state ? { bundleId: BUNDLE, state, blocked: false } : null),
    upscalePeak: () => ({ bytes: 20 * GiB, pool }),
  } as unknown as ModelCatalog;
  let outcome: { outcome: 'cancelled' } | { outcome: 'completed'; file: string; width: number; height: number; workerVersion: string } = {
    outcome: 'completed',
    file: '/staging/local-1/upscaled.png',
    width: 20,
    height: 10,
    workerVersion: '0.9.0',
  };
  const provider = {
    upscale: async (run: unknown, _signal: AbortSignal, onProgress?: (done: number, total: number) => void) => {
      runs.push(run);
      onProgress?.(1, 1);
      return outcome;
    },
  };
  const upscaler = localUpscaler({ catalog, provider: provider as never });
  return { upscaler, runs, cancelNext: () => (outcome = { outcome: 'cancelled' }) };
}

describe('localUpscaler', () => {
  it('prepare：找到 family 对得上的模型包；装好时给出它与设备（峰值在内存里是 CPU，在 GPU 内存里是 GPU）', async () => {
    await expect(harness('installed').upscaler.prepare('kandinsky-image-sr')).resolves.toEqual({ bundleId: BUNDLE, device: 'cpu' });
    await expect(harness('installed', 'gpuMemory').upscaler.prepare('kandinsky-image-sr')).resolves.toEqual({ bundleId: BUNDLE, device: 'gpu' });
  });

  it('prepare：没列出的 family 是 UPSCALE_MODEL_UNSUPPORTED；没下载好是 conflict 的 MODEL_NOT_INSTALLED，补救是去设置下载', async () => {
    await expect(harness('installed').upscaler.prepare('other-sr')).rejects.toMatchObject({
      code: 'invalid-request',
      details: { code: 'UPSCALE_MODEL_UNSUPPORTED', family: 'other-sr' },
    });
    for (const state of ['not-installed', 'downloading', null]) {
      await expect(harness(state).upscaler.prepare('kandinsky-image-sr')).rejects.toMatchObject({
        code: 'conflict',
        details: {
          code: 'MODEL_NOT_INSTALLED',
          bundleId: BUNDLE,
          remedy: { action: 'install-model', bundleId: BUNDLE, settingsHref: '/settings/models/upscale' },
        },
      });
    }
  });

  it('resources：Worker 的峰值计在模型包的 holder 上，同一个模型包一次一个', () => {
    const resources = harness('installed').upscaler.resources(BUNDLE, 4096 * 4096);
    expect(resources.queue).toEqual({ key: BUNDLE, concurrency: 1 });
    expect(resources.holder).toMatchObject({ id: `model-worker:${BUNDLE}`, demand: { memory: 20 * GiB, gpuMemory: 0 } });
    expect(resources.demand).toEqual(expect.any(Object));
  });

  it('upscale：请求原样交给 Provider，进度转出；取消时抛出 signal.reason', async () => {
    const { upscaler, runs, cancelNext } = harness('installed');
    const progress: number[] = [];
    const request = {
      bundleId: BUNDLE,
      image: '/in/a.png',
      factor: 2,
      creativity: 4,
      jobId: 'job_1',
      staging: '/staging/local-1',
      signal: new AbortController().signal,
      onProgress: (done: number) => progress.push(done),
    };
    await expect(upscaler.upscale(request)).resolves.toEqual({ file: '/staging/local-1/upscaled.png', width: 20, height: 10, workerVersion: '0.9.0' });
    expect(runs).toEqual([{ bundleId: BUNDLE, jobId: 'job_1', image: '/in/a.png', factor: 2, creativity: 4, staging: '/staging/local-1' }]);
    expect(progress).toEqual([1]);
    cancelNext();
    const abort = new AbortController();
    const reason = new Error('cancelled by user');
    abort.abort(reason);
    await expect(upscaler.upscale({ ...request, signal: abort.signal })).rejects.toBe(reason);
  });
});
