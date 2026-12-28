import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Id, type JobRecord, type RecordingSummary, type WorkItem } from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';
import { silentLogger } from '@baocut/harness';
import { BotKit, type TurnContext } from './testing/bot-kit.ts';
import { attachThreadRecordings, endedRecording, recordingQuestion, taskRecordings } from './task-recordings.ts';

/** bot 的任务里录屏（docs/design/bots §10.4，BOTS-25、BOTS-26）：停在「等你处理」、没录成时停下写原因、继续后再填一次。 */

const recordingJob = (patch: Partial<JobRecord> = {}): JobRecord =>
  ({
    jobId: 'job_rec',
    kind: 'recording',
    state: 'cancelled',
    submitter: { kind: 'agent', id: 'conv_thread', taskId: 'task_1' },
    recording: { recordingId: 'rec_1' },
    error: null,
    ...patch,
  }) as unknown as JobRecord;

describe('endedRecording', () => {
  it('names the recording and why it did not finish; finished, running and other jobs are not an end', () => {
    expect(endedRecording(recordingJob())).toEqual({ recordingId: 'rec_1', reason: RcBot.recordingDiscarded().text, failed: false });
    expect(endedRecording(recordingJob({ error: { code: 'RECORDING_CANCELLED', message: 'Closed' } as JobRecord['error'] }))).toMatchObject({ reason: 'Closed' });
    expect(endedRecording(recordingJob({ state: 'failed', error: { code: 'X', message: 'No screen' } as JobRecord['error'] }))).toEqual({ recordingId: 'rec_1', reason: 'No screen', failed: true });
    expect(endedRecording(recordingJob({ state: 'interrupted' }))).toMatchObject({ reason: RcBot.recordingInterrupted().text });
    for (const job of [recordingJob({ state: 'completed' }), recordingJob({ state: 'running' }), recordingJob({ parentJobId: 'job_p' }), recordingJob({ recording: undefined })]) {
      expect(endedRecording(job)).toBeNull();
    }
  });
});

describe('taskRecordings', () => {
  const summary = (patch: Partial<RecordingSummary>): RecordingSummary => ({ recordingId: 'rec_1', state: 'waiting', requestedBy: { conversationId: 'conv_thread' }, ...patch }) as RecordingSummary;

  it('finds the recording this conversation asked for and cancels it only while it waits for Start', async () => {
    let live: RecordingSummary | null = summary({});
    const cancelled: Id[] = [];
    const recordings = taskRecordings({
      status: () => live,
      cancel: async (id: Id) => {
        cancelled.push(id);
        return live!;
      },
    });
    expect(recordings.current('conv_thread')).toBe('rec_1');
    expect(recordings.current('conv_other')).toBeNull();
    await recordings.dropWaiting('rec_other');
    live = summary({ state: 'recording' });
    await recordings.dropWaiting('rec_1');
    expect(cancelled).toEqual([]);
    live = summary({});
    await recordings.dropWaiting('rec_1');
    expect(cancelled).toEqual(['rec_1']);
    live = null;
    expect(recordings.current('conv_thread')).toBeNull();
  });
});

describe('recordings in a task', () => {
  let kit: BotKit;
  beforeEach(async () => {
    kit = await BotKit.open();
  });
  afterEach(async () => {
    await kit.close();
  });

  let seq = 0;
  /** 任务的智能体填好录制启动器（`record` 做的事），再交报告。 */
  const setUp = (ctx: TurnContext): Id => {
    const recordingId = `rec_${++seq}`;
    kit.recordings.live = { recordingId, conversationId: ctx.conversationId, state: 'waiting' };
    return recordingId;
  };

  const ask = { text: 'Open the recorder and press Start.', options: [{ label: 'Done' }] };

  async function waiting(report: Record<string, unknown> = { stop: 'needs-input', question: ask }): Promise<{ item: WorkItem; recordingId: Id }> {
    let recordingId: Id = '';
    kit.thread = async (ctx) => {
      recordingId = setUp(ctx);
      await ctx.call('thread_report', { headline: 'The recorder is set up.', ...report });
    };
    const started = await kit.startTask('Record the new settings page');
    await kit.until(() => kit.item(started.id).active?.state !== 'working');
    await kit.settle();
    kit.thread = () => {};
    return { item: kit.item(started.id), recordingId };
  }

  /** 录制 Job 结束了（`jobs.onChange` 上收到的那一下）。 */
  function jobEnded(item: WorkItem, recordingId: Id, patch: Partial<JobRecord> = {}): void {
    if (kit.recordings.live?.recordingId === recordingId) kit.recordings.live = null;
    let emit: (job: JobRecord) => void = () => {};
    attachThreadRecordings({ onChange: (fn: (job: JobRecord) => void) => ((emit = fn), () => {}) } as never, kit.bot, silentLogger);
    emit(recordingJob({ submitter: { kind: 'agent', id: item.threadId!, taskId: 'task_1' } as JobRecord['submitter'], recording: { recordingId } as JobRecord['recording'], ...patch }));
  }

  it('waits for the user with the recording on the task, in the words of the agent and without options', async () => {
    const { item, recordingId } = await waiting();
    expect(item.active?.state).toBe('needsInput');
    expect(item.question).toMatchObject({ text: ask.text, options: [], askedBy: 'thread', recordingId });
  });

  it('waits for the user whatever the report says while the recorder is waiting for Start', async () => {
    const { item, recordingId } = await waiting({ stop: 'done' });
    expect(item.active?.state).toBe('needsInput');
    expect(item.question).toEqual(recordingQuestion(null, recordingId));
    expect(item.question?.text).toBe(RcBot.recordingReady().text);
  });

  it.each([
    ['closed', {}, RcBot.recordingDiscarded().text, 0],
    ['failed', { state: 'failed', error: { code: 'X', message: 'The window is gone.' } }, 'The window is gone.', 1],
  ] as const)('stops with the reason when the recording is %s, and Continue sets it up again', async (_name, patch, reason, notified) => {
    const { item, recordingId } = await waiting();
    const before = kit.notifications().length;
    jobEnded(item, recordingId, patch as unknown as Partial<JobRecord>);
    const stopped = await kit.until(() => (kit.item(item.id).active?.state === 'blocked' ? kit.item(item.id) : null));
    expect(stopped.active).toMatchObject({ code: 'BOT_RECORDING_ENDED', reason });
    expect(stopped.question).toMatchObject({ askedBy: 'system' });
    // 通知在状态落盘之后才发，机器忙时比 settle 晚：该有的先等到，再看有没有多发。
    if (notified) await kit.until(() => kit.notifications().length > before);
    await kit.settle();
    // 用户自己关掉的不再通知，失败的通知一次。
    expect(kit.notifications().length - before).toBe(notified);

    let attended: boolean | undefined;
    let next: Id = '';
    kit.thread = async (ctx) => {
      attended = kit.bot.runOf(ctx.conversationId)?.attended;
      next = setUp(ctx);
      await ctx.call('thread_report', { headline: 'Set up again.', stop: 'needs-input', question: ask });
    };
    await kit.bot.userTransition(item.id, { type: 'unblocked', cause: 'user' });
    await kit.until(() => kit.item(item.id).question?.recordingId === next && next);
    await kit.settle();
    expect(attended).toBe(true);
    expect(kit.turns(item.threadId!).at(-1)).toContain('Call record again');
    expect(kit.item(item.id).active?.state).toBe('needsInput');
  });

  it('goes back to work when the recording finished, in the same task, with nothing left to ask', async () => {
    const { item, recordingId } = await waiting();
    const thread = item.threadId!;
    const taskId = kit.items(thread).filter((i) => i.kind === 'task').at(-1)!.id;
    let during: { state: string | undefined; question: WorkItem['question'] } | undefined;
    kit.thread = async (ctx) => {
      during = { state: kit.item(item.id).active?.state, question: kit.item(item.id).question };
      await ctx.call('thread_report', { headline: 'The cut is ready.', stop: 'needs-review' });
    };
    kit.recordings.live = null;
    jobEnded(item, recordingId, { state: 'completed' });
    expect(await kit.harness.jobFinished({ conversationId: thread, taskId, jobId: 'job_rec', kind: 'recording', attempt: 1, state: 'completed' })).toBe('woke');
    await kit.until(() => kit.item(item.id).active?.state === 'needsReview');
    await kit.settle();
    expect(during).toEqual({ state: 'working', question: null });
    expect(kit.bot.getItem(item.id).reports.at(-1)?.headline).toBe('The cut is ready.');
  });

  it('ignores a recording the task no longer waits for: replaced, or ended while the agent works', async () => {
    const { item } = await waiting();
    jobEnded(item, 'rec_replaced', { error: { code: 'RECORDING_REPLACED', message: 'x' } as JobRecord['error'] });
    await kit.settle();
    expect(kit.item(item.id).active?.state).toBe('needsInput');
  });

  it('drops the waiting recording when the task is resolved', async () => {
    const first = await waiting();
    await kit.bot.userTransition(first.item.id, { type: 'dismiss' });
    await kit.until(() => kit.item(first.item.id).status === 'resolved');
    await kit.settle();
    expect(kit.recordings.dropped).toEqual([first.recordingId]);
  });

  it('after a restart the recording is gone: the task stops and waits for Continue instead of starting by itself', async () => {
    const { item } = await waiting();
    await kit.restart({
      whileDown: async () => {
        kit.recordings.live = null;
      },
    });
    const after = kit.item(item.id);
    expect(after.active).toMatchObject({ state: 'blocked', code: 'BOT_RECORDING_ENDED', reason: RcBot.recordingInterrupted().text });
    expect(after.question).toMatchObject({ askedBy: 'system' });
    expect(kit.turns(item.threadId!)).toEqual([]);
  });
});
