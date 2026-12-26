import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import type { Logger } from '@baocut/harness';
import { FAKE_MODEL_WORKER, modelWorkerHolder, ResourceScheduler, type LocalListenInput, type LocalListenResult } from '@baocut/jobs';
import { BUNDLES, listenBundle, MANIFEST_FILE, ProviderFailure } from '@baocut/models';
import { LISTEN_SAMPLE_RATE, RpcError, type ListenState, type ModelBundleStatus } from '@baocut/protocol';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { startRuntime, type RunningRuntime } from '../runtime.ts';
import { decodePcm, RecordingListener } from './listening.ts';

/**
 * 听人念稿（录制提词器设计 §5）。前一半是监听会话本身：真的资源调度、假的本地 Provider；后一半经 RPC：真的 Runtime、假的 Model
 * Worker，另外看日志里没有声音与文字。
 */

const BUNDLE = 'qwen3-asr-0.6b@mlx-4bit';
const GiB = 1024 ** 3;
const voice = (ms: number) => new Int16Array((LISTEN_SAMPLE_RATE / 1000) * ms).fill(1000);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** 加载时那一小段静音不算。 */
interface Heard {
  input: LocalListenInput;
  finish: (result?: Partial<LocalListenResult> | Error) => void;
}

function setup(options: { idleMs?: number; memory?: number; status?: Partial<ModelBundleStatus> | null; downloadBytes?: () => Promise<number> } = {}) {
  const resources = new ResourceScheduler({
    capacity: {
      current: () => ({
        memory: options.memory ?? 32 * GiB,
        gpuMemory: null,
        cpuThreads: 8,
        scratchDisk: null,
        unifiedMemory: false,
        sources: { memory: 'system', gpuMemory: 'unknown', cpuThreads: 'system', scratchDisk: 'unknown' },
      }),
    },
  });
  const runs: Heard[] = [];
  const lines: string[] = [];
  const write = (message: string, data?: unknown) => void lines.push(`${message} ${JSON.stringify(data)}`);
  const log = { debug: write, info: write, warn: write, error: write, child: () => log } as unknown as Logger;
  const loading = { hold: null as Promise<void> | null, error: null as Error | null };
  const clock = { now: 0 };
  const listener = new RecordingListener({
    bundleId: BUNDLE,
    catalog: {
      definition: (id: string) => BUNDLES.find((bundle) => bundle.bundleId === id) ?? null,
      status: async () => (options.status === null ? null : ({ bundleId: BUNDLE, state: 'ready', ...options.status } as ModelBundleStatus)),
      workerFootprint: async () => ({ bytes: GiB, pool: 'memory' }),
    } as never,
    provider: {
      hear: async (_bundleId, input, signal) => {
        if (input.pcm.every((v) => v === 0)) {
          if (loading.hold) await loading.hold;
          if (loading.error) throw loading.error;
          signal?.throwIfAborted();
          return { speech: false, text: '', elapsedMs: 1 };
        }
        return new Promise((resolve, reject) => {
          runs.push({ input, finish: (r) => (r instanceof Error ? reject(r) : resolve({ speech: true, text: 'hello', elapsedMs: 1, ...r })) });
        });
      },
    },
    resources,
    downloadBytes: options.downloadBytes ?? (async () => 700),
    log,
    now: () => clock.now,
    ...(options.idleMs ? { idleMs: options.idleMs } : {}),
  });
  let at = 0;
  const state = () => listener.start('c1');
  return {
    listener,
    resources,
    runs,
    lines,
    loading,
    clock,
    state,
    ready: () => expect.poll(state).toBe('ready'),
    leases: () => resources.snapshot().leases.filter((l) => l.label === 'listen').length,
    /** 接着送这么久的声音，每段 200 毫秒；返回最后一段的结果（还没回来的也算）。 */
    push: (ms: number) => {
      let last: ReturnType<RecordingListener['push']> = listener.push('c1', voice(200), (at += 200));
      for (let sent = 200; sent < ms; sent += 200) last = listener.push('c1', voice(200), (at += 200));
      return last;
    },
    skip: (ms: number) => void (at += ms),
  };
}

describe('监听会话', () => {
  it('加载好才听；攒够 0.8 秒听一次，把文字带回那一次送声音，别的马上返回', async () => {
    const s = setup();
    expect(s.listener.start('c1', 'en')).toBe('loading');
    await expect.poll(() => s.listener.start('c1', 'en')).toBe('ready');
    expect(await s.push(600)).toEqual({ state: 'ready', heard: null });
    const heard = s.push(200);
    await tick();
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]!.input).toMatchObject({ language: 'en', freshFromMs: 0 });
    expect(s.runs[0]!.input.pcm).toHaveLength(12_800);
    // 还没听完：新的声音只存着。
    expect(await s.push(1000)).toEqual({ state: 'ready', heard: null });
    expect(s.runs).toHaveLength(1);
    s.runs[0]!.finish({ text: 'good morning' });
    expect(await heard).toEqual({ state: 'ready', heard: { text: 'good morning', at: 800 } });
    // 之后的一次从上次听到的地方算起是新的，前面的照样带着。
    const next = s.push(200);
    await tick();
    expect(s.runs[1]!.input).toMatchObject({ freshFromMs: 800 });
    expect(s.runs[1]!.input.pcm).toHaveLength(32_000);
    s.runs[1]!.finish({ speech: false, text: '' });
    expect(await next).toEqual({ state: 'ready', heard: null });
  });

  it('只留最近 4 秒；中间断开过的重新开始', async () => {
    const s = setup();
    s.state();
    await s.ready();
    void s.push(800);
    await tick();
    void s.push(5000);
    s.runs[0]!.finish();
    await tick();
    void s.push(200);
    await tick();
    expect(s.runs[1]!.input.pcm).toHaveLength(64_000);
    // 新的从第 0 毫秒起：上次听到 0.8 秒，窗口是 2.0–6.0 秒。
    expect(s.runs[1]!.input.freshFromMs).toBe(0);
    s.runs[1]!.finish();
    await tick();
    s.skip(300);
    void s.push(600);
    await tick();
    expect(s.runs).toHaveLength(2);
    void s.push(200);
    await tick();
    expect(s.runs[2]!.input.pcm).toHaveLength(12_800);
  });

  it('听得久时隔得也久；连着三次都太慢就不再试，让出模型', async () => {
    const s = setup();
    s.state();
    await s.ready();
    const slowly = async (ms: number) => {
      const before = s.runs.length;
      const heard = s.push(ms);
      await tick();
      expect(s.runs).toHaveLength(before + 1);
      s.clock.now += 1300;
      s.runs.at(-1)!.finish();
      return heard;
    };
    expect((await slowly(800)).state).toBe('ready');
    await s.push(2400);
    expect(s.runs).toHaveLength(1);
    expect((await slowly(200)).state).toBe('ready');
    await s.push(2400);
    expect(s.leases()).toBe(1);
    expect(await slowly(200)).toMatchObject({ state: 'slow', heard: { text: 'hello' } });
    expect(s.leases()).toBe(0);
    expect(await s.push(5000)).toEqual({ state: 'slow', heard: null });
    expect(s.state()).toBe('slow');
    // 停下再开始才重新来。
    s.listener.stop('c1');
    expect(s.state()).toBe('loading');
    await s.ready();
  });

  it('别的任务正用着模型：busy，空出来自动接上；停下时撤回排队', async () => {
    const s = setup();
    const lease = await s.resources.acquire({ owner: 'job', label: 'transcribe', queue: { key: BUNDLE, concurrency: 1 } });
    s.state();
    await expect.poll(s.state).toBe('busy');
    lease.release();
    await s.ready();
    s.listener.stop('c1');
    const again = await s.resources.acquire({ owner: 'job', label: 'transcribe', queue: { key: BUNDLE, concurrency: 1 } });
    s.state();
    await expect.poll(s.state).toBe('busy');
    s.listener.stop('c1');
    again.release();
    await tick();
    expect(s.leases()).toBe(0);
    expect(s.resources.snapshot().waiting).toEqual([]);
  });

  it('加载失败、放不下、听的时候出错都是 failed，让出模型；自检占着 Worker 只是跳过一拍', async () => {
    const load = setup();
    load.loading.error = new ProviderFailure('load-failed', 'nope', { reason: 'worker-missing' });
    load.state();
    await expect.poll(load.state).toBe('failed');
    expect(load.leases()).toBe(0);

    const small = setup({ memory: GiB / 2 });
    small.state();
    await expect.poll(small.state).toBe('failed');

    const s = setup();
    s.state();
    await s.ready();
    const skipped = s.push(800);
    await tick();
    s.runs[0]!.finish(new ProviderFailure('crashed', 'busy', { reason: 'worker-busy' }));
    expect(await skipped).toEqual({ state: 'ready', heard: null });
    const broken = s.push(800);
    await tick();
    s.runs[1]!.finish(new ProviderFailure('crashed', 'gone', { exitCode: 70, stderrTail: 'secret words', workerMessage: 'secret words' }));
    expect(await broken).toEqual({ state: 'failed', heard: null });
    expect(s.leases()).toBe(0);
    expect(s.lines.join('\n')).toContain('Listening for the teleprompter failed');
    expect(s.lines.join('\n')).not.toContain('secret');
  });

  it('停下：正在听的那一次听完才让出模型，它的文字不要了；加载到一半也能停', async () => {
    const s = setup();
    s.state();
    await s.ready();
    const heard = s.push(800);
    await tick();
    s.listener.stop('someone-else');
    expect(s.state()).toBe('ready');
    s.listener.stop('c1');
    expect(s.leases()).toBe(1);
    s.runs[0]!.finish();
    expect(await heard).toEqual({ state: 'idle', heard: null });
    await tick();
    expect(s.leases()).toBe(0);
    expect(await s.push(200)).toEqual({ state: 'idle', heard: null });

    let go = () => {};
    s.loading.hold = new Promise((resolve) => (go = resolve));
    s.state();
    await expect.poll(s.leases).toBe(1);
    s.listener.stop();
    go();
    await expect.poll(s.leases).toBe(0);
  });

  it('一阵子没有动静就停；别的连接接过去时前一个停下', async () => {
    const s = setup({ idleMs: 40 });
    s.state();
    await expect.poll(s.leases).toBe(1);
    await expect.poll(s.leases).toBe(0);
    expect((await s.push(200)).state).toBe('idle');

    const two = setup();
    two.state();
    await two.ready();
    expect(two.listener.start('c2')).toBe('loading');
    expect((await two.push(200)).state).toBe('idle');
    await expect.poll(() => two.listener.start('c2')).toBe('ready');
    expect(two.leases()).toBe(1);
    await two.listener.close();
    expect(two.leases()).toBe(0);
    expect(two.listener.start('c2')).toBe('idle');
  });

  it('识别模型的状态：装好、没装（还要下载多少）、在装、用不了、这台电脑跑不了', async () => {
    const of = (status: Partial<ModelBundleStatus> | null, extra = {}) => setup({ status, ...extra }).listener.model();
    expect(await of({ state: 'busy' })).toMatchObject({ bundleId: BUNDLE, state: 'ready', bytes: null });
    expect((await of({})).languages).toEqual(expect.arrayContaining(['zh', 'en', 'ja']));
    expect(await of({ state: 'not-installed' })).toMatchObject({ state: 'missing', bytes: 700 });
    expect(await of({ state: 'not-installed' }, { downloadBytes: async () => Promise.reject(new Error('no plan')) })).toMatchObject({ state: 'missing', bytes: null });
    expect(await of({ state: 'downloading', install: { jobId: 'j', state: 'running', receivedBytes: 50, totalBytes: 200 } as never })).toMatchObject({ state: 'downloading', bytes: 200, progress: 0.25 });
    expect(await of({ state: 'downloading' })).toMatchObject({ state: 'downloading', progress: null });
    expect(await of({ state: 'error', reason: 'worker-missing' })).toMatchObject({ state: 'failed' });
    expect(await of({ state: 'error', reason: 'unsupported' })).toMatchObject({ state: 'unsupported' });
    expect(await of(null)).toMatchObject({ state: 'unsupported' });
  });

  it('送来的声音是 16 位小端样本；多出来的半个样本不要', () => {
    expect([...decodePcm(Buffer.from([1, 0, 255, 255, 0, 128, 7]).toString('base64'))]).toEqual([1, -1, -32768]);
  });
});

describe('recordings.listen*（真的 Runtime + 假的 Model Worker）', () => {
  let dir: string;
  let home: ReturnType<typeof resolveRuntimeHome>;
  let controlFile: string;
  let runtime: RunningRuntime;
  let client: BaoCutClient;

  const control = (value: Record<string, unknown> = {}) =>
    fs.writeFile(controlFile, JSON.stringify({ capabilities: ['transcribe', 'listen'], heard: 'purple elephants', ...value }));

  async function installSyntheticModels(): Promise<void> {
    for (const source of Object.values(BUNDLES.find((bundle) => bundle.bundleId === listenBundle(process.platform, process.arch))!.components)) {
      if (!source || source.optional) continue;
      const at = path.join(home.modelsDir, ...source.repo.split('/'));
      const content = Buffer.from(source.repo);
      await fs.mkdir(at, { recursive: true });
      await fs.writeFile(path.join(at, 'model.safetensors'), content);
      const files = [{ path: 'model.safetensors', size: content.length, sha256: crypto.createHash('sha256').update(content).digest('hex') }];
      await fs.writeFile(path.join(at, MANIFEST_FILE), JSON.stringify({ format_version: 1, repo: source.repo, revision: source.revision, files }));
    }
  }

  async function connect(kind: 'desktop' | 'cli'): Promise<BaoCutClient> {
    const { endpoint, token } = runtime.discovery;
    const made = new BaoCutClient({ resolve: async () => ({ endpoint, token }), client: { kind, name: 'test', version: '0' }, reconnect: false });
    await made.connect();
    return made;
  }

  async function boot(): Promise<void> {
    runtime = await startRuntime({
      home,
      drivers: () => [],
      watchSpace: false,
      engineHost: null,
      modelWorker: { command: process.execPath, args: [FAKE_MODEL_WORKER, '--control', controlFile] },
      recordingWorker: null,
    });
    client = await connect('desktop');
  }

  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-listening-')));
    home = resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') });
    controlFile = path.join(dir, 'control.json');
    await control();
  });

  afterEach(async () => {
    client?.close();
    await runtime?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const pcm = (ms: number) => Buffer.from(voice(ms).buffer).toString('base64');
  const start = async (language?: string): Promise<ListenState> => (await client.request('recordings.listenStart', language ? { language } : {})).state;

  it('装好的模型：开始、送声音、听到文字、停下；断开时让出模型；日志里没有声音与文字', async () => {
    await installSyntheticModels();
    await boot();
    expect((await client.request('recordings.listenModel', {})).model).toMatchObject({ bundleId: listenBundle(process.platform, process.arch), state: 'ready' });
    await start('en');
    await expect.poll(() => start('en'), { timeout: 10_000 }).toBe('ready');
    const sent = pcm(200);
    const replies = await Promise.all([200, 400, 600, 800].map((at) => client.request('recordings.listenPush', { pcm: sent, at })));
    expect(replies.at(-1)).toEqual({ state: 'ready', heard: { text: 'purple elephants', at: 800 } });
    expect(replies.slice(0, 3).every((r) => r.heard === null)).toBe(true);
    const holder = modelWorkerHolder(listenBundle(process.platform, process.arch));
    const leases = async () => (await client.request('jobs.resources', {})).leases.filter((l) => l.holder === holder).length;
    expect(await leases()).toBe(1);
    expect(await client.request('recordings.listenStop', {})).toEqual({ state: 'idle' });
    expect(await leases()).toBe(0);

    await expect.poll(() => start(), { timeout: 10_000 }).toBe('ready');
    client.close();
    client = await connect('desktop');
    await expect.poll(leases).toBe(0);

    // 出错的也不带出来。
    await control({ faults: ['crash-on-listen'] });
    await start();
    await expect.poll(() => start(), { timeout: 10_000 }).toBe('failed');
    await runtime.close();
    const logs = (await fs.readdir(home.root, { recursive: true })).filter((name) => /\.(log|jsonl)$/.test(name));
    const text = (await Promise.all(logs.map((name) => fs.readFile(path.join(home.root, name), 'utf8')))).join('\n');
    expect(text).toContain('Listening for the teleprompter failed');
    expect(text).not.toContain('purple elephants');
    expect(text).not.toContain(sent.slice(0, 40));
  }, 60_000);

  it('没装：说清楚还要下载多少，与安装计划一致', async () => {
    await boot();
    const { model } = await client.request('recordings.listenModel', {});
    expect(model.state).toBe('missing');
    expect(model.bytes).toBe((await client.request('models.install', { bundleId: model.bundleId })).plan.confirmBytes);
    expect(model.bytes).toBeGreaterThan(1e8);
  }, 60_000);

  it('只有桌面端可以调；一段声音太长或不是 base64 时不收', async () => {
    await boot();
    const code = async (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => (error instanceof RpcError ? error.code : String(error)));
    const cli = await connect('cli');
    expect(await code(cli.request('recordings.listenModel', {}))).toBe('forbidden');
    expect(await code(cli.request('recordings.listenStart', {}))).toBe('forbidden');
    expect(await code(cli.request('recordings.listenPush', { pcm: '', at: 0 }))).toBe('forbidden');
    expect(await code(cli.request('recordings.listenStop', {}))).toBe('forbidden');
    cli.close();
    expect(await code(client.request('recordings.listenPush', { pcm: pcm(1000), at: 1000 }))).toBeNull();
    expect(await code(client.request('recordings.listenPush', { pcm: pcm(1100), at: 1100 }))).toBe('invalid-request');
    expect(await code(client.request('recordings.listenPush', { pcm: 'not base64!', at: 1 }))).toBe('invalid-request');
  }, 60_000);
});
