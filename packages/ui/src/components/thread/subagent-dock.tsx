import { useMemo } from 'react';
import type { Id, TimelineItem } from '@baocut/protocol';
import { Disclosure, DisclosurePanel, DisclosureTitle } from '@react-spectrum/s2';
import ChevronRight from '@react-spectrum/s2/icons/ChevronRight';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { Button as RACButton } from 'react-aria-components';
import { durationLabel } from '../../model/agent-turn.ts';
import { SUBAGENT_COPY as C } from '../../model/subagent-copy.ts';
import {
  dockSubagents,
  dockSummary,
  subagentLine,
  subagentState,
  subagentTitle,
  subagentTook,
  type Subagent,
  type SubagentChild,
} from '../../model/subagents.ts';
import { SubagentClock, SubagentMark, openSubagentPane } from './subagent-parts.tsx';

const box = style({
  marginBottom: 8,
  paddingX: 4,
  borderRadius: 'lg',
  backgroundColor: 'gray-50',
  borderWidth: 1,
  borderStyle: 'solid',
  borderColor: 'gray-200',
});
const head = style({ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, font: 'ui-sm' });
const headKey = style({ flexShrink: 0, fontWeight: 'bold', color: 'gray-800' });
const headSum = style({ minWidth: 0, color: 'gray-700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const list = style({
  display: 'flex',
  flexDirection: 'column',
  gap: 2,
  maxHeight: 240,
  margin: 0,
  padding: 0,
  overflow: 'auto',
  listStyleType: 'none',
});
const row = style({
  display: 'flex',
  alignItems: 'center',
  gap: 8,
  boxSizing: 'border-box',
  width: 'full',
  minHeight: 36,
  margin: 0,
  paddingX: 8,
  paddingY: 4,
  borderWidth: 0,
  borderRadius: 'default',
  textAlign: 'start',
  font: 'ui-sm',
  color: 'gray-800',
  backgroundColor: { default: 'transparent', isHovered: 'gray-100' },
  transition: 'colors',
  cursor: 'default',
  outlineStyle: { default: 'none', isFocusVisible: 'solid' },
  outlineColor: 'focus-ring',
  outlineWidth: 2,
});
const main = style({ display: 'flex', flexDirection: 'column', gap: 2, flexGrow: 1, flexShrink: 1, minWidth: 0 });
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const;
const what = style({ ...ellipsis, fontWeight: 'medium' });
const now = style({ ...ellipsis, font: 'ui-xs', color: { default: 'gray-600', isFailed: 'red-900' } });
const time = style({ flexShrink: 0, font: 'ui-xs', color: 'gray-500', whiteSpace: 'nowrap' });
const chev = style({ flexShrink: 0, display: 'inline-flex', color: 'gray-500' });
/** 数字不跳宽（style macro 没有这一项）。 */
const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

/**
 * 输入框上方的子智能体（产品设计 §3.2.3「子智能体」，原型 agent-subagents.jsx `AgentSubagentDock`）：有在跑的、或最近一句用户消息之后
 * 派过的才出现，在待办上面。收起时「子智能体 · 1 个在运行、1 个失败 · 构建 G1 打样镜头」；点开一行一个：状态标记、交给它的事、
 * 下面一句它此刻在做的（失败写原因、结束写结论第一行）、右边用时，点一行在功能区开它的标签。不放动画，在跑的只让用时每秒跳。
 * 默认收起；换会话时由调用方换 key 收起。
 */
export function SubagentDock({ items, conversationId, cwd }: { items: readonly TimelineItem[]; conversationId: Id; cwd?: string | null }) {
  const rows = useMemo(() => dockSubagents(items), [items]);
  const records = useMemo(() => {
    const ids = new Set(rows.map((r) => r.id));
    const map = new Map<Id, SubagentChild[]>();
    if (!ids.size) return map;
    for (const item of items) {
      if ((item.kind !== 'tool-call' && item.kind !== 'subagent-message') || !item.parentId || !ids.has(item.parentId)) continue;
      const list = map.get(item.parentId);
      if (list) list.push(item);
      else map.set(item.parentId, [item]);
    }
    return map;
  }, [items, rows]);
  if (!rows.length) return null;
  return (
    <section className={box} aria-label={C.dock}>
      <Disclosure isQuiet size="S">
        <DisclosureTitle>
          <span className={head}>
            <span className={headKey}>{C.dock}</span>
            <span className={headSum}>{dockSummary(rows)}</span>
          </span>
        </DisclosureTitle>
        <DisclosurePanel>
          <ul className={list}>
            {rows.map((item) => (
              <li key={item.id}>
                <DockRow item={item} record={records.get(item.id)} conversationId={conversationId} cwd={cwd} />
              </li>
            ))}
          </ul>
        </DisclosurePanel>
      </Disclosure>
    </section>
  );
}

function DockRow({
  item,
  record,
  conversationId,
  cwd,
}: {
  item: Subagent;
  record: readonly SubagentChild[] | undefined;
  conversationId: Id;
  cwd?: string | null;
}) {
  const state = subagentState(item);
  const title = subagentTitle(item);
  const line = subagentLine(item, record, cwd);
  const took = subagentTook(item);
  return (
    <RACButton
      className={(s) => row(s)}
      aria-label={C.openLabel(title, C.state[state])}
      onPress={() => openSubagentPane(item, conversationId)}>
      <SubagentMark state={state} />
      <span className={main}>
        <span className={what}>{title}</span>
        {line ? <span className={now({ isFailed: state === 'failed' })}>{line}</span> : null}
      </span>
      {state === 'running' ? (
        <SubagentClock item={item} className={time} />
      ) : took !== null ? (
        <span className={time} style={tabular}>
          {durationLabel(took)}
        </span>
      ) : null}
      <span className={chev}>
        <ChevronRight />
      </span>
    </RACButton>
  );
}
