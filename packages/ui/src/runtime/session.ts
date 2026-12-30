import {attachmentUploadMime} from '@baocut/protocol';
import { BaoCutClient } from '@baocut/client';
import { preparePlaybackMedia } from './media-playback.ts';
import {
  CONVERSATION_TAIL_TURNS,
  RUNTIME_VERSION,
  newId,
  type AccessMode,
  type AgentMode,
  type AgentQuestionAnswers,
  type ApprovalDecision,
  type AttachmentRef,
  type BotAgents,
  type Conversation,
  type ConversationSearch,
  type DriverId,
  type EditorContext,
  type ExportCreateRequest,
  type ExternalVideoCreated,
  type FileTarget,
  type ForkVideoOption,
  type ImportableSession,
  type Id,
  type JobReconcileDecision,
  type JobRecord,
  type MediaHandle,
  type MediaTarget,
  type Project,
  type RpcParams,
  type RpcResult,
  type SpaceEntry,
  type SpaceReadScope,
  type SubtitleTrack,
  type SkillSendRef,
  type VideoAnnotation,
  type TemplateSendRef,
} from '@baocut/protocol';
import { EditLabel } from '@baocut/protocol/messages/ui';
import type { HostBridge } from '../host.ts';
import { importAndPlace } from '../model/editor-ops.ts';
import { insertVisual, type VisualLayer } from '../model/new-items.ts';
import { artifactsFeed, onArtifactShow, rememberPreopened } from '../state/artifacts-store.ts';
import { useBrowser } from '../state/browser-store.ts';
import { useChannels } from '../state/channels-store.ts';
import { useConnection } from '../state/connection-store.ts';
import { useDirectory } from '../state/directory-store.ts';
import { useGrants } from '../state/grants-store.ts';
import { useJobs } from '../state/jobs-store.ts';
import { libraryFeed } from '../state/library-feed.ts';
import { useModels } from '../state/models-store.ts';
import { useSettings } from '../state/settings-store.ts';
import { useShell } from '../state/shell-store.ts';
import { useSpace } from '../state/space-store.ts';
import { useTasks } from '../state/tasks-store.ts';
import { useTimeline } from '../state/timeline-store.ts';
import { putAttachment } from './attachment-upload.ts';
import { RT } from './runtime-copy.ts';
import { SpaceThumbnailCache } from './space-thumbnails.ts';
import { VideoController, targetOf, transactionLabel } from './video-controller.ts';

/**
 * 界面与 Runtime 之间的唯一通道：把订阅灌进 Zustand 镜像，把用户操作变成公共命令。
 * 组件不直接碰 WebSocket，也不在本地改业务状态（架构设计 §11.1）。
 */
export class RuntimeSession {
  readonly client: BaoCutClient;
  readonly host: HostBridge;
  /** 编辑器打开的视频。 */
  readonly videos: VideoController;
  /** Space 网格与列表的缩略图（`space.thumbnail`）。 */
  readonly spaceThumbnails: SpaceThumbnailCache;
  readonly #watchers = new Map<Id, { count: number; unsubscribe: () => void }>();
  /** 收到过的外部 Agent 新建的视频：每部只处理一次，断线重连补发的同一条不再处理（产品设计 §3.3）。 */
  readonly #externalVideos = new Set<Id>();
  /** 其中还在等着能看了（Space 条目的时长大于 0）再打开的：视频 → 打开的位置。有在等的时才看着 Space 镜像。 */
  readonly #waitingVideos = new Map<Id, FileTarget>();
  #stopWaiting: (() => void) | null = null;
  #disposers: (() => void)[] = [];
  /**
   * 审片页（Web 的 `/review/<videoId>`，架构设计 §12.8）：会话只能碰这一部视频，不订阅 Agent、目录、任务、Space、作业、
   * 模型、用户库与授权这些全局主题（Web 服务会拒绝），界面也不给离开这部视频的入口。
   */
  readonly review: boolean;

  constructor(host: HostBridge, options: { review?: boolean } = {}) {
    this.host = host;
    this.review = options.review === true;
    this.client = new BaoCutClient({
      resolve: () => host.getConnection(),
      client: { kind: 'desktop', name: 'baocut-desktop', version: RUNTIME_VERSION },
    });
    this.videos = new VideoController(this.client);
    this.spaceThumbnails = new SpaceThumbnailCache((entryId) => this.spaceThumbnail(entryId));
  }

  start(): void {
    this.#disposers.push(
      this.client.onState((state) => {
        useConnection.getState().setState(state);
        this.videos.onConnection(state);
        if (state.status === 'connected') this.spaceThumbnails.revive();
      }),
    );
    if (this.review) {
      this.#disposers.push(
        this.client.subscribeSettings({
          snapshot: (snapshot) => useSettings.getState().replace(snapshot),
          event: (event) => useSettings.getState().apply(event),
        }),
      );
      void this.client.connect().catch(() => {});
      return;
    }
    this.#disposers.push(
      // Agent 列表与偏好：快照先给上次的探测结果（Runtime 存在磁盘上），后台刷新、纠正与偏好变化都推整份新视图。
      // 断线重连后客户端会重新订阅、重取快照。
      this.client.subscribeAgents({
        snapshot: (view) => useConnection.getState().setAgents(view),
        event: (event) => useConnection.getState().setAgents(event.view),
      }),
      // 用户去终端登录或装好 Agent 再回来：窗口重新获得焦点时拉一次 `agents.list`，Runtime 据此对缓存说不可用的
      // Driver 做便宜的纠正（架构设计 §3.11），结果经主题推送，这里不用返回值。
      this.#onWindowFocus(() => {
        if (useConnection.getState().state.status !== 'connected') return;
        void this.client.request('agents.list', {}).catch(() => {});
      }),
      this.client.subscribeDirectory({
        snapshot: (snapshot) => useDirectory.getState().replace(snapshot),
        event: (event) => useDirectory.getState().apply(event),
      }),
      // Bot 模式的频道摘要、设置与通知（docs/design/bot-mode 技术方案 §16.2）：Rail 徽标要用，一直订着；
      // 频道的任务按需订（state/work-items-store.ts）。
      this.client.subscribeChannels({
        snapshot: (snapshot) => useChannels.getState().replace(snapshot),
        event: (event) => useChannels.getState().apply(event),
      }),
      this.client.subscribeTasks({
        snapshot: (snapshot) => useTasks.getState().replace(snapshot),
        event: (event) => useTasks.getState().apply(event),
      }),
      this.client.subscribeSpace({
        snapshot: (snapshot) => useSpace.getState().replace(snapshot),
        event: (event) => {
          useSpace.getState().apply(event);
          if (event.type === 'video.created') this.openExternalVideo(event.video);
        },
      }),
      this.client.subscribeJobs({
        snapshot: (snapshot) => useJobs.getState().replace(snapshot),
        event: (event) => useJobs.getState().apply(event),
      }),
      this.client.subscribeModels({
        snapshot: (snapshot) => useModels.getState().replace(snapshot),
        event: (event) => useModels.getState().apply(event),
      }),
      this.client.subscribeSettings({
        snapshot: (snapshot) => useSettings.getState().replace(snapshot),
        event: (event) => useSettings.getState().apply(event),
      }),
      // 用户库只订阅这一次：各个库的镜像在 library-feed 里登记（同一主题再 subscribe 会顶掉这一次）。
      this.client.subscribe<import('@baocut/protocol').LibrarySnapshot, import('@baocut/protocol').LibraryEvent>('library', libraryFeed),
      this.client.subscribe<import('@baocut/protocol').GrantsSnapshot, import('@baocut/protocol').GrantsEvent>('grants', {
        snapshot: (snapshot) => useGrants.getState().replace(snapshot),
        event: (event) => useGrants.getState().apply(event),
      }),
      // Open Artifacts 的作品（docs/design/artifacts §5）：daemon 状态、作品页面的消息，以及智能体要给用户看的作品。
      this.client.subscribe<import('@baocut/protocol').ArtifactsSnapshot, import('@baocut/protocol').ArtifactsEvent>('artifacts', artifactsFeed),
      onArtifactShow((event) => this.showArtifact(event)),
    );
    // 内置浏览器的标签（docs/design/browser §4、§9）：只有内嵌网页的桌面订阅，Web 服务不给这个主题。
    if (this.host.web) {
      this.#disposers.push(
        this.client.subscribe<import('@baocut/protocol').BrowserSnapshot, import('@baocut/protocol').BrowserEvent>('browser', {
          snapshot: (snapshot) => useBrowser.getState().replace(snapshot),
          event: (event) => useBrowser.getState().apply(event),
        }),
      );
    }
    void this.client.connect().catch(() => {});
  }

  /**
   * 终端或 MCP 的外部 Agent 新建了视频（Space 主题的 `video.created`）：等它能看了——Space 条目的时长大于 0（时间线上有了内容）——
   * 在 Home 的功能区打开它（产品设计 §3.3，shell-store `openExternalVideo`）。空的先记下，建出来就有内容的条目一到就打开。
   * 实际打开时正看着的会话有任务在跑则算忙，窄窗口里不切走它。
   * 每部视频只试一次：有内容那一刻不在 Home 或开着别的视频而没打开的，之后也不补；一直没内容的不打开，只在这次运行期间等。
   */
  openExternalVideo(video: ExternalVideoCreated): void {
    if (this.#externalVideos.has(video.videoId)) return;
    this.#externalVideos.add(video.videoId);
    this.#waitingVideos.set(video.videoId, video.target);
    this.#stopWaiting ??= useSpace.subscribe((s) => this.#openWatchable(s.entries));
    this.#openWatchable(useSpace.getState().entries);
  }

  /**
   * 智能体用 Artifact 工具建好或要用户看一份作品（`artifacts.show`）：用户正在 Home 看着这条会话（或这次没有会话、只是停在 Home）时，
   * 在功能区开一个作品标签；不在的不打断，会话里的作品卡随时能点开。只有一个界面在看时页面已经开好（`open`）；
   * 有几个时票据不够分，标签自己再要一份。
   */
  showArtifact({ conversationId, url, title, artifactType, open }: Extract<import('@baocut/protocol').ArtifactsEvent, { type: 'artifacts.show' }>): void {
    const { route, openPane } = useShell.getState();
    if (route.tab !== 'home') return;
    if (conversationId && route.conversationId !== conversationId) return;
    if (open) rememberPreopened(open);
    openPane(
      { kind: 'artifact', url, title, type: artifactType, conversationId },
      { conversationId: route.conversationId, projectId: route.projectId },
    );
  }

  /**
   * 把用户开的网页标签交给一条会话、收回（docs/design/browser §4，`browser.share` / `browser.revoke`）。`tab` 是视图 ID。
   * 回来的标签先写进镜像，不等主题推送。
   */
  async setBrowserTabShared(tab: string, conversationId: Id, shared: boolean): Promise<void> {
    const result = await this.client.request(shared ? 'browser.share' : 'browser.revoke', { tab, conversationId });
    useBrowser.getState().apply({ type: 'tab', tab: result.tab });
  }

  /**
   * 用户按「停止」接管智能体够得着的标签、交还给智能体（docs/design/browser §9，`browser.takeover` / `browser.handback`）。
   * `tab` 是宿主 ID。回来的标签先写进镜像，不等主题推送；失败时镜像不动，标签照主题说的样子。
   */
  async setBrowserTabControl(tab: string, takeover: boolean): Promise<void> {
    const result = await this.client.request(takeover ? 'browser.takeover' : 'browser.handback', { tab });
    useBrowser.getState().apply({ type: 'tab', tab: result.tab });
  }

  /** 在等的视频里条目已经有内容的：不再等，各试着打开一次。都等到了就不再看着 Space 镜像。 */
  #openWatchable(entries: readonly SpaceEntry[]): void {
    for (const entry of entries) {
      const videoId = entry.kind === 'video' && entry.ref && 'videoId' in entry.ref ? entry.ref.videoId : null;
      const target = videoId ? this.#waitingVideos.get(videoId) : undefined;
      if (!videoId || !target || !((entry.media?.durationSec ?? 0) > 0)) continue;
      this.#waitingVideos.delete(videoId);
      const { route, openExternalVideo } = useShell.getState();
      const conversationId = route.tab === 'home' ? route.conversationId : null;
      const busy = !!conversationId && !!useDirectory.getState().conversations.find((c) => c.id === conversationId)?.activeTaskId;
      openExternalVideo(target, busy);
    }
    if (this.#waitingVideos.size) return;
    this.#stopWaiting?.();
    this.#stopWaiting = null;
  }

  #onWindowFocus(handler: () => void): () => void {
    if (typeof window === 'undefined') return () => {};
    window.addEventListener('focus', handler);
    return () => window.removeEventListener('focus', handler);
  }

  dispose(): void {
    this.#stopWaiting?.();
    this.videos.close();
    this.spaceThumbnails.clear();
    for (const dispose of this.#disposers) dispose();
    for (const watcher of this.#watchers.values()) watcher.unsubscribe();
    this.#watchers.clear();
    this.client.close();
  }

  /** 打开一个会话的内容订阅；引用计数，最后一个使用者离开时退订。 */
  watchConversation(id: Id): () => void {
    let watcher = this.#watchers.get(id);
    if (!watcher) {
      const unsubscribe = this.client.subscribeConversation(
        id,
        {
          snapshot: (snapshot) => useTimeline.getState().replace(id, snapshot),
          event: (event) => useTimeline.getState().apply(id, event),
        },
        { tail: CONVERSATION_TAIL_TURNS },
      );
      watcher = { count: 0, unsubscribe };
      this.#watchers.set(id, watcher);
    }
    watcher.count++;
    return () => {
      const current = this.#watchers.get(id);
      if (!current || --current.count > 0) return;
      current.unsubscribe();
      this.#watchers.delete(id);
    };
  }

  /**
   * 往前翻一页（架构设计 §11.3）：已载入那一段之前最近的几个回合，接在镜像最前面。已经从头载入、或这一段的起点在请求途中变了
   * （重连后重取了快照）时什么也不做。`beforeApply`：拿到这一页、写进镜像之前调用（线程在这时记下滚动位置）。
   */
  async loadEarlier(id: Id, beforeApply?: () => void): Promise<void> {
    const before = useTimeline.getState().byConversationId[id]?.offset;
    if (!before) return;
    const page = await this.client.request('conversations.page', { conversationId: id, before });
    beforeApply?.();
    useTimeline.getState().prepend(id, before, page);
  }

  /**
   * 往前接到记录里的第 `index` 条（在会话中查找跳到还没载入的命中）：一页一页接，`beforeApply` 同 `loadEarlier`，接完由查找条滚过去。
   * 期间重取过快照、起点挪回了尾部时按新起点接着往前；一页下来起点没动就停，不空转。
   */
  async loadEarlierThrough(id: Id, index: number, beforeApply?: () => void): Promise<void> {
    for (;;) {
      const before = useTimeline.getState().byConversationId[id]?.offset;
      if (!before || before <= index) return;
      await this.loadEarlier(id, beforeApply);
      if (useTimeline.getState().byConversationId[id]?.offset === before) return;
    }
  }

  /**
   * 取一条工具步骤的完整输出（快照与翻页里标了 `outputOmitted` 的，架构设计 §11.3），写进镜像。与事件走同一条连接、按序到达，
   * 不会盖掉更新的状态。
   */
  async loadItem(id: Id, itemId: Id): Promise<void> {
    const { item } = await this.client.request('conversations.getItem', { conversationId: id, itemId });
    useTimeline.getState().fill(id, item);
  }

  /** 在会话中查找（产品设计 §3.2.2）：查整条记录，不管载入了多少。 */
  searchConversation(id: Id, query: string): Promise<ConversationSearch> {
    return this.client.request('conversations.search', { conversationId: id, query });
  }

  // ---- 命令 ----

  /**
   * 不给的字段用 Runtime 记着的偏好：上次的访问模式、默认 Agent 及它的默认模型与推理强度。`folderOf`：与那条无项目会话共用
   * 工作目录（从不属于项目的视频新开会话，架构设计 §3.10）。
   */
  async createConversation(
    projectId: Id | null,
    options: { accessMode?: AgentMode; driverId?: DriverId; model?: string | null; effort?: string | null; folderOf?: Id; spaceReadScope?: SpaceReadScope } = {},
  ): Promise<Conversation> {
    const { conversation } = await this.client.request('conversations.create', { projectId, commandId: newId('cmd'), ...options });
    return conversation;
  }

  /**
   * `context`：编辑器当时的状态（打开的视频、版本、选区、播放头），随消息交给智能体。
   * `attachments`：已经上传完的图片（`uploadAttachment` 返回的 id）。
   * `template`：挂着的场景模板（模板包规范 §5.2），Runtime 据此给智能体拼简报引导与模板正文；`text` 仍是用户自己的话。
   * `skills`：输入框「+ › 使用 Skill」点选的 skill（产品设计 §6.9），按挂上的顺序；Runtime 把每个的 `SKILL.md` 正文附给智能体，
   * 消息上另带标记。空的不传。
   * `videoAnnotations`：编辑器预览画面上加进对话的视频标注（产品设计 §3.2.3「视频标注」），Runtime 按视频拼成给智能体的段落。空的不传。
   * `newBotAgents`：在「添加 bot」页给新 bot 选的智能体，建出来就用它们。
   * `localPaths`：随消息选的本机文件与文件夹。只有 Bot 的会话用得上：任务据此拿到全部文件，不靠正文。
   */
  async send(
    conversationId: Id,
    text: string,
    context?: EditorContext,
    attachments?: Id[],
    template?: TemplateSendRef,
    skills?: readonly SkillSendRef[],
    videoAnnotations?: readonly VideoAnnotation[],
    options: { skipProjectBrand?: boolean; replyToItemId?: Id; commandId?: Id; localPaths?: readonly string[]; newBotAgents?: BotAgents } = {},
  ): Promise<Id> {
    const { taskId } = await this.client.request('conversations.send', {
      conversationId,
      text,
      commandId: options.commandId ?? newId('cmd'),
      ...(context ? { context } : {}),
      ...(attachments?.length ? { attachments } : {}),
      ...(template ? { template } : {}),
      ...(skills?.length ? { skills: skills.map((s) => ({ id: s.id })) } : {}),
      ...(videoAnnotations?.length ? { videoAnnotations: [...videoAnnotations] } : {}),
      ...(options.skipProjectBrand ? { skipProjectBrand: true } : {}),
      ...(options.replyToItemId ? { replyToItemId: options.replyToItemId } : {}),
      ...(options.localPaths?.length ? { localPaths: [...options.localPaths] } : {}),
      ...(options.newBotAgents ? { newBotAgents: options.newBotAgents } : {}),
    });
    return taskId;
  }

  /**
   * 插进正在运行的回合；Agent 不支持、或已经没有在跑的回合时如实返回，由调用方决定排队还是直接发。
   * `commandId`（`send` 的同名选项也是）：会再试的消息每次给同一个，Runtime 据此只交一次；不给时每次都是新的一条。
   */
  async steer(
    conversationId: Id,
    text: string,
    attachments?: Id[],
    videoAnnotations?: readonly VideoAnnotation[],
    commandId: Id = newId('cmd'),
    localPaths?: readonly string[],
  ): Promise<'steered' | 'unsupported' | 'no-active-turn'> {
    const { status } = await this.client.request('conversations.steer', {
      conversationId,
      text,
      commandId,
      ...(attachments?.length ? { attachments } : {}),
      ...(videoAnnotations?.length ? { videoAnnotations: [...videoAnnotations] } : {}),
      ...(localPaths?.length ? { localPaths: [...localPaths] } : {}),
    });
    return status;
  }

  /** 上传一张要随消息发送的图片：先登记拿到一次性地址，再 PUT 原始字节（Content-Type 与登记时一致）。 */
  async uploadAttachment(file: File, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<AttachmentRef> {
    const { attachment, uploadUrl } = await this.client.request('attachments.prepare', {
      fileName: file.name || 'image',
      mimeType: attachmentUploadMime(file.type),
      size: file.size,
    });
    await putAttachment(uploadUrl, file, attachment.mimeType, onProgress, signal);
    return attachment;
  }

  async stop(taskId: Id): Promise<void> {
    await this.client.request('tasks.stop', { taskId });
  }

  /** 停掉智能体放在后台的一项命令（架构设计 §3.1「后台命令」）；不影响正在跑的回合。 */
  async stopBackgroundWork(conversationId: Id, workId: string): Promise<'stopped' | 'not-running' | 'unsupported' | 'unknown'> {
    return (await this.client.request('conversations.stopBackgroundWork', { conversationId, workId })).status;
  }

  async interrupt(conversationId: Id): Promise<void> {
    await this.client.request('agents.interrupt', { conversationId });
  }

  /** `accessMode`：批准方案时切到的访问模式（只用于方案，见架构设计 §3.12「批准方案」）。 */
  async respondToApproval(conversationId: Id, approvalId: Id, decision: ApprovalDecision, accessMode?: AccessMode): Promise<void> {
    await this.client.request('agents.respondToApproval', { conversationId, approvalId, decision, ...(accessMode ? { accessMode } : {}) });
  }

  /** 回答智能体的提问（拒绝回答用 `respondToApproval` 的 `decline`）。 */
  async answerQuestion(conversationId: Id, approvalId: Id, answers: AgentQuestionAnswers): Promise<void> {
    await this.client.request('agents.answerQuestion', { conversationId, approvalId, answers });
  }

  /** 让用户选一个目录并登记为项目；取消时返回 null。 */
  async openProjectFromDialog(): Promise<Project | null> {
    const dir = await this.host.pickDirectory();
    return dir ? this.openProject(dir) : null;
  }

  /** 把一个已有目录登记为项目（已经是项目时返回那一个，归档的拿回列表；架构设计 §5.1）。 */
  async openProject(dir: string): Promise<Project> {
    const { project } = await this.client.request('projects.open', { path: dir });
    return project;
  }

  /** 新建项目：在项目目录下建一个新目录（产品设计 §3.1）。 */
  async createProject(name: string): Promise<Project> {
    const { project } = await this.client.request('projects.create', { name: name.trim() || undefined, commandId: newId('cmd') });
    return project;
  }

  async updateProject(projectId: Id, patch: { name?: string; pinned?: boolean; archived?: boolean }): Promise<Project> {
    const { project } = await this.client.request('projects.update', { projectId, ...patch });
    return project;
  }

  /** 从 BaoCut 移除项目：删登记与它的会话，目录不动（架构设计 §5.1）。返回删掉的会话数。 */
  async removeProject(projectId: Id): Promise<{ removed: true; conversations: number }> {
    return this.client.request('projects.remove', { projectId });
  }

  async updateConversation(
    conversationId: Id,
    patch: {
      title?: string;
      pinned?: boolean;
      archived?: boolean;
      accessMode?: AgentMode;
      driverId?: DriverId;
      model?: string | null;
      effort?: string | null;
      /** 收回放宽的只读检索范围。 */
      spaceReadScope?: null;
    },
  ): Promise<void> {
    await this.client.request('conversations.update', { conversationId, ...patch });
  }

  async markRead(conversationId: Id): Promise<void> {
    await this.client.request('conversations.markRead', { conversationId });
  }

  async markUnread(conversationId: Id): Promise<void> {
    await this.client.request('conversations.markUnread', { conversationId });
  }

  async updateSpaceEntry(entryId: Id, patch: { favorite?: boolean; displayName?: string | null; trashed?: boolean; videoId?: Id | null }): Promise<SpaceEntry> {
    const { entry } = await this.client.request('space.update', { entryId, ...patch });
    return entry;
  }

  async rescanSpace(): Promise<void> {
    await this.client.request('space.rescan', {});
  }

  /** 媒体地址（架构设计 §4.5）：受限句柄，有期限，只指向这一个文件。 */
  async resolveMedia(target: MediaTarget): Promise<MediaHandle> {
    return this.client.request('media.resolve', target);
  }

  playbackMedia(handle: MediaHandle, signal?: AbortSignal): Promise<MediaHandle> {
    return preparePlaybackMedia(this.client, handle, signal);
  }

  /** 与视频同一目录里的字幕文件。 */
  async listSubtitles(target: FileTarget): Promise<SubtitleTrack[]> {
    const { tracks } = await this.client.request('media.subtitles', target);
    return tracks;
  }

  /**
   * 从一轮已经结束的任务分叉（产品设计 §3.2.2「分叉」）：新会话在同一个项目、用同一个 Agent，截至那一轮的对话由 Runtime 带进去。
   * `restoreVideos`：分叉之后把这些视频回到那一轮结束时；`restored` 是回了几部。
   */
  async forkConversation(conversationId: Id, taskId: Id, restoreVideos?: readonly Id[]): Promise<{ conversation: Conversation; restored: number }> {
    return this.client.request('conversations.fork', {
      conversationId,
      taskId,
      commandId: newId('cmd'),
      ...(restoreVideos?.length ? { restoreVideos: [...restoreVideos] } : {}),
    });
  }

  /** 分叉时能回到那时的视频（只列那一轮之后又有改动的）。 */
  async forkVideos(conversationId: Id, taskId: Id): Promise<ForkVideoOption[]> {
    const { videos } = await this.client.request('conversations.forkVideos', { conversationId, taskId });
    return videos;
  }

  /**
   * 本机能导入的 Claude Code / Codex 会话（产品设计 §3.1「导入外部会话」）：`sources` 是列得出来的几家，会话新的在前。
   * 给了 `projectId` 时只列工作目录就是那个项目目录的。浏览器里没有这个方法（Web 端不出入口）。
   */
  async listImportable(projectId?: Id): Promise<{ sources: DriverId[]; sessions: ImportableSession[] }> {
    return this.client.request('agents.listImportable', projectId ? { projectId } : {});
  }

  /** 导入一条外部会话：`adopt` 时把还不是项目的目录接成项目。已经导入过的返回那一条。 */
  async importSession(driverId: DriverId, nativeId: string, adopt: boolean): Promise<Conversation> {
    const { conversation } = await this.client.request('agents.importSession', { driverId, nativeId, adopt, commandId: newId('cmd') });
    return conversation;
  }

  /**
   * 定时任务（产品设计 §6.1「定时任务」）：按频率把一段话发给这条会话，或每次在它的项目里新开一条。列表在 `tasks` 主题里（`useTasks`）。
   * 建立与「立即运行一次」带 `commandId`，重发只做一次。
   */
  createSchedule(params: Omit<RpcParams<'schedules.create'>, 'commandId'>): Promise<RpcResult<'schedules.create'>> {
    return this.client.request('schedules.create', { ...params, commandId: newId('cmd') });
  }

  /** 改定时任务；`paused` 暂停或继续（目标不在或已跑满时 Runtime 拒绝继续，写明原因）。 */
  async updateSchedule(params: RpcParams<'schedules.update'>): Promise<void> {
    await this.client.request('schedules.update', params);
  }

  runSchedule(scheduleId: Id): Promise<RpcResult<'schedules.run'>> {
    return this.client.request('schedules.run', { scheduleId, commandId: newId('cmd') });
  }

  /** 只删定时任务本身：它跑过的会话与运行结果都留着。 */
  async removeSchedule(scheduleId: Id): Promise<void> {
    await this.client.request('schedules.remove', { scheduleId });
  }

  async deleteConversation(conversationId: Id): Promise<void> {
    await this.client.request('conversations.delete', { conversationId });
  }

  /** 取消一个 Job（转录、配音、生成）。已经结束的如实返回它的终态，不报错。 */
  async cancelJob(jobId: Id): Promise<void> {
    await this.client.request('jobs.cancel', { jobId });
  }

  /** 处理重启后结果不明、中断或没有写进视频的任务（架构设计 §7.5）。只由用户决定，智能体不能调。 */
  async reconcileJob(jobId: Id, decision: JobReconcileDecision): Promise<void> {
    await this.client.request('jobs.reconcile', { jobId, decision });
  }

  /** 产物的受限地址（架构设计 §4.5）：有期限，只指向这一个产物。 */
  async openArtifact(artifactId: string): Promise<MediaHandle> {
    return this.client.request('artifacts.openHandle', { artifactId });
  }

  /**
   * 项目文件浏览（架构设计 §11.2）：会话所属项目目录（无项目时是会话工作目录）里的一层，或给了 `query` 时按名字查找。
   * 文件内容走 `resolveMedia({ conversationId, path })`。
   */
  async listProjectFiles(params: {
    conversationId: Id;
    dir?: string;
    query?: string;
    limit?: number;
  }): Promise<import('@baocut/protocol').ProjectFilesList> {
    return this.client.request('projects.files.list', params);
  }

  /**
   * 在项目目录（无项目时是会话工作目录）里独占新建一个文本文件，重名自动加序号（新标签页起始页的「新建网页」）。
   * 返回新文件的定位（交给文件页签）与条目。
   */
  async createProjectFile(
    params: ({ conversationId: Id } | { projectId: Id }) & { name: string; content: string; dir?: string },
  ): Promise<import('@baocut/protocol').RpcResult<'projects.files.create'>> {
    return this.client.request('projects.files.create', params);
  }

  // ---- 模型页（架构设计 §6）：新视图都经 `models` 主题送达 `useModels`，这里不另写 ----

  /** 设置或清除（`providerId: null`）一种能力的默认模型。 */
  async setModelDefault(
    capability: import('@baocut/protocol').ModelServiceCapability,
    providerId: string | null,
    modelId?: string,
  ): Promise<import('@baocut/protocol').ModelRef | null> {
    const { default: ref } = await this.client.request('models.setDefault', { capability, providerId, ...(modelId ? { modelId } : {}) });
    return ref;
  }

  /** 设置文本生成的参数默认值（推理强度、并发上限）：给出的字段替换，null 恢复出厂值，不给不变。返回补全后的值。 */
  async setCapabilityParameters(
    request: import('@baocut/protocol').SetCapabilityParametersRequest,
  ): Promise<import('@baocut/protocol').TextCapabilityParameters> {
    const { parameters } = await this.client.request('models.setCapabilityParameters', request);
    return parameters;
  }

  /** 配置一个在线 Provider（连接、换密钥、声明模型）。`verify` 不过时 Runtime 以 `conflict` 拒绝，不保存。 */
  async configureModelProvider(
    request: import('@baocut/protocol').ConfigureProviderRequest,
  ): Promise<import('@baocut/protocol').ProviderView> {
    const { provider } = await this.client.request('models.configure', request);
    return provider;
  }

  /** 移除一个 API 提供方：配置与所有账号的密钥一并删掉，用量记录保留。内置的移除后回到「未添加」。 */
  async removeModelProvider(providerId: string): Promise<void> {
    await this.client.request('models.removeProvider', { providerId });
  }

  /** 给一个在线 Provider 加一个账号（加在最后）。`verify` 不过时 Runtime 以 `conflict` 拒绝，不保存。 */
  async addModelAccount(
    request: import('@baocut/protocol').AddProviderAccountRequest,
  ): Promise<import('@baocut/protocol').ProviderView> {
    const { provider } = await this.client.request('models.addAccount', request);
    return provider;
  }

  /** 改一个账号：名称、密钥、启用、地区、端点；给出的字段替换，null 清除。 */
  async updateModelAccount(
    request: import('@baocut/protocol').UpdateProviderAccountRequest,
  ): Promise<import('@baocut/protocol').ProviderView> {
    const { provider } = await this.client.request('models.updateAccount', request);
    return provider;
  }

  async removeModelAccount(providerId: string, accountId: string): Promise<import('@baocut/protocol').ProviderView> {
    const { provider } = await this.client.request('models.removeAccount', { providerId, accountId });
    return provider;
  }

  /** 账号的新顺序：第一个启用且有密钥的是首选。 */
  async arrangeModelAccounts(providerId: string, order: string[]): Promise<import('@baocut/protocol').ProviderView> {
    const { provider } = await this.client.request('models.arrangeAccounts', { providerId, order });
    return provider;
  }

  /** 一段时间内的在线调用用量（`models.usage`）；给 `providerId` 时只算这一家。 */
  async modelUsage(request: import('@baocut/protocol').UsageRequest): Promise<import('@baocut/protocol').UsageReport> {
    return this.client.request('models.usage', request);
  }

  /** 向一家在线服务商取模型与音色列表（`models.refreshProvider`）。取不到时 `ok: false`，结果也记在它的配置里。 */
  async refreshModelProvider(providerId: string): Promise<import('@baocut/protocol').ProviderRefreshStatus> {
    const { refreshed } = await this.client.request('models.refreshProvider', { providerId });
    return refreshed;
  }

  /** 本机的模型包与状态。 */
  async listModelBundles(): Promise<import('@baocut/protocol').ModelBundleStatus[]> {
    const { bundles } = await this.client.request('models.list', {});
    return bundles;
  }

  /** 重新启用一个停用或加载失败的模型包。 */
  async enableModelBundle(bundleId: string): Promise<import('@baocut/protocol').ModelBundleStatus> {
    const { bundle } = await this.client.request('models.enable', { bundleId });
    return bundle;
  }

  /**
   * 重新检测 Model Worker（`models.probeWorker`）：起一个只握手的 Worker，按它报的后端更新模型包状态（拿不到这台 Mac 的 GPU 时
   * MLX / Core ML 标成用不了）。返回握手报告的后端；Worker 起不来时 null。状态的变化经 `models` 主题送达。
   */
  async probeModelWorker(): Promise<import('@baocut/protocol').ModelWorkerBackend[] | null> {
    const { backends } = await this.client.request('models.probeWorker', {});
    return backends;
  }

  /** 合成一段语音，返回任务 ID；进度与结果经 `jobs` 主题送达。 */
  async synthesizeSpeech(request: Omit<import('@baocut/protocol').SynthesizeSpeechRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('models.synthesizeSpeech', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /** 生成图片，返回任务 ID；进度与结果经 `jobs` 主题送达。 */
  async generateImage(request: Omit<import('@baocut/protocol').GenerateImageRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('models.generateImage', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /** 生成一段音乐，返回任务 ID；进度与结果经 `jobs` 主题送达。 */
  async generateMusic(request: Omit<import('@baocut/protocol').GenerateMusicRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('models.generateMusic', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /** 调用一次文本模型，返回任务 ID；全文是结果里的产物，进度与结果经 `jobs` 主题送达。 */
  async generateText(request: Omit<import('@baocut/protocol').GenerateTextRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('models.generateText', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /**
   * 启动一个固定流程（`pipelines.start`），返回父任务 ID；各步的进度与结果经 `jobs` 主题送达。参数在 Runtime 校验并冻结，
   * 不合法、输入不存在或执行工具不可用时直接拒绝（不建任务）。
   */
  async startPipeline(pipeline: string, params: Record<string, unknown>): Promise<Id> {
    const { jobId } = await this.client.request('pipelines.start', { pipeline, params, commandId: newId('cmd') });
    return jobId;
  }

  /** 检测一个外部工具（`externalTools.detect`，只在本机跑 `--version`、不联网）；登记表里没有时 null。 */
  async detectExternalTool(name: string): Promise<import('@baocut/protocol').ExternalToolStatus | null> {
    const { tools } = await this.client.request('externalTools.detect', { name });
    return tools.find((t) => t.name === name) ?? null;
  }

  /**
   * 本机哪些浏览器有 Cookie 库（`externalTools.cookieBrowsers`，只看文件在不在、什么时候改过，不读 Cookie），最近用过的在前；
   * `platform` 是 Runtime 所在主机的平台，系统授权的提示看它。
   */
  async cookieBrowsers(): Promise<{
    platform: string;
    browsers: import('@baocut/protocol').CookieBrowserInfo[];
    fullDiskAccess?: import('@baocut/protocol').FullDiskAccess;
  }> {
    return this.client.request('externalTools.cookieBrowsers', {});
  }

  /** Runtime 所在主机的平台与 macOS 的完全磁盘访问权限（`runtime.access`，架构设计 §12.11）；每次重新探测。 */
  async access(): Promise<{ platform: string; fullDiskAccess?: import('@baocut/protocol').FullDiskAccess }> {
    return this.client.request('runtime.access', {});
  }

  // ---- 远端算力（节点协议规范 §10）：共享这台 Mac 与使用其他电脑。没有订阅主题，服务页按需轮询 status。 ----

  async shareStatus(): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.status', {});
  }

  /** 开启共享并监听；端口被占用时照常返回，`listening` 为 false、`error` 说明原因。每次开启都生成新的配对码。 */
  async startShare(params: import('@baocut/protocol').ShareStartParams = {}): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.start', params);
  }

  async stopShare(): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.stop', {});
  }

  /** 作废旧配对码并生成新的，同时解除配对锁定；共享没开时 `conflict`。 */
  async renewPairingCode(): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.pairingCode', {});
  }

  async revokeShareClient(clientId: string): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.revoke', { clientId });
  }

  async setShareCapability(capability: string, enabled: boolean): Promise<import('@baocut/protocol').ShareStatus> {
    return this.client.request('nodes.share.setCapability', { capability, enabled });
  }

  /**
   * 旧版项目的导入询问与这次启动里的导入（架构设计 §2.7）：只有桌面界面订阅，Web 服务不开放这个主题。每次变化给出完整的状态。
   * 断线重连后客户端重新订阅、重取快照，Runtime 换了（重启）时询问与导入的标识跟着换。同一个主题只有一个订阅者（后订的顶掉先订的）。
   */
  watchLegacyImport(onChange: (state: import('@baocut/protocol').LegacyImportSnapshot) => void): () => void {
    let state: import('@baocut/protocol').LegacyImportSnapshot = { prompt: null, run: null };
    return this.client.subscribeLegacyImport({
      snapshot: (snapshot) => onChange((state = { prompt: snapshot.prompt, run: snapshot.run ?? null, ...(snapshot.settingsReport ? { settingsReport: snapshot.settingsReport } : {}) })),
      event: (event) => onChange((state = event.type === 'prompt.updated' ? { ...state, prompt: event.prompt } : { ...state, run: event.run })),
    });
  }

  async answerLegacyImport(answer: import('@baocut/protocol').LegacyImportAnswer): Promise<void> {
    await this.client.request('legacyImport.answer', answer);
  }

  /** 重试没导入的旧版项目（`paths` 缺省 = 全部没导入的）；点名的跳过项改为导入。返回重新排队的个数。 */
  async retryLegacyImport(paths?: string[]): Promise<number> {
    return (await this.client.request('legacyImport.retry', paths ? { paths } : {})).queued;
  }

  /** 跳过没导入的旧版项目（以后不再自动导入），或撤销跳过。返回改了的个数。 */
  async skipLegacyImport(paths: string[], skipped: boolean): Promise<number> {
    return (await this.client.request('legacyImport.setSkipped', { paths, skipped })).changed;
  }

  /** 在局域网里找开着共享的节点（不含这台电脑）。 */
  async discoverNodes(timeoutMs?: number): Promise<import('@baocut/protocol').DiscoveredNode[]> {
    const { nodes } = await this.client.request('nodes.discover', timeoutMs === undefined ? {} : { timeoutMs });
    return nodes;
  }

  async pairNode(params: { host: string; port: number; code: string; alias?: string }): Promise<import('@baocut/protocol').PairedNode> {
    const { node } = await this.client.request('nodes.pair', params);
    return node;
  }

  /** 已配对的节点，每个带一次实时探测（2 秒超时）。 */
  async listNodes(): Promise<import('@baocut/protocol').PairedNode[]> {
    const { nodes } = await this.client.request('nodes.list', {});
    return nodes;
  }

  async removeNode(nodeId: string): Promise<void> {
    await this.client.request('nodes.remove', { nodeId });
  }

  // ---- 转录（字幕面板「生成字幕」） ----

  /**
   * 转录一个素材，返回任务 ID；进度与结果经 `jobs` 主题送达，完成后 Runtime 把 `speech` 文档写进视频。
   * 没有配置转录时以 `CAPABILITY_NOT_CONFIGURED`（`conflict`）拒绝，details 带 `remedy`。
   */
  async transcribe(request: Omit<import('@baocut/protocol').TranscribeRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('models.transcribe', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /** 读一份文档某个版本的正文（不给版本时读当前版本）。不进预览用的文档缓存。 */
  async readDocument(videoId: Id, documentId: Id, revision?: string): Promise<import('@baocut/protocol').DocumentContent> {
    return this.client.request('documents.read', revision === undefined ? { videoId, documentId } : { videoId, documentId, revision });
  }

  // ---- 翻译（字幕面板「翻译成…」） ----

  /**
   * 启动翻译流程，返回父任务 ID；进度与结果经 `jobs` 主题送达，完成后 Runtime 把 `translation` 文档写进视频。
   * 文本模型没有配置时以 `CAPABILITY_NOT_CONFIGURED` 拒绝，details 带 `remedy`。
   */
  async startTranslate(params: import('@baocut/protocol').TranslateParams): Promise<Id> {
    const { jobId } = await this.client.request('pipelines.start', {
      pipeline: 'translate',
      params: params as unknown as Record<string, unknown>,
      commandId: newId('cmd'),
    });
    return jobId;
  }

  /** 从失败、取消或中断的那一步重跑一个流程，任务 ID 不变；已经完成的步骤不重做。 */
  async retryPipeline(jobId: Id): Promise<void> {
    await this.client.request('pipelines.retry', { jobId });
  }

  /** 视频里启用的库条目（`library-selection` 文档）：哪一步用哪几张术语表、哪个说话人用哪个音色。 */
  async getVideoSelection(videoId: Id): Promise<import('@baocut/protocol').VideoLibrarySelection> {
    return this.client.request('library.getVideoSelection', { videoId });
  }

  /** 改视频里启用的条目：一笔普通的编辑事务（能撤销）；给了的字段整体替换，没给的照旧。 */
  async setVideoSelection(
    params: Omit<import('@baocut/protocol').LibrarySetSelectionParams, 'commandId'>,
  ): Promise<import('@baocut/protocol').LibrarySetSelectionResult> {
    return this.client.request('library.setVideoSelection', { ...params, commandId: newId('cmd') });
  }

  // ---- Space（产品设计 §4、架构设计 §5.5、§5.7、§5.11） ----

  /** 跨视频的内容检索：查派生的内容索引，不打开视频。索引没追平的视频列在 `pendingVideos` 里。 */
  async searchSpace(params: import('@baocut/protocol').SpaceSearchParams): Promise<import('@baocut/protocol').SpaceSearchResult> {
    return this.client.request('space.search', params);
  }

  /** 把一个文件登记为项目的素材，不放进任何视频；项目之外的文件先复制进项目的 `imports/`（`copied`）。 */
  async importToSpace(projectId: Id, path: string, name?: string): Promise<{ entry: SpaceEntry; copied: boolean }> {
    return this.client.request('space.import', { projectId, path, ...(name ? { name } : {}) });
  }

  /** 显示名；`null` 恢复文件名。 */
  async renameSpaceEntry(entryId: Id, name: string | null): Promise<SpaceEntry> {
    const { entry } = await this.client.request('space.rename', { entryId, name });
    return entry;
  }

  /** 物理删除回收站里的条目（失败的占位直接清除）；仍被引用时不删，返回阻止删除的引用。 */
  async purgeSpaceEntry(entryId: Id): Promise<import('@baocut/protocol').SpacePurgeResult> {
    return this.client.request('space.purge', { entryId });
  }

  /**
   * 条目的缩略图（网格卡片与列表名称列）：图片（base64）、文字摘要或 `none`。读不了、解不了的都是 `none`，不报错；
   * 条目不在了是 `not-found`。按需取（卡片可见时），不要一次取全部。
   */
  async spaceThumbnail(entryId: Id): Promise<import('@baocut/protocol').SpaceThumbnail> {
    return this.client.request('space.thumbnail', { entryId });
  }

  /** 从条目回到可以编辑的视频：只回答去哪里，不打开视频。 */
  async openSpaceEntryForEdit(entryId: Id): Promise<import('@baocut/protocol').SpaceOpenForEditResult> {
    return this.client.request('space.openForEdit', { entryId });
  }

  /** 从条目继续一段会话：只建会话、附上条目的引用，不启动任务（下一条消息带上引用）。 */
  async continueSpaceEntry(entryId: Id, conversationId?: Id): Promise<import('@baocut/protocol').SpaceContinueResult> {
    return this.client.request('space.continueInConversation', {
      entryId,
      ...(conversationId ? { conversationId } : {}),
      commandId: newId('cmd'),
    });
  }

  /** 丢掉派生的目录与内容索引，从权威来源重建；收藏、显示名、回收站不受影响。 */
  async rebuildSpaceIndex(): Promise<import('@baocut/protocol').SpaceRebuildResult> {
    return this.client.request('space.rebuildIndex', {});
  }

  /** 去掉会话里还没随消息发出的 Space 引用（Runtime 只支持一起去掉）。 */
  async clearPendingReferences(conversationId: Id): Promise<Conversation> {
    const { conversation } = await this.client.request('conversations.update', { conversationId, pendingReferences: null });
    return conversation;
  }

  /**
   * 以一个文件为素材新建视频（原型 page-space.jsx「从文件新建视频」、架构设计 §5.7「以它为素材新建视频」）：
   * 新建空视频，再用一笔事务导入这个文件并放上主序列（与编辑器从电脑里拖入文件同一套操作）。返回打开它用的定位。
   * 新建失败照常抛出；视频建好了但导入被拒时不抛，`importError` 带上原因（视频是空的，由调用方如实告诉用户）。
   */
  async createVideoFromFile(
    scope: { projectId?: Id; conversationId?: Id },
    path: string,
    kind: 'video' | 'image' | 'audio' | null,
    name?: string,
  ): Promise<{ target: FileTarget; importError: string | null }> {
    const { ref, snapshot } = await this.client.request('videos.create', { ...scope, ...(name ? { name } : {}), commandId: newId('cmd') });
    const video = snapshot.video;
    const sequence = video.sequences[video.rootSequenceId];
    if (!sequence) return { target: targetOf(ref), importError: RT.noRootSequence };
    try {
      await this.client.request('edits.apply', {
        videoId: ref.videoId,
        commandId: newId('cmd'),
        expectedRevision: video.revision,
        operations: importAndPlace(sequence, [{ path, kind }], 0),
        ...transactionLabel(EditLabel.importAssets()),
      });
      return { target: targetOf(ref), importError: null };
    } catch (error) {
      return { target: targetOf(ref), importError: (error as Error).message };
    }
  }

  /**
   * 把便携包打开成一个新视频（`videos.importPackage`，架构设计 §5.8）：建在给的项目或会话工作目录里并打开，返回打开它用的目标。
   * 版本更高、摘要不符、路径越界时 Runtime 拒绝，不留下视频目录。
   */
  async importPackage(scope: { projectId: Id } | { conversationId: Id }, path: string): Promise<FileTarget> {
    const { ref } = await this.client.request('videos.importPackage', { ...scope, path, commandId: newId('cmd') });
    return targetOf(ref);
  }

  // ---- 对外服务（架构设计 §4.8、§3.12；服务页） ----

  /**
   * 订阅 `services` 主题（快照与事件交给调用方，界面把它灌进 services-store）。客户端每个主题只留一个订阅，
   * 所以只由常驻的 rail 调一次；重连后客户端自己续订。返回退订函数。
   */
  watchServices(handlers: {
    snapshot: (snapshot: import('@baocut/protocol').ServicesSnapshot) => void;
    event: (event: import('@baocut/protocol').ServicesEvent) => void;
  }): () => void {
    return this.client.subscribeServices(handlers);
  }

  async listServices(): Promise<import('@baocut/protocol').ServiceStatus[]> {
    const { services } = await this.client.request('services.list', {});
    return services;
  }

  /** 开启一项服务。端口被占用时照常返回，状态是 `error`、`error` 字段说明原因；这个版本没有的服务以 `SERVICE_NOT_AVAILABLE` 拒绝。 */
  async startService(serviceId: import('@baocut/protocol').ServiceId): Promise<import('@baocut/protocol').ServiceStatus> {
    const { service } = await this.client.request('services.start', { serviceId });
    return service;
  }

  async stopService(serviceId: import('@baocut/protocol').ServiceId): Promise<import('@baocut/protocol').ServiceStatus> {
    const { service } = await this.client.request('services.stop', { serviceId });
    return service;
  }

  /** 改配置并落盘，立即生效；改了端口且服务开着时 Runtime 按新端口重开。节点服务以 `invalid-request` 拒绝（它用 `nodes.share.*`）。 */
  async configureService(params: import('@baocut/protocol').ServiceConfigureParams): Promise<import('@baocut/protocol').ServiceStatus> {
    const { service } = await this.client.request('services.configure', params);
    return service;
  }

  /**
   * 处理一条待处理的审批（统一入口，服务审批与会话审批都行）。带外发授权（`grants`）的审批允许时可以给 `grant`。
   * 已经处理过、超时或取消的返回 `already-resolved`。
   */
  async respondToPendingApproval(
    approvalId: Id,
    decision: import('@baocut/protocol').PendingApprovalDecision,
    grant?: import('@baocut/protocol').ApprovalGrantChoice,
  ): Promise<'allowed' | 'denied' | 'already-resolved'> {
    const { status } = await this.client.request('approvals.respond', grant ? { approvalId, decision, grant } : { approvalId, decision });
    return status;
  }

  /** 发放一个 MCP 客户端令牌：明文只在这里返回一次，调用方只能放在组件局部状态里给用户看一次。 */
  async createMcpClient(name: string): Promise<{ client: import('@baocut/protocol').ServiceClient; token: string }> {
    return this.client.request('services.mcp.createClient', { name });
  }

  async listMcpClients(): Promise<import('@baocut/protocol').ServiceClient[]> {
    const { clients } = await this.client.request('services.mcp.listClients', {});
    return clients;
  }

  async revokeMcpClient(clientId: string): Promise<import('@baocut/protocol').ServiceClient[]> {
    const { clients } = await this.client.request('services.mcp.revokeClient', { clientId });
    return clients;
  }

  /** 连接信息（令牌用占位符）。给 `clientId` 时片段里写上客户端名。 */
  async mcpConnectionInfo(clientId?: string): Promise<import('@baocut/protocol').McpConnectionInfo> {
    return this.client.request('services.mcp.connectionInfo', clientId === undefined ? {} : { clientId });
  }

  /** 发放一个模型接口客户端令牌：规则同 MCP，两个服务的令牌互不通用。 */
  async createModelApiClient(name: string): Promise<{ client: import('@baocut/protocol').ServiceClient; token: string }> {
    return this.client.request('services.modelApi.createClient', { name });
  }

  async listModelApiClients(): Promise<import('@baocut/protocol').ServiceClient[]> {
    const { clients } = await this.client.request('services.modelApi.listClients', {});
    return clients;
  }

  async revokeModelApiClient(clientId: string): Promise<import('@baocut/protocol').ServiceClient[]> {
    const { clients } = await this.client.request('services.modelApi.revokeClient', { clientId });
    return clients;
  }

  async modelApiConnectionInfo(clientId?: string): Promise<import('@baocut/protocol').ModelApiConnectionInfo> {
    return this.client.request('services.modelApi.connectionInfo', clientId === undefined ? {} : { clientId });
  }

  /** 设一条别名（同名替换）；`modelId` 不给时用该 Provider 的默认模型。返回整张别名表。 */
  async setModelApiAlias(params: {
    alias: string;
    capability: import('@baocut/protocol').OnlineCapability;
    providerId: string;
    modelId?: string;
  }): Promise<import('@baocut/protocol').ModelApiAlias[]> {
    const { aliases } = await this.client.request('services.modelApi.setAlias', params);
    return aliases;
  }

  async removeModelApiAlias(alias: string): Promise<import('@baocut/protocol').ModelApiAlias[]> {
    const { aliases } = await this.client.request('services.modelApi.removeAlias', { alias });
    return aliases;
  }

  /** 浏览器访问链接（一次性代码在 fragment 里，2 分钟内有效）。Web 服务没开时以 `conflict`（`SERVICE_NOT_RUNNING`）拒绝。 */
  async createWebAccessLink(): Promise<import('@baocut/protocol').WebAccessLink> {
    return this.client.request('services.web.createAccessLink', {});
  }

  async listWebSessions(): Promise<import('@baocut/protocol').WebSession[]> {
    const { sessions } = await this.client.request('services.web.listSessions', {});
    return sessions;
  }

  async revokeWebSession(sessionId: string): Promise<import('@baocut/protocol').WebSession[]> {
    const { sessions } = await this.client.request('services.web.revokeSession', { sessionId });
    return sessions;
  }

  // ---- 导出（架构设计 §9.11、§9.13）：一次导出是一个 Job，进度经 jobs 主题进 jobs-store，取消用 cancelJob。 ----

  /**
   * 提交一次导出；预检不过时抛 RPC 错误（`details.code` 是拒绝码），不建任务。每次一个新的 commandId：
   * 被拒后按补救改了设置重提（跳过画不出来的内容、跳过缺失的素材、换位置）是另一次提交。
   */
  async createExport(request: Omit<ExportCreateRequest, 'commandId'>): Promise<Id> {
    const { jobId } = await this.client.request('exports.create', { ...request, commandId: newId('cmd') });
    return jobId;
  }

  /** 字幕或文稿的正文，不写文件（导出面板文稿页的预览与「复制文本」）：与同样设置导出的文件逐字节相同；预检不过时抛同样的拒绝。 */
  async renderTextExport(
    request: import('@baocut/protocol').ExportRenderTextRequest,
  ): Promise<import('@baocut/protocol').ExportRenderTextResult> {
    return this.client.request('exports.renderText', request);
  }

  async getExport(jobId: Id): Promise<JobRecord> {
    return this.client.request('exports.get', { jobId });
  }

  async listExports(videoId?: Id): Promise<JobRecord[]> {
    const { jobs } = await this.client.request('exports.list', videoId === undefined ? {} : { videoId });
    return jobs;
  }

  /**
   * 给视频里没有替身或替身过期的代码画面烘焙（导出被拒时的「烘焙这些画面」，代码包规范 §7.5）：排成一条 `bake` 任务，
   * 立即返回；进度经 jobs 主题（审片页靠 `listBakes` 轮询）。
   */
  async bakeCompositions(videoId: Id, itemIds?: Id[]): Promise<import('@baocut/protocol').CompositionBakeResult> {
    return this.client.request('compositions.bake', { video: videoId, ...(itemIds?.length ? { itemIds } : {}), commandId: newId('cmd') });
  }

  /** 这部视频的烘焙任务（审片页没有 jobs 主题，靠它轮询）。 */
  async listBakes(videoId: Id): Promise<JobRecord[]> {
    const { jobs } = await this.client.request('jobs.list', { videoId });
    return jobs.filter((job) => job.kind === 'bake');
  }

  // ---- 本地模型包的安装管理（架构设计 §6.3）：状态与进度经 `models` 主题的 `bundle.updated` 送达 ----

  /** 安装：不给 `confirmBytes` 时只返回计划；交回计划里的 `confirmBytes` 才提交安装任务。 */
  async installModelBundle(
    bundleId: string,
    confirmBytes?: number,
    dir?: string | null,
  ): Promise<import('@baocut/protocol').ModelInstallResult> {
    return this.client.request('models.install', {
      bundleId,
      ...(confirmBytes === undefined ? {} : { confirmBytes, commandId: newId('cmd') }),
      // 存放位置：只用于这次下载，不给时放模型目录。
      ...(dir ? { dir } : {}),
    });
  }

  /** 修复：逐个文件校验，只重下缺的与坏的。两步确认同安装。 */
  async repairModelBundle(bundleId: string, confirmBytes?: number): Promise<import('@baocut/protocol').ModelInstallResult> {
    return this.client.request(
      'models.repair',
      confirmBytes === undefined ? { bundleId } : { bundleId, confirmBytes, commandId: newId('cmd') },
    );
  }

  /** 停下安装：默认保留已经收到的部分（下次续传），`discard` 时一并删掉。 */
  async cancelModelInstall(bundleId: string, discard = false): Promise<import('@baocut/protocol').ModelBundleStatus> {
    const { bundle } = await this.client.request('models.cancelInstall', discard ? { bundleId, discard: true } : { bundleId });
    return bundle;
  }

  /** 删除模型包：别的模型包还在用的共享组件保留；有任务在用时 `MODEL_IN_USE`。 */
  async removeModelBundle(bundleId: string): Promise<import('@baocut/protocol').ModelRemoveResult> {
    return this.client.request('models.remove', { bundleId });
  }

  /** audio.cpp 能添加的模型族（添加对话框的列表）与自己指定文件时能选的族（架构设计 §6.3）。 */
  async listAddableModels(): Promise<import('@baocut/protocol').RpcMethods['models.addable']['result']> {
    return this.client.request('models.addable', {});
  }

  /** 把 audio.cpp 目录里的一个包、Hugging Face 上的一个 GGUF 或这台电脑上的一个 GGUF 加进模型列表；本机文件原地引用、加完就装好。 */
  async addModel(params: import('@baocut/protocol').ModelAddParams): Promise<import('@baocut/protocol').ModelBundleStatus> {
    const { bundle } = await this.client.request('models.add', params);
    return bundle;
  }

  /** 把添加的模型移出列表：下载的文件要先删掉（否则 `MODEL_INSTALLED`）；原地引用的本机文件不动。 */
  async unlistModel(bundleId: string): Promise<void> {
    await this.client.request('models.unlist', { bundleId });
  }

  /** 检查：固定样本走一遍完整流程，返回任务 ID；结论记在模型包的 `selfTest` 上。 */
  async testModelBundle(bundleId: string): Promise<Id> {
    const { jobId } = await this.client.request('models.test', { bundleId, commandId: newId('cmd') });
    return jobId;
  }

  // ---- 模型目录（架构设计 §6.3）：目录换了时 `models` 主题对每个模型包发 `bundle.updated` ----

  async getModelsDir(): Promise<import('@baocut/protocol').ModelsDirInfo> {
    return this.client.request('models.getDir', {});
  }

  /** 只读地查看一个文件夹；`null` 是缺省位置。 */
  async inspectModelsDir(path: string | null): Promise<import('@baocut/protocol').ModelsDirInspection> {
    return this.client.request('models.inspectDir', { path });
  }

  /** 更改模型目录：`move` 有要搬的东西时返回移动任务的 `jobId`。 */
  async setModelsDir(
    path: string | null,
    mode: import('@baocut/protocol').ModelsDirMode,
  ): Promise<import('@baocut/protocol').ModelsDirChangeResult> {
    return this.client.request('models.setDir', { path, mode, commandId: newId('cmd') });
  }

  // ---- 用户库（架构设计 §5.9）：条目摘要经 `library` 主题送达，这里是读写 ----

  async getLibraryEntry(ref: import('@baocut/protocol').LibraryEntryRef): Promise<import('@baocut/protocol').LibraryEntry> {
    const { entry } = await this.client.request('library.get', ref);
    return entry;
  }

  /** 新建或修改一个条目；改已有条目时带上 `expectedVersion`，别处先改了时 `LIBRARY_VERSION_CONFLICT`。 */
  async putLibraryEntry(
    params: Omit<import('@baocut/protocol').LibraryPutParams, 'commandId'>,
  ): Promise<{ entry: import('@baocut/protocol').LibraryEntry; created: boolean; changed: boolean }> {
    return this.client.request('library.put', { ...params, commandId: newId('cmd') } as import('@baocut/protocol').LibraryPutParams);
  }

  async removeLibraryEntry(library: import('@baocut/protocol').LibraryName, id: Id): Promise<void> {
    await this.client.request('library.remove', { library, id });
  }

  /** 导入一个交换文件（音色包 `.bcvoice`、术语表……），按内容识别。 */
  async importLibraryFile(path: string): Promise<import('@baocut/protocol').LibraryEntry> {
    const { entry } = await this.client.request('library.import', { path, commandId: newId('cmd') });
    return entry;
  }

  /** 把一个条目写成交换文件；目标已存在时 `conflict`，不覆盖。 */
  async exportLibraryEntry(
    entry: import('@baocut/protocol').LibraryEntryRef,
    path: string,
  ): Promise<import('@baocut/protocol').LibraryExportResult> {
    return this.client.request('library.export', { entry, path });
  }

  /** 条目文件（音色的参考录音）的受限地址。 */
  async openLibraryHandle(ref: import('@baocut/protocol').LibraryEntryRef): Promise<MediaHandle> {
    return this.client.request('library.openHandle', ref);
  }

  /** 在一个 Provider 上克隆库里的音色：会上传参考录音，返回任务 ID。 */
  async createVoiceClone(id: Id, providerId: string): Promise<Id> {
    const { jobId } = await this.client.request('library.createVoiceClone', { id, providerId, commandId: newId('cmd') });
    return jobId;
  }

  /** 删除一个克隆：先删远端；远端删不掉时记录保留、以 Provider 的错误码报告；这家没有删除接口时只清本机记录（`remote: 'manual'`）。`localOnly` 只清本机记录。 */
  async removeVoiceClone(id: Id, providerId: string, localOnly = false): Promise<import('@baocut/protocol').VoiceCloneRemoveResult> {
    return this.client.request('library.removeVoiceClone', localOnly ? { id, providerId, localOnly: true } : { id, providerId });
  }

  /** 填用户在服务商那边已有的音色 ID：给了 `id` 填到那只音色上（换掉原来填的），没给时新建一只。只写本机，不试探对方认不认。 */
  async linkVoice(
    params: Omit<import('@baocut/protocol').VoiceLinkParams, 'commandId'>,
  ): Promise<import('@baocut/protocol').LibraryEntry<'voices'>> {
    const { entry } = await this.client.request('library.linkVoice', { ...params, commandId: newId('cmd') });
    return entry;
  }

  /** 移除填的音色 ID：只清本机的记录，不动对方账户里的音色。 */
  async unlinkVoice(id: Id, providerId: string): Promise<import('@baocut/protocol').LibraryEntry<'voices'>> {
    const { entry } = await this.client.request('library.unlinkVoice', { id, providerId });
    return entry;
  }

  // ---- 数据外发授权（架构设计 §12.5）：列表走 grants 主题，这里只有撤销 ----

  /** 撤销一条授权：之后的新调用与排队中的调用被拒绝；已经交出与计费的部分如实报告。 */
  async revokeGrant(grantId: Id): Promise<import('@baocut/protocol').GrantRevokeResult> {
    return this.client.request('grants.revoke', { grantId });
  }

  // ---- 首页的固定流程与从链接导入（设计稿 page-new.jsx、import-flow.jsx；启动与重试流程用上面的 startPipeline / retryPipeline / detectExternalTool） ----

  /**
   * 用户点了「同意并安装 / 更新」：记下同意（`via: 'app'`）并提交安装任务（`kind: 'toolInstall'`，进度经 `jobs` 主题）。
   * 只能由用户的这一下触发；清单不全、严格离线时 Runtime 以 `conflict` 拒绝。
   */
  async installExternalTool(name: string): Promise<import('@baocut/protocol').ExternalToolInstallResult> {
    return this.client.request('externalTools.install', { name, consent: true, via: 'app', commandId: newId('cmd') });
  }

  /**
   * 用户点了更新命令旁的执行：按原安装方式更新系统里的那一份（`externalTools.update`，提交 `kind: 'toolUpdate'` 任务，
   * 输出经 `jobs` 主题）。交回的是界面上显示的那条命令，就是用户的确认；办法已经变了时 Runtime 以 `conflict`
   * （`TOOL_UPDATE_CONFIRM_REQUIRED`，`details.update` 是此刻的办法）拒绝，不执行。
   */
  async updateExternalTool(name: string, command: string): Promise<import('@baocut/protocol').ExternalToolUpdateResult> {
    return this.client.request('externalTools.update', { name, command, commandId: newId('cmd') });
  }

  /** 记下（或撤回）用户对一个外部工具的同意：只由用户在界面上点了才调。 */
  async consentExternalTool(name: string, grant: boolean): Promise<import('@baocut/protocol').ExternalToolStatus> {
    const { tool } = await this.client.request('externalTools.consent', { name, grant, via: 'app' });
    return tool;
  }

  /** 指定（`null` 清除）用户自己装的那一份；Runtime 先跑一次 `--version` 核对，不能运行时 `invalid-request`。 */
  async setExternalToolPath(name: string, path: string | null): Promise<import('@baocut/protocol').ExternalToolStatus> {
    const { tool } = await this.client.request('externalTools.setPath', { name, path });
    return tool;
  }

  /**
   * 固定流程建视频：（按画幅）新建视频，再用一笔事务（可选地）设背景、导入素材放上主序列；要声波时再用一笔事务在整部片子上
   * 加一层声波（时长取上一笔回执里的新时长）。新建失败照常抛出；视频建好之后的失败不抛，如实带回（视频照常可用）。
   * 返回打开它用的定位与导入的素材 ID（转录要用）。
   */
  async createFlowVideo(
    scope: { projectId?: Id; conversationId?: Id },
    options: {
      name?: string;
      /** 画幅；不给时用 Runtime 的默认画布。 */
      width?: number;
      height?: number;
      /** 要导入的素材；`name`、`provenance` 是导入方已知的素材名与来源（链接导入下载的文件）。 */
      file?: { path: string; kind: 'video' | 'audio'; name?: string; provenance?: { origin: string; source?: unknown } };
      /** 画布底色 `#RRGGBB`。 */
      background?: string;
      /** 整部片子的声波（元素面板的那一层）。 */
      wave?: VisualLayer;
    },
  ): Promise<{ target: FileTarget; videoId: Id; assetId: Id | null; importError: string | null; waveError: string | null }> {
    const { ref, snapshot } = await this.client.request('videos.create', {
      ...scope,
      ...(options.name ? { name: options.name } : {}),
      ...(options.width && options.height ? { width: options.width, height: options.height } : {}),
      commandId: newId('cmd'),
    });
    const target = targetOf(ref);
    const videoId = ref.videoId;
    const video = snapshot.video;
    const sequence = video.sequences[video.rootSequenceId];
    if (!sequence) return { target, videoId, assetId: null, importError: RT.noRootSequence, waveError: null };
    const operations: import('@baocut/protocol').EditOperation[] = [
      ...(options.background
        ? [{ type: 'updateSequence' as const, sequenceId: sequence.id, background: options.background.toUpperCase() }]
        : []),
      ...(options.file ? importAndPlace(sequence, [options.file], 0) : []),
    ];
    if (!operations.length) return { target, videoId, assetId: null, importError: null, waveError: null };
    let receipt: import('@baocut/protocol').TransactionReceipt;
    try {
      ({ receipt } = await this.client.request('edits.apply', {
        videoId: ref.videoId,
        commandId: newId('cmd'),
        expectedRevision: video.revision,
        operations,
        ...transactionLabel(options.file ? EditLabel.importAssets() : EditLabel.setBackground()),
      }));
    } catch (error) {
      return { target, videoId, assetId: null, importError: (error as Error).message, waveError: null };
    }
    const assetId = receipt.refs?.drop0 ?? null;
    if (!options.wave) return { target, videoId, assetId, importError: null, waveError: null };
    const span = { fromFrame: 0, durationFrames: receipt.impact.newDurationFrames };
    if (span.durationFrames <= 0) return { target, videoId, assetId, importError: null, waveError: RT.noDuration };
    try {
      await this.client.request('edits.apply', {
        videoId: ref.videoId,
        commandId: newId('cmd'),
        expectedRevision: receipt.videoRevision,
        operations: insertVisual(sequence, span, [options.wave], RT.waveformName),
        ...transactionLabel(EditLabel.addWaveform()),
      });
      return { target, videoId, assetId, importError: null, waveError: null };
    } catch (error) {
      return { target, videoId, assetId, importError: null, waveError: (error as Error).message };
    }
  }

  /**
   * 发放一条数据外发授权（`grants.create`，用户在界面上明确确认之后才调）：数据种类、接收方、范围、用途与预算方式照传。
   * 翻译配音第一次被 `GRANT_REQUIRED` 拒绝时由用户确认发放，之后重新提交。
   */
  async createGrant(params: import('@baocut/protocol').GrantCreateParams): Promise<import('@baocut/protocol').Grant> {
    const { grant } = await this.client.request('grants.create', params);
    return grant;
  }

  // ---- 翻译配音（工具页 › 翻译配音） ----

  /**
   * 启动翻译配音流程（`pipelines.start` 的 `dub`），返回父任务 ID；进度与结果经 `jobs` 主题送达，完成时 Runtime 在一笔事务里
   * 新增一组配音。没有授权覆盖外发时以 `GRANT_REQUIRED`（`forbidden`）拒绝，details 带 `remedy`。
   */
  async startDub(params: import('@baocut/protocol').DubParams): Promise<Id> {
    const { jobId } = await this.client.request('pipelines.start', {
      pipeline: 'dub',
      params: params as unknown as Record<string, unknown>,
      commandId: newId('cmd'),
    });
    return jobId;
  }

  // ---- 工具目录（工具页的视频工具，架构设计 §7.9） ----

  /** `tools.list`：工具注册表加上此刻能不能用（不能用的原因、受限的输入），与保存位置（Web 服务不给）。 */
  async listTools(): Promise<import('@baocut/protocol').ToolsListResult> {
    return this.client.request('tools.list', {});
  }

  /** `pipelines.list`：Runtime 注册了哪些固定流程（目录列了工具、执行它的流程还没有时按不了）。 */
  async listPipelines(): Promise<import('@baocut/protocol').PipelineInfo[]> {
    const { pipelines } = await this.client.request('pipelines.list', {});
    return pipelines;
  }

  /** `tools.inspectInputs`：选好文件时读它们的事实（`ffprobe`）；`stabilizer` 时顺带说这台电脑的 ffmpeg 去抖用哪个滤镜。 */
  async inspectToolInputs(params: import('@baocut/protocol').ToolInspectInputsParams): Promise<import('@baocut/protocol').ToolInspectInputsResult> {
    return this.client.request('tools.inspectInputs', params);
  }

  /** `tools.candidates`：某个视频工具能选的视频与文稿（读 Space 目录与内容索引，不打开视频）。 */
  async toolCandidates(params: import('@baocut/protocol').ToolCandidatesParams): Promise<import('@baocut/protocol').ToolCandidatesResult> {
    return this.client.request('tools.candidates', params);
  }

  /**
   * 用调用方给的 `commandId` 启动固定流程：工具页被当场授权拒绝（`pendingGrants`）、用户确认并发放授权之后，
   * 用同一个 `commandId` 重新提交（Runtime 按它去重，被拒绝的那次不占用它）。
   */
  async startPipelineWithCommand(pipeline: string, params: Record<string, unknown>, commandId: string): Promise<Id> {
    const { jobId } = await this.client.request('pipelines.start', { pipeline, params, commandId });
    return jobId;
  }

  /** `jobs.inspect`：一条任务的完整记录（含固定流程的步骤与摘要）。 */
  async inspectJob(jobId: Id): Promise<JobRecord> {
    return this.client.request('jobs.inspect', { jobId });
  }
}
