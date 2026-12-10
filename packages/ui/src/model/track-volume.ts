import { intlLocale, trackVolume, volumeToDb, type Track } from '@baocut/protocol';
import { formatDb } from './property-values.ts';

/**
 * 时间线行头的轨道音量（产品设计 §5.1「轨道音量」，视频格式规范 §3.3 `Track.volume`）：百分比、读数与喇叭的样子。
 * 弹层里的杆到 200%，精确输入到 400%（引擎的上限）。
 */

/** 杆的上限（百分比）：再往上用精确输入。 */
export const TRACK_VOLUME_SLIDER_MAX = 200;
/** 精确输入的上限（百分比）：引擎接受的音量上限是 4 倍。 */
export const TRACK_VOLUME_MAX = 400;

/** 行头喇叭画几道弧：静音或 0 是划掉的喇叭，不到 100% 一道，100% 及以上两道（S2 只有这三种喇叭）。 */
export type TrackVolumeIcon = 'off' | 'low' | 'full';

/** 轨道音量的百分比（取整，夹在 0 到上限）。 */
export function trackPercent(track: Pick<Track, 'volume'>): number {
  return clampPercent(trackVolume(track) * 100);
}

export function clampPercent(percent: number): number {
  if (!Number.isFinite(percent)) return 100;
  return Math.round(Math.min(TRACK_VOLUME_MAX, Math.max(0, percent)));
}

/** 调过的轨道（不是 100%）：行头的喇叭着强调色，弹层里多一枚「恢复 100%」。 */
export function trackVolumeAdjusted(track: Pick<Track, 'volume'>): boolean {
  return trackPercent(track) !== 100;
}

export function trackVolumeIcon(track: Pick<Track, 'volume' | 'muted'>): TrackVolumeIcon {
  const percent = trackPercent(track);
  if (track.muted || percent === 0) return 'off';
  return percent < 100 ? 'low' : 'full';
}

/** 「70% · −3.1 dB」：百分比按当前语言写，dB 与属性页的声音同一种写法。 */
export function trackVolumeReadout(percent: number): string {
  const formatted = new Intl.NumberFormat(intlLocale(), { style: 'unit', unit: 'percent', maximumFractionDigits: 0 }).format(percent);
  return `${formatted} · ${trackDb(percent)}`;
}

/** 百分比折成 dB 读数：0 是 −∞ dB。 */
export function trackDb(percent: number): string {
  return formatDb(volumeToDb(percent / 100));
}
