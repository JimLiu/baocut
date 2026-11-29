import { describe, expect, it } from 'vitest';
import type { BrowserHostRequest } from '@baocut/protocol';
import { BrowserAutomation } from './automation.ts';
import { NOTE_BINDING, NOTES_WORLD } from './annotate.ts';
import { SerialQueue, sleep } from './capture.ts';
import type { AnnotationNoteClick, AnnotationPickEvent } from './picker.ts';
import { FakeTabs, type FakePage } from './testing/fake-tabs.ts';

const agent = { agent: 'conv_1' };
let nextId = 0;
const req = (op: BrowserHostRequest['op'], args: Record<string, unknown>, timeoutMs = 25_000) => ({ id: `req_${++nextId}`, op, args, timeoutMs }) as BrowserHostRequest;

/** 一个页面：选中的节点交回按钮的信息；徽标脚本的调用记下来。 */
function wirePage(page: FakePage) {
  const notesCalls: string[] = [];
  const state = { pickInfo: { tag: 'button', role: 'button', kind: 'button', label: 'Buy', text: 'Buy now', selector: '#buy', rect: { x: 10, y: 20, width: 100, height: 40 }, viewport: { width: 800, height: 600 } } as Record<string, unknown>, sameDoc: true };
  page.debugger.handler = (method, params) => {
    switch (method) {
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'F1' } } };
      case 'Page.createIsolatedWorld':
        return { executionContextId: 7 };
      case 'DOM.resolveNode':
        return { object: { objectId: 'obj-1' } };
      case 'Runtime.callFunctionOn':
        return { result: { value: String(params.functionDeclaration).includes('ownerDocument') ? state.sameDoc : state.pickInfo } };
      case 'Accessibility.getPartialAXTree':
        return { nodes: [{ role: { value: 'button' }, name: { value: 'Buy' }, backendDOMNodeId: params.backendNodeId }] };
      case 'Runtime.evaluate': {
        const expr = String(params.expression);
        const call = /__baocutNotes\.(.+) : null$/.exec(expr)?.[1];
        if (call) notesCalls.push(call);
        return { result: { value: call?.startsWith('reveal') ? true : null } };
      }
      default:
        return {};
    }
  };
  return { notesCalls, state };
}

function setup() {
  const tabs = new FakeTabs();
  const automation = new BrowserAutomation(tabs, {
    stableMs: 30,
    pollMs: 5,
    readMaxMs: 300,
    commandMs: 100,
    capture: { attemptMs: 20, totalMs: 80, retryMs: 5 },
    shotQueue: new SerialQueue(),
  });
  const ann = automation.annotations;
  const events: [string, AnnotationPickEvent][] = [];
  const clicks: [string, AnnotationNoteClick][] = [];
  ann.onPick((tab, e) => events.push([tab, e]));
  ann.onNoteClick((tab, e) => clicks.push([tab, e]));
  const id = tabs.add(agent, false, 'https://shop.example/item');
  const page = tabs.page(id);
  const wired = wirePage(page);
  const methods = (name: string) => page.debugger.commands.filter((c) => c.method === name);
  return { tabs, automation, ann, events, clicks, id, page, methods, ...wired };
}

const flush = () => sleep(5);

describe('选取模式', () => {
  it('进选取模式打开 Chromium 的 inspect；选中一个节点交回字段与两张图，模式不退', async () => {
    const { ann, id, page, events, methods } = setup();
    await ann.pickStart(id);
    expect(ann.picking(id)).toBe(true);
    expect(methods('Overlay.setInspectMode').at(-1)?.params).toMatchObject({ mode: 'searchForNode', highlightConfig: { showInfo: true } });
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 42 });
    await sleep(30);
    const picked = events.find(([, e]) => e.type === 'picked')?.[1];
    expect(picked?.type).toBe('picked');
    if (picked?.type !== 'picked') return;
    expect(picked.pick).toMatchObject({ url: 'https://shop.example/item', selector: '#buy', kind: 'button', tag: 'button', role: 'button', name: 'Buy', text: 'Buy now', rect: { x: 10, y: 20, width: 100, height: 40 } });
    expect(picked.pick.still.startsWith('data:image/png;base64,')).toBe(true);
    expect(picked.pick.crop.startsWith('data:image/png;base64,')).toBe(true);
    // 截图前关掉选取模式（高亮会进截图），截完再开。
    const modes = methods('Overlay.setInspectMode').map((c) => c.params.mode);
    expect(modes).toEqual(['searchForNode', 'none', 'searchForNode']);
    expect(methods('DOM.resolveNode')[0]?.params).toMatchObject({ backendNodeId: 42, executionContextId: 7 });
    expect(methods('Page.createIsolatedWorld')[0]?.params).toMatchObject({ worldName: NOTES_WORLD });
    expect(methods('Runtime.releaseObjectGroup')).toHaveLength(1);
    expect(ann.picking(id)).toBe(true);
  });

  it('子框架里的节点、宿主自己的徽标、元素不在视口里：前两个不算，最后一个没有元素图', async () => {
    const { ann, id, page, events, state } = setup();
    await ann.pickStart(id);
    state.sameDoc = false;
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 1 });
    await sleep(20);
    state.sameDoc = true;
    state.pickInfo = { ours: true };
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 2 });
    await sleep(20);
    expect(events.filter(([, e]) => e.type === 'picked')).toHaveLength(0);
    state.pickInfo = { tag: 'p', role: '', kind: 'paragraph', label: '', text: 'below', selector: 'p', rect: { x: 0, y: 2000, width: 100, height: 20 }, viewport: { width: 800, height: 600 } };
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 3 });
    await sleep(30);
    const picked = events.find(([, e]) => e.type === 'picked')?.[1];
    expect(picked?.type === 'picked' && picked.pick.crop).toBe('');
  });

  it('敏感输入框不给元素图，整页图照给；普通输入框照给元素图', async () => {
    const { ann, id, page, events, state } = setup();
    await ann.pickStart(id);
    const field = { tag: 'input', role: 'textbox', kind: 'input', label: 'Password', text: 'Password', selector: '#pw', rect: { x: 10, y: 20, width: 100, height: 20 }, viewport: { width: 800, height: 600 } };
    state.pickInfo = { ...field, sensitive: true };
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 5 });
    await sleep(30);
    state.pickInfo = { ...field, selector: '#email', sensitive: false };
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 6 });
    await sleep(30);
    const picks = events.flatMap(([, e]) => (e.type === 'picked' ? [e.pick] : []));
    expect(picks.map((p) => [p.selector, p.crop === '', p.still.startsWith('data:image/png;base64,')])).toEqual([['#pw', true, true], ['#email', false, true]]);
  });

  it('结束：主动停、换页、关标签各报一次原因；没在选取时停什么都不发', async () => {
    const { tabs, ann, id, events, methods } = setup();
    await ann.pickStop(id, 'stopped');
    expect(events).toEqual([]);
    await ann.pickStart(id);
    await ann.pickStop(id, 'escape');
    await flush();
    expect(methods('Overlay.setInspectMode').at(-1)?.params.mode).toBe('none');
    await ann.pickStart(id);
    tabs.navigate(id, 'https://shop.example/other');
    await ann.pickStart(id);
    tabs.destroy(id);
    expect(events.map(([, e]) => (e.type === 'ended' ? e.reason : e.type))).toEqual(['escape', 'navigated', 'closed']);
  });

  it('选取模式里选中的事件晚到（已经结束）不报', async () => {
    const { ann, id, page, events } = setup();
    await ann.pickStart(id);
    await ann.pickStop(id, 'stopped');
    page.debugger.emit('message', {}, 'Overlay.inspectNodeRequested', { backendNodeId: 42 });
    await sleep(20);
    expect(events.filter(([, e]) => e.type === 'picked')).toHaveLength(0);
  });

  it('智能体做事时不能进；智能体开始做事结束选取模式（agent）', async () => {
    const { automation, ann, id, page, events } = setup();
    page.scripts.probe = () => ({ state: 'complete', length: 10 });
    const signal = new AbortController().signal;
    await ann.pickStart(id);
    const read = automation.handle(req('read', { tab: id }), signal);
    await flush();
    expect(events.map(([, e]) => (e.type === 'ended' ? e.reason : e.type))).toEqual(['agent']);
    expect(ann.picking(id)).toBe(false);
    // 读还在跑：这时进选取模式失败。
    page.scripts.probe = () => ({ state: 'loading', length: 0 });
    const busy = automation.handle(req('read', { tab: id }), signal);
    await expect(ann.pickStart(id)).rejects.toThrow(/agent/);
    page.scripts.probe = () => ({ state: 'complete', length: 10 });
    await read;
    await busy;
    await ann.pickStart(id);
    expect(ann.picking(id)).toBe(true);
  });
});

describe('徽标', () => {
  const notes = [
    { noteId: 'n1', number: 1, selector: '#buy', url: 'https://shop.example/item#reviews' },
    { noteId: 'n2', number: 2, selector: 'p', url: 'https://shop.example/elsewhere' },
  ];

  it('只画这一页的；每次装之前在隔离环境上加绑定；徽标里只有编号与选择器', async () => {
    const { ann, id, notesCalls, methods } = setup();
    await ann.notesSet(id, notes);
    expect(methods('Runtime.addBinding')[0]?.params).toEqual({ name: NOTE_BINDING, executionContextName: NOTES_WORLD });
    const set = notesCalls.find((c) => c.startsWith('set('))!;
    expect(JSON.parse(set.slice(4, -1))).toEqual([{ noteId: 'n1', number: 1, selector: '#buy' }]);
    expect(notesCalls).toContain('picking(false)');
    expect(notesCalls).toContain('hide(false)');
    // 换了文档：dom-ready 时重画，绑定再加一次。
    ann.pageReady(id);
    await sleep(10);
    expect(methods('Runtime.addBinding')).toHaveLength(2);
  });

  it('这一页没有标注、也从没画过：不往页面里装东西', async () => {
    const { ann, id, methods } = setup();
    await ann.notesSet(id, [notes[1]!]);
    expect(methods('Runtime.addBinding')).toHaveLength(0);
    expect(methods('Runtime.evaluate')).toHaveLength(0);
  });

  it('点徽标：带编号与位置交回一张截图；选取模式里、智能体做事时、连点、不认识的编号不算', async () => {
    const { ann, id, page, clicks } = setup();
    await ann.notesSet(id, notes);
    const fire = (payload: unknown) => page.debugger.emit('message', {}, 'Runtime.bindingCalled', { name: NOTE_BINDING, payload: JSON.stringify(payload), executionContextId: 7 });
    const rect = { x: 10, y: 20, width: 100, height: 40 };
    fire({ noteId: 'n1', rect });
    await sleep(20);
    expect(clicks).toHaveLength(1);
    expect(clicks[0]![1]).toMatchObject({ noteId: 'n1', rect });
    expect(clicks[0]![1].still.startsWith('data:image/png;base64,')).toBe(true);
    fire({ noteId: 'n1', rect });
    await sleep(20);
    expect(clicks).toHaveLength(1);
    await sleep(300);
    fire({ noteId: 'zzz', rect });
    fire({ noteId: 'n1', rect: { x: 'a' } });
    page.debugger.emit('message', {}, 'Runtime.bindingCalled', { name: 'other', payload: JSON.stringify({ noteId: 'n1', rect }) });
    await ann.pickStart(id);
    fire({ noteId: 'n1', rect });
    await ann.pickStop(id, 'stopped');
    await ann.agentStarted(id);
    fire({ noteId: 'n1', rect });
    await ann.agentFinished(id);
    await sleep(20);
    expect(clicks).toHaveLength(1);
  });

  it('智能体做事期间藏起徽标，做完放出来', async () => {
    const { ann, id, notesCalls } = setup();
    await ann.notesSet(id, notes);
    notesCalls.length = 0;
    await ann.agentStarted(id);
    await ann.agentStarted(id);
    await ann.agentFinished(id);
    expect(notesCalls).toEqual(['hide(true)']);
    await ann.agentFinished(id);
    expect(notesCalls).toEqual(['hide(true)', 'hide(false)']);
  });

  it('noteReveal 只认这一页上的标注', async () => {
    const { ann, id } = setup();
    await ann.notesSet(id, notes);
    expect(await ann.noteReveal(id, 'n1')).toBe(true);
    expect(await ann.noteReveal(id, 'n2')).toBe(false);
    expect(await ann.noteReveal(id, 'nope')).toBe(false);
  });
});
