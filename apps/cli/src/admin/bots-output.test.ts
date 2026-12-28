import type { BotDefinitionSummary, Channel, ChannelSummary, ThreadReport, WorkItem, WorkItemQuestion } from '@baocut/protocol';
import { LOCALES, setLocale } from '@baocut/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { displayWidth } from '../catalog/help.ts';
import { M } from './bots-copy.ts';
import { botId, botTargets, findBot, formatBots, formatTask, formatTasks, isSettled, isStuck, outputLine, parseBotsArgs, planReply, tasksOfTurn } from './bots-output.ts';

afterEach(() => setLocale('zh-Hans'));

const channel = (id: string, name: string, patch: Partial<Channel> = {}): ChannelSummary =>
  ({
    channel: { id, name, kind: 'channel', archived: false, purpose: '', conversationId: `conv_${id}`, ...patch } as unknown as Channel,
    counts: { needsYou: 0, working: 0, upNext: 0 },
  }) as unknown as ChannelSummary;

const definition = (id: string, name: string, patch: Partial<BotDefinitionSummary> = {}): BotDefinitionSummary =>
  ({ id, name, purpose: '', order: 1, isDefault: false, enabled: true, channelId: null, ...patch }) as unknown as BotDefinitionSummary;

const task = (patch: Partial<WorkItem> = {}): WorkItem =>
  ({
    id: 'wi_1',
    channelId: 'chan_1',
    title: '翻译视频',
    description: '',
    status: 'active',
    active: { state: 'working', since: '2026-12-28T00:00:00.000Z', reason: null },
    owner: 'thread',
    resolution: null,
    question: null,
    steps: [],
    finishedSteps: [],
    outputs: [],
    dependsOn: [],
    reminded: [],
    lastReportId: null,
    outcome: null,
    threadId: 'conv_t',
    ...patch,
  }) as unknown as WorkItem;

const active = (state: string, reason: string | null = null): Partial<WorkItem> =>
  ({ status: 'active', active: { state, since: '2026-12-28T00:00:00.000Z', reason } }) as unknown as Partial<WorkItem>;

const option = (label: string) => ({ label, description: '' });

const question = (patch: Partial<WorkItemQuestion>): WorkItemQuestion =>
  ({ text: '用哪种？', options: [], askedBy: 'thread', approvalId: null, questionId: null, ...patch }) as unknown as WorkItemQuestion;

describe('bots 的参数', () => {
  it('不带动词是列出；消息可以不加引号；重复的任务 id 只等一次', () => {
    expect(parseBotsArgs([])).toEqual({ kind: 'list' });
    expect(parseBotsArgs(['send', '翻译', '这个'])).toEqual({ kind: 'send', message: '翻译 这个' });
    expect(parseBotsArgs(['wait', 'a', 'b', 'a'])).toEqual({ kind: 'wait', taskIds: ['a', 'b'] });
    expect(parseBotsArgs(['reply', 'a', '1'])).toEqual({ kind: 'reply', taskId: 'a', text: '1' });
    expect(parseBotsArgs(['tasks'])).toEqual({ kind: 'tasks', bot: null });
  });

  it('缺了必需的就报用法', () => {
    for (const args of [['send'], ['wait'], ['task'], ['reply', 'a'], ['show'], ['stop'], ['nope'], ['list', 'x']]) {
      expect(() => parseBotsArgs(args), args.join(' ')).toThrow();
    }
  });
});

describe('找 bot', () => {
  const targets = botTargets({
    channels: [channel('chan_own', '周报'), channel('chan_old', '旧的', { archived: true }), channel('chan_main', '通用助手', { kind: 'main' } as Partial<Channel>)],
    definitions: [definition('subs', '字幕翻译'), definition('main', '通用助手', { isDefault: true, order: 9, channelId: 'chan_main' }), definition('rec', '录屏', { enabled: false, order: 2 })],
  });

  it('默认 bot 在最前，归档的在最后，没启用的也列', () => {
    expect(targets.map(botId)).toEqual(['chan_main', 'subs', 'rec', 'chan_own', 'chan_old']);
    const lines = formatBots(targets);
    expect(lines[0]).toContain('默认');
    expect(lines[2]).toContain('未启用');
    expect(lines[4]).toContain('已归档');
  });

  it('不写时是默认 bot；写 id、定义 id 或名称都行；重名时要求用 id', () => {
    expect(botId(findBot(targets, null))).toBe('chan_main');
    expect(botId(findBot(targets, 'chan_own'))).toBe('chan_own');
    expect(botId(findBot(targets, 'main'))).toBe('chan_main');
    expect(botId(findBot(targets, ' 周报 '))).toBe('chan_own');
    expect(() => findBot(targets, '没有')).toThrow('通用助手');
    const twice = botTargets({ channels: [channel('a', 'News'), channel('b', 'news')], definitions: [] });
    expect(() => findBot(twice, 'NEWS')).toThrow('a、b');
  });
});

describe('等到什么时候', () => {
  const report = (patch: Partial<ThreadReport['waitingFor']>): ThreadReport =>
    ({ id: 'rep_1', waitingFor: { jobIds: [], workItemIds: [], ...patch } }) as unknown as ThreadReport;

  it('做完、待审阅、要你回答、停下的不再等；在做的、排队的、等作业或等别的任务的接着等', () => {
    expect(isSettled(task({ status: 'resolved', active: null } as Partial<WorkItem>), [])).toBe(true);
    for (const state of ['needsReview', 'needsInput', 'blocked', 'waitingOnOthers']) expect(isSettled(task(active(state)), []), state).toBe(true);
    expect(isSettled(task(), [])).toBe(false);
    expect(isSettled(task({ status: 'upNext', active: null, reminded: ['queued'] } as unknown as Partial<WorkItem>), [])).toBe(false);
    expect(isSettled(task({ status: 'upNext', active: null } as Partial<WorkItem>), [])).toBe(true);
    const waiting = { ...active('waitingOnOthers'), lastReportId: 'rep_1' } as Partial<WorkItem>;
    expect(isSettled(task(waiting), [report({ jobIds: ['job_1'] })])).toBe(false);
    expect(isSettled(task(waiting), [report({ workItemIds: ['wi_2'] })])).toBe(false);
    expect(isSettled(task(waiting), [report({})])).toBe(true);
  });

  it('要你回答的与停下的算需要用户，待审阅的已经有成果，不算', () => {
    expect(isStuck(task(active('needsInput')))).toBe(true);
    expect(isStuck(task(active('blocked')))).toBe(true);
    expect(isStuck(task(active('needsReview')))).toBe(false);
  });

  it('这一句话引出的任务：回合里放了卡的，和因此又开始做的原有任务', () => {
    const idle = task({ id: 'wi_old', ...active('needsReview') });
    const busy = task({ id: 'wi_busy' });
    const after = [task({ id: 'wi_old' }), busy, task({ id: 'wi_new', status: 'upNext', active: null } as Partial<WorkItem>), task({ id: 'wi_idle', ...active('needsReview') })];
    expect(tasksOfTurn([idle, busy, after[3]!], after, new Set(['wi_new'])).map((item) => item.id)).toEqual(['wi_old', 'wi_new']);
  });
});

describe('回答', () => {
  it('没有在问时是对任务说的话', () => {
    expect(planReply(null, '改成竖屏')).toEqual({ via: 'message', text: '改成竖屏' });
  });

  it('授权审批只认 yes / no', () => {
    const approval = question({ askedBy: 'system', approvalId: 'ap_1' });
    expect(planReply(approval, ' Yes ')).toEqual({ via: 'approval', approvalId: 'ap_1', allow: true });
    expect(planReply(approval, 'n')).toEqual({ via: 'approval', approvalId: 'ap_1', allow: false });
    expect(() => planReply(approval, '好')).toThrow(M.answerYesNo);
  });

  it('Runtime 问的：第一项继续，第二项停止；自己写的话发给任务', () => {
    const stalled = question({ askedBy: 'system', options: [option('继续'), option('停止')] });
    expect(planReply(stalled, '1')).toEqual({ via: 'runtime', resume: true });
    expect(planReply(stalled, '停止')).toEqual({ via: 'runtime', resume: false });
    expect(planReply(stalled, '换个办法')).toEqual({ via: 'message', text: '换个办法' });
  });

  it('提问卡按卡作答，编号换成选项原话；报告里的问题把原话发给任务', () => {
    const options = [option('Bilingual'), option('只要中文')];
    const card = question({ approvalId: 'ap_2', questionId: 'q_1', options });
    expect(planReply(card, '2')).toEqual({ via: 'card', approvalId: 'ap_2', questionId: 'q_1', answer: '只要中文' });
    expect(planReply(card, 'bilingual')).toEqual({ via: 'card', approvalId: 'ap_2', questionId: 'q_1', answer: 'Bilingual' });
    expect(planReply(card, '都要')).toEqual({ via: 'card', approvalId: 'ap_2', questionId: 'q_1', answer: '都要' });
    expect(planReply(question({ options }), '1')).toEqual({ via: 'message', text: 'Bilingual' });
    // 没有这个编号：当成自己写的话，不猜。
    expect(planReply(question({ options }), '3')).toEqual({ via: 'message', text: '3' });
  });
});

describe('输出', () => {
  const outputs = Array.from({ length: 12 }, (_, i) => ({ kind: 'video', videoId: `vid_${i}`, label: `片段 ${i}` })) as unknown as WorkItem['outputs'];

  it('每份成果各占一行，一份不少，带着别的命令要用的标识', () => {
    const lines = formatTasks([task({ ...active('needsReview'), outputs })]);
    expect(lines).toHaveLength(13);
    expect(lines[0]).toBe('wi_1  待你审阅  翻译视频');
    expect(lines[12]).toBe('    → 片段 11  vid_11');
    expect(outputLine({ kind: 'file', path: '/a/b.srt', label: 'b.srt' } as unknown as WorkItem['outputs'][number])).toBe('    → b.srt  /a/b.srt');
  });

  it('在问的列出带编号的选项；停下的写明原因', () => {
    const asking = task({ ...active('needsInput'), question: question({ options: [option('双语'), option('中文')] }) });
    expect(formatTasks([asking]).slice(1)).toEqual(['    用哪种？', '      1. 双语', '      2. 中文']);
    expect(formatTasks([task(active('blocked', '下载失败'))])[1]).toBe('    下载失败');
  });

  it('一件任务的详情带步骤与最后一次报告', () => {
    const item = task({ lastReportId: 'rep_1', finishedSteps: [{ text: '下载' }], steps: [{ text: '翻译', state: 'active' }] } as unknown as Partial<WorkItem>);
    const text = formatTask(item, [{ id: 'rep_1', text: '译好了\n请看' } as unknown as ThreadReport]).join('\n');
    expect(text).toContain('✓ 下载');
    expect(text).toContain('▸ 翻译');
    expect(text).toContain('  译好了\n  请看');
  });

  it.each(LOCALES)('用法每行不超过 100 列（%s）', (locale) => {
    setLocale(locale);
    for (const line of M.help.split('\n')) expect(displayWidth(line), line).toBeLessThanOrEqual(100);
  });
});
