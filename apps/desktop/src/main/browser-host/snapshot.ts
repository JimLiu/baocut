import { BROWSER_LIMITS } from '@baocut/protocol';
import { isSensitiveAutocomplete } from './actions.ts';

/**
 * 元素快照（docs/design/browser/browser-design.md §6「元素快照」）：CDP 的无障碍树 → 缩进文本，加上「编号 → 节点 + 指纹」的表。
 * 纯逻辑，不碰 Electron 与 CDP 连接。
 *
 * - 去掉被忽略的节点；没名字的 `generic` / `none` 只是包装，不占一行，孩子照常往下排。
 * - 只给看得见、可用、可交互的角色编号，上限 2 000 个；`interactive` 模式只列可交互的元素（加上标题与地标给出上下文），
 *   缩进最多 6 层，更深的按第 6 层排；`full` 模式列全部。
 * - 状态写在行里：`checked`、`expanded` / `collapsed`、`selected`、`disabled`、标题的 `level`。
 * - 密码框、`autocomplete` 是 `cc-*`、`one-time-code`、`current-password`、`new-password` 的输入框不写 `value`。
 * - 文本到了字符上限就停下，末尾写一行说明；被截掉的元素不编号。
 * - 编号按节点（`backendDOMNodeId`）稳定：同一个页面上再取快照，同一个元素还是同一个编号。指纹（角色、名字、标签名、`type`）
 *   用来在用编号时核对元素还是不是原来那个；输入框的值不进指纹。
 */

/** CDP `Accessibility.AXValue` 里用得到的部分。 */
export interface AXValue {
  type?: string;
  value?: unknown;
}

/** CDP `Accessibility.AXNode` 里用得到的部分。 */
export interface AXNode {
  nodeId: string;
  ignored?: boolean;
  role?: AXValue;
  name?: AXValue;
  value?: AXValue;
  properties?: { name: string; value: AXValue }[];
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
}

/** CDP `DOM.Node` 里用得到的部分（`DOM.getDocument { depth: -1, pierce: true }`）。 */
export interface DomNode {
  backendNodeId: number;
  nodeType?: number;
  nodeName?: string;
  localName?: string;
  attributes?: string[];
  frameId?: string;
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
}

/** 一个元素在 DOM 里的事实：标签名、`type`、`autocomplete`，框架元素的框架 ID。 */
export interface DomFacts {
  tag: string;
  type?: string;
  autocomplete?: string;
  frameId?: string;
}

/** 编号的指纹（§6）：用编号时核对它。 */
export interface Fingerprint {
  role: string;
  name: string;
  tag: string;
  type: string;
}

export interface RefEntry {
  backendNodeId: number;
  fingerprint: Fingerprint;
}

/** 把整棵 DOM（含 shadow DOM 与同进程的子框架文档）摊成「backendNodeId → 事实」。 */
export function domFacts(root: DomNode | undefined): Map<number, DomFacts> {
  const facts = new Map<number, DomFacts>();
  const stack: DomNode[] = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.nodeType === undefined || node.nodeType === 1) {
      const attrs = node.attributes ?? [];
      const attr = (key: string): string | undefined => {
        for (let i = 0; i + 1 < attrs.length; i += 2) if (attrs[i]!.toLowerCase() === key) return attrs[i + 1];
        return undefined;
      };
      const tag = (node.localName || node.nodeName || '').toLowerCase();
      const type = attr('type')?.toLowerCase();
      const autocomplete = attr('autocomplete')?.toLowerCase();
      facts.set(node.backendNodeId, {
        tag,
        ...(type ? { type } : {}),
        ...(autocomplete ? { autocomplete } : {}),
        ...(node.frameId && (tag === 'iframe' || tag === 'frame') ? { frameId: node.frameId } : {}),
      });
    }
    if (node.children) stack.push(...node.children);
    if (node.shadowRoots) stack.push(...node.shadowRoots);
    if (node.contentDocument) stack.push(node.contentDocument);
  }
  return facts;
}

/** 输入框是不是敏感的（§6、§8）：密码框，`autocomplete` 是卡号一类（`cc-*`）、一次性验证码、密码的。快照里不写它的值。 */
export function isSensitiveField(facts: DomFacts | undefined): boolean {
  if (!facts) return false;
  if (facts.type === 'password') return true;
  return isSensitiveAutocomplete(facts.autocomplete);
}

/** 可交互的角色（小写比较）：能点、能输入、能选、能展开的。 */
const INTERACTIVE = new Set([
  'link',
  'button',
  'togglebutton',
  'popupbutton',
  'textbox',
  'textfield',
  'searchbox',
  'checkbox',
  'radio',
  'switch',
  'combobox',
  'comboboxselect',
  'comboboxmenubutton',
  'listbox',
  'option',
  'listboxoption',
  'menulistoption',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'tab',
  'slider',
  'spinbutton',
  'treeitem',
  'disclosuretriangle',
  'colorwell',
  'date',
  'datetime',
  'inputtime',
]);

/** `interactive` 模式里给上下文的角色：标题与地标，以及子框架（带 `frame=` 才能指定它）。 */
const CONTEXT = new Set(['heading', 'main', 'navigation', 'banner', 'contentinfo', 'complementary', 'form', 'search', 'dialog', 'alertdialog', 'iframe']);
/** 只是包装、自己不占一行的角色（没有名字时）。 */
const WRAPPERS = new Set(['generic', 'none', 'presentation', 'group', 'section', 'div', 'paragraph', 'list', 'listitem', 'unknown']);
/** 不进快照的角色。 */
const SKIPPED = new Set(['inlinetextbox', 'linebreak']);

export function isInteractiveRole(role: string): boolean {
  return INTERACTIVE.has(role.toLowerCase());
}

/** 编号表（每个标签一张）。主框架导航、调试器分离时清空。 */
export class RefTable {
  readonly #byRef = new Map<string, RefEntry>();
  readonly #byNode = new Map<number, string>();
  #next = 0;

  /** 这个节点的编号：见过的沿用，没见过的新给一个；指纹更新为这次的。 */
  assign(backendNodeId: number, fingerprint: Fingerprint): string {
    let ref = this.#byNode.get(backendNodeId);
    if (!ref) {
      ref = `e${++this.#next}`;
      this.#byNode.set(backendNodeId, ref);
    }
    this.#byRef.set(ref, { backendNodeId, fingerprint });
    return ref;
  }

  get(ref: string): RefEntry | undefined {
    return this.#byRef.get(ref);
  }

  get size(): number {
    return this.#byRef.size;
  }

  clear(): void {
    this.#byRef.clear();
    this.#byNode.clear();
    this.#next = 0;
  }
}

/** 编号表太大时整张重来（长时间停在一个无限滚动的页面上）。 */
const MAX_TABLE = 20_000;

export interface SnapshotOptions {
  mode: 'interactive' | 'full';
  /** 最多编几个号（§6：2 000）。 */
  maxRefs?: number;
  /** 文本的字符上限；缺省按模式取 `BROWSER_LIMITS.snapshotChars`。 */
  maxChars?: number;
  /** 缩进的最大层数；缺省 `interactive` 6 层、`full` 不限。 */
  maxDepth?: number;
}

export interface SnapshotText {
  text: string;
  truncated: boolean;
  /** 这次编了几个号。 */
  refs: number;
}

const str = (value: AXValue | undefined): string => (value && value.value !== undefined && value.value !== null ? String(value.value) : '');

function prop(node: AXNode, name: string): unknown {
  return node.properties?.find((p) => p.name === name)?.value?.value;
}

/** 名字与值写进一行：压成一行、截短、转义引号。 */
export function quote(text: string, max = 100): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  const cut = flat.length > max ? `${flat.slice(0, max)}…` : flat;
  return JSON.stringify(cut);
}

/** 行尾的状态。 */
function states(node: AXNode, role: string): string[] {
  const out: string[] = [];
  const checked = prop(node, 'checked');
  if (checked === true || checked === 'true') out.push('checked');
  else if (checked === 'mixed') out.push('mixed');
  const pressed = prop(node, 'pressed');
  if (pressed === true || pressed === 'true') out.push('pressed');
  const expanded = prop(node, 'expanded');
  if (expanded === true || expanded === 'true') out.push('expanded');
  else if (expanded === false || expanded === 'false') out.push('collapsed');
  const selected = prop(node, 'selected');
  if (selected === true || selected === 'true') out.push('selected');
  if (isDisabled(node)) out.push('disabled');
  const level = prop(node, 'level');
  if (role === 'heading' && (typeof level === 'number' || typeof level === 'string') && String(level) !== '') out.push(`level=${level}`);
  return out;
}

function isDisabled(node: AXNode): boolean {
  const disabled = prop(node, 'disabled');
  return disabled === true || disabled === 'true';
}

function isHidden(node: AXNode): boolean {
  const hidden = prop(node, 'hidden');
  return hidden === true || hidden === 'true';
}

/**
 * 无障碍树 → 缩进文本。`facts` 是 `domFacts` 的结果，`refs` 是这个标签的编号表（本次编的号写进去）。
 * 根是没有 `parentId` 的那个节点（取子框架的树时是那个框架的文档）。
 */
export function renderSnapshot(nodes: readonly AXNode[], facts: ReadonlyMap<number, DomFacts>, refs: RefTable, options: SnapshotOptions): SnapshotText {
  const mode = options.mode;
  const maxRefs = options.maxRefs ?? 2_000;
  const maxChars = options.maxChars ?? BROWSER_LIMITS.snapshotChars[mode];
  const maxDepth = options.maxDepth ?? (mode === 'interactive' ? 6 : Number.POSITIVE_INFINITY);
  if (refs.size > MAX_TABLE) refs.clear();

  const byId = new Map<string, AXNode>();
  for (const node of nodes) byId.set(node.nodeId, node);
  const root = nodes.find((n) => !n.parentId || !byId.has(n.parentId)) ?? nodes[0];

  const lines: string[] = [];
  let used = 0;
  let numbered = 0;
  let truncated = false;
  const tail = '- [truncated: the page has more elements than one snapshot can hold; elements past this line have no ref]';
  const budget = Math.max(0, maxChars - tail.length - 1);

  const push = (line: string): boolean => {
    const cost = line.length + (lines.length > 0 ? 1 : 0);
    if (used + cost > budget) return false;
    lines.push(line);
    used += cost;
    return true;
  };

  // 深度优先、按文档顺序；用显式的栈，不怕很深的树。
  type Frame = { node: AXNode; depth: number; parentName: string };
  const stack: Frame[] = [];
  const children = (node: AXNode): AXNode[] => (node.childIds ?? []).map((id) => byId.get(id)).filter((n): n is AXNode => n !== undefined);
  if (root) {
    // 根（文档）自己不占一行。
    for (const child of children(root).reverse()) stack.push({ node: child, depth: 0, parentName: str(root.name) });
  }

  while (stack.length > 0 && !truncated) {
    const { node, depth, parentName } = stack.pop()!;
    const role = str(node.role);
    const roleKey = role.toLowerCase();
    const name = str(node.name);
    let childDepth = depth;
    let emitted = false;

    if (!node.ignored && !SKIPPED.has(roleKey) && !isHidden(node)) {
      const domFact = node.backendDOMNodeId !== undefined ? facts.get(node.backendDOMNodeId) : undefined;
      const interactive = isInteractiveRole(roleKey);
      let line: string | null = null;
      if (roleKey === 'statictext') {
        // 与上一层的名字相同的文字（链接、按钮自己的字）不重复写。
        if (mode === 'full' && name.trim() && name.trim() !== parentName.trim()) line = `- text ${quote(name, 200)}`;
      } else if (mode === 'full' ? !(WRAPPERS.has(roleKey) && !name.trim()) && roleKey !== 'rootwebarea' : interactive || CONTEXT.has(roleKey)) {
        const parts = [`- ${role || 'unknown'}`];
        if (name.trim()) parts.push(quote(name));
        if (interactive && !isDisabled(node) && node.backendDOMNodeId !== undefined && numbered < maxRefs) {
          const fingerprint: Fingerprint = { role, name, tag: domFact?.tag ?? '', type: domFact?.type ?? '' };
          parts.push(`[ref=${refs.assign(node.backendDOMNodeId, fingerprint)}]`);
          numbered++;
        } else if (interactive && !isDisabled(node) && numbered >= maxRefs) {
          truncated = true;
          break;
        }
        if (roleKey === 'iframe' && domFact?.frameId) parts.push(`[frame=${domFact.frameId}]`);
        parts.push(...states(node, roleKey));
        const value = str(node.value);
        if (value && interactive && !isSensitiveField(domFact) && !['link', 'button'].includes(roleKey)) parts.push(`value=${quote(value)}`);
        line = parts.join(' ');
      }
      if (line !== null) {
        const indent = '  '.repeat(Math.min(depth, maxDepth));
        if (!push(indent + line)) {
          truncated = true;
          break;
        }
        emitted = true;
      }
    }
    if (emitted) childDepth = depth + 1;
    const nextParentName = emitted || name.trim() ? name : parentName;
    for (const child of children(node).reverse()) stack.push({ node: child, depth: childDepth, parentName: nextParentName });
  }

  if (truncated) lines.push(tail);
  return { text: lines.join('\n'), truncated, refs: numbered };
}

/** 核对编号（§6）：单独取到的这个节点的无障碍信息与记下的指纹对得上。`node` 取不到、被忽略时为 false。 */
export function fingerprintMatches(entry: RefEntry, node: AXNode | undefined, facts: DomFacts | undefined): boolean {
  if (!node || node.ignored || isHidden(node)) return false;
  const fp = entry.fingerprint;
  return str(node.role) === fp.role && str(node.name) === fp.name && (facts?.tag ?? '') === fp.tag && (facts?.type ?? '') === fp.type;
}
