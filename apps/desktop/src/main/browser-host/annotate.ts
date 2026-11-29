/**
 * 网页标注（docs/design/browser/browser-design.md §9「网页标注」）在页面里跑的脚本与几条纯规则。不碰 Electron；`picker.ts` 把它们
 * 送进页面。
 *
 * - 脚本都跑在宿主自己的隔离环境 `NOTES_WORLD` 里（`Page.createIsolatedWorld` 同名时 Chromium 沿用同一个环境，实测）：页面自己的
 *   脚本看不到、改不了，也够不着点徽标用的绑定（`Runtime.addBinding` 限在这个环境的名字上）。
 * - 徽标画在一个 closed shadow root 里，宿主元素 `aria-hidden`，外框 `pointer-events: none`；页面里只有编号与选择器，标注的文字不进页面。
 * - 选中的元素只报看得见的文字；输入框、文本域、下拉框、可编辑区只报标签文字，从不读用户填的值。
 */

import { SENSITIVE_JS } from './actions.ts';

/** 宿主画徽标、取元素信息用的隔离环境。 */
export const NOTES_WORLD = 'baocut-notes';
/** 点徽标时页面里调的绑定（只在 `NOTES_WORLD` 里有）。 */
export const NOTE_BINDING = '__baocutNoteClick';

/** `WebPick` 与契约里的上限（`packages/ui/src/host.ts`）。 */
export const PICK_LIMITS = { name: 80, text: 500, selector: 300, stillSide: 2560, cropSide: 1024 } as const;
/** `notesSet` 一次最多多少条、选择器与网址多长。 */
export const NOTE_LIMITS = { count: 200, noteId: 128, selector: 1000, url: 8192, number: 9999 } as const;

export type PickKind = 'heading' | 'paragraph' | 'link' | 'button' | 'image' | 'input' | 'list-item' | 'element';

export interface NoteAnchor {
  noteId: string;
  number: number;
  selector: string;
  url: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 页面函数交回的选中元素的信息（角色与名字再由无障碍节点补）。 */
export interface PickInfo {
  /** 是宿主自己画的徽标（不算选中）。 */
  ours?: boolean;
  tag: string;
  role: string;
  kind: PickKind;
  label: string;
  text: string;
  selector: string;
  rect: Rect;
  /** 敏感输入框（密码框、`autocomplete` 是卡号、验证码、密码一类，同 `actions.ts` 的规则）：不给元素截图。 */
  sensitive?: boolean;
  /** 此刻视口的 CSS 宽高（截图换算用）。 */
  viewport: { width: number; height: number };
}

/** 去掉 `#` 后面的部分比较两个网址：同一个页面。解析不了的不算。 */
export function samePage(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    x.hash = '';
    y.hash = '';
    return x.href === y.href;
  } catch {
    return false;
  }
}

/** 渲染进程传来的标注列表：逐条校验，任何一条不对就整个不收（返回 null）。 */
export function parseNotes(raw: unknown): NoteAnchor[] | null {
  if (!Array.isArray(raw) || raw.length > NOTE_LIMITS.count) return null;
  const out: NoteAnchor[] = [];
  const ids = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') return null;
    const { noteId, number, selector, url } = item as Record<string, unknown>;
    if (typeof noteId !== 'string' || noteId.length === 0 || noteId.length > NOTE_LIMITS.noteId || ids.has(noteId)) return null;
    if (typeof number !== 'number' || !Number.isInteger(number) || number < 1 || number > NOTE_LIMITS.number) return null;
    if (typeof selector !== 'string' || selector.length === 0 || selector.length > NOTE_LIMITS.selector) return null;
    if (typeof url !== 'string' || url.length > NOTE_LIMITS.url) return null;
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    } catch {
      return null;
    }
    ids.add(noteId);
    out.push({ noteId, number, selector, url });
  }
  return out;
}

/** 无障碍角色里不算角色的（交回空字符串）。 */
const NO_ROLE = new Set(['', 'generic', 'none', 'presentation', 'StaticText', 'InlineTextBox', 'LineBreak', 'Ignored']);

const squash = (text: string, max: number): string => {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
};

/** 合成契约里的字段：角色、名字取无障碍节点的（取不到用页面的），按上限截好。 */
export function pickFields(info: PickInfo, ax: { role?: string; name?: string }): { role: string; name: string; text: string; tag: string; kind: PickKind; selector: string } {
  const axRole = typeof ax.role === 'string' && !NO_ROLE.has(ax.role) ? ax.role : '';
  const role = squash(axRole || info.role, 100);
  const name = squash(typeof ax.name === 'string' && ax.name.trim() ? ax.name : info.label, PICK_LIMITS.name);
  return {
    role,
    name,
    text: squash(info.text, PICK_LIMITS.text),
    tag: squash(info.tag, 50).toLowerCase(),
    kind: info.kind,
    selector: info.selector.slice(0, PICK_LIMITS.selector),
  };
}

/** 缩到长边不超过 `max`（按比例，至少 1 px）；没超的原样。 */
export function fitSide(size: { width: number; height: number }, max: number): { width: number; height: number } {
  const side = Math.max(size.width, size.height);
  if (side <= max) return { width: size.width, height: size.height };
  const scale = max / side;
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

/**
 * 元素在截图里的区域（图的像素）：元素的 CSS 像素位置乘「图宽 / 视口宽」，与图求交、取整。没有交集时为 null。
 */
export function cropRect(rect: Rect, viewport: { width: number; height: number }, image: { width: number; height: number }): Rect | null {
  if (!(viewport.width > 0 && viewport.height > 0)) return null;
  const sx = image.width / viewport.width;
  const sy = image.height / viewport.height;
  const left = Math.max(0, Math.floor(rect.x * sx));
  const top = Math.max(0, Math.floor(rect.y * sy));
  const right = Math.min(image.width, Math.ceil((rect.x + rect.width) * sx));
  const bottom = Math.min(image.height, Math.ceil((rect.y + rect.height) * sy));
  if (!(right - left > 0 && bottom - top > 0)) return null;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** 页面传回的位置：四个有限的数，宽高不为负。不对时为 null。 */
export function parseRect(raw: unknown): Rect | null {
  if (!raw || typeof raw !== 'object') return null;
  const { x, y, width, height } = raw as Record<string, unknown>;
  const nums = [x, y, width, height];
  if (!nums.every((n) => typeof n === 'number' && Number.isFinite(n))) return null;
  if ((width as number) < 0 || (height as number) < 0) return null;
  return { x: x as number, y: y as number, width: width as number, height: height as number };
}

// ---- 页面里跑的脚本 ----
// i18n-ignore-start: page scripts, the strings are code (CSS, selectors), not user-facing text

/**
 * 选中元素的信息（`Runtime.callFunctionOn`，`this` 是选中的元素，跑在 `NOTES_WORLD` 里）。选择器：元素的 id 唯一时用 id，
 * 否则从元素往上拼 `tag:nth-of-type(n)`，拼到唯一为止（遇到唯一的 id 就停），超长时从前面去掉几段。
 */
export const FN_PICK_INFO = `/*baocut:pick-info*/ function () {
  const el = this;
  ${SENSITIVE_JS}
  const host = document.querySelector('baocut-notes');
  // Our own badges are never a pick.
  if (host && (el === host || host.contains(el))) return { ours: true };
  const tag = String(el.localName || '').toLowerCase();
  const attr = (name) => String((el.getAttribute && el.getAttribute(name)) || '').trim().toLowerCase();
  const roleAttr = attr('role').split(/\\s+/)[0] || '';
  const type = tag === 'input' ? String(el.type || 'text').toLowerCase() : '';
  const squash = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
  let kind = 'element';
  if (/^h[1-6]$/.test(tag) || roleAttr === 'heading') kind = 'heading';
  else if (tag === 'p') kind = 'paragraph';
  else if ((tag === 'a' && el.hasAttribute('href')) || roleAttr === 'link') kind = 'link';
  else if (tag === 'button' || (tag === 'input' && ['button', 'submit', 'reset', 'image'].includes(type)) || roleAttr === 'button') kind = 'button';
  else if (tag === 'img' || tag === 'svg' || tag === 'picture' || tag === 'canvas' || roleAttr === 'img') kind = 'image';
  else if (tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable || ['textbox', 'searchbox', 'combobox'].includes(roleAttr)) kind = 'input';
  else if (tag === 'li' || roleAttr === 'listitem') kind = 'list-item';
  // The label a person sees for a field: label element, aria-labelledby, aria-label, placeholder, title.
  const label = () => {
    const out = [];
    if (el.labels && el.labels.length) for (const l of el.labels) out.push(l.innerText || l.textContent);
    const by = attr('aria-labelledby');
    if (by) for (const id of el.getAttribute('aria-labelledby').split(/\\s+/)) { const n = document.getElementById(id); if (n) out.push(n.innerText || n.textContent); }
    out.push(el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('title'));
    for (const c of out) { const t = squash(c); if (t) return t; }
    if (tag === 'img') return squash(el.getAttribute('alt'));
    return '';
  };
  const labelText = label();
  let text = '';
  if (kind === 'input') text = labelText;
  else if (kind === 'button' && tag === 'input') text = squash(el.value || labelText);
  else if (kind === 'image') text = squash(el.getAttribute('alt') || labelText);
  else text = squash(el.innerText || '');
  if (text.length > 500) text = text.slice(0, 500);
  const implicit = { a: el.hasAttribute('href') ? 'link' : '', button: 'button', p: 'paragraph', img: 'img', li: 'listitem', textarea: 'textbox', select: 'combobox', nav: 'navigation', main: 'main', ul: 'list', ol: 'list' };
  let role = roleAttr || implicit[tag] || (/^h[1-6]$/.test(tag) ? 'heading' : '');
  if (!roleAttr && tag === 'input') role = ['button', 'submit', 'reset', 'image'].includes(type) ? 'button' : type === 'checkbox' ? 'checkbox' : type === 'radio' ? 'radio' : 'textbox';
  // Selector: unique id, else the shortest unique nth-of-type path from the element upwards.
  const esc = (s) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\\\' + c));
  const unique = (sel) => { try { const all = document.querySelectorAll(sel); return all.length === 1 && all[0] === el; } catch (e) { return false; } };
  const idOf = (n) => (n.id ? '#' + esc(n.id) : '');
  let selector = '';
  if (el.id && unique(idOf(el))) selector = idOf(el);
  else {
    const parts = [];
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n !== el && n.id) {
        const sel = idOf(n);
        let count = 0;
        try { count = document.querySelectorAll(sel).length; } catch (e) { count = 0; }
        if (count === 1) { parts.unshift(sel); break; }
      }
      let part = esc(n.localName);
      const parent = n.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.localName === n.localName);
        if (same.length > 1) part += ':nth-of-type(' + (same.indexOf(n) + 1) + ')';
      }
      parts.unshift(part);
      if (unique(parts.join(' > '))) break;
    }
    while (parts.length > 1 && parts.join(' > ').length > 300) parts.shift();
    selector = parts.join(' > ');
  }
  const r = el.getBoundingClientRect();
  return {
    tag, role, kind, label: labelText, text, selector, sensitive: sensitive(el),
    rect: { x: r.left, y: r.top, width: r.width, height: r.height },
    viewport: { width: innerWidth, height: innerHeight },
  };
}`;

/**
 * 徽标（装一次，`globalThis.__baocutNotes`；页面换了文档要再装）。`set(list)` 给这一页的全部标注 `{noteId, number, selector}`；
 * `hide(bool)` 截图时藏起来；`picking(bool)` 选取模式里徽标不接鼠标（不挡选取）；`reveal(noteId)` 滚进视野并闪一下；
 * `rect(noteId)` 元素此刻的位置。点徽标调绑定 `NOTE_BINDING`，带 `{noteId, rect}`。
 */
export const NOTES_INSTALL = `/*baocut:notes-install*/ (() => {
  if (globalThis.__baocutNotes) return true;
  const BINDING = ${JSON.stringify(NOTE_BINDING)};
  let notes = [];
  let hidden = false;
  let picking = false;
  let host = null;
  let root = null;
  let layer = null;
  const nodes = new Map();
  const important = (el, styles) => { for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, v, 'important'); };
  const ensureHost = () => {
    if (host && host.isConnected) return;
    if (!host) {
      host = document.createElement('baocut-notes');
      host.setAttribute('aria-hidden', 'true');
      important(host, { all: 'initial', position: 'fixed', left: '0', top: '0', width: '0', height: '0', overflow: 'visible', 'pointer-events': 'none', 'z-index': '2147483647', display: 'block' });
      root = host.attachShadow({ mode: 'closed' });
      const style = document.createElement('style');
      style.textContent = [
        '.o{position:fixed;box-sizing:border-box;border:2px solid #f59e0b;border-radius:3px;pointer-events:none;}',
        '.o.flash{animation:f 0.9s ease-out 2;}',
        '@keyframes f{0%{box-shadow:0 0 0 0 rgba(245,158,11,.9);}100%{box-shadow:0 0 0 12px rgba(245,158,11,0);}}',
        '.b{position:fixed;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#f59e0b;color:#fff;',
        'font:600 12px/20px -apple-system,system-ui,sans-serif;text-align:center;cursor:pointer;pointer-events:auto;box-shadow:0 1px 3px rgba(0,0,0,.35);user-select:none;}',
        '.picking .b{pointer-events:none;}',
        '.hidden{display:none;}',
      ].join('');
      root.appendChild(style);
      layer = document.createElement('div');
      root.appendChild(layer);
    }
    (document.documentElement || document).appendChild(host);
  };
  const find = (selector) => { try { return document.querySelector(selector); } catch (e) { return null; } };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; };
  const place = () => {
    if (!layer) return;
    layer.className = (hidden ? 'hidden ' : '') + (picking ? 'picking' : '');
    for (const note of notes) {
      const pair = nodes.get(note.noteId);
      if (!pair) continue;
      const el = find(note.selector);
      const r = el ? el.getBoundingClientRect() : null;
      const shown = Boolean(r && (r.width > 0 || r.height > 0));
      pair.outline.style.display = shown ? '' : 'none';
      pair.badge.style.display = shown ? '' : 'none';
      if (!shown) continue;
      Object.assign(pair.outline.style, { left: r.left - 2 + 'px', top: r.top - 2 + 'px', width: r.width + 4 + 'px', height: r.height + 4 + 'px' });
      Object.assign(pair.badge.style, { left: Math.max(0, r.left - 10) + 'px', top: Math.max(0, r.top - 10) + 'px' });
    }
  };
  let queued = false;
  const schedule = () => {
    if (queued) return;
    queued = true;
    setTimeout(() => { queued = false; place(); }, 16);
  };
  const build = () => {
    ensureHost();
    layer.textContent = '';
    nodes.clear();
    for (const note of notes) {
      const outline = document.createElement('div');
      outline.className = 'o';
      const badge = document.createElement('div');
      badge.className = 'b';
      badge.textContent = String(note.number);
      const stop = (e) => { e.preventDefault(); e.stopPropagation(); };
      badge.addEventListener('pointerdown', stop);
      badge.addEventListener('mousedown', stop);
      badge.addEventListener('click', (e) => {
        stop(e);
        if (!e.isTrusted || hidden || picking) return;
        const call = globalThis[BINDING];
        const el = find(note.selector);
        if (typeof call === 'function' && el) call(JSON.stringify({ noteId: note.noteId, rect: rectOf(el) }));
      });
      layer.appendChild(outline);
      layer.appendChild(badge);
      nodes.set(note.noteId, { outline, badge });
    }
    place();
  };
  addEventListener('scroll', schedule, { capture: true, passive: true });
  addEventListener('resize', schedule, { passive: true });
  if (typeof ResizeObserver === 'function' && document.documentElement) new ResizeObserver(schedule).observe(document.documentElement);
  if (typeof MutationObserver === 'function' && document.documentElement) {
    new MutationObserver((records) => {
      // Our own nodes live in a closed shadow root, so these records are the page's own changes.
      if (records.some((r) => r.target !== host)) schedule();
    }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: false });
  }
  // Late layout, lazy content, re-attaching a host the page removed.
  setInterval(() => { if (notes.length) { ensureHost(); place(); } }, 500);
  globalThis.__baocutNotes = {
    set(list) { notes = Array.isArray(list) ? list : []; if (notes.length || host) build(); return true; },
    hide(value) { hidden = Boolean(value); place(); return true; },
    picking(value) { picking = Boolean(value); place(); return true; },
    list() {
      return notes.map((n) => {
        const pair = nodes.get(n.noteId);
        return { noteId: n.noteId, number: pair ? pair.badge.textContent : '', shown: Boolean(pair && pair.badge.style.display !== 'none' && !hidden), rect: pair ? { x: parseFloat(pair.badge.style.left) || 0, y: parseFloat(pair.badge.style.top) || 0 } : null };
      });
    },
    rect(noteId) { const n = notes.find((x) => x.noteId === noteId); const el = n && find(n.selector); return el ? rectOf(el) : null; },
    reveal(noteId) {
      const n = notes.find((x) => x.noteId === noteId);
      const el = n && find(n.selector);
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      place();
      const pair = nodes.get(noteId);
      if (pair) { pair.outline.classList.remove('flash'); void pair.outline.offsetWidth; pair.outline.classList.add('flash'); }
      return true;
    },
  };
  return true;
})()`;

// i18n-ignore-end
