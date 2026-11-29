import { describe, expect, it } from 'vitest';
import { RefTable, domFacts, fingerprintMatches, renderSnapshot, type AXNode, type DomNode } from './snapshot.ts';

const v = (value: unknown) => ({ type: 'string', value });

function ax(nodeId: string, role: string, name: string, extra: Partial<AXNode> = {}): AXNode {
  return { nodeId, role: v(role), name: v(name), ...extra };
}

/** 一个小页面：标题、链接、两个输入框（一个是密码）、禁用的按钮、看不见的按钮。 */
function page(): { nodes: AXNode[]; dom: DomNode } {
  const nodes: AXNode[] = [
    ax('1', 'RootWebArea', 'Sign in', { childIds: ['2', '3', '4', '5', '6', '7', '8'], backendDOMNodeId: 1 }),
    ax('2', 'heading', 'Welcome', { parentId: '1', backendDOMNodeId: 2, properties: [{ name: 'level', value: { type: 'integer', value: 1 } }] }),
    ax('3', 'link', 'Home', { parentId: '1', backendDOMNodeId: 3, childIds: ['31'] }),
    ax('31', 'StaticText', 'Home', { parentId: '3' }),
    ax('4', 'textbox', 'Email', { parentId: '1', backendDOMNodeId: 4, value: v('me@example.com') }),
    ax('5', 'textbox', 'Password', { parentId: '1', backendDOMNodeId: 5, value: v('hunter2') }),
    ax('6', 'button', 'Submit', { parentId: '1', backendDOMNodeId: 6, properties: [{ name: 'disabled', value: { type: 'boolean', value: true } }] }),
    ax('7', 'button', 'Ghost', { parentId: '1', backendDOMNodeId: 7, properties: [{ name: 'hidden', value: { type: 'boolean', value: true } }] }),
    ax('8', 'checkbox', 'Remember me', { parentId: '1', backendDOMNodeId: 8, properties: [{ name: 'checked', value: { type: 'tristate', value: 'true' } }] }),
  ];
  const el = (backendNodeId: number, localName: string, attributes: string[] = []): DomNode => ({ backendNodeId, nodeType: 1, localName, nodeName: localName.toUpperCase(), attributes });
  const dom: DomNode = {
    backendNodeId: 1,
    nodeType: 9,
    children: [el(2, 'h1'), el(3, 'a'), el(4, 'input', ['type', 'email']), el(5, 'input', ['type', 'password']), el(6, 'button'), el(7, 'button'), el(8, 'input', ['type', 'checkbox'])],
  };
  return { nodes, dom };
}

describe('renderSnapshot', () => {
  it('numbers visible, enabled interactive elements and writes their states', () => {
    const { nodes, dom } = page();
    const refs = new RefTable();
    const out = renderSnapshot(nodes, domFacts(dom), refs, { mode: 'interactive' });
    expect(out.text.split('\n')).toEqual([
      '- heading "Welcome" level=1',
      '- link "Home" [ref=e1]',
      '- textbox "Email" [ref=e2] value="me@example.com"',
      '- textbox "Password" [ref=e3]',
      '- button "Submit" disabled',
      '- checkbox "Remember me" [ref=e4] checked',
    ]);
    expect(out.truncated).toBe(false);
    expect(out.refs).toBe(4);
    expect(refs.get('e3')).toEqual({ backendNodeId: 5, fingerprint: { role: 'textbox', name: 'Password', tag: 'input', type: 'password' } });
  });

  it('never writes the value of sensitive fields', () => {
    const { nodes, dom } = page();
    (dom.children![2]!.attributes as string[]).push('autocomplete', 'cc-number');
    (dom.children![3]!.attributes as string[]).splice(0, 2, 'type', 'text', 'autocomplete', 'one-time-code');
    const out = renderSnapshot(nodes, domFacts(dom), new RefTable(), { mode: 'full' });
    expect(out.text).not.toContain('me@example.com');
    expect(out.text).not.toContain('hunter2');
  });

  it('keeps refs stable for the same node across snapshots', () => {
    const { nodes, dom } = page();
    const refs = new RefTable();
    renderSnapshot(nodes, domFacts(dom), refs, { mode: 'interactive' });
    const again = renderSnapshot(nodes, domFacts(dom), refs, { mode: 'interactive' });
    expect(again.text).toContain('- link "Home" [ref=e1]');
    expect(again.text).toContain('- checkbox "Remember me" [ref=e4]');
  });

  it('lists text in full mode without repeating a link name', () => {
    const { nodes, dom } = page();
    nodes.push(ax('9', 'StaticText', 'Fine print', { parentId: '1' }));
    nodes[0]!.childIds!.push('9');
    const out = renderSnapshot(nodes, domFacts(dom), new RefTable(), { mode: 'full' });
    expect(out.text).toContain('- text "Fine print"');
    expect(out.text).not.toContain('- text "Home"');
  });

  it('stops at the character budget and at the ref cap with a tail line', () => {
    const many: AXNode[] = [ax('r', 'RootWebArea', '', { childIds: [] })];
    for (let i = 0; i < 50; i++) {
      many.push(ax(`b${i}`, 'button', `Button ${i}`, { parentId: 'r', backendDOMNodeId: 100 + i }));
      many[0]!.childIds!.push(`b${i}`);
    }
    const byChars = renderSnapshot(many, new Map(), new RefTable(), { mode: 'interactive', maxChars: 300 });
    expect(byChars.truncated).toBe(true);
    expect(byChars.text.length).toBeLessThanOrEqual(300);
    expect(byChars.text.split('\n').at(-1)).toMatch(/^- \[truncated/);
    const byRefs = renderSnapshot(many, new Map(), new RefTable(), { mode: 'interactive', maxRefs: 3 });
    expect(byRefs.refs).toBe(3);
    expect(byRefs.truncated).toBe(true);
  });

  it('caps indentation at six levels in interactive mode', () => {
    const nodes: AXNode[] = [ax('r', 'RootWebArea', '', { childIds: ['n0'] })];
    for (let i = 0; i < 10; i++) nodes.push(ax(`n${i}`, 'navigation', `Level ${i}`, { parentId: i === 0 ? 'r' : `n${i - 1}`, childIds: i < 9 ? [`n${i + 1}`] : [] }));
    const lines = renderSnapshot(nodes, new Map(), new RefTable(), { mode: 'interactive' }).text.split('\n');
    expect(lines[9]!.match(/^ */)![0].length).toBe(12);
  });
});

describe('fingerprintMatches', () => {
  it('matches the same element and rejects a changed one', () => {
    const entry = { backendNodeId: 6, fingerprint: { role: 'button', name: 'Buy', tag: 'button', type: '' } };
    expect(fingerprintMatches(entry, ax('x', 'button', 'Buy'), { tag: 'button' })).toBe(true);
    expect(fingerprintMatches(entry, ax('x', 'button', 'Delete'), { tag: 'button' })).toBe(false);
    expect(fingerprintMatches(entry, ax('x', 'button', 'Buy', { ignored: true }), { tag: 'button' })).toBe(false);
    expect(fingerprintMatches(entry, undefined, undefined)).toBe(false);
  });
});
