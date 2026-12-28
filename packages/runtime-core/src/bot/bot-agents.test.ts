import { afterEach, describe, expect, it } from 'vitest';
import { RpcError, type BotAgentChoice, type DriverModel, type Id, type WorkItem, type WorkItemOverrides } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import type { TrustedPrincipal } from '../gateway.ts';
import { botMethods } from './bot-methods.ts';
import { BotKit, userMessageIn, type BotKitOptions } from './testing/bot-kit.ts';

/** 协调者与任务各用哪个智能体（docs/design/bots/bots-design.md §4，验收 BOTS-01…05、17、31、32）。 */

const EFFORTS = [
  { id: 'low', label: 'Low', description: null },
  { id: 'high', label: 'High', description: null },
];
const model = (id: string, patch: Partial<DriverModel> = {}): DriverModel => ({
  id,
  label: id.toUpperCase(),
  description: null,
  tier: null,
  isDefault: false,
  efforts: EFFORTS as DriverModel['efforts'],
  defaultEffort: null,
  ...patch,
});
const MODELS = [model('c-main', { isDefault: true }), model('c-fast'), model('c-plain', { efforts: [] })];
const OTHER_MODELS = [model('o-main', { isDefault: true }), model('o-fast')];

const custom = (driverId: string, m: string | null, effort: string | null = null): BotAgentChoice => ({ kind: 'custom', driverId, model: m, effort });
const only = (patch: Partial<WorkItemOverrides>): WorkItemOverrides => ({ accessMode: null, driverId: null, model: null, effort: null, budget: null, outputLanguage: null, ...patch });

let kit: BotKit;
const open = async (options: Parameters<typeof BotKit.open>[0] = {}) => (kit = await BotKit.open({ otherDriver: true, models: MODELS, otherModels: OTHER_MODELS, ...options }));
afterEach(async () => {
  await kit?.close();
});

const main = () => kit.main.conversationId;
const partsOf = (id: Id) => {
  const c = kit.harness.conversationOf(id)!;
  return { driverId: c.driverId, model: c.model ?? null, effort: c.effort ?? null };
};
const threadParts = (item: WorkItem) => partsOf(kit.threadOf(item.id));

/** 一个开了工、第一回合已经交付的任务。 */
async function startedTask(title = 'Cut the intro'): Promise<WorkItem> {
  const item = await kit.bot.createItem({ channelId: kit.main.id, title, owner: 'agent' });
  await kit.bot.startItem(item.id, { attended: true, brief: `Brief for ${title}` });
  await kit.settle();
  return kit.item(item.id);
}

/** 挡住脚本的一扇门。 */
function gate(): { open: () => void; wait: Promise<void> } {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { open: release, wait };
}

const reopenDriver = async (driver: 'driver' | 'otherDriver', state: 'ready' | 'signed-out' | 'not-installed') => {
  kit[driver]!.state = state;
  await kit.harness.agents({ fresh: true, driverId: kit[driver]!.id });
};

describe('two agent settings', () => {
  it('BOTS-01 the coordinator and the tasks each run on their own agent, model and effort', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('codex', 'c-fast', 'low'), threads: custom('other', 'o-main', 'high') } });
    expect(partsOf(main())).toEqual({ driverId: 'codex', model: 'c-fast', effort: 'low' });
    const item = await startedTask();
    expect(threadParts(item)).toEqual({ driverId: 'other', model: 'o-main', effort: 'high' });
    expect(kit.turns(kit.threadOf(item.id), kit.otherDriver!)).toHaveLength(1);
    expect(kit.turns(kit.threadOf(item.id))).toHaveLength(0);
    // 频道上的旧三项跟着协调者。
    expect(kit.bot.channel(kit.main.id)).toMatchObject({ driverId: 'codex', model: 'c-fast', effort: 'low' });
  });

  it('only one of the two can be changed, and the other keeps following the default', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('other', 'o-fast') } });
    expect(kit.bot.channel(kit.main.id).agents).toEqual({ coordinator: { kind: 'default' }, threads: custom('other', 'o-fast') });
    expect(partsOf(main()).driverId).toBe('codex');
  });

  it('switching the coordinator before the first message leaves the conversation empty', async () => {
    await open();
    const notices = () => kit.harness.getConversation(main()).items.filter((i) => i.kind === 'notice');
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('other', 'o-main') } });
    expect(partsOf(main())).toMatchObject({ driverId: 'other', model: 'o-main' });
    expect(kit.harness.getConversation(main()).items).toEqual([]);
    await kit.send(main(), 'Hello');
    await kit.settle();
    expect(kit.turns(main(), kit.otherDriver!).at(-1)).not.toContain('<baocut-channel-handoff>');
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('codex', 'c-main') } });
    expect(notices()).toHaveLength(1);
  });

  it('BOTS-02 changing the default model reaches the next message and the next task, not the running one', async () => {
    await open({ settings: { 'agent.defaultDriver': 'codex', 'agent.defaultModel': 'c-main' } });
    const first = await startedTask('First');
    expect(threadParts(first).model).toBe('c-main');
    kit.settings['agent.defaultModel'] = 'c-fast';
    // 改了默认并不当场去动协调者：下一句才换。
    expect(partsOf(main()).model).toBe('c-main');
    await kit.send(main(), 'Hello again');
    await kit.settle();
    expect(partsOf(main()).model).toBe('c-fast');
    const second = await startedTask('Second');
    expect(threadParts(second).model).toBe('c-fast');
    await kit.send(kit.threadOf(first.id), 'How is it going?');
    await kit.settle();
    expect(threadParts(first).model).toBe('c-main');
    expect(kit.bot.channel(kit.main.id).agents).toEqual({ coordinator: { kind: 'default' }, threads: { kind: 'default' } });
  });

  it('BOTS-03 without a chosen default agent, the coordinator stays put when another one becomes ready', async () => {
    kit = await BotKit.open({ models: MODELS, otherDriver: true, otherModels: OTHER_MODELS });
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('other', 'o-main') } });
    await kit.send(main(), 'One');
    await kit.settle();
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: { kind: 'default' } } });
    await kit.send(main(), 'Two');
    await kit.settle();
    // codex 一直就绪、也排在前面，但协调者现在用的 other 也还能用：不来回换。
    expect(partsOf(main()).driverId).toBe('other');
    expect(kit.turns(main())).toHaveLength(0);
  });

  it('a busy coordinator finishes its answer on the old agent and answers the next message on the new one', async () => {
    await open();
    const door = gate();
    kit.coordinator = async (ctx) => {
      if (ctx.turn.text.includes('Think')) await door.wait;
    };
    await kit.send(main(), 'Think about this for a while');
    await kit.until(() => kit.harness.runInfo(main()));
    const next = await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('other', 'o-fast') } });
    expect(next.agents.coordinator).toEqual(custom('other', 'o-fast'));
    expect(partsOf(main()).driverId).toBe('codex');
    door.open();
    await kit.settle();
    expect(kit.turns(main())).toHaveLength(1);
    await kit.send(main(), 'And now?');
    await kit.settle();
    expect(partsOf(main())).toMatchObject({ driverId: 'other', model: 'o-fast' });
    expect(kit.turns(main(), kit.otherDriver!).at(-1)).toContain('<baocut-channel-handoff>');
  });

  it('refuses a custom choice that names a model, an effort or an agent that does not exist', async () => {
    await open();
    const before = kit.bot.channel(kit.main.id).agents;
    await expect(kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'nope') } })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'c-plain', 'high') } })).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('ghost', null) } })).rejects.toBeInstanceOf(RpcError);
    expect(kit.bot.channel(kit.main.id).agents).toEqual(before);
  });

  it('accepts a signed-out agent and says so when a task tries to use it', async () => {
    await open();
    await reopenDriver('otherDriver', 'signed-out');
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('other', 'o-main') } });
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.settle();
    const stopped = kit.item(item.id);
    expect(stopped.threadId).toBeNull();
    expect(stopped.active).toMatchObject({ state: 'blocked', code: 'BOT_AGENT_UNAVAILABLE', reason: RcBot.agentTaskStopped({ reason: RcBot.agentSignedOut({ agent: 'Other' }).text }).text });
  });
});

describe('one task on its own agent (§4.4)', () => {
  it('BOTS-04 an override with only an agent does not carry the old model and effort over', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'c-fast', 'high') } });
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other' }) });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.settle();
    const parts = threadParts(kit.item(item.id));
    expect(parts.driverId).toBe('other');
    expect(['c-fast', 'c-main']).not.toContain(parts.model);
    expect(parts.effort).toBeNull();
  });

  it('BOTS-04 an override with only an effort keeps the agent and model the task started with', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'c-fast', 'low') } });
    const item = await startedTask();
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('other', 'o-main') } });
    await kit.bot.updateItem(item.id, { overrides: only({ effort: 'high' }) });
    expect(threadParts(item)).toEqual({ driverId: 'codex', model: 'c-fast', effort: 'high' });
    // 同一个 Agent 里换强度：原生会话接着用，不接力。
    await kit.send(kit.threadOf(item.id), 'Go on');
    await kit.settle();
    expect(kit.turns(kit.threadOf(item.id)).at(-1)).not.toContain('<baocut-thread-handoff');
  });

  it('BOT-NF-09 traces the automatic runs and context restarts of one bot, newest first', async () => {
    await open();
    kit.thread = async (ctx) => {
      await ctx.call('thread_report', { stop: 'needs-review', headline: 'Cut.' });
    };
    const other = await kit.bot.createChannel({ name: 'Shorts' });
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.settle();
    await kit.bot.runMake(kit.main.id, 'manual');
    const notice = RcBot.stalledBudget();
    await kit.harness.handoff(kit.threadOf(item.id), notice);
    const trace = await kit.bot.trace(kit.main.id);
    expect(trace.conversationId).toBe(kit.main.conversationId);
    expect(trace.makeRuns[0]).toMatchObject({ trigger: 'manual', shown: 0 });
    expect(trace.handoffs).toEqual([
      expect.objectContaining({ conversationId: kit.threadOf(item.id), workItemId: item.id, generation: 1, text: notice.text }),
    ]);
    expect(await kit.bot.trace(other.id)).toMatchObject({ handoffs: [], makeRuns: [] });
    await expect(kit.bot.trace('chan_missing')).rejects.toMatchObject({ code: 'not-found' });
  });

  it('BOTS-31 switches one task to another agent mid-run without interrupting it, and hands the work over', async () => {
    await open();
    const door = gate();
    kit.thread = async (ctx) => {
      if (kit.harness.conversationOf(ctx.conversationId)!.driverId === 'codex') {
        ctx.turn.say('Cutting the first minute.');
        await door.wait;
        await ctx.call('thread_report', { stop: 'needs-review', headline: 'The first minute is cut.' });
      }
    };
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    const untouched = await kit.bot.createItem({ channelId: kit.main.id, title: 'Another task', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true, brief: 'Keep the first joke.' });
    await kit.until(() => kit.item(item.id).threadId && kit.harness.runInfo(kit.item(item.id).threadId!));
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other', model: 'o-fast', effort: 'high' }) });
    // 正在跑的这一回合不打断，还在原来的 Agent 上。
    expect(threadParts(kit.item(item.id)).driverId).toBe('codex');
    door.open();
    await kit.settle();
    expect(kit.item(item.id).active?.state).toBe('needsReview');
    expect(threadParts(kit.item(item.id))).toEqual({ driverId: 'other', model: 'o-fast', effort: 'high' });
    await kit.send(kit.threadOf(item.id), 'Now the ending');
    await kit.settle();
    const turns = kit.turns(kit.threadOf(item.id), kit.otherDriver!);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toContain('<baocut-thread-handoff');
    expect(turns[0]).toContain('Keep the first joke.');
    expect(turns[0]).toContain('you: Cutting the first minute.');
    expect(turns[0]).toContain('Now the ending');
    // 只有这一件变了。
    expect(kit.bot.channel(kit.main.id).agents.threads).toEqual({ kind: 'default' });
    expect(kit.item(untouched.id).overrides).toBeNull();
    await kit.send(kit.threadOf(item.id), 'Thanks');
    await kit.settle();
    expect(kit.turns(kit.threadOf(item.id), kit.otherDriver!).at(-1)).not.toContain('<baocut-thread-handoff');
  });

  it('BOTS-31 a relay that arrives during the switch is delivered once, on the new agent', async () => {
    // 能插话的 Agent 直接插进当前回合；不能的留到换好以后交。
    await open({ steer: false });
    const door = gate();
    kit.thread = async (ctx) => {
      if (ctx.turn.text.includes('<baocut-thread-brief') && !ctx.turn.text.includes('<baocut-thread-handoff')) await door.wait;
    };
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.until(() => kit.item(item.id).threadId && kit.harness.runInfo(kit.threadOf(item.id)));
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other' }) });
    let relayed: unknown = null;
    kit.coordinator = async (ctx) => {
      if (!ctx.turn.text.includes('Also trim the ending') || relayed) return;
      relayed = await ctx.call('thread_relay', { workItemId: item.id, note: 'Trim the ending too', citedMessageIds: [userMessageIn(ctx)] });
    };
    await kit.send(main(), 'Also trim the ending');
    await kit.until(() => relayed);
    expect(relayed).toEqual({ delivered: 'held' });
    door.open();
    await kit.settle();
    const onOther = kit.turns(kit.threadOf(item.id), kit.otherDriver!).filter((t) => t.includes('Also trim the ending'));
    expect(onOther).toHaveLength(1);
    expect(kit.turns(kit.threadOf(item.id)).some((t) => t.includes('Also trim the ending'))).toBe(false);
  });

  it('BOTS-31 "follow this bot" takes the task settings the bot has now, not the ones it started with', async () => {
    await open();
    const item = await startedTask();
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other', model: 'o-fast' }) });
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'c-fast', 'high') } });
    await kit.bot.updateItem(item.id, { overrides: null });
    expect(threadParts(item)).toEqual({ driverId: 'codex', model: 'c-fast', effort: 'high' });
    expect(kit.item(item.id).refollowAgent).toBeUndefined();
  });

  it('refuses an override whose model the agent does not have and leaves the task alone', async () => {
    await open();
    const item = await startedTask();
    await expect(kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other', model: 'c-fast' }) })).rejects.toMatchObject({ code: 'invalid-request' });
    expect(kit.item(item.id).overrides).toBeNull();
    expect(threadParts(item).driverId).toBe('codex');
  });

  it('a switched task still gets its handoff after a restart', async () => {
    const options: BotKitOptions = { otherDriver: true, models: MODELS, otherModels: OTHER_MODELS };
    await open();
    const item = await startedTask();
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other' }) });
    await kit.restart(options);
    await kit.send(kit.threadOf(item.id), 'Go on');
    await kit.settle();
    expect(kit.turns(kit.threadOf(item.id), kit.otherDriver!).at(-1)).toContain('<baocut-thread-handoff');
  });
});

describe('an agent that cannot be used (§4.5)', () => {
  const stopped = (reason: string) => ({ state: 'blocked', code: 'BOT_AGENT_UNAVAILABLE', reason: RcBot.agentTaskStopped({ reason }).text });

  it('BOTS-05 a custom model that is gone stops the task instead of being replaced', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { threads: custom('codex', 'c-fast') } });
    kit.driver.models = [model('c-main', { isDefault: true })];
    await kit.harness.agents({ fresh: true, driverId: 'codex' });
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.settle();
    expect(kit.item(item.id).active).toMatchObject(stopped(RcBot.agentModelGone({ agent: 'Scripted', model: 'c-fast' }).text));
  });

  it('BOTS-05 a default model that is gone falls back to the recommended one, like a new chat', async () => {
    await open({ settings: { 'agent.defaultDriver': 'codex', 'agent.defaultModel': 'c-fast' } });
    kit.driver.models = [model('c-main', { isDefault: true })];
    await kit.harness.agents({ fresh: true, driverId: 'codex' });
    const chat = await kit.harness.createConversation({ title: 'Plain chat' });
    const item = await startedTask();
    expect(item.active?.code).toBeUndefined();
    expect(threadParts(item)).toEqual(partsOf(chat.id));
    expect(threadParts(item).model).not.toBe('c-fast');
  });

  it('BOTS-05 with no chosen default agent, a ready one is used', async () => {
    await open();
    await reopenDriver('driver', 'signed-out');
    const item = await startedTask();
    expect(threadParts(item).driverId).toBe('other');
  });

  it('BOTS-05 a chosen default agent that is signed out is not replaced by another one', async () => {
    await open({ settings: { 'agent.defaultDriver': 'codex' } });
    await reopenDriver('driver', 'signed-out');
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true, brief: 'Keep the first joke.' });
    await kit.settle();
    expect(kit.item(item.id).active).toMatchObject(stopped(RcBot.agentSignedOut({ agent: 'Scripted' }).text));
    expect(kit.item(item.id).threadId).toBeNull();
    // 登录好以后重试：简报还在。
    kit.driver.state = 'ready';
    await kit.bot.userTransition(item.id, { type: 'unblocked', cause: 'user' });
    await kit.settle();
    expect(kit.item(item.id).active?.code).toBeUndefined();
    expect(kit.turns(kit.threadOf(item.id))[0]).toContain('Keep the first joke.');
  });

  it('BOTS-05 with no ready agent at all, the task says there is none', async () => {
    await open();
    await reopenDriver('driver', 'signed-out');
    await reopenDriver('otherDriver', 'not-installed');
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true });
    await kit.settle();
    expect(kit.item(item.id).active).toMatchObject(stopped(RcBot.agentNoneReady().text));
  });

  it('a message to a coordinator that cannot run is refused with the reason and leaves nothing in the conversation', async () => {
    await open({ settings: { 'agent.defaultDriver': 'codex' } });
    await reopenDriver('driver', 'signed-out');
    const before = kit.items(main()).length;
    await expect(kit.send(main(), 'Hello?')).rejects.toMatchObject({
      code: 'driver-unavailable',
      message: RcBot.agentSignedOut({ agent: 'Scripted' }).text,
      details: { code: 'BOT_AGENT_UNAVAILABLE', issue: { kind: 'agent', driverId: 'codex', state: 'signed-out' } },
    });
    expect(kit.items(main())).toHaveLength(before);
    // 修好以后同一句照常能发，不用先去别处刷新。
    kit.driver.state = 'ready';
    await kit.send(main(), 'Hello?');
    await kit.settle();
    expect(kit.turns(main())).toHaveLength(1);
  });

  it('BOTS-32 a stopped task switched to a working agent waits for "continue", then carries on', async () => {
    await open({ settings: { 'agent.defaultDriver': 'codex' } });
    await reopenDriver('driver', 'signed-out');
    const item = await kit.bot.createItem({ channelId: kit.main.id, title: 'Cut the intro', owner: 'agent' });
    await kit.bot.startItem(item.id, { attended: true, brief: 'Keep the first joke.' });
    await kit.settle();
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other', model: 'o-fast', effort: 'high' }) });
    await kit.settle();
    expect(kit.item(item.id)).toMatchObject({
      active: { state: 'blocked', code: 'BOT_AGENT_SWITCHED', reason: RcBot.agentSwitched({ choice: 'Other · O-FAST · High' }).text },
      threadId: null,
    });
    // 换回用不了的：恢复原来的说明。
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'codex' }) });
    expect(kit.item(item.id).active).toMatchObject(stopped(RcBot.agentSignedOut({ agent: 'Scripted' }).text));
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other', model: 'o-fast' }) });
    await kit.bot.userTransition(item.id, { type: 'unblocked', cause: 'user' });
    await kit.settle();
    expect(kit.item(item.id).active?.code).toBeUndefined();
    expect(kit.turns(kit.threadOf(item.id), kit.otherDriver!)[0]).toContain('Keep the first joke.');
  });

  it('BOTS-32 a started task whose agent went away is switched, continues with a handoff, and does not run before "continue"', async () => {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('other', 'o-main'), threads: custom('codex', 'c-main') } });
    kit.thread = (ctx) => ctx.turn.say('First cut is in place.');
    const item = await startedTask();
    await reopenDriver('driver', 'signed-out');
    await kit.coordinatorTurn('Also trim the ending', (ctx) =>
      ctx.call('thread_relay', { workItemId: item.id, note: 'Trim the ending too', citedMessageIds: [userMessageIn(ctx)] }),
    );
    expect(kit.item(item.id).active).toMatchObject({ state: 'blocked', code: 'BOT_AGENT_UNAVAILABLE' });
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other' }) });
    await kit.settle();
    expect(kit.turns(kit.threadOf(item.id), kit.otherDriver!)).toHaveLength(0);
    expect(kit.item(item.id).active?.code).toBe('BOT_AGENT_SWITCHED');
    await kit.bot.userTransition(item.id, { type: 'unblocked', cause: 'user' });
    await kit.settle();
    const turns = kit.turns(kit.threadOf(item.id), kit.otherDriver!);
    expect(turns).toHaveLength(1);
    expect(turns[0]).toContain('<baocut-thread-handoff');
    expect(turns[0]).toContain('you: First cut is in place.');
    expect(turns[0]).toContain('Also trim the ending');
  });
});

describe('what was waiting when the agent went away', () => {
  async function stoppedByRelay(): Promise<WorkItem> {
    await open();
    await kit.bot.updateChannel(kit.main.id, { agents: { coordinator: custom('other', 'o-main'), threads: custom('codex', 'c-main') } });
    const item = await startedTask();
    await reopenDriver('driver', 'signed-out');
    const relay = (text: string) => kit.coordinatorTurn(text, (ctx) => ctx.call('thread_relay', { workItemId: item.id, note: '', citedMessageIds: [userMessageIn(ctx)] }));
    await relay('Trim the ending');
    await relay('And make it louder');
    expect(kit.item(item.id).active?.code).toBe('BOT_AGENT_UNAVAILABLE');
    return item;
  }

  it('two relays held for one task are both delivered on "continue"', async () => {
    const item = await stoppedByRelay();
    kit.driver.state = 'ready';
    await kit.bot.userTransition(item.id, { type: 'unblocked', cause: 'user' });
    await kit.settle();
    const last = kit.turns(kit.threadOf(item.id)).at(-1)!;
    expect(last).toContain('Trim the ending');
    expect(last).toContain('And make it louder');
  });

  it('writing in the task instead of pressing "continue" delivers them too', async () => {
    const item = await stoppedByRelay();
    await kit.bot.updateItem(item.id, { overrides: only({ driverId: 'other' }) });
    await kit.send(kit.threadOf(item.id), 'Go on please');
    await kit.settle();
    const all = kit.otherDriver!.sessions.filter((x) => x.conversationId === kit.threadOf(item.id)).flatMap((x) => [...x.turns, ...x.steered]).join('\n');
    expect(all).toContain('Go on please');
    expect(all).toContain('Trim the ending');
    expect(all).toContain('And make it louder');
    expect(kit.item(item.id).active?.code).toBeUndefined();
  });
});

describe('over the RPC methods', () => {
  const desktop: TrustedPrincipal = { kind: 'desktop', connectionId: 'ui', name: 'desktop' };

  it('channels.create, channels.update and workItems.update carry the agent choices', async () => {
    await open();
    const methods = botMethods(() => kit.bot);
    const agents = { coordinator: custom('codex', 'c-fast'), threads: custom('other', 'o-main', 'low') };
    const { channel } = (await methods['channels.create']!({ name: 'Shorts', purpose: '', agents, commandId: 'cmd_create' } as never, desktop as never)) as { channel: { id: Id; agents: unknown; conversationId: Id } };
    expect(channel.agents).toEqual(agents);
    expect(partsOf(channel.conversationId)).toMatchObject({ driverId: 'codex', model: 'c-fast' });
    const updated = (await methods['channels.update']!({ id: channel.id, patch: { agents: { threads: { kind: 'default' } } } } as never, desktop as never)) as { channel: { agents: unknown } };
    expect(updated.channel.agents).toEqual({ coordinator: agents.coordinator, threads: { kind: 'default' } });
    // 旧界面只发一项：和协调者现在的值拼成完整的一份，两份都设。
    const legacy = (await methods['channels.update']!({ id: channel.id, patch: { effort: 'high' } } as never, desktop as never)) as { channel: { agents: unknown } };
    expect(legacy.channel.agents).toEqual({ coordinator: custom('codex', 'c-fast', 'high'), threads: custom('codex', 'c-fast', 'high') });
  });

  it('the conversation of a bot or a task does not take a model directly', async () => {
    await open();
    await expect(kit.harness.updateConversation({ conversationId: main(), model: 'c-fast' })).rejects.toBeInstanceOf(RpcError);
  });
});
