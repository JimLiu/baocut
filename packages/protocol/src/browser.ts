import type { Id } from './domain.ts';
import type { WebBlockReason } from './web-url.ts';

/**
 * 内置浏览器（docs/design/browser/browser-design.md）：浏览器宿主通道、标签的归属与状态、`barrier`、错误码与步骤行的事实。
 *
 * 宿主通道（§3）不加新的帧种类，用现成的请求与订阅：
 * - 桌面主进程以 `desktop` 连接调 `browserHost.attach { capabilities, tabs }` 登记自己能托管网页，再订阅 `browser-host` 主题。
 *   这个主题按连接各给一份：只送给这条已登记的连接，不广播。快照是还没回答的请求，事件是新请求（`request`）与 Runtime 不再等的
 *   请求（`cancel`，超时或调用方走了）。
 * - 宿主做完一条请求调 `browserHost.respond { id, result | error }`；标签变了（开、关、导航、标题、用户碰过或显示过）调
 *   `browserHost.report { events }`。
 * - 连接断了，没回答的请求以 `BROWSER_NO_HOST`（可重试）失败，这个宿主的标签记为不可用；重连后宿主在 `attach` 里重新报告现存的
 *   标签，没报告的就没了。每种请求的时限在 Runtime（`BROWSER_OP_TIMEOUT_MS`）。
 *
 * 界面经 `browser` 主题看标签的归属与状态，用 `browser.share` / `browser.revoke` 把用户开的标签交给一条会话、收回。
 * 只在本机：Web 服务不开放 `browser.*`、`browserHost.*` 与这两个主题。
 */

/** 标签归谁（§4）：用户开的，或某条会话的智能体开的。归属在开的那一刻定下，不看界面焦点。 */
export type BrowserTabOwner = 'user' | { agent: Id };

/**
 * 页面挡住智能体的原因（§7、§9）：要登录、要人机验证、用户接管了、页面要做智能体不能做的事（选文件、下载）、页面进程崩了。
 * 它不是错误：结果照常回，带着 `barrier`，智能体据此停下、请用户处理。
 */
export type BrowserBarrier = 'login' | 'human-verification' | 'user-control' | 'blocked' | 'crashed';

export const BROWSER_BARRIERS: readonly BrowserBarrier[] = ['login', 'human-verification', 'user-control', 'blocked', 'crashed'];

/** 宿主报告的一个标签。`tab` 是宿主给的 ID（`web_…`）。 */
export interface BrowserTabState {
  tab: string;
  url: string;
  title: string;
  owner: BrowserTabOwner;
  loading: boolean;
  /** 显示过（在功能区里被看见过）：智能体开的标签显示过就不自动关（§10）。 */
  shown: boolean;
  /** 用户在里面操作过：同上。 */
  touched: boolean;
  barrier?: BrowserBarrier;
  /** 临时标签（`open` 带 `ephemeral` 开的）：不进标签条，宿主报告它时也要带上，Runtime 不把它当成智能体的标签。 */
  ephemeral?: boolean;
}

/** 界面看到的一个标签：宿主报告的状态，加上 Runtime 记的交给了哪些会话、此刻能不能用、有没有智能体的调用在进行。 */
export interface BrowserTabView extends BrowserTabState {
  /** 用户交给了哪些会话（只对用户开的标签）。 */
  sharedWith: Id[];
  /** 托管它的宿主在线。 */
  available: boolean;
  /** 有智能体的调用正在这个标签上进行（标签条上的标记转动，§9）。 */
  busy: boolean;
  /**
   * 谁在操作（§9「提示条与接管」）：`user` 是用户按了「停止」接管了这个标签，智能体对它的调用都不问宿主、带着
   * `barrier: 'user-control'` 回去，直到用户交还（`browser.handback`）。只对智能体够得着的标签有意义，不写就是 `agent`。
   */
  control?: 'agent' | 'user';
}

/** `browser` 主题的快照：在线的宿主数与界面能看到的标签（临时标签不进标签条，也不在这里）。 */
export interface BrowserSnapshot {
  hosts: number;
  tabs: BrowserTabView[];
}

export type BrowserEvent =
  | { type: 'hosts'; hosts: number }
  | { type: 'tab'; tab: BrowserTabView }
  | { type: 'tab.removed'; tab: string };

// ---- 宿主通道 ----

/** 宿主做的事（§3「宿主只做机械的事」）。`facts` 与 `act` 是阶段二（操作页面，§7、§8）。 */
export type BrowserHostOp = 'open' | 'read' | 'snapshot' | 'screenshot' | 'close' | 'facts' | 'act';

export const BROWSER_HOST_OPS: readonly BrowserHostOp[] = ['open', 'read', 'snapshot', 'screenshot', 'close', 'facts', 'act'];

/**
 * 在页面上做的一个动作（`browser_act` 的 `kind`，§7）。带 `ref` 的动作，宿主动手前先核对编号（§6）并等元素可用（看得见、可用、
 * 要输入的可编辑、滚进视口、位置稳定、中心的命中测试落在它身上；最多 5 秒，等不到回 `BROWSER_NOT_ACTIONABLE`）。
 * - `type`：先点进输入框再输入文字；`submit` 为真时末尾按回车。`fill`：整体设值（原生的值设置器加 `input` / `change`）。
 *   两者做完都回读输入框的值，对不上就失败。
 * - `press`：一个按键或组合键（`Enter`、`Escape`、`Tab`、`ArrowDown`、`Control+A` 这种写法）；给 `ref` 时先让那个元素得到焦点。
 * - `scroll`：滚动页面，给 `ref` 时滚那个元素；`dy`、`dx` 是 CSS 像素，正数向下、向右。
 * - `navigate`：在这个标签里打开另一个地址（Runtime 已经用 `checkWebUrl` 查过），等到 §6 的内容条件再回答。
 * - `wait`：等一段文字出现（`text`）或消失（`gone`）、等地址里出现一段字符（`url`），或只等一段时间（`ms`）；最多 30 秒。
 *   到点还没等到，回 `BROWSER_TIMEOUT`。
 * - `upload`：把文件设进一个文件输入框（`DOM.setFileInputFiles`，不弹选文件窗口）。`paths` 是绝对路径，Runtime 已经核对过
 *   在会话工作目录里、是普通文件、不超过 `BROWSER_LIMITS.uploadFiles` 与 `uploadBytes`。
 */
export type BrowserAction =
  | { kind: 'click'; ref: string; double?: boolean }
  | { kind: 'type'; ref: string; text: string; submit?: boolean }
  | { kind: 'fill'; ref: string; value: string }
  | { kind: 'select'; ref: string; values: string[] }
  | { kind: 'press'; key: string; ref?: string }
  | { kind: 'hover'; ref: string }
  | { kind: 'scroll'; ref?: string; dx?: number; dy: number }
  | { kind: 'navigate'; url: string }
  | { kind: 'back' }
  | { kind: 'forward' }
  | { kind: 'reload' }
  | { kind: 'wait'; text?: string; gone?: string; url?: string; ms?: number }
  | { kind: 'upload'; ref: string; paths: string[] };

export type BrowserActionKind = BrowserAction['kind'];

export const BROWSER_ACTION_KINDS: readonly BrowserActionKind[] = [
  'click',
  'type',
  'fill',
  'select',
  'press',
  'hover',
  'scroll',
  'navigate',
  'back',
  'forward',
  'reload',
  'wait',
  'upload',
];

/**
 * 一个元素的事实（§8「怎么认提交类」）：宿主从 DOM 与无障碍信息里取，Runtime 只凭这些给动作定风险、写审批摘要，
 * 不看页面里对智能体说的话。宿主只报事实，不判风险。
 * - `sensitive`：密码框、`autocomplete` 是 `one-time-code` / `current-password` / `new-password` / `cc-*` 的输入框。
 *   往这种输入框里输入一律不做（`BROWSER_SENSITIVE_FIELD`），Runtime 查一遍，宿主动手前自己再查一遍。
 * - `submits`：按下它会提交所在的表单（`button` 的 `type` 是 `submit` 或没写而它在 `form` 里，`input` 的 `type` 是
 *   `submit` / `image`）。
 * - `form`：所在表单里已经填了的字段（给审批摘要「要交出去的内容」）。敏感字段只报名字，`value` 为空串、`sensitive` 为真；
 *   最多 20 个，每个值最多 200 字符。隐藏字段（`type="hidden"`）不算。
 * - `search`：这是一个搜索框：`input` 的 `type` 是 `search`，或角色是 `searchbox`，或它在 `role="search"` 的表单或地标里
 *   （`<search>` 元素也算）。在搜索框里按回车是普通操作（表单里除它以外没有别的已填字段时），不算提交类。
 * - `expandable`：按下它只是展开或收起别的东西：带 `aria-expanded` 或 `aria-haspopup` 的控件、`details` 的 `summary`。
 */
export interface BrowserElementFacts {
  /** 无障碍角色（`button`、`link`、`textbox`、`checkbox`、`combobox`……）。 */
  role: string;
  /** 无障碍名字（按钮上的字、链接文字、输入框的标签），最多 200 字符。 */
  name: string;
  /** 小写的标签名（`button`、`a`、`input`……）。 */
  tag: string;
  /** `input` / `button` 的 `type`。 */
  type?: string;
  /** 链接的目标（绝对地址）。 */
  href?: string;
  inForm: boolean;
  submits: boolean;
  /** 能往里输入文字（`input` 的文字类、`textarea`、`contenteditable`）。 */
  editable: boolean;
  sensitive: boolean;
  disabled: boolean;
  /** 搜索框（见上）。没有就是不是。 */
  search?: boolean;
  /** 可展开的控件（见上）。没有就是不是。 */
  expandable?: boolean;
  form?: { name: string; value: string; sensitive: boolean }[];
}

/** 页面弹过的一个对话框与宿主怎么处理的（§7「页面对话框不阻塞」）。`message` 最多 500 字符。 */
export interface BrowserDialogRecord {
  type: 'alert' | 'confirm' | 'prompt' | 'beforeunload';
  message: string;
  handled: 'accepted' | 'dismissed';
}

/**
 * 动作引出的一次下载（§7、§8「上传与下载」）。宿主把文件存进自己的临时目录，存好了给 `path`（绝对路径），Runtime 挪进会话
 * 工作目录；没存成给 `error`：超过 `BROWSER_LIMITS.downloadBytes`、动作的时限内没下完、失败或被取消。`filename` 是站点给的
 * 文件名（最多 255 字符，不带目录）。
 */
export interface BrowserDownloadRecord {
  filename: string;
  url: string;
  bytes?: number;
  path?: string;
  error?: 'too-large' | 'timeout' | 'failed';
}

/**
 * 每种请求的参数与结果。地址已经过 `checkWebUrl`（去掉了账号密码）；字符上限、分页、来源标注与截图落盘在 Runtime，宿主只交原始材料。
 * - `open`：开一个标签并打开地址。`ephemeral` 是 `browser_read` 给地址时用的临时标签（不进标签条，读完就关）；`show` 请界面显示
 *   （界面自己判断该不该，§9「不抢界面」）。等到主框架 `dom-ready` 就回答。`anonymous`（只和 `ephemeral` 一起）：这个标签用
 *   自己的、只在内存里的分区，没有用户的登录状态，关掉时清空；给 CLI 与 MCP 服务的 `browser_read` 用（§5）。
 * - `read`：等内容稳定（§6，最多 15 秒，超时取当时有的并标 `partial`）后的正文、标题与最终地址。`format` 是 `markdown` 时
 *   `text` 是正文提取后转成的 Markdown（标题层级、链接的绝对地址、列表、代码、表格）；没有 `format` 是纯文本。
 * - `snapshot`：元素快照的缩进文本（每行 `- 角色 "名字" [ref=eN]`），宿主按 §6 的深度与个数上限取；`truncated` 是宿主那边截过。
 * - `screenshot`：视口或一个元素（`ref`）的 JPEG，宽不超过 1280 px，base64；等不到非空画面时回错误 `BROWSER_SCREENSHOT_NO_FRAME`。
 * - `close`：关掉标签。
 * - `facts`：一个元素的事实（`ref`，核对编号同 §6）；不给 `ref` 时是页面里此刻有焦点的元素，没有就是 `null`。只读，不动页面。
 * - `act`：做一个动作。结果是做完那一刻的地址与标题；动作期间页面弹过的对话框在 `dialogs` 里（`alert` 自动确定，
 *   `confirm`、`prompt`、离开页面的确认自动取消；`onDialog: 'accept'` 时都确定）。页面上有人机验证时不做，带
 *   `barrier: 'human-verification'` 回来；动作引出了选文件，取消掉并带 `barrier: 'blocked'`（要上传用 `upload` 动作）；引出的
 *   下载存进宿主的临时目录，记在 `downloads` 里（最多 3 个）。往敏感输入框里输入回错误
 *   `BROWSER_SENSITIVE_FIELD`。动作之后不等页面稳定（`navigate`、`back`、`forward`、`reload` 例外）。
 */
export interface BrowserHostOps {
  open: {
    args: { url: string; owner: BrowserTabOwner; ephemeral: boolean; show: boolean; anonymous?: boolean };
    result: { tab: BrowserTabState; barrier?: BrowserBarrier };
  };
  read: {
    args: { tab: string };
    result: { url: string; title: string; text: string; format?: 'markdown'; partial?: boolean; barrier?: BrowserBarrier };
  };
  snapshot: {
    args: { tab: string; mode: 'interactive' | 'full'; frame?: string };
    result: { url: string; title: string; text: string; truncated: boolean; barrier?: BrowserBarrier };
  };
  screenshot: {
    args: { tab: string; ref?: string };
    result: { data: string; width: number; height: number };
  };
  close: {
    args: { tab: string };
    result: Record<string, never>;
  };
  facts: {
    args: { tab: string; ref?: string };
    result: { url: string; facts: BrowserElementFacts | null };
  };
  act: {
    args: { tab: string; action: BrowserAction; onDialog?: 'accept' };
    /**
     * `popups`：动作期间页面想另开窗口或标签的地址（`target="_blank"` 的链接、`window.open`）。网页标签不让页面自己开窗口，
     * 这些都没有打开；地址过了 `checkWebUrl` 的才报，最多 5 个。智能体要看就用 `navigate` 或 `browser_open` 打开。
     */
    result: { url: string; title: string; dialogs?: BrowserDialogRecord[]; popups?: string[]; downloads?: BrowserDownloadRecord[]; barrier?: BrowserBarrier };
  };
}

export type BrowserHostArgs<O extends BrowserHostOp> = BrowserHostOps[O]['args'];
export type BrowserHostResult<O extends BrowserHostOp> = BrowserHostOps[O]['result'];

/** Runtime 派给宿主的一条请求。`timeoutMs` 是 Runtime 等它的时限，宿主可以据此放弃。 */
export type BrowserHostRequest = {
  [O in BrowserHostOp]: { id: Id; op: O; args: BrowserHostArgs<O>; timeoutMs: number };
}[BrowserHostOp];

/** 每种请求的时限（毫秒，§3）。`open` 等到 `dom-ready`，`read` 自己最多等 15 秒内容稳定，再加上取文本的余量。 */
export const BROWSER_OP_TIMEOUT_MS: Readonly<Record<BrowserHostOp, number>> = {
  open: 30_000,
  read: 25_000,
  snapshot: 15_000,
  screenshot: 15_000,
  close: 5_000,
  facts: 10_000,
  // `navigate` 等内容最多 60 秒、`wait` 最多 30 秒，再加上等元素可用的 5 秒与余量。
  act: 75_000,
};

/** `browser-host` 主题的快照：这个宿主还没回答的请求。 */
export interface BrowserHostSnapshot {
  requests: BrowserHostRequest[];
}

export type BrowserHostEvent = { type: 'request'; request: BrowserHostRequest } | { type: 'cancel'; id: Id };

/**
 * 宿主能做什么：认得的请求种类。`windowless` 是 Runtime 自己拉起的无窗口宿主（§3）：只做不带登录状态的临时标签读
 * （`open` 带 `ephemeral` 与 `anonymous`、`read`、`close`），从不托管别的标签。经网关登记的宿主不能带它。
 */
export interface BrowserHostCapabilities {
  ops: BrowserHostOp[];
  windowless?: boolean;
}

/** 宿主回答失败：`code` 是 §11 的错误码之一（挡住页面的情况不是错误，在结果的 `barrier` 里）。 */
export interface BrowserHostError {
  code: BrowserErrorCode;
  message: string;
}

/** 宿主报告的变化：一个标签的新状态（新开的也是），或一个标签没了。 */
export type BrowserHostReport = { type: 'tab'; tab: BrowserTabState } | { type: 'tab.removed'; tab: string };

// ---- 错误码（§11） ----

export type BrowserErrorCode =
  | 'BROWSER_NO_HOST'
  | 'BROWSER_DISABLED'
  | 'BROWSER_TAB_NOT_FOUND'
  | 'BROWSER_TOO_MANY_TABS'
  | 'BROWSER_URL_BLOCKED'
  | 'BROWSER_REF_STALE'
  | 'BROWSER_NOT_ACTIONABLE'
  | 'BROWSER_SENSITIVE_FIELD'
  | 'BROWSER_SCREENSHOT_NO_FRAME'
  | 'BROWSER_TIMEOUT'
  /** 宿主自己出了意料之外的错（不认识的 `op`、内部异常、不该由它关的标签）：不是暂时的，不重试。 */
  | 'BROWSER_FAILED';

/** 每个错误码能不能原样再试（工具错误带 `retryable`，模型据此决定再试还是换做法）。 */
export const BROWSER_ERROR_RETRYABLE: Readonly<Record<BrowserErrorCode, boolean>> = {
  BROWSER_NO_HOST: true,
  BROWSER_DISABLED: false,
  BROWSER_TAB_NOT_FOUND: false,
  BROWSER_TOO_MANY_TABS: false,
  BROWSER_URL_BLOCKED: false,
  BROWSER_REF_STALE: false,
  BROWSER_NOT_ACTIONABLE: true,
  BROWSER_SENSITIVE_FIELD: false,
  BROWSER_SCREENSHOT_NO_FRAME: true,
  BROWSER_TIMEOUT: true,
  BROWSER_FAILED: false,
};

export const BROWSER_ERROR_CODES = Object.keys(BROWSER_ERROR_RETRYABLE) as BrowserErrorCode[];

export function isBrowserErrorCode(code: unknown): code is BrowserErrorCode {
  return typeof code === 'string' && Object.hasOwn(BROWSER_ERROR_RETRYABLE, code);
}

/** `BROWSER_URL_BLOCKED` 的 `details`。 */
export interface BrowserUrlBlockedDetails {
  reason: WebBlockReason;
}

// ---- 上限（§6、§10） ----

export const BROWSER_LIMITS = {
  /** `browser_read` 每页默认与最多给多少字符。 */
  readChars: 8_000,
  readCharsMax: 20_000,
  /** 一次调用的结果总量（UTF-8 字节）。 */
  callBytes: 200 * 1024,
  /** `browser_read` 一次最多几个地址。 */
  urls: 8,
  /** 每条会话最多几个智能体标签（不含临时标签）。 */
  agentTabsPerConversation: 5,
  /** 同一时刻最多几个临时标签（全局）。 */
  ephemeralTabs: 4,
  /** 元素快照的字符上限。 */
  snapshotChars: { interactive: 8_000, full: 20_000 },
  /** 智能体开的、没被看过也没被碰过的标签，回合结束多久后关掉。 */
  idleCloseMs: 10 * 60 * 1000,
  /** 智能体的动作引出的下载，一个文件最多多大（字节）；一次动作最多记几个。 */
  downloadBytes: 200 * 1024 * 1024,
  downloadsPerAction: 3,
  /** `upload` 一次最多几个文件，一个文件最多多大（字节）。 */
  uploadFiles: 10,
  uploadBytes: 200 * 1024 * 1024,
} as const;

// ---- 会话里的步骤行（§5） ----

/**
 * `ToolCallInfo` 的 `browser` 一种：`op` 是工具名去掉 `browser_` 前缀。
 * 完成后从结果补上：`barrier` 是结果里报的挡路原因（`browser_read` 多个页面时取第一个带的），`browser_open` 的 `tab` 是开出来的标签，
 * `browser_act` 的 `target` 是动了的元素的简称（结果里 `target` 的角色与名字，最多 80 字符；`upload` 是文件输入框的名字），
 * `downloads` 是动作引出、挪进了工作目录的下载有几个（没有就不带）。`kind` 是 `browser_act` 参数里的动作。
 */
export interface BrowserToolCallInfo {
  type: 'browser';
  op: string;
  url?: string;
  tab?: string;
  barrier?: BrowserBarrier;
  kind?: BrowserActionKind;
  target?: string;
  downloads?: number;
  /** 这次读用的是不带用户登录状态的临时标签（结果带 `anonymous: true`：命令行、MCP 服务，或桌面应用没开时的会话）。 */
  anonymous?: boolean;
}

/** 步骤行里 `target` 的上限（字符）。 */
export const BROWSER_TARGET_CHARS = 80;

/**
 * 从工具名、参数与结果得出步骤行的事实（各 Driver 共用）：`tool` 是 BaoCut 工具名（`browser_read`），不是 `browser_*` 时为 undefined。
 * `browser_read` 给多个地址时取第一个。`result` 是完整、没截短的工具结果：对象、它的 JSON 文本，或 MCP 的
 * `content` 块（`[{ type: 'text', text }]`，或包着它的 `{ content }`）。解析不了就当没有结果。
 */
export function browserToolCallInfo(tool: string, input: unknown, result?: unknown): BrowserToolCallInfo | undefined {
  if (!/^browser_[a-z]+$/.test(tool)) return undefined;
  const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
  const op = tool.slice('browser_'.length);
  const facts = toolResultObject(result);
  // `browser_act` 的地址是动作所在的页面：`navigate` 用输入里的地址，别的取结果里的（`wait` 的 `url` 是要等的一段字符，不是地址）。
  const url =
    op === 'act'
      ? args.kind === 'navigate'
        ? (text(args.url) ?? text(facts?.url))
        : text(facts?.url)
      : (text(args.url) ?? (Array.isArray(args.urls) ? text(args.urls[0]) : undefined));
  const tab = text(args.tab) ?? (op === 'open' ? text(facts?.tab) : undefined);
  const barrier = facts ? resultBarrier(facts) : undefined;
  const kind = op === 'act' && (BROWSER_ACTION_KINDS as readonly unknown[]).includes(args.kind) ? (args.kind as BrowserActionKind) : undefined;
  const target = op === 'act' ? resultTarget(facts?.target) : undefined;
  const downloads =
    op === 'act' && Array.isArray(facts?.downloads)
      ? facts.downloads.filter((d) => d && typeof d === 'object' && typeof (d as Record<string, unknown>).file === 'string').length
      : 0;
  const anonymous = op === 'read' && facts?.anonymous === true;
  return {
    type: 'browser',
    op,
    ...(url ? { url } : {}),
    ...(tab ? { tab } : {}),
    ...(barrier ? { barrier } : {}),
    ...(kind ? { kind } : {}),
    ...(target ? { target } : {}),
    ...(downloads ? { downloads } : {}),
    ...(anonymous ? { anonymous: true } : {}),
  };
}

/** `browser_act` 结果里的 `target`（`{ role, name }`）写成一句简称：有名字用名字，没有用角色；截到 `BROWSER_TARGET_CHARS`。 */
function resultTarget(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const { role, name } = value as Record<string, unknown>;
  const label = (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '') || (typeof role === 'string' ? role.trim() : '');
  if (!label) return undefined;
  const chars = [...label];
  return chars.length > BROWSER_TARGET_CHARS ? `${chars.slice(0, BROWSER_TARGET_CHARS - 1).join('')}…` : label;
}

function isBarrier(value: unknown): value is BrowserBarrier {
  return typeof value === 'string' && (BROWSER_BARRIERS as readonly string[]).includes(value);
}

function resultBarrier(facts: Record<string, unknown>): BrowserBarrier | undefined {
  if (isBarrier(facts.barrier)) return facts.barrier;
  if (!Array.isArray(facts.pages)) return undefined;
  for (const page of facts.pages) {
    const barrier = page && typeof page === 'object' ? (page as Record<string, unknown>).barrier : undefined;
    if (isBarrier(barrier)) return barrier;
  }
  return undefined;
}

/** 工具结果里的那个 JSON 对象；MCP 的文本块取第一个能解析成对象的。 */
function toolResultObject(result: unknown, depth = 0): Record<string, unknown> | undefined {
  if (result === undefined || result === null || depth > 4) return undefined;
  if (typeof result === 'string') {
    const trimmed = result.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined;
    try {
      return toolResultObject(JSON.parse(trimmed), depth + 1);
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(result)) {
    for (const block of result) {
      const item = block && typeof block === 'object' ? (block as Record<string, unknown>) : null;
      if (item?.type !== 'text' || typeof item.text !== 'string') continue;
      const found = toolResultObject(item.text, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof result !== 'object') return undefined;
  const record = result as Record<string, unknown>;
  if (Array.isArray(record.content) && !('pages' in record) && !('tab' in record)) return toolResultObject(record.content, depth + 1);
  return record;
}

// ---- 方法（命令与协议规范 §4.1） ----

/**
 * 宿主通道与界面的方法。`browserHost.*` 只给本机的 `desktop` 连接（桌面主进程）；`browser.*` 给桌面界面与 CLI。
 * - `browserHost.attach`：登记为浏览器宿主，报告现存的标签；之后订阅 `browser-host` 收请求。同一条连接再调是重新报告。
 * - `browserHost.respond`：回答一条请求；`accepted` 为 false 是 Runtime 已经不等它了（超时、取消或不认识）。
 * - `browserHost.report`：标签的变化。
 * - `browser.tabs`：界面能看到的标签（同 `browser` 主题的快照）。
 * - `browser.share` / `browser.revoke`：把用户开的标签交给一条会话、收回（§4「交给会话」）。
 * - `browser.takeover` / `browser.handback`：用户按「停止」接管一个智能体够得着的标签（智能体开的，或交给了会话的）、交还（§9
 *   「提示条与接管」）。接管时这个标签上没回答的智能体请求带着 `barrier: 'user-control'` 结束、宿主收到 `cancel`；交还之前
 *   智能体对它的调用都不问宿主、这样回。收回、标签没了、会话删了都清掉接管。别的标签回 `not-found`。
 */
export interface BrowserRpcMethods {
  'browserHost.attach': { params: { capabilities: BrowserHostCapabilities; tabs: BrowserTabState[] }; result: { hostId: string } };
  'browserHost.respond': {
    params: { id: Id; result?: unknown; error?: BrowserHostError };
    result: { accepted: boolean };
  };
  'browserHost.report': { params: { events: BrowserHostReport[] }; result: { ok: true } };
  'browser.tabs': { params: Record<string, never>; result: BrowserSnapshot };
  'browser.share': { params: { tab: string; conversationId: Id }; result: { tab: BrowserTabView } };
  'browser.revoke': { params: { tab: string; conversationId: Id }; result: { tab: BrowserTabView } };
  'browser.takeover': { params: { tab: string }; result: { tab: BrowserTabView } };
  'browser.handback': { params: { tab: string }; result: { tab: BrowserTabView } };
}
