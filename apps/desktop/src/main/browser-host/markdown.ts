/**
 * 正文转 Markdown（内置浏览器设计 §6「正文提取与转 Markdown」）：宿主在自己的隔离环境里跑这段脚本，不引页面的脚本。
 *
 * - 正文在哪：`main`、`[role=main]`、`article` 里第一个看得见的；没有，或它的文字不足 200 字符，就是 `body`，去掉导航、页眉页脚、
 *   侧栏（标签名与对应的 landmark 角色）。
 * - 转什么：标题层级、链接（只给 `http(s)` 的绝对地址，别的只留文字）、列表（嵌套、有序的起始号）、引用、代码块（带
 *   `language-*` 的语言）与行内代码、表格（第一行当表头；套着表格的表格当版式，按段落展开）、图片的替代文字、换行与段落。
 * - 不进的：脚本、样式、模板、`hidden`、`aria-hidden="true"`、`display: none`、`visibility: hidden` 的部分，表单控件（它们的
 *   值不交出去）。
 * - 有上限：最多走 `MAX_NODES` 个节点、`MAX_DEPTH` 层（再深的只取文字），输出到 `MAX_CHARS` 字符为止，截了带 `truncated`。
 *
 * 脚本是字符串（`String.raw`）：在页面里跑，不能引这里的任何东西。里面不用反引号与 `${`，上限写成 `__MAX_NODES__` 这样的占位；注释写英文（i18n 扫描看字符串）。
 */

/** 节点、层数与字符的上限。字符上限与 `read` 的纯文本一样（分页在 Runtime）。 */
export const MARKDOWN_LIMITS = { maxNodes: 50_000, maxDepth: 80, maxChars: 1_000_000 } as const;

export interface MarkdownResult {
  text: string;
  truncated: boolean;
  /** 用的是哪个根：`main`、`article`……或 `body`（测试与排查用）。 */
  root: string;
}

const SCRIPT_BODY = String.raw`
  const doc = document;
  const body = doc.body;
  if (!body) return { text: '', truncated: false, root: 'none' };
  const view = doc.defaultView || window;
  const SKIP = new Set(['script', 'style', 'noscript', 'template', 'head', 'meta', 'link', 'iframe', 'frame', 'frameset', 'object', 'embed', 'canvas', 'svg', 'math', 'audio', 'video', 'map', 'input', 'select', 'textarea', 'button', 'option', 'optgroup', 'datalist', 'output', 'progress', 'meter', 'dialog']);
  const CHROME = new Set(['nav', 'header', 'footer', 'aside']);
  const CHROME_ROLES = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search']);
  const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'body', 'center', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul', 'caption']);
  const BT = '\x60';
  let nodes = 0;
  let chars = 0;
  let truncated = false;
  const tagOf = (el) => String(el.localName || el.nodeName || '').toLowerCase();
  const roleOf = (el) => String((el.getAttribute && el.getAttribute('role')) || '').toLowerCase().trim();
  const hidden = (el) => {
    if (el.hidden || (el.getAttribute && el.getAttribute('aria-hidden') === 'true')) return true;
    let style = null;
    try {
      style = view.getComputedStyle(el);
    } catch (e) {
      style = null;
    }
    return Boolean(style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse'));
  };
  const textLen = (el) => String((el && (el.innerText || el.textContent)) || '').trim().length;
  let root = null;
  let rootName = 'body';
  for (const sel of ['main', '[role="main"]', 'article']) {
    const found = Array.from(doc.querySelectorAll(sel)).find((el) => !hidden(el));
    if (found) {
      root = found;
      rootName = sel === '[role="main"]' ? 'role=main' : sel;
      break;
    }
  }
  if (!root || textLen(root) < 200) {
    root = body;
    rootName = 'body';
  }
  const dropChrome = root === body;
  const skipped = (el) => {
    const tag = tagOf(el);
    if (SKIP.has(tag)) return true;
    if (dropChrome && (CHROME.has(tag) || CHROME_ROLES.has(roleOf(el)))) return true;
    return hidden(el);
  };
  const budget = () => {
    if (truncated) return false;
    if (++nodes > __MAX_NODES__ || chars > __MAX_CHARS__) {
      truncated = true;
      return false;
    }
    return true;
  };
  const flat = (s) => String(s).replace(/[ \t\n\r\f ]+/g, ' ');
  const httpUrl = (a) => {
    try {
      const u = new URL(a.getAttribute('href') || '', doc.baseURI);
      return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
    } catch (e) {
      return '';
    }
  };
  const fence = (code) => {
    let n = 3;
    const runs = code.match(/\x60+/g) || [];
    for (const r of runs) if (r.length >= n) n = r.length + 1;
    return BT.repeat(n);
  };

  // Inline content of an element (block children are flattened into the same line).
  const inline = (node, depth) => {
    let out = '';
    for (const child of Array.from(node.childNodes || [])) {
      if (!budget()) break;
      if (child.nodeType === 3) {
        out += flat(child.nodeValue || '');
        continue;
      }
      if (child.nodeType !== 1 || skipped(child)) continue;
      out += inlineEl(child, depth + 1);
    }
    return out;
  };
  const inlineEl = (el, depth) => {
    const tag = tagOf(el);
    if (depth > __MAX_DEPTH__) return flat(el.textContent || '');
    if (tag === 'br') return '\n';
    if (tag === 'img') {
      const alt = flat(el.getAttribute('alt') || '').trim();
      return alt ? alt : '';
    }
    if (tag === 'code' || tag === 'kbd' || tag === 'samp' || tag === 'tt') {
      const code = flat(el.textContent || '');
      if (!code.trim()) return code;
      const tick = code.includes(BT) ? BT + BT : BT;
      return tick + (code.startsWith(BT) ? ' ' : '') + code + (code.endsWith(BT) ? ' ' : '') + tick;
    }
    const inner = inline(el, depth);
    if (tag === 'a') {
      const url = httpUrl(el);
      const text = inner.replace(/\s+/g, ' ').trim();
      if (!url) return inner;
      if (!text) return '';
      return '[' + text.replace(/([\[\]])/g, '\\$1') + '](' + url.replace(/[()]/g, (c) => encodeURIComponent(c)) + ')';
    }
    if (tag === 'strong' || tag === 'b') return wrap(inner, '**');
    if (tag === 'em' || tag === 'i') return wrap(inner, '*');
    if (tag === 'del' || tag === 's' || tag === 'strike') return wrap(inner, '~~');
    if (BLOCK.has(tag)) return ' ' + inner + ' ';
    return inner;
  };
  const wrap = (inner, mark) => {
    const t = inner.trim();
    if (!t) return inner;
    const lead = inner.startsWith(' ') ? ' ' : '';
    const tail = inner.endsWith(' ') ? ' ' : '';
    return lead + mark + t + mark + tail;
  };
  // A paragraph's inline text: collapse spaces, keep the line breaks of <br>.
  const tidy = (s) => s.split('\n').map((line) => line.replace(/ +/g, ' ').trim()).filter((line, i, all) => line || (i > 0 && i < all.length - 1)).join('\n').replace(/\n{2,}/g, '\n').trim();

  // Block content: an array of Markdown blocks.
  const blocks = (node, depth) => {
    const out = [];
    let buffer = '';
    const flush = () => {
      const text = tidy(buffer);
      buffer = '';
      if (text) {
        out.push(text);
        chars += text.length;
      }
    };
    for (const child of Array.from(node.childNodes || [])) {
      if (!budget()) break;
      if (child.nodeType === 3) {
        buffer += flat(child.nodeValue || '');
        continue;
      }
      if (child.nodeType !== 1 || skipped(child)) continue;
      const tag = tagOf(child);
      if (!BLOCK.has(tag) || depth > __MAX_DEPTH__) {
        buffer += inlineEl(child, depth + 1);
        continue;
      }
      flush();
      for (const b of block(child, tag, depth + 1)) {
        out.push(b);
        chars += b.length;
      }
    }
    flush();
    return out;
  };

  const indent = (text, pad) => text.split('\n').map((line) => (line ? pad + line : line)).join('\n');

  const list = (el, ordered, depth) => {
    const items = [];
    let n = Number.parseInt(el.getAttribute('start') || '1', 10);
    if (!Number.isFinite(n)) n = 1;
    for (const li of Array.from(el.children || [])) {
      if (!budget()) break;
      const tag = tagOf(li);
      if (tag === 'ul' || tag === 'ol') {
        const nested = list(li, tag === 'ol', depth + 1);
        if (nested) items.push(indent(nested, '  '));
        continue;
      }
      if (tag !== 'li' || skipped(li)) continue;
      const marker = ordered ? n++ + '. ' : '- ';
      const parts = blocks(li, depth + 1);
      if (!parts.length) continue;
      const pad = ' '.repeat(marker.length);
      const [first, ...rest] = parts;
      let item = marker + indent(first, pad).slice(pad.length);
      for (const part of rest) item += '\n' + indent(part, pad);
      items.push(item);
    }
    return items.join('\n');
  };

  const cell = (td, depth) => tidy(inline(td, depth)).replace(/\n/g, ' ').replace(/\|/g, '\\|');

  const table = (el, depth) => {
    // Tables that hold tables are layout: read their cells as paragraphs.
    if (el.querySelector('table')) {
      const out = [];
      for (const td of Array.from(el.querySelectorAll('td, th'))) {
        if (!budget()) break;
        if (td.closest('table') !== el || skipped(td)) continue;
        out.push(...blocks(td, depth + 1));
      }
      return out;
    }
    const rows = [];
    let caption = '';
    for (const row of Array.from(el.querySelectorAll('tr'))) {
      if (!budget()) break;
      if (row.closest('table') !== el || skipped(row)) continue;
      const cells = Array.from(row.children || []).filter((c) => (tagOf(c) === 'td' || tagOf(c) === 'th') && !skipped(c));
      if (cells.length) rows.push(cells.map((c) => cell(c, depth + 1)));
    }
    const cap = el.querySelector('caption');
    if (cap && cap.closest('table') === el && !skipped(cap)) caption = tidy(inline(cap, depth + 1));
    if (!rows.length) return caption ? [caption] : [];
    const width = Math.max(...rows.map((r) => r.length));
    const line = (r) => '| ' + Array.from({ length: width }, (_, i) => r[i] || '').join(' | ') + ' |';
    const out = [line(rows[0]), '| ' + Array.from({ length: width }, () => '---').join(' | ') + ' |', ...rows.slice(1).map(line)];
    return caption ? [caption, out.join('\n')] : [out.join('\n')];
  };

  const block = (el, tag, depth) => {
    const h = /^h([1-6])$/.exec(tag);
    if (h) {
      const text = tidy(inline(el, depth)).replace(/\n/g, ' ');
      return text ? ['#'.repeat(Number(h[1])) + ' ' + text] : [];
    }
    if (tag === 'hr') return ['---'];
    if (tag === 'ul' || tag === 'ol' || tag === 'menu' || tag === 'dir') {
      const text = list(el, tag === 'ol', depth);
      return text ? [text] : [];
    }
    if (tag === 'pre') {
      const code = String(el.textContent || '').replace(/\n+$/, '');
      if (!code.trim()) return [];
      const holder = el.querySelector('code') || el;
      const lang = (/(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(String(holder.className || '')) || [])[1] || '';
      const f = fence(code);
      return [f + lang + '\n' + code + '\n' + f];
    }
    if (tag === 'blockquote') {
      const inner = blocks(el, depth).join('\n\n');
      return inner ? [inner.split('\n').map((line) => (line ? '> ' + line : '>')).join('\n')] : [];
    }
    if (tag === 'table') return table(el, depth);
    if (tag === 'dt') {
      const text = tidy(inline(el, depth));
      return text ? ['**' + text + '**'] : [];
    }
    return blocks(el, depth);
  };

  let text = blocks(root, 0).join('\n\n');
  if (text.length > __MAX_CHARS__) {
    text = text.slice(0, __MAX_CHARS__);
    truncated = true;
  }
  return { text, truncated, root: rootName };
`;

/** 换上上限，得到一段在页面里跑的表达式（`executeJavaScriptInIsolatedWorld` 的代码）。 */
export function markdownScript(limits: { maxNodes: number; maxDepth: number; maxChars: number } = MARKDOWN_LIMITS): string {
  const body = SCRIPT_BODY.replaceAll('__MAX_NODES__', String(limits.maxNodes)).replaceAll('__MAX_DEPTH__', String(limits.maxDepth)).replaceAll('__MAX_CHARS__', String(limits.maxChars));
  return `/*baocut:markdown*/ (() => {${body}})()`;
}

export const MARKDOWN_SCRIPT = markdownScript();
