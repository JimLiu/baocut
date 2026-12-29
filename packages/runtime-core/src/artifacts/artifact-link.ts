import { randomUUID } from 'node:crypto';
import type { Harness as OaHarness } from '@openartifactsai/harness-kit';
import type { ArtifactConnection, Id } from '@baocut/protocol';

/** 接到 daemon 上的会话。 */
export interface ArtifactCaller {
  session: string;
  workspace: string;
}

export interface ArtifactLinkOptions {
  /** 那个 daemon 的 home。 */
  home: string;
  create: () => Promise<OaHarness>;
  failed: (error: unknown) => void;
  /** 建好之后要听的事件，返回各自的取消；这条连接关掉或没连上时由它取消。 */
  listen?: (oa: OaHarness) => (() => void)[];
  /** 连上或断开了（`connection` 变了）。 */
  changed?: (oa: OaHarness, connected: boolean) => void;
}

/**
 * 到一个 Open Artifacts daemon 的连接（docs/design/artifacts §2）：第一次用到时才连，连不上时下一次再试；记着哪些会话接上了。
 * `ArtifactsService` 有两条：BaoCut 自己的 home 一条，打开旧作品时才连的共用 home 一条。
 *
 * 断了之后由 kit 自己重连，并把开着的视图接回来；接不回来的它说一声 `view_ended`。所以重连不换 `connection` 的 id，也不忘掉视图。
 */
export class ArtifactLink {
  readonly #options: ArtifactLinkOptions;
  readonly #attached = new Map<Id, Promise<void>>();
  /** 从这条连接开的、还没断的视图。 */
  readonly #views = new Set<string>();
  #oa: Promise<OaHarness> | null = null;
  #connection: ArtifactConnection | null = null;
  #stops: (() => void)[] = [];

  constructor(options: ArtifactLinkOptions) {
    this.#options = options;
  }

  /** 这条连接；还没连上过时 null。 */
  get connection(): ArtifactConnection | null {
    return this.#connection;
  }

  get home(): string {
    return this.#options.home;
  }

  ready(): Promise<OaHarness> {
    if (!this.#oa) {
      const connecting = this.#connect();
      this.#oa = connecting;
      connecting.catch((error: unknown) => {
        if (this.#oa === connecting) this.#oa = null;
        this.#options.failed(error);
      });
    }
    return this.#oa;
  }

  async #connect(): Promise<OaHarness> {
    const oa = await this.#options.create();
    const stops = [
      oa.on('state', (state) => this.#state(oa, state === 'connected')),
      oa.on('shell', ({ view, event }) => void (event.openArtifacts === 'view_ended' && this.#views.delete(view))),
      ...(this.#options.listen?.(oa) ?? []),
    ];
    this.#stops = stops;
    if (oa.connected && !this.#connection) this.#state(oa, true);
    // createHarness 第一次连失败时照样返回，在后台重连：这里要的是真连上。
    try {
      await oa.ready();
    } catch (error) {
      this.#end(stops);
      oa.close();
      throw error;
    }
    return oa;
  }

  #state(oa: OaHarness, connected: boolean): void {
    if (connected) this.#connection = { id: this.#connection?.id ?? randomUUID(), connected };
    else if (this.#connection) this.#connection = { ...this.#connection, connected };
    // 连上时 kit 当场说出不能接的视图（`view_ended`），排在这次变化前面；去接了没接成的要等 daemon 答复，在后面到。
    queueMicrotask(() => this.#options.changed?.(oa, connected));
  }

  #end(stops: (() => void)[]): void {
    for (const stop of stops.splice(0)) stop();
    this.#connection = null;
    this.#views.clear();
  }

  /** 已经连上（或正在连）的那条；没连过、连不上时 null，不去连。 */
  async current(): Promise<OaHarness | null> {
    return this.#oa ? this.#oa.catch(() => null) : null;
  }

  /** 记下从这条连接开的视图：发给它的消息要走这条。 */
  opened(view: string): void {
    this.#views.add(view);
  }

  holds(view: string): boolean {
    return this.#views.has(view);
  }

  /** 第一次以某个会话调用时 attach；失败时下一次再试。 */
  attach(oa: OaHarness, caller: ArtifactCaller, details: { title: string; status: 'running' | 'idle' }): Promise<void> {
    let attached = this.#attached.get(caller.session);
    if (!attached) {
      attached = oa.attach({ ...caller, ...details }).then(
        () => undefined,
        (error: unknown) => {
          this.#attached.delete(caller.session);
          throw error;
        },
      );
      this.#attached.set(caller.session, attached);
    }
    return attached;
  }

  /** 回合起止：只给已经接上的会话报，没连的不去连。 */
  async report(conversationId: Id, status: 'running' | 'idle'): Promise<void> {
    if (!this.#attached.has(conversationId)) return;
    await (await this.current())?.status({ session: conversationId }, status);
  }

  async close(): Promise<void> {
    const oa = await this.current();
    this.#oa = null;
    this.#end(this.#stops);
    oa?.close();
  }
}
