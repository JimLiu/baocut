import { intlLocale, type Id, type SubAgentInfo, type SubAgentState, type TimelineItem } from '@baocut/protocol';
import { durationLabel, stepCountLabel } from './agent-turn.ts';
import { SUBAGENT_COPY as C } from './subagent-copy.ts';
import { toolStep } from './thread.ts';

type Item<K extends TimelineItem['kind']> = Extract<TimelineItem, { kind: K }>;
type ToolCall = Item<'tool-call'>;

/**
 * 子智能体（产品设计 §3.2.2「子智能体」，架构设计 §3.1「子智能体」；原型 model-agent-subagents.js）：主智能体交给子智能体的那一步
 * （`info.type === 'subAgent'`、没有 `parentId`）。它自己的状态在 `info.state`，跟子智能体本身走，不跟交出它的那次调用走：
 * 在后台跑的，那一步当场返回（`status` 是 completed），子智能体还在跑。它的步骤（`tool-call`）与它说的话（`subagent-message`）
 * 带 `parentId` 挂在这一步下。
 */
export type Subagent = ToolCall & { info: SubAgentInfo };

/** 挂在子智能体下面的条目：它的步骤与它说的话，按先后。 */
export type SubagentChild = ToolCall | Item<'subagent-message'>;

export function isSubagent(item: TimelineItem | null | undefined): item is Subagent {
  return item?.kind === 'tool-call' && item.info?.type === 'subAgent' && !item.parentId;
}

/** 子智能体自己的状态；没有（旧记录、不报状态的驱动）时按那一步的状态。 */
export function subagentState(item: Subagent): SubAgentState {
  if (item.info.state) return item.info.state;
  if (item.status === 'running') return 'running';
  if (item.status === 'failed') return 'failed';
  if (item.status === 'interrupted' || item.status === 'declined') return 'stopped';
  return 'completed';
}

export const isBackground = (item: Subagent): boolean => item.info.background === true;

/** 它走的工具步骤（不含它说的话）。 */
export function subagentSteps(children: readonly SubagentChild[] | undefined): ToolCall[] {
  return (children ?? []).filter((child): child is ToolCall => child.kind === 'tool-call');
}

/** 一条会话里挂在这个子智能体下的条目，按先后。 */
export function subagentChildren(items: readonly TimelineItem[], id: Id): SubagentChild[] {
  return items.filter(
    (item): item is SubagentChild => (item.kind === 'tool-call' || item.kind === 'subagent-message') && item.parentId === id,
  );
}

/** 开始的时刻（毫秒）：驱动报的，没有时用那一步出现的时刻。 */
export function subagentStartedAt(item: Subagent): number {
  const at = Date.parse(item.info.startedAt ?? item.createdAt);
  return Number.isFinite(at) ? at : NaN;
}

/** 结束后的用时：开始到结束；没有结束时刻时，前台的用那一步的用时（后台那一步的用时只是交出去的那一下）。 */
export function subagentTook(item: Subagent): number | null {
  if (subagentState(item) === 'running') return null;
  const start = subagentStartedAt(item);
  const end = item.info.endedAt ? Date.parse(item.info.endedAt) : NaN;
  if (Number.isFinite(start) && Number.isFinite(end)) return Math.max(0, end - start);
  return isBackground(item) ? null : item.durationMs;
}

/**
 * 步骤行与列表行右侧的标签：类型、后台、步数、结束后的用时。`optional` 的在窄处先让位，给交给它的事留地方。
 * 在跑时的已用时间由视图自己每秒算（`subagentStartedAt`），不在这里。
 */
export function subagentMeta(item: Subagent, children: readonly SubagentChild[] | undefined): { text: string; optional?: boolean }[] {
  const out: { text: string; optional?: boolean }[] = [];
  if (item.info.agentType) out.push({ text: item.info.agentType, optional: true });
  if (isBackground(item)) out.push({ text: C.background, optional: true });
  const steps = subagentSteps(children).length;
  if (steps) out.push({ text: stepCountLabel(steps) });
  const took = subagentTook(item);
  if (took !== null) out.push({ text: durationLabel(took) });
  return out;
}

/** 它交回来的结论：驱动报的；旧记录里前台的那一步用工具输出。 */
export function subagentResult(item: Subagent): string | null {
  if (item.info.result?.trim()) return item.info.result;
  if (isBackground(item) || subagentState(item) !== 'completed') return null;
  return item.output?.trim() ? item.output : null;
}

function firstLine(text: string): string {
  return (text.trim().split('\n')[0] ?? '').replace(/\*\*/g, '').trim();
}

/** 在跑时它此刻在做的：最后一步是工具时「类别 · 摘要」，是它说的话时取第一行；还没有记录时「刚开始」。不在跑时为空。 */
export function subagentNow(item: Subagent, children: readonly SubagentChild[] | undefined, cwd?: string | null): string {
  if (subagentState(item) !== 'running') return '';
  const last = children?.at(-1);
  if (!last) return C.justStarted;
  if (last.kind === 'subagent-message') return firstLine(last.text);
  const step = toolStep(last, cwd);
  return [step.label, step.summary].filter(Boolean).join(' · ');
}

/** 输入框上方那一行展开后每行下面的一句：在跑写它此刻在做的，失败写原因，结束写结论的第一行。 */
export function subagentLine(item: Subagent, children: readonly SubagentChild[] | undefined, cwd?: string | null): string {
  const state = subagentState(item);
  if (state === 'running') return subagentNow(item, children, cwd);
  if (state === 'failed') return item.info.error || C.state.failed;
  if (state === 'stopped') return C.state.stopped;
  const result = subagentResult(item);
  return (result && firstLine(result)) || C.state.completed;
}

/** 功能区头部的状态：在跑「在后台运行」/「运行中」，失败带原因。 */
export function subagentStatusLine(item: Subagent): string {
  const state = subagentState(item);
  if (state === 'running') return isBackground(item) ? C.inBackground : C.state.running;
  if (state === 'failed') return item.info.error ? C.failedWith(item.info.error) : C.state.failed;
  return C.state[state];
}

/** 交给它的事，没有时「子智能体」。 */
export function subagentTitle(item: Subagent | null | undefined): string {
  return item?.info.description?.trim() || C.untitled;
}

/** 「1.2K tokens」「8,400 tokens」：按界面语言缩写。 */
export function tokensLabel(count: number | undefined): string | null {
  if (!count || count <= 0) return null;
  const format = new Intl.NumberFormat(intlLocale(), count >= 10_000 ? { notation: 'compact', maximumFractionDigits: 1 } : {});
  return C.tokens(format.format(count));
}

/**
 * 输入框上方那一行列哪几个：还在跑的，加上最近一句用户消息之后派出的（结束了也留到下一句用户消息）。按先后。
 * 子智能体之外不看：没有一个时这一行不出现。
 */
export function dockSubagents(items: readonly TimelineItem[]): Subagent[] {
  let latest = -1;
  items.forEach((item, i) => {
    if (item.kind === 'user-message') latest = i;
  });
  return items.filter((item, i): item is Subagent => isSubagent(item) && (subagentState(item) === 'running' || i > latest));
}

/**
 * 收起时的一句：「1 个在运行 · 构建 G1 打样镜头」「2 个在运行、1 个失败」「3 个都已结束」「2 个已结束、1 个失败」。
 * 只有一个在跑时带上它的事；停止的算进已结束。
 */
export function dockSummary(rows: readonly Subagent[]): string {
  if (!rows.length) return '';
  const count = (state: SubAgentState) => rows.filter((row) => subagentState(row) === state).length;
  const running = count('running');
  const failed = count('failed');
  if (running) {
    const head = failed ? C.runningFailed(running, failed) : C.running(running);
    const only = running === 1 ? rows.find((row) => subagentState(row) === 'running') : undefined;
    const what = only?.info.description?.trim();
    return what ? `${head} · ${what}` : head;
  }
  if (failed) return failed === rows.length ? C.failed(failed) : C.endedFailed(rows.length - failed, failed);
  if (!count('completed')) return C.stopped(rows.length);
  return C.done(rows.length);
}

/**
 * 功能区标签里显示的条目：交给它的话放在最前（像一句用户消息），然后是它的记录（步骤照会话线程排成步骤组，说的话是回复）；
 * 结束后把交回来的结论当作最后一句话，已经是记录里最后一句话时不重复。条目都是只给这个标签画的，不进会话。
 */
export function subagentPaneItems(item: Subagent, children: readonly SubagentChild[]): TimelineItem[] {
  const out: TimelineItem[] = [];
  const base = { createdAt: item.createdAt, taskId: null };
  const prompt = item.info.prompt?.trim();
  if (prompt) out.push({ ...base, kind: 'user-message', id: `${item.id}/prompt`, text: prompt });
  for (const child of children) {
    if (child.kind === 'subagent-message') {
      out.push({ kind: 'agent-message', id: child.id, createdAt: child.createdAt, taskId: null, text: child.text, streaming: false });
    } else {
      // 子智能体再派的那一步也是它的一步：在这里按普通步骤排，不再往下收。
      const { parentId: _parent, ...step } = child;
      out.push({ ...step, taskId: null });
    }
  }
  const result = subagentState(item) === 'completed' ? subagentResult(item) : null;
  const last = children.at(-1);
  if (result && !(last?.kind === 'subagent-message' && last.text.trim() === result.trim())) {
    out.push({ ...base, kind: 'agent-message', id: `${item.id}/result`, text: result, streaming: false });
  }
  return out;
}
