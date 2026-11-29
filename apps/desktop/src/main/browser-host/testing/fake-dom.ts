import type { PageFacts, ProbeResult } from '../actions.ts';
import type { FakePage } from './fake-tabs.ts';

/**
 * 假页面上的元素与 CDP：够 `facts` 与 `act` 用。页面函数按开头的 `/*baocut:名字*\/` 认，结果由元素的字段算出来。
 * 每个元素在主框架里（`frame` 写别的就是子框架里的）。
 */
export interface FakeElement {
  id: number;
  role: string;
  name: string;
  tag: string;
  type?: string;
  frame?: string;
  connected?: boolean;
  visible?: boolean;
  enabled?: boolean;
  editable?: boolean;
  /** 中心不在视口里；滚进视口（`scrollIntoView`）后变成真。 */
  offscreen?: boolean;
  rect?: { x: number; y: number; width: number; height: number };
  /** 每取一次样位置都变（动画中）。 */
  moving?: boolean;
  /** 中心的命中测试落到的节点（被盖住时写盖住它的那个）。 */
  hit?: number;
  /** 这些节点在它里面（命中测试落到它们也算）。 */
  descendants?: number[];
  value?: string;
  /** `contenteditable`。 */
  rich?: boolean;
  /** 拿不到焦点。 */
  unfocusable?: boolean;
  /** 页面把输入的值改掉（受控输入框不认）：给了就是回读到的值。 */
  overrideValue?: string;
  sensitive?: boolean;
  search?: boolean;
  expandable?: boolean;
  submits?: boolean;
  inForm?: boolean;
  href?: string;
  form?: PageFacts['form'];
  options?: { value: string; label: string; disabled?: boolean }[];
  multiple?: boolean;
  selected?: string[];
  onClick?: (count: number) => void;
  /** 文件输入框里的文件（`DOM.setFileInputFiles` 设，按路径的最后一段起名，大小是路径长度）。 */
  files?: { name: string; size: number }[];
  /** 设文件时 CDP 自己发了 `input` 与 `change`（Chromium 的行为）；假时宿主要补发。 */
  fileEvents?: boolean;
  /** 设文件时只留第一个（页面不收多个时的样子）。 */
  keepOneFile?: boolean;
}

export class FakeDom {
  readonly elements = new Map<number, FakeElement>();
  readonly frames = ['main'];
  /** 收到的鼠标事件。 */
  readonly mouse: Record<string, unknown>[] = [];
  /** 进 `Runtime.evaluate` 的表达式（主世界的为 `main`）。 */
  readonly evaluated: { expression: string; world: 'main' | 'isolated' }[] = [];
  readonly restored: string[] = [];
  focused: number | null = null;
  interceptFileChooser: boolean[] = [];
  /** `DOM.setFileInputFiles` 收到的（节点与路径）。 */
  readonly fileSets: { backendNodeId: number; files: string[] }[] = [];
  /** 上传后宿主补发的事件。 */
  readonly dispatched: string[] = [];
  #fileEventsFired = false;
  readonly page: FakePage;
  #probeCount = 0;
  /** 有一条命令永远不回答（测试取消与超时）。 */
  hang: string | null = null;
  /** 点击（松开鼠标）时调：测试在这里弹对话框、开选文件。 */
  onMouse: (params: Record<string, unknown>) => void | Promise<void> = () => {};

  constructor(page: FakePage, elements: FakeElement[]) {
    this.page = page;
    for (const el of elements) this.elements.set(el.id, { connected: true, visible: true, enabled: true, rect: { x: 10, y: 20, width: 100, height: 40 }, ...el });
    page.onInsertText = (text) => {
      const el = this.focused !== null ? this.elements.get(this.focused) : undefined;
      if (el) el.value = (el.value ?? '') + text;
    };
    page.debugger.handler = (method, params) => this.handle(method, params);
  }

  el(id: number): FakeElement {
    const el = this.elements.get(id);
    if (!el) throw new Error(`no element ${id}`);
    return el;
  }

  /** 像真的调试器那样报一条事件。 */
  emit(method: string, params: Record<string, unknown>): void {
    this.page.debugger.emit('message', {}, method, params);
  }

  #object(id: number, world: string): string {
    return `obj:${world}:${id}`;
  }

  #parse(objectId: unknown): { id: number; world: string } {
    const [, world, id] = String(objectId).split(':');
    return { id: Number(id), world: world ?? '' };
  }

  async handle(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.hang === method) return new Promise(() => {});
    switch (method) {
      case 'DOM.getDocument':
        return {
          root: {
            backendNodeId: 1,
            nodeType: 9,
            children: [...this.elements.values()].map((el) => ({ backendNodeId: el.id, nodeType: 1, localName: el.tag, attributes: el.type ? ['type', el.type] : [] })),
          },
        };
      case 'Accessibility.getFullAXTree': {
        const els = [...this.elements.values()].filter((el) => el.connected !== false);
        return {
          nodes: [
            { nodeId: 'root', role: { value: 'RootWebArea' }, name: { value: 'Page' }, childIds: els.map((el) => `n${el.id}`), backendDOMNodeId: 1 },
            ...els.map((el) => ({ nodeId: `n${el.id}`, role: { value: el.role }, name: { value: el.name }, parentId: 'root', backendDOMNodeId: el.id })),
          ],
        };
      }
      case 'Accessibility.getPartialAXTree': {
        const el = this.elements.get(Number(params.backendNodeId));
        if (!el || el.connected === false) throw new Error('No node with given id found');
        return { nodes: [{ nodeId: `n${el.id}`, role: { value: el.role }, name: { value: el.name }, backendDOMNodeId: el.id }] };
      }
      case 'DOM.describeNode': {
        if (params.objectId !== undefined) {
          const { id } = this.#parse(params.objectId);
          return { node: { backendNodeId: id, nodeType: 1, localName: this.el(id).tag, attributes: [] } };
        }
        const el = this.elements.get(Number(params.backendNodeId));
        if (!el || el.connected === false) throw new Error('No node with given id found');
        return { node: { backendNodeId: el.id, nodeType: 1, localName: el.tag, attributes: el.type ? ['type', el.type] : [] } };
      }
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: this.frames[0] }, childFrames: this.frames.slice(1).map((id) => ({ frame: { id } })) } };
      case 'Page.createIsolatedWorld':
        return { executionContextId: this.frames.indexOf(String(params.frameId)) + 100 };
      case 'DOM.resolveNode': {
        const el = this.elements.get(Number(params.backendNodeId));
        if (!el) throw new Error('No node with given id found');
        const frame = this.frames[Number(params.executionContextId) - 100] ?? 'main';
        return { object: { objectId: this.#object(el.id, frame) } };
      }
      case 'Runtime.callFunctionOn':
        return this.#callFunction(params);
      case 'Runtime.evaluate': {
        const expression = String(params.expression);
        this.evaluated.push({ expression, world: params.contextId === undefined ? 'main' : 'isolated' });
        if (expression.includes('baocut:active')) {
          return this.focused === null ? { result: { type: 'object', subtype: 'null' } } : { result: { type: 'object', objectId: this.#object(this.focused, 'main') } };
        }
        if (expression.includes('baocut:accept-confirm')) return { result: { type: 'function', objectId: 'restore:confirm' } };
        return { result: {} };
      }
      case 'DOM.getContentQuads': {
        const el = this.el(Number(params.backendNodeId));
        let r = el.rect!;
        if (el.moving) {
          r = { ...r, x: r.x + ++this.#probeCount };
          el.rect = r;
        }
        return { quads: [[r.x, r.y, r.x + r.width, r.y, r.x + r.width, r.y + r.height, r.x, r.y + r.height]] };
      }
      case 'DOM.getNodeForLocation': {
        for (const el of this.elements.values()) {
          const r = el.rect!;
          const x = Number(params.x);
          const y = Number(params.y);
          if (el.connected !== false && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return { backendNodeId: el.hit ?? el.id };
        }
        throw new Error('No node found at given location');
      }
      case 'Input.dispatchMouseEvent': {
        this.mouse.push(params);
        if (params.type === 'mousePressed') {
          const target = this.#at(Number(params.x), Number(params.y));
          if (target && !target.unfocusable) this.focused = target.id;
        }
        await this.onMouse(params);
        if (params.type === 'mouseReleased') this.#at(Number(params.x), Number(params.y))?.onClick?.(Number(params.clickCount));
        return {};
      }
      case 'DOM.setFileInputFiles': {
        const files = (params.files as string[]) ?? [];
        const id = Number(params.backendNodeId);
        this.fileSets.push({ backendNodeId: id, files });
        const el = this.el(id);
        const picked = el.keepOneFile ? files.slice(0, 1) : files;
        el.files = picked.map((f) => ({ name: f.split('/').pop() ?? f, size: f.length }));
        this.#fileEventsFired = el.fileEvents !== false;
        return {};
      }
      case 'Page.setInterceptFileChooserDialog':
        this.interceptFileChooser.push(Boolean(params.enabled));
        return {};
      case 'Page.getLayoutMetrics':
        return { cssLayoutViewport: { clientWidth: 800, clientHeight: 600 }, cssVisualViewport: { pageX: 0, pageY: 0 } };
      default:
        return {};
    }
  }

  #at(x: number, y: number): FakeElement | undefined {
    for (const el of this.elements.values()) {
      const r = el.rect!;
      if (el.connected !== false && x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return this.elements.get(el.hit ?? el.id);
    }
    return undefined;
  }

  #callFunction(params: Record<string, unknown>): unknown {
    const fn = String(params.functionDeclaration);
    if (String(params.objectId).startsWith('restore:')) {
      this.restored.push(String(params.objectId));
      return { result: {} };
    }
    const { id, world } = this.#parse(params.objectId);
    const el = this.el(id);
    const args = (params.arguments as { value?: unknown; objectId?: string }[] | undefined) ?? [];
    const value = (v: unknown) => ({ result: { type: typeof v, value: v } });
    if (fn.includes('this.ownerDocument === document')) return value((el.frame ?? 'main') === world);
    const name = /\/\*baocut:([a-z-]+)\*\//.exec(fn)?.[1];
    switch (name) {
      case 'probe': {
        if (el.connected === false) return value({ connected: false } satisfies ProbeResult);
        return value({ connected: true, visible: el.visible !== false, enabled: el.enabled !== false, editable: el.editable ?? false, inView: !el.offscreen, rect: el.rect } satisfies ProbeResult);
      }
      case 'scroll-into-view':
        el.offscreen = false;
        return value(true);
      case 'contains': {
        const hit = this.#parse(args[0]?.objectId).id;
        return value(hit === el.id || (el.descendants ?? []).includes(hit));
      }
      case 'facts':
        return value({
          tag: el.tag,
          ...(el.type ? { type: el.type } : {}),
          ...(el.href ? { href: el.href } : {}),
          inForm: el.inForm ?? false,
          submits: el.submits ?? false,
          editable: el.editable ?? false,
          sensitive: el.sensitive ?? false,
          disabled: el.enabled === false,
          ...(el.search ? { search: true } : {}),
          ...(el.expandable ? { expandable: true } : {}),
          ...(el.form ? { form: el.form } : {}),
        } satisfies PageFacts);
      case 'focus-end':
      case 'focus':
        if (!el.unfocusable) this.focused = el.id;
        return value(name === 'focus' ? true : { focused: this.focused === el.id, value: el.value ?? '', text: Boolean(el.rich) });
      case 'read-value':
        return value({ value: el.overrideValue ?? el.value ?? '', text: Boolean(el.rich) });
      case 'fill':
        el.value = String(args[0]?.value ?? '');
        this.focused = el.id;
        return value({ value: el.overrideValue ?? el.value });
      case 'select-all-text':
        el.value = '';
        this.focused = el.id;
        return value(true);
      case 'select': {
        if (el.tag !== 'select') return value({ ok: false, reason: 'not-select' });
        const wanted = (args[0]?.value as string[]) ?? [];
        if (!el.multiple && wanted.length !== 1) return value({ ok: false, reason: 'single' });
        const picked: string[] = [];
        for (const want of wanted) {
          const hit = el.options?.find((o) => o.value === want) ?? el.options?.find((o) => o.label === want);
          if (!hit) return value({ ok: false, reason: 'missing', value: want });
          if (hit.disabled) return value({ ok: false, reason: 'disabled-option', value: want });
          picked.push(hit.value);
        }
        el.selected = picked;
        return value({ ok: true, selected: picked });
      }
      case 'upload-before': {
        const type = el.tag === 'input' ? (el.type ?? 'text') : '';
        if (el.tag !== 'input' || type !== 'file') return value({ file: false, tag: el.tag, type });
        this.#fileEventsFired = false;
        return value({ file: true, tag: 'input', type, disabled: el.enabled === false, multiple: Boolean(el.multiple) });
      }
      case 'upload-after': {
        const dispatched = this.#fileEventsFired ? [] : ['input', 'change'];
        this.dispatched.push(...dispatched);
        return value({ files: el.files ?? [], dispatched });
      }
      default:
        throw new Error(`Unexpected page function: ${fn.slice(0, 60)}`);
    }
  }
}
