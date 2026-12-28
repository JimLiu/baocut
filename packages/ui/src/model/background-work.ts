import type { BackgroundWorkItem } from '@baocut/protocol';
import { BACKGROUND_COPY } from '../components/thread/background-copy.ts';

/** 一项后台命令的名字：智能体写的说明，没有就是命令原文，都没有时按种类叫。命令只取第一行。 */
export function backgroundTitle(item: BackgroundWorkItem): string {
  return item.description?.trim() || item.command?.trim().split('\n', 1)[0] || BACKGROUND_COPY.kind[item.kind];
}

/** 最近开始的一项：收起时那一行写它。同时开始的取后一个。 */
export function latestBackground(items: readonly BackgroundWorkItem[]): BackgroundWorkItem | null {
  return items.reduce<BackgroundWorkItem | null>((latest, item) => (latest && latest.startedAt > item.startedAt ? latest : item), null);
}
