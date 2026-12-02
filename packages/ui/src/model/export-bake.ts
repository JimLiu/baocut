import { prerenderStaleness, type Id, type JobRecord, type VideoSnapshot } from '@baocut/protocol';
import { jobLive } from './task-list.ts';

/**
 * 导出被拒时「烘焙这些画面」的事实（代码包规范 §7.5，设计稿 export-bake.jsx）：哪些段还要烘、这部视频正在跑的烘焙任务、
 * 任务烘到第几段。界面只读这些，烘与停经 `compositions.bake` / `jobs.cancel`。
 */

/** 这几个实例里还要烘的：还在视频里、是代码画面、没有替身或替身过期。视频还没读到时照原样。 */
export function remainingBake(video: VideoSnapshot | null, itemIds: readonly Id[]): Id[] {
  if (!video) return [...itemIds];
  const sequences = Object.values(video.sequences);
  return itemIds.filter((itemId) => {
    for (const sequence of sequences) {
      const item = sequence.items.find((i) => i.id === itemId);
      if (item) return item.type === 'composition' && prerenderStaleness(item, video.assets, sequence.fps) !== null;
    }
    return false;
  });
}

/** 这部视频排队或在跑的烘焙任务（谁起的都算），最新的那条；没有时 null。 */
export function liveBake(jobs: readonly JobRecord[], videoId: Id): JobRecord | null {
  let latest: JobRecord | null = null;
  for (const job of jobs) {
    if (job.kind !== 'bake' || job.videoId !== videoId || !jobLive(job)) continue;
    if (!latest || job.createdAt > latest.createdAt) latest = job;
  }
  return latest;
}

export interface BakeProgress {
  /** 已经烘完的段数。 */
  done: number;
  count: number;
  /** 正在烘的那段的名字（没有名字或不知道时 null）。 */
  current: string | null;
  /** 0–100；还不知道总帧数时 null。 */
  pct: number | null;
}

/**
 * 烘焙任务的进度：`compositions.bake` 起的按 `bakes` 的估计帧数累计，看出烘到第几段；`compositions.import` 的后台烘焙只有一段。
 */
export function bakeProgress(job: Pick<JobRecord, 'bakes' | 'progress' | 'state'>): BakeProgress {
  const targets = job.bakes ?? [];
  const progress = job.progress?.unit === 'frames' ? job.progress : null;
  const total = progress?.total ?? null;
  const doneFrames = Math.max(0, progress?.done ?? 0);
  const pct = total ? Math.min(100, Math.floor((100 * doneFrames) / total)) : null;
  if (!targets.length) return { done: job.state === 'completed' ? 1 : 0, count: 1, current: null, pct };
  let acc = 0;
  let done = 0;
  let current: string | null = null;
  for (const target of targets) {
    if (doneFrames >= acc + target.frames) {
      done += 1;
      acc += target.frames;
      continue;
    }
    current = target.name;
    break;
  }
  return { done, count: targets.length, current, pct };
}
