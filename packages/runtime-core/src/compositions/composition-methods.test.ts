import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import { resolveElectronBinary } from '@baocut/code-runtime';
import {
  RpcError,
  newId,
  type CompositionImportResult,
  type CompositionItem,
  type Id,
  type JobRecord,
  type Project,
  type TextItem,
} from '@baocut/protocol';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { resolveExportWorkerCommand } from '../exports/video-export.ts';
import { resolveEngineHostCommand } from '../videos/engine-host.ts';
import { startRuntime, type RunningRuntime } from '../runtime.ts';

/**
 * `compositions.preview` / `compositions.import` 经 RPC（架构设计 §8）：界面不经过智能体，用技能里的下三分之一样例
 * （lower-third/16x9.html）当内联文件预览、导入；帧回媒体句柄，导入带 `conversationId` 时会话里放变更卡，错误码在 `details`。
 * 需要 engine-host、Render Worker、ffmpeg 与 Electron，缺了就跳过。
 */

const engine = resolveEngineHostCommand();
const worker = resolveExportWorkerCommand(engine);
const electron = resolveElectronBinary();
const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

const EXEMPLAR = fileURLToPath(
  new URL('../../../../skills/baocut/built-in-skills/motion-graphics/exemplars/lower-third/16x9.html', import.meta.url),
);
const LONG = { timeoutMs: 600_000 };
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'interrupted']);

async function until<T>(read: () => Promise<T | null | undefined | false>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('等待超时');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function rejection(promise: Promise<unknown>): Promise<RpcError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(RpcError);
  return error as RpcError;
}

describe.skipIf(!engine || !worker || !ffmpeg || !electron)('代码画面 RPC（桌面连接，真实引擎与 Electron）', () => {
  let dir: string;
  let runtime: RunningRuntime;
  let client: BaoCutClient;
  let project: Project;
  let conversationId: Id;
  let videoId: Id;
  let html: string;
  /** 第一条测试在前台烘焙并放置的实例；后面的测试拿它验证替身过期。 */
  let firstImport: CompositionImportResult;

  const inline = () => [{ path: 'index.html', content: html }];
  const video = () => runtime.videos.mirror(videoId)!.video;
  const item = (itemId: Id) => video().sequences[video().rootSequenceId]!.items.find((i) => i.id === itemId) as CompositionItem | undefined;
  const settled = (jobId: Id, timeoutMs: number) =>
    until(async () => {
      const job: JobRecord = await client.request('jobs.inspect', { jobId });
      return TERMINAL.has(job.state) ? job : null;
    }, timeoutMs);

  beforeAll(async () => {
    html = await fs.readFile(EXEMPLAR, 'utf8');
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-composition-methods-')));
    runtime = await startRuntime({
      home: resolveRuntimeHome({ BAOCUT_HOME: dir }),
      drivers: () => [],
      watchSpace: false,
      engineHost: engine,
      videoGraceMs: 100,
      modelWorker: null,
    });
    const { endpoint, token } = runtime.discovery;
    client = new BaoCutClient({
      resolve: async () => ({ endpoint, token }),
      client: { kind: 'desktop', name: 'test', version: '0' },
      reconnect: false,
    });
    await client.connect();
    ({ project } = await client.request('projects.create', { name: '代码画面 RPC' }));
    ({
      conversation: { id: conversationId },
    } = await client.request('conversations.create', { projectId: project.id }));
    const opened = await client.request('videos.create', {
      projectId: project.id,
      name: '下三分之一',
      width: 1920,
      height: 1080,
      fps: { num: 30, den: 1 },
    });
    videoId = opened.ref.videoId;
  }, 120_000);

  afterAll(async () => {
    client?.close();
    await runtime?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('compositions.preview：内联文件取帧，帧写在项目的 .baocut-out/frames/<videoId>/，回媒体句柄', async () => {
    const preview = await client.request(
      'compositions.preview',
      { video: videoId, files: [{ path: 'index.html', content: html }], at: ['1', '1', '9'] },
      LONG,
    );
    expect(preview).toMatchObject({ videoId, compositionId: 'main', width: 1920, height: 1080, durationSeconds: 4, alpha: true });
    expect(preview.frames).toHaveLength(3);
    const [a, b, c] = preview.frames;
    expect(a!.sha256).toBe(b!.sha256);
    expect(a!.clamped).toBe(false);
    expect(c!.clamped).toBe(true);
    expect(a!.media).toMatchObject({ mimeType: 'image/png', url: expect.any(String) });
    expect(a!.media.size).toBeGreaterThan(0);
    const framesDir = path.join(project.path, '.baocut-out', 'frames', videoId);
    expect(await fs.readdir(framesDir)).toContain(a!.media.fileName);
  }, 300_000);

  it('compositions.import：内联文件验证、烘焙、导入并放置；带 conversationId 时会话里有变更卡', async () => {
    const before = runtime.videos.mirror(videoId)!.video.revision;
    const imported = await client.request(
      'compositions.import',
      { video: videoId, files: [{ path: 'index.html', content: html }], name: '下三分之一', conversationId },
      LONG,
    );
    expect(imported).toMatchObject({
      status: 'committed',
      videoId,
      revision: { before },
      capabilities: { alpha: true, width: 1920, height: 1080, durationFrames: 120 },
      verification: { status: 'passed' },
      bundle: {
        compositionId: 'main',
        width: 1920,
        height: 1080,
        fps: { num: 30, den: 1 },
        durationFrames: 120,
        synthesizedManifest: true,
      },
      prerender: { frames: 120, hasAlpha: true },
      itemId: expect.any(String),
      trackId: expect.any(String),
    });
    expect('approval' in imported).toBe(false);
    firstImport = imported;

    const video = runtime.videos.mirror(videoId)!.video;
    expect(video.revision).toBe(imported.revision.after);
    const item = video.sequences[video.rootSequenceId]!.items.find((i) => i.id === imported.itemId) as CompositionItem;
    expect(item).toMatchObject({
      type: 'composition',
      source: { kind: 'bundle', assetRef: { id: imported.bundle.assetId, revision: imported.bundle.revision } },
      prerender: { id: imported.prerender!.assetId, revision: imported.prerender!.revision },
    });

    const { items } = await client.request('conversations.get', { conversationId });
    const changes = items.filter((i) => i.kind === 'video-change');
    // 两笔提交（导入素材、放置片段），两张卡。
    expect(changes).toHaveLength(2);
    for (const change of changes) expect(change).toMatchObject({ taskId: null, videoId });
  }, 600_000);

  it('错误：视频没打开、path 出了项目目录、会话不存在', async () => {
    const notOpen = await rejection(
      client.request('compositions.import', { video: 'vid_missing', files: [{ path: 'index.html', content: html }] }),
    );
    expect(notOpen.code).toBe('not-found');
    expect(notOpen.details).toMatchObject({ code: 'VIDEO_NOT_OPEN' });

    const outside = await rejection(client.request('compositions.preview', { video: videoId, path: '..', at: ['0'] }, LONG));
    expect(outside.code).toBe('forbidden');
    expect(outside.details).toMatchObject({ code: 'PATH_OUTSIDE_PROJECT', detail: expect.any(String) });

    const revision = runtime.videos.mirror(videoId)!.video.revision;
    const badConversation = await rejection(
      client.request('compositions.import', {
        video: videoId,
        files: [{ path: 'index.html', content: html }],
        conversationId: 'conv_missing',
      }),
    );
    expect(badConversation.code).toBe('not-found');
    expect(runtime.videos.mirror(videoId)!.video.revision).toBe(revision);
  }, 120_000);
  it('exports.create：实例换到新版代码包而替身没重烘时以 EXPORT_PRERENDER_STALE 拒绝；allowStalePrerender 放行并记警告', async () => {
    const registered = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '下三分之一 v2', register: true, manifest: { revision: '2' } },
      LONG,
    );
    expect(registered).toMatchObject({ bundle: { manifestRevision: '2' }, prerender: null, itemId: null, bakeJobId: null });

    const before = video();
    await client.request('edits.apply', {
      videoId,
      commandId: newId('cmd'),
      expectedRevision: before.revision,
      operations: [
        {
          type: 'replaceCodeBundle',
          sequenceId: before.rootSequenceId,
          itemId: firstImport.itemId!,
          assetRef: { id: registered.bundle.assetId, revision: registered.bundle.revision },
          prerender: { id: firstImport.prerender!.assetId, revision: firstImport.prerender!.revision },
        },
      ],
    });

    const out = path.join(dir, 'out');
    await fs.mkdir(out, { recursive: true });
    const stale = await rejection(
      client.request('exports.create', { videoId, destination: { dir: out }, settings: { kind: 'video', format: 'mp4' } }),
    );
    expect(stale.code).toBe('invalid-request');
    expect(stale.details).toMatchObject({
      code: 'EXPORT_PRERENDER_STALE',
      items: [{ itemId: firstImport.itemId, reason: 'bundle-changed', bakedFrom: { revision: '1' }, current: { revision: '2' } }],
    });

    const { jobId } = await client.request('exports.create', {
      videoId,
      destination: { dir: out },
      settings: { kind: 'video', format: 'mp4', allowStalePrerender: true },
    });
    const job = await until(async () => {
      const record: JobRecord = await client.request('jobs.inspect', { jobId });
      return record.warnings.some((w) => w.code === 'EXPORT_PRERENDER_STALE') || TERMINAL.has(record.state) ? record : null;
    }, 120_000);
    expect(job.warnings).toContainEqual(
      expect.objectContaining({ code: 'EXPORT_PRERENDER_STALE', detail: expect.stringContaining('bundle-changed') }),
    );
    if (!TERMINAL.has(job.state)) await client.request('jobs.cancel', { jobId });
  }, 300_000);

  it('compositions.import background：先按清单长度放实例，烘焙交给 bake 任务，完成后实例有替身', async () => {
    const imported = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '后台烘焙', background: true, place: { at: '10' } },
      LONG,
    );
    expect(imported).toMatchObject({ status: 'committed', prerender: null, bakeJobId: expect.any(String), itemId: expect.any(String) });
    const placed = item(imported.itemId!)!;
    expect(placed.prerender).toBeUndefined();
    expect(placed.span).toEqual({ fromFrame: 300, durationFrames: 120 });

    const job = await settled(imported.bakeJobId!, 600_000);
    expect(job).toMatchObject({
      kind: 'bake',
      state: 'completed',
      error: null,
      warnings: [],
      bake: {
        sequenceId: video().rootSequenceId,
        itemId: imported.itemId,
        bundle: { id: imported.bundle.assetId, revision: imported.bundle.revision },
        bundleId: imported.bundle.bundleId,
        manifestRevision: '1',
        fps: { num: 30, den: 1 },
      },
    });
    const baked = item(imported.itemId!)!;
    expect(baked.prerender).toBeDefined();
    expect(baked.span).toEqual({ fromFrame: 300, durationFrames: 120 });
    expect(job.result?.artifactId).toBe(`${baked.prerender!.id}@${baked.prerender!.revision}`);
    const standIn = video().assets[baked.prerender!.id]!.revisions[baked.prerender!.revision]!;
    expect(standIn.provenance).toMatchObject({
      origin: 'composition-bake',
      source: {
        sourceBundleRef: { id: imported.bundle.bundleId, revision: '1' },
        status: 'current',
        encoding: { frames: 120, alpha: true },
      },
    });
  }, 600_000);

  it('compositions.import live：不烘焙、不排任务，按清单长度放实例；再带 replace 不带 live 导入时烘出替身', async () => {
    for (const extra of [{ register: true }, { background: true }, { bake: 'ops' as const }]) {
      const bad = await rejection(client.request('compositions.import', { video: videoId, files: inline(), live: true, ...extra }, LONG));
      expect(bad.details).toMatchObject({ code: 'INVALID_ARGUMENTS' });
    }

    const jobsBefore: JobRecord[] = (await client.request('jobs.list', {})).jobs;
    const live = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '实时层', live: true, place: { at: '30' } },
      LONG,
    );
    expect(live).toMatchObject({ status: 'committed', prerender: null, bake: null, bakeJobId: null, itemId: expect.any(String) });
    expect(item(live.itemId!)!.prerender).toBeUndefined();
    expect(item(live.itemId!)!.span).toEqual({ fromFrame: 900, durationFrames: 120 });
    const jobsAfter: JobRecord[] = (await client.request('jobs.list', {})).jobs;
    expect(jobsAfter.filter((j) => j.kind === 'bake')).toHaveLength(jobsBefore.filter((j) => j.kind === 'bake').length);

    const baked = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '实时层', replace: { itemId: live.itemId! } },
      LONG,
    );
    expect(baked).toMatchObject({ itemId: live.itemId, prerender: { frames: 120 }, bakeJobId: null });
    expect(item(live.itemId!)!.prerender).toMatchObject({ id: baked.prerender!.assetId });

    // 带 replace 的 live 原地换包并摘掉替身。
    const unbaked = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '实时层', live: true, replace: { itemId: live.itemId! } },
      LONG,
    );
    expect(unbaked).toMatchObject({ itemId: live.itemId, prerender: null, bakeJobId: null });
    expect(item(live.itemId!)!.prerender).toBeUndefined();
  }, 600_000);

  it('compositions.import replace 带 ripple：变长时旧终点之后各轨的片段跟着后移，前面的不动', async () => {
    const first = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '要变长的', background: true, place: { at: '40' } },
      LONG,
    );
    const placed = item(first.itemId!)!;
    expect(placed.span).toEqual({ fromFrame: 1200, durationFrames: 120 });
    const text = (label: string, fromFrame: number) => ({
      type: 'text' as const,
      span: { fromFrame, durationFrames: 30 },
      place: { x: 50, y: 50, w: 40 },
      text: label,
      style: {},
    });
    const before = video();
    await client.request('edits.apply', {
      videoId,
      commandId: newId('cmd'),
      expectedRevision: before.revision,
      operations: [
        { type: 'addTrack', sequenceId: before.rootSequenceId, kind: 'visual', ref: 'notes' },
        {
          type: 'insertItems',
          sequenceId: before.rootSequenceId,
          items: [
            { ...text('后面', 1320), trackId: placed.trackId },
            { ...text('旁注', 1330), trackRef: 'notes' },
            { ...text('前面', 1100), trackRef: 'notes' },
          ],
        },
      ],
    });
    const byText = (label: string) =>
      video().sequences[video().rootSequenceId]!.items.find((i): i is TextItem => i.type === 'text' && i.text === label)!;

    const longer = [{ path: 'index.html', content: html.replace('data-duration="4"', 'data-duration="6"') }];
    const replaced = await client.request(
      'compositions.import',
      { video: videoId, files: longer, name: '变长了', background: true, replace: { itemId: first.itemId!, ripple: true } },
      LONG,
    );
    expect(replaced.replaced).toMatchObject({ oldDurationFrames: 120, newDurationFrames: 180, rippleFrames: 60 });
    expect(item(first.itemId!)!.span).toEqual({ fromFrame: 1200, durationFrames: 180 });
    expect(byText('后面').span).toEqual({ fromFrame: 1380, durationFrames: 30 });
    expect(byText('旁注').span).toEqual({ fromFrame: 1390, durationFrames: 30 });
    expect(byText('前面').span).toEqual({ fromFrame: 1100, durationFrames: 30 });

    // 后台烘焙写回替身那一笔不再挪：长度一致，后面的片段停在挪过的位置。
    for (const jobId of [first.bakeJobId!, replaced.bakeJobId!]) await settled(jobId, 600_000);
    expect(item(first.itemId!)!.span).toEqual({ fromFrame: 1200, durationFrames: 180 });
    expect(byText('后面').span).toEqual({ fromFrame: 1380, durationFrames: 30 });
  }, 900_000);

  it('compositions.bake：没烘的与替身过期的几段排成一条 bake 任务按顺序烘，烘完都有替身；已经在烘的、替身是新的、不存在的跳过', async () => {
    const live = async (at: string) =>
      (await client.request('compositions.import', { video: videoId, files: inline(), name: `待烘 ${at}`, live: true, place: { at } }, LONG)).itemId!;
    const a = await live('50');
    const b = await live('55');
    // 第三段是前面换到 v2 代码包而替身没重烘的实例（EXPORT_PRERENDER_STALE 那条）。
    const stale = firstImport.itemId!;
    expect(item(a)!.prerender).toBeUndefined();

    const first = await client.request('compositions.bake', { video: videoId, itemIds: [a, b, stale, a] });
    expect(first.jobId).toEqual(expect.any(String));
    expect(first.items.map((t) => [t.itemId, t.name, t.frames, t.manifestRevision])).toEqual([
      [a, '待烘 50', 120, '1'],
      [b, '待烘 55', 120, '1'],
      [stale, expect.anything(), 120, '2'],
    ]);
    expect(first.skipped).toEqual([]);
    // 还在烘的段不再起任务：跳过并给出那条任务；不存在的同样跳过。
    const again = await client.request('compositions.bake', { video: videoId, itemIds: [b, 'item_none'] });
    expect(again).toMatchObject({
      jobId: null,
      items: [],
      skipped: [
        { itemId: b, name: '待烘 55', reason: 'baking', jobId: first.jobId },
        { itemId: 'item_none', name: null, reason: 'not-found' },
      ],
    });

    const job = await settled(first.jobId!, 900_000);
    expect(job).toMatchObject({ kind: 'bake', state: 'completed', error: null, warnings: [], bakes: first.items });
    expect(job.progress).toMatchObject({ done: 360, total: 360, unit: 'frames' });
    expect(job.result?.baked?.map((x) => x.itemId)).toEqual([a, b, stale]);
    for (const itemId of [a, b, stale]) {
      const baked = item(itemId)!;
      expect(baked.prerender).toBeDefined();
      expect(job.result?.baked?.find((x) => x.itemId === itemId)?.artifactId).toBe(`${baked.prerender!.id}@${baked.prerender!.revision}`);
    }
    // 都烘好了：再烘时替身是新的，跳过、不建任务。
    const rest = await client.request('compositions.bake', { video: videoId, itemIds: [a, stale] });
    expect(rest).toMatchObject({ jobId: null, items: [], skipped: [{ itemId: a, reason: 'current' }, { itemId: stale, reason: 'current' }] });
  }, 900_000);

  it('后台烘焙期间实例被删：任务以 COMPOSITION_BAKE_SUPERSEDED 失败，不写替身', async () => {
    const imported = await client.request(
      'compositions.import',
      { video: videoId, files: inline(), name: '删掉的后台烘焙', background: true, place: { at: '20' } },
      LONG,
    );
    const before = video();
    const assetsBefore = Object.keys(before.assets).length;
    await client.request('edits.apply', {
      videoId,
      commandId: newId('cmd'),
      expectedRevision: before.revision,
      operations: [{ type: 'deleteItems', sequenceId: before.rootSequenceId, itemIds: [imported.itemId!] }],
    });
    const job = await settled(imported.bakeJobId!, 600_000);
    expect(job.state).toBe('failed');
    expect(job.error).toMatchObject({ code: 'COMPOSITION_BAKE_SUPERSEDED' });
    expect(Object.keys(video().assets)).toHaveLength(assetsBefore);
  }, 600_000);
});
