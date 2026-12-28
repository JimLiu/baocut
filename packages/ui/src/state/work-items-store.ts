import { useEffect, useId } from 'react';
import { create } from 'zustand';
import { applyWorkItemsEvent, type BaoCutClient } from '@baocut/client';
import type { Id, ThreadReport, WorkItem, WorkItemsEvent, WorkItemsSnapshot } from '@baocut/protocol';
import { useRuntime } from '../runtime/context.tsx';

/**
 * 频道任务的镜像（docs/design/bot-mode 技术方案 §16.2、§17.2）：按频道存 `work-items:<id>` 主题的快照，懒订阅——
 * 只订阅界面上正在看的：打开的 bot、Home 侧栏里展开的 bot、总览页的所有 bot，各自用 `useWorkItemChannels` 登记，这里取并集。
 * 转换记录不进快照：任务详情按需经 `workItems.get` 取，`transitions` 只记每条任务收到过几次转换事件，详情据此重取。
 */
export interface WorkItemsStore {
  byChannel: Record<Id, WorkItemsSnapshot>;
  transitions: Record<Id, number>;
  replace(channelId: Id, snapshot: WorkItemsSnapshot): void;
  apply(channelId: Id, event: WorkItemsEvent): void;
  drop(channelId: Id): void;
  /** 补进快照里没有的任务（「显示更早的」取回的已解决任务）；已有的以快照为准，不覆盖。 */
  merge(channelId: Id, items: readonly WorkItem[]): void;
}

export const useWorkItems = create<WorkItemsStore>()((set) => ({
  byChannel: {},
  transitions: {},
  replace: (channelId, snapshot) => set((s) => ({ byChannel: { ...s.byChannel, [channelId]: snapshot } })),
  apply: (channelId, event) =>
    set((s) => {
      const transitions =
        event.type === 'work-item.transition'
          ? { ...s.transitions, [event.transition.workItemId]: (s.transitions[event.transition.workItemId] ?? 0) + 1 }
          : s.transitions;
      const current = s.byChannel[channelId];
      if (!current) return { transitions };
      const next = applyWorkItemsEvent(current, event);
      return next === current ? { transitions } : { transitions, byChannel: { ...s.byChannel, [channelId]: next } };
    }),
  merge: (channelId, items) =>
    set((s) => {
      const current = s.byChannel[channelId];
      if (!current) return {};
      const known = new Set(current.items.map((item) => item.id));
      const added = items.filter((item) => item.channelId === channelId && !known.has(item.id));
      return added.length ? { byChannel: { ...s.byChannel, [channelId]: { ...current, items: [...current.items, ...added] } } } : {};
    }),
  drop: (channelId) =>
    set((s) => {
      const byChannel = { ...s.byChannel };
      delete byChannel[channelId];
      return { byChannel };
    }),
}));

const NO_ITEMS: readonly WorkItem[] = [];
const NO_REPORTS: readonly ThreadReport[] = [];

export function useChannelWorkItems(channelId: Id | null): readonly WorkItem[] {
  return useWorkItems((s) => (channelId ? (s.byChannel[channelId]?.items ?? NO_ITEMS) : NO_ITEMS));
}

export function useChannelReports(channelId: Id | null): readonly ThreadReport[] {
  return useWorkItems((s) => (channelId ? (s.byChannel[channelId]?.reports ?? NO_REPORTS) : NO_REPORTS));
}

export function useWorkItemsLoaded(channelId: Id | null): boolean {
  return useWorkItems((s) => (channelId ? channelId in s.byChannel : false));
}

/** 在已订阅的频道里找一条任务（线程卡只知道任务 id）。 */
export function findWorkItem(state: Pick<WorkItemsStore, 'byChannel'>, id: Id): WorkItem | undefined {
  for (const snapshot of Object.values(state.byChannel)) {
    const found = snapshot.items.find((item) => item.id === id);
    if (found) return found;
  }
  return undefined;
}

export function useWorkItem(id: Id | null): WorkItem | undefined {
  return useWorkItems((s) => (id ? findWorkItem(s, id) : undefined));
}

/** 这条任务收到过几次转换事件：详情页据此重取转换记录。 */
export function useTransitionTick(id: Id | null): number {
  return useWorkItems((s) => (id ? (s.transitions[id] ?? 0) : 0));
}

// ---- 订阅 ----

const subscriptions = new Map<Id, () => void>();
/** 哪处界面要看哪些频道。同一个频道可以有几处同时在看，最后一处不看了才退订。 */
const wanted = new Map<string, readonly Id[]>();

/**
 * 登记 `source` 这处界面要看的频道（传空数组即不看了），再让订阅正好等于各处的并集：
 * 多的退订并丢掉镜像（不再收事件，留着会过时），少的订上。
 */
export function wantWorkItems(client: Pick<BaoCutClient, 'subscribeWorkItems'>, source: string, channelIds: readonly Id[]): void {
  if (channelIds.length) wanted.set(source, channelIds);
  else wanted.delete(source);
  const keep = new Set([...wanted.values()].flat());
  for (const [channelId, unsubscribe] of subscriptions) {
    if (keep.has(channelId)) continue;
    unsubscribe();
    subscriptions.delete(channelId);
    useWorkItems.getState().drop(channelId);
  }
  for (const channelId of keep) {
    if (subscriptions.has(channelId)) continue;
    subscriptions.set(
      channelId,
      client.subscribeWorkItems(channelId, {
        snapshot: (snapshot) => useWorkItems.getState().replace(channelId, snapshot),
        event: (event) => useWorkItems.getState().apply(channelId, event),
      }),
    );
  }
}

/** 这个组件显示着的时候订阅这些频道的任务；换了频道就跟着换，卸载时不再要。 */
export function useWorkItemChannels(channelIds: readonly Id[]): void {
  const { client } = useRuntime();
  const source = useId();
  const key = [...new Set(channelIds)].sort().join(' ');
  useEffect(() => wantWorkItems(client, source, key ? key.split(' ') : []), [client, source, key]);
  useEffect(() => () => wantWorkItems(client, source, []), [client, source]);
}

/** 现在订着的频道（测试与诊断用）。 */
export function subscribedWorkItemChannels(): Id[] {
  return [...subscriptions.keys()].sort();
}
