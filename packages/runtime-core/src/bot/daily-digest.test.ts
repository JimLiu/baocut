import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOT_SETTINGS, type WorkItem } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { digestDue, digestText } from './daily-digest.ts';
import { BotKit } from './testing/bot-kit.ts';

/* 每日汇总（BOT-MK-08）：早上写一条，等你的、昨天做完的、今天会自己开始的；不调模型。 */

const settings = { ...DEFAULT_BOT_SETTINGS, timeZone: 'UTC', dailyDigest: true };
const at = (hour: number, minute = 0) => Date.UTC(2026, 10, 3, hour, minute);

describe('when the daily summary may be written', () => {
  it('needs the setting, eight o\'clock and the end of quiet hours', () => {
    expect(DEFAULT_BOT_SETTINGS.dailyDigest).toBe(false);
    expect(digestDue(at(9), { ...settings, dailyDigest: false })).toBe(false);
    expect(digestDue(at(7, 59), settings)).toBe(false);
    expect(digestDue(at(8), settings)).toBe(true);
    expect(digestDue(at(23), settings)).toBe(false);
    const late = { ...settings, quietHours: { start: '23:00', end: '10:30', enabled: true } };
    expect(digestDue(at(10), late)).toBe(false);
    expect(digestDue(at(10, 30), late)).toBe(true);
    const off = { ...settings, quietHours: { start: '22:00', end: '10:00', enabled: false } };
    expect([digestDue(at(6), off), digestDue(at(8), off)]).toEqual([false, true]);
  });
});

describe('what the daily summary says', () => {
  const item = (title: string, over: Partial<WorkItem>) => ({ title, channelId: 'a', owner: 'agent', status: 'upNext', active: null, resolution: null, startAt: null, ...over }) as WorkItem;
  const waiting = (title: string, since: string, over: Partial<WorkItem> = {}) => item(title, { status: 'active', active: { state: 'needsReview', reason: null, since }, ...over });
  const done = (title: string, on: string, kind: 'done' | 'dismissed' = 'done') => item(title, { status: 'resolved', resolution: { kind, at: on } as WorkItem['resolution'] });
  const names: Record<string, string> = { a: 'Subtitles', b: 'Shorts' };
  const text = (items: WorkItem[], runs: { channelId: string; name: string; nextAt: string }[] = [], timeZone = 'UTC') =>
    digestText({ now: at(9), timeZone, items, runs, channelName: (id) => names[id] ?? null });
  const row = (title: string, channel = 'Subtitles') => `- ${RcBot.digestItem({ title, channel }).text}`;

  it('lists what waits, what was finished yesterday and what starts today, oldest first', () => {
    const digest = text(
      [
        waiting('Second', '2026-11-02T10:00:00Z', { channelId: 'b' }),
        waiting('First', '2026-11-01T10:00:00Z'),
        item('Running', { status: 'active', active: { state: 'working', reason: null, since: '2026-11-03T08:00:00Z' } }),
        done('Yesterday', '2026-11-02T23:59:00Z'),
        done('Today', '2026-11-03T00:01:00Z'),
        done('Two days ago', '2026-11-01T12:00:00Z'),
        done('Given up', '2026-11-02T12:00:00Z', 'dismissed'),
        item('Tonight', { status: 'scheduled', startAt: '2026-11-03T20:00:00Z' }),
        item('Tomorrow', { status: 'scheduled', startAt: '2026-11-04T01:00:00Z' }),
        waiting('Archived bot', '2026-11-01T10:00:00Z', { channelId: 'gone' }),
      ],
      [
        { channelId: 'b', name: 'Weekly', nextAt: '2026-11-03T12:30:00Z' },
        { channelId: 'b', name: 'Missed', nextAt: '2026-11-03T08:30:00Z' },
      ],
    )!;
    const [head1, first, second, head2, yesterday, head3, weekly, tonight, ...rest] = digest.split('\n').filter(Boolean);
    expect([head1, head2, head3]).toEqual([RcBot.digestWaiting().text, RcBot.digestDone().text, RcBot.digestUpcoming().text].map((t) => `**${t}**`));
    expect([first, second, yesterday]).toEqual([row('First'), row('Second', 'Shorts'), row('Yesterday')]);
    expect(weekly).toContain('Weekly');
    expect(weekly).toContain('30');
    expect(tonight).toContain('Tonight');
    expect(rest).toEqual([]);
  });

  it('counts days in the user\'s time zone', () => {
    const items = [done('Late last night', '2026-11-02T16:30:00Z')];
    expect(text(items)).toContain('Late last night');
    expect(text(items, [], 'Asia/Shanghai')).toBeNull();
  });

  it('is null when there is nothing to say, and says how many more when a list is long', () => {
    expect(text([item('Queued', {})])).toBeNull();
    const many = Array.from({ length: 13 }, (_, i) => waiting(`Task ${i}`, `2026-11-01T10:${10 + i}:00Z`));
    const lines = text(many)!.split('\n').filter((line) => line.startsWith('- '));
    expect(lines).toHaveLength(11);
    expect(lines.at(-1)).toBe(`- ${RcBot.digestMore({ count: 3 }).text}`);
  });
});

describe('writing it into the default bot', () => {
  let kit: BotKit | null = null;
  afterEach(async () => {
    await kit?.close();
    kit = null;
  });

  it('writes one message a day without starting a turn, and nothing while the setting is off', async () => {
    kit = await BotKit.open();
    const { bot, clock, main } = kit;
    const digests = () => kit!.items(main.conversationId).filter((i) => i.id.startsWith('digest_'));
    const turns = kit.turns(main.conversationId).length;
    // 明天上午九点（UTC）。
    clock.offset = (Math.floor(Date.now() / 86_400_000) + 1) * 86_400_000 + 9 * 3_600_000 - Date.now();
    kit.schedules.runs = [{ channelId: main.id, name: 'Weekly captions', nextAt: new Date(clock.now() + 3_600_000).toISOString() }];
    bot.dailyDigest();
    expect(digests()).toEqual([]);
    await bot.updateSettings({ dailyDigest: true, timeZone: 'UTC' });
    bot.dailyDigest();
    clock.offset += 60_000;
    bot.dailyDigest();
    expect(digests()).toHaveLength(1);
    expect(digests()[0]).toMatchObject({ kind: 'agent-message', taskId: null, fallback: true, standalone: true, text: expect.stringContaining('Weekly captions') });
    // 协调者正在回答时不插进去，答完再写。
    clock.offset += 86_400_000;
    kit.schedules.runs = [{ channelId: main.id, name: 'Weekly captions', nextAt: new Date(clock.now() + 3_600_000).toISOString() }];
    let finish: (() => void) | null = null;
    kit.scripts.set(main.conversationId, () => new Promise<void>((resolve) => (finish = resolve)));
    await kit.send(main.conversationId, 'Hello');
    const done = await kit.until(() => finish);
    bot.dailyDigest();
    expect(digests()).toHaveLength(1);
    done();
    await kit.settle();
    bot.dailyDigest();
    expect(digests()).toHaveLength(2);
    const answered = kit.turns(main.conversationId).length;
    clock.offset += 86_400_000;
    kit.schedules.runs = [];
    bot.dailyDigest();
    expect(digests()).toHaveLength(2);
    expect(answered).toBe(turns + 1);
    expect(kit.turns(main.conversationId)).toHaveLength(answered);
  });
});
