import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import { newId, type Channel, type Id, type Revision, type WorkItem } from '@baocut/protocol';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { ToolDriver, tool, until, type ToolSession } from '../agent-tools/testing/fake-agent.ts';
import { startRuntime, type RunningRuntime } from '../runtime.ts';
import { resolveEngineHostCommand } from '../videos/engine-host.ts';

/**
 * bot 的东西放在哪（docs/design/bots §9，BOTS-12、13、15、21）：真的 Runtime 与引擎，测试替任务会话调用工具。
 */

const engine = resolveEngineHostCommand();
const ffmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
if (!engine || !ffmpeg) console.warn('Skipping the bot output tests: no engine-host or ffmpeg');

describe.skipIf(!engine || !ffmpeg)('where the work of a bot goes (real Runtime and engine)', () => {
  let dir: string;
  let save: string;
  let runtime: RunningRuntime;
  let client: BaoCutClient;
  let driver: ToolDriver;
  let channel: Channel;

  beforeEach(async () => {
    dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-bot-outputs-')));
    save = path.join(dir, 'Movies');
    await fs.mkdir(save);
    driver = new ToolDriver();
    runtime = await startRuntime({
      home: resolveRuntimeHome({ BAOCUT_HOME: path.join(dir, 'home') }),
      drivers: () => [driver],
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
    await client.request('settings.set', { values: { 'features.bot': true, 'downloads.directory': save } });
    ({ channel } = await client.request('channels.create', { name: 'Clip cutter', driverId: 'codex', concurrentThreads: 3 }));
  });

  afterEach(async () => {
    client?.close();
    await runtime?.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const item = async (id: Id): Promise<WorkItem> => (await client.request('workItems.get', { id })).item;

  async function task(title: string): Promise<{ id: Id; session: ToolSession }> {
    const created = await client.request('workItems.create', { channelId: channel.id, title, owner: 'agent' });
    await client.request('workItems.transition', { id: created.item.id, event: { type: 'start' } });
    const session = await until(() => driver.sessions.find((s) => s.turnId && s.inputs.some((text) => text.includes(title))));
    return { id: created.item.id, session };
  }

  async function ok(session: ToolSession, name: string, args: Record<string, unknown>) {
    const { isError, body } = await tool(session, name, args);
    expect(isError, JSON.stringify(body)).toBe(false);
    return body;
  }

  /** 给视频放一段声音与一句词，字幕导得出来。 */
  async function speak(videoId: Id): Promise<void> {
    const audio = path.join(dir, 'voice.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-ac', '1', audio]);
    const { revision, sequenceId } = await opened(videoId);
    await client.request('edits.apply', {
      videoId,
      commandId: newId('cmd'),
      expectedRevision: revision,
      operations: [
        { type: 'importAsset', path: audio, ref: 'a' },
        { type: 'addItem', sequenceId, asset: { ref: 'a' }, alignment: 'nearest-frame' },
        {
          type: 'putDocument',
          kind: 'speech',
          language: 'en',
          sourceAsset: { ref: 'a' },
          body: { schema: 'baocut.speech/1', clock: 'source-asset', timescale: 1000, speakers: [], words: [{ id: 'w1', start: 0, end: 500, text: 'Hi.' }], sentences: null, chapters: [] },
        },
      ],
    });
  }
  const places = new Map<Id, { projectId: Id; path: string }>();
  async function opened(videoId: Id): Promise<{ revision: Revision; sequenceId: Id }> {
    const { snapshot } = await client.request('videos.open', places.get(videoId)!);
    return { revision: snapshot.video.revision, sequenceId: snapshot.video.rootSequenceId };
  }
  const finished = (jobId: Id) =>
    until(async () => {
      const { jobs } = await client.request('exports.list', {});
      const job = jobs.find((j) => j.jobId === jobId);
      if (job?.state === 'failed') throw new Error(JSON.stringify(job.error));
      return job?.state === 'completed' ? job : null;
    }, 15_000);

  it('BOTS-12, 13, 15, 21: one project for all tasks, exports to the save location, and moving the bot leaves old work usable', async () => {
    const [a, b, c] = [await task('Alpha cut'), await task('Beta cut'), await task('Gamma notes')];
    expect((await client.request('projects.list', {})).projects).toEqual([]);

    // 两件任务同时第一次新建视频。
    const made = await Promise.all([ok(a.session, 'videos_create', { name: 'Alpha' }), ok(b.session, 'videos_create', { name: 'Beta' })]);
    const { projects } = await client.request('projects.list', {});
    expect(projects.map((p) => p.name)).toEqual(['Clip cutter']);
    const work = projects[0]!;
    const now = (await client.request('channels.list', {})).channels.find((ch) => ch.channel.id === channel.id)!.channel;
    expect(now).toMatchObject({ projectId: work.id, projectOwned: true });
    expect((await fs.readdir(work.path)).sort()).toEqual(expect.arrayContaining(['Alpha', 'Beta']));
    const alpha = (await until(async () => ((await item(a.id)).outputs.length ? item(a.id) : null))).outputs;
    expect(alpha).toMatchObject([{ kind: 'video', projectId: work.id, label: 'Alpha' }]);
    const videoId = (alpha[0] as { videoId: Id }).videoId;
    expect(JSON.stringify(made)).toContain(videoId);
    places.set(videoId, { projectId: work.id, path: 'Alpha' });
    await speak(videoId);

    // 没建过视频的任务也看得到作品项目里的视频；别的项目不行。
    const other = (await client.request('projects.create', { name: 'Private' })).project;
    const refused = await tool(c.session, 'videos_create', { name: 'Leak', project: other.id });
    expect(refused).toMatchObject({ isError: true, body: { error: { code: 'BOT_PROJECT_OUT_OF_SCOPE' } } });
    expect(JSON.stringify(await ok(c.session, 'videos_list', {}))).toContain(videoId);

    // 任务导出作品项目里的视频进保存位置；用户自己导出的仍在项目里。
    const exported = await ok(a.session, 'export', { video: videoId, kind: 'subtitles', format: 'srt' });
    const job = await finished(exported.jobId);
    const file = job.result!.outputs![0]!.path!;
    expect(path.dirname(file)).toBe(save);
    await until(async () => (await item(a.id)).outputs.some((o) => o.kind === 'file' && o.path === file));
    const mine = await client.request('exports.create', { videoId, settings: { kind: 'subtitles', format: 'srt' } });
    expect(path.dirname((await finished(mine.jobId)).result!.outputs![0]!.path!)).toBe(path.join(work.path, 'exports'));

    // 交付的文档进作品项目，Space 里同一个文件只有一条。
    const cwd = c.session.options.cwd;
    await fs.writeFile(path.join(cwd, 'minutes.md'), '# Minutes\n');
    const document = await ok(c.session, 'thread_deliver', { path: 'minutes.md', name: 'Weekly sync' });
    expect(document.path).toBe(path.join(work.path, 'Weekly sync.md'));
    expect((await item(c.id)).outputs).toMatchObject([{ kind: 'file', path: document.path }]);
    await client.request('space.rescan', {});
    const { entries } = await client.request('space.list', { limit: 100 });
    const named = (name: string) => entries.filter((e) => JSON.stringify(e).includes(name));
    expect(named('Weekly sync.md')).toHaveLength(1);
    expect(entries.filter((e) => e.kind === 'video')).toHaveLength(2);
    expect(entries.filter((e) => JSON.stringify(e).includes('minutes.md')).length).toBeLessThanOrEqual(1);

    // 换位置：新的进新位置，旧视频仍能从旧任务打开。
    await client.request('channels.update', { id: channel.id, patch: { projectId: other.id } });
    await ok(b.session, 'videos_create', { name: 'After the move' });
    expect(await fs.readdir(other.path)).toContain('After the move');
    expect(JSON.stringify(await ok(a.session, 'videos_inspect', { video: videoId }))).toContain(videoId);
    expect((await fs.stat(path.join(work.path, 'Alpha'))).isDirectory()).toBe(true);
  }, 60_000);
});
