import type { ReactNode } from 'react';
import type { BotAgents, BotDefinitionSummary, Channel, Id } from '@baocut/protocol';
import { Button, ToastQueue } from '@react-spectrum/s2';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { detectAgents } from '../../runtime/agent-commands.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useBotLayout } from '../../state/bot-layout-store.ts';
import { errorText, useBotCall } from './bot-actions.ts';
import { issueText, resolveBotAgents, useBotAgentEnv } from './bot-agents.ts';
import { BOTS_COPY as B } from './bots-copy.ts';

const bar = style({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 8,
  boxSizing: 'border-box',
  paddingX: 12,
  paddingY: 8,
  borderRadius: 'lg',
  backgroundColor: { default: 'gray-50', isProblem: 'notice-subtle' },
  font: 'ui-sm',
  color: 'gray-900',
});
const words = style({ flexGrow: 1, flexShrink: 1, flexBasis: 200, minWidth: 0 });
const buttons = style({ display: 'flex', flexWrap: 'wrap', gap: 8 });
/** 与输入框同宽（composer 的外框）。 */
const above = style({ flexShrink: 0, width: 'full', maxWidth: '[760px]', marginX: 'auto', paddingX: 24, paddingBottom: 8, boxSizing: 'border-box' });
/** 换掉整个输入框的那条。 */
const inPlace = style({ flexShrink: 0, width: 'full', maxWidth: '[760px]', marginX: 'auto', paddingX: 24, paddingBottom: 16, boxSizing: 'border-box' });
const problemIcon = iconStyle({ size: 'S', color: 'notice' });

/** 输入框上方或代替输入框的一条说明：一句话加几个按钮。 */
export function BotBar({ text, problem = false, children }: { text: string; problem?: boolean; children?: ReactNode }) {
  return (
    <div className={bar({ isProblem: problem })} role={problem ? 'alert' : 'status'}>
      {problem ? <AlertTriangle styles={problemIcon} /> : null}
      <span className={words}>{text}</span>
      <span className={buttons}>{children}</span>
    </div>
  );
}

/** 归档的 bot 只读（§11.3）：输入框换成「恢复」。 */
export function ArchivedBar({ channel }: { channel: Channel }) {
  const call = useBotCall();
  const restore = async () => {
    if (await call('channels.unarchive', { id: channel.id })) ToastQueue.positive(B.toast.restored(channel.name), { timeout: 5000 });
  };
  return (
    <div className={inPlace}>
      <BotBar text={B.composer.archived}>
        <Button size="S" variant="accent" onPress={() => void restore()}>
          {B.action.restore}
        </Button>
      </BotBar>
    </div>
  );
}

/** 启用一个内置 bot（§6）：只放进列表，不建对话。 */
export function useEnableBot(): (definition: BotDefinitionSummary) => Promise<boolean> {
  const call = useBotCall();
  return async (definition) => {
    if (!(await call('channels.setDefinitionEnabled', { definitionId: definition.id, enabled: true }))) return false;
    ToastQueue.positive(B.toast.enabled(definition.name), { timeout: 5000 });
    return true;
  };
}

/** 没启用的内置 bot：输入框换成「先改再启用」「启用」。 */
export function DisabledBar({ definition }: { definition: BotDefinitionSummary }) {
  const enable = useEnableBot();
  return (
    <div className={inPlace}>
      <BotBar text={B.composer.off}>
        <Button size="S" variant="secondary" onPress={() => useBotLayout.getState().setDialog({ kind: 'enable', definitionId: definition.id })}>
          {B.action.editEnable}
        </Button>
        <Button size="S" variant="accent" onPress={() => void enable(definition)}>
          {B.action.enable}
        </Button>
      </BotBar>
    </div>
  );
}

/** 接话的 Agent 用不了（§4.5）：写好的话留在输入框里，去 bot 设置换一个，或弄好以后再查一次。 */
export function CoordinatorBar({ issue, target, agents }: { issue: string; target: { channelId: Id } | { definitionId: string }; agents: BotAgents | null }) {
  const runtime = useRuntime();
  const env = useBotAgentEnv();
  const retry = async () => {
    if (!env) return;
    try {
      const view = await detectAgents(runtime);
      const now = { ...env, ...view };
      const left = resolveBotAgents(agents, now).coordinator.issue;
      if (left) ToastQueue.negative(B.composer.stillBroken(issueText(now, left)), { timeout: 5000 });
      else ToastQueue.positive(B.composer.works, { timeout: 3000 });
    } catch (error) {
      ToastQueue.negative(errorText(error), { timeout: 5000 });
    }
  };
  return (
    <div className={above}>
      <BotBar problem text={B.composer.coordinator(issue)}>
        <Button size="S" variant="secondary" onPress={() => useBotLayout.getState().setDialog({ kind: 'settings', ...target, section: 'agents' })}>
          {B.action.openSettings}
        </Button>
        <Button size="S" variant="secondary" fillStyle="outline" onPress={() => void retry()}>
          {B.action.retry}
        </Button>
      </BotBar>
    </div>
  );
}
