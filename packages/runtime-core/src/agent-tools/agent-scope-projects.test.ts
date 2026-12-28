import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RpcError, type Conversation, type Project } from '@baocut/protocol';
import type { Harness } from '@baocut/harness';
import type { JobManager } from '@baocut/jobs';
import type { VideoService } from '../videos/video-service.ts';
import { AgentScope, type BotVideoScope } from './agent-scope.ts';
import { ToolError } from './tool-catalog.ts';

/*
 * Bot 的会话能用的视频（docs/design/bots §9.2、BOT-VE-02）：工作目录是频道文件目录，新视频建在 bot 的作品项目里；按 videoId
 * 打开时，在作品项目或任务资源所在的项目里找到就按那个项目打开。没给的项目照旧不让碰。
 */

const VIDEO = 'video_0123456789abcdef';
let dir: string;
let channelDir: string;
let projectDir: string;
let workDir: string;

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-scope-')));
  channelDir = path.join(dir, 'channel-files');
  projectDir = path.join(dir, 'project');
  workDir = path.join(dir, 'Clips');
  await fs.mkdir(path.join(projectDir, 'episode-4'), { recursive: true });
  await fs.mkdir(workDir, { recursive: true });
  await fs.mkdir(channelDir, { recursive: true });
});
afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

const project = (id: string, name: string, at: string): Project =>
  ({ id, name, path: at, createdAt: '', lastActiveAt: '', pinned: false, archived: false }) as Project;

interface Setup {
  /** 任务资源里的视频所在的项目。 */
  granted?: string[];
  /** 已经有作品项目。 */
  own?: boolean;
  ensure?: () => Promise<Project>;
}

function setup({ granted = [], own = false, ensure }: Setup = {}) {
  const show = project('proj_1', 'Show', projectDir);
  const clips = project('proj_work', 'Clips', workDir);
  let made = 0;
  const created: unknown[] = [];
  const bot: BotVideoScope = {
    project: own ? clips : null,
    projects: granted,
    ensureProject: ensure ?? (async () => (made++, clips)),
    created: (video) => void created.push(video),
  };
  const conversation = { id: 'conv_t', role: 'thread', cwd: channelDir, projectId: null, folderOf: 'conv_bot', driverId: 'codex' } as unknown as Conversation;
  const harness = {
    agentRun: () => ({ taskId: 'task_1', stopRequested: false, mode: 'auto', conversation }),
    conversationOf: () => conversation,
    listProjects: () => [show, clips, project('proj_private', 'Private', path.join(dir, 'private'))],
    recordVideoCreated: () => {},
  } as unknown as Harness;
  const opened: { root: string; file: string; scope: unknown }[] = [];
  const videoPath = path.join(projectDir, 'episode-4');
  const videos = {
    ref: (id: string) => (id === VIDEO ? { videoId: VIDEO, path: videoPath } : null),
    openRefs: () => [{ videoId: VIDEO, path: videoPath }],
    open: async (params: { root: string; file: string; scope: unknown }) => {
      opened.push(params);
      return { ref: { videoId: VIDEO } };
    },
  } as unknown as VideoService;
  const scope = new AgentScope({ harness, videos, jobs: {} as JobManager, bots: () => bot });
  const access = scope.authorize({ kind: 'agent', conversationId: conversation.id, connectionId: 'c', name: 'agent' } as never, false);
  return { scope, access, opened, conversation, videoPath, created, made: () => made };
}

async function refusal(run: () => unknown): Promise<ToolError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof ToolError) return error;
    throw error;
  }
  throw new Error('expected a refusal');
}

describe('AgentScope and project videos for bot threads', () => {
  it('a video in a granted project opens with that project as its root and scope', async () => {
    const { scope, access, opened, conversation, videoPath } = setup({ granted: ['proj_1'] });
    await scope.open(VIDEO, access);
    expect(opened).toEqual([{ root: projectDir, file: videoPath, scope: { projectId: 'proj_1' } }]);
    expect(await scope.contains(VIDEO, conversation)).toBe(true);
  });

  it('without the grant the video stays outside the working folder', async () => {
    const { scope, access, opened, conversation } = setup();
    await scope.open(VIDEO, access).catch(() => {});
    expect(opened.every((o) => o.root === channelDir)).toBe(true);
    expect(await scope.contains(VIDEO, conversation)).toBe(false);
  });

  it('new videos go to the project of the bot, made when it is first needed; looking up the place makes nothing', async () => {
    const { scope, access, made } = setup();
    expect(await scope.createRoot(access, undefined, { locate: true })).toMatchObject({ root: channelDir });
    expect(made()).toBe(0);
    expect(await scope.createRoot(access)).toMatchObject({ root: workDir, scope: { projectId: 'proj_work' } });
    expect(made()).toBe(1);
  });

  it('naming a project works for the bot project and those of the task videos; any other is refused before a confirmation', async () => {
    const { scope, access, made } = setup({ granted: ['proj_1'], own: true });
    expect(await scope.createRoot(access, 'proj_1')).toMatchObject({ root: projectDir, scope: { projectId: 'proj_1' } });
    expect(await scope.createRoot(access, 'proj_work')).toMatchObject({ root: workDir });
    for (const other of ['proj_private', path.join(dir, 'elsewhere')]) {
      const error = await refusal(() => scope.createRoot(access, other, { locate: true }));
      expect(error.code).toBe('BOT_PROJECT_OUT_OF_SCOPE');
      expect(JSON.stringify({ message: error.message, extra: error.extra })).toContain('Clips');
      expect(JSON.stringify({ message: error.message, extra: error.extra })).not.toContain('Private');
    }
    expect((await refusal(() => scope.locateBinding(access, 'proj_1'))).code).toBe('BOT_PROJECT_OUT_OF_SCOPE');
    expect(made()).toBe(1);
  });

  it('a project folder that is not there stops with its own code instead of making another one', async () => {
    const { scope, access } = setup({
      own: true,
      ensure: async () => {
        throw new RpcError('not-found', 'gone', { code: 'PROJECT_DIR_MISSING' });
      },
    });
    expect((await refusal(() => scope.createRoot(access))).code).toBe('BOT_PROJECT_MISSING');
  });
});
