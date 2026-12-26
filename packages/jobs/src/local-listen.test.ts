import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MANIFEST_FILE, ModelCatalog, ProviderFailure, type BundleDefinition } from '@baocut/models';
import { FAKE_MODEL_WORKER } from './index.ts';
import { LocalTranscribeProvider } from './local-provider.ts';

/**
 * 听一小段正在说的话（录制提词器设计 §5.2；Model Worker 协议规范 §2.5.8）：本地 Provider 的 `hear()` 在假的 Model Worker 里执行。
 * 模型包是测试用的，只带 `asr` 组件。
 */

const ASR: BundleDefinition = {
  bundleId: 'asr-test@mlx',
  capability: 'transcribe',
  backend: 'mlx',
  device: 'metal',
  label: 'asr-test',
  components: { asr: { family: 'qwen3-asr', repo: 'test/asr', revision: 'r1' } },
};
const RATE = 16_000;

async function writeRepo(root: string, repo: string): Promise<void> {
  const dir = path.join(root, ...repo.split('/'));
  await fs.mkdir(dir, { recursive: true });
  const content = `weights of ${repo}`;
  await fs.writeFile(path.join(dir, 'model.safetensors'), content);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');
  await fs.writeFile(
    path.join(dir, MANIFEST_FILE),
    JSON.stringify({ format_version: 1, repo, revision: 'r1', files: [{ path: 'model.safetensors', size: content.length, sha256 }] }),
  );
}

/** `voiced` 秒有声，之后 `quiet` 秒没有。 */
function audio(voiced: number, quiet = 0): Int16Array {
  const pcm = new Int16Array(Math.round((voiced + quiet) * RATE));
  pcm.fill(1000, 0, Math.round(voiced * RATE));
  return pcm;
}

describe('听一小段正在说的话（假 Model Worker）', () => {
  let dir: string;
  let controlFile: string;
  let recordFile: string;
  let catalog: ModelCatalog;
  let worker: LocalTranscribeProvider;

  const control = (value: Record<string, unknown> = {}) =>
    fs.writeFile(controlFile, JSON.stringify({ record: recordFile, capabilities: ['transcribe', 'listen'], ...value }));
  const recorded = async (): Promise<Array<Record<string, unknown>>> =>
    (await fs.readFile(recordFile, 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  const hear = (pcm: Int16Array, extra: { language?: string; freshFromMs?: number } = {}) => worker.hear(ASR.bundleId, { pcm, ...extra });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-local-listen-'));
    controlFile = path.join(dir, 'control.json');
    recordFile = path.join(dir, 'runs.jsonl');
    await control();
    const models = path.join(dir, 'models');
    await writeRepo(models, 'test/asr');
    catalog = new ModelCatalog({ root: models, bundles: [ASR], platform: 'darwin', arch: 'arm64' });
    worker = new LocalTranscribeProvider({
      catalog,
      command: () => ({ command: process.execPath, args: [FAKE_MODEL_WORKER, '--control', controlFile] }),
      env: async () => process.env,
      idleMs: 60_000,
    });
  });

  afterEach(async () => {
    await worker.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('声音原样交给 Worker，拿回文字；模型包的状态一直是 ready，不来回跳成 busy', async () => {
    await control({ heard: 'hello there', listenMs: 60 });
    await hear(new Int16Array(RATE / 10));
    const states = new Set<string | undefined>();
    const result = hear(audio(1.5), { language: 'en', freshFromMs: 500 });
    const poll = setInterval(() => void catalog.status(ASR.bundleId).then((s) => states.add(s?.state)), 5);
    expect(await result).toMatchObject({ speech: true, text: 'hello there' });
    clearInterval(poll);
    expect((await recorded())[1]).toMatchObject({ method: 'listen.run', language: 'en', freshFromMs: 500, seconds: 1.5 });
    expect([...states]).toEqual(['ready']);
    expect(await catalog.status(ASR.bundleId)).toMatchObject({ state: 'ready' });
  });

  it('切出来的一段（`subarray`）只交这一段', async () => {
    const pcm = audio(1, 1);
    expect(await hear(pcm.subarray(RATE))).toMatchObject({ speech: false, text: '' });
    expect((await recorded())[0]).toMatchObject({ seconds: 1 });
  });

  it('没听过的部分没有人声：不给文字', async () => {
    expect(await hear(audio(1, 1), { freshFromMs: 1000 })).toMatchObject({ speech: false, text: '' });
  });

  it('同一个模型包正忙：不排队，马上报 worker-busy', async () => {
    await control({ listenMs: 100 });
    const first = hear(audio(1));
    await expect(hear(audio(1))).rejects.toMatchObject({ kind: 'crashed', details: { reason: 'worker-busy' } });
    expect(await first).toMatchObject({ speech: true });
  });

  it('Worker 不会听（旧的 Worker）：load-failed（capability-missing），模型包不停用', async () => {
    await control({ capabilities: ['transcribe'] });
    const error = await hear(audio(1)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderFailure);
    expect(error).toMatchObject({ kind: 'load-failed', details: { reason: 'unsupported', detail: 'capability-missing' } });
    expect(catalog.blocked(ASR.bundleId)).toBe(false);
  });

  it('Worker 的错误：不认的语言是 protocol，这个模型听不了是 load-failed；之后照常可用', async () => {
    await control({ faults: ['listen-error:LANGUAGE_UNSUPPORTED'] });
    await expect(hear(audio(1), { language: 'xx' })).rejects.toMatchObject({ kind: 'protocol', details: { workerCode: 'LANGUAGE_UNSUPPORTED' } });
    await control({ faults: ['listen-error:MODEL_UNSUPPORTED'] });
    await expect(hear(audio(1))).rejects.toMatchObject({ kind: 'load-failed', details: { reason: 'unsupported', workerCode: 'MODEL_UNSUPPORTED' } });
    await control();
    expect(await hear(audio(1))).toMatchObject({ speech: true });
  });

  it('听的时候 Worker 退出：算一次崩溃，下一次重新起', async () => {
    await control({ faults: ['crash-on-listen'] });
    await expect(hear(audio(1))).rejects.toMatchObject({ kind: 'crashed', details: { exitCode: 70 } });
    await control();
    expect(await hear(audio(1))).toMatchObject({ speech: true });
  });

  it('加载时取消：抛出取消的原因，不交给 Worker；之后照常可用', async () => {
    await control({ faults: ['slow-load'] });
    const controller = new AbortController();
    const reason = new Error('stop');
    setTimeout(() => controller.abort(reason), 50);
    await expect(worker.hear(ASR.bundleId, { pcm: audio(1) }, controller.signal)).rejects.toBe(reason);
    expect(await recorded()).toEqual([]);
    expect(await hear(audio(1))).toMatchObject({ speech: true });
  });
});
