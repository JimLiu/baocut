import {
  live,
  localizeText,
  UPSCALE_IMAGE_MODEL_SPECS,
  type Conversation,
  type Id,
  type JobKind,
  type JobRecord,
  type Project,
  type TaskSummary,
} from '@baocut/protocol';
import { JOB_PHASE_LABEL, TASK_KIND_LABEL, TASK_STATUS_LABEL, TASK_VIEW_COPY, VIDEO_CARD_COPY } from '../copy.ts';
import { exportPhaseLabel, exportTitle } from './export-job.ts';
import { shortenPath } from './format.ts';
import { isLinkImport, linkKindLabel, linkPhaseText, linkTitle } from './link-import.ts';
import { jobErrorText, jobWaitText } from './localized-text.ts';
import { imageStepPhase } from './tools-image.ts';
import { langName } from './tools-models.ts';

/**
 * 后台任务的统一表（原型 page-tasks.jsx、产品设计 §2.1 用户修订）：Agent 会话里的任务（TaskSummary）与
 * 模型计算（JobRecord）合成一张表，任务页、侧栏与任务胶囊读同一份。只检索、问答的 Agent 任务不进表（§6.1）。
 * 纯函数：时间与目录作为参数传进来。
 */

/**
 * 任务的种类：Agent 任务，或 Job 的种类。导出也是一条 Job（`kind: 'export'`，架构设计 §9.11）：标题、位置与阶段读它的
 * `export` 信息；任务胶囊不列本视频的导出（顶栏的导出按钮已经在念它的进度）。
 * `legacyImport` 是启动时导入旧版项目的那一轮（`legacy-import` 主题，model/legacy-import-run.ts），不是 Job。
 * `agentInstall`、`agentUpgrade` 是应用内运行的 Agent 安装、升级命令（`agent-setup` 主题，model/agent-setup-task.ts），也不是 Job。
 */
export type TaskKind = 'agent' | JobKind | 'legacyImport' | 'agentInstall' | 'agentUpgrade';

/** 原型的色调：chip 与种类图标底色按它取（page-tasks.jsx `TaskCard`）。 */
export type TaskTone = 'accent' | 'info' | 'notice' | 'neutral' | 'positive' | 'negative';

export type TaskAction = { type: 'stop'; taskId: Id } | { type: 'cancel'; jobId: Id } | { type: 'cancelSetup'; runId: Id };

export interface TaskRow {
  id: Id;
  /** 来自哪：Agent 任务、Job、这次启动导入旧版项目的那一轮，或一次 Agent 安装、升级。 */
  origin: 'task' | 'job' | 'legacy-import' | 'agent-setup';
  kind: TaskKind;
  /** 念出来的种类：通常是 `kindLabel(kind)`；从链接导入的 `kind` 是通用的 `pipeline`，念「从链接导入」。 */
  kindText: string;
  title: string;
  /** 副标题的「在哪」：Agent 任务是项目 › 会话，Job 是模型 · 跑在哪。 */
  where: string;
  /** 开始时间；还在排队的 Job 用提交时间。 */
  startedAt: string;
  endedAt: string | null;
  /** 进行中一组：Agent 任务在跑或正在停止，Job 排队或在跑。 */
  live: boolean;
  queued: boolean;
  /** Agent 任务在等用户批准或回答提问（`label` 写明是哪一种）。 */
  waiting: boolean;
  /**
   * 结束了但要用户决定（结果不明的 Job、旧版项目有没导入的）：历史里不受 20 条、30 天与清空的限制（`historyView`）。
   */
  attention: boolean;
  /** 状态 chip 的字。 */
  label: string;
  tone: TaskTone;
  /** 在跑的 Job 的阶段；排队的 Job 是 Runtime 记着的在等什么（没有时 null）。 */
  phase: string | null;
  /** 0–100；null 表示没有确定进度。 */
  pct: number | null;
  /** 卡片上的进度条：数字是确定进度，`indet` 转圈，null 不画。 */
  progress: number | 'indet' | null;
  /** 来源 chip：智能体经工具提交的念「Agent」，命令行连接提交的念「命令行」；App 自己（桌面端、Web）发起的不挂。 */
  chip: 'agent' | 'cli' | null;
  action: TaskAction | null;
  conversationId: Id | null;
  projectId: Id | null;
  videoId: Id | null;
  error: string | null;
}

/** 编辑器打开的视频：转录的标题念它的名字与素材名，胶囊的「这个视频」也按它判。 */
export interface OpenVideoFacts {
  videoId: Id;
  name: string;
  projectId: Id | null;
  assets: Readonly<Record<Id, { name: string }>>;
}

export interface TaskContext {
  projects: readonly Pick<Project, 'id' | 'name'>[];
  conversations: readonly Pick<Conversation, 'id' | 'projectId' | 'activity'>[];
  video?: OpenVideoFacts | null;
}

export interface TaskGroup {
  id: 'active' | 'history';
  label: string;
  items: TaskRow[];
}

/** 截到 n 个字符（按码点），超出补「…」（原型 model-task-facts.js `clip`）。 */
export function clip(text: string, n: number): string {
  const chars = Array.from(text.trim());
  return chars.length > n ? `${chars.slice(0, n).join('')}…` : chars.join('');
}

/** 0–100 的整数；总量未知或为 0 时 null（不伪造百分比）。向下取整：没做完就不念 100%。 */
export function jobPercent(job: Pick<JobRecord, 'progress'>): number | null {
  const p = job.progress;
  if (!p || p.total == null || !(p.total > 0)) return null;
  return Math.max(0, Math.min(100, Math.floor((p.done / p.total) * 100)));
}

const AGENT_PROVIDER_NAME: Record<string, string> = { codex: 'Codex', claude: 'Claude' };

/** Job 跑在哪：本机、远端节点、云端；智能体 Provider 在本机跑（原型 data.js `runsOn: '本机 · Codex'`）。 */
export function runsOnLabel(providerId: string): string {
  if (providerId === 'local') return TASK_VIEW_COPY.local;
  if (providerId.startsWith('node:')) return TASK_VIEW_COPY.node;
  if (providerId.startsWith('agent:')) {
    const id = providerId.slice('agent:'.length);
    return `${TASK_VIEW_COPY.local} · ${AGENT_PROVIDER_NAME[id] ?? id}`;
  }
  return TASK_VIEW_COPY.cloud;
}

export function kindLabel(kind: TaskKind): string {
  return TASK_KIND_LABEL[kind];
}

/** 会话 ID：Agent 任务自己的，或智能体经工具提交的 Job 的。 */
function jobConversation(job: JobRecord): Id | null {
  return job.submitter.kind === 'agent' ? job.submitter.id : null;
}

/** 转录流程的名字（Runtime 的 `TRANSCRIBE_PIPELINE`）。 */
const TRANSCRIBE_PIPELINE = 'transcribe';

/**
 * 转录流程（`pipelines.start` 的 `transcribe`：编辑器的生成字幕、重新转录，智能体与命令行的转录）的父任务。它把识别交给一个
 * `transcribe` Job，在任务表里与那次转写同样念「转录」，不念通用的「流程」。
 */
function isTranscribePipeline(job: Pick<JobRecord, 'kind' | 'pipeline'>): boolean {
  return job.kind === 'pipeline' && job.pipeline?.name === TRANSCRIBE_PIPELINE;
}

/** 转写的素材：转写 Job 记在自己身上；转录流程的父任务记在冻结参数里（给定素材时）或落点里（取代文稿、另建视频）。 */
function transcribeAsset(job: JobRecord): Id | null {
  if (job.assetId) return job.assetId;
  const params = isTranscribePipeline(job) ? job.pipeline!.params : null;
  if (!params) return null;
  const landing = params.landing && typeof params.landing === 'object' ? (params.landing as { assetId?: unknown }) : null;
  const assetId = params.assetId ?? landing?.assetId;
  return typeof assetId === 'string' && assetId ? assetId : null;
}

/**
 * 生成文本的要求：第一条 user 消息，空白折成一个空格（要求常有换行，标题与详情只念一行）。不是生成文本或没有 user 消息时为空串。
 */
export function textRequest(job: Pick<JobRecord, 'generation'>): string {
  const g = job.generation;
  if (g?.capability !== 'generateText') return '';
  return (g.messages.find((m) => m.role === 'user')?.content ?? '').replace(/\s+/g, ' ').trim();
}

function jobTitle(job: JobRecord, video: OpenVideoFacts | null): string {
  const g = job.generation;
  if (g?.capability === 'generateImage' && g.prompt.trim()) return clip(g.prompt, 40);
  if (g?.capability === 'synthesizeSpeech' && g.text.trim()) return clip(g.text, 40);
  // 生成文本：同一个种类名会排出一串一样的标题，取生成要求的前 40 字分开它们（issue #125）。
  const request = textRequest(job);
  if (request) return clip(request, 40);
  if (job.kind === 'transcribe' || isTranscribePipeline(job)) {
    if (!video) return kindLabel('transcribe');
    const assetId = transcribeAsset(job);
    const asset = assetId ? video.assets[assetId]?.name : undefined;
    return [kindLabel('transcribe'), video.name, asset].filter(Boolean).join(' · ');
  }
  // 从链接导入：「从链接导入 · 标题」（标题还没解析出来时写网站）。
  if (isLinkImport(job)) return linkTitle(job);
  // 智能体自己翻译：「翻译 · 访谈 · 英语」（视频名只有打开着时才知道）。
  if (job.kind === 'agentTranslate') {
    return [kindLabel(job.kind), video?.name, job.translation ? langName(job.translation.targetLanguage) : null].filter(Boolean).join(' · ');
  }
  // 导出：「导出视频 · MP4 · 访谈」（种类与格式取冻结的设置；视频名只有打开着时才知道）。
  if (job.kind === 'export' && job.export) return [exportTitle(job.export.settings), video?.name].filter(Boolean).join(' · ');
  // 烘焙代码画面：「烘焙代码画面 · 访谈」（导出被拒时一次烘几段，是哪部视频的才分得开）。
  if (job.kind === 'bake') return [kindLabel(job.kind), video?.name].filter(Boolean).join(' · ');
  return kindLabel(job.kind);
}

/** 流程用本机工具执行时记成 `providerId` 的工具名：ffmpeg（转码、lanczos 放大、去水印）与超分工具。 */
const LOCAL_TOOL_PROVIDERS = new Set(['ffmpeg', ...Object.values(UPSCALE_IMAGE_MODEL_SPECS).flatMap((spec) => (spec.tool ? [spec.tool] : []))]);

/**
 * 这几种 Job 的 `providerId` 不是模型服务商，而是工具或来源的名字（yt-dlp、google-fonts、ffmpeg），`modelId` 是工具版本或字体族；
 * 它们都在本机跑，不能按 `runsOnLabel` 落到「云端」。
 */
function runsOnLocalTool(job: JobRecord): boolean {
  return (
    isLinkImport(job) ||
    job.kind === 'toolInstall' ||
    job.kind === 'toolUpdate' ||
    job.kind === 'fontDownload' ||
    LOCAL_TOOL_PROVIDERS.has(job.providerId)
  );
}

/** Job 跑在哪（任务详情的「跑在」）：本机工具的任务是本机，别的按 `providerId`。 */
export function jobRunsOnLabel(job: JobRecord): string {
  return runsOnLocalTool(job) ? TASK_VIEW_COPY.local : runsOnLabel(job.providerId);
}

function localToolWhere(job: JobRecord): string | null {
  if (job.kind === 'fontDownload') return [job.modelId, TASK_VIEW_COPY.local].filter(Boolean).join(' · ');
  if (runsOnLocalTool(job)) return [[job.providerId, job.modelId].filter(Boolean).join(' '), TASK_VIEW_COPY.local].join(' · ');
  return null;
}

/** 在哪：导出是写到哪个目录（本机）；别的 Job 是模型 · 跑在哪。 */
function jobWhere(job: JobRecord): string {
  // 智能体自己翻译：`modelId` 就是 Driver，「本机 · Codex」已经说全了。
  if (job.kind === 'agentTranslate') return runsOnLabel(job.providerId);
  // 烘焙代码画面：`modelId` 是内部的烘焙方式（`bake:auto` / `bake:ops`），不给人看。
  if (job.kind === 'bake') return runsOnLabel(job.providerId);
  if (job.kind === 'export' && job.export) return [shortenPath(job.export.destination.dir), runsOnLabel(job.providerId)].join(' · ');
  return localToolWhere(job) ?? [job.modelId, runsOnLabel(job.providerId)].filter(Boolean).join(' · ');
}

/**
 * Worker 崩溃后自动重跑的那一下（job-manager 的 `crashed` 分支）：状态先记为 `interrupted` 推出来，但没有写 `endedAt`，
 * 紧接着同一个任务再跑一次。真结束了的中断一定有 `endedAt`。
 */
export function jobRetrying(job: Pick<JobRecord, 'state' | 'endedAt'>): boolean {
  return job.state === 'interrupted' && job.endedAt === null;
}

/** 还没结束：排队、在跑，或崩溃后正在自动重跑。 */
export function jobLive(job: Pick<JobRecord, 'state' | 'endedAt'>): boolean {
  return job.state === 'queued' || job.state === 'running' || jobRetrying(job);
}

// 字在读的时候按当前语言取：模块加载时读进来的字符串，换语言后还念旧的。
const JOB_ENDED = live((): Record<Exclude<JobRecord['state'], 'queued' | 'running'>, { label: string; tone: TaskTone }> => ({
  completed: { label: TASK_VIEW_COPY.completed, tone: 'positive' },
  failed: { label: TASK_VIEW_COPY.failed, tone: 'negative' },
  // 取消不叫失败：失败是链路坏了，取消是用户自己停的（原型 page-tasks.jsx 第 120 轮）。
  cancelled: { label: TASK_VIEW_COPY.cancelled, tone: 'neutral' },
  // 中断：Runtime 停止或重启时没做完，不续跑。不是链路坏了，也不是用户停的。
  interrupted: { label: TASK_VIEW_COPY.interrupted, tone: 'neutral' },
  // 结果不明：Runtime 重启时外发调用还没回音，可能已经计费，不自动重发（§7.5），等用户决定。
  'needs-reconciliation': { label: TASK_VIEW_COPY.needsReconciliation, tone: 'notice' },
}));

export function jobRow(job: JobRecord, ctx: TaskContext): TaskRow {
  const video = ctx.video && job.videoId === ctx.video.videoId ? ctx.video : null;
  const conversationId = jobConversation(job);
  const conversation = conversationId ? ctx.conversations.find((c) => c.id === conversationId) : undefined;
  const queued = job.state === 'queued';
  const retrying = jobRetrying(job);
  const running = job.state === 'running' || retrying;
  const pct = job.state === 'running' ? jobPercent(job) : null;
  // 排队时那一行写 Runtime 记着的在等什么（并发名额或机器资源，架构设计 §7.6）。
  const phase = retrying
    ? TASK_VIEW_COPY.retrying
    : running
      ? job.kind === 'export'
        ? exportPhaseLabel(job)
        : isLinkImport(job)
          ? linkPhaseText(job)
          : job.kind === 'agentTranslate'
            ? job.progress
              ? VIDEO_CARD_COPY.agentTranslating
              : VIDEO_CARD_COPY.agentReading
            : job.kind === 'generateImage'
              ? (imageStepPhase(job) ?? JOB_PHASE_LABEL[job.phase])
              : JOB_PHASE_LABEL[job.phase]
      : queued
        ? jobWaitText(job.wait)
        : null;
  const status =
    job.state === 'queued'
      ? { label: TASK_VIEW_COPY.queued, tone: 'info' as const }
      : running
        ? { label: pct == null ? phase! : `${phase} · ${pct}%`, tone: 'accent' as const }
        : JOB_ENDED[job.state as keyof typeof JOB_ENDED];
  // 转录流程念「转录」、画转写的图标：与它转写期间合成的那一行（`taskRows`）同一个种类，前后不跳。
  const kind: TaskKind = isTranscribePipeline(job) ? 'transcribe' : job.kind;
  return {
    id: job.jobId,
    origin: 'job',
    kind,
    kindText: isLinkImport(job) ? linkKindLabel() : kindLabel(kind),
    title: jobTitle(job, video),
    where: jobWhere(job),
    startedAt: job.startedAt ?? job.createdAt,
    endedAt: job.endedAt,
    live: queued || running,
    queued,
    waiting: false,
    attention: job.state === 'needs-reconciliation',
    label: status.label,
    tone: status.tone,
    phase,
    pct,
    progress: running ? (pct ?? 'indet') : queued ? 'indet' : null,
    chip: job.submitter.kind === 'agent' ? 'agent' : byCli(job) ? 'cli' : null,
    // 智能体自己翻译不给取消：取消这条记录停不下智能体，要停就停那条会话（打开会话，或停它那一行的 Agent 任务）。
    action: (queued || running) && job.kind !== 'agentTranslate' ? { type: 'cancel', jobId: job.jobId } : null,
    conversationId,
    projectId: conversation?.projectId ?? video?.projectId ?? null,
    videoId: job.videoId,
    error: jobErrorText(job.error) ?? null,
  };
}

/**
 * 命令行（含终端 Agent）经本机连接提交的。没记连接种类的旧记录（3.21.2 及之前）不算：那时 App 自己发起的也记成同样的连接，
 * 宁可旧的命令行任务少一个标，也不把 App 发起的念成命令行。
 */
export function byCli(job: JobRecord): boolean {
  return job.submitter.kind === 'connection' && job.submitter.client === 'cli';
}

export function agentRow(task: TaskSummary, ctx: TaskContext): TaskRow {
  const conversation = ctx.conversations.find((c) => c.id === task.conversationId);
  const project = task.projectId ? ctx.projects.find((p) => p.id === task.projectId) : undefined;
  const live = task.status === 'running' || task.status === 'stopping';
  // 等用户批准或回答时任务本身仍在进行，等待记在会话的活动上（产品设计 §3.1）。
  const answer = task.status === 'running' && conversation?.activity === 'awaiting-answer';
  const waiting = answer || (task.status === 'running' && conversation?.activity === 'awaiting-approval');
  // 会话标题常常就是第一句话（也就是任务目标）：一样时只写项目。
  const title = task.conversationTitle && task.conversationTitle !== task.goal ? task.conversationTitle : null;
  const where = [project?.name ?? (title ? null : TASK_VIEW_COPY.noProject), title].filter(Boolean).join(' › ');
  const tone: TaskTone = waiting
    ? 'notice'
    : task.status === 'failed'
      ? 'negative'
      : task.status === 'completed'
        ? 'positive'
        : task.status === 'stopped'
          ? 'neutral'
          : 'accent';
  return {
    id: task.taskId,
    origin: 'task',
    kind: 'agent',
    kindText: kindLabel('agent'),
    title: task.goal,
    where,
    startedAt: task.startedAt,
    endedAt: task.endedAt,
    live,
    queued: false,
    waiting,
    attention: false,
    label: answer ? TASK_VIEW_COPY.awaitingAnswer : waiting ? TASK_VIEW_COPY.awaitingApproval : TASK_STATUS_LABEL[task.status],
    tone,
    phase: null,
    pct: null,
    progress: live && !waiting ? 'indet' : null,
    chip: null,
    action: task.status === 'running' ? { type: 'stop', taskId: task.taskId } : null,
    conversationId: task.conversationId,
    projectId: task.projectId,
    videoId: null,
    error: localizeText(task.error, task.errorRef) ?? null,
  };
}

/**
 * 还在跑的固定流程正在等的那次转录：从链接导入与转录流程都以自己的 jobId 为提交者提交转写（`video-create.ts`
 * `transcribeInVideo`、转录流程的「转写」一步）。
 */
function livePipelineTranscribe(parent: JobRecord, jobs: readonly JobRecord[]): JobRecord | null {
  return (
    jobs.find(
      (j) =>
        j.kind === 'transcribe' &&
        j.submitter.kind === 'pipeline' &&
        j.submitter.id === parent.jobId &&
        (j.state === 'queued' || j.state === 'running' || jobRetrying(j)),
    ) ?? null
  );
}

export interface TaskRowsOptions {
  /**
   * 固定流程走到转录时与它的转录合成一行（原型 model-import.js `attach`：同一个任务变成转录，念转录的阶段与模型 · 本机）：
   * 从链接导入与转录流程（生成字幕、重新转录）都是。任务详情按 ID 找原样的那一行，传 false。
   */
  fold?: boolean;
}

/**
 * 合成一张表，后起的在前。固定流程的步骤（`parentJobId`）折叠在父任务下，不单独成行（与 `jobs.list` 一致）；
 * `fold` 时流程在转录期间沿用自己的 ID、标题、来源与取消，种类、阶段、进度与「在哪」换成那次转录的——流程按步骤数报的
 * 进度（转录流程转写那一步就是 2/4）不当转写的进度念，转写也不另成一行。
 */
/**
 * 进后台任务的 Agent 任务（产品设计 §6.1）：会话外有作用，或提交过 Job。只检索、问答的留在会话里；
 * 没有 `sideEffects` 标记的按有作用对待。
 */
export function listedTasks(tasks: readonly TaskSummary[], jobs: readonly JobRecord[]): TaskSummary[] {
  const submitted = new Set(jobs.flatMap((j) => (j.submitter.kind === 'agent' ? [j.submitter.taskId] : [])));
  return tasks.filter((t) => t.sideEffects !== false || submitted.has(t.taskId));
}

export function taskRows(
  tasks: readonly TaskSummary[],
  jobs: readonly JobRecord[],
  ctx: TaskContext,
  options: TaskRowsOptions = {},
): TaskRow[] {
  const fold = options.fold ?? true;
  const folded = new Set<Id>();
  const jobRows = jobs
    .filter((j) => !j.parentJobId)
    .map((j) => {
      const row = jobRow(j, ctx);
      const child = fold && row.live && j.kind === 'pipeline' ? livePipelineTranscribe(j, jobs) : null;
      if (!child) return row;
      folded.add(child.jobId);
      const { kind, kindText, where, queued, label, tone, phase, pct, progress } = jobRow(child, ctx);
      return { ...row, kind, kindText, where, queued, label, tone, phase, pct, progress };
    });
  const rows = [...listedTasks(tasks, jobs).map((t) => agentRow(t, ctx)), ...jobRows.filter((r) => !folded.has(r.id))];
  return rows.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}

/**
 * 还没结束的 Job 在任务表里占几行（Rail 的运行数量）：与 `taskRows` 同一种数法——流程的步骤（`parentJobId`）不单列，
 * 在跑的流程与它正在做的转录合成一行。
 */
export function liveJobRowCount(jobs: readonly JobRecord[]): number {
  const unfinished = jobs.filter((j) => !j.parentJobId && jobLive(j));
  const folded = new Set(unfinished.flatMap((j) => (j.kind === 'pipeline' ? [livePipelineTranscribe(j, jobs)?.jobId] : [])));
  return unfinished.filter((j) => !folded.has(j.jobId)).length;
}

/** 两组：进行中（在跑、排队、正在停止）与历史，各自保持表里的顺序。 */
export function taskGroups(rows: readonly TaskRow[]): [TaskGroup, TaskGroup] {
  return [
    { id: 'active', label: TASK_VIEW_COPY.activeSection, items: rows.filter((r) => r.live) },
    { id: 'history', label: TASK_VIEW_COPY.historyGroup, items: rows.filter((r) => !r.live) },
  ];
}

/** 「已完成」一节默认列几条、列多久以内结束的，「显示更早的」每次多列几条（产品设计 §6.1）。 */
export const HISTORY_LIMIT = 20;
export const HISTORY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
export const HISTORY_PAGE = 50;

export interface HistoryOptions {
  now: number;
  /** 上次「清空历史」清到哪个结束时间（毫秒）：不晚于它结束的不列；没清空过是 null。 */
  clearedAt: number | null;
  /** 点「显示更早的」多列出的条数（按 `HISTORY_PAGE` 一批批加）。 */
  more: number;
}

export interface HistoryView {
  items: TaskRow[];
  /** 还没列出的条数（因 20 条、30 天或清空，且还没展开到）。 */
  older: number;
  /** 已经展开多列出的条数：大于 0 时给「收起」。 */
  expanded: number;
  /** 这一刻能清空的：默认列出的里不要用户决定的那些。 */
  clearable: TaskRow[];
}

/** 结束的时刻（毫秒）：没有 `endedAt` 的用开始时间。 */
export function rowEndTime(row: Pick<TaskRow, 'endedAt' | 'startedAt'>): number {
  return Date.parse(row.endedAt ?? row.startedAt);
}

/**
 * 历史这次列哪些（产品设计 §6.1）：按结束时间排，新的在前；清空过的与结束超过 30 天的不列，其余取最近 20 条；
 * 要用户决定的（`attention`）总是列出。展开时再按同样的顺序多列 `more` 条没列的，上千条也只画出点开的那几批。
 * 只决定显示什么，不动记录。
 */
export function historyView(rows: readonly TaskRow[], options: HistoryOptions): HistoryView {
  const { now, clearedAt, more } = options;
  const sorted = rows
    .map((row, index) => ({ row, index, end: rowEndTime(row) }))
    .sort((a, b) => b.end - a.end || a.index - b.index);
  let kept = 0;
  const recent = new Set(
    sorted.filter(({ row, end }) => {
      if (row.attention) return true;
      if (now - end > HISTORY_MAX_AGE_MS || (clearedAt !== null && end <= clearedAt)) return false;
      return kept++ < HISTORY_LIMIT;
    }),
  );
  let extra = Math.max(0, more);
  const items = sorted.filter((entry) => recent.has(entry) || extra-- > 0).map(({ row }) => row);
  return {
    items,
    older: sorted.length - items.length,
    expanded: items.length - recent.size,
    clearable: [...recent].map(({ row }) => row).filter((row) => !row.attention),
  };
}

/** 「清空历史」清到哪：这一刻能清空的里最晚的结束时间（按 Runtime 记的时间，不受本机时钟偏差影响）。 */
export function clearedUpTo(clearable: readonly TaskRow[]): number | null {
  const ends = clearable.map(rowEndTime).filter(Number.isFinite);
  return ends.length ? Math.max(...ends) : null;
}
