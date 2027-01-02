import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { CatalogListResult, ModelInstallResult, RuntimeInfo } from '@baocut/protocol';
import { defaultTranscribeBundle as modelsDefault } from '../../../../packages/models/src/bundle-registry.ts';
import { M } from '../cli-copy.ts';
import { Output } from '../envelope.ts';
import type { Session } from '../runtime/connection.ts';
import { FakeClient, captureOutput, jobRecord } from '../testing/fake-client.ts';
import { buildTree, type CatalogCommand } from './command-tree.ts';
import { defaultGlobals, type GlobalFlags } from './flags.ts';
import { defaultTranscribeBundle, runTool, spill } from './run.ts';
import { loadSnapshot } from './snapshot.ts';

const snapshot = loadSnapshot();
if (!snapshot) throw new Error('没有目录快照：先运行 npm run build:catalog');
const tree = buildTree(snapshot.tools);

function command(noun: string, verb?: string): CatalogCommand {
  return verb === undefined ? tree.verbs.get(noun)! : tree.nouns.get(noun)!.get(verb)!;
}

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function setup(target: CatalogCommand, args: Record<string, unknown>, globals: Partial<GlobalFlags> = {}) {
  const fake = new FakeClient();
  const captured = captureOutput(true);
  const session: Session = { client: fake.client, info: {} as RuntimeInfo, started: false, catalog: snapshot as CatalogListResult };
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-cli-run-'));
  dirs.push(cwd);
  const run = () =>
    runTool({ session, command: target, args, globals: { ...defaultGlobals(), json: true, ...globals }, cwd, output: captured.output });
  return { fake, run, ...captured };
}

/** 提交之后由 Runtime 推的任务记录。 */
function later(fake: FakeClient, ...records: Parameters<typeof jobRecord>[0][]): void {
  setTimeout(() => {
    fake.snapshot([]);
    for (const record of records) fake.emit(jobRecord(record));
  }, 5);
}

describe('runTool：等任务（Agent 面设计 §5.2、§5.4）', () => {
  it('任务失败按错误码给退出码：要用户做事的 2，其余 1；待对账（needs-reconciliation）按失败算', async () => {
    const cases = [
      { state: 'failed', error: { code: 'TOOL_CONSENT_REQUIRED', message: '要同意' }, exit: 2, code: 'TOOL_CONSENT_REQUIRED' },
      { state: 'failed', error: { code: 'MEDIA_DECODE_FAILED', message: '解不开' }, exit: 1, code: 'MEDIA_DECODE_FAILED' },
      { state: 'cancelled', error: null, exit: 1, code: 'JOB_CANCELLED' },
      { state: 'needs-reconciliation', error: null, exit: 1, code: 'JOB_NEEDS_RECONCILIATION' },
    ] as const;
    for (const item of cases) {
      const { fake, run, envelope } = setup(command('transcode'), { files: ['a.mp4'] });
      fake.tools.transcode = () => {
        later(fake, { jobId: 'job_1', state: item.state, error: item.error as never });
        return { ok: true, result: { jobId: 'job_1', next: '用 jobs_wait 等它结束' } };
      };
      fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: item.state, next: '看看 error' } });
      expect(await run(), item.state).toBe(item.exit);
      const body = envelope();
      expect(body.ok).toBe(false);
      expect(body.error.code).toBe(item.code);
      expect(body.error.next).toBe('看看 error');
      expect(body.error.job.next).toBeUndefined();
    }
  });

  it('完成：JSON 信封里 next 只在顶层出现一次', async () => {
    const { fake, run, envelope } = setup(command('transcode'), { files: ['a.mp4'] });
    fake.tools.transcode = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return { ok: true, result: { jobId: 'job_1', next: '用 jobs_wait 等它结束' } };
    };
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'completed', outputs: [], next: '把产物给用户' } });
    expect(await run()).toBe(0);
    const body = envelope();
    expect(body.next).toBe('把产物给用户');
    expect(body.result.next).toBeUndefined();
    expect(body.result.job.next).toBeUndefined();
    expect(body.result.job.state).toBe('completed');
  });

  it('录屏完成：导入的结果字段放到顶层（屏幕录制设计 §12）', async () => {
    const { fake, run, envelope } = setup(command('record'), { countdown: 0 });
    const recorded = {
      videoId: 'vid_1',
      recordingId: 'rec_1',
      manifestDocumentId: 'doc_manifest',
      screenViewDocumentId: 'doc_view',
      groupId: 'lg_1',
      itemIds: ['item_screen', 'item_mic'],
      duration: 12.5,
      autoZoomPending: false,
    };
    fake.tools.record = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return { ok: true, result: { jobId: 'job_1', recordingId: 'rec_1', state: 'recording', next: '停止用 recordings_stop' } };
    };
    fake.tools.jobs_inspect = () => ({
      ok: true,
      result: { jobId: 'job_1', kind: 'recording', state: 'completed', recording: { recordingId: 'rec_1', result: recorded } },
    });
    expect(await run()).toBe(0);
    const body = envelope();
    expect(body.result).toMatchObject({ ...recorded, jobId: 'job_1', state: 'completed' });
    expect(body.result.job.recording.result).toEqual(recorded);
  });

  it('完成：提交回执里的 state 换成终态，与 job.state 一致', async () => {
    const { fake, run, envelope } = setup(command('transcode'), { files: ['a.mp4'] });
    fake.tools.transcode = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return { ok: true, result: { jobId: 'job_1', kind: 'transcode', state: 'queued', next: '用 jobs_wait 等它结束' } };
    };
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'completed', outputs: [], next: '把产物给用户' } });
    expect(await run()).toBe(0);
    const body = envelope();
    expect(body.result.state).toBe('completed');
    expect(body.result.job.state).toBe('completed');
    expect(body.result.kind).toBe('transcode');
  });

  it('完成：导出回执里提交时定下的 files 换成实际写下的文件名（重名加了序号）', async () => {
    const { fake, run, envelope } = setup(command('export'), { video: 'demo', kind: 'video', format: 'mp4' });
    const dir = path.join(os.tmpdir(), 'exports');
    fake.tools.export = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return { ok: true, result: { jobId: 'job_1', kind: 'export', state: 'queued', dir, files: ['a.mp4'], next: '用 jobs_wait 等它结束' } };
    };
    fake.tools.jobs_inspect = () => ({
      ok: true,
      result: { jobId: 'job_1', state: 'completed', outputs: [{ artifactId: 'sha256:1', path: path.join(dir, 'a (2).mp4') }], next: '把产物给用户' },
    });
    expect(await run()).toBe(0);
    const body = envelope();
    expect(body.result.files).toEqual(['a (2).mp4']);
    expect(body.result.outputs[0].path).toBe(path.join(dir, 'a (2).mp4'));
  });

  it('完成：没有写成文件的输出时 files 保持提交时的', async () => {
    const { fake, run, envelope } = setup(command('export'), { video: 'demo', kind: 'video', format: 'mp4' });
    fake.tools.export = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return { ok: true, result: { jobId: 'job_1', kind: 'export', state: 'queued', files: ['a.mp4'], next: '用 jobs_wait 等它结束' } };
    };
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'completed', outputs: [], next: '把产物给用户' } });
    expect(await run()).toBe(0);
    expect(envelope().result.files).toEqual(['a.mp4']);
  });

  it('--timeout 到时：WAIT_TIMEOUT，退出码 1，任务继续，next 是 baocut jobs wait', async () => {
    const { fake, run, envelope } = setup(command('transcode'), { files: ['a.mp4'] }, { timeout: 0.05 });
    fake.tools.transcode = () => {
      later(fake, { jobId: 'job_1', state: 'running' });
      return { ok: true, result: { jobId: 'job_1' } };
    };
    expect(await run()).toBe(1);
    expect(envelope().error).toMatchObject({ code: 'WAIT_TIMEOUT', jobId: 'job_1', state: 'running', next: 'baocut jobs wait job_1' });
    expect(fake.calls.map((call) => call.method)).not.toContain('jobs.cancel');
  });

  it('compositions bake：等烘焙任务到终态，结果带要烘的段、跳过的与 job 里每段的 baked', async () => {
    const { fake, run, envelope } = setup(command('compositions', 'bake'), { video: 'demo' });
    const items = [{ itemId: 'item_a', name: 'Title', frames: 90 }];
    const skipped = [{ itemId: 'item_b', name: null, reason: 'retimed' }];
    fake.tools.compositions_bake = () => {
      later(fake, { jobId: 'job_7', kind: 'bake', state: 'completed' });
      return { ok: true, result: { videoId: 'video_1', jobId: 'job_7', items, skipped, next: 'wait' } };
    };
    const baked = [{ itemId: 'item_a', artifactId: 'asset_p@2', bake: { renderer: 'drawop-cpu' } }];
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_7', state: 'completed', result: { baked }, next: 'export again' } });
    expect(await run()).toBe(0);
    const body = envelope();
    expect(body.result).toMatchObject({ videoId: 'video_1', jobId: 'job_7', items, skipped, job: { state: 'completed', result: { baked } } });
    expect(body.next).toBe('export again');
  });

  it('compositions bake：没有要烘的段时 jobId 为 null，不等、立即以 0 返回', async () => {
    const { fake, run, envelope } = setup(command('compositions', 'bake'), { video: 'demo', items: ['item_a'] });
    const skipped = [{ itemId: 'item_a', name: 'Title', reason: 'current' }];
    fake.tools.compositions_bake = () => ({ ok: true, result: { videoId: 'video_1', jobId: null, items: [], skipped, next: 'nothing queued' } });
    expect(await run()).toBe(0);
    expect(envelope()).toMatchObject({ ok: true, result: { jobId: null, items: [], skipped }, next: 'nothing queued' });
    expect(fake.toolCalls()).toEqual(['compositions_bake']);
  });

  it('jobs retry：只认结果里 attempt 之后的记录，之前那次的失败不算', async () => {
    const { fake, run, envelope } = setup(command('jobs', 'retry'), { jobId: 'job_9' });
    fake.tools.jobs_retry = () => {
      setTimeout(() => {
        fake.snapshot([jobRecord({ jobId: 'job_9', state: 'failed', attempt: 1, error: { code: 'X', message: '上一次' } as never })]);
        setTimeout(() => fake.emit(jobRecord({ jobId: 'job_9', state: 'completed', attempt: 2 })), 10);
      }, 5);
      return { ok: true, result: { jobId: 'job_9', attempt: 2 } };
    };
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_9', state: 'completed', attempt: 2 } });
    expect(await run()).toBe(0);
    expect(envelope().result.job).toMatchObject({ state: 'completed', attempt: 2 });
  });
});

describe('runTool：jobs wait 不调 jobs_wait，与默认等待同一条路径', () => {
  it('等到完成：退出码 0，带 job；不调 jobs_wait', async () => {
    const { fake, run, envelope } = setup(command('jobs', 'wait'), { jobId: 'job_1' });
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'completed' } });
    fake.methods['jobs.inspect'] = () => {
      later(fake, { jobId: 'job_1', state: 'completed' });
      return jobRecord({ jobId: 'job_1', state: 'running' });
    };
    expect(await run()).toBe(0);
    expect(envelope().result).toMatchObject({ jobId: 'job_1', job: { state: 'completed' } });
    expect(fake.toolCalls()).not.toContain('jobs_wait');
  });

  it('已经失败的：按错误码给退出码（要授权是 2）', async () => {
    const { fake, run, envelope } = setup(command('jobs', 'wait'), { jobId: 'job_1' });
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'failed' } });
    fake.methods['jobs.inspect'] = () =>
      jobRecord({ jobId: 'job_1', state: 'failed', error: { code: 'GRANT_REQUIRED', message: '要授权' } as never });
    expect(await run()).toBe(2);
    expect(envelope().error.code).toBe('GRANT_REQUIRED');
  });

  it('--timeout（或 --timeout-sec）到时 WAIT_TIMEOUT，退出码 1', async () => {
    const { fake, run, envelope } = setup(command('jobs', 'wait'), { jobId: 'job_1' }, { timeout: 0.05 });
    fake.tools.jobs_inspect = () => ({ ok: true, result: { jobId: 'job_1', state: 'running' } });
    fake.methods['jobs.inspect'] = () => jobRecord({ jobId: 'job_1', state: 'running' });
    expect(await run()).toBe(1);
    expect(envelope().error).toMatchObject({ code: 'WAIT_TIMEOUT', next: 'baocut jobs wait job_1' });
  });

  it('看不到的任务：jobs_inspect 的错误原样给出', async () => {
    const { fake, run, envelope } = setup(command('jobs', 'wait'), { jobId: 'job_x' });
    fake.tools.jobs_inspect = () => ({ ok: false, error: { code: 'JOB_NOT_FOUND', message: '没有这个任务' } });
    expect(await run()).toBe(1);
    expect(envelope().error.code).toBe('JOB_NOT_FOUND');
    expect(fake.subscribed).toBe(false);
  });
});

describe('runTool：models install 先报大小（§4.3）', () => {
  const plan = (overrides: Partial<ModelInstallResult['plan']> = {}): ModelInstallResult['plan'] =>
    ({
      bundleId: 'qwen3-asr-0.6b@candle',
      components: [{ component: 'asr', repo: 'org/asr', revision: 'r', action: 'download', files: ['a'], bytes: 1_500_000_000 }],
      downloadBytes: 1_500_000_000,
      estimatedBytes: 1_500_000_000,
      confirmBytes: 1_500_000_000,
      resumedBytes: 0,
      source: 'huggingface.co',
      upToDate: false,
      ...overrides,
    }) as ModelInstallResult['plan'];

  it('没有 --yes：只取计划，不下载；CONFIRMATION_REQUIRED（退出码 4）带包名、大小与 next', async () => {
    const { fake, run, envelope } = setup(command('models', 'install'), {});
    fake.methods['models.install'] = (params) => ({ plan: plan({ bundleId: params.bundleId as string }), jobId: null });
    expect(await run()).toBe(4);
    const error = envelope().error;
    expect(error).toMatchObject({ code: 'CONFIRMATION_REQUIRED', bundleId: defaultTranscribeBundle(), downloadBytes: 1_500_000_000 });
    expect(error.size).toBe('1.4 GB');
    expect(error.next).toBe(`baocut models install --bundle-id ${defaultTranscribeBundle()} --yes`);
    expect(fake.calls).toEqual([{ method: 'models.install', params: { bundleId: defaultTranscribeBundle() } }]);
  });

  it('已经装好或正在下载：照常调用工具（它不会再下载）；有 --yes 时不另取计划', async () => {
    const upToDate = setup(command('models', 'install'), { bundleId: 'b' });
    upToDate.fake.methods['models.install'] = () => ({ plan: plan({ bundleId: 'b', upToDate: true }), jobId: null });
    upToDate.fake.tools.models_install = () => ({ ok: true, result: { jobId: null, bundleId: 'b' } });
    expect(await upToDate.run()).toBe(0);
    expect(upToDate.fake.toolCalls()).toEqual(['models_install']);

    const confirmed = setup(command('models', 'install'), { bundleId: 'b' }, { yes: true, wait: false });
    confirmed.fake.tools.models_install = () => ({ ok: true, result: { jobId: 'job_1', bundleId: 'b' } });
    expect(await confirmed.run()).toBe(0);
    expect(confirmed.fake.calls.map((call) => call.method)).toEqual(['catalog.call']);
  });

  it('默认的转写模型包与 @baocut/models 相同', () => {
    for (const [platform, arch] of [
      ['darwin', 'arm64'],
      ['darwin', 'x64'],
      ['win32', 'x64'],
      ['linux', 'arm64'],
    ] as const) {
      expect(defaultTranscribeBundle(platform, arch)).toBe(modelsDefault(platform, arch));
    }
  });
});

describe('结果就是文字的命令（textResult，命令与协议规范 §11.7）', () => {
  const plan = command('translations', 'plan');
  const result = { ok: true as const, result: { total: 2, text: 'Translate into zh-Hans: 2 sentences.\n\n1 Hi.', next: 'baocut translations apply demo --answers @answers.txt' } };

  function piped(globals: Partial<GlobalFlags> = {}) {
    const fake = new FakeClient();
    fake.tools.translations_plan = () => result;
    const chunks: string[] = [];
    const stdout = { write: (text: string) => chunks.push(text) > 0 } as unknown as NodeJS.WritableStream;
    const all = { ...defaultGlobals(), ...globals };
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-cli-run-'));
    dirs.push(cwd);
    const session: Session = { client: fake.client, info: {} as RuntimeInfo, started: false, catalog: snapshot as CatalogListResult };
    const output = new Output({ json: all.json, stdout, stderr: stdout });
    return { cwd, stdout: () => chunks.join(''), run: () => runTool({ session, command: plan, args: { video: 'demo', to: 'zh-Hans' }, globals: all, cwd, output }) };
  }

  it('输出到管道时也打印文字与下一步，不写信封；给了 --json 才写', async () => {
    const plain = piped();
    expect(await plain.run()).toBe(0);
    expect(plain.stdout()).toBe(`${result.result.text}\n\n${M.nextLabel}: ${result.result.next}\n`);
    const json = piped({ json: true });
    expect(await json.run()).toBe(0);
    expect(JSON.parse(json.stdout())).toEqual({ ok: true, result: { total: 2, text: result.result.text }, next: result.result.next });
  });

  it('给了 --result-file 时照常落盘', async () => {
    const filed = piped({ resultFile: 'plan.json' });
    await filed.run();
    expect(JSON.parse(filed.stdout()).result.truncated).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(filed.cwd, 'plan.json'), 'utf8')).total).toBe(2);
  });
});

describe('大结果落盘（§5.5）', () => {
  it('写明覆盖范围与继续读取的参数：顶层键、数组条数、文件、建议的 --max-bytes 与分页旗标', () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-cli-spill-'));
    dirs.push(cwd);
    const result = {
      videoId: 'v1',
      items: Array.from({ length: 300 }, (_, i) => ({ id: `item_${i}`, text: 'x'.repeat(20) })),
      next: '下一步',
    };
    const spilled = spill(
      { globals: { ...defaultGlobals(), maxBytes: 1024 }, cwd, command: command('videos', 'inspect') },
      result,
    ) as Record<string, any>;
    expect(spilled.truncated).toBe(true);
    expect(JSON.parse(fs.readFileSync(spilled.path, 'utf8'))).toEqual(result);
    expect(spilled.coverage).toEqual({ keys: ['videoId', 'items'], arrays: { items: 300 } });
    expect(spilled.continueWith.file).toBe(spilled.path);
    expect(spilled.continueWith.maxBytes).toBeGreaterThanOrEqual(spilled.bytes);
    expect(spilled.continueWith.paging).toEqual(['--from-seconds', '--to-seconds', '--limit']);

    const chosen = spill(
      { globals: { ...defaultGlobals(), resultFile: 'out/full.json' }, cwd, command: command('videos', 'inspect') },
      { a: 1 },
    ) as Record<string, any>;
    expect(chosen.path).toBe(path.join(cwd, 'out', 'full.json'));
  });
});
