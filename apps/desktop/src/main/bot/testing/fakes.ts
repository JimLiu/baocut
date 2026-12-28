import type { TopicHandlers } from '@baocut/client';
import {
  DEFAULT_BOT_SETTINGS,
  SETTING_DEFAULTS,
  type BotSettings,
  type BotStatus,
  type Channel,
  type ChannelSummary,
  type ChannelsEvent,
  type ChannelsSnapshot,
  type SettingsEvent,
  type SettingsSnapshot,
  type WorkItem,
} from '@baocut/protocol';
import type { BotClient, MonitorTimers, NotificationButton, NotificationContent, NotificationHost } from '../bot-monitor.ts';
import type { TrayHost, TrayMenuItem } from '../tray.ts';

/** Test doubles for the Electron and Runtime pieces the Bot background service is built on. */

/** Stands in for Electron's Tray + Menu: records what was set. */
export class FakeTrayHost implements TrayHost {
  menu: TrayMenuItem[] = [];
  tooltip = '';
  clickListener: (() => void) | null = null;
  destroyed = false;
  setMenu(items: TrayMenuItem[]) {
    this.menu = items;
  }
  setToolTip(text: string) {
    this.tooltip = text;
  }
  onClick(listener: () => void) {
    this.clickListener = listener;
  }
  destroy() {
    this.destroyed = true;
  }
}

/** Stands in for Electron's Notification: keeps what was shown and lets a test click it. */
export class FakeNotifier implements NotificationHost {
  shown: { content: NotificationContent; click: () => void; buttons: readonly NotificationButton[] }[] = [];
  show(content: NotificationContent, onClick: () => void, buttons: readonly NotificationButton[] = []) {
    this.shown.push({ content, click: onClick, buttons });
  }
}

/**
 * A BaoCutClient stand-in: the test pushes snapshots and events, and answers requests. Like the real client, a
 * subscription alone never opens a connection: nothing is delivered until `connect()`.
 */
export class FakeClient {
  handlers: TopicHandlers<ChannelsSnapshot, ChannelsEvent> | null = null;
  settingsHandlers: TopicHandlers<SettingsSnapshot, SettingsEvent> | null = null;
  /** What the `settings` snapshot reports for `features.bot` once connected. */
  botEnabled = true;
  connected = false;
  /** Set before `connect()` to make it fail the way an incompatible Runtime does. */
  connectError: Error | null = null;
  requests: { method: string; params: unknown }[] = [];
  status: BotStatus = botStatus();
  statusError: Error | null = null;
  /** What `workItems.get` returns; null makes it fail the way a deleted task does. */
  item: Partial<WorkItem> | null = null;
  answerStatus: 'answered' | 'already-resolved' = 'answered';
  closed = false;
  unsubscribed = false;

  get client(): BotClient {
    return {
      connect: (async () => {
        if (this.connectError) throw this.connectError;
        this.connected = true;
        this.#sendSettings();
      }) as unknown as BotClient['connect'],
      subscribeChannels: (handlers: TopicHandlers<ChannelsSnapshot, ChannelsEvent>) => {
        this.handlers = handlers;
        this.unsubscribed = false;
        return () => {
          this.handlers = null;
          this.unsubscribed = true;
        };
      },
      subscribeSettings: (handlers: TopicHandlers<SettingsSnapshot, SettingsEvent>) => {
        this.settingsHandlers = handlers;
        if (this.connected) this.#sendSettings();
        return () => {
          this.settingsHandlers = null;
        };
      },
      request: (async (method: string, params: unknown) => {
        this.requests.push({ method, params });
        if (method === 'bot.status') {
          if (this.statusError) throw this.statusError;
          return structuredClone(this.status);
        }
        if (method === 'bot.pauseAutomation') {
          const paused = (params as { paused: boolean }).paused;
          this.status = { ...this.status, paused };
          return { paused };
        }
        if (method === 'workItems.get' && this.item) return { item: structuredClone(this.item), transitions: [], reports: [] };
        if (method === 'agents.answerQuestion') return { status: this.answerStatus };
        if (['workItems.transition', 'workItems.stop', 'conversations.send'].includes(method)) return {};
        throw new Error(`unexpected ${method}`);
      }) as BotClient['request'],
      close: () => {
        this.closed = true;
      },
    };
  }

  #sendSettings() {
    const settings = { ...SETTING_DEFAULTS, 'features.bot': this.botEnabled };
    this.settingsHandlers?.snapshot({ settings, defaults: SETTING_DEFAULTS }, '1:1' as never);
  }

  snapshot(snapshot: ChannelsSnapshot) {
    this.handlers!.snapshot(snapshot, '1:1' as never);
  }

  event(event: ChannelsEvent) {
    this.handlers!.event(event, '1:2' as never);
  }

  setBotEnabled(enabled: boolean) {
    this.settingsHandlers!.event({ type: 'settings.updated', changed: { 'features.bot': enabled } }, '1:2' as never);
  }
}

/** Manual clock and timers. */
export class FakeTimers implements MonitorTimers {
  now = Date.UTC(2026, 9, 31, 12, 0);
  #next = 1;
  readonly timeouts = new Map<number, { at: number; callback: () => void }>();
  readonly intervals = new Map<number, { every: number; next: number; callback: () => void }>();

  setTimeout(callback: () => void, ms: number) {
    const id = this.#next++;
    this.timeouts.set(id, { at: this.now + ms, callback });
    return id;
  }
  clearTimeout(handle: unknown) {
    this.timeouts.delete(handle as number);
  }
  setInterval(callback: () => void, ms: number) {
    const id = this.#next++;
    this.intervals.set(id, { every: ms, next: this.now + ms, callback });
    return id;
  }
  clearInterval(handle: unknown) {
    this.intervals.delete(handle as number);
  }

  /** Moves the clock forward, firing due timers in order. */
  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      let due: { at: number; run: () => void } | null = null;
      for (const [id, timer] of this.timeouts) {
        if (timer.at <= end && (!due || timer.at < due.at)) {
          due = {
            at: timer.at,
            run: () => {
              this.timeouts.delete(id);
              timer.callback();
            },
          };
        }
      }
      for (const timer of this.intervals.values()) {
        if (timer.next <= end && (!due || timer.next < due.at)) {
          due = {
            at: timer.next,
            run: () => {
              timer.next += timer.every;
              timer.callback();
            },
          };
        }
      }
      if (!due) break;
      this.now = due.at;
      due.run();
    }
    this.now = end;
  }
}

export function botStatus(overrides: Partial<BotStatus> = {}): BotStatus {
  return { workingThreads: [], nextSchedules: [], paused: false, resident: false, needsYou: 0, ...overrides };
}

export function channelSummary(id: string, overrides: { name?: string; muted?: boolean; needsYou?: number } = {}): ChannelSummary {
  const channel = {
    id,
    kind: id === 'chan_main' ? 'main' : 'topic',
    name: overrides.name ?? id,
    muted: overrides.muted ?? false,
  } as Partial<Channel> as Channel;
  return {
    channel,
    unread: false,
    counts: { needsYou: overrides.needsYou ?? 0, working: 0, upNext: 0, suggested: 0, scheduled: 0, open: 0 },
    lastActivityAt: '2026-10-31T00:00:00.000Z',
    spend: null,
  };
}

/** The background service is what these tests are about, so running in the background is on unless a test turns it off. */
export function channelsSnapshot(channels: ChannelSummary[], settings: Partial<BotSettings> = {}): ChannelsSnapshot {
  return { channels, groups: [], definitions: [], settings: { ...DEFAULT_BOT_SETTINGS, background: true, timeZone: 'UTC', ...settings } };
}
