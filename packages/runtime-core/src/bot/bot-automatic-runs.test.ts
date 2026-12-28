import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id, TimelineItem } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { stateName } from './work-item-machine.ts';
import { BotKit, userMessageIn, type TurnContext } from './testing/bot-kit.ts';

/* 没有人开口也会跑的事：巡检（BOT-EX-08）、运行记录（SF-11）、步骤同步（TK-07）、放宽的权限随任务收回（SF-10）。 */

let kit: BotKit;
beforeEach(async () => {
  kit = await BotKit.open();
});
afterEach(async () => {
  await kit.close();
});

const state = (id: Id) => stateName(kit.item(id));
const relays = () =>
  kit
    .items(kit.main.conversationId)
    .filter((i): i is Extract<TimelineItem, { kind: 'relay' }> => i.kind === 'relay')
    .filter((i) => i.direction === 'refresh' || i.direction === 'schedule' || i.direction === 'make')
    .map((i) => [i.direction, i.text]);
const blockOnce = () => {
  const seen = new Set<Id>();
  return async (ctx: TurnContext) => {
    if (seen.has(ctx.conversationId)) return;
    seen.add(ctx.conversationId);
    await ctx.call('thread_report', { stop: 'blocked', headline: 'The footage has no sound.' });
  };
};
const patrolTurns = (id: Id) => kit.turns(kit.threadOf(id)).filter((t) => t.includes('<baocut-refresh'));

describe('patrol of stopped tasks (BOT-EX-08)', () => {
  it('looks again only when a source changed, once per change, and leaves a line in the conversation', async () => {
    kit.thread = blockOnce();
    const item = await kit.startTask('Clean up the interview');
    expect(state(item.id)).toBe('blocked');

    await kit.bot.hourly();
    await kit.settle();
    expect(patrolTurns(item.id)).toHaveLength(0);
    expect(kit.workspace.changeAsks.map((a) => a.item)).toEqual([item.id]);
    expect(relays()).toEqual([]);

    kit.workspace.changedItems.add(item.id);
    await kit.bot.hourly();
    await kit.settle();
    expect(patrolTurns(item.id)).toHaveLength(1);
    expect(patrolTurns(item.id)[0]).toContain('has changed since the task stopped');
    expect(relays()).toEqual([
      ['refresh', RcBot.runPatrol().text],
      ['refresh', RcBot.runNothingNew().text],
    ]);
    expect(kit.item(item.id).patrolledAt).toBeTruthy();

    // 看过之后从看的那一刻起算，不从停下那一刻。
    kit.workspace.changedItems.clear();
    await kit.bot.hourly();
    expect(kit.workspace.changeAsks.at(-1)).toEqual({ item: item.id, since: kit.item(item.id).patrolledAt });
  });

  it('leaves alone what the user stopped, and does nothing while automatic runs are paused', async () => {
    kit.thread = blockOnce();
    const item = await kit.startTask('Clean up the interview');
    kit.workspace.changedItems.add(item.id);
    await kit.bot.pauseAutomation(true);
    await kit.bot.hourly();
    await kit.settle();
    expect(patrolTurns(item.id)).toHaveLength(0);
    await kit.bot.pauseAutomation(false);

    await kit.bot.stopItem(item.id);
    expect(kit.item(item.id).active?.reason).toBe(RcBot.stoppedByYou().text);
    kit.workspace.changeAsks = [];
    await kit.bot.hourly();
    expect(kit.workspace.changeAsks).toEqual([]);
    expect(patrolTurns(item.id)).toHaveLength(0);
  });
});

describe('a line for each automatic run (BOT-SF-11)', () => {
  it('writes one when the schedule makes a task', async () => {
    const made = await kit.bot.createScheduledItem(
      kit.main.id,
      { title: 'Weekly captions', description: '', owner: 'agent', resources: [], prompt: 'Caption the newest episode.' } as never,
      'sch_1',
      'run_1',
    );
    await kit.settle();
    expect(relays()).toEqual([['schedule', RcBot.runScheduled({ title: 'Weekly captions' }).text]]);
    expect(kit.items(kit.main.conversationId).find((i) => i.kind === 'relay')).toMatchObject({ workItemId: made.workItemId });
  });
});

describe('steps follow the todo list of the thread (BOT-TK-07)', () => {
  it('copies the list while the turn runs', async () => {
    kit.thread = async (ctx) => {
      ctx.turn.todo([
        { text: 'Transcribe', status: 'completed' },
        { text: 'Translate', status: 'inProgress' },
      ]);
      await ctx.call('thread_report', { stop: 'needs-review', headline: 'Half of it is ready.' });
    };
    const item = await kit.startTask('Caption episode 4');
    expect(kit.item(item.id)).toMatchObject({ steps: [{ text: 'Translate', state: 'active' }], finishedSteps: [{ text: 'Transcribe', result: '' }] });
  });
});

describe('a wider access mode ends with the task (BOT-SF-10)', () => {
  it('goes back to the mode of the bot once the task is resolved', async () => {
    await kit.bot.updateChannel(kit.main.id, { defaultAccessMode: 'ask' });
    const item = await kit.startTask('Export episode 5');
    const thread = kit.threadOf(item.id);
    await kit.bot.updateItem(item.id, { overrides: { accessMode: 'fullAccess', driverId: null, model: null, effort: null, budget: null, outputLanguage: null } });
    expect(kit.harness.conversationOf(thread)?.accessMode).toBe('fullAccess');
    await kit.bot.userTransition(item.id, { type: 'resolve', evidence: null });
    await kit.settle();
    expect(kit.item(item.id).overrides?.accessMode).toBeNull();
    expect(kit.harness.conversationOf(thread)?.accessMode).toBe('ask');
  });
});

describe('two tasks on the same material (BOT-EX-15)', () => {
  it('names the unfinished task that uses the same video when another is made', async () => {
    const video = { kind: 'video', projectId: 'p1', videoId: 'v1' };
    const first = await kit.startTask('Cut the intro', { resources: [video] });
    const made = await kit.coordinatorTurn('Also add captions to it', (ctx) =>
      ctx.call('work_items_create', { title: 'Add captions', sourceMessageId: userMessageIn(ctx), resources: [video, { kind: 'video', projectId: 'p1', videoId: 'v2' }] }),
    );
    expect(made).toMatchObject({ sameMaterial: [{ id: first.id }] });
    const other = await kit.coordinatorTurn('Make a cover for v3', (ctx) =>
      ctx.call('work_items_create', { title: 'Make a cover', sourceMessageId: userMessageIn(ctx), resources: [{ kind: 'video', projectId: 'p1', videoId: 'v3' }] }),
    );
    expect(other).not.toHaveProperty('sameMaterial');
  });
});

describe('starters of a new bot (BOT-SG-04)', () => {
  it('go from the draft to the bot', async () => {
    const { proposalId } = (await kit.coordinatorTurn('Make me a bot for podcast notes', (ctx) =>
      ctx.call('channel_propose', { name: 'Podcast notes', purpose: 'Write notes for each episode.', starters: ['Write notes for my latest episode'] }),
    )) as { proposalId: Id };
    const { resultId } = await kit.bot.respondProposal(kit.main.conversationId, proposalId, true);
    expect(kit.bot.channel(resultId!).starters).toEqual(['Write notes for my latest episode']);
  });
});
