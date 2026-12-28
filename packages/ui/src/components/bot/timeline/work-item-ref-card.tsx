import { batchLanguage, batchMates, batchReady, type Id, type WorkItem } from '@baocut/protocol';
import { ActionButton, Text, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import Comment from '@react-spectrum/s2/icons/Comment';
import OpenIn from '@react-spectrum/s2/icons/OpenIn';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { opensAsTab, outputKey } from '../../../model/bot.ts';
import { useShell } from '../../../state/shell-store.ts';
import { useChannelWorkItems, useWorkItem, useWorkItemsLoaded } from '../../../state/work-items-store.ts';
import { useBotCall, useNextLine } from '../bot-actions.ts';
import { BOT_COPY as C } from '../bot-copy.ts';
import { BotOutputLink } from '../bot-output-link.tsx';
import { BOTS_COPY as B } from '../bots-copy.ts';
import { StatusIcon, StatusLabel } from '../status-badge.tsx';
import { TaskFix, TaskModelNote, TaskRecording, TaskSteps } from '../task-parts.tsx';
import { workItemStatus } from '../work-item-status.ts';

/** Bot 的消息流里智能体消息不画头像（需求 §11.4），卡片与气泡左边对齐。 */
export const card = style({
  display: 'flex',
  alignItems: 'start',
  gap: 12,
  paddingX: 12,
  paddingY: 8,
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'gray-200',
  borderRadius: 'lg',
  backgroundColor: 'gray-25',
  minWidth: 0,
});
const body = style({ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, minWidth: 0 });
const head = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 });
const titleRow = style({ display: 'flex', alignItems: 'center', gap: 8, flexGrow: 1, minWidth: 0 });
const title = style({
  font: 'ui',
  fontWeight: 'medium',
  color: 'gray-900',
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
  minWidth: 0,
  textDecoration: { default: 'none', isStruck: 'line-through' },
});
const next = style({
  font: 'ui-sm',
  color: { default: 'gray-700', isStopped: 'orange-900' },
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: { default: 'nowrap', isStopped: 'normal' },
});
const extra = style({ display: { default: 'flex', ':empty': 'none' }, flexDirection: 'column', gap: 8, marginTop: 8, minWidth: 0 });
const outputs = style({ display: 'flex', flexDirection: 'column', gap: 4, maxWidth: 420 });
/** 卡片窄时只留图标，名字在 aria-label 与悬停提示里。 */
const cardBox = style({ containerType: 'inline-size' });
const label = style({ display: { default: 'none', '@container (min-width: 480px)': 'inline' } });
const actions = style({ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 });
const muted = style({ font: 'ui-sm', color: 'gray-600' });
const batchBody = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0 });
const batchRow = style({ display: 'flex', alignItems: 'start', gap: 12, paddingY: 8, borderTopWidth: 1, borderStyle: 'solid', borderColor: 'gray-200', borderBottomWidth: 0, borderStartWidth: 0, borderEndWidth: 0, minWidth: 0 });
const batchHead = style({ display: 'flex', alignItems: 'center', gap: 8, paddingBottom: 8, minWidth: 0 });
const count = style({ font: 'ui-sm', color: 'gray-700', flexShrink: 0 });

/** 卡片里显示的做完的步骤：更早的收成一行，全部的在任务详情里。 */
const CARD_STEPS_DONE = 4;

interface CardProps {
  workItemId: Id;
  channelId: Id | null;
  /** 「回复」哪一件：一批几种语言的卡片里每种语言各有一个。 */
  onReply?: ((workItemId: Id) => void) | null;
}

/** 对话里一件任务的占位；同一批几种语言的几件（BOT-VE-09）合成一张进度卡。 */
export function WorkItemRefCard({ workItemId, channelId, onReply = null }: CardProps) {
  const item = useWorkItem(workItemId);
  const items = useChannelWorkItems(channelId);
  const batch = item?.batch ? [item, ...batchMates(item, items)].sort((a, b) => a.batch!.index - b.batch!.index) : [];
  if (batch.length < 2) return <TaskCard workItemId={workItemId} channelId={channelId} onReply={onReply && (() => onReply(workItemId))} />;
  // 一批只画一张，画在还在的第一件的位置上。
  return batch[0]!.id === workItemId ? <BatchCard items={batch} onReply={onReply} /> : null;
}

/**
 * 任务卡（§11.3）：对话里一件任务的占位，标题、状态与下面的内容实时读任务。没做完显示步骤，停下时写原因并给能点的按钮，
 * 等用户录屏时画录制卡；「打开」在右栏打开任务详情，「回复」把下一句话带给这件任务。读屏读出「任务名，状态，下一步」。
 */
function TaskCard({ workItemId, channelId, onReply }: { workItemId: Id; channelId: Id | null; onReply: (() => void) | null }) {
  const item = useWorkItem(workItemId);
  const loaded = useWorkItemsLoaded(channelId);
  const line = useNextLine(item);
  if (!item) {
    const missing = loaded ? B.task.gone : C.card.missing;
    return (
      <div className={card} role="group" aria-label={missing}>
        <div className={body}>
          <span className={muted}>{missing}</span>
        </div>
      </div>
    );
  }
  return (
    <div className={cardBox}>
      <div className={card} role="group" aria-label={C.card.label(item.title, workItemStatus(item).label, line)} data-work-item={item.id}>
        <TaskRow item={item} name={item.title} line={line} onReply={onReply} />
      </div>
    </div>
  );
}

/** 卡片里一件任务：状态、名字、动作、下一步，下面是步骤、录制、产物与修复。 */
function TaskRow({ item, name, line, onReply }: { item: WorkItem; name: string; line: string | null; onReply: (() => void) | null }) {
  const go = useShell((s) => s.go);
  const call = useBotCall();
  const open = (output?: string) =>
    go({ tab: 'bot', channelId: item.channelId, workItemId: item.id, view: 'channel', ...(output === undefined ? {} : { output }) });
  const status = workItemStatus(item);
  const active = item.status === 'active' && item.owner === 'agent';
  const stopped = active && item.active?.state === 'blocked';
  // 「停止」只在它正做着时给：待你审阅、等你回答时没有在跑的可停。
  const working = active && item.active?.state === 'working';
  const steps = active && item.finishedSteps.length + item.steps.length > 1;
  // 有步骤时正在做的那一步已经看得见，不再写一遍。
  const note = !steps || stopped || item.question ? line : null;
  return (
    <>
      <StatusIcon statusKey={status.key} />
      <div className={body}>
        <div className={head}>
          <div className={titleRow}>
            <span className={title({ isStruck: status.strike })} title={item.title}>
              {name}
            </span>
            <StatusLabel statusKey={status.key} />
          </div>
          <div className={actions}>
            {working ? <CardAction icon={StopProcessing} name={C.card.stop} onPress={() => void call('workItems.stop', { id: item.id })} /> : null}
            {onReply ? <CardAction icon={Comment} name={C.card.reply} onPress={onReply} /> : null}
            <CardAction icon={OpenIn} name={C.card.open} onPress={() => open()} />
          </div>
        </div>
        {note ? <span className={next({ isStopped: stopped })}>{note}</span> : null}
        <CardExtras item={item} steps={steps} onOpenOutput={open} />
      </div>
    </>
  );
}

/**
 * 多语言批量的进度卡（BOT-VE-09）：一个源视频要的几种语言合成一张，卡头写做好了几种，每种语言一行，
 * 各有自己的状态、动作与成果——成果全部列出，不折叠。
 */
function BatchCard({ items, onReply }: { items: readonly WorkItem[]; onReply: ((workItemId: Id) => void) | null }) {
  const { title: name } = items[0]!.batch!;
  const ready = C.card.batchReady(batchReady(items), items.length);
  return (
    <div className={cardBox}>
      <div className={card} role="group" aria-label={`${name}, ${ready}`}>
        <div className={batchBody}>
          <div className={batchHead}>
            <span className={title({ isStruck: false })} title={name}>
              {name}
            </span>
            <span className={count}>{ready}</span>
          </div>
          {items.map((item) => (
            <BatchRow key={item.id} item={item} onReply={onReply && (() => onReply(item.id))} />
          ))}
        </div>
      </div>
    </div>
  );
}

function BatchRow({ item, onReply }: { item: WorkItem; onReply: (() => void) | null }) {
  const line = useNextLine(item);
  return (
    <div className={batchRow} role="group" aria-label={C.card.label(item.title, workItemStatus(item).label, line)} data-work-item={item.id}>
      <TaskRow item={item} name={batchLanguage(item.batch!.language)} line={line} onReply={onReply} />
    </div>
  );
}

function CardAction({ icon: Icon, name, onPress }: { icon: typeof OpenIn; name: string; onPress: () => void }) {
  return (
    <TooltipTrigger>
      <ActionButton isQuiet size="S" aria-label={name} onPress={onPress}>
        <Icon />
        <Text>
          <span className={label}>{name}</span>
        </Text>
      </ActionButton>
      <Tooltip>{name}</Tooltip>
    </TooltipTrigger>
  );
}

function CardExtras({ item, steps, onOpenOutput }: { item: WorkItem; steps: boolean; onOpenOutput: (output: string) => void }) {
  return (
    <div className={extra}>
      {steps ? <TaskSteps item={item} last={CARD_STEPS_DONE} /> : null}
      <TaskRecording item={item} />
      {item.outputs.length ? (
        <div className={outputs}>
          {item.outputs.map((ref, index) => (
            <BotOutputLink key={`${outputKey(ref)}:${index}`} card output={ref} onOpen={opensAsTab(ref) ? () => onOpenOutput(outputKey(ref)) : undefined} />
          ))}
        </div>
      ) : null}
      <TaskModelNote item={item} />
      <TaskFix item={item} />
    </div>
  );
}
