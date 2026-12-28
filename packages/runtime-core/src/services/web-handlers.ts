import fs from 'node:fs/promises';
import path from 'node:path';
import {
  RpcError,
  WEB_READ_METHODS,
  webMethodAccess,
  webTopicAllowed,
  refOf,
  type BotSettings,
  type JobSubmitter,
  type Localized,
  type ModelBundleStatus,
  type ModelsEvent,
  type ModelsSnapshot,
  type RpcMethod,
  type RpcParams,
  type SequencedEvent,
  type ToolProblem,
  type ToolStatus,
  type WebServiceAccess,
} from '@baocut/protocol';
import { RcBot, RcWeb } from '@baocut/protocol/messages/runtime-core';
import type { Harness } from '@baocut/harness';
import type { TrustedPrincipal } from '../gateway.ts';
import { sourceRoot as exportSourceRoot } from '../exports/export-publish.ts';
import type { RpcHandlers } from '../handlers.ts';
import type { VideoService } from '../videos/video-service.ts';

/**
 * Web 服务在网关处理函数上加的限制（架构设计 §4.8、§12.8）。处理函数本身与桌面界面是同一组，只多了这几条：
 *
 * - **白名单**（`webAuthorize`）：在网关分发之前查方法与订阅的主题，白名单之外 `forbidden`；配置改了立即生效。
 * - **没有项目目录之外的文件访问**：`projects.open` 只接受已登记的项目；`edits.apply` 里 `importAsset` / `relinkAsset`
 *   的路径（相对视频目录或绝对路径）按真实路径必须在视频所在的项目目录（或不属于项目的会话的工作目录）里；
 *   `exports.create` 的目标目录同样要在这个目录里，且不能是视频目录或 `.bcut`（不给时是项目的 `exports/`）。
 *   `space.import` 的文件按真实路径必须在项目目录里；`videos.importPackage` 的便携包按真实路径必须在新视频的来源目录
 *   （项目目录，或不属于项目的会话的工作目录）里。导出便携包与工程同样走 `exports.create` 的目标目录约束。
 * - **不给本机模型文件的路径**：`models.list` 与 `models` 主题里原地引用的模型文件（添加的 audio.cpp 模型）只留文件名。
 * - **Bots**：任务引用的本机文件（`workItems.update` 的 `resources`）与随消息带的一样只能在项目目录里；`bot.settings` 改不了
 *   管这台电脑的几项；开始前看缺什么时不给下载组件探测失败的原因。
 * - **审计**：写入类的调用记一条最近的请求（方法、目标视频与结果），不记参数正文。
 */

export function webAuthorize(method: RpcMethod, params: unknown, access: WebServiceAccess): RpcError | null {
  const verdict = webMethodAccess(method, access);
  if (verdict === 'read-only') {
    return new RpcError('forbidden', RcWeb.webReadOnly({ method }), { code: 'WEB_READ_ONLY', method });
  }
  if (verdict === 'not-allowed') {
    return new RpcError('forbidden', RcWeb.methodNotAllowed({ method }), {
      code: 'WEB_METHOD_NOT_ALLOWED',
      method,
    });
  }
  if (method === 'subscribe') {
    const topic = (params as { topic: string }).topic;
    if (!webTopicAllowed(topic, access)) {
      return new RpcError('forbidden', RcWeb.topicNotAllowed({ topic }), { code: 'WEB_TOPIC_NOT_ALLOWED', topic });
    }
  }
  return null;
}

export interface WebHandlerDeps {
  uploadUrl?: (sessionId: string, url: string) => string;
  harness: Harness;
  videos: VideoService;
  /** 一次写入类调用结束：方法、主体、目标视频与结果（`ok` 或错误码）。 */
  record: (method: RpcMethod, principal: TrustedPrincipal, videoId: string | null, outcome: string) => void;
  /** 此刻的访问配置（白名单与只读）：工具目录据此标出浏览器里用不了的工具。 */
  access: () => WebServiceAccess;
  /**
   * 审片会话起的任务（架构设计 §4.8「审片链接」）：主体是审片会话时给出记下与查询它的任务的办法，完整会话为 null。
   * `exports.create` 与 `compositions.bake` 成功后记下 `jobId`，`exports.list` 只留记下的导出；`jobs.list` 只留烘焙任务。
   */
  reviewJobs?: (principal: TrustedPrincipal) => { add(jobId: string): void; has(jobId: string): boolean } | null;
}

const READ = new Set<string>(WEB_READ_METHODS);
/** Bot 设置里管这台电脑的几项（docs/design/bots §13）：浏览器里不能改。 */
const BOT_HOST_SETTINGS = ['background', 'trayIcon', 'openAtLogin'] as const satisfies readonly (keyof BotSettings)[];

export function webHandlers(base: RpcHandlers, deps: WebHandlerDeps): RpcHandlers {
  const methods = { ...base.methods } as Record<string, (params: unknown, principal: TrustedPrincipal) => unknown>;

  methods['attachments.prepare'] = async (params, principal) => {
    if (!principal.sessionId || !deps.uploadUrl) throw new RpcError('forbidden', RcWeb.loginRequired());
    const result = await base.methods['attachments.prepare'](params as RpcParams<'attachments.prepare'>, principal);
    return { ...result, uploadUrl: deps.uploadUrl(principal.sessionId, result.uploadUrl) };
  };
  const openProject = base.methods['projects.open'];
  methods['projects.open'] = async (params, principal) => {
    const p = params as RpcParams<'projects.open'>;
    if (!(await registeredProject(deps.harness, p.path))) {
      throw new RpcError('forbidden', RcWeb.projectNotRegistered(), {
        code: 'PROJECT_NOT_REGISTERED',
      });
    }
    return openProject(p, principal);
  };

  const apply = base.methods['edits.apply'];
  methods['edits.apply'] = async (params, principal) => {
    const p = params as RpcParams<'edits.apply'>;
    return apply({ ...p, operations: await confinePaths(deps, p) }, principal);
  };

  const createExport = base.methods['exports.create'];
  methods['exports.create'] = async (params, principal) => {
    const p = params as RpcParams<'exports.create'>;
    const dir = await confineExportDir(deps, p);
    const result = await createExport(dir === undefined ? p : { ...p, destination: { ...p.destination, dir } }, principal);
    deps.reviewJobs?.(principal)?.add(result.jobId);
    return result;
  };
  const listExports = base.methods['exports.list'];
  methods['exports.list'] = async (params, principal) => {
    const result = await listExports(params as RpcParams<'exports.list'>, principal);
    const own = deps.reviewJobs?.(principal);
    return own ? { ...result, jobs: result.jobs.filter((job) => own.has(job.jobId)) } : result;
  };
  // 审片页的「烘焙这些画面」：起的任务记在会话名下（停得了）；任务列表只给这部视频的烘焙（谁起的都给，审片页据此接上正在烘的）。
  const bake = base.methods['compositions.bake'];
  methods['compositions.bake'] = async (params, principal) => {
    const result = await bake(params as RpcParams<'compositions.bake'>, principal);
    if (result.jobId) deps.reviewJobs?.(principal)?.add(result.jobId);
    return result;
  };
  const listJobs = base.methods['jobs.list'];
  methods['jobs.list'] = async (params, principal) => {
    const result = await listJobs(params as RpcParams<'jobs.list'>, principal);
    const own = deps.reviewJobs?.(principal);
    if (!own) return result;
    // 审片会话：只给烘焙任务；别人起的不透露是谁（会话 ID、客户端 ID 抹掉，只留种类）。
    const jobs = result.jobs
      .filter((job) => job.kind === 'bake')
      .map((job) => (own.has(job.jobId) ? job : { ...job, submitter: anonymousSubmitter(job.submitter) }));
    return { ...result, jobs };
  };

  const importFile = base.methods['space.import'];
  methods['space.import'] = async (params, principal) => {
    const p = params as RpcParams<'space.import'>;
    return importFile({ ...p, path: await confineImport(deps, p) }, principal);
  };

  // 工具目录（§7.9）：执行方法在浏览器里调不了的工具标为不可用（例如固定流程 `pipelines.*` 不在默认集合里）；
  // 保存位置不在任何已登记的项目目录里时，把结果写到保存位置的流程标出来（浏览器拿不到那里的文件）。
  const listTools = base.methods['tools.list'];
  methods['tools.list'] = async (params, principal) => {
    const result = await listTools(params as RpcParams<'tools.list'>, principal);
    const access = deps.access();
    const saveOutside = result.saveDirectory !== undefined && !(await insideRegisteredProject(deps.harness, result.saveDirectory));
    // 外部工具的说明可能带本机路径（探测失败的原因）：浏览器里只给错误码与工具名，同 `externalTools.*` 不对浏览器开放。
    const confine = (problems: ToolProblem[]): ToolProblem[] =>
      problems.map((p) => (p.tool ? { ...problemOf(p.code, RcWeb.externalToolUnavailable({ tool: p.tool })), tool: p.tool } : p));
    return {
      tools: result.tools.map((listed) => {
        let tool = { ...listed, problems: confine(listed.problems), limitations: confine(listed.limitations) };
        if (saveOutside) tool = gateSaveLocation(tool);
        const verdict = webMethodAccess(tool.execution.method, access);
        if (verdict === 'allowed') return tool;
        const problem =
          verdict === 'read-only'
            ? problemOf('WEB_READ_ONLY', RcWeb.webReadOnly({ method: tool.execution.method }))
            : problemOf('WEB_METHOD_NOT_ALLOWED', RcWeb.toolMethodNotAllowed({ method: tool.execution.method }));
        return { ...tool, available: false, problems: [...tool.problems, problem] };
      }),
    };
  };

  // 直接任务的 `saveDir`（§7.9）：浏览器只能让副本写进已登记的项目目录。
  for (const name of ['models.synthesizeSpeech', 'models.generateImage', 'models.generateMusic', 'models.generateText'] as const) {
    const submit = base.methods[name] as (params: unknown, principal: TrustedPrincipal) => unknown;
    methods[name] = async (params, principal) => {
      const saveDir = (params as { saveDir?: unknown }).saveDir;
      if (typeof saveDir === 'string' && !(await insideRegisteredProject(deps.harness, saveDir))) {
        throw new RpcError('forbidden', RcWeb.saveDirOutsideProject(), { code: 'PATH_OUTSIDE_PROJECT' });
      }
      return submit(name === 'models.generateImage' ? await confineImagePaths(deps.harness, params) : params, principal);
    };
  }

  // 随消息带的本机文件与文件夹（docs/design/bots §8.4）：任务照着路径去读，所以同样只能是已登记项目目录里的。
  for (const name of ['conversations.send', 'conversations.steer'] as const) {
    const submit = base.methods[name] as (params: unknown, principal: TrustedPrincipal) => unknown;
    methods[name] = async (params, principal) => {
      const { localPaths } = params as { localPaths?: string[] };
      if (!localPaths?.length) return submit(params, principal);
      return submit({ ...(params as object), localPaths: await Promise.all(localPaths.map((p) => confineFile(deps.harness, p))) }, principal);
    };
  }

  // Bots（docs/design/bots §13）：任务引用的本机文件与随消息带的一样，只能是已登记项目目录里的。
  const updateItem = base.methods['workItems.update'];
  methods['workItems.update'] = async (params, principal) => {
    const p = params as RpcParams<'workItems.update'>;
    if (!p.patch.resources?.some((ref) => ref.kind === 'file')) return updateItem(p, principal);
    const resources = await Promise.all(
      p.patch.resources.map(async (ref) => (ref.kind === 'file' ? { ...ref, path: await confineFile(deps.harness, ref.path) } : ref)),
    );
    return updateItem({ ...p, patch: { ...p.patch, resources } }, principal);
  };
  // 后台运行、托盘图标与开机启动管的是这台电脑，与其他本机设置一样只在桌面应用里改。
  const botSettings = base.methods['bot.settings'];
  methods['bot.settings'] = async (params, principal) => {
    const p = params as RpcParams<'bot.settings'>;
    const key = BOT_HOST_SETTINGS.find((k) => p.patch?.[k] !== undefined);
    if (key) {
      const method = `bot.settings.${key}`;
      throw new RpcError('forbidden', RcWeb.methodNotAllowed({ method }), { code: 'WEB_METHOD_NOT_ALLOWED', method });
    }
    return botSettings(p, principal);
  };
  // 下载组件探测失败的原因可能带本机路径：同工具目录，浏览器里只说它现在不能用。
  const readiness = base.methods['channels.readiness'];
  methods['channels.readiness'] = async (params, principal) => {
    const result = await readiness(params as RpcParams<'channels.readiness'>, principal);
    const plain = new Set([RcBot.needLinkMissing().text, RcBot.needLinkOutdated().text, RcBot.needLinkConsent().text]);
    return {
      ...result,
      items: result.items.map((item) =>
        item.kind === 'link-download' && item.state === 'missing' && !plain.has(item.detail)
          ? { ...item, detail: RcWeb.externalToolUnavailable({ tool: 'yt-dlp' }).text }
          : item,
      ),
    };
  };

  const importPackage = base.methods['videos.importPackage'];
  methods['videos.importPackage'] = async (params, principal) => {
    const p = params as RpcParams<'videos.importPackage'>;
    return importPackage({ ...p, path: await confinePackage(deps, p) }, principal);
  };

  // 原地引用的本机模型文件（添加的 audio.cpp 模型，§6.3）：浏览器只看到文件名，不给 Runtime 所在主机的绝对路径。
  const listModels = base.methods['models.list'];
  methods['models.list'] = async (params, principal) => {
    const result = await listModels(params as RpcParams<'models.list'>, principal);
    return { ...result, bundles: result.bundles.map(webBundle) };
  };

  for (const [name, handler] of Object.entries(methods)) {
    if (READ.has(name)) continue;
    methods[name] = async (params, principal) => {
      const videoId = videoIdOf(params);
      try {
        const result = await handler(params, principal);
        deps.record(name as RpcMethod, principal, videoId, 'ok');
        return result;
      } catch (error) {
        deps.record(name as RpcMethod, principal, videoId, outcomeOf(error));
        throw error;
      }
    };
  }
  const subscribe: RpcHandlers['subscribe'] = (topic, afterSeq, listener, tail, principal) => {
    if (topic !== 'models') return base.subscribe(topic, afterSeq, listener, tail, principal);
    const sub = base.subscribe(topic, afterSeq, (event) => listener(webModelsEvent(event as SequencedEvent<ModelsEvent>)));
    const r = sub.result;
    const result =
      r.mode === 'snapshot'
        ? { ...r, snapshot: webModelsSnapshot(r.snapshot as ModelsSnapshot) }
        : { ...r, events: r.events.map((e) => webModelsEvent(e as SequencedEvent<ModelsEvent>)) };
    return { ...sub, result };
  };
  return { methods: methods as unknown as RpcHandlers['methods'], subscribe };
}

/** 模型包状态里原地引用的本机文件只留文件名（`added.source` 与组件的 `file`）；别的模型包原样。 */
export function webBundle(bundle: ModelBundleStatus): ModelBundleStatus {
  const local = bundle.added?.kind === 'local-file' || bundle.components?.some((c) => c.file !== undefined);
  if (!local) return bundle;
  return {
    ...bundle,
    ...(bundle.added ? { added: bundle.added.kind === 'local-file' ? { ...bundle.added, source: path.basename(bundle.added.source) } : bundle.added } : {}),
    ...(bundle.components ? { components: bundle.components.map((c) => (c.file === undefined ? c : { ...c, file: path.basename(c.file) })) } : {}),
  };
}

function webModelsSnapshot(snapshot: ModelsSnapshot): ModelsSnapshot {
  return { ...snapshot, bundles: snapshot.bundles.map(webBundle) };
}

function webModelsEvent(event: SequencedEvent<ModelsEvent>): SequencedEvent<ModelsEvent> {
  const e = event.event;
  return e.type === 'bundle.updated' ? { ...event, event: { ...e, bundle: webBundle(e.bundle) } } : event;
}

function saveLocationProblem(): ToolProblem {
  return problemOf('PATH_OUTSIDE_PROJECT', RcWeb.saveLocationOutsideProject());
}

/** 一条不可用的原因：文字连同引用（浏览器按自己的界面语言重新生成，Runtime 的语言可能与它不同）。 */
function problemOf(code: string, message: Localized): ToolProblem {
  return { code, message: message.text, messageRef: refOf(message) };
}

/**
 * 保存位置在项目目录之外时（§7.9，浏览器只碰已登记的项目目录）：结果只写到保存位置的流程不可用；还能写进视频的
 * （转录、翻译字幕）照样可用，文件输入受限、写进限制。直接任务的结果在产物库里、浏览器照样能读，不受影响。
 */
function gateSaveLocation<T extends Pick<ToolStatus, 'execution' | 'results' | 'problems' | 'limitations' | 'available'>>(tool: T): T {
  if (tool.execution.kind !== 'pipeline' || !tool.results.includes('artifact')) return tool;
  if (tool.results.includes('video')) return { ...tool, limitations: [...tool.limitations, saveLocationProblem()] };
  return { ...tool, available: false, problems: [...tool.problems, saveLocationProblem()] };
}

/** 目录（可以还不存在：按最近的已有上级取真实路径）在某个已登记的项目目录里。 */
async function insideRegisteredProject(harness: Harness, dir: string): Promise<boolean> {
  if (!path.isAbsolute(dir)) return false;
  let existing = path.resolve(dir);
  let rest = '';
  let real: string | null = null;
  for (;;) {
    real = await fs.realpath(existing).catch(() => null);
    if (real || path.dirname(existing) === existing) break;
    rest = path.join(path.basename(existing), rest);
    existing = path.dirname(existing);
  }
  if (!real) return false;
  const target = path.join(real, rest);
  for (const project of harness.listProjects()) {
    const root = await fs.realpath(project.path).catch(() => null);
    if (root && within(target, root)) return true;
  }
  return false;
}

/**
 * 生图的输入图给的是路径时（§6.1），按真实路径必须在某个已登记的项目目录里，换成真实路径交下去；Space 条目与素材 id
 * 不受影响（它们由 Runtime 自己换成文件）。
 */
async function confineImagePaths(harness: Harness, params: unknown): Promise<unknown> {
  const images = (params as { images?: unknown }).images;
  if (!Array.isArray(images) || !images.some((input) => typeof input === 'string')) return params;
  const confined = [];
  for (const input of images) {
    if (typeof input !== 'string') {
      confined.push(input);
      continue;
    }
    confined.push(await confineFile(harness, input));
  }
  return { ...(params as object), images: confined };
}

/** 一个绝对路径：按真实路径必须在某个已登记的项目目录里，返回真实路径，检查与使用之间不再经过符号链接。 */
async function confineFile(harness: Harness, file: string): Promise<string> {
  const real = path.isAbsolute(file) ? await fs.realpath(file).catch(() => null) : null;
  if (!real) throw new RpcError('not-found', RcWeb.fileMissing());
  if (!(await insideRegisteredProject(harness, real))) {
    throw new RpcError('forbidden', RcWeb.importOutsideProject(), { code: 'PATH_OUTSIDE_PROJECT' });
  }
  return real;
}

/** 已登记的项目（按真实路径比较）。 */
async function registeredProject(harness: Harness, target: string): Promise<boolean> {
  if (!path.isAbsolute(target)) return false;
  const real = await fs.realpath(target).catch(() => null);
  if (!real) return false;
  for (const project of harness.listProjects()) {
    if ((await fs.realpath(project.path).catch(() => null)) === real) return true;
  }
  return false;
}

/**
 * `space.import` 的文件：相对项目目录或绝对路径，按真实路径必须在项目目录里（浏览器不能把项目之外的文件复制进来）。
 * 换成真实路径交给处理函数，检查与使用之间不再经过符号链接。
 */
async function confineImport(deps: WebHandlerDeps, params: RpcParams<'space.import'>): Promise<string> {
  const project = deps.harness.listProjects().find((p) => p.id === params.projectId);
  if (!project) throw new RpcError('not-found', RcWeb.projectNotFound());
  const rootReal = await fs.realpath(project.path).catch(() => null);
  const real = await fs.realpath(path.resolve(project.path, params.path)).catch(() => null);
  if (!rootReal || !real) throw new RpcError('not-found', RcWeb.fileMissing());
  if (real === rootReal || !within(real, rootReal)) {
    throw new RpcError('forbidden', RcWeb.importOutsideProject(), { code: 'PATH_OUTSIDE_PROJECT' });
  }
  return real;
}

/**
 * `videos.importPackage` 的包：相对来源目录或绝对路径，按真实路径必须在新视频的来源目录里（浏览器不能读项目之外的文件，
 * 也不能经符号链接指到别处）。换成真实路径交给处理函数。
 */
async function confinePackage(deps: WebHandlerDeps, params: RpcParams<'videos.importPackage'>): Promise<string> {
  let root: string;
  if (params.projectId) {
    const project = deps.harness.listProjects().find((p) => p.id === params.projectId);
    if (!project) throw new RpcError('not-found', RcWeb.projectNotFound());
    root = project.path;
  } else {
    const { conversation } = deps.harness.getConversation(params.conversationId!);
    root = conversation.projectId
      ? sourceRoot(deps.harness, { projectId: conversation.projectId, conversationId: null })
      : conversation.cwd;
  }
  const rootReal = await fs.realpath(root).catch(() => null);
  const real = await fs.realpath(path.isAbsolute(params.path) ? params.path : path.resolve(root, params.path)).catch(() => null);
  if (!rootReal || !real) throw new RpcError('not-found', RcWeb.packageNotFound(), { code: 'PACKAGE_NOT_FOUND' });
  if (real === rootReal || !within(real, rootReal)) {
    throw new RpcError('forbidden', RcWeb.packageOutsideProject(), { code: 'PATH_OUTSIDE_PROJECT' });
  }
  return real;
}

/** `importAsset` / `relinkAsset` 的路径换成真实路径，并确认在视频的来源目录里。 */
async function confinePaths(deps: WebHandlerDeps, params: RpcParams<'edits.apply'>): Promise<RpcParams<'edits.apply'>['operations']> {
  const ops = params.operations as unknown as Record<string, unknown>[];
  if (!ops.some(hasPath)) return params.operations;
  const ref = deps.videos.ref(params.videoId);
  if (!ref) throw new RpcError('not-found', RcWeb.videoNotOpen());
  const root = sourceRoot(deps.harness, ref.source);
  const rootReal = await fs.realpath(root).catch(() => null);
  if (!rootReal) throw new RpcError('not-found', RcWeb.videoProjectDirMissing());
  const prefix = rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep;
  const confined: Record<string, unknown>[] = [];
  for (const [index, op] of ops.entries()) {
    if (!hasPath(op)) {
      confined.push(op);
      continue;
    }
    const given = op.path as string;
    const real = await fs.realpath(path.isAbsolute(given) ? given : path.resolve(ref.path, given)).catch(() => null);
    if (!real || (real !== rootReal && !real.startsWith(prefix))) {
      throw new RpcError('forbidden', RcWeb.operationOutsideProject({ ordinal: index + 1 }), {
        code: 'PATH_OUTSIDE_PROJECT',
        index,
      });
    }
    confined.push({ ...op, path: real });
  }
  return confined as unknown as RpcParams<'edits.apply'>['operations'];
}

/**
 * `exports.create` 的目标目录：给了的按真实路径必须在视频的来源目录里、已经存在、不在视频目录（含 `video.db`）或 `.bcut` 里，
 * 换成真实路径交给导出服务；不给时检查默认的 `exports/`（已经存在时）没有经符号链接指到别处。不属于项目的会话里的视频
 * 不给时也明确给出来源目录下的 `exports/`：导出服务对它们的缺省是保存位置，浏览器拿不到。
 */
async function confineExportDir(deps: WebHandlerDeps, params: RpcParams<'exports.create'>): Promise<string | undefined> {
  const ref = deps.videos.ref(params.videoId);
  if (!ref) return undefined; // 视频没有打开：交给导出服务回答
  const rootReal = await fs.realpath(sourceRoot(deps.harness, ref.source)).catch(() => null);
  if (!rootReal) throw new RpcError('not-found', RcWeb.videoProjectDirMissing());
  const refuse = () => new RpcError('forbidden', RcWeb.exportOutsideProject(), { code: 'PATH_OUTSIDE_PROJECT' });
  const given = params.destination?.dir;
  if (given === undefined) {
    const exportsDir = path.join(exportSourceRoot(ref), 'exports');
    const real = await fs.realpath(exportsDir).catch(() => null);
    if (real !== null && !within(real, rootReal)) throw refuse();
    // 不属于项目的会话里的视频，交付的缺省是保存位置（下载文件夹）：浏览器拿不到那里的文件，网页面照旧写来源目录下的 exports/。
    if (ref.source.projectId === null && params.settings.purpose !== 'preview') {
      if (real !== null) return real;
      await fs.mkdir(exportsDir, { recursive: true });
      return fs.realpath(exportsDir);
    }
    return undefined;
  }
  const target = path.isAbsolute(given) ? given : path.resolve(rootReal, given);
  const real = await fs.realpath(target).catch(() => null);
  if (!real) {
    if (!within(path.resolve(target), rootReal)) throw refuse();
    throw new RpcError('conflict', RcWeb.exportDirMissing(), {
      code: 'EXPORT_DESTINATION_UNWRITABLE',
      recovery: RcWeb.exportDirRecovery().text,
    });
  }
  if (!within(real, rootReal)) throw refuse();
  const relative = path.relative(rootReal, real);
  if (relative.split(path.sep).includes('.bcut')) throw refuse();
  for (let dir = real; ; dir = path.dirname(dir)) {
    if (
      await fs.stat(path.join(dir, 'video.db')).then(
        () => true,
        () => false,
      )
    )
      throw refuse();
    if (dir === rootReal) break;
  }
  return real;
}

function within(real: string, rootReal: string): boolean {
  return real === rootReal || real.startsWith(rootReal.endsWith(path.sep) ? rootReal : rootReal + path.sep);
}

function hasPath(op: Record<string, unknown>): boolean {
  return (op.type === 'importAsset' || op.type === 'relinkAsset') && typeof op.path === 'string';
}

function sourceRoot(harness: Harness, source: { projectId: string | null; conversationId: string | null }): string {
  if (source.projectId) {
    const project = harness.listProjects().find((p) => p.id === source.projectId);
    if (project) return project.path;
  }
  if (source.conversationId) return harness.getConversation(source.conversationId).conversation.cwd;
  throw new RpcError('not-found', RcWeb.videoProjectMissing());
}

function videoIdOf(params: unknown): string | null {
  // `compositions.*` 的视频参数叫 `video`（与工具相同）。
  const p = params as { videoId?: unknown; video?: unknown } | null;
  const videoId = p?.videoId ?? p?.video;
  return typeof videoId === 'string' ? videoId : null;
}

function outcomeOf(error: unknown): string {
  if (!(error instanceof RpcError)) return 'internal';
  const code = (error.details as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' ? code : error.code;
}

/** 提交者只留种类，ID 抹成空串（审片会话看别人起的烘焙任务时）。 */
function anonymousSubmitter(submitter: JobSubmitter): JobSubmitter {
  if (submitter.kind === 'agent') return { kind: 'agent', id: '', taskId: '' };
  if (submitter.kind === 'service') return { kind: 'service', id: '', clientId: '' };
  return { kind: submitter.kind, id: '' };
}
