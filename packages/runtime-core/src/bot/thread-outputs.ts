import path from 'node:path';
import type { Logger } from '@baocut/harness';
import { LINK_IMPORT_PIPELINE, type JobManager } from '@baocut/jobs';
import type { Id, JobRecord, VideoRef } from '@baocut/protocol';
import type { BotService } from './bot-service.ts';

/**
 * 线程的导出、生成的文件与新建的视频挂到它的任务上（BOT-VE-03、技术方案 §5.4、docs/design/bots §7.3），线程不必再写进报告。
 * 顶层 Job 结束时交出它发布到磁盘上的文件；流程新建的视频在那一步完成时就交，后面的步骤失败了视频也找得到；链接下载的原视频
 * 只记成任务的资源。每次结束（Job 与第几次尝试）、每个视频只交一次；不是线程提交的由 `BotService` 丢掉。
 *
 * `refOf` 是打开着的视频的位置与名字：流程与录制登记它时都还持有着新建的视频。
 */
export function attachThreadJobOutputs(
  jobs: Pick<JobManager, 'onChange'>,
  bot: Pick<BotService, 'recordThreadOutputs' | 'recordThreadVideo' | 'recordThreadSources'>,
  refOf: (videoId: Id) => Pick<VideoRef, 'source' | 'name'> | null,
  log: Logger,
): () => void {
  const handled = new Set<string>();
  const once = (key: string, jobId: Id, run: () => Promise<void>) => {
    if (handled.has(key)) return;
    handled.add(key);
    run().catch((error: unknown) => log.warn('Attaching thread outputs failed', { jobId, error: String(error) }));
  };
  return jobs.onChange((job) => {
    const { submitter } = job;
    if (submitter.kind !== 'agent') return;
    const video = createdVideo(job);
    if (video) {
      once(`${job.jobId}#${video.videoId}`, job.jobId, async () => {
        const ref = refOf(video.videoId);
        const projectId = ref?.source.projectId ?? video.projectId;
        if (projectId) await bot.recordThreadVideo(submitter.id, { projectId, videoId: video.videoId, name: ref?.name ?? video.name });
      });
    }
    const files = publishedFiles(job);
    if (files.length) once(`${job.jobId}#${job.attempt}`, job.jobId, () => bot.recordThreadOutputs(submitter, files));
    const sources = downloadedSources(job);
    if (sources.length) once(`${job.jobId}#${job.attempt}`, job.jobId, () => bot.recordThreadSources(submitter, sources));
  });
}

/**
 * 一个结束了的顶层 Job 发布到磁盘上的文件（`result.outputs[].path`：导出、文件转码、改图……）。部分发布后失败的导出照样列出
 * 已经发布的。没结束的、固定流程里的一步不算；链接下载拿回来的是原料不是产物，也不算。
 */
export function publishedFiles(job: Pick<JobRecord, 'state' | 'parentJobId' | 'pipeline' | 'result'>): string[] {
  if (job.parentJobId || (job.state !== 'completed' && job.state !== 'failed')) return [];
  if (job.pipeline?.name === LINK_IMPORT_PIPELINE) return [];
  return (job.result?.outputs ?? []).flatMap((o) => (o.path ? [o.path] : []));
}

/** 链接下载发布到保存位置的媒体（分段下载时每段一个）：发布那一步完成了就算，后面的步骤失败不影响。平台字幕不列。 */
export function downloadedSources(job: Pick<JobRecord, 'state' | 'parentJobId' | 'pipeline'>): string[] {
  if (job.parentJobId || job.pipeline?.name !== LINK_IMPORT_PIPELINE) return [];
  if (job.state !== 'completed' && job.state !== 'failed') return [];
  const output = stepOutput(job, 'publish');
  if (!output) return [];
  const sections = Array.isArray(output.sections) ? (output.sections as { media?: unknown }[]).map((s) => s.media) : [];
  return [...new Set([output.media, ...sections])].filter((file): file is string => typeof file === 'string');
}

/** 固定流程（转写、链接导入）新建的视频，或录制导入到的视频；没有时 null。 */
export function createdVideo(job: Pick<JobRecord, 'parentJobId' | 'pipeline' | 'recording'>): { videoId: Id; projectId: Id | null; name: string } | null {
  if (job.parentJobId) return null;
  const recorded = job.recording?.result?.videoId;
  if (recorded) return { videoId: recorded, projectId: null, name: recorded };
  const output = stepOutput(job, 'create');
  if (typeof output?.videoId !== 'string') return null;
  const place = output.place as { file?: unknown; scope?: { projectId?: unknown } } | undefined;
  return {
    videoId: output.videoId,
    projectId: typeof place?.scope?.projectId === 'string' ? place.scope.projectId : null,
    name: typeof place?.file === 'string' ? path.basename(place.file) : output.videoId,
  };
}

function stepOutput(job: Pick<JobRecord, 'pipeline'>, name: string): Record<string, unknown> | null {
  const step = job.pipeline?.steps.find((s) => s.name === name);
  return step?.status === 'completed' ? ((step.output as Record<string, unknown> | null) ?? null) : null;
}
