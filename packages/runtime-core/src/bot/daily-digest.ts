import { getLocale, inQuietHours, minutesInZone, needsUser, type BotSettings, type Id, type WorkItem } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { localDay } from './context-blocks.ts';

/** 最早几点写：没开免打扰、或免打扰结束得更早时也不在这之前写。 */
const MORNING_MINUTE = 8 * 60;
/** 每一段最多列几条，其余写成「还有 n 条」。 */
const LINES = 10;
const DAY = 24 * 60 * 60_000;

/** 会自己开始的事：周期任务的下一次。 */
export interface UpcomingRun {
  channelId: Id;
  name: string;
  nextAt: string;
}

/** 现在能不能写今天的汇总（需求 BOT-MK-08）：早上八点以后、不在免打扰时段里。应用没开着时，下次打开就写。 */
export function digestDue(now: number, settings: Pick<BotSettings, 'quietHours' | 'timeZone' | 'dailyDigest'>): boolean {
  return settings.dailyDigest && minutesInZone(now, settings.timeZone) >= MORNING_MINUTE && !inQuietHours(now, settings);
}

/** 汇总的正文：等你的事、昨天做完的、今天会自己开始的。三段都空时 null，那天就不写。 */
export function digestText(input: {
  now: number;
  timeZone: string;
  items: Iterable<WorkItem>;
  runs: readonly UpcomingRun[];
  /** bot 的名字；归档的不列，返回 null。 */
  channelName(channelId: Id): string | null;
}): string | null {
  const { now, timeZone, channelName } = input;
  const today = localDay(new Date(now), timeZone);
  const yesterday = localDay(new Date(now - DAY), timeZone);
  const clock = new Intl.DateTimeFormat(getLocale(), { timeZone, hour: 'numeric', minute: '2-digit' });
  const waiting: { line: string; since: string }[] = [];
  const done: { line: string; at: string }[] = [];
  const upcoming: { line: string; at: string }[] = [];
  const start = (title: string, channel: string, at: string) => {
    if (Date.parse(at) > now && localDay(new Date(at), timeZone) === today) {
      upcoming.push({ line: `- ${clock.format(new Date(at))} ${RcBot.digestItem({ title, channel }).text}`, at });
    }
  };
  for (const item of input.items) {
    const channel = channelName(item.channelId);
    if (!channel) continue;
    const line = `- ${RcBot.digestItem({ title: item.title, channel }).text}`;
    if (needsUser(item)) waiting.push({ line, since: item.active!.since });
    else if (item.status === 'scheduled' && item.startAt) start(item.title, channel, item.startAt);
    else if (item.status === 'resolved' && item.resolution?.kind === 'done' && localDay(new Date(item.resolution.at), timeZone) === yesterday) {
      done.push({ line, at: item.resolution.at });
    }
  }
  for (const run of input.runs) {
    const channel = channelName(run.channelId);
    if (channel) start(run.name, channel, run.nextAt);
  }
  waiting.sort((a, b) => a.since.localeCompare(b.since));
  done.sort((a, b) => a.at.localeCompare(b.at));
  upcoming.sort((a, b) => a.at.localeCompare(b.at));
  const sections = [
    section(RcBot.digestWaiting().text, waiting),
    section(RcBot.digestDone().text, done),
    section(RcBot.digestUpcoming().text, upcoming),
  ].filter((text) => text !== null);
  return sections.length ? sections.join('\n\n') : null;
}

function section(title: string, rows: readonly { line: string }[]): string | null {
  if (!rows.length) return null;
  const more = rows.length - LINES;
  return [`**${title}**`, '', ...rows.slice(0, LINES).map((row) => row.line), ...(more > 0 ? [`- ${RcBot.digestMore({ count: more }).text}`] : [])].join('\n');
}
