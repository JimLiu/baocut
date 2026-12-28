import { BOT_LIMITS, type ArtifactRef, type WorkItem } from './bot.ts';
import { getLocale, intlLocale } from './i18n.ts';

/**
 * 多语言批量（docs/design/bots §5、需求 BOT-VE-09）：一个源视频要几种语言时，每种语言各一件任务，同一批的 `batch.id` 相同。
 * 源视频只下载、转写一次：先开工的那一件做出视频之前其余的等着，做出来以后各自从它复制一份再译。
 */

type BatchItem = Pick<WorkItem, 'id' | 'batch' | 'status' | 'active' | 'outputs'>;

/** 一件的语言在界面语言里的名字；认不出时照用标签。 */
export function batchLanguage(language: string): string {
  try {
    return new Intl.DisplayNames([intlLocale(getLocale())], { type: 'language' }).of(language) ?? language;
  } catch {
    return language;
  }
}

/** 批里一件任务的标题：这批的标题加语言名；太长时截短前半，语言名总在。 */
export function batchTitle(title: string, language: string): string {
  const tail = ` · ${batchLanguage(language)}`;
  return `${[...title].slice(0, BOT_LIMITS.title - [...tail].length).join('').trimEnd()}${tail}`;
}

/** 批里一件任务的标题拆成前半与语言名：同一批的前半都一样，地方窄时只截前半。不是批里的、用户改过名的不拆。 */
export function splitBatchTitle(item: Pick<WorkItem, 'title' | 'batch'>): { head: string; tail: string } {
  const at = item.batch ? item.title.lastIndexOf(' · ') : -1;
  return at > 0 ? { head: item.title.slice(0, at), tail: item.title.slice(at) } : { head: item.title, tail: '' };
}

/** 与这件任务同一批的其他任务，按批里的次序排。 */
export function batchMates<T extends BatchItem>(item: BatchItem, items: Iterable<T>): T[] {
  if (!item.batch) return [];
  const mates: T[] = [];
  for (const other of items) if (other.id !== item.id && other.batch?.id === item.batch.id) mates.push(other);
  return mates.sort((a, b) => a.batch!.index - b.batch!.index);
}

/** 从哪一件的哪个视频复制：做出了视频、现在又没在改它的那一件，按批里的次序取第一件；还没有时 null。 */
export function batchSource<T extends BatchItem>(item: BatchItem, items: Iterable<T>): { item: T; video: ArtifactRef & { kind: 'video' } } | null {
  for (const mate of batchMates(item, items)) {
    if (mate.status !== 'resolved' && !(mate.status === 'active' && mate.active?.state === 'needsReview')) continue;
    const video = mate.outputs.find((o): o is ArtifactRef & { kind: 'video' } => o.kind === 'video');
    if (video) return { item: mate, video };
  }
  return null;
}

/** 正在等同一批的哪一件做出视频：不用等（已经有能复制的，或没有别的在做）时 null。 */
export function batchWaitsFor<T extends BatchItem>(item: BatchItem, items: Iterable<T>): T | null {
  const mates = batchMates(item, items);
  if (!mates.length || batchSource(item, mates)) return null;
  return mates.find((m) => m.status === 'active') ?? null;
}

/** 批里做好了几件：待你审阅或已经完成的算做好。 */
export function batchReady(items: readonly Pick<WorkItem, 'status' | 'active' | 'resolution'>[]): number {
  return items.filter((i) => (i.status === 'resolved' ? i.resolution?.kind === 'done' : i.active?.state === 'needsReview')).length;
}
