/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/background-work/index.ts 的 `apply`（Driver 每次报整份清单，`startedAt` 按 id 沿用，
 * 没有变化时不发布）。BaoCut 把清单放在会话摘要里（`Conversation.backgroundWork`），不另设一份存储与订阅；没有 stopToken，
 * 停止时由 Driver 按 id 核对它还在不在。
 */
import { nowIso, type BackgroundWorkItem } from '@baocut/protocol';
import type { AgentBackgroundWork } from './driver.ts';
import type { ConversationState } from './conversation-state.ts';

/**
 * 把 Driver 报来的整份清单合进现有的：已经有的沿用 `startedAt`，新的记 `now`，重复的 id 只留第一个。
 * 与现有的完全一样时返回 null（不用发布）。
 */
export function mergeBackgroundWork(
  current: readonly BackgroundWorkItem[],
  next: readonly AgentBackgroundWork[],
  now: string,
): BackgroundWorkItem[] | null {
  const known = new Map(current.map((item) => [item.id, item]));
  const merged = new Map<string, BackgroundWorkItem>();
  for (const { id, kind, description, command, canStop } of next) {
    if (merged.has(id)) continue;
    merged.set(id, { id, kind, description, command, canStop, startedAt: known.get(id)?.startedAt ?? now });
  }
  const items = [...merged.values()];
  return sameItems(current, items) ? null : items;
}

/**
 * 更新会话的后台命令（架构设计 §3.1「后台命令」）。不算会话的活动：不改「最近活动」的时间，也不标未读——命令开始和结束多半在回合之外，
 * 值得用户看的是智能体接着说的话。空清单去掉这个字段。
 */
export function applyBackgroundWork(state: ConversationState, next: readonly AgentBackgroundWork[]): void {
  const items = mergeBackgroundWork(state.conversation.backgroundWork ?? [], next, nowIso());
  if (!items) return;
  state.updateConversation({ backgroundWork: items.length > 0 ? items : undefined }, { touch: false });
}

function sameItems(left: readonly BackgroundWorkItem[], right: readonly BackgroundWorkItem[]): boolean {
  return (
    left.length === right.length &&
    left.every((item, index) => {
      const other = right[index]!;
      return (
        item.id === other.id &&
        item.kind === other.kind &&
        item.description === other.description &&
        item.command === other.command &&
        item.canStop === other.canStop
      );
    })
  );
}
