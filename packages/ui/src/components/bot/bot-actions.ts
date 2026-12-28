import { useCallback, useState } from 'react';
import {
  RpcError,
  batchWaitsFor,
  newId,
  questionAnswerRoute,
  type BotAgents,
  type Id,
  type RpcMethod,
  type RpcParams,
  type RpcResult,
  type SuggestionChip,
  type TimelineItem,
  type UserWorkItemEvent,
  type WorkItem,
  type WorkItemQuestion,
} from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import { sendFailureMessage } from '../../model/agent-skills.ts';
import { enqueueMessage } from '../../model/message-queue.ts';
import { chipAction } from '../../model/bot.ts';
import { useRuntime } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import { useShell } from '../../state/shell-store.ts';
import { useTimeline } from '../../state/timeline-store.ts';
import { findWorkItem, useWorkItems } from '../../state/work-items-store.ts';
import { focusPromptEnd } from '../focus-prompt.ts';
import { BOT_COPY as C } from './bot-copy.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

/**
 * Bot 页的命令（docs/design/bot-mode 技术方案 §16.1）：都是公共 RPC，界面不做乐观修改，结果经 `channels` 与
 * `work-items:<id>` 主题回来。失败时弹一句、返回 null，调用方不用各自 try。
 */
export function useBotCall() {
  const runtime = useRuntime();
  return useCallback(
    async <M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResult<M> | null> => {
      try {
        return await runtime.client.request(method, params);
      } catch (error) {
        ToastQueue.negative(C.common.failed(errorText(error)), { timeout: 5000 });
        return null;
      }
    },
    [runtime],
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isConflict(error: unknown): error is RpcError {
  return error instanceof RpcError && error.code === 'conflict';
}

/** 用户能对任务发的状态事件（`workItems.transition`）。 */
export function transitionWorkItem(call: ReturnType<typeof useBotCall>, id: Id, event: UserWorkItemEvent) {
  return call('workItems.transition', { id, event });
}

/** 把光标放进某条会话的输入框（「其他…」提示、起手提示填入后）。 */
export function focusComposer(conversationId: Id): void {
  // 草稿刚换过时输入框要等这次渲染完才拿到新值，放到下一帧。
  requestAnimationFrame(() => focusPromptEnd(document.querySelector(`[data-composer="${CSS.escape(conversationId)}"]`)));
}

/**
 * 点提示芯片（技术方案 §12.4）：`send` 发出完整的句子并带上 `via: 'suggestion'` 与芯片 id（Runtime 核验它还开着，
 * 过时的拒绝并提示）；`fill` 只填进输入框；`focus`（「其他…」）只把光标放进输入框。
 */
export async function pressChip(runtime: RuntimeSession, conversationId: Id, chip: SuggestionChip): Promise<void> {
  const action = chipAction(chip);
  if (action !== 'send') {
    if (action === 'fill') useShell.getState().setDraft(conversationId, chip.text);
    focusComposer(conversationId);
    return;
  }
  try {
    await runtime.client.request('conversations.send', {
      conversationId,
      text: chip.text,
      commandId: newId('cmd'),
      via: 'suggestion',
      suggestionChipId: chip.id,
    });
  } catch (error) {
    ToastQueue.negative(isConflict(error) ? C.chips.stale : C.common.failed(errorText(error)), { timeout: 5000 });
  }
}

/**
 * 替用户在 bot 的对话里说一句（「添加 bot」页、内置提议的「还是新建一个」）：正忙就排在后面，等这一轮结束再发，不丢。
 * 没发成弹一句、返回 false。
 */
export async function sayInBot(runtime: RuntimeSession, conversationId: Id, text: string, options: { newBotAgents?: BotAgents } = {}): Promise<boolean> {
  try {
    await runtime.send(conversationId, text, undefined, undefined, undefined, undefined, undefined, options);
  } catch (error) {
    if (!(error instanceof RpcError && error.code === 'busy')) {
      ToastQueue.negative(sendFailureMessage(error), { timeout: 5000 });
      return false;
    }
    const message = { id: newId('queue'), text, attachments: [], ...options, queuedAt: new Date().toISOString() };
    useShell.getState().setQueue(conversationId, (queue) => enqueueMessage(queue, message));
  }
  return true;
}

type ApprovalItem = Extract<TimelineItem, { kind: 'approval' }>;

/** 线程会话里这次审批或提问的条目（线程的时间线订着时才有）。 */
export function findApproval(conversationId: Id | null, approvalId: Id): ApprovalItem | undefined {
  if (!conversationId) return undefined;
  const items = useTimeline.getState().byConversationId[conversationId]?.items ?? [];
  return items.find((item): item is ApprovalItem => item.kind === 'approval' && item.approvalId === approvalId);
}

/**
 * 回答任务上「等你的问题」的第 `index` 个选项（需求 §11.6、BOT-CH-11）：问题来自提问卡时走 `agents.answerQuestion`
 * （与在卡片上选一样）；来自报告的问题没有卡片，把选项原话作为一条消息发给线程（`via: 'notification'`：不是在对话里亲手打的）；
 * Runtime 自己问的「继续还是停止」走 `workItems.transition`（unblocked）或 `workItems.stop`。没有线程的（用户自己的任务）不在这里答。
 */
export async function answerWorkItemQuestion(
  runtime: RuntimeSession,
  item: Pick<WorkItem, 'id' | 'threadId'>,
  question: WorkItemQuestion,
  index: number,
): Promise<boolean> {
  const option = question.options[index];
  const threadId = item.threadId;
  if (!option || !threadId) return false;
  try {
    // Runtime 自己问的（卡住、要你在场）走状态转换：「继续」是 unblocked，「停止」停掉任务，不当成一条消息发给线程。
    const route = questionAnswerRoute(question, index);
    if (route === 'continue' || route === 'stop') {
      if (route === 'continue') await runtime.client.request('workItems.transition', { id: item.id, event: { type: 'unblocked', cause: 'user' } });
      else await runtime.client.request('workItems.stop', { id: item.id });
      ToastQueue.positive(C.detail.answered, { timeout: 3000 });
      return true;
    }
    // 提问卡推出的问题带着那一问的 id：线程的时间线没订着（没打开过线程）也能直接作答；旧记录没有时再看缓存的提问卡。
    const approval = question.approvalId && !question.questionId ? findApproval(threadId, question.approvalId) : undefined;
    const askedId = question.questionId ?? (approval?.request.kind === 'question' ? approval.request.questions[0]?.id : undefined);
    if (question.approvalId && askedId) {
      await runtime.answerQuestion(threadId, question.approvalId, { [askedId]: [option.label] });
    } else {
      await runtime.client.request('conversations.send', { conversationId: threadId, text: option.label, commandId: newId('cmd'), via: 'notification' });
    }
    ToastQueue.positive(C.detail.answered, { timeout: 3000 });
    return true;
  } catch (error) {
    ToastQueue.negative(C.common.failed(errorText(error)), { timeout: 5000 });
    return false;
  }
}

/** 授权审批：允许或拒绝（与线程里那张审批卡一样），每件单独确认，没有批量。 */
export async function respondApproval(runtime: RuntimeSession, conversationId: Id, approvalId: Id, allow: boolean): Promise<void> {
  try {
    await runtime.respondToApproval(conversationId, approvalId, allow ? 'accept' : 'decline');
  } catch (error) {
    ToastQueue.negative(C.common.failed(errorText(error)), { timeout: 5000 });
  }
}

/** 一条任务的「下一步」一行（列表行、线程卡）：等你的问题、停下的原因、当前步骤。 */
export function nextLine(item: WorkItem): string | null {
  // Runtime 停下来问「继续还是停止」时，要紧的是为什么停。
  if (item.question && !(item.question.askedBy === 'system' && item.active?.reason)) return item.question.text;
  if (item.status === 'active' && item.active?.reason) return item.active.reason;
  const step = item.steps.find((s) => s.state === 'active') ?? item.steps[0];
  if (step) return step.text;
  if (item.status === 'resolved' && item.outcome) return item.outcome;
  return item.description || null;
}

/** 同 `nextLine`；还没开始、等着别的任务做完的，写在等哪一件（BOT-EX-14）；同一批的别的语言等先做的那件（BOT-VE-09）。 */
export function useNextLine(item: WorkItem | undefined): string | null {
  const waits = item?.status === 'upNext' || (item?.active?.state === 'waitingOnOthers' && !item.active.reason);
  const title = useWorkItems((s) => {
    if (!item || !waits) return null;
    const open = item.dependsOn.map((id) => findWorkItem(s, id)).find((dep) => dep && dep.status !== 'resolved');
    if (open) return open.title;
    const mates = item.status === 'upNext' && item.batch ? s.byChannel[item.channelId]?.items : null;
    return (mates && batchWaitsFor(item, mates)?.title) ?? null;
  });
  if (!item) return null;
  return title && !item.question ? B.task.waitsFor(title) : nextLine(item);
}

/**
 * 只属于一个频道的界面状态（回复目标、「显示更早的」）：`owner` 换了就回到初始值，切频道时不串过去，
 * 切回来也是初始值（快照换过了，之前补进来的不一定还在）。
 */
export function useScopedState<T>(owner: string, initial: T): [T, (next: T) => void] {
  const [state, setState] = useState<{ owner: string; value: T }>({ owner, value: initial });
  // 换了主人就丢掉旧值，换回来也从初始值开始。
  if (state.owner !== owner) setState({ owner, value: initial });
  const value = state.owner === owner ? state.value : initial;
  const set = useCallback((next: T) => setState({ owner, value: next }), [owner]);
  return [value, set];
}
