import type { Harness, Logger } from '@baocut/harness';
import { isTerminal, type JobManager } from '@baocut/jobs';
import type { Id, JobRecord } from '@baocut/protocol';

/** 结束后等多久再交给 Harness（毫秒）：智能体正在 `jobs_wait` 等它时，给等待返回、记为看过留出时间。 */
export const JOB_INBOX_DELAY_MS = 1500;

type Finished = Pick<JobRecord, 'jobId' | 'attempt'>;
type InboxTarget = Pick<Harness, 'jobFinished' | 'jobNotDelivered'>;

/**
 * 完成收件箱（架构设计 §7.2）：会话里的智能体提交的 Job 结束了、它在回合里没看结果时，交给 Harness 告诉它（`Harness.jobFinished`
 * 决定插话、唤醒还是不告诉）。
 *
 * - 只看智能体提交的顶层 Job（排除流程步骤与自译进度记录）的 `completed` 与 `failed`；取消、中断、待核对的不交；
 * - 智能体用 `jobs_inspect` / `jobs_wait` 看到了这次结束（`markSeen`）就不交；结束后先等 `delayMs`，给正在等它的 `jobs_wait` 返回；
 * - 每次结束（Job 与第几次尝试）只交一次；`jobs_retry` 之后是新的一次。只在内存里，Runtime 重启前结束的不补交。
 */
export class JobInbox {
  readonly #harness: InboxTarget;
  readonly #log: Logger;
  readonly #delayMs: number;
  /** 智能体看到过的结束。交过之后不再需要，删掉。 */
  readonly #seen = new Set<string>();
  /** 已经排上（等着交或交过）的结束。 */
  readonly #handled = new Set<string>();
  /** 每个还会投递的尝试对应的任务，含等待 jobs_wait 返回的短暂窗口。 */
  readonly #pending = new Map<string, Id>();
  readonly #timers = new Set<ReturnType<typeof setTimeout>>();
  readonly #unsubscribe: () => void;
  #closed = false;

  constructor(options: { jobs: Pick<JobManager, 'onChange' | 'list'>; harness: InboxTarget; log: Logger; delayMs?: number }) {
    this.#harness = options.harness;
    this.#log = options.log;
    this.#delayMs = options.delayMs ?? JOB_INBOX_DELAY_MS;
    for (const job of options.jobs.list()) if (!isTerminal(job.state)) this.#onChange(job);
    this.#unsubscribe = options.jobs.onChange((job) => this.#onChange(job));
  }

  /** 智能体看到了一个 Job 的记录（`jobs_inspect`，`jobs_wait` 也经它）：是终态时，这次结束不用再交。 */
  markSeen(job: Pick<JobRecord, 'jobId' | 'attempt' | 'state' | 'kind' | 'parentJobId'>): void {
    if (job.parentJobId || job.kind === 'agentTranslate' || (job.state !== 'completed' && job.state !== 'failed')) return;
    const key = keyOf(job);
    if (this.#pending.delete(key) || !this.#handled.has(key)) this.#seen.add(key);
  }

  /** 不在每轮结束时复制整本 Job 账本，只查仍可能投递的顶层 Job。 */
  pending(taskId: Id): number {
    let count = 0;
    for (const owner of this.#pending.values()) if (owner === taskId) count++;
    return count;
  }

  close(): void {
    this.#closed = true;
    this.#unsubscribe();
    for (const timer of this.#timers) clearTimeout(timer);
    this.#pending.clear();
    this.#timers.clear();
  }

  #onChange(job: JobRecord): void {
    if (this.#closed || job.parentJobId || job.submitter.kind !== 'agent' || job.kind === 'agentTranslate') return;
    const key = keyOf(job);
    if (this.#handled.has(key)) return;
    const { id: conversationId, taskId } = job.submitter;
    if (job.state === 'cancelled' || job.state === 'interrupted' || job.state === 'needs-reconciliation') {
      this.#pending.delete(key);
      this.#harness.jobNotDelivered(conversationId, taskId, job.state);
      return;
    }
    if (!this.#seen.has(key)) this.#pending.set(key, taskId);
    if (job.state !== 'completed' && job.state !== 'failed') return;
    this.#handled.add(key);
    const finished = { conversationId, taskId, jobId: job.jobId, kind: job.kind, attempt: job.attempt, state: job.state };
    const timer = setTimeout(() => {
      this.#timers.delete(timer);
      this.#pending.delete(key);
      if (this.#seen.delete(key)) {
        this.#harness.jobNotDelivered(conversationId, taskId, 'seen');
        return;
      }
      this.#harness
        .jobFinished(finished)
        .catch((error: unknown) =>
          this.#log.warn('Failed to tell the agent a job finished', { conversationId, jobId: job.jobId, error: String(error) }),
        );
    }, this.#delayMs);
    timer.unref?.();
    this.#timers.add(timer);
  }
}

function keyOf(job: Finished): string {
  return `${job.jobId}#${job.attempt}`;
}
