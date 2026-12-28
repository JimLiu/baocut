import { applyChannelsEvent, type BaoCutClient } from '@baocut/client';
import {
  MAIN_CHANNEL_ID,
  isApprovalQuestion,
  newId,
  questionAnswerRoute,
  type BotSettings,
  type BotStatus,
  type ChannelSummary,
  type ChannelsEvent,
  type ChannelsSnapshot,
  type Id,
  type WorkItemQuestion,
} from '@baocut/protocol';
import { B } from './bot-copy.ts';
import { channelRoute, taskRoute, type BotRoute } from './bot-route.ts';
import { opensAtLogin } from './login-item.ts';
import { NotificationPolicy, type NotificationDecision, type PolicyContext } from './notification-policy.ts';
import type { TrayController } from './tray.ts';

/**
 * 主进程自己连着 Runtime 的那一路（技术方案 §15.2「主进程订阅」）：窗口全关时界面不在，托盘、系统通知与常驻判断都靠它。
 *
 * - `start` 自己连上 Runtime：`BaoCutClient` 只订阅不会去连，断线后的重连由它管。
 * - 订两个主题：`settings` 看功能开关；`channels` 的快照里有各频道的计数与 `BotSettings`，事件里有 `bot.notification`。
 * - 托盘不带等你的数字；挂不挂见 `syncTray`。
 * - 通知经 `NotificationPolicy`（合并、免打扰、静音），点通知打开窗口并路由到任务（`openRoute`）。人在应用窗口前时界面自己
 *   弹提示，这件事不再发系统通知（`userPresent`）。
 * - 常驻 = `settings.background` 且 `bot.status().resident`。`bot.status` 在拿到快照、频道变化（去抖）、设置变化与每分钟
 *   轮询时重取；协议里没有单独的状态事件。变化时调 `onResidency`（告诉 Runtime 与窗口生命周期）。
 * - 开机启动（`opensAtLogin`）变化时同步系统登录项。
 * - 功能开关 `features.bot` 关着时以上都不做：不订 `channels`、不轮询、不挂托盘、不常驻，也不碰登录项。运行中关掉它时撤下
 *   登录项；一上来就关着的不撤，系统里的那一项可能是用户自己加的。
 *
 * 不碰 Electron：客户端、通知、托盘、登录项、计时器都由调用方注入，测试用假的。
 */

export type BotClient = Pick<BaoCutClient, 'connect' | 'subscribeChannels' | 'subscribeSettings' | 'request' | 'close'>;

export interface NotificationContent {
  title: string;
  /** macOS 的副标题；别的平台忽略。 */
  subtitle?: string;
  body: string;
}

/** 通知上的一个按钮；系统不支持的平台忽略它，点通知本身照样打开任务。 */
export interface NotificationButton {
  label: string;
  press(): void;
}

export interface NotificationHost {
  show(content: NotificationContent, onClick: () => void, buttons?: readonly NotificationButton[]): void;
}

export interface MonitorTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface BotMonitorOptions {
  client: BotClient;
  notifier: NotificationHost;
  tray: TrayController | null;
  /** 托盘是不是回到应用的唯一入口（Windows / Linux 上窗口全关时）：是的话设置里没开图标也挂上。缺省不是。 */
  trayFallback?: () => boolean;
  /** 人是不是在应用窗口前：是的话界面已经提示了，系统通知不再重复。缺省不是。 */
  userPresent?: () => boolean;
  loginItem: { sync(openAtLogin: boolean): unknown } | null;
  openRoute(route: BotRoute): void;
  /** 常驻状态变化（只在变化时调）。 */
  onResidency(resident: boolean, status: BotStatus | null): void;
  now?: () => number;
  timers?: MonitorTimers;
  /** `bot.status` 的轮询间隔。 */
  statusPollMs?: number;
  /** 频道变化后多久重取 `bot.status`。 */
  statusDebounceMs?: number;
  log?: (message: string, detail?: unknown) => void;
}

const DEFAULT_TIMERS: MonitorTimers = {
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
};

const TITLE_CHARS = 200;
const BODY_CHARS = 500;
/** 通知标题里的产品名（品牌，不翻译）。 */
const APP_NAME = 'BaoCut';

export class BotMonitor {
  readonly #options: BotMonitorOptions;
  readonly #timers: MonitorTimers;
  readonly #now: () => number;
  readonly #policy = new NotificationPolicy();
  #snapshot: ChannelsSnapshot | null = null;
  #status: BotStatus | null = null;
  #resident = false;
  /** `features.bot`；设置快照到之前 null。 */
  #enabled: boolean | null = null;
  #unsubscribeSettings: (() => void) | null = null;
  #unsubscribe: (() => void) | null = null;
  #pollTimer: unknown = null;
  #debounceTimer: unknown = null;
  #tickTimer: unknown = null;
  #tickAt: number | null = null;
  #refreshing: Promise<BotStatus | null> | null = null;
  #refreshAgain = false;
  #disposed = false;
  #markReady: () => void = () => {};
  /** 第一次拿到快照并取过一次 `bot.status` 之后（成败都算）兑现；功能开关关着、连不上（协议不兼容）、`dispose` 时也兑现。 */
  readonly ready: Promise<void>;

  constructor(options: BotMonitorOptions) {
    this.#options = options;
    this.#timers = options.timers ?? DEFAULT_TIMERS;
    this.#now = options.now ?? Date.now;
    this.ready = new Promise((resolve) => {
      this.#markReady = resolve;
    });
  }

  /** 常驻：设置开着后台服务，且 Runtime 说有活要等。 */
  get resident(): boolean {
    return this.#resident;
  }

  get status(): BotStatus | null {
    return this.#status;
  }

  /** 还没拿到快照时 null。 */
  get settings(): BotSettings | null {
    return this.#snapshot?.settings ?? null;
  }

  start(): void {
    if (this.#unsubscribeSettings || this.#disposed) return;
    this.#unsubscribeSettings = this.#options.client.subscribeSettings({
      snapshot: (snapshot) => this.#setEnabled(snapshot.settings['features.bot']),
      event: (event) => {
        const enabled = event.changed['features.bot'];
        if (enabled !== undefined) this.#setEnabled(enabled);
      },
    });
    // 订阅本身不会去连。Runtime 还没起好、断线都由客户端自己重试；走到这里的只有不再重试的失败（协议不兼容）与 `close`。
    void this.#options.client.connect().catch((error: unknown) => {
      if (this.#disposed) return;
      this.#options.log?.('connect failed', error);
      this.#markReady();
    });
  }

  dispose(): void {
    this.#disposed = true;
    this.#unsubscribeSettings?.();
    this.#unsubscribeSettings = null;
    this.#stopWatching();
    this.#options.client.close();
    this.#markReady();
  }

  #setEnabled(enabled: boolean): void {
    if (enabled === this.#enabled || this.#disposed) return;
    const wasEnabled = this.#enabled === true;
    this.#enabled = enabled;
    if (enabled) {
      this.#unsubscribe = this.#options.client.subscribeChannels({
        snapshot: (snapshot) => this.#onSnapshot(snapshot),
        event: (event) => this.#onEvent(event),
      });
      this.#pollTimer = this.#timers.setInterval(() => void this.refreshStatus(), this.#options.statusPollMs ?? 60_000);
      return;
    }
    this.#stopWatching();
    this.#snapshot = null;
    this.#status = null;
    this.#updateResidency();
    // 运行中关掉的：不留一个开机启动着却什么也不做的后台；再打开时拿到快照会按设置同步回来。
    if (wasEnabled) this.#syncLoginItem(false);
    this.#markReady();
  }

  #stopWatching(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = null;
    for (const timer of [this.#debounceTimer, this.#tickTimer]) if (timer !== null) this.#timers.clearTimeout(timer);
    if (this.#pollTimer !== null) this.#timers.clearInterval(this.#pollTimer);
    this.#pollTimer = this.#debounceTimer = this.#tickTimer = null;
    this.#tickAt = null;
    this.#policy.clear();
    this.#options.tray?.hide();
  }

  /**
   * 重取 `bot.status`，更新托盘与常驻状态。同时只有一个请求在途；在途时又要求的，结束后再取一次。取不到（旧 Runtime 没有这个
   * 方法、断线）时保留上一次的结果。
   */
  refreshStatus(): Promise<BotStatus | null> {
    if (this.#disposed || !this.#enabled) return Promise.resolve(this.#status);
    if (this.#refreshing) {
      this.#refreshAgain = true;
      return this.#refreshing;
    }
    const run = async (): Promise<BotStatus | null> => {
      do {
        this.#refreshAgain = false;
        try {
          this.#status = await this.#options.client.request('bot.status', {});
        } catch (error) {
          this.#options.log?.('bot.status failed', error);
        }
        if (this.#disposed) return this.#status;
        // 等回复时开关关了：这份结果不算数。
        if (!this.#enabled) {
          this.#status = null;
          return null;
        }
        this.#renderTray();
        this.#updateResidency();
      } while (this.#refreshAgain);
      return this.#status;
    };
    this.#refreshing = run().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  /**
   * 按设置挂上或拿掉托盘（需求 §11.8）：开着后台服务，且用户在设置里打开了图标（默认关）。Windows / Linux 上窗口全关后应用
   * 还在跑时，托盘是回到应用、退出后台服务的唯一入口，这时设置没开也挂上，开了窗口再拿掉；macOS 有 Dock 图标，不需要。
   * 窗口开关时由调用方再调一次。
   */
  syncTray(): void {
    const tray = this.#options.tray;
    const settings = this.#snapshot?.settings;
    if (!tray || !settings || this.#disposed) return;
    if (settings.background && (settings.trayIcon || this.#options.trayFallback?.() === true)) tray.show();
    else tray.hide();
  }

  /** 托盘里的「暂停全部自动运行 / 恢复自动运行」。 */
  async setPaused(paused: boolean): Promise<void> {
    await this.#options.client.request('bot.pauseAutomation', { paused });
    if (this.#status) this.#status = { ...this.#status, paused };
    this.#renderTray();
    await this.refreshStatus();
  }

  // ---- 主题 ----

  #onSnapshot(snapshot: ChannelsSnapshot): void {
    const previous = this.#snapshot?.settings ?? null;
    this.#snapshot = snapshot;
    this.#applySettings(previous);
    this.#renderTray();
    void this.refreshStatus().then(() => this.#markReady());
  }

  #onEvent(event: ChannelsEvent): void {
    if (!this.#snapshot) return;
    const previous = this.#snapshot.settings;
    this.#snapshot = applyChannelsEvent(this.#snapshot, event);
    switch (event.type) {
      case 'bot.notification':
        // 界面已经弹了提示（bot-notification-host.tsx），也不攒进合并窗口。
        if (this.#options.userPresent?.() === true) return;
        this.#showAll(this.#policy.push(event, this.#context()));
        this.#scheduleTick();
        return;
      case 'bot.settings':
        this.#applySettings(previous);
        // 免打扰时段改了或关了：攒着的可能现在就该弹。
        this.#tick();
        this.#updateResidency();
        void this.refreshStatus();
        return;
      case 'channel.upsert':
      case 'channel.removed':
        this.#renderTray();
        this.#scheduleStatusRefresh();
        return;
    }
  }

  #applySettings(previous: BotSettings | null): void {
    const settings = this.#snapshot?.settings;
    if (!settings) return;
    this.syncTray();
    const wanted = opensAtLogin(settings);
    // 刚启动时，从没开过「登录时启动」的不碰系统登录项：里面的 BaoCut 可能是用户自己在系统设置里加的，系统不说是谁登记的。
    if (previous ? opensAtLogin(previous) !== wanted : settings.openAtLogin) this.#syncLoginItem(wanted);
  }

  #syncLoginItem(openAtLogin: boolean): void {
    try {
      this.#options.loginItem?.sync(openAtLogin);
    } catch (error) {
      this.#options.log?.('login item sync failed', error);
    }
  }

  #scheduleStatusRefresh(): void {
    if (this.#debounceTimer !== null || this.#disposed) return;
    this.#debounceTimer = this.#timers.setTimeout(() => {
      this.#debounceTimer = null;
      void this.refreshStatus();
    }, this.#options.statusDebounceMs ?? 1_500);
  }

  #updateResidency(): void {
    const resident = this.#snapshot?.settings.background === true && this.#status?.resident === true;
    if (resident === this.#resident) return;
    this.#resident = resident;
    this.#options.onResidency(resident, this.#status);
  }

  #renderTray(): void {
    const tray = this.#options.tray;
    if (!tray) return;
    tray.update({
      working: this.#status?.workingThreads ?? [],
      paused: this.#status?.paused ?? this.#snapshot?.settings.automationPaused ?? false,
    });
  }

  // ---- 通知 ----

  #context(): PolicyContext {
    return {
      now: this.#now(),
      settings: this.#snapshot?.settings ?? { quietHours: { start: '22:00', end: '08:00', enabled: true }, timeZone: null },
      muted: (channelId) => this.#channel(channelId)?.channel.muted === true,
    };
  }

  #tick(): void {
    this.#showAll(this.#policy.tick(this.#context()));
    this.#scheduleTick();
  }

  #scheduleTick(): void {
    if (this.#disposed) return;
    const at = this.#policy.nextCheckAt(this.#context());
    if (at === this.#tickAt) return;
    if (this.#tickTimer !== null) this.#timers.clearTimeout(this.#tickTimer);
    this.#tickTimer = null;
    this.#tickAt = at;
    if (at === null) return;
    this.#tickTimer = this.#timers.setTimeout(
      () => {
        this.#tickTimer = null;
        this.#tickAt = null;
        this.#tick();
      },
      Math.max(0, at - this.#now()),
    );
  }

  #showAll(decisions: readonly NotificationDecision[]): void {
    for (const decision of decisions) {
      const { content, route } = this.#describe(decision);
      try {
        this.#options.notifier.show(content, () => this.#options.openRoute(route), this.#answerButtons(decision, route));
      } catch (error) {
        this.#options.log?.('notification failed', error);
      }
    }
  }

  /** 单件、有选项的问题：每个选项一个按钮，点了等于在任务卡上答（BOT-EX-18）。 */
  #answerButtons(decision: NotificationDecision, route: BotRoute): NotificationButton[] {
    if (decision.kind !== 'single' || !decision.question || !answerableInNotification(decision.question)) return [];
    const { workItemId, question } = decision;
    return question.options.map((option, index) => ({ label: option.label, press: () => void this.#answer(workItemId, question, index, route) }));
  }

  /** 通知可能放了很久：先核对任务还在问同一件事，变了、答不上或失败都打开任务让用户自己看。 */
  async #answer(workItemId: Id, question: WorkItemQuestion, index: number, route: BotRoute): Promise<void> {
    const { client } = this.#options;
    try {
      const { item } = await client.request('workItems.get', { id: workItemId });
      const label = question.options[index]!.label;
      if (!item.threadId || !item.question || !sameQuestion(item.question, question)) return this.#options.openRoute(route);
      switch (questionAnswerRoute(question, index)) {
        case 'continue':
          await client.request('workItems.transition', { id: workItemId, event: { type: 'unblocked', cause: 'user' } });
          return;
        case 'stop':
          await client.request('workItems.stop', { id: workItemId });
          return;
        case 'card': {
          const answers = { [question.questionId!]: [label] };
          const { status } = await client.request('agents.answerQuestion', { conversationId: item.threadId, approvalId: question.approvalId!, answers });
          if (status === 'already-resolved') this.#options.openRoute(route);
          return;
        }
        case 'message':
          await client.request('conversations.send', { conversationId: item.threadId, text: label, commandId: newId('cmd'), via: 'notification' });
      }
    } catch (error) {
      this.#options.log?.('answering from a notification failed', error);
      this.#options.openRoute(route);
    }
  }

  #describe(decision: NotificationDecision): { content: NotificationContent; route: BotRoute } {
    switch (decision.kind) {
      case 'single': {
        const reason = B.notifyReason[decision.reason];
        const asked = decision.question?.text.trim() ?? '';
        const headline = decision.headline.trim();
        // 带按钮时把问题也写上，不然不知道按钮答的是什么。
        const withAsked = decision.question && answerableInNotification(decision.question) && headline && asked && !headline.includes(asked);
        const body = withAsked ? `${headline}\n${asked}` : headline || asked || reason;
        return {
          content: clamp({ title: this.#channelName(decision.channelId) || APP_NAME, subtitle: reason, body }),
          route: taskRoute(decision.channelId, decision.workItemId),
        };
      }
      case 'merged': {
        const name = this.#channelName(decision.channelId);
        return {
          content: clamp({ title: name || APP_NAME, body: B.notifyMerged(decision.workItemIds.length, name || APP_NAME) }),
          route: channelRoute(decision.channelId),
        };
      }
      case 'summary': {
        // 一件直接开任务；都在一个频道就开那个频道，否则开主频道（侧栏上有圆点的频道就是等你的）。
        const only = decision.items.length === 1 ? decision.items[0]! : null;
        const channels = new Set(decision.items.map((item) => item.channelId));
        const [channelId] = channels.size === 1 ? channels : [MAIN_CHANNEL_ID];
        return {
          content: clamp({ title: APP_NAME, body: B.notifySummary(decision.items.length) }),
          route: only ? taskRoute(only.channelId, only.workItemId) : channelRoute(channelId!),
        };
      }
    }
  }

  #channel(channelId: Id): ChannelSummary | undefined {
    return this.#snapshot?.channels.find((row) => row.channel.id === channelId);
  }

  #channelName(channelId: Id): string {
    return this.#channel(channelId)?.channel.name.trim() ?? '';
  }
}

/** 系统通知上放得下的按钮数。 */
const MAX_BUTTONS = 3;

/** 能在通知上直接答的问题：有选项、不花钱不外发、不是授权审批，也不是等你去录屏。 */
function answerableInNotification(question: WorkItemQuestion): boolean {
  const { options, risky, recordingId, approvalId, questionId } = question;
  if (!options.length || options.length > MAX_BUTTONS || risky || recordingId || isApprovalQuestion(question)) return false;
  return !approvalId || !!questionId;
}

function sameQuestion(a: WorkItemQuestion, b: WorkItemQuestion): boolean {
  return (
    a.text === b.text &&
    a.askedBy === b.askedBy &&
    a.approvalId === b.approvalId &&
    (a.questionId ?? null) === (b.questionId ?? null) &&
    a.risky === b.risky &&
    a.options.map((option) => option.label).join('\n') === b.options.map((option) => option.label).join('\n')
  );
}

function clamp(content: NotificationContent): NotificationContent {
  return {
    title: content.title.slice(0, TITLE_CHARS),
    ...(content.subtitle ? { subtitle: content.subtitle.slice(0, TITLE_CHARS) } : {}),
    body: content.body.slice(0, BODY_CHARS),
  };
}
