import type { Id, SubAgentState } from '@baocut/protocol';
import AlertTriangle from '@react-spectrum/s2/icons/AlertTriangle';
import Checkmark from '@react-spectrum/s2/icons/Checkmark';
import StopProcessing from '@react-spectrum/s2/icons/StopProcessing';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { elapsedLabel } from '../../model/agent-turn.ts';
import { SUBAGENT_COPY as C } from '../../model/subagent-copy.ts';
import { subagentStartedAt, subagentTitle, type Subagent } from '../../model/subagents.ts';
import { useShell } from '../../state/shell-store.ts';
import { useNow } from '../use-now.ts';

const mark = style({
  flexShrink: 0,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  size: 16,
  boxSizing: 'border-box',
  borderRadius: 'full',
  borderStyle: 'solid',
  borderWidth: { default: 0, isRunning: 4 },
  borderColor: 'blue-900',
  color: { default: 'gray-600', isCompleted: 'green-900', isFailed: 'red-900' },
});

/** 子智能体的状态标记（输入框上方那一行与功能区标签的头部）：在跑是实心圈（同待办里正在做的），结束打勾、失败警示、停止。 */
export function SubagentMark({ state }: { state: SubAgentState }) {
  return (
    <span
      className={mark({ isRunning: state === 'running', isCompleted: state === 'completed', isFailed: state === 'failed' })}
      role="img"
      aria-label={C.state[state]}>
      {state === 'completed' ? <Checkmark /> : state === 'failed' ? <AlertTriangle /> : state === 'stopped' ? <StopProcessing /> : null}
    </span>
  );
}

/** 子智能体已经跑了多久：只有它自己每秒重渲。 */
export function SubagentClock({ item, className }: { item: Subagent; className: string }) {
  const now = useNow(1000);
  const started = subagentStartedAt(item);
  return Number.isFinite(started) ? (
    <span className={className} style={{ fontVariantNumeric: 'tabular-nums' }}>
      {elapsedLabel(now - started)}
    </span>
  ) : null;
}

/** 在功能区开这个子智能体的标签（产品设计 §3.3）：开在它所在的那条会话里。 */
export function openSubagentPane(item: Subagent, conversationId: Id): void {
  useShell.getState().openPane({ kind: 'subagent', itemId: item.id, conversationId, title: subagentTitle(item) }, { conversationId });
}
