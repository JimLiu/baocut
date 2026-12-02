import { useEffect, useRef, useState } from 'react';
import type { ExportSettings, Id, JobRecord } from '@baocut/protocol';
import { Button, Content, Heading, InlineAlert, ProgressBar } from '@react-spectrum/s2';
import CheckmarkCircle from '@react-spectrum/s2/icons/CheckmarkCircle';
import { iconStyle, style } from '@react-spectrum/s2/style' with { type: 'macro' };
import { bakeProgress, liveBake, remainingBake } from '../../model/export-bake.ts';
import { bakeProblemItems, type ExportProblem } from '../../model/export-rejection.ts';
import { jobErrorText } from '../../model/localized-text.ts';
import { useRuntime } from '../../runtime/context.tsx';
import { useJobs } from '../../state/jobs-store.ts';
import { useVideo } from '../../state/video-store.ts';
import { EXPORT_COPY } from './export-copy.ts';
import { ProblemAlert } from './export-parts.tsx';
import { RemedyButtons } from './export-remedy.tsx';
import { refreshReviewExports } from './review-export.tsx';

/**
 * 导出被拒时就地烘焙代码画面（代码包规范 §7.5–§7.6，设计稿 export-bake.jsx）：
 *
 * - 拒绝卡片里「烘焙这些画面」是主操作，与「跳过它们再导出」并排；点了调 `compositions.bake`，Runtime 起一条 `bake` 任务按顺序烘完。
 * - 烘焙在跑时（谁起的都算）卡片换成进度，关掉弹层照跑；成片的导出按钮置灰（`useBakeLive`）。
 * - 烘完不自动导出：卡片换成一句「已烘焙，可以导出了」，用户再点导出（重新预检）。停止或烘失败时已烘好的留着，剩下的回到拒绝卡片，
 *   失败原因写在卡片里。
 * - 审片页没有 jobs 主题：起任务后立刻拉一次，之后靠弹层开着时的每秒轮询；「停止烘焙」只给这个会话起的任务（`jobs.cancel` 只认自己的）。
 */

/** 这个窗口起的烘焙任务：审片页只能停这些。重开弹层也记得。 */
const startedHere = new Set<Id>();
/** 这个窗口看着在跑过的烘焙任务（按视频）：结束后卡片据此给「已烘焙」或失败原因。 */
const watched = new Map<Id, Id>();

const wrap = style({ marginTop: 12 });
const lines = style({ display: 'flex', flexDirection: 'column', gap: 4, font: 'ui-sm', overflowWrap: 'anywhere' });
const bar = style({ marginTop: 4 });
const mono = style({ font: 'code-sm' });
const acts = style({ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8 });
const done = style({ display: 'flex', alignItems: 'center', gap: 4, marginTop: 12, font: 'ui-xs', color: 'green-900', '--iconPrimary': { type: 'fill', value: 'currentColor' } });

/** 这部视频排队或在跑的烘焙任务（谁起的都算）；没有时 null。 */
export function useBakeLive(videoId: Id): JobRecord | null {
  return useJobs((s) => liveBake(s.jobs, videoId));
}

/** 烘焙在跑时的进度卡片。 */
function RunningCard({ job }: { job: JobRecord }) {
  const runtime = useRuntime();
  const [stopping, setStopping] = useState(false);
  const p = bakeProgress(job);
  const canStop = !runtime.review || startedHere.has(job.jobId);
  const label = [EXPORT_COPY.bakeCount(p.done, p.count), p.current].filter(Boolean).join(' · ');
  return (
    <div className={wrap}>
      <InlineAlert variant="informative">
        <Heading>{EXPORT_COPY.bakeRunning}</Heading>
        <Content>
          <div className={lines}>
            <div className={bar}>
              <ProgressBar aria-label={EXPORT_COPY.bakeRunning} isIndeterminate={p.pct == null} value={p.pct ?? undefined} />
            </div>
            <span className={mono}>{label}</span>
            <span>{EXPORT_COPY.bakeNote}</span>
          </div>
          {canStop ? (
            <div className={acts}>
              <Button
                variant="secondary"
                size="S"
                isPending={stopping}
                onPress={async () => {
                  setStopping(true);
                  try {
                    await runtime.cancelJob(job.jobId);
                    if (runtime.review && job.videoId) await refreshReviewExports(runtime, job.videoId);
                  } finally {
                    setStopping(false);
                  }
                }}>
                {EXPORT_COPY.bakeStop}
              </Button>
            </div>
          ) : null}
        </Content>
      </InlineAlert>
    </div>
  );
}

function DoneNote() {
  return (
    <div className={done}>
      <CheckmarkCircle styles={iconStyle({ size: 'S' })} />
      {EXPORT_COPY.bakeDone}
    </div>
  );
}

/**
 * 导出弹层里的烘焙卡片。`problem` 是上一次提交被拒的原因（带 `bake` 时这里接管整张卡片）；没有被拒时只在烘焙在跑、
 * 或这个窗口看着烘完时出现。
 */
export function BakeAlert({
  problem,
  settings,
  videoId,
  busy,
  onSubmit,
}: {
  problem: ExportProblem | null;
  settings: ExportSettings | null;
  videoId: Id;
  busy: boolean;
  onSubmit: (settings: ExportSettings, dir?: string | null) => void;
}) {
  const runtime = useRuntime();
  const running = useBakeLive(videoId);
  const video = useVideo((s) => (s.video?.videoId === videoId ? (s.video.state?.video ?? null) : null));
  const jobs = useJobs((s) => s.jobs);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cannot, setCannot] = useState(0);
  const bake = problem?.bake ?? null;
  const remaining = bake ? remainingBake(video, bake.itemIds) : [];

  // 看着在跑的那条记下来：结束后给结果。
  const runningId = running?.jobId ?? null;
  useEffect(() => {
    if (runningId) watched.set(videoId, runningId);
  }, [runningId, videoId]);
  const lastId = watched.get(videoId) ?? null;
  const last = !running && lastId ? (jobs.find((j) => j.jobId === lastId) ?? null) : null;
  const failure = last?.state === 'failed' ? (jobErrorText(last.error) ?? '') : null;
  // 新的一次被拒（另一份 problem）时，上一轮的错误与「烘不了」不再适用。
  const seenProblem = useRef(problem);
  useEffect(() => {
    if (seenProblem.current === problem) return;
    seenProblem.current = problem;
    watched.delete(videoId);
    setError(null);
    setCannot(0);
  }, [problem, videoId]);

  if (running) return <RunningCard job={running} />;
  // 没被拒时只在烘完之后、还没再导出过时给「已烘焙」那一句。
  const exportedSince = !!last && jobs.some((j) => j.kind === 'export' && j.videoId === videoId && j.createdAt > last.createdAt);
  if (!bake) return last?.state === 'completed' && !exportedSince ? <DoneNote /> : null;
  if (!remaining.length) return <DoneNote />;

  const start = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const result = await runtime.bakeCompositions(videoId, remaining);
      if (result.jobId) {
        startedHere.add(result.jobId);
        watched.set(videoId, result.jobId);
      }
      setCannot(result.skipped.filter((s) => s.reason === 'retimed' || s.reason === 'no-manifest').length);
      if (runtime.review) await refreshReviewExports(runtime, videoId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  };

  const failed = error ?? failure;
  const partial = !failed && last?.state === 'completed' && remaining.length > cannot && remaining.length < bake.itemIds.length;
  const hint = [
    problem?.hint,
    failed != null ? EXPORT_COPY.bakeFailed(failed) : null,
    partial ? EXPORT_COPY.bakeIncomplete(remaining.length) : null,
    cannot ? EXPORT_COPY.bakeCannot(cannot) : null,
  ]
    .filter(Boolean)
    .join('\n');
  return (
    <ProblemAlert
      problem={{ ...problem!, items: bakeProblemItems(bake, remaining.length), hint: hint || null }}
      actions={
        <>
          {cannot < remaining.length ? (
            <Button variant="accent" size="S" isPending={submitting} isDisabled={busy} onPress={() => void start()}>
              {EXPORT_COPY.bakeButton}
            </Button>
          ) : null}
          {settings && problem?.remedy ? <RemedyButtons problem={problem} settings={settings} videoId={videoId} busy={busy} onSubmit={onSubmit} /> : null}
        </>
      }
    />
  );
}
