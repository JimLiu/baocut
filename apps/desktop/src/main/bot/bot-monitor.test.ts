import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import { setLocale, type BotNotificationEvent, type WorkItemQuestion } from '@baocut/protocol';
import { BotMonitor } from './bot-monitor.ts';
import { TrayController } from './tray.ts';
import { FakeClient, FakeNotifier, FakeTimers, FakeTrayHost, botStatus, channelSummary, channelsSnapshot } from './testing/fakes.ts';

beforeEach(() => {
  vi.stubEnv('BAOCUT_LOCALE', 'en');
  setLocale('en');
});

afterEach(() => {
  vi.unstubAllEnvs();
  setLocale('zh-Hans');
});

const MIN = 60_000;

function setup(platform: NodeJS.Platform = 'darwin', trayFallback?: () => boolean, botEnabled = true, connectError: Error | null = null) {
  const fake = new FakeClient();
  fake.botEnabled = botEnabled;
  fake.connectError = connectError;
  const timers = new FakeTimers();
  const notifier = new FakeNotifier();
  const hosts: FakeTrayHost[] = [];
  const routes: unknown[] = [];
  const residency: { resident: boolean; paused: boolean | null }[] = [];
  const loginSync = vi.fn();
  const log = vi.fn();
  const presence = { user: false };
  let monitor: BotMonitor | null = null;
  const tray = new TrayController(
    () => {
      const host = new FakeTrayHost();
      hosts.push(host);
      return host;
    },
    {
      openWindow: vi.fn(),
      openTask: vi.fn(),
      setPaused: (paused) => void monitor!.setPaused(paused),
      quitService: vi.fn(),
    },
    platform,
  );
  monitor = new BotMonitor({
    client: fake.client,
    notifier,
    tray,
    ...(trayFallback ? { trayFallback } : {}),
    userPresent: () => presence.user,
    loginItem: { sync: loginSync },
    openRoute: (route) => routes.push(route),
    onResidency: (resident, status) => residency.push({ resident, paused: status?.paused ?? null }),
    now: () => timers.now,
    timers,
    log,
  });
  monitor.start();
  return { monitor, fake, timers, notifier, hosts, routes, residency, loginSync, tray, log, presence };
}

function notification(timers: FakeTimers, overrides: Partial<BotNotificationEvent> = {}): BotNotificationEvent {
  return {
    type: 'bot.notification',
    channelId: 'chan_pod',
    workItemId: 'wi_1',
    reason: 'needs-review',
    headline: 'The cut is ready',
    question: null,
    at: new Date(timers.now).toISOString(),
    muted: false,
    ...overrides,
  };
}

/** Lets pending promises (status requests) settle. */
async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('BotMonitor connection', () => {
  it('connects by itself: with the real client, subscribing alone never opens a connection', () => {
    const resolve = vi.fn(() => new Promise<never>(() => {}));
    const client = new BaoCutClient({ resolve, client: { kind: 'desktop', name: 'BaoCut background service', version: '0.0.0' } });
    const monitor = new BotMonitor({ client, notifier: new FakeNotifier(), tray: null, loginItem: null, openRoute: vi.fn(), onResidency: vi.fn() });
    expect(resolve).not.toHaveBeenCalled();
    monitor.start();
    expect(resolve).toHaveBeenCalledTimes(1);
    monitor.dispose();
  });

  it('logs a refused connection and still becomes ready, so a hidden launch does not wait forever', async () => {
    const refused = new Error('protocol mismatch');
    const { monitor, fake, hosts, residency, loginSync, log } = setup('darwin', undefined, true, refused);
    await monitor.ready;
    expect(log.mock.calls).toEqual([['connect failed', refused]]);
    expect(fake.requests).toEqual([]);
    expect(monitor.settings).toBeNull();
    expect([hosts, residency, loginSync.mock.calls]).toEqual([[], [], []]);
  });

  it('does not log the pending connection that dispose cancels', async () => {
    const { monitor, log } = setup('darwin', undefined, true, new Error('client closed'));
    monitor.dispose();
    await flush();
    expect(log).not.toHaveBeenCalled();
  });
});

describe('BotMonitor with the features.bot flag', () => {
  it('stays out of the way while the flag is off: no channels, polling, tray or residency, and the login item untouched', async () => {
    const { monitor, fake, timers, hosts, residency, loginSync } = setup('darwin', undefined, false);
    await monitor.ready;
    expect(fake.handlers).toBeNull();
    expect(timers.intervals.size).toBe(0);
    expect(fake.requests).toEqual([]);
    expect(hosts).toEqual([]);
    expect(monitor.resident).toBe(false);
    expect(residency).toEqual([]);
    // Whatever is registered now may be the user's own: only turning the flag off while running withdraws it.
    expect(loginSync).not.toHaveBeenCalled();
  });

  it('starts watching when the flag turns on and syncs the login item from the settings', async () => {
    const { monitor, fake, timers, hosts, loginSync } = setup('darwin', undefined, false);
    await monitor.ready;
    fake.setBotEnabled(true);
    expect(fake.handlers).not.toBeNull();
    expect(timers.intervals.size).toBe(1);
    fake.status = botStatus({ resident: true });
    fake.snapshot(channelsSnapshot([], { background: true, trayIcon: true, openAtLogin: true }));
    await flush();
    expect(hosts).toHaveLength(1);
    expect(monitor.resident).toBe(true);
    expect(loginSync.mock.calls.at(-1)).toEqual([true]);
  });

  it('winds everything down when the flag turns off, and comes back when it turns on again', async () => {
    const { monitor, fake, timers, hosts, residency, loginSync } = setup();
    fake.status = botStatus({ resident: true });
    fake.snapshot(channelsSnapshot([], { background: true, trayIcon: true, openAtLogin: true }));
    await flush();
    expect(monitor.resident).toBe(true);

    fake.setBotEnabled(false);
    expect(fake.unsubscribed).toBe(true);
    expect(fake.closed).toBe(false);
    expect(timers.intervals.size).toBe(0);
    expect(hosts[0]!.destroyed).toBe(true);
    expect(monitor.resident).toBe(false);
    expect(residency.at(-1)?.resident).toBe(false);
    expect(loginSync.mock.calls.at(-1)).toEqual([false]);

    fake.setBotEnabled(true);
    fake.snapshot(channelsSnapshot([], { background: true, trayIcon: true, openAtLogin: true }));
    await flush();
    expect(monitor.resident).toBe(true);
    expect(hosts).toHaveLength(2);
    expect(loginSync.mock.calls.at(-1)).toEqual([true]);
  });

  it('drops a status reply that arrives after the flag turned off', async () => {
    const { monitor, fake } = setup();
    fake.status = botStatus({ resident: true });
    fake.snapshot(channelsSnapshot([], { background: true }));
    fake.setBotEnabled(false);
    await flush();
    expect(monitor.status).toBeNull();
    expect(monitor.resident).toBe(false);
  });
});

describe('BotMonitor', () => {
  it('subscribes channels; the tray is off by default and follows the tray icon setting, with no count', async () => {
    const { monitor, fake, hosts } = setup();
    expect(fake.handlers).not.toBeNull();
    fake.snapshot(channelsSnapshot([channelSummary('chan_main', { needsYou: 2 })]));
    await monitor.ready;
    expect(hosts).toHaveLength(0);
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, trayIcon: true } });
    expect(hosts).toHaveLength(1);
    expect(hosts[0]!.tooltip).not.toMatch(/\d/);
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, trayIcon: false } });
    expect(hosts[0]!.destroyed).toBe(true);
  });

  it('on Windows shows the tray while every window is closed, even with the icon off', async () => {
    let windowless = false;
    const { monitor, fake, hosts } = setup('win32', () => windowless);
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')]));
    await monitor.ready;
    expect(hosts).toHaveLength(0);
    windowless = true;
    monitor.syncTray();
    expect(hosts).toHaveLength(1);
    windowless = false;
    monitor.syncTray();
    expect(hosts[0]!.destroyed).toBe(true);
    // Background off: no tray even without windows (the app quits then).
    windowless = true;
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, background: false } });
    expect(hosts).toHaveLength(1);
  });

  it('hides the tray when background is turned off', async () => {
    const { fake, hosts } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')], { trayIcon: true }));
    await flush();
    fake.event({ type: 'bot.settings', settings: { ...channelsSnapshot([]).settings, trayIcon: true, background: false } });
    expect(hosts[0]!.destroyed).toBe(true);
  });

  it('does not report residency while nothing keeps it resident: a normal launch is left alone', async () => {
    const { monitor, fake, residency } = setup('win32');
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')]));
    await monitor.ready;
    expect(monitor.status?.resident).toBe(false);
    expect(residency).toEqual([]);
  });

  it('is resident only when background is on and the Runtime has work to wait for', async () => {
    const { monitor, fake, timers, residency } = setup();
    fake.status = botStatus({ resident: true });
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')]));
    await monitor.ready;
    expect(monitor.resident).toBe(true);
    expect(residency).toEqual([{ resident: true, paused: false }]);

    // Turning background off ends residency even with work waiting.
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, background: false } });
    await flush();
    expect(monitor.resident).toBe(false);

    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, background: true } });
    await flush();
    expect(monitor.resident).toBe(true);

    // The work runs out: picked up by the next poll.
    fake.status = botStatus({ resident: false });
    timers.advance(60_000);
    await flush();
    expect(monitor.resident).toBe(false);
    expect(residency.map((r) => r.resident)).toEqual([true, false, true, false]);
  });

  it('re-reads bot.status shortly after channel changes, once per burst', async () => {
    const { monitor, fake, timers } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')]));
    await monitor.ready;
    const before = fake.requests.filter((r) => r.method === 'bot.status').length;
    fake.status = botStatus({ resident: true, workingThreads: [{ workItemId: 'wi_1', channelId: 'chan_main', title: 'Trim' }] });
    fake.event({ type: 'channel.upsert', summary: channelSummary('chan_main') });
    fake.event({ type: 'channel.upsert', summary: channelSummary('chan_main') });
    timers.advance(1_500);
    await flush();
    expect(fake.requests.filter((r) => r.method === 'bot.status').length).toBe(before + 1);
    expect(monitor.status?.workingThreads).toHaveLength(1);
    expect(monitor.resident).toBe(true);
  });

  it('keeps going when bot.status is not available (older Runtime): not resident', async () => {
    const { monitor, fake, hosts } = setup();
    fake.statusError = new Error('unknown method');
    fake.snapshot(channelsSnapshot([channelSummary('chan_main', { needsYou: 1 })], { trayIcon: true }));
    await monitor.ready;
    expect(monitor.resident).toBe(false);
    expect(hosts[0]!.menu).toHaveLength(6);
  });

  it('pauses and resumes automation from the tray', async () => {
    const { monitor, fake, hosts } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')], { trayIcon: true }));
    await monitor.ready;
    hosts[0]!.menu[3]!.click!();
    await flush();
    expect(fake.requests).toContainEqual({ method: 'bot.pauseAutomation', params: { paused: true } });
    expect(hosts[0]!.menu[3]!.label).toBe('Resume Automation');
    hosts[0]!.menu[3]!.click!();
    await flush();
    expect(fake.requests).toContainEqual({ method: 'bot.pauseAutomation', params: { paused: false } });
    expect(hosts[0]!.menu[3]!.label).toBe('Pause All Automation');
  });

  it('syncs the login item when it changes, and leaves one the user added alone at launch', async () => {
    const { monitor, fake, loginSync } = setup();
    fake.snapshot(channelsSnapshot([], { background: true, openAtLogin: false }));
    await monitor.ready;
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, maxConcurrentThreads: 4 } });
    expect(loginSync).not.toHaveBeenCalled();
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, openAtLogin: true } });
    expect(loginSync).toHaveBeenLastCalledWith(true);
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, openAtLogin: false } });
    expect(loginSync).toHaveBeenLastCalledWith(false);
  });

  it('opens at login only while running in the background is on', async () => {
    const { monitor, fake, loginSync } = setup();
    fake.snapshot(channelsSnapshot([], { background: false, openAtLogin: true }));
    await monitor.ready;
    expect(loginSync.mock.calls).toEqual([[false]]);
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, background: true } });
    expect(loginSync).toHaveBeenLastCalledWith(true);
    fake.event({ type: 'bot.settings', settings: { ...monitor.settings!, background: false } });
    expect(loginSync).toHaveBeenLastCalledWith(false);
  });

  it('notifies with the channel name and report headline; clicking routes to the task', async () => {
    const { monitor, fake, timers, notifier, routes } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_pod', { name: 'Weekly podcast' })]));
    await monitor.ready;
    fake.event(notification(timers));
    expect(notifier.shown.map((n) => n.content)).toEqual([
      { title: 'Weekly podcast', subtitle: 'Ready for your review', body: 'The cut is ready' },
    ]);
    notifier.shown[0]!.click();
    expect(routes).toEqual([{ tab: 'bot', channelId: 'chan_pod', workItemId: 'wi_1', view: 'task' }]);
  });

  it('merges a channel’s notifications within 5 minutes and routes the merged one to the channel', async () => {
    const { monitor, fake, timers, notifier, routes } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_pod', { name: 'Weekly podcast' })]));
    await monitor.ready;
    fake.event(notification(timers));
    timers.advance(MIN);
    fake.event(notification(timers, { workItemId: 'wi_2', reason: 'needs-input' }));
    timers.advance(MIN);
    fake.event(notification(timers, { workItemId: 'wi_3', reason: 'stalled' }));
    expect(notifier.shown).toHaveLength(1);
    timers.advance(3 * MIN);
    expect(notifier.shown).toHaveLength(2);
    expect(notifier.shown[1]!.content).toEqual({ title: 'Weekly podcast', body: '2 things need you in Weekly podcast' });
    notifier.shown[1]!.click();
    expect(routes).toEqual([{ tab: 'bot', channelId: 'chan_pod', workItemId: null, view: 'channel' }]);
  });

  describe('answering from the notification (BOT-EX-18)', () => {
    const question = (over: Partial<WorkItemQuestion> = {}): WorkItemQuestion => ({
      text: 'Which cover should I use?',
      kind: 'input',
      options: [
        { label: 'The first', description: null },
        { label: 'The second', description: null },
      ],
      pick: null,
      risky: false,
      askedBy: 'thread',
      approvalId: null,
      ...over,
    });
    async function shown(asked: WorkItemQuestion, current: WorkItemQuestion | null = asked) {
      const env = setup();
      env.fake.snapshot(channelsSnapshot([channelSummary('chan_pod', { name: 'Weekly podcast' })]));
      await env.monitor.ready;
      env.fake.item = { id: 'wi_1', threadId: 'conv_t', question: current };
      env.fake.event(notification(env.timers, { reason: 'needs-input', headline: 'Three covers are ready', question: asked }));
      env.fake.requests.length = 0;
      const answers = () => env.fake.requests.filter((r) => r.method !== 'workItems.get' && r.method !== 'bot.status');
      return { ...env, notice: env.notifier.shown[0]!, answers };
    }
    const task = { tab: 'bot', channelId: 'chan_pod', workItemId: 'wi_1', view: 'task' };

    it('shows the question with one button per option and sends the chosen one to the task', async () => {
      const { notice, answers, routes } = await shown(question());
      expect(notice.content.body).toBe('Three covers are ready\nWhich cover should I use?');
      expect(notice.buttons.map((b) => b.label)).toEqual(['The first', 'The second']);
      notice.buttons[1]!.press();
      await flush();
      expect(answers()).toEqual([
        { method: 'conversations.send', params: { conversationId: 'conv_t', text: 'The second', commandId: expect.any(String), via: 'notification' } },
      ]);
      expect(routes).toEqual([]);
    });

    it('answers a question card and the keep-going-or-stop question the way the task card does', async () => {
      const card = await shown(question({ askedBy: 'system', approvalId: 'ap_1', questionId: 'q_1' }));
      card.notice.buttons[0]!.press();
      await flush();
      expect(card.answers()).toEqual([
        { method: 'agents.answerQuestion', params: { conversationId: 'conv_t', approvalId: 'ap_1', answers: { q_1: ['The first'] } } },
      ]);
      const stalled = await shown(question({ askedBy: 'system' }));
      stalled.notice.buttons[0]!.press();
      await flush();
      stalled.notice.buttons[1]!.press();
      await flush();
      expect(stalled.answers()).toEqual([
        { method: 'workItems.transition', params: { id: 'wi_1', event: { type: 'unblocked', cause: 'user' } } },
        { method: 'workItems.stop', params: { id: 'wi_1' } },
      ]);
    });

    it('opens the task instead when it now asks something else, was answered elsewhere or cannot be reached', async () => {
      for (const current of [question({ text: 'Export it?' }), question({ risky: true }), null]) {
        const { notice, answers, routes } = await shown(question(), current);
        notice.buttons[0]!.press();
        await flush();
        expect(answers()).toEqual([]);
        expect(routes).toEqual([task]);
      }
      const answered = await shown(question({ askedBy: 'system', approvalId: 'ap_1', questionId: 'q_1' }));
      answered.fake.answerStatus = 'already-resolved';
      answered.notice.buttons[0]!.press();
      await flush();
      expect(answered.routes).toEqual([task]);
      const gone = await shown(question());
      gone.fake.item = null;
      gone.notice.buttons[0]!.press();
      await flush();
      expect(gone.routes).toEqual([task]);
    });

    it('has no buttons for risky questions, approvals, recordings, open questions and long lists', async () => {
      const many = [1, 2, 3, 4].map((n) => ({ label: `Option ${n}`, description: null }));
      for (const asked of [
        question({ risky: true }),
        question({ askedBy: 'system', approvalId: 'ap_1', options: [] }),
        question({ approvalId: 'ap_1' }),
        question({ recordingId: 'rec_1' }),
        question({ options: [] }),
        question({ options: many }),
      ]) {
        const { notice } = await shown(asked);
        expect(notice.buttons).toEqual([]);
        expect(notice.content.body).toBe('Three covers are ready');
      }
    });
  });

  it('leaves it to the app while the user is at its window, without holding it for a merged one later', async () => {
    const { monitor, fake, timers, notifier, presence } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_pod', { name: 'Weekly podcast' })]));
    await monitor.ready;
    presence.user = true;
    fake.event(notification(timers));
    timers.advance(5 * MIN);
    expect(notifier.shown).toHaveLength(0);
    presence.user = false;
    fake.event(notification(timers, { workItemId: 'wi_2' }));
    expect(notifier.shown).toHaveLength(1);
  });

  it('never pops up for a muted channel', async () => {
    const { monitor, fake, timers, notifier } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_pod', { muted: true, needsYou: 1 })]));
    await monitor.ready;
    fake.event(notification(timers));
    fake.event(notification(timers, { channelId: 'chan_other', muted: true }));
    expect(notifier.shown).toHaveLength(0);
  });

  it('holds notifications during quiet hours and summarizes them when quiet hours end', async () => {
    const { monitor, fake, timers, notifier, routes } = setup();
    timers.now = Date.UTC(2026, 9, 31, 23, 0);
    fake.snapshot(channelsSnapshot([channelSummary('chan_a', { name: 'A' }), channelSummary('chan_b', { name: 'B' })]));
    await monitor.ready;
    fake.event(notification(timers, { channelId: 'chan_a', workItemId: 'wi_1' }));
    timers.advance(2 * 60 * MIN);
    fake.event(notification(timers, { channelId: 'chan_b', workItemId: 'wi_2', reason: 'unattended-approval' }));
    expect(notifier.shown).toHaveLength(0);
    // 08:00 UTC next morning.
    timers.advance(7 * 60 * MIN);
    expect(notifier.shown.map((n) => n.content)).toEqual([{ title: 'BaoCut', body: '2 things waited for you overnight' }]);
    notifier.shown[0]!.click();
    // Two channels: open the main channel (the sidebar dots show which ones need you).
    expect(routes).toEqual([{ tab: 'bot', channelId: 'chan_main', workItemId: null, view: 'channel' }]);
  });

  it('an overnight summary from one channel opens that channel', async () => {
    const { monitor, fake, timers, notifier, routes } = setup();
    timers.now = Date.UTC(2026, 9, 31, 23, 0);
    fake.snapshot(channelsSnapshot([channelSummary('chan_a', { name: 'A' })]));
    await monitor.ready;
    fake.event(notification(timers, { channelId: 'chan_a', workItemId: 'wi_1' }));
    timers.advance(2 * 60 * MIN);
    fake.event(notification(timers, { channelId: 'chan_a', workItemId: 'wi_2' }));
    timers.advance(7 * 60 * MIN);
    expect(notifier.shown).toHaveLength(1);
    notifier.shown[0]!.click();
    expect(routes).toEqual([{ tab: 'bot', channelId: 'chan_a', workItemId: null, view: 'channel' }]);
  });

  it('a one-item overnight summary routes straight to that task', async () => {
    const { monitor, fake, timers, notifier, routes } = setup();
    timers.now = Date.UTC(2026, 9, 31, 7, 30);
    fake.snapshot(channelsSnapshot([channelSummary('chan_a')]));
    await monitor.ready;
    fake.event(notification(timers, { channelId: 'chan_a', workItemId: 'wi_9', reason: 'reminder' }));
    timers.advance(31 * MIN);
    expect(notifier.shown.map((n) => n.content.body)).toEqual(['1 thing waited for you overnight']);
    notifier.shown[0]!.click();
    expect(routes).toEqual([{ tab: 'bot', channelId: 'chan_a', workItemId: 'wi_9', view: 'task' }]);
  });

  it('falls back to the question or reason when there is no headline, and to the app name without a channel', async () => {
    const { monitor, fake, timers, notifier } = setup();
    fake.snapshot(channelsSnapshot([]));
    await monitor.ready;
    fake.event(
      notification(timers, {
        channelId: 'chan_x',
        headline: '  ',
        reason: 'needs-input',
        question: { text: 'Which title?', kind: 'input', options: [], pick: null, risky: false, askedBy: 'thread', approvalId: null },
      }),
    );
    fake.event(notification(timers, { channelId: 'chan_y', headline: '', reason: 'stalled' }));
    expect(notifier.shown.map((n) => n.content)).toEqual([
      { title: 'BaoCut', subtitle: 'Needs your input', body: 'Which title?' },
      { title: 'BaoCut', subtitle: 'Stopped and needs a look', body: 'Stopped and needs a look' },
    ]);
  });

  it('dispose unsubscribes, stops timers, closes the client and removes the tray', async () => {
    const { monitor, fake, timers, hosts } = setup();
    fake.snapshot(channelsSnapshot([channelSummary('chan_main')], { trayIcon: true }));
    await monitor.ready;
    monitor.dispose();
    expect(fake.unsubscribed).toBe(true);
    expect(fake.closed).toBe(true);
    expect(hosts[0]!.destroyed).toBe(true);
    expect(timers.intervals.size).toBe(0);
    expect(timers.timeouts.size).toBe(0);
  });
});
