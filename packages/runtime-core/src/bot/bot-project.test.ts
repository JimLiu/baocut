import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RpcError, type Channel, type Id } from '@baocut/protocol';
import { BotKit } from './testing/bot-kit.ts';

/** bot 的作品项目（docs/design/bots §9.2、§9.4）：什么时候建、只建一个、换位置、目录不在、删 bot 时旧视频怎么办。 */

let kit: BotKit;
let bot: Channel;

beforeEach(async () => {
  kit = await BotKit.open();
  bot = await kit.bot.createChannel({ name: 'Clip cutter' });
});
afterEach(async () => {
  await kit.close();
});

const channel = () => kit.bot.channel(bot.id);
const botProjects = () => kit.harness.listProjects().filter((p) => p.name.startsWith('Clip cutter'));
const scopeOf = (conversationId: Id) => kit.bot.videoScopeOf(kit.harness.conversationOf(conversationId)!)!;
const startIn = async (title: string) => {
  const item = await kit.bot.createItem({ channelId: bot.id, title, owner: 'agent' });
  await kit.bot.startItem(item.id, { attended: true });
  await kit.until(() => kit.item(item.id).threadId);
  return item.id;
};
async function refusal(run: () => Promise<unknown>): Promise<RpcError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  if (error instanceof RpcError) return error;
  throw error ?? new Error('expected a refusal');
}
const code = (error: RpcError) => (error.details as { code?: string } | undefined)?.code;
const exists = (file: string) => fs.stat(file).then(() => true, () => false);
async function oldVideo(name: string): Promise<string> {
  const dir = path.join(kit.harness.conversationOf(bot.conversationId)!.cwd, name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'video.db'), 'x');
  return dir;
}

describe('the project of a bot', () => {
  it('is made once when two tasks need it at the same time, and belongs to no conversation', async () => {
    const [a, b] = [await startIn('First cut'), await startIn('Second cut')];
    expect(botProjects()).toEqual([]);
    expect(channel()).toMatchObject({ projectId: null, projectOwned: false });

    const [one, two] = await Promise.all([scopeOf(kit.threadOf(a)).ensureProject(), scopeOf(kit.threadOf(b)).ensureProject()]);
    expect(one.id).toBe(two.id);
    expect(botProjects().map((p) => p.id)).toEqual([one.id]);
    expect(await exists(one.path)).toBe(true);
    expect(channel()).toMatchObject({ projectId: one.id, projectOwned: true });
    for (const id of [bot.conversationId, kit.threadOf(a), kit.threadOf(b)]) expect(kit.harness.conversationOf(id)!.projectId).toBeNull();
    expect(kit.harness.conversationOf(kit.threadOf(a))!.cwd).toBe(kit.harness.conversationOf(bot.conversationId)!.cwd);
    expect(kit.bot.threadOwnsProject(kit.threadOf(a), one.id)).toBe(true);
    expect(kit.bot.threadOwnsProject(bot.conversationId, one.id)).toBe(false);
  });

  it('moves to another project the user picks without moving files, and both stay usable by the tasks that made them', async () => {
    const id = await startIn('First cut');
    const own = await scopeOf(kit.threadOf(id)).ensureProject();
    await kit.bot.recordThreadVideo(kit.threadOf(id), { projectId: own.id, videoId: 'vid_1', name: 'Take one' });
    const picked = await kit.harness.createProject({ name: 'Shows' });
    await kit.bot.updateChannel(bot.id, { projectId: picked.id });
    expect(channel()).toMatchObject({ projectId: picked.id, projectOwned: false });

    const scope = scopeOf(kit.threadOf(id));
    expect(scope.project?.id).toBe(picked.id);
    expect(scope.projects).toEqual([own.id]);
    expect((await scope.ensureProject()).id).toBe(picked.id);
    expect(await exists(own.path)).toBe(true);
    expect((await refusal(() => kit.bot.updateChannel(bot.id, { projectId: 'proj_gone' }))).code).toBe('not-found');
  });

  it('is made again after the user removes it from BaoCut', async () => {
    const id = await startIn('First cut');
    const first = await scopeOf(kit.threadOf(id)).ensureProject();
    await kit.harness.removeProject(first.id);
    await kit.until(() => channel().projectId === null);
    expect(kit.harness.conversationOf(kit.threadOf(id))).toBeDefined();
    const second = await scopeOf(kit.threadOf(id)).ensureProject();
    expect(second.id).not.toBe(first.id);
    expect(channel()).toMatchObject({ projectId: second.id, projectOwned: true });
  });

  it('stops the task and names the folder when it is not there, instead of making another one', async () => {
    const id = await startIn('First cut');
    const project = await scopeOf(kit.threadOf(id)).ensureProject();
    await fs.rename(project.path, `${project.path}-away`);
    expect(code(await refusal(() => scopeOf(kit.threadOf(id)).ensureProject()))).toBe('PROJECT_DIR_MISSING');
    expect(kit.item(id).active).toMatchObject({ state: 'blocked', code: 'BOT_PROJECT_MISSING', reason: expect.stringContaining(project.path) });
    expect(kit.item(id).question).not.toBeNull();
    expect(botProjects()).toHaveLength(1);

    await fs.rename(`${project.path}-away`, project.path);
    expect((await scopeOf(kit.threadOf(id)).ensureProject()).missing).toBeFalsy();
  });
});

describe('what a task made', () => {
  it('lists a new video as a resource and an output once; one the user gave is not something it made', async () => {
    const id = await startIn('First cut');
    const thread = kit.threadOf(id);
    const project = await scopeOf(thread).ensureProject();
    await kit.bot.patchItemContent(id, (i) => ({ ...i, resources: [{ kind: 'video', projectId: 'proj_user', videoId: 'vid_user' }] }), false);
    scopeOf(thread).created({ projectId: project.id, videoId: 'vid_new', name: 'Teaser' });
    await kit.until(() => kit.item(id).outputs.length);
    await kit.bot.recordThreadVideo(thread, { projectId: project.id, videoId: 'vid_new', name: 'Teaser' });
    await kit.bot.recordThreadVideo(thread, { projectId: 'proj_user', videoId: 'vid_user', name: 'Theirs' });
    expect(kit.item(id).resources).toEqual([
      { kind: 'video', projectId: 'proj_user', videoId: 'vid_user' },
      { kind: 'video', projectId: project.id, videoId: 'vid_new' },
    ]);
    expect(kit.item(id).outputs).toEqual([{ kind: 'video', projectId: project.id, videoId: 'vid_new', label: 'Teaser', version: null }]);
  });

  it('BOTS-33 lists all twelve clips cut from one video, however few the report names, and still does after a restart', async () => {
    const id = await startIn('Cut the talk into shorts');
    const thread = kit.threadOf(id);
    const clip = (n: number) => ({ projectId: 'proj_clips', videoId: `clip_${n}`, name: `Clip ${n}` });
    await Promise.all(Array.from({ length: 12 }, (_, n) => kit.bot.recordThreadVideo(thread, clip(n))));
    kit.thread = async (ctx) => {
      const outputs = [0, 1, 2].map((n) => ({ kind: 'video', projectId: 'proj_clips', videoId: `clip_${n}`, label: `Short ${n}` }));
      await ctx.call('thread_report', { stop: 'needs-review', headline: 'Cut twelve shorts.', outputs });
    };
    await kit.send(thread, 'Go on');
    await kit.settle();
    const labels = () => kit.item(id).outputs.map((o) => o.label).sort();
    const all = Array.from({ length: 12 }, (_, n) => (n < 3 ? `Short ${n}` : `Clip ${n}`)).sort();
    expect(labels()).toEqual(all);
    await kit.restart();
    expect(labels()).toEqual(all);
  });

  it('lists downloaded originals as resources only, and a delivered document as an output with its version', async () => {
    const id = await startIn('First cut');
    const thread = kit.threadOf(id);
    const submitter = { kind: 'agent', id: thread, taskId: 'task_x' } as const;
    await kit.bot.recordThreadSources(submitter, ['/Movies/talk.mp4']);
    await kit.bot.recordThreadSources(submitter, ['/Movies/talk.mp4']);
    expect(kit.item(id)).toMatchObject({ resources: [{ kind: 'file', path: '/Movies/talk.mp4' }], outputs: [] });

    const delivery = kit.bot.deliveryOf(thread)!;
    const file = path.join(await delivery.directory(), 'minutes.md');
    expect(delivery.delivered(file)).toBeNull();
    await delivery.record({ path: file, label: 'Minutes', version: 'sha256:one' });
    await delivery.record({ path: file, label: null, version: 'sha256:two' });
    // 登记交付物时按文件再来一次，不重复、不改名。
    await kit.bot.recordThreadOutputs(submitter, [file]);
    expect(kit.item(id).outputs).toEqual([{ kind: 'file', path: file, label: 'Minutes', version: 'sha256:two' }]);
    expect(delivery.delivered(file)).toBe('sha256:two');
    expect(kit.bot.deliveryOf(bot.conversationId)).toBeNull();
  });
});

describe('videos in the own folder of a bot', () => {
  it('deleting the bot refuses while they are undecided, then moves them into its project and leaves the project alone', async () => {
    const source = await oldVideo('Old take');
    const refused = await refusal(() => kit.bot.deleteChannel(bot.id, { threads: 0, schedules: 0 }));
    expect(refused.details).toEqual({ code: 'BOT_FILES_HAVE_VIDEOS', videos: 1 });
    expect(kit.bot.channel(bot.id)).toBeDefined();
    expect(await exists(source)).toBe(true);

    await kit.bot.deleteChannel(bot.id, { threads: 0, schedules: 0 }, 'move');
    const [project] = botProjects();
    expect(await exists(path.join(project!.path, 'Old take', 'video.db'))).toBe(true);
    expect(await exists(source)).toBe(false);
  });

  it('deletes them with the bot only when the user says so; what is in its project stays', async () => {
    const id = await startIn('First cut');
    const project = await scopeOf(kit.threadOf(id)).ensureProject();
    await fs.writeFile(path.join(project.path, 'minutes.md'), 'kept');
    const source = await oldVideo('Old take');
    await kit.bot.deleteChannel(bot.id, { threads: 1, schedules: 0 }, 'discard');
    expect(await exists(source)).toBe(false);
    expect(await fs.readFile(path.join(project.path, 'minutes.md'), 'utf8')).toBe('kept');
    expect(botProjects().map((p) => p.id)).toEqual([project.id]);
  });

  it('can be moved from the settings, and the video cards in its conversations follow', async () => {
    await oldVideo('Old take');
    await fs.writeFile(path.join(kit.harness.conversationOf(bot.conversationId)!.cwd, 'notes.md'), 'stay');
    const id = await startIn('First cut');
    kit.harness.recordVideoCreated(kit.threadOf(id), null, {
      videoId: 'vid_old',
      videoName: 'Old take',
      target: { conversationId: bot.conversationId, path: 'Old take' },
      videoRevision: 1,
    } as never);
    expect(await kit.bot.moveVideos(bot.id)).toBe(1);
    expect(await kit.bot.moveVideos(bot.id)).toBe(0);
    const [project] = botProjects();
    const card = kit.items(kit.threadOf(id)).find((i) => i.kind === 'video-created');
    expect(card).toMatchObject({ target: { projectId: project!.id, path: 'Old take' } });
    expect(await exists(path.join(kit.harness.conversationOf(bot.conversationId)!.cwd, 'notes.md'))).toBe(true);
  });
});
