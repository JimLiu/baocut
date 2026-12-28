import type { BotReadiness, Id, WorkItem } from '@baocut/protocol';
import { ActionButton, Button, ProgressCircle, ToastQueue } from '@react-spectrum/s2';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { describeCadence, resumable, scheduleStatus } from '../../model/agent-schedule.ts';
import { stopActions, substitutedParts, taskSteps } from '../../model/bots.ts';
import { useConversationMeta } from '../../state/directory-store.ts';
import { useChannel } from '../../state/channels-store.ts';
import { useTasks } from '../../state/tasks-store.ts';
import { useNow } from '../use-now.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { RecordingCard } from '../recording/recording-card.tsx';
import { describeParts, useBotAgentEnv } from './bot-agents.ts';
import { errorText, transitionWorkItem, useBotCall } from './bot-actions.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { openBotSettings } from './bot-editor.tsx';
import { useFixNeed } from './bot-needs.tsx';
import { useBotReadiness } from './bot-readiness.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

// 任务卡与任务详情共用的几块（docs/design/bots §11.3）：步骤、停下时能点的、录制卡、换过模型时实际用的那个。

const list = style({ display: 'flex', flexDirection: 'column', gap: 4, margin: 0, padding: 0, listStyleType: 'none', font: 'ui-sm' });
const row = style({
  display: 'flex',
  alignItems: 'start',
  gap: 8,
  minWidth: 0,
  overflowWrap: 'anywhere',
  color: { default: 'gray-800', isActive: 'gray-900', isPending: 'gray-600' },
  fontWeight: { default: 'normal', isActive: 'medium' },
});
const mark = style({ display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, size: 16 });
const dot = style({ size: 8, boxSizing: 'border-box', borderWidth: 1, borderStyle: 'solid', borderColor: { default: 'gray-400', isActive: 'gray-800' }, borderRadius: 'full' });
const result = style({ marginStart: 8, color: 'gray-600', fontWeight: 'normal' });
const buttons = style({ display: 'flex', flexWrap: 'wrap', gap: 8 });
const note = style({ font: 'ui-sm', color: 'gray-700' });
const scheduleRow = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 });
const doneIcon = iconStyle({ size: 'XS', color: 'positive' });

/** 步骤：做完的打勾并写结果，正在做的转圈，没做的空心点。做完的只留最近 `last` 条，更早的收成一行。 */
export function TaskSteps({ item, last }: { item: WorkItem; last?: number }) {
  const { rows, hidden } = taskSteps(item, last);
  const working = item.status === 'active' && item.active?.state === 'working';
  return (
    <ol className={list} aria-label={C.detail.steps}>
      {hidden ? <li className={row({ isPending: true })}>{B.task.earlierSteps(hidden)}</li> : null}
      {rows.map((step, index) => (
        <li key={`${index}:${step.text}`} className={row({ isActive: step.state === 'active', isPending: step.state === 'pending' })}>
          <span className={mark}>
            {step.state === 'done' ? (
              <Checkmark aria-label={C.status.done} styles={doneIcon} />
            ) : step.state === 'active' && working ? (
              <ProgressCircle size="S" isIndeterminate aria-label={C.status.working} />
            ) : (
              <span className={dot({ isActive: step.state === 'active' })} />
            )}
          </span>
          <span>
            {step.text}
            {step.result ? <span className={result}>{step.result}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * 停下的任务能点的事（§4.5、§10.3、§10.4）：智能体用不了就去改 bot 设置或重试；换好了、用户叫停的、录屏没录成的接着做；
 * 等着用户时这个 bot 还缺的准备项各一个按钮。都没有时不占位置。
 */
export function TaskFix({ item }: { item: WorkItem }) {
  const call = useBotCall();
  const fix = useFixNeed();
  const acts = stopActions(item);
  const { readiness } = useBotReadiness(acts.needs ? { channelId: item.channelId } : null, item.updatedAt);
  const missing: BotReadiness['items'] = acts.needs ? (readiness?.items ?? []).filter((need) => need.state === 'missing' && need.action) : [];
  if (!acts.settings && !acts.resume && !missing.length) return null;
  const resume = () => void transitionWorkItem(call, item.id, { type: 'unblocked', cause: 'user' });
  return (
    <div className={buttons}>
      {missing.map((need) => (
        <Button key={need.kind} size="S" variant="accent" onPress={() => fix(need)}>
          {B.need.fix[need.action!]}
        </Button>
      ))}
      {acts.settings ? (
        <Button size="S" variant="accent" onPress={() => openBotSettings(item.channelId, acts.settings!)}>
          {B.action.openSettings}
        </Button>
      ) : null}
      {acts.resume ? (
        <Button size="S" variant={acts.resume === 'ready' ? 'accent' : 'secondary'} onPress={resume}>
          {acts.resume === 'retry' ? B.action.retry : B.task.continue}
        </Button>
      ) : null}
    </div>
  );
}

const recordHint = style({ margin: 0, font: 'ui-sm', color: 'gray-700' });

/**
 * 等用户录屏时的录制卡（§10.4）：与普通会话里的是同一张。录完、丢弃后问题没了，卡也跟着没了。
 * 浏览器录不了这台电脑的屏幕，也看不到录制的状态：只说去桌面应用里录。
 */
export function TaskRecording({ item }: { item: WorkItem }) {
  const { host } = useRuntime();
  const recordingId = item.question?.recordingId;
  if (!recordingId || !item.threadId) return null;
  if (host.platform === 'web') return <p className={recordHint}>{B.task.recordOnDesktop}</p>;
  return <RecordingCard recordingId={recordingId} conversationId={item.threadId} />;
}

/** 默认的模型用不了、改用推荐的时，写明这件实际用的（§4.5）。 */
export function TaskModelNote({ item }: { item: WorkItem }) {
  const env = useBotAgentEnv();
  const channel = useChannel(item.channelId);
  const thread = useConversationMeta(item.threadId);
  const parts = env && channel ? substitutedParts(item, thread, channel.agents?.threads, env) : null;
  return parts ? <span className={note}>{B.task.substituted(describeParts(env!, parts))}</span> : null;
}

/** 暂停或恢复一条周期任务；不成时提示原因。 */
export const pauseSchedule = (runtime: ReturnType<typeof useRuntime>, scheduleId: Id, paused: boolean): Promise<unknown> =>
  runtime.updateSchedule({ scheduleId, paused }).catch((error: unknown) => ToastQueue.negative(C.common.failed(errorText(error)), { timeout: 5000 }));

/** 定时建的任务：多久重复一次、下一次什么时候，就地暂停或恢复那条定时（docs/design/bots §16 迁移）。 */
export function TaskSchedule({ item }: { item: WorkItem }) {
  const runtime = useRuntime();
  const now = useNow(60_000);
  const id = item.source.kind === 'schedule' ? item.source.scheduleId : undefined;
  const schedule = useTasks((s) => (id ? s.schedules.find((x) => x.id === id) : undefined));
  if (!schedule) return null;
  const active = schedule.status === 'active';
  const canResume = resumable(schedule, undefined, true);
  return (
    <div className={scheduleRow}>
      <span className={note}>{`${B.task.repeats(describeCadence(schedule.cadence))} · ${scheduleStatus(schedule, now).label}`}</span>
      {active || canResume ? (
        <ActionButton size="S" onPress={() => void pauseSchedule(runtime, schedule.id, active)}>
          {active ? B.task.pauseRepeats : B.task.resumeRepeats}
        </ActionButton>
      ) : null}
    </div>
  );
}
