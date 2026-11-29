import type { PageContents, TabHost } from './automation.ts';
import { FN_PICK_INFO, NOTES_INSTALL, NOTES_WORLD, NOTE_BINDING, PICK_LIMITS, cropRect, fitSide, parseRect, pickFields, samePage, type NoteAnchor, type PickInfo, type PickKind, type Rect } from './annotate.ts';
import { captureFrame, frameWithFallback, type CaptureOptions, type FrameImage, type SerialQueue } from './capture.ts';

/**
 * 网页标注的宿主一侧（docs/design/browser/browser-design.md §9「网页标注」，架构设计 §12.10）：选取模式、页面上的编号徽标、
 * 选中与点徽标时的截图。界面经 `WebTabs` 的 `baocut:web-pick-*`、`baocut:web-notes-*` IPC 用它；`BrowserAutomation` 建它，
 * 和智能体共用每个标签的那一个调试器连接（一个 webContents 只能连一个）。
 *
 * - **选取**用 CDP 的 `Overlay.setInspectMode`（`searchForNode`，`showInfo` 让指针旁显示标签名与尺寸）：Chromium 自己画高亮、
 *   吃掉点击（页面收不到这次点击，2026-11-29 macOS 实测），点中时发 `Overlay.inspectNodeRequested`。选中后仍在选取模式，直到
 *   `pickStop`、Esc（`WebTabs` 在 `before-input-event` 里拦下）、主框架换页、标签关掉，或智能体开始操作这个标签（`agent`）。
 * - **截图**：高亮也在 `capturePage` 与 CDP 截图里（实测），`Overlay.hideHighlight` 去不掉；所以截之前把选取模式关掉、徽标藏起来，
 *   截完再打开（高亮等指针下次移动才回来）。先 `capturePage`，不行走 CDP（锁屏时）。
 * - **徽标**在页面里由 `NOTES_INSTALL` 画（closed shadow root）；页面换了文档在 `dom-ready` 重画。点徽标走 `Runtime.addBinding`
 *   限在 `NOTES_WORLD`：页面的脚本没有这个函数。绑定不会自己带到新文档里（实测），每次装徽标前再加一次。
 */

/** 选中的元素（`packages/ui` 的 `WebPick`，形状相同）。 */
export interface AnnotationPick {
  pickId: string;
  url: string;
  selector: string;
  kind: PickKind;
  tag: string;
  role: string;
  name: string;
  text: string;
  rect: Rect;
  still: string;
  crop: string;
}

export type PickEndReason = 'escape' | 'navigated' | 'agent' | 'closed' | 'stopped';

export type AnnotationPickEvent = { type: 'picked'; pick: AnnotationPick } | { type: 'ended'; reason: PickEndReason };

export interface AnnotationNoteClick {
  noteId: string;
  still: string;
  rect: Rect;
}

/** 截到的图里这里用到的部分（Electron 的 `NativeImage`）。 */
export interface StillImage extends FrameImage {
  crop(rect: Rect): StillImage;
  resize(options: { width: number; height?: number; quality?: 'good' | 'better' | 'best' }): StillImage;
  toPNG(): Uint8Array;
}

/** 网页标签表（`WebTabs`）用到的那一半。 */
export interface TabAnnotations {
  picking(tab: string): boolean;
  pickStart(tab: string): Promise<void>;
  pickStop(tab: string, reason: PickEndReason): Promise<void>;
  notesSet(tab: string, notes: NoteAnchor[]): Promise<void>;
  noteReveal(tab: string, noteId: string): Promise<boolean>;
  /** 页面的主框架 `dom-ready` 或页内换了地址：按此刻的网址重画徽标。 */
  pageReady(tab: string): void;
  onPick(listener: (tab: string, event: AnnotationPickEvent) => void): () => void;
  onNoteClick(listener: (tab: string, event: AnnotationNoteClick) => void): () => void;
  onPickingChange(listener: (tab: string) => void): () => void;
}

export interface AnnotationDeps {
  tabs: TabHost;
  /** 发一条 CDP 命令（经 `BrowserAutomation` 的连接：没连上就连，带时限）。 */
  cdp<T>(tab: string, method: string, params?: Record<string, unknown>): Promise<T>;
  /** 智能体正在这个标签上做事（它的队列里有命令）。 */
  busy(tab: string): boolean;
  /** 把 CDP 截图的 PNG 解成图；没给时只用 `capturePage`。 */
  decodeImage?: (png: Buffer) => StillImage;
  shotQueue?: SerialQueue;
  capture?: Omit<CaptureOptions, 'signal'>;
}

/** Chromium 选取模式的高亮：内容、内边距、边框各一层颜色，指针旁显示标签名与尺寸。 */
const HIGHLIGHT = {
  showInfo: true,
  showStyles: false,
  showAccessibilityInfo: false,
  contentColor: { r: 111, g: 168, b: 220, a: 0.45 },
  paddingColor: { r: 147, g: 196, b: 125, a: 0.4 },
  borderColor: { r: 255, g: 229, b: 153, a: 0.6 },
  marginColor: { r: 246, g: 178, b: 107, a: 0.4 },
};
/** 两次点徽标之间至少隔多久（连点只算一次）。 */
const NOTE_CLICK_GAP_MS = 300;

interface TabAnnotationState {
  picking: boolean;
  notes: NoteAnchor[];
  /** 这个文档里装过徽标。换文档时清掉。 */
  drawn: boolean;
  /** 智能体在做事（嵌套计数）：期间徽标藏着。 */
  agent: number;
  /** 选中与点徽标排队做（截图要先关选取模式）。 */
  chain: Promise<unknown>;
  lastClick: number;
}

let pickCounter = 0;

export class PageAnnotations implements TabAnnotations {
  readonly #deps: AnnotationDeps;
  readonly #states = new Map<string, TabAnnotationState>();
  readonly #wired = new WeakSet<object>();
  readonly #pickListeners = new Set<(tab: string, event: AnnotationPickEvent) => void>();
  readonly #clickListeners = new Set<(tab: string, event: AnnotationNoteClick) => void>();
  readonly #pickingListeners = new Set<(tab: string) => void>();

  constructor(deps: AnnotationDeps) {
    this.#deps = deps;
    deps.tabs.onNavigated((tab) => {
      const state = this.#states.get(tab);
      if (!state) return;
      state.drawn = false;
      if (state.picking) this.#end(tab, state, 'navigated', false);
    });
    deps.tabs.onRemoved((tab) => {
      const state = this.#states.get(tab);
      this.#states.delete(tab);
      if (state?.picking) {
        state.picking = false;
        this.#emitPick(tab, { type: 'ended', reason: 'closed' });
        this.#emitPicking(tab);
      }
    });
  }

  onPick(listener: (tab: string, event: AnnotationPickEvent) => void): () => void {
    this.#pickListeners.add(listener);
    return () => this.#pickListeners.delete(listener);
  }

  onNoteClick(listener: (tab: string, event: AnnotationNoteClick) => void): () => void {
    this.#clickListeners.add(listener);
    return () => this.#clickListeners.delete(listener);
  }

  onPickingChange(listener: (tab: string) => void): () => void {
    this.#pickingListeners.add(listener);
    return () => this.#pickingListeners.delete(listener);
  }

  picking(tab: string): boolean {
    return this.#states.get(tab)?.picking ?? false;
  }

  /** 进选取模式。智能体正在操作这个标签时失败（界面按钮也该是灰的）。已经在选取模式里时什么都不做。 */
  async pickStart(tab: string): Promise<void> {
    const wc = this.#page(tab);
    if (this.#deps.busy(tab)) throw new Error('The agent is working in this tab');
    const state = this.#state(tab);
    if (state.picking) return;
    this.#wire(tab, wc);
    await this.#deps.cdp(tab, 'DOM.enable');
    await this.#deps.cdp(tab, 'Overlay.enable');
    await this.#inspect(tab, true);
    state.picking = true;
    if (state.drawn) await this.#notesCall(tab, 'picking(true)').catch(() => {});
    this.#emitPicking(tab);
  }

  async pickStop(tab: string, reason: PickEndReason): Promise<void> {
    const state = this.#states.get(tab);
    if (!state?.picking) return;
    this.#end(tab, state, reason, true);
  }

  /** 智能体开始在这个标签上做一件事：结束选取模式（`agent`），藏起徽标。与 `agentFinished` 成对。 */
  async agentStarted(tab: string): Promise<void> {
    const state = this.#states.get(tab);
    if (!state) return;
    state.agent++;
    if (state.picking) this.#end(tab, state, 'agent', true);
    if (state.drawn && state.agent === 1) await this.#notesCall(tab, 'hide(true)').catch(() => {});
  }

  async agentFinished(tab: string): Promise<void> {
    const state = this.#states.get(tab);
    if (!state || state.agent === 0) return;
    state.agent--;
    if (state.drawn && state.agent === 0) await this.#notesCall(tab, 'hide(false)').catch(() => {});
  }

  async notesSet(tab: string, notes: NoteAnchor[]): Promise<void> {
    this.#page(tab);
    const state = this.#state(tab);
    state.notes = notes;
    await this.#draw(tab, state);
  }

  async noteReveal(tab: string, noteId: string): Promise<boolean> {
    const wc = this.#page(tab);
    const state = this.#states.get(tab);
    const note = state?.notes.find((n) => n.noteId === noteId);
    if (!state || !note || !samePage(note.url, wc.getURL())) return false;
    if (!state.drawn) await this.#draw(tab, state);
    if (!state.drawn) return false;
    return (await this.#notesCall(tab, `reveal(${JSON.stringify(noteId)})`).catch(() => false)) === true;
  }

  pageReady(tab: string): void {
    const state = this.#states.get(tab);
    if (!state || state.notes.length === 0) return;
    void this.#draw(tab, state).catch(() => {});
  }

  // ---- 内部 ----

  #page(tab: string): PageContents {
    const wc = this.#deps.tabs.contents(tab);
    if (!wc || wc.isDestroyed()) throw new Error(`Tab ${tab} is not open`);
    return wc;
  }

  #state(tab: string): TabAnnotationState {
    let state = this.#states.get(tab);
    if (!state) {
      state = { picking: false, notes: [], drawn: false, agent: 0, chain: Promise.resolve(), lastClick: 0 };
      this.#states.set(tab, state);
    }
    return state;
  }

  #emitPick(tab: string, event: AnnotationPickEvent): void {
    for (const listener of this.#pickListeners) listener(tab, event);
  }

  #emitPicking(tab: string): void {
    for (const listener of this.#pickingListeners) listener(tab);
  }

  /** 结束选取模式：先改状态、发 `ended`，再（页面还在时）关掉 Chromium 的选取模式。 */
  #end(tab: string, state: TabAnnotationState, reason: PickEndReason, turnOff: boolean): void {
    state.picking = false;
    this.#emitPick(tab, { type: 'ended', reason });
    this.#emitPicking(tab);
    if (!turnOff) return;
    void this.#inspect(tab, false).catch(() => {});
    if (state.drawn) void this.#notesCall(tab, 'picking(false)').catch(() => {});
  }

  async #inspect(tab: string, on: boolean): Promise<void> {
    // `mode: 'none'` 也要带 `highlightConfig`，不然 Chromium 报「highlight configuration parameter is missing」（实测）。
    await this.#deps.cdp(tab, 'Overlay.setInspectMode', { mode: on ? 'searchForNode' : 'none', highlightConfig: HIGHLIGHT });
    if (!on) await this.#deps.cdp(tab, 'Overlay.hideHighlight').catch(() => {});
  }

  /** 听这个页面的调试器事件：选中、点徽标、断开。每个页面只装一次。 */
  #wire(tab: string, wc: PageContents): void {
    const dbg = wc.debugger as unknown as {
      on(event: 'message', listener: (event: unknown, method: string, params: Record<string, unknown>) => void): void;
      on(event: 'detach', listener: () => void): void;
    };
    if (this.#wired.has(dbg)) return;
    this.#wired.add(dbg);
    dbg.on('message', (_event, method, params) => {
      if (method === 'Overlay.inspectNodeRequested') this.#onInspect(tab, params);
      else if (method === 'Runtime.bindingCalled' && params?.name === NOTE_BINDING) this.#onBinding(tab, params);
    });
    dbg.on('detach', () => {
      const state = this.#states.get(tab);
      if (!state) return;
      state.drawn = false;
      if (state.picking) this.#end(tab, state, 'stopped', false);
    });
  }

  #queue<T>(state: TabAnnotationState, task: () => Promise<T>): Promise<T> {
    const next = state.chain.then(task, task);
    state.chain = next.catch(() => {});
    return next;
  }

  #onInspect(tab: string, params: Record<string, unknown>): void {
    const state = this.#states.get(tab);
    const backendNodeId = params?.backendNodeId;
    if (!state?.picking || typeof backendNodeId !== 'number') return;
    void this.#queue(state, async () => {
      if (!state.picking) return;
      const pick = await this.#buildPick(tab, state, backendNodeId);
      if (pick && state.picking && this.#states.get(tab) === state) this.#emitPick(tab, { type: 'picked', pick });
    }).catch(() => {
      // 页面在换文档、元素在子框架里或已经没了：这一下不算。
    });
  }

  #onBinding(tab: string, params: Record<string, unknown>): void {
    const state = this.#states.get(tab);
    if (!state || state.picking || state.agent > 0) return;
    let payload: { noteId?: unknown; rect?: unknown };
    try {
      payload = JSON.parse(String(params.payload ?? '')) as { noteId?: unknown; rect?: unknown };
    } catch {
      return;
    }
    const noteId = payload.noteId;
    const rect = parseRect(payload.rect);
    if (typeof noteId !== 'string' || !rect || !state.notes.some((n) => n.noteId === noteId)) return;
    const now = Date.now();
    if (now - state.lastClick < NOTE_CLICK_GAP_MS) return;
    state.lastClick = now;
    void this.#queue(state, async () => {
      const still = await this.#still(tab, state);
      this.#emitClick(tab, { noteId, still: dataUrl(fitStill(still)), rect });
    }).catch(() => {});
  }

  #emitClick(tab: string, event: AnnotationNoteClick): void {
    for (const listener of this.#clickListeners) listener(tab, event);
  }

  /** 选中的节点 → `AnnotationPick`。不在主框架的文档里（子框架、跨进程）或是宿主自己的徽标时为 null。 */
  async #buildPick(tab: string, state: TabAnnotationState, backendNodeId: number): Promise<AnnotationPick | null> {
    const wc = this.#page(tab);
    const contextId = await this.#world(tab);
    const group = `baocut-pick-${++pickCounter}`;
    try {
      const resolved = await this.#deps.cdp<{ object: { objectId?: string } }>(tab, 'DOM.resolveNode', { backendNodeId, executionContextId: contextId, objectGroup: group });
      const objectId = resolved.object.objectId;
      if (!objectId) return null;
      const same = await this.#callOn<boolean>(tab, objectId, 'function () { return this.ownerDocument === document; }');
      if (!same) return null;
      const info = await this.#callOn<PickInfo>(tab, objectId, FN_PICK_INFO);
      if (!info || info.ours) return null;
      const rect = parseRect(info.rect);
      if (!rect) return null;
      let ax: { role?: string; name?: string } = {};
      try {
        const partial = await this.#deps.cdp<{ nodes: { backendDOMNodeId?: number; role?: { value?: unknown }; name?: { value?: unknown } }[] }>(tab, 'Accessibility.getPartialAXTree', { backendNodeId, fetchRelatives: false });
        const node = partial.nodes.find((n) => n.backendDOMNodeId === backendNodeId) ?? partial.nodes[0];
        ax = { role: typeof node?.role?.value === 'string' ? node.role.value : undefined, name: typeof node?.name?.value === 'string' ? node.name.value : undefined };
      } catch {
        ax = {};
      }
      const fields = pickFields(info, ax);
      const image = await this.#still(tab, state);
      const size = image.getSize();
      const area = cropRect(rect, info.viewport, size);
      // 敏感输入框的元素图会把填的内容直接给智能体（元素图作为附件发出去）：不给。
      const crop = area && !info.sensitive ? dataUrl(fitCrop(image.crop(area))) : '';
      return {
        pickId: `pick_${Date.now().toString(36)}_${++pickCounter}`,
        url: wc.getURL(),
        ...fields,
        rect,
        still: dataUrl(fitStill(image)),
        crop,
      };
    } finally {
      await this.#deps.cdp(tab, 'Runtime.releaseObjectGroup', { objectGroup: group }).catch(() => {});
    }
  }

  async #callOn<T>(tab: string, objectId: string, fn: string): Promise<T> {
    const res = await this.#deps.cdp<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(tab, 'Runtime.callFunctionOn', { objectId, functionDeclaration: fn, returnByValue: true });
    if (res.exceptionDetails) throw new Error('Page script failed');
    return res.result?.value as T;
  }

  /**
   * 一张干净的整页截图：选取模式先关掉（Chromium 的高亮在截图里），徽标藏起来，截完再恢复。
   */
  async #still(tab: string, state: TabAnnotationState): Promise<StillImage> {
    const wc = this.#page(tab);
    const wasPicking = state.picking;
    if (wasPicking) await this.#inspect(tab, false);
    if (state.drawn) await this.#notesCall(tab, 'hide(true)').catch(() => {});
    try {
      const decode = this.#deps.decodeImage;
      const viaPage = () => wc.capturePage() as unknown as Promise<StillImage>;
      const viaCdp = decode
        ? async () => decode(Buffer.from((await this.#deps.cdp<{ data: string }>(tab, 'Page.captureScreenshot', { format: 'png' })).data, 'base64'))
        : undefined;
      return await captureFrame(() => frameWithFallback(viaPage, viaCdp), (image) => image, { attemptMs: 6_000, totalMs: 10_000, ...this.#deps.capture }, this.#deps.shotQueue);
    } finally {
      if (state.drawn && state.agent === 0) await this.#notesCall(tab, 'hide(false)').catch(() => {});
      if (wasPicking && state.picking) await this.#inspect(tab, true).catch(() => {});
    }
  }

  /** 宿主在主框架里的 `NOTES_WORLD`（同名的环境 Chromium 沿用同一个）。 */
  async #world(tab: string): Promise<number> {
    const { frameTree } = await this.#deps.cdp<{ frameTree: { frame: { id: string } } }>(tab, 'Page.getFrameTree');
    const { executionContextId } = await this.#deps.cdp<{ executionContextId: number }>(tab, 'Page.createIsolatedWorld', { frameId: frameTree.frame.id, worldName: NOTES_WORLD, grantUniveralAccess: false });
    return executionContextId;
  }

  async #notesCall(tab: string, call: string): Promise<unknown> {
    const contextId = await this.#world(tab);
    const res = await this.#deps.cdp<{ result?: { value?: unknown }; exceptionDetails?: unknown }>(tab, 'Runtime.evaluate', {
      expression: `globalThis.__baocutNotes ? globalThis.__baocutNotes.${call} : null`,
      contextId,
      returnByValue: true,
    });
    if (res.exceptionDetails) throw new Error('Notes script failed');
    return res.result?.value;
  }

  /** 按此刻的网址画这一页的徽标：没有要画的、也从没画过就不往页面里装东西。 */
  async #draw(tab: string, state: TabAnnotationState): Promise<void> {
    const wc = this.#page(tab);
    const url = wc.getURL();
    const here = state.notes.filter((n) => samePage(n.url, url)).map((n) => ({ noteId: n.noteId, number: n.number, selector: n.selector }));
    if (here.length === 0 && !state.drawn) return;
    this.#wire(tab, wc);
    const contextId = await this.#world(tab);
    // 绑定不会带到新文档里（实测）：每次装之前加一次（已经有了也不报错）。
    await this.#deps.cdp(tab, 'Runtime.addBinding', { name: NOTE_BINDING, executionContextName: NOTES_WORLD });
    const installed = await this.#deps.cdp<{ exceptionDetails?: unknown }>(tab, 'Runtime.evaluate', { expression: NOTES_INSTALL, contextId, returnByValue: true });
    if (installed.exceptionDetails) throw new Error('Notes script failed');
    state.drawn = true;
    await this.#notesCall(tab, `set(${JSON.stringify(here)})`);
    await this.#notesCall(tab, `picking(${state.picking})`);
    await this.#notesCall(tab, `hide(${state.agent > 0})`);
  }
}

const dataUrl = (image: StillImage): string => `data:image/png;base64,${Buffer.from(image.toPNG()).toString('base64')}`;

function fitTo(image: StillImage, max: number): StillImage {
  const size = image.getSize();
  const target = fitSide(size, max);
  return target.width === size.width && target.height === size.height ? image : image.resize({ width: target.width, height: target.height, quality: 'good' });
}

/** 整页截图：宽高都不超过 2560。 */
const fitStill = (image: StillImage): StillImage => fitTo(image, PICK_LIMITS.stillSide);
/** 元素截图：长边不超过 1024。 */
const fitCrop = (image: StillImage): StillImage => fitTo(image, PICK_LIMITS.cropSide);
