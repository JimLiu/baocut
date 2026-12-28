import type { ComponentBuild } from './domain.ts';
import type { FileTarget, RpcMethod } from './methods.ts';

/**
 * Web 服务（架构设计 §4.8、§12.8）：本机浏览器里的客户端。浏览器拿到的是一个作用域受限的网关连接：
 * 方法与主题按白名单过滤，操作者是用户本人（`user_local`），不是 `external:web`。
 *
 * - 登录：桌面界面或 CLI 调 `services.web.createAccessLink` 得到一个带一次性代码的链接（代码在 URL fragment 里，
 *   不进服务器日志与 Referer）；页面用代码换一个会话 cookie（HttpOnly、SameSite=Strict），代码用后即废、过期即废。
 * - 能力集合是一份方法白名单（方法名或 `<命名空间>.*`），默认 `WEB_DEFAULT_METHODS`；服务配置只能在它之内收紧，
 *   或设为只读（只剩 `WEB_READ_METHODS`）。设置、凭据、对外服务与节点的管理不在其中，配置也加不进来。
 */

/** Web 服务的默认端口（回环）。与 MCP 服务（47620）、模型接口服务（47621）相邻；被占用时服务进入 `error`，不换端口。 */
export const WEB_DEFAULT_PORT = 47622;
/** 访问链接里一次性代码的有效期。 */
export const WEB_ACCESS_CODE_TTL_MS = 2 * 60_000;
/** 浏览器会话的有效期（从登录起算）。服务停止时会话全部作废。 */
export const WEB_SESSION_TTL_MS = 12 * 60 * 60_000;
/**
 * 审片会话的有效期。审片链接本身不过期（密钥由视频算出），会话过期或服务重启后，页面用地址栏里的同一个密钥再换一次，
 * 所以会话长短只影响开着的标签什么时候要刷新。
 */
export const WEB_REVIEW_SESSION_TTL_MS = 7 * 24 * 60 * 60_000;

/**
 * 默认的能力集合：桌面界面的协议，减去设置的修改、模型服务的配置与凭据、对外服务的管理（`services.*`，含
 * `services.mcp.*`、`services.modelApi.*` 与访问链接的发放）、节点的配对与共享。
 * 内容类命名空间整体开放（以后在这些命名空间里加方法时，要按 §12.8 确认它不越出项目目录）；管理类命名空间逐个列出。
 * 带路径参数的方法在 Web 服务的处理函数里另有约束：`projects.open`、`edits.apply` 的素材路径、`exports.create` 的目标目录、
 * `space.import` 的文件（只能是项目目录里的文件）、`videos.importPackage` 的便携包（只能是项目或会话工作目录里的文件）。
 *
 * 固定流程（`pipelines.*`）不在其中：文件转码的输入与 `outDir` 是任意的绝对路径，不受项目目录约束；要开放得先给它
 * 加上与 `exports.create` 同样的路径约束。名字没在这里的方法，浏览器一律调不了。
 *
 * 本地模型包的安装管理（`models.install`、`models.repair`、`models.cancelInstall`、`models.remove`、`models.test`，以及添加 audio.cpp
 * 模型的 `models.addable`、`models.add`、`models.unlist`）也不在其中：
 * 安装与修复让这台机器从网络下载几百 MB 并写入模型目录，删除会让本机的转写不可用，属于这台机器的管理，与模型服务的配置
 * 一样只在桌面界面与 CLI 里做。浏览器能在 `models.list` 与 `models` 主题里看到状态与进度；`jobs.cancel` 能停下一个安装任务
 * （等同暂停，暂存区保留）。模型目录（`models.getDir`、`models.inspectDir`、`models.setDir`）同理不开放：更改要搬动几 GB 的文件、
 * 选择本机的文件夹，结果里是本机路径；浏览器里的设置页不显示模型目录卡片。
 *
 * Bots（docs/design/bots）：分组、任务与 `bot.*` 整体开放，`channels.*` 逐个列出，只少 `channels.export`——它往本机任选的文件夹写整份
 * 对话与任务。带路径或改这台机器的两处在处理函数里另有约束：`workItems.update` 的文件资源只能在项目目录里，`bot.settings` 改不了
 * 后台运行、托盘图标与开机启动。
 *
 * 受管外部工具（`externalTools.*`，§12.9）不在其中，连 `list` 也不开放：安装、指定路径与同意决定这台机器下载并执行哪个
 * 第三方程序；状态里有本机路径。只开放 `externalTools.cookieBrowsers`：它只列出有 Cookie 库的浏览器（名称与修改时间，不读内容、
 * 不带路径），设置 › 视频下载在浏览器里只读地列出网站登录。从链接导入（`pipelines.start` 的 `link-import`）随 `pipelines.*` 一并不开放。
 */
export const WEB_DEFAULT_METHODS: readonly string[] = [
  'runtime.info',
  'agents.list',
  'agents.respondToApproval',
  'agents.answerQuestion',
  'agents.interrupt',
  'projects.list',
  // 只能打开已登记的项目（Web 服务在处理函数里再查一次）。
  'projects.open',
  'projects.create',
  'projects.update',
  // 从 BaoCut 移除项目：只删登记与它的会话（同 `conversations.delete`），不碰目录里的文件。
  'projects.remove',
  // 项目文件浏览与新建（架构设计 §11.2「项目文件浏览」）：只在项目目录（或无项目会话的工作目录）里，按真实路径判断、不越出根目录；
  // 文件内容走 `media.*` 的受控句柄；新建是独占创建、不覆盖（§12.8）。
  'projects.files.list',
  'projects.files.create',
  // 项目的 git 桥（版本记录设计 §6）：能看状态、能「提交到 git」——提交只运行 git 本身、参数固定，不跑钩子与本地过滤器，不碰网络。
  // 初始化（在本机文件夹里建仓库）与允许本地过滤器（等于允许执行仓库配置里的程序）不开放，处理函数里再拒一次。
  'projects.git.status',
  'projects.git.commit',
  'conversations.*',
  'attachments.prepare',
  'tasks.*',
  // 定时任务（产品设计 §6.1）：到点时发的就是一条 `conversations.send`，与浏览器里能做的相同；只读下只能列出。
  'schedules.*',
  'space.*',
  'media.*',
  // 预览要的本机字体（架构设计 §9.1）只解析：处理函数对浏览器不下载，句柄只发给挑中的那一个字体文件。
  // 下载、删除、样张、清点与选字列表（`fonts.*` 的其余方法）改的是这台机器的字体缓存或要联网，不开放。
  'fonts.resolve',
  // Open Artifacts 作品（docs/design/artifacts §5）：打开拿到 Shell 页面的一次性地址，页面与宿主之间的消息经 Runtime 转发。
  // 作品的读写由 Open Artifacts 的 daemon 管，不经 Runtime；只读配置下照样能打开。
  'artifacts.open',
  'artifacts.shellCommand',
  'videos.*',
  'documents.*',
  'edits.*',
  // 代码画面（架构设计 §8）：逐个列出。目录参数按真实路径只能在视频的来源目录（项目目录或不属于项目的会话的工作目录）里，
  // 预览帧写在来源目录的 .baocut-out/frames/ 下（§12.8）。
  'compositions.preview',
  'compositions.import',
  'compositions.bake',
  // 含 `jobs.reconcile`（架构设计 §7.5）：对账是用户的决定，浏览器里的用户同样可以做；只读下不开放。
  'jobs.*',
  'artifacts.*',
  'exports.*',
  'models.list',
  'models.capabilities',
  'models.transcribe',
  'models.synthesizeSpeech',
  'models.generateImage',
  'models.generateMusic',
  'models.generateText',
  // 用量（§6.10）只读、不含密钥与本机路径，也在只读集合里。账号的写方法（`models.addAccount` 等）与 `models.configure` 一样不开放。
  'models.usage',
  // 工具目录与候选输入（§7.9）只读、逐个列出（不是 `tools.*`）：执行方法不在白名单的工具在目录里标为不可用。
  'tools.list',
  'tools.candidates',
  'nodes.list',
  'nodes.discover',
  'settings.get',
  // 设置 › 视频下载的网站登录：只列出本机检测到的浏览器（不读 Cookie、不带路径）；其余 `externalTools.*` 不开放。
  'externalTools.cookieBrowsers',
  // 创作模板目录（模板包规范 §6）只读：句柄只发给清单登记的随附文件。
  'templates.*',
  // 随包贴纸（元素面板）：句柄只发给目录里的贴纸；拷进视频是一笔普通编辑，同 `edits.*`。
  'stickers.*',
  // Codex Pets（元素面板）：句柄只发给目录里的 pet，取的地址由 Runtime 按目录拼；拷进视频是一笔普通编辑。
  'pets.*',
  // Agent 的 skill（§3.8）：看与开关逐个列出。添加、导入、移除与写入类（`skills.add`、`skills.importGithub`、`skills.remove`、
  // `inspectPackage`、`installPackage`、`create`、`duplicate`、`write`、`restore`、`export`，§12.9）不开放：它们往 Runtime Home 写入或删除目录、从本机任意文件夹或网络取内容，与受管外部工具的安装一样只在桌面界面与 CLI 里做。
  'skills.list',
  'skills.get',
  'skills.readFile',
  'skills.openHandle',
  'skills.versions',
  'skills.setEnabled',
  // 项目的与全局的 BRAND.md（§3.8「项目品牌与全局品牌」）只读：写入与从 skill 生成改的是用户磁盘上的项目文件，只在桌面界面与 CLI 里做。
  'brands.list',
  'brands.get',
  'brands.readFile',
  'brands.openHandle',
  // Bots（docs/design/bots §13）：用户在浏览器里同样能派活、改 bot、看任务。逐个列出而不是 `channels.*`：
  // `channels.export` 往本机文件夹写整份对话，只在桌面与 CLI 里做。
  'channels.list',
  'channels.ensureMain',
  'channels.create',
  'channels.startDefinition',
  'channels.setDefinitionEnabled',
  'channels.resetToDefinition',
  'channels.readiness',
  'channels.update',
  'channels.archive',
  'channels.unarchive',
  'channels.delete',
  'channels.moveVideos',
  'channels.readMemory',
  'channels.writeMemory',
  'channels.markSeen',
  'channelGroups.*',
  'workItems.*',
  'bot.*',
  // 给外部 Agent 装说明书（Agent 面设计 §8.2）只看状态：装与移除往用户主目录或任意文件夹写软链接，只在桌面界面与 CLI 里做。
  'agentSkill.status',
  // 终端里的 `baocut` 入口（CLI 独立使用与发布 §3.2）同样只看状态。
  'cliEntry.status',
];

/**
 * 审片会话（审片链接换来的，只能看一两部指定的视频）能调的方法，逐个列出：先要过上面的白名单与只读，再在这里面；带视频参数的
 * （`videoId`、`video`，`videos.open` 与 `media.resolve` / `media.subtitles` 的文件位置）只能是会话里的视频。
 * 没有会话、Space、项目、全局任务与模型：审片页只有这部视频的编辑器（产品设计 §5.12），要生成、转写的事交给出链接的那个 Agent。
 * 导出只有它自己起的成片：`exports.create` 只接受 MP4 成片、不带位置，`exports.get` / `jobs.cancel` 只认这个会话起的任务，
 * `exports.list` 只列这些（架构设计 §4.8「审片链接」）。导出被拒时可以给这部视频的代码画面烘焙（`compositions.bake`）：
 * `jobs.list` 要带会话里的视频，只列这部视频的烘焙任务（谁起的都列，审片页据此显示「正在烘焙」）；`jobs.cancel` 同样只认自己起的。
 */
export const WEB_REVIEW_METHODS: readonly RpcMethod[] = [
  'runtime.info',
  'settings.get',
  'videos.target',
  'videos.open',
  'videos.close',
  'videos.history',
  'videos.versions.list',
  'videos.versions.get',
  'videos.versions.status',
  'videos.assetStatus',
  'documents.read',
  'edits.apply',
  'edits.undo',
  'edits.undoState',
  'media.resolve',
  'media.playback',
  'media.subtitles',
  'media.peaks',
  'media.thumbnail',
  'media.bundle',
  // 预览要的本机字体：只解析、不下载，审片页与导出画的是同一个字。
  'fonts.resolve',
  // 元素面板的随包贴纸与 Codex Pets：句柄只发给目录里的条目；拷进视频带 `videoId`，同样只能是会话里的视频。
  'stickers.openHandle',
  'stickers.applyToVideo',
  'pets.openHandle',
  'pets.applyToVideo',
  // 审片页的导出（只导成片，另查参数与归属）。`jobs` 主题是全局的、不开放，进度靠 `exports.list` 轮询。
  'exports.create',
  'exports.get',
  'exports.list',
  'jobs.cancel',
  // 导出被拒时烘焙代码画面；进度靠 `jobs.list`（只列这部视频的烘焙任务）轮询。
  'compositions.bake',
  'jobs.list',
];

/** 审片会话能订阅的主题：会话里的视频（`video:<id>`，另查）之外只有设置（偏好与界面语言）。 */
export const WEB_REVIEW_TOPICS: readonly string[] = ['settings'];

/** 一部视频的审片页路径（`services.web.reviewLink` 的路径部分，密钥在 fragment 里）。 */
export function webReviewPath(videoId: string): string {
  return `/review/${encodeURIComponent(videoId)}`;
}

/** 审片页路径 → videoId；不是审片页时为 null。 */
export function parseWebReviewPath(pathname: string): string | null {
  const match = /^\/review\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}

/**
 * 下载一条导出的第 `index` 个文件（从 0 起）：同源的 `GET /_exports/<jobId>/<index>`，要会话；审片会话只认它自己起的导出。
 * 任务完成、文件还在时 302 到带 `download=1` 的媒体句柄，否则 404（架构设计 §4.8「审片链接」）。
 */
export function webExportDownloadPath(jobId: string, index: number): string {
  return `/_exports/${encodeURIComponent(jobId)}/${index}`;
}

/** 下载路径 → `{ jobId, index }`；不是下载路径时为 null。 */
export function parseWebExportDownloadPath(pathname: string): { jobId: string; index: number } | null {
  const match = /^\/_exports\/([^/]+)\/(\d{1,4})$/.exec(pathname);
  if (!match) return null;
  try {
    return { jobId: decodeURIComponent(match[1]!), index: Number(match[2]) };
  } catch {
    return null;
  }
}

/**
 * 页面用的构建比对（CLI 独立使用与发布 §7.4）：`GET /_build`，要会话（完整或审片），走 HTTP 而不走网关：Web 客户端的协议版本
 * 与 Runtime 不同时握手被拒，正是要说明原因的时候。
 */
export const WEB_BUILD_PATH = '/_build';

/**
 * `GET /_build` 的回答里的一项：正在服务的 Web 客户端与内联进它的 `preview.wasm` 里与源码不一致的那些。只有从源码运行的
 * Runtime 比，打包的总是空列表。不带目录与变了的文件：审片链接可能交给别人。
 */
export type WebBuildNote = Pick<ComponentBuild, 'component' | 'reason' | 'rebuild'> & { state: 'stale' | 'unverified' };

export interface WebBuildReport {
  builds: WebBuildNote[];
}

/** 只读配置下还剩的方法（逐个列出：以后新增的方法在只读下默认不开放）。 */
export const WEB_READ_METHODS: readonly RpcMethod[] = [
  'runtime.info',
  'models.usage',
  'agents.list',
  'projects.list',
  'projects.files.list',
  'projects.git.status',
  'conversations.list',
  'conversations.get',
  'conversations.page',
  'conversations.getItem',
  'conversations.search',
  'schedules.list',
  'tasks.getContract',
  'tasks.listContracts',
  'tasks.listChecks',
  'space.list',
  'space.get',
  'space.search',
  'space.searchV2',
  'space.indexStatus',
  'space.resolveSearchHit',
  'space.citations',
  'space.relatedVideos',
  'space.openForEdit',
  'space.thumbnail',
  'space.hitMoments',
  'media.resolve',
  'media.playback',
  'media.subtitles',
  'media.peaks',
  'media.thumbnail',
  'media.bundle',
  'fonts.resolve',
  'artifacts.open',
  'artifacts.shellCommand',
  'videos.open',
  'videos.close',
  'videos.history',
  'videos.versions.list',
  'videos.versions.get',
  'videos.versions.status',
  'videos.assetStatus',
  'documents.read',
  'edits.undoState',
  'exports.get',
  'exports.list',
  'exports.renderText',
  'models.list',
  'models.capabilities',
  'jobs.list',
  'jobs.inspect',
  'jobs.resources',
  'artifacts.openHandle',
  'tools.list',
  'tools.candidates',
  'nodes.list',
  'nodes.discover',
  'settings.get',
  'externalTools.cookieBrowsers',
  'templates.list',
  'templates.get',
  'templates.openHandle',
  'stickers.openHandle',
  'pets.openHandle',
  'skills.list',
  'skills.get',
  'skills.readFile',
  'skills.openHandle',
  'skills.versions',
  'brands.list',
  'brands.get',
  'brands.readFile',
  'brands.openHandle',
  'agentSkill.status',
  'cliEntry.status',
  // Bots：只有纯读的。`bot.settings` 能带 `patch`、`channels.markSeen` 要写已读，都不算；设置的值在 `channels` 主题里。
  'channels.list',
  'channels.readiness',
  'channels.readMemory',
  'workItems.list',
  'workItems.get',
  'bot.readUserMemory',
  'bot.status',
  'bot.awaySummary',
  'bot.inbox',
  'bot.trace',
];

/** 订阅这些主题要求白名单里有对应的读取方法；其余主题（目录、会话、任务、Space、视频）随会话开放。 */
export const WEB_TOPIC_METHODS: Readonly<Record<string, RpcMethod>> = {
  settings: 'settings.get',
  services: 'services.list',
  models: 'models.capabilities',
  jobs: 'jobs.list',
  // 用户库（§5.9）还没有对浏览器开放：`library.*` 不在默认集合里，主题也就订阅不了。
  library: 'library.list',
  // 数据外发的授权与预算（§12.5）不对浏览器开放：`grants.*` 不在默认集合里，主题也就订阅不了；授权只在桌面与 CLI 里发放、撤销。
  grants: 'grants.list',
  // Agent 的探测结果与偏好（§3.11）：与 `agents.list` 同一份视图。
  agents: 'agents.list',
  // 旧版项目的导入询问与导入进展（§2.7）只给桌面界面：`legacyImport.*` 不在默认集合里，主题也就订阅不了。
  'legacy-import': 'legacyImport.get',
  // 屏幕录制（屏幕录制设计 §7）只录 Runtime 所在的这台电脑：`recordings.*` 不在默认集合里，主题也就订阅不了。
  recordings: 'recordings.list',
  // 内置浏览器（内置浏览器设计 §3、§9）托管在本机的桌面应用里：`browser.*` 与 `browserHost.*` 不在默认集合里，两个主题也就订阅不了。
  browser: 'browser.tabs',
  'browser-host': 'browserHost.attach',
  // Bots（docs/design/bots §13）：全部 bot 与它们的设置；一个 bot 的任务是 `work-items:<channelId>`，见 `webTopicAllowed`。
  channels: 'channels.list',
};

/** 带 id 的主题按前缀查：`work-items:<channelId>` 要求能读任务。 */
const WEB_TOPIC_PREFIX_METHODS: Readonly<Record<string, RpcMethod>> = { 'work-items': 'workItems.list' };

/** 白名单里的一项：方法名，或 `<命名空间>.*`（含更深的子命名空间）。 */
export const WEB_METHOD_PATTERN = /^[A-Za-z]+(\.[A-Za-z]+)*(\.\*)?$/;

export function methodMatches(pattern: string, method: string): boolean {
  return pattern.endsWith('.*') ? method.startsWith(pattern.slice(0, -1)) : pattern === method;
}

/** Web 服务的访问配置。 */
export interface WebServiceAccess {
  /** 只读：只剩 `WEB_READ_METHODS`（与白名单的交集）。 */
  readOnly: boolean;
  /** 配置的白名单；null 表示默认集合 `WEB_DEFAULT_METHODS`。 */
  methods: string[] | null;
}

/**
 * 一个方法对浏览器会话是否可用：`subscribe` / `unsubscribe` 总是可用（主题另查，见 `webTopicAllowed`）。
 * 配置的白名单只能收紧：方法要同时在默认集合与配置里。
 */
export function webMethodAccess(method: string, access: WebServiceAccess): 'allowed' | 'not-allowed' | 'read-only' {
  if (method === 'subscribe' || method === 'unsubscribe') return 'allowed';
  const inDefault = WEB_DEFAULT_METHODS.some((p) => methodMatches(p, method));
  const inConfig = access.methods === null || access.methods.some((p) => methodMatches(p, method));
  if (!inDefault || !inConfig) return 'not-allowed';
  if (access.readOnly && !(WEB_READ_METHODS as readonly string[]).includes(method)) return 'read-only';
  return 'allowed';
}

export function webTopicAllowed(topic: string, access: WebServiceAccess): boolean {
  const method = WEB_TOPIC_METHODS[topic] ?? WEB_TOPIC_PREFIX_METHODS[topic.split(':', 1)[0]!];
  return method === undefined || webMethodAccess(method, access) === 'allowed';
}

/** 一个浏览器会话的元数据。会话令牌只在 cookie 里，Runtime 只存哈希。 */
export interface WebSession {
  sessionId: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
  /** 这个会话此刻的网关连接数。 */
  connections: number;
  /** 登录时浏览器的 User-Agent（截短），用来认出是哪个浏览器。 */
  userAgent: string | null;
  /** 审片会话（审片链接换来的）能看的视频；完整会话没有这一项。 */
  videos?: string[];
}

/** `services.web.createAccessLink` 的结果。`url` 里的代码只能用一次，`expiresAt` 之后作废。 */
export interface WebAccessLink {
  url: string;
  expiresAt: string;
}

/** `services.web.reviewLink` 的结果。`url` 不过期，同一部视频、同一个端口始终相同。 */
export interface WebReviewLink {
  url: string;
  video: string;
  /** 这次调用把 Web 服务设成了随 Runtime 启动（之前没设）。 */
  autostartEnabled: boolean;
}

/**
 * 界面内链接的查询串里一个文件目标的写法：`video=` / `file=` 后面是 JSON 的 FileTarget（URL 编码）。界面的路由
 * （`packages/ui` 的 shell-store）与 Web 服务的访问链接都用它，不各拼一份。
 */
export function fileTargetQuery(kind: 'video' | 'file', target: FileTarget): string {
  return new URLSearchParams({ [kind]: JSON.stringify(target) }).toString();
}

/**
 * 直达一个视频的编辑器的界面内链接：Home 的功能区开着这个视频（`/home?video=<JSON 的 FileTarget>`），与界面里
 * `hrefFor({ tab: 'home', conversationId: null, projectId: null, pane: { kind: 'video', target } })` 相同。
 * `services.web.createAccessLink { video }` 把它放在链接的路径与查询里（代码仍只在 fragment 里）。
 */
export function webVideoHref(target: FileTarget): string {
  return `/home?${fileTargetQuery('video', target)}`;
}
