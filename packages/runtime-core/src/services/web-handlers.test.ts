import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  WEB_REVIEW_METHODS,
  WEB_REVIEW_TOPICS,
  webMethodAccess,
  webTopicAllowed,
  type ModelBundleStatus,
  type ModelsEvent,
  type ModelsSnapshot,
  type RpcParams,
  type SequencedEvent,
} from '@baocut/protocol';
import { RcBot, RcWeb } from '@baocut/protocol/messages/runtime-core';
import type { TrustedPrincipal } from '../gateway.ts';
import type { RpcHandlers } from '../handlers.ts';
import { webHandlers, type WebHandlerDeps } from './web-handlers.ts';

/** 浏览器里看不到原地引用的本机模型文件在哪（架构设计 §6.3「添加 audio.cpp 模型」）：只留文件名。 */

const FILE = '/Volumes/Disk/models/my-voice.gguf';

const local: ModelBundleStatus = {
  bundleId: 'custom-abc@audio-cpp',
  capability: 'synthesize',
  backend: 'audio-cpp',
  device: 'metal',
  state: 'installed',
  added: { kind: 'local-file', family: 'qwen3_tts', familyName: 'Qwen3-TTS', source: FILE },
  components: [{ component: 'tts', repo: 'audio-cpp-added/custom-abc', revision: 'local', origin: 'local-file', file: FILE, state: 'installed', bytes: 9 }],
} as ModelBundleStatus;

const builtin = {
  bundleId: 'b@audio-cpp',
  capability: 'synthesize',
  backend: 'audio-cpp',
  device: 'metal',
  state: 'installed',
  components: [{ component: 'tts', repo: 'o/r', revision: 'v1', state: 'installed', bytes: 9 }],
} as ModelBundleStatus;

const catalog = { ...builtin, bundleId: 'c@audio-cpp', added: { kind: 'catalog', family: 'yue2', familyName: 'YuE2', source: 'yue2_main_bf16' } } as ModelBundleStatus;

function setup(result: 'snapshot' | 'replay') {
  let listener: ((event: SequencedEvent<unknown>) => void) | null = null;
  const base = {
    methods: { 'models.list': async () => ({ bundles: [local, builtin, catalog] }) },
    subscribe: (topic: string, _after: unknown, l: (event: SequencedEvent<unknown>) => void) => {
      listener = l;
      const events: SequencedEvent<ModelsEvent>[] = [{ seq: '1', event: { type: 'bundle.updated', bundle: local } } as SequencedEvent<ModelsEvent>];
      const snapshot = { capabilities: {}, bundles: [local, builtin] } as unknown as ModelsSnapshot;
      return {
        result: result === 'snapshot' ? { mode: 'snapshot', seq: '1', snapshot: topic === 'models' ? snapshot : { other: FILE } } : { mode: 'replay', seq: '1', events },
        unsubscribe: () => {},
      };
    },
  } as unknown as RpcHandlers;
  const web = webHandlers(base, {} as WebHandlerDeps);
  return { web, emit: (event: SequencedEvent<unknown>) => listener?.(event) };
}

const principal = {} as TrustedPrincipal;

describe('Web 服务里的模型包状态', () => {
  it('models.list：原地引用的文件只留文件名，别的模型包原样', async () => {
    const { web } = setup('snapshot');
    const { bundles } = await web.methods['models.list']({}, principal);
    expect(bundles[0]!.added?.source).toBe('my-voice.gguf');
    expect(bundles[0]!.components?.[0]?.file).toBe('my-voice.gguf');
    expect(bundles[1]).toBe(builtin);
    expect(bundles[2]).toBe(catalog);
    expect(JSON.stringify(bundles)).not.toContain('/Volumes/');
  });

  it('models 主题：快照、补发与之后的事件都去掉路径；别的主题不碰', () => {
    const snap = setup('snapshot');
    const events: SequencedEvent<unknown>[] = [];
    const sub = snap.web.subscribe('models', undefined, (e) => events.push(e));
    expect(JSON.stringify(sub.result)).not.toContain('/Volumes/');
    snap.emit({ seq: '2', event: { type: 'bundle.updated', bundle: local } });
    snap.emit({ seq: '3', event: { type: 'bundle.removed', bundleId: local.bundleId } });
    expect((events[0]!.event as Extract<ModelsEvent, { type: 'bundle.updated' }>).bundle.added?.source).toBe('my-voice.gguf');
    expect(events[1]!.event).toEqual({ type: 'bundle.removed', bundleId: local.bundleId });
    expect(JSON.stringify(events)).not.toContain('/Volumes/');

    const replay = setup('replay').web.subscribe('models', '0' as never, () => {});
    expect(JSON.stringify(replay.result)).not.toContain('/Volumes/');
    expect(replay.result.mode).toBe('replay');

    expect(JSON.stringify(setup('snapshot').web.subscribe('settings', undefined, () => {}).result)).toContain('/Volumes/');
  });
});

describe('Web 服务里的订阅', () => {
  it('会话主题的 tail 原样交给 Runtime', () => {
    const tails: unknown[] = [];
    const base = {
      methods: {},
      subscribe: (_topic: string, _after: unknown, _l: unknown, tail?: number) => {
        tails.push(tail);
        return { result: { mode: 'snapshot', seq: '1', snapshot: {} }, unsubscribe: () => {} };
      },
    } as unknown as RpcHandlers;
    const web = webHandlers(base, {} as WebHandlerDeps);
    web.subscribe('conversation:conv_1', undefined, () => {}, 30);
    web.subscribe('settings', undefined, () => {});
    expect(tails).toEqual([30, undefined]);
  });
});

describe('Web 服务里随消息带的本机文件', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'baocut-web-paths-')));
  const project = path.join(root, 'project');
  const secret = path.join(root, 'secret.txt');
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(project, 'clip.mp4'), 'x');
  fs.writeFileSync(secret, 'x');
  fs.symlinkSync(secret, path.join(project, 'link.txt'));
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  const web = (seen: unknown[]) => {
    const call = async (params: unknown) => {
      seen.push(params);
      return { taskId: 'task_1' };
    };
    const methods = { 'conversations.send': call, 'conversations.steer': call, 'workItems.update': call };
    const base = { methods, subscribe: () => ({}) } as unknown as RpcHandlers;
    const harness = { listProjects: () => [{ id: 'proj_1', path: project }] };
    return webHandlers(base, { harness, record: () => {} } as unknown as WebHandlerDeps);
  };

  it.each(['conversations.send', 'conversations.steer'] as const)('%s：只收已登记项目目录里的，换成真实路径', async (method) => {
    const seen: unknown[] = [];
    const { methods } = web(seen);
    const call = (localPaths?: string[]) =>
      (methods[method] as (params: unknown, principal: TrustedPrincipal) => Promise<unknown>)(
        { conversationId: 'conv_1', text: 'hi', commandId: 'cmd_1', ...(localPaths ? { localPaths } : {}) },
        principal,
      );
    await call([path.join(project, '..', 'project', 'clip.mp4')]);
    expect(seen).toEqual([expect.objectContaining({ localPaths: [path.join(project, 'clip.mp4')] })]);
    await call();
    expect(seen).toHaveLength(2);
    // 项目之外的、经符号链接指出去的都不收，整条消息不发。
    for (const file of [secret, path.join(project, 'link.txt')]) {
      await expect(call([path.join(project, 'clip.mp4'), file])).rejects.toMatchObject({ code: 'forbidden', details: { code: 'PATH_OUTSIDE_PROJECT' } });
    }
    await expect(call([path.join(project, 'gone.mp4')])).rejects.toMatchObject({ code: 'not-found' });
    expect(seen).toHaveLength(2);
  });

  it('workItems.update：任务引用的本机文件同样只收项目目录里的，别的引用原样', async () => {
    const seen: { patch: { resources?: unknown[] } }[] = [];
    const { methods } = web(seen);
    const call = (patch: RpcParams<'workItems.update'>['patch']) => methods['workItems.update']({ id: 'wi_1', patch }, principal);
    const video = { kind: 'video', projectId: 'proj_1', videoId: 'vid_1' } as const;
    await call({ resources: [video, { kind: 'file', path: path.join(project, '..', 'project', 'clip.mp4') }] });
    expect(seen[0]!.patch.resources).toEqual([video, { kind: 'file', path: path.join(project, 'clip.mp4') }]);
    await call({ title: 'x' });
    expect(seen[1]!.patch).toEqual({ title: 'x' });
    await expect(call({ resources: [video, { kind: 'file', path: secret }] })).rejects.toMatchObject({
      code: 'forbidden',
      details: { code: 'PATH_OUTSIDE_PROJECT' },
    });
    expect(seen).toHaveLength(2);
  });
});

describe('Web 服务里的 Bots', () => {
  const full = { readOnly: false, methods: null };
  const readOnly = { readOnly: true, methods: null };

  it('除了导出都能用；只读只剩纯读的', () => {
    for (const method of ['channels.create', 'channels.delete', 'channelGroups.create', 'workItems.create', 'workItems.stop', 'bot.react', 'bot.settings']) {
      expect(webMethodAccess(method, full), method).toBe('allowed');
      expect(webMethodAccess(method, readOnly), method).toBe('read-only');
    }
    for (const method of ['channels.list', 'channels.readMemory', 'workItems.list', 'workItems.get', 'bot.inbox', 'bot.awaySummary', 'bot.trace']) {
      expect(webMethodAccess(method, readOnly), method).toBe('allowed');
    }
    expect(webMethodAccess('channels.export', full)).toBe('not-allowed');
  });

  it('主题跟着读取方法走；审片会话一个都拿不到', () => {
    for (const topic of ['channels', 'work-items:chan_1']) {
      expect(webTopicAllowed(topic, full), topic).toBe(true);
      expect(webTopicAllowed(topic, readOnly), topic).toBe(true);
      expect(webTopicAllowed(topic, { readOnly: false, methods: ['conversations.*'] }), topic).toBe(false);
      expect(WEB_REVIEW_TOPICS).not.toContain(topic);
    }
    expect(WEB_REVIEW_METHODS.filter((m) => /^(channels|channelGroups|workItems|bot)\./.test(m))).toEqual([]);
  });

  it('bot.settings：能改时区，改不了管这台电脑的几项', async () => {
    const seen: unknown[] = [];
    const call = async (params: unknown) => {
      seen.push(params);
      return { settings: {} };
    };
    const { methods } = webHandlers({ methods: { 'bot.settings': call }, subscribe: () => ({}) } as unknown as RpcHandlers, { record: () => {} } as unknown as WebHandlerDeps);
    await methods['bot.settings']({ patch: { timeZone: 'Asia/Tokyo' } }, principal);
    await methods['bot.settings']({}, principal);
    for (const patch of [{ background: true }, { trayIcon: true }, { timeZone: 'UTC', openAtLogin: false }]) {
      await expect(methods['bot.settings']({ patch }, principal)).rejects.toMatchObject({ code: 'forbidden', details: { code: 'WEB_METHOD_NOT_ALLOWED' } });
    }
    expect(seen).toHaveLength(2);
  });

  it('channels.readiness：下载组件探测失败的原因不带出本机路径，别的说明原样', async () => {
    const item = (kind: string, detail: string) => ({ kind, state: 'missing', detail, action: null });
    const items = [item('link-download', '/opt/tools/yt-dlp exited with 1'), item('link-download', RcBot.needLinkMissing().text), item('speech', 'none')];
    const base = { methods: { 'channels.readiness': async () => ({ items, ownVideos: 0 }) }, subscribe: () => ({}) } as unknown as RpcHandlers;
    const result = await webHandlers(base, {} as WebHandlerDeps).methods['channels.readiness']({ channelId: 'chan_1' }, principal);
    expect(result.items.map((i) => i.detail)).toEqual([RcWeb.externalToolUnavailable({ tool: 'yt-dlp' }).text, RcBot.needLinkMissing().text, 'none']);
  });
});
