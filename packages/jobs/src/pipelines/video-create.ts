import fs from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJsonAtomic } from '@baocut/runtime-storage';
import type { DocumentRecord, Id, JobRecord, JobState, JobSubmitter, PipelineCreateScope, Rate, Sequence, TranscribeRequest, TranscriptStyle } from '@baocut/protocol';
import type { VideoPlace } from '../application-ledger.ts';
import { JobsVideoCreate } from '@baocut/protocol/messages/jobs/video-create.ts';
import { asLocalized } from '../job-text.ts';
import { probeVideoFormat, type MediaToolResolver, type VideoFormatProbe } from './ffmpeg.ts';
import { chooseFrameRate, parseFrameRate } from './footage-frames.ts';
import { PipelineStepError, type PipelineStepContext, type ProgressReporter } from './pipeline.ts';
import type { PipelineVideos } from './translate.ts';
import type { PipelineTargets, VideoLease } from './video-target.ts';

/**
 * 视频工具共用的几步（架构设计 §7.9）：新建视频、把一个文件以链接素材导入（新建的视频与时间线还空着的视频同一笔事务放上主轨）、
 * 提交转写并等它。
 * 从链接导入（`link-import.ts`）与转录（`transcribe.ts`）都用这一份。
 *
 * 中断之后重试不重复做（流程的产出在步骤完成时才记下，「做完了、还没记下」的窗口靠下面各自的办法认回）：
 * - 新建视频：先在项目（或会话的来源目录）里占下目录（`PipelineTargets.reserve`，占下之后别的新建都跳过它），把位置写进这次运行的 staging
 *   （`create-intent.json`，失败与中断时保留），再新建到那里。重试时读回位置：那里已经有视频就认回它，还是空目录就建进去。
 * - 导入：事务的 `commandId` 固定（`<父任务>:import`），先按它向引擎查回执，提交过的直接用回执里的素材。
 * - 转写：先在 Job Ledger 里找这次运行提交过的转写 Job（`submitter` 是这个父任务、同一个视频与素材），完成了的直接用、
 *   还在跑的接着等，不再提交第二个（否则重试会多出一份转写）。
 */

/** 新建视频的意图：占下的位置。 */
const CREATE_INTENT = 'create-intent.json';

/** 导入要用到的视频能力：有回执查询时先查（重启之后的重试）。 */
export type MediaVideos = PipelineVideos & {
  /** 按 `commandId` 查已经提交的事务的回执；没有时 null。 */
  receipt?(videoId: Id, commandId: Id): Promise<{ refs: Record<string, Id> } | null>;
  /** 根序列（`place: 'if-empty'` 时看时间线空不空）；没打开时 null。 */
  rootSequence?(videoId: Id): Sequence | null;
};

/** 常见的精确帧率：ffprobe 读出的平均帧率（`2997/100`、`5994/100`）吸附到这些上。 */
const STANDARD_RATES: Rate[] = [
  { num: 24000, den: 1001 },
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30000, den: 1001 },
  { num: 30, den: 1 },
  { num: 50, den: 1 },
  { num: 60000, den: 1001 },
  { num: 60, den: 1 },
];

/** 新视频的编辑帧率不超过它：120 fps 的慢动作素材按 60 编辑，导出不会大一倍。 */
const MAX_SEQUENCE_FPS = 60;

/**
 * 从媒体新建的视频用哪个编辑帧率（架构设计 §7.9「新建视频是流程的一步」）：名义帧率与平均帧率按 `chooseFrameRate` 选（可变帧率的
 * 手机素材用平均帧率），吸附到最近的常见精确帧率（差 0.5% 以内），否则取整；高于 60 时除以最小的整数降到 60 以内（120 → 60，100 → 50）。
 * 两个都认不出时 null（用 `videos.create` 的缺省）。
 */
export function sequenceFrameRate(rates: { rate: string; average: string | null }): Rate | null {
  if (!parseFrameRate(rates.rate) && !(rates.average && parseFrameRate(rates.average))) return null;
  const chosen = chooseFrameRate(rates.rate, rates.average);
  let value = chosen.num / chosen.den;
  if (value > MAX_SEQUENCE_FPS) value /= Math.ceil(value / MAX_SEQUENCE_FPS);
  const distance = (rate: Rate) => Math.abs(rate.num / rate.den - value) / value;
  const nearest = STANDARD_RATES.reduce((best, rate) => (distance(rate) < distance(best) ? rate : best));
  return distance(nearest) < 0.005 ? { ...nearest } : { num: Math.max(1, Math.round(value)), den: 1 };
}

/** 新视频的画布不超过它（导出的上限，`export-worker` 的输出尺寸检查）：更大的按比例缩进来。 */
const MAX_CANVAS = 8192;
/** 画布的最小边（`videos_create` 的下限）。 */
const MIN_CANVAS = 16;

/**
 * 从媒体新建的视频用多大的画布（架构设计 §7.9「新建视频是流程的一步」）：媒体显示出来的大小，与引擎导入时算的显示尺寸同一种
 * 算法（像素宽高比乘在编码宽上，转 ±90° 时宽高对调），按比例缩进 8192 以内，各边取最近的偶数（导出只收偶数尺寸），不小于 16。
 * 读不出宽高时 null（用 `videos.create` 的缺省）。
 */
export function sequenceCanvas(probe: Pick<VideoFormatProbe, 'width' | 'height' | 'rotation' | 'sampleAspectRatio'>): { width: number; height: number } | null {
  if (!(probe.width > 0) || !(probe.height > 0)) return null;
  const sar = /^(\d+):(\d+)$/.exec(probe.sampleAspectRatio ?? '');
  const aspect = sar && Number(sar[1]) > 0 && Number(sar[2]) > 0 ? Number(sar[1]) / Number(sar[2]) : 1;
  let width = probe.width * aspect;
  let height = probe.height;
  const quarter = ((Math.round(probe.rotation / 90) % 4) + 4) % 4;
  if (quarter % 2 === 1) [width, height] = [height, width];
  const scale = Math.min(1, MAX_CANVAS / width, MAX_CANVAS / height);
  const even = (value: number) => Math.max(MIN_CANVAS, Math.min(MAX_CANVAS, 2 * Math.round((value * scale) / 2)));
  return { width: even(width), height: even(height) };
}

/** 新视频按媒体定下的格式：编辑帧率与画布；读不出的项不给，用 `videos.create` 的缺省。 */
export interface MediaFormat {
  fps?: Rate;
  width?: number;
  height?: number;
}

/**
 * 媒体文件的格式（`sequenceFrameRate`、`sequenceCanvas`）。没有画面（音频）、没有 ffprobe 或读不出时是空的：新建照常，用缺省的
 * 帧率与画布；只有中止会抛出。
 */
export async function mediaFormat(ffprobe: MediaToolResolver | undefined, file: string, signal: AbortSignal): Promise<MediaFormat> {
  if (!ffprobe) return {};
  let probe: VideoFormatProbe | null;
  try {
    probe = await probeVideoFormat(ffprobe, file, signal);
  } catch {
    signal.throwIfAborted();
    return {};
  }
  if (!probe) return {};
  const fps = sequenceFrameRate(probe);
  const canvas = sequenceCanvas(probe);
  return { ...(fps ? { fps } : {}), ...(canvas ?? {}) };
}

/**
 * 新建视频（`target.create`）：占位、记下意图、新建（或认回），交给流程持有。`format` 是新视频的编辑帧率与画布（`mediaFormat`），
 * 没有的项用缺省；认回的视频不改。
 */
export async function createHeldVideo(
  targets: Pick<PipelineTargets, 'reserve' | 'create'>,
  context: Pick<PipelineStepContext<unknown>, 'staging' | 'parentJobId' | 'hold'>,
  request: PipelineCreateScope & { name: string; format?: MediaFormat },
): Promise<VideoLease> {
  const { format, ...scope } = request;
  const file = path.join(context.staging, CREATE_INTENT);
  let intent = await readJson<{ place?: VideoPlace }>(file);
  if (!intent?.place) {
    const place = await targets.reserve(scope);
    try {
      await writeJsonAtomic(file, { place });
    } catch (error) {
      // 意图没记下：占下的空目录不留。
      await fs.rmdir(path.join(String(place.root), String(place.file))).catch(() => {});
      throw error;
    }
    intent = { place };
  }
  const lease = await targets.create({ ...scope, ...format, commandId: `${context.parentJobId}:create`, place: intent.place });
  context.hold(lease);
  return lease;
}

export interface MediaImport {
  videoId: Id;
  /** 文件的绝对路径：以链接素材导入（文件留在原处）。 */
  file: string;
  name: string;
  provenance: { origin: string; source?: unknown };
  /**
   * 同一笔事务把素材放上主轨（第一条同类轨道），从 0 开始、覆盖整段媒体（新建的视频用）；`'if-empty'` 时只在根序列上还没有
   * 任何片段时放（导入已有的空视频，例如对外服务先 `videos_create` 再下载进去）。
   */
  place: boolean | 'if-empty';
  /** 事务的标签（写进视频的历史）：目录文字的 `.text`。 */
  label: string;
}

/** 以链接素材导入一个文件（可选同一笔事务放上时间线），返回素材 ID。 */
export async function importMedia(
  videos: MediaVideos,
  context: Pick<PipelineStepContext<unknown>, 'parentJobId' | 'run'>,
  request: MediaImport,
): Promise<{ assetId: Id }> {
  const commandId = `${context.parentJobId}:import`;
  const { videoId } = request;
  // 上次提交了、产出还没记下就中断了：按命令认回那笔事务。
  const previous = await videos.receipt?.(videoId, commandId);
  if (previous?.refs.link) return { assetId: previous.refs.link };
  const state = videos.state(videoId);
  if (!state) throw new PipelineStepError('VIDEO_NOT_OPEN', JobsVideoCreate.videoClosed(), {});
  const place = request.place === 'if-empty' ? videos.rootSequence?.(videoId)?.items.length === 0 : request.place;
  const { refs } = await videos.apply(videoId, {
    commandId,
    expectedRevision: state.revision,
    label: request.label,
    run: context.run,
    operations: [
      { type: 'importAsset', path: request.file, name: request.name, ref: 'link', storage: 'linked', provenance: request.provenance },
      ...(place
        ? [
            {
              type: 'addItem' as const,
              sequenceId: state.rootSequenceId,
              asset: { ref: 'link' },
              at: { unit: 'frames' as const, value: 0 },
              alignment: 'floor-frame' as const,
            },
          ]
        : []),
    ],
  });
  const assetId = refs?.link;
  if (!assetId) throw new PipelineStepError('INTERNAL', JobsVideoCreate.noAsset(), {});
  return { assetId };
}

/** 流程里的转写：提交前检查配置、提交、等待与取消（复用 `models.transcribe` 的提交）。 */
export interface PipelineTranscriber {
  /**
   * 选定 Provider 与模型（没有配置时抛 `CAPABILITY_NOT_CONFIGURED`），一并核对断言的语言（`language`，BCP 47）与写法模型行不行，不行时
   * `invalid-request`。
   */
  check(target?: { provider?: string; model?: string; language?: string; style?: TranscriptStyle }): Promise<{ providerId: string; modelId: string }>;
  submit(request: TranscribeRequest, submitter: JobSubmitter): Promise<{ jobId: Id }>;
  /** 没有视频的转写（文件的转录）。`language` 是断言的语言（BCP 47）。 */
  submitFile?(
    request: { file: string; provider?: string; model?: string; language?: string; hint?: string; style?: TranscriptStyle },
    submitter: JobSubmitter,
  ): Promise<{ jobId: Id }>;
  settled(jobId: Id): Promise<JobState>;
  cancel(jobId: Id): Promise<unknown>;
  inspect(jobId: Id): JobRecord;
  /** Job Ledger 里的任务（重试时找这次运行提交过的转写）；没有时每次都重新提交。 */
  list?(): JobRecord[];
  /** 跟着一个任务的变化（返回取消跟随的函数）；没有时流程只显示「转写中」，看不到转写的阶段与进度。 */
  watch?(jobId: Id, listener: (job: JobRecord) => void): () => void;
}

/**
 * 把转写 Job 的阶段与进度转给这一步（`report`）：父任务的阶段跟着它，进度仍按步骤计（§7.9），步骤的子任务带着
 * 转写的进度（识别的秒数、对齐的段数）。只转在跑时的；同一阶段里按整百分比（没有总量时按完成数）变了才转，
 * 免得 Worker 的每个进度事件都多出两条任务事件。返回停止跟随的函数。
 */
export function followTranscribe(jobs: PipelineTranscriber, jobId: Id, report: ProgressReporter): () => void {
  if (!jobs.watch) return () => {};
  let last = '';
  const forward = (job: JobRecord) => {
    if (job.state !== 'running') return;
    const progress = job.progress;
    const mark = progress && progress.total ? Math.floor((progress.done / progress.total) * 100) : (progress?.done ?? '');
    const key = `${job.phase}|${progress?.unit ?? ''}|${mark}`;
    if (key === last) return;
    last = key;
    report(progress ? { ...progress } : null, job.phase);
  };
  const stop = jobs.watch(jobId, forward);
  forward(jobs.inspect(jobId));
  return stop;
}

/**
 * 提交转写并等它完成（Job 自己把语音文档应用到视频，§7.3），返回 Job 与它写入的文档。重试时先认回这次运行提交过的、
 * 完成了或还在跑的转写。
 */
export async function transcribeInVideo(
  jobs: PipelineTranscriber,
  context: Pick<PipelineStepContext<unknown>, 'parentJobId' | 'attempt' | 'signal' | 'progress'>,
  request: Omit<TranscribeRequest, 'commandId'>,
  /** 完成了的转写还能不能用（例如它写入的文档被删了时不能）；不给时都能用。还在跑的总是接着等。 */
  usable: (job: JobRecord) => boolean = () => true,
): Promise<{ jobId: Id; documentId: Id | null; artifactId: string | null; transactionId: Id | null }> {
  const { parentJobId, signal } = context;
  context.progress(null, 'transcribing');
  const earlier = (jobs.list?.() ?? [])
    .filter(
      (job) =>
        job.kind === 'transcribe' &&
        job.submitter.kind === 'pipeline' &&
        job.submitter.id === parentJobId &&
        job.videoId === request.videoId &&
        job.assetId === request.assetId &&
        ((job.state === 'completed' && usable(job)) || job.state === 'queued' || job.state === 'running'),
    )
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0))[0];
  // 每次执行一个命令：同一个命令会拿回上次失败的那个 Job。
  const commandId = context.attempt > 1 ? `${parentJobId}:transcribe:${context.attempt}` : `${parentJobId}:transcribe`;
  const { jobId } = earlier
    ? { jobId: earlier.jobId }
    : await jobs.submit({ ...request, commandId }, { kind: 'pipeline', id: parentJobId });
  const onAbort = () => void jobs.cancel(jobId).catch(() => {});
  signal.addEventListener('abort', onAbort, { once: true });
  const unfollow = followTranscribe(jobs, jobId, context.progress);
  try {
    const state = await jobs.settled(jobId);
    signal.throwIfAborted();
    if (state !== 'completed') {
      const error = jobs.inspect(jobId).error;
      throw new PipelineStepError(
        error?.code ?? 'TRANSCRIBE_FAILED',
        error ? asLocalized(error.message, error.messageRef) : JobsVideoCreate.notCompleted({ state }),
        { jobId },
      );
    }
  } finally {
    unfollow();
    signal.removeEventListener('abort', onAbort);
  }
  const record = jobs.inspect(jobId);
  const result = record.result;
  // 写入文档的那笔事务（应用提交了的最后一次）。
  const applied = record.applications?.filter((app) => app.state === 'committed').at(-1);
  return {
    jobId,
    documentId: result?.documentId ?? null,
    artifactId: result?.artifactId ?? null,
    transactionId: applied?.receipt?.transactionId ?? null,
  };
}

/** 这次写入的文稿区分出几位说话人（文档版本概要里的 `speakerCount`）；读不出时 null。转录与从链接导入的摘要都用它。 */
export function speakerCountOf(record: DocumentRecord | undefined): number | null {
  const summary = record?.revisions[record.currentRevision]?.summary;
  const count = summary && typeof summary === 'object' ? (summary as { speakerCount?: unknown }).speakerCount : undefined;
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null;
}
