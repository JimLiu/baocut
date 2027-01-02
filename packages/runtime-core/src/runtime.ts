import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  ClaudeDriver,
  CodexDriver,
  OpenCodeDriver,
  PiDriver,
  acpDrivers,
  createCustomAcpDriver,
  onLoginShellProbeFailure,
  resolveToolSearchPath,
} from '@baocut/agent-drivers';
import { DriverRegistry, Harness, engineProtections, projectMissingError, type AgentDriver, type Logger, type SessionServicesState } from '@baocut/harness';
import {
  BUILTIN_DRIVER_IDS,
  MCP_INTERFACE_VERSION,
  PROTOCOL_VERSION,
  RUNTIME_VERSION,
  RpcError,
  customAgentProviderView,
  newId,
  nowIso,
  onLocaleChange,
  resolveCookieBrowsers,
  type CustomAgentProvider,
  type Id,
  type RuntimeDiscovery,
  type RuntimeInfo,
  type RuntimeLauncher,
  type DirectoryEvent,
  type TasksEvent,
} from '@baocut/protocol';
import type { CapacitySource, JobManager } from '@baocut/jobs';
import {
  AgentPrefsStore,
  AgentProbeStore,
  AgentProviderStore,
  SkillPrefsStore,
  ConversationStore,
  ProjectStore,
  ScheduleStore,
  ChannelStore,
  WorkItemStore,
  ChannelFiles,
  SpaceArtifactStore,
  SpaceMarkStore,
  acquireInstanceLock,
  readDiscovery,
  releaseInstanceLock,
  removeDiscovery,
  resolveRuntimeHome,
  writeDiscovery,
  type CredentialStore,
  type RuntimeHome,
} from '@baocut/runtime-storage';
import { AgentSetup, type AgentSetupOptions } from './agent-setup.ts';
import { remoteCalls, type ActiveWork } from './active-work.ts';
import { AgentGrants } from './agent-tools/grants.ts';
import { CliEntryInstaller } from './agent-tools/cli-entry.ts';
import { loadAgentGuidance } from './agent-tools/guidance.ts';
import { TaskTools } from './agent-tools/task-tools.ts';
import { ConversationTools } from './agent-tools/conversation-tools.ts';
import { openCredentialStore, openLinkedCredentialStore, type CredentialStoreOptions } from './credentials.ts';
import { retitleFromLinkImports } from './conversation-titles.ts';
import { JobInbox } from './job-inbox.ts';
import { BotDefinitions, builtinBotDefinitions } from './bot/bot-definitions.ts';
import { BotService } from './bot/bot-service.ts';
import { BotTools } from './bot/bot-tools.ts';
import { attachThreadRecordings, taskRecordings } from './bot/task-recordings.ts';
import { attachThreadJobOutputs } from './bot/thread-outputs.ts';
import { runtimeWorkspace } from './bot/workspace.ts';
import { ScheduleService } from './schedules/schedule-service.ts';
import { McpEndpoint } from './agent-tools/mcp-endpoint.ts';
import { AgentScope } from './agent-tools/agent-scope.ts';
import { LocalScope } from './agent-tools/local-scope.ts';
import { ScopeRouter } from './agent-tools/tool-scope.ts';
import { ModelTools } from './agent-tools/model-tools.ts';
import { GrantTools } from './agent-tools/grant-tools.ts';
import { ToolCatalog, type ToolSet } from './agent-tools/tool-catalog.ts';
import type { ToolScope } from './agent-tools/tool-scope.ts';
import { VideoTools } from './agent-tools/video-tools.ts';
import { Gateway, originAllowed, type TrustedPrincipal } from './gateway.ts';
import { createHandlers } from './handlers.ts';
import { createFileLogger } from './logger.ts';
import { StorageGc } from './storage-gc.ts';
import { AttachmentStore } from './attachments.ts';
import { MediaRegistry } from './media.ts';
import { OPEN_ARTIFACTS_PLUGIN_ENV, OPEN_ARTIFACTS_PLUGINS } from './artifacts/artifact-texts.ts';
import { ArtifactsService } from './artifacts/open-artifact.ts';
import { ArtifactTools } from './agent-tools/artifact-tools.ts';
import { BrowserTools } from './agent-tools/browser-tools.ts';
import { BrowserService } from './browser/browser-service.ts';
import { WindowlessBrowserHost, type WindowlessBrowserHostOptions } from './browser/windowless-host.ts';
import { MediaAnalysis } from './media-analysis.ts';
import { createFaceDetector } from './face-detection.ts';
import { LibraryService } from './library/library-service.ts';
import { VoiceCloneService } from './library/voice-clone-service.ts';
import { imageEditor } from './models/image-edit.ts';
import { imageUpscaler } from './models/image-upscale.ts';
import { openModelJobs, type ModelJobs, type ModelJobsOptions } from './models/model-jobs.ts';
import { createTranslationMemory } from './models/translation-memory.ts';
import { ModelInstallTools } from './agent-tools/model-install-tools.ts';
import { ExportService } from './exports/export-service.ts';
import { FontService } from './fonts/font-service.ts';
import type { FontCatalogue } from './fonts/font-catalogue.ts';
import type { FontDownloadOptions } from './fonts/font-download.ts';
import { sweepLeftovers } from './exports/leftover-files.ts';
import { resolveExportWorkerCommand } from './exports/video-export.ts';
import { ExportTools } from './agent-tools/export-tools.ts';
import { SpaceTools } from './agent-tools/space-tools.ts';
import { SemanticTools } from './agent-tools/semantic-tools.ts';
import { EditAidTools } from './agent-tools/edit-aid-tools.ts';
import { openSemanticServices, type SemanticServices } from './space/semantic/services.ts';
import { probePower, type PowerState } from './space/semantic/power.ts';
import { listenBundle, type EmbeddingProvider } from '@baocut/models';
import { VideoDeleteTools } from './agent-tools/video-delete-tools.ts';
import { VideoTrash } from './videos/video-trash.ts';
import { locateFileTarget, videoTargetOf } from './handlers.ts';
import { resolveModelWorkerCommand, type ModelWorkerCommand } from './models/model-worker.ts';
import { resolveEngineHostCommand } from './videos/engine-host.ts';
import { VideoService } from './videos/video-service.ts';
import { ProjectGitService, type ProjectGitServiceOptions } from './git/project-git-service.ts';
import { PackageImporter } from './videos/package-import.ts';
import { spaceDerivedFinder } from './videos/video-derive.ts';
import { openNodeInitiator, type NodeInitiatorRuntimeOptions } from './nodes/node-initiator.ts';
import { openNodeShare, type NodeShareOptions } from './nodes/node-share.ts';
import { NodeProviderSource, type NodeInitiator, type NodeService } from '@baocut/nodes';
import type { AgentSourceOptions, OnlineSourceOptions } from '@baocut/providers';
import { SpaceCatalog } from './space-catalog.ts';
import { ContentIndex } from './space/content-index.ts';
import { SpaceThumbnails } from './space/space-thumbnails.ts';
import { openSettings, type RuntimeSettings } from './settings-topic.ts';
import { openServices, type RuntimeServices, type ServicesOptions } from './services/open-services.ts';
import { detectCookieBrowsers, FileLinkSources, isTerminal, resolveSpeechWorkerCommand, type HostLookup } from '@baocut/jobs';
import { LegacyUpgrade } from './legacy-upgrade.ts';
import { RuntimeActivity, type IdleExitOptions } from './runtime-activity.ts';
import { runtimeBuilds } from './self-check.ts';
import { ExternalToolService, toolsDownloadEndpoint, type ExternalToolServiceOptions } from './external-tools/external-tool-service.ts';
import { linkImportDefinition, pruneLinkSources } from './external-tools/link-import-wiring.ts';
import { upscaleImageDefinition } from './external-tools/upscale-image-wiring.ts';
import { footageDefinitions } from './external-tools/footage-wiring.ts';
import { resolveDownloadsDirectory, resolveSaveDirectory } from './external-tools/downloads-directory.ts';
import { entryPlace, pipelineTargets, videoPlace } from './videos/pipeline-targets.ts';
import { RecordingListener } from './recordings/listening.ts';
import { DESKTOP_BUNDLE_ID, ffprobeDuration, RecordingService, resolveRecordingWorkerCommand, type RecordingServiceOptions } from './recordings/recording-service.ts';
import { FlowTools } from './agent-tools/flow-tools.ts';
import { LinkImportTools } from './agent-tools/link-import-tools.ts';
import { RecordingTools } from './agent-tools/recording-tools.ts';
import { servicesPaidProbe } from './agent-tools/paid-calls.ts';
import { OpenMediaTools } from './agent-tools/open-media-tools.ts';
import { AudioTools } from './agent-tools/audio-tools.ts';
import { localUpscalePrepare } from './models/local-upscale.ts';
import { ImageTools } from './agent-tools/image-tools.ts';
import { FootageTools } from './agent-tools/footage-tools.ts';
import { DownloadTools } from './agent-tools/download-tools.ts';
import { SpeechSentenceTools } from './agent-tools/speech-sentence-tools.ts';
import { TranslationTools } from './agent-tools/translation-tools.ts';
import { MemoryCitationRegistry } from './ai-tools/citation-registry.ts';
import { TemplateCatalog, resolveBuiltinTemplatesDir } from './templates/template-catalog.ts';
import { StickerPacks, resolveStickerPacksDir } from './templates/sticker-packs.ts';
import { CodexPets } from './templates/codex-pets.ts';
import { OnlineAssets, resolveOnlineAssetsUrl } from './online-assets.ts';
import { templateLogoPreparer } from './templates/template-logos.ts';
import { SkillCatalog, resolveBuiltinSkillsDir } from './skills/skill-catalog.ts';
import { SkillInstaller } from './skills/skill-installer.ts';
import { skillIndexBlock } from './skills/skill-brief.ts';
import { customInstructionsBlock } from './agent-tools/custom-instructions.ts';
import { aiToolDefinition } from './ai-tools/ai-tool-wiring.ts';
import { resolveBuiltinAgentSkillsDir } from './skills/agent-skill-renderer.ts';
import { SkillTools } from './agent-tools/skill-tools.ts';
import { JobTools } from './agent-tools/job-tools.ts';
import { ProjectTools } from './agent-tools/project-tools.ts';
import { HostTools } from './agent-tools/host-tools.ts';
import { LibraryTools } from './agent-tools/library-tools.ts';
import { CompositionTools } from './agent-tools/composition-tools.ts';
import { ElementTools } from './agent-tools/element-tools.ts';
import { ElementStore } from './elements/element-store.ts';
import { AssembleTools } from './agent-tools/assemble-tools.ts';
import { CompositionService, SharedCompositionHost } from './compositions/composition-service.ts';
import { findOnPath } from './external-tools/tool-probe.ts';
import { YT_DLP } from './external-tools/tool-manifests.ts';
import { resolveElectronBinary } from '@baocut/code-runtime';
import type { GithubFetchOptions } from './skills/skill-github.ts';
import { RcAiTools, RcRuntime } from '@baocut/protocol/messages/runtime-core';

export interface StartRuntimeOptions {
  home?: RuntimeHome;
  host?: string;
  port?: number;
  allowedOrigins?: readonly string[];
  /**
   * 桌面应用没开时给地址读用的无窗口浏览器宿主（内置浏览器设计 §3）。不给时按需拉起 `<Electron> --browser-host`；null 不用它
   * （给地址读在没有桌面宿主时回 `BROWSER_NO_HOST`）；测试里可换掉拉起的方法与时限。
   */
  windowlessBrowser?: Partial<Omit<WindowlessBrowserHostOptions, 'browser' | 'log'>> | null;
  /** 同时把日志打到 stderr。 */
  echoLogs?: boolean;
  /** 测试用：替换内置的 Driver。 */
  drivers?: (log: Logger) => AgentDriver[];
  /** 测试用：替换用户添加的 ACP 智能体（`agents.addProvider`）的 Driver 工厂。默认 `createCustomAcpDriver`。 */
  customDriver?: (provider: CustomAgentProvider, log: Logger) => AgentDriver;
  /** 监视来源目录的变化（默认开）。测试里关掉，改用 `space.rescan()`。 */
  watchSpace?: boolean;
  /** 视频引擎可执行文件。默认取 `BAOCUT_ENGINE_HOST` 或仓库里构建出的 `engine-host`。 */
  engineHost?: string | null;
  /** 连接断开后多久关闭它打开的视频（默认 15 秒）。 */
  videoGraceMs?: number;
  /** 最后一笔编辑之后多久写工作区快照（§5.12，测试用）。 */
  videoSnapshotDelayMs?: number;
  /**
   * Recording Worker（屏幕录制设计 §7）的命令。默认取 `BAOCUT_RECORDING_WORKER` 或仓库里构建出的 `recording-worker`；null 表示这台电脑不能录。
   */
  recordingWorker?: { command: string; args?: string[]; env?: NodeJS.ProcessEnv } | null;
  /** 测试用：替换「这台电脑上开着桌面端」的判断（屏幕录制设计 §14：没有窗口的 Runtime 先不录）与倒计时的一秒。 */
  recordings?: {
    hasWindow?: () => boolean;
    secondMs?: number;
    freeBytes?: (dir: string) => Promise<number>;
    faults?: RecordingServiceOptions['faults'];
    selfExclusion?: RecordingServiceOptions['selfExclusion'];
  };
  /** Model Worker 的命令。默认取 `BAOCUT_MODEL_WORKER` 或仓库里构建出的 `model-worker`；null 表示本地推理不可用。 */
  modelWorker?: ModelWorkerCommand | null;
  /**
   * 启动后在后台起一次 Model Worker 只做握手，记下 MLX / Core ML 能不能用（拿不到这台 Mac 的 GPU 时标成用不了，架构设计 §6.5）。
   * 默认在没有注入 `modelWorker` 时做（正式运行），注入时不做（测试的假 Worker）。
   */
  probeModelWorker?: boolean;
  /** 模型空闲多久后卸载（默认 10 分钟）。 */
  jobIdleMs?: number;
  /** 资源调度用的机器容量（测试注入假的容量）；不给时按本机探测，偏好设置 `resources.capacity` 可以覆盖。 */
  capacity?: CapacitySource;
  /** 局域网能力共享的节点端（架构设计 §6.7）。测试用回环地址、假的 mDNS 与短期限。 */
  nodes?: NodeShareOptions;
  /** 局域网能力共享的发起端：发现与远端任务的期限。测试用假的发现与短期限。 */
  initiator?: NodeInitiatorRuntimeOptions;
  /** 在线 Provider 的调节项。测试把内置 Provider 的基址指向本机的假服务、缩短退避；不会读取任何环境里的密钥。 */
  online?: Omit<OnlineSourceOptions, 'store' | 'ffmpeg'>;
  /** 智能体 Provider（§6.9）的调节项。测试缩短探测缓存与一次生成的期限。 */
  agentProviders?: Omit<AgentSourceOptions, 'store' | 'drivers'>;
  /**
   * 凭据存储（§6.8）：由构建类型决定，不是用户设置。开发版本 `file`（默认），正式版本 `keychain`；测试可以直接给一个实例，
   * 或给钥匙串后端一个假的助手（`credentialHelper`）。
   */
  credentials?: CredentialStoreOptions['kind'];
  /** 钥匙串后端的助手命令。默认取 `BAOCUT_CREDENTIAL_HELPER`、打包的资源目录或仓库里构建出的 `credential-helper`。 */
  credentialHelper?: CredentialStoreOptions['helper'];
  /**
   * 链接账号（CLI 独立使用与发布 §7.1）读密钥的只读存放。默认按 `openLinkedCredentialStore` 从凭据存储与
   * `BAOCUT_CREDENTIAL_HELPER` 推出；测试直接给一个实例，null 表示没有（链接账号报不可用）。
   */
  linkedCredentials?: CredentialStore | null;
  /** 对外服务（§4.8）的调节项。测试缩短服务审批的时限。 */
  services?: ServicesOptions;
  /**
   * 本机语义检索（EmbeddingGemma 2 检索集成方案 v0.1）的编码 Provider。不给时用本机模型包（`models.embedding`）；null 时没有
   * 语义一路：`space.searchV2` 只有字面，不建语义索引（测试注入确定性的 Provider 或关掉）。`model` 是设置页显示的模型包；`debounceMs` 是内容索引变化后多久再规划（测试缩短）。
   */
  semantic?: {
    provider: EmbeddingProvider | null;
    model?: () => { bundleId: string; label: string } | null;
    debounceMs?: number;
    power?: () => Promise<PowerState>;
  };
  /** 模型安装（§6.3）的调节项。测试把下载来源指向本机的假服务，注入可用空间、内置清单与自检样本；不访问真实网络。 */
  modelInstall?: ModelJobsOptions['modelInstall'];
  /** 测试用：卡住或打断模型目录的移动、假装跨盘。 */
  modelsDirTesting?: ModelJobsOptions['modelsDirTesting'];
  /**
   * 受管外部工具（§12.9）与从链接导入（§7.9）的调节项。测试给一个只含假工具的搜索路径（不会碰到系统里真实的 yt-dlp）、
   * 不含真实环境变量的覆盖、带已知摘要的假清单与本机的下载来源，以及不访问真实 DNS 的主机名解析。
   */
  externalTools?: Pick<ExternalToolServiceOptions, 'env' | 'overrides' | 'manifests' | 'platform' | 'download' | 'autoUpdate'> & { lookup?: HostLookup };
  /** 项目的 git 桥（版本记录设计 §5）的调节项：测试缩短自动提交的安静时间与锁的重试，换掉主目录（初始化的拒绝名单）。 */
  projectGit?: Pick<ProjectGitServiceOptions, 'quietMs' | 'lockRetries' | 'lockDelayMs' | 'home'>;
  /** 任务的故障注入（测试用，架构设计 §7.3）：在应用闭环的几个时刻模拟崩溃。 */
  jobFaults?: ModelJobsOptions['faults'];
  /** Agent 的安装动作（§12.9）。测试换掉打开系统终端的方式与运行命令的环境。 */
  agentSetup?: Pick<AgentSetupOptions, 'env' | 'openTerminal' | 'flushMs'>;
  /**
   * 内置创作模板的目录（模板包规范 §6）。默认取 `BAOCUT_TEMPLATES_DIR`、打包的资源目录或仓库根的 `templates/`；null 表示没有内置模板。
   * 用户模板总在 `<home>/templates`。
   */
  templatesDir?: string | null;
  /** 随包贴纸的目录（元素面板）。默认取 `BAOCUT_STICKERS_DIR`、打包的资源目录或仓库根的 `stickers/`；null 表示没带贴纸。 */
  stickersDir?: string | null;
  /**
   * 内置 Agent skill 的目录（架构设计 §3.8）。默认取 `BAOCUT_SKILLS_DIR`、打包的资源目录或仓库根的 `skills/baocut/built-in-skills/`；
   * null 表示没有。
   * 用户添加与导入的 skill 总在 `<home>/skills`。
   */
  skillsDir?: string | null;
  /**
   * 说明书的根目录（里面是 `baocut/`，Agent 面设计 §8.6）：会话内智能体的指导与说明书页由它按工具桥面渲染，`baocut skill install`
   * 按 CLI 面渲染。默认取 `BAOCUT_AGENT_SKILLS_DIR`、打包的资源目录或仓库根的 `skills/`；找不到或渲染不了时 Runtime 启动失败。
   */
  agentSkillsDir?: string | null;
  /**
   * Open Artifacts 作品（docs/design/artifacts §2）。`connectAtStart`：BaoCut 的 daemon 已经在跑时，启动后就在后台连上（Runtime 入口开）；
   * 不开时第一次用到才连。`runtimeDir`、`home`、`sharedHomes`、`create` 给测试替换运行时、home、找旧作品的地方与连接。null 表示不接入。
   */
  artifacts?: {
    connectAtStart?: boolean;
    runtimeDir?: string | null;
    home?: string;
    sharedHomes?: readonly string[];
    create?: ConstructorParameters<typeof ArtifactsService>[0]['create'];
  } | null;
  /** 从 GitHub 导入 skill（§12.9）。测试注入假的 fetch，不访问真实网络。 */
  skillsGithub?: GithubFetchOptions;
  /** 按需下载的字体（§9.1）。测试注入只含几个族的字体目录，并把下载指向本机的假服务；不访问真实网络。 */
  fonts?: { catalogue?: FontCatalogue; download?: FontDownloadOptions };
  /** 谁拉起了这个 Runtime（§2.2）：写进 `RuntimeInfo` 与发现文件，`baocut runtime stop` 据此只停 CLI 拉起的。 */
  launchedBy?: RuntimeLauncher | null;
  /**
   * 空闲退出（§2.2，CLI 拉起的 Runtime）：没有连接、没有任务、没有开着的对外服务满设置 `runtime.idleExitMinutes` 时调用
   * `onIdle`（入口在那里停下 Runtime）。不给时不检查。
   */
  idleExit?: Omit<IdleExitOptions, 'minutes'> | null;
  /** `runtime.stop` 的去处（§2.2）：入口在那里停下 Runtime。不给时 `runtime.stop` 以 `unsupported` 拒绝。 */
  requestStop?: (() => void) | null;
  /** 够不够得着系统的会话服务（§2.2）：够不着时智能体报「需要重启」，不误报未登录。别的系统不给。 */
  sessionServices?: SessionServicesState | null;
  /**
   * 这个 Runtime 来自哪一份安装、哪次构建（CLI 独立使用与发布 §4.1）：写进 `RuntimeInfo` 与发现文件，桌面端与 CLI 据此决定复用还是
   * 替换（§4.2）。入口按自己的位置算好传进来（`installEntryOf`、`installBuild`）；不给时都是 null。
   */
  install?: { entry: string | null; build: string | null };
  /**
   * 从源码运行时 Runtime 所在的仓库根：`runtime.status` 按它比对构建产物与源码（CLI 独立使用与发布 §7.4）。打包的 Runtime 不给。
   */
  sourceRoot?: string | null;
}

export interface RunningRuntime {
  info: RuntimeInfo;
  discovery: RuntimeDiscovery;
  harness: Harness;
  space: SpaceCatalog;
  videos: VideoService;
  models: ModelJobs;
  exports: ExportService;
  /** 用户库（架构设计 §5.9）。 */
  library: LibraryService;
  nodes: NodeService;
  /** 发起端：已配对的节点与远端节点 Provider。 */
  initiator: NodeInitiator;
  /** 偏好设置（架构设计 §5.10）。 */
  settings: RuntimeSettings;
  /** 对外服务（架构设计 §4.8）。 */
  services: RuntimeServices;
  /** 受管外部工具（架构设计 §12.9）。 */
  externalTools: ExternalToolService;
  /** 按需下载的字体（架构设计 §9.1）。 */
  fonts: FontService;
  /** 屏幕录制的会话（docs/design/screen-recording §7）。 */
  recordings: RecordingService;
  log: Logger;
  /**
   * 手上的活（§2.2，桌面端退出前问）：排队或运行中的 Job（含历史版本迁移），还没结束的 Agent 任务，以及已经交给在线或智能体
   * Provider、停下 Runtime 也可能还在那边执行或计费的调用。停下 Runtime 会中断前两种。
   */
  activeWork(): ActiveWork;
  /**
   * 桌面端退出时选了在后台继续（§2.2）：开启空闲退出，手上的活做完、没有桌面端与 CLI 连着满 `runtime.idleExitMinutes` 时调用
   * `onIdle`（入口在那里停下 Runtime）。开着的对外服务与智能体连接不留住它：用户要的是把活做完，不是让服务一直开着。
   */
  detach(onIdle: () => void): void;
  close(): Promise<void>;
}

/** 同一个 Runtime Home 已经有活着的实例。调用方应该连接它，而不是再起一个。 */
export class RuntimeAlreadyRunningError extends Error {
  readonly discovery: RuntimeDiscovery | null;
  readonly pid: number;

  constructor(pid: number, discovery: RuntimeDiscovery | null) {
    super(RcRuntime.alreadyRunning({ pid }).text);
    this.name = 'RuntimeAlreadyRunningError';
    this.pid = pid;
    this.discovery = discovery;
  }
}

/**
 * 停止的顺序。它不是启动顺序的简单反转：对外服务、节点服务与任务最先停（外部请求断开、远端任务不再进队列，在途任务交还视频的租约），网关最后停。
 * 启动时每起好一个服务就把它的停止步骤登记到对应的位置；正常停止（`close()`）与启动中途失败共用这一份顺序，
 * 只跑已经登记的步骤。实例锁与日志在所有步骤之后。
 */
/** 回收站保留期的清理间隔。 */
const TRASH_SWEEP_INTERVAL_MS = 6 * 60 * 60 * 1000;

const STOP_ORDER = [
  'locale',
  'activity',
  'legacy-upgrade',
  'bot',
  'schedules',
  'storage-gc',
  'tools-auto-update',
  'services',
  'nodes',
  'job-inbox',
  // 内置浏览器：没回答的宿主请求随之失败，空闲计时停下。在会话的工具停下之前。
  'browser',
  'recordings',
  'jobs',
  'grants',
  'usage',
  'initiator',
  'discovery',
  'semantic-index',
  'space',
  'artifacts',
  'compositions',
  'analysis',
  'git',
  'videos',
  'setup',
  'harness',
  'attachments',
  'gateway',
  'login-shell-log',
] as const;
type StopStep = (typeof STOP_ORDER)[number];

class StopSequence {
  readonly #log: Logger;
  readonly #steps = new Map<StopStep, { stop: () => unknown; failure: string | null }>();

  constructor(log: Logger) {
    this.#log = log;
  }

  /** 登记一步；`failure` 是这一步出错时记的日志，null 表示静默。 */
  add(step: StopStep, stop: () => unknown, failure: string | null): void {
    this.#steps.set(step, { stop, failure });
  }

  /** 按停止顺序跑已登记的步骤，每步只跑一次。一步出错不影响后面的步骤，也不抛出。 */
  async run(): Promise<void> {
    for (const step of STOP_ORDER) {
      const entry = this.#steps.get(step);
      if (!entry) continue;
      this.#steps.delete(step);
      try {
        await entry.stop();
      } catch (error) {
        if (entry.failure) this.#log.error(entry.failure, { error: String(error) });
      }
    }
  }
}

/**
 * 组装并启动 Runtime（架构设计 §2）：实例锁 → 存储 → Harness → Space 目录 → 网关 → 发现文件。
 * 停止顺序见 `STOP_ORDER`；启动中途失败时，已经起来的服务按同样的顺序停掉，再释放实例锁、关日志，抛出原来的错误。
 */
/** Bot 替用户打开视频、整体撤销时的身份：算用户本人的操作（版本记录里是 `user_local`）。 */
const BOT_VIDEO_PRINCIPAL: TrustedPrincipal = { kind: 'desktop', connectionId: 'bot', name: 'bot' };

export async function startRuntime(options: StartRuntimeOptions = {}): Promise<RunningRuntime> {
  const home = options.home ?? resolveRuntimeHome();
  for (const dir of [
    home.root,
    home.conversationsDir,
    home.scratchDir,
    home.logsDir,
    home.stagingDir,
    home.artifactsDir,
    home.modelsDir,
    home.libraryDir,
    home.attachmentsDir,
  ]) {
    await fs.mkdir(dir, { recursive: true });
  }

  const instanceId = newId('rt');
  const lock = await acquireInstanceLock(home, instanceId);
  if (!lock.ok) throw new RuntimeAlreadyRunningError(lock.holder.pid, await readDiscovery(home).catch(() => null));

  const log = createFileLogger({ file: path.join(home.logsDir, 'runtime.log'), echo: options.echoLogs });
  const stops = new StopSequence(log);
  // Harness 比任务账本晚打开：重启后补做的应用要等它就绪才知道任务的保护范围；启动失败时不让它们一直等。
  let harnessOpened!: (harness: Harness) => void;
  let harnessFailed!: (error: unknown) => void;
  const harnessReady = new Promise<Harness>((resolve, reject) => {
    harnessOpened = resolve;
    harnessFailed = reject;
  });
  harnessReady.catch(() => {});
  try {
    const legacyUpgrade = new LegacyUpgrade({ home, log });
    stops.add('legacy-upgrade', () => legacyUpgrade.stop(), 'Stopping legacy upgrade failed');
    await legacyUpgrade.prepare().catch(() => log.warn('Legacy upgrade preparation deferred'));
    const drivers = new DriverRegistry({ sessionServices: options.sessionServices ?? null });
    // 内置 Driver 按 `BUILTIN_DRIVER_IDS` 的顺序注册（注册顺序就是 `agents.list` 的顺序）。
    const builtin = () =>
      [new ClaudeDriver(log), new CodexDriver(log), new PiDriver(log), new OpenCodeDriver(log), ...acpDrivers(log)].sort(
        (a, b) => (BUILTIN_DRIVER_IDS as readonly string[]).indexOf(a.id) - (BUILTIN_DRIVER_IDS as readonly string[]).indexOf(b.id),
      );
    for (const driver of options.drivers?.(log) ?? builtin()) drivers.register(driver);
    // 用户添加的 ACP 智能体（§3.11）：排在内置的后面，按添加顺序；在 Harness 读探测缓存之前注册，缓存里的条目才认得它们。
    // 运行中的添加与移除由 Harness 经同一个存储与工厂处理。
    const customProviders = new AgentProviderStore(home.agentProvidersFile, { log: log.child('agent-providers') });
    const createCustomDriver = (provider: CustomAgentProvider) => (options.customDriver ?? createCustomAcpDriver)(provider, log);
    for (const provider of await customProviders.load()) {
      // 升级前用户可能已手动配置 id=qwen；保留它的启动命令与环境，不被新内置预设覆盖。
      if (drivers.has(provider.id) && provider.id !== 'qwen') continue;
      drivers.register(createCustomDriver(provider), { custom: customAgentProviderView(provider) });
    }

    // 引擎要 ffprobe、媒体分析要 ffmpeg：桌面应用从访达启动时 PATH 里没有它们，用登录 shell 的 PATH，再补上标准安装目录。
    // 登录 shell 探测失败时记下类别（不带环境内容），过一会儿再试。
    // 日志不记用户目录下的完整路径（§12.6）：主目录换成 `~`。
    const homePrefix = os.homedir();
    const logPath = (file: string) => (homePrefix && file.startsWith(homePrefix + path.sep) ? `~${file.slice(homePrefix.length)}` : file);
    const stopProbeLog = onLoginShellProbeFailure((failure) =>
      log.warn('Login shell environment probe failed; using the process PATH plus standard tool directories', {
        kind: failure.kind,
        shell: logPath(failure.shell),
        ...(failure.exitCode === undefined ? {} : { exitCode: failure.exitCode }),
        retryInMs: Math.max(0, failure.retryAt - Date.now()),
      }),
    );
    stops.add('login-shell-log', () => stopProbeLog(), null);
    const toolEnv = async () => ({ ...process.env, PATH: await resolveToolSearchPath() });
    // 引擎常驻，启动时的 PATH 一直用到它退出：启动时记下 ffprobe 与 ffmpeg 解析到哪里（或没找到）。
    const engineEnv = async () => {
      const env = await toolEnv();
      const where = async (name: string, override: string | undefined) =>
        override ? `${logPath(override)} (env override)` : await findOnPath(name, env.PATH ?? '').then((file) => (file ? logPath(file) : 'not found on PATH'));
      log.info('Video engine tools', {
        ffprobe: await where('ffprobe', process.env.BAOCUT_FFPROBE),
        ffmpeg: await where('ffmpeg', process.env.BAOCUT_FFMPEG),
      });
      return env;
    };
    const videos = new VideoService({
      log,
      resolveCommand: () => (options.engineHost !== undefined ? options.engineHost : resolveEngineHostCommand()),
      env: engineEnv,
      graceMs: options.videoGraceMs,
      snapshotDelayMs: options.videoSnapshotDelayMs,
      fontCacheDir: path.join(home.root, 'fonts', 'files'),
      // 版本记录（§5.12）：偏好设置在后面读入，用到时才取。
      versionSettings: () => ({ keep: settings.store.get('versions.keep'), cadence: settings.store.get('versions.cadence') }),
    });
    stops.add('videos', () => videos.shutdown(), 'Stopping the video engine failed');
    const media = new MediaRegistry({ log, originAllowed: (origin) => originAllowed(origin, options.allowedOrigins) });
    // 动态贴纸与 Codex Pets 的精灵图不随包：用到时从素材 CDN 取进本机缓存。
    const onlineAssets = new OnlineAssets({ baseUrl: resolveOnlineAssetsUrl(), cacheDir: path.join(home.cacheDir, 'online-assets') });
    // 生成的音频与图片、参考录音都用 ffprobe 解码校验（与引擎同一个 ffprobe）；WebM / QuickTime 播放也用它探测编码与 alpha。
    const ffprobe = async () => ({ command: process.env.BAOCUT_FFPROBE || 'ffprobe', env: await toolEnv() });
    const analysis = new MediaAnalysis({
      cacheDir: path.join(home.cacheDir, 'media'),
      log,
      ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
      ffprobe,
    });
    stops.add('analysis', () => analysis.close(), 'Stopping media analysis failed');
    // 取帧时标人脸（`videos_frames` 的 `faces`）：每次调用起一个 `vision-worker face-detect` 进程，缺了就不标。
    const faces = createFaceDetector({ log });
    const modelWorker = options.modelWorker !== undefined ? options.modelWorker : resolveModelWorkerCommand();
    // 在线 Provider 的密钥与节点令牌共用一个凭据存储；钥匙串后端在这里迁走明文文件里遗留的密钥。
    const credentials = await openCredentialStore(home, log, {
      ...(options.credentials !== undefined ? { kind: options.credentials } : {}),
      ...(options.credentialHelper !== undefined ? { helper: options.credentialHelper } : {}),
    });
    const linkedCredentials = options.linkedCredentials !== undefined ? options.linkedCredentials : openLinkedCredentialStore(credentials);
    // 发起端在 JobManager 之前：远端节点 Provider 是 JobManager 的 Provider 之一。
    const initiator = await openNodeInitiator(home, credentials, log, options.initiator);
    stops.add('initiator', () => initiator.close(), 'Stopping the node initiator failed');
    // 用户库在 JobManager 之前：转写的术语表与合成的库音色由任务冻结、固定。产物来源在任务库建好之后才有。
    let artifacts: { locate(artifactId: string): Promise<string | null> } | null = null;
    const library = await LibraryService.open({
      dir: home.libraryDir,
      videos,
      media,
      artifacts: { locate: (artifactId) => artifacts?.locate(artifactId) ?? Promise.resolve(null) },
      ffprobe,
    });
    // 新视频采用用户库里默认启用的条目（§5.9）。
    videos.onCreated((videoId, principal) => library.adoptDefaults(videoId, principal));
    // 模板台标用到的图片在写模板的同一笔事务里登记成素材（视频格式规范 §3.17）。
    videos.prepareOperations(templateLogoPreparer({ videos, brand: library }));
    // 偏好设置在模型任务之前读入：模型目录（`models.dir`，§6.3）决定模型目录的根。
    const settings = await openSettings(home, log);
    let settingsStore: RuntimeSettings['store'] | null = settings.store;
    // 从链接导入（§7.9）在 JobManager 建好时登记；外部工具服务与 Harness 在后面才有，流程用到时再取。
    let externalToolsRef: ExternalToolService | null = null;
    // AI 工具「直接调模型」的流程用到的 skill 目录、附件与导出服务：它们在后面几步才建好，调用时再取。
    let aiToolRefs: { skills: SkillCatalog; attachments: AttachmentStore; exports: ExportService } | null = null;
    const aiToolRef = () => {
      if (!aiToolRefs) throw new RpcError('busy', RcAiTools.notReady());
      return aiToolRefs;
    };
    let harnessRef: Harness | null = null;
    let botRef: BotService | null = null;
    // 流程的 `{ entryId }` 目标按 Space 目录解析（§7.9）：Space 在后面才建，解析时再取。
    let spaceRef: SpaceCatalog | null = null;
    // 本机语义检索（Space 目录之后才建好）：工具调用时再取。
    let semanticRef: SemanticServices | null = null;
    const linkSources = new FileLinkSources(path.join(home.root, 'store', 'link-sources.json'));
    const toolOverrides = options.externalTools?.overrides ?? process.env;
    const requireHarness = () => {
      if (!harnessRef) throw new Error(RcRuntime.harnessNotReady().text);
      return harnessRef;
    };
    const projectRoot = (projectId: Id) => {
      const project = requireHarness()
        .listProjects()
        .find((p) => p.id === projectId);
      if (!project) throw new RpcError('not-found', RcRuntime.projectNotFound());
      // 目录不在了（架构设计 §5.1）：不在那里新建视频、下载，不悄悄重建出一个空目录。
      if (project.missing) throw projectMissingError(project);
      return project.path;
    };
    // 会话的来源（与智能体的 `videos_create` 同样的放置，AgentScope.source）：属于项目时是项目目录与项目范围，否则是工作目录。
    const conversationSource = (conversationId: Id): { root: string; scope: { projectId: Id } | { conversationId: Id } } => {
      const { conversation } = requireHarness().getConversation(conversationId);
      if (conversation.projectId) {
        const project = requireHarness()
          .listProjects()
          .find((p) => p.id === conversation.projectId);
        if (project) return { root: project.path, scope: { projectId: project.id } };
      }
      return { root: conversation.cwd, scope: { conversationId: conversation.folderOf ?? conversation.id } };
    };
    const conversationRoot = (conversationId: Id) => conversationSource(conversationId).root;
    // 在会话里新建视频的位置：bot 的会话是它的作品项目（docs/design/bots §9.2，没有时现在建），别的同会话的来源。
    const newVideoSource = async (conversationId: Id): Promise<{ root: string; scope: { projectId: Id } | { conversationId: Id } }> => {
      const own = botRef?.videoScopeOf(requireHarness().getConversation(conversationId).conversation);
      if (!own) return conversationSource(conversationId);
      const project = await own.ensureProject();
      return { root: project.path, scope: { projectId: project.id } };
    };
    const models = await openModelJobs({
      home,
      credentials,
      linkedCredentials,
      videos,
      log,
      worker: () => modelWorker,
      probeWorkerOnStart: options.probeModelWorker ?? options.modelWorker === undefined,
      // 字幕与翻译核心的 Speech Worker 与引擎宿主同一次 cargo 构建，放在它旁边。
      speechWorker: () => resolveSpeechWorkerCommand(options.engineHost !== undefined ? options.engineHost : resolveEngineHostCommand()),
      env: toolEnv,
      // 音乐引擎（§6.5）是音乐模型包的组件：`BAOCUT_AUDIOCPP_CLI` 与工具下载镜像按外部工具的覆盖读（测试不读真实环境）。
      toolOverrides,
      // 翻译记忆（创作辅助集成设计 §2.6）：Space 目录与语义检索在后面才建，查找时再取；设置关掉时不查。
      translationMemory: createTranslationMemory({
        catalog: () => spaceRef,
        readContent: (dir) => videos.readContent(dir),
        semantic: () => semanticRef,
        enabled: () => settingsStore?.get('semantic.translationMemory') ?? true,
        log: log.child('translation-memory'),
      }),
      // 偏好设置在后面才读入：做安装计划时再取。
      toolsEndpoint: () => toolsDownloadEndpoint(toolOverrides, settingsStore?.get('tools.downloadEndpoint') ?? null),
      idleMs: options.jobIdleMs,
      ...(options.capacity ? { capacity: options.capacity } : {}),
      // 偏好设置在后面才读入：准入时再取。
      resourceCapacity: () => settingsStore?.get('resources.capacity') ?? null,
      remote: new NodeProviderSource(initiator),
      // 在线 Provider 用 ffmpeg 准备音频（与媒体分析同一个 ffmpeg）。
      ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
      ffprobe,
      library: library.store,
      enabledGlossaries: (videoId, step) => library.enabledGlossaries(videoId, step),
      ...(options.online ? { online: options.online } : {}),
      // 智能体作为 Provider（§6.9）：与会话共用 Driver 注册表，但每次生成开一个专用的原生会话。
      agents: drivers,
      ...(options.agentProviders ? { agentProviders: options.agentProviders } : {}),
      // 偏好设置在后面才读入：安装时再取下载来源与严格离线。
      installSettings: () => ({
        downloadEndpoint: settingsStore?.get('models.downloadEndpoint') ?? null,
        offlineStrict: settingsStore?.get('offline.strict') ?? false,
      }),
      ...(options.modelInstall ? { modelInstall: options.modelInstall } : {}),
      modelsDirSetting: {
        get: () => settings.store.get('models.dir'),
        set: async (value) => {
          await settings.store.set({ 'models.dir': value });
        },
      },
      ...(options.modelsDirTesting ? { modelsDirTesting: options.modelsDirTesting } : {}),
      // 保存位置（§7.9）：偏好设置在后面才读入，提交时再取。
      saveDirectory: () => resolveSaveDirectory({ settings: settingsStore?.get('downloads.directory') ?? null }),
      pipelineTargets: {
        entry: (entryId) => {
          if (!spaceRef) throw new RpcError('busy', RcRuntime.spaceNotReady());
          return entryPlace(spaceRef, entryId);
        },
        projectRoot,
        // 流程按会话新建视频（`create: { conversationId }`）：建在会话的来源里，不属于项目时是它的工作目录（§3.10）。
        conversationSource: newVideoSource,
      },
      // 任务下的 Job 与流程应用结果时带上任务合同的保护范围（§3.2）。任务已经不在了（会话删掉了）时没有保护。
      taskProtections: async (taskId, videoId) => {
        const harness = await harnessReady;
        try {
          return engineProtections(harness.getContract(taskId).contract, videoId);
        } catch (error) {
          if (error instanceof RpcError && error.code === 'not-found') return [];
          throw error;
        }
      },
      extraPipelines: (context) => [
        linkImportDefinition(
          {
            tools: () => {
              if (!externalToolsRef) throw new Error(RcRuntime.externalToolsNotReady().text);
              return externalToolsRef;
            },
            settings: () => ({
              downloadsDirectory: settingsStore?.get('downloads.directory') ?? null,
              offlineStrict: settingsStore?.get('offline.strict') ?? false,
            }),
            projectRoot,
            conversationRoot,
            videoSource: (videoId) => videos.ref(videoId)?.source ?? null,
            outputsDir: path.join(home.root, 'outputs'),
            sources: linkSources,
            ffprobe,
            // `BAOCUT_FFMPEG` 是绝对路径时告诉 yt-dlp 用它合并音视频；否则 yt-dlp 自己在 PATH 里找。
            ffmpegLocation: async () => {
              const configured = toolOverrides.BAOCUT_FFMPEG;
              return configured && path.isAbsolute(configured) ? configured : null;
            },
            ...(options.externalTools?.lookup ? { lookup: options.externalTools.lookup } : {}),
          },
          context,
        ),
        upscaleImageDefinition({
          tools: () => {
            if (!externalToolsRef) throw new Error(RcRuntime.externalToolsNotReady().text);
            return externalToolsRef;
          },
          ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
          generative: {
            upscaler: imageUpscaler({ services: context.services, grants: context.grants, catalog: context.catalog }),
            grants: context.grants,
          },
          local: context.localUpscaler,
          saveDirectory: () => resolveSaveDirectory({ settings: settingsStore?.get('downloads.directory') ?? null }),
        }),
        ...footageDefinitions({
          tools: () => {
            if (!externalToolsRef) throw new Error(RcRuntime.externalToolsNotReady().text);
            return externalToolsRef;
          },
          ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
          ffprobe,
          saveDirectory: () => resolveSaveDirectory({ settings: settingsStore?.get('downloads.directory') ?? null }),
        }),
        aiToolDefinition(
          {
            videos,
            skills: () => aiToolRef().skills,
            attachments: () => aiToolRef().attachments,
            exports: () => aiToolRef().exports,
            semantic: () => semanticRef,
          },
          context,
        ),
      ],
      ...(options.jobFaults ? { faults: options.jobFaults } : {}),
    });
    artifacts = models.jobs.artifacts;
    // Runtime 的语言跟着 `ui.language`（settings-topic.ts）：语言变了，带 Runtime 文字的主题重发，界面不用等下一次配置变化。
    stops.add('locale', onLocaleChange(() => models.relocalize()), null);
    library.attachVoiceClones(
      new VoiceCloneService({
        store: library.store,
        jobs: models.jobs,
        grants: models.grants,
        cloner: (providerId) => models.voiceCloner(providerId),
        customVoices: async (providerId) => {
          const { label, capabilities } = await models.services.provider(providerId);
          return { label, accepted: capabilities.synthesizeSpeech?.models.some((model) => model.voiceModes.includes('custom')) ?? false };
        },
        // 参考录音转 WAV（与媒体分析同一个 ffmpeg）。
        ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
        log: log.child('voice-clone'),
      }),
    );
    // 授权账本在任务停下（结算完）之后写盘。
    stops.add('grants', () => models.grants.flush(), 'Writing the grant ledger failed');
    // 用量账本与账号的最近使用时间同样在任务停下之后写完（§6.10）。
    stops.add('usage', () => models.flushUsage(), 'Writing the usage ledger failed');
    // 受管外部工具（§12.9）：探测、同意与安装；安装是 JobManager 里的 `toolInstall` 任务。
    const externalTools = new ExternalToolService({
      toolsDir: path.join(home.root, 'tools'),
      storeFile: path.join(home.root, 'store', 'external-tools.json'),
      jobs: models.jobs,
      log: log.child('tools'),
      env: toolEnv,
      settings: () => ({
        downloadEndpoint: settingsStore?.get('tools.downloadEndpoint') ?? null,
        offlineStrict: settingsStore?.get('offline.strict') ?? false,
        autoUpdate: { 'tools.ytDlp.autoUpdate': settingsStore?.get('tools.ytDlp.autoUpdate') ?? true },
      }),
      ...options.externalTools,
    });
    externalToolsRef = externalTools;
    // BaoCut 下载的 yt-dlp 自动更新（§12.9）：定时器在进程里，退出时停掉；开关看设置 `tools.ytDlp.autoUpdate`。
    externalTools.startAutoUpdate();
    stops.add('tools-auto-update', () => externalTools.stopAutoUpdate(), null);
    // 项目的 git 桥（版本记录设计 §5）：git 来自受管外部工具的登记表；退出时的自动提交在视频引擎停下之前（要先写快照）。
    const projectGit = new ProjectGitService({
      log: log.child('git'),
      tools: externalTools,
      env: toolEnv,
      dir: path.join(home.root, 'git'),
      storeFile: path.join(home.root, 'store', 'git-local-config.json'),
      projects: () => requireHarness().listProjects(),
      videos,
      settings: () => ({
        autoCommit: settingsStore?.get('versions.git.autoCommit') ?? false,
        maxFileMiB: settingsStore?.get('versions.git.maxFileMiB') ?? 50,
      }),
      ...options.projectGit,
    });
    await projectGit.start();
    stops.add('git', () => projectGit.shutdown(), 'Committing to git on exit failed');
    // 原始链接只留给还能重试的从链接导入流程。
    await pruneLinkSources(models.jobs, linkSources).catch((error) => log.warn('Pruning link sources failed', { error: String(error) }));
    // 停任务会取消在途任务、关掉 Worker 进程。
    stops.add('jobs', () => models.jobs.shutdown(), 'Stopping background tasks failed');
    // 按需下载的字体（§9.1）：缓存在 Runtime Home 的 `fonts/` 下；下载是 JobManager 里的 `fontDownload` 任务。
    const fonts = new FontService({
      dir: path.join(home.root, 'fonts'),
      jobs: models.jobs,
      videos,
      log: log.child('fonts'),
      settings: () => ({
        autoDownload: settingsStore?.get('fonts.autoDownload') ?? true,
        cssEndpoint: settingsStore?.get('fonts.cssEndpoint') ?? null,
        fileEndpoint: settingsStore?.get('fonts.fileEndpoint') ?? null,
        offlineStrict: settingsStore?.get('offline.strict') ?? false,
      }),
      ...options.fonts,
    });
    // 导出是 JobManager 里的 `export` 任务（架构设计 §9.11）；ffmpeg / ffprobe 同媒体分析。
    const exports = new ExportService({
      jobs: models.jobs,
      videos,
      fonts,
      ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }),
      ffprobe: async () => ({ command: process.env.BAOCUT_FFPROBE || 'ffprobe', env: await toolEnv() }),
      // 成片的 Render Worker 与引擎宿主同一次 cargo 构建，放在它旁边。
      exportWorker: () => resolveExportWorkerCommand(options.engineHost !== undefined ? options.engineHost : resolveEngineHostCommand()),
      // 不属于项目的会话里的视频：交付写到保存位置（默认下载文件夹），不留在会话的工作目录（架构设计 §3.10）。
      sessionDeliverableDir: () => resolveSaveDirectory({ settings: settingsStore?.get('downloads.directory') ?? null }),
      // bot 的任务导出它作品项目里的视频：同样写到保存位置，用户在编辑器里导出的仍在项目的 `exports/`（docs/design/bots §9.3）。
      submitterDeliverableDir: (submitter, ref) =>
        submitter.kind === 'agent' && ref.source.projectId && botRef?.threadOwnsProject(submitter.id, ref.source.projectId)
          ? resolveSaveDirectory({ settings: settingsStore?.get('downloads.directory') ?? null })
          : null,
      log: log.child('exports'),
    });
    // 屏幕录制（屏幕录制设计 §7）：会话目录在 Runtime Home 的 `recordings/`；只录这台电脑，开着桌面端时才能开始。
    const present = new Set<string>();
    const recordingTargets = pipelineTargets(videos, {
      entry: (entryId) => {
        if (!spaceRef) throw new RpcError('busy', RcRuntime.spaceNotReady());
        return entryPlace(spaceRef, entryId);
      },
      projectRoot,
      conversationSource: newVideoSource,
    });
    const recordings = new RecordingService({
      root: path.join(home.root, 'recordings'),
      jobs: models.jobs,
      videos,
      targets: recordingTargets,
      placeOf: (videoId) => {
        const open = videoPlace(videos, videoId);
        if (open) return open;
        const known = spaceRef?.videos().find((video) => video.videoId === videoId);
        return known && spaceRef ? entryPlace(spaceRef, known.entryId) : null;
      },
      worker: () => {
        if (options.recordingWorker !== undefined) return options.recordingWorker;
        const command = resolveRecordingWorkerCommand();
        return command ? { command } : null;
      },
      probe: ffprobeDuration(async () => ({ command: process.env.BAOCUT_FFPROBE || 'ffprobe', env: await toolEnv() })),
      hasWindow: options.recordings?.hasWindow ?? (() => present.size > 0),
      // 整屏录制不录进 BaoCut 自己（屏幕录制设计 §7「自己的窗口」）：打包的桌面端按 bundle id 认；桌面端拉起的 Runtime
      // （`launchedBy` 是 null）的父进程就是桌面端主进程，开发态（bundle id 不同）也按进程 ID 排除。
      selfExclusion:
        options.recordings?.selfExclusion ??
        (() => ({ bundleIds: [DESKTOP_BUNDLE_ID], pids: (options.launchedBy ?? null) === null && process.ppid > 1 ? [process.ppid] : [] })),
      listener: new RecordingListener({
        bundleId: listenBundle(process.platform, process.arch),
        catalog: models.catalog,
        provider: models.provider,
        resources: models.jobs.resources,
        downloadBytes: async (bundleId) => (await models.installs.installer.plan(bundleId)).plan.confirmBytes,
        log: log.child('recordings'),
      }),
      log: log.child('recordings'),
      ...(options.recordings?.secondMs !== undefined ? { secondMs: options.recordings.secondMs } : {}),
      ...(options.recordings?.freeBytes ? { freeBytes: options.recordings.freeBytes } : {}),
      ...(options.recordings?.faults ? { faults: options.recordings.faults } : {}),
    });
    await recordings.init();
    // 排在停任务之前（STOP_ORDER）：采集中的录制停下并保留，等待开始的取消。
    stops.add('recordings', () => recordings.shutdown(), 'Stopping the recording failed');
    // 共享开着的话，节点服务在这里就开始监听（不重新发配对码）；端口被占不影响 Runtime 启动。
    const nodes = await openNodeShare(home, models, log, options.nodes);
    // 停节点服务会取消远端任务、关掉监听、撤下 mDNS 登记：它可能在所有接口上监听，启动失败也不能留着这个对外的端口。
    stops.add('nodes', () => nodes.close(), 'Stopping the node service failed');
    // 智能体的工具通道：会话令牌在原生会话建立时发放、释放时收回（架构设计 §3.5）。
    // Agent 的 skill（§3.8）：开关只存差量；目录每次重读。开着的 skill 的索引在每个原生会话开始时附在指导后面。
    const skillPrefs = new SkillPrefsStore(home.skillPrefsFile, { log: log.child('skill-prefs') });
    await skillPrefs.load();
    // 集成目录（docs/design/artifacts §6）：Open Artifacts 的 `/artifacts` 由 Runtime 按这个 harness 渲染后写在这里，按内置 skill 算。
    const providedSkillsDir = path.join(home.root, 'integrations', 'skills');
    const skills = new SkillCatalog({
      builtinDir: options.skillsDir === undefined ? resolveBuiltinSkillsDir() : options.skillsDir,
      providedDir: options.artifacts === null ? null : providedSkillsDir,
      userDir: home.skillsDir,
      prefs: skillPrefs,
    });
    const skillInstaller = new SkillInstaller({
      catalog: skills,
      offlineStrict: () => settings.store.get('offline.strict'),
      ...(options.skillsGithub ? { github: options.skillsGithub } : {}),
    });
    // 每个原生会话开始时附在指导后面的：开着的 skill 的索引，再是用户的自定义指导（§3.8）。
    // Bot 模式的服务（docs/design/bot-mode）：Harness 建好之后才有；频道与线程的角色指令跟在开发者指导后面（§6.2）。
    let bot: BotService | null = null;
    // 会话里智能体的工具范围：工具目录建好时才有，回合结束时的「没做完」检查（§3.2）从它读没写入的译文。
    let agentScope: AgentScope | null = null;
    const grants = new AgentGrants(
      (principal) => videos.connectionClosed(principal.connectionId),
      async (conversationId) =>
        [
          skillIndexBlock(await skills.enabled()),
          customInstructionsBlock(settings.store.get('agent.customInstructions')),
          bot ? await bot.instructionsFor(conversationId) : '',
        ]
          .filter(Boolean)
          .join('\n\n'),
    );
    // 消息里的图片：经网关同一端口上传，发送时交给 Driver（产品设计 §3.2.4）。
    const attachments = new AttachmentStore({
      dir: home.attachmentsDir,
      log,
      originAllowed: (origin) => originAllowed(origin, options.allowedOrigins),
    });
    stops.add('attachments', () => attachments.close(), null);
    aiToolRefs = { skills, attachments, exports };

    // 偏好设置（前面已经读入）：新会话的默认 Driver 与访问模式从这里冻结（§3.11、§3.12）。
    // 改了机器容量：排队的任务按新的容量重新看一遍。
    settings.store.onChange((changed) => {
      if ('resources.capacity' in changed) models.jobs.resources.recheck();
    });
    const harness = await Harness.open({
      home,
      conversations: new ConversationStore(home.conversationsDir, { log: log.child('conversations') }),
      prefs: new AgentPrefsStore(home.agentPrefsFile, { log: log.child('agent-prefs') }),
      probes: new AgentProbeStore(home.agentProbesFile, { log: log.child('agent-probes') }),
      projects: new ProjectStore(home.projectsFile, { log: log.child('projects') }),
      drivers,
      providers: { store: customProviders, create: createCustomDriver },
      settings: settings.store,
      tools: grants,
      // 主停止（§7.4）一并取消这个会话的智能体提交、还没结束的 Job。
      jobs: { cancelSubmittedBy: (conversationId) => cancelAgentJobs(models.jobs, conversationId) },
      // 回合结束时的「没做完」检查（§3.2）：任务还在跑的后台 Job，与智能体用 translateTo 读了、还没写入的译文。
      work: {
        pending: (conversationId, taskId) => ({
          runningJobs: jobInbox.pending(taskId),
          items: agentScope?.unfinished(conversationId, taskId) ?? [],
        }),
      },
      attachments,
      // 任务预算（§3.2、§7.8）：合同的预算策略登记在授权账本里，任务里的每次外发调用在授权之外还要通过它。
      budgets: models.grants,
      // 把无项目会话工作目录里的东西搬进项目时（§3.10），打开着的视频目录跳过。
      openVideoDirs: () => videos.openRefs().map((ref) => ref.path),
      closeIdleVideos: (dir) => videos.closeIdleIn(dir),
      log,
    });
    stops.add('harness', () => harness.shutdown(), 'Stopping the Harness failed');
    // Open Artifacts 作品（docs/design/artifacts §2）：Runtime 是 BaoCut 自己那个 daemon 的适配器；先写一份 kit 自带的 `/artifacts` skill。
    const openArtifacts =
      options.artifacts === null
        ? null
        : new ArtifactsService({
            harness,
            skillsDir: providedSkillsDir,
            skillsChanged: () => skills.changed(),
            viewers: () => present.size + services.web.viewers(),
            ...(options.artifacts?.runtimeDir !== undefined ? { runtimeDir: options.artifacts.runtimeDir } : {}),
            home: options.artifacts?.home ?? path.join(home.root, 'open-artifacts'),
            ...(options.artifacts?.sharedHomes ? { sharedHomes: options.artifacts.sharedHomes } : {}),
            ...(options.artifacts?.create ? { create: options.artifacts.create } : {}),
            log: log.child('artifacts'),
          });
    if (openArtifacts) {
      grants.setReplacedPlugins({ disabledPlugins: OPEN_ARTIFACTS_PLUGINS, env: OPEN_ARTIFACTS_PLUGIN_ENV });
      stops.add('artifacts', () => openArtifacts.close(), 'Stopping the Open Artifacts connection failed');
      await openArtifacts.init();
      if (options.artifacts?.connectAtStart) openArtifacts.connectIfRunning();
    }
    // 完成收件箱（§7.2）：会话里的智能体提交的 Job 结束、它没看结果时，交给 Harness 告诉它。在任务管理器之前停，停机取消的不交。
    const jobInbox = new JobInbox({ jobs: models.jobs, harness, log: log.child('job-inbox') });
    stops.add('job-inbox', () => jobInbox.close(), null);
    // 版本记录（§5.12）：任务属于哪个会话写进版本头部；按回合切分时，新任务开始就是新回合。文档的版本总按回合分开
    // （版本记录设计 §13.2）。订阅随 Harness 停止一起结束。
    harness.subscribe('tasks', undefined, (event) => {
      const tasksEvent = event.event as TasksEvent;
      if (tasksEvent.type !== 'task.upsert') return;
      videos.noteTask(tasksEvent.task);
    });
    // 定时任务（产品设计 §6.1）：到点时发的就是一条 `conversations.send`（带品牌与 skill 的同一条路），发送入口在方法表建好后接上；
    // 在网关开始监听之前读出，客户端连上时 `tasks` 快照里就有。
    let sendScheduled: ((params: { conversationId: Id; text: string; commandId: Id }) => Promise<{ taskId: Id }>) | null = null;
    const scheduleStore = new ScheduleStore(home.schedulesFile, { log: log.child('schedules') });
    const schedules: ScheduleService = new ScheduleService({
      store: scheduleStore,
      log: log.child('schedules'),
      host: {
        conversation: (id) => harness.conversationOf(id),
        hasProject: (id) => harness.listProjects().some((project) => project.id === id),
        createConversation: ({ projectId, title, agent, commandId }) =>
          harness.createConversation({
            projectId,
            title,
            commandId,
            driverId: agent.driverId,
            model: agent.model,
            effort: agent.effort,
            accessMode: agent.accessMode,
            inherit: true,
          }),
        send: (params) => {
          if (!sendScheduled) return Promise.reject(new Error('Schedule sending is not ready'));
          return sendScheduled(params);
        },
        task: (taskId) => harness.tasksSnapshot().tasks.find((task) => task.taskId === taskId),
        publish: harness.attachSchedules(() => schedules.list()),
        bot: {
          channel: (channelId) => bot?.listChannels().find((s) => s.channel.id === channelId)?.channel,
          createWorkItem: (channelId, template, scheduleId, runId) => {
            if (!bot) return Promise.reject(new Error('Bot mode is not ready'));
            return bot.createScheduledItem(channelId, template, scheduleId, runId);
          },
          automationPaused: () => bot?.settings().automationPaused ?? false,
          workItem: (workItemId) => {
            const item = bot?.itemOrNull(workItemId);
            return item ? { status: item.status, activeState: item.active?.state ?? null } : undefined;
          },
        },
      },
    });
    harness.subscribe('directory', undefined, (event) => {
      const directoryEvent = event.event as DirectoryEvent;
      if (directoryEvent.type === 'conversation.upsert') schedules.conversationChanged(directoryEvent.conversation);
      else if (directoryEvent.type === 'conversation.removed') schedules.conversationRemoved(directoryEvent.conversationId);
      else if (directoryEvent.type === 'project.removed') schedules.projectRemoved(directoryEvent.projectId);
    });
    harness.subscribe('tasks', undefined, (event) => {
      const tasksEvent = event.event as TasksEvent;
      if (tasksEvent.type === 'task.upsert') schedules.taskChanged(tasksEvent.task);
    });
    // Bot 模式（docs/design/bot-mode 技术方案 §3）：频道、任务、线程路由与 Make。Space 目录在后面才建好，用到时再取。
    const channelStore = new ChannelStore(home.channelsFile, { log: log.child('channels') });
    const workItemStore = new WorkItemStore(home.workItemsDir, { log: log.child('work-items') });
    bot = new BotService({
      harness,
      channels: channelStore,
      workItems: workItemStore,
      files: new ChannelFiles(home.channelsDir),
      log,
      attachmentPath: (attachment) => attachments.pathOf(attachment),
      workspace: runtimeWorkspace({
        projects: () => harness.listProjects(),
        videos: () => space.videos(),
        job: (jobId) => models.jobs.inspect(jobId),
        versions: (videoId) => videos.listVersions(videoId),
        usage: () => models.readUsage(),
        taskBudget: (taskId) => models.grants.taskBudget(taskId),
        // 整体撤销：视频没开着时按项目打开；回到版本是用户在任务上点的，记成用户的操作。线程的「改回去」走视频工具。
        openVideo: async (projectId, videoId) => {
          if (videos.ref(videoId)) return;
          const project = harness.listProjects().find((p) => p.id === projectId);
          const entry = space.videos().find((v) => v.videoId === videoId && v.projectId === projectId);
          if (!project || !entry) throw new Error(`video ${videoId} is not in project ${projectId}`);
          await videos.open({ root: project.path, file: entry.dir, scope: { projectId } }, BOT_VIDEO_PRINCIPAL);
        },
        restoreVersion: async (videoId, version, before) => {
          const result = await videos.restoreVersion({ videoId, commandId: newId('cmd'), version, ...(before ? { before: true } : {}) }, BOT_VIDEO_PRINCIPAL);
          return result.version;
        },
      }),
      definitions: new BotDefinitions(builtinBotDefinitions(), log.child('bots')),
      readiness: {
        directories: () => ({ save: resolveSaveDirectory({ settings: settings.store.get('downloads.directory') }), projects: home.projectsDir }),
        linkTool: () => externalTools.status(YT_DLP),
        capability: async (capability) => {
          const { effective, providers } = (await models.services.refresh())[capability];
          const provider = effective && providers.find((p) => p.providerId === effective.providerId);
          return provider ? { kind: provider.kind, label: provider.label } : null;
        },
        recording: () => recordings.sources(),
      },
      recordings: taskRecordings(recordings),
      defaults: () => ({ accessMode: null }),
      enabled: () => settings.store.get('features.bot'),
      schedules: {
        // 提议同意的访问模式已经放进了模板（`template.accessMode`），每次建出的任务按它开工。
        createForChannel: async ({ channel, name, cadence, template }) => {
          const { schedule } = await schedules.create({
            conversationId: channel.conversationId,
            name,
            prompt: template.prompt || template.title,
            cadence: cadence as never,
            target: 'work-item',
            maxRuns: null,
            workItem: { channelId: channel.id, template },
            commandId: `bot-schedule:${channel.id}:${name}:${Date.now()}`,
          });
          return schedule.id;
        },
        countForChannel: (channelId) => schedules.forChannel(channelId).length,
        deleteForChannel: async (channelId) => {
          for (const schedule of schedules.forChannel(channelId)) await schedules.remove({ scheduleId: schedule.id });
        },
        nextForStatus: () =>
          schedules
            .list()
            .filter((s) => s.status === 'active' && s.nextAt)
            .sort((a, b) => a.nextAt!.localeCompare(b.nextAt!))
            .slice(0, 5)
            .map((s) => ({ scheduleId: s.id, name: s.name, nextAt: s.nextAt! })),
        upcoming: () =>
          schedules
            .list()
            .flatMap((s) => (s.status === 'active' && s.nextAt && s.workItem ? [{ channelId: s.workItem.channelId, name: s.name, nextAt: s.nextAt }] : [])),
        channelChanged: (channelId) => schedules.channelChanged(channelId),
        workItemChanged: (item) => schedules.workItemChanged(item.id),
      },
    });
    const botService = bot;
    botRef = bot;
    // 升级前留在会话工作目录里的视频搬进项目，没有会话的工作目录收拾掉（§3.10）。在 Space 首次扫描与客户端连上之前。
    await harness.migrateScratch().catch((error: unknown) => log.warn('Failed to tidy session folders', { error: String(error) }));
    // 默认 Agent 存在偏好设置里（`agent.defaultDriver`，§3.11）：设置页、CLI、`agents.setDefault` 改了它都推送新的 Agent 视图。
    // 默认 Agent 没设过默认模型时 `DriverInfo.defaultModel` 取 `agent.defaultModel`，改了它也推送。
    // 自定义指导与 skill 进每个原生会话的开发者指导（§3.8）：改了之后在跑的原生会话下一轮开始时按新的重建。
    settings.store.onChange((changed) => {
      if ('agent.defaultDriver' in changed || 'agent.defaultModel' in changed) harness.agentsChanged();
      if ('agent.customInstructions' in changed) harness.instructionsChanged();
      if (changed['features.bot']) void botService.resumeAutomation().catch((error: unknown) => log.warn('Resuming bot mode failed', { error: String(error) }));
    });
    skills.onChange(() => harness.instructionsChanged());
    // 会话里的智能体从链接下载、解析出平台给的标题时，按第一句话起的会话标题换成它（产品设计 §3.1）。
    retitleFromLinkImports(models.jobs, harness);
    // 线程的 Job 发布的文件（导出、文件转码……）与新建的视频挂到它的任务产物上（Bot 技术方案 §5.4）。
    attachThreadJobOutputs(models.jobs, botService, (videoId) => videos.ref(videoId), log);
    // 任务要的屏幕录制没录成时，任务停下写明原因（docs/design/bots §10.4）。
    attachThreadRecordings(models.jobs, botService, log);
    harnessRef = harness;
    harnessOpened(harness);
    // 应用内运行的安装、升级命令：停 Harness 之前结束它们（结束后的重新探测要用 Harness）。
    const setup = new AgentSetup({ agents: (o) => harness.agents(o), log, ...options.agentSetup });
    stops.add('setup', () => setup.shutdown(), 'Stopping agent setup commands failed');
    // 登记只在内存里：上次没发出去的、会话删除时没删干净的附件目录在这里清掉。
    await attachments.removeOrphans(harness.referencedAttachments());
    // 整份工具目录（§3.5）：同一个工厂按范围构造全部工具组，会话的工具桥用会话的范围（任务、规划模式、来源目录），
    // MCP 服务用服务的范围（访问策略）。每个工具出现在哪些面由目录项的 `surfaces` 决定，这里不挑。
    const packages = new PackageImporter(videos);
    // 代码画面（§8）：Electron 离屏宿主按需拉起，各组工具共用一个；烘焙用的 ffmpeg 与媒体分析同一个（按登录 shell 的 PATH 找）。
    const compositionHost = new SharedCompositionHost({
      electron: resolveElectronBinary(),
      cacheDir: home.cacheDir,
      log: (line) => log.debug('Composition host', { line }),
    });
    stops.add('compositions', () => compositionHost.close(), 'Stopping the composition host failed');
    const compositionFfmpeg = async () =>
      process.env.BAOCUT_FFMPEG || (await findOnPath('ffmpeg', (await toolEnv()).PATH ?? '')) || 'ffmpeg';
    // 导入与预览的主体：工具（会话、终端、对外服务）与界面的 `compositions.*` 共用这一个，宿主也是同一个。
    // 指令烘焙（代码包规范 §7.2）用成片的同一个 Render Worker。
    const compositions = new CompositionService({
      videos,
      ffmpeg: compositionFfmpeg,
      worker: () => resolveExportWorkerCommand(options.engineHost !== undefined ? options.engineHost : resolveEngineHostCommand()),
      host: compositionHost,
      jobs: models.jobs,
      log,
    });
    // 智能体写作的句子编号（创作辅助集成设计 §3.4「智能体路径」）：`speech_sentences` 发、`downloads_save` 校验，按会话分开。
    const citationRegistry = new MemoryCitationRegistry();
    // 一次调用会不会交给在线 Provider（花钱）：按模型服务此刻的选择判断（Bot 技术方案 §14.2）。
    const paid = servicesPaidProbe(models.services);
    // 随包贴纸与内置主播（`stickers.*` 与 `hosts_*` 工具共用一份）：动态贴纸、角色包用到时从素材 CDN 取。
    // 内置浏览器（docs/design/browser §3、§4、§10）：宿主通道、标签归属与上限。回合结束时智能体开的标签开始算空闲。
    const browser = new BrowserService({
      log: log.child('browser'),
      enabled: () => settings.store.get('browser.agentAccess'),
      appOrigins: options.allowedOrigins ?? [],
    });
    // 无窗口宿主：桌面应用没开时给地址读。先停它（不再收新的读），再关浏览器服务。
    if (options.windowlessBrowser !== null) {
      const windowless = new WindowlessBrowserHost({
        browser,
        log: log.child('browser-host'),
        dataRoot: path.join(home.cacheDir, 'browser-host'),
        appOrigins: options.allowedOrigins ?? [],
        ...options.windowlessBrowser,
      });
      browser.useWindowless(windowless);
      stops.add(
        'browser',
        async () => {
          try {
            await windowless.close();
          } finally {
            browser.close();
          }
        },
        'Stopping the windowless browser host failed',
      );
    } else stops.add('browser', () => browser.close(), null);
    harness.subscribe('tasks', undefined, (event) => {
      const tasksEvent = event.event as TasksEvent;
      if (tasksEvent.type === 'task.upsert') browser.taskChanged(tasksEvent.task);
      else if (tasksEvent.type === 'task.removed') browser.taskRemoved(tasksEvent.taskId);
    });
    harness.subscribe('directory', undefined, (event) => {
      const directoryEvent = event.event as DirectoryEvent;
      if (directoryEvent.type === 'conversation.removed') browser.conversationRemoved(directoryEvent.conversationId);
    });
    const stickerPacks = new StickerPacks({
      dir: options.stickersDir === undefined ? resolveStickerPacksDir() : options.stickersDir,
      online: onlineAssets,
      videos,
    });
    const elements = new ElementStore(home.root);
    const toolSets = (toolScope: ToolScope): ToolSet[] => {
      // 从链接下载：`download` 与 `transcribe` 给 `url` 时共用。
      const linkImport = {
        paid,
        tools: externalTools,
        pipelines: models.pipelines,
        jobs: models.jobs,
        offlineStrict: () => settings.store.get('offline.strict'),
        // 不给 cookieBrowsers 时按设置 › 视频下载的网站登录，按此刻检测到的浏览器展开（冻结进这一次下载）。
        settingCookieBrowsers: async () => resolveCookieBrowsers(settings.store.get('downloads.cookieBrowsers'), await detectCookieBrowsers()),
        scope: toolScope,
      };
      const videoTools = new VideoTools({
        videos,
        scope: toolScope,
        analysis,
        faces,
        packages,
        // Space 目录在后面才建好：派生时再取。
        findDerived: (parentVideoId, key) => spaceDerivedFinder(space)(parentVideoId, key),
      });
      return [
        videoTools,
        new ModelTools({ models, scope: toolScope, space: () => space }),
        new JobTools({ jobs: models.jobs, pipelines: models.pipelines, scope: toolScope, seen: (record) => jobInbox.markSeen(record) }),
        new ExportTools({ exports, scope: toolScope }),
        new ModelInstallTools({ installs: models.installs, catalog: models.catalog, scope: toolScope }),
        new ProjectTools({ harness, videos, git: projectGit, scope: toolScope }),
        new LibraryTools({ library, scope: toolScope }),
        new HostTools({ stickers: stickerPacks, scope: toolScope }),
        // 屏幕录制（屏幕录制设计 §12、§13）：只在工具桥与 CLI 上；会话里的 record 停在等待开始，没人在场的回合拒绝。
        new RecordingTools({
          recordings: () => recordings,
          scope: toolScope,
          run: (conversationId) => {
            const run = harness.runInfo(conversationId);
            return run ? { attended: run.attended, userCited: run.userCitations.size > 0, role: harness.conversationOf(conversationId)?.role ?? 'chat' } : null;
          },
        }),
        // Space 目录在后面才建好：工具调用时再取。
        new SpaceTools({ space: () => space, scope: toolScope, jobs: models.jobs }),
        // 本机语义检索与按意图取材（只读）；取材的句子编号与 speech_sentences 共用一份登记。
        new SemanticTools({ semantic: () => semanticRef, space: () => space, scope: toolScope, jobs: models.jobs, registry: citationRegistry }),
        new SkillTools({ skills, scope: toolScope }),
        new GrantTools({ models, scope: toolScope }),
        new TaskTools({ harness, scope: toolScope }),
        // 智能体读懂内容后给会话起标题（产品设计 §3.1）：与链接视频的平台标题同一条规则，只换自动起的标题。
        new ConversationTools({ harness, scope: toolScope }),
        new LinkImportTools(linkImport),
        // 一级动词（transcribe、translate、dub、transcode）：启动固定流程；视频启用的术语表由流程自己读。
        new FlowTools({ pipelines: models.pipelines, scope: toolScope, linkImport, paid }),
        new DownloadTools({
          scope: toolScope,
          downloadsDirectory: () => resolveDownloadsDirectory(settings.store.get('downloads.directory')),
          // 交出的文件登记为 Space 交付物（§3.5）；Space 目录在后面才建好，调用时再取。Bot 线程交出的同时挂到任务产物上。
          register: (handover) => {
            botService
              .recordThreadOutputs(handover.submitter, [handover.path])
              .catch((error: unknown) => log.warn('Attaching a handed-over download to its task failed', { error: String(error) }));
            return space.recordHandover(handover).catch((error: unknown) => log.warn('Registering a handed-over download failed', { error: String(error) }));
          },
          // bot 的任务交付的文档放进它的作品项目（`thread_deliver`，docs/design/bots §9.1）。
          delivery: (conversationId) => botService.deliveryOf(conversationId),
          citations: {
            registry: citationRegistry,
            publish: async (file) => (await models.jobs.artifacts.put(Buffer.from(JSON.stringify(file)), 'json')).artifactId,
          },
        }),
        new SpeechSentenceTools({ videos, scope: toolScope, registry: citationRegistry }),
        // 智能体自己翻译的纯文字包：写入与 edits_apply 同一条路径。
        new TranslationTools({ videos, library, scope: toolScope, edits: videoTools }),
        // 重录与术语候选（只读，与编辑器 AI 工具页同一份实现）；语义服务在后面才建好，调用时再取。
        new EditAidTools({ videos, library, semantic: () => semanticRef, scope: toolScope }),
        new VideoDeleteTools({
          space: () => space,
          trash: () => videoTrash,
          videos,
          retentionDays: () => settings.store.get('space.trashRetentionDays'),
          scope: toolScope,
        }),
        new CompositionTools({ videos, scope: toolScope, compositions }),
        new ElementTools({ elements, scope: toolScope }),
        // 一次放好制作计划：代码画面走同一个导入服务，其余每笔与 edits_apply 同一条路径。
        new AssembleTools({ videos, scope: toolScope, compositions, edits: videoTools }),
        // 公开许可的网上素材（Agent 面设计 §4.3）：检索只读；下载进视频与 assets_import 同级，严格离线时都拒绝。
        new OpenMediaTools({
          videos,
          scope: toolScope,
          offlineStrict: () => settings.store.get('offline.strict'),
          ffmpeg: compositionFfmpeg,
          // YouTube 检索与 `download` 同一个 yt-dlp、同一项网站登录。
          youtube: { tool: () => externalTools.resolveForUse(YT_DLP), cookieBrowsers: linkImport.settingCookieBrowsers },
        }),
        // 程序化音效与音频分析（Agent 面设计 §4.3）：音效导入与 assets_import 同级；分析只读，解码用同一个 ffmpeg。
        new AudioTools({ videos, scope: toolScope, ffmpeg: compositionFfmpeg }),
        // 图片超分与修改（§7.9）：Real-ESRGAN 是受管的外部工具，没有安装时按安装确认；AI 修补确认前先按流程的规则选定模型。
        new ImageTools({
          tools: externalTools,
          pipelines: models.pipelines,
          saveDirectory: () => resolveSaveDirectory({ settings: settings.store.get('downloads.directory') ?? null }),
          editModel: imageEditor({ services: models.services, grants: models.grants, catalog: models.catalog }).prepare,
          upscaleModel: imageUpscaler({ services: models.services, grants: models.grants, catalog: models.catalog }).prepare,
          localUpscale: { prepare: localUpscalePrepare(models.catalog) },
          scope: toolScope,
        }),
        // 素材处理与分轨（§7.9）：Real-ESRGAN、RIFE 与抠像权重是受管的外部工具，没有安装时按安装确认；分轨确认前先选定模型。
        new FootageTools({
          tools: externalTools,
          pipelines: models.pipelines,
          videos,
          saveDirectory: () => resolveSaveDirectory({ settings: settings.store.get('downloads.directory') ?? null }),
          separationModel: async (model) => models.services.selectSeparate(model ? { provider: 'local', model } : {}),
          scope: toolScope,
        }),
        // Open Artifacts 作品（docs/design/artifacts §3）：幻灯片、文档、设计稿、表格……都在 Open Artifacts 的 daemon 里。
        ...(openArtifacts ? [new ArtifactTools({ scope: toolScope, backend: openArtifacts })] : []),
        // 内置浏览器（docs/design/browser §5）：标签在桌面主进程里（浏览器宿主），没连上时工具回 BROWSER_NO_HOST。
        new BrowserTools({ browser: () => browser, scope: toolScope }),
        // Bot 模式的工具（技术方案 §10）：只露给频道对话与线程会话（`roles`）。
        new BotTools({ bot: botService, harness }),
      ];
    };
    // 会话的工具桥与网关 `catalog.call`（终端）共用同一组工具实例：`ScopeRouter` 按主体的种类转给会话的范围或终端的范围
    // （用户本人，相对路径按 cwd 解析）；两个面各自是这组工具的一个视图（`surface`）。
    agentScope = new AgentScope({
      harness,
      videos,
      jobs: models.jobs,
      sessionsDirs: [home.scratchDir, ...home.legacyScratchDirs],
      // bot 的会话能用的视频：作品项目与任务资源所在的项目（docs/design/bots §9.2）。
      bots: (conversation) => botService.videoScopeOf(conversation),
    });
    const scope = new ScopeRouter({
      agent: agentScope,
      local: new LocalScope({ harness, videos, jobs: models.jobs, space: () => space, projectsDir: home.projectsDir }),
    });
    const tools = new ToolCatalog(toolSets(scope), log, { surface: 'agent' });
    // 会话内智能体的指导（§3.8；Agent 面设计 §8.6）：说明书按工具桥面渲染，`{{tool:…}}` 按这份目录核对。SKILL.md 正文是每个原生会话的
    // 开发者指导，目录页、做法总览与约定登记成内置 skill。渲染不了就让启动失败，不带着空的或过期的指导开会话。
    const agentSkillsDir = options.agentSkillsDir === undefined ? resolveBuiltinAgentSkillsDir() : options.agentSkillsDir;
    const guidance = loadAgentGuidance(agentSkillsDir, { tools: tools.list() });
    grants.setInstructions(guidance.instructions);
    skills.setGuidePages(guidance.pages, guidance.sourceDir);
    const mcp = new McpEndpoint({ grants, tools, log, roleOf: (conversationId) => harness.conversationOf(conversationId)?.role ?? 'chat' });
    // 对外服务（§4.8）：先登记，网关就绪之后再开启随 Runtime 启动的。停止时排在最前：断开外部连接，取消待处理的服务审批。
    const services = await openServices({
      home,
      harness,
      videos,
      models,
      nodes,
      log,
      toolSets,
      // Space 目录在服务之后才建好：MCP 新建视频时（服务开启之后）再取。
      announceVideoCreated: (video) => space.announceVideoCreated(video),
      ...(options.services ? { options: options.services } : {}),
    });
    stops.add('services', () => services.manager.close(), 'Stopping external services failed');

    const marks = new SpaceMarkStore(home.spaceFile, { log: log.child('space-marks') });
    await marks.load();
    // Space 的产物记录（§5.7）：产出产物的任务的派生用事实，Job Ledger 修剪之后条目照样在。
    const spaceArtifacts = new SpaceArtifactStore(home.spaceArtifactsFile, { log: log.child('space-artifacts') });
    const retained = await spaceArtifacts.load();
    if (retained.skipped > 0 || retained.quarantined) log.warn('Skipped unreadable parts of the Space output records', retained);
    // 跨视频的内容索引（§5.11）：派生缓存，只经 VideoService 的只读查询读视频；有视频索引完成时 Space 目录重算派生状态。
    const contentIndex = new ContentIndex({
      dir: path.join(home.cacheDir, 'content-index'),
      reader: { readContent: (dir) => videos.readContent(dir), peek: (dir) => videos.peek(dir) },
      log,
    });
    await contentIndex.load();
    const space = new SpaceCatalog({
      harness,
      marks,
      log,
      watch: options.watchSpace,
      jobs: models.jobs,
      artifacts: spaceArtifacts,
      videos,
      index: contentIndex,
      scratchDirs: [home.scratchDir, ...home.legacyScratchDirs],
      // 索引文件夹（`space.folderAdd` 写，设置里不能直接改）：只读的来源，扫描时跳过 Runtime 自己的目录。
      folders: settings.store.get('semantic.folders'),
      skipRoots: [home.root],
    });
    spaceRef = space;
    // 回收站的保留期（§5.7）：首次扫描之后清一次，之后每 6 小时一次；天数每次取当时的设置。
    const sweepTrash = () =>
      void space.ready
        .then(() => space.sweepTrash(settings.store.get('space.trashRetentionDays')))
        .catch((error) => log.warn('Trash retention cleanup failed', { error: String(error) }));
    const trashSweeper = setInterval(sweepTrash, TRASH_SWEEP_INTERVAL_MS);
    trashSweeper.unref();
    stops.add(
      'space',
      () => {
        clearInterval(trashSweeper);
        return space.close();
      },
      null,
    );
    space.start();
    sweepTrash();
    // 本机语义检索（v0.1 PR 3–5）：派生库在 `<cache>/semantic-index/v1/`，跟着内容索引增量构建；没有 Provider 时只有字面一路。
    const semantic = openSemanticServices({
      cacheDir: home.cacheDir,
      // 换过的位置（`space.indexSetDir` 写，设置里不能直接改）。
      indexDir: {
        get: () => settings.store.get('semantic.indexDir'),
        set: async (value) => {
          await settings.store.set({ 'semantic.indexDir': value });
        },
      },
      catalog: space,
      reader: { readContent: (dir) => videos.readContent(dir) },
      // 不给时用本机的 EmbeddingGemma 2 模型包（Model Worker 经 LiteRT-LM 编码）；没装时 `profile` 报没装，检索只有字面一路。
      provider: options.semantic?.provider !== undefined ? options.semantic.provider : models.embedding,
      settings: () => ({
        channels: settings.store.get('semantic.channels'),
        excludedProjects: settings.store.get('semantic.excludedProjects'),
        excludedVideos: settings.store.get('semantic.excludedVideos'),
        pauseOnBattery: settings.store.get('semantic.pauseOnBattery'),
      }),
      log,
      model: options.semantic?.model ?? (() => models.embedding.current()),
      // 画面索引的关键帧：媒体分析按素材版本取帧，缓存在 `<home>/cache/media`（Provider 只读这里的图片）。
      frames: {
        keyframe: (dir, asset, at, frames) =>
          analysis.keyframeFile(asset, at, frames.edge, () => videos.assetFileAt(dir, asset.assetId, asset.revision)),
        // 索引文件夹里的视频文件与图片（检索规格 §9.1）：按文件取帧，不写文件所在的目录。
        fileKeyframe: (target, at, frames) => analysis.fileKeyframe(target, at, frames.edge),
        fileDuration: (target) => analysis.fileDuration(target),
      },
      ...(options.semantic?.debounceMs !== undefined ? { debounceMs: options.semantic.debounceMs } : {}),
      // 用电池、过热降频时暂停建索引（§16.1）。测试换了 Provider 时只用它给的供电状态（不给就不查，免得笔记本用电池时测试停住）。
      ...(options.semantic ? (options.semantic.power ? { power: options.semantic.power } : {}) : { power: () => probePower() }),
    });
    semanticRef = semantic;
    stops.add('semantic-index', () => semantic.close(), 'Stopping the semantic index failed');
    semantic.coordinator.start();
    // 模型包装好、删掉或自检之后，因为没模型停下的索引要重新规划；改了索引的通道或排除的项目、视频也一样。
    models.catalog.onChange((bundleId) => {
      if (models.catalog.definitions().some((d) => d.bundleId === bundleId && d.capability === 'embed')) semantic.coordinator.schedule();
    });
    settings.store.onChange((changed) => {
      if ('semantic.folders' in changed) space.setFolders(settings.store.get('semantic.folders'));
      if ('semantic.channels' in changed || 'semantic.excludedProjects' in changed || 'semantic.excludedVideos' in changed) semantic.coordinator.schedule();
      if ('semantic.pauseOnBattery' in changed) semantic.coordinator.powerSettingChanged();
    });
    // 索引文件夹里的视频文件与图片不经内容索引（检索规格 §9.1）：首次扫描之后、Space 里这些文件变了（增删、被覆盖）时重新规划画面。
    let visualFiles = '';
    const planFiles = () => {
      const now = space.visualFiles().map((f) => `${f.entryId}:${f.revision}`).sort().join('\n');
      if (now === visualFiles) return;
      visualFiles = now;
      semantic.coordinator.schedule();
    };
    // 停止时不用退订：索引关了之后 `schedule` 什么也不做。
    space.subscribe(undefined, planFiles);
    void space.ready.then(planFiles).catch(() => {});
    // 上次被强杀留下的导出临时文件与打开便携包的暂存目录（§5.8）：首次扫描之后在后台清一次。
    void space.ready
      .then(() => sweepLeftovers({ jobs: () => models.jobs.list(), sourceRoots: () => space.sourceRoots(), log }))
      .catch((error) => log.warn('Leftover file cleanup failed', { error: String(error) }));
    // 产物库与缓存的后台清理（§5.1、§7.3）：Space 从账本补齐产物记录之后清一轮产物库，之后每次账本淘汰任务后再清；缓存每小时核一次大小。
    const storageGc = new StorageGc({
      jobs: models.jobs,
      spaceArtifacts,
      ready: space.ready,
      artifactSweepBlocked: retained.quarantined ? 'space-artifacts-quarantined' : null,
      cacheDir: home.cacheDir,
      cacheMaxBytes: () => settings.store.get('cache.maxSizeMiB') * 1024 * 1024,
      log: log.child('storage-gc'),
    });
    stops.add('storage-gc', () => storageGc.close(), null);
    storageGc.start();
    const videoTrash = new VideoTrash({
      space,
      videos,
      jobs: models.jobs,
      resolve: (target) => locateFileTarget(harness, space, target),
      log,
    });

    const info: RuntimeInfo = {
      instanceId,
      epoch: instanceId,
      runtimeVersion: RUNTIME_VERSION,
      protocolVersion: PROTOCOL_VERSION,
      home: home.root,
      projectsDir: home.projectsDir,
      logsDir: home.logsDir,
      pid: process.pid,
      startedAt: nowIso(),
      launchedBy: options.launchedBy ?? null,
      interfaceVersion: MCP_INTERFACE_VERSION,
      build: options.install?.build ?? null,
      entry: options.install?.entry ?? null,
    };
    // 空闲退出：先删发现文件再停（§2.2）：停任务与服务要一会儿，这期间来找 Runtime 的 CLI 看不到它、等它放开实例锁后另起一个，
    // 不会连上一个正在退出的。
    const idleExit = (onIdle: () => void): IdleExitOptions => ({
      minutes: () => settings.store.get('runtime.idleExitMinutes'),
      onIdle: () =>
        void removeDiscovery(home, instanceId)
          .catch(() => {})
          .finally(onIdle),
    });
    const activeJobs = () => models.jobs.list().filter((job) => !isTerminal(job.state)).length + Number(legacyUpgrade.active);
    const activeWork = (): ActiveWork => ({
      jobs: activeJobs(),
      tasks: harness.tasksSnapshot().tasks.filter((task) => task.status === 'running' || task.status === 'stopping').length,
      remote: remoteCalls(models.grants.store.inFlight(), () => models.jobs.list(), () => models.services.view()),
    });
    // 有没有人在用（§2.2）：`runtime.status` 报告它，CLI 拉起的按它空闲退出。
    const activity = new RuntimeActivity(
      {
        info,
        activeJobs,
        runningServices: () =>
          services.manager.list().flatMap((service) => (service.state === 'off' || service.state === 'error' ? [] : [service.serviceId])),
      },
      options.idleExit ? { ...options.idleExit, ...idleExit(options.idleExit.onIdle) } : null,
    );
    const token = crypto.randomBytes(32).toString('base64url');
    const handlerDeps = {
      harness,
      conversationVideoRoot: newVideoSource,
      mediaTools: { ffmpeg: async () => ({ command: process.env.BAOCUT_FFMPEG || 'ffmpeg', env: await toolEnv() }), ffprobe },
      semantic,
      setup,
      space,
      media,
      attachments,
      analysis,
      faces,
      spaceThumbnails: new SpaceThumbnails({
        catalog: space,
        analysis,
        assetFileAt: (dir, assetId, revision) => videos.assetFileAt(dir, assetId, revision),
        readContent: (dir) => videos.readContent(dir),
        log,
      }),
      videos,
      videoTrash,
      models,
      exports,
      library,
      nodes,
      initiator,
      settings,
      services,
      runtime: info,
      externalTools,
      git: projectGit,
      templates: new TemplateCatalog({
        builtinDir: options.templatesDir === undefined ? resolveBuiltinTemplatesDir() : options.templatesDir,
        userDir: path.join(home.root, 'templates'),
      }),
      stickers: stickerPacks,
      pets: new CodexPets({ online: onlineAssets, videos }),
      skills,
      skillInstaller,
      fonts,
      // 代码画面（§8）：界面的 `compositions.*` 与工具共用同一个服务与宿主。
      compositions,
      // 终端的目录视图（§3.5）：同一组工具里 `surfaces` 含 `cli` 的。
      catalog: tools.withView({ surface: 'cli' }),
      agentSkillsDir,
      globalBrandDir: home.root,
      agentSkillHome: home.root,
      activity,
      requestStop: options.requestStop ?? null,
      builds: options.sourceRoot ? () => runtimeBuilds(options.sourceRoot!) : null,
      legacyUpgrade,
      schedules,
      bot: botService,
      recordings,
      artifacts: openArtifacts,
      browser,
    };
    // Web 服务（§4.8）用同一组处理函数，只把媒体句柄换成它自己的（同源地址、要会话）；白名单在它的网关入口上。
    services.web.bind({
      runtime: info,
      handlers: createHandlers({
        ...handlerDeps,
        media: services.web.media,
      }),
      videoTarget: (videoId) => videoTargetOf(videos, space, videoId),
      sourceRoot: options.sourceRoot ?? null,
    });
    // 在场的用户（工具页的当场授权，§7.9）：这个网关上的桌面界面连接。CLI、智能体、浏览器与对外服务都不算。
    models.grants.setPresence((submitter) => submitter.kind === 'connection' && present.has(submitter.id));
    const gatewayHandlers = createHandlers(handlerDeps);
    sendScheduled = async (params) =>
      gatewayHandlers.methods['conversations.send'](params, { connectionId: 'local:schedules', kind: 'local', name: 'schedules' });
    const gateway = new Gateway({
      token,
      runtime: info,
      handlers: gatewayHandlers,
      log,
      allowedOrigins: options.allowedOrigins,
      http: (request, response) => {
        activity.touch();
        return (
          mcp.handle(request, response) ||
          attachments.handle(request, response) ||
          media.handle(request, response)
        );
      },
      onConnect: (principal) => {
        if (principal.kind === 'desktop') present.add(principal.connectionId);
        activity.connected(principal);
      },
      onRequest: (principal, method) => activity.requested(principal, method),
      // 协议版本不同、握不上手的一方据此判断能不能替换它（CLI 独立使用与发布 §4.3、`mismatchFacts`）。
      mismatchDetails: () => {
        const { activeJobs, connections } = activity.status();
        return { launchedBy: info.launchedBy, activeJobs, connections };
      },
      onDisconnect: (principal) => {
        activity.disconnected(principal);
        present.delete(principal.connectionId);
        videos.connectionClosed(principal.connectionId);
        recordings.connectionClosed(principal.connectionId);
        browser.hostGone(principal.connectionId);
      },
    });
    // 监听失败时网关自己收拾干净；登记在监听之前，是为了之后写发现文件失败时也关掉它。
    stops.add('gateway', () => gateway.close(), 'Stopping the gateway failed');
    // Bot 模式：先读入频道与任务，定时任务核对 `work-item` 目标时才看得到它们；定时任务起来之后再重启对账（§8.6）。
    // 停止时排在定时任务之前。
    await botService.load();
    await schedules.start();
    await botService.start();
    stops.add('bot', () => botService.stop(), 'Stopping bot mode failed');
    stops.add(
      'schedules',
      () => {
        schedules.stop();
        return scheduleStore.flush();
      },
      null,
    );
    const endpoint = await gateway.listen(options.host, options.port);
    media.setBaseUrl(endpoint.replace(/^ws:/, 'http:'));
    attachments.setBaseUrl(endpoint.replace(/^ws:/, 'http:'));
    grants.setEndpoint(`${endpoint.replace(/^ws:/, 'http:')}/mcp`);
    const discovery: RuntimeDiscovery = { ...info, endpoint, token };
    await writeDiscovery(home, discovery);
    stops.add('discovery', () => removeDiscovery(home, instanceId), null);
    // 开启随 Runtime 启动的对外服务：失败（端口被占用）只让那个服务进入 error，不影响 Runtime。
    await services.manager.restore();
    activity.start();
    stops.add('activity', () => activity.stop(), null);
    legacyUpgrade.start({
      models: models.services.store,
      nodes: initiator.store,
      isBusy: () => models.jobs.list().some((job) => !isTerminal(job.state)),
      refreshModels: () => models.services.refresh(),
      engine: options.engineHost !== undefined ? options.engineHost : resolveEngineHostCommand(),
      openProject: async (dir, name) => {
        const existed = harness.listProjects().some((project) => project.path === dir);
        const project = await harness.openProject(dir);
        if (!existed && typeof name === 'string' && name.trim()) {
          await harness.updateProject({ projectId: project.id, name: [...name.trim()].slice(0, 200).join('') });
        }
      },
      env: toolEnv,
    });
    log.info('Runtime ready', { instanceId, endpoint, home: home.root, launchedBy: info.launchedBy });
    // 桌面端拉起时，终端里的 `baocut` 若是 BaoCut 放的、还指向移动前的 App，改指向这一个；这个 Home 第一次由桌面端启动、
    // 那里还什么都没有时装上（CLI 独立使用与发布 §3.2）。首次安装在 Windows 上要改用户 PATH，放到后台，不拖慢启动。
    if (info.launchedBy === null) {
      const cliEntry = new CliEntryInstaller({ home: home.root });
      try {
        if (cliEntry.repair()) log.info('Command line entry repointed to this app');
      } catch (error) {
        log.warn('Command line entry repair failed', { error: String(error) });
      }
      void cliEntry.installOnFirstLaunch().then(
        (result) => {
          if (result === 'installed') log.info('Command line entry installed on first launch', { path: cliEntry.location() });
          else if (result === 'pathFailed') log.warn('Command line entry installed on first launch, but the user PATH was not updated', { path: cliEntry.location() });
          else if (result === 'present') log.info('Command line entry location already taken; first-launch install skipped', { path: cliEntry.location() });
        },
        (error: unknown) => log.warn('Command line entry first-launch install failed', { error: String(error) }),
      );
    }

    let closing: Promise<void> | null = null;
    const close = () =>
      (closing ??= (async () => {
        log.info('Runtime stopping');
        await stops.run();
        await releaseInstanceLock(home, instanceId).catch(() => {});
        log.info('Runtime stopped');
        await log.close();
      })());

    return {
      info,
      discovery,
      harness,
      space,
      videos,
      models,
      exports,
      library,
      nodes,
      initiator,
      settings,
      services,
      externalTools,
      fonts,
      recordings,
      log,
      activeWork,
      detach: (onIdle) =>
        activity.enableIdleExit({
          ...idleExit(onIdle),
          busy: ({ desktop, cli }) => {
            const work = activeWork();
            return desktop + cli > 0 || work.jobs + work.tasks > 0;
          },
        }),
      close,
    };
  } catch (error) {
    log.error('Runtime failed to start', { error: String(error) });
    harnessFailed(error);
    await stops.run();
    await releaseInstanceLock(home, instanceId).catch(() => {});
    await log.close().catch(() => {});
    throw error;
  }
}

/**
 * 取消一个会话的智能体提交、还在排队或运行的 Job（§7.4 主停止的第 2 步），走与 `jobs.cancel` 相同的路径。
 * 不等运行中的 Provider 停下，只等引擎确认停止屏障（至多 `BARRIER_ACK_MS`）：兑现时这些 Job 不会再写进视频。
 * 兑现为发出取消的个数。已经结束的 Job 与结果不受影响。
 */
async function cancelAgentJobs(jobs: JobManager, conversationId: Id): Promise<number> {
  const pending = jobs
    .list()
    .filter(
      (job) => job.submitter.kind === 'agent' && job.submitter.id === conversationId && (job.state === 'queued' || job.state === 'running'),
    );
  const barriers = pending.map((job) => jobs.cancelWrites(job.jobId).catch(() => false));
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, BARRIER_ACK_MS);
    timer.unref?.();
  });
  await Promise.race([Promise.all(barriers), timeout]);
  clearTimeout(timer);
  return pending.length;
}

/** 主停止等引擎确认停止屏障的上限：引擎卡住时不拖住停止（之后到的提交仍有 Node 侧的屏障）。 */
const BARRIER_ACK_MS = 5_000;
