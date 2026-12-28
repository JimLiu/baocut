// i18n-ignore-file: evidence reasons for the model (English)
import fs from 'node:fs/promises';
import path from 'node:path';
import { moneyToMicros, type Evidence, type Id, type JobRecord, type Money, type Project, type ResourceRef, type RevertPlan, type TaskBudgetPolicy, type UsageRecord, type VideoVersionList, type WorkItem } from '@baocut/protocol';
import { sumMoney } from './bot-budget.ts';
import type { BotWorkspace } from './bot-service.ts';

/*
 * BotWorkspace 接到 Runtime 的服务上（技术方案 §13.5、§9.5）：项目来自 Harness，视频来自 Space 目录，证据按 Job 记录核对。
 * 依赖都是取值函数，Space 目录比 Bot 服务晚建好。
 */

export interface RuntimeWorkspaceDeps {
  projects: () => Project[];
  videos: () => { entryId: Id; dir: string; projectId: Id | null; videoId: Id | null; lastActivityAt: string }[];
  /** Job 记录；没有这个 Job 时抛错或返回 undefined。 */
  job: (jobId: Id) => JobRecord | undefined;
  /** 视频的版本记录，新的在前（`VideoService.listVersions`）；读不出时抛错。 */
  versions: (videoId: Id) => Promise<VideoVersionList>;
  /** 任务的预算与用量（授权账本）；不给时不做 80% 的预算提醒。 */
  taskBudget?: (taskId: Id) => TaskBudgetPolicy | null;
  /** 用量账本的全部记录（§14.5 频道花费）；不给时不算频道预算。 */
  usage?: () => Promise<UsageRecord[]>;
  /**
   * 整体撤销（BOT-EX-19）：打开视频（读版本、回到版本都要视频开着）与以用户的身份回到某一版（用户在任务上点的）。
   * 线程自己的「改回去」不走这里：只算出该回到哪一版，由线程用普通的视频工具去做，照样过授权、确认与保护范围。不给时不提供撤销。
   */
  openVideo?: (projectId: Id, videoId: Id) => Promise<void>;
  restoreVersion?: (videoId: Id, version: number, before: boolean) => Promise<number | null>;
}

export function runtimeWorkspace(deps: RuntimeWorkspaceDeps): BotWorkspace {
  const job = (jobId: Id): JobRecord | undefined => {
    try {
      return deps.job(jobId);
    } catch {
      return undefined;
    }
  };
  /**
   * 撤销计划：任务资源里的每部视频，线程改过的最早一版是基线（回到它开始之前）。基线之后有用户自己的改动（`user_local` 的操作）
   * 时不能只撤智能体的；有别的会话（别的任务、别的对话）的改动时整个回到基线会连它们一起撤掉，这部视频不撤（`others` 里记着）。
   * 线程没改过的视频不列。
   * 基线优先用任务上记下的（`item.baseVersions`，线程第一次改这部视频后记的）：视频引擎只留最近几版，线程最早的几版可能已经
   * 清掉了。基线那一版已不在，或没有记下而任务开始后有版本被清掉（分不清线程有没有改过它们），这部视频不撤（`blocked` 里记着），
   * 不拿后面的一版顶替。
   */
  const inspect = async (item: WorkItem): Promise<{ plan: RevertPlan; others: Set<Id>; blocked: Set<Id> }> => {
    const others = new Set<Id>();
    const blocked = new Set<Id>();
    const threadId = item.threadId;
    if (!threadId || !deps.openVideo) return { plan: { videos: [] }, others, blocked };
    const refs = new Map<Id, Id>();
    for (const ref of item.resources) if (ref.kind === 'video' || ref.kind === 'video-range') refs.set(ref.videoId, ref.projectId);
    const videos: RevertPlan['videos'] = [];
    for (const [videoId, projectId] of refs) {
      let list: VideoVersionList;
      try {
        await deps.openVideo(projectId, videoId);
        list = await deps.versions(videoId);
      } catch {
        videos.push({ projectId, videoId, baseVersion: 0, userEdits: [], agentOnlyPossible: false, reason: `could not read the versions of video ${videoId}` });
        continue;
      }
      const touched = list.versions.filter((v) => v.conversations.some((c) => c.id === threadId));
      const recorded = item.baseVersions?.find((b) => b.videoId === videoId)?.version ?? null;
      if (!touched.length && recorded === null) continue;
      const baseVersion = Math.min(...touched.map((v) => v.version), ...(recorded === null ? [] : [recorded]));
      const lost = lostBaseline(list, baseVersion, recorded !== null, item.createdAt);
      if (lost) {
        blocked.add(videoId);
        videos.push({ projectId, videoId, baseVersion, userEdits: [], agentOnlyPossible: false, reason: `video ${videoId}: ${lost}` });
        continue;
      }
      const since = list.versions.filter((v) => v.version >= baseVersion);
      const userEdits = since
        .filter((v) => v.actions.some((a) => a.actor === 'user_local'))
        .map((v) => ({
          version: v.version,
          at: v.updatedAt,
          // 列出你改了什么（需求 BOT-EX-19「哪部视频、改了什么」）：只取你自己的操作。
          changes: v.actions
            .filter((a) => a.actor === 'user_local')
            .map((a) => ({ label: a.label, ...(a.labelRef ? { labelRef: a.labelRef } : {}), count: a.count })),
        }))
        .sort((a, b) => a.version - b.version);
      const other = since.filter((v) => v.conversations.some((c) => c.id !== threadId)).sort((a, b) => a.version - b.version)[0];
      if (other) others.add(videoId);
      videos.push({
        projectId,
        videoId,
        baseVersion,
        userEdits,
        agentOnlyPossible: userEdits.length === 0 && !other,
        reason: other
          ? `video ${videoId} also has changes from another conversation in version ${other.version}; undo those parts by hand`
          : userEdits.length
            ? `video ${videoId} has your own edits since version ${baseVersion}`
            : null,
      });
    }
    return { plan: { videos }, others, blocked };
  };
  const plan = async (item: WorkItem): Promise<RevertPlan> => (await inspect(item)).plan;
  const revertTools = deps.openVideo && deps.restoreVersion ? { openVideo: deps.openVideo, restoreVersion: deps.restoreVersion } : null;
  return {
    async verifyEvidence(evidence: Evidence, item: WorkItem, since: string) {
      // 证据要属于这条任务（§7.5）：Job 是任务的线程提交的，或者落在任务资源里的视频上；版本同理。
      const itemVideos = new Set(item.resources.flatMap((r) => (r.kind === 'video' || r.kind === 'video-range' ? [r.videoId] : [])));
      const byThread = (record: JobRecord) => !!item.threadId && record.submitter.kind === 'agent' && record.submitter.id === item.threadId;
      const ofItem = (record: JobRecord) => byThread(record) || (!!record.videoId && itemVideos.has(record.videoId));
      switch (evidence.kind) {
        case 'job': {
          const record = job(evidence.jobId);
          if (!record) return `job ${evidence.jobId} not found`;
          if (!ofItem(record)) return `job ${evidence.jobId} was not run by this task's thread or on one of its videos`;
          if (record.state !== 'completed') return `job ${evidence.jobId} is ${record.state}`;
          if (record.attempt !== evidence.attempt) return `job ${evidence.jobId} is on attempt ${record.attempt}`;
          if (record.createdAt < since) return `job ${evidence.jobId} finished before this task started`;
          return null;
        }
        case 'export': {
          const record = job(evidence.exportId);
          if (!record) return `export ${evidence.exportId} not found`;
          if (record.kind !== 'export') return `job ${evidence.exportId} is a ${record.kind} job, not an export`;
          if (record.videoId && record.videoId !== evidence.videoId) return 'the export belongs to another video';
          if (!ofItem(record) && !itemVideos.has(evidence.videoId)) return `export ${evidence.exportId} was not made by this task's thread or from one of its videos`;
          if (record.state !== 'completed') return `export ${evidence.exportId} is ${record.state}`;
          if (record.createdAt < since) return 'the export is older than this task';
          return null;
        }
        case 'video-version': {
          const known = safe(deps.videos).some((v) => v.videoId === evidence.videoId && v.projectId === evidence.projectId);
          if (!known) return `video ${evidence.videoId} not found in that project`;
          // 只认视频此刻的最新一版，而且是这条任务开始之后才有的：编号或修订号都要对得上。
          let newest: VideoVersionList['versions'][number] | undefined;
          try {
            newest = (await deps.versions(evidence.videoId)).versions[0];
          } catch {
            return `could not read the versions of video ${evidence.videoId}`;
          }
          if (!newest) return `video ${evidence.videoId} has no versions`;
          const touchedByThread = !!item.threadId && newest.conversations.some((c) => c.id === item.threadId);
          if (!itemVideos.has(evidence.videoId) && !touchedByThread) {
            return `video ${evidence.videoId} is not one of this task's videos and its newest version is not from this task's thread`;
          }
          if (String(newest.version) !== evidence.version && newest.toRevision !== evidence.version) {
            return `video ${evidence.videoId} is at version ${newest.version}, not ${evidence.version}`;
          }
          if (newest.updatedAt < since) return `version ${evidence.version} is older than this task`;
          return null;
        }
        case 'past-date':
          return null;
      }
    },
    async describe(ref: ResourceRef) {
      if (ref.kind === 'video' || ref.kind === 'video-range') {
        const video = safe(deps.videos).find((v) => v.videoId === ref.videoId);
        const project = deps.projects().find((p) => p.id === ref.projectId);
        if (!video) return null;
        return `video "${path.basename(video.dir)}" in project "${project?.name ?? ref.projectId}", last changed ${video.lastActivityAt.slice(0, 10)}`;
      }
      if (ref.kind === 'file') return `file ${path.basename(ref.path)}`;
      return null;
    },
    ...(deps.taskBudget
      ? {
          budgetUsed(_conversationId: Id, taskId: Id | null) {
            if (!taskId) return null;
            let policy: TaskBudgetPolicy | null;
            try {
              policy = deps.taskBudget!(taskId);
            } catch {
              return null;
            }
            return policy ? budgetFraction(policy) : null;
          },
        }
      : {}),
    ...(deps.usage
      ? {
          async channelSpend(conversationIds: ReadonlySet<Id>, since: { day: string; month: string }) {
            const records = await deps.usage!();
            const day: Money[] = [];
            const month: Money[] = [];
            const all = new Map<Id, Money[]>();
            for (const record of records) {
              if (record.cost.kind !== 'reported') continue;
              const owner = ownerOf(record, conversationIds, job);
              if (!owner) continue;
              const money = { amount: record.cost.amount, currency: record.cost.currency };
              all.set(owner, [...(all.get(owner) ?? []), money]);
              if (record.at < since.month) continue;
              month.push(money);
              if (record.at >= since.day) day.push(money);
            }
            const byConversation = Object.fromEntries([...all].map(([id, amounts]) => [id, sumMoney(amounts)]));
            return { day: sumMoney(day), month: sumMoney(month), byConversation };
          },
        }
      : {}),
    ...(revertTools
      ? {
          revertPlan: plan,
          async revert(item: WorkItem, keepUserEdits: boolean) {
            const { plan: current, others, blocked } = await inspect(item);
            const restored: { videoId: Id; version: number }[] = [];
            for (const video of current.videos) {
              if (!video.baseVersion) continue;
              // 别的会话也改过的视频不整体撤：会连别人的改动一起撤掉。
              if (others.has(video.videoId)) continue;
              // 任务开始之前的那一版已经不在：回不到，也不拿后面的一版顶替。
              if (blocked.has(video.videoId)) continue;
              if (keepUserEdits && !video.agentOnlyPossible) continue;
              const version = await revertTools.restoreVersion(video.videoId, video.baseVersion, true);
              if (version !== null) restored.push({ videoId: video.videoId, version });
            }
            return restored;
          },
          async baselines(item: WorkItem) {
            const recorded = new Set((item.baseVersions ?? []).map((b) => b.videoId));
            const { plan: current, blocked } = await inspect(item);
            return current.videos
              .filter((v) => v.baseVersion > 0 && !recorded.has(v.videoId) && !blocked.has(v.videoId))
              .map((v) => ({ projectId: v.projectId, videoId: v.videoId, version: v.baseVersion }));
          },
          async revertThread(item: WorkItem, to: 'before-thread' | number) {
            if (!item.threadId) return [];
            const videos = (await plan(item)).videos.filter((v) => v.baseVersion > 0);
            // 线程自己撤：有用户或别的会话的改动时不动，由用户在任务上决定。
            const mixed = videos.find((v) => !v.agentOnlyPossible);
            if (mixed) throw new Error(mixed.reason ?? `video ${mixed.videoId} has edits by someone else`);
            if (typeof to === 'number' && videos.length !== 1) throw new Error('a version number only works when the task changed exactly one video');
            return videos.map((video) =>
              to === 'before-thread' ? { videoId: video.videoId, version: video.baseVersion, before: true } : { videoId: video.videoId, version: to, before: false },
            );
          },
        }
      : {}),
    async jobsFinished(jobIds: readonly Id[]) {
      // 找不到记录的 Job 不再等：线程给错了 id，或记录已经清掉。挂住的（interrupted、needs-reconciliation）由 hungJob 管。
      return jobIds.every((id) => {
        const state = job(id)?.state;
        return state === undefined || state === 'completed' || state === 'failed' || state === 'cancelled';
      });
    },
    async changedSince(item: WorkItem, since: string) {
      const after = Date.parse(since);
      for (const ref of item.resources) {
        if (ref.kind === 'file') {
          const stat = await fs.stat(ref.path).catch(() => null);
          if (stat && stat.mtimeMs > after) return true;
        } else if (ref.kind === 'video' || ref.kind === 'video-range') {
          // 先看目录里记的活动时间，变了才读版本；线程自己改的（归在它名下的版本）不算。
          const entry = deps.videos().find((v) => v.videoId === ref.videoId);
          if (!entry || Date.parse(entry.lastActivityAt) <= after) continue;
          const list = await deps.versions(ref.videoId).catch(() => null);
          const byOthers = list?.versions.some((v) => Date.parse(v.updatedAt) > after && !v.conversations.some((c) => c.id === item.threadId));
          if (byOthers) return true;
        }
      }
      return false;
    },
    async hungJob(jobIds: readonly Id[]) {
      for (const id of jobIds) {
        const record = job(id);
        if (record && (record.state === 'needs-reconciliation' || record.state === 'interrupted')) return record.kind;
      }
      return null;
    },
  };
}

/**
 * 回到基线之前要的那一版还在不在。视频引擎从最旧的未命名版本删起（中间删的会并进后一版，归属的会话也一起并过去），
 * 所以只有最旧的一段会整段消失：最旧的一版不是 1 号，就有版本被清掉了。
 */
function lostBaseline(list: VideoVersionList, baseVersion: number, recorded: boolean, taskStart: string | undefined): string | null {
  const kept = list.versions.map((v) => v.version);
  if (!kept.length) return null;
  const oldest = Math.min(...kept, ...list.unreadable);
  if (baseVersion < oldest) return `version ${baseVersion}, where this task's first change starts, is no longer kept`;
  if (recorded || oldest <= 1) return null;
  // 没记下基线：被清掉的版本若有在任务开始之后的，分不清线程是不是从那里开始改的。
  const first = list.versions.find((v) => v.version === oldest);
  const startedAt = first ? (first.startedAt ?? first.updatedAt) : undefined;
  if (taskStart && startedAt && startedAt < taskStart) return null;
  return `older versions from while this task ran are no longer kept, so its first change cannot be found`;
}

/** 用了预算的几成（0–1）：金额上限按同币种的已花与预留算，次数上限按已调用与预留的次数算，两者取大；没有上限时 null。 */
export function budgetFraction(policy: TaskBudgetPolicy): number | null {
  const parts: number[] = [];
  if (policy.cap) {
    const cap = policy.cap;
    const limit = moneyToMicros(cap.amount);
    const used = [...policy.usage.spent, ...policy.usage.reserved].filter((m) => m.currency === cap.currency).reduce((sum, m) => sum + moneyToMicros(m.amount), 0n);
    parts.push(limit > 0n ? Number((used * 10_000n) / limit) / 10_000 : 1);
  }
  if (policy.maxCalls) parts.push((policy.usage.calls + policy.usage.reservedCalls) / policy.maxCalls);
  return parts.length ? Math.min(1, Math.max(...parts)) : null;
}

/** 这笔用量记在哪个会话名下（会话自己调的，或会话里的智能体提交的 Job）；不在这些会话里的返回 null。 */
function ownerOf(record: UsageRecord, ids: ReadonlySet<Id>, job: (jobId: Id) => JobRecord | undefined): Id | null {
  const conversationId = record.ref?.conversationId;
  if (conversationId) return ids.has(conversationId) ? conversationId : null;
  const jobId = record.ref?.jobId;
  if (!jobId) return null;
  const submitter = job(jobId)?.submitter;
  return submitter?.kind === 'agent' && ids.has(submitter.id) ? submitter.id : null;
}

function safe<T>(fn: () => T[]): T[] {
  try {
    return fn();
  } catch {
    return [];
  }
}
