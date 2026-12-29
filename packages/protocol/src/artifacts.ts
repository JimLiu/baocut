import type { Id } from './domain.ts';

/**
 * Open Artifacts 作品（docs/design/artifacts）：幻灯片、设计稿、设计系统、文档、表格、白板、数据看板、网页。没有动画（`motion`）：
 * 视频与动画是 BaoCut 自己的功能。
 *
 * 作品本身由 Open Artifacts 的 daemon 管（BaoCut 自己的一个，`<home>/open-artifacts`），Runtime 是它的一个适配器（harness `baocut`）：
 * 给会话里的智能体 `Artifact`、`ArtifactData`、`ArtifactComments` 三个工具，把页面上发给智能体的评论与请求交给拥有作品的会话，
 * 把作品页面（Shell）的一次性地址交给界面。页面与宿主之间的消息（`shell_hello`、`goto`、`new_session`……）经 Runtime 转发：
 * 界面用 `artifacts.shellCommand` 发，Shell 说的经 `artifacts` 主题的 `artifacts.shell` 事件回来。
 */

/** 作品链接的写法：`open-artifacts://artifact/<id>`。旧写法 `open-artifact://`（Open Artifacts 0.23 改名前）指同一份作品，照样认。 */
export const ARTIFACT_URL_PATTERN = /^open-artifacts?:\/\/artifact\/([A-Za-z0-9_-]{1,128})$/;

/**
 * 作品链接里的 id；不是作品链接时原样返回。同一份作品的链接有新旧两种写法，按链接认作品（标签、回执、产物）时比这个，不比链接本身。
 */
export function artifactKey(url: string): string {
  return ARTIFACT_URL_PATTERN.exec(url)?.[1] ?? url;
}

export const ARTIFACT_LIMITS = {
  url: 200,
  view: 200,
  /** 评论原文放进会话条目的上限（字符）：完整的请求在交给智能体的文字里。 */
  relayText: 2000,
  /** 一条 Shell 命令序列化后的上限（字节）：`host_hello`、`goto` 都很小。 */
  commandBytes: 16 * 1024,
} as const;

/** 打开一份作品的结果：界面在作品标签里用 iframe 载入 `embedUrl`，之后与 Shell 的消息都按 `view` 转发。 */
export interface ArtifactOpenResult {
  url: string;
  title: string;
  /** 作品类型（`slides`、`docs`……）；daemon 没说时为空串。 */
  type: string;
  /** Shell 页面的地址（`http://127.0.0.1:<port>/a/<id>`），给「在浏览器打开」用。 */
  viewUrl: string;
  /** iframe 载入的地址：`viewUrl` 带一次性的视图票据。 */
  embedUrl: string;
  /** 视图票据：`artifacts.shellCommand` 与 `artifacts.shell` 事件按它对应到这一个视图。 */
  view: string;
  /**
   * 视图所在的那条连接（`ArtifactsSnapshot.connections` 里一条的 `id`）。连接断了又连上时视图多半由 harness-kit 接回来，接不回来的
   * 它发一条 `view_ended`（`artifacts.shell`）；那条连接整个不在了（Runtime 重启过）时没有谁来说。这两种都要再开一个。
   */
  connection: string;
  /** 页面上发给智能体的评论回到哪条会话（做它的那条）；没有会话认领它、那条会话已经删了时为 null。 */
  owner: Id | null;
}

/** Runtime 到一个 Open Artifacts daemon 的连接。 */
export interface ArtifactConnection {
  /** 断开又连上时不变；Runtime 重启后是新的，不会和以前的重复。 */
  id: string;
  /** 此刻连着没有。没连着时 Runtime 自己在重连。 */
  connected: boolean;
}

/** `artifacts` 主题的快照：daemon 连上没有，没连上时为什么。 */
export interface ArtifactsSnapshot {
  /** BaoCut 自己的 daemon 连上没有（共用 home 的那条不算）。 */
  available: boolean;
  /** 连不上的原因（给人看的英文短句，来自 Open Artifacts）；连上了或还在连时为 null。 */
  error: string | null;
  /** 连上过的连接，自己的 home 与共用 home 各至多一条。开着的视图的 `connection` 不在里面，就是 Runtime 重启过：界面据此重新打开。 */
  connections: ArtifactConnection[];
}

/** 作品页面为什么把一件事交给会话：有人评论、有人按了页面上的请求、后台动作（导出、生成……）结束了。 */
export type ArtifactWakeReason = 'comment' | 'request' | 'task';

/** 一条 `relay` 是哪份作品的页面交来的（docs/design/artifacts §4）。界面按 `reason` 写「评论了…」这一行，点开作品。 */
export interface ArtifactRelaySource {
  url: string;
  /** 交来那一刻的标题（可能为空）。 */
  title: string;
  reason: ArtifactWakeReason;
}

export type ArtifactsEvent =
  | ({ type: 'artifacts.state' } & ArtifactsSnapshot)
  /**
   * 智能体要给用户看一份作品（`Artifact` 的 `open`，或新建后 daemon 要打开它）：界面在作品标签里打开。只有一个界面在看时 `open` 带着
   * 已经开好的视图；有几个时是 null（视图票据只认一次），各自用 `artifacts.open` 要。
   */
  | { type: 'artifacts.show'; conversationId: Id | null; url: string; title: string; artifactType: string; open: ArtifactOpenResult | null }
  /** Shell 发给宿主的一条消息（`shell_ready`、`new_session`、`open_session`、`place`、`close`……），原样转来。 */
  | { type: 'artifacts.shell'; view: string; message: unknown };
