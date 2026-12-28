import type { ArtifactOpenResult, ArtifactsSnapshot } from '@baocut/protocol';

/**
 * 作品标签怎么跟着 daemon 的连接走（docs/design/artifacts §5）。页面自己不会接回来：daemon 或 Runtime 重启后，开着的页面照样能看，
 * 但评论、保存都到不了，所以界面要换一份新的页面。换页面会丢掉没保存的东西，只有看得出没有东西可丢时才自己换。
 */

/** 页面上一次报来的保存状态（harness-kit 的 `EmbedSavedState`）；还没报过时 null。 */
export interface PageSaved {
  state: string | null;
  leaveLosesWork: boolean;
}

/** 这份页面还连着没有：开它的那次连接已经不在了就是断了。没有视图的页面（普通地址）由它自己连，不管。 */
export function isStale(open: Pick<ArtifactOpenResult, 'view' | 'connection'>, artifacts: Pick<ArtifactsSnapshot, 'connections'> & { known: boolean }): boolean {
  return artifacts.known && open.view !== '' && open.connection !== '' && !artifacts.connections.includes(open.connection);
}

/** 断了的页面能不能不问就换：页面说过都存好了，断开之后用户也没有碰过它。没报过保存状态的（自由网页）里可能有填了一半的东西，不替用户换。 */
export function canSwap(saved: PageSaved | null, touched: boolean): boolean {
  return !touched && saved !== null && !saved.leaveLosesWork && (saved.state === 'saved' || saved.state === 'readonly');
}

/** 两个页面地址是不是同一个来源：页面存在浏览器里的草稿跟着来源走，端口变了就找不回来。 */
export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}
