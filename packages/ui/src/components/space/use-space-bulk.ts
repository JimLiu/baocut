import type { SpaceEntry } from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import { countsText, partitionTrash, trashBlockText } from '../../model/space-groups.ts';
import { formatBytes } from '../../model/space.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { SPACE_COPY as COPY } from './space-copy.ts';
import { ORGANIZE as O } from './space-organize-copy.ts';

/** 「2 部视频、14 个文件」。 */
const countOf = (entries: readonly SpaceEntry[]) => {
  const videos = entries.filter((e) => e.kind === 'video').length;
  return countsText({ videos, files: entries.length - videos });
};

/** 一个一个地做（Runtime 的条目改动各自落盘，并发没有好处），记下成的与失败的。 */
async function each<T>(entries: readonly SpaceEntry[], run: (entry: SpaceEntry) => Promise<T>) {
  const done: { entry: SpaceEntry; value: T }[] = [];
  const failed: { entry: SpaceEntry; error: Error }[] = [];
  for (const entry of entries) {
    try {
      done.push({ entry, value: await run(entry) });
    } catch (error) {
      failed.push({ entry, error: error as Error });
    }
  }
  return { done, failed };
}

const reportFailed = (failed: readonly { error: Error }[]) => {
  if (failed.length) ToastQueue.negative(O.someFailed(failed.length, failed[0]!.error.message), { timeout: 6000 });
};

/**
 * Space 的批量动作（产品设计 §4.9；原型 page-space.jsx 的 trashMany / onBulk）：选中的条目、整组与清理计划都走这里。
 * 移入回收站、归入视频都给撤销，不先确认；永久删除由页面先确认。提示合成一条，失败的另说一条（带第一个失败的原因）。
 */
export function useSpaceBulk() {
  const runtime = useRuntime();

  const restoreQuiet = async (entries: readonly SpaceEntry[]) => {
    const { failed } = await each(entries, (e) => runtime.updateSpaceEntry(e.id, { trashed: false }));
    reportFailed(failed);
  };

  /** 移入回收站：挡住的（只读、还在生成、失败的占位）不移并说明；视频移入后条目 id 会变，撤销用 Runtime 回答的那条。 */
  const trash = async (entries: readonly SpaceEntry[], groupName?: string) => {
    const { ok, blocked } = partitionTrash(entries);
    const reason = blocked[0] ? trashBlockText(blocked[0].block) : '';
    if (!ok.length) {
      if (blocked[0]) ToastQueue.negative(O.cannotTrash(blocked[0].entry.name, reason), { timeout: 5000 });
      return;
    }
    const { done, failed } = await each(ok, (e) => runtime.updateSpaceEntry(e.id, { trashed: true }));
    if (done.length) {
      const text = groupName ? O.trashedGroup(groupName) : O.trashedMany(countOf(done.map((d) => d.entry)));
      ToastQueue.neutral(blocked.length ? O.notMoved(text, blocked.length, reason) : text, {
        timeout: 8000,
        actionLabel: COPY.undo,
        onAction: () => void restoreQuiet(done.map((d) => d.value)),
        shouldCloseOnAction: true,
      });
    }
    reportFailed(failed);
  };

  const restore = async (entries: readonly SpaceEntry[], groupName?: string) => {
    const { done, failed } = await each(entries, (e) => runtime.updateSpaceEntry(e.id, { trashed: false }));
    if (done.length) ToastQueue.positive(groupName ? O.restoredGroup(groupName) : O.restoredMany(countOf(done.map((d) => d.entry))), { timeout: 4000 });
    reportFailed(failed);
  };

  const favorite = async (entries: readonly SpaceEntry[], value: boolean) => {
    const { done, failed } = await each(entries, (e) => runtime.updateSpaceEntry(e.id, { favorite: value }));
    if (done.length) {
      const count = countOf(done.map((d) => d.entry));
      if (value) ToastQueue.positive(O.favoritedMany(count), { timeout: 4000 });
      else ToastQueue.neutral(O.unfavoritedMany(count), { timeout: 4000 });
    }
    reportFailed(failed);
  };

  /** 归入视频：只写 Space 的标记（`space.update` 的 `videoId`），文件不动；撤销回到每个文件原来的标记（没有标记时清掉）。 */
  const assign = async (entries: readonly SpaceEntry[], target: { videoId: string; name: string }) => {
    const { done, failed } = await each(entries, (e) => runtime.updateSpaceEntry(e.id, { videoId: target.videoId }));
    if (done.length) {
      ToastQueue.positive(O.assigned(countOf(done.map((d) => d.entry)), target.name), {
        timeout: 8000,
        actionLabel: COPY.undo,
        onAction: () =>
          void each(
            done.map((d) => d.entry),
            (e) => runtime.updateSpaceEntry(e.id, { videoId: e.user.videoId ?? null }),
          ).then(({ failed }) => reportFailed(failed)),
        shouldCloseOnAction: true,
      });
    }
    reportFailed(failed);
  };

  /**
   * 永久删除回收站里的条目（架构设计 §5.5）：视频先删（它们引用的素材随后才不再被引用），仍被引用的 Runtime 什么也不删、
   * 留在回收站里。返回删掉了的条目 id。
   */
  const purge = async (entries: readonly SpaceEntry[]): Promise<Set<string>> => {
    const ordered = [...entries.filter((e) => e.kind === 'video'), ...entries.filter((e) => e.kind !== 'video')];
    const { done, failed } = await each(ordered, (e) => runtime.purgeSpaceEntry(e.id));
    const purged = done.filter((d) => d.value.status === 'purged').map((d) => d.entry);
    const kept = done.length - purged.length;
    if (purged.length) {
      const bytes = purged.reduce((n, e) => n + (e.size > 0 ? e.size : 0), 0);
      ToastQueue.positive(O.purgedMany(countOf(purged), bytes > 0 ? formatBytes(bytes) : null), { timeout: 5000 });
    }
    if (kept) ToastQueue.neutral(O.keptInTrash(kept), { timeout: 6000 });
    reportFailed(failed);
    return new Set(purged.map((e) => e.id));
  };

  return { trash, restore, favorite, assign, purge };
}
