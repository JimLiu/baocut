import type { EmbedSavedState, EmbedViewEnded } from '@openartifactsai/harness-kit/embed';
import type { ArtifactOpenResult, ArtifactsSnapshot } from '@baocut/protocol';

/**
 * 作品标签怎么跟着 daemon 的连接走（docs/design/artifacts §5）。daemon 重启后，harness-kit 多半能把开着的视图接回来，页面不用动；接不回来，
 * 或者 Runtime 重启过，页面照样能看，但和 BaoCut 之间的消息断了，要换一份新的。换页面会丢掉没保存的东西，只有看得出没有东西可丢时才自己换。
 */

/**
 * 开这份页面的那条连接：`live` 通着；`down` 断着，Runtime 在重连，连上后多半接得回来；`gone` 已经不在了（Runtime 重启过），接不回来。
 * 没有视图的页面（普通地址）由它自己连，一直算 `live`。连着但没接回来的由 `view_ended` 说，不在这里。
 */
export type ViewLink = 'live' | 'down' | 'gone';

export function viewLink(open: Pick<ArtifactOpenResult, 'view' | 'connection'>, artifacts: Pick<ArtifactsSnapshot, 'connections'> & { known: boolean }): ViewLink {
  if (!artifacts.known || open.view === '' || open.connection === '') return 'live';
  const link = artifacts.connections.find(({ id }) => id === open.connection);
  return !link ? 'gone' : link.connected ? 'live' : 'down';
}

/** 此刻连着的那几条连接；又连上一条时会变。 */
export function connectedKey(connections: ArtifactsSnapshot['connections']): string {
  return connections
    .filter(({ connected }) => connected)
    .map(({ id }) => id)
    .join();
}

/**
 * 断了的页面能不能不问就换。断开之后用户碰过它就不换：那之后写的东西页面报不过来。
 *
 * - daemon 重启过，视图没接回来（`ended`，kit 说的）：没有没存的就换，那时页面自己也会重新载入。
 * - Runtime 重启过（没有 `ended`）：页面还连着 daemon，只有说过都存好了的才换；没报过保存状态的（自由网页）里可能有填了一半的东西。
 */
export function canSwap(saved: EmbedSavedState | null, touched: boolean, ended: EmbedViewEnded | null): boolean {
  if (touched) return false;
  if (ended) return !ended.unsaved;
  return saved !== null && !saved.leaveLosesWork && (saved.state === 'saved' || saved.state === 'readonly');
}

/** 两个页面地址是不是同一个来源：页面存在浏览器里的草稿跟着来源走，端口变了就找不回来。 */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/**
 * 换过来的新页面回到原来的位置（`place`，没有就什么也不做）。`onReady` 只说明外壳好了，里面的编辑器多半还在加载；Open Artifacts 0.40.4 起
 * 这时发的 `goto` 会留到编辑器好了再用，更早的会丢，而共用作品库的 daemon 是什么版本由用户装的那份决定。所以等页面自己第一次说话——报了位置，
 * 或报了保存状态——再发一次，之后不再管，用户翻到别处不会被拉回来。
 */
export function placeResumer(place: string, goto: (place: string) => void): { onReady(): void; onPlace(now: string): void; onSaved(state: EmbedSavedState['state']): void } {
  let pending = place;
  const spoke = (now: string | null) => {
    const to = pending;
    pending = '';
    if (to && now !== to) goto(to);
  };
  return {
    onReady: () => void (pending && goto(pending)),
    onPlace: (now) => spoke(now),
    // `null`：页面还没报过，或正在加载。
    onSaved: (state) => void (state !== null && spoke(null)),
  };
}
