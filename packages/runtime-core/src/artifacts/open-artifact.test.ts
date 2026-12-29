import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, renderSkill, type HarnessOptions } from '@openartifactsai/harness-kit';
import { WAKE_SOURCE_KIND, type WakeSource } from '@openartifactsai/protocol';
import { startFakeDaemon, type FakeDaemon } from '@openartifactsai/harness-kit/testing';
import { SKILL_META_FILE, type ArtifactConnection, type ArtifactsEvent, type ArtifactsSnapshot } from '@baocut/protocol';
import { RcArtifacts } from '@baocut/protocol/messages/runtime-core';
import { silentLogger, type Delivery } from '@baocut/harness';
import { ARTIFACT_HOST, BUNDLED_TOOLS, OFFERED_TYPES } from './artifact-texts.ts';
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

/** 界面此刻订阅会拿到的连接。 */
function connectionsOf(service: ArtifactsService): ArtifactConnection[] {
  const { result, unsubscribe } = service.topic.subscribe(undefined, () => {});
  unsubscribe();
  if (!('snapshot' in result)) throw new Error('expected a snapshot');
  return (result.snapshot as ArtifactsSnapshot).connections;
}

describe('ArtifactsService（对着 harness-kit 的假 daemon）', () => {
  let fake: FakeDaemon;
  let dir: string;
  let service: ArtifactsService;
  let events: ArtifactsEvent[];
  let created: HarnessOptions[];
  /** 给了就由它答 daemon 的 `view.resume`（要接回一个视图）。 */
  let resume: (() => unknown) | null;
  const deliver = vi.fn(async (_delivery: Delivery) => ({ result: 'woke' as const }));
  const recordArtifactCreated = vi.fn();
  const addNote = vi.fn();
  const skillsChanged = vi.fn();

  beforeEach(async () => {
    // 真的 daemon 按声明过的类型给工具定义与 skill，假的要自己带上。
    const { skill } = await renderSkill(null, { command: 'artifacts', agentName: 'BaoCut', tools: 'native', opens: 'host', builtins: OFFERED_TYPES, cards: true });
    resume = null;
    fake = await startFakeDaemon({
      host: { harness: 'baocut', ...ARTIFACT_HOST },
      tools: [...BUNDLED_TOOLS],
      onSkill: () => skill,
      handle: (method) => (method === 'view.resume' ? resume?.() : undefined),
    });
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

  /** 作品记录（`<home>/artifacts/<id>.json`）：判断作品在哪个 home、是什么类型、归哪条会话。 */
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
    expect(events).toContainEqual({ type: 'artifacts.state', available: true, error: null, connections: [{ id: expect.any(String), connected: true }] });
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
        connection: connectionsOf(service)[0]!.id,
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

  const HELLO = { openArtifacts: 'shell_hello', artifact: 'open-artifacts://artifact/a1', id: 'a1', title: 'Deck', type: 'slides', version: '1', protocol: 1 } as never;
  /** 断开那一刻与又连上之后，界面看到的连接；从 `from` 之后的事件里找。 */
  const reconnected = async (id: string, from: number) => {
    const states = () => events.slice(from).filter((e) => e.type === 'artifacts.state');
    await vi.waitFor(() => expect(states()).toContainEqual(expect.objectContaining({ available: false, connections: [{ id, connected: false }] })));
    await vi.waitFor(() => expect(states().at(-1)).toMatchObject({ available: true, connections: [{ id, connected: true }] }), { timeout: 5000 });
  };
  const endedViews = () => events.flatMap((e) => (e.type === 'artifacts.shell' && (e.message as { openArtifacts: string }).openArtifacts === 'view_ended' ? [e.view] : []));

  it('daemon 断开又连上：连接还是那条，说过话的视图接回来照常收发，没说过话的报 view_ended', async () => {
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides' } as never);
    expect(connectionsOf(service)).toEqual([]);
    const heard = await service.open('open-artifacts://artifact/a1', 'conv_1');
    const silent = await service.open('open-artifacts://artifact/a1', 'conv_1');
    expect(connectionsOf(service)).toEqual([{ id: heard.connection, connected: true }]);
    expect(silent.connection).toBe(heard.connection);
    await fake.shellEvent(heard.view, HELLO);
    const from = events.length;
    fake.drop();
    await reconnected(heard.connection, from);
    await fake.waitFor('view.resume');
    await service.shellCommand(heard.view, { openArtifacts: 'goto', hash: '#s2' });
    expect(fake.shellCommands).toEqual([{ view: heard.view, command: { openArtifacts: 'goto', hash: '#s2' } }]);
    expect(endedViews()).toEqual([silent.view]);
  });

  it('daemon 不认得要接回的视图：连上之后才报 view_ended，再要一个用同一条连接', async () => {
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides' } as never);
    const before = await service.open('open-artifacts://artifact/a1', 'conv_1');
    await fake.shellEvent(before.view, HELLO);
    resume = () => {
      throw new Error('No such view of this daemon');
    };
    const from = events.length;
    fake.drop();
    await reconnected(before.connection, from);
    await vi.waitFor(() => expect(endedViews()).toEqual([before.view]));
    const after = await service.open('open-artifacts://artifact/a1', 'conv_1');
    expect(after.connection).toBe(before.connection);
    expect(after.view).not.toBe(before.view);
  });

  it('Runtime 重启过：连接是新的一条，旧视图的那条不在里面', async () => {
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides' } as never);
    const before = await service.open('open-artifacts://artifact/a1', 'conv_1');
    await service.close();
    expect(connectionsOf(service)).toEqual([]);
    service = makeService();
    const after = await service.open('open-artifacts://artifact/a1', 'conv_1');
    expect(connectionsOf(service)).toEqual([{ id: after.connection, connected: true }]);
    expect(after.connection).not.toBe(before.connection);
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

  it('评论的原文进会话，任务名由 Harness 取第一行；没有人写的话时任务名用作品标题', async () => {
    await service.call('Artifact', { action: 'list' }, 'conv_1');
    await fake.wake({
      session: 'conv_1',
      artifactId: 'a1',
      text: '<open_artifacts_comments>…</open_artifacts_comments>',
      source: { ...source({ kind: 'owner' }, '标题太长\n改短一点'), summary: 'Comment: 标题太长…' },
    });
    expect(deliver.mock.calls[0]![0]).toMatchObject({ item: { text: '标题太长\n改短一点' } });
    expect(deliver.mock.calls[0]![0]).not.toHaveProperty('goal');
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
      // 两条连接各有各的 id，共用那条断开时只影响它的视图。
      expect(connectionsOf(both)).toHaveLength(2);
      expect(connectionsOf(both)).toContainEqual({ id: open.connection, connected: true });
      const options = created.at(-1)!;
      expect(options.home).toBe(shared.home);
      expect(options.host).toBeUndefined();
      expect(options.runtime).toBeUndefined();
      expect(shared.sessions.has('baocut:conv_1')).toBe(true);
      await both.shellCommand(open.view, { openArtifacts: 'host_theme' });
      expect(shared.calls.some((c) => c.method === 'shell.command')).toBe(true);
      expect(fake.calls.some((c) => c.method === 'shell.command')).toBe(false);
      // 共用那条断开又连上：接回来的视图仍走那条。
      await shared.shellEvent(open.view, { openArtifacts: 'shell_hello', artifact: 'open-artifacts://artifact/old1', id: 'old1', title: 'Old', type: 'motion', version: '1', protocol: 1 } as never);
      shared.drop();
      await vi.waitFor(() => expect(connectionsOf(both)).toContainEqual({ id: open.connection, connected: false }));
      expect(connectionsOf(both).filter((link) => link.connected)).toHaveLength(1);
      await shared.waitFor('view.resume');
      await both.shellCommand(open.view, { openArtifacts: 'host_theme' });
      expect(shared.shellCommands).toHaveLength(2);
      expect(fake.shellCommands).toHaveLength(0);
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
    const template = { slug: 'podcast-digest', uid: 'podcast-digest@open-artifacts', name: 'Podcast digest', names: { 'zh-CN': '播客精华' } };
    fake.setArtifact({ id: 'a1', title: 'Deck', type: 'slides', owner: owner('conv_1'), template } as never);
    fake.setArtifact({ id: 'a2', title: 'Other', type: 'docs', owner: owner('conv_gone') } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a2' } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a1' } as never);
    fake.emit({ type: 'artifacts/changed', id: 'a3', removed: true } as never);
    await vi.waitFor(() => expect(recordArtifactCreated).toHaveBeenCalledTimes(1));
    expect(recordArtifactCreated.mock.calls[0]).toEqual([
      'conv_1',
      null,
      { url: 'open-artifacts://artifact/a1', title: 'Deck', type: 'slides', template: { slug: 'podcast-digest', name: 'Podcast digest', names: { 'zh-CN': '播客精华' } } },
    ]);
  });
});
