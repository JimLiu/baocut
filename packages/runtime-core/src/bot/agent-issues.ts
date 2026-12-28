import type { BotAgentEnv, BotAgentIssue, BotAgentParts, DriverId, Localized, WorkItemOverrides } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';

/** 智能体用不了、换成了哪个的说明（docs/design/bots/bots-design.md §4.5）：写在任务停下的原因里，也作为发不出消息的错误。 */

const driverOf = (env: BotAgentEnv, id: DriverId) => env.drivers.find((d) => d.id === id);

export function driverLabel(env: BotAgentEnv, id: DriverId): string {
  return driverOf(env, id)?.name ?? id;
}

function modelLabel(env: BotAgentEnv, driverId: DriverId, model: string): string {
  return driverOf(env, driverId)?.models.find((m) => m.id === model)?.label ?? model;
}

/** 「Claude Code · Sonnet · 高」：没指定的模型与强度不写。 */
export function agentChoiceLabel(parts: BotAgentParts, env: BotAgentEnv): string {
  const models = driverOf(env, parts.driverId)?.models ?? [];
  const target = parts.model !== null ? models.find((m) => m.id === parts.model) : models.find((m) => m.isDefault);
  const effort = parts.effort === null ? null : (target?.efforts.find((e) => e.id === parts.effort)?.label ?? parts.effort);
  return [driverLabel(env, parts.driverId), parts.model === null ? null : modelLabel(env, parts.driverId, parts.model), effort].filter(Boolean).join(' · ');
}

/** 一句话说清哪个 Agent、什么问题。 */
export function agentIssueMessage(issue: BotAgentIssue, env: BotAgentEnv): Localized {
  if (issue.kind === 'none') return RcBot.agentNoneReady();
  const agent = driverLabel(env, issue.driverId);
  if (issue.kind === 'model') return RcBot.agentModelGone({ agent, model: issue.model });
  if (issue.kind === 'effort') {
    const model = issue.model === null ? agent : modelLabel(env, issue.driverId, issue.model);
    return RcBot.agentEffortGone({ model, effort: issue.effort });
  }
  switch (issue.state) {
    case 'not-installed':
      return RcBot.agentNotInstalled({ agent });
    case 'outdated':
      return RcBot.agentOutdated({ agent });
    case 'signed-out':
      return RcBot.agentSignedOut({ agent });
    case 'disabled':
      return RcBot.agentTurnedOff({ agent });
    case 'missing':
      return RcBot.agentNotRegistered({ agent });
    case 'error':
      return RcBot.agentBroken({ agent });
  }
}

/** 两份任务覆盖里的智能体部分是不是一样。 */
export function sameAgentOverrides(a: WorkItemOverrides | null | undefined, b: WorkItemOverrides | null | undefined): boolean {
  return (a?.driverId ?? null) === (b?.driverId ?? null) && (a?.model ?? null) === (b?.model ?? null) && (a?.effort ?? null) === (b?.effort ?? null);
}
