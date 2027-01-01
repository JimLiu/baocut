import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BotKit } from './testing/bot-kit.ts';

/* 频道的图标与颜色（需求 §11.2 修订）、确认框用的计数、哪些改动算新动静。 */

let kit: BotKit;
beforeEach(async () => {
  kit = await BotKit.open();
});
afterEach(async () => {
  await kit.close();
});

describe('channel look', () => {
  it('a new channel has no icon or color unless given; the patch sets and clears them', async () => {
    const plain = await kit.bot.createChannel({ name: 'Plain' });
    expect({ icon: plain.icon, color: plain.color }).toEqual({ icon: null, color: null });

    const styled = await kit.bot.createChannel({ name: 'Shorts', icon: 'Filmstrip', color: 'orange' });
    expect({ icon: styled.icon, color: styled.color }).toEqual({ icon: 'Filmstrip', color: 'orange' });

    const updated = await kit.bot.updateChannel(styled.id, { icon: 'Video', color: null });
    expect({ icon: updated.icon, color: updated.color }).toEqual({ icon: 'Video', color: null });
    expect(kit.bot.channel(styled.id).icon).toBe('Video');
  });

  it('the default bot takes an icon and a color like any other, and the look survives a restart', async () => {
    const main = await kit.bot.updateChannel(kit.main.id, { name: 'Everything else', icon: 'Video', color: 'red' });
    expect(main).toMatchObject({ name: 'Everything else', icon: 'Video', color: 'red' });
    await kit.restart();
    expect(kit.bot.channel(kit.main.id)).toMatchObject({ name: 'Everything else', icon: 'Video', color: 'red' });
  });
});

describe('channel counts for the confirmations', () => {
  it('counts scheduled tasks and the open ones (not suggestions, not resolved)', async () => {
    const channel = await kit.bot.createChannel({ name: 'Counts' });
    const at = new Date(kit.clock.now() + 24 * 3600_000).toISOString();
    const now = new Date(kit.clock.now()).toISOString();
    await kit.bot.createItem({ channelId: channel.id, title: 'Next', owner: 'user' });
    await kit.bot.createItem({ channelId: channel.id, title: 'Later', owner: 'user', status: 'scheduled', startAt: at });
    await kit.bot.createItem({
      channelId: channel.id,
      title: 'Stuck',
      owner: 'user',
      status: 'active',
      active: { state: 'blocked', reason: 'x', since: now },
    });
    await kit.bot.createItem({ channelId: channel.id, title: 'Idea', owner: 'agent', status: 'suggested' });
    await kit.bot.createItem({
      channelId: channel.id,
      title: 'Done',
      owner: 'user',
      status: 'resolved',
      resolution: { kind: 'done', by: 'user', at: now, evidence: null, confirmedBy: null, mergedInto: null },
    });
    const counts = kit.bot.listChannels().find((row) => row.channel.id === channel.id)!.counts;
    expect(counts).toEqual({ needsYou: 0, working: 0, upNext: 2, suggested: 1, scheduled: 1, open: 3 });
  });
});

describe('channel activity', () => {
  /** 时刻精确到毫秒：等过一毫秒，后面的改动才比 lastSeen 晚。 */
  const later = () => new Promise((resolve) => setTimeout(resolve, 5));

  it('changing how a channel looks neither marks it unread nor moves it up; a task change does', async () => {
    const channel = await kit.bot.createChannel({ name: 'Quiet' });
    const item = await kit.bot.createItem({ channelId: channel.id, title: 'Cut', owner: 'user' });
    await kit.bot.markSeen(channel.id, null);
    const summary = () => kit.bot.listChannels().find((row) => row.channel.id === channel.id)!;
    const seen = summary();
    expect(seen.unread).toBe(false);

    await later();
    await kit.bot.updateChannel(channel.id, { name: 'Quiet cut', pinned: true, muted: true, icon: 'Video', color: 'blue' });
    await kit.bot.archiveChannel(channel.id, true);
    await kit.bot.archiveChannel(channel.id, false);
    expect(summary()).toMatchObject({ unread: false, lastActivityAt: seen.lastActivityAt });

    await later();
    const touched = await kit.bot.updateItem(item.id, { title: 'Rough cut' });
    expect(summary()).toMatchObject({ unread: true, lastActivityAt: touched.updatedAt });
  });
});
