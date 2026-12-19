import type { CheckDefinition, CheckResult, Id } from '@baocut/protocol';
import type { TaskContractLog } from '@baocut/runtime-storage';
import { contextBlock } from './context-tags.ts';

/** Runtime 的计数来自写入后的产物。key 标识一件交付物，不能随批次或下一句变化。 */
export interface WorkProgress {
  key: string;
  done: number;
  text: string;
}

export interface UnfinishedWork {
  runningJobs: number;
  items: readonly (string | WorkProgress)[];
}

interface OpenCheck {
  check: CheckDefinition;
  failed: CheckResult | null;
}

/** 只看当前必过项。沿用 id 改了验收内容，之前的结果就不能用来交付。 */
export function pendingChecks(log: TaskContractLog): OpenCheck[] {
  const latest = log.revisions.at(-1);
  if (!latest) return [];
  const current = new Map<Id, CheckResult>();
  for (const result of log.checkResults) current.set(result.checkId, result);
  return latest.acceptanceChecks.flatMap((check): OpenCheck[] => {
    if (!check.required) return [];
    const result = current.get(check.checkId);
    if (result) {
      const original = log.revisions[result.contractRevision - 1]?.acceptanceChecks.find((c) => c.checkId === check.checkId);
      if (original?.kind === check.kind && original.description === check.description) {
        if (result.outcome === 'passed' || (result.outcome === 'skipped' && (result.recordedBy === 'user' || result.note))) return [];
        if (result.outcome === 'failed') return [{ check, failed: result }];
      }
    }
    return [{ check, failed: null }];
  });
}

/** 一次任务执行内共用，只有可核对的新进展能重置连续停滞次数。 */
export class Continuation {
  #turns = 0;
  #stalled = 0;
  readonly #best = new Map<string, number>();
  #mostVerified = 0;
  #afterReminder = false;

  /** 交后台结果时不消耗停滞次数；同样受总回合数限制。 */
  advance(work: UnfinishedWork, verified: number, job: boolean): 'continue' | 'stalled' | 'limit' {
    if (this.#turns >= 128) return 'limit';
    let progress = verified > this.#mostVerified;
    this.#mostVerified = Math.max(verified, this.#mostVerified);
    const active = new Set<string>();
    for (const item of work.items) {
      if (typeof item === 'string') continue;
      active.add(item.key);
      const best = this.#best.get(item.key) ?? 0;
      if (item.done > best) progress = true;
      this.#best.set(item.key, Math.max(item.done, best));
    }
    // 覆盖全文时 Runtime 拿掉这一项。给验收留出一轮；同一项反复出现、消失不能反复算进展。
    for (const [key, best] of this.#best) {
      if (!active.has(key) && best !== Infinity) {
        this.#best.set(key, Infinity);
        progress = true;
      }
    }
    if (progress) this.#stalled = 0;
    else if (this.#afterReminder && !job && ++this.#stalled >= 2) return 'stalled';
    this.#afterReminder = !job;
    this.#turns++;
    return 'continue';
  }
}

export function unfinishedText(checks: readonly OpenCheck[], items: UnfinishedWork['items']): string {
  return contextBlock(
    '<baocut-unfinished>',
    [
      'Your turn ended, but this task still has unfinished work:',
      ...checks.map(({ check, failed }) =>
        failed
          ? `- Required acceptance check ${check.checkId} was recorded as failed${failed.note ? ` (${failed.note})` : ''}: ${check.description}`
          : `- Required acceptance check ${check.checkId} has no recorded result: ${check.description}`,
      ),
      ...items.map((item) => `- ${typeof item === 'string' ? item : item.text}`),
      'Continue now. A saved batch, a page boundary, or a progress report is not a stopping point. Process all remaining batches in this turn, then verify the requested deliverables.',
      'Before another batch, use tasks_update_contract to add any missing required checks for requested follow-up work such as bilingual captions. Keep existing checks.',
      'Use tasks_record_check for each verified result. Skip with a note only if the check no longer applies.',
      ...(checks.some((open) => open.failed)
        ? ['A failed required check is still unfinished: fix what failed and record the check again; if it cannot pass, say why.']
        : []),
      'If blocked on user input, permissions, configuration or budget, record a failed check with blockedBy and a specific note. Tell the user what is missing. Do not repeat denied actions.',
    ],
    '</baocut-unfinished>',
  );
}
