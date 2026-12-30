import type { BotRpcMethods } from './bot-methods.ts';
import type { BrowserRpcMethods } from './browser.ts';
import type { BotAgents, UserMessageVia, WorkItemTemplate } from './bot.ts';
import type { AccessMode, AgentMode, PendingApproval, PendingApprovalDecision } from './access.ts';
import type { MessageRef } from './message-ref.ts';
import type { Schedule, ScheduleCadence, ScheduleFireOutcome, ScheduleTarget } from './schedule.ts';
import type {
  AgentPolicy,
  AgentPreferences,
  AgentSetupAction,
  AgentSetupRun,
  AgentQuestionAnswers,
  ApprovalDecision,
  AttachmentRef,
  Autonomy,
  Conversation,
  SpaceReadScope,
  DriverId,
  DriverInfo,
  DriverInstallOption,
  EditorContext,
  ForkVideoOption,
  ImportableSession,
  Id,
  Project,
  RuntimeInfo,
  RuntimeStatus,
  SpaceEntry,
  SpaceEntryKind,
  TaskStatus,
  VideoDeriveParams,
  VideoDeriveResult,
  VideoShotsParams,
  VideoShotsResult,
  TimelineItem,
} from './domain.ts';
import type { ConversationPage, ConversationSearch, ConversationSnapshot, DirectorySnapshot, SequencedEvent, Topic } from './events.ts';
import type { ExportCreateRequest, ExportRenderTextRequest, ExportRenderTextResult } from './exports.ts';
import type {
  GenerateImageRequest,
  GenerateMusicRequest,
  GenerateTextRequest,
  JobReconcileDecision,
  JobRecord,
  JobState,
  SynthesizeSpeechRequest,
  TranscribeRequest,
} from './jobs.ts';
import type { ApprovalGrantChoice, Grant, GrantCreateParams, GrantRevokeResult, GrantUpdateParams, GrantUsageReport } from './grants.ts';
import type { ApplySpeakersParams, PipelineInfo } from './pipelines.ts';
import type {
  CheckDefinition,
  CheckOutcome,
  CheckResult,
  TaskContract,
  TaskContractInput,
  TaskContractPatch,
  TaskContractView,
} from './tasks.ts';
import type { ResourcesSnapshot } from './resources.ts';
import type { CookieBrowserInfo, FullDiskAccess, ExternalToolInstallResult, ExternalToolStatus, ExternalToolUpdateResult } from './external-tools.ts';
import type { ProjectGitCommitResult, ProjectGitStatus } from './project-git.ts';
import type {
  DownloadedFontFace,
  FontDownloadErrorCode,
  FontDownloadResult,
  FontFaceStyle,
  FontRemoveResult,
  FontSampleResult,
  FontsCatalogueParams,
  FontsCatalogueResult,
  FontsUsageResult,
} from './fonts.ts';
import type { ListenHeard, ListenModel, ListenState, RecordingSources, RecordingStartParams, RecordingSummary } from './recordings.ts';
import type { ToolCandidatesParams, ToolCandidatesResult, ToolInspectInputsParams, ToolInspectInputsResult, ToolsListResult } from './tool-catalogue.ts';
import type {
  AgentSkillInstallMode,
  AgentSkillStatus,
  CliEntryStatus,
  AgentSkillTarget,
  CatalogAgentSkill,
  CatalogCallParams,
  CatalogCallResult,
  CatalogListResult,
} from './catalog.ts';
import type { UsageReport, UsageRequest } from './usage.ts';
import type {
  AddProviderAccountRequest,
  ArrangeProviderAccountsRequest,
  LinkProviderAccountsRequest,
  LinkProviderAccountsResult,
  ConfigureProviderRequest,
  UpdateProviderAccountRequest,
  ModelBundleStatus,
  ModelWorkerBackend,
  ModelCapabilitiesView,
  ModelInstallResult,
  ModelInstallBatchParams,
  ModelInstallBatchResult,
  ModelRemoveResult,
  ModelAddParams,
  AudioCppAddableFamily,
  ModelRef,
  ModelsDirChangeResult,
  ModelsDirInfo,
  ModelsDirInspection,
  ModelsDirMode,
  ModelServiceCapability,
  ProviderRefreshStatus,
  ProviderView,
  SetCapabilityParametersRequest,
  TextCapabilityParameters,
} from './models.ts';
import type { StickerApplyParams, StickerApplyResult, StickerHandleParams } from './sticker-packs.ts';
import type { PetApplyParams, PetApplyResult, PetHandleParams } from './pets.ts';
import type {
  LibraryApplyParams,
  LibraryApplyResult,
  LibraryEntry,
  LibraryEntryRef,
  LibraryEntrySummary,
  LibraryExportResult,
  LibraryName,
  LibraryPutParams,
  LibrarySetSelectionParams,
  LibrarySetSelectionResult,
  VideoLibrarySelection,
  VoiceCloneCreateParams,
  VoiceCloneRemoveParams,
  VoiceCloneRemoveResult,
  VoiceLinkParams,
  VoiceUnlinkParams,
} from './library.ts';
import type { DiscoveredNode, PairedNode, ShareStartParams, ShareStatus } from './nodes.ts';
import type {
  CompositionImportParams,
  CompositionBakeParams,
  CompositionBakeResult,
  CompositionImportResult,
  CompositionPreviewParams,
  CompositionPreviewResult,
} from './code-bundle.ts';
import type { TemplateDetail, TemplateListResult, TemplateSendRef } from './template.ts';
import type {
  ProjectBrandDetail,
  ProjectBrandSummary,
  SkillChangeResult,
  SkillDetail,
  SkillFileChange,
  SkillFileContent,
  SkillInstallResult,
  SkillListResult,
  SkillPackageInspection,
  SkillPackagePick,
  SkillRemoveResult,
  SkillSendRef,
  SkillVersionsResult,
} from './skill.ts';
import type {
  SpaceContinueResult,
  SpaceListParams,
  SpaceListResult,
  SpaceOpenForEditResult,
  SpacePurgeResult,
  SpaceRebuildResult,
  SpaceSearchParams,
  SpaceSearchResult,
  SpaceThumbnail,
  SpaceHitMomentsParams,
  SpaceHitMomentsResult,
  VideoDeleteResult,
  VideoRestoreResult,
} from './space.ts';
import type {
  SemanticIndexBuildParams,
  SemanticIndexBuildResult,
  SemanticIndexControlParams,
  SemanticIndexControlResult,
  SemanticFolderStatus,
  SemanticIndexDir,
  SemanticIndexSetDirParams,
  SemanticIndexStatus,
  SemanticIndexStatusParams,
  SemanticResolveParams,
  SemanticResolveResult,
  SpaceCitationsResult,
  SpaceFolderAddParams,
  SpaceFolderParams,
  SpaceRelevantChunksParams,
  SpaceRelatedVideosParams,
  SpaceRelatedVideosResult,
  EditCandidatesParams,
  GlossaryCandidatesResult,
  RetakeCandidatesResult,
  SpaceRelevantChunksResult,
  SpaceSearchV2Params,
  SpaceSearchV2Result,
} from './semantic.ts';
import type { SettingInputValues, SettingKey, SettingsSnapshot, SettingsView } from './settings.ts';
import type {
  McpConnectionInfo,
  ModelApiAlias,
  ModelApiConnectionInfo,
  ServiceApprovalDecision,
  ServiceClient,
  ServiceConfigureParams,
  ServiceId,
  ServiceStatus,
} from './services.ts';
import type { WebAccessLink, WebReviewLink, WebSession } from './web.ts';
import type { LegacyImportAnswer, LegacyImportRetry, LegacyImportSetSkipped, LegacyImportSnapshot } from './legacy-import.ts';
import type { ArtifactOpenResult } from './artifacts.ts';
import type { Seq } from './domain.ts';
import type { PlaybackCodec } from './limits.ts';
import type {
  DocumentContent,
  EditOperation,
  HistoryEntry,
  VideoSnapshotStatus,
  VideoVersionList,
  VideoVersionText,
  MissingAsset,
  VideoRef,
  VideoTopicSnapshot,
  Rate,
  Revision,
  TransactionReceipt,
  UndoState,
  UndoTarget,
  VideoAnnotation,
} from './video.ts';

/**
 * 公共方法表（架构设计 §4.1）。界面、CLI 与外部智能体发同一组请求。
 *
 * 规则：
 * - 公共请求不携带 `actor` 或任何信任标记；身份由 Runtime 从已认证的连接构造（§4.2）。
 * - 会产生副作用的命令带 `commandId`，同一个 key 重试返回同一份结果。
 */
export interface RpcMethods extends BotRpcMethods, BrowserRpcMethods {
  'runtime.info': { params: Record<string, never>; result: RuntimeInfo };
  /** 连接、任务与空闲退出（架构设计 §2.2）：只给 `cli` 与 `desktop` 连接，其余 `forbidden`。 */
  'runtime.status': { params: Record<string, never>; result: RuntimeStatus };
  /**
   * 请 CLI 拉起的 Runtime 停下（`baocut runtime stop`，架构设计 §2.2）：只给 `cli` 连接；不是 CLI 拉起的 `forbidden`
   * （`details.code: 'RUNTIME_NOT_OWNED'`），有桌面端连着时 `conflict`（`RUNTIME_IN_USE`）。响应先回，随后按停止顺序收尾。
   */
  'runtime.stop': { params: Record<string, never>; result: { stopping: true } };
  /**
   * Runtime 所在主机的平台与 macOS 的完全磁盘访问权限（架构设计 §12.11）：`fullDiskAccess` 只有 macOS 主机有，每次重新探测。
   * 界面据此显示授权卡与设置 › 隐私与权限的那一行；不在 Web 服务的白名单里。
   */
  'runtime.access': { params: Record<string, never>; result: { platform: string; fullDiskAccess?: FullDiskAccess } };
  /** 旧版项目的导入询问与这次启动里的导入（架构设计 §2.7）：与 `legacy-import` 主题的快照相同。不在 Web 服务的白名单里。 */
  'legacyImport.get': { params: Record<string, never>; result: LegacyImportSnapshot };
  /**
   * 回答导入询问：`import` 记下目录并开始在后台导入，`never` 记下以后不再导入。`promptId` 不是正在等的询问时 `not-found`；
   * `directory` 不是绝对路径、落在旧版或 Runtime 自己的数据目录里、建不了或写不了时 `invalid-request`。
   */
  'legacyImport.answer': { params: LegacyImportAnswer; result: Record<string, never> };
  /**
   * 重新导入没导入的旧版项目（`paths` 缺省 = 全部没导入的；点名的跳过项也重新导入，清掉跳过的记录）。其他任务在跑时先排队等。
   * 没有这次的导入、或没有可以重试的时 `queued: 0`。只给桌面界面与 CLI（`forbidden`）。
   */
  'legacyImport.retry': { params: LegacyImportRetry; result: { queued: number } };
  /**
   * 跳过没导入的项目：记下，以后不再自动导入；`skipped: false` 撤销跳过。`changed` 是改了的个数（不在这次导入里、
   * 或状态不对的路径忽略）。只给桌面界面与 CLI（`forbidden`）。
   */
  'legacyImport.setSkipped': { params: LegacyImportSetSkipped; result: { changed: number } };

  /** Agent 列表与偏好（设置 › Agent 提供方）。探测结果短时缓存。 */
  'agents.list': { params: Record<string, never>; result: AgentsView };
  /** 「重新检测」：不用缓存，重新探测安装、版本、登录，并刷新模型表。 */
  'agents.detect': { params: { driverId?: DriverId }; result: AgentsView };
  /** 启用或停用一个 Agent，设它的默认模型与强度，或手动指定可执行文件（null 取消指定）。 */
  'agents.configure': {
    params: {
      driverId: DriverId;
      enabled?: boolean;
      defaultModel?: string | null;
      defaultEffort?: string | null;
      executable?: string | null;
    };
    result: AgentsView;
  };
  /** 新会话默认用哪个 Agent：写偏好设置 `agent.defaultDriver`（架构设计 §3.11、§5.10）。 */
  'agents.setDefault': { params: { driverId: DriverId }; result: AgentsView };
  /**
   * 添加一个说 ACP 的智能体（架构设计 §3.11）：存进 `store/agent-providers.json`，立即注册成 Driver 并在后台探测。
   * `id` 不得与内置的或已添加的重名（重名 `conflict`，`details.code: 'AGENT_PROVIDER_EXISTS'`）；同一个 `commandId` 重试返回同一结果。
   * 浏览器与对外服务不能调用：它决定这台机器上运行什么命令。
   */
  'agents.addProvider': {
    params: { id: DriverId; name: string; command: string[]; env?: Record<string, string>; commandId?: Id };
    result: AgentsView;
  };
  /**
   * 移除一个用户添加的智能体：注销 Driver，一并删掉它的探测缓存、Agent 偏好里它的条目；偏好设置 `agent.defaultDriver` 指向它时清空。
   * 正在用它的任务以失败结束，之后这些会话发送时以 `driver-unavailable` 拒绝。内置的不能移除（`invalid-request`，
   * `details.code: 'AGENT_PROVIDER_BUILTIN'`，用 `agents.configure` 停用）；没有这个 id 为 `not-found`。
   */
  'agents.removeProvider': { params: { id: DriverId }; result: AgentsView };
  /** 放行策略、模型表自动更新这类偏好。 */
  'agents.updatePreferences': {
    params: { policy?: Partial<AgentPolicy>; modelAutoUpdate?: boolean };
    result: AgentsView;
  };
  /** 移除一条「总是允许」规则。不存在时原样返回。 */
  'agents.removeRule': { params: { rule: string }; result: AgentsView };
  /**
   * 处理会话里的一条审批（与 `approvals.respond` 是同一个实现）。`accept-for-session` 在这个任务里不再问同一种动作，`accept-always` 另存一条规则。
   * 方案（`plan`）只收 `accept` 与 `decline`：`accept` 时会话先切到 `accessMode`（不给时为 `autoAcceptEdits`，架构设计 §3.12「批准方案」）。
   * 别的种类给了 `accessMode` 以 `invalid-request` 拒绝。
   */
  'agents.respondToApproval': {
    params: { conversationId: Id; approvalId: Id; decision: ApprovalDecision; accessMode?: AccessMode };
    result: { status: 'accepted' | 'declined' | 'already-resolved' };
  };
  /**
   * 回答会话里的一道提问（`ApprovalRequest` 的 `question`，架构设计 §3.12「提问」）：`answers` 按题号给，每题都要有；
   * 单选题恰好一项，不允许「其他」的题只能是选项名。不合的以 `invalid-request` 拒绝，问题保持待回答。
   * 拒绝回答用 `agents.respondToApproval` 的 `decline`。
   */
  'agents.answerQuestion': {
    params: { conversationId: Id; approvalId: Id; answers: AgentQuestionAnswers };
    result: { status: 'answered' | 'already-resolved' };
  };
  /**
   * 本机能导入的外部会话（产品设计 §3.1「导入外部会话」）：Runtime 所在那台电脑上装了的 Claude Code 与 Codex 各自留下的会话，
   * 最近用过的在前，每家最多 200 条。`sources` 是找到的那几家（按 Agent 列表的顺序）。给了 `projectId` 时只列工作目录就是那个项目目录的。
   * 浏览器与对外服务不能调用：它读的是这台电脑上别的程序的记录。
   */
  'agents.listImportable': { params: { projectId?: Id }; result: { sources: DriverId[]; sessions: ImportableSession[] } };
  /**
   * 导入一条外部会话：复制它的记录（每一轮一个已完成的任务，工具步骤只有标题；超出上限时只复制最近的，架构设计 §3.4），
   * 末尾一条 `imported` 提示，之后用原生会话的恢复句柄接着跑，Agent 固定是来源那一家。工作目录已是项目时落进那个项目；
   * 不是时 `adopt` 为 true 就把目录登记成项目（同 `projects.open`），否则作为无项目会话，工作目录仍是原目录。
   * 目录不在了或没有目录时 `not-found`。已经导入过的返回原来那条（不重复导入）；同一个 `commandId` 重发回同一条。
   * 浏览器与对外服务不能调用。
   */
  'agents.importSession': {
    params: { driverId: DriverId; nativeId: string; adopt: boolean; commandId: Id };
    result: { conversation: Conversation };
  };
  /** 次级操作：只停当前模型回合（D04），待处理的审批按取消处理。主停止按钮走 `tasks.stop`。 */
  'agents.interrupt': {
    params: { conversationId: Id };
    result: { status: 'requested' | 'no-active-turn' };
  };
  /**
   * 在应用内运行一个 Agent 的安装或升级命令（架构设计 §12.9）。调用方先让用户确认将要执行的完整命令。
   *
   * - 参数里没有命令：Runtime 从当前探测结果里按 `kind` 取 `install[].command`（安装）或 `upgrade`（升级）；
   *   没有这种方式时 `invalid-request`。`script` 类（从网络下载并运行脚本）一律 `invalid-request`，只能复制或 `agents.openTerminal`。
   * - 不提权、不读输入：stdin 关闭，要密码的命令会直接失败，界面提示改在终端里运行。
   * - 同一个 Agent 已经有一次在运行时 `busy`；同一个 `commandId` 重试返回同一次运行。
   * - 输出与状态经 `agent-setup` 主题送达；结束后 Runtime 重新探测这个 Agent，再送出终态。
   */
  'agents.runSetup': {
    params: { driverId: DriverId; action: AgentSetupAction; kind: DriverInstallOption['kind']; commandId: Id };
    result: { run: AgentSetupRun };
  };
  /** 停止一次还在运行的 `agents.runSetup`。已经做了的部分不回退。不认识的 `runId` 为 `not-found`。 */
  'agents.cancelSetup': {
    params: { runId: Id };
    result: { status: 'requested' | 'not-running' };
  };
  /**
   * 打开系统终端，在里面运行登录、安装或升级命令（架构设计 §12.9：要密码、要管理员权限的交给系统终端）。
   * 命令同样从探测结果里取：`login` 用 `loginCommand`，`install` / `upgrade` 必须给 `kind`（`script` 类也可以）。
   * 找不到对应的命令时 `invalid-request`。这个平台上打不开终端时返回 `unsupported`，调用方退回复制 `command`。
   * Runtime 只负责打开终端，不知道命令在终端里的结果；之后由界面「重新检测」。
   */
  'agents.openTerminal': {
    params: { driverId: DriverId; action: 'login' | AgentSetupAction; kind?: DriverInstallOption['kind'] };
    result: { status: 'opened' | 'unsupported'; command: string };
  };

  'projects.list': { params: Record<string, never>; result: { projects: Project[] } };
  /**
   * 把一个已有目录登记为项目（架构设计 §5.1）。项目的标识在目录里的 `.bcut/project.json`，没有时写入：
   * 同一个目录重复打开、移动或改名之后打开，都返回同一个项目；复制出来的目录得到新的项目。
   * 目录不可写而需要写入标记时以 `forbidden` 拒绝（`details.code: 'PROJECT_DIR_READ_ONLY'`）；
   * 标记的版本比这个 Runtime 新时以 `conflict` 拒绝（`details.code: 'PROJECT_MARKER_UNSUPPORTED'`），不改写它。
   */
  'projects.open': { params: { path: string }; result: { project: Project } };
  /** 在 `RuntimeInfo.projectsDir` 下新建一个目录、写入项目标记并登记为项目；重名自动加序号。 */
  'projects.create': { params: { name?: string; commandId?: Id }; result: { project: Project } };
  /** 改显示名、置顶、归档。只改登记，不动目录。 */
  'projects.update': {
    params: { projectId: Id; name?: string; pinned?: boolean; archived?: boolean };
    result: { project: Project };
  };
  /**
   * 从 BaoCut 移除项目（架构设计 §5.1）：删掉登记与它的会话（运行中的任务先停下），目录与里面的视频、素材、文件都留在磁盘上。
   * 之后从原目录再打开（`projects.open`），按标记认回同一个 `projectId`，会话不回来。项目里还有视频被别处开着时以 `conflict`
   * 拒绝（`details.code: 'VIDEO_IN_USE'`，`details.videos` 是相对项目目录的路径），什么都不动。`conversations` 是一并删除的会话数。
   */
  'projects.remove': { params: { projectId: Id }; result: { removed: true; conversations: number } };
  // git 桥（版本记录设计 §5、架构设计 §5.12）
  /**
   * 项目的 git 状态：在不在仓库里、能不能提交、暂停的原因（`locked`、`repo-state`、`local-config`）与这次运行期间最后一次提交或失败。
   * 只运行不读工作区文件内容的 git 命令。Web 连接不给本机路径与本地配置的条目。
   */
  'projects.git.status': { params: { projectId: Id }; result: { status: ProjectGitStatus } };
  /**
   * 「提交到 git」：先把项目里打开着的视频的快照写掉，再只提交 BaoCut 的路径（各视频的 `.bcut-snapshot/` 不含 `history/`，与
   * `blobs/` 里不超过 `versions.git.maxFileMiB` 或已用 Git LFS 跟踪、且没被用户忽略的条目）：`git add` 之后 `git commit --only`，
   * 用户已暂存的其他改动原样留着。`message` 是提交说明的标题与正文，不给时按版本的摘要生成；尾注 `BaoCut-Video` 总是加上。
   * 没有改动时 `committed: false`。找不到 git 或项目不在仓库里时 `conflict`（`GIT_UNAVAILABLE`，`details.reason`：`missing`、
   * `not-repo`）；暂停时 `conflict`（`GIT_PAUSED`，`details.reason` 与 `details.status`）；`index.lock` 每 2 秒重试、最多 5 次。
   */
  'projects.git.commit': { params: { projectId: Id; message?: string }; result: ProjectGitCommitResult };
  /**
   * 在项目目录「初始化 git」（`git init`），并写入 `info/*` 的块。用户主目录、系统的标准用户文件夹、卷或盘符的根、已经在仓库里时
   * `invalid-request`（`GIT_INIT_REFUSED`，`details.reason`）。只给桌面界面与 CLI 连接，其余 `forbidden`。
   */
  'projects.git.init': { params: { projectId: Id }; result: { status: ProjectGitStatus } };
  /**
   * 允许这个仓库本地配置里的过滤器与包含（§5.4）：`digest` 是用户看过的那组条目的摘要（`status.pause.localConfig.digest`），
   * 与此刻的不同时 `conflict`（`GIT_PAUSED`，`details.reason: 'local-config'`，带此刻的状态）。启用记在这台电脑的 Runtime Home 里。
   * 只给桌面界面与 CLI 连接，其余 `forbidden`。
   */
  'projects.git.allowLocalConfig': { params: { projectId: Id; digest: string }; result: { status: ProjectGitStatus } };
  /**
   * 列出会话所在目录（属于项目时是项目目录，否则是会话的工作目录）里的文件（架构设计 §11.2）。
   * 不给 `query` 时列 `dir`（相对根目录，默认根目录）这一层；给了就在 `dir` 下按名字递归查找。
   * 跳过隐藏文件与依赖目录；指出根目录的符号链接不列。读文件内容走 `media.resolve` 的 `{ conversationId, path }`。
   */
  'projects.files.list': {
    params: { conversationId: Id; dir?: string; query?: string; limit?: number };
    result: ProjectFilesList;
  };
  /**
   * 在同一个根目录（项目目录，或不属于项目的会话的工作目录；给 `projectId` 时是项目目录）里新建一个文件并写入 UTF-8 文本
   * （新标签页起始页的「新建网页」，产品设计 §3.3）。`dir` 相对根目录、默认根目录，解析符号链接后仍须在根目录内，
   * 不能是隐藏目录、依赖目录或视频目录（及其里面）；`name` 只取最后一段，拒绝空名、`.`、`..` 与以 `.` 开头的名字。
   * 独占创建，不覆盖：重名时依次试 `名字 2.扩展名`、`名字 3.扩展名`……。返回新文件的定位与条目：属于项目时是
   * `{ projectId, path }`，否则是 `{ conversationId, path }`。
   */
  'projects.files.create': {
    params: ({ conversationId: Id } | { projectId: Id }) & { name: string; content: string; dir?: string };
    result: { target: FileTarget; entry: ProjectFileEntry };
  };

  'conversations.list': { params: Record<string, never>; result: DirectorySnapshot };
  /**
   * 新建会话。没给的 Agent、模型、强度取偏好里的默认（`agent.defaultDriver`、那个 Agent 的默认模型与强度），
   * 建好之后固定在会话上，改偏好不影响已有会话（架构设计 §3.11）。`accessMode` 没给（或 null）时会话跟随
   * `agent.defaultAccessMode`（§3.12），给了等于建好后切换一次（接受旧值）。
   * `folderOf`：新会话用这条会话的工作目录（从一部不属于项目的视频发起新会话时，新会话要能打开它与它旁边的文件，§3.10）；
   * 那条会话属于项目时新会话就建在那个项目里，`projectId` 不看。
   * `spaceReadScope`：用户给这条会话放宽的只读检索范围（`Conversation.spaceReadScope`）。
   */
  'conversations.create': {
    params: {
      projectId?: Id | null;
      folderOf?: Id;
      spaceReadScope?: SpaceReadScope;
      title?: string;
      commandId?: Id;
      driverId?: DriverId;
      model?: string | null;
      effort?: string | null;
      accessMode?: AgentMode | Autonomy | null;
    };
    result: { conversation: Conversation };
  };
  /** `tail`：只要最近几个回合（`ConversationSnapshot.offset` 标出切口），长的工具输出不带（`outputOmitted`）；不给时整份。 */
  'conversations.get': {
    params: { conversationId: Id; tail?: number };
    result: ConversationSnapshot & { seq: Seq };
  };
  /**
   * 往前翻一页：记录里 `before` 之前最近 `turns` 个回合（默认 `CONVERSATION_TAIL_TURNS`），切口对齐回合开头。
   * `before` 是客户端已载入那一段的起点（快照或上一页的 `offset`）；为 0 时返回空页。
   */
  'conversations.page': {
    params: { conversationId: Id; before: number; turns?: number };
    result: ConversationPage;
  };
  /** 会话里的一条完整条目：快照与翻页里没带输出的工具步骤（`outputOmitted`），展开时取。没有这一条时 `not-found`。 */
  'conversations.getItem': { params: { conversationId: Id; itemId: Id }; result: { item: TimelineItem } };
  /**
   * 在会话中查找（产品设计 §3.2.2）：用户消息与回复正文里不分大小写的纯文本命中，步骤与工具输出不查。查整条记录，
   * 不管客户端载入了多少；命中在已载入那一段之前时客户端按 `index` 往前翻页。
   */
  'conversations.search': { params: { conversationId: Id; query: string }; result: ConversationSearch };
  /**
   * 改标题、置顶、归档、Agent、模型、强度、访问模式。归档只影响列表显示，不取消任务（产品设计 §2.3）。
   * 模型、强度随时可改，下一轮生效。Agent 只能在会话还没有任务时换，之后换会得到 `conflict`。
   * `accessMode` 切换会话的模式（架构设计 §3.12）：对之后的动作立即生效（任务进行中也是），在会话里记一条提示；
   * 接受旧值（`controlled`、`authorized`），`null` 表示回到跟随 `agent.defaultAccessMode`。`pendingReferences: null` 去掉还没发出的
   * Space 条目引用（`space.continueInConversation`）。
   */
  'conversations.update': {
    params: {
      conversationId: Id;
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      driverId?: DriverId;
      model?: string | null;
      effort?: string | null;
      accessMode?: AgentMode | Autonomy | null;
      pendingReferences?: null;
      /** 收回放宽的只读检索范围（只能收回，不能放宽）。 */
      spaceReadScope?: null;
    };
    result: { conversation: Conversation };
  };
  /** 用户看过了：清掉「已完成未读」。 */
  'conversations.markRead': { params: { conversationId: Id }; result: { conversation: Conversation } };
  /**
   * 侧栏的「标为未读」（产品设计 §3.1）：给做完且看过的会话重新挂上「已完成未读」，不改最近活动、不发提醒。只给空闲的会话：
   * 进行中、等待与失败各有自己的状态，以 `invalid-request` 拒绝。
   */
  'conversations.markUnread': { params: { conversationId: Id }; result: { conversation: Conversation } };
  /** 只删除 Runtime Store 里的会话记录，不删项目目录里的任何文件（架构设计 §3.10）。 */
  'conversations.delete': { params: { conversationId: Id }; result: { deleted: true } };
  /**
   * 从一个已经结束的回合分叉（产品设计 §3.2.2「分叉」）：在同一个项目（无项目会话用同一个文件夹，同 `folderOf`）里新开一条会话，
   * Agent、模型、推理强度与访问模式同原会话，标题后面加「（分叉）」，顶上一条带 `fork`（`ForkNote`）的提示。不分叉 Agent 的原生会话：
   * 截至那一轮的用户消息与回复包成 `<baocut-fork-history>`，新会话第一次交给智能体时放在用户消息前面（架构设计 §3.4）。
   * `taskId` 是那一轮的任务；没有时 `not-found`，还在跑或在停时 `conflict`。`restoreVideos`：分叉之后把这些视频回到那一轮结束前的最后一版
   * （`conversations.forkVideos` 里 `state: 'ok'` 的），回到本身记成新的一版；此刻回不去的跳过，`restored` 是回成了几部。
   * 同一个 `commandId` 重发回同一条会话与同一个结果，视频不再回一次。
   */
  'conversations.fork': {
    params: { conversationId: Id; taskId: Id; commandId: Id; restoreVideos?: Id[] };
    result: { conversation: Conversation; restored: number };
  };
  /**
   * 分叉时能「回到那时」的视频（`ForkVideoOption`）：这条会话改过或建过的项目视频里，那一轮结束之后又有改动的，按最后一次改动排，新的在前。
   * 没有时是空列表；无项目会话的视频没有版本记录，不列。
   */
  'conversations.forkVideos': { params: { conversationId: Id; taskId: Id }; result: { videos: ForkVideoOption[] } };
  /**
   * 发送一条用户消息，建立任务并启动一个回合。`context`：编辑器里打开的视频与选区，交给智能体作为上下文。
   * `accessMode`（旧名 `autonomy`，两个都给时以 `accessMode` 为准）与会话当前的模式不同时，等于先切换会话的模式（§3.12）；
   * 都不给时用会话的模式，会话没有切换过时用 `agent.defaultAccessMode`。
   * `attachments`：`attachments.prepare` 拿到、已经上传完的图片。会话还有任务在跑时得到 `busy`
   * （界面把消息排进队列，等任务结束再发，或用 `conversations.steer` 插进当前回合）。
   * 任务合同（架构设计 §3.2）随任务建立：`contract` 给出的部分照用，其余按默认（范围来自 `context`、`autonomy` 是此刻的模式）。
   * `template`：挂上的场景模板（模板包规范 §5.2）。Runtime 读目录里当前的模板，把简报引导前言、`prompt.md` 正文与素材清单
   * 附在交给智能体的文字后面；会话里的消息仍是 `text`，另带一个模板标记。没有这个模板时 `not-found`（`TEMPLATE_NOT_FOUND`）；
   * 作品示例（`kind: 'example'`）的正文本来就是用户输入，`invalid-request`（`TEMPLATE_NOT_SCENE`）；`assets` 里有清单没登记的路径时
   * `invalid-request`（`TEMPLATE_FILE_NOT_FOUND`）。
   * `skills`：点选的 skill（架构设计 §3.8），按挂上的顺序，开着的、关着的都可以；`skill` 是只点一个时的旧写法，两个都给时 `skill`
   * 排在最前，重复的 id 只算第一次（`sendSkillRefs`）。Runtime 读目录里当前的 `SKILL.md`，每个 skill 把正文与「同目录还有哪些文件、
   * 用 `skills_read` 取」包成一段，按顺序附在交给智能体的文字后面（在模板段之后）；消息上按同样的顺序带 skill 标记。
   * 有一个不存在时整条 `not-found`（`SKILL_NOT_FOUND`）。
   * `videoAnnotations`：编辑器预览画面上加进草稿的标注（产品设计 §3.2.3「视频标注」），最多 `VIDEO_ANNOTATION_LIMITS.perMessage` 条。
   * 每部视频一段 `<baocut-video-annotations video="…" revision="…">`，附在交给智能体的文字最后；同一帧的几条并成一条（`groupVideoAnnotationsByFrame`），
   * 编号各自从 1 起，同一部视频标了两帧以上时段末另给 `candidateBoundsMs`；视频找不到时同样整条 `not-found`，`revision` 落后于当前版本时不拒绝。
   */
  'conversations.send': {
    params: {
      conversationId: Id;
      text: string;
      commandId: Id;
      accessMode?: AgentMode | Autonomy;
      autonomy?: AgentMode | Autonomy;
      context?: EditorContext;
      attachments?: Id[];
      contract?: TaskContractInput;
      template?: TemplateSendRef;
      skill?: SkillSendRef;
      skills?: SkillSendRef[];
      /** 只这一条不带品牌设定：项目的与全局的 `BRAND.md` 都不带（架构设计 §3.8「项目品牌与全局品牌」）。 */
      skipProjectBrand?: boolean;
      videoAnnotations?: VideoAnnotation[];
      /** Bot 模式：消息的来源（亲手打、点提示、点表情、在通知里答）；缺省为亲手打。 */
      via?: UserMessageVia;
      /** 点的提示（`via: 'suggestion'`）：Runtime 核验它还开着，否则 `conflict`（`STALE_SUGGESTION`）。 */
      suggestionChipId?: Id;
      /** 回复的线程卡（`work-item-ref` 条目）。 */
      replyToItemId?: Id;
      /** Bot 模式：随这条消息选的本机文件与文件夹，绝对路径，最多 `MAX_LOCAL_PATHS_PER_MESSAGE` 个。别的会话忽略。 */
      localPaths?: string[];
      /** 用户在「添加 bot」页给想要的新 bot 选的 Agent、模型与强度：记在这条消息引出的提议卡上（docs/design/bots §11.4）。 */
      newBotAgents?: BotAgents;
    };
    result: { taskId: Id };
  };
  /**
   * 把一条消息插进正在运行的回合（Agent 支持时）。不支持或没有运行中的回合时如实返回，由界面决定排队还是先停再发。
   * `videoAnnotations` 与 `conversations.send` 的相同。
   */
  'conversations.steer': {
    params: {
      conversationId: Id;
      text: string;
      commandId: Id;
      attachments?: Id[];
      videoAnnotations?: VideoAnnotation[];
      /** 与 `conversations.send` 的相同。 */
      localPaths?: string[];
    };
    result: { status: 'steered' | 'unsupported' | 'no-active-turn' };
  };

  /**
   * 登记要随消息发送的图片或普通文件，拿到一次性的上传地址（媒体通道同一端口，`PUT` 原始字节，Content-Type 与声明一致）。
   * 大小、格式按 `MAX_ATTACHMENT_BYTES` 与 `ATTACHMENT_UPLOAD_MIME_TYPES` 检查；上传完成前发送会得到 `invalid-params`。
   * 地址一段时间不用就失效。
   */
  'attachments.prepare': {
    params: { fileName: string; mimeType: string; size: number };
    result: { attachment: AttachmentRef; uploadUrl: string };
  };

  /** 主停止（D04）：先禁止新的调用与自动批准，待处理的审批按取消处理，再请求中断回合。 */
  'tasks.stop': { params: { taskId: Id }; result: { status: TaskStatus } };
  /**
   * 停掉智能体放在后台的一项（`Conversation.backgroundWork` 里的 `id`），等原生侧确认它结束。`not-running`：已经不在了；
   * `unsupported`：这一项或这个 Agent 不能单独停；`unknown`：请求发了但没有等到确认，它可能还在跑，列表仍以原生侧报的为准。
   */
  'conversations.stopBackgroundWork': {
    params: { conversationId: Id; workId: string };
    result: { status: 'stopped' | 'not-running' | 'unsupported' | 'unknown' };
  };
  /**
   * 以显式的合同建立任务并开始（与带 `contract` 的 `conversations.send` 是同一个实现，`goal` 是发给智能体的消息）。
   * 会话还有任务在运行时 `busy`。
   */
  'tasks.create': {
    params: {
      conversationId: Id;
      goal: string;
      commandId: Id;
      accessMode?: AgentMode;
      context?: EditorContext;
      contract?: TaskContractInput;
    };
    result: { taskId: Id; contract: TaskContract };
  };
  /** 一个任务的合同：默认是最新修订，给 `revision` 时是那个修订；连同任务预算的用量。 */
  'tasks.getContract': { params: { taskId: Id; revision?: number }; result: TaskContractView };
  /** 给 `conversationId`：这个会话每个任务的最新合同，新的在前；给 `taskId`：这个任务的全部修订，旧的在前。 */
  'tasks.listContracts': { params: { conversationId: Id } | { taskId: Id }; result: { contracts: TaskContract[] } };
  /**
   * 修改进行中任务的合同，产生新的修订。`expectedRevision` 不是最新修订时 `conflict`（`CONTRACT_REVISION_CONFLICT`）；
   * 任务已经结束时 `conflict`（`TASK_NOT_RUNNING`）。尚未启动的步骤采用新约束，已经冻结输入的 Job 不变。
   * `autonomy` 等于切换会话的访问模式（§3.12）。同一个 `commandId` 只生效一次。
   */
  'tasks.updateContract': {
    params: { taskId: Id; expectedRevision: number; commandId: Id; patch: TaskContractPatch };
    result: { contract: TaskContract };
  };
  /**
   * 改变目标（§3.2）：`previousWork: 'stop'` 停止旧任务并取消它提交、还没结束的 Job；`keep` 只停下旧任务的回合，已经提交的
   * Job 照常完成、产物留作候选。之后以新目标建立新任务（新的 Run），合同由旧合同派生（`supersedes`），预算上限照搬、用量从零计。
   */
  'tasks.changeGoal': {
    params: { taskId: Id; goal: string; previousWork: 'stop' | 'keep'; commandId: Id };
    result: { taskId: Id; previousTaskId: Id; contract: TaskContract };
  };
  /** 记录一项验收检查的结果（首版由用户或智能体记录；QualityService 的自动执行待定，架构设计 §14）。任务结束后也可以记录。 */
  'tasks.recordCheck': {
    params: { taskId: Id; checkId: Id; outcome: CheckOutcome; note?: string; commandId?: Id };
    result: { result: CheckResult };
  };
  /** 一个任务的验收检查（最新合同里的）与记录过的结果，旧的在前。 */
  'tasks.listChecks': { params: { taskId: Id }; result: { checks: CheckDefinition[]; results: CheckResult[] } };

  /** 定时任务（产品设计 §6.1「定时任务」），新建的在前。与 `tasks` 主题快照里的 `schedules` 相同。 */
  'schedules.list': { params: Record<string, never>; result: { schedules: Schedule[] } };
  /**
   * 从一条会话建立定时任务。`target: 'new'` 时每次在这条会话的项目里新开一条会话，Agent、模型、推理强度与访问模式取这条会话此刻的
   * （`Schedule.agent`）；无项目会话给 `new`、或会话已归档时 `invalid-request`。`name` 空着取 `prompt` 的开头（`scheduleDefaultName`）。
   * 频率等不对时 `invalid-request`，`details` 是 `ScheduleProblem`。`runNow`：建好后立即运行一次，规则同 `schedules.run`，`outcome` 是结果。
   * 同一个 `commandId` 重发回同一个定时任务。
   */
  'schedules.create': {
    params: {
      conversationId: Id;
      name?: string;
      prompt: string;
      cadence: ScheduleCadence;
      target: ScheduleTarget;
      maxRuns: number | null;
      runNow?: boolean;
      /** `target: 'work-item'`：在哪个频道建任务、任务长什么样（`conversationId` 给那个频道的频道对话）。 */
      workItem?: { channelId: Id; template: WorkItemTemplate };
      commandId: Id;
    };
    result: { schedule: Schedule; outcome?: ScheduleFireOutcome };
  };
  /**
   * 编辑、暂停或继续。改频率时从现在起重算下一次。`paused: false`（继续）只给启用条件都满足的：目标会话还在且没归档
   * （`target: 'conversation'`）、项目还在（`new`）、没跑满（跑满的先把 `maxRuns` 改大）；否则 `invalid-request`。
   * 跑满的（`completed`）改大次数后仍停着，等继续。`target: 'new'` 只给建立时有项目的。
   */
  'schedules.update': {
    params: {
      scheduleId: Id;
      name?: string;
      prompt?: string;
      cadence?: ScheduleCadence;
      target?: ScheduleTarget;
      maxRuns?: number | null;
      paused?: boolean;
    };
    result: { schedule: Schedule };
  };
  /**
   * 立即运行一次：只给启用的（否则 `invalid-request`），规则同到点时——目标会话正忙就排队、上一次还在跑就跳过，记一条手动的运行记录；
   * 不改下一次到点的时刻。同一个 `commandId` 只运行一次。
   */
  'schedules.run': { params: { scheduleId: Id; commandId: Id }; result: { schedule: Schedule; outcome: ScheduleFireOutcome } };
  /** 删除定时任务本身；它跑过的会话与结果都留着。 */
  'schedules.remove': { params: { scheduleId: Id }; result: { removed: true } };

  /** 待处理的审批（架构设计 §3.12）：会话的与对外服务的，旧的在前。与 `tasks` 主题快照里的 `approvals` 相同。 */
  'approvals.list': { params: Record<string, never>; result: { approvals: PendingApproval[] } };
  /**
   * 处理一条待处理的审批，会话的或对外服务的都行（与 `agents.respondToApproval`、`services.respondToApproval` 是同一个实现）。
   * 已经处理过、超时或取消的返回 `already-resolved`；不存在的也是（审批结束后不留在列表里）。
   * 带外发授权的审批（`grants`）允许时可以给 `grant`：不给或 `persist: false` 只放行这一次（金额未知）；
   * `persist: true` 同时发放持续授权（架构设计 §12.5），发放的授权经 `grants` 主题送达。审批不带 `grants` 时给 `grant` 是
   * `invalid-request`。
   */
  'approvals.respond': {
    params: { approvalId: Id; decision: PendingApprovalDecision; grant?: ApprovalGrantChoice };
    result: { status: 'allowed' | 'denied' | 'already-resolved' };
  };

  /**
   * 数据外发的授权（架构设计 §12.5）。变化经 `grants` 主题送达。浏览器（Web 服务）调不了 `grants.*`：发放与撤销授权
   * 只在桌面界面与 CLI 里做。
   * `grants.list` 默认只列有效的；`includeEnded: true` 时连撤销、到期、用完的一起列。
   */
  'grants.list': { params: { recipient?: string; videoId?: Id; includeEnded?: boolean }; result: { grants: Grant[] } };
  /** 发放一条持续授权。`free-local` 不能发放（本机计算不需要授权）；`estimate-cap` 要给 `budgetCap`。 */
  'grants.create': { params: GrantCreateParams; result: { grant: Grant } };
  /** 改一条授权（收紧或调整预算）。收紧时 `generation` 加一；已撤销的 `conflict`。 */
  'grants.update': { params: GrantUpdateParams; result: { grant: Grant } };
  /** 撤销：禁止新的调用，排队中的调用开始时被拒绝（`GRANT_REVOKED`）；已经外发与计费的部分如实报告。重复撤销返回同样的结果。 */
  'grants.revoke': { params: { grantId: Id }; result: GrantRevokeResult };
  /** 一条授权的用量：已用次数与金额、预留中的，以及用过它的任务。 */
  'grants.usage': { params: { grantId: Id }; result: GrantUsageReport };

  /**
   * Space 的用户标记（架构设计 §5.7）：收藏、显示名、回收站、归入的视频。只写标记，不碰文件。
   * `videoId` 把文件归入一部视频（`null` 取消）：视频条目与索引文件夹里的条目不能归入，目标要是 Space 里不在回收站里的视频。
   */
  'space.update': {
    params: { entryId: Id; favorite?: boolean; displayName?: string | null; trashed?: boolean; videoId?: Id | null };
    result: { entry: SpaceEntry };
  };
  /** 立即重扫所有来源目录。 */
  'space.rescan': { params: Record<string, never>; result: { ok: true } };
  /** Space 目录的查询（架构设计 §5.7）：按项目、种类、状态、来源视频筛选，分页。按调用方的范围过滤。 */
  'space.list': { params: SpaceListParams; result: SpaceListResult };
  'space.get': { params: { entryId: Id }; result: { entry: SpaceEntry } };
  /** 跨视频的内容检索（架构设计 §5.11）：查派生的内容索引，不打开视频。 */
  'space.search': { params: SpaceSearchParams; result: SpaceSearchResult };
  /**
   * 本机语义检索（EmbeddingGemma 2 检索集成方案 v0.1 §10–§11）：字面、语义或综合；范围先按调用方过滤再计算。语义一路不可用时
   * `semantic` 报错（`details.reason`），`hybrid` 退回字面并写明 `degraded.reason`。`space.search` 的旧合同不变。
   */
  'space.searchV2': { params: SpaceSearchV2Params; result: SpaceSearchV2Result };
  /** 语义索引的状态：模型、各通道、范围内的覆盖、缓存大小与暂停（§11.4）。 */
  'space.indexStatus': { params: SemanticIndexStatusParams; result: SemanticIndexStatus };
  /** 把范围内的视频排进语义索引（`rebuild` 时不用已有向量）；没装模型时报 `MODEL_NOT_INSTALLED`。 */
  'space.indexBuild': { params: SemanticIndexBuildParams; result: SemanticIndexBuildResult };
  /** 暂停、继续或清理语义索引（只给用户本人）。 */
  'space.indexControl': { params: SemanticIndexControlParams; result: SemanticIndexControlResult };
  'space.indexSetDir': { params: SemanticIndexSetDirParams; result: SemanticIndexDir };
  /** 加一个索引文件夹（检索规格 §9.1，只在桌面端）：只读扫描，里面的视频与图片出现在 Space 里、排进语义索引。 */
  'space.folderAdd': { params: SpaceFolderAddParams; result: SemanticFolderStatus };
  /** 移除索引文件夹：删掉它的索引，文件不动；Space 里不再列出。 */
  'space.folderRemove': { params: SpaceFolderParams; result: { removed: true } };
  /** 重新扫一遍索引文件夹，丢掉它的语义索引重建。 */
  'space.folderReindex': { params: SpaceFolderParams; result: SemanticFolderStatus };
  /** 按视频当前版本重新定位一条 `space.searchV2` 命中（§12.2）：`resolved` / `not-in-timeline` / `gone` / `unsupported`。 */
  'space.resolveSearchHit': { params: SemanticResolveParams; result: SemanticResolveResult };
  /** 写作结果文档条目的出处（创作辅助集成设计 §3.4，`baocut.citations/1`）；可见性同 `space.get`。 */
  'space.citations': { params: { entryId: Id }; result: SpaceCitationsResult };
  /** 写作「按主题」挑出的句群的预览（创作辅助集成设计 §2.2）：与 `ai-tool` 的 `selection` 同一个查询；只给用户本人。 */
  'space.relevantChunks': { params: SpaceRelevantChunksParams; result: SpaceRelevantChunksResult };
  /** 讲相近内容的视频（创作辅助集成设计 §2.4「相关视频」）：查看框打开视频时才算；语义一路用不了时退回名字相近。 */
  'space.relatedVideos': { params: SpaceRelatedVideosParams; result: SpaceRelatedVideosResult };
  /** 把一个文件登记为项目的素材，不放进任何视频。项目之外的文件先复制进项目的 `imports/`。 */
  'space.import': { params: { projectId: Id; path: string; name?: string }; result: { entry: SpaceEntry; copied: boolean } };
  /** 显示名；`null` 恢复文件名。等同于 `space.update` 的 `displayName`。 */
  'space.rename': { params: { entryId: Id; name: string | null }; result: { entry: SpaceEntry } };
  'space.setFavorite': { params: { entryId: Id; favorite: boolean }; result: { entry: SpaceEntry } };
  /** 移入回收站：只写 `user.trashedAt`。 */
  'space.trash': { params: { entryId: Id }; result: { entry: SpaceEntry } };
  'space.restore': { params: { entryId: Id }; result: { entry: SpaceEntry } };
  /**
   * 物理删除（§5.5 的引用图）：只删回收站里的条目（失败的占位例外，清除即可）；仍被引用时不删，返回阻止删除的引用。
   * 删除了的视频（`videos.delete`）在这里物理删除；还在来源目录里的视频条目拒绝。
   */
  'space.purge': { params: { entryId: Id }; result: SpacePurgeResult };
  'space.openForEdit': { params: { entryId: Id }; result: SpaceOpenForEditResult };
  /**
   * 条目的缩略图（产品设计 §4.2–§4.3，网格的卡片与列表的名称列）：画面、正文摘要或没有（`SpaceThumbnail`）。视频的封面取自
   * 当前工作稿，不要求视频已经打开。解不了、读不了的文件回答 `none`，不报错；条目不存在或看不到是 `not-found`。
   */
  'space.thumbnail': { params: { entryId: Id }; result: SpaceThumbnail };
  /**
   * Space 检索命中的那一刻（创作辅助集成设计 §2.1）：每处看得见的那一帧与可以就地播放的素材区间（`SpaceHitMoment`），按视频当前的
   * 工作稿找，不要求视频已经打开。不是视频的条目 `invalid-request`，条目不存在或看不到是 `not-found`；某一处读不了只是那一处为空。
   */
  'space.hitMoments': { params: SpaceHitMomentsParams; result: SpaceHitMomentsResult };
  /**
   * 从条目继续一段会话（§5.7）：属于项目的条目在项目里新建会话，不属于项目的回到条目原来的会话（没有时新建）；
   * 给了 `conversationId` 时用它，它要看得到这个条目。只建会话、附上条目的引用，不启动任务。
   */
  'space.continueInConversation': {
    params: { entryId: Id; conversationId?: Id; commandId?: Id };
    result: SpaceContinueResult;
  };
  /** 丢掉派生的目录与内容索引，从权威来源重建；用户标记不受影响。 */
  'space.rebuildIndex': { params: Record<string, never>; result: SpaceRebuildResult };

  /**
   * 取得一个文件的媒体地址（架构设计 §4.5、§5.6）：受限句柄，限定到这个文件，有期限。
   * 文件来自 Space 条目，或会话工作目录、项目目录里的路径（例如智能体改过的文件）。
   */
  'media.resolve': { params: MediaTarget; result: MediaHandle };
  /**
   * 已签发的文件句柄的播放地址（架构设计 §4.5）：WebM 的编码都在 `playable` 里时直接给原句柄，否则准备兼容副本并轮询；QuickTime 也准备副本并保留 alpha；
   * 原始字节始终经 media.resolve。
   */
  'media.playback': { params: { url: string; playable?: PlaybackCodec[] }; result: MediaPlayback };
  /** 与一个视频放在同一目录里的字幕文件（播放器叠加用）。只列出，不读内容。 */
  'media.subtitles': { params: FileTarget; result: { tracks: SubtitleTrack[] } };
  /**
   * 素材声音的峰值（时间线画波形），按素材版本的内容摘要缓存在 Runtime Home 里。只分析音视频素材。
   * 第一次要解码整段声音：没做完时回 `pending`，隔 `retryAfterMs` 再问同一个请求。
   */
  'media.peaks': { params: AssetTarget; result: MediaPeaks };
  /** 视频素材在源时间 `at`（秒）的一帧，缩成小 JPEG（时间线的胶片条）。时间按 0.1 秒取整后缓存。 */
  'media.thumbnail': { params: AssetTarget & { at: number }; result: MediaThumbnail };
  /**
   * 已导入的代码包素材（目录素材）的受限读取地址（架构设计 §4.5；动效视频设计 §4.1）：编辑器的实时合成层把入口页面装进沙箱
   * `<iframe>`，包内文件按相对路径从同一个前缀取。只给 `bundle` 清单在的目录素材；入口页面在给出时注入取帧脚本与桥。
   */
  'media.bundle': { params: AssetTarget; result: BundleHandle };
  /**
   * 本机字体（架构设计 §9.1）：按「族名、字重、斜体」在本机字体里挑一个 face（与排版引擎同一套匹配），给出它所在文件的
   * 受限读取句柄（同 `media.resolve`）与把它抽成单独字体的做法：编辑器预览按区间只取这一个 face 的表，拼好注入渲染器
   * （字体集合不整个下载）。与成片导出冻结的是同一份解析与抽法。只按给的 face 找，不列字体目录；抽出来的 face 上限 96 MB。
   * 本机没有的族再到下载缓存里找（`source: 'downloaded'`）。`download: true` 时，字体目录里有、这个字重还没下载的 face
   * 按设置 `fonts.autoDownload` 开始下载（不是严格离线、最近没失败过），记为 `missing` 的 `downloading`（带 `jobId`），
   * 下载完再问一次就有；这期间照回退字体画。一次最多 32 个。只开给桌面与 CLI，浏览器不开放。
   */
  'fonts.resolve': { params: { faces: FontFaceQuery[]; download?: boolean }; result: FontsResolveResult };
  /**
   * 选字列表（架构设计 §9.1）：字体目录里的族、随内核发布的族与本机已装的族合在一起，每个族带此刻的状态（随内核、本机、
   * 已下载、可下载、下载中与进度、失败与原因）、分类、文字、字重与许可。按族名、分类、文字与状态筛，分页；随内核的在前，
   * 其次已下载的，然后按目录的热门程度（本机装了的目录字体也在这里），目录里没有的本机字体最后（按族名）。`families`
   * 给了时只查这几个族（不分页）。不联网。
   */
  'fonts.catalogue': { params: FontsCatalogueParams; result: FontsCatalogueResult };
  /**
   * 下载一个族（字体目录里的）：`faces` 不给时下载正体的常规与粗体（按目录对到这个族实际有的字重），给了时按给的字重与斜体
   * 对好再下载。提交下载任务（`kind: 'fontDownload'`），立即返回；已经下载好的 face 不再下载，已经在下载的返回那个任务。
   * 失败之后再调一次就是重试；取消用 `jobs.cancel`。不在目录里时 `not-found`（`FONT_NOT_IN_CATALOGUE`）；随内核或本机已有
   * 的族 `conflict`（`FONT_NOT_DOWNLOADABLE`）；严格离线时 `conflict`（`OFFLINE_STRICT`）。
   */
  'fonts.download': { params: { family: string; faces?: FontFaceStyle[]; commandId?: Id }; result: FontDownloadResult };
  /** 下载缓存里的 face 与总大小；`inUse` 是还没结束的导出用着的族（删不掉，`FONT_IN_USE`）。 */
  'fonts.downloaded': { params: Record<string, never>; result: { faces: DownloadedFontFace[]; totalBytes: number; inUse: string[] } };
  /**
   * 删除一个族下载的 face（`faces` 不给时全部）。还没结束的导出冻结了它、或在等它下载时以 `conflict`（`FONT_IN_USE`，
   * `details.jobIds`）拒绝，一个也不删；在下载的先取消。已经完成的导出不受影响（成片里已经画好了）。
   */
  'fonts.remove': { params: { family: string; faces?: FontFaceStyle[] }; result: FontRemoveResult };
  /** 清空下载缓存：还没结束的导出用着的 face 留下（`kept`），其余删除；在下载的先取消。 */
  'fonts.clear': { params: Record<string, never>; result: FontRemoveResult };
  /**
   * 选字列表的样张（架构设计 §9.1）：一个字体目录里的族、只含族名里那几个字的子集（CSS 接口的 `text` 参数），界面拿它
   * 把族名画成这个族的样子。请求只带族名、常规字重与这几个字，与下载同一套接口设置、主机限制、大小上限、不跟随重定向；
   * 存在字体缓存的 `samples/` 里，下次不再取。严格离线时不取（`data: null`）；不在目录里的族 `data: null`。
   * 取不到（连不上、回应不对）时以 `conflict` 报，`details.code` 是 `FONT_DOWNLOAD_*`。只开给桌面与 CLI。
   */
  'fonts.sample': { params: { family: string }; result: FontSampleResult };
  /**
   * 一个打开着的视频用到的字体（架构设计 §9.1）：与成片导出同一份冻结交给 Render Worker 排一遍字（文字、字幕、模板
   * 生成的内容都在内），每个族给出点了名的 face、此刻的状态与内核此刻用什么画它（回退族）。`download: true` 时，还没
   * 下载的 face 按 `fonts.resolve` 的同一条规则开始下载（自动下载开着、不是严格离线、十分钟内没失败过），`started`
   * 列出这次开始下载的族。缺省整条根序列、烧字幕。只开给桌面与 CLI。
   */
  'fonts.usage': {
    params: { videoId: Id; sequenceId?: Id; burnCaptions?: boolean; download?: boolean };
    result: FontsUsageResult;
  };

  /**
   * 屏幕录制（屏幕录制设计 §7、§12）。只录 Runtime 所在的这台电脑：只开给桌面与 CLI，Web 服务不开放。
   * - `sources`：能录的屏幕、窗口、摄像头、麦克风与系统权限的状态（只问状态，不弹系统的授权窗口）。
   * - `list`：当前的与没有收完的录制（新的在前）；`status`：一次录制，不给 `recordingId` 是当前的那次（没有时 null）。
   * - `start`：带 `recordingId` 开始等待中的那次（智能体发起的，可以改选项），不带时新开一次；同一时刻只有一次（`RECORDING_BUSY`）。
   * - `cancel`：放弃等待中的那次（任务以取消结束，什么都没写）。
   * - `pause` / `resume` / `stop`：不给 `recordingId` 是当前的那次。`stop` 停下之后收尾、导入，回答时可能还在导入（看任务）。
   * - `discard`：删掉一次没有成功导入的录制的文件（录着时先停下）；已经导入的不能删（素材在视频里）。
   * - `recover`：把上次没有收完的录制从磁盘上的文件接着收尾、导入。
   * - `excludeWindows`：只开给桌面端。把 BaoCut 也录进去（`includeSelf`）的时候仍然不录的窗口：提词窗、控制条、摄像头预览。整份换掉
   *   现有的名单，记到这个连接断开；没在录时下一次开始就用它，正在录时马上换。`applied` 是 false 时名单里有窗口会被录进去（正在用的
   *   录制进程不会按窗口排除，或系统不认得那个窗口）。窗口 ID 与 `sources` 里的同一种写法。
   * - `listenModel` / `listenStart` / `listenPush` / `listenStop`：只开给桌面端，提词器的「跟随语音」（录制提词器设计 §5）用。只用本机的
   *   识别模型；声音与听到的文字只在内存里，不写盘、不进日志、不走主题。`listenStart` 重复调用只是说一声还在听（可以换语言），不等
   *   模型加载好；开始之后把麦克风的声音按 `ListenHeard` 说的时钟接连送来，轮到该听的那一次等听完才返回，带着听到的文字。约 5 秒没有
   *   动静、连接断开、录制收尾都会停下。
   */
  'recordings.sources': { params: Record<string, never>; result: RecordingSources };
  'recordings.list': { params: Record<string, never>; result: { recordings: RecordingSummary[] } };
  'recordings.status': { params: { recordingId?: Id }; result: { recording: RecordingSummary | null } };
  'recordings.start': { params: RecordingStartParams; result: { recording: RecordingSummary } };
  'recordings.cancel': { params: { recordingId: Id }; result: { recording: RecordingSummary } };
  'recordings.pause': { params: { recordingId?: Id }; result: { recording: RecordingSummary } };
  'recordings.resume': { params: { recordingId?: Id }; result: { recording: RecordingSummary } };
  'recordings.stop': { params: { recordingId?: Id }; result: { recording: RecordingSummary } };
  'recordings.discard': { params: { recordingId: Id }; result: { recordingId: Id; removed: true } };
  'recordings.recover': { params: { recordingId: Id }; result: { recording: RecordingSummary } };
  'recordings.excludeWindows': { params: { windowIds: string[] }; result: { applied: boolean } };
  'recordings.listenModel': { params: Record<string, never>; result: { model: ListenModel } };
  'recordings.listenStart': { params: { language?: string }; result: { state: ListenState } };
  'recordings.listenPush': { params: { pcm: string; at: number }; result: { state: ListenState; heard: ListenHeard | null } };
  'recordings.listenStop': { params: Record<string, never>; result: { state: ListenState } };

  /**
   * 新建一个视频（视频格式规范 §1）：在项目目录（或不属于项目的会话的工作目录）下建一个视频目录并打开它。
   * 打开的视频属于这条连接；连接断开一段时间后 Runtime 关闭它，释放写入锁。
   */
  'videos.create': {
    params: { projectId?: Id; conversationId?: Id; name?: string; fps?: Rate; width?: number; height?: number; commandId?: Id };
    result: VideoOpenResult;
  };
  /**
   * 派生子视频（架构设计 §3.5「派生子视频」，工具 `videos_derive`）：复制一个已打开的视频（时间线、文稿、章节），把剪辑后时间线
   * `[start, end)` 之外的部分用剪口剪掉，建在父视频旁边并打开。同一父视频版本、同一区间与设置再调用时认回同一个子视频（`reused`）。
   * 区间对到帧后为空时 `DERIVE_RANGE_EMPTY`，父视频里有不能复制的片段时 `DERIVE_UNSUPPORTED_ITEM`，父视频不在项目或会话的目录里时
   * `DERIVE_PARENT_UNPLACED`。
   */
  'videos.derive': {
    params: VideoDeriveParams;
    result: VideoDeriveResult;
  };
  /**
   * 镜头切换（架构设计 §3.5「镜头切换」，工具 `videos_shots`）：剪辑后时间线一段区间里画面的切换点与镜头。只读，不写文件。
   * 区间超过 20 分钟、终点不大于起点时 `invalid-request`（`details.code` 为 `SHOTS_RANGE_TOO_LONG`、`SHOTS_RANGE_EMPTY`）；没装 ffmpeg 时 `internal`。
   * `by: "speaker"` 跟不了说话人时 `unsupported`（`details.code` 为 `SHOTS_NO_SPEAKERS`、`SHOTS_NOT_SINGLE_CAMERA`、
   * `SHOTS_SPEAKERS_UNMATCHED`、`SHOTS_FACES_UNAVAILABLE`，docs/design/shorts-framing §2.5）。
   */
  'videos.shots': {
    params: VideoShotsParams;
    result: VideoShotsResult;
  };
  /**
   * 打开一个便携包（视频格式规范 §8）：校验清单（格式版本、每个文件的长度与摘要、路径不越出包），在项目目录或会话工作目录里
   * 建一个新视频（新的 `videoId`，素材全部收进视频）并打开。`path` 是 `.baocut` 文件，绝对路径或相对来源目录；
   * 新视频的目录名取包里的视频名（重名加序号）。Web 服务只接受来源目录里的文件。不给智能体与对外服务。
   */
  'videos.importPackage': {
    params: { projectId?: Id; conversationId?: Id; path: string; commandId?: Id };
    result: VideoOpenResult;
  };
  /**
   * 在作品标签里打开一份 Open Artifacts 作品（docs/design/artifacts §5）：Runtime 请 daemon 为 BaoCut 开一个视图，返回 Shell 页面带一次性
   * 票据的地址。`conversationId` 是谁要看（作品卡片所在的会话）；不给时以 Runtime 自己的名义开。daemon 连不上时 `unsupported`
   * （`ARTIFACTS_UNAVAILABLE`），没有这份作品时 `not-found`（`ARTIFACT_NOT_FOUND`）。
   */
  'artifacts.open': { params: { url: string; conversationId?: Id }; result: ArtifactOpenResult };
  /**
   * 发一条宿主消息给作品标签里的 Shell（`host_hello`、`goto`）：按 `artifacts.open` 返回的 `view` 转给 daemon。视图不在了时 `not-found`。
   */
  'artifacts.shellCommand': { params: { view: string; command: Record<string, unknown> }; result: Record<string, never> };
  /** 打开一个视频：Space 里的视频条目，或来源目录里的视频目录。已经打开的返回同一个 `videoId`。 */
  'videos.open': { params: FileTarget; result: VideoOpenResult };
  /**
   * 一部视频在界面里打开用的位置（与从 Space 条目打开时相同：所在项目或会话的工作目录 + 相对路径）。先看已打开的视频，
   * 再看 Space 登记的；都没有时 `not-found`（`details.code: 'VIDEO_NOT_FOUND'`）。审片页只知道 videoId，用它换出 `videos.open` 的参数。
   */
  'videos.target': { params: { videoId: Id }; result: { target: FileTarget } };
  /** 这条连接不再需要这个视频；没有其他连接打开它时 Runtime 关闭它。 */
  'videos.close': { params: { videoId: Id }; result: { closed: boolean } };
  /**
   * 删除视频（架构设计 §5.5、§5.7）：整个视频目录移进来源目录里的回收站，可以恢复；物理删除走 `space.purge` 或回收站的保留期。
   * 不碰链接素材的原文件。别的连接打开着、有进行中的任务、被别的进程锁着时拒绝（`VIDEO_IN_USE`、`VIDEO_BUSY`、`VIDEO_LOCKED`）。
   */
  'videos.delete': { params: FileTarget | { videoId: Id }; result: VideoDeleteResult };
  /** 把删除了的视频从回收站移回原来的位置。 */
  'videos.restore': { params: { entryId: Id }; result: VideoRestoreResult };
  'videos.history': { params: { videoId: Id; limit?: number }; result: { entries: HistoryEntry[] } };
  /**
   * 版本记录（视频格式规范 §9，架构设计 §5.12）：视频目录里 `.bcut-snapshot/` 的版本，新的在前。不依赖 git；
   * 视频要已经打开。`limit` 只截列表，`unreadable` 照常全列。
   */
  'videos.versions.list': { params: { videoId: Id; limit?: number }; result: VideoVersionList };
  /** 一个版本的头部与 diff 文本。 */
  'videos.versions.get': { params: { videoId: Id; version: number }; result: VideoVersionText };
  /** 快照与库的关系（§9.7）：是否同步、是否被外部改过、有几个版本。只读。 */
  'videos.versions.status': { params: { videoId: Id }; result: VideoSnapshotStatus };
  /**
   * 把当前状态存成一个具名版本（§9.6）：先写快照，再建一个检查点、单独成一个 `save` 版本。保存的版本不计入 `versions.keep`、
   * 不被大小上限清理。同一个 `commandId` 重试时返回第一次的结果。
   */
  'videos.versions.save': {
    params: { videoId: Id; commandId: Id; name: string; note?: string };
    result: EditResult & { version: number; checkpointId: Id };
  };
  /**
   * 回到一个版本结束时的状态，`before` 为真时回到它开始之前（§9.5）：从最新快照逐版反向应用 diff，作为一笔可以撤销的修改提交，
   * 并单独成一个 `restore` 版本。目标与当前状态相同时没有事务（`receipt` 为 null）。链对不上时 `VERSION_CHAIN_BROKEN`。
   */
  'videos.versions.restore': {
    params: { videoId: Id; commandId: Id; version: number; before?: boolean };
    result: { receipt: TransactionReceipt | null; replayed: boolean; version: number | null };
  };
  /** 删掉一个保存的版本与它的检查点（只能删保存的版本），两侧的 diff 合并（§9.6）。 */
  'videos.versions.delete': {
    params: { videoId: Id; commandId: Id; version: number };
    result: { receipt: TransactionReceipt | null; replayed: boolean };
  };
  /**
   * 快照被外部改过时选保留哪边（§9.8）。`keep: 'video'` 保留视频里的：立即写快照，覆盖磁盘上的；`'snapshot'` 用磁盘上的：
   * 作为一笔「外部变更」导入并单独成一个 `external` 版本，视频里还没写进快照的改动先封存成一版，仍在撤销历史与版本记录里。
   * 磁盘上的快照读不了时 `'snapshot'` 报 `SNAPSHOT_INVALID`。用磁盘上的按 `commandId` 重放；保留视频里的没有事务，重试按效果幂等。
   */
  'videos.versions.resolve': {
    params: { videoId: Id; commandId: Id; keep: 'video' | 'snapshot' };
    result: { receipt: TransactionReceipt | null; replayed: boolean; version: number | null; status: VideoSnapshotStatus };
  };
  /**
   * 已打开视频里此刻读不到的素材版本（视频格式规范 §4.2）：每个素材的当前版本与实例引用的版本里，文件不在、
   * 已经不是登记时的文件，或相对路径越出了项目目录的。视频照常打开；界面据此标出缺失的素材，不必等到 `media.resolve` 失败。
   * 只看文件在不在、长度对不对，不重算摘要。打开视频、收到 `video.replaced`、提交了素材类操作之后各查一次。
   */
  'videos.assetStatus': { params: { videoId: Id }; result: { missing: MissingAsset[] } };
  /** 读一份文档的正文：不给版本时读当前版本。正文不随快照下发，界面画字幕时按需来取。 */
  'documents.read': { params: { videoId: Id; documentId: Id; revision?: Revision }; result: DocumentContent };

  /**
   * 提交一笔编辑事务（命令与协议规范 §4、§5）：全部操作一起生效或全部不生效。
   * `expectedRevision` 与当前版本不一致时返回 `conflict`（`PROJECT_REVISION_CONFLICT`）。
   * `label` 是给人看的修改名，`labelRef` 是它在目录里的引用（§3.1）：引擎原样存下，读者按自己的语言重新生成。
   */
  'edits.apply': {
    params: { videoId: Id; commandId: Id; expectedRevision: Revision; operations: EditOperation[]; label?: string; labelRef?: MessageRef };
    result: EditResult;
  };
  /** 撤销（命令与协议规范 §8）：`undo` / `redo` 指这条连接的操作者自己最近的一步。 */
  'edits.undo': {
    params: { videoId: Id; commandId: Id; target: UndoTarget; expectedRevision?: Revision };
    result: EditResult;
  };
  'edits.undoState': { params: { videoId: Id }; result: UndoState };
  /**
   * 应用一次识别说话人（`speakers` 流程）的提案：一笔编辑事务，转写与有变化的译文各写新版本，`edits.undo` 撤销。
   * 文稿或译文在识别之后改过时 `conflict`（`STALE_JOB_INPUT`）。
   */
  'edits.applySpeakers': { params: ApplySpeakersParams; result: EditResult };
  'edits.glossaryCandidates': { params: EditCandidatesParams; result: GlossaryCandidatesResult };
  'edits.retakeCandidates': { params: EditCandidatesParams; result: RetakeCandidatesResult };
  /**
   * 代码画面（动效图形，架构设计 §8）的预览：界面不经过智能体，按合成内部的时刻取帧（与工具 `compositions_preview` 同一个服务）。
   * 帧写成 PNG，返回各帧的受限读取句柄。视频要已经打开；不改视频。
   */
  'compositions.preview': { params: CompositionPreviewParams; result: CompositionPreviewResult };
  /**
   * 代码画面的导入：验证、烘焙预渲染、导入两个素材并放一个合成片段（两笔可撤销的修改，与工具 `compositions_import` 同一个服务）。
   * 操作者是用户本人（`user_local`，与 `edits.apply` 相同）；给了 `conversationId` 时在会话里放变更卡。烘焙可能要几分钟。
   */
  'compositions.import': { params: CompositionImportParams; result: CompositionImportResult };
  /**
   * 给视频里已经放好、没有替身或替身过期的代码画面烘焙（导出被拒时的「烘焙这些画面」，代码包规范 §7.5）：从视频里的代码包素材烘，
   * 要烘的几段排成一条 `bake` 任务，立即返回 `jobId`，进度经 `jobs` 主题送达；每段烘完立即写入替身。已经在烘的段跳过。
   */
  'compositions.bake': { params: CompositionBakeParams; result: CompositionBakeResult };

  /** 本地模型包与它们的状态（架构设计 §6.3）。 */
  'models.list': { params: Record<string, never>; result: { bundles: ModelBundleStatus[] } };
  /**
   * 转写一个音视频素材（架构设计 §6.6）：立即返回 `jobId`，进度与结果经 `jobs` 主题送达；完成时 Runtime 把结果写成
   * 一份 `speech` 文档。相同输入的任务还在排队或运行时返回同一个 `jobId`。视频要先打开；任务进行期间 Runtime 让它保持打开。
   * Provider 与模型按 §6.2 选择；选中的 Provider 不可用、或什么都没有配置时返回 `conflict`，`details` 为
   * `CapabilityNotConfiguredDetails`，不创建任务。不认识的模型或节点返回 `not-found`。节点的拒绝与失联、在线 Provider 的
   * 认证与配额失败是任务的错误（`REMOTE_NODE_*`、`PROVIDER_*`）。
   */
  'models.transcribe': { params: TranscribeRequest; result: { jobId: Id } };
  /**
   * 合成语音（架构设计 §6.6）：立即返回 `jobId`，进度与结果经 `jobs` 主题送达。Provider 与模型按 §6.2 选择，这种能力没有
   * 出厂默认：没有显式指定、也没有默认值时返回 `conflict`（`CAPABILITY_NOT_CONFIGURED`），不创建任务。文本超过模型上限、
   * 音色或格式不被模型接受时 `invalid-request`。给 `videoId` 时视频要已打开，结果以 `system:jobs` 导入为素材（不上时间线）。
   * 同一个 `commandId` 返回同一个任务；相同参数的两次提交是两个任务（每次生成都可能不同）。
   */
  'models.synthesizeSpeech': { params: SynthesizeSpeechRequest; result: { jobId: Id } };
  /** 生成图片：规则同 `models.synthesizeSpeech`；尺寸、张数与格式要在模型声明的范围内。 */
  'models.generateImage': { params: GenerateImageRequest; result: { jobId: Id } };
  /**
   * 生成音乐（歌曲或配乐）：规则同 `models.synthesizeSpeech`，只有本地 Provider（已安装的音乐生成模型包与它的引擎）。
   * 歌曲要给歌词；配乐不收歌词。预算 `maxDurationSec` 要在模型声明的范围内。
   */
  'models.generateMusic': { params: GenerateMusicRequest; result: { jobId: Id } };
  /**
   * 调用一次文本模型（架构设计 §6.1、§6.4）：立即返回 `jobId`；完成时全文发布为产物（`.txt`，结构化输出是校验过的
   * `.json`），结果带产物 ID 与开头一段的预览。选择规则同 `models.synthesizeSpeech`（没有出厂默认）。结构化输出不合 schema、
   * 或因输出上限被截断时任务以 `MODEL_OUTPUT_INVALID` 失败；文本被截断时任务完成并带 `output-truncated` 警告。
   */
  'models.generateText': { params: GenerateTextRequest; result: { jobId: Id } };
  /**
   * 向一个在线 Provider 取可用的模型（与音色）列表，缓存在配置里并记下时间（架构设计 §6.8）。取不到时照旧用内置列表，
   * `refreshed.ok` 为 false 并说明原因；这不是请求的错误。不是在线 Provider 时 `invalid-request`。
   */
  'models.refreshProvider': { params: { providerId: string }; result: { provider: ProviderView; refreshed: ProviderRefreshStatus } };
  /** 设置一种能力的参数默认值（首版只有 `generateText` 的推理强度与并发上限）；null 恢复出厂值。返回补全后的值。 */
  'models.setCapabilityParameters': { params: SetCapabilityParametersRequest; result: { parameters: TextCapabilityParameters } };
  /**
   * 重新检测 Model Worker（架构设计 §6.5）：起一个 Worker 只做握手，按它报告的后端可用性更新模型包的状态与能力视图——拿不到
   * 这台 Mac 的 GPU 时 MLX / Core ML 的模型包是 `error` / `unsupported`（`backendReason: 'no-metal-device'`），拿得到时恢复。
   * 变化经 `models` 主题送达。没有 Worker、起不来或握手失败时 `backends` 为 null，状态不变；这不是请求的错误。
   */
  'models.probeWorker': { params: Record<string, never>; result: { backends: ModelWorkerBackend[] | null } };
  /** 重新启用一个因反复崩溃而停用的模型包，并清掉加载失败的记录。 */
  'models.enable': { params: { bundleId: string }; result: { bundle: ModelBundleStatus } };
  /**
   * 安装一个本地模型包（架构设计 §6.3）：两步。不给 `confirmBytes` 时只返回计划（要下载的组件、文件与字节数），不下载；
   * 把计划里的 `confirmBytes` 原样交回来才提交安装任务（`kind: 'modelInstall'`，进度在 `jobs` 主题，模型包状态在 `models`
   * 主题）。字节数与此刻的计划不一致时 `conflict`（`MODEL_INSTALL_SIZE_CHANGED`，`details.plan` 是新计划）。只下载缺的组件；
   * 暂存区里已经收到并校验过的文件不再下载，没下完的文件按 HTTP Range 续传。都已装好时 `jobId` 为 null。同一个模型包已经在
   * 安装时返回那个任务。严格离线（`offline.strict`）时 `conflict`（`OFFLINE_STRICT`）。
   */
  /**
   * `dir`：这次新下载的模型仓库放进哪个文件夹（绝对路径，其下是 `<owner>/<repo>/`）；不给、null 或就是模型目录时放模型目录。模型目录
   * 不变，这些仓库记下位置、不随模型目录移动（架构设计 §6.3）。
   */
  'models.install': { params: { bundleId: string; confirmBytes?: number; commandId?: Id; dir?: string | null }; result: ModelInstallResult };
  /** 多个模型包一次确认；共享组件去重，各项可指定本次来源，不写设置。 */
  'models.installBatch': { params: ModelInstallBatchParams; result: ModelInstallBatchResult };
  /**
   * 停下一个模型包的安装（取消它的任务）。默认保留暂存区里已经收到的部分（再次 `models.install` 续传）；`discard: true` 时
   * 一并删掉。没有在安装时只按 `discard` 处理暂存区。
   */
  'models.cancelInstall': { params: { bundleId: string; discard?: boolean }; result: { bundle: ModelBundleStatus } };
  /**
   * 删除一个模型包：删掉它独有的组件，别的模型包还在用的共享组件保留。有任务在用它（排队或进行中的转写、检查、安装，
   * 或 Worker 正在加载、执行）时 `conflict`（`MODEL_IN_USE`，`details.jobIds`）；空闲时先卸载 Worker。
   */
  'models.remove': { params: { bundleId: string }; result: ModelRemoveResult };
  /**
   * 能添加的 audio.cpp 模型（架构设计 §6.3）：随应用的 audio.cpp 模型目录里每一族的分组、暂时用不上的原因、特点、许可与能加的包，
   * 包按模型列表标「已内置」「已添加」。`custom` 是自己指定文件时能选的模型族。
   */
  'models.addable': { params: Record<string, never>; result: { engine: string; families: AudioCppAddableFamily[]; custom: string[] } };
  /**
   * 添加一个 audio.cpp 模型包，加进模型列表（不下载；下载走 `models.install`）。`catalog`：目录里的一个包；`repo-file`：Hugging
   * Face 上的一个 GGUF（`address` 是文件网址或 `<owner>/<repo>/<路径>`），Runtime 从下载来源读出提交、大小与 sha256，不是 LFS 文件
   * 时拒绝；`local-file`：这台电脑上的一个 GGUF，原地引用、不复制，加完就装好。同一个包或文件加过时返回已有的模型包。
   * 不认识的包、内置的包、暂时用不上的族、不能自己指定文件的族、不是 GGUF 或读不到的文件 `invalid-request`（`MODEL_ADD_REFUSED`）；
   * 下载来源读不到 `conflict`（`MODEL_ADD_UNREACHABLE`）。
   */
  'models.add': { params: ModelAddParams; result: { bundleId: string; bundle: ModelBundleStatus } };
  /**
   * 把添加的模型包移出列表。下载的模型要先 `models.remove`（还装着时 `conflict`，`MODEL_INSTALLED`）；原地引用的本机文件直接移出，
   * 不删文件（在用时同 `models.remove` 是 `conflict`，`MODEL_IN_USE`）。正在安装时 `conflict`（`MODEL_IN_USE`）；
   * 内置的模型包 `invalid-request`（`MODEL_ADD_REFUSED`）。移出后发 `bundle.removed`。
   */
  'models.unlist': { params: { bundleId: string }; result: { bundleId: string } };
  /**
   * 修复一个模型包：逐个文件校验 sha256，只重新下载缺失或损坏的文件。两步确认与 `models.install` 相同（计划里的字节数
   * 要在校验之后才知道，第一步会把文件读一遍）。
   */
  'models.repair': { params: { bundleId: string; confirmBytes?: number; commandId?: Id }; result: ModelInstallResult };
  /**
   * 检查：用随附的固定样本走一遍完整的 Worker 流程（加载、识别或合成、核对输出），结论记在模型包状态的 `selfTest` 上
   * （没通过时带 `code` 与 `facts`）。是一个任务（`kind: 'modelTest'`），失败时 `error.details.check` 是同一个 `code`；
   * 要用的 ffmpeg 没有能用的时以 `MEDIA_TOOL_UNAVAILABLE` 失败（检查没能跑，不记进 `selfTest`），没有 `details.check`，
   * `details.remedy` / `remedyRef` 是按平台给的安装说法。
   * 模型包不可用时 `conflict`（`MODEL_UNAVAILABLE`）；随应用分发的样本读不出来时 `conflict`（`APP_FILE_MISSING`）。
   */
  'models.test': { params: { bundleId: string; commandId?: Id }; result: { jobId: Id } };
  /**
   * 模型目录（架构设计 §6.3）：生效的目录、来源（环境变量、设置或缺省）、用量与所在磁盘的可用空间。含本机路径：
   * 不在 Web 服务的白名单里，MCP 对外服务也不提供。
   */
  'models.getDir': { params: Record<string, never>; result: ModelsDirInfo };
  /**
   * 看一个文件夹能不能作模型目录（只读）：在不在、可不可写、可用空间、里面已有的模型（按仓库的 `.bcut-manifest.json` 认），
   * 以及「移过去」要搬多少、放不放得下。`path: null` 看缺省位置。
   */
  'models.inspectDir': { params: { path: string | null }; result: ModelsDirInspection };
  /**
   * 更改模型目录：`path: null` 恢复缺省位置。`switch` 立即换过去（原目录的文件保留）；`move` 提交 `kind: 'modelsMove'` 的
   * 任务，搬完、校验完才换过去，中途失败或取消时回滚、原目录不动。环境变量指定了目录时 `conflict`（`MODELS_DIR_ENV_LOCKED`）；
   * 有排队或进行中的本地模型任务（转写、合成、安装、检查、移动），或 Worker 正忙时 `conflict`（`MODEL_IN_USE`）；
   * 文件夹不存在 `MODELS_DIR_MISSING`、不可写 `MODELS_DIR_NOT_WRITABLE`、与当前目录互相包含 `MODELS_DIR_NESTED`、
   * 放不下 `MODELS_DIR_NO_SPACE`（都是 `conflict`）。就是当前目录时什么都不做。
   */
  'models.setDir': { params: { path: string | null; mode: ModelsDirMode; commandId?: Id }; result: ModelsDirChangeResult };
  /**
   * 模型服务的只读视图（架构设计 §6.8）：每种能力下各 Provider 的模型、限制、默认值、此刻是否可用与原因。
   * 已配对的节点各探测一次健康（每个至多 2 秒，并行）。
   */
  'models.capabilities': { params: Record<string, never>; result: { capabilities: ModelCapabilitiesView } };
  /** 配置一个在线 Provider（`openai`、`google`、`custom:<slug>`）。启用即是持续的授权；密钥只写，从不回显。 */
  'models.configure': { params: ConfigureProviderRequest; result: { provider: ProviderView } };
  /**
   * 删除一个在线 Provider 的配置与它全部账号的密钥（内置的服务商回到未配置，自定义端点整个删掉）。指向它的默认值保留，
   * 报告为不可用。
   */
  'models.removeProvider': { params: { providerId: string }; result: { removed: true } };
  /**
   * 给一个在线 Provider 加一个账号（一把密钥，架构设计 §6.8），加在最后。`verify` 时先用这把密钥向供应商发一个只读请求，
   * 不通过不保存。凭据存储不可用时 `conflict`（`CREDENTIAL_UNAVAILABLE`）。
   */
  'models.addAccount': { params: AddProviderAccountRequest; result: { provider: ProviderView } };
  /** 改一个账号：名字、密钥、开关、region 或账号级的基址。没有这个账号时 `not-found`。 */
  'models.updateAccount': { params: UpdateProviderAccountRequest; result: { provider: ProviderView } };
  /** 删除一个账号与它的密钥。删掉最后一个账号不等于移除服务商：服务商仍启用，但 `credential: 'missing'`。 */
  'models.removeAccount': { params: { providerId: string; accountId: string }; result: { provider: ProviderView } };
  /** 账号的新顺序（「设为首选」）：第一个启用且有密钥的账号生效。`order` 要恰好是现有账号的一个排列。 */
  'models.arrangeAccounts': { params: ArrangeProviderAccountsRequest; result: { provider: ProviderView } };
  /**
   * 从另一个 Runtime Home 只读地链接账号（CLI 独立使用与发布 §7.1）：只登记描述，密钥留在来源那边的系统钥匙串里，调用时经只读
   * 存放读取。来源是同一个 Home、用文件存密钥或没有模型服务配置时 `conflict`（`LINK_SOURCE_UNSUPPORTED`）；给了筛选却没有匹配
   * 的账号时 `not-found`。链接过的账号再链接只刷新描述。
   */
  'models.linkAccounts': { params: LinkProviderAccountsRequest; result: LinkProviderAccountsResult };
  /** 用量（只读，架构设计 §6.8）：按时段汇总用量账本，金额分报告、估算与未知。 */
  'models.usage': { params: UsageRequest; result: UsageReport };
  /** 设置或清除（`providerId: null`）一种能力的默认 Provider 与模型；不给 `modelId` 时用该 Provider 的默认模型。 */
  'models.setDefault': {
    params: { capability: ModelServiceCapability; providerId: string | null; modelId?: string };
    result: { default: ModelRef | null };
  };
  'jobs.inspect': { params: { jobId: Id }; result: JobRecord };
  /** 取消一项计算（架构设计 §7.4）：返回取消之后的状态（已经结束的任务返回它的终态）。 */
  'jobs.cancel': { params: { jobId: Id }; result: { state: JobState } };
  /**
   * 新的在前；给 `videoId` 时只列这个视频的。固定流程的步骤（带 `parentJobId` 的子任务）默认折叠在父任务下不列出，
   * `children: true` 时一并列出。
   */
  'jobs.list': { params: { videoId?: Id; children?: boolean }; result: { jobs: JobRecord[] } };
  /**
   * 资源调度的现状（只读，架构设计 §7.6、§7.7）：机器容量与来源、预留、已租出与此刻还能用的量、每份租约、
   * 共用的常驻进程与排队中的任务（各自在等什么）。
   */
  'jobs.resources': { params: Record<string, never>; result: ResourcesSnapshot };
  /**
   * 处理重启后结果不明或没有应用完的任务（架构设计 §7.5）：`retry`、`discard`、`apply` 三种决定，各有合法的状态
   * （见 `JobReconcileDecision`）；不合法时 `conflict`（`RECONCILE_NOT_ALLOWED`，`details` 给出当前状态与允许的决定）。
   * 返回处理之后的记录。智能体不能调用。
   */
  'jobs.reconcile': { params: { jobId: Id; decision: JobReconcileDecision }; result: JobRecord };
  /** 可用的固定流程、它们的步骤与参数的 JSON Schema（架构设计 §7.9）。 */
  'pipelines.list': { params: Record<string, never>; result: { pipelines: PipelineInfo[] } };
  /**
   * 启动一个固定流程：立即返回父任务的 `jobId`，进度与结果经 `jobs` 主题送达。没有这个流程时 `not-found`；参数不合
   * 流程的 schema 时 `invalid-request`；流程需要的能力没有配置时 `conflict`（`CAPABILITY_NOT_CONFIGURED`）。
   */
  'pipelines.start': { params: { pipeline: string; params: Record<string, unknown>; commandId?: string }; result: { jobId: Id } };
  /**
   * 从失败（或被取消、被中断）的那一步重新执行一个流程，复用之前已完成步骤的输出；返回同一个父任务的 `jobId`。
   * 还在进行或已经完成时 `conflict`（`JOB_NOT_RETRYABLE`）。
   */
  'pipelines.retry': { params: { jobId: Id }; result: { jobId: Id } };
  /**
   * 工具目录（架构设计 §7.9）：每个工具的输入、结果、执行方式与依赖，加上此刻能不能用、不能用的原因（只读，不探测网络；
   * 外部工具用上次探测的结果）。浏览器会话里执行方法不在白名单的工具标为不可用（`WEB_METHOD_NOT_ALLOWED`）。
   */
  'tools.list': { params: Record<string, never>; result: ToolsListResult };
  /**
   * 一个工具可选的视频条目与每个条目里可选的文档（只读）：事实来自内容索引与 Space 目录，不打开视频；范围规则与 `space.list`
   * 相同。还没有索引的视频照样列出（`indexed: false`），有它们时 `complete` 为 false。没有这个工具时 `not-found`；
   * 不接受视频输入的工具返回空列表。
   */
  'tools.candidates': { params: ToolCandidatesParams; result: ToolCandidatesResult };
  /**
   * 工具页选好文件时读它们的事实（只读，跑 `ffprobe`，同素材处理的「读取」一步）：种类、时长、尺寸、帧率、是不是 HDR、有没有音轨。
   * 单个输入读不出时那一项是 `unreadable`，不让整次失败。`stabilizer: true` 时顺带说这台电脑的 ffmpeg 去抖用 vid.stab 还是 deshake。
   * 带本机路径，不对 Web 服务开放。
   */
  'tools.inspectInputs': { params: ToolInspectInputsParams; result: ToolInspectInputsResult };
  /**
   * Agent 面的工具目录（架构设计 §3.5、§4.1）：与会话里的智能体、MCP 服务同一份目录，带参数的 JSON Schema、说明、注解与风险。
   * 只给 `cli` 与 `desktop` 连接，其余 `forbidden`。
   */
  'catalog.list': { params: Record<string, never>; result: CatalogListResult };
  /**
   * 按名调用目录里的工具，主体是 `LocalPrincipal`（写入算 `user_local`，不走 BaoCut 的审批）。工具层的结果与拒绝都在返回值里
   * （`ok`），拒绝的形态与 MCP 工具结果的 `error` 相同；只给 `cli` 与 `desktop` 连接，其余 `forbidden`。
   */
  'catalog.call': { params: CatalogCallParams; result: CatalogCallResult };
  /**
   * 给外部 Agent 的说明书按 CLI 面渲染好的文件（Agent 面设计 §8.6），`baocut skill install` 用。来源目录按
   * `BAOCUT_AGENT_SKILLS_DIR` → 打包资源 → 仓库根找；都没有时 `not-found`（`AGENT_SKILL_NOT_FOUND`），标记或占位符写错时
   * `conflict`（`AGENT_SKILL_INVALID`，带文件与行号）。只给 `cli` 与 `desktop` 连接，其余 `forbidden`。
   */
  'catalog.agentSkill': { params: Record<string, never>; result: CatalogAgentSkill };
  /**
   * 给外部 Agent 装说明书（Agent 面设计 §8.2）：两个宿主目录在全局与按目录装过的文件夹里的状态、App 自带的那份在哪、终端里的 `baocut`。
   * 浏览器也能看；装与移除只给 `cli` 与 `desktop` 连接。
   */
  'agentSkill.status': { params: Record<string, never>; result: AgentSkillStatus };
  /**
   * 装、更新、修复或换方式：没有的装上，BaoCut 的按给的 `mode` 重装（软链接指向 App 自带的那份）。任一处是 `foreign` 时整批不动，
   * `conflict`（`AGENT_SKILL_LOCATION_TAKEN`）；`root` 不是一个可用的文件夹时 `invalid-request`（`AGENT_SKILL_BAD_ROOT`）或
   * `not-found`（`AGENT_SKILL_ROOT_NOT_FOUND`）。
   */
  'agentSkill.install': { params: { targets: (AgentSkillTarget & { mode: AgentSkillInstallMode })[] }; result: AgentSkillStatus };
  /** 移除：软链接只删链接，副本连文件一起删（界面先确认）；`foreign` 同上拒绝。 */
  'agentSkill.remove': { params: { targets: AgentSkillTarget[] }; result: AgentSkillStatus };
  /**
   * 终端里的 `baocut` 入口（CLI 独立使用与发布 §3.2）：放入口的位置、状态，与终端里实际会找到哪一个。浏览器也能看；装与移除只给
   * `cli` 与 `desktop` 连接。
   */
  'cliEntry.status': { params: Record<string, never>; result: CliEntryStatus };
  /**
   * 装或修：macOS 与 Linux 在 `~/.local/bin/baocut` 放指向 App 入口的软链接，Windows 写转发脚本并把它的目录加进用户 PATH；
   * BaoCut 的入口（任何状态）改成指向本 App。`foreign` 时 `conflict`（`CLI_ENTRY_TAKEN`，带 `path`）；没有 App 入口（源码
   * Runtime）时 `unsupported`（`CLI_ENTRY_UNAVAILABLE`）；Windows 改用户 PATH 失败时 `internal`（`CLI_ENTRY_PATH_FAILED`，脚本已写好）。
   */
  'cliEntry.install': { params: Record<string, never>; result: CliEntryStatus };
  /**
   * 把入口所在的目录（`~/.local/bin`）加进用户 shell 的配置文件：追加 `pathHint` 那一行（带 `# added by BaoCut` 尾注），只在
   * 用户点了之后做。终端的 PATH 上已有这个目录或配置里已有那一行时不写。Windows 与认不出配置文件的 shell 时 `unsupported`
   * （`CLI_ENTRY_SHELL_UNKNOWN`，带 `path`）。`remove` 时 `~/.local/bin` 里没有别的东西才删掉这一行。
   */
  'cliEntry.addToPath': { params: Record<string, never>; result: CliEntryStatus };
  /** 移除 BaoCut 的入口（软链接只删链接；Windows 连同用户 PATH 里的那个目录）；`foreign` 同上拒绝，`none` 什么都不做。 */
  'cliEntry.remove': { params: Record<string, never>; result: CliEntryStatus };
  /** 受管外部工具（架构设计 §12.9）的状态：上次探测的结果（第一次调用时探测）。只在本机执行 `--version`，不联网。 */
  'externalTools.list': { params: Record<string, never>; result: { tools: ExternalToolStatus[] } };
  /** 重新探测（全部，或 `name` 这一个），返回全部工具的状态。 */
  'externalTools.detect': { params: { name?: string }; result: { tools: ExternalToolStatus[] } };
  /**
   * 下载一个受管工具到 Runtime Home 的 `tools/`：提交安装任务（`kind: 'toolInstall'`），立即返回 `jobId`。要显式的用户同意：
   * 不给 `consent: true` 时以 `conflict`（`TOOL_CONSENT_REQUIRED`，`details.offer` 是来源、版本、大小与许可）拒绝，不下载；
   * 给了就记下同意（`via`，默认 `app`）再提交。清单里摘要未知时 `conflict`（`TOOL_MANIFEST_INCOMPLETE`）；严格离线时
   * `conflict`（`OFFLINE_STRICT`）；不能由 BaoCut 下载的工具（ffmpeg）`invalid-request`（`TOOL_NOT_MANAGED`）。
   * 同一个工具已经在安装时返回那个任务。
   */
  'externalTools.install': {
    params: { name: string; consent?: boolean; via?: 'app' | 'cli'; commandId?: Id };
    result: ExternalToolInstallResult;
  };
  /**
   * 按原安装方式更新系统里的那一份（`status.update`）：提交更新任务（`kind: 'toolUpdate'`），立即返回 `jobId`；输出逐段写进
   * 任务记录的 `command`，结束后重新探测。要用户看过完整命令：`command` 与此刻的 `update.command` 不同或没给时以 `conflict`
   * （`TOOL_UPDATE_CONFIRM_REQUIRED`，`details.update` 是此刻的办法）拒绝，不执行。判断不了安装方式、或是受管副本时
   * `conflict`（`TOOL_UPDATE_UNSUPPORTED`）；要管理员权限等不能代为执行时 `conflict`（`TOOL_UPDATE_MANUAL`，`details.update`）；
   * 严格离线时 `conflict`（`OFFLINE_STRICT`）；正在安装、或有流程正在用它时 `conflict`（`TOOL_IN_USE`）。同一个工具已经在
   * 更新时返回那个任务。
   */
  'externalTools.update': { params: { name: string; command?: string; commandId?: Id }; result: ExternalToolUpdateResult };
  /**
   * 指定（或用 null 清除）一个工具的路径：用户自己装的那一份优先于受管副本与 PATH。先执行一次 `--version` 核对，
   * 不能运行时 `invalid-request`（`TOOL_UNAVAILABLE`）。只记路径，不代表同意使用下载工具。
   */
  'externalTools.setPath': { params: { name: string; path: string | null }; result: { tool: ExternalToolStatus } };
  /** 删除受管副本（不动系统里的与用户指定的）。正在安装、更新，或有流程正在用它时 `conflict`（`TOOL_IN_USE`）。 */
  'externalTools.remove': { params: { name: string }; result: { tool: ExternalToolStatus } };
  /** 记下（`grant: true`）或撤回（`grant: false`）用户对一个工具的同意。撤回之后用它的流程拒绝执行。 */
  'externalTools.consent': { params: { name: string; grant: boolean; via?: 'app' | 'cli' }; result: { tool: ExternalToolStatus } };
  /**
   * 这台机器上下载工具能读到 Cookie 的浏览器（下载视频的「网站登录」）：按 yt-dlp 的查找规则看各浏览器的 Cookie 库在不在，
   * 最近改过的在前。每次调用都重新看；只看文件在不在与修改时间，不读 Cookie 内容，不运行下载工具。`platform` 是 Runtime
   * 所在主机的平台（`process.platform` 的取值：darwin、win32、linux…）：下载在那台主机上运行，界面按它提示系统授权。
   */
  'externalTools.cookieBrowsers': { params: Record<string, never>; result: { platform: string; browsers: CookieBrowserInfo[]; fullDiskAccess?: FullDiskAccess } };
  /**
   * 导出（架构设计 §9.11、§9.13）：冻结视频的当前版本并预检，立即返回 `jobId`；之后的编辑不影响这个导出。
   * 预检不过时不创建任务，以 `RpcError.details.code` 给出原因（`EXPORT_*`、`ASSET_MISSING`、`ASSET_CHANGED`，命令与协议规范 §11.4）。
   */
  'exports.create': { params: ExportCreateRequest; result: { jobId: Id } };
  /** 一个导出任务的记录；不是导出的任务 `not-found`。 */
  'exports.get': { params: { jobId: Id }; result: JobRecord };
  /** 导出任务，新的在前；给 `videoId` 时只列这个视频的。 */
  'exports.list': { params: { videoId?: Id }; result: { jobs: JobRecord[] } };
  /**
   * 字幕或文稿的正文，不写文件、不建任务（导出面板文稿页的预览与「复制文本」）：与 `exports.create` 同一套冻结、预检与写法，
   * 正文与同样设置导出的文件逐字节相同；预检的拒绝码也相同（目标目录的那几项除外，这里不碰目标目录）。只读。
   */
  'exports.renderText': { params: ExportRenderTextRequest; result: ExportRenderTextResult };
  /** 一个产物（`sha256:<hex>`）的受限读取句柄，同 `media.resolve`（架构设计 §4.5）。没有这个产物时 `not-found`。 */
  'artifacts.openHandle': { params: { artifactId: string }; result: MediaHandle };

  /**
   * 用户库（架构设计 §5.9）：术语表、音色与品牌库。条目的变化经 `library` 主题送达。
   * 不给 `library` 时列出全部库；`kind` 只留这一种（例如 `translation`、`image`）。
   */
  'library.list': { params: { library?: LibraryName; kind?: string }; result: { entries: LibraryEntrySummary[] } };
  /** 一个条目的当前版本，或一个还保留着的旧版本（被任务固定的）。没有时 `not-found`。 */
  'library.get': { params: LibraryEntryRef; result: { entry: LibraryEntry } };
  /**
   * 新建或修改一个条目：内容不变时不产生新版本（`changed: false`）。带文件的种类由 `source` 提供文件，Runtime 按内容识别类型，
   * 不看扩展名。内容不合规时 `invalid-request`（`LIBRARY_FORMAT_INVALID`）。
   */
  'library.put': { params: LibraryPutParams; result: { entry: LibraryEntry; created: boolean; changed: boolean } };
  /** 删除一个条目。已经进入视频的拷贝不受影响；音色在各 Provider 上的克隆转为 `stale`。 */
  'library.remove': { params: { library: LibraryName; id: Id }; result: { removed: true } };
  /**
   * 导入一个交换文件，新建一个条目：术语表的 Markdown、音色包 `.bcvoice`、品牌库的媒体文件或 `baocut.library-item` JSON。
   * 类型按内容识别，不看扩展名；认不出或校验不通过时 `invalid-request`（`LIBRARY_FORMAT_INVALID`）。
   */
  'library.import': { params: { path: string; commandId?: Id }; result: { entry: LibraryEntry } };
  /** 把一个条目写成交换文件（格式见架构设计 §5.9）。目标已存在时 `conflict`，不覆盖。 */
  'library.export': { params: { entry: LibraryEntryRef; path: string }; result: LibraryExportResult };
  /**
   * 把一个条目拷进视频：一笔普通的编辑事务。图片、视频、贴纸与字体以 `managed` 方式导入为素材，来源记下库条目与版本；
   * 字幕样式写成一份 `caption-style` 文档（给了 `captionItemIds` 时同一事务里设为这些字幕的样式）。
   * 术语表、音色与颜色不能这样进入视频（`LIBRARY_ENTRY_NOT_APPLICABLE`）。
   */
  'library.applyToVideo': { params: LibraryApplyParams; result: LibraryApplyResult };
  /**
   * 视频里启用的库条目（架构设计 §5.9）：哪一步用哪几张术语表、哪个说话人用哪个音色，记在视频的 `library-selection` 文档里。
   * 新视频建好时按条目的 `defaultEnabled` 写一份（只在有默认启用的术语表时）；之后只经 `setVideoSelection` 改。
   */
  'library.getVideoSelection': { params: { videoId: Id }; result: VideoLibrarySelection };
  /**
   * 改视频里启用的条目：一笔普通的编辑事务。术语表要在库里、种类与步骤相符（`transcribe` 只放转写用，`translate` 只放翻译用），
   * 否则 `LIBRARY_ENTRY_NOT_APPLICABLE`；库里没有的条目 `not-found`；`library:` 音色要在库里，说话人要在那份转写里。
   */
  'library.setVideoSelection': { params: LibrarySetSelectionParams; result: LibrarySetSelectionResult };
  /** 条目文件（品牌库的媒体、音色的参考录音）的短期读取句柄，同 `artifacts.openHandle`。没有文件的条目 `not-found`。 */
  'library.openHandle': { params: LibraryEntryRef; result: MediaHandle };
  /**
   * 在一个 Provider 上克隆库里的音色（架构设计 §5.9）：立即返回任务的 `jobId`（`kind: 'voiceClone'`），进度与结果经 `jobs` 主题。
   * 没有授权声明时 `conflict`（`VOICE_CONSENT_REQUIRED`）；Provider 没有克隆接口时 `invalid-request`（`VOICE_CLONE_UNSUPPORTED`）；
   * 上传参考录音是数据外发（数据种类 `audio`），没有覆盖它的授权时 `forbidden`（`GRANT_REQUIRED`、`BUDGET_EXCEEDED`……）。
   */
  'library.createVoiceClone': { params: VoiceCloneCreateParams; result: { jobId: Id } };
  /**
   * 删除一个克隆：先请求远端删除，成功（或远端已经没有）后清掉记录。远端删除失败时记录保留，以 Provider 的错误码报告
   * （`PROVIDER_*`）。Provider 没有删除接口（`voiceClone.manualDelete`）时只清记录，结果是 `remote: 'manual'` 与留在那边的 `voiceId`。
   * 删除了的音色留下的克隆也能这样删。
   */
  'library.removeVoiceClone': { params: VoiceCloneRemoveParams; result: VoiceCloneRemoveResult };
  /**
   * 记下用户在一个 Provider 上已经建好的音色 ID（架构设计 §5.9），之后 `library:<id>` 在那个 Provider 上就用它合成。不联网、不试探
   * ID 对不对：填错时第一次合成由 Provider 报告。Provider 没有一只语音模型收自己的音色时 `invalid-request`
   * （`VOICE_LINK_UNSUPPORTED`）；那家已有克隆、或正在克隆时 `conflict`（`VOICE_CLONE_EXISTS`、`VOICE_CLONE_IN_PROGRESS`）；
   * 没有本人声明时 `conflict`（`VOICE_CONSENT_REQUIRED`）。
   */
  'library.linkVoice': { params: VoiceLinkParams; result: { entry: LibraryEntry<'voices'> } };
  /**
   * 清掉本机记的音色 ID，不动 Provider 那边的音色。没有填过时 `not-found`；没有录音的音色的最后一个 ID 以 `conflict`
   * （`VOICE_LINK_LAST`）拒绝。
   */
  'library.unlinkVoice': { params: VoiceUnlinkParams; result: { entry: LibraryEntry<'voices'> } };

  /**
   * 创作模板目录（模板包规范 §6）：内置目录与 Runtime Home 下 `templates/` 里的全部可用模板，以及跳过的模板目录与原因。
   * 每次调用都重新读目录，用户放进新模板之后再列一次就能看到。顺序不是合同。每个模板按 `language`（通常是界面语言，
   * 缺省为 Runtime 的界面语言）挑一个语言版本（模板包规范 §3.6），清单的文案已经换成它。
   */
  'templates.list': { params: { language?: string }; result: TemplateListResult };
  /**
   * 一个模板的清单与提示词全文，按 `language` 挑语言版本（同 `templates.list`）。没有这个模板（或它没能加载）时 `not-found`
   * （`TEMPLATE_NOT_FOUND`）。
   */
  'templates.get': { params: { id: string; language?: string }; result: TemplateDetail };
  /**
   * 模板随附文件的短期读取句柄，同 `artifacts.openHandle`。`path` 是清单里登记的 `cover.file`、`preview.file` 或 `assets[].path`；
   * 没登记的路径 `not-found`（`TEMPLATE_FILE_NOT_FOUND`），模板目录里别的文件（含 `prompt.md`）也一样。
   */
  'templates.openHandle': { params: { id: string; path: string }; result: MediaHandle };

  /**
   * 随应用分发的贴纸（`sticker-packs.ts` 的目录）的短期读取句柄，同 `artifacts.openHandle`：元素面板画缩略图用。
   * `file: 'thumbnail'` 取内置主播随包的缩略图。目录里没有的 ID、或要缩略图的不是内置主播时 `not-found`（`STICKER_NOT_FOUND`）。
   */
  'stickers.openHandle': { params: StickerHandleParams; result: MediaHandle };
  /**
   * 把一张随包贴纸拷进视频：一笔普通的编辑事务（`importAsset`，`managed`），来源记 `origin: 'sticker-pack'`、
   * `source.stickerPack: { id }`（视频格式规范 §4.1）。之后与应用里的那份无关。放到时间线上由调用方另外编辑。
   */
  'stickers.applyToVideo': { params: StickerApplyParams; result: StickerApplyResult };

  /**
   * Codex Pets（`pets.ts` 的目录）的短期读取句柄，同 `artifacts.openHandle`：元素面板画格子用。图集与缩略图从上游取进本机
   * 缓存，之后离线也能用。目录里没有的 pet 是 `not-found`（`PET_NOT_FOUND`）；取不下来是 `internal`（`ONLINE_ASSET_UNAVAILABLE`）。
   */
  'pets.openHandle': { params: PetHandleParams; result: MediaHandle };
  /**
   * 把一只 pet 贴进视频：图集待机那一行编成循环 APNG，再以一笔普通的编辑事务拷进视频（`importAsset`，`managed`），
   * 来源记 `origin: 'codex-pet'`、`source.codexPet`（视频格式规范 §4.5）。图集解不开或尺寸不对时 `invalid-request`（`PET_SHEET_INVALID`）。
   */
  'pets.applyToVideo': { params: PetApplyParams; result: PetApplyResult };

  /**
   * Agent 的 skill 目录（架构设计 §3.8）：内置目录与 `<Runtime Home>/skills/` 里的全部可用 skill、各自的开关，以及跳过的目录与原因。
   * 每次调用都重新读目录。顺序不是合同。
   */
  'skills.list': { params: Record<string, never>; result: SkillListResult };
  /** 一个 skill 的摘要、`SKILL.md` 全文与文件清单。没有这个 skill（或它没能加载）时 `not-found`（`SKILL_NOT_FOUND`）。 */
  'skills.get': { params: { id: string; revision?: number }; result: SkillDetail };
  /**
   * 读 skill 目录里的一个文本文件。`path` 必须是 `skills.get` 文件清单里的路径，否则 `not-found`（`SKILL_FILE_NOT_FOUND`）；
   * 超过 `SKILL_LIMITS.readFileBytes` 时 `invalid-request`（`SKILL_FILE_TOO_LARGE`），不是 UTF-8 文本时 `invalid-request`（`SKILL_FILE_NOT_TEXT`）。
   */
  'skills.readFile': { params: { id: string; path: string; revision?: number }; result: SkillFileContent };
  /**
   * skill 目录里任一文件（含图片、音频等二进制）的短期读取句柄，同 `templates.openHandle`：详情页画素材、播放音频用。
   * 不在文件清单里 `not-found`（`SKILL_FILE_NOT_FOUND`）；`revision` 不在保留的版本里 `not-found`（`SKILL_VERSION_NOT_FOUND`）。
   */
  'skills.openHandle': { params: { id: string; path: string; revision?: number }; result: MediaHandle };
  /** 保留的版本，新的在前（架构设计 §3.8「版本」）。内置 skill 为空清单。 */
  'skills.versions': { params: { id: string }; result: SkillVersionsResult };
  /**
   * 开关一个 skill（内置的也可以）。只存与来源默认值不同的差量。对已经在运行的原生会话不生效：会话开始时的 skill 索引是那时的开关，
   * 之后新开的原生会话才按新的开关（架构设计 §3.8）。
   */
  'skills.setEnabled': { params: { id: string; enabled: boolean }; result: SkillChangeResult };
  /**
   * 从本地文件夹添加（架构设计 §12.9）：把文件夹复制进 `<Runtime Home>/skills/<id>/`，`id` 不给时由文件夹名规范化；归「我的」，默认开。
   * 文件夹不存在时 `not-found`（`SKILL_SOURCE_NOT_FOUND`）；没有 `SKILL.md`、front matter 不合规、含符号链接时 `invalid-request`
   * （`SKILL_INVALID`）；超过文件数或总大小上限时 `invalid-request`（`SKILL_TOO_LARGE`）；目标已存在或与已有 skill 同 id 时
   * `conflict`（`SKILL_EXISTS`），不覆盖。错误的 `details` 带 `skillId` 与将写入的 `path`。Web 会话不开放。
   */
  'skills.add': { params: { path: string; id?: string; commandId?: Id }; result: SkillChangeResult };
  /**
   * 从 GitHub 导入（架构设计 §12.9）：`url` 是 `owner/repo`、`https://github.com/<owner>/<repo>` 或
   * `https://github.com/<owner>/<repo>/tree/<ref>/<子目录>`（`ref` 取 `tree/` 之后的一段）。只取那个目录里的文件，不执行任何内容，
   * 复制进 `<Runtime Home>/skills/<id>/` 并记下地址、`ref` 与提交；归「第三方」，默认关。`id` 不给时由子目录名（仓库根时是仓库名）规范化。
   * 地址不认识时 `invalid-request`（`SKILL_GITHUB_URL_INVALID`）；仓库、`ref` 或子目录不存在时 `not-found`（`SKILL_SOURCE_NOT_FOUND`）；
   * 网络失败或被限流时 `conflict`（`SKILL_GITHUB_NETWORK`、`SKILL_GITHUB_RATE_LIMITED`）；严格离线时 `conflict`（`OFFLINE_STRICT`）；
   * 其余同 `skills.add`（`SKILL_INVALID`、`SKILL_TOO_LARGE`、`SKILL_EXISTS`，冲突在联网之前就查）。Web 会话不开放。
   */
  'skills.importGithub': { params: { url: string; id?: string; commandId?: Id }; result: SkillChangeResult };
  /**
   * 移除一个「我的」或「第三方」skill：删掉 `<Runtime Home>/skills/<id>/` 与它的开关记录。内置的 `invalid-request`
   * （`SKILL_BUILTIN_NOT_REMOVABLE`），只能关。Web 会话不开放。
   */
  'skills.remove': { params: { id: string }; result: SkillRemoveResult };
  /**
   * 认一个上传包（zip 文件或文件夹，架构设计 §3.8「上传包」）：列出候选、略过的条目与同名冲突，不写任何东西。读不了时
   * `invalid-request`（`SKILL_PACKAGE_INVALID`），一个 `SKILL.md` 都没有时 `invalid-request`（`SKILL_INVALID`）。Web 会话不开放。
   */
  'skills.inspectPackage': { params: { path: string }; result: SkillPackageInspection };
  /**
   * 按选择安装上传包里的候选：`new` 新装（同名 `SKILL_EXISTS`）、`update` 给同名的个人 skill 存一个新版本（不是个人的
   * `SKILL_NOT_EDITABLE`）、`copy` 另存为副本（`conflict.copyId`）。有 `issue` 的候选 `SKILL_PACKAGE_INVALID`。Web 会话不开放。
   */
  'skills.installPackage': { params: { path: string; picks: SkillPackagePick[]; commandId?: Id }; result: SkillInstallResult };
  /** 新建一个空白的个人 skill：`body` 是界面按语言给的正文模板，front matter 由 Runtime 写。id 由 `name` 规范化，占用时加 `-2`…。 */
  'skills.create': {
    params: { name: string; title?: string; description: string; body: string; commandId?: Id };
    result: SkillChangeResult;
  };
  /** 把一个 skill（内置的也可以）复制成个人 skill，从第 1 版起；id 是 `<id>-2` 起第一个空的。 */
  'skills.duplicate': { params: { id: string; title?: string; commandId?: Id }; result: SkillChangeResult };
  /**
   * 改个人 skill 的文件并存成一个新版本。`baseRevision` 不是当前版本时 `conflict`（`SKILL_REVISION_CONFLICT`）；不是个人的
   * `SKILL_NOT_EDITABLE`；删 `SKILL.md`、改完不合规时 `SKILL_INVALID`；超过上限 `SKILL_TOO_LARGE`。Web 会话不开放。
   */
  'skills.write': {
    params: { id: string; baseRevision: number; changes: SkillFileChange[]; note?: string; commandId?: Id };
    result: SkillChangeResult;
  };
  /** 把一个旧版本存成新版本，不改写历史。Web 会话不开放。 */
  'skills.restore': { params: { id: string; revision: number; commandId?: Id }; result: SkillChangeResult };
  /** 把当前版本打成 zip 写到 `path`（不含点开头的条目与版本记录）。Web 会话不开放。 */
  'skills.export': { params: { id: string; path: string }; result: { path: string } };

  /**
   * 品牌设定 `BRAND.md`（架构设计 §3.8「项目品牌与全局品牌」）：全局的一份（有时排第一）与有它的未归档项目。每次调用都重新读磁盘。
   * 下面各方法的 `projectId` 都可以是 `GLOBAL_BRAND_ID`，指 Runtime Home 根目录的那份。
   */
  'brands.list': { params: Record<string, never>; result: { brands: ProjectBrandSummary[] } };
  /** 一个项目的 `BRAND.md` 全文与 `brand/` 的文件清单；没有时 `brand` 与 `content` 为 null。没有这个项目时 `PROJECT_NOT_FOUND`。 */
  'brands.get': { params: { projectId: Id }; result: ProjectBrandDetail };
  /** 读 `BRAND.md` 或 `brand/` 里的一个文本文件；其余路径 `not-found`（`BRAND_NOT_FOUND`）。 */
  'brands.readFile': { params: { projectId: Id; path: string }; result: SkillFileContent };
  /** `BRAND.md` 或 `brand/` 里任一文件的短期读取句柄。 */
  'brands.openHandle': { params: { projectId: Id; path: string }; result: MediaHandle };
  /** 写 `BRAND.md` 与 `brand/`：没有 `BRAND.md` 时由这次建出来，写完必须有。Web 会话不开放。 */
  'brands.write': { params: { projectId: Id; changes: SkillFileChange[]; commandId?: Id }; result: { brand: ProjectBrandSummary } };
  /** 从一个 skill 生成 `BRAND.md`（正文去掉 front matter，素材进 `brand/`，脚本不带）。已有时 `conflict`（`BRAND_EXISTS`）。Web 会话不开放。 */
  'brands.createFromSkill': { params: { projectId: Id; skillId: string; commandId?: Id }; result: { brand: ProjectBrandSummary } };

  /**
   * 共享这台电脑的模型能力（节点协议规范 §10）：开启节点服务并生成一个配对码。已经开着时按新参数重启监听。
   * 端口被占用时不报错：`listening` 为 false，`error` 说明原因。
   */
  'nodes.share.start': { params: ShareStartParams; result: ShareStatus };
  /** 关闭共享：取消并删除全部远端任务，停止监听。已配对的客户端保留。 */
  'nodes.share.stop': { params: Record<string, never>; result: ShareStatus };
  'nodes.share.status': { params: Record<string, never>; result: ShareStatus };
  /** 作废旧配对码并生成新的，同时解除配对锁定。共享没有开启时返回 `conflict`。 */
  'nodes.share.pairingCode': { params: Record<string, never>; result: ShareStatus };
  /** 吊销一个客户端：令牌立即失效，它的远端任务取消并删除。 */
  'nodes.share.revoke': { params: { clientId: string }; result: ShareStatus };
  /**
   * 打开或关闭一种模型能力的共享，立即生效（健康端点随即报告；关闭后新任务以 `403 CAPABILITY_DISABLED` 拒绝，已接受的任务照常跑完）。
   * 状态持久。`capability` 不是节点支持共享的模型能力（`NODE_SHAREABLE_CAPABILITIES`）时 `invalid-request`。
   */
  'nodes.share.setCapability': { params: { capability: string; enabled: boolean }; result: ShareStatus };
  /** 在局域网里找开着共享的节点（macOS 用 mDNS；其他平台返回空列表）。不含这台电脑自己。 */
  'nodes.discover': { params: { timeoutMs?: number }; result: { nodes: DiscoveredNode[] } };
  /**
   * 用节点上显示的配对码配对，令牌只存在本机。失败时返回 `conflict`，`details.code` 为 `REMOTE_NODE_REJECTED`
   * （`details.reason`：`pairing-code-invalid`、`pairing-locked`、`version`、`source-not-allowed`）或 `REMOTE_NODE_LOST`（连接不上）。
   */
  'nodes.pair': { params: { host: string; port: number; code: string; alias?: string }; result: { node: PairedNode } };
  /** 已配对的节点，每个带一次实时的健康探测（2 秒超时）。 */
  'nodes.list': { params: Record<string, never>; result: { nodes: PairedNode[] } };
  /** 只删本机的记录与令牌；节点那边的配对由节点的用户吊销。 */
  'nodes.remove': { params: { nodeId: string }; result: Record<string, never> };

  /** 对外服务（架构设计 §4.8）：全部服务的状态。节点服务的状态是 `nodes.share.status` 的投影。 */
  'services.list': { params: Record<string, never>; result: { services: ServiceStatus[] } };
  /**
   * 开启一个服务。已经开着时原样返回。端口被占用时不报错：状态为 `error`，`error` 说明原因。
   * 这个版本没有提供的服务以 `conflict` 拒绝，`details.code` 为 `SERVICE_NOT_AVAILABLE`。节点服务等同 `nodes.share.start`（不带参数）。
   */
  'services.start': { params: { serviceId: ServiceId }; result: { service: ServiceStatus } };
  /** 停止一个服务：断开已有连接，待处理的审批按取消处理；它提交的 Job 保留。 */
  'services.stop': { params: { serviceId: ServiceId }; result: { service: ServiceStatus } };
  /**
   * 改一个服务的配置（随 Runtime 启动、端口、访问策略），原子落盘后生效；开着时改端口会按新端口重启监听。
   * 节点服务以 `invalid-request` 拒绝：它的配置用 `nodes.share.*`。
   */
  'services.configure': { params: ServiceConfigureParams; result: { service: ServiceStatus } };
  /** 处理一条服务审批。已经处理过、超时或取消的返回 `already-resolved`。 */
  'services.respondToApproval': {
    params: { approvalId: Id; decision: ServiceApprovalDecision };
    result: { status: 'allowed' | 'denied' | 'already-resolved' };
  };
  /** 为 MCP 服务发放一个客户端令牌。令牌明文只在这里返回一次，Runtime 只存哈希。 */
  'services.mcp.createClient': { params: { name: string }; result: { client: ServiceClient; token: string } };
  'services.mcp.listClients': { params: Record<string, never>; result: { clients: ServiceClient[] } };
  /** 吊销一个客户端：它的令牌立即失效。没有这个客户端时 `not-found`。 */
  'services.mcp.revokeClient': { params: { clientId: string }; result: { clients: ServiceClient[] } };
  /** 连接信息：地址、请求头形状与可粘贴的配置片段，不含令牌明文。给 `clientId` 时片段里写上客户端名。 */
  'services.mcp.connectionInfo': { params: { clientId?: string }; result: McpConnectionInfo };
  /** 为模型接口服务发放一个客户端令牌：规则同 `services.mcp.createClient`，两个服务的令牌互不通用。 */
  'services.modelApi.createClient': { params: { name: string }; result: { client: ServiceClient; token: string } };
  'services.modelApi.listClients': { params: Record<string, never>; result: { clients: ServiceClient[] } };
  /** 吊销一个客户端：它的令牌立即失效。没有这个客户端时 `not-found`。 */
  'services.modelApi.revokeClient': { params: { clientId: string }; result: { clients: ServiceClient[] } };
  /** 连接信息：基址（OpenAI SDK 的 `baseURL`）、请求头形状与片段，不含令牌明文。 */
  'services.modelApi.connectionInfo': { params: { clientId?: string }; result: ModelApiConnectionInfo };
  /**
   * 设置一条别名（同名的替换）：模型名 → 一种能力下的 Provider 与模型（`modelId` 不给时用该 Provider 的默认模型）。
   * 不检查目标此刻是否可用：不可用时请求按 §4.8 回答 404 或 503。返回整张别名表。
   */
  'services.modelApi.setAlias': {
    params: { alias: string; capability: ModelApiAlias['capability']; providerId: string; modelId?: string };
    result: { aliases: ModelApiAlias[] };
  };
  /** 删除一条别名；没有这条时 `not-found`。返回整张别名表。 */
  'services.modelApi.removeAlias': { params: { alias: string }; result: { aliases: ModelApiAlias[] } };
  /**
   * 为浏览器生成一个访问链接（架构设计 §4.8）：`http://127.0.0.1:<port>/#code=<一次性代码>`。代码放在 fragment 里，
   * 不进服务器日志与 Referer；只能换一次会话，`WEB_ACCESS_CODE_TTL_MS` 之后作废。给 `video`（videoId）时链接直达这个视频的
   * 编辑器：路径与查询是 `webVideoHref` 的结果（`/home?video=<JSON 的 FileTarget>`），fragment 里仍只有代码；找不到这个视频时
   * `not-found`（`details.code: 'VIDEO_NOT_FOUND'`）。Web 服务没有开着时以 `conflict` 拒绝（`details.code: 'SERVICE_NOT_RUNNING'`）。
   * 浏览器会话自己不能调用这个方法。
   */
  'services.web.createAccessLink': { params: { video?: Id }; result: WebAccessLink };
  /**
   * 一部视频的审片链接（架构设计 §4.8「审片链接」）：`http://127.0.0.1:<port>/review/<videoId>#key=<审片密钥>`，只能进这部视频的
   * 审片页。密钥由 Web 服务存着的一份随机数与 videoId 算出：同一部视频、同一个端口，链接始终是同一条，可以反复打开，
   * Runtime 重启后照样有效。Web 服务没开时先开起来，并把它设成随 Runtime 启动（`autostartEnabled` 说这次是不是由它打开的）。
   * 找不到这个视频时 `not-found`（`details.code: 'VIDEO_NOT_FOUND'`）。浏览器会话自己不能调用这个方法。
   */
  'services.web.reviewLink': { params: { video: Id }; result: WebReviewLink };
  /** 当前的浏览器会话（不含会话令牌）。 */
  'services.web.listSessions': { params: Record<string, never>; result: { sessions: WebSession[] } };
  /** 吊销一个浏览器会话：它的连接立即断开，cookie 随即失效。没有这个会话时 `not-found`。 */
  'services.web.revokeSession': { params: { sessionId: string }; result: { sessions: WebSession[] } };

  /** Runtime 持有的偏好设置（架构设计 §5.10）。不给 `keys` 时返回全部；不认识的键 `invalid-request`。 */
  'settings.get': { params: { keys?: SettingKey[] }; result: SettingsView };
  /**
   * 改一组设置：整批校验（未知的键、不合 schema 的值整批 `invalid-request`，一个也不保存），校验通过后原子落盘再生效。
   * `null` 表示恢复默认值。返回新的完整视图；有效值变了的键经 `settings` 主题送 `settings.updated`。
   */
  'settings.set': { params: { values: { [K in SettingKey]?: SettingInputValues[K] | null } }; result: SettingsSnapshot };

  /** `tail`：会话主题的快照只送最近几个回合（`ConversationSnapshot.offset`）；别的主题不看。补发（replay）不受影响。 */
  subscribe: {
    params: { topic: Topic; afterSeq?: Seq; tail?: number };
    result: { mode: 'snapshot'; seq: Seq; snapshot: unknown } | { mode: 'replay'; seq: Seq; events: SequencedEvent<unknown>[] };
  };
  unsubscribe: { params: { topic: Topic }; result: { ok: true } };
}

/** 一个文件（或视频目录）的定位：Space 条目，或某个会话工作目录、项目目录里的相对路径。 */
export type FileTarget = { entryId: Id } | { conversationId: Id; path: string } | { projectId: Id; path: string };

/** `projects.files.list` 的一项。`path` 相对根目录，用 `/` 分隔，可以原样交给 `{ conversationId, path }`。 */
export interface ProjectFileEntry {
  path: string;
  name: string;
  isDir: boolean;
  /** 文件的字节数；目录为 null。 */
  size: number | null;
  /**
   * 最后修改时间；视频目录取 `video.db` 的修改时间。
   */
  modifiedAt: string | null;
  /**
   * 认得出的媒体与文档类型（与 Space 同一套分类）；含 `video.db` 的目录是 `video`；其余为 null。
   */
  kind: SpaceEntryKind | null;
}

export interface ProjectFilesList {
  /** 根目录的绝对路径（登记的路径，不解析符号链接）。 */
  root: string;
  entries: ProjectFileEntry[];
  /** 超过 `limit` 或查找的上限，只返回了一部分。 */
  truncated: boolean;
}

/** 一个已打开的视频里的素材版本。不给版本时取当前版本。 */
export interface AssetTarget {
  videoId: Id;
  assetId: Id;
  revision?: Revision;
}

/**
 * 视频条目里的素材版本，不要求视频已经打开（`space.hitMoments` 给的那一段就地播放）。按视频目录找，与 Space 缩略图同一条只读的路。
 */
export interface SpaceAssetTarget {
  entryId: Id;
  assetId: Id;
  revision: Revision;
}

/** 会话里某条用户消息带的附件（`AttachmentRef.id`）。只读：媒体通道核对它确实出现在这条会话的消息里。 */
export interface AttachmentTarget {
  conversationId: Id;
  attachmentId: Id;
}

/**
 * 桌面端的本机文件（架构设计 §4.5）：工作目录之外、没有产物记录的文档或媒体副本，在文件标签里只读预览。绝对路径；
 * Runtime 只对桌面客户端发放，以文件自己的目录为根检查，只给普通文件。不是 `FileTarget`：不能拿去打开、删除视频。
 */
export interface LocalFileTarget {
  localPath: string;
}

/**
 * 媒体通道的定位：文件，或一个已打开的视频里的素材（受管理的素材在视频目录的 `blobs/` 里），或视频条目里的素材版本，
 * 或会话里某条消息附的图片，或桌面端的本机文件。
 */
export type MediaTarget = FileTarget | AssetTarget | SpaceAssetTarget | AttachmentTarget | LocalFileTarget;

export interface VideoOpenResult {
  ref: VideoRef;
  /** 订阅 `video:<id>` 主题之前的首份快照；界面随后订阅主题，从它的序号接上。 */
  snapshot: VideoTopicSnapshot;
}

export interface EditResult {
  receipt: TransactionReceipt;
  /** 同一个 `commandId` 重试时为 true：返回的是第一次提交的回执，没有再提交一次。 */
  replayed: boolean;
}

export interface SubtitleTrack {
  /** 取这个字幕文件用的定位，与视频同一个来源目录。 */
  target: FileTarget;
  fileName: string;
  /** 与视频同名（去掉扩展名之后相同，或只多出语言之类的后缀）。同名的排在前面。 */
  matched: boolean;
  /** 同名时视频名之后的部分，例如 `zh`、`en.forced`；没有时为 null。 */
  tag: string | null;
}

export type FileContentKind = 'text' | 'image' | 'pdf' | 'audio' | 'video' | 'archive' | 'binary';
export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be';

/** `progress`：兼容副本编码到了源时长的几成（0–1）；还不知道时省略。 */
export type MediaPlayback = { status: 'pending'; retryAfterMs: number; progress?: number } | { status: 'ready'; media: MediaHandle };

export interface MediaHandle {
  /** Runtime 根据至多 64 KiB 的文件前缀识别；旧 Runtime 可以不提供。 */
  contentKind?: FileContentKind;
  textEncoding?: TextEncoding;
  url: string;
  mimeType: string;
  size: number;
  fileName: string;
  expiresAt: string;
}

/** 要找的一个字体 face：族名、字重（1–1000）与是否斜体（排字时点的名）。 */
export interface FontFaceQuery {
  family: string;
  weight: number;
  italic: boolean;
}

/**
 * 把字体文件里的一个 face 抽成单独的字体：新字体共 `size` 字节，开头是 `header`（十六进制），其余每张表从原文件的
 * `from` 起取 `length` 个字节放到新字体的 `to` 处（表之间的空隙是 0）。
 */
export interface FontFaceLayout {
  faceIndex: number;
  /** 原文件的字节数。 */
  fileSize: number;
  size: number;
  header: string;
  tables: { from: number; length: number; to: number }[];
}

/**
 * 找不到一个 face 的原因：`not-found` 本机与下载缓存都没有这个族（也不在字体目录里）；`too-large` 有，但抽出来超过上限；
 * `downloadable` 在字体目录里、没下载（自动下载关着、严格离线，或这次没要求下载）；`downloading` 正在下载（`jobId`），
 * 下载完再问一次就有；`download-failed` 最近一次下载失败（`code`），过一会儿或用 `fonts.download` 再试。
 */
export type FontMissingReason = 'not-found' | 'too-large' | 'downloadable' | 'downloading' | 'download-failed';

/** `fonts.resolve` 的结果：找到的 face（按请求的次序，重复的只给一次）与它所在文件的读取句柄，找不到的与原因。 */
export interface FontsResolveResult {
  /** `source`：`local` 本机字体，`downloaded` 下载缓存。 */
  faces: (FontFaceQuery & FontFaceLayout & { source: 'local' | 'downloaded'; file: MediaHandle })[];
  missing: (FontFaceQuery & { reason: FontMissingReason; jobId?: Id; code?: FontDownloadErrorCode | 'CANCELLED' })[];
}

/**
 * 素材声音的峰值。`peaks` 是 base64 编码的字节，一个字节一格：那段源时间里（声道混合之后）的最大绝对振幅，
 * 0–255 对应静音到满幅，没有归一化。第 `i` 格从源时间 `i / binsPerSecond` 秒开始。素材没有声音时是 `no-audio`。
 */
export type MediaPeaks =
  { status: 'ready'; binsPerSecond: number; peaks: string } | { status: 'pending'; retryAfterMs: number } | { status: 'no-audio' };

/**
 * 代码包目录的受限读取地址：`url` 是目录的前缀（以 `/` 结尾），包内文件接在后面；`entry` 是入口页面在包内的相对路径。
 * 与文件句柄一样不可猜、有期限、每次使用顺延；地址本身就是凭证（Web 上沙箱 iframe 里的请求带不上会话 cookie）。
 * `isolation: 'origin'`：`url` 在一个只给代码包的专用来源上（Web 服务的代码包端口，架构设计 §4.5「代码包来源」），宿主的 iframe
 * 可以加 `allow-same-origin`，页面用那个来源；没有这个字段时 iframe 只能是不透明来源的沙箱。
 */
export interface BundleHandle {
  url: string;
  entry: string;
  expiresAt: string;
  isolation?: 'origin';
}

export interface MediaThumbnail {
  mimeType: 'image/jpeg';
  /** base64 编码的图片。 */
  data: string;
  /** 实际取帧的源时间（秒）：请求的时间按 0.1 秒取整、限制在素材时长之内。 */
  at: number;
}

export type RpcMethod = keyof RpcMethods;
export type RpcParams<M extends RpcMethod> = RpcMethods[M]['params'];
export type RpcResult<M extends RpcMethod> = RpcMethods[M]['result'];

/**
 * Agent 列表与偏好：设置页与会话选择器共用。`drivers` 是每个 Driver 最近一次的探测结果（启动时来自磁盘缓存，`checkedAt`
 * 是那次探测的时间）；还没有任何结果、正在首次探测的 Driver 不在里面，列在 `checking`。`agents` 主题推送新视图。
 */
export interface AgentsView {
  drivers: DriverInfo[];
  checking: DriverId[];
  preferences: AgentPreferences;
}
