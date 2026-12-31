import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GROOVA_MUSIC_MLX,
  MANIFEST_FILE,
  ModelCatalog,
  MUSIC_WAV_CONTRACT,
  ProviderFailure,
  YUE2_3B_Q8,
  type BundleDefinition,
  type GenerationRun,
  type GenerationSink,
  type MusicParameters,
} from '@baocut/models';
import type { JobWarning } from '@baocut/protocol';
import { FAKE_MODEL_WORKER, LocalMusicProvider, routeLocalMusic } from './index.ts';
import { LocalTranscribeProvider } from './local-provider.ts';

/**
 * 由 Model Worker 执行的本地音乐生成（架构设计 §6.1、Model Worker 协议规范 §2.5.9）：GroovaMusic 的登记指向一个测试用的小仓库，
 * 本地 Provider 的 `generateMusic()` 在假的 Model Worker 里执行；`routeLocalMusic` 按模型包分派。
 */

const GROOVA: BundleDefinition = {
  ...GROOVA_MUSIC_MLX,
  backend: 'candle',
  device: 'cpu',
  components: { music: { family: 'groova-music', repo: 'test/groova', revision: 'r-groova' } },
};

async function writeRepo(root: string, repo: string, revision: string): Promise<void> {
  const dir = path.join(root, ...repo.split('/'));
  await fs.mkdir(dir, { recursive: true });
  const content = `weights of ${repo}`;
  await fs.writeFile(path.join(dir, 'model.safetensors'), content);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  await fs.writeFile(
    path.join(dir, MANIFEST_FILE),
    JSON.stringify({ format_version: 1, repo, revision, files: [{ path: 'model.safetensors', size: content.length, sha256 }] }),
  );
}

describe('本地音乐生成（假 Model Worker）', () => {
  let dir: string;
  let staging: string;
  let controlFile: string;
  let recordFile: string;
  let catalog: ModelCatalog;
  let provider: LocalTranscribeProvider;

  const control = (value: Record<string, unknown>) => fs.writeFile(controlFile, JSON.stringify({ record: recordFile, ...value }));

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-worker-music-'));
    staging = path.join(dir, 'staging');
    await fs.mkdir(staging);
    controlFile = path.join(dir, 'control.json');
    recordFile = path.join(dir, 'runs.jsonl');
    await control({ capabilities: ['music'] });
    await writeRepo(path.join(dir, 'models'), 'test/groova', 'r-groova');
    catalog = new ModelCatalog({ root: path.join(dir, 'models'), bundles: [GROOVA, YUE2_3B_Q8] });
    provider = new LocalTranscribeProvider({
      catalog,
      command: () => ({ command: process.execPath, args: [FAKE_MODEL_WORKER, '--control', controlFile] }),
      env: async () => process.env,
      idleMs: 60_000,
      cancelGraceMs: 5_000,
    });
  });

  afterEach(async () => {
    await provider.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const run = (options: Partial<MusicParameters> = {}): GenerationRun => ({
    jobId: 'job_1',
    attempt: 3,
    providerId: 'local',
    modelId: GROOVA.bundleId,
    parameters: {
      capability: 'generateMusic',
      mode: 'song',
      style: 'warm folk pop',
      lyrics: '[verse]\nhello',
      targetDurationSec: null,
      maxDurationSec: 120,
      planning: 'full',
      format: 'wav',
      seed: 11,
      ...options,
    },
    staging,
  });

  function sink() {
    const events: unknown[] = [];
    const warnings: JobWarning[] = [];
    const s: GenerationSink = {
      generating: () => events.push('generating'),
      progress: (done, total, unit) => events.push([done, total, unit]),
      warning: (w) => warnings.push(w),
    };
    return { s, events, warnings };
  }

  it('job.run（music）：风格、歌词、上限与 seed 交给 Worker，输出是 staging 里的 music.wav；进度是写出的秒数，没有总数', async () => {
    const { s, events, warnings } = sink();
    const attempt = await provider.generateMusic(run(), s, new AbortController().signal);
    expect(attempt).toMatchObject({ outcome: 'completed', outputs: [{ path: 'music.wav', mediaType: 'audio/wav' }], workerVersion: expect.any(String) });
    expect((await fs.readFile(path.join(staging, 'music.wav'))).toString('latin1', 0, 4)).toBe('RIFF');
    expect(events).toContain('generating');
    expect(events.filter(Array.isArray)).toEqual([[1, null, 'seconds'], [2, null, 'seconds']]);
    expect(warnings).toEqual([]);
    const sent = JSON.parse((await fs.readFile(recordFile, 'utf8')).split('\n')[0]!) as Record<string, unknown>;
    expect(sent).toMatchObject({
      jobId: 'job_1',
      runGeneration: 3,
      capability: 'music',
      staging,
      outputContract: MUSIC_WAV_CONTRACT,
    });
    expect(sent.options).toEqual({
      style: 'warm folk pop',
      lyrics: '[verse]\nhello',
      maxDurationSec: 120,
      planning: 'full',
      steps: null,
      seed: 11,
    });
  });

  it('到了上限还没写完：任务照样完成，带 output-truncated', async () => {
    await control({ capabilities: ['music'], faults: ['truncated'] });
    const { s, warnings } = sink();
    const attempt = await provider.generateMusic(run(), s, new AbortController().signal);
    expect(attempt.outcome).toBe('completed');
    expect(warnings).toMatchObject([{ code: 'output-truncated' }]);
    expect(warnings[0]!.detail).toContain('120');
  });

  it('文字放不下：按拒绝参数报 INPUT_TOO_LONG，模型包不停用', async () => {
    await control({ capabilities: ['music'], faults: ['run-error:INPUT_TOO_LONG'] });
    const error = await provider.generateMusic(run(), sink().s, new AbortController().signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderFailure);
    expect(error).toMatchObject({ kind: 'rejected', details: { code: 'INPUT_TOO_LONG' } });
    expect(catalog.blocked(GROOVA.bundleId)).toBe(false);
  });

  it('Worker 不声明 music 或不认得这个 family：load-failed（capability-missing）', async () => {
    for (const capabilities of [{ capabilities: ['transcribe'] }, { capabilities: ['music'], musicFamilies: ['other'] }]) {
      await control(capabilities);
      const error = await provider.generateMusic(run(), sink().s, new AbortController().signal).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: 'load-failed', details: { detail: 'capability-missing', family: 'groova-music' } });
    }
    expect(catalog.blocked(GROOVA.bundleId)).toBe(false);
  });

  it('取消：返回 cancelled，不留下输出', async () => {
    await control({ capabilities: ['music'], faults: ['slow'] });
    const abort = new AbortController();
    const { s } = sink();
    const pending = provider.generateMusic(run(), { ...s, progress: () => abort.abort() }, abort.signal);
    await expect(pending).resolves.toEqual({ outcome: 'cancelled' });
    expect(await fs.stat(path.join(staging, 'music.wav')).catch(() => null)).toBeNull();
  });

  it('按模型包分派：GroovaMusic 走 Model Worker，YuE2 与认不出的走 audio.cpp 引擎', async () => {
    const audioCpp = new LocalMusicProvider({ catalog, engine: () => null, env: async () => process.env });
    const music = routeLocalMusic(catalog, provider, audioCpp);
    expect(await music.generateMusic(run(), sink().s, new AbortController().signal)).toMatchObject({ outcome: 'completed' });
    for (const modelId of [YUE2_3B_Q8.bundleId, 'nope']) {
      const error = await music.generateMusic({ ...run(), modelId }, sink().s, new AbortController().signal).catch((e: unknown) => e);
      expect(error).toMatchObject({ kind: 'unavailable' });
    }
    await music.close?.();
  });
});
