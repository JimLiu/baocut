import type { BotSettings } from './bot.ts';

/** 按用户时区的钟点与免打扰时段（需求 §11.8）：系统通知与每日汇总用同一份判断。 */

/** `HH:MM`（24 小时制）→ 一天里的第几分钟；认不得时 null。 */
export function parseClock(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function clockFormatter(timeZone: string | null): Intl.DateTimeFormat {
  const key = timeZone ?? '';
  let formatter = formatters.get(key);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', { timeZone: timeZone ?? undefined, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    } catch {
      // 认不得的时区（设置写坏了）：按系统时区。
      formatter = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
    }
    formatters.set(key, formatter);
  }
  return formatter;
}

/** `now` 在给定时区（null = 系统时区）是一天里的第几分钟。 */
export function minutesInZone(now: number, timeZone: string | null): number {
  let hours = 0;
  let minutes = 0;
  for (const part of clockFormatter(timeZone).formatToParts(new Date(now))) {
    if (part.type === 'hour') hours = Number(part.value) % 24;
    else if (part.type === 'minute') minutes = Number(part.value);
  }
  return hours * 60 + minutes;
}

/**
 * 此刻是否在免打扰时段里。开始晚于结束（22:00–08:00）时跨午夜；开始等于结束或写坏了时当作没有时段。区间含开始、不含结束。
 */
export function inQuietHours(now: number, settings: Pick<BotSettings, 'quietHours' | 'timeZone'>): boolean {
  const { quietHours, timeZone } = settings;
  if (!quietHours.enabled) return false;
  const start = parseClock(quietHours.start);
  const end = parseClock(quietHours.end);
  if (start === null || end === null || start === end) return false;
  const minute = minutesInZone(now, timeZone);
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}
