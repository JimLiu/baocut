// @vitest-environment happy-dom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AttachmentRef, TimelineItem } from '@baocut/protocol';
import { M } from '../../model/browser-copy.ts';
import { composeWebNotesMessage, webNoteToken, type DraftWebNote } from '../../model/web-notes.ts';
import { RuntimeContext } from '../../runtime/context.tsx';
import type { RuntimeSession } from '../../runtime/session.ts';
import { sentAttachmentsLabel } from '../../copy.ts';
import { UserMessage } from './messages.tsx';

const note = (id: string): DraftWebNote => ({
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
  crop: 'data:image/png;base64,AAAA',
});
const file = (id: string, fileName: string): AttachmentRef => ({ id, kind: 'image', fileName, mimeType: 'image/png', size: 10 });

const runtime = { host: { platform: 'web' }, resolveMedia: () => new Promise(() => {}) } as unknown as RuntimeSession;

function render(item: Extract<TimelineItem, { kind: 'user-message' }>) {
  return renderToStaticMarkup(createElement(RuntimeContext.Provider, { value: runtime }, createElement(UserMessage, { item, conversationId: 'conv_1' })));
}

describe('已发送消息里的网页标注', () => {
  it('标签一行在最上面，截图一行在下面（图在左、名在右），再是气泡；普通附件还在气泡里', () => {
    const text = composeWebNotesMessage('Shorten these', [note('a'), note('b')], ['shot 1.png', 'shot 2.png']);
    const html = render({
      id: 'm1',
      createdAt: '2026-11-29T00:00:00Z',
      taskId: null,
      kind: 'user-message',
      text,
      attachments: [file('f1', 'shot 1.png'), file('f2', 'shot 2.png'), file('f3', 'photo.png')],
    });
    const tokens = html.indexOf(`aria-label="${M.annotate.sent}"`);
    const shots = html.indexOf(`aria-label="${M.annotate.sentShots}"`);
    const files = html.indexOf(`aria-label="${sentAttachmentsLabel()}"`);
    const body = html.indexOf('Shorten these');
    expect(tokens).toBeGreaterThan(-1);
    expect(tokens).toBeLessThan(shots);
    expect(shots).toBeLessThan(files);
    expect(files).toBeLessThan(body);
    expect(html).toContain(webNoteToken(note('b')));
    // 截图两张在自己的一行，普通附件一张在气泡里；给智能体的那一段不进气泡。
    expect(html.match(/bc-sent-web-shot/g)).toHaveLength(2);
    expect(html.match(/bc-sent-attachment/g)).toHaveLength(1);
    expect(html.slice(shots, files)).toContain('shot 2.png');
    expect(html.slice(files)).toContain('photo.png');
    expect(html).not.toContain('&lt;web-annotations');
  });

  it('没有标注时附件照旧，名字像截图的也一样', () => {
    const html = render({ id: 'm2', createdAt: '2026-11-29T00:00:00Z', taskId: null, kind: 'user-message', text: 'hi', attachments: [file('f1', 'shot 1.png')] });
    expect(html).not.toContain(M.annotate.sentShots);
    expect(html.match(/bc-sent-attachment/g)).toHaveLength(1);
    expect(html).not.toContain('bc-sent-web-shot');
  });
});
