import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IMAGE_PNG_CONTRACT, MANIFEST_FILE, ModelCatalog, ProviderFailure, type BundleDefinition } from '@baocut/models';
import { FAKE_MODEL_WORKER } from './index.ts';
import { LocalTranscribeProvider } from './local-provider.ts';
import { parseImageHeader } from './pipelines/image-header.ts';

/**
 * 本地图片放大（架构设计 §7.9、Model Worker 协议规范 §2.5.7）：本地 Provider 的 `upscale()` 在假的 Model Worker 里执行。模型包是
 * 测试用的放大包（一个 `upscale` 组件）。
 */

const BUNDLE = 'sr@cpu';
const BUNDLES: BundleDefinition[] = [
  {
    bundleId: BUNDLE,
    capability: 'upscale',
    backend: 'candle',
    device: 'cpu',
    label: 'SR',
    components: { upscale: { family: 'kandinsky-image-sr', repo: 'test/sr', revision: 'r-sr' } },
    upscale: { family: 'kandinsky-image-sr', factors: [1, 2, 4], creativity: { min: 0, max: 8, default: 4 }, maxOutputEdge: 8192, peakBytes: 1 },
  },
];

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

/** 一张 RGB 的纯色 PNG（假 Worker 只读文件头的宽高）。 */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x40)]);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function crc32(bytes: Buffer): number {
  let c = 0xffffffff;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return (c ^ 0xffffffff) >>> 0;
}

describe('本地图片放大（假 Model Worker）', () => {
  let dir: string;
  let controlFile: string;
  let recordFile: string;
  let catalog: ModelCatalog;
  let provider: LocalTranscribeProvider;

  const control = (value: Record<string, unknown>) => fs.writeFile(controlFile, JSON.stringify({ record: recordFile, ...value }));

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-local-upscale-'));
    controlFile = path.join(dir, 'control.json');
    recordFile = path.join(dir, 'runs.jsonl');
    await control({ capabilities: ['upscale'] });
    const models = path.join(dir, 'models');
    await writeRepo(models, 'test/sr', 'r-sr');
    catalog = new ModelCatalog({ root: models, bundles: BUNDLES });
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

  async function image(): Promise<{ file: string; staging: string }> {
    const file = path.join(dir, 'in.png');
    await fs.writeFile(file, png(6, 4));
    const staging = path.join(dir, 'staging');
    await fs.mkdir(staging, { recursive: true });
    return { file, staging };
  }

  it('job.run（upscale）：图片、倍数与创意交给 Worker，输出是 staging 里的 upscaled.png，进度按块', async () => {
    const { file, staging } = await image();
    const progress: Array<[number, number]> = [];
    const outcome = await provider.upscale(
      { bundleId: BUNDLE, jobId: 'job_1', image: file, factor: 2, creativity: 3, staging },
      new AbortController().signal,
      (done, total) => progress.push([done, total]),
    );
    expect(outcome).toMatchObject({ outcome: 'completed', file: path.join(staging, 'upscaled.png'), width: 12, height: 8 });
    if (outcome.outcome !== 'completed') return;
    expect(outcome.workerVersion).toEqual(expect.any(String));
    expect(parseImageHeader(await fs.readFile(outcome.file))).toMatchObject({ mediaType: 'image/png', width: 12, height: 8 });
    expect(progress.at(-1)).toEqual([2, 2]);
    const run = JSON.parse((await fs.readFile(recordFile, 'utf8')).split('\n')[0]!) as Record<string, unknown>;
    expect(run).toMatchObject({ capability: 'upscale', options: { image: { file }, factor: 2, creativity: 3 }, staging, outputContract: IMAGE_PNG_CONTRACT });
  });

  it('Worker 不声明 upscale：load-failed（capability-missing），模型包不停用', async () => {
    await control({ capabilities: ['transcribe'] });
    const { file, staging } = await image();
    const error = await provider
      .upscale({ bundleId: BUNDLE, jobId: 'job_2', image: file, factor: 4, creativity: 4, staging }, new AbortController().signal)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderFailure);
    expect(error).toMatchObject({ kind: 'load-failed', details: { detail: 'capability-missing', family: 'kandinsky-image-sr' } });
    expect(catalog.blocked(BUNDLE)).toBe(false);
  });

  it('取消：返回 cancelled，不留下输出', async () => {
    await control({ capabilities: ['upscale'], faults: ['slow'] });
    const { file, staging } = await image();
    const abort = new AbortController();
    const pending = provider.upscale({ bundleId: BUNDLE, jobId: 'job_3', image: file, factor: 2, creativity: 4, staging }, abort.signal, () => abort.abort());
    await expect(pending).resolves.toEqual({ outcome: 'cancelled' });
    expect(await fs.stat(path.join(staging, 'upscaled.png')).catch(() => null)).toBeNull();
  });
});
