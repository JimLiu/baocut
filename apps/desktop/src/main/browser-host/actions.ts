import type { BrowserAction, BrowserActionKind, BrowserDialogRecord, BrowserElementFacts } from '@baocut/protocol';

/**
 * 操作页面的纯逻辑（docs/design/browser/browser-design.md §7、§8）：页面里跑的函数（字符串，在隔离环境里对着元素调用）、
 * 按键写法的解析、对话框记录、元素事实的整理与上限。不碰 Electron 与 CDP 连接，测试里直接调。
 *
 * 页面函数都以 `/*baocut:名字*\/` 开头：真页面里只是注释，假调试器据此认出是哪一个。
 */

// ---- 动作的分类 ----

/** 要往元素里输入的动作：动手前元素要可编辑（`select` 不要求可编辑）。 */
export const TYPING_KINDS: ReadonlySet<BrowserActionKind> = new Set(['type', 'fill']);

/** 动页面的动作：页面上有人机验证时不做（§7 barrier）。导航类与 `wait` 不碰页面上的元素，照常做。 */
export const INTERACTION_KINDS: ReadonlySet<BrowserActionKind> = new Set(['click', 'type', 'fill', 'select', 'press', 'hover', 'scroll']);

/** 导航类：做完等到 §6 的内容条件。 */
export const NAVIGATION_KINDS: ReadonlySet<BrowserActionKind> = new Set(['navigate', 'back', 'forward', 'reload']);

/**
 * 做完之后再留一会儿看有没有选文件、下载、对话框（毫秒）。点击、按键、带 `submit` 的 `type` 引出的这些事是异步到的：
 * 选文件与对话框在松开鼠标的那条命令里就到，下载要等响应头。
 */
export const AFTER_INPUT_GRACE_MS = 150;

export function actionRef(action: BrowserAction): string | undefined {
  return 'ref' in action && typeof action.ref === 'string' ? action.ref : undefined;
}

// ---- 敏感输入框 ----

/** §8 与契约 `BrowserElementFacts.sensitive`：密码框；`autocomplete` 是一次性验证码、密码、卡号一类。 */
export function isSensitiveAutocomplete(autocomplete: string | null | undefined): boolean {
  const tokens = (autocomplete ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.some((t) => t.startsWith('cc-') || t === 'one-time-code' || t === 'current-password' || t === 'new-password');
}

// ---- 按键 ----

export interface KeyStroke {
  /** `webContents.sendInputEvent` 的 `keyCode`（Electron 的加速键写法：`Return`、`Down`、`A`……）。 */
  keyCode: string;
  modifiers: ('shift' | 'control' | 'alt' | 'meta')[];
  /** 按下与抬起之间要补的 `char` 事件：回车（`\r`，表单才会提交）、Tab、空格、可打印字符；带 Ctrl / Meta 时不补。 */
  char?: string;
  /** 会往输入框里写字或删字（敏感输入框上不做）。 */
  edits: boolean;
}

const MODIFIERS: Record<string, KeyStroke['modifiers'][number]> = {
  shift: 'shift',
  control: 'control',
  ctrl: 'control',
  alt: 'alt',
  option: 'alt',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};

/** DOM 的按键名（`KeyboardEvent.key`）→ Electron 的 `keyCode`，以及要补的 `char`。 */
const NAMED_KEYS: Record<string, { keyCode: string; char?: string; edits?: boolean }> = {
  enter: { keyCode: 'Return', char: '\r' },
  return: { keyCode: 'Return', char: '\r' },
  tab: { keyCode: 'Tab', char: '\t' },
  escape: { keyCode: 'Escape' },
  esc: { keyCode: 'Escape' },
  backspace: { keyCode: 'Backspace', edits: true },
  delete: { keyCode: 'Delete', edits: true },
  space: { keyCode: 'Space', char: ' ', edits: true },
  ' ': { keyCode: 'Space', char: ' ', edits: true },
  arrowup: { keyCode: 'Up' },
  arrowdown: { keyCode: 'Down' },
  arrowleft: { keyCode: 'Left' },
  arrowright: { keyCode: 'Right' },
  up: { keyCode: 'Up' },
  down: { keyCode: 'Down' },
  left: { keyCode: 'Left' },
  right: { keyCode: 'Right' },
  home: { keyCode: 'Home' },
  end: { keyCode: 'End' },
  pageup: { keyCode: 'PageUp' },
  pagedown: { keyCode: 'PageDown' },
  insert: { keyCode: 'Insert' },
};

/**
 * 解析 `Enter`、`Escape`、`Control+A`、`Shift+Tab`、`a`、`F5` 这种写法。认不出时返回 null。
 */
export function parseKey(spec: string): KeyStroke | null {
  if (typeof spec !== 'string' || spec.length === 0 || spec.length > 64) return null;
  // 最后一段是键本身；`Control++` 的键是 `+`。
  let keyPart: string;
  let modParts: string[];
  if (spec === '+') {
    keyPart = '+';
    modParts = [];
  } else if (spec.endsWith('++')) {
    keyPart = '+';
    modParts = spec.slice(0, -2).split('+');
  } else {
    const parts = spec.split('+');
    keyPart = parts.pop() ?? '';
    modParts = parts;
  }
  const modifiers: KeyStroke['modifiers'] = [];
  for (const part of modParts) {
    const mod = MODIFIERS[part.trim().toLowerCase()];
    if (!mod) return null;
    if (!modifiers.includes(mod)) modifiers.push(mod);
  }
  if (keyPart.length === 0) return null;
  const chord = modifiers.includes('control') || modifiers.includes('meta') || modifiers.includes('alt');
  const named = NAMED_KEYS[keyPart.toLowerCase()] ?? (keyPart === ' ' ? NAMED_KEYS[' '] : undefined);
  if (named) {
    const char = chord ? undefined : named.char;
    return { keyCode: named.keyCode, modifiers, ...(char !== undefined ? { char } : {}), edits: Boolean(named.edits) && !chord };
  }
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(keyPart)) return { keyCode: keyPart.toUpperCase(), modifiers, edits: false };
  // 一个可打印字符（按 Unicode 码点算）。
  if ([...keyPart].length === 1) {
    const shifted = modifiers.includes('shift') && /^[a-z]$/.test(keyPart) ? keyPart.toUpperCase() : keyPart;
    const keyCode = /^[a-z]$/i.test(keyPart) ? keyPart.toUpperCase() : keyPart;
    return { keyCode, modifiers, ...(chord ? {} : { char: shifted }), edits: !chord };
  }
  return null;
}

/**
 * 剪贴板快捷键（Control 或 Meta 加 V、C、X，Shift+Insert；连同 Windows 上的 Control+Insert 复制与 Shift+Delete 剪切）：
 * 一律不发。粘贴会把用户的剪贴板放进页面，智能体就读得到；复制、剪切会改掉用户的剪贴板。
 */
export function isClipboardShortcut(stroke: KeyStroke): boolean {
  const mods = stroke.modifiers;
  const ctrlOrMeta = mods.includes('control') || mods.includes('meta');
  if (ctrlOrMeta && ['V', 'C', 'X'].includes(stroke.keyCode.toUpperCase())) return true;
  if (stroke.keyCode === 'Insert' && (mods.includes('shift') || mods.includes('control'))) return true;
  return stroke.keyCode === 'Delete' && mods.includes('shift');
}

const NAVIGATION_KEY_CODES = new Set(['Tab', 'Escape', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PageUp', 'PageDown']);

/** 纯导航键：敏感输入框上只放这些（不带修饰键；Tab 可以带 Shift）。别的键、组合键一律不发。 */
export function isNavigationKey(stroke: KeyStroke): boolean {
  if (!NAVIGATION_KEY_CODES.has(stroke.keyCode)) return false;
  if (stroke.modifiers.length === 0) return true;
  return stroke.keyCode === 'Tab' && stroke.modifiers.length === 1 && stroke.modifiers[0] === 'shift';
}

// ---- 对话框 ----

export type DialogType = BrowserDialogRecord['type'];

export function isDialogType(type: unknown): type is DialogType {
  return type === 'alert' || type === 'confirm' || type === 'prompt' || type === 'beforeunload';
}

const originOf = (url: string | undefined): string | null => {
  if (!url) return null;
  try {
    const origin = new URL(url).origin;
    return origin === 'null' ? null : origin;
  } catch {
    return null;
  }
};

/**
 * 一个对话框怎么处理、怎么记（§7「页面对话框不阻塞」）。`alert` 总是确定；`confirm`、`prompt`、离开页面的确认默认取消，
 * `accept` 时确定。
 * - `nativeDialogs`：标签用的是 Electron 的原生对话框（用户开的标签），宿主经 CDP `Page.handleJavaScriptDialog` 应答，
 *   哪个框架弹的都一样。
 * - 不是（智能体与临时标签开了 `disableDialogs`）：Electron 当场按「取消」关掉，`accept` 靠动作期间在主世界里换掉的
 *   `confirm` 返回真；只换到了与主框架同源的框架，别的框架里弹的照实记成 `dismissed`。
 */
export function dialogHandling(
  type: DialogType,
  frameUrl: string | undefined,
  scope: { accept: boolean; nativeDialogs: boolean; mainOrigin: string | null },
): BrowserDialogRecord['handled'] {
  if (type === 'alert') return 'accepted';
  if (!scope.accept) return 'dismissed';
  if (type === 'beforeunload' || scope.nativeDialogs) return 'accepted';
  const origin = originOf(frameUrl);
  return origin !== null && origin === scope.mainOrigin ? 'accepted' : 'dismissed';
}

export const MAX_DIALOGS = 20;
export const MAX_DIALOG_MESSAGE = 500;

export function dialogRecord(type: DialogType, message: unknown, handled: BrowserDialogRecord['handled']): BrowserDialogRecord {
  const text = typeof message === 'string' ? message : '';
  return { type, message: text.length > MAX_DIALOG_MESSAGE ? text.slice(0, MAX_DIALOG_MESSAGE) : text, handled };
}

// ---- 元素事实 ----

/** 页面函数交回的事实（没有无障碍角色与名字，这两项由 CDP 的无障碍节点补上）。 */
export interface PageFacts {
  tag: string;
  type?: string;
  href?: string;
  inForm: boolean;
  submits: boolean;
  editable: boolean;
  sensitive: boolean;
  disabled: boolean;
  /** 搜索框（见 `BrowserElementFacts.search`）。无障碍角色 `searchbox` 由 `elementFacts` 补上。 */
  search?: boolean;
  expandable?: boolean;
  form?: { name: string; value: string; sensitive: boolean }[];
}

const clipTo = (value: unknown, max: number): string => {
  const text = typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  return text.length > max ? text.slice(0, max) : text;
};

/** 把页面交回的事实与无障碍信息合成契约里的形状，并按契约的上限截好（结果要过 Runtime 的严格校验）。 */
export function elementFacts(page: PageFacts, ax: { role?: string; name?: string }): BrowserElementFacts {
  const facts: BrowserElementFacts = {
    role: clipTo(ax.role || 'generic', 100),
    // 和快照里显示的一样：空白并成一个空格、去掉首尾，再截。
    name: clipTo(typeof ax.name === 'string' ? ax.name.replace(/\s+/g, ' ').trim() : ax.name, 200),
    tag: clipTo(page.tag, 50),
    inForm: Boolean(page.inForm),
    submits: Boolean(page.submits),
    editable: Boolean(page.editable),
    sensitive: Boolean(page.sensitive),
    disabled: Boolean(page.disabled),
  };
  if (page.type) facts.type = clipTo(page.type, 50);
  if (page.href) facts.href = clipTo(page.href, 8192);
  // 搜索框只说可编辑的：页面里的判断（`type="search"`、`role="search"` 里的）加上无障碍角色 `searchbox`。
  if (facts.editable && (page.search || ax.role === 'searchbox')) facts.search = true;
  if (page.expandable) facts.expandable = true;
  if (Array.isArray(page.form)) {
    facts.form = page.form.slice(0, 20).map((field) => ({
      name: clipTo(field.name, 200),
      value: field.sensitive ? '' : clipTo(field.value, 200),
      sensitive: Boolean(field.sensitive),
    }));
  }
  return facts;
}

// ---- 页面里跑的函数 ----
// 都是 `Runtime.callFunctionOn` 的 `functionDeclaration`：`this` 是目标元素，跑在宿主自己建的隔离环境里。

/** 页面里判断敏感输入框的那一段（与 `isSensitiveAutocomplete` 同一条规则）。 */
export const SENSITIVE_JS = `const sensitive = (el) => {
    if (!el || el.nodeType !== 1) return false;
    if (el.localName === 'input' && String(el.type).toLowerCase() === 'password') return true;
    const tokens = String(el.getAttribute('autocomplete') || '').toLowerCase().split(/\\s+/).filter(Boolean);
    return tokens.some((t) => t.startsWith('cc-') || t === 'one-time-code' || t === 'current-password' || t === 'new-password');
  };`;

const TEXT_INPUT_TYPES_JS = `const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);`;

/** 能往里输入文字：文字类 `input`、`textarea`、`contenteditable`；只读的不算。 */
const EDITABLE_JS = `const editable = (el) => {
    if (el.isContentEditable) return true;
    if (el.localName === 'textarea') return !el.readOnly;
    if (el.localName === 'input') return TEXT_TYPES.has(String(el.type).toLowerCase()) && !el.readOnly;
    return false;
  };`;

/**
 * 元素可不可以动（§7「动手之前先等元素可用」）：还在文档里、看得见（盒子不为空、没有 `visibility: hidden`）、可用、可编辑、
 * 中心在它所在框架的视口里。`rect` 是框架视口里的 CSS 像素。
 */
export const FN_PROBE = `/*baocut:probe*/ function () {
  ${TEXT_INPUT_TYPES_JS}
  ${EDITABLE_JS}
  const el = this;
  if (!el || !el.isConnected) return { connected: false };
  const r = el.getBoundingClientRect();
  const style = getComputedStyle(el);
  let visible = r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.visibility !== 'collapse';
  if (visible && typeof el.checkVisibility === 'function') visible = el.checkVisibility({ visibilityProperty: true });
  const disabled = (typeof el.matches === 'function' && el.matches(':disabled')) || el.getAttribute('aria-disabled') === 'true';
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const inView = cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight;
  return { connected: true, visible, enabled: !disabled, editable: editable(el), inView, rect: { x: r.left, y: r.top, width: r.width, height: r.height } };
}`;

export interface ProbeResult {
  connected: boolean;
  visible?: boolean;
  enabled?: boolean;
  editable?: boolean;
  inView?: boolean;
  rect?: { x: number; y: number; width: number; height: number };
}

export const FN_SCROLL_INTO_VIEW = `/*baocut:scroll-into-view*/ function () {
  this.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  return true;
}`;

/** 命中测试落到的节点是不是目标自己或它里面的（穿过 shadow DOM）。 */
export const FN_CONTAINS = `/*baocut:contains*/ function (hit) {
  for (let node = hit; node; node = node.parentNode || node.host) if (node === this) return true;
  return false;
}`;

/**
 * 元素的事实（契约 `BrowserElementFacts`，除了角色与名字）。`form` 是所在表单里已经填了的字段：隐藏字段、按钮不算，
 * 没勾的复选框与单选不算；敏感字段只报名字。
 */
export const FN_FACTS = `/*baocut:facts*/ function () {
  ${SENSITIVE_JS}
  ${TEXT_INPUT_TYPES_JS}
  ${EDITABLE_JS}
  const el = this;
  const tag = String(el.localName || '').toLowerCase();
  const out = { tag, inForm: false, submits: false, editable: editable(el), sensitive: sensitive(el), disabled: false };
  if (tag === 'input' || tag === 'button') out.type = String(el.type || '').toLowerCase();
  if ((tag === 'a' || tag === 'area') && el.href) out.href = String(el.href);
  out.disabled = (typeof el.matches === 'function' && el.matches(':disabled')) || el.getAttribute('aria-disabled') === 'true';
  const form = el.form || (typeof el.closest === 'function' ? el.closest('form') : null);
  out.inForm = Boolean(form);
  const roles = (node) => String((node && node.getAttribute && node.getAttribute('role')) || '').toLowerCase().split(/\\s+/);
  if (out.editable) {
    const inSearch = typeof el.closest === 'function' && Boolean(el.closest('[role~="search"], search'));
    if ((tag === 'input' && out.type === 'search') || roles(el).includes('searchbox') || inSearch) out.search = true;
  }
  const expanded = el.getAttribute('aria-expanded');
  const popup = el.getAttribute('aria-haspopup');
  const summary = tag === 'summary' && el.parentElement && String(el.parentElement.localName).toLowerCase() === 'details';
  if (expanded !== null || (popup !== null && popup.trim().toLowerCase() !== 'false') || summary) out.expandable = true;
  if (tag === 'button') {
    const raw = el.getAttribute('type');
    const declared = raw === null ? null : raw.trim().toLowerCase();
    out.submits = declared === 'submit' || ((declared === null || (declared !== 'button' && declared !== 'reset')) && Boolean(form));
  } else if (tag === 'input') {
    out.submits = out.type === 'submit' || out.type === 'image';
  }
  if (form) {
    const fields = [];
    // What the user sees first: label text, aria-label, placeholder; then name, id.
    const label = (f) => {
      const lab = f.labels && f.labels[0];
      const candidates = [lab ? lab.innerText || lab.textContent : '', f.getAttribute('aria-label'), f.getAttribute('placeholder'), f.getAttribute('name'), f.id];
      for (const c of candidates) {
        const text = String(c || '').replace(/\\s+/g, ' ').trim();
        if (text) return text;
      }
      return '';
    };
    for (const f of Array.from(form.elements || [])) {
      if (fields.length >= 20) break;
      const ftag = String(f.localName || '').toLowerCase();
      const ftype = String(f.type || '').toLowerCase();
      let value = '';
      if (ftag === 'input') {
        if (['hidden', 'submit', 'button', 'image', 'reset', 'file'].includes(ftype)) continue;
        if (ftype === 'checkbox' || ftype === 'radio') {
          if (!f.checked) continue;
          value = f.value || 'on';
        } else value = f.value || '';
      } else if (ftag === 'textarea') value = f.value || '';
      else if (ftag === 'select') value = Array.from(f.selectedOptions || []).map((o) => String(o.label || o.text || o.value)).join(', ');
      else continue;
      if (!value) continue;
      const isSensitive = sensitive(f);
      fields.push({ name: String(label(f)).slice(0, 200), value: isSensitive ? '' : String(value).slice(0, 200), sensitive: isSensitive });
    }
    out.form = fields;
  }
  return out;
}`;

/** 让元素得到焦点，输入的位置放到末尾；交回此刻的内容（`value` 或 `contenteditable` 的文字）。 */
export const FN_FOCUS_END = `/*baocut:focus-end*/ function () {
  const el = this;
  const deepActive = () => {
    let a = el.ownerDocument.activeElement;
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    return a;
  };
  if (deepActive() !== el && typeof el.focus === 'function') el.focus({ preventScroll: true });
  if (el.isContentEditable) {
    const sel = el.ownerDocument.getSelection();
    if (sel) {
      const range = el.ownerDocument.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return { focused: deepActive() === el, value: String(el.innerText || ''), text: true };
  }
  try {
    const end = String(el.value || '').length;
    el.setSelectionRange(end, end);
  } catch {}
  return { focused: deepActive() === el, value: String(el.value ?? ''), text: false };
}`;

/** 只让元素得到焦点（`press` 带 `ref`）。 */
export const FN_FOCUS = `/*baocut:focus*/ function () {
  if (typeof this.focus === 'function') this.focus({ preventScroll: true });
  return true;
}`;

/** 此刻的内容（回读 `type` 与 `fill`）。 */
export const FN_READ_VALUE = `/*baocut:read-value*/ function () {
  if (this.isContentEditable) return { value: String(this.innerText || ''), text: true };
  return { value: String(this.value ?? ''), text: false };
}`;

/**
 * 整体设值：原生的值设置器加 `input` / `change`（§7）。受控输入框（React）认这个：在隔离环境里取到的设置器就是原生的，
 * 页面换掉的那个（React 的值跟踪）不经过，下一个 `input` 事件里它看到值变了。`contenteditable` 不走这里，由宿主选中全部再输入。
 */
export const FN_FILL = `/*baocut:fill*/ function (value) {
  const el = this;
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  const proto = el.localName === 'textarea' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
  setter.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { value: String(el.value ?? '') };
}`;

/** `contenteditable` 整体设值之前：选中全部内容（之后宿主用 `insertText` 换掉）。 */
export const FN_SELECT_ALL_TEXT = `/*baocut:select-all-text*/ function () {
  const el = this;
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  const sel = el.ownerDocument.getSelection();
  if (!sel) return false;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
  return true;
}`;

/**
 * 原生 `<select>` 按值或按显示的文字选（每个要选的先找 `value` 完全相同的，再找文字相同的）。不是原生下拉、找不到选项、
 * 单选下拉给了多个值，都不动页面，交回原因。
 */
export const FN_SELECT = `/*baocut:select*/ function (values) {
  const el = this;
  if (String(el.localName).toLowerCase() !== 'select') return { ok: false, reason: 'not-select' };
  if (!el.multiple && values.length !== 1) return { ok: false, reason: 'single' };
  const options = Array.from(el.options);
  const norm = (s) => String(s).replace(/\\s+/g, ' ').trim();
  const picked = [];
  for (const want of values) {
    const hit = options.find((o) => o.value === want) || options.find((o) => norm(o.label || o.text) === norm(want));
    if (!hit) return { ok: false, reason: 'missing', value: String(want).slice(0, 200) };
    if (hit.disabled) return { ok: false, reason: 'disabled-option', value: String(want).slice(0, 200) };
    picked.push(hit);
  }
  if (typeof el.focus === 'function') el.focus({ preventScroll: true });
  for (const o of options) o.selected = picked.includes(o);
  el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, selected: Array.from(el.selectedOptions).map((o) => o.value) };
}`;

/**
 * 上传之前：元素是不是文件输入框、能不能用、收不收多个文件；在元素上挂 `input` 与 `change` 的监听（隔离世界里的记号），
 * 设完文件后由 `FN_UPLOAD_AFTER` 看它们有没有触发。
 */
export const FN_UPLOAD_BEFORE = `/*baocut:upload-before*/ function () {
  const el = this;
  const tag = String(el.localName || '').toLowerCase();
  const type = tag === 'input' ? String(el.type || '').toLowerCase() : '';
  if (tag !== 'input' || type !== 'file') return { file: false, tag, type };
  const seen = { input: false, change: false };
  el.__baocutUpload = seen;
  el.addEventListener('input', () => { seen.input = true; }, { once: true });
  el.addEventListener('change', () => { seen.change = true; }, { once: true });
  const disabled = Boolean(el.disabled) || Boolean(el.closest && el.closest('fieldset:disabled'));
  return { file: true, tag, type, disabled, multiple: Boolean(el.multiple) };
}`;

/** 设完文件之后：没触发的 `input`、`change` 补发，交回框里的文件（名字与大小）。 */
export const FN_UPLOAD_AFTER = `/*baocut:upload-after*/ function () {
  const el = this;
  const seen = el.__baocutUpload || { input: false, change: false };
  delete el.__baocutUpload;
  const dispatched = [];
  if (!seen.input) { el.dispatchEvent(new Event('input', { bubbles: true, composed: true })); dispatched.push('input'); }
  if (!seen.change) { el.dispatchEvent(new Event('change', { bubbles: true })); dispatched.push('change'); }
  const files = Array.from(el.files || []).slice(0, 50).map((f) => ({ name: String(f.name).slice(0, 255), size: f.size }));
  return { files, dispatched };
}`;

export interface UploadBefore {
  file: boolean;
  tag: string;
  type: string;
  disabled?: boolean;
  multiple?: boolean;
}

export interface UploadAfter {
  files: { name: string; size: number }[];
  dispatched: string[];
}

export interface SelectResult {
  ok: boolean;
  reason?: 'not-select' | 'single' | 'missing' | 'disabled-option';
  value?: string;
  selected?: string[];
}

/**
 * 页面里此刻有焦点的元素（穿过 shadow DOM 与同源的子框架）；只有 `body` 或什么都没有时是 null。`Runtime.evaluate` 的表达式。
 */
export const EXPR_ACTIVE_ELEMENT = `/*baocut:active*/ (() => {
  let a = document.activeElement;
  for (;;) {
    if (a && a.shadowRoot && a.shadowRoot.activeElement) { a = a.shadowRoot.activeElement; continue; }
    if (a && (a.localName === 'iframe' || a.localName === 'frame')) {
      let inner = null;
      try { inner = a.contentDocument && a.contentDocument.activeElement; } catch {}
      if (inner && inner !== a.contentDocument.body) { a = inner; continue; }
    }
    break;
  }
  if (!a || a === document.body || a === document.documentElement) return null;
  return a;
})()`;

/**
 * 动作带 `onDialog: 'accept'` 时在主世界里换掉 `confirm`（主框架与同源的子框架）：原来的照常调用（CDP 照样报这个对话框，
 * 开了 `disableDialogs` 的标签上 Electron 当场按取消关掉），页面拿到的是真。交回一个还原函数，动作做完就调。
 */
export const EXPR_ACCEPT_CONFIRM = `/*baocut:accept-confirm*/ (() => {
  const patched = [];
  const visit = (w, depth) => {
    try {
      const orig = w.confirm;
      const shim = function (message) { orig.call(w, message); return true; };
      w.confirm = shim;
      patched.push([w, orig, shim]);
    } catch {}
    if (depth > 8) return;
    for (let i = 0; i < w.frames.length; i++) {
      try { if (w.frames[i].location.origin === w.location.origin) visit(w.frames[i], depth + 1); } catch {}
    }
  };
  visit(window, 0);
  return () => { for (const [w, orig, shim] of patched) { try { if (w.confirm === shim) w.confirm = orig; } catch {} } };
})()`;

/** `wait`：页面此刻的正文（`executeJavaScriptInIsolatedWorld`）。 */
export const WAIT_TEXT_SCRIPT = `/*baocut:wait-text*/ (() => (document.body ? String(document.body.innerText || '') : ''))()`;

/** 比较文字时把空白折叠成一个空格。 */
export function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** `wait` 的条件此刻满不满足。 */
export function waitSatisfied(condition: { text?: string; gone?: string; url?: string }, page: { text: string; url: string }): boolean {
  const body = normalizeText(page.text);
  if (condition.text !== undefined && !body.includes(normalizeText(condition.text))) return false;
  if (condition.gone !== undefined && body.includes(normalizeText(condition.gone))) return false;
  if (condition.url !== undefined && !page.url.includes(condition.url)) return false;
  return true;
}

/** 一个四边形（`DOM.getContentQuads`）的中心与外接矩形；面积太小的不要。 */
export function quadBox(quad: readonly number[]): { x: number; y: number; width: number; height: number; cx: number; cy: number } | null {
  if (quad.length < 8) return null;
  const xs = [quad[0]!, quad[2]!, quad[4]!, quad[6]!];
  const ys = [quad[1]!, quad[3]!, quad[5]!, quad[7]!];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const width = Math.max(...xs) - x;
  const height = Math.max(...ys) - y;
  if (!(width >= 1 && height >= 1)) return null;
  return { x, y, width, height, cx: xs.reduce((a, b) => a + b, 0) / 4, cy: ys.reduce((a, b) => a + b, 0) / 4 };
}

/** 两次取样的位置一样（差不到半个像素）。 */
export function sameBox(a: { x: number; y: number; width: number; height: number } | null, b: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!a || !b) return false;
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}
