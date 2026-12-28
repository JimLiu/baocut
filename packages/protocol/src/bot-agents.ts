import type { BotAgentChoice, BotAgents, WorkItemOverrides } from './bot.ts';
import { AGENT_DEFAULT_MODEL, recommendedDriverModel, type DriverId, type DriverInfo, type DriverModel, type DriverState } from './domain.ts';
import type { AgentsView } from './methods.ts';

/**
 * bot 的协调者与任务各用哪个智能体（docs/design/bots/bots-design.md §4）。只有纯函数：Runtime 起会话前按它定，界面按它显示，
 * 两边算出来的一样。默认就是新建普通会话的那条规则（架构设计 §3.11）；自定义的用不了时不悄悄换成别的。
 */

/** 解析要看的现状：Agent 视图，加偏好设置里全局的默认 Agent、模型与强度。 */
export interface BotAgentEnv {
  drivers: readonly DriverInfo[];
  /** 已注册、还没有探测结果的：当作能用，不拦（与普通会话一致）。 */
  checking: readonly DriverId[];
  preferences?: AgentsView['preferences'];
  /** 用户指定的默认 Agent（`agent.defaultDriver`）；null = 没指定。 */
  defaultDriver: DriverId | null;
  /** 全局默认模型与强度（`agent.defaultModel`、`agent.defaultEffort`），只用于默认 Agent。 */
  defaultModel: string | null;
  defaultEffort: string | null;
}

/** 一个会话用的三项。 */
export interface BotAgentParts {
  driverId: DriverId;
  model: string | null;
  effort: string | null;
}

export type BotAgentIssue =
  /** 没有注册，或探测的结论不是就绪。 */
  | { kind: 'agent'; driverId: DriverId; state: Exclude<DriverState, 'ready'> | 'missing' }
  | { kind: 'model'; driverId: DriverId; model: string }
  | { kind: 'effort'; driverId: DriverId; model: string | null; effort: string }
  /** 一个就绪的 Agent 都没有。 */
  | { kind: 'none' };

export interface ResolvedBotAgent {
  /** 用不了时也给出想用的那三项（界面要写出是哪个）；一个就绪的都没有时为 null。 */
  parts: BotAgentParts | null;
  issue: BotAgentIssue | null;
  /** 默认模型已不在模型表里、改用了推荐模型时，是原来那个。 */
  substituted: string | null;
  /** 跟随默认（没有自定义）。 */
  follows: boolean;
  /** 这个 Agent 的模型表还没探测到：三项只是暂定的，别因为它和现在的不同就去换。 */
  provisional: boolean;
}

export const DEFAULT_BOT_AGENTS: BotAgents = { coordinator: { kind: 'default' }, threads: { kind: 'default' } };

export function sameAgentParts(a: BotAgentParts | null, b: BotAgentParts | null): boolean {
  return a === b || (!!a && !!b && a.driverId === b.driverId && a.model === b.model && a.effort === b.effort);
}

export function sameAgentChoice(a: BotAgentChoice, b: BotAgentChoice): boolean {
  if (a.kind === 'default' || b.kind === 'default') return a.kind === b.kind;
  return sameAgentParts(a, b);
}

const driverOf = (env: BotAgentEnv, id: DriverId): DriverInfo | undefined => env.drivers.find((d) => d.id === id);

/** 模型为 null 时按 Agent 标的默认模型看它有哪些强度。 */
function targetModel(models: readonly DriverModel[], model: string | null): DriverModel | undefined {
  return model !== null ? models.find((m) => m.id === model) : models.find((m) => m.isDefault);
}

/** 这个 Agent 现在有什么问题；还没探测到的算没有。 */
export function agentIssue(env: BotAgentEnv, driverId: DriverId): BotAgentIssue | null {
  const driver = driverOf(env, driverId);
  if (!driver) return env.checking.includes(driverId) ? null : { kind: 'agent', driverId, state: 'missing' };
  if (driver.state !== 'ready') return { kind: 'agent', driverId, state: driver.state };
  return driver.enabled ? null : { kind: 'agent', driverId, state: 'disabled' };
}

/** 三项是否都能用：先看 Agent，再看模型与强度在不在它的模型表里（表空时不看）。 */
export function partsIssue(env: BotAgentEnv, parts: BotAgentParts): BotAgentIssue | null {
  const issue = agentIssue(env, parts.driverId);
  if (issue) return issue;
  const models = driverOf(env, parts.driverId)?.models ?? [];
  if (!models.length) return null;
  const target = targetModel(models, parts.model);
  if (parts.model !== null && !target) return { kind: 'model', driverId: parts.driverId, model: parts.model };
  if (parts.effort !== null && target && !target.efforts.some((e) => e.id === parts.effort)) {
    return { kind: 'effort', driverId: parts.driverId, model: parts.model, effort: parts.effort };
  }
  return null;
}

/** 强度不是这次指定的：对这个模型无效就回到模型默认。 */
function keepEffort(models: readonly DriverModel[], model: string | null, effort: string | null): string | null {
  if (effort === null || !models.length) return effort;
  const target = targetModel(models, model);
  return !target || target.efforts.some((e) => e.id === effort) ? effort : null;
}

/** 在这个 Agent 里按它自己的默认取模型与强度（新建普通会话的规则）。 */
export function agentDefaults(env: BotAgentEnv, driverId: DriverId): { parts: BotAgentParts; substituted: string | null; provisional: boolean } {
  const driver = driverOf(env, driverId);
  const prefs = env.preferences?.drivers[driverId];
  if (!driver) {
    // 还没探测到：只有用户设过的可用，推荐模型要等模型表。
    const isDefault = env.defaultDriver === driverId;
    const saved = prefs?.defaultModel ?? (isDefault ? env.defaultModel : null);
    return {
      parts: { driverId, model: saved === AGENT_DEFAULT_MODEL ? null : saved, effort: prefs?.defaultEffort ?? (isDefault ? env.defaultEffort : null) },
      substituted: null,
      provisional: true,
    };
  }
  let model = driver.defaultModel;
  let substituted: string | null = null;
  if (model !== null && driver.models.length && !driver.models.some((m) => m.id === model)) {
    substituted = model;
    model = recommendedDriverModel(driver.id, driver.models)?.id ?? null;
  }
  const effort = keepEffort(driver.models, model, driver.defaultEffort ?? (driver.isDefault ? env.defaultEffort : null));
  return { parts: { driverId, model, effort }, substituted, provisional: driver.models.length === 0 };
}

/**
 * 默认用哪个 Agent（§4.5）：指定了且没停用的就是它，用不了也不换；没指定或已停用时用一个就绪的（Codex 优先，再按注册顺序）。
 * `current` 是协调者现在的 Agent：没指定时它仍就绪就接着用，免得来回接力。
 */
export function defaultAgentId(env: BotAgentEnv, current: DriverId | null = null): DriverId | null {
  const disabled = (id: DriverId) => (driverOf(env, id)?.enabled ?? env.preferences?.drivers[id]?.enabled ?? true) === false;
  if (env.defaultDriver && !disabled(env.defaultDriver)) return env.defaultDriver;
  const usable = (id: DriverId) => !disabled(id) && agentIssue(env, id) === null;
  if (current && usable(current)) return current;
  const ready = env.drivers.filter((d) => usable(d.id)).map((d) => d.id);
  const pending = env.checking.filter((id) => usable(id));
  return (ready.includes('codex') ? 'codex' : ready[0]) ?? (pending.includes('codex') ? 'codex' : pending[0]) ?? null;
}

export function resolveBotAgent(choice: BotAgentChoice, env: BotAgentEnv, current: DriverId | null = null): ResolvedBotAgent {
  if (choice.kind === 'custom') {
    const parts: BotAgentParts = { driverId: choice.driverId, model: choice.model, effort: choice.effort };
    return { parts, issue: partsIssue(env, parts), substituted: null, follows: false, provisional: !driverOf(env, choice.driverId)?.models.length };
  }
  const driverId = defaultAgentId(env, current);
  if (!driverId) return { parts: null, issue: { kind: 'none' }, substituted: null, follows: true, provisional: false };
  return { ...agentDefaults(env, driverId), issue: agentIssue(env, driverId), follows: true };
}

type AgentOverrides = Pick<WorkItemOverrides, 'driverId' | 'model'> & { effort?: string | null };

/** 这件任务单独换过智能体（§4.4）：三项里给了任何一项。 */
export function overridesAgent(overrides: AgentOverrides | null | undefined): boolean {
  return !!overrides && (overrides.driverId !== null || overrides.model !== null || (overrides.effort ?? null) !== null);
}

/**
 * 一件任务用什么（§4.4）。`started` 是任务会话自己记着的那份，没开工为 null。按组解析，不混用两家的值：
 * 给了 Agent 就只看覆盖，没给的用那个 Agent 自己的默认；只给模型或强度时其余沿用开工时的（没开工沿用 bot 的任务设置）；
 * 都没给时开了工的用自己那份，没开工的用 bot 的。
 */
export function resolveTaskAgent(overrides: AgentOverrides | null | undefined, started: BotAgentParts | null, threads: BotAgentChoice, env: BotAgentEnv): ResolvedBotAgent {
  if (!overrides || !overridesAgent(overrides)) {
    if (!started) return resolveBotAgent(threads, env);
    return { parts: started, issue: partsIssue(env, started), substituted: null, follows: true, provisional: !driverOf(env, started.driverId)?.models.length };
  }
  const own = (parts: BotAgentParts): ResolvedBotAgent => ({
    parts,
    issue: partsIssue(env, parts),
    substituted: null,
    follows: false,
    provisional: !driverOf(env, parts.driverId)?.models.length,
  });
  if (overrides.driverId !== null) {
    const defaults = agentDefaults(env, overrides.driverId).parts;
    const model = overrides.model ?? defaults.model;
    const models = driverOf(env, overrides.driverId)?.models ?? [];
    return own({ driverId: overrides.driverId, model, effort: overrides.effort ?? keepEffort(models, model, defaults.effort) });
  }
  const base = started ?? resolveBotAgent(threads, env).parts;
  if (!base) return { parts: null, issue: { kind: 'none' }, substituted: null, follows: false, provisional: false };
  const models = driverOf(env, base.driverId)?.models ?? [];
  const model = overrides.model ?? base.model;
  return own({ driverId: base.driverId, model, effort: overrides.effort ?? keepEffort(models, model, base.effort) });
}

/**
 * 一件任务此刻该用什么（§4.4）：单独换过的看它自己的，否则开了工用会话里的，没开工用 bot 的任务设置。
 * 跟随默认的任务，开工时的模型后来没了：与新会话一样改用推荐的，不为这个停下。
 */
export function taskAgentNow(
  item: { overrides: AgentOverrides | null | undefined; refollowAgent?: true | undefined },
  started: BotAgentParts | null,
  threads: BotAgentChoice,
  env: BotAgentEnv,
): ResolvedBotAgent {
  const resolved = resolveTaskAgent(item.overrides, item.refollowAgent ? null : started, threads, env);
  const gone = resolved.issue?.kind === 'model' || resolved.issue?.kind === 'effort';
  return gone && threads.kind === 'default' && !overridesAgent(item.overrides) ? resolveTaskAgent(null, null, threads, env) : resolved;
}
