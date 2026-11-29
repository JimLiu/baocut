// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { FN_PICK_INFO, NOTE_BINDING, NOTES_INSTALL, PICK_LIMITS, cropRect, fitSide, parseNotes, parseRect, pickFields, samePage, type PickInfo } from './annotate.ts';

/** 像 `Runtime.callFunctionOn` 那样把页面函数绑到元素上跑。 */
const pickInfo = (el: Element): PickInfo => (new Function(`return (${FN_PICK_INFO.replace('/*baocut:pick-info*/', '')});`)() as (this: Element) => PickInfo).call(el);

type Notes = { set(list: unknown): boolean; hide(v: boolean): boolean; picking(v: boolean): boolean; list(): { noteId: string; number: string; shown: boolean }[]; rect(id: string): unknown; reveal(id: string): boolean };
const install = (): Notes => {
  new Function(NOTES_INSTALL)();
  return (globalThis as unknown as { __baocutNotes: Notes }).__baocutNotes;
};

afterEach(() => {
  document.body.innerHTML = '';
  document.querySelector('baocut-notes')?.remove();
  delete (globalThis as Record<string, unknown>).__baocutNotes;
  delete (globalThis as Record<string, unknown>)[NOTE_BINDING];
});

describe('纯规则', () => {
  it('samePage 不看 #，解析不了的不算', () => {
    expect(samePage('https://a.example/x?y=1#top', 'https://a.example/x?y=1')).toBe(true);
    expect(samePage('https://a.example/x', 'https://a.example/y')).toBe(false);
    expect(samePage('not a url', 'not a url')).toBe(false);
  });

  it('parseNotes 逐条校验，任何一条不对整个不收', () => {
    const ok = { noteId: 'n1', number: 1, selector: '#a', url: 'https://a.example/' };
    expect(parseNotes([ok])).toEqual([ok]);
    expect(parseNotes([])).toEqual([]);
    expect(parseNotes('x')).toBeNull();
    expect(parseNotes([ok, { ...ok }])).toBeNull();
    expect(parseNotes([{ ...ok, url: 'file:///etc/passwd' }])).toBeNull();
    expect(parseNotes([{ ...ok, number: 0 }])).toBeNull();
    expect(parseNotes([{ ...ok, number: 1.5 }])).toBeNull();
    expect(parseNotes([{ ...ok, selector: '' }])).toBeNull();
    expect(parseNotes([{ ...ok, noteId: 'x'.repeat(129) }])).toBeNull();
    expect(parseNotes(Array.from({ length: 201 }, (_, i) => ({ ...ok, noteId: `n${i}` })))).toBeNull();
  });

  it('pickFields 角色名字先用无障碍节点的，按上限截', () => {
    const info: PickInfo = { tag: 'BUTTON', role: 'button', kind: 'button', label: 'Go', text: ` a\n\n b ${'x'.repeat(600)}`, selector: 's'.repeat(400), rect: { x: 0, y: 0, width: 1, height: 1 }, viewport: { width: 10, height: 10 } };
    const fields = pickFields(info, { role: 'generic', name: 'n'.repeat(100) });
    expect(fields.role).toBe('button');
    expect(fields.name).toHaveLength(PICK_LIMITS.name);
    expect(fields.text.startsWith('a b x')).toBe(true);
    expect(fields.text).toHaveLength(PICK_LIMITS.text);
    expect(fields.selector).toHaveLength(PICK_LIMITS.selector);
    expect(fields.tag).toBe('button');
    expect(pickFields(info, { role: 'link', name: '  ' })).toMatchObject({ role: 'link', name: 'Go' });
  });

  it('fitSide 按比例缩长边；cropRect 按图宽与视口宽换算并与图求交', () => {
    expect(fitSide({ width: 5120, height: 1600 }, 2560)).toEqual({ width: 2560, height: 800 });
    expect(fitSide({ width: 100, height: 50 }, 1024)).toEqual({ width: 100, height: 50 });
    expect(cropRect({ x: 10.5, y: 20, width: 100, height: 30 }, { width: 640, height: 400 }, { width: 1280, height: 800 })).toEqual({ x: 21, y: 40, width: 200, height: 60 });
    expect(cropRect({ x: -50, y: 390, width: 100, height: 100 }, { width: 640, height: 400 }, { width: 640, height: 400 })).toEqual({ x: 0, y: 390, width: 50, height: 10 });
    expect(cropRect({ x: 0, y: 900, width: 10, height: 10 }, { width: 640, height: 400 }, { width: 640, height: 400 })).toBeNull();
    expect(cropRect({ x: 0, y: 0, width: 10, height: 10 }, { width: 0, height: 0 }, { width: 640, height: 400 })).toBeNull();
  });

  it('parseRect 只收四个有限的数', () => {
    expect(parseRect({ x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    expect(parseRect({ x: 1, y: 2, width: Infinity, height: 4 })).toBeNull();
    expect(parseRect({ x: 1, y: 2, width: -1, height: 4 })).toBeNull();
    expect(parseRect(null)).toBeNull();
  });
});

describe('取元素信息的页面函数', () => {
  it('各种元素的类型、文字与选择器；输入框只报标签，不读值', () => {
    document.body.innerHTML = `<h1 id="t">Title</h1><p>Para text</p><a href="/x">Link</a><button>Press</button><img alt="Pic">
      <label for="e">Email</label><input id="e"><label>Secret <input type="password" name="pw"></label><ul><li>one</li><li>two</li></ul>
      <input type="submit" value="Send"><textarea aria-label="Body"></textarea>`;
    (document.getElementById('e') as HTMLInputElement).value = 'typed@example.com';
    (document.querySelector('[type=password]') as HTMLInputElement).value = 'hunter2';
    (document.querySelector('textarea') as HTMLTextAreaElement).value = 'draft words';
    const at = (sel: string) => pickInfo(document.querySelector(sel)!);
    expect(at('h1')).toMatchObject({ kind: 'heading', selector: '#t', text: 'Title' });
    expect(at('p')).toMatchObject({ kind: 'paragraph', text: 'Para text' });
    expect(at('a')).toMatchObject({ kind: 'link', text: 'Link' });
    expect(at('button')).toMatchObject({ kind: 'button', text: 'Press' });
    expect(at('img')).toMatchObject({ kind: 'image', text: 'Pic' });
    expect(at('#e')).toMatchObject({ kind: 'input', label: 'Email', text: 'Email' });
    expect(at('[type=password]')).toMatchObject({ kind: 'input' });
    expect(at('li:nth-of-type(2)')).toMatchObject({ kind: 'list-item', text: 'two' });
    expect(at('[type=submit]')).toMatchObject({ kind: 'button', text: 'Send' });
    expect(at('textarea')).toMatchObject({ kind: 'input', label: 'Body' });
    expect(at('#e').sensitive).toBe(false);
    expect(at('[type=password]').sensitive).toBe(true);
    expect(at('h1').sensitive).toBe(false);
    document.body.insertAdjacentHTML('beforeend', '<input id="otp" autocomplete="one-time-code"><input id="cc" autocomplete="billing cc-number">');
    expect(at('#otp').sensitive).toBe(true);
    expect(at('#cc').sensitive).toBe(true);
    const all = JSON.stringify(['#e', '[type=password]', 'textarea'].map(at));
    expect(all).not.toContain('typed@example.com');
    expect(all).not.toContain('hunter2');
    expect(all).not.toContain('draft words');
    for (const sel of ['p', 'a', 'button', 'img', 'li:nth-of-type(2)', '[type=password]']) {
      const { selector } = at(sel);
      expect(document.querySelectorAll(selector)).toHaveLength(1);
      expect(document.querySelector(selector)).toBe(document.querySelector(sel));
    }
  });

  it('id 重复时不用它；选择器从唯一的祖先 id 起，超长时从前面去掉', () => {
    document.body.innerHTML = `<div id="dup"><span>a</span></div><div id="dup"><span>b</span></div><section id="box"><div><em>x</em></div></section><section><div><em>y</em></div></section>`;
    const second = document.querySelectorAll('span')[1]!;
    const { selector } = pickInfo(second);
    expect(selector).not.toContain('#dup');
    expect(document.querySelector(selector)).toBe(second);
    expect(pickInfo(document.querySelector('em')!).selector).toBe('#box > div > em');
    let html = '<em>deep</em>';
    for (let i = 0; i < 80; i++) html = `<div><i></i>${html}</div>`;
    document.body.innerHTML = html;
    const deep = pickInfo(document.querySelector('em')!).selector;
    expect(deep.length).toBeLessThanOrEqual(PICK_LIMITS.selector);
  });

  it('宿主自己的徽标不算选中', () => {
    const notes = install();
    document.body.innerHTML = '<p id="a">x</p>';
    notes.set([{ noteId: 'n1', number: 1, selector: '#a' }]);
    expect(pickInfo(document.querySelector('baocut-notes')!)).toMatchObject({ ours: true });
  });
});

describe('徽标脚本', () => {
  it('只放编号，closed shadow root、aria-hidden；重复装不重复建；按列表增删与改号', () => {
    document.body.innerHTML = '<p id="a">x</p><p id="b">y</p>';
    // happy-dom does no layout: give the targets a box so the badges count as shown.
    for (const p of document.querySelectorAll('p')) p.getBoundingClientRect = () => ({ x: 10, y: 10, left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20, toJSON() {} }) as DOMRect;
    const notes = install();
    install();
    notes.set([{ noteId: 'n1', number: 1, selector: '#a' }, { noteId: 'n2', number: 2, selector: '#b' }, { noteId: 'n3', number: 3, selector: '#missing' }]);
    const hosts = document.querySelectorAll('baocut-notes');
    expect(hosts).toHaveLength(1);
    expect(hosts[0]!.shadowRoot).toBeNull();
    expect(hosts[0]!.getAttribute('aria-hidden')).toBe('true');
    expect(notes.list().map((n) => [n.noteId, n.number, n.shown])).toEqual([['n1', '1', true], ['n2', '2', true], ['n3', '3', false]]);
    notes.set([{ noteId: 'n2', number: 1, selector: '#b' }]);
    expect(notes.list().map((n) => [n.noteId, n.number])).toEqual([['n2', '1']]);
    notes.hide(true);
    expect(notes.list()[0]!.shown).toBe(false);
    expect(notes.reveal('nope')).toBe(false);
  });

  it('没有标注时不往页面里装东西', () => {
    const notes = install();
    notes.set([]);
    expect(document.querySelector('baocut-notes')).toBeNull();
  });
});
