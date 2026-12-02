import { defineMessages } from '@baocut/protocol';
import { zhHans } from './browser-copy.zh-Hans.ts';
import { zhHant } from './browser-copy.zh-Hant.ts';
import { ja } from './browser-copy.ja.ts';
import { ko } from './browser-copy.ko.ts';
import { es } from './browser-copy.es.ts';
import { fr } from './browser-copy.fr.ts';
import { de } from './browser-copy.de.ts';
import { nl } from './browser-copy.nl.ts';
import { ptBR } from './browser-copy.pt-BR.ts';
import { it } from './browser-copy.it.ts';
import { ru } from './browser-copy.ru.ts';
import { pl } from './browser-copy.pl.ts';
import { tr } from './browser-copy.tr.ts';
import { vi } from './browser-copy.vi.ts';

/**
 * 智能体用内置浏览器的界面文案（docs/design/browser §5、§9；原型 model-agent-tools.js、model-home-browser.js）：
 * 会话里的步骤行与提示、网页标签的「交给智能体」与标记、设置里的总开关。译文在 `browser-copy.<语言>.ts`。
 */
const en = {
  /** 步骤行的动作：做完的念法与还在做的念法（`browser_<op>`）。认不出的动作念 `act`。 */
  op: {
    read: { done: 'Read', run: 'Reading' },
    open: { done: 'Opened', run: 'Opening' },
    screenshot: { done: 'Took a screenshot', run: 'Taking a screenshot' },
    snapshot: { done: 'Looked at the page controls', run: 'Looking at the page controls' },
    tabs: { done: 'Looked at the available tabs', run: 'Looking at the available tabs' },
    close: { done: 'Closed a tab', run: 'Closing a tab' },
    act: { done: 'Worked in the page', run: 'Working in the page' },
  },
  /** `browser_act` 按动作（`info.kind`）的念法；没列的念 `op.act`，`navigate` 念 `op.open`。 */
  act: {
    click: { done: 'Clicked', run: 'Clicking' },
    type: { done: 'Typed in', run: 'Typing in' },
    scroll: { done: 'Scrolled the page', run: 'Scrolling the page' },
    select: { done: 'Selected', run: 'Selecting' },
    upload: { done: 'Uploaded to', run: 'Uploading to' },
  },
  /** 步骤行行尾：这一步顺带存下了几个文件（`info.downloads`）。 */
  downloads: (n: number) => (n === 1 ? 'Downloaded 1 file' : `Downloaded ${n} files`),
  /** 步骤行里元素的名字（`info.target`）加引号。 */
  quote: (target: string) => `“${target}”`,
  /** 步骤行行尾的按钮：在功能区显示那个标签。 */
  view: 'View',
  viewLabel: (what: string) => (what ? `View ${what}` : 'View this tab'),
  /** Web 客户端没有内嵌网页。 */
  viewDesktopOnly: 'Available in the desktop app',
  /** 网页要用户来（§7 的 `barrier`）。 */
  notice: {
    login: { title: 'This page needs you to sign in', body: 'Sign in in the tab, then tell the agent to continue.' },
    'human-verification': { title: 'This page needs a human check', body: 'Complete the check in the tab yourself. The agent will wait.' },
  },
  showTab: 'Show this tab',
  /** 步骤行行尾的一个标签：这一步被拦下（`blocked`），页面崩了（`crashed`），或用户接管着标签、这一步没做或做到一半停了（`user-control`）。 */
  barrier: { blocked: 'Blocked', crashed: 'Page crashed', 'user-control': 'You took over' },
  /** 网页标签地址栏下面的提示条（§9）：智能体在操作时「停止」，没在操作时「我来操作」，用户接管后「交还给智能体」。 */
  strip: {
    agent: 'The agent is working in this page',
    stop: 'Stop',
    idle: 'The agent can work in this page',
    takeover: 'Take over',
    user: 'You’re in control',
    resume: 'Hand back to the agent',
  },
  takeoverFailed: (message: string) => `Couldn’t take over this tab: ${message}`,
  handbackFailed: (message: string) => `Couldn’t hand back this tab: ${message}`,
  /** 网页标签工具栏「···」里的一项。 */
  share: 'Hand to the agent',
  revoke: 'Take back',
  /** 交不了：Runtime 不知道这个标签（浏览器宿主没连上，或标签还没报上去）。 */
  shareUnavailable: 'The built-in browser isn’t connected',
  shared: 'Handed to the agent',
  revoked: 'Taken back. The agent can no longer use this tab',
  shareFailed: (message: string) => `Couldn’t hand over this tab: ${message}`,
  revokeFailed: (message: string) => `Couldn’t take back this tab: ${message}`,
  /** 标签条上的标记与悬停卡。 */
  mark: { shared: 'Handed to the agent', opened: 'Opened by the agent' },
  markWorking: (label: string) => `${label} · Working`,
  /** 标签的无障碍名：标签名，加上智能体的那一段。 */
  tabName: (name: string, mark: string, working: boolean) => (working ? `${name}, ${mark}, the agent is working` : `${name}, ${mark}`),
  /** 设置 › 隐私。 */
  setting: 'Let the agent use the built-in browser',
  settingDesc: 'The agent can read pages, open tabs and work in pages, using your sign-ins from web tabs. When this is off, it can’t.',
  settingOn: 'The agent can use the built-in browser',
  settingOff: 'The agent can no longer use the built-in browser',
  /** 网页标注（§9「网页标注」）：工具栏的「标注」、选取横条、问一句话的小卡片、输入框上方与已发送消息里的标签。 */
  annotate: {
    button: 'Annotate',
    tip: 'Annotate an element · send to chat',
    busy: 'The agent is using this page. Stop it to annotate.',
    local: "Local pages are only for you, so they can’t be annotated",
    noPage: 'Open a page first',
    bar: 'Click an element on the page to add it to the chat · Esc to exit',
    barCount: (n: number) => (n === 1 ? '1 annotation on this page' : `${n} annotations on this page`),
    done: 'Done',
    card: 'Annotate this element',
    placeholder: 'What should change here? (optional)',
    cancel: 'Cancel',
    add: 'Add',
    kinds: {
      heading: 'Heading',
      paragraph: 'Paragraph',
      link: 'Link',
      button: 'Button',
      image: 'Image',
      input: 'Input',
      'list-item': 'List item',
      element: 'Element',
    },
    named: (kind: string, words: string) => `${kind} “${words}”`,
    token: (name: string) => `Web annotation / ${name}`,
    tokenLabel: (n: number, name: string) => `Web annotation ${n}: ${name}`,
    sent: 'Web annotations',
    sentShots: 'Web annotation images',
    size: (width: number, height: number) => `${width} × ${height}`,
    show: 'Show this element',
    showPage: 'Show this page',
    remove: 'Remove from chat',
    close: 'Close',
    noNote: 'No note',
    noShot: 'The element was off screen, so there’s no image',
    message: 'Please make the changes in these web annotations.',
    shotName: (n: number) => `Web annotation ${n}.png`,
    full: (max: number) => `One message can carry up to ${max} web annotations`,
    gone: 'This element isn’t on the page right now',
    ended: {
      navigated: 'The page changed, so annotating stopped',
      agent: 'The agent started working in this page, so annotating stopped',
    },
    failed: (message: string) => `Couldn’t start annotating: ${message}`,
  },
  /** 用户在网页标签里点的下载（§7「下载」）。 */
  download: {
    progress: (name: string) => `Downloading “${name}”…`,
    done: (name: string) => `Saved “${name}” to Downloads`,
    failed: (name: string) => `Couldn’t download “${name}”`,
    reveal: 'Show in Folder',
  },
  /** 页面开着的登录小窗口（§7「新标签与弹出窗口」）。 */
  child: (host: string) => `This page opened a sign-in window: ${host}`,
  childShow: 'Show Window',
  /** 智能体在网页上传文件的批准卡（§7「上传」、§8）。 */
  upload: {
    title: 'The agent wants to upload files on a web page',
    kind: 'Upload files',
    site: 'Site',
    field: 'Input',
    files: 'Files',
    summary: (site: string, field: string, files: string) => `On ${site}, upload ${files} to “${field}”`,
  },
};
export type BrowserMessages = typeof en;
export const M = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
