import type { BrowserTabView, BrowserToolCallInfo, Id, TimelineItem, ToolCallStatus } from '@baocut/protocol';
import { M } from './browser-copy.ts';

/**
 * 智能体用内置浏览器在界面上的样子（docs/design/browser/browser-design.md §5、§9；原型 model-agent-tools.js、model-home-browser.js）：
 * 步骤行念什么、「查看」去哪、要用户来的提示、标签条上的标记、网页标签菜单里的「交给智能体」。都是纯函数，视图与测试共用。
 */

type ToolCall = Extract<TimelineItem, { kind: 'tool-call' }>;

/** 步骤行里的网址：主机名加路径，根路径不写（`guide.example/video`）；不是网址时原样返回。 */
export function browserSite(url: string | undefined): string {
  if (!url) return '';
  try {
    const u = new URL(url);
    if (!u.host) return url;
    return u.host + (u.pathname === '/' ? '' : u.pathname);
  } catch {
    return url;
  }
}

const OPS = ['read', 'open', 'screenshot', 'snapshot', 'tabs', 'close'] as const;
type KnownOp = (typeof OPS)[number];
const known = (op: string): op is KnownOp => (OPS as readonly string[]).includes(op);

/**
 * 一步的念法：动作（还在跑念「正在…」）与网址。只带标签的那几步（`snapshot`、`screenshot`、`close`）没有网址时，
 * 视图可以传进标签此刻的网址（`tabUrl`）。`tabs` 不写网址。
 */
export function browserStep(
  info: BrowserToolCallInfo,
  status: ToolCallStatus,
  tabUrl?: string,
): { label: string; summary: string } {
  const op = known(info.op) ? info.op : 'act';
  const words = op === 'act' ? actWords(info.kind) : M.op[op];
  const label = status === 'running' ? words.run : words.done;
  if (op === 'act' && info.target) return { label, summary: M.quote(info.target) };
  const summary = op === 'tabs' ? '' : browserSite(info.url ?? tabUrl);
  return { label, summary };
}

/** `browser_act` 的念法（原型 model-agent-tools.js 的 `ACTS`）：点、输入（`type` 与 `fill`）、滚动、选、上传各有一句，`navigate` 念「打开了」，别的念「操作了页面」。 */
function actWords(kind: BrowserToolCallInfo['kind']): { done: string; run: string } {
  if (kind === 'navigate') return M.op.open;
  if (kind === 'fill') return M.act.type;
  if (kind === 'click' || kind === 'type' || kind === 'scroll' || kind === 'select' || kind === 'upload') return M.act[kind];
  return M.op.act;
}

/**
 * 步骤行行尾说一句这一步卡在哪（§7 的 `blocked`、`crashed`、`user-control`）：被拦下的（地址被规则拒绝、页面要选文件或下载）、
 * 页面崩了，以及用户接管着这个标签（按「停止」时还没做完的那一步，和接管期间回来的步骤：行首照常写「点了」，不标出来就像点成了）。
 * 这几种只告诉用户发生了什么，模型自己换办法、重新加载或等交还，所以不放提示、不带按钮；`login`、`human-verification` 有提示（`browserNotice`）。
 */
export function browserBarrierMeta(info: BrowserToolCallInfo): string | null {
  const { barrier } = info;
  return barrier === 'blocked' || barrier === 'crashed' || barrier === 'user-control' ? M.barrier[barrier] : null;
}

/** 步骤行行尾的标签：卡住的原因（`browserBarrierMeta`）优先；没卡住时，这一步顺带存下了文件就写「下载了 N 个文件」。 */
export function browserStepMeta(info: BrowserToolCallInfo): string | null {
  return browserBarrierMeta(info) ?? (info.downloads ? M.downloads(info.downloads) : null);
}

/** 「查看」要显示的东西：一个标签（宿主 ID）或一个网址。`tabs` 那一步没有。`browser_open` 的标签由驱动从结果里补上（`info.tab`）。 */
export function browserStepTarget(item: ToolCall): { tab?: string; url?: string } | null {
  const info = item.info;
  if (info?.type !== 'browser' || info.op === 'tabs') return null;
  const { tab, url } = info;
  if (!tab && !url) return null;
  return { ...(tab ? { tab } : {}), ...(url ? { url } : {}) };
}

/**
 * 「查看」按下去做什么。
 * - `agent`：智能体开的标签还在、这里显示得了（`agentTab`，state/browser-store.ts 的 `agentTabViewer`）：在标签条上选中它。
 * - `select`：用户的标签就在这个窗口的功能区里（`views`：功能区条目 id → 宿主 ID），切过去。
 * - `open`：只有网址，或标签已经没了、显示不了：在功能区开一个新的网页标签。
 * - `unavailable`：做不了，按钮灰掉，`note` 说为什么（Web 没有内嵌网页）。
 */
export type StepViewAction =
  | { kind: 'agent'; tab: string }
  | { kind: 'select'; itemId: string }
  | { kind: 'open'; url: string }
  | { kind: 'unavailable'; note: string };

export function resolveStepView(
  target: { tab?: string; url?: string } | null,
  ctx: {
    embedded: boolean;
    views: Readonly<Record<string, string>>;
    tabs: readonly BrowserTabView[];
    agentTab: (tab: string) => { available: boolean };
  },
): StepViewAction | null {
  if (!target) return null;
  if (!ctx.embedded) return { kind: 'unavailable', note: M.viewDesktopOnly };
  if (target.tab) {
    const view = ctx.tabs.find((t) => t.tab === target.tab);
    if (view && view.owner !== 'user') {
      if (ctx.agentTab(target.tab).available) return { kind: 'agent', tab: target.tab };
    } else {
      const itemId = Object.keys(ctx.views).find((id) => ctx.views[id] === target.tab);
      if (itemId) return { kind: 'select', itemId };
    }
  }
  if (target.url) return { kind: 'open', url: target.url };
  return null;
}

/**
 * 要用户来的提示（§7）：这一组里最后一步浏览器调用回了 `login` 或 `human-verification` 才有（驱动从完整的结果补上的
 * `info.barrier`）。标签还在、此刻已经不挡了（用户登好了），就不再提示。
 */
export type BrowserNoticeKind = 'login' | 'human-verification';

export function browserNotice(
  items: readonly TimelineItem[],
  tabs: readonly BrowserTabView[] = [],
): { barrier: BrowserNoticeKind; title: string; body: string; site: string; tab?: string; url?: string } | null {
  let last: ToolCall | undefined;
  for (const item of items) if (item.kind === 'tool-call' && item.info?.type === 'browser') last = item;
  if (!last || last.info?.type !== 'browser' || last.status === 'running') return null;
  const { barrier, tab } = last.info;
  if (barrier !== 'login' && barrier !== 'human-verification') return null;
  const live = tab ? tabs.find((t) => t.tab === tab) : undefined;
  if (live && live.barrier !== barrier) return null;
  const url = live?.url ?? last.info.url;
  const copy = M.notice[barrier];
  return { barrier, title: copy.title, body: copy.body, site: browserSite(url), ...(tab ? { tab } : {}), ...(url ? { url } : {}) };
}

/** 智能体够得着的标签：智能体开的，或交给了会话的。 */
const forAgent = (view: BrowserTabView) => view.owner !== 'user' || view.sharedWith.length > 0;

/** 标签条上的智能体标记（§9）：交给了智能体的用户标签，或智能体开的标签。智能体在上面干活时转动，用户接管了就不转。 */
export function browserMark(view: BrowserTabView | undefined): { label: string; spinning: boolean } | null {
  if (!view) return null;
  if (!forAgent(view)) return null;
  const agent = view.owner !== 'user';
  return { label: agent ? M.mark.opened : M.mark.shared, spinning: view.busy && view.control !== 'user' };
}

/**
 * 网页标签地址栏下面的提示条（§9「提示条与接管」）：智能体够得着的标签上一直有，免得网页视图随智能体一停一动上下跳。三种样子：
 * - `stop`：智能体管着（`control` 没有或是 `agent`）、正在操作（`busy`）：「智能体正在操作这个页面」带「停止」。
 * - `takeover`：智能体管着、此刻没在操作：「智能体可以操作这个页面」带「我来操作」。与「停止」是同一个请求（`browser.takeover`）。
 * - `resume`：用户接管了（`user`）：「你在操作」带「交还给智能体」（`browser.handback`）。
 * 浏览器那边不知道这个标签（`available` 为假）时没有：按了也到不了。
 */
export function browserStrip(
  view: BrowserTabView | undefined,
): { action: 'stop' | 'takeover' | 'resume'; text: string; label: string } | null {
  if (!view || !view.available || !forAgent(view)) return null;
  if (view.control === 'user') return { action: 'resume', text: M.strip.user, label: M.strip.resume };
  if (view.busy) return { action: 'stop', text: M.strip.agent, label: M.strip.stop };
  return { action: 'takeover', text: M.strip.idle, label: M.strip.takeover };
}

/**
 * 网页标签「···」菜单里的那一项：没有会话、没有网址、或是智能体开的标签时不出现（null）。
 * 浏览器那边不知道这个标签（宿主没连上、还没报上去、宿主离线）时灰掉，说明一句；
 * 已经交给这条会话的念「收回」。
 */
export function shareMenuItem(input: {
  view: BrowserTabView | undefined;
  url: string | undefined;
  conversationId: Id | null | undefined;
  /** 标签在本机网页上（允许过本机来源，#146）：只供用户使用，不给「交给智能体」；已经交出去的仍可收回。 */
  local?: boolean;
}): { key: 'share' | 'revoke'; label: string; disabled: boolean; note?: string } | null {
  const { view, url, conversationId } = input;
  if (!conversationId || !url || url === 'about:blank') return null;
  if (view && view.owner !== 'user') return null;
  if (view?.available && view.sharedWith.includes(conversationId)) return { key: 'revoke', label: M.revoke, disabled: false };
  if (input.local) return null;
  if (!view || !view.available) return { key: 'share', label: M.share, disabled: true, note: M.shareUnavailable };
  return { key: 'share', label: M.share, disabled: false };
}
