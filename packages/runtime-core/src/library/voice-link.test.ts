import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import type { JobManager, TaskRun, TaskSubmission } from '@baocut/jobs';
import { fakeQwenSpeechHandler, startFakeProviderServer, type FakeProviderServer } from '@baocut/providers/testing';
import { RpcError, newId, type Id, type JobRecord, type JobsEvent, type JobsSnapshot, type JobSubmitter } from '@baocut/protocol';
import type { VoiceCloner } from '@baocut/providers';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { LibraryStore } from '@baocut/runtime-storage/library';
import type { GrantService } from '../grants/grant-service.ts';
import { startRuntime, type RunningRuntime } from '../runtime.ts';
import { VoiceCloneService } from './voice-clone-service.ts';

/**
 * 用户填的音色 ID（架构设计 §5.9）：`library.linkVoice` / `library.unlinkVoice`。那边的音色是用户自己建的，BaoCut 从不请求远端
 * 建立、核对或删除它；同一个音色在同一家只能有克隆或填的 ID 之一。密钥是测试里编的字符串。
 */

const KEY = 'sk-qwen-test-ONLY-FOR-TESTS-voice-link-0123456789';
const wav = (fill: number) => Buffer.concat([Buffer.from('RIFF\0\0\0\0WAVEfmt ', 'latin1'), Buffer.alloc(64, fill)]);
const user: JobSubmitter = { kind: 'connection', id: 'conn_1' };
const consent = { declared: true, statement: '这是我自己的声音' };

async function rejection(run: () => Promise<unknown>): Promise<{ rpc: string; code?: string }> {
  try {
    await run();
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    const code = (error.details as { code?: string } | undefined)?.code;
    return { rpc: error.code, ...(code ? { code } : {}) };
  }
  throw new Error('应该被拒绝');
}

describe('填的音色 ID 与克隆', () => {
  let dir: string;
  let store: LibraryStore;
  let submitted: TaskSubmission[];
  let active: Partial<JobRecord>[];
  let created: number;
  let removed: string[];

  const cloner: VoiceCloner = {
    providerId: 'p',
    label: 'P',
    version: 'test/1',
    available: () => true,
    requiresConsentClip: false,
    create: async () => ({ voiceId: `clone-${++created}` }),
    remove: async (voiceId) => {
      removed.push(voiceId);
      return 'deleted';
    },
  };
  let service: VoiceCloneService;
  const run = (): TaskRun => ({
    jobId: 'job-run' as Id,
    staging: dir,
    signal: new AbortController().signal,
    phase: () => undefined,
    warn: () => undefined,
    command: () => undefined,
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-voice-link-'));
    store = await LibraryStore.open({ dir: path.join(dir, 'library'), validateAudio: async () => ({ durationSec: 6 }) });
    submitted = [];
    active = [];
    created = 0;
    removed = [];
    service = new VoiceCloneService({
      store,
      jobs: {
        list: () => active,
        submitTask: async (submission: TaskSubmission) => {
          submitted.push(submission);
          return { jobId: `job-${submitted.length}` as Id };
        },
        artifacts: { put: async () => ({ artifactId: `sha256:${'a'.repeat(64)}` }) },
      } as unknown as JobManager,
      grants: { plan: () => ({ status: 'none' }), ensureDefault: () => undefined, begin: async () => () => undefined } as unknown as GrantService,
      cloner: () => cloner,
      customVoices: async (providerId) => ({ label: providerId, accepted: providerId !== 'preset-only' }),
      ffmpeg: async () => {
        throw new Error('ffmpeg is not used without sourceSeconds');
      },
      log: { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined } as never,
    });
  });

  afterEach(async () => {
    await store.idle();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const recorded = async () =>
    (
      await store.put({
        library: 'voices',
        content: { name: '录的', language: 'en-US', transcript: 'hello', origin: 'recorded', consent },
        file: { bytes: wav(1), fileName: 'ref.wav' },
      })
    ).entry;

  it('解除、删除条目、解除之后再克隆：从不请求远端删除用户自己的音色', async () => {
    const entry = await recorded();
    await service.link({ id: entry.id, providerId: 'p', voiceId: 'mine' }, user);
    // 填着 ID 时不能建克隆，也没有克隆可删。
    expect(await rejection(() => service.create({ id: entry.id, providerId: 'p' }, user))).toEqual({ rpc: 'conflict', code: 'VOICE_LINK_EXISTS' });
    expect(await rejection(() => service.remove({ id: entry.id, providerId: 'p' }))).toEqual({ rpc: 'not-found' });
    expect((await service.unlink({ id: entry.id, providerId: 'p' })).entry.links).toBeUndefined();

    await service.create({ id: entry.id, providerId: 'p' }, user);
    await submitted[0]!.run(run());
    expect(store.get({ library: 'voices', id: entry.id }).clones?.p).toMatchObject({ voiceId: 'clone-1', state: 'valid' });
    expect(removed).toEqual([]);

    const { entry: only } = await service.link({ providerId: 'p', voiceId: 'mine', name: '我', consent }, user);
    await store.remove('voices', only.id);
    expect(removed).toEqual([]);
  });

  it('没有录音的音色不能克隆；不收自定义音色的服务商、对外服务的客户端都拒绝', async () => {
    const { entry } = await service.link({ providerId: 'p', voiceId: 'mine', name: '我', consent }, user);
    expect(await rejection(() => service.create({ id: entry.id, providerId: 'q' }, user))).toEqual({ rpc: 'conflict', code: 'VOICE_REFERENCE_REQUIRED' });
    expect(await rejection(() => service.link({ id: entry.id, providerId: 'preset-only', voiceId: 'x' }, user))).toEqual({
      rpc: 'invalid-request',
      code: 'VOICE_LINK_UNSUPPORTED',
    });
    const mcp = { kind: 'service', service: 'mcp', clientId: 'c' } as unknown as JobSubmitter;
    expect(await rejection(() => service.link({ providerId: 'p', voiceId: 'x', name: '我', consent }, mcp))).toEqual({
      rpc: 'invalid-request',
      code: 'LIBRARY_ENTRY_NOT_APPLICABLE',
    });
    expect(submitted).toEqual([]);
    expect(store.list('voices')).toHaveLength(1);
  });

  it('正在这一家克隆时不能填；别家不受影响；提交之后才填上的，执行时不上传', async () => {
    const entry = await recorded();
    active = [{ kind: 'voiceClone', state: 'running', providerId: 'p', library: { entries: [{ library: 'voices', id: entry.id, version: 1, contentHash: entry.contentHash }] } }];
    expect(await rejection(() => service.link({ id: entry.id, providerId: 'p', voiceId: 'x' }, user))).toEqual({ rpc: 'conflict', code: 'VOICE_CLONE_IN_PROGRESS' });
    await service.link({ id: entry.id, providerId: 'q', voiceId: 'x' }, user);

    // 失败的克隆任务可以重试：重试之前填了 ID，执行时停下。
    active = [];
    await service.create({ id: entry.id, providerId: 'p' }, user);
    await service.link({ id: entry.id, providerId: 'p', voiceId: 'x' }, user);
    await expect(submitted[0]!.run(run())).rejects.toMatchObject({ code: 'VOICE_LINK_EXISTS' });
    expect(created).toBe(0);
    expect(removed).toEqual([]);
  });
});

describe('填的音色 ID 经真实的 Runtime 合成', () => {
  let dir: string;
  let runtime: RunningRuntime;
  let client: BaoCutClient;
  let fake: FakeProviderServer;
  const jobs = new Map<Id, JobRecord>();

  beforeEach(async () => {
    fake = await startFakeProviderServer(fakeQwenSpeechHandler(KEY));
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-voice-link-runtime-'));
    runtime = await startRuntime({
      home: resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') }),
      drivers: () => [],
      watchSpace: false,
      engineHost: null,
      modelWorker: null,
      initiator: { discoverer: null },
      nodes: { host: '127.0.0.1', advertiser: null },
      online: { baseUrls: { qwen: `${fake.origin}/compatible-mode/v1` }, http: { backoffMs: () => 5 } },
    });
    const { endpoint, token } = runtime.discovery;
    client = new BaoCutClient({
      resolve: async () => ({ endpoint, token }),
      client: { kind: 'desktop', name: 'test', version: '0' },
      reconnect: false,
    });
    await client.connect();
    jobs.clear();
    client.subscribeJobs({
      snapshot: (snapshot: JobsSnapshot) => {
        for (const job of snapshot.jobs) jobs.set(job.jobId, job);
      },
      event: (event: JobsEvent) => void (event.type === 'job.updated' && jobs.set(event.job.jobId, event.job)),
    });
  });

  afterEach(async () => {
    client.close();
    await runtime.close();
    await fake.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  async function settled(jobId: Id): Promise<JobRecord> {
    const deadline = Date.now() + 10_000;
    for (;;) {
      const job = jobs.get(jobId);
      if (job && (job.state === 'completed' || job.state === 'failed' || job.state === 'cancelled')) return job;
      if (Date.now() > deadline) throw new Error(`等任务 ${jobId} 超时`);
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }

  it('没连密钥也能先存；连上之后请求里是那个 ID；同一个 commandId 只建一个；换服务商时要先填那一家的', async () => {
    const commandId = newId('cmd');
    const params = { providerId: 'qwen', voiceId: 'qwen-tts-vc-demo-7f3a2c', name: '我的声音', language: 'zh-Hans', consent, commandId };
    const { entry } = await client.request('library.linkVoice', params);
    expect((await client.request('library.linkVoice', params)).entry.id).toBe(entry.id);
    expect((await client.request('library.list', { library: 'voices' })).entries).toEqual([
      expect.objectContaining({ id: entry.id, linkedOnly: true, links: [{ providerId: 'qwen', createdAt: expect.any(String) }], consentDeclared: true }),
    ]);

    await client.request('models.configure', { providerId: 'qwen', enabled: true, credential: KEY });
    const { jobId } = await client.request('models.synthesizeSpeech', { text: '你好', voice: `library:${entry.id}`, provider: 'qwen' });
    const job = await settled(jobId);
    expect(job).toMatchObject({ state: 'completed', providerId: 'qwen', modelId: 'qwen-audio-3.1-tts-plus' });
    const synthesis = fake.requests.filter((r) => r.method === 'POST');
    expect(synthesis).toHaveLength(1);
    expect((synthesis[0]!.json as { input: { voice: string } }).input.voice).toBe('qwen-tts-vc-demo-7f3a2c');

    expect(await rejection(() => client.request('library.linkVoice', { id: entry.id, providerId: 'groq', voiceId: 'x' }))).toEqual({
      rpc: 'invalid-request',
      code: 'VOICE_LINK_UNSUPPORTED',
    });
    expect(await rejection(() => client.request('library.unlinkVoice', { id: entry.id, providerId: 'qwen' }))).toEqual({ rpc: 'conflict', code: 'VOICE_LINK_LAST' });
    expect(fake.requests.filter((r) => r.method === 'DELETE')).toEqual([]);
  });
});
