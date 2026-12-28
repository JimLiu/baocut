import { randomUUID } from 'node:crypto';
import type { Harness as OaHarness } from '@openartifactsai/harness-kit';
import type { Id } from '@baocut/protocol';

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
  /** 连上、断开或换了一次连接（`connection` 变了）。 */
  changed?: (oa: OaHarness, connected: boolean) => void;
}

/**
 * 到一个 Open Artifacts daemon 的连接（docs/design/artifacts §2）：第一次用到时才连，连不上时下一次再试；记着哪些会话接上了。
 * `ArtifactsService` 有两条：BaoCut 自己的 home 一条，打开旧作品时才连的共用 home 一条。
 *
 * 断了之后由 kit 自己重连，但 daemon 那边的视图跟着旧连接没了：每连上一次换一个 `connection`，界面按它认出断了的视图。
 */
export class ArtifactLink {
  readonly #options: ArtifactLinkOptions;
  readonly #attached = new Map<Id, Promise<void>>();
  /** 这次连接里开的视图；断开就清空。 */
  readonly #views = new Set<string>();
  #oa: Promise<OaHarness> | null = null;
  #connection: string | null = null;
  #stops: (() => void)[] = [];

  constructor(options: ArtifactLinkOptions) {
    this.#options = options;
  }

  /** 此刻这次连接的 id；没连着时 null。随机生成，Runtime 重启后也不会和以前的重复。 */
  get connection(): string | null {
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
    const stops = [oa.on('state', (state) => this.#state(oa, state === 'connected')), ...(this.#options.listen?.(oa) ?? [])];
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
    this.#connection = connected ? randomUUID() : null;
    this.#views.clear();
    // kit 接着在同一拍里说哪些视图断了（`view_ended`）：让它先到，界面换页面时已经知道页面上有没有没存的。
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

  /** 记下在这次连接里开的视图：发给它的消息要走这条。 */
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
