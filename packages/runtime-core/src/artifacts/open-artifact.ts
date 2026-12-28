// i18n-ignore-file: 日志与给模型的错误是英文；给人看的走 RcArtifacts
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
  createHarness,
  readDaemon,
  renderSkill,
  runtimeInfo,
  type Harness as OaHarness,
  type HarnessOptions,
  type OpenRequest,
  type WakeAnswer,
} from '@openartifactsai/harness-kit';
import { artifactIdOf, renderedSkillFile, type ShellEventParams, type ToolCallResult, type ToolDefinition, type WakeDeliverParams, type WakeSource } from '@openartifactsai/protocol';
import {
  ARTIFACT_LIMITS,
  ARTIFACT_URL_PATTERN,
  RpcError,
  SKILL_META_FILE,
  getLocale,
  intlLocale,
  onLocaleChange,
  type ArtifactOpenResult,
  type ArtifactsEvent,
  type ArtifactsSnapshot,
  type ArtifactWakeReason,
  type Id,
  type RelayBody,
} from '@baocut/protocol';
import { RC_ARTIFACTS_BY_LOCALE, RcArtifacts } from '@baocut/protocol/messages/runtime-core';
import { TopicLog, type Delivery, type DeliveryOutcome, type Harness, type Logger, type RunEvent, type TopicSubscription } from '@baocut/harness';
import { ToolError } from '../agent-tools/tool-catalog.ts';
import type { ArtifactsBackend } from '../agent-tools/artifact-tools.ts';
import { artifactRecord, holdsArtifact, removeOldRuntimes, writePageLanguage } from './artifact-home.ts';
import { ArtifactLink, type ArtifactCaller } from './artifact-link.ts';
import { ARTIFACT_HOST, ARTIFACT_RULES, BUNDLED_TOOLS, adaptSkill, offeredTools } from './artifact-texts.ts';

/**
 * Open Artifacts 的接入（docs/design/artifacts §2）：Runtime 是 Open Artifacts daemon 的一个适配器，harness 名 `baocut`。
 *
 * - home：BaoCut 有自己的一份（`<home>/open-artifacts`），daemon 与作品库都和别的应用分开。只有这样才能声明 `host`：哪些类型提供
 *   （没有动画，`artifact-texts.ts`）、哪些模板一开始就装好。共用的 home 不接受 `host`，也不该由一个应用替别的应用关掉类型。
 * - 旧作品：3.25 及更早做的作品在共用的 home（`~/.agents/open-artifacts`）里。按链接找作品时自己的 home 里没有、共用的那边有，
 *   就经第二条连接打开和修改；不搬、不改共用的作品库。
 * - 连接：第一次用到时（工具调用、打开作品）才连，daemon 没在跑就用随应用带的运行时（`@openartifactsai/cli`）起一个；
 *   Runtime 启动时已有 daemon 在跑就在后台连上（`connectIfRunning`）。daemon 没有连接 30 分钟后自己退出。
 * - 自己的 home 由 BaoCut 打理（`artifact-home.ts`）：作品页的语言跟界面语言走，连上后删掉旧版本的运行时副本。
 * - 会话：Open Artifacts 的 session 就是 BaoCut 的会话 id，workspace 是会话的工作目录。第一次以某个会话调用时 attach，
 *   回合起止报 `running` / `idle`。
 * - 唤醒（§4）：作品页面上发给智能体的评论与请求经 `wake` 回来。所有者本人发的按 `relay` 交给拥有作品的会话（Harness.deliver）；
 *   协作者的不起回合，留在收件箱（`failed`），智能体下次用 `ArtifactComments` 读到。
 * - 打开（§5）：daemon 要给人看一份作品时调 `open`，界面在作品标签里载入 Shell 的一次性地址；界面自己点开的经 `artifacts.open`。
 * - skill（§6）：`/artifacts` 的 SKILL.md 由 Open Artifacts 按这个 harness 渲染（连上时用 daemon 的，没连上时用 kit 自带的），
 *   去掉动画后写进 skill 的集成目录。
 */

/** `wake` 的回答里没有 `queued`：held 等回合结束一起带进去，对 daemon 来说就是交到了。 */
const WAKE_STATUS: Record<DeliveryOutcome['result'], WakeAnswer> = {
  steered: 'delivered',
  held: 'delivered',
  woke: 'resumed',
  started: 'resumed',
  dropped: 'failed',
};

export const ARTIFACTS_SKILL_ID = 'artifacts';

/**
 * `/artifacts` 命令（docs/design/artifacts §6）：消息以 `/artifacts` 开头时这一条点选 Open Artifacts 的 skill，和在输入框里点选它一样。
 * 界面、CLI 与 Bot 发来的都认；正文原样留着，智能体看得到命令后面写的要求。
 */
export function isArtifactsCommand(text: string): boolean {
  return new RegExp(`^\\s*/${ARTIFACTS_SKILL_ID}(?=\\s|$)`, 'i').test(text);
}

export interface ArtifactsServiceOptions {
  harness: Pick<Harness, 'conversationOf' | 'deliver' | 'onRun' | 'runInfo' | 'recordArtifactCreated' | 'addNote'>;
  /** skill 的集成目录（`SkillCatalogOptions.providedDir`）：`/artifacts` 写在 `<dir>/artifacts/`。null 时不写。 */
  skillsDir: string | null;
  /** 写好 skill 之后：会话的 skill 索引要重建。 */
  skillsChanged?: () => void;
  /** 有几个界面在看（桌面端窗口与完整登录的 Web 页面）：没有时 `open` 回答没打开，daemon 自己按设置处理。不给时当作有一个。 */
  viewers?: () => number;
  /** 随应用带的运行时目录；不给时按 `resolveOpenArtifactRuntime` 找。 */
  runtimeDir?: string | null;
  /** BaoCut 自己的 Open Artifacts home（`<home>/open-artifacts`）。 */
  home: string;
  /** 找旧作品的共用 home；不给时按 `sharedArtifactHomes`。只读着找，找到了才连。 */
  sharedHomes?: readonly string[];
  /** 测试替身：建连接的函数。 */
  create?: (options: HarnessOptions) => Promise<OaHarness>;
  log: Logger;
}

/**
 * 共用的 Open Artifacts home：环境变量点名的那个，否则 `~/.agents/open-artifacts` 与 0.23 改名前的 `~/.agents/open-artifact`。
 * 这里只列路径，不问 kit：kit 找 home 时会把旧目录搬到新位置，那要等真的有旧作品要打开时才做。
 */
export function sharedArtifactHomes(env: NodeJS.ProcessEnv = process.env, userHome: string = os.homedir()): string[] {
  const named = env.OPEN_ARTIFACTS_HOME || env.OPEN_ARTIFACT_HOME;
  if (named) return [path.resolve(named.replace(/^~(?=$|[/\\])/, userHome))];
  return ['open-artifacts', 'open-artifact'].map((name) => path.join(userHome, '.agents', name));
}

/**
 * 随应用带的 Open Artifacts 运行时（`@openartifactsai/cli` 的包目录）：`BAOCUT_OPEN_ARTIFACT_DIR`（桌面端主进程传入）、打包的资源目录
 * `<resources>/open-artifact`，最后是装在 node_modules 里的那一份。都没有时 null（kit 再找本机登记过的运行时）。
 */
export function resolveOpenArtifactRuntime(env: NodeJS.ProcessEnv = process.env): { dir: string; version: string } | null {
  const candidates: string[] = [];
  if (env.BAOCUT_OPEN_ARTIFACT_DIR) candidates.push(env.BAOCUT_OPEN_ARTIFACT_DIR);
  const resources = (process as { resourcesPath?: string }).resourcesPath;
  if (resources) candidates.push(path.join(resources, 'open-artifact'));
  try {
    candidates.push(path.dirname(createRequire(import.meta.url).resolve('@openartifactsai/cli/package.json')));
  } catch {
    // 没装：跳过。
  }
  for (const dir of candidates) {
    const info = fs.existsSync(dir) ? runtimeInfo(dir) : null;
    if (info?.version) return { dir, version: info.version };
  }
  return null;
}

export class ArtifactsService implements ArtifactsBackend {
  readonly topic: TopicLog<ArtifactsSnapshot, ArtifactsEvent>;
  readonly #options: ArtifactsServiceOptions;
  readonly #log: Logger;
  readonly #own: ArtifactLink;
  /** 共用 home 的连接：第一次要打开旧作品时才有。 */
  #shared: ArtifactLink | null = null;
  #available = false;
  #error: string | null = null;
  #definitions: readonly ToolDefinition[] = BUNDLED_TOOLS;
  readonly #stops: (() => void)[] = [];
  #closed = false;
  #skillEtag: string | null = null;
  /** 写 skill 一次一份，关闭时等它写完。 */
  #writing: Promise<void> = Promise.resolve();
  /** 清理旧的运行时副本，一次一轮，关闭时等它做完。 */
  #tidying: Promise<void> = Promise.resolve();

  constructor(options: ArtifactsServiceOptions) {
    this.#options = options;
    this.#log = options.log;
    this.topic = new TopicLog(() => this.#snapshot(), '0');
    this.#own = new ArtifactLink({
      home: options.home,
      create: () => this.#createOwn(),
      listen: (oa) => this.#listen(oa, options.home),
      changed: (oa, connected) => {
        this.#setState(connected, connected ? null : this.#error, true);
        if (!connected) return;
        void this.#refresh(oa);
        this.#removeOldRuntimes(this.#runtime()?.version);
      },
      failed: (error) => {
        this.#setState(false, errorText(error));
        this.#log.warn('Open Artifacts is not available', { error: errorText(error) });
      },
    });
    this.#stops.push(options.harness.onRun((event) => this.#onRun(event)));
    this.#stops.push(
      onLocaleChange(() => {
        // 界面换语言时会重新打开作品标签：先改好作品页的语言，再去重写 skill。还没用过作品时没有这个 home，第一次连接前再写。
        if (fs.existsSync(options.home)) this.#writePageLanguage();
        void this.#writeSkill();
      }),
    );
  }

  /** 先写一份 kit 自带的 skill（不用连 daemon），之后连上时换成 daemon 渲染的。 */
  async init(): Promise<void> {
    await this.#writeSkill();
  }

  /** Runtime 启动后在后台连：只在 BaoCut 的 daemon 已经在跑时连，免得每次启动都拉起一个。 */
  connectIfRunning(): void {
    void readDaemon(this.#options.home)
      .then((found) => {
        if (found && !this.#closed) void this.#own.ready().catch(() => undefined);
      })
      .catch(() => undefined);
  }

  subscribe(afterSeq: string | undefined, listener: (event: never) => void): TopicSubscription<unknown, unknown> {
    return this.topic.subscribe(afterSeq, listener as never) as TopicSubscription<unknown, unknown>;
  }

  definitions(): readonly ToolDefinition[] {
    return this.#definitions;
  }

  async call(name: string, args: Record<string, unknown>, conversationId: Id): Promise<ToolCallResult> {
    const link = this.#linkOf(args.url);
    const oa = await this.#ready(link);
    const caller = await this.#attach(link, oa, conversationId);
    return oa.call(name, args, caller);
  }

  /** 界面点开一份作品（`artifacts.open`）：向 daemon 要一个带视图票据的页面地址。 */
  async open(url: string, conversationId: Id | null): Promise<ArtifactOpenResult> {
    const link = this.#linkOf(url);
    const oa = await this.#connected(link);
    // 页面上的评论要回到做它的会话，会话得先接上；接不上不影响看。
    if (conversationId) {
      await this.#attach(link, oa, conversationId).catch((error: unknown) =>
        this.#log.debug('Could not attach the conversation that opened an artifact', { conversationId, error: errorText(error) }),
      );
    }
    try {
      return this.#opened(link, await oa.view(url), url);
    } catch (error) {
      // 旧的 daemon 没有 `view.open`：退回普通页面地址，Shell 照样能看，只是没有宿主桥。作品不在了时没有页面地址。
      const viewUrl = await oa.viewUrl(url).catch(() => null);
      // 断了、一时连不回去：不是作品不在了。
      if (!viewUrl && !oa.connected) throw this.#unavailable(link, error);
      if (!viewUrl) throw new RpcError('not-found', RcArtifacts.notFound(), { code: 'ARTIFACT_NOT_FOUND', url });
      this.#log.warn('Open Artifacts gave no view of an artifact', { url, error: errorText(error) });
      return { url, title: '', type: this.#record(link, url).type, viewUrl, embedUrl: viewUrl, view: '', connection: link.connection ?? '', owner: this.#ownerOf(link, url) };
    }
  }

  async shellCommand(view: string, command: Record<string, unknown>): Promise<void> {
    const oa = await this.#connected(this.#shared?.holds(view) ? this.#shared : this.#own);
    try {
      await oa.shellCommand(view, command as never);
    } catch (error) {
      throw new RpcError('not-found', RcArtifacts.viewGone(), { code: 'ARTIFACT_VIEW_GONE', view, reason: String(error) });
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    await Promise.all([this.#own.close(), this.#shared?.close(), this.#writing, this.#tidying]);
    for (const stop of this.#stops.splice(0)) stop();
  }

  /** 一份作品在哪条连接上：自己的 home 里没有、共用的 home 里有时用共用的那条，其余（包括没有链接的调用）都用自己的。 */
  #linkOf(ref: unknown): ArtifactLink {
    const id = idOf(ref);
    if (!id || holdsArtifact(this.#options.home, id)) return this.#own;
    const home = (this.#options.sharedHomes ?? sharedArtifactHomes()).find((dir) => holdsArtifact(dir, id));
    if (!home) return this.#own;
    this.#shared ??= new ArtifactLink({
      home,
      create: () => this.#createShared(home),
      listen: (oa) => this.#listen(oa, home),
      changed: () => this.#setState(this.#available, this.#error, true),
      failed: (error) => this.#log.warn('The shared Open Artifacts library is not available', { error: errorText(error) }),
    });
    return this.#shared;
  }

  async #ready(link: ArtifactLink): Promise<OaHarness> {
    if (this.#closed) throw new ToolError('ARTIFACTS_UNAVAILABLE', 'BaoCut is shutting down');
    try {
      return await link.ready();
    } catch (error) {
      throw new ToolError('ARTIFACTS_UNAVAILABLE', `Open Artifacts is not available: ${errorText(error)}`, { fix: 'Restart BaoCut, then try again.' });
    }
  }

  /** 界面要用时去连；连不上时说清楚是哪一种（`unavailableText`）。 */
  async #connected(link: ArtifactLink): Promise<OaHarness> {
    if (this.#closed) throw this.#unavailable(link, new Error('BaoCut is shutting down'));
    return link.ready().catch((error: unknown) => {
      throw this.#unavailable(link, error);
    });
  }

  #unavailable(link: ArtifactLink, error: unknown): RpcError {
    return new RpcError('unsupported', link === this.#shared ? RcArtifacts.sharedUnavailable() : unavailableText(error), {
      code: 'ARTIFACTS_UNAVAILABLE',
      reason: errorText(error),
    });
  }

  /** 两条连接都一样的部分：会话、唤醒、打开页面与规则。 */
  #baseOptions(link: () => ArtifactLink | null): HarnessOptions {
    return {
      harness: 'baocut',
      agentName: 'BaoCut',
      commands: [ARTIFACTS_SKILL_ID],
      caps: { wake: { resume: true }, tools: 'native', library: 'cards' },
      // 新作品放在会话的工作目录里：有的智能体（Codex）只能写工作目录，放到别处它写不进去。
      policy: { artifacts: 'workspace' },
      rules: ARTIFACT_RULES,
      // 页面放在界面的作品标签里，按顶层视图（view 票据）载入：Shell 与界面的消息经 Runtime 转发，不靠 iframe 的来源。
      embed: { origins: [], mode: 'view', remote: 'deny' },
      wake: (params) => this.#wake(params),
      open: (request) => this.#open(link(), request),
      log: (line) => this.#log.debug(line),
    };
  }

  /** 随应用带的运行时。应用更新时原地替换这个目录，所以 daemon 从 `<home>/runtime/<version>/` 的副本起（`bundled`），也不自己联网更新。 */
  #runtime(): HarnessOptions['runtime'] {
    const runtime = this.#options.runtimeDir === undefined ? resolveOpenArtifactRuntime() : this.#options.runtimeDir ? runtimeOf(this.#options.runtimeDir) : null;
    return runtime ? { ...runtime, update: 'bundled' } : undefined;
  }

  async #createOwn(): Promise<OaHarness> {
    const runtime = this.#runtime();
    this.#writePageLanguage();
    return this.#createHarness({
      ...this.#baseOptions(() => this.#own),
      ...(runtime ? { runtime } : {}),
      home: this.#options.home,
      host: ARTIFACT_HOST,
      daemon: {
        env: { ...process.env, OPEN_ARTIFACTS_STATISTICS: 'off' },
        // Windows 上 daemon 跑在 BaoCut 的可执行文件里，留着它应用就更新不了。
        endWithApp: process.platform === 'win32',
      },
    });
  }

  /** 作品页的语言跟着界面语言。写不了只影响页面上按钮的语言，记一行日志。 */
  #writePageLanguage(): void {
    try {
      writePageLanguage(this.#options.home, getLocale());
    } catch (error) {
      this.#log.warn('Could not set the language of the artifact pages', { error: errorText(error) });
    }
  }

  /** 连上之后在后台清理；没有随应用带的运行时时不知道哪些算旧，不清理。 */
  #removeOldRuntimes(bundled: string | undefined): void {
    if (!bundled) return;
    this.#tidying = this.#tidying
      .then(async () => {
        if (this.#closed) return;
        const removed = await removeOldRuntimes(this.#options.home, bundled);
        if (removed.length) this.#log.info('Removed old Open Artifacts runtimes', { versions: removed });
      })
      .catch((error: unknown) => this.#log.warn('Could not remove old Open Artifacts runtimes', { error: errorText(error) }));
  }

  /**
   * 共用 home 的连接：那里的 daemon 归用户的其他应用用，正在跑就原样用它（不带运行时，免得把它换成我们这一版）；没在跑才用随应用带的起一个。
   */
  async #createShared(home: string): Promise<OaHarness> {
    const running = await readDaemon(home).catch(() => null);
    const runtime = running ? undefined : this.#runtime();
    return this.#createHarness({
      ...this.#baseOptions(() => this.#shared),
      ...(runtime ? { runtime } : {}),
      home,
      daemon: { endWithApp: process.platform === 'win32' },
    });
  }

  #createHarness(options: HarnessOptions): Promise<OaHarness> {
    return (this.#options.create ?? createHarness)(options);
  }

  /** 一条连接上要听的：页面说的话与作品的改动。`home` 是它那边的作品库。 */
  #listen(oa: OaHarness, home: string): (() => void)[] {
    return [
      oa.on('shell', (event: ShellEventParams) => this.topic.publish({ type: 'artifacts.shell', view: event.view, message: event.event })),
      oa.on('artifact', (report) => {
        if (report.change === 'removed' || !report.session || !this.#options.harness.conversationOf(report.session)) return;
        const taskId = this.#options.harness.runInfo(report.session)?.taskId ?? null;
        const { template } = artifactRecord(home, report.artifact.id);
        this.#options.harness.recordArtifactCreated(report.session, taskId, {
          url: report.artifact.url,
          title: report.artifact.title,
          type: report.artifact.type,
          ...(template ? { template } : {}),
        });
      }),
    ];
  }

  /** 连上（或重连）之后：取 daemon 的工具定义，按 daemon 重新渲染 skill。 */
  async #refresh(oa: OaHarness): Promise<void> {
    try {
      this.#definitions = offeredTools(await oa.tools());
    } catch (error) {
      this.#log.debug('Could not read the Open Artifacts tool definitions', { error: String(error) });
    }
    await this.#writeSkill(oa);
  }

  #writeSkill(oa?: OaHarness): Promise<void> {
    return (this.#writing = this.#writing.then(() => this.#renderAndWrite(oa)));
  }

  async #renderAndWrite(oa?: OaHarness): Promise<void> {
    const dir = this.#options.skillsDir;
    if (!dir || this.#closed) return;
    const client = oa ?? (await this.#own.current());
    try {
      const rendered = await renderSkill(client?.connected ? client.client : null, {
        command: ARTIFACTS_SKILL_ID,
        agentName: 'BaoCut',
        tools: 'native',
        opens: 'host',
        locale: intlLocale(getLocale()),
      });
      if (this.#closed) return;
      const skill = adaptSkill(rendered.skill);
      const folder = path.join(dir, ARTIFACTS_SKILL_ID);
      await fsp.mkdir(folder, { recursive: true });
      await writeIfChanged(path.join(folder, 'SKILL.md'), renderedSkillFile(skill));
      await writeSkillLabels(folder);
      if (skill.etag !== this.#skillEtag) {
        this.#skillEtag = skill.etag;
        this.#options.skillsChanged?.();
      }
    } catch (error) {
      this.#log.warn('Could not write the /artifacts skill', { error: String(error) });
    }
  }

  async #attach(link: ArtifactLink, oa: OaHarness, conversationId: Id): Promise<ArtifactCaller> {
    const conversation = this.#options.harness.conversationOf(conversationId);
    if (!conversation) throw new ToolError('NOT_FOUND', `No such conversation: ${conversationId}`);
    const caller = { session: conversationId, workspace: conversation.cwd };
    const running = this.#options.harness.runInfo(conversationId) !== null;
    await link.attach(oa, caller, { title: conversation.title, status: running ? 'running' : 'idle' });
    return caller;
  }

  #onRun(event: RunEvent): void {
    const status = event.type === 'started' ? 'running' : 'idle';
    for (const link of [this.#own, this.#shared]) {
      link?.report(event.conversationId, status).catch((error: unknown) => this.#log.debug('Could not report the session status to Open Artifacts', { error: String(error) }));
    }
  }

  async #wake(params: WakeDeliverParams): Promise<WakeAnswer> {
    const conversationId = params.session;
    if (!conversationId || !this.#options.harness.conversationOf(conversationId)) return 'failed';
    const { url, title } = params.source;
    const id = `oa-${createHash('sha256').update(`${conversationId}\n${params.artifactId}\n${params.text}`).digest('hex').slice(0, 24)}`;
    // 只有所有者本人与系统（后台动作结束）的起回合；协作者发的留在收件箱，智能体用 ArtifactComments 读，会话里只给用户留一行提示。
    if (params.source.from.kind === 'collaborator') {
      this.#options.harness.addNote(conversationId, id, RcArtifacts.collaboratorComment({ title: title || RcArtifacts.skillName().text }));
      return 'failed';
    }
    const reason = reasonOf(params.source);
    const words = wordsOf(params.source);
    const item: RelayBody = {
      direction: 'artifact',
      workItemId: null,
      reportId: null,
      from: { role: 'system', conversationId: null },
      // 会话里显示用户自己写的话；Open Artifacts 的摘要是截短的英文，只在实在没有别的可写时用。
      text: words || (reason === 'task' ? '' : params.source.summary || params.text),
      cited: [],
      artifact: { url, title, reason },
    };
    const delivery: Delivery = {
      id,
      conversationId,
      item,
      agentText: params.text,
      wake: 'new-task',
      origin: 'relay',
      // 任务名取用户写的第一行；没有人写的话（后台动作结束）时用作品的标题。
      goal: goalOf(item.text) || title || RcArtifacts.skillName().text,
      unattended: params.source.from.kind !== 'owner',
    };
    try {
      const outcome = await this.#options.harness.deliver(delivery);
      return WAKE_STATUS[outcome.result];
    } catch (error) {
      this.#log.warn('Could not deliver an artifact comment', { conversationId, error: String(error) });
      return 'failed';
    }
  }

  #open(link: ArtifactLink | null, request: OpenRequest): boolean {
    const viewers = this.#options.viewers?.() ?? 1;
    if (!viewers) return false;
    const conversationId = request.session && this.#options.harness.conversationOf(request.session) ? request.session : null;
    // 票据只认一次：有几个界面在看时不发给谁，各自用 `artifacts.open` 要一个。
    const open = viewers === 1 ? this.#opened(link, request, request.url) : null;
    this.topic.publish({ type: 'artifacts.show', conversationId, url: request.url, title: request.title ?? '', artifactType: this.#record(link, request.url).type, open });
    return true;
  }

  /** 一个打开了的视图；记在它那条连接上，发给它的消息要走那条。 */
  #opened(link: ArtifactLink | null, request: OpenRequest, url: string): ArtifactOpenResult {
    if (request.view) link?.opened(request.view);
    return {
      url,
      title: request.title ?? '',
      type: this.#record(link, url).type,
      viewUrl: request.viewUrl,
      embedUrl: request.embedUrl,
      view: request.view ?? '',
      connection: link?.connection ?? '',
      owner: this.#ownerOf(link, url),
    };
  }

  /** 页面上的评论回到哪条会话；那条会话已经不在了时没有。 */
  #ownerOf(link: ArtifactLink | null, url: string): Id | null {
    const { owner } = this.#record(link, url);
    return owner && this.#options.harness.conversationOf(owner) ? owner : null;
  }

  #record(link: ArtifactLink | null, url: string): ReturnType<typeof artifactRecord> {
    return artifactRecord(link?.home ?? this.#options.home, idOf(url) ?? '');
  }

  #snapshot(): ArtifactsSnapshot {
    const connections = [this.#own.connection, this.#shared?.connection].filter((id): id is string => typeof id === 'string');
    return { available: this.#available, error: this.#error, connections };
  }

  /** `reconnected`：两条连接里有一条连上或断开了，别的没变也要说。 */
  #setState(available: boolean, error: string | null, reconnected = false): void {
    if (!reconnected && available === this.#available && error === this.#error) return;
    this.#available = available;
    this.#error = error;
    this.topic.publish({ type: 'artifacts.state', ...this.#snapshot() });
  }
}

/** 作品链接（新旧写法）或单独的 id → id；都不是时 null。 */
function idOf(ref: unknown): string | null {
  return typeof ref === 'string' ? (ARTIFACT_URL_PATTERN.exec(ref)?.[1] ?? artifactIdOf(ref)) : null;
}

function runtimeOf(dir: string): { dir: string; version: string } | null {
  const version = runtimeInfo(dir)?.version;
  return version ? { dir, version } : null;
}

/** 用户自己写的话：评论取每条里最新的一句，页面上的请求取用户打的字，没打字时是按钮上的名字。 */
function wordsOf(source: WakeSource): string {
  const words = [...(source.threads ?? []).map((thread) => thread.text), ...(source.requests ?? []).map((request) => request.userText || request.label)];
  const text = words
    .map((line) => line?.trim())
    .filter(Boolean)
    .join('\n');
  return text.length > ARTIFACT_LIMITS.relayText ? `${text.slice(0, ARTIFACT_LIMITS.relayText - 1)}…` : text;
}

/** 为什么叫醒会话。文档一类的编辑器把评论当请求送来，带着评论的编号：在用户眼里那还是评论。 */
function reasonOf(source: WakeSource): ArtifactWakeReason {
  if (source.reason === 'task') return 'task';
  const requests = source.requests ?? [];
  return source.reason === 'request' && !(requests.length && requests.every((request) => typeof request.n === 'number')) ? 'request' : 'comment';
}

/** 任务名：第一行有字的，太长时截断。 */
function goalOf(text: string): string {
  const line =
    text
      .split('\n')
      .map((part) => part.trim())
      .find(Boolean) ?? '';
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

async function writeIfChanged(file: string, text: string): Promise<void> {
  if ((await fsp.readFile(file, 'utf8').catch(() => null)) !== text) await fsp.writeFile(file, text);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** 连不上的原因按 Open Artifacts 的错误码分成几类，各有一句能照着做的说明；别的错误照原文给出。 */
function unavailableText(error: unknown) {
  switch ((error as { code?: unknown } | null)?.code) {
    case 'no_daemon':
      return RcArtifacts.runtimeMissing();
    case 'daemon_failed':
      return RcArtifacts.startFailed();
    case 'unsupported':
    case 'invalid_host':
      return RcArtifacts.wrongVersion();
    case 'connect_failed':
    case 'disconnected':
      return RcArtifacts.disconnected();
    default:
      return RcArtifacts.unavailableBecause({ reason: errorText(error) });
  }
}

/** `/artifacts` 的界面名称与介绍（`SKILL_META_FILE`），每种出货语言一份。 */
async function writeSkillLabels(dir: string): Promise<void> {
  const name: Record<string, string> = {};
  const summary: Record<string, string> = {};
  for (const [locale, messages] of Object.entries(RC_ARTIFACTS_BY_LOCALE)) {
    name[locale] = messages.skillName;
    summary[locale] = messages.skillSummary;
  }
  await writeIfChanged(path.join(dir, SKILL_META_FILE), `${JSON.stringify({ name, summary }, null, 2)}\n`);
}
