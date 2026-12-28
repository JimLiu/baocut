import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AwaySummary, AwaySummaryRow, BotDefinitionSummary, Channel, Id, TimelineItem } from '@baocut/protocol';
import { ActionButton, Button, ToastQueue } from '@react-spectrum/s2';
import Close from '@react-spectrum/s2/icons/Close';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { useRuntime } from '../../runtime/context.tsx';
import { loadResolvedWorkItems, mayHaveOlderResolved } from '../../model/bot.ts';
import { missingTasks } from '../../model/bots.ts';
import { formatMoneyOne } from '../../model/usage-format.ts';
import { useChannels } from '../../state/channels-store.ts';
import { useShell } from '../../state/shell-store.ts';
import { useTimeline, useTimelineItems } from '../../state/timeline-store.ts';
import { useChannelWorkItems, useWorkItem, useWorkItems } from '../../state/work-items-store.ts';
import { ConversationView } from '../conversation-view.tsx';
import { focusComposer, useScopedState } from './bot-actions.ts';
import { ArchivedBar, CoordinatorBar } from './bot-bars.tsx';
import { BotIntro } from './bot-intro.tsx';
import { jumpTo } from './bot-jump.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { useCoordinatorPick, useTaskPick } from './bot-pick.tsx';
import { PENDING_AGENT } from './bot-start.tsx';
import { BOTS_COPY as B } from './bots-copy.ts';
import { BotTimeline } from './timeline/bot-timeline.tsx';
import { useBotMessageExtras } from './timeline/message-extras.tsx';
import { SuggestionChips } from './timeline/suggestion-chips.tsx';

const column = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0 });
/** 开场页在时间线里也撑满中间栏，和没用过的 bot（bot-start.tsx）一样上下居中。 */
const introFill = style({ display: 'flex', flexDirection: 'column', minHeight: 'full' });
const replyRow = style({ display: 'flex', alignItems: 'center', gap: 4, paddingX: 4, font: 'ui-sm', color: 'gray-700', minWidth: 0 });
const replyText = style({ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 });
const spendLine = style({ font: 'ui-xs', color: 'gray-600', whiteSpace: 'nowrap' });
const banner = style({
  display: 'flex',
  alignItems: 'center',
  gap: 12,
  flexWrap: 'wrap',
  flexShrink: 0,
  marginX: 24,
  marginTop: 12,
  paddingX: 12,
  paddingY: 8,
  borderRadius: 'lg',
  font: 'ui-sm',
  backgroundColor: 'informative-subtle',
  color: 'gray-900',
});
const bannerText = style({ flexGrow: 1, flexBasis: 200, minWidth: 0 });
const awayBox = style({ display: 'flex', flexDirection: 'column', gap: 4, flexGrow: 1, flexBasis: 260, minWidth: 0 });
const awayTitle = style({ fontWeight: 'bold' });
const awayList = style({ display: 'flex', flexDirection: 'column', gap: 2, margin: 0, padding: 0, listStyleType: 'none' });
const awayRow = style({
  display: 'flex',
  gap: 8,
  width: 'full',
  padding: 0,
  borderWidth: 0,
  backgroundColor: 'transparent',
  textAlign: 'start',
  font: 'ui-sm',
  color: { default: 'gray-900', ':hover': 'accent-900' },
  cursor: 'pointer',
  outlineStyle: { default: 'none', ':focus-visible': 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
  borderRadius: 'sm',
});
const awayKind = style({ flexShrink: 0, color: 'gray-700' });
const awayLine = style({ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const unreadLine = style({ display: 'flex', alignItems: 'center', gap: 8, font: 'ui-xs', color: 'accent-900' });
const unreadRule = style({ flexGrow: 1, height: 1, backgroundColor: 'accent-subtle' });

/** 频道对话里最后一条（「看到哪里」的位置）。 */
function lastItemId(conversationId: Id): Id | null {
  const items = useTimeline.getState().byConversationId[conversationId]?.items;
  return items?.length ? items[items.length - 1]!.id : null;
}

function awayParts(summary: AwaySummary): string {
  return [
    summary.done.length ? C.away.done(summary.done.length) : null,
    summary.needsYou.length ? C.away.needsYou(summary.needsYou.length) : null,
    summary.stopped.length ? C.away.stopped(summary.stopped.length) : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** 摘要里有没有要说的：做完、等你或停下的至少一件。 */
export function hasAwayNews(summary: AwaySummary): boolean {
  return summary.done.length > 0 || summary.needsYou.length > 0 || summary.stopped.length > 0;
}

/**
 * 「你不在时」的摘要条（BOT-BH-08、需求 §11.4）：进频道时取 `bot.awaySummary`，有做完、等你或停下的才显示；
 * 人一直停在这个频道、只是切走了窗口，回到窗口（获得焦点或重新可见）时再取一次——离开时已经 `markSeen`，摘要只算离开之后的。
 * 「跳到第一条未读」翻到上次看到之后的第一条，那一条前面画「以下是新消息」细线。离开频道、窗口失焦或隐藏时 `channels.markSeen`
 * 记下看到的位置。
 */
export function useAwayAndSeen(channel: Pick<Channel, 'id' | 'conversationId'>) {
  const runtime = useRuntime();
  const [summary, setSummary] = useState<AwaySummary | null>(null);
  const [firstUnread, setFirstUnread] = useState<Id | null>(null);
  const { id, conversationId } = channel;

  useEffect(() => {
    let live = true;
    let away = false;
    setSummary(null);
    setFirstUnread(null);
    const load = () =>
      runtime.client
        .request('bot.awaySummary', { channelId: id })
        .then((result) => {
          if (!live) return;
          if (hasAwayNews(result)) setSummary(result);
          if (result.firstUnreadItemId) setFirstUnread(result.firstUnreadItemId);
        })
        .catch(() => {});
    const markSeen = () => void runtime.client.request('channels.markSeen', { id, itemId: lastItemId(conversationId) }).catch(() => {});
    const leave = () => {
      away = true;
      markSeen();
    };
    const back = () => {
      if (!away) return;
      away = false;
      void load();
    };
    const onVisibility = () => (document.visibilityState === 'hidden' ? leave() : back());
    void load();
    window.addEventListener('blur', leave);
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      live = false;
      window.removeEventListener('blur', leave);
      window.removeEventListener('focus', back);
      document.removeEventListener('visibilitychange', onVisibility);
      markSeen();
    };
  }, [runtime, id, conversationId]);

  return { summary, firstUnread, dismiss: () => setSummary(null), jump: (itemId: Id) => void jumpTo(runtime, conversationId, itemId) };
}

/** 摘要条：标题一行计数，下面每件一行「状态 · 标题：结论」，点了打开那条任务。 */
export function AwayBanner({ summary, onOpen }: { summary: AwaySummary; onOpen: (row: AwaySummaryRow) => void }) {
  const groups: [string, AwaySummaryRow[]][] = [
    [C.status.done, summary.done],
    [C.panel.needsYou, summary.needsYou],
    [C.status.blocked, summary.stopped],
  ];
  return (
    <div className={awayBox}>
      <span className={awayTitle}>{C.away.title(awayParts(summary))}</span>
      <ul className={awayList}>
        {groups.flatMap(([kind, rows]) =>
          rows.map((row) => (
            <li key={`${kind}:${row.id}`}>
              <button type="button" className={awayRow} onClick={() => onOpen(row)}>
                <span className={awayKind}>{kind}</span>
                <span className={awayLine}>{row.headline ? C.away.row(row.title, row.headline) : row.title}</span>
              </button>
            </li>
          )),
        )}
      </ul>
    </div>
  );
}

/** 输入框上方「回复：任务名 ✕」（BOT-EX-09）。 */
export function ReplyTarget({ workItemId, onCancel }: { workItemId: Id; onCancel: () => void }) {
  const task = useWorkItem(workItemId);
  const text = task ? B.task.replyTo(task.title) : C.message.replyToCard;
  return (
    <div className={replyRow} role="status">
      <span className={replyText}>{text}</span>
      <ActionButton isQuiet size="XS" aria-label={B.task.stopReplying} onPress={onCancel}>
        <Close />
      </ActionButton>
    </div>
  );
}

/** 频道的花费（BOT-NF-04）：今天与本月，来自频道摘要；没有账本或这个月还没花钱时不显示。 */
export function ChannelSpend({ channelId }: { channelId: Id }) {
  const spend = useChannels((s) => s.channels.find((c) => c.channel.id === channelId)?.spend ?? null);
  const month = spend?.month;
  if (!month || !(Number(month.amount) > 0)) return null;
  const today = spend.today ?? { amount: '0', currency: month.currency };
  const text = C.channel.spend(formatMoneyOne(today), formatMoneyOne(month));
  return (
    <span className={spendLine} aria-label={text}>
      {text}
    </span>
  );
}

/**
 * 对话里提到、快照里没有的任务（快照只带最近做完的那些）补取回来：往回翻时任务卡与成果卡照样看得到（§7.2）。
 * 重连换了快照会再取一次；已经删掉的取不回来，不再重试。
 */
function useOlderTasks(channelId: Id, timeline: readonly TimelineItem[]) {
  const { client } = useRuntime();
  const items = useChannelWorkItems(channelId);
  const tail = useWorkItems((s) => s.byChannel[channelId]?.resolvedTail);
  const missing = useMemo(() => (mayHaveOlderResolved(items, tail) ? missingTasks(timeline, items).join(' ') : ''), [timeline, items, tail]);
  useEffect(() => {
    if (!missing) return;
    loadResolvedWorkItems(client, channelId)
      .then((older) => useWorkItems.getState().merge(channelId, older))
      .catch(() => {});
  }, [client, channelId, missing]);
}

/**
 * bot 的对话（docs/design/bots §11.3）：头在标题栏里（bot-head.tsx，窄时 BotPage 放回顶上），这里是横幅与时间线。
 * 时间线就是普通会话的时间线，任务卡、报告行、提议卡由 `BotTimeline` 画，还空着时是开场页；输入框上方是协调者用不了的说明、
 * 在回复哪个任务、提示芯片。换 Agent 改的是 bot 的设置（回复任务时是那件任务的），不是这一条会话。归档的没有输入框。
 */
export function ChannelView({ channel, definition }: { channel: Channel; definition: BotDefinitionSummary | null }) {
  const go = useShell((s) => s.go);
  const items = useTimelineItems(channel.conversationId);
  const away = useAwayAndSeen(channel);
  useOlderTasks(channel.id, items);
  // 回复一张线程卡（BOT-EX-09）：下一条消息带上卡片的 id，协调者把原文转给那条任务的线程。
  const [replyTo, setReplyTo] = useScopedState<{ itemId: Id; workItemId: Id } | null>(channel.id, null);
  // 回复一件任务时，输入框里选的是那件任务用哪个；话还是经协调者转过去，能不能发看协调者。
  const replyItem = useWorkItem(replyTo?.workItemId ?? null) ?? null;
  const taskPick = useTaskPick(replyItem, channel);
  const coordinator = useCoordinatorPick({ channel, definition, started: items.length > 0 }) ?? PENDING_AGENT;
  const botAgent = replyTo && taskPick ? { ...coordinator, picker: taskPick.picker } : coordinator;
  const firstUnread = away.summary?.firstUnreadItemId ?? null;
  const messageExtras = useBotMessageExtras();
  const extras = useMemo(
    () => ({
      unread: away.firstUnread
        ? {
            itemId: away.firstUnread,
            node: (
              <div className={unreadLine} role="separator" aria-label={C.away.newMessages}>
                <span className={unreadRule} />
                <span>{C.away.newMessages}</span>
                <span className={unreadRule} />
              </div>
            ),
          }
        : null,
      ...messageExtras,
      reply: (itemId: Id, workItemId: Id) => {
        setReplyTo({ itemId, workItemId });
        focusComposer(channel.conversationId);
      },
    }),
    [away.firstUnread, messageExtras, channel.conversationId],
  );
  const banners: ReactNode[] = [];

  if (away.summary)
    banners.push(
      <div key="away" className={banner} role="status">
        <AwayBanner summary={away.summary} onOpen={(row) => go({ tab: 'bot', channelId: channel.id, workItemId: row.id, view: 'channel' })} />
        {firstUnread ? (
          <Button size="S" variant="secondary" onPress={() => away.jump(firstUnread)}>
            {C.away.jump}
          </Button>
        ) : null}
        <Button size="S" variant="secondary" fillStyle="outline" onPress={away.dismiss}>
          {C.away.dismiss}
        </Button>
      </div>,
    );

  return (
    <section className={column} aria-label={channel.name}>
      {banners}
      <BotTimeline channelId={channel.id} extras={extras}>
        <ConversationView
          conversationId={channel.conversationId}
          placeholder={B.composer.placeholder}
          empty={
            <div className={introFill}>
              <BotIntro channel={channel} definition={definition} draftKey={channel.conversationId} />
            </div>
          }
          botAgent={botAgent}
          {...(channel.archived ? { composer: <ArchivedBar channel={channel} /> } : {})}
          aboveComposer={
            channel.archived ? null : (
              <>
                {coordinator.issue ? <CoordinatorBar issue={coordinator.issue} target={{ channelId: channel.id }} agents={channel.agents} /> : null}
                {replyTo ? <ReplyTarget workItemId={replyTo.workItemId} onCancel={() => setReplyTo(null)} /> : null}
                <SuggestionChips conversationId={channel.conversationId} items={items} disabled={!!coordinator.issue} />
              </>
            )
          }
          reply={
            replyTo
              ? {
                  itemId: replyTo.itemId,
                  onSent: () => {
                    setReplyTo(null);
                    ToastQueue.neutral(B.task.passedOn, { timeout: 3000 });
                  },
                }
              : null
          }
        />
      </BotTimeline>
    </section>
  );
}
