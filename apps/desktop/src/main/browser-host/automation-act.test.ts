import { describe, expect, it } from 'vitest';
import type { BrowserAction, BrowserHostRequest, BrowserTabOwner } from '@baocut/protocol';
import { BrowserAutomation } from './automation.ts';
import { AbortedError, SerialQueue } from './capture.ts';
import { FakeDom, type FakeElement } from './testing/fake-dom.ts';
import { FakeDownload, FakeTabs } from './testing/fake-tabs.ts';

const agent = { agent: 'conv_1' };
let nextId = 0;
const req = (op: BrowserHostRequest['op'], args: Record<string, unknown>, timeoutMs = 25_000) => ({ id: `req_${++nextId}`, op, args, timeoutMs }) as BrowserHostRequest;

type Outcome = { result?: Record<string, unknown>; error?: { code: string; message: string } };

async function setup(elements: FakeElement[], options: { owner?: BrowserTabOwner; actionableMs?: number; commandMs?: number; wakeAfterMs?: number; wakeMs?: number } = {}) {
  const tabs = new FakeTabs();
  const automation = new BrowserAutomation(tabs, {
    stableMs: 10,
    pollMs: 5,
    readMaxMs: 200,
    commandMs: options.commandMs ?? 200,
    wakeAfterMs: options.wakeAfterMs ?? 30,
    wakeMs: options.wakeMs ?? 50,
    actionableMs: options.actionableMs ?? 80,
    actionablePollMs: 5,
    afterInputMs: 5,
    navigateMaxMs: 300,
    waitMaxMs: 150,
    shotQueue: new SerialQueue(),
  });
  const tab = tabs.add(options.owner ?? agent, false, 'https://shop.example/cart');
  const page = tabs.page(tab);
  const dom = new FakeDom(page, elements);
  const signal = new AbortController().signal;
  const snap = (await automation.handle(req('snapshot', { tab, mode: 'interactive' }), signal)) as Outcome;
  const text = String(snap.result?.text ?? '');
  const ref = (name: string) => {
    const hit = new RegExp(`"${name}"[^\\n]*\\[ref=(e\\d+)\\]`).exec(text);
    if (!hit) throw new Error(`no ref for ${name} in\n${text}`);
    return hit[1]!;
  };
  const act = async (action: BrowserAction, extra: Record<string, unknown> = {}, sig = signal) => (await automation.handle(req('act', { tab, action, ...extra }, 75_000), sig)) as Outcome;
  const facts = async (ref?: string) => (await automation.handle(req('facts', { tab, ...(ref ? { ref } : {}) }), signal)) as Outcome;
  return { tabs, automation, tab, page, dom, ref, act, facts };
}

const button = (extra: Partial<FakeElement> = {}): FakeElement => ({ id: 10, role: 'button', name: 'Buy', tag: 'button', type: 'submit', rect: { x: 10, y: 20, width: 100, height: 40 }, ...extra });
const textbox = (extra: Partial<FakeElement> = {}): FakeElement => ({ id: 20, role: 'textbox', name: 'Search', tag: 'input', type: 'text', editable: true, value: '', rect: { x: 10, y: 100, width: 200, height: 30 }, ...extra });

const mouseTypes = (dom: FakeDom) => dom.mouse.map((m) => m.type);

describe('facts', () => {
  it('reports the facts of the element behind a ref', async () => {
    const { facts, ref } = await setup([button({ inForm: true, submits: true, form: [{ name: 'email', value: 'me@example.com', sensitive: false }, { name: 'password', value: 'x', sensitive: true }] })]);
    const out = await facts(ref('Buy'));
    expect(out.result).toEqual({
      url: 'https://shop.example/cart',
      facts: {
        role: 'button',
        name: 'Buy',
        tag: 'button',
        type: 'submit',
        inForm: true,
        submits: true,
        editable: false,
        sensitive: false,
        disabled: false,
        form: [
          { name: 'email', value: 'me@example.com', sensitive: false },
          { name: 'password', value: '', sensitive: true },
        ],
      },
    });
  });

  it('reports the focused element without a ref, and null when nothing has focus', async () => {
    const { facts, dom } = await setup([textbox()]);
    expect((await facts()).result).toEqual({ url: 'https://shop.example/cart', facts: null });
    dom.focused = 20;
    const out = await facts();
    expect((out.result?.facts as { role: string; editable: boolean }).role).toBe('textbox');
    expect((out.result?.facts as { editable: boolean }).editable).toBe(true);
    // 找焦点的脚本跑在宿主的隔离环境里。
    expect(dom.evaluated.find((e) => e.expression.includes('baocut:active'))?.world).toBe('isolated');
  });

  it('answers REF_STALE when the element changed', async () => {
    const { facts, ref, dom } = await setup([button()]);
    const r = ref('Buy');
    dom.el(10).name = 'Delete account';
    expect((await facts(r)).error?.code).toBe('BROWSER_REF_STALE');
    expect((await facts('e999')).error?.code).toBe('BROWSER_REF_STALE');
  });

  it('reports search and expandable when the page says so', async () => {
    const { facts, ref } = await setup([textbox({ search: true }), button({ id: 11, name: 'Menu', expandable: true, rect: { x: 300, y: 20, width: 50, height: 20 } })]);
    expect((await facts(ref('Search'))).result?.facts).toMatchObject({ search: true });
    const menu = (await facts(ref('Menu'))).result?.facts as Record<string, unknown>;
    expect(menu.expandable).toBe(true);
    expect(menu).not.toHaveProperty('search');
  });

  it('finds an element inside a same-process child frame', async () => {
    const { facts, ref, dom } = await setup([button({ frame: 'child' })]);
    dom.frames.push('child');
    const out = await facts(ref('Buy'));
    expect((out.result?.facts as { name: string }).name).toBe('Buy');
  });
});

describe('act: click and the actionability wait', () => {
  it('clicks the centre with trusted CDP mouse events and reports where it ended up', async () => {
    let clicks = 0;
    const { act, ref, dom, tabs, tab } = await setup([button({ onClick: () => clicks++ })]);
    const out = await act({ kind: 'click', ref: ref('Buy') });
    expect(out.result).toEqual({ url: 'https://shop.example/cart', title: 'Existing' });
    expect(mouseTypes(dom)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(dom.mouse[1]).toMatchObject({ x: 60, y: 40, button: 'left', clickCount: 1 });
    expect(clicks).toBe(1);
    // 期间的输入不算用户碰过；选文件的拦截开了又关。
    expect(tabs.agentInputs).toEqual([
      [tab, true],
      [tab, false],
    ]);
    expect(dom.interceptFileChooser).toEqual([true, false]);
  });

  it('double-clicks', async () => {
    const counts: number[] = [];
    const { act, ref, dom } = await setup([button({ onClick: (n) => counts.push(n) })]);
    await act({ kind: 'click', ref: ref('Buy'), double: true });
    expect(mouseTypes(dom)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased', 'mousePressed', 'mouseReleased']);
    expect(counts).toEqual([1, 2]);
  });

  it('waits for a hidden element and gives up with NOT_ACTIONABLE', async () => {
    const { act, ref, dom } = await setup([button({ visible: false })]);
    const out = await act({ kind: 'click', ref: ref('Buy') });
    expect(out.error).toEqual({ code: 'BROWSER_NOT_ACTIONABLE', message: expect.stringContaining('not visible') });
    expect(dom.mouse).toEqual([]);
  });

  it('clicks once a hidden element shows up', async () => {
    const { act, ref, dom } = await setup([button({ visible: false })], { actionableMs: 1_000 });
    setTimeout(() => (dom.el(10).visible = true), 30);
    expect((await act({ kind: 'click', ref: ref('Buy') })).result).toBeDefined();
    expect(mouseTypes(dom)).toContain('mousePressed');
  });

  it('refuses disabled, covered and moving elements', async () => {
    const disabled = await setup([button({ enabled: false })]);
    expect((await disabled.act({ kind: 'click', ref: disabled.ref('Buy') })).error?.message).toContain('disabled');
    const covered = await setup([button({ hit: 99 }), { id: 99, role: 'dialog', name: 'Cookie banner', tag: 'div', rect: { x: 500, y: 500, width: 10, height: 10 } }]);
    expect((await covered.act({ kind: 'click', ref: covered.ref('Buy') })).error).toEqual({ code: 'BROWSER_NOT_ACTIONABLE', message: expect.stringContaining('covered') });
    expect(covered.dom.mouse).toEqual([]);
    const moving = await setup([button({ moving: true })]);
    expect((await moving.act({ kind: 'click', ref: moving.ref('Buy') })).error?.message).toContain('moving');
  });

  it('accepts a hit on a descendant and scrolls an element into view first', async () => {
    const { act, ref, dom } = await setup([button({ hit: 11, descendants: [11], offscreen: true }), { id: 11, role: 'generic', name: '', tag: 'span', rect: { x: 900, y: 900, width: 1, height: 1 } }]);
    expect((await act({ kind: 'click', ref: ref('Buy') })).result).toBeDefined();
    expect(dom.el(10).offscreen).toBe(false);
  });

  it('answers REF_STALE for a changed element and for one removed while waiting', async () => {
    const changed = await setup([button()]);
    const r = changed.ref('Buy');
    changed.dom.el(10).role = 'link';
    expect((await changed.act({ kind: 'click', ref: r })).error?.code).toBe('BROWSER_REF_STALE');
    expect(changed.dom.mouse).toEqual([]);
    const removed = await setup([button({ visible: false })], { actionableMs: 1_000 });
    setTimeout(() => (removed.dom.el(10).connected = false), 30);
    expect((await removed.act({ kind: 'click', ref: removed.ref('Buy') })).error?.code).toBe('BROWSER_REF_STALE');
  });

  it('keeps refs across a cancelled wait; only a change to the element itself makes it stale', async () => {
    // 点“Show more” → 15 s 的 wait 被接手取消 → 交回后再点同一个编号。
    const same = await setup([button({ name: 'Show more', type: 'button' })]);
    const r = same.ref('Show more');
    expect((await same.act({ kind: 'click', ref: r })).error).toBeUndefined();
    same.page.scripts.waitText = () => 'nothing yet';
    const controller = new AbortController();
    const waiting = same.automation.handle(req('act', { tab: same.tab, action: { kind: 'wait', text: 'Never', ms: 15_000 } }, 75_000), controller.signal);
    setTimeout(() => controller.abort(), 30);
    await expect(waiting).rejects.toBeInstanceOf(AbortedError);
    expect(same.automation.refs(same.tab)?.get(r)).toBeDefined();
    expect((await same.act({ kind: 'click', ref: r })).error).toBeUndefined();
    expect(same.dom.mouse.filter((m) => m.type === 'mouseReleased')).toHaveLength(2);

    // 点了之后按钮自己改了名字（“Show less”）：指纹对不上，是对的。
    const renamed = await setup([button({ name: 'Show more', type: 'button' })]);
    renamed.dom.el(10).onClick = () => (renamed.dom.el(10).name = 'Show less');
    const r2 = renamed.ref('Show more');
    expect((await renamed.act({ kind: 'click', ref: r2 })).error).toBeUndefined();
    expect((await renamed.act({ kind: 'click', ref: r2 })).error).toEqual({ code: 'BROWSER_REF_STALE', message: expect.stringContaining('points at a different element now') });
  });

  it('does nothing on a human-verification page and on a crashed one', async () => {
    const { act, ref, dom, page } = await setup([button()]);
    const r = ref('Buy');
    page.scripts.barrier = () => 'human-verification';
    expect((await act({ kind: 'click', ref: r })).result).toEqual({ url: 'https://shop.example/cart', title: 'Existing', barrier: 'human-verification' });
    expect(dom.mouse).toEqual([]);
    page.scripts.barrier = () => null;
    page.crashed = true;
    expect((await act({ kind: 'click', ref: r })).result?.barrier).toBe('crashed');
  });

  it('reports a login barrier the action led to', async () => {
    const { act, ref, page } = await setup([button({ onClick: () => (page.scripts.barrier = () => 'login') })]);
    expect((await act({ kind: 'click', ref: ref('Buy') })).result?.barrier).toBe('login');
  });

  it('stops on cancel and cleans up', async () => {
    const { automation, ref, tab, tabs, dom } = await setup([button({ visible: false })], { actionableMs: 5_000 });
    const controller = new AbortController();
    const pending = automation.handle(req('act', { tab, action: { kind: 'click', ref: ref('Buy') } }, 75_000), controller.signal);
    setTimeout(() => controller.abort(), 30);
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
    expect(tabs.agentInputs.at(-1)).toEqual([tab, false]);
    expect(dom.interceptFileChooser.at(-1)).toBe(false);
    expect(dom.mouse).toEqual([]);
  });
});

describe('act: typing', () => {
  it('clicks in, types with insertText, reads the value back and submits with Enter plus a char event', async () => {
    const { act, ref, dom, page } = await setup([textbox({ value: 'red ' })]);
    const out = await act({ kind: 'type', ref: ref('Search'), text: 'shoes', submit: true });
    expect(out.error).toBeUndefined();
    expect(mouseTypes(dom)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(page.inserted).toEqual(['shoes']);
    expect(dom.el(20).value).toBe('red shoes');
    expect(page.keys).toEqual([
      { type: 'keyDown', keyCode: 'Return', modifiers: [] },
      { type: 'char', keyCode: '\r', modifiers: [] },
      { type: 'keyUp', keyCode: 'Return', modifiers: [] },
    ]);
  });

  it('fails when the field does not hold what was typed', async () => {
    const { act, ref, page } = await setup([textbox({ overrideValue: 'sho' })]);
    const out = await act({ kind: 'type', ref: ref('Search'), text: 'shoes', submit: true });
    expect(out.error?.code).toBe('BROWSER_FAILED');
    expect(out.error?.message).toContain('"sho"');
    expect(page.keys).toEqual([]);
  });

  it('refuses sensitive fields without touching them', async () => {
    const { act, ref, page, dom } = await setup([textbox({ name: 'Password', type: 'password', sensitive: true })]);
    for (const action of [
      { kind: 'type', ref: ref('Password'), text: 'hunter2' },
      { kind: 'fill', ref: ref('Password'), value: 'hunter2' },
    ] as BrowserAction[]) {
      expect((await act(action)).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    }
    expect(page.inserted).toEqual([]);
    expect(dom.mouse).toEqual([]);
  });

  it('refuses a field that turned sensitive after the click', async () => {
    const { act, ref, page, dom } = await setup([textbox({ onClick: () => (dom.el(20).sensitive = true) })]);
    expect((await act({ kind: 'type', ref: ref('Search'), text: 'x' })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    expect(page.inserted).toEqual([]);
  });

  it('waits for an editable field', async () => {
    const { act, ref } = await setup([textbox({ editable: false })]);
    expect((await act({ kind: 'type', ref: ref('Search'), text: 'x' })).error?.message).toContain('not editable');
  });

  it('fills with the native setter and reads back; contenteditable goes through insertText', async () => {
    const plain = await setup([textbox({ value: 'old' })]);
    expect((await plain.act({ kind: 'fill', ref: plain.ref('Search'), value: 'new' })).error).toBeUndefined();
    expect(plain.dom.el(20).value).toBe('new');
    expect(plain.page.inserted).toEqual([]);
    const reverted = await setup([textbox({ overrideValue: 'old' })]);
    expect((await reverted.act({ kind: 'fill', ref: reverted.ref('Search'), value: 'new' })).error?.code).toBe('BROWSER_FAILED');
    const rich = await setup([textbox({ tag: 'div', type: undefined, rich: true, value: 'draft' })]);
    expect((await rich.act({ kind: 'fill', ref: rich.ref('Search'), value: 'Hello' })).error).toBeUndefined();
    expect(rich.page.inserted).toEqual(['Hello']);
    expect(rich.dom.el(20).value).toBe('Hello');
  });
});

describe('act: select, press, hover, scroll', () => {
  const select = (extra: Partial<FakeElement> = {}): FakeElement => ({
    id: 30,
    role: 'combobox',
    name: 'Size',
    tag: 'select',
    options: [
      { value: 's', label: 'Small' },
      { value: 'l', label: 'Large' },
    ],
    ...extra,
  });

  it('selects on a native select by label or value', async () => {
    const { act, ref, dom } = await setup([select()]);
    expect((await act({ kind: 'select', ref: ref('Size'), values: ['Large'] })).error).toBeUndefined();
    expect(dom.el(30).selected).toEqual(['l']);
    const missing = await act({ kind: 'select', ref: ref('Size'), values: ['Huge'] });
    expect(missing.error).toEqual({ code: 'BROWSER_FAILED', message: expect.stringContaining('no option "Huge"') });
  });

  it('refuses custom listboxes and sensitive selects', async () => {
    const custom = await setup([select({ tag: 'div', role: 'listbox' })]);
    expect((await custom.act({ kind: 'select', ref: custom.ref('Size'), values: ['Large'] })).error?.message).toContain('not a native select');
    const card = await setup([select({ sensitive: true })]);
    expect((await card.act({ kind: 'select', ref: card.ref('Size'), values: ['Large'] })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
  });

  it('presses keys on the focused element or on a ref', async () => {
    const { act, ref, dom, page } = await setup([textbox()]);
    expect((await act({ kind: 'press', key: 'Escape' })).error).toBeUndefined();
    expect(page.keys.map((k) => k.type)).toEqual(['keyDown', 'keyUp']);
    page.keys.length = 0;
    expect((await act({ kind: 'press', key: 'Control+A', ref: ref('Search') })).error).toBeUndefined();
    expect(dom.focused).toBe(20);
    expect(page.keys[0]).toEqual({ type: 'keyDown', keyCode: 'A', modifiers: ['control'] });
    expect((await act({ kind: 'press', key: 'Hyper+Q' })).error?.code).toBe('BROWSER_FAILED');
  });

  it('refuses keys that would type into a focused sensitive field', async () => {
    const { act, dom, page } = await setup([textbox({ name: 'Code', sensitive: true })]);
    dom.focused = 20;
    expect((await act({ kind: 'press', key: 'a' })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    expect((await act({ kind: 'press', key: 'Backspace' })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    // 组合键与回车也不行，只放纯导航键。
    for (const key of ['Enter', 'Control+A', 'Shift+ArrowLeft', 'Alt+Tab']) expect((await act({ kind: 'press', key })).error?.code, key).toBe('BROWSER_SENSITIVE_FIELD');
    expect(page.keys).toEqual([]);
    for (const key of ['Tab', 'Shift+Tab', 'Escape', 'ArrowDown', 'End']) expect((await act({ kind: 'press', key })).error, key).toBeUndefined();
  });

  it('refuses every non-navigation key on a sensitive ref', async () => {
    const { act, ref, page, dom } = await setup([textbox({ name: 'Code', sensitive: true })]);
    expect((await act({ kind: 'press', key: 'Control+A', ref: ref('Code') })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    expect((await act({ kind: 'press', key: 'Enter', ref: ref('Code') })).error?.code).toBe('BROWSER_SENSITIVE_FIELD');
    expect(page.keys).toEqual([]);
    expect(dom.mouse).toEqual([]);
    expect((await act({ kind: 'press', key: 'Tab', ref: ref('Code') })).error).toBeUndefined();
  });

  it('never sends clipboard shortcuts', async () => {
    const { act, ref, page, dom } = await setup([textbox()]);
    dom.focused = 20;
    for (const key of ['Meta+V', 'Control+V', 'Control+C', 'Meta+X', 'Shift+Insert']) {
      expect((await act({ kind: 'press', key })).error, key).toEqual({ code: 'BROWSER_FAILED', message: 'Clipboard shortcuts are not available; use type or fill' });
    }
    expect((await act({ kind: 'press', key: 'Control+V', ref: ref('Search') })).error?.code).toBe('BROWSER_FAILED');
    expect(page.keys).toEqual([]);
    expect(dom.mouse).toEqual([]);
  });

  it('hovers and scrolls with mouse events', async () => {
    const { act, ref, dom } = await setup([button()]);
    await act({ kind: 'hover', ref: ref('Buy') });
    expect(dom.mouse).toEqual([{ type: 'mouseMoved', x: 60, y: 40, button: 'none' }]);
    dom.mouse.length = 0;
    await act({ kind: 'scroll', dy: 600 });
    expect(dom.mouse.at(-1)).toEqual({ type: 'mouseWheel', x: 400, y: 300, deltaX: 0, deltaY: 600, button: 'none' });
    await act({ kind: 'scroll', ref: ref('Buy'), dx: -50, dy: 0 });
    expect(dom.mouse.at(-1)).toEqual({ type: 'mouseWheel', x: 60, y: 40, deltaX: -50, deltaY: 0, button: 'none' });
  });
});

describe('act: navigation and wait', () => {
  it('navigates after checking the address again and waits for the content', async () => {
    const { act, page } = await setup([]);
    expect((await act({ kind: 'navigate', url: 'http://127.0.0.1:9000/' })).error?.code).toBe('BROWSER_URL_BLOCKED');
    expect((await act({ kind: 'navigate', url: 'file:///etc/passwd' })).error?.code).toBe('BROWSER_URL_BLOCKED');
    const out = await act({ kind: 'navigate', url: 'https://shop.example/next' });
    expect(out.result).toMatchObject({ url: 'https://shop.example/next', title: 'Title of https://shop.example/next' });
    expect(page.loads).toEqual(['https://shop.example/next']);
  });

  it('goes back and forward, and says when there is nowhere to go', async () => {
    const { act } = await setup([]);
    expect((await act({ kind: 'back' })).error?.code).toBe('BROWSER_FAILED');
    await act({ kind: 'navigate', url: 'https://shop.example/next' });
    expect((await act({ kind: 'back' })).result?.url).toBe('https://shop.example/cart');
    expect((await act({ kind: 'forward' })).result?.url).toBe('https://shop.example/next');
    expect((await act({ kind: 'reload' })).result?.url).toBe('https://shop.example/next');
  });

  it('waits for text to appear or go, for the address, or for a time', async () => {
    const { act, page } = await setup([]);
    let text = 'Loading…';
    page.scripts.waitText = () => text;
    setTimeout(() => (text = 'Order placed'), 30);
    expect((await act({ kind: 'wait', text: 'Order placed' })).error).toBeUndefined();
    expect((await act({ kind: 'wait', gone: 'Loading' })).error).toBeUndefined();
    expect((await act({ kind: 'wait', url: '/cart' })).error).toBeUndefined();
    const started = Date.now();
    expect((await act({ kind: 'wait', ms: 40 })).error).toBeUndefined();
    expect(Date.now() - started).toBeGreaterThanOrEqual(35);
  });

  it('answers BROWSER_TIMEOUT when the condition never holds', async () => {
    const { act, page } = await setup([]);
    page.scripts.waitText = () => 'nothing here';
    expect((await act({ kind: 'wait', text: 'Order placed' })).error).toEqual({ code: 'BROWSER_TIMEOUT', message: expect.stringContaining('Order placed') });
    expect((await act({ kind: 'wait', text: 'Order placed', ms: 20 })).error?.code).toBe('BROWSER_TIMEOUT');
    expect((await act({ kind: 'wait' })).error?.code).toBe('BROWSER_FAILED');
  });
});

describe('act: upload', () => {
  const fileInput = (extra: Partial<FakeElement> = {}): FakeElement => ({ id: 30, role: 'button', name: 'Attach', tag: 'input', type: 'file', ...extra });

  it('sets the files on a file input without opening a chooser, and fires input and change', async () => {
    const { act, ref, dom } = await setup([fileInput({ multiple: true, fileEvents: false })]);
    const out = await act({ kind: 'upload', ref: ref('Attach'), paths: ['/work/a.png', '/work/b.txt'] });
    expect(out.error).toBeUndefined();
    expect(out.result).toEqual({ url: 'https://shop.example/cart', title: 'Existing' });
    expect(dom.fileSets).toEqual([{ backendNodeId: 30, files: ['/work/a.png', '/work/b.txt'] }]);
    expect(dom.dispatched).toEqual(['input', 'change']);
    expect(dom.interceptFileChooser).toEqual([]);
    expect(dom.mouse).toEqual([]);
  });

  it('leaves the events to Chromium when it fired them', async () => {
    const { act, ref, dom } = await setup([fileInput()]);
    expect((await act({ kind: 'upload', ref: ref('Attach'), paths: ['/work/a.png'] })).error).toBeUndefined();
    expect(dom.dispatched).toEqual([]);
  });

  it('refuses elements that are not file inputs, disabled inputs, too many files and relative paths', async () => {
    const { act, ref, dom } = await setup([fileInput(), button({ name: 'Buy' }), textbox(), fileInput({ id: 31, name: 'Locked', enabled: false })]);
    const notFile = await act({ kind: 'upload', ref: ref('Buy'), paths: ['/work/a.png'] });
    expect(notFile.error).toEqual({ code: 'BROWSER_FAILED', message: expect.stringContaining('is not a file input (it is <button>)') });
    expect((await act({ kind: 'upload', ref: ref('Search'), paths: ['/work/a.png'] })).error?.message).toContain('<input type=text>');
    expect((await act({ kind: 'upload', ref: ref('Locked'), paths: ['/work/a.png'] })).error?.code).toBe('BROWSER_NOT_ACTIONABLE');
    expect((await act({ kind: 'upload', ref: ref('Attach'), paths: ['/work/a.png', '/work/b.png'] })).error?.message).toContain('takes one file');
    expect((await act({ kind: 'upload', ref: ref('Attach'), paths: ['a.png'] })).error?.message).toContain('absolute');
    expect((await act({ kind: 'upload', ref: ref('Attach'), paths: [] })).error?.code).toBe('BROWSER_FAILED');
    const many = Array.from({ length: 11 }, (_, i) => `/work/${i}.png`);
    expect((await act({ kind: 'upload', ref: ref('Attach'), paths: many } as never)).error?.message).toContain('at most 10');
    expect((await act({ kind: 'upload', ref: 'e999', paths: ['/work/a.png'] })).error?.code).toBe('BROWSER_REF_STALE');
    expect(dom.fileSets).toEqual([]);
  });

  it('fails when the input does not end up holding the files', async () => {
    const { act, ref } = await setup([fileInput({ multiple: true, keepOneFile: true })]);
    const out = await act({ kind: 'upload', ref: ref('Attach'), paths: ['/work/a.png', '/work/b.png'] });
    expect(out.error).toEqual({ code: 'BROWSER_FAILED', message: expect.stringContaining('holds 1 files after the upload instead of 2') });
  });
});

describe('act: dialogs, file choosers and downloads', () => {
  const dialogOnClick = (dom: FakeDom, type: string, message: string, url = 'https://shop.example/cart') => {
    dom.onMouse = (params) => {
      if (params.type === 'mouseReleased') dom.emit('Page.javascriptDialogOpening', { type, message, url });
    };
  };

  it('reports an alert and a dismissed confirm during a click', async () => {
    const { act, ref, dom } = await setup([button()]);
    dialogOnClick(dom, 'alert', 'Saved');
    expect((await act({ kind: 'click', ref: ref('Buy') })).result?.dialogs).toEqual([{ type: 'alert', message: 'Saved', handled: 'accepted' }]);
    dialogOnClick(dom, 'confirm', 'Really buy?');
    expect((await act({ kind: 'click', ref: ref('Buy') })).result?.dialogs).toEqual([{ type: 'confirm', message: 'Really buy?', handled: 'dismissed' }]);
  });

  it('accepts a confirm with onDialog accept by swapping confirm in the main world, and restores it', async () => {
    const { act, ref, dom } = await setup([button()]);
    dialogOnClick(dom, 'confirm', 'Really buy?');
    const out = await act({ kind: 'click', ref: ref('Buy') }, { onDialog: 'accept' });
    expect(out.result?.dialogs).toEqual([{ type: 'confirm', message: 'Really buy?', handled: 'accepted' }]);
    expect(dom.evaluated.find((e) => e.expression.includes('baocut:accept-confirm'))?.world).toBe('main');
    expect(dom.restored).toEqual(['restore:confirm']);
  });

  it('answers native dialogs on user tabs through CDP', async () => {
    const { act, ref, dom, page } = await setup([button()], { owner: 'user' });
    dialogOnClick(dom, 'confirm', 'Leave?');
    await act({ kind: 'click', ref: ref('Buy') }, { onDialog: 'accept' });
    expect(page.debugger.commands.filter((c) => c.method === 'Page.handleJavaScriptDialog').map((c) => c.params)).toEqual([{ accept: true }]);
    expect(dom.evaluated.some((e) => e.expression.includes('baocut:accept-confirm'))).toBe(false);
  });

  it('leaves dialogs alone when no action is running', async () => {
    const { act, ref, dom, page } = await setup([button()], { owner: 'user' });
    await act({ kind: 'click', ref: ref('Buy') });
    dom.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'later', url: 'https://shop.example/' });
    expect(page.debugger.commands.some((c) => c.method === 'Page.handleJavaScriptDialog')).toBe(false);
    expect((await act({ kind: 'wait', ms: 1 })).result?.dialogs).toBeUndefined();
  });

  it('lets a beforeunload through only with onDialog accept', async () => {
    const { act, page } = await setup([]);
    const prevented: boolean[] = [];
    const original = page.loadURL.bind(page);
    const navigateWithGuard = async (extra: Record<string, unknown>) => {
      page.loadURL = async (url: string) => {
        const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
        page.debugger.emit('message', {}, 'Page.javascriptDialogOpening', { type: 'beforeunload', message: '', url: page.url });
        page.emit('will-prevent-unload', event);
        prevented.push(event.defaultPrevented);
        if (event.defaultPrevented) return original(url);
      };
      return act({ kind: 'navigate', url: 'https://shop.example/away' }, extra);
    };
    const stay = await navigateWithGuard({});
    expect(stay.result).toMatchObject({ url: 'https://shop.example/cart', dialogs: [{ type: 'beforeunload', message: '', handled: 'dismissed' }] });
    const leave = await navigateWithGuard({ onDialog: 'accept' });
    expect(leave.result).toMatchObject({ url: 'https://shop.example/away', dialogs: [{ type: 'beforeunload', handled: 'accepted' }] });
    expect(prevented).toEqual([false, true]);
    expect(page.listenerCount('will-prevent-unload')).toBe(0);
  });

  it('reports the windows the page tried to open during the action, and nothing outside it', async () => {
    const { act, ref, dom, tabs, tab } = await setup([button({ name: 'Open docs' })]);
    dom.onMouse = (params) => {
      if (params.type !== 'mouseReleased') return;
      for (const url of ['https://docs.example/a', 'https://docs.example/a', 'https://docs.example/b']) expect(tabs.popup(tab, url)).toBe(true);
    };
    const out = await act({ kind: 'click', ref: ref('Open docs') });
    expect(out.result).toEqual({ url: 'https://shop.example/cart', title: 'Existing', popups: ['https://docs.example/a', 'https://docs.example/b'] });
    expect(tabs.popup(tab, 'https://docs.example/later')).toBe(false);
    dom.onMouse = () => {};
    expect((await act({ kind: 'click', ref: ref('Open docs') })).result).not.toHaveProperty('popups');
  });

  it('answers blocked when the action opened a file chooser', async () => {
    const chooser = await setup([button({ name: 'Upload' })]);
    chooser.dom.onMouse = (params) => {
      if (params.type === 'mouseReleased') chooser.dom.emit('Page.fileChooserOpened', { mode: 'selectSingle' });
    };
    expect((await chooser.act({ kind: 'click', ref: chooser.ref('Upload') })).result?.barrier).toBe('blocked');
    expect(chooser.dom.interceptFileChooser).toEqual([true, false]);
  });

  it('waits for the downloads the action started and reports them, at most three, without a barrier', async () => {
    const { act, ref, dom, tabs, tab } = await setup([button({ name: 'Export' })]);
    const files = ['a.csv', 'b.csv', 'c.csv', 'd.csv'].map((name) => new FakeDownload(name));
    dom.onMouse = (params) => {
      if (params.type !== 'mouseReleased') return;
      for (const file of files) expect(tabs.download(tab, file)).toBe(true);
      setTimeout(() => {
        files[0]!.finish({ path: '/tmp/x/a.csv', bytes: 12 });
        files[1]!.finish({ error: 'too-large' });
      }, 20);
      setTimeout(() => files[2]!.finish({ path: '/tmp/y/c.csv', bytes: 3 }), 40);
    };
    const out = await act({ kind: 'click', ref: ref('Export') });
    expect(out.result).toEqual({
      url: 'https://shop.example/cart',
      title: 'Existing',
      downloads: [
        { filename: 'a.csv', url: 'https://example.com/a.csv', path: '/tmp/x/a.csv', bytes: 12 },
        { filename: 'b.csv', url: 'https://example.com/b.csv', error: 'too-large' },
        { filename: 'c.csv', url: 'https://example.com/c.csv', path: '/tmp/y/c.csv', bytes: 3 },
      ],
    });
    expect(files[3]!.cancels).toEqual(['failed']);
    // 动作之外的下载不归宿主：网页标签表按用户的下载存。
    expect(tabs.download(tab)).toBe(false);
  });

  it('cancels the downloads still running when the action runs out of time, and when it is cancelled', async () => {
    const { automation, ref, dom, tabs, tab } = await setup([button({ name: 'Export' })]);
    let file = new FakeDownload('big.iso');
    dom.onMouse = (params) => {
      if (params.type === 'mouseReleased') tabs.download(tab, file);
    };
    // 时限 1.2 秒，回答要留 1 秒：等 0.2 秒左右就取消。
    const started = Date.now();
    const out = (await automation.handle(req('act', { tab, action: { kind: 'click', ref: ref('Export') } }, 1_200), new AbortController().signal)) as Outcome;
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(out.result?.downloads).toEqual([{ filename: 'big.iso', url: 'https://example.com/big.iso', error: 'timeout' }]);
    expect(file.cancels).toEqual(['timeout']);

    file = new FakeDownload('big.iso');
    const controller = new AbortController();
    const pending = automation.handle(req('act', { tab, action: { kind: 'click', ref: ref('Export') } }, 60_000), controller.signal);
    setTimeout(() => controller.abort(), 50);
    await expect(pending).rejects.toBeInstanceOf(AbortedError);
    expect(file.cancels).toEqual(['failed']);
  });
});

describe('act: a page that produces no frames (screen locked, new parked tab)', () => {
  /** 鼠标事件不返回，直到有人截一张图（那之后页面出帧，挂着的这条返回）。 */
  function stall(page: { debugger: { handler: (m: string, p: Record<string, unknown>) => unknown } }, wake: 'works' | 'fails' | 'hangs' = 'works') {
    const inner = page.debugger.handler;
    const log = { wakes: 0, mouse: 0 };
    let release: (() => void) | null = null;
    let awake = false;
    page.debugger.handler = (method, params) => {
      if (method === 'Page.captureScreenshot' && (params.clip as { width?: number } | undefined)?.width === 4) {
        log.wakes++;
        if (wake === 'fails') {
          awake = true;
          release?.();
          return Promise.reject(new Error('dialog open'));
        }
        if (wake === 'hangs') {
          awake = true;
          release?.();
          return new Promise(() => {});
        }
        awake = true;
        release?.();
        return { data: '' };
      }
      if (method === 'Input.dispatchMouseEvent') {
        log.mouse++;
        const value = inner(method, params);
        if (awake) return value;
        return new Promise((resolve) => {
          release = () => {
            release = null;
            resolve(value);
          };
        });
      }
      return inner(method, params);
    };
    return log;
  }

  it('a stalled mouse event gets exactly one wake-up screenshot, then lands; each event is sent once', async () => {
    const { act, ref, dom, page } = await setup([button()], { commandMs: 500 });
    let clicks = 0;
    dom.elements.get(10)!.onClick = () => clicks++;
    const log = stall(page);
    const out = await act({ kind: 'click', ref: ref('Buy') });
    expect(out.error).toBeUndefined();
    expect(log.wakes).toBe(1);
    expect(mouseTypes(dom)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    expect(log.mouse).toBe(3);
    expect(clicks).toBe(1);
  });

  it('no wake-up screenshot when the events return quickly', async () => {
    const { act, ref, dom, page } = await setup([button()]);
    const shots: unknown[] = [];
    const inner = page.debugger.handler;
    page.debugger.handler = (method, params) => {
      if (method === 'Page.captureScreenshot') shots.push(params);
      return inner(method, params);
    };
    await act({ kind: 'click', ref: ref('Buy') });
    await act({ kind: 'scroll', dy: 300 });
    await new Promise((r) => setTimeout(r, 60));
    expect(shots).toEqual([]);
    expect(mouseTypes(dom)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased', 'mouseMoved', 'mouseWheel']);
  });

  it('a wake-up that fails or hangs does not fail the action by itself', async () => {
    for (const mode of ['fails', 'hangs'] as const) {
      const { act, ref, dom, page } = await setup([button()], { commandMs: 500 });
      const log = stall(page, mode);
      const out = await act({ kind: 'click', ref: ref('Buy') });
      expect(out.error, mode).toBeUndefined();
      expect(log.wakes, mode).toBe(1);
      expect(mouseTypes(dom), mode).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
    }
  });

  it('a page that stays stalled still times out after the command limit (no second event)', async () => {
    const { act, ref, dom, page } = await setup([button()], { commandMs: 150 });
    const inner = page.debugger.handler;
    page.debugger.handler = (method, params) => {
      if (method === 'Input.dispatchMouseEvent') {
        dom.mouse.push(params);
        return new Promise(() => {});
      }
      return inner(method, params);
    };
    const out = await act({ kind: 'click', ref: ref('Buy') });
    expect(out.error?.code).toBe('BROWSER_TIMEOUT');
    expect(mouseTypes(dom)).toEqual(['mouseMoved']);
  });
});
