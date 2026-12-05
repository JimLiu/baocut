import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import type { Id } from '@baocut/protocol';
import { PixelLoader } from '@react-spectrum/ai/loader';
import { style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { footerLabel, gapBetween, rowKind, type RowKind } from '../../model/agent-turn.ts';
import { SUBAGENT_COPY as C } from '../../model/subagent-copy.ts';
import {
  isSubagent,
  subagentChildren,
  subagentMeta,
  subagentPaneItems,
  subagentStartedAt,
  subagentState,
  subagentStatusLine,
  subagentTitle,
  tokensLabel,
  type Subagent,
} from '../../model/subagents.ts';
import { buildThread, type ThreadBlock } from '../../model/thread.ts';
import type { WorkspaceItem } from '../../model/workspace.ts';
import { useConversationMeta } from '../../state/directory-store.ts';
import { useTimelineItems, useTimelineLoaded } from '../../state/timeline-store.ts';
import { loaderSequence } from '../thread/agent-loader-icons.ts';
import { AgentMessage, UserMessage } from '../thread/messages.tsx';
import { StepsGroup } from '../thread/steps-group.tsx';
import { SubagentClock, SubagentMark } from '../thread/subagent-parts.tsx';
import { column, threadVars } from '../thread/thread.tsx';
import { useNow } from '../use-now.ts';
import '../thread/agent-thread.css';

const pane = style({ display: 'flex', flexDirection: 'column', flexGrow: 1, minWidth: 0, minHeight: 0, backgroundColor: 'gray-25' });
const gone = style({ display: 'flex', alignItems: 'center', justifyContent: 'center', flexGrow: 1, padding: 24, font: 'ui', color: 'gray-600' });
const header = style({
  flexShrink: 0,
  display: 'flex',
  alignItems: 'start',
  gap: 12,
  paddingX: 16,
  paddingTop: 16,
  paddingBottom: 12,
  borderStyle: 'solid',
  borderColor: 'gray-200',
  borderTopWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderBottomWidth: 1,
});
const markBox = style({ display: 'inline-flex', marginTop: 4 });
const titleBox = style({ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 });
const name = style({ margin: 0, font: 'title', color: 'gray-900', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
const facts = style({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 4, font: 'ui-sm', color: 'gray-600' });
const stateText = style({
  fontWeight: 'medium',
  color: { default: 'gray-800', isRunning: 'blue-900', isCompleted: 'green-1000', isFailed: 'red-900' },
});
const fact = style({ whiteSpace: 'nowrap' });
const scroller = style({ flexGrow: 1, minHeight: 0, overflowY: 'auto' });
const row = style({ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 });
const note = style({
  flexShrink: 0,
  margin: 0,
  paddingX: 16,
  paddingTop: 8,
  paddingBottom: 12,
  borderStyle: 'solid',
  borderColor: 'gray-200',
  borderTopWidth: 1,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderBottomWidth: 0,
  font: 'ui-xs',
  color: 'gray-500',
});

const NO_UNDO: ReadonlySet<Id> = new Set();
const NO_SUBSTEPS = new Map();

/**
 * 功能区的子智能体标签（产品设计 §3.3，原型 agent-subagents.jsx `WorkspaceSubagent`）：头部是交给它的事、状态与类型 · 模型 · 步数 ·
 * 用时 · tokens；下面是它的记录，只读，用会话线程同一套消息：交给它的话在最前（像一句用户消息），然后它说的话与走的步骤，结束后是它
 * 交回的结论。在跑时末尾一个「正在工作 · 3:12」，记录跟着长，停在底部时跟到底。没有输入框：要改方向，在会话里对主智能体说。
 * 记录就是会话时间线里挂在这一步下的条目（`parentId`），不另外取。
 */
export function SubagentPane({ item: tab }: { item: Extract<WorkspaceItem, { kind: 'subagent' }> }) {
  const items = useTimelineItems(tab.conversationId);
  const loaded = useTimelineLoaded(tab.conversationId);
  const cwd = useConversationMeta(tab.conversationId)?.cwd ?? null;
  const found = items.find((item) => item.id === tab.itemId);
  const agent = isSubagent(found) ? found : null;
  const record = useMemo(() => (agent ? subagentChildren(items, agent.id) : []), [items, agent]);
  if (!agent) return loaded ? <div className={gone}>{C.gone}</div> : null;
  return <SubagentRecord item={agent} record={record} conversationId={tab.conversationId} cwd={cwd} />;
}

function SubagentRecord({
  item,
  record,
  conversationId,
  cwd,
}: {
  item: Subagent;
  record: ReturnType<typeof subagentChildren>;
  conversationId: Id;
  cwd: string | null;
}) {
  const state = subagentState(item);
  const running = state === 'running';
  const blocks = useMemo(() => buildThread(subagentPaneItems(item, record)), [item, record]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  }, [blocks, running]);
  // 在跑时状态已经写了「在后台运行」，标签里不再重复「后台」。
  const labels = [
    ...subagentMeta(item, record)
      .filter((meta) => !(running && meta.text === C.background))
      .map((meta) => meta.text),
    item.info.model,
    tokensLabel(item.info.tokens),
  ].filter((text): text is string => !!text);
  const started = subagentStartedAt(item);

  const rows: ReactNode[] = [];
  let prev: RowKind | null = null;
  blocks.forEach((block, i) => {
    const kind = rowKind(block);
    rows.push(
      <div key={block.id} className={row} style={{ marginTop: gapBetween(prev, kind) }}>
        <RecordBlock block={block} live={running && i === blocks.length - 1} conversationId={conversationId} cwd={cwd} />
      </div>,
    );
    prev = kind;
  });
  if (running && Number.isFinite(started)) {
    rows.push(
      <div key="footer" style={{ marginTop: gapBetween(prev, 'footer') }}>
        <LiveFooter startedAt={started} />
      </div>,
    );
  }

  return (
    <div className={pane}>
      <header className={header}>
        <span className={markBox}>
          <SubagentMark state={state} />
        </span>
        <div className={titleBox}>
          <h2 className={name}>{subagentTitle(item)}</h2>
          <div className={facts}>
            <span
              className={stateText({ isRunning: running, isCompleted: state === 'completed', isFailed: state === 'failed' })}>
              {subagentStatusLine(item)}
            </span>
            {labels.map((text) => (
              <span key={text} className={fact}>
                {text}
              </span>
            ))}
            {running ? <SubagentClock item={item} className={fact} /> : null}
          </div>
        </div>
      </header>
      <div
        ref={scrollRef}
        className={`${scroller} bc-scroll`}
        onScroll={(event) => {
          const el = event.currentTarget;
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}>
        <div className={`${column} ${threadVars}`} role="log" aria-live="polite" aria-relevant="additions">
          {rows}
        </div>
      </div>
      <p className={note}>{C.note}</p>
    </div>
  );
}

/** 记录里的一行：交给它的话、它说的话、它走的一组步骤。 */
function RecordBlock({ block, live, conversationId, cwd }: { block: ThreadBlock; live: boolean; conversationId: Id; cwd: string | null }) {
  switch (block.type) {
    case 'user':
      return <UserMessage item={block.item} conversationId={conversationId} />;
    case 'agent':
      return <AgentMessage item={block.item} conversationId={conversationId} cwd={cwd} />;
    case 'steps':
      return (
        <StepsGroup items={block.items} undone={NO_UNDO} substeps={NO_SUBSTEPS} live={live} conversationId={conversationId} cwd={cwd} />
      );
    default:
      return null;
  }
}

/** 在跑时末尾的「正在工作 · 3:12」：从子智能体开始算，只有它自己每秒重渲。 */
function LiveFooter({ startedAt }: { startedAt: number }) {
  const now = useNow(1000);
  return (
    <div className="bc-turn">
      <PixelLoader icon={loaderSequence('thinking')} size={14} className="bc-turn__loader" />
      <span className="bc-turn__live bc-shimmer">{footerLabel({ status: 'running', startedAt, now })}</span>
    </div>
  );
}
