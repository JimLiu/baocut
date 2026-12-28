import { BOT_LIMITS, type TodoItem, type WorkItem } from '@baocut/protocol';
import { clip, hasLinkOrNumber } from './text-rules.ts';

/** 任务上保留多少条做完的步骤（与 `work_items_update` 一致）。 */
const FINISHED_STEPS = 20;

/**
 * 线程的待办清单换算成任务的步骤（BOT-TK-07）：没做完的是步骤，做完的进「已完成」。带链接或长号码的条目跳过，与智能体
 * 自己写步骤时同一条规矩。已完成的按文字去重，保留先前记下的结果和时间；清单里去掉的条目不从「已完成」里删。
 */
export function stepsFromTodo(
  todo: readonly TodoItem[],
  finished: WorkItem['finishedSteps'],
  now: string,
): Pick<WorkItem, 'steps' | 'finishedSteps'> {
  const lines = todo.flatMap((t) => {
    const text = clip(t.text.replace(/\s+/g, ' ').trim(), BOT_LIMITS.stepText);
    return text && !hasLinkOrNumber(text) ? [{ text, status: t.status }] : [];
  });
  const known = new Set(finished.map((s) => s.text));
  const done = lines.filter((l) => l.status === 'completed' && !known.has(l.text)).map((l) => ({ text: l.text, result: '', at: now }));
  return {
    steps: lines
      .filter((l) => l.status !== 'completed')
      .slice(0, BOT_LIMITS.steps)
      .map((l) => ({ text: l.text, state: l.status === 'inProgress' ? 'active' : 'pending' })),
    finishedSteps: done.length ? [...finished, ...done].slice(-FINISHED_STEPS) : finished,
  };
}
