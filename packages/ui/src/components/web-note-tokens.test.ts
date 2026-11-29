// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { M } from '../model/browser-copy.ts';
import { composeWebNotesMessage, parseWebNotesMessage, webNoteToken, type DraftWebNote } from '../model/web-notes.ts';
import { RuntimeContext } from '../runtime/context.tsx';
import type { RuntimeSession } from '../runtime/session.ts';
import { DraftWebNoteTokens, SentWebNoteTokens } from './web-note-tokens.tsx';

const note = (id: string, over: Partial<DraftWebNote> = {}): DraftWebNote => ({
  id,
  tabId: 'web_a',
  url: 'https://guide.example/start',
  selector: `#${id}`,
  kind: 'heading',
  tag: 'h1',
  name: '',
  text: `Title ${id}`,
  width: 320,
  height: 40,
  note: '',
  crop: '',
  ...over,
});

const web = { host: { platform: 'web' } } as unknown as RuntimeSession;
const render = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(createElement(RuntimeContext.Provider, { value: web }, node));

describe('网页标注的引用标签', () => {
  it('草稿一条一个标签，前面是编号，可以逐条移除', () => {
    const html = render(createElement(DraftWebNoteTokens, { notes: [note('a'), note('b')], onRemove: () => {} }));
    expect(html).toContain(webNoteToken(note('a')));
    expect(html).toContain(webNoteToken(note('b')));
    expect(html).toContain('>1</span>');
    expect(html).toContain('>2</span>');
    expect(html.match(new RegExp(M.annotate.remove, 'g'))).toHaveLength(2);
  });

  it('已发送的消息（Web 端同样）：从正文读回来，只读，没有移除', () => {
    const { notes } = parseWebNotesMessage(composeWebNotesMessage('', [note('a'), note('b')], []));
    const html = render(createElement(SentWebNoteTokens, { notes }));
    expect(html).toContain(M.annotate.sent);
    expect(html).toContain(webNoteToken(note('b')));
    expect(html).not.toContain(M.annotate.remove);
  });

  it('没有标注时什么都不画', () => {
    expect(render(createElement(SentWebNoteTokens, { notes: [] }))).toBe('');
  });
});
