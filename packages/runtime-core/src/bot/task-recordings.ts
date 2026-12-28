import type { Logger } from '@baocut/harness';
import type { JobManager } from '@baocut/jobs';
import { BOT_LIMITS, type Id, type JobRecord, type WorkItem, type WorkItemQuestion } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import type { RecordingService } from '../recordings/recording-service.ts';
import type { BotService } from './bot-service.ts';

/**
 * bot 的任务里录屏（docs/design/bots §10.4）：任务会话的 `record` 停在等待开始，任务随之停在「等你处理」，任务卡里放录制卡；录完那次的
 * Job 叫醒任务接着剪；没录成（关掉了启动器、丢弃了、失败了）任务停下写明原因，点「继续」再填一次。
 */
export interface TaskRecordings {
  /** 这个任务会话要的那次录制还没结束时是它的 id。 */
  current(conversationId: Id): Id | null;
  /** 还没按开始的那次作废；已经在录的不动。 */
  dropWaiting(recordingId: Id): Promise<void>;
}

export function taskRecordings(service: Pick<RecordingService, 'status' | 'cancel'>): TaskRecordings {
  const live = () => service.status();
  return {
    current: (conversationId) => {
      const recording = live();
      return recording?.requestedBy?.conversationId === conversationId ? recording.recordingId : null;
    },
    dropWaiting: async (recordingId) => {
      const recording = live();
      if (recording?.recordingId === recordingId && recording.state === 'waiting') await service.cancel(recordingId);
    },
  };
}

/** 等用户录屏时任务上的问题：智能体自己写了就用它的话，选项去掉（录制卡上有按钮）。 */
export function recordingQuestion(asked: WorkItemQuestion | null, recordingId: Id): WorkItemQuestion {
  const text = asked?.text ?? RcBot.recordingReady().text;
  return { text: [...text].slice(0, BOT_LIMITS.questionText).join(''), kind: 'input', options: [], pick: null, risky: false, askedBy: 'thread', approvalId: null, recordingId };
}

/** 任务停在这次录制上。 */
export function waitsForRecording(item: WorkItem, recordingId?: Id): boolean {
  if (item.status !== 'active' || item.active?.state !== 'needsInput' || !item.question?.recordingId) return false;
  return recordingId === undefined || item.question.recordingId === recordingId;
}

/** 没录成的那次：哪一次、为什么。录完了的、还没结束的是 null。 */
export function endedRecording(job: Pick<JobRecord, 'parentJobId' | 'state' | 'recording' | 'error'>): { recordingId: Id; reason: string; failed: boolean } | null {
  if (job.parentJobId || !job.recording) return null;
  const { recordingId } = job.recording;
  if (job.state === 'failed') return { recordingId, reason: job.error?.message ?? RcBot.recordingInterrupted().text, failed: true };
  if (job.state === 'cancelled') return { recordingId, reason: job.error?.message ?? RcBot.recordingDiscarded().text, failed: false };
  if (job.state === 'interrupted') return { recordingId, reason: RcBot.recordingInterrupted().text, failed: false };
  return null;
}

/** 任务要的录制没录成时，把任务停下。 */
export function attachThreadRecordings(jobs: Pick<JobManager, 'onChange'>, bot: Pick<BotService, 'recordingEnded'>, log: Logger): () => void {
  return jobs.onChange((job) => {
    if (job.submitter.kind !== 'agent') return;
    const ended = endedRecording(job);
    if (!ended) return;
    bot.recordingEnded(job.submitter.id, ended).catch((error: unknown) => log.warn('Stopping a task after its recording ended failed', { jobId: job.jobId, error: String(error) }));
  });
}
