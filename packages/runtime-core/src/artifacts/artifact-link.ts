import type { Harness as OaHarness } from '@openartifactsai/harness-kit';
import type { Id } from '@baocut/protocol';

/** 接到 daemon 上的会话。 */
export interface ArtifactCaller {
  session: string;
  workspace: string;
}

/**
 * 到一个 Open Artifacts daemon 的连接（docs/design/artifacts §2）：第一次用到时才连，连不上时下一次再试；记着哪些会话接上了。
 * `ArtifactsService` 有两条：BaoCut 自己的 home 一条，打开旧作品时才连的共用 home 一条。
 */
export class ArtifactLink {
  readonly #create: () => Promise<OaHarness>;
  readonly #failed: (error: unknown) => void;
  readonly #attached = new Map<Id, Promise<void>>();
  #oa: Promise<OaHarness> | null = null;

  constructor(options: { create: () => Promise<OaHarness>; failed: (error: unknown) => void }) {
    this.#create = options.create;
    this.#failed = options.failed;
  }

  ready(): Promise<OaHarness> {
    if (!this.#oa) {
      const connecting = this.#create().then(async (oa) => {
        // createHarness 第一次连失败时照样返回，在后台重连：这里要的是真连上。
        try {
          await oa.ready();
        } catch (error) {
          oa.close();
          throw error;
        }
        return oa;
      });
      this.#oa = connecting;
      connecting.catch((error: unknown) => {
        if (this.#oa === connecting) this.#oa = null;
        this.#failed(error);
      });
    }
    return this.#oa;
  }

  /** 已经连上（或正在连）的那条；没连过、连不上时 null，不去连。 */
  async current(): Promise<OaHarness | null> {
    return this.#oa ? this.#oa.catch(() => null) : null;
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
    oa?.close();
  }
}
