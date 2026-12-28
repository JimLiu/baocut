import { describe, expect, it } from 'vitest';
import { DEFAULT_BOT_AGENTS, type ArtifactRef, type BotAgentEnv, type BotDefinitionSummary, type Channel, type ChannelSummary, type ThreadReport, type TimelineItem, type WorkItem } from '@baocut/protocol';
import {
  acceptsKey,
  archivedBots,
  botCatalog,
  botProjectIds,
  botRows,
  customizedFields,
  followsDefault,
  headActions,
  resolveBotRoute,
  rowActions,
  rowMark,
  starterText,
  stopActions,
  substitutedParts,
  taskSteps,
  withAgent,
  missingTasks,
  overview,
  reportOutputs,
  rowTasks,
} from './bots.ts';

const definition = (id: string, order: number, patch: Partial<BotDefinitionSummary> = {}): BotDefinitionSummary => ({
  id,
  version: '1.0.0',
  order,
  isDefault: false,
  name: id,
  summary: '',
  purpose: `do ${id}`,
  icon: null,
  color: null,
  accepts: ['text'],
  starters: [],
  skills: [],
  needs: [],
  asksOutputLanguage: false,
  enabled: false,
  channelId: null,
  ...patch,
});

function bot(id: string, patch: Partial<Channel> = {}, state: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    channel: {
      id,
      kind: 'topic',
      name: id,
      purpose: '',
      icon: null,
      color: null,
      groupId: null,
      conversationId: `conv_${id}`,
      driverId: 'claude',
      model: null,
      effort: null,
      agents: DEFAULT_BOT_AGENTS,
      projectId: null,
      projectOwned: false,
      definition: null,
      defaultAccessMode: null,
      maxAccessMode: null,
      templateId: null,
      pinned: false,
      archived: false,
      archivedAt: null,
      limits: { concurrentThreads: 3, dailyBudget: null, monthlyBudget: null },
      outputLanguage: null,
      private: false,
      muted: false,
      stallMinutes: null,
      lastSeen: null,
      memoryVersion: 0,
      unwantedKinds: [],
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
      ...patch,
    },
    unread: false,
    counts: { needsYou: 0, working: 0, upNext: 0, suggested: 0, scheduled: 0, open: 0 },
    lastActivityAt: '2026-12-01T00:00:00Z',
    spend: null,
    ...state,
  };
}

const MAIN = 'chan_main';
const definitions = [
  definition('general', 0, { isDefault: true, enabled: true }),
  definition('subtitle', 1, { enabled: true, icon: 'Translate', color: 'blue' }),
  definition('edit', 2, { enabled: true }),
  definition('shorts', 3),
];
const from = (id: string) => ({ definition: { id, version: '1.0.0', customized: [] } });

describe('Bots 列表', () => {
  it('全新安装只有默认 bot 与两个默认启用的，都由定义补出来', () => {
    expect(botRows({ channels: [], definitions }).map((r) => [r.key, r.channel])).toEqual([
      ['def:general', null],
      ['def:subtitle', null],
      ['def:edit', null],
    ]);
  });

  it('默认 bot 第一，然后是固定的、内置的按 order、自己建的按建立时间；归档的与没启用的不列', () => {
    const channels = [
      bot('later', { createdAt: '2026-12-09T00:00:00Z' }),
      bot('earlier', { createdAt: '2026-12-02T00:00:00Z' }),
      bot('pinned', { pinned: true, createdAt: '2026-12-10T00:00:00Z' }),
      bot('b_edit', from('edit')),
      bot('b_subtitle', { ...from('subtitle'), archived: true, archivedAt: '2026-12-11T00:00:00Z' }),
      bot(MAIN, { kind: 'main' }),
    ];
    expect(botRows({ channels, definitions }).map((r) => r.key)).toEqual(['bot:chan_main', 'bot:pinned', 'bot:b_edit', 'bot:earlier', 'bot:later']);
    expect(archivedBots(channels).map((c) => c.id)).toEqual(['b_subtitle']);
  });

  it('内置目录不列默认 bot，状态分启用、归档与没启用', () => {
    const channels = [bot('b_edit', { ...from('edit'), archived: true })];
    expect(botCatalog({ channels, definitions }).map((e) => [e.definition.id, e.state, e.channel?.id ?? null])).toEqual([
      ['subtitle', 'on', null],
      ['edit', 'archived', 'b_edit'],
      ['shorts', 'off', null],
    ]);
  });

  it('行尾只显示一种标记，等你处理最先', () => {
    expect(rowMark({ needsYou: true, working: true, fresh: true })).toBe('waiting');
    expect(rowMark({ needsYou: false, working: true, fresh: true })).toBe('working');
    expect(rowMark({ needsYou: false, working: false, fresh: true })).toBe('fresh');
    expect(rowMark({ needsYou: false, working: false, fresh: false })).toBeNull();
  });

  it('路由：没给频道就是默认 bot；内置 bot 建出来之后给它的频道；不在了的两样都没有', () => {
    const channels = [bot('b_edit', from('edit'))];
    const resolve = (route: Parameters<typeof resolveBotRoute>[0], list = channels) => {
      const r = resolveBotRoute(route, { channels: list, definitions });
      return [r.channel?.id ?? null, r.definition?.id ?? null];
    };
    expect(resolve({ channelId: null })).toEqual([null, 'general']);
    expect(resolve({ channelId: null }, [bot(MAIN, { kind: 'main' })])).toEqual([MAIN, 'general']);
    expect(resolve({ channelId: null, definitionId: 'edit' })).toEqual(['b_edit', 'edit']);
    expect(resolve({ channelId: null, definitionId: 'shorts' })).toEqual([null, 'shorts']);
    expect(resolve({ channelId: 'b_edit' })).toEqual(['b_edit', 'edit']);
    expect(resolve({ channelId: 'gone' })).toEqual([null, null]);
  });

  it('只藏 bot 自己建的作品项目', () => {
    const channels = [bot('a', { projectId: 'p1', projectOwned: true }), bot('b', { projectId: 'p2' }), bot('c', { projectOwned: true })];
    expect([...botProjectIds(channels)]).toEqual(['p1']);
  });
});

describe('bot 的菜单', () => {
  const rowOf = (channels: ChannelSummary[], key: string) => botRows({ channels, definitions }).find((r) => r.key === key)!;

  it('默认 bot 不能固定、归档、删除；没用过的内置 bot 不能改名、归档；有作品项目才列打开项目', () => {
    const channels = [bot(MAIN, { kind: 'main' }), bot('mine', { projectId: 'p1' })];
    expect(rowActions(rowOf([], 'def:general')).flat()).toEqual(['open', 'settings']);
    expect(rowActions(rowOf([], 'def:edit'))).toEqual([['open', 'pin', 'settings'], ['delete']]);
    expect(rowActions(rowOf(channels, 'bot:chan_main'))).toEqual([['open', 'rename', 'settings']]);
    expect(rowActions(rowOf(channels, 'bot:mine'))).toEqual([['open', 'pin', 'rename', 'project', 'settings'], ['archive', 'delete']]);
  });

  it('对话头的菜单不重复设置；归档的只剩记忆、恢复与删除', () => {
    const channels = [bot(MAIN, { kind: 'main' }), bot('mine')];
    expect(headActions(rowOf(channels, 'bot:chan_main'))).toEqual([['rename'], ['memory', 'schedule']]);
    expect(headActions(rowOf(channels, 'bot:mine'))).toEqual([['pin', 'rename'], ['memory', 'schedule'], ['archive', 'delete']]);
    const mine = rowOf(channels, 'bot:mine');
    expect(headActions({ ...mine, channel: { ...mine.channel!, archived: true } })).toEqual([['memory'], ['restore', 'delete']]);
    expect(headActions(rowOf([], 'def:edit'))).toEqual([['pin'], ['delete']]);
  });
});

describe('内置内容与智能体', () => {
  it('没填的图标、颜色与 null 是一回事，只报真改过的字段', () => {
    const def = definitions[1]!;
    const same = { name: def.name, purpose: def.purpose, icon: def.icon, color: def.color };
    expect(customizedFields(def, same)).toEqual([]);
    expect(customizedFields(def, { ...same, purpose: 'other', color: null })).toEqual(['purpose', 'color']);
  });

  it('按能接的东西选开场页的一句', () => {
    expect(acceptsKey(['url', 'media', 'text'])).toBe('any');
    expect(acceptsKey(['url', 'media'])).toBe('urlMedia');
    expect(acceptsKey(['media', 'text'])).toBe('textMedia');
    expect(acceptsKey(['media'])).toBe('media');
    expect(acceptsKey(['url'])).toBe('url');
    expect(acceptsKey(['text'])).toBe('text');
  });

  it('冒号结尾的起手提示补空格，全角冒号不补', () => {
    expect(starterText('Translate this video:')).toBe('Translate this video: ');
    expect(starterText('把这个视频做成双语字幕：')).toBe('把这个视频做成双语字幕：');
    expect(starterText('Cut these clips')).toBe('Cut these clips');
  });

  it('只换点名的那一份；给 null 回到跟随默认', () => {
    const parts = { driverId: 'codex', model: 'gpt', effort: 'high' };
    const one = withAgent(null, ['coordinator'], parts);
    expect(one).toEqual({ coordinator: { kind: 'custom', ...parts }, threads: { kind: 'default' } });
    expect(followsDefault(one)).toBe(false);
    expect(followsDefault(withAgent(one, ['coordinator'], null))).toBe(true);
    expect(withAgent(one, ['coordinator', 'threads'], parts).threads).toEqual({ kind: 'custom', ...parts });
  });
});

describe('任务卡与任务详情', () => {
  it('步骤：做完的在前、带结果，没做完的在后；只留最近几条做完的', () => {
    const item = {
      finishedSteps: [1, 2, 3].map((n) => ({ text: `done ${n}`, result: `r${n}` })),
      steps: [
        { text: 'now', state: 'active' },
        { text: 'later', state: 'pending' },
      ],
    } as unknown as WorkItem;
    expect(taskSteps(item).rows.map((row) => row.state)).toEqual(['done', 'done', 'done', 'active', 'pending']);
    const recent = taskSteps(item, 2);
    expect(recent.hidden).toBe(1);
    expect(recent.rows[0]).toEqual({ text: 'done 2', result: 'r2', state: 'done' });
  });

  const stopped = (active: object, question: object | null = null) => stopActions({ status: 'active', owner: 'agent', active, question } as unknown as WorkItem);

  it('停下的任务按原因给按钮：能去设置的给设置，解决后再点的给重试', () => {
    const system = { askedBy: 'system' };
    expect(stopped({ state: 'blocked', code: 'BOT_AGENT_UNAVAILABLE' }, system)).toEqual({ settings: 'agents', resume: 'retry', needs: false });
    expect(stopped({ state: 'blocked', code: 'BOT_PROJECT_MISSING' }, system)).toEqual({ settings: 'output', resume: 'retry', needs: false });
    expect(stopped({ state: 'blocked', code: 'BOT_AGENT_SWITCHED' }, system).resume).toBe('ready');
    expect(stopped({ state: 'blocked' }, system)).toEqual({ settings: null, resume: 'continue', needs: false });
  });

  it('智能体自己停下的去查缺什么；有授权卡、录制卡的不重复给；在做的什么都不给', () => {
    const none = { settings: null, resume: null, needs: false };
    expect(stopped({ state: 'needsInput' }, { askedBy: 'thread' })).toEqual({ ...none, needs: true });
    expect(stopped({ state: 'needsInput' }, { askedBy: 'thread', approvalId: 'a1' })).toEqual(none);
    expect(stopped({ state: 'needsInput' }, { askedBy: 'thread', recordingId: 'r1' })).toEqual(none);
    expect(stopped({ state: 'working' })).toEqual(none);
  });

  it('默认模型没了改用推荐的，写出实际用的；单独换过的、bot 选定的不算', () => {
    const models = [{ id: 'opus', label: 'Opus', tier: null, isDefault: true, efforts: [], defaultEffort: null }];
    const env = {
      drivers: [{ id: 'claude', name: 'Claude', available: true, enabled: true, isDefault: true, state: 'ready', models, defaultModel: 'retired', defaultEffort: null }],
      checking: [],
      defaultDriver: 'claude',
      defaultModel: null,
      defaultEffort: null,
    } as unknown as BotAgentEnv;
    const item = { status: 'upNext', owner: 'agent', overrides: null } as unknown as WorkItem;
    expect(substitutedParts(item, null, { kind: 'default' }, env)).toMatchObject({ driverId: 'claude', model: 'opus' });
    expect(substitutedParts({ ...item, status: 'resolved' }, null, { kind: 'default' }, env)).toBeNull();
    expect(substitutedParts(item, null, { kind: 'custom', driverId: 'claude', model: 'opus', effort: null }, env)).toBeNull();
    expect(substitutedParts({ ...item, overrides: { driverId: 'claude', model: 'opus', effort: null } as never }, null, { kind: 'default' }, env)).toBeNull();
  });
});

describe('主会话里的产物卡（docs/design/bots §7.2）', () => {
  const video = (label: string) => ({ kind: 'video', projectId: 'p1', videoId: 'v1', label, version: null }) as ArtifactRef;
  const doc = { kind: 'file', path: '/a/notes.md', label: '纪要', version: null } as ArtifactRef;
  const report = (id: string, createdAt: string, outputs: ArtifactRef[], more: Partial<ThreadReport> = {}) =>
    ({ id, workItemId: 'w1', outputs, createdAt, delivery: 'delivered', ...more }) as ThreadReport;
  const item = (outputs: ArtifactRef[], lastReportId: string | null = null) => ({ id: 'w1', outputs, lastReportId });

  it('同一个产物只跟着最后一份提到它的报告，画的是任务现在的那一条', () => {
    const reports = [report('r2', '2026-12-02', [video('第二版')]), report('r1', '2026-12-01', [video('第一版'), doc])];
    const now = item([video('第二版'), doc]);
    expect(reportOutputs('r1', now, reports)).toEqual([doc]);
    expect(reportOutputs('r2', now, reports)).toEqual([video('第二版')]);
  });

  it('报告漏写的跟着最后一份报告；没送到主会话的报告与别的任务的报告不算', () => {
    const reports = [
      report('r1', '2026-12-01', []),
      report('r2', '2026-12-02', [doc], { delivery: 'superseded' }),
      report('r3', '2026-12-03', [doc], { workItemId: 'w2' }),
    ];
    expect(reportOutputs('r1', item([doc]), reports)).toEqual([doc]);
    expect(reportOutputs('r3', item([doc]), reports)).toEqual([]);
    expect(reportOutputs('r1', item([]), [report('r1', '2026-12-01', [doc])])).toEqual([]);
  });

  it('一次切出很多条短片，每一条都在：报告只提了几条，漏写的也补上', () => {
    const clips = Array.from({ length: 24 }, (_, i) => ({ kind: 'video', projectId: 'p1', videoId: `v${i}`, label: `第 ${i + 1} 支`, version: null }) as ArtifactRef);
    expect(reportOutputs('r1', item(clips), [report('r1', '2026-12-01', clips.slice(0, 3))])).toEqual(clips);
  });

  it('更早做完的任务补取回来时没有带报告：成果跟着它自己记着的最后一份', () => {
    expect(reportOutputs('r2', item([doc], 'r2'), [])).toEqual([doc]);
    expect(reportOutputs('r1', item([doc], 'r2'), [])).toEqual([]);
  });

  it('对话里提到、镜像里没有的任务要补取：不重复，没挂任务的条目不算', () => {
    const line = (kind: string, workItemId: string | null) => ({ kind, workItemId }) as unknown as TimelineItem;
    const timeline = [line('work-item-ref', 'w1'), line('relay', 'w1'), line('relay', 'w2'), line('relay', null), line('agent-message', null)];
    expect(missingTasks(timeline, [{ id: 'w2' }])).toEqual(['w1']);
    expect(missingTasks(timeline, [{ id: 'w1' }, { id: 'w2' }])).toEqual([]);
  });
});

describe('tasks across bots', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  const at = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const task = (id: string, channelId: string, state: string | null, patch: Record<string, unknown> = {}) =>
    ({ id, channelId, title: id, owner: 'agent', status: state ? 'active' : 'upNext', priority: 'medium', dueOn: null, updatedAt: at(1), active: state && { state }, resolution: null, ...patch }) as unknown as WorkItem;
  const done = (id: string, channelId: string, days: number, kind = 'done') => task(id, channelId, null, { status: 'resolved', resolution: { kind, at: at(days) } });

  it('lists under a bot exactly the tasks its row mark counts, the ones waiting for you first', () => {
    const items = [task('run', 'c1', 'working'), task('ask', 'c1', 'needsInput'), task('look', 'c1', 'needsReview', { priority: 'high' }), task('stop', 'c1', 'blocked'), task('wait', 'c1', 'waitingOnOthers'), task('next', 'c1', null), done('old', 'c1', 1)];
    expect(rowTasks(items).map((i) => i.id)).toEqual(['look', 'ask', 'run']);
    const row = botRows({ channels: [bot('c1', {}, { counts: { needsYou: 2, working: 1, upNext: 1, suggested: 0, scheduled: 0, open: 6 } })], definitions: [] })[0]!;
    expect(row.openTasks).toBe(rowTasks(items).length);
  });

  it('groups the tasks of every live bot and leaves out empty groups, archived bots, dismissed and old tasks', () => {
    const items: Record<string, WorkItem[]> = {
      c1: [task('low', 'c1', 'needsReview', { priority: 'low' }), task('run', 'c1', 'working'), task('next', 'c1', null)],
      c2: [task('high', 'c2', 'needsInput', { priority: 'high' }), task('wait', 'c2', 'waitingOnOthers', { updatedAt: at(2) }), done('d2', 'c2', 2), done('d1', 'c2', 1), done('d9', 'c2', 9), done('no', 'c2', 1, 'dismissed')],
      old: [task('gone', 'old', 'needsInput')],
    };
    const channels = [bot('c1'), bot('c2'), bot('old', { archived: true }), bot('new')];
    const groups = overview(channels, (id) => items[id] ?? [], now);
    expect(groups.map((g) => [g.key, g.rows.map((r) => `${r.channel.id}/${r.item.id}`)])).toEqual([
      ['waiting', ['c2/high', 'c1/low']],
      ['working', ['c1/run', 'c2/wait']],
      ['done', ['c2/d1', 'c2/d2']],
    ]);
    expect(overview(channels, () => [], now)).toEqual([]);
  });
});
