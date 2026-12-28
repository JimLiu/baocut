import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Id, TimelineItem } from '@baocut/protocol';
import { BotKit } from './testing/bot-kit.ts';

/* 把一条普通会话收进 bot（需求 BOT-TK-10）：原会话不动，bot 里多一件任务，任务会话带着那条会话的对话。 */

let kit: BotKit;
beforeEach(async () => {
  kit = await BotKit.open();
});
afterEach(async () => {
  await kit.close();
});

/** 一条说过一轮话的普通会话。 */
async function session(title = 'Launch cut'): Promise<Id> {
  const { id } = await kit.harness.createConversation({ title });
  kit.scripts.set(id, (ctx) => ctx.turn.say('The rough cut runs 58 seconds.'));
  await kit.send(id, 'Cut the launch talk to one minute');
  await kit.settle();
  return id;
}
const forkOf = (id: Id) => kit.items(id).find((i): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice' && !!i.fork)?.fork;

describe('adding a session to a bot (BOT-TK-10)', () => {
  it('makes a task whose thread carries the conversation, and leaves the session alone', async () => {
    const from = await session();
    const before = { conversation: kit.harness.conversationOf(from), items: kit.items(from) };
    const { item, existing } = await kit.bot.importConversation(kit.main.id, from);
    expect(existing).toBe(false);
    expect(item).toMatchObject({ title: 'Launch cut', status: 'active', active: { state: 'needsReview' }, source: { kind: 'import', conversationId: from }, threadStarts: 0 });
    const thread = kit.threadOf(item.id);
    expect(kit.harness.conversationOf(thread)).toMatchObject({ role: 'thread', channelId: kit.main.id, workItemId: item.id });
    expect(forkOf(thread)).toMatchObject({ conversationId: from, title: 'Launch cut', turn: 1, turns: 1 });
    // 收进来不开工，主会话里有它的卡。
    expect(kit.turns(thread)).toEqual([]);
    expect(kit.items(kit.main.conversationId)).toContainEqual(expect.objectContaining({ kind: 'work-item-ref', workItemId: item.id }));
    expect({ conversation: kit.harness.conversationOf(from), items: kit.items(from) }).toEqual(before);
  });

  it('goes on when the user replies: the first turn gets the history and the brief, later turns do not', async () => {
    const { item } = await kit.bot.importConversation(kit.main.id, await session());
    const first = await kit.threadTurn(item.id, 'Add captions', (ctx) => {
      ctx.turn.say('Captions are in.');
      return { text: ctx.turn.text, state: kit.item(item.id).active?.state };
    });
    expect(first.state).toBe('working');
    expect(first.text).toContain('User: Cut the launch talk to one minute');
    expect(first.text).toContain('Assistant: The rough cut runs 58 seconds.');
    expect(first.text).toContain(`<baocut-thread-brief task="${item.id}"`);
    expect(first.text.indexOf('<baocut-fork-history>')).toBeLessThan(first.text.indexOf('Add captions'));
    await kit.settle();
    const second = await kit.threadTurn(item.id, 'Make them bigger', (ctx) => ctx.turn.text);
    expect(second).not.toContain('<baocut-fork-history>');
    expect(second).not.toContain('<baocut-thread-brief');
  });

  it('carries the history when the coordinator is the first to write to the thread', async () => {
    const { item } = await kit.bot.importConversation(kit.main.id, await session());
    await kit.coordinatorTurn('Tell the launch cut task to add captions', (ctx) =>
      ctx.call('thread_relay', { workItemId: item.id, citedMessageIds: [/<baocut-user-message id="([^"]+)"/.exec(ctx.turn.text)![1]], note: 'Add captions.' }),
    );
    await kit.settle();
    const [turn] = kit.turns(kit.threadOf(item.id));
    expect(turn).toContain('Assistant: The rough cut runs 58 seconds.');
    expect(turn).toContain(`<baocut-thread-brief task="${item.id}"`);
  });

  it('returns the open task when the same session is added again, and makes a new one after it is done', async () => {
    const from = await session();
    const [a, b] = await Promise.all([kit.bot.importConversation(kit.main.id, from), kit.bot.importConversation(kit.main.id, from)]);
    expect(b.item.id).toBe(a.item.id);
    const again = await kit.bot.importConversation(kit.main.id, from);
    expect(again).toMatchObject({ existing: true, item: { id: a.item.id } });
    await kit.bot.userTransition(a.item.id, { type: 'resolve' } as never);
    const later = await kit.bot.importConversation(kit.main.id, from);
    expect(later.existing).toBe(false);
    expect(later.item.id).not.toBe(a.item.id);
  });

  it('refuses a running session, an empty one and a bot conversation, and leaves nothing behind', async () => {
    const empty = await kit.harness.createConversation({ title: 'Empty' });
    await expect(kit.bot.importConversation(kit.main.id, empty.id)).rejects.toMatchObject({ code: 'invalid-request' });
    await expect(kit.bot.importConversation(kit.main.id, kit.main.conversationId)).rejects.toThrow();
    let finish: (() => void) | null = null;
    const busy = await kit.harness.createConversation({ title: 'Busy' });
    kit.scripts.set(busy.id, () => new Promise<void>((resolve) => (finish = resolve)));
    await kit.send(busy.id, 'Work');
    await expect(kit.bot.importConversation(kit.main.id, busy.id)).rejects.toMatchObject({ code: 'busy' });
    (await kit.until(() => finish))();
    await kit.settle();
    expect(kit.bot.listItems(kit.main.id)).toEqual([]);
  });

  it('refuses an archived bot', async () => {
    const from = await session();
    const bot = await kit.bot.createChannel({ name: 'Captions' });
    await kit.bot.archiveChannel(bot.id, true);
    await expect(kit.bot.importConversation(bot.id, from)).rejects.toMatchObject({ code: 'invalid-request' });
    expect(kit.bot.listItems(bot.id)).toEqual([]);
  });

  it('still carries the conversation when the task is switched to another agent before the first reply', async () => {
    await kit.close();
    kit = await BotKit.open({ otherDriver: true });
    const { item } = await kit.bot.importConversation(kit.main.id, await session());
    const none = { accessMode: null, model: null, effort: null, budget: null, outputLanguage: null, retryLimit: null };
    await kit.bot.updateItem(item.id, { overrides: { ...none, driverId: 'other' } });
    await kit.send(kit.threadOf(item.id), 'Add captions');
    await kit.settle();
    const [turn] = kit.turns(kit.threadOf(item.id), kit.otherDriver!);
    expect(turn).toContain('Assistant: The rough cut runs 58 seconds.');
    expect(turn!.split('The rough cut runs 58 seconds.')).toHaveLength(2);
  });
});
