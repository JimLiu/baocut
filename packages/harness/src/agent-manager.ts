import {
  RpcError,
  driverAvailability,
  nowIso,
  refOf,
  type CustomAgentProviderView,
  type DriverId,
  type DriverProbe,
  type Id,
} from '@baocut/protocol';
import { HarnessAgents as HA } from '@baocut/protocol/messages/harness';
import { driverProbeFacts, type AgentProbeStore, type StoredDriverProbes } from '@baocut/runtime-storage';
import type {
  AgentDriver,
  AgentEvent,
  AgentPersistenceHandle,
  AgentSession,
  AgentToolAccess,
  DriverDescription,
  ToolGrant,
  TurnSettings,
} from './driver.ts';
import { silentLogger, type Logger } from './logger.ts';

export interface DriverRefreshOptions {
  /** 不用 Driver 自己的缓存（`ProbeOptions.force`），也不与正在进行的非强制探测共用一次。 */
  force?: boolean;
  /** 为什么探测（写进日志）：startup、detect、configure、setup、list、stale、correction…… */
  reason: string;
}

/** Runtime 够不够得着系统的会话服务（架构设计 §2.2）。够不着时 Driver 说的「未登录」不可信。 */
export interface SessionServicesState {
  /** 最近一次检查的结论。 */
  readonly lost: boolean;
  /** 现在查一次，返回是不是够不着了。 */
  check(): Promise<boolean>;
}

interface InflightProbe {
  /** 回来时用它认出自己还是不是这个 Driver 当前的那次探测：被强制探测或换了可执行文件顶替的，结果丢掉。 */
  token: object;
  force: boolean;
  promise: Promise<DriverProbe>;
}

/**
 * Driver 注册表（架构设计 §3.1、§3.11）。`AgentDriver` 与 `ModelProvider` 分开注册。
 *
 * 探测结果按 Driver 缓存，没有时效（§3.11）：
 * - 启动时先读磁盘缓存（`store/agent-probes.json`，`load`），界面立刻有上次的结果；随后由 Harness 后台刷新一轮。
 * - 每个 Driver 独立探测、各自完成各自写入：完成一个就写进缓存、落盘、通知（`onChange`），慢的（ACP 的冷启动）不拖累快的；
 *   探测抛错记成 `error` 结果，不清掉别的 Driver。同一个 Driver 同时到来的刷新共用一次探测。
 * - 只在这些时候重新探测：启动、「重新检测」、改了可执行文件、安装结束、运行中出了说明缓存过时的错（Harness 决定），
 *   以及 `recheckStale` 的便宜纠正与 `current` 的按需探测。
 *
 * 注册表是动态的：用户添加的 ACP 智能体（`agents.addProvider`）在运行中注册，移除时注销（`unregister`），连同它的结果、
 * 进行中的探测与缓存条目。注册时带上 `custom`（它的配置摘要）的是用户添加的，其余是内置的。
 */
export class DriverRegistry {
  readonly #drivers = new Map<DriverId, AgentDriver>();
  readonly #custom = new Map<DriverId, CustomAgentProviderView>();
  /** 已有自定义 id 后来成为内置 id：暂存内置实现，移除自定义覆盖时恢复。 */
  readonly #shadowed = new Map<DriverId, AgentDriver>();
  readonly #executables = new Map<DriverId, string>();
  readonly #results = new Map<DriverId, DriverProbe>();
  readonly #inflight = new Map<DriverId, InflightProbe>();
  readonly #listeners = new Set<(id: DriverId) => void>();
  /** 结果来自够不着会话服务的探测：说的是这个 Runtime，不是智能体，不写进磁盘缓存。 */
  readonly #unreliable = new Set<DriverId>();
  readonly #sessionServices: SessionServicesState | null;
  #store: AgentProbeStore | null = null;
  #log: Logger = silentLogger;
  #closed = false;

  constructor(options: { sessionServices?: SessionServicesState | null } = {}) {
    this.#sessionServices = options.sessionServices ?? null;
  }

  /** Runtime 够不着系统的会话服务了：智能体报的登录问题不可信。 */
  get sessionServicesLost(): boolean {
    return this.#sessionServices?.lost ?? false;
  }

  /** 注册（或替换）一个 Driver。`custom`：用户添加的智能体的配置摘要；不给是内置的。 */
  register(driver: AgentDriver, options: { custom?: CustomAgentProviderView } = {}): void {
    const previous = this.#drivers.get(driver.id);
    if (options.custom && previous && !this.#custom.has(driver.id)) this.#shadowed.set(driver.id, previous);
    else if (!options.custom) this.#shadowed.delete(driver.id);
    this.#drivers.set(driver.id, driver);
    if (options.custom) this.#custom.set(driver.id, structuredClone(options.custom));
    else this.#custom.delete(driver.id);
    this.#results.delete(driver.id);
    this.#inflight.delete(driver.id);
  }

  /**
   * 注销一个 Driver：丢掉它的结果与可执行文件，作废进行中的探测（回来的结果不再写入），探测缓存文件里的条目随即删掉。
   * 有历史自定义覆盖时恢复它遮住的内置实现。返回是否注册过。偏好与会话由 Harness 处理。
   */
  unregister(id: DriverId): boolean {
    if (!this.#drivers.delete(id)) return false;
    const fallback = this.#shadowed.get(id);
    if (fallback) this.#drivers.set(id, fallback);
    this.#shadowed.delete(id);
    this.#custom.delete(id);
    this.#executables.delete(id);
    this.#results.delete(id);
    this.#inflight.delete(id);
    if (!this.#closed) this.#persist();
    return true;
  }

  has(id: DriverId): boolean {
    return this.#drivers.has(id);
  }

  /** 用户添加的智能体的配置摘要；内置的、没注册的为 null。 */
  custom(id: DriverId): CustomAgentProviderView | null {
    const found = this.#custom.get(id);
    return found ? structuredClone(found) : null;
  }

  /**
   * 用户手动指定的可执行文件（设置 › 高级）。探测与新会话都用它。改了就丢掉这个 Driver 的结果（它属于另一个可执行文件）
   * 并作废正在进行的探测；重新探测由调用方发起。返回是否真的变了。
   */
  setExecutable(id: DriverId, executable: string | null): boolean {
    if ((this.#executables.get(id) ?? null) === executable) return false;
    if (executable) this.#executables.set(id, executable);
    else this.#executables.delete(id);
    this.#results.delete(id);
    this.#inflight.delete(id);
    return true;
  }

  executable(id: DriverId): string | null {
    return this.#executables.get(id) ?? null;
  }

  ids(): DriverId[] {
    return [...this.#drivers.keys()];
  }

  get(id: DriverId): AgentDriver {
    const driver = this.#drivers.get(id);
    if (!driver) throw new RpcError('driver-unavailable', HA.noDriver({ id }));
    return driver;
  }

  /**
   * 读磁盘缓存作为各 Driver 的初始结果。先设好可执行文件再调用：条目里探测时用的可执行文件与现在的不一致就丢掉；
   * 没注册的 Driver、没有 `describe()` 的 Driver 的条目忽略；文件坏了当没有缓存。之后每次探测完成都写回这个文件。
   */
  async load(store: AgentProbeStore, log: Logger = silentLogger): Promise<void> {
    this.#store = store;
    this.#log = log;
    const stored = await store.load().catch((error: unknown) => {
      log.warn('Failed to read the Agent probe cache; continuing without it', { error: String(error) });
      return {} as StoredDriverProbes;
    });
    for (const [id, entry] of Object.entries(stored) as [DriverId, NonNullable<StoredDriverProbes[DriverId]>][]) {
      const driver = this.#drivers.get(id);
      if (!driver?.describe || this.#results.has(id) || this.#inflight.has(id)) continue;
      const { executableOverride, ...facts } = entry;
      if (executableOverride !== this.executable(id)) continue;
      this.#results.set(id, { ...driver.describe(), ...facts, ...driverAvailability(facts.state), id });
    }
  }

  /** 已有的探测结果（含磁盘缓存来的），按注册顺序；还没有结果的 Driver 不在里面（见 `checking`）。 */
  snapshot(): DriverProbe[] {
    return this.ids().flatMap((id) => this.#results.get(id) ?? []);
  }

  result(id: DriverId): DriverProbe | null {
    return this.#results.get(id) ?? null;
  }

  /** 还没有任何结果、正在（或即将）首次探测的 Driver。 */
  checking(): DriverId[] {
    return this.ids().filter((id) => !this.#results.has(id));
  }

  /** 某个 Driver 的结果变了（探测完成）。 */
  onChange(listener: (id: DriverId) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 重新探测这些 Driver（默认全部），每个完成就写入并通知；全部结束（成功或记成 error）后兑现，从不拒绝。 */
  async refresh(ids: DriverId[] = this.ids(), options: DriverRefreshOptions): Promise<void> {
    await Promise.allSettled(ids.filter((id) => this.#drivers.has(id)).map((id) => this.#probe(id, options)));
  }

  /**
   * 一个 Driver 的结果，供只关心这一个的调用方（智能体 Provider，§6.9）：`maxAgeMs` 之内的直接用，否则只探测它并等待，
   * 结果照常写进缓存、通知。没注册为 null。
   */
  async current(id: DriverId, maxAgeMs: number): Promise<DriverProbe | null> {
    if (!this.#drivers.has(id)) return null;
    const cached = this.#results.get(id);
    if (cached && Date.now() - Date.parse(cached.checkedAt) <= maxAgeMs) return cached;
    return this.#probe(id, { reason: 'provider' });
  }

  /**
   * 便宜的纠正（§3.11）：探测只有 `--version`、登录状态这类快命令的 Driver 结果不是 `ready`、
   * 又超过 `maxAgeMs` 没探过的，后台再探一次。`slowProbe` 的（ACP、Pi、OpenCode，每次都要拉起一个智能体进程）不做。
   */
  recheckStale(maxAgeMs: number): void {
    for (const id of this.ids()) {
      const result = this.#results.get(id);
      if (!result || result.state === 'ready' || this.#inflight.has(id)) continue;
      if (this.#drivers.get(id)!.slowProbe === true) continue;
      if (Date.now() - Date.parse(result.checkedAt) <= maxAgeMs) continue;
      void this.#probe(id, { reason: 'stale' });
    }
  }

  /** Runtime 停止：之后完成的探测不再写入、落盘与通知。 */
  close(): void {
    this.#closed = true;
    this.#listeners.clear();
  }

  /** 等最后一次落盘写完。 */
  flush(): Promise<void> {
    return this.#store?.flush() ?? Promise.resolve();
  }

  #probe(id: DriverId, options: DriverRefreshOptions): Promise<DriverProbe> {
    const force = options.force === true;
    const running = this.#inflight.get(id);
    if (running && (running.force || !force)) return running.promise;
    const driver = this.#drivers.get(id)!;
    const executable = this.executable(id);
    const token = {};
    const startedAt = Date.now();
    const promise = Promise.resolve()
      .then(() => driver.probe({ executable, ...(force ? { force: true } : {}) }))
      .catch((error: unknown) => failedProbe(driver, executable, error))
      .then(async (probe) => ({ probe, lost: suspicious(probe) && (await this.#sessionServices?.check().catch(() => false)) === true }))
      .then(({ probe: found, lost }) => {
        const probe = lost ? sessionLostProbe(found) : found;
        if (this.#inflight.get(id)?.token !== token) return probe;
        this.#inflight.delete(id);
        if (this.#closed) return probe;
        this.#results.set(id, probe);
        if (lost) this.#unreliable.add(id);
        else this.#unreliable.delete(id);
        this.#log.info('Agent probe finished', { driverId: id, state: probe.state, reason: options.reason, force, ms: Date.now() - startedAt });
        this.#persist();
        for (const listener of this.#listeners) listener(id);
        return probe;
      });
    this.#inflight.set(id, { token, force, promise });
    return promise;
  }

  #persist(): void {
    const store = this.#store;
    if (!store) return;
    const drivers: StoredDriverProbes = {};
    for (const [id, probe] of this.#results) if (!this.#unreliable.has(id)) drivers[id] = { ...driverProbeFacts(probe), executableOverride: this.executable(id) };
    store.save(drivers).catch((error: unknown) => this.#log.warn('Failed to write the Agent probe cache', { error: String(error) }));
  }
}

/** 够不着会话服务时会出现的结果：未登录、出错、可用却没有模型表。没安装、版本旧这些与会话无关。 */
function suspicious(probe: DriverProbe): boolean {
  return probe.state === 'signed-out' || probe.state === 'error' || (probe.state === 'ready' && probe.models.length === 0);
}

function sessionLostProbe(probe: DriverProbe): DriverProbe {
  const detail = HA.sessionServicesLost();
  return { ...probe, state: 'error', ...driverAvailability('error'), detail: detail.text, detailRef: refOf(detail) };
}

/** Driver 的探测抛错（本不该抛）：记成 `error` 结果，常量能拿到就用 `describe()` 的。 */
function failedProbe(driver: AgentDriver, executable: string | null, error: unknown): DriverProbe {
  const description: DriverDescription = driver.describe?.() ?? {
    id: driver.id,
    name: driver.id,
    command: driver.id,
    minVersion: '',
    plan: '',
    loginCommand: null,
    install: [],
    verified: driver.verified !== false,
    tested: driver.tested ?? driver.verified !== false,
    capabilities: { steer: false, approvals: false, resume: false, images: false },
  };
  const detail = HA.probeFailed({ error: error instanceof Error ? error.message : String(error) });
  return {
    ...description,
    id: driver.id,
    state: 'error',
    ...driverAvailability('error'),
    version: null,
    latestVersion: null,
    detail: detail.text,
    detailRef: refOf(detail),
    executable,
    realExecutable: null,
    account: null,
    models: [],
    configModel: null,
    configModelKnown: null,
    checkedAt: nowIso(),
  };
}

interface LiveSession {
  session: AgentSession;
  driverId: DriverId;
  grant: ToolGrant | null;
  unsubscribe: () => void;
  /** 建会话时交给 Driver 的开发者指导。 */
  instructions: string | undefined;
  /** 算出 `instructions` 时指导的代数（`instructionsChanged` 加一）：落后了就在下一轮开始时重算一遍。 */
  generation: number;
  /** 建会话时用的、用户手动指定的可执行文件；null 是 Driver 自己找的。 */
  executable: string | null;
}

/** 正在建的原生会话。`abandoned` 之后建成了也不登记，直接关掉（`AgentManager.discard`）。 */
interface StartingSession {
  promise: Promise<AgentSession>;
  abandoned: boolean;
}

export interface EnsureSessionOptions {
  conversationId: Id;
  driverId: DriverId;
  cwd: string;
  /** 新建原生会话时的初始设置；已有会话不看它，每轮的设置随 `startTurn` 传。 */
  settings: TurnSettings;
  resume: AgentPersistenceHandle | null;
}

/**
 * AgentManager：每个会话至多一个活的原生会话（架构设计 §2.1「Agent 进程：按会话」）。
 * 访问模式、模型、强度按回合传给 Driver，不因此重开；只有换了 Agent（还没有任务的会话）才关掉旧的。
 */
export class AgentManager {
  readonly #drivers: DriverRegistry;
  readonly #onEvent: (conversationId: Id, session: AgentSession, event: AgentEvent) => void;
  readonly #log: Logger;
  readonly #tools: AgentToolAccess | null;
  readonly #onClosed: (conversationId: Id) => void;
  readonly #live = new Map<Id, LiveSession>();
  readonly #starting = new Map<Id, StartingSession>();
  #generation = 0;

  constructor(
    drivers: DriverRegistry,
    onEvent: (conversationId: Id, session: AgentSession, event: AgentEvent) => void,
    log: Logger,
    tools: AgentToolAccess | null = null,
    onClosed: (conversationId: Id) => void = () => {},
  ) {
    this.#drivers = drivers;
    this.#onEvent = onEvent;
    this.#log = log.child('agents');
    this.#tools = tools;
    this.#onClosed = onClosed;
  }

  get(conversationId: Id): AgentSession | null {
    return this.#live.get(conversationId)?.session ?? null;
  }

  async ensure(options: EnsureSessionOptions): Promise<AgentSession> {
    const pending = this.#starting.get(options.conversationId);
    if (pending) return pending.promise;
    const executable = this.#drivers.executable(options.driverId);
    const live = this.#live.get(options.conversationId);
    if (live && live.driverId === options.driverId && live.generation === this.#generation && live.executable === executable) return live.session;

    const starting: StartingSession = { promise: undefined as never, abandoned: false };
    const assertWanted = () => {
      if (starting.abandoned) throw new Error('Native session start was abandoned');
    };
    const start = (async () => {
      let resume = options.resume;
      const generation = this.#generation;
      const instructions = await this.#instructions(options.conversationId);
      assertWanted();
      // 取指导的途中原生会话可能已经收起（进程退出），按那之后的情况走。
      const current = this.#live.get(options.conversationId);
      if (current && current.driverId === options.driverId) {
        // 指导的来源变了（§3.8 热更新）或换了可执行文件（§3.11）：指导算出来一样、可执行文件也没变就接着用；
        // 否则原生侧没有回合之外的活时带着恢复句柄重建，还有活时这一轮先用旧的，下一轮再看。
        const sameExecutable = current.executable === executable;
        if (sameExecutable && instructions === current.instructions) {
          current.generation = generation;
          return current.session;
        }
        const releasable = await this.canRelease(options.conversationId);
        assertWanted();
        if (!releasable) return current.session;
        resume = current.session.describePersistence() ?? resume;
        this.#log.info(sameExecutable ? 'Agent instructions changed; reopening native session' : 'Agent executable changed; reopening native session', {
          conversationId: options.conversationId,
        });
        await this.release(options.conversationId);
      } else if (current) {
        // 换了 Agent：旧的恢复句柄属于另一个 Agent，不能拿来续。
        resume = null;
        await this.release(options.conversationId);
      }
      assertWanted();
      if (resume && resume.driverId !== options.driverId) resume = null;
      const driver = this.#drivers.get(options.driverId);
      // 工具授权跟着原生会话走：会话关闭（空闲、进程退出）时收回。
      const grant = this.#tools?.grant(options.conversationId) ?? null;
      let session: AgentSession;
      try {
        session = await driver.createSession({
          cwd: options.cwd,
          ...options.settings,
          executable,
          resume,
          ...(instructions !== undefined ? { developerInstructions: instructions } : {}),
          ...(grant ? { mcpServers: grant.mcpServers } : {}),
          ...(grant?.disabledPlugins?.length ? { disabledPlugins: grant.disabledPlugins } : {}),
          ...(grant?.env ? { env: grant.env } : {}),
        });
      } catch (error) {
        grant?.revoke();
        throw error;
      }
      if (starting.abandoned) {
        grant?.revoke();
        await session.close().catch((error: unknown) => {
          this.#log.warn('Failed to close an abandoned native session', { conversationId: options.conversationId, error: String(error) });
        });
        assertWanted();
      }
      const unsubscribe = session.subscribe((event) => this.#onEvent(options.conversationId, session, event));
      this.#live.set(options.conversationId, { session, driverId: options.driverId, grant, unsubscribe, instructions, generation, executable });
      this.#log.info('Native session ready', { conversationId: options.conversationId, driverId: options.driverId });
      return session;
    })();
    starting.promise = start;
    this.#starting.set(options.conversationId, starting);
    try {
      return await start;
    } finally {
      if (this.#starting.get(options.conversationId) === starting) this.#starting.delete(options.conversationId);
    }
  }

  /**
   * 开发者指导的来源变了（自定义指导、skill 的开关与内容，§3.8）：在跑的原生会话在下一轮开始时（`ensure`）重算一遍指导，
   * 不一样就带着恢复句柄重建。正在建的会话按建好时的代数，同样在下一轮重算。
   */
  instructionsChanged(): void {
    this.#generation += 1;
  }

  /**
   * 交给原生会话的开发者指导：入口层的指导，后面附会话开始时的那一段（开着的 skill 的索引与用户的自定义指导，§3.8）；
   * 附加的那段取不到时不附，不拦住会话。没有工具通道时没有指导。
   */
  async #instructions(conversationId: Id): Promise<string | undefined> {
    if (!this.#tools) return undefined;
    const extra = this.#tools.sessionInstructions
      ? await this.#tools.sessionInstructions(conversationId).catch((error: unknown) => {
          this.#log.warn('Failed to read extra session instructions', { conversationId, error: String(error) });
          return '';
        })
      : '';
    return extra ? `${this.#tools.instructions}\n\n${extra}` : this.#tools.instructions;
  }

  /** 进程已经退出时只摘掉记录，不再调用 close。 */
  forget(conversationId: Id, session: AgentSession): void {
    const live = this.#live.get(conversationId);
    if (live?.session !== session) return;
    this.#drop(conversationId, live);
  }

  /**
   * 摘掉一个原生会话的记录：不再听它的事件，收回工具授权，告诉 Harness 它没了（`onClosed`：跑在里面的后台子智能体与后台命令随之结束）。
   * 关闭时先退订，Driver 之后报的收尾事件到不了 Harness，所以清理只靠这一处。
   */
  #drop(conversationId: Id, live: LiveSession): void {
    this.#live.delete(conversationId);
    live.unsubscribe();
    live.grant?.revoke();
    this.#onClosed(conversationId);
  }

  /** 空闲回收前问原生会话能不能放（`AgentSession.canRelease`）。没有原生会话、Driver 不实现或问出错时可以放。 */
  async canRelease(conversationId: Id): Promise<boolean> {
    const session = this.#live.get(conversationId)?.session;
    if (!session?.canRelease) return true;
    return session.canRelease().catch((error: unknown) => {
      this.#log.warn('Failed to ask whether the native session can be released', { conversationId, error: String(error) });
      return true;
    });
  }

  async release(conversationId: Id): Promise<void> {
    const live = this.#live.get(conversationId);
    if (!live) return;
    this.#drop(conversationId, live);
    await live.session.close().catch((error) => {
      this.#log.warn('Failed to close native session', { conversationId, error: String(error) });
    });
  }

  /**
   * 放掉这条会话的原生会话，正在建的也不等了：等它的 `ensure` 以失败结束，建成了就关掉、不登记，下一次 `ensure` 另建一个。
   * 停止超时用（建会话的请求可能永远没有应答）。
   */
  async discard(conversationId: Id): Promise<void> {
    const starting = this.#starting.get(conversationId);
    if (starting) {
      starting.abandoned = true;
      this.#starting.delete(conversationId);
    }
    await this.release(conversationId);
  }

  async releaseAll(): Promise<void> {
    await Promise.allSettled([...this.#starting.values()].map((starting) => starting.promise));
    await Promise.all([...this.#live.keys()].map((id) => this.release(id)));
  }
}
