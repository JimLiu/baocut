import { describe, expect, it } from 'vitest';
import { BROWSER_HOST_RESULT_SCHEMAS } from '@baocut/protocol/schemas';
import {
  FN_FACTS,
  FN_SELECT,
  dialogHandling,
  dialogRecord,
  elementFacts,
  isClipboardShortcut,
  isNavigationKey,
  isSensitiveAutocomplete,
  parseKey,
  quadBox,
  sameBox,
  waitSatisfied,
} from './actions.ts';
import { isSensitiveField } from './snapshot.ts';

/** 把页面函数在 Node 里对着一个假元素跑一遍（只用到这些函数碰的属性）。 */
function runPageFunction<T>(source: string, self: unknown, ...args: unknown[]): T {
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  const fn = new Function(`return (${source});`)() as (...a: unknown[]) => T;
  return fn.call(self, ...args);
}

type Attrs = Record<string, string>;
function fakeElement(tag: string, props: Record<string, unknown> = {}, attrs: Attrs = {}) {
  return {
    nodeType: 1,
    localName: tag,
    isContentEditable: false,
    readOnly: false,
    disabled: false,
    form: null as unknown,
    labels: [] as unknown[],
    getAttribute: (name: string) => (name in attrs ? attrs[name]! : null),
    matches: (selector: string) => selector === ':disabled' && Boolean(props.disabled),
    closest: () => null,
    ...props,
  };
}

describe('parseKey', () => {
  it('maps DOM key names to Electron key codes and adds the char event Enter needs', () => {
    expect(parseKey('Enter')).toEqual({ keyCode: 'Return', modifiers: [], char: '\r', edits: false });
    expect(parseKey('ArrowDown')).toEqual({ keyCode: 'Down', modifiers: [], edits: false });
    expect(parseKey('Escape')).toEqual({ keyCode: 'Escape', modifiers: [], edits: false });
    expect(parseKey('Shift+Tab')).toEqual({ keyCode: 'Tab', modifiers: ['shift'], char: '\t', edits: false });
    expect(parseKey('Backspace')?.edits).toBe(true);
    expect(parseKey('F5')).toEqual({ keyCode: 'F5', modifiers: [], edits: false });
  });

  it('types printable characters but not chords', () => {
    expect(parseKey('a')).toEqual({ keyCode: 'A', modifiers: [], char: 'a', edits: true });
    expect(parseKey('Shift+a')).toEqual({ keyCode: 'A', modifiers: ['shift'], char: 'A', edits: true });
    expect(parseKey('Control+A')).toEqual({ keyCode: 'A', modifiers: ['control'], edits: false });
    expect(parseKey('Meta+Enter')).toEqual({ keyCode: 'Return', modifiers: ['meta'], edits: false });
    expect(parseKey('Control++')).toEqual({ keyCode: '+', modifiers: ['control'], edits: false });
    expect(parseKey('Cmd+Shift+k')?.modifiers).toEqual(['meta', 'shift']);
  });

  it('refuses what it cannot read', () => {
    expect(parseKey('')).toBeNull();
    expect(parseKey('Hyper+A')).toBeNull();
    expect(parseKey('NotAKey')).toBeNull();
    expect(parseKey('Control+')).toBeNull();
  });
});

describe('sensitive fields', () => {
  it('follows the contract: password, one-time code, passwords and card autocomplete', () => {
    for (const ac of ['one-time-code', 'current-password', 'new-password', 'cc-number', 'billing cc-exp', 'section-a CC-CSC']) expect(isSensitiveAutocomplete(ac)).toBe(true);
    for (const ac of ['', 'email', 'username', 'off', undefined, null]) expect(isSensitiveAutocomplete(ac)).toBe(false);
    expect(isSensitiveField({ tag: 'input', type: 'password' })).toBe(true);
    expect(isSensitiveField({ tag: 'input', type: 'text', autocomplete: 'new-password' })).toBe(true);
    expect(isSensitiveField({ tag: 'input', type: 'text', autocomplete: 'email' })).toBe(false);
  });
});

describe('dialogs', () => {
  const agentTab = { nativeDialogs: false, mainOrigin: 'https://shop.example' };
  it('accepts alerts and dismisses the rest unless accept was asked for', () => {
    expect(dialogHandling('alert', undefined, { ...agentTab, accept: false })).toBe('accepted');
    expect(dialogHandling('confirm', 'https://shop.example/x', { ...agentTab, accept: false })).toBe('dismissed');
    expect(dialogHandling('beforeunload', 'https://shop.example/x', { ...agentTab, accept: false })).toBe('dismissed');
    expect(dialogHandling('confirm', 'https://shop.example/x', { ...agentTab, accept: true })).toBe('accepted');
    expect(dialogHandling('beforeunload', 'https://elsewhere.example/', { ...agentTab, accept: true })).toBe('accepted');
  });

  it('records a confirm from a frame the accept shim did not reach as dismissed', () => {
    expect(dialogHandling('confirm', 'https://ads.example/frame', { ...agentTab, accept: true })).toBe('dismissed');
    expect(dialogHandling('confirm', 'https://ads.example/frame', { nativeDialogs: true, mainOrigin: 'https://shop.example', accept: true })).toBe('accepted');
  });

  it('clips the message to the contract limit', () => {
    const record = dialogRecord('alert', 'x'.repeat(900), 'accepted');
    expect(record.message).toHaveLength(500);
    expect(BROWSER_HOST_RESULT_SCHEMAS.act.safeParse({ url: 'https://a.example/', title: '', dialogs: [record] }).success).toBe(true);
    expect(dialogRecord('confirm', undefined, 'dismissed').message).toBe('');
  });
});

describe('elementFacts', () => {
  it('fits the strict result schema, blanks sensitive form values and caps the lists', () => {
    const facts = elementFacts(
      {
        tag: 'button',
        type: 'submit',
        inForm: true,
        submits: true,
        editable: false,
        sensitive: false,
        disabled: false,
        form: Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, value: i === 1 ? 'hunter2' : 'v'.repeat(400), sensitive: i === 1 })),
      },
      { role: 'button', name: 'Pay '.repeat(100) },
    );
    expect(facts.name).toHaveLength(200);
    expect(facts.form).toHaveLength(20);
    expect(facts.form![1]).toEqual({ name: 'f1', value: '', sensitive: true });
    expect(facts.form![0]!.value).toHaveLength(200);
    expect(BROWSER_HOST_RESULT_SCHEMAS.facts.safeParse({ url: 'https://a.example/', facts }).success).toBe(true);
    expect(BROWSER_HOST_RESULT_SCHEMAS.facts.safeParse({ url: 'https://a.example/', facts: null }).success).toBe(true);
  });

  it('collapses and trims the accessible name the way the snapshot shows it, then clips', () => {
    const base = { tag: 'input', inForm: false, submits: false, editable: true, sensitive: false, disabled: false };
    expect(elementFacts(base, { role: 'textbox', name: '标题 ' }).name).toBe('标题');
    expect(elementFacts(base, { role: 'textbox', name: '\n  Post \t title\n' }).name).toBe('Post title');
    expect(elementFacts(base, { role: 'textbox', name: ` ${'a '.repeat(150)}` }).name).toBe('a '.repeat(100).slice(0, 200));
    expect(elementFacts(base, { role: 'textbox' }).name).toBe('');
  });

  it('falls back to a generic role', () => {
    expect(elementFacts({ tag: 'div', inForm: false, submits: false, editable: true, sensitive: false, disabled: false }, {}).role).toBe('generic');
  });
});

describe('clipboard and navigation keys', () => {
  const key = (spec: string) => parseKey(spec)!;
  it('treats paste, copy and cut chords as clipboard shortcuts', () => {
    for (const spec of ['Control+V', 'Meta+v', 'Control+C', 'Meta+X', 'Control+Shift+V', 'Shift+Insert', 'Control+Insert', 'Shift+Delete']) expect(isClipboardShortcut(key(spec)), spec).toBe(true);
    for (const spec of ['v', 'Shift+V', 'Alt+V', 'Control+A', 'Insert', 'Delete', 'Enter']) expect(isClipboardShortcut(key(spec)), spec).toBe(false);
  });
  it('lets only plain navigation keys and Shift+Tab through', () => {
    for (const spec of ['Tab', 'Shift+Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']) expect(isNavigationKey(key(spec)), spec).toBe(true);
    for (const spec of ['Enter', 'a', 'Backspace', 'Control+A', 'Shift+ArrowLeft', 'Control+Tab', 'Alt+Tab', 'Meta+ArrowLeft', 'F5', 'Space']) expect(isNavigationKey(key(spec)), spec).toBe(false);
  });
});

describe('FN_FACTS in the page', () => {
  it('reports search boxes (editable only) and expandable controls', () => {
    const facts = (el: unknown) => runPageFunction<{ search?: boolean; expandable?: boolean }>(FN_FACTS, el);
    const inside = (selector: string) => (sel: string) => (sel === selector ? {} : null);
    expect(facts(fakeElement('input', { type: 'search' })).search).toBe(true);
    expect(facts(fakeElement('input', { type: 'text' }, { role: 'searchbox' })).search).toBe(true);
    expect(facts(fakeElement('input', { type: 'text', closest: inside('[role~="search"], search') })).search).toBe(true);
    expect(facts(fakeElement('button', { type: 'submit', closest: inside('[role~="search"], search') })).search).toBeUndefined();
    expect(facts(fakeElement('input', { type: 'text' })).search).toBeUndefined();
    expect(facts(fakeElement('button', { type: 'button' }, { 'aria-expanded': 'false' })).expandable).toBe(true);
    expect(facts(fakeElement('button', { type: 'button' }, { 'aria-haspopup': 'menu' })).expandable).toBe(true);
    expect(facts(fakeElement('button', { type: 'button' }, { 'aria-haspopup': 'false' })).expandable).toBeUndefined();
    expect(facts(fakeElement('summary', { parentElement: { localName: 'details' } })).expandable).toBe(true);
    expect(facts(fakeElement('summary', { parentElement: { localName: 'div' } })).expandable).toBeUndefined();
    expect(facts(fakeElement('button', { type: 'button' })).expandable).toBeUndefined();
  });

  it('adds search from the searchbox role, only for editable elements, and omits false flags', () => {
    const base = { tag: 'input', inForm: false, submits: false, editable: true, sensitive: false, disabled: false };
    expect(elementFacts(base, { role: 'searchbox', name: 'Search' }).search).toBe(true);
    expect(elementFacts({ ...base, editable: false, search: true }, { role: 'searchbox' })).not.toHaveProperty('search');
    expect(elementFacts({ ...base, expandable: true }, { role: 'button' }).expandable).toBe(true);
    const plain = elementFacts(base, { role: 'textbox' });
    expect(plain).not.toHaveProperty('search');
    expect(plain).not.toHaveProperty('expandable');
    expect(BROWSER_HOST_RESULT_SCHEMAS.facts.safeParse({ url: 'https://a.example/', facts: elementFacts({ ...base, search: true, expandable: true }, { role: 'combobox' }) }).success).toBe(true);
  });
  it('reports submits per the contract', () => {
    const form = { elements: [] };
    const inForm = (attrs: Attrs) => runPageFunction<{ submits: boolean; inForm: boolean; type?: string }>(FN_FACTS, fakeElement('button', { type: attrs.type ?? 'submit', form }, attrs));
    expect(inForm({}).submits).toBe(true); // 没写 type、在表单里
    expect(inForm({ type: 'submit' }).submits).toBe(true);
    expect(inForm({ type: 'button' }).submits).toBe(false);
    expect(inForm({ type: 'reset' }).submits).toBe(false);
    const outside = runPageFunction<{ submits: boolean; inForm: boolean }>(FN_FACTS, fakeElement('button', { type: 'submit' }));
    expect(outside).toMatchObject({ submits: false, inForm: false });
    const explicitOutside = runPageFunction<{ submits: boolean }>(FN_FACTS, fakeElement('button', { type: 'submit' }, { type: 'submit' }));
    expect(explicitOutside.submits).toBe(true);
    expect(runPageFunction<{ submits: boolean }>(FN_FACTS, fakeElement('input', { type: 'image' })).submits).toBe(true);
    expect(runPageFunction<{ submits: boolean }>(FN_FACTS, fakeElement('input', { type: 'text', form })).submits).toBe(false);
  });

  it('reports editable and sensitive inputs and the filled fields of the form', () => {
    const fields = [
      fakeElement('input', { type: 'email', value: 'me@example.com' }, { name: 'email' }),
      fakeElement('input', { type: 'password', value: 'hunter2' }, { name: 'password' }),
      fakeElement('input', { type: 'hidden', value: 'csrf' }, { name: 'token' }),
      fakeElement('input', { type: 'checkbox', checked: false, value: 'yes' }, { name: 'news' }),
      fakeElement('input', { type: 'checkbox', checked: true, value: 'yes' }, { name: 'terms' }),
      fakeElement('input', { type: 'text', value: '' }, { name: 'empty' }),
      fakeElement('select', { type: 'select-one', selectedOptions: [{ label: 'Blue', value: 'b' }] }, { name: 'color' }),
      fakeElement('textarea', { type: 'textarea', value: 'Hello' }, { name: 'note' }),
    ];
    const form = { elements: fields };
    const submit = runPageFunction<{ form: { name: string; value: string; sensitive: boolean }[] }>(FN_FACTS, fakeElement('button', { type: 'submit', form }));
    expect(submit.form).toEqual([
      { name: 'email', value: 'me@example.com', sensitive: false },
      { name: 'password', value: '', sensitive: true },
      { name: 'terms', value: 'yes', sensitive: false },
      { name: 'color', value: 'Blue', sensitive: false },
      { name: 'note', value: 'Hello', sensitive: false },
    ]);
    expect(runPageFunction<{ editable: boolean; sensitive: boolean }>(FN_FACTS, fakeElement('input', { type: 'password' }))).toMatchObject({ editable: true, sensitive: true });
  });

  it('names form fields by what the user sees: label, aria-label, placeholder, then name, then id', () => {
    const all = { 'aria-label': 'Aria', placeholder: 'Hint', name: 'raw' };
    const text = (value: string) => ({ type: 'text', value, id: 'theId' });
    const fields = [
      fakeElement('input', { ...text('a'), labels: [{ innerText: '  Post\n title ' }] }, all),
      fakeElement('input', { ...text('b'), labels: [{ innerText: '', textContent: 'From text' }] }, all),
      fakeElement('input', { ...text('c'), labels: [{ innerText: '   ' }] }, all),
      fakeElement('input', text('d'), { placeholder: 'Hint', name: 'raw' }),
      fakeElement('input', text('e'), { name: 'raw' }),
      fakeElement('input', text('f')),
      fakeElement('input', { type: 'text', value: 'g', id: '' }),
      fakeElement('input', { ...text('h'), labels: [{ innerText: 'L'.repeat(300) }] }),
    ];
    const submit = runPageFunction<{ form: { name: string; value: string }[] }>(FN_FACTS, fakeElement('button', { type: 'submit', form: { elements: fields } }));
    expect(submit.form.map((f) => f.name)).toEqual(['Post title', 'From text', 'Aria', 'Hint', 'raw', 'theId', '', 'L'.repeat(200)]);
    expect(runPageFunction<{ sensitive: boolean }>(FN_FACTS, fakeElement('input', { type: 'text' }, { autocomplete: 'one-time-code' })).sensitive).toBe(true);
    expect(runPageFunction<{ editable: boolean }>(FN_FACTS, fakeElement('input', { type: 'text', readOnly: true })).editable).toBe(false);
    expect(runPageFunction<{ editable: boolean }>(FN_FACTS, fakeElement('input', { type: 'checkbox' })).editable).toBe(false);
    expect(runPageFunction<{ editable: boolean }>(FN_FACTS, fakeElement('div', { isContentEditable: true })).editable).toBe(true);
    expect(runPageFunction<{ disabled: boolean }>(FN_FACTS, fakeElement('button', { type: 'button', disabled: true })).disabled).toBe(true);
    expect(runPageFunction<{ disabled: boolean }>(FN_FACTS, fakeElement('div', {}, { 'aria-disabled': 'true' })).disabled).toBe(true);
    expect(runPageFunction<{ href?: string }>(FN_FACTS, fakeElement('a', { href: 'https://example.com/next' })).href).toBe('https://example.com/next');
  });
});

describe('FN_SELECT in the page', () => {
  const select = (multiple = false) => {
    const options = [
      { value: 'r', label: 'Red', text: 'Red', selected: false, disabled: false },
      { value: 'g', label: 'Green', text: 'Green', selected: true, disabled: false },
      { value: 'x', label: 'Gone', text: 'Gone', selected: false, disabled: true },
    ];
    const events: string[] = [];
    const el = {
      localName: 'select',
      multiple,
      options,
      get selectedOptions() {
        return options.filter((o) => o.selected);
      },
      focus: () => {},
      dispatchEvent: (event: { type: string }) => events.push(event.type),
    };
    return { el, events, options };
  };

  it('selects by value or by label and fires input and change', () => {
    const { el, events } = select();
    expect(runPageFunction(FN_SELECT, el, ['Red'])).toEqual({ ok: true, selected: ['r'] });
    expect(events).toEqual(['input', 'change']);
    expect(runPageFunction(FN_SELECT, el, ['g'])).toEqual({ ok: true, selected: ['g'] });
  });

  it('refuses missing, disabled and too many options without touching the page', () => {
    const { el, events } = select();
    expect(runPageFunction(FN_SELECT, el, ['Purple'])).toEqual({ ok: false, reason: 'missing', value: 'Purple' });
    expect(runPageFunction(FN_SELECT, el, ['Gone'])).toEqual({ ok: false, reason: 'disabled-option', value: 'Gone' });
    expect(runPageFunction(FN_SELECT, el, ['r', 'g'])).toEqual({ ok: false, reason: 'single' });
    expect(events).toEqual([]);
    expect(runPageFunction(FN_SELECT, select(true).el, ['r', 'g'])).toEqual({ ok: true, selected: ['r', 'g'] });
    expect(runPageFunction(FN_SELECT, { localName: 'div' }, ['r'])).toEqual({ ok: false, reason: 'not-select' });
  });
});

describe('wait and geometry', () => {
  it('checks text, gone and url with collapsed whitespace', () => {
    const page = { text: 'Order\n  placed   successfully', url: 'https://shop.example/done?id=1' };
    expect(waitSatisfied({ text: 'placed successfully' }, page)).toBe(true);
    expect(waitSatisfied({ text: 'failed' }, page)).toBe(false);
    expect(waitSatisfied({ gone: 'Loading' }, page)).toBe(true);
    expect(waitSatisfied({ gone: 'Order' }, page)).toBe(false);
    expect(waitSatisfied({ url: '/done' }, page)).toBe(true);
    expect(waitSatisfied({ text: 'Order', url: '/cart' }, page)).toBe(false);
  });

  it('takes the centre of a quad and compares samples', () => {
    const box = quadBox([10, 20, 110, 20, 110, 60, 10, 60]);
    expect(box).toEqual({ x: 10, y: 20, width: 100, height: 40, cx: 60, cy: 40 });
    expect(quadBox([0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
    expect(sameBox(box, { ...box!, x: 10.2 })).toBe(true);
    expect(sameBox(box, { ...box!, x: 12 })).toBe(false);
    expect(sameBox(null, box)).toBe(false);
  });
});
