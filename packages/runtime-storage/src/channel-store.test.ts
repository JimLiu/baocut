import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BOT_LIMITS, DEFAULT_BOT_SETTINGS, type Channel } from '@baocut/protocol';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChannelStore } from './channel-store.ts';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-channels-'));
  file = path.join(dir, 'store', 'channels.json');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function channel(id: string, patch: Partial<Channel> = {}): Channel {
  return {
    id,
    kind: 'topic',
    name: 'Clips',
    purpose: 'Short clips',
    icon: null,
    color: null,
    conversationId: `conv_${id}`,
    agents: { coordinator: { kind: 'default' }, threads: { kind: 'custom', driverId: 'codex', model: 'm', effort: 'high' } },
    driverId: 'claude',
    model: null,
    effort: null,
    projectId: 'dir_1',
    projectOwned: true,
    definition: { id: 'video-edit', version: '1', customized: ['name'] },
    defaultAccessMode: null,
    maxAccessMode: 'auto',
    templateId: null,
    pinned: false,
    archived: false,
    archivedAt: null,
    limits: { concurrentThreads: 2, dailyBudget: { amount: '1.00', currency: 'USD' }, monthlyBudget: null },
    outputLanguage: null,
    private: false,
    muted: false,
    stallMinutes: null,
    lastSeen: null,
    memoryVersion: 3,
    unwantedKinds: ['tidy'],
    createdAt: '2026-10-01T00:00:00.000Z',
    updatedAt: '2026-10-02T00:00:00.000Z',
    ...patch,
  };
}

describe('ChannelStore', () => {
  it('缺文件时为空；写入后重新读回一样', async () => {
    const store = new ChannelStore(file);
    await store.load();
    expect(store.list()).toEqual([]);
    expect(store.degraded).toBe(false);
    expect(store.settings()).toEqual(DEFAULT_BOT_SETTINGS);
    expect(store.userMemoryVersion()).toBe(0);

    await store.put(channel('chan_main', { kind: 'main' }));
    await store.put(channel('chan_2'));
    await store.put(channel('chan_2', { name: 'Renamed' }));
    await store.setSettings({ ...DEFAULT_BOT_SETTINGS, stallMinutes: 45, timeZone: 'Asia/Shanghai' });
    await store.setUserMemoryVersion(7);
    await store.put(channel('chan_3'));
    await store.remove('chan_3');
    await store.flush();

    const again = new ChannelStore(file);
    await again.load();
    expect(again.list()).toEqual([channel('chan_main', { kind: 'main' }), channel('chan_2', { name: 'Renamed' })]);
    expect(again.get('chan_2')?.name).toBe('Renamed');
    expect(again.get('chan_3')).toBeUndefined();
    expect(again.settings()).toEqual({ ...DEFAULT_BOT_SETTINGS, stallMinutes: 45, timeZone: 'Asia/Shanghai' });
    expect(again.userMemoryVersion()).toBe(7);
    const raw = JSON.parse(await fs.readFile(file, 'utf8')) as { schemaVersion: number };
    expect(raw.schemaVersion).toBe(1);
  });

  it('手改坏的文件：认不出的频道丢掉，缺的字段补默认值，设置合并在默认值上', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        channels: [
          { id: 'chan_a', conversationId: 'conv_a', driverId: 'codex', name: 'A', archived: 'yes', limits: { concurrentThreads: -1 } },
          { id: 'chan_b', driverId: 'codex' },
          { conversationId: 'conv_c', driverId: 'codex' },
          'garbage',
          null,
        ],
        settings: { stallMinutes: 'x', quietHours: { enabled: false }, background: false },
        userMemoryVersion: 'nope',
      }),
    );
    const store = new ChannelStore(file);
    await store.load();
    const list = store.list();
    expect(list.map((c) => c.id)).toEqual(['chan_a']);
    // 有频道被丢掉：列表可能不全，调用方不能拿「找不到频道」当作不存在。
    expect(store.degraded).toBe(true);
    const a = list[0]!;
    expect(a).toMatchObject({
      kind: 'topic',
      name: 'A',
      purpose: '',
      archived: false,
      private: false,
      muted: false,
      pinned: false,
      memoryVersion: 0,
      lastSeen: null,
      stallMinutes: null,
      outputLanguage: null,
      maxAccessMode: null,
      defaultAccessMode: null,
      unwantedKinds: [],
      limits: { concurrentThreads: BOT_LIMITS.concurrentThreads, dailyBudget: null, monthlyBudget: null },
    });
    expect(Number.isNaN(Date.parse(a.createdAt))).toBe(false);
    expect(store.settings()).toEqual({
      ...DEFAULT_BOT_SETTINGS,
      quietHours: { ...DEFAULT_BOT_SETTINGS.quietHours, enabled: false },
      background: false,
    });
    expect(store.userMemoryVersion()).toBe(0);
  });

  it('图标与颜色写入后读回一样；旧文件没有时是 null，认不出的按没有算', async () => {
    const store = new ChannelStore(file);
    await store.load();
    await store.put(channel('chan_a', { icon: 'Video', color: 'purple' }));
    await store.flush();
    const again = new ChannelStore(file);
    await again.load();
    expect(again.get('chan_a')).toEqual(channel('chan_a', { icon: 'Video', color: 'purple' }));

    const legacy = { id: 'chan_old', conversationId: 'conv_old', driverId: 'claude', name: 'Old' };
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, channels: [legacy, { ...legacy, id: 'chan_bad', icon: 'Rocket', color: '#ff0000' }] }));
    const old = new ChannelStore(file);
    await old.load();
    expect(old.degraded).toBe(false);
    expect(old.list().map((c) => [c.id, c.icon, c.color])).toEqual([['chan_old', null, null], ['chan_bad', null, null]]);
  });

  it('以前的频道分组与自动建议开关：照常读入、频道一个不少，下次写入时去掉', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const legacy = { id: 'chan_ok', conversationId: 'conv_ok', driverId: 'claude', name: 'Kept', icon: 'Microphone', color: 'blue', groupId: 'grp_ok' };
    await fs.writeFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        channels: [legacy, { ...legacy, id: 'chan_gone', groupId: 'grp_gone' }],
        groups: [{ id: 'grp_ok', name: 'Shows' }, 'garbage'],
        settings: { ...DEFAULT_BOT_SETTINGS, stallMinutes: 45, makeAutoTrigger: true },
      }),
    );
    const store = new ChannelStore(file);
    await store.load();
    expect(store.degraded).toBe(false);
    expect(store.list().map((c) => [c.id, c.name, c.icon])).toEqual([['chan_ok', 'Kept', 'Microphone'], ['chan_gone', 'Kept', 'Microphone']]);
    expect(store.settings()).toEqual({ ...DEFAULT_BOT_SETTINGS, stallMinutes: 45 });

    await store.setUserMemoryVersion(1);
    const written = await fs.readFile(file, 'utf8');
    expect(written).not.toMatch(/groupId|"groups"|makeAutoTrigger/);
    expect(JSON.parse(written).channels).toHaveLength(2);
  });

  it('启用了的内置 bot：旧文件没有这一项时是 null；写入去重后读回一样；存本体时一起启用，删本体时一起去掉', async () => {
    const store = new ChannelStore(file);
    await store.load();
    expect(store.enabledDefinitions()).toBeNull();
    await store.put(channel('chan_main', { kind: 'main', definition: null }));
    const plain = new ChannelStore(file);
    await plain.load();
    expect(plain.enabledDefinitions()).toBeNull();

    await store.setEnabledDefinitions(['video-edit', 'video-edit', 'gone-later']);
    expect(store.enabledDefinitions()).toEqual(['video-edit', 'gone-later']);
    await store.putEnabled(channel('chan_notes', { definition: { id: 'meeting-notes', version: '1.0.0', customized: [] } }), 'meeting-notes');
    const again = new ChannelStore(file);
    await again.load();
    expect(again.enabledDefinitions()).toEqual(['video-edit', 'gone-later', 'meeting-notes']);
    expect(again.get('chan_notes')?.definition?.id).toBe('meeting-notes');

    await again.markDeleted('chan_notes', 'meeting-notes');
    const third = new ChannelStore(file);
    await third.load();
    expect(third.enabledDefinitions()).toEqual(['video-edit', 'gone-later']);
    expect(third.get('chan_notes')).toBeUndefined();
    expect(third.tombstones()).toEqual(['chan_notes']);

    // 手改坏的：不是列表按没有算，认不出的项丢掉。
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, channels: [], enabledDefinitions: 'all' }));
    const broken = new ChannelStore(file);
    await broken.load();
    expect(broken.enabledDefinitions()).toBeNull();
    await fs.writeFile(file, JSON.stringify({ schemaVersion: 1, channels: [], enabledDefinitions: ['a', 1, '', null, 'a'] }));
    const messy = new ChannelStore(file);
    await messy.load();
    expect(messy.enabledDefinitions()).toEqual(['a']);
  });

  it('不是 JSON 的文件改名保留，从空开始', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '{ not json');
    const store = new ChannelStore(file);
    await store.load();
    expect(store.list()).toEqual([]);
    expect(store.degraded).toBe(true);
    const names = await fs.readdir(path.dirname(file));
    expect(names.some((n) => n.startsWith('channels.json.corrupt-'))).toBe(true);
  });

  it('返回的是副本：改动不经 put 不会影响 Store', async () => {
    const store = new ChannelStore(file);
    await store.load();
    await store.put(channel('chan_1'));
    store.get('chan_1')!.name = 'Changed';
    store.settings().stallMinutes = 1;
    expect(store.get('chan_1')!.name).toBe('Clips');
    expect(store.settings().stallMinutes).toBe(DEFAULT_BOT_SETTINGS.stallMinutes);
  });

  it('withLock 串行执行：并发的先查后建只建出一个；前一个失败不拦住后一个', async () => {
    const store = new ChannelStore(file);
    await store.load();
    const order: string[] = [];
    const ensure = (tag: string): Promise<string> =>
      store.withLock(async () => {
        order.push(`${tag}:start`);
        const existing = store.get('chan_main');
        await new Promise((r) => setTimeout(r, 10));
        if (!existing) await store.put(channel('chan_main', { kind: 'main', name: tag }));
        order.push(`${tag}:end`);
        return store.get('chan_main')!.name;
      });
    const failing = store.withLock(async () => {
      throw new Error('boom');
    });
    const results = await Promise.all([ensure('first'), failing.catch((e: Error) => e.message), ensure('second')]);
    expect(results).toEqual(['first', 'boom', 'first']);
    expect(order).toEqual(['first:start', 'first:end', 'second:start', 'second:end']);
    expect(store.list()).toHaveLength(1);
  });

  it('删除频道先记一笔：频道拿掉、id 记下，重新读回还在；清完去掉', async () => {
    const store = new ChannelStore(file);
    await store.load();
    await store.put(channel('chan_a'));
    await store.put(channel('chan_b'));
    await store.markDeleted('chan_a');
    expect(store.list().map((c) => c.id)).toEqual(['chan_b']);
    expect(store.tombstones()).toEqual(['chan_a']);

    const again = new ChannelStore(file);
    await again.load();
    expect(again.list().map((c) => c.id)).toEqual(['chan_b']);
    expect(again.tombstones()).toEqual(['chan_a']);
    await again.clearTombstone('chan_a');

    const third = new ChannelStore(file);
    await third.load();
    expect(third.tombstones()).toEqual([]);
    expect(third.degraded).toBe(false);
  });

  it('旧文件只有一份智能体设置：读成两份一样的自定义设置，用的模型不变；认不出的那一份也按它补（BOTS-17）', async () => {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const legacy = { id: 'chan_old', conversationId: 'conv_old', driverId: 'claude', model: 'opus', effort: 'high', name: 'Old' };
    const own = { kind: 'custom', driverId: 'claude', model: 'opus', effort: 'high' };
    await fs.writeFile(
      file,
      JSON.stringify({
        schemaVersion: 1,
        channels: [
          legacy,
          { ...legacy, id: 'chan_bare', model: undefined, effort: undefined },
          { ...legacy, id: 'chan_half', agents: { coordinator: { kind: 'default' }, threads: { kind: 'custom', model: 'x' } } },
          { ...legacy, id: 'chan_def', projectId: 7, projectOwned: true, definition: { id: 'video-edit', customized: ['purpose', 'model', 'name'] } },
        ],
      }),
    );
    const store = new ChannelStore(file);
    await store.load();
    expect(store.get('chan_old')).toMatchObject({ agents: { coordinator: own, threads: own }, driverId: 'claude', model: 'opus', effort: 'high', projectId: null, definition: null });
    expect(store.get('chan_bare')?.agents.threads).toEqual({ kind: 'custom', driverId: 'claude', model: null, effort: null });
    expect(store.get('chan_half')?.agents).toEqual({ coordinator: { kind: 'default' }, threads: own });
    expect(store.get('chan_def')).toMatchObject({ projectId: null, projectOwned: false, definition: { id: 'video-edit', version: '', customized: ['name', 'purpose'] } });
  });
});
