import { describe, expect, it } from 'vitest';
import { agentDefaults, defaultAgentId, overridesAgent, resolveBotAgent, resolveTaskAgent, taskAgentNow, type BotAgentEnv } from './bot-agents.ts';
import type { BotAgentChoice } from './bot.ts';
import { driverAvailability, type DriverId, type DriverInfo, type DriverModel } from './domain.ts';

/** 协调者与任务各用哪个智能体的解析（docs/design/bots §4）：默认按新建普通会话的规则，自定义的用不了时不替换。 */

const efforts = (...ids: string[]) => ids.map((id) => ({ id, label: id }));
const model = (id: string, patch: Partial<DriverModel> = {}): DriverModel => ({
  id,
  label: id,
  description: null,
  tier: null,
  isDefault: false,
  efforts: efforts('low', 'medium', 'high'),
  defaultEffort: null,
  ...patch,
});

const driver = (id: DriverId, patch: Partial<DriverInfo> = {}): DriverInfo => ({
  id,
  name: id,
  command: id,
  minVersion: '1.0.0',
  plan: '',
  loginCommand: '',
  install: [],
  verified: true,
  tested: true,
  capabilities: { steer: false, approvals: true, resume: false, images: true },
  state: 'ready',
  ...driverAvailability('ready'),
  version: '1.0.0',
  latestVersion: null,
  detail: null,
  executable: `/bin/${id}`,
  realExecutable: null,
  account: null,
  models: [],
  configModel: null,
  configModelKnown: null,
  checkedAt: '2026-12-27T00:00:00.000Z',
  source: 'builtin',
  custom: null,
  enabled: true,
  isDefault: false,
  defaultModel: null,
  defaultEffort: null,
  executableOverride: null,
  ...patch,
});

const claude = driver('claude', {
  isDefault: true,
  defaultModel: 'sonnet',
  defaultEffort: 'medium',
  models: [model('opus', { isDefault: true }), model('sonnet'), model('haiku', { efforts: efforts('low') })],
});
const codex = driver('codex', { defaultModel: 'gpt-6-terra', defaultEffort: 'high', models: [model('gpt-6-terra'), model('gpt-6-sol')] });

const env = (patch: Partial<BotAgentEnv> = {}): BotAgentEnv => ({
  drivers: [claude, codex],
  checking: [],
  defaultDriver: 'claude',
  defaultModel: null,
  defaultEffort: null,
  ...patch,
});
const DEFAULT: BotAgentChoice = { kind: 'default' };
const custom = (driverId: DriverId, m: string | null, effort: string | null): BotAgentChoice => ({ kind: 'custom', driverId, model: m, effort });
const signedOut = { state: 'signed-out', ...driverAvailability('signed-out') } as const;

describe('the default agent', () => {
  it('uses the agent the user picked, even when it cannot run', () => {
    expect(defaultAgentId(env())).toBe('claude');
    const out = resolveBotAgent(DEFAULT, env({ drivers: [{ ...claude, ...signedOut }, codex] }));
    expect(out).toMatchObject({ parts: { driverId: 'claude' }, issue: { kind: 'agent', driverId: 'claude', state: 'signed-out' } });
    expect(resolveBotAgent(DEFAULT, env({ drivers: [codex] })).issue).toEqual({ kind: 'agent', driverId: 'claude', state: 'missing' });
  });

  it('falls back to a ready agent when none was picked or the picked one is turned off', () => {
    expect(defaultAgentId(env({ defaultDriver: null }))).toBe('codex');
    expect(defaultAgentId(env({ defaultDriver: null, drivers: [claude, { ...codex, ...signedOut }] }))).toBe('claude');
    expect(defaultAgentId(env({ drivers: [{ ...claude, enabled: false }, codex] }))).toBe('codex');
    expect(resolveBotAgent(DEFAULT, env({ defaultDriver: null, drivers: [{ ...claude, enabled: false }] }))).toMatchObject({ parts: null, issue: { kind: 'none' } });
  });

  it('keeps the current agent while nobody picked one and it is still ready (BOTS-03)', () => {
    expect(defaultAgentId(env({ defaultDriver: null }), 'claude')).toBe('claude');
    expect(defaultAgentId(env({ defaultDriver: null, drivers: [{ ...claude, ...signedOut }, codex] }), 'claude')).toBe('codex');
    expect(defaultAgentId(env(), 'codex')).toBe('claude');
  });

  it('treats agents that have not been probed yet as usable', () => {
    const cold = env({ drivers: [], checking: ['claude', 'codex'], defaultModel: 'opus' });
    expect(resolveBotAgent(DEFAULT, cold)).toMatchObject({ parts: { driverId: 'claude', model: 'opus' }, issue: null, provisional: true });
    expect(defaultAgentId({ ...cold, defaultDriver: null })).toBe('codex');
    expect(defaultAgentId(env({ defaultDriver: null, drivers: [claude], checking: ['codex'] }))).toBe('claude');
  });
});

describe('the default model and effort', () => {
  it('swaps a default model that is gone for the recommended one and says which it was', () => {
    const gone = env({ drivers: [{ ...claude, defaultModel: 'retired' }, codex] });
    expect(resolveBotAgent(DEFAULT, gone)).toEqual({ parts: { driverId: 'claude', model: 'sonnet', effort: 'medium' }, issue: null, substituted: 'retired', follows: true, provisional: false });
  });

  it('drops an effort the model does not have, and applies the global effort only to the default agent', () => {
    expect(agentDefaults(env({ drivers: [{ ...claude, defaultModel: 'haiku' }] }), 'claude').parts).toEqual({ driverId: 'claude', model: 'haiku', effort: null });
    const bare = env({ defaultEffort: 'high', drivers: [{ ...claude, defaultEffort: null }, { ...codex, defaultEffort: null }] });
    expect(agentDefaults(bare, 'claude').parts.effort).toBe('high');
    expect(agentDefaults(bare, 'codex').parts.effort).toBeNull();
  });
});

describe('a custom choice', () => {
  it('is never replaced: it says what is wrong instead', () => {
    expect(resolveBotAgent(custom('claude', 'retired', 'high'), env())).toMatchObject({
      parts: { driverId: 'claude', model: 'retired', effort: 'high' },
      issue: { kind: 'model', driverId: 'claude', model: 'retired' },
    });
    expect(resolveBotAgent(custom('claude', 'haiku', 'high'), env()).issue).toEqual({ kind: 'effort', driverId: 'claude', model: 'haiku', effort: 'high' });
    expect(resolveBotAgent(custom('codex', null, null), env({ drivers: [claude, { ...codex, enabled: false }] })).issue).toEqual({ kind: 'agent', driverId: 'codex', state: 'disabled' });
    expect(resolveBotAgent(custom('claude', 'haiku', 'low'), env()).issue).toBeNull();
    expect(resolveBotAgent(custom('claude', null, 'high'), env()).issue).toBeNull();
  });

  it('is not checked against a model list that is not there yet', () => {
    expect(resolveBotAgent(custom('claude', 'anything', 'max'), env({ drivers: [{ ...claude, models: [] }] }))).toMatchObject({ issue: null, provisional: true });
  });
});

describe('what a task uses (BOTS-04)', () => {
  const none = { driverId: null, model: null, effort: null };
  const started = { driverId: 'claude', model: 'haiku', effort: 'low' };
  const threads = custom('claude', 'opus', 'high');

  it('follows the bot until it starts, then keeps what it started with', () => {
    expect(resolveTaskAgent(null, null, threads, env()).parts).toEqual({ driverId: 'claude', model: 'opus', effort: 'high' });
    expect(resolveTaskAgent(none, started, threads, env())).toMatchObject({ parts: started, follows: true });
    expect([overridesAgent(null), overridesAgent(none), overridesAgent({ ...none, effort: 'low' })]).toEqual([false, false, true]);
  });

  it('takes nothing from the previous agent when only the agent is overridden', () => {
    expect(resolveTaskAgent({ ...none, driverId: 'codex' }, started, threads, env()).parts).toEqual({ driverId: 'codex', model: 'gpt-6-terra', effort: 'high' });
    expect(resolveTaskAgent({ ...none, driverId: 'claude', model: 'haiku' }, null, threads, env()).parts).toEqual({ driverId: 'claude', model: 'haiku', effort: null });
  });

  it('keeps the rest when only the model or effort is overridden', () => {
    expect(resolveTaskAgent({ ...none, effort: 'low' }, { ...started, model: 'opus' }, DEFAULT, env()).parts).toEqual({ driverId: 'claude', model: 'opus', effort: 'low' });
    expect(resolveTaskAgent({ ...none, effort: 'low' }, null, threads, env()).parts).toEqual({ driverId: 'claude', model: 'opus', effort: 'low' });
    // 沿用的强度对新模型无效：回到模型默认；自己指定的无效：说出来。
    expect(resolveTaskAgent({ ...none, model: 'haiku' }, null, threads, env())).toMatchObject({ parts: { driverId: 'claude', model: 'haiku', effort: null }, issue: null });
    expect(resolveTaskAgent({ ...none, model: 'haiku', effort: 'high' }, null, threads, env()).issue).toMatchObject({ kind: 'effort' });
  });

  it('has nothing to use when no agent is ready', () => {
    expect(resolveTaskAgent({ ...none, effort: 'low' }, null, DEFAULT, env({ defaultDriver: null, drivers: [] }))).toMatchObject({ parts: null, issue: { kind: 'none' } });
  });
});

describe('what a task uses right now (§4.4)', () => {
  const started = { driverId: 'claude' as DriverId, model: 'opus', effort: 'high' };
  const none = { overrides: null };

  it('keeps what the conversation started with, and follows the bot before that or when asked to follow it again', () => {
    expect(taskAgentNow(none, started, DEFAULT, env()).parts).toEqual(started);
    expect(taskAgentNow(none, null, DEFAULT, env()).parts).toEqual({ driverId: 'claude', model: 'sonnet', effort: 'medium' });
    expect(taskAgentNow({ ...none, refollowAgent: true }, started, custom('codex', 'gpt-6-sol', 'low'), env()).parts).toEqual({ driverId: 'codex', model: 'gpt-6-sol', effort: 'low' });
  });

  it('moves a task on the default to the recommended model when its model is gone, and stops for a chosen one', () => {
    const gone = { ...started, model: 'retired' };
    expect(taskAgentNow(none, gone, DEFAULT, env())).toMatchObject({ parts: { driverId: 'claude', model: 'sonnet' }, issue: null });
    expect(taskAgentNow(none, gone, custom('claude', 'retired', 'high'), env()).issue).toMatchObject({ kind: 'model' });
    expect(taskAgentNow({ overrides: { driverId: 'claude', model: 'retired', effort: null } }, gone, DEFAULT, env()).issue).toMatchObject({ kind: 'model' });
  });
});
