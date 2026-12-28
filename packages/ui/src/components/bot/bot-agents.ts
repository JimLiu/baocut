import { useMemo } from 'react';
import {
  DEFAULT_BOT_AGENTS,
  resolveBotAgent,
  sameAgentParts,
  type BotAgentEnv,
  type BotAgentIssue,
  type BotAgentParts,
  type BotAgents,
  type DriverId,
  type DriverInfo,
  type ResolvedBotAgent,
} from '@baocut/protocol';
import { effortLabel, modelLabel } from '../../model/agent-choice.ts';
import { followsDefault } from '../../model/bots.ts';
import { useConnection } from '../../state/connection-store.ts';
import { useSetting } from '../../state/settings-store.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

/** 解析智能体要看的现状（§4）；服务端同一份在 harness `botAgentEnv`。Agent 视图还没到时是 null。 */
export function useBotAgentEnv(): BotAgentEnv | null {
  const drivers = useConnection((s) => s.drivers);
  const checking = useConnection((s) => s.checking);
  const preferences = useConnection((s) => s.agentPreferences);
  const defaultDriver = useSetting('agent.defaultDriver') as DriverId | null;
  const defaultModel = useSetting('agent.defaultModel');
  const defaultEffort = useSetting('agent.defaultEffort');
  return useMemo(
    () => drivers && { drivers, checking, ...(preferences ? { preferences } : {}), defaultDriver, defaultModel, defaultEffort },
    [drivers, checking, preferences, defaultDriver, defaultModel, defaultEffort],
  );
}

/** 两份各解析成什么；没存过的按「跟随默认」。 */
export function resolveBotAgents(agents: BotAgents | null, env: BotAgentEnv, current: DriverId | null = null): Record<keyof BotAgents, ResolvedBotAgent> {
  const own = agents ?? DEFAULT_BOT_AGENTS;
  return { coordinator: resolveBotAgent(own.coordinator, env, current), threads: resolveBotAgent(own.threads, env) };
}

const driverOf = (env: BotAgentEnv, id: DriverId): DriverInfo | null => env.drivers.find((d) => d.id === id) ?? null;
const agentName = (env: BotAgentEnv, id: DriverId): string => driverOf(env, id)?.name ?? id;

/** 「Agent · 模型 · 强度」；模型为 null 写「交给 Agent 自己决定」，没有指定强度就不写。 */
export function describeParts(env: BotAgentEnv, parts: BotAgentParts | null): string {
  if (!parts) return B.agent.issue.none;
  const driver = driverOf(env, parts.driverId);
  const model = parts.model === null ? B.agent.letAgent : driver ? modelLabel(driver, parts.model) : parts.model;
  return [agentName(env, parts.driverId), model, parts.effort === null ? null : effortName(driver, parts)].filter(Boolean).join(' · ');
}

function effortName(driver: DriverInfo | null, { model, effort }: BotAgentParts): string {
  const target = driver?.models.find((m) => (model === null ? m.isDefault : m.id === model));
  return effortLabel(effort!, target?.efforts.find((e) => e.id === effort)?.label);
}

/** 用不了的原因，一句话。 */
export function issueText(env: BotAgentEnv, issue: BotAgentIssue): string {
  switch (issue.kind) {
    case 'none':
      return B.agent.issue.none;
    case 'agent':
      return B.agent.issue.state[issue.state](agentName(env, issue.driverId));
    case 'model':
      return B.agent.issue.model(agentName(env, issue.driverId), issue.model);
    case 'effort': {
      const driver = driverOf(env, issue.driverId);
      return B.agent.issue.effort(modelLabel(driver, issue.model), effortLabel(issue.effort));
    }
  }
}

/** 「现在是 X」；用不了时带上原因。 */
export function nowText(env: BotAgentEnv, at: ResolvedBotAgent): string {
  if (!at.parts) return B.agent.issue.none;
  const choice = describeParts(env, at.parts);
  return at.issue ? B.agent.nowBroken(choice, issueText(env, at.issue)) : B.agent.now(choice);
}

/** 一句话说清两份各用什么（开场页、草稿卡、提议卡）。`current` 是协调者现在的 Agent，已经建好的 bot 才有。 */
export function describeAgents(env: BotAgentEnv, agents: BotAgents | null, current: DriverId | null = null): string {
  const { coordinator, threads } = resolveBotAgents(agents, env, current);
  const text = (at: ResolvedBotAgent) => (at.issue && at.parts ? `${describeParts(env, at.parts)} (${issueText(env, at.issue)})` : describeParts(env, at.parts));
  const same = sameAgentParts(coordinator.parts, threads.parts);
  if (followsDefault(agents) && same) return threads.parts ? B.agent.bothDefault(text(threads)) : B.agent.issue.none;
  if (same) return B.agent.both(text(threads));
  return B.agent.split(text(coordinator), text(threads));
}

/** 草稿卡上模型那一行（§11.4）。 */
export function draftModelLine(env: BotAgentEnv, agents: BotAgents | null): string {
  if (!followsDefault(agents)) return B.agent.draftCustom(describeAgents(env, agents));
  const { threads } = resolveBotAgents(agents, env);
  return threads.parts ? B.agent.draftDefault(describeParts(env, threads.parts)) : B.agent.issue.none;
}
