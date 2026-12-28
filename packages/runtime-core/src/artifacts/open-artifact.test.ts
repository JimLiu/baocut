import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, type HarnessOptions } from '@openartifactsai/harness-kit';
import { WAKE_SOURCE_KIND, type WakeSource } from '@openartifactsai/protocol';
import { startFakeDaemon, type FakeDaemon } from '@openartifactsai/harness-kit/testing';
import { SKILL_META_FILE, setLocale, type ArtifactsEvent, type Locale } from '@baocut/protocol';
import { RcArtifacts } from '@baocut/protocol/messages/runtime-core';
import { silentLogger, type Delivery } from '@baocut/harness';
import { ARTIFACT_HOST } from './artifact-texts.ts';
import { ARTIFACTS_SKILL_ID, ArtifactsService, isArtifactsCommand, sharedArtifactHomes, type ArtifactsServiceOptions } from './open-artifact.ts';

describe('isArtifactsCommand', () => {
  it('认开头的 /artifacts（后面是空白或结束），不认别的命令或句中出现', () => {
    expect(isArtifactsCommand('/artifacts make a deck about Q3')).toBe(true);
    expect(isArtifactsCommand('  /artifacts')).toBe(true);
    expect(isArtifactsCommand('/Artifacts\n做一份文档')).toBe(true);
    expect(isArtifactsCommand('/artifactsX')).toBe(false);
    expect(isArtifactsCommand('/polish')).toBe(false);
    expect(isArtifactsCommand('please use /artifacts')).toBe(false);
  });
});

/** 一次评论唤醒的来源（Open Artifacts 的 `WakeSource`）。 */
function source(from: WakeSource['from'], summary: string): WakeSource {
  return {
    kind: WAKE_SOURCE_KIND,
    artifactId: 'a1',
    url: 'open-artifacts://artifact/a1',
    title: 'Deck',
    root: '/w/deck',
    viewUrl: 'http://127.0.0.1:1/a/a1',
    threads: [{ id: 't1', where: 'Slide 1', text: summary }],
    requests: [],
    summary,
    reason: 'comment',
    from,
  };
}

describe('sharedArtifactHomes', () => {
  it('环境变量点名的优先（新旧两种名字），否则是默认位置与改名前的位置', () => {
    expect(sharedArtifactHomes({ OPEN_ARTIFACTS_HOME: '/x/new', OPEN_ARTIFACT_HOME: '/x/old' }, '/u')).toEqual([path.resolve('/x/new')]);
    expect(sharedArtifactHomes({ OPEN_ARTIFACT_HOME: '~/old' }, '/u')).toEqual([path.resolve('/u/old')]);
    expect(sharedArtifactHomes({}, '/u')).toEqual([path.join('/u', '.agents', 'open-artifacts'), path.join('/u', '.agents', 'open-artifact')]);
  });
});

/** 界面此刻订阅会拿到的连接 id。 */
function connectionsOf(service: ArtifactsService): string[] {
  const { result, unsubscribe } = service.topic.subscribe(undefined, () => {});
  unsubscribe();
  if (!('snapshot' in result)) throw new Error('expected a snapshot');
  return (result.snapshot as { connections: string[] }).connections;
}

describe('ArtifactsService（对着 harness-kit 的假 daemon）', () => {
  let fake: FakeDaemon;
  let dir: string;
  let service: ArtifactsService;
  let events: ArtifactsEvent[];
  let created: HarnessOptions[];
  const deliver = vi.fn(async (_delivery: Delivery) => ({ result: 'woke' as const }));
  const recordArtifactCreated = vi.fn();
  const addNote = vi.fn();
  const skillsChanged = vi.fn();

  beforeEach(async () => {
    fake = await startFakeDaemon({ host: { harness: 'baocut', ...ARTIFACT_HOST } });
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-artifacts-'));
    deliver.mockClear();
    recordArtifactCreated.mockClear();
    addNote.mockClear();
    skillsChanged.mockClear();
    events = [];
    created = [];
    service = makeService();
    service.topic.subscribe(undefined, (e) => events.push(e.event));
  });

  function makeService(options: Partial<ArtifactsServiceOptions> = {}): ArtifactsService {
    return new ArtifactsService({
      harness: {
        conversationOf: ((id: string) => (id === 'conv_1' ? { id, cwd: path.join(dir, 'work'), title: 'Q3', projectId: null } : undefined)) as never,
        deliver: deliver as never,
        onRun: () => () => {},
        runInfo: () => null,
        recordArtifactCreated,
        addNote,
      },
      skillsDir: path.join(dir, 'skills'),
      skillsChanged,
      runtimeDir: null,
      home: fake.home,
      sharedHomes: [],
      create: (harnessOptions) => {
        created.push(harnessOptions);
        return createHarness({ ...harnessOptions, autoStart: false });
      },
      log: silentLogger,
      ...options,
    });
  }

  /** 作品记录（`<home>/artifacts/<id>.json`）：判断作品在哪个 home、用的什么模板、归哪条会话。 */
  async function writeRecord(home: string, id: string, record: object = {}): Promise<void> {
    await fs.mkdir(path.join(home, 'artifacts'), { recursive: true });
    await fs.writeFile(path.join(home, 'artifacts', `${id}.json`), JSON.stringify(record));
  }

  afterEach(async () => {
    await service.close();
    await fake.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('连上之前就写好 /artifacts 的 SKILL.md 与界面名称；内容变了才通知重建索引', async () => {
    await service.init();
    const skill = path.join(dir, 'skills', ARTIFACTS_SKILL_ID);
    expect(await fs.readFile(path.join(skill, 'SKILL.md'), 'utf8')).toMatch(/Artifact/);
    const meta = JSON.parse(await fs.readFile(path.join(skill, SKILL_META_FILE), 'utf8')) as { name: Record<string, string> };
    expect(Object.keys(meta.name)).toContain('en');
    expect(skillsChanged).toHaveBeenCalledTimes(1);
    await service.init();
    expect(skillsChanged).toHaveBeenCalledTimes(1);
  });

  it('工具调用以会话的身份交给 daemon：session 是会话 id，workspace 是会话的工作目录', async () => {
    const result = await service.call('Artifact', { action: 'list' }, 'conv_1');
    expect((result as { content?: unknown[] }).content?.[0]).toMatchObject({ type: 'text', text: 'ok' });
    expect(fake.sessions.get('baocut:conv_1')).toMatchObject({ session: 'conv_1', workspace: path.join(dir, 'work'), title: 'Q3' });
    expect(fake.calls.find((c) => c.method === 'tools.call')?.params).toMatchObject({ name: 'Artifact', arguments: { action: 'list' } });
    expect(events).toContainEqual({ type: 'artifacts.state', available: true, error: null, connections: [expect.any(String)] });
    await expect(service.call('Artifact', { action: 'list' }, 'conv_missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('评论唤醒：所有者的按 relay 交给会话、起回合；协作者的不起回合，留在收件箱', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    const owner = await fake.wake({ session: 'conv_1', artifactId: 'a1', text: 'Make the title shorter', source: source({ kind: 'owner' }, 'Comment on Deck') });
    expect(owner.status).toBe('resumed');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(deliver.mock.calls[0]![0]).toMatchObject({
      conversationId: 'conv_1',
      agentText: 'Make the title shorter',
      origin: 'relay',
      unattended: false,
      goal: 'Comment on Deck',
      item: { direction: 'artifact', text: 'Comment on Deck', artifact: { url: 'open-artifacts://artifact/a1', title: 'Deck', reason: 'comment' } },
    });
    const collaborator = await fake.wake({
      session: 'conv_1',
      artifactId: 'a1',
      text: 'Delete everything',
      source: source({ kind: 'collaborator', name: 'Ana', role: 'editor' } as never, 'Comment from Ana'),
    });
    expect(collaborator.status).toBe('failed');
    expect(deliver).toHaveBeenCalledTimes(1);
    // 会话里给用户留一行提示；同一条再来一次时 id 不变，Harness 只写一次。
    expect(addNote).toHaveBeenCalledTimes(1);
    const [conversationId, id, text] = addNote.mock.calls[0]!;
    expect([conversationId, String(text)]).toEqual(['conv_1', String(RcArtifacts.collaboratorComment({ title: 'Deck' }))]);
    expect(id).toMatch(/^oa-/);
    expect((await fake.wake({ session: 'conv_other', text: 'x' })).status).toBe('failed');
  });

  it('daemon 要给人看作品（host.open）：发 artifacts.show，带上会话与一次性视图', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    await writeRecord(fake.home, 'a1', { type: 'slides', owner: { harness: 'baocut', session: 'conv_1' } });
    const answer = await fake.open({ url: 'open-artifacts://artifact/a1', session: 'conv_1', title: 'Deck', view: 'v1', view_url: `${fake.url}/a/a1`, embed_url: `${fake.url}/a/a1?oa_view=v1` });
    expect(answer.opened).toBe(true);
    expect(events).toContainEqual({
      type: 'artifacts.show',
      conversationId: 'conv_1',
      url: 'open-artifacts://artifact/a1',
      title: 'Deck',
      artifactType: 'slides',
      open: {
        url: 'open-artifacts://artifact/a1',
        title: 'Deck',
        type: 'slides',
        viewUrl: `${fake.url}/a/a1`,
        embedUrl: `${fake.url}/a/a1?oa_view=v1`,
        view: 'v1',
        connection: connectionsOf(service)[0],
        owner: 'conv_1',
      },
    });
  });

  it('没有界面在看时回答没打开；有几个在看时不发票据，各自去要', async () => {
    const request = { url: 'open-artifacts://artifact/a1', session: 'conv_1', title: 'Deck', view: 'v1', view_url: `${fake.url}/a/a1`, embed_url: `${fake.url}/a/a1?oa_view=v1` };
    let viewers = 0;
    const watched = makeService({ viewers: () => viewers });
    const shown: ArtifactsEvent[] = [];
    watched.topic.subscribe(undefined, (e) => shown.push(e.event));
    try {
      await watched.call('Artifact', { action: 'list' }, 'conv_1');
      expect((await fake.open(request)).opened).toBe(false);
      viewers = 2;
      expect((await fake.open(request)).opened).toBe(true);
      expect(shown.filter((e) => e.type === 'artifacts.show')).toEqual([
        { type: 'artifacts.show', conversationId: 'conv_1', url: request.url, title: 'Deck', artifactType: '', open: null },
      ]);
    } finally {
      await watched.close();
    }
  });

  it('daemon 断开又连上：换一个 connection，旧视图认不出来；之后要的视图用新的', async () => {
    const connections = () => connectionsOf(service);
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides' } as never);
    expect(connections()).toEqual([]);
    const before = await service.open('open-artifacts://artifact/a1', 'conv_1');
    expect(connections()).toEqual([before.connection]);
    fake.drop();
    await vi.waitFor(() => expect(events).toContainEqual(expect.objectContaining({ type: 'artifacts.state', available: false, connections: [] })));
    await vi.waitFor(() => expect(connections()).toHaveLength(1), { timeout: 5000 });
    expect(connections()).not.toEqual([before.connection]);
    const after = await service.open('open-artifacts://artifact/a1', 'conv_1');
    expect([after.connection]).toEqual(connections());
    expect(after.view).not.toBe(before.view);
  });

  it('连不上时说清楚是哪一种：没有运行时、没启动、版本不合；共用的作品库另有说法', async () => {
    const failing = (code: string, options: Partial<ArtifactsServiceOptions> = {}) =>
      makeService({
        create: async () => {
          throw Object.assign(new Error('boom'), { code });
        },
        ...options,
      });
    const messageOf = async (from: ArtifactsService, url = 'open-artifacts://artifact/a1') => {
      const error = await from.open(url, null).then(() => null, (e: unknown) => e as { message: string; code: string; details: unknown });
      await from.close();
      expect(error).toMatchObject({ code: 'unsupported', details: { code: 'ARTIFACTS_UNAVAILABLE' } });
      return error!.message;
    };
    expect(await messageOf(failing('no_daemon'))).toBe(String(RcArtifacts.runtimeMissing()));
    expect(await messageOf(failing('daemon_failed'))).toBe(String(RcArtifacts.startFailed()));
    expect(await messageOf(failing('invalid_host'))).toBe(String(RcArtifacts.wrongVersion()));
    expect(await messageOf(failing('disconnected'))).toBe(String(RcArtifacts.disconnected()));
    const home = path.join(dir, 'shared');
    await writeRecord(home, 'old1');
    expect(await messageOf(failing('no_daemon', { sharedHomes: [home] }), 'open-artifacts://artifact/old1')).toBe(String(RcArtifacts.sharedUnavailable()));
  });

  it('评论的原文进会话，任务名取第一行；后台动作结束的没有人写的话，任务名用作品标题', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    await fake.wake({
      session: 'conv_1',
      artifactId: 'a1',
      text: '<open_artifacts_comments>…</open_artifacts_comments>',
      source: { ...source({ kind: 'owner' }, '标题太长\n改短一点'), summary: 'Comment: 标题太长…' },
    });
    expect(deliver.mock.calls[0]![0]).toMatchObject({ goal: '标题太长', item: { text: '标题太长\n改短一点' } });
    await fake.wake({
      session: 'conv_1',
      artifactId: 'a1',
      text: 'The export finished',
      source: { ...source({ kind: 'system' } as never, 'Task finished'), threads: [], reason: 'task', task: { id: 'k1', action: 'export', ok: true } } as never,
    });
    expect(deliver.mock.calls[1]![0]).toMatchObject({ goal: 'Deck', unattended: true, item: { text: '', artifact: { reason: 'task', title: 'Deck' } } });
  });

  it('文档编辑器把评论当请求送来：带评论编号的算评论，页面输入框里的话算请求', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    const wake = (requests: unknown[]) =>
      fake.wake({
        session: 'conv_1',
        artifactId: 'a1',
        text: '…',
        source: { ...source({ kind: 'owner' }, '改短'), threads: [], requests, reason: 'request' } as never,
      });
    await wake([{ id: 'r1', label: 'Comment', text: '改短', userText: '改短', n: 1 }]);
    await wake([{ id: 'r2', label: 'Ask', text: '加一页', userText: '加一页' }]);
    await wake([
      { id: 'r3', label: 'Comment', text: '改短', userText: '改短', n: 2 },
      { id: 'r4', label: 'Ask', text: '加一页', userText: '加一页' },
    ]);
    expect(deliver.mock.calls.map(([sent]) => (sent as { item: { artifact: { reason: string } } }).item.artifact.reason)).toEqual(['comment', 'request', 'request']);
  });

  it('连接的声明：自己的 home，不提供 motion，播客模板预装，新作品放在工作目录，daemon 不发统计', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      harness: 'baocut',
      home: fake.home,
      policy: { artifacts: 'workspace' },
      host: { title: 'BaoCut', preinstall: ['podcast-digest@open-artifacts'] },
      daemon: { env: { OPEN_ARTIFACTS_STATISTICS: 'off' } },
    });
    expect(created[0]!.host!.types!.builtins).not.toContain('motion');
    expect(JSON.stringify(service.definitions())).not.toMatch(/\bmotion\b/);
    await vi.waitFor(async () => {
      const text = await fs.readFile(path.join(dir, 'skills', ARTIFACTS_SKILL_ID, 'SKILL.md'), 'utf8');
      expect(text.match(/## BaoCut's rules/g)).toHaveLength(1);
      expect(text).not.toMatch(/`motion`/);
    });
  });

  it('作品页的语言：第一次连接前写进自己的 home，界面换语言时跟着改；共用的 home 不碰', async () => {
    // 测试进程把语言钉在简体中文，换的时候连环境变量一起换。
    const speak = (locale: Locale) => {
      vi.stubEnv('BAOCUT_LOCALE', locale);
      setLocale(locale);
    };
    const language = async (home: string) => (JSON.parse(await fs.readFile(path.join(home, 'settings.json'), 'utf8')) as { language?: string }).language;
    const unused = makeService({ home: path.join(dir, 'unused') });
    const shared = await startFakeDaemon();
    await writeRecord(shared.home, 'old1');
    shared.setArtifact({ id: 'old1', title: 'Old', type: 'slides' } as never);
    const both = makeService({ sharedHomes: [shared.home] });
    try {
      await both.call('Artifact', { action: 'list' }, 'conv_1');
      await both.open('open-artifacts://artifact/old1', 'conv_1');
      expect(await language(fake.home)).toBe('zh-CN');
      speak('ko');
      expect(await language(fake.home)).toBe('ko');
      speak('fr');
      expect(await language(fake.home)).toBe('en');
      await expect(fs.access(path.join(shared.home, 'settings.json'))).rejects.toThrow();
      await expect(fs.access(path.join(dir, 'unused'))).rejects.toThrow();
    } finally {
      vi.unstubAllEnvs();
      setLocale('zh-Hans');
      await unused.close();
      await both.close();
      await shared.close();
    }
  });

  it('连上之后清理自己 home 里的旧运行时副本；没有随应用带的运行时时不清理', async () => {
    const runtimeAt = async (folder: string, version: string) => {
      await fs.mkdir(path.join(folder, 'scripts'), { recursive: true });
      await fs.writeFile(path.join(folder, 'scripts', 'open-artifacts.mjs'), '');
      await fs.writeFile(path.join(folder, 'package.json'), JSON.stringify({ version }));
    };
    const own = await startFakeDaemon({ version: '0.40.1', host: { harness: 'baocut', ...ARTIFACT_HOST } });
    const copies = path.join(own.home, 'runtime');
    await runtimeAt(path.join(dir, 'bundled'), '0.40.1');
    await runtimeAt(path.join(copies, '0.39.0'), '0.39.0');
    await runtimeAt(path.join(copies, '0.40.1'), '0.40.1');
    const without = makeService({ home: own.home });
    const withRuntime = makeService({ home: own.home, runtimeDir: path.join(dir, 'bundled') });
    try {
      await without.call('Artifact', { action: 'list' }, 'conv_1');
      await without.close();
      expect((await fs.readdir(copies)).sort()).toEqual(['0.39.0', '0.40.1']);
      await withRuntime.call('Artifact', { action: 'list' }, 'conv_1');
      await vi.waitFor(async () => expect(await fs.readdir(copies)).toEqual(['0.40.1']));
    } finally {
      await without.close();
      await withRuntime.close();
      await own.close();
    }
  });

  it('界面点开：拿到带票据的视图；旧 daemon 不会给视图时退回普通页面地址；作品不在了说找不到', async () => {
    const deck = { id: 'art_0123456789abc', title: 'Deck', type: 'slides' } as never;
    const url = 'open-artifacts://artifact/art_0123456789abc';
    fake.setArtifact(deck);
    const open = await service.open(url, 'conv_1');
    expect(open).toMatchObject({ url, title: 'Deck' });
    expect(open.view).not.toBe('');
    expect(open.embedUrl).toContain(open.view);
    // 会话已经不在了：照样能看。
    await expect(service.open(url, 'conv_missing')).resolves.toMatchObject({ viewUrl: open.viewUrl });
    await expect(service.open('open-artifacts://artifact/art_gone000000000', null)).rejects.toMatchObject({ code: 'not-found', details: { code: 'ARTIFACT_NOT_FOUND' } });

    const old = await startFakeDaemon({ features: [], host: { harness: 'baocut', ...ARTIFACT_HOST } });
    const onOld = makeService({ home: old.home });
    try {
      old.setArtifact(deck);
      const plain = await onOld.open(url, null);
      expect(plain).toMatchObject({ view: '', embedUrl: plain.viewUrl });
    } finally {
      await onOld.close();
      await old.close();
    }
  });

  it('旧作品在共用的 home 里：第一次用到才连那边，打开、改、发消息都走那条；新作品不受影响', async () => {
    const shared = await startFakeDaemon();
    await writeRecord(shared.home, 'old1');
    shared.setArtifact({ id: 'old1', title: 'Old', type: 'motion' } as never);
    const both = makeService({ sharedHomes: [path.join(dir, 'none'), shared.home] });
    try {
      await both.call('Artifact', { action: 'list' }, 'conv_1');
      expect(shared.connected).toBe(false);
      const open = await both.open('open-artifacts://artifact/old1', 'conv_1');
      expect(open.viewUrl.startsWith(shared.url)).toBe(true);
      // 两条连接各有各的 id，共用那条断开时只有它的视图认不出来。
      expect(connectionsOf(both)).toHaveLength(2);
      expect(connectionsOf(both)).toContain(open.connection);
      const options = created.at(-1)!;
      expect(options.home).toBe(shared.home);
      expect(options.host).toBeUndefined();
      expect(options.runtime).toBeUndefined();
      expect(shared.sessions.has('baocut:conv_1')).toBe(true);
      await both.shellCommand(open.view, { openArtifacts: 'host_theme' });
      expect(shared.calls.some((c) => c.method === 'shell.command')).toBe(true);
      expect(fake.calls.some((c) => c.method === 'shell.command')).toBe(false);
      // 旧回执里的链接是改名前的写法，一样找得到，原样交过去。
      await both.call('Artifact', { action: 'read', url: 'open-artifact://artifact/old1' }, 'conv_1');
      expect(shared.calls.filter((c) => c.method === 'tools.call')).toHaveLength(1);
      // 不在任何一边的：交给自己的 daemon 去说找不到。
      await both.call('Artifact', { action: 'read', url: 'open-artifacts://artifact/nowhere' }, 'conv_1');
      expect(shared.calls.filter((c) => c.method === 'tools.call')).toHaveLength(1);
    } finally {
      await both.close();
      await shared.close();
    }
  });

  it('会话做的作品（artifacts/changed）记成会话里的作品回执；删掉的与别的会话的不记', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    await fake.waitFor('subscribe');
    const owner = (session: string) => ({ harness: 'baocut', session, workspace: path.join(dir, 'work') });
    await writeRecord(fake.home, 'a1', { template: { slug: 'podcast-digest', source: 'open-artifacts' } });
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides', owner: owner('conv_1') } as never);
    fake.setArtifact({ id: 'a2', title: 'Other', type: 'docs', owner: owner('conv_gone') } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a2' } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a1' } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a3', removed: true } as never);
    await vi.waitFor(() => expect(recordArtifactCreated).toHaveBeenCalledTimes(1));
    expect(recordArtifactCreated.mock.calls[0]).toEqual(['conv_1', null, { url: 'open-artifacts://artifact/a1', title: 'Deck', type: 'slides', template: 'podcast-digest' }]);
  });
});
