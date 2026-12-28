import {
  clampOutput,
  nowIso,
  newId,
  refOf,
  type AgentErrorCode,
  type Id,
  type Localized,
  type MessageRef,
  type TaskStatus,
  type TimelineItem,
} from '@baocut/protocol';
import { HarnessRuns as H } from '@baocut/protocol/messages/harness';
import { applyBackgroundWork } from './background-work.ts';
import type { AgentEvent, AgentItem, TurnOutcome } from './driver.ts';
import type { ConversationState } from './conversation-state.ts';

/** 一次执行尝试（Run）在 Runtime 里的易失状态（架构设计 §1.5、D03）。 */
export interface RunContext {
  taskId: Id;
  runGeneration: number;
  turnId: string | null;
  /** 停止屏障已建立：不再批准任何调用（D04）。 */
  stopRequested: boolean;
  /** 用户自己按的停止（不是 Runtime 关闭之类）：停下时不标未读，结果是用户刚刚要的，不用再提醒看一遍。 */
  userStopped?: boolean;
  /**
   * 这一轮里 `session.error` 带来的结构化原因，后到的覆盖先到的。回合失败而结束事件没带原因时用它，
   * 原生进程意外退出时也用它；回合成功结束时不用（带 `willRetry` 的错误可能已经重试成功了）。
   */
  errorCode?: AgentErrorCode | null;
}

/** 投影之后需要 Harness 处理的后续动作。 */
export type ProjectionSignal =
  | { type: 'none' }
  | { type: 'turn-finished'; outcome: TurnOutcome; error: string | Localized | null; errorCode: AgentErrorCode | null }
  | { type: 'approval-blocked'; approvalId: Id }
  | { type: 'session-exited'; error: string | Localized | null };

/**
 * 文字与它的消息引用合成一条 `Localized`（没有引用时照原样）：Driver 事件里分开的 `message` / `messageRef` 经它进条目，
 * 也能作为嵌套参数放进别的文案。
 */
export function withRef(text: string, ref: MessageRef | null | undefined): string | Localized {
  return ref ? { ...refOf(ref), text, toString: () => text } : text;
}

const NONE: ProjectionSignal = { type: 'none' };

/**
 * ConversationProjector（架构设计 §11.3）：把 Driver 事件投影成会话条目。
 * 卡片状态只来自事件，不从模型的自然语言推断。
 */
export function projectAgentEvent(state: ConversationState, run: RunContext | null, event: AgentEvent): ProjectionSignal {
  const taskId = run?.taskId ?? null;
  switch (event.type) {
    case 'turn.started':
      if (run) run.turnId = event.turnId;
      return NONE;

    case 'item.started':
    case 'item.completed': {
      const item = toTimelineItem(state, event.turnId, event.item, itemTaskId(state, event.turnId, event.item, taskId), event.type === 'item.completed');
      if (item) state.upsert(item);
      return NONE;
    }

    case 'subagent.updated': {
      const item = state.item(itemKey(event.turnId, event.itemId));
      if (item?.kind !== 'tool-call' || (item.info && item.info.type !== 'subAgent')) return NONE;
      state.upsert({ ...item, info: { ...(item.info ?? { type: 'subAgent' }), ...event.patch } });
      return NONE;
    }

    case 'item.delta': {
      const key = itemKey(event.turnId, event.itemId);
      if (!state.item(key)) {
        if (event.channel === 'output') return NONE;
        state.upsert({
          kind: event.channel === 'reasoning' ? 'reasoning' : 'agent-message',
          id: key,
          createdAt: nowIso(),
          taskId,
          text: '',
          streaming: true,
        });
      }
      state.append(key, event.channel === 'output' ? 'output' : 'text', event.delta);
      return NONE;
    }

    case 'approval.requested': {
      const blocked = run?.stopRequested === true;
      state.upsert({
        kind: 'approval',
        id: `approval/${event.approvalId}`,
        createdAt: nowIso(),
        taskId,
        approvalId: event.approvalId,
        request: event.request,
        status: blocked ? 'cancelled' : 'pending',
        decidedAt: blocked ? nowIso() : null,
      });
      if (blocked) return { type: 'approval-blocked', approvalId: event.approvalId };
      state.updateConversation({ activity: event.request.kind === 'question' ? 'awaiting-answer' : 'awaiting-approval' });
      return NONE;
    }

    case 'approval.resolved': {
      const item = state.item(`approval/${event.approvalId}`);
      if (item?.kind === 'approval' && item.status === 'pending') {
        state.upsert({ ...item, status: 'cancelled', decidedAt: nowIso() });
        refreshActivity(state);
      }
      return NONE;
    }

    case 'session.warning':
      addNotice(state, taskId, 'warning', withRef(event.message, event.messageRef));
      return NONE;

    case 'todo.updated': {
      // 清单记在正在跑的任务上；没有在跑的任务时（回合之外）不记。只改这一个字段，不动状态与未读。
      const task = taskId ? state.item(taskId) : undefined;
      if (task?.kind === 'task') {
        const { todo: _prior, ...rest } = task;
        state.upsert(event.items.length ? { ...rest, todo: { items: event.items } } : rest);
      }
      return NONE;
    }

    case 'background.updated':
      applyBackgroundWork(state, event.items);
      return NONE;

    case 'context.compacted': {
      const text = H.contextCompacted();
      state.upsert({
        kind: 'notice',
        id: newId('note'),
        createdAt: nowIso(),
        taskId,
        level: 'info',
        text: String(text),
        textRef: refOf(text),
        compaction: true,
      });
      return NONE;
    }

    case 'session.error':
      if (run && event.code) run.errorCode = event.code;
      addNotice(
        state,
        taskId,
        event.willRetry ? 'warning' : 'error',
        event.willRetry ? H.retrying({ message: withRef(event.message, event.messageRef) }) : withRef(event.message, event.messageRef),
      );
      return NONE;

    case 'turn.completed':
      return {
        type: 'turn-finished',
        outcome: event.outcome,
        error: event.error === null ? null : withRef(event.error, event.errorRef),
        errorCode: event.errorCode ?? null,
      };

    case 'session.exited':
      return { type: 'session-exited', error: event.error === null ? null : withRef(event.error, event.errorRef) };
  }
}

/** 结束任务：收起所有未完成的条目，写入任务终态，会话回到空闲或失败。 */
export function finishTask(
  state: ConversationState,
  run: RunContext,
  status: TaskStatus,
  error: string | Localized | null,
  errorCode: AgentErrorCode | null = null,
  providerErrorCode?: string,
): void {
  finishTurnItems(state, run);
  const task = state.item(run.taskId);
  if (task?.kind === 'task') {
    const { errorRef: _stale, errorCode: _code, providerErrorCode: _provider, ...rest } = task;
    state.upsert({
      ...rest,
      status,
      endedAt: nowIso(),
      error: error === null ? null : String(error),
      ...(error !== null && typeof error !== 'string' ? { errorRef: refOf(error) } : {}),
      ...(errorCode ? { errorCode } : {}),
      ...(status === 'failed' && providerErrorCode ? { providerErrorCode } : {}),
    });
  }
  // 结束的任务等用户看过才算读过；正在看这个会话的界面会立刻标为已读。用户自己停下的不改：原来未读的还是未读。
  const unread = status === 'stopped' && run.userStopped ? state.conversation.unread : true;
  state.updateConversation({ activity: status === 'failed' ? 'failed' : 'idle', activeTaskId: null, unread });
}

/** 只收起一轮的条目。还有交付要做时不发布任务终态。 */
export function finishTurnItems(state: ConversationState, run: RunContext): void {
  // 后台子智能体不随回合结束：它和它在跑的步骤留着，等驱动报结束（`subagent.updated`）。前台的随回合一起停下。
  const background = new Set<Id>();
  for (const item of state.items()) {
    if (item.taskId !== run.taskId) continue;
    if (item.kind === 'tool-call' && item.info?.type === 'subAgent' && item.info.state === 'running') {
      if (item.info.background) background.add(item.id);
      else state.upsert({ ...item, info: { ...item.info, state: 'stopped', endedAt: nowIso() } });
    }
  }
  for (const item of state.items()) {
    if (item.taskId !== run.taskId) continue;
    if ((item.kind === 'agent-message' || item.kind === 'reasoning') && item.streaming) {
      state.upsert({ ...item, streaming: false });
    } else if (item.kind === 'tool-call' && item.status === 'running' && !(item.parentId && background.has(item.parentId))) {
      state.upsert({ ...item, status: 'interrupted' });
    } else if (item.kind === 'approval' && item.status === 'pending') {
      state.upsert({ ...item, status: 'cancelled', decidedAt: nowIso() });
    }
  }
}

/**
 * 原生进程没了（会话退出、Runtime 重启）：还记着在跑的子智能体都停下了，它们在跑的步骤记为 interrupted（架构设计 §3.1「子智能体」）。
 * 后台子智能体跑在原生进程里，进程一退出就跟着结束，不会再有结束事件。
 */
export function stopSubagents(state: ConversationState): void {
  const stopped = new Set<Id>();
  for (const item of state.items()) {
    if (item.kind === 'tool-call' && item.info?.type === 'subAgent' && item.info.state === 'running') {
      stopped.add(item.id);
      state.upsert({ ...item, info: { ...item.info, state: 'stopped', endedAt: nowIso() } });
    }
  }
  if (!stopped.size) return;
  for (const item of state.items()) {
    if (item.kind === 'tool-call' && item.status === 'running' && item.parentId && stopped.has(item.parentId)) {
      state.upsert({ ...item, status: 'interrupted' });
    }
  }
}

/**
 * 完成收件箱唤醒智能体接着做一个已完成的任务（架构设计 §7.2）：把任务重新标为进行中，撤掉 `finishTask` 写下的结束时间与原因。
 * 预算、授权与停止都按这个任务算。
 */
export function reopenTask(state: ConversationState, taskId: Id): void {
  const task = state.item(taskId);
  if (task?.kind === 'task') {
    const { errorRef: _ref, errorCode: _code, providerErrorCode: _provider, ...rest } = task;
    state.upsert({ ...rest, status: 'running', endedAt: null, error: null });
  }
  state.updateConversation({ activity: 'running', activeTaskId: taskId });
}

/** 会话的活动状态由条目重新汇总：有待批的审批就是「等待批准」；只剩智能体的提问时是「等你回答」。 */
export function refreshActivity(state: ConversationState): void {
  const conv = state.conversation;
  if (!conv.activeTaskId) return;
  if (conv.activity === 'stopping') return;
  const pending = state.items().filter((i) => i.kind === 'approval' && i.status === 'pending' && i.taskId === conv.activeTaskId);
  const activity =
    pending.length === 0
      ? 'running'
      : pending.some((i) => i.kind === 'approval' && i.request.kind !== 'question')
        ? 'awaiting-approval'
        : 'awaiting-answer';
  if (conv.activity !== activity) state.updateConversation({ activity });
}

/** 会话里的一条提示。BaoCut 自己写的给 `Localized`（带上引用，界面按当前语言重新生成），Agent 的原话给字符串。 */
export function addNotice(state: ConversationState, taskId: Id | null, level: 'info' | 'warning' | 'error', text: string | Localized): void {
  const ref = typeof text === 'string' ? null : refOf(text);
  state.upsert({ kind: 'notice', id: newId('note'), createdAt: nowIso(), taskId, level, text: String(text), ...(ref ? { textRef: ref } : {}) });
}

function itemKey(turnId: string, itemId: string): Id {
  return `${turnId || 'turn'}/${itemId}`;
}

/** Driver 报的一步（`turnId` 那一回合里的 `itemId`）记在哪个任务上；会话里没有这一步时为 null。 */
export function stepTaskId(state: ConversationState, turnId: string, itemId: string): Id | null {
  return state.item(itemKey(turnId, itemId))?.taskId ?? null;
}

/** 会话里最近的一个任务。 */
export function latestTaskId(state: ConversationState): Id | null {
  const items = state.items();
  for (let i = items.length - 1; i >= 0; i--) if (items[i]!.kind === 'task') return items[i]!.id;
  return null;
}

/**
 * 条目记在哪个任务上：子智能体的条目跟着交给它的那一步（后台子智能体的进展可能在那个任务结束之后、甚至下一个任务里才到），
 * 其余的跟着正在跑的任务。
 */
function itemTaskId(state: ConversationState, turnId: string, item: AgentItem, taskId: Id | null): Id | null {
  const parentId = item.kind === 'tool-call' || item.kind === 'agent-message' ? item.parentId : undefined;
  if (!parentId) return taskId;
  const parent = state.item(itemKey(turnId, parentId));
  return parent ? parent.taskId : taskId;
}

function toTimelineItem(
  state: ConversationState,
  turnId: string,
  item: AgentItem,
  taskId: Id | null,
  completed: boolean,
): TimelineItem | null {
  const id = itemKey(turnId, item.id);
  const existing = state.item(id);
  const createdAt = existing?.createdAt ?? nowIso();
  switch (item.kind) {
    case 'agent-message':
    case 'reasoning': {
      if (item.kind === 'agent-message' && item.parentId) {
        // 子智能体说的话：只在完成时整段到达，不流式。
        const prior = existing?.kind === 'subagent-message' ? existing.text : '';
        const text = item.text || prior;
        return text ? { kind: 'subagent-message', id, createdAt, taskId, parentId: itemKey(turnId, item.parentId), text } : null;
      }
      // 完成事件带全文；开始事件可能是空的，此时保留已经流式到达的文字。
      const prior = existing && (existing.kind === 'agent-message' || existing.kind === 'reasoning') ? existing.text : '';
      const text = completed ? item.text || prior : prior || item.text;
      return { kind: item.kind, id, createdAt, taskId, text, streaming: !completed };
    }
    case 'tool-call': {
      const priorOutput = existing?.kind === 'tool-call' ? existing.output : '';
      // 完成事件没带结构化事实时沿用开始事件的。子智能体的进展另由 `subagent.updated` 补上，这里合并，不让完成事件把它们冲掉。
      const prior = existing?.kind === 'tool-call' ? existing.info : undefined;
      const info = item.info?.type === 'subAgent' && prior?.type === 'subAgent' ? { ...prior, ...item.info } : (item.info ?? prior);
      return {
        kind: 'tool-call',
        id,
        createdAt,
        taskId,
        tool: item.tool,
        title: item.title,
        detail: item.detail,
        output: clampOutput(item.output ?? priorOutput),
        status: completed && item.status === 'running' ? 'completed' : item.status,
        exitCode: item.exitCode,
        durationMs: item.durationMs,
        ...(info ? { info } : {}),
        ...(item.parentId ? { parentId: itemKey(turnId, item.parentId) } : {}),
      };
    }
    case 'user-message':
    case 'generated-image':
    case 'other':
      return null;
  }
}
