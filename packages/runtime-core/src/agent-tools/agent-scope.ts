// i18n-ignore-file: 只有给模型的工具错误（ToolError）
import { constants as fsConstants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  RpcError,
  newId,
  type Conversation,
  type Project,
  type GeneratedOutput,
  type Id,
  type JobRecord,
  type JobSubmitter,
  type TasksEvent,
  type VideoChange,
  type VideoCreated,
  type VideoOpenResult,
} from '@baocut/protocol';
import { engineProtections, type Harness, type WorkProgress } from '@baocut/harness';
import { canonicalJson, isTerminal, locateArtifact, sha256Hex, type HostedJob, type JobManager } from '@baocut/jobs';
import { hasVideoDb, needsRebuild, type EngineProtection, type VideoService } from '../videos/video-service.ts';
import { scanDirectory } from '../space-catalog.ts';
import { inside, nearestReal } from './artifact-save.ts';
import type { AgentPrincipal } from './grants.ts';
import { ToolError } from './tool-catalog.ts';
import {
  confirmRisk,
  type ToolAccess,
  type ToolApprovalNote,
  type ToolConfirmation,
  scopedProject,
  type ScopedProject,
  type ProjectBinding,
  type ToolPrincipal,
  type ToolScope,
  type TranslationScope,
  type TranslationWritten,
  type VideoRoot,
} from './tool-scope.ts';
import { resolveUserPath } from './video-digest.ts';

/** 会话里一次调用的授权：会话与进行中的任务。 */
export interface AgentAccess extends ToolAccess {
  readonly principal: AgentPrincipal;
  readonly conversation: Conversation;
  readonly taskId: Id;
}

/** 视频所在的一处来源：目录，与打开、新建时记下的范围。 */
type VideoSource = Pick<VideoRoot, 'root' | 'scope'>;

/** 一条 bot 会话（协调者或任务）能用的视频范围（docs/design/bots §9.2），由 `BotService` 给；普通会话没有。 */
export interface BotVideoScope {
  /** bot 的作品项目；还没建时 null，目录此刻不在的带 `missing`。 */
  project: Project | null;
  /** 任务资源里的视频所在的项目。 */
  projects: readonly Id[];
  /** 要往作品项目里放东西了：没有时现在建。目录不在时抛 `PROJECT_DIR_MISSING`（任务会话的任务随之停下）。 */
  ensureProject(): Promise<Project>;
  /** 会话在项目里新建了一个视频。 */
  created(video: { projectId: Id; videoId: Id; name: string }): void;
}

/**
 * 智能体工具的权限与范围（架构设计 §3.5、§4.2），视频工具与模型工具共用：
 *
 * - 工具只在会话有进行中的任务时可用；停止之后一律拒绝；规划模式只读；
 * - 有副作用的调用按会话此刻的访问模式与动作的风险查表（§3.12）：自动的直接执行，要问的在会话里放一张审批卡并等待
 *   （没有时限），用户拒绝、停止或打断时返回明确的错误；
 * - 智能体只能使用会话来源目录（所属项目的目录，或会话自己的工作目录）里的视频；不属于项目的会话新建视频时给了别处的 `project`，
 *   用户确认之后会话放进那个项目（§3.10），来源目录随之换成它；
 * - bot 的会话不属于项目，新视频建在 bot 的作品项目里；能用的还有它自己的文件夹与任务资源里的视频所在的项目（`BotVideoScope`），
 *   不能放进别的项目或文件夹；
 * - 智能体只能看到本会话提交的任务与来源目录里已打开视频上的任务，产物也只能用这些任务的。
 */
export class AgentScope implements ToolScope<AgentAccess> {
  readonly #harness: Harness;
  readonly #videos: VideoService;
  readonly #jobs: JobManager;
  /** 无项目会话的工作目录都在这些目录下（`RuntimeHome.scratchDir`，§3.10）：会话不能放进它们里面，也不能放进包含它们的目录。 */
  readonly #sessionsDirs: readonly string[];
  /** 按 videoId 找过的、没有打开的视频的目录：下次先核对它，不对再扫。 */
  readonly #located = new Map<Id, string>();
  /**
   * 智能体自己翻译的进度记录（`translationStarted`），按会话、视频、转写与语言；终结了就拿掉。`written` 是已经写进视频、
   * 还没覆盖完转写的那份译文（分批写时）。
   */
  readonly #translations = new Map<string, { job: HostedJob; taskId: Id } & PendingTranslation>();
  /**
   * 任务结束时还没写完的翻译（进度记录已中断）：任务 → 键同 `#translations` → 范围与写了多少。写入这门语言覆盖完的译文时拿掉；
   * 回合结束时的「没做完」检查（`unfinished`）读它。只在内存里，至多留 `UNWRITTEN_TASKS` 个任务。
   */
  readonly #unwritten = new Map<Id, Map<string, PendingTranslation>>();
  /** 订阅了任务中心（任务结束时收尾进度记录）。第一次登记进度记录时才订阅。 */
  #watchingTasks = false;

  /** bot 会话的视频范围；普通会话 null。 */
  readonly #bots: (conversation: Conversation) => BotVideoScope | null;

  constructor(deps: {
    harness: Harness;
    videos: VideoService;
    jobs: JobManager;
    sessionsDirs?: readonly string[];
    bots?: (conversation: Conversation) => BotVideoScope | null;
  }) {
    this.#harness = deps.harness;
    this.#videos = deps.videos;
    this.#jobs = deps.jobs;
    this.#sessionsDirs = deps.sessionsDirs ?? [];
    this.#bots = deps.bots ?? (() => null);
  }

  /** 工具只在任务里可用；停止屏障之后一律拒绝（D04）；规划模式只读。 */
  authorize(principal: ToolPrincipal, write: boolean): AgentAccess {
    if (principal.kind !== 'agent') throw new ToolError('FORBIDDEN', '这个工具通道只服务会话里的智能体');
    const run = this.#harness.agentRun(principal.conversationId);
    if (!run.taskId) throw new ToolError('NO_ACTIVE_TASK', '这个会话没有进行中的任务；工具只在回合里可用');
    if (run.stopRequested) throw new ToolError('TASK_STOPPED', '用户已经停止了这个任务：不要再读取或修改视频，结束这个回合');
    if (write && run.mode === 'plan') {
      throw new ToolError('PLAN_ONLY', '当前是规划模式（只读）：说明你打算怎么改，等用户切换到可以修改的模式后再改');
    }
    const submitter: JobSubmitter = { kind: 'agent', id: run.conversation.id, taskId: run.taskId };
    // 会话每次都取此刻的记录：调用中途绑定了项目（新建视频时，§3.10）之后，工作目录与来源目录跟着换。
    const harness = this.#harness;
    const captured = run.conversation;
    return {
      principal,
      get conversation(): Conversation {
        return harness.conversationOf(captured.id) ?? captured;
      },
      taskId: run.taskId,
      submitter,
    };
  }

  /** 按会话此刻的访问模式与风险决定（§3.12）：自动、等用户，或拒绝。结果里的模式记进工具结果。 */
  async confirm(access: AgentAccess, request: ToolConfirmation): Promise<ToolApprovalNote> {
    const targets = [...(request.video !== undefined ? [request.video] : []), ...(request.targets ?? [])];
    const conversation = access.conversation;
    const run = this.#harness.runInfo(conversation.id);
    const risk = confirmRisk(request, run ? { role: conversation.role, attended: run.attended } : null);
    const result = await this.#harness.approveToolCall(access.conversation.id, {
      tool: request.tool,
      targets,
      summary: request.summary,
      risk,
      // 「总是允许」按工具名存；高风险的这一次（不可撤销的覆盖、外发、付费）不提供，每次都问。
      rule: risk === 'high' ? null : request.tool,
      ...(request.grants?.length ? { grants: request.grants } : {}),
      ...(request.details ? { details: request.details } : {}),
    });
    switch (result.status) {
      case 'allowed':
        return {
          mode: result.mode,
          risk: result.risk,
          decidedBy: result.decidedBy,
          // 带外发授权的调用：用户的选择；自动通过（完全访问）的按只这一次。
          ...(request.grants?.length ? { grant: result.grant ?? { persist: false } } : {}),
        };
      case 'no-task':
        throw new ToolError('NO_ACTIVE_TASK', '这个会话没有进行中的任务；工具只在回合里可用');
      case 'cancelled':
        throw new ToolError('APPROVAL_CANCELLED', '这次调用在用户确认之前被取消了（任务被停止或回复被打断）：不要重试，结束这个回合', {
          mode: result.mode,
          risk: result.risk,
        });
      case 'denied':
        if (result.mode === 'plan') {
          throw new ToolError('PLAN_ONLY', '当前是规划模式（只读）：说明你打算怎么改，等用户切换到可以修改的模式后再改');
        }
        throw new ToolError(
          'APPROVAL_DENIED',
          result.decidedBy === 'user'
            ? '用户在 BaoCut 里拒绝了这次调用：不要重试同样的调用，先问问用户'
            : '当前的访问模式不允许这次调用：说明你打算做什么，请用户切换模式',
          { mode: result.mode, risk: result.risk },
        );
    }
  }

  /**
   * 来源目录里的视频，以及其中已经打开的视频的 videoId 和名字。路径相对 `workspace`；bot 会话的来源不止一处，别处的给绝对路径。
   */
  async listVideos(access: AgentAccess): Promise<Record<string, unknown>> {
    const open = new Map(this.#videos.openRefs().map((ref) => [ref.path, ref]));
    const scanned = await Promise.all(
      this.#sources(access.conversation).map(async ({ root }, index) => {
        const rootReal = await fs.realpath(root).catch(() => root);
        const scan = await scanDirectory(rootReal);
        const videos = scan.files
          .filter((file) => file.kind === 'video')
          .map((file) => {
            const full = path.join(rootReal, file.relPath);
            const ref = open.get(full);
            return { path: index === 0 ? file.relPath : full, ...(ref ? { videoId: ref.videoId, name: ref.name, open: true } : { open: false }) };
          });
        return { root: rootReal, videos, issue: scan.issue?.detail };
      }),
    );
    const issue = scanned.find((source) => source.issue)?.issue;
    return { workspace: scanned[0]!.root, videos: scanned.flatMap((source) => source.videos), ...(issue ? { issue } : {}) };
  }

  /**
   * 新建视频的位置：会话的来源，也就是所属项目的目录，不属于项目时是会话的工作目录（§3.10，视频留在那里，不为它建项目）。
   *
   * - 属于项目的会话给了 `project` 时只能是它所属的项目（按 id 或目录），别的与不存在的一样回答。
   * - 不属于项目的会话给了 `project`（已登记项目的 id，或任意目录）：`locate` 时只解析、检查落点，结果带上 `binding`（`root`、`scope`
   *   仍是此刻的来源），确认卡据此写明落点（`bindingConfirmation`）；确认之后的调用把会话放进那个项目（`bindSession`），视频建在那里。
   * - bot 的会话建在 bot 的作品项目里（`#botRoot`）。
   */
  async createRoot(access: AgentAccess, project?: string, options: { locate?: boolean } = {}): Promise<VideoRoot> {
    const bot = this.#bots(access.conversation);
    if (bot) return this.#botRoot(access, bot, project, options.locate === true);
    const source = this.source(access.conversation);
    if (project === undefined) return source;
    if ('projectId' in source.scope) {
      if (project === source.scope.projectId || resolveUserPath(project, access.conversation.cwd) === path.resolve(source.root)) return source;
      throw new ToolError(
        'PROJECT_NOT_FOUND',
        `找不到项目「${project}」：这个会话属于项目（${source.root}），只能在它里面新建，不给 project 就建在那里；会话不能换到别的项目`,
        { next: '不给 project 建在会话的项目里；用户要把视频放到别的项目或文件夹时，请用户在那个项目里新开一个会话。' },
      );
    }
    const binding = await this.locateBinding(access, project);
    if (options.locate) return { ...source, binding };
    const bound = await this.bindSession(access, { binding });
    return {
      root: bound.path,
      scope: { projectId: bound.id },
      note: `会话已经放进项目「${bound.name}」（${bound.path}），工作目录里原有的视频与文件一起搬了过去；之后新视频不给 project 就建在这里`,
    };
  }

  /**
   * bot 会话新建视频的位置（docs/design/bots §9.2）：作品项目，没有时现在建。给了 `project` 只能是作品项目或任务资源里的视频所在的
   * 项目，别的在弹确认卡之前就拒绝。`locate` 只查询、不建：还没有作品项目（或它的目录此刻不在）时给会话自己的文件夹。
   */
  async #botRoot(access: AgentAccess, bot: BotVideoScope, project: string | undefined, locate: boolean): Promise<VideoRoot> {
    const { conversation } = access;
    if (project !== undefined) {
      const usable = this.#botProjects(bot);
      const dir = resolveUserPath(project, conversation.cwd);
      const wanted = usable.find((p) => p.id === project || path.resolve(p.path) === dir);
      if (!wanted) throw outOfBotScope(`项目「${project}」不在这个 bot 能用的范围里`, usable);
      if (wanted.id !== bot.project?.id) {
        if (!wanted.missing) return projectSource(wanted);
        throw new ToolError('BOT_PROJECT_MISSING', `项目「${wanted.name}」的文件夹不在：${wanted.path}`, {
          next: '不给 project 就建在 bot 的作品项目里；一定要放在这个项目里时，请用户先把它的文件夹放回来（外置盘上的先接上那块盘）。',
        });
      }
    }
    if (locate) return bot.project && !bot.project.missing ? projectSource(bot.project) : this.source(conversation);
    return projectSource(await this.#botProject(bot));
  }

  /** bot 的作品项目，没有时现在建。 */
  async #botProject(bot: BotVideoScope): Promise<Project> {
    try {
      return await bot.ensureProject();
    } catch (error) {
      if (error instanceof RpcError && (error.details as { code?: unknown } | undefined)?.code === 'PROJECT_DIR_MISSING') {
        throw projectFolderMissing(bot.project);
      }
      throw error;
    }
  }

  /** bot 会话能用的项目：作品项目在前，然后是任务资源里的视频所在的；从 BaoCut 移除了的不算。 */
  #botProjects(bot: BotVideoScope): Project[] {
    const registered = this.#harness.listProjects();
    const ids = new Set([...(bot.project ? [bot.project.id] : []), ...bot.projects]);
    return [...ids].flatMap((id) => registered.find((p) => p.id === id) ?? []);
  }

  /** bot 的会话不放进项目：它不属于哪个项目，作品项目只记在 bot 上。 */
  #refuseBinding(conversation: Conversation): void {
    const bot = this.#bots(conversation);
    if (bot) throw outOfBotScope('bot 的会话不能放进项目', this.#botProjects(bot));
  }

  /**
   * 不属于项目的会话要放进的项目（§3.10）：`project` 是已登记项目的 id，或一个目录（绝对路径、`~/`，相对路径按工作目录）。
   * 只解析与检查，不动任何东西：目录可以还不存在（确认之后建出来、登记），但要建得出来（最近的一层已有目录可写；外置盘没接上时
   * 在这里就拒绝）。已经存在但不是目录、在会话的工作目录或会话目录里面或包含它们（搬工作目录会搬到自己身上）、在视频目录里面的
   * 都拒绝；已登记的项目同样检查，它的目录不在时拒绝。已经登记的目录带上项目。
   */
  async locateBinding(access: AgentAccess, project: string): Promise<ProjectBinding> {
    this.#refuseBinding(access.conversation);
    const projects = this.#harness.listProjects();
    const byId = projects.find((p) => p.id === project);
    const target = byId ? byId.path : resolveUserPath(project, access.conversation.cwd);
    const stat = await fs.stat(target).catch(() => null);
    if (byId && !stat?.isDirectory()) {
      throw new ToolError('PROJECT_NOT_FOUND', `项目「${byId.name}」的目录不在：${byId.path}`, {
        next: '项目在外置盘上时请用户先接上那块盘；或者换一个位置。',
      });
    }
    if (stat && !stat.isDirectory()) {
      throw new ToolError('INVALID_ARGUMENTS', `不是目录：${project}`, { issues: [{ path: 'project', message: '已经存在，但不是目录' }] });
    }
    if (!stat) {
      const parent = await nearestExisting(target);
      if (!(await fs.access(parent, fsConstants.W_OK).then(() => true, () => false))) {
        throw new ToolError('PROJECT_DIR_NOT_ALLOWED', `建不了 ${target}：${parent} 不能写`, {
          next: '目标在外置盘上时，请用户确认那块盘已经接上（/Volumes 下有它）、不是只读的；或者换一个能写的文件夹。',
        });
      }
    }
    const real = stat ? await fs.realpath(target) : await nearestReal(target);
    const work = await fs.realpath(access.conversation.cwd).catch(() => path.resolve(access.conversation.cwd));
    const guarded = [work, ...(await Promise.all(this.#sessionsDirs.map((dir) => fs.realpath(dir).catch(() => path.resolve(dir)))))];
    if (guarded.some((dir) => inside(real, dir) || inside(dir, real))) {
      throw new ToolError('PROJECT_DIR_NOT_ALLOWED', `不能把会话放进 ${real}：它在会话的工作目录（或 BaoCut 的会话目录）里面，或者包含它`, {
        next: '给工作目录之外的一个具体文件夹的绝对路径（例如外置盘上的 /Volumes/<盘>/<文件夹>，或 ~/ 下的文件夹）；相对路径按会话的工作目录解析，会落在它里面。',
      });
    }
    if (await withinVideo(real)) {
      throw new ToolError('PROJECT_DIR_NOT_ALLOWED', `${real} 在一个视频的目录里面，不能当项目`, { next: '给视频目录之外的文件夹。' });
    }
    const known = byId ?? projects.find((p) => p.path === real);
    return { path: known?.path ?? real, project: known ? { projectId: known.id, name: known.name } : null };
  }

  /**
   * 把不属于项目的会话放进项目（§3.10，`Harness.ensureConversationProject`）：给了 `binding` 放进那里，不给时在默认项目目录下新建
   * （`name` 起名）。这个智能体自己开着的、在工作目录里的视频先放下，才能一起搬走；界面、任务或别的连接还开着的，Harness 拒绝绑定
   * （`VIDEO_IN_USE`），什么都不动。已经属于项目的会话原样返回那个项目。
   */
  async bindSession(access: AgentAccess, options: { binding?: ProjectBinding; name?: string } = {}): Promise<Project> {
    const { conversation, principal } = access;
    this.#refuseBinding(conversation);
    const cwd = await fs.realpath(conversation.cwd).catch(() => conversation.cwd);
    for (const ref of this.#videos.openRefs()) {
      if (inside(ref.path, cwd)) await this.#videos.close(ref.videoId, principal).catch(() => {});
    }
    const { binding, name } = options;
    const into = binding ? (binding.project ? { projectId: binding.project.projectId } : { dir: binding.path }) : undefined;
    let project: Project;
    try {
      project = await this.#harness.ensureConversationProject(conversation.id, { ...(name ? { name } : {}), ...(into ? { into } : {}) });
    } catch (error) {
      if (error instanceof RpcError && (error.details as { code?: unknown } | undefined)?.code === 'VIDEO_IN_USE') {
        const { videos: names } = error.details as { videos?: unknown };
        throw new ToolError('VIDEO_IN_USE', error.message, {
          ...(Array.isArray(names) ? { videos: names } : {}),
          next: '会话没有放进项目（要新建的视频也没有建），会话和工作目录里的视频都原样留着、照常能用。告诉用户是哪几部视频还开着，请用户在编辑器里关掉它们（或等任务结束）后再说一次；不要自己反复重试。',
        });
      }
      throw error;
    }
    // 同一会话同时到来的另一次调用先放进了别处：不在这里建。
    if (binding && project.path !== binding.path && project.id !== binding.project?.projectId) {
      throw new ToolError('PROJECT_NOT_FOUND', `这个会话已经放进了项目「${project.name}」（${project.path}），不能再换到 ${binding.path}`, {
        next: '不给 project 就建在会话现在的项目里；要放到别处，请用户在那个项目里新开一个会话。',
      });
    }
    // 新登记的目录里原有的视频副本在后台换标识（与 `projects.open` 相同）。
    if (binding && !binding.project) void this.#videos.claimProjectVideos(project).catch(() => {});
    return project;
  }

  /** `importAsset.path` 相对会话的工作目录；绝对路径与 `~/` 照常接受（用户给的素材常在别处）。 */
  importBase(access: AgentAccess): { cwd: string; confine: string | null } {
    return { cwd: access.conversation.cwd, confine: null };
  }

  /** 本机文件相对会话的工作目录；绝对路径与 `~/` 照常接受。 */
  fileBase(access: AgentAccess): string {
    return access.conversation.cwd;
  }

  commandId(_access: AgentAccess, given: string | undefined): string {
    return given ?? newId('cmd');
  }

  owns(record: JobRecord, access: AgentAccess): boolean {
    return ownedBy(record, access.conversation);
  }

  /** 回执在会话里放一张变更卡（产品设计 §6.5）。 */
  recordChange(access: AgentAccess, change: VideoChange): void {
    const target =
      'conversationId' in change.target && !change.target.conversationId
        ? { ...change.target, conversationId: access.conversation.folderOf ?? access.conversation.id }
        : change.target;
    this.#harness.recordVideoChange(access.conversation.id, access.taskId, { ...change, target });
  }

  /** `videos_create` 新建的视频在会话里记一条，界面的视频卡从它出现（架构设计 §11.3）。 */
  recordCreated(access: AgentAccess, created: VideoCreated): void {
    const target =
      'conversationId' in created.target && !created.target.conversationId
        ? { ...created.target, conversationId: access.conversation.folderOf ?? access.conversation.id }
        : created.target;
    this.#harness.recordVideoCreated(access.conversation.id, access.taskId, { ...created, target });
    if ('projectId' in target && target.projectId) {
      this.#bots(access.conversation)?.created({ projectId: target.projectId, videoId: created.videoId, name: created.videoName });
    }
  }

  /**
   * 智能体要自己翻译一份转写：登记一条 `agentTranslate` 进度记录（托管任务，不排队、不执行，不持有视频的租约），
   * 视频卡与字幕面板据此显示「正在翻译」。写入这门语言、覆盖了每一句的译文时完成（`translationWritten`）；任务结束还没写完时，
   * 用户停止的记为取消，别的记为中断。同一会话、同一视频、同一份转写、同一门语言的记录还在进行时沿用它。
   */
  translationStarted(access: AgentAccess, start: TranslationScope & { sentences: number; sourceRevision?: string }): Id | null {
    const key = translationKey(access.conversation.id, start);
    const open = this.#translations.get(key);
    if (open && !isTerminal(open.job.record().state)) {
      if (open.taskId === access.taskId) return open.job.jobId;
      // 上一个任务留下的（它结束时本该收尾）：中断它，这个任务重新登记。
      void open.job.finish('interrupted');
    }
    this.#watchTasks();
    const now = new Date().toISOString();
    const scope = { videoId: start.videoId, sourceDocumentId: start.sourceDocumentId, language: start.language };
    const record: JobRecord = {
      jobId: newId('job'),
      kind: 'agentTranslate',
      state: 'running',
      phase: 'generating',
      progress: null,
      videoId: start.videoId,
      assetId: null,
      assetRevision: null,
      contentHash: `sha256:${sha256Hex(canonicalJson({ documentId: start.sourceDocumentId, revision: start.sourceRevision ?? null }))}`,
      providerId: `agent:${access.conversation.driverId}`,
      modelId: access.conversation.driverId,
      bundleId: null,
      inputHash: `sha256:${sha256Hex(canonicalJson({ kind: 'agentTranslate', ...scope }))}`,
      submitter: access.submitter,
      attempt: 1,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      endedAt: null,
      error: null,
      result: null,
      warnings: [],
      translation: { sourceDocumentId: start.sourceDocumentId, targetLanguage: start.language, sentences: start.sentences },
    };
    // 取消只结束这条记录，不停智能体的回合（界面不给它放取消按钮）；Runtime 停止时中断。
    let job: HostedJob | null = null;
    const end = (state: 'cancelled' | 'interrupted') => {
      this.#translations.delete(key);
      void job?.finish(state);
    };
    job = this.#jobs.host(record, { hosted: 'agent-translate', control: { cancel: () => end('cancelled'), interrupt: () => end('interrupted') } });
    this.#translations.set(key, { job, taskId: access.taskId, scope, written: null });
    return job.jobId;
  }

  /**
   * 一个任务里智能体开了头、还没做完的事（架构设计 §3.2「做完再结束」），每项一句给模型看的英文：用 `translateTo` 读了转写、
   * 还没写入这门语言的译文，或写进视频的译文还没覆盖完转写（进度记录还开着的，与任务结束时中断的）。
   */
  unfinished(conversationId: Id, taskId: Id): WorkProgress[] {
    const pending = new Map<string, PendingTranslation>(this.#unwritten.get(taskId));
    for (const [key, open] of this.#translations) if (open.taskId === taskId) pending.set(key, { scope: open.scope, written: open.written });
    return [...pending]
      .filter(([key]) => key.startsWith(`${conversationId}\u0000`))
      .map(([key, entry]) => ({ key, done: entry.written?.covered ?? 0, text: unfinishedTranslation(entry) }));
  }

  /**
   * 写入了一份译文。覆盖了转写的每一句（或读不出覆盖）时，同一会话、同一视频、同一份转写、同一门语言的进度记录完成，结果指向
   * 写入的译文。还没覆盖完（分批写的长译文）时记录留着、记下写了多少，`progress` 报覆盖的句数（`unit: 'units'`）；这个任务还没有
   * 记录时登记一条（第一批写入前没给 translateTo）。
   */
  translationWritten(access: AgentAccess, written: TranslationWritten): void {
    const key = translationKey(access.conversation.id, written);
    for (const [taskId, keys] of this.#unwritten) if (keys.delete(key) && keys.size === 0) this.#unwritten.delete(taskId);
    const partial = partialTranslation(written);
    if (partial) {
      const scope = { videoId: written.videoId, sourceDocumentId: written.sourceDocumentId, language: written.language };
      this.translationStarted(access, { ...scope, sentences: partial.total });
    }
    this.#settleTranslation(key, written, partial);
  }

  /**
   * 译文不是经这条会话的工具写入的：智能体在 shell 里用 `baocut` CLI 写（长译文从文件传入），调用的主体是终端里的用户，认不出是哪条
   * 会话。按视频、转写与语言找还开着的进度记录与任务结束时没写完的，覆盖完的完成，没覆盖完的更新进度；不登记新的。没覆盖完、
   * 又不是记录里已经在写的那一份时不动它：接着译是往原来那份追加。
   */
  translationWrittenElsewhere(written: TranslationWritten): void {
    const partial = partialTranslation(written);
    const target = translationKey('', written);
    const applies = ({ scope, written: current }: PendingTranslation) =>
      translationKey('', scope) === target && (!partial || !current || current.documentId === partial.documentId);
    for (const [key, open] of this.#translations) if (applies(open)) this.#settleTranslation(key, written, partial);
    for (const [taskId, keys] of this.#unwritten) {
      for (const [key, entry] of keys) {
        if (!applies(entry)) continue;
        if (partial) entry.written = partial;
        else keys.delete(key);
      }
      if (keys.size === 0) this.#unwritten.delete(taskId);
    }
  }

  /** 按写入的译文更新一条还开着的进度记录：没覆盖完（`partial`）时记下写了多少，否则完成。 */
  #settleTranslation(key: string, written: TranslationWritten, partial: PendingTranslation['written']): void {
    const open = this.#translations.get(key);
    if (!open) return;
    if (partial) {
      open.written = partial;
      // 界面据此画「已译 N / M 句」与百分比（product-design §5.7）；进度是高频变化，不写账本。
      open.job.update({ progress: { done: partial.covered, total: partial.total, unit: 'units' } });
      return;
    }
    this.#translations.delete(key);
    void open.job.finish('completed', { result: { documentId: written.documentId, artifactId: '' } });
  }

  /** 任务结束时收尾它还开着的进度记录：用户停止的记为取消，别的记为中断。 */
  #watchTasks(): void {
    if (this.#watchingTasks) return;
    this.#watchingTasks = true;
    this.#harness.subscribe('tasks', undefined, (event) => {
      const payload = event.event as TasksEvent;
      let ended: { taskId: Id; stopped: boolean } | null = null;
      if (payload.type === 'task.removed') ended = { taskId: payload.taskId, stopped: false };
      else if (payload.type === 'task.upsert' && payload.task.status !== 'running' && payload.task.status !== 'stopping') {
        ended = { taskId: payload.task.taskId, stopped: payload.task.status === 'stopped' };
      }
      if (!ended) return;
      if (payload.type === 'task.removed') this.#unwritten.delete(ended.taskId);
      for (const [key, open] of this.#translations) {
        if (open.taskId !== ended.taskId) continue;
        this.#translations.delete(key);
        void open.job.finish(ended.stopped ? 'cancelled' : 'interrupted');
        if (!ended.stopped && payload.type === 'task.upsert') this.#noteUnwritten(ended.taskId, key, { scope: open.scope, written: open.written });
      }
    });
  }

  #noteUnwritten(taskId: Id, key: string, entry: PendingTranslation): void {
    const keys = this.#unwritten.get(taskId) ?? new Map<string, PendingTranslation>();
    keys.set(key, entry);
    this.#unwritten.delete(taskId);
    this.#unwritten.set(taskId, keys);
    for (const oldest of this.#unwritten.keys()) {
      if (this.#unwritten.size <= UNWRITTEN_TASKS) break;
      this.#unwritten.delete(oldest);
    }
  }

  /** 任务合同此刻的保护范围：合同修改之后，之后的提交按新范围检查。 */
  protections(access: AgentAccess, videoId: Id): EngineProtection[] {
    return engineProtections(this.#harness.currentContract(access.conversation.id, access.taskId), videoId);
  }

  saveRoot(access: AgentAccess): string {
    return access.conversation.cwd;
  }

  /**
   * 导出的目录相对会话的来源目录（bot 会话的来源不止一处：视频所在的那一处）；不给时由导出服务放到视频来源目录的 `exports/`，
   * 或保存位置（`ExportService`）。
   */
  exportBase(access: AgentAccess, opened: VideoOpenResult): { base: string; within: string; ownDefault: boolean } {
    const { projectId } = opened.ref.source;
    const sources = this.#sources(access.conversation);
    const { root } = sources.find(({ scope }) => 'projectId' in scope && scope.projectId === projectId) ?? this.source(access.conversation);
    return { base: root, within: root, ownDefault: false };
  }

  /**
   * 会话的来源目录：所属项目的目录，或会话自己的工作目录。共用另一条会话工作目录的（`folderOf`）范围记那条会话：视频与文件的位置、
   * Space 的来源都是它的。
   */
  source(conversation: Conversation): { root: string; scope: { projectId: Id } | { conversationId: Id } } {
    if (conversation.projectId) {
      const project = this.#harness.listProjects().find((p) => p.id === conversation.projectId);
      if (project) return { root: project.path, scope: { projectId: project.id } };
    }
    return { root: conversation.cwd, scope: { conversationId: conversation.folderOf ?? conversation.id } };
  }

  /**
   * 会话能用的视频在哪几处：普通会话只有它的来源目录；bot 会话是作品项目、它自己的文件夹（作品项目出现之前建的视频在那里）与任务资源里的
   * 视频所在的项目，新视频落在哪里哪个在前。目录此刻不在的项目不算。
   */
  #sources(conversation: Conversation): VideoSource[] {
    const own = this.source(conversation);
    const bot = this.#bots(conversation);
    if (!bot) return [own];
    const projects = this.#botProjects(bot).filter((p) => !p.missing);
    const work = projects.filter((p) => p.id === bot.project?.id);
    return [...work.map(projectSource), own, ...projects.filter((p) => !work.includes(p)).map(projectSource)];
  }

  /** 会话能用的视频所在的来源（`videos_delete` 按它找）。 */
  videoSources(access: AgentAccess): VideoRoot[] {
    return this.#sources(access.conversation);
  }

  /**
   * 打开（或接上已经打开的）视频，并把这个会话记为它的打开者。`video` 是相对来源目录的路径或 videoId；视频必须在来源目录里。
   * videoId 不限于开着的视频：关掉了的（流程新建、放下租约之后）按来源目录里的视频目录找（只读地看身份，不取写入锁）；
   * 来源目录之外的与不存在的一样回答 `VIDEO_NOT_FOUND`。
   */
  async open(video: string, access: AgentAccess): Promise<VideoOpenResult> {
    const { conversation, principal } = access;
    const sources = this.#sources(conversation);
    const found = await this.#find(video, sources);
    const { root, scope } = found?.source ?? sources[0]!;
    try {
      return await this.#videos.open({ root, file: found?.path ?? this.#videos.ref(video)?.path ?? video, scope }, principal);
    } catch (error) {
      if (error instanceof RpcError && error.code === 'not-found') {
        throw new ToolError('VIDEO_NOT_FOUND', `找不到视频「${video}」：用 videos_list 给出的 path，或这个会话工作目录里的视频的 videoId`);
      }
      if (error instanceof RpcError && error.code === 'forbidden') {
        throw new ToolError('VIDEO_OUTSIDE_WORKSPACE', '只能使用这个会话工作目录里的视频');
      }
      throw error;
    }
  }

  /** `video`（videoId 或路径）在哪一处来源里；哪里都没有时 null。 */
  async #find(video: string, sources: readonly VideoSource[]): Promise<{ source: VideoSource; path: string } | null> {
    const known = this.#videos.ref(video);
    for (const source of sources) {
      if (known) {
        if (await within(known.path, source.root)) return { source, path: known.path };
      } else if (VIDEO_ID.test(video)) {
        const hit = await this.#locate(video, source.root);
        if (hit) return { source, path: hit.path };
      } else if (sources.length > 1) {
        // 相对路径按每一处来源解析，绝对路径看它在哪一处里：真的是视频目录才算。
        const dir = await fs.realpath(resolveUserPath(video, source.root)).catch(() => null);
        if (dir && (await within(dir, source.root)) && ((await hasVideoDb(dir)) || (await needsRebuild(dir)))) return { source, path: dir };
      }
    }
    return null;
  }

  /**
   * 来源目录里某个 videoId 的视频目录（没有打开的）：先核对上次找到的位置，不对了再扫一遍来源目录，逐个只读地看身份
   * （`peek`）。被别的进程锁着、读不了的目录跳过。找不到时 null。
   */
  async #locate(videoId: Id, root: string): Promise<{ path: string } | null> {
    const rootReal = await fs.realpath(root).catch(() => null);
    if (!rootReal) return null;
    const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
    const peek = async (dir: string): Promise<{ path: string } | null> => {
      if (!dir.startsWith(prefix)) return null;
      const open = this.#videos.openRefs().find((ref) => ref.path === dir);
      const seen = open ?? (await this.#videos.peek(dir).catch(() => null));
      if (!seen) return null;
      this.#located.set(seen.videoId, dir);
      return seen.videoId === videoId ? { path: dir } : null;
    };
    const remembered = this.#located.get(videoId);
    if (remembered) {
      const hit = await peek(remembered);
      if (hit) return hit;
      this.#located.delete(videoId);
    }
    const scan = await scanDirectory(rootReal);
    for (const file of scan.files) {
      if (file.kind !== 'video') continue;
      const hit = await peek(path.join(rootReal, ...file.relPath.split('/')));
      if (hit) return hit;
    }
    return null;
  }

  /** 一个已经打开的视频是否在会话的来源目录里。没有打开时无从判断，为 false。 */
  async contains(videoId: Id, conversation: Conversation): Promise<boolean> {
    const ref = this.#videos.ref(videoId);
    if (!ref) return false;
    for (const { root } of this.#sources(conversation)) if (await within(ref.path, root)) return true;
    return false;
  }

  /** 这个会话能看到的任务：自己提交的，或来源目录里已打开的视频上的。看不到的与不存在的一样回答。 */
  async visibleJob(jobId: Id, access: AgentAccess): Promise<JobRecord> {
    const { conversation } = access;
    let record: JobRecord;
    try {
      record = this.#jobs.inspect(jobId);
    } catch {
      throw jobNotFound(jobId);
    }
    if (await this.#sees(record, conversation)) return record;
    throw jobNotFound(jobId);
  }

  /** `jobs_list`：本会话提交的与来源目录里已打开视频上的任务（与 `visibleJob` 相同），新的在前。 */
  async visibleJobs(access: AgentAccess): Promise<JobRecord[]> {
    const roots = await Promise.all(this.#sources(access.conversation).map(({ root }) => fs.realpath(root).catch(() => null)));
    const inSource = (videoId: Id): boolean => {
      const ref = this.#videos.ref(videoId);
      return !!ref && roots.some((root) => root !== null && insideReal(ref.path, root));
    };
    return this.#jobs
      .list()
      .filter((record) => ownedBy(record, access.conversation) || (record.videoId !== null && inSource(record.videoId)));
  }

  /** `projects_list`：会话所属的项目，bot 会话是它能用的那几个；不属于项目的普通会话（工作目录不是项目）没有。 */
  async listProjects(access: AgentAccess): Promise<ScopedProject[]> {
    const { conversation } = access;
    const bot = this.#bots(conversation);
    const projects = bot ? this.#botProjects(bot) : this.#harness.listProjects().filter((p) => p.id === conversation.projectId);
    return Promise.all(
      projects.map(async (project) => {
        const scan = await scanDirectory(await fs.realpath(project.path).catch(() => project.path)).catch(() => null);
        return scopedProject(project, { videoCount: scan && !scan.issue ? scan.files.filter((f) => f.kind === 'video').length : undefined });
      }),
    );
  }

  /**
   * 这个会话能用的产物：它看得到的任务的结果（生成的输出，或转写的结果）与产物库里的文件。同样的 bytes 可能出自几个任务，
   * 优先取本会话自己提交的。失败但保留了结果的任务（导入视频失败）也算。看不到的与不存在的一样回答。
   */
  async visibleArtifact(
    artifactId: string,
    access: AgentAccess,
  ): Promise<{ record: JobRecord; output: GeneratedOutput | null; file: string }> {
    const { conversation } = access;
    const candidates = this.#jobs
      .list()
      .filter((record) => record.result?.artifactId === artifactId || record.result?.outputs?.some((o) => o.artifactId === artifactId))
      .sort((a, b) => Number(ownedBy(b, conversation)) - Number(ownedBy(a, conversation)));
    for (const record of candidates) {
      if (!(await this.#sees(record, conversation))) continue;
      const output = record.result?.outputs?.find((o) => o.artifactId === artifactId) ?? null;
      // 发布到用户目录的输出（从链接导入下载的媒体）不进产物库：按登记的路径找，内容要对得上。
      const file = await locateArtifact(this.#jobs.artifacts, artifactId, output);
      if (!file) throw new ToolError('ARTIFACT_NOT_FOUND', `产物 ${artifactId} 的文件已经不在了`);
      return { record, output, file };
    }
    throw new ToolError(
      'ARTIFACT_NOT_FOUND',
      `找不到产物 ${artifactId}，或它不属于这个会话能看到的任务（jobs_inspect 的 outputs 里的 artifactId）`,
    );
  }

  async #sees(record: JobRecord, conversation: Conversation): Promise<boolean> {
    if (ownedBy(record, conversation)) return true;
    return record.videoId !== null && (await this.contains(record.videoId, conversation));
  }
}

/** 还不存在的路径最近的一层已有的上级。 */
async function nearestExisting(target: string): Promise<string> {
  for (let dir = path.dirname(target); ; dir = path.dirname(dir)) {
    if (await fs.stat(dir).then(() => true, () => false)) return dir;
    if (path.dirname(dir) === dir) return dir;
  }
}

/** 目录本身或它的某一层上级是视频目录（有 `video.db`，改名之前是 `movie.db`）。 */
async function withinVideo(dir: string): Promise<boolean> {
  for (let current = dir; ; current = path.dirname(current)) {
    for (const name of ['video.db', 'movie.db']) {
      if (await fs.stat(path.join(current, name)).then((s) => s.isFile(), () => false)) return true;
    }
    if (path.dirname(current) === current) return false;
  }
}

/** videoId 的样子：`video_` 加十六进制（引擎分配 16 位；`newId` 是 32 位）。路径里有 `/` 或 `.`，对不上。 */
const VIDEO_ID = /^video_[0-9a-f]{8,32}$/;

/** 这个会话提交的任务。 */
export function ownedBy(record: JobRecord, conversation: Conversation): boolean {
  return record.submitter.kind === 'agent' && record.submitter.id === conversation.id;
}

/** `#unwritten` 至多留几个任务的：之前的任务早就过了回合结束时的检查。 */
const UNWRITTEN_TASKS = 200;

function translationKey(conversationId: Id, scope: TranslationScope): string {
  return [conversationId, scope.videoId, scope.sourceDocumentId, scope.language.toLowerCase()].join('\u0000');
}

/** 一项没做完的翻译：范围，与已经写进视频、还没覆盖完转写的译文（还没写时 null）。 */
interface PendingTranslation {
  scope: TranslationScope;
  written: { documentId: Id | null; covered: number; total: number; nextSentenceId: Id | null } | null;
}

/** 写入的译文还没覆盖完转写时，写了多少；覆盖了每一句（或读不出覆盖）时 null。 */
function partialTranslation({ documentId, coverage }: TranslationWritten): PendingTranslation['written'] {
  if (!coverage || coverage.covered >= coverage.total) return null;
  return { documentId, covered: coverage.covered, total: coverage.total, nextSentenceId: coverage.nextSentenceId ?? null };
}

/** `unfinished` 的一句（给模型看的英文）：还没写，或写了多少、从哪一句接着译。 */
function unfinishedTranslation({ scope, written }: PendingTranslation): string {
  if (!written) {
    return `You read transcript ${scope.sourceDocumentId} of video ${scope.videoId} with translateTo "${scope.language}" but have not written that translation.`;
  }
  const doc = written.documentId ? `Translation ${written.documentId}` : 'The translation';
  const next = written.nextSentenceId ? ` starting at sentence ${written.nextSentenceId}` : '';
  return (
    `${doc} ("${scope.language}") of transcript ${scope.sourceDocumentId} in video ${scope.videoId} covers ${written.covered} of ${written.total} sentences. ` +
    `Translate the remaining ${written.total - written.covered}${next}, append them to that translation in batches with edits_apply patchDocument, then create and verify any requested captions.`
  );
}

function jobNotFound(jobId: Id): ToolError {
  return new ToolError('JOB_NOT_FOUND', `找不到任务 ${jobId}，或它不属于这个会话的工作目录`);
}

/** `file` 是 `root`（按真实路径）本身或在它里面。 */
async function within(file: string, root: string): Promise<boolean> {
  const rootReal = await fs.realpath(root).catch(() => null);
  return rootReal !== null && insideReal(file, rootReal);
}

/** 两边都已经是真实路径时：`file` 是 `root` 本身或在它里面。 */
function insideReal(file: string, root: string): boolean {
  return file === root || file.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
}

function projectSource(project: Project): { root: string; scope: { projectId: Id } } {
  return { root: project.path, scope: { projectId: project.id } };
}

/** bot 会话要用范围之外的项目或文件夹（`BOT_PROJECT_OUT_OF_SCOPE`）：说明能用哪些。 */
function outOfBotScope(reason: string, usable: readonly Project[]): ToolError {
  return new ToolError('BOT_PROJECT_OUT_OF_SCOPE', reason, {
    projects: usable.map((p) => ({ projectId: p.id, name: p.name, path: p.path })),
    next:
      '新视频不给 project，会自动建在 bot 的作品项目里。只能用 projects 里列的（bot 的作品项目，与任务资源里的视频所在的项目）。' +
      '用户要放到别的位置时，请用户在 bot 设置里换作品项目的位置；不要自己改用别的文件夹。',
  });
}

/** bot 要用的项目此刻不在（`BOT_PROJECT_MISSING`）：不另建一个。 */
function projectFolderMissing(project: Project | null): ToolError {
  return new ToolError('BOT_PROJECT_MISSING', `项目「${project?.name ?? ''}」的文件夹不在：${project?.path ?? ''}`, {
    next: '不要换位置，也不要另建文件夹。新视频与交付文档要等它接回来：BaoCut 会把缺哪个文件夹告诉用户，用户放回来之后继续。现在就结束这个回合。',
  });
}
