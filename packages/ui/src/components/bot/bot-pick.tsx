import type { BotAgents, BotDefinitionSummary, Channel, DriverId, ResolvedBotAgent, WorkItem } from '@baocut/protocol';
import { overridesAgent, taskAgentNow, type BotAgentEnv, type BotAgentParts } from '@baocut/protocol';
import { ToastQueue } from '@react-spectrum/s2';
import type { AgentChange } from '../../model/agent-choice.ts';
import { withAgent } from '../../model/bots.ts';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { useConversationMeta } from '../../state/directory-store.ts';
import { AgentPicker, type AgentPickerBot } from '../agent-picker.tsx';
import type { ComposerBotAgent } from '../composer.tsx';
import { useBotCall } from './bot-actions.ts';
import { issueText, nowText, resolveBotAgents, useBotAgentEnv } from './bot-agents.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

/**
 * bot 输入框里选 Agent、模型和强度（docs/design/bots §4.6，原型 page-bot-model.jsx）。在哪个会话里选，换的就是哪个会话的：
 * bot 的对话换协调者，任务的回复框只换这一件，「添加 bot」页定新 bot 的两份。菜单都是普通会话那枚两级菜单。
 */
function ChoicePick({
  env,
  now,
  follow,
  note,
  more,
  direction,
  compact,
  onPick,
}: {
  env: BotAgentEnv;
  now: ResolvedBotAgent;
  follow: Omit<AgentPickerBot['follow'], 'onPick'>;
  note: string;
  more?: AgentPickerBot['more'];
  direction?: AgentPickerBot['direction'];
  compact: boolean;
  /** null 是选了「跟随…」。 */
  onPick(parts: BotAgentParts | null): void;
}) {
  const warning = now.issue ? issueText(env, now.issue) : null;
  return (
    <AgentPicker
      drivers={env.drivers}
      driverId={now.parts?.driverId ?? null}
      model={now.parts?.model ?? null}
      effort={now.parts?.effort ?? null}
      lockedTo={null}
      compact={compact}
      onChange={(change) => onPick(partsOf(change))}
      bot={{
        note: warning ? B.agent.noteBroken(note, B.editor.agentIssue(warning)) : note,
        warning,
        follow: { ...follow, onPick: () => onPick(null) },
        ...(more ? { more } : {}),
        ...(direction ? { direction } : {}),
      }}
    />
  );
}

/** 菜单给的总是带着哪一家：在别家的模型页里只点强度，也算换成那一家。 */
const partsOf = (change: AgentChange): BotAgentParts => ({ driverId: change.driverId, model: change.model ?? null, effort: change.effort ?? null });

/** 「跟随默认」那一行，写出选了它会是哪个。`current` 是协调者现在的 Agent：没指定过默认时会留在它这里（§4.2），写的就得是它。 */
function followDefaultRow(env: BotAgentEnv, on: boolean, current: DriverId | null = null): Omit<AgentPickerBot['follow'], 'onPick'> {
  const base = resolveBotAgents(null, env, current).coordinator;
  return {
    on,
    driver: env.drivers.find((d) => d.id === base.parts?.driverId) ?? null,
    label: B.agent.followDefault,
    sub: B.agent.followDefaultSub(nowText(env, base)),
    tag: B.editor.agentDefault,
  };
}

const composerAgent = (env: BotAgentEnv, now: ResolvedBotAgent, picker: ComposerBotAgent['picker']): ComposerBotAgent => ({
  driverId: now.parts?.driverId ?? null,
  issue: now.issue ? issueText(env, now.issue) : null,
  picker,
});

/**
 * bot 对话的输入框：换协调者，从下一句起用。新任务用什么另写一行，点它去 bot 设置里改。没用过的内置 bot 先建出来再改（§6.3）。
 * Agent 视图还没到时是 null（输入框照旧显示「正在检测」）。
 */
export function useCoordinatorPick({ channel, definition, started }: { channel: Channel | null; definition: BotDefinitionSummary | null; started: boolean }): ComposerBotAgent | null {
  const env = useBotAgentEnv();
  const call = useBotCall();
  if (!env) return null;
  const agents = channel?.agents ?? null;
  const { coordinator, threads } = resolveBotAgents(agents, env, channel?.driverId ?? null);
  const pick = async (parts: BotAgentParts | null) => {
    const next = withAgent(agents, ['coordinator'], parts);
    const saved = channel
      ? await call('channels.update', { id: channel.id, patch: { agents: next } })
      : definition && (await call('channels.startDefinition', { definitionId: definition.id, overrides: { agents: next } }));
    if (saved && started) ToastQueue.neutral(B.agent.switched, { timeout: 3000 });
  };
  const target = channel ? { channelId: channel.id } : definition ? { definitionId: definition.id } : null;
  return {
    ...composerAgent(env, coordinator, (compact) => (
      <ChoicePick
        env={env}
        now={coordinator}
        follow={followDefaultRow(env, coordinator.follows, channel?.driverId ?? null)}
        note={B.agent.coordinatorNote}
        compact={compact}
        onPick={(parts) => void pick(parts)}
        {...(target
          ? {
              more: {
                label: B.agent.newTasks,
                sub: nowText(env, threads),
                warning: !!threads.issue,
                onPick: () => useBotLayout.getState().setDialog({ kind: 'settings', ...target, section: 'agents' }),
              },
            }
          : {})}
      />
    )),
    hideAccess: true,
    explained: true,
  };
}

/** 任务的回复框：只换这一件，bot 的设置和别的任务不变（§4.4）。 */
export function useTaskPick(item: WorkItem | null, channel: Channel | null): ComposerBotAgent | null {
  const env = useBotAgentEnv();
  const call = useBotCall();
  const thread = useConversationMeta(item?.threadId ?? '');
  if (!env || !item || !channel) return null;
  const base = resolveBotAgents(channel.agents, env).threads;
  const started = thread ? { driverId: thread.driverId, model: thread.model, effort: thread.effort } : null;
  const now = taskAgentNow(item, started, channel.agents?.threads ?? { kind: 'default' }, env);
  const pick = async (parts: BotAgentParts | null) => {
    const kept = item.overrides ?? { accessMode: null, budget: null, outputLanguage: null };
    const overrides = { ...kept, driverId: parts?.driverId ?? null, model: parts?.model ?? null, effort: parts?.effort ?? null };
    const saved = await call('workItems.update', { id: item.id, patch: { overrides } });
    if (saved) ToastQueue.neutral(item.active?.state === 'working' ? B.agent.taskSwitchedLater : B.agent.taskSwitched, { timeout: 4000 });
  };
  return composerAgent(env, now, (compact) => (
    <ChoicePick
      env={env}
      now={now}
      follow={{
        on: !overridesAgent(item.overrides),
        driver: env.drivers.find((d) => d.id === base.parts?.driverId) ?? null,
        label: B.agent.followBot,
        sub: B.agent.followBotSub(nowText(env, base)),
      }}
      note={B.agent.taskNote}
      compact={compact}
      onPick={(parts) => void pick(parts)}
    />
  ));
}

/** 「添加 bot」页：定新 bot 的两份，一次选好；没碰过是 null。想分开设去「自己填」或建好后的设置。 */
export function BotNewPick({ env, agents, compact, onChange }: { env: BotAgentEnv; agents: BotAgents | null; compact: boolean; onChange(agents: BotAgents | null): void }) {
  const now = resolveBotAgents(agents, env).threads;
  return (
    <ChoicePick
      env={env}
      now={now}
      follow={followDefaultRow(env, now.follows)}
      note={B.agent.newBotNote}
      direction="bottom"
      compact={compact}
      onPick={(parts) => onChange(parts ? withAgent(agents, ['coordinator', 'threads'], parts) : null)}
    />
  );
}
