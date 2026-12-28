import { useState } from 'react';
import { BOT_LIMITS, nextScheduleRun, type Id, type TimelineItem, type WorkItem, type WorkItemOwner } from '@baocut/protocol';
import { ActionButton, Button, ButtonGroup, SegmentedControl, SegmentedControlItem, Text, TextField } from '@react-spectrum/s2';
import Edit from '@react-spectrum/s2/icons/Edit';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { ACCESS_MODE_LABEL } from '../../../copy.ts';
import { SCHEDULE_COPY } from '../../agent-schedule/schedule-copy.ts';
import { describeCadence, whenLabel } from '../../../model/agent-schedule.ts';
import { useChannel } from '../../../state/channels-store.ts';
import { useShell } from '../../../state/shell-store.ts';
import { useWorkItem } from '../../../state/work-items-store.ts';
import { useNow } from '../../use-now.ts';
import { transitionWorkItem, useBotCall } from '../bot-actions.ts';
import { BOT_COPY as C } from '../bot-copy.ts';
import { BotDefinitionCard, BotDraftCard } from './bot-proposal.tsx';
import { EvidenceLinks } from './evidence-links.tsx';
import { card } from './work-item-ref-card.tsx';

type Proposal = Extract<TimelineItem, { kind: 'proposal' }>;

const box = style({ display: 'flex', flexDirection: 'column', gap: 8, flexGrow: 1, minWidth: 0 });
const heading = style({ font: 'ui', fontWeight: 'bold', color: 'gray-900' });
const fact = style({ margin: 0, font: 'ui-sm', color: 'gray-800', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
const factMuted = style({ margin: 0, font: 'ui-sm', color: 'gray-600' });
const settled = style({ display: 'flex', alignItems: 'center', gap: 8, font: 'ui-sm', color: 'gray-700' });
const suggestionRow = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  flexWrap: 'wrap',
  paddingY: 4,
  borderTopWidth: { default: 1, ':first-child': 0 },
  borderXWidth: 0,
  borderBottomWidth: 0,
  borderStyle: 'solid',
  borderColor: 'gray-100',
});
const suggestionText = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, flexBasis: 200, minWidth: 0 });
const suggestionTitle = style({ font: 'ui', color: 'gray-900' });
const suggestionReason = style({ font: 'ui-xs', color: 'gray-600' });
const controls = style({ display: 'flex', flexDirection: 'column', gap: 8, flexBasis: '[100%]', minWidth: 0 });
const controlRow = style({ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' });

/**
 * 智能体提出、等用户点的卡片：新 bot 的草稿、内置的就能做（bot-proposal.tsx）、周期任务、建议任务。前三种走
 * `bot.proposals.respond`，处理过就缩成一行；建议任务每行「现在做」「加入」「忽略」走 `workItems.transition`。
 */
export function ProposalCard({ item, conversationId, channelId }: { item: Proposal; conversationId: Id; channelId: Id | null }) {
  const { proposal } = item;
  // 归档的 bot 只能看：卡还在，按钮收起
  const locked = !!useChannel(channelId)?.archived;
  if (proposal.type === 'suggestions') {
    return (
      <div className={card} data-find-item={item.id}>
        <div className={box}>
          <span className={heading}>{C.proposal.suggestionsTitle}</span>
          <div role="list">
            {proposal.workItemIds.map((id) => (
              <SuggestionRow key={id} workItemId={id} channelId={channelId} />
            ))}
          </div>
        </div>
      </div>
    );
  }
  if (proposal.type === 'channel') return <BotDraftCard item={item} proposal={proposal} conversationId={conversationId} locked={locked} />;
  if (proposal.type === 'definition') return <BotDefinitionCard item={item} proposal={proposal} conversationId={conversationId} locked={locked} />;
  return <ScheduleCard item={item} proposal={proposal} conversationId={conversationId} />;
}

function ScheduleCard({ item, proposal, conversationId }: { item: Proposal; proposal: Extract<Proposal['proposal'], { type: 'schedule' }>; conversationId: Id }) {
  const call = useBotCall();
  const [pending, setPending] = useState<'accept' | 'decline' | null>(null);
  const now = useNow(60_000);
  const respond = async (accept: boolean) => {
    setPending(accept ? 'accept' : 'decline');
    await call('bot.proposals.respond', { conversationId, itemId: item.id, accept });
    setPending(null);
  };
  if (item.status !== 'pending') {
    const word = item.status === 'accepted' ? C.proposal.created : item.status === 'declined' ? C.proposal.dismissed : C.proposal.stale;
    return (
      <div className={settled} data-find-item={item.id}>
        <span>{`${C.proposal.scheduleTitle} · ${proposal.name} · ${word}`}</span>
      </div>
    );
  }
  return (
    <div className={card} data-find-item={item.id}>
      <div className={box}>
        <span className={heading}>{C.proposal.scheduleTitle}</span>
        <p className={fact}>{proposal.name}</p>
        <p className={factMuted}>{describeCadence(proposal.cadence)}</p>
        <p className={factMuted}>{SCHEDULE_COPY.statusNext(whenLabel(nextScheduleRun(proposal.cadence, now), now))}</p>
        <p className={factMuted}>{C.proposal.each(proposal.template.title)}</p>
        {proposal.accessMode ? <p className={factMuted}>{C.proposal.access(ACCESS_MODE_LABEL[proposal.accessMode])}</p> : null}
        <ButtonGroup>
          <Button variant="accent" size="S" isPending={pending === 'accept'} isDisabled={!!pending} onPress={() => void respond(true)}>
            {C.proposal.create}
          </Button>
          <Button variant="secondary" size="S" isPending={pending === 'decline'} isDisabled={!!pending} onPress={() => void respond(false)}>
            {C.proposal.dismiss}
          </Button>
        </ButtonGroup>
      </div>
    </div>
  );
}

/** 建议卡的一行：还是建议时给三个按钮，采纳或忽略后写结果（需求 §11.4「采纳后该行变成…『已加入接下来』」）。 */
function SuggestionRow({ workItemId, channelId }: { workItemId: Id; channelId: Id | null }) {
  const item = useWorkItem(workItemId);
  const call = useBotCall();
  const go = useShell((s) => s.go);
  const [pending, setPending] = useState(false);
  if (!item) {
    return (
      <div className={suggestionRow} role="listitem">
        <span className={factMuted}>{C.proposal.suggestionMissing}</span>
      </div>
    );
  }
  const run = async (fn: () => Promise<unknown>) => {
    setPending(true);
    await fn();
    setPending(false);
  };
  return (
    <div className={suggestionRow} role="listitem">
      <div className={suggestionText}>
        <span className={suggestionTitle}>{item.title}</span>
        {item.suggestion?.reason ? <span className={suggestionReason}>{item.suggestion.reason}</span> : null}
      </div>
      {item.status === 'suggested' ? (
        <SuggestionButtons item={item} pending={pending} run={run} call={call} />
      ) : (
        <span className={settled}>
          <span>{settledWord(item)}</span>
          {item.status === 'active' ? (
            <ActionButton isQuiet size="S" onPress={() => go({ tab: 'bot', channelId: item.channelId ?? channelId, workItemId: item.id, view: 'channel' })}>
              <OpenIn />
              <Text>{C.card.open}</Text>
            </ActionButton>
          ) : null}
        </span>
      )}
    </div>
  );
}

/**
 * 建议的处理（BOT-MK-04）：依据链接、归属（默认取建议里的，通常交给智能体，可切成我来做）、采纳前可改标题，
 * 再「现在做」「加入」「忽略」。归属是我来做时没有「现在做」（Runtime 不给用户自己的任务开线程）。
 * Make 面板的建议大卡用自己右上角的 ✕ 忽略（`dismiss={false}`），「现在做」用 accent（`accent`）。
 */
export function SuggestionButtons({
  item,
  pending,
  run,
  call,
  dismiss = true,
  accent = false,
}: {
  item: WorkItem;
  pending: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  call: ReturnType<typeof useBotCall>;
  dismiss?: boolean;
  accent?: boolean;
}) {
  const [owner, setOwner] = useState<WorkItemOwner>(item.suggestion?.owner ?? item.owner);
  const [title, setTitle] = useState<string | null>(null);
  const edited = title?.trim() && title.trim() !== item.title ? title.trim() : undefined;
  const accept = (start: boolean) =>
    void run(() => transitionWorkItem(call, item.id, { type: 'accept', start, owner, ...(edited ? { title: edited } : {}) }));
  return (
    <div className={controls}>
      {title !== null ? (
        <TextField label={C.panel.taskTitle} value={title} onChange={setTitle} maxLength={BOT_LIMITS.title} isRequired autoFocus />
      ) : null}
      <EvidenceLinks refs={item.suggestion?.evidence ?? []} />
      <div className={controlRow}>
        <SegmentedControl aria-label={C.panel.owner} selectedKey={owner} onSelectionChange={(key) => setOwner(key as WorkItemOwner)}>
          <SegmentedControlItem id="agent">{C.panel.ownerAgent}</SegmentedControlItem>
          <SegmentedControlItem id="user">{C.panel.ownerUser}</SegmentedControlItem>
        </SegmentedControl>
        {title === null ? (
          <ActionButton isQuiet size="S" aria-label={C.proposal.editTitle} isDisabled={pending} onPress={() => setTitle(item.title)}>
            <Edit />
          </ActionButton>
        ) : null}
      </div>
      <ButtonGroup>
        {owner === 'agent' ? (
          <Button variant={accent ? 'accent' : 'secondary'} size="S" isDisabled={pending || title?.trim() === ''} onPress={() => accept(true)}>
            {C.proposal.doNow}
          </Button>
        ) : null}
        <Button variant="secondary" size="S" isDisabled={pending || title?.trim() === ''} onPress={() => accept(false)}>
          {C.proposal.add}
        </Button>
        {dismiss ? (
          <Button variant="secondary" fillStyle="outline" size="S" isDisabled={pending} onPress={() => void run(() => transitionWorkItem(call, item.id, { type: 'dismiss' }))}>
            {C.proposal.dismiss}
          </Button>
        ) : null}
      </ButtonGroup>
    </div>
  );
}

function settledWord(item: WorkItem): string {
  if (item.status === 'upNext' || item.status === 'scheduled') return C.proposal.added;
  if (item.status === 'active') return C.proposal.started;
  if (item.status === 'resolved' && item.resolution?.kind !== 'done') return C.proposal.dismissed;
  return C.status.done;
}
