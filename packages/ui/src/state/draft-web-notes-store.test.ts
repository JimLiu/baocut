import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachmentRef } from '@baocut/protocol';
import { M } from '../model/browser-copy.ts';
import type { DraftWebNote } from '../model/web-notes.ts';
import { dataUrlFile, uploadWebNoteShots, useDraftWebNotes } from './draft-web-notes-store.ts';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const note = (id: string, over: Partial<DraftWebNote> = {}): DraftWebNote => ({
  id,
  tabId: 'web_a',
  url: 'https://a.example/',
  selector: `#${id}`,
  kind: 'button',
  tag: 'button',
  name: id,
  text: '',
  width: 80,
  height: 24,
  note: '',
  crop: PNG,
  ...over,
});

beforeEach(() => useDraftWebNotes.setState({ notes: {} }));

describe('网页标注的草稿', () => {
  it('按工作区分；发出去摘掉发出去的那几条，发送期间新加的留着', () => {
    const s = useDraftWebNotes.getState();
    s.add('c1', note('a'));
    s.add('c1', note('b'));
    s.add('c2', note('x'));
    s.sent('c1', ['a']);
    expect(useDraftWebNotes.getState().notes.c1!.map((n) => n.id)).toEqual(['b']);
    expect(useDraftWebNotes.getState().notes.c2).toHaveLength(1);
    s.remove('c1', 'b');
    expect(useDraftWebNotes.getState().notes).not.toHaveProperty('c1');
  });

  it('新会话说了第一句：草稿搬到会话上', () => {
    const s = useDraftWebNotes.getState();
    s.add('new:p1', note('a'));
    s.move('new:p1', 'conv_1');
    expect(useDraftWebNotes.getState().notes).toEqual({ conv_1: [expect.objectContaining({ id: 'a' })] });
  });

  it('关掉标签：那个标签上的标注一起丢', () => {
    const s = useDraftWebNotes.getState();
    s.add('c1', note('a'));
    s.add('c1', note('b', { tabId: 'web_b' }));
    s.dropTab('c1', 'web_a');
    expect(useDraftWebNotes.getState().notes.c1!.map((n) => n.id)).toEqual(['b']);
  });
});

describe('元素截图的附件', () => {
  it('data URL 变成文件；认不出时 null', async () => {
    const file = dataUrlFile(PNG, 'x.png')!;
    expect(file.name).toBe('x.png');
    expect(file.type).toBe('image/png');
    expect(file.size).toBe(8);
    expect(dataUrlFile('nope', 'x.png')).toBeNull();
  });

  it('每条一张「网页标注 N.png」；没截到图的不带；超出这条消息还能带的个数的不传', async () => {
    const upload = vi.fn(async (file: File): Promise<AttachmentRef> => ({ id: `att_${file.name}`, fileName: file.name, kind: 'image' }) as AttachmentRef);
    const result = await uploadWebNoteShots([note('a'), note('b', { crop: '' }), note('c'), note('d')], 2, upload);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.images).toEqual([M.annotate.shotName(1), undefined, M.annotate.shotName(3), undefined]);
    expect(result.attachments.map((a) => a.fileName)).toEqual([M.annotate.shotName(1), M.annotate.shotName(3)]);
  });

  it('有一张传不上去就整个失败', async () => {
    await expect(uploadWebNoteShots([note('a')], 8, async () => Promise.reject(new Error('offline')))).rejects.toThrow('offline');
  });
});
