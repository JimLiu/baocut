import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_BOT_SETTINGS, type ChannelSummary, type WorkItem, type WorkItemsSnapshot } from '@baocut/protocol';
import { useChannels } from './channels-store.ts';
import { findWorkItem, subscribedWorkItemChannels, useWorkItems, wantWorkItems } from './work-items-store.ts';

const item = (id: string, title = id) => ({ id, title, channelId: 'c1', status: 'upNext' }) as WorkItem;
const snapshot = (items: WorkItem[]): WorkItemsSnapshot => ({ items, resolvedTail: 20, reports: [] });

afterEach(() => {
  for (const source of ['page', 'sidebar']) wantWorkItems({ subscribeWorkItems: () => () => {} }, source, []);
  useWorkItems.setState({ byChannel: {}, transitions: {} });
  useChannels.setState({ ready: false, channels: [], definitions: [], settings: DEFAULT_BOT_SETTINGS, notification: null });
});

describe('work items store', () => {
  it('keeps a snapshot per channel and applies events', () => {
    const store = useWorkItems.getState();
    store.replace('c1', snapshot([item('a')]));
    store.apply('c1', { type: 'work-item.upsert', item: item('a', 'renamed') });
    store.apply('c1', { type: 'work-item.upsert', item: item('b') });
    store.apply('c1', { type: 'work-item.removed', id: 'b' });
    expect(useWorkItems.getState().byChannel.c1!.items.map((i) => i.title)).toEqual(['renamed']);
    expect(findWorkItem(useWorkItems.getState(), 'a')?.title).toBe('renamed');
  });

  it('counts transition events per task even before the snapshot arrives', () => {
    const transition = { workItemId: 'a', from: 'upNext', to: 'active', actor: 'user', cause: 'user:start', note: null, at: '' } as const;
    useWorkItems.getState().apply('c9', { type: 'work-item.transition', transition });
    useWorkItems.getState().apply('c9', { type: 'work-item.transition', transition });
    expect(useWorkItems.getState().transitions.a).toBe(2);
  });

  it('subscribes only the wanted channels and drops the rest', () => {
    const live = new Set<string>();
    const client = {
      subscribeWorkItems: (channelId: string, handlers: { snapshot(s: WorkItemsSnapshot, seq: number): void }) => {
        live.add(channelId);
        handlers.snapshot(snapshot([item(`${channelId}-1`)]), 1);
        return () => live.delete(channelId);
      },
    } as never;
    wantWorkItems(client, 'page', ['c1', 'c2']);
    expect(subscribedWorkItemChannels()).toEqual(['c1', 'c2']);
    wantWorkItems(client, 'page', ['c2', 'c3']);
    expect([...live].sort()).toEqual(['c2', 'c3']);
    expect(Object.keys(useWorkItems.getState().byChannel).sort()).toEqual(['c2', 'c3']);
  });

  it('keeps a channel while any part of the screen still wants it', () => {
    let opened = 0;
    const client = {
      subscribeWorkItems: (channelId: string, handlers: { snapshot(s: WorkItemsSnapshot, seq: number): void }) => {
        opened++;
        handlers.snapshot(snapshot([item(`${channelId}-1`)]), 1);
        return () => {};
      },
    } as never;
    wantWorkItems(client, 'sidebar', ['c1', 'c2']);
    wantWorkItems(client, 'page', ['c2']);
    expect(opened).toBe(2);
    // 离开 bot 页：侧栏还展开着 c2，它的任务不能清掉。
    wantWorkItems(client, 'page', []);
    expect(subscribedWorkItemChannels()).toEqual(['c1', 'c2']);
    expect(Object.keys(useWorkItems.getState().byChannel).sort()).toEqual(['c1', 'c2']);
    wantWorkItems(client, 'page', ['c1']);
    wantWorkItems(client, 'sidebar', []);
    expect(subscribedWorkItemChannels()).toEqual(['c1']);
    expect(opened).toBe(2);
  });
});

describe('channels store', () => {
  it('replaces, upserts and remembers the latest notification', () => {
    const summary = (id: string, needsYou: number) =>
      ({ channel: { id, kind: 'topic', pinned: false }, counts: { needsYou, working: 0, upNext: 0, suggested: 0, scheduled: 0, open: 0 }, lastActivityAt: '', unread: false, spend: null }) as unknown as ChannelSummary;
    const store = useChannels.getState();
    store.replace({ channels: [summary('a', 1)], definitions: [], settings: DEFAULT_BOT_SETTINGS });
    store.apply({ type: 'channel.upsert', summary: summary('b', 2) });
    store.apply({ type: 'bot.settings', settings: { ...DEFAULT_BOT_SETTINGS, stallMinutes: 30 } });
    store.apply({ type: 'bot.notification', channelId: 'a', workItemId: 'w', reason: 'needs-input', headline: 'h', question: null, at: '', muted: false });
    const state = useChannels.getState();
    expect(state.ready).toBe(true);
    expect(state.channels.map((r) => r.channel.id).sort()).toEqual(['a', 'b']);
    expect(state.settings.stallMinutes).toBe(30);
    expect(state.notification?.seq).toBe(1);
    expect(state.notification?.event.workItemId).toBe('w');
  });
});
