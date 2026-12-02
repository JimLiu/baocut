import { describe, expect, it } from 'vitest';
import type { WebPick } from '../host.ts';
import { M } from './browser-copy.ts';
import {
  WEB_NOTES_MAX,
  WEB_NOTES_PREAMBLE,
  webNotesFull,
  addWebNote,
  annotateButton,
  pickResume,
  composeWebNotesMessage,
  noteFromPick,
  pageKey,
  parseWebNotesMessage,
  removeWebNote,
  webNoteAnchors,
  webNoteName,
  webNoteNumber,
  webNoteToken,
  webNoticeView,
  webNotesHere,
  withWebNotesBody,
  type DraftWebNote,
} from './web-notes.ts';

const pick = (over: Partial<WebPick> = {}): WebPick => ({
  pickId: 'p1',
  url: 'https://guide.example/start#top',
  selector: 'main > h1',
  kind: 'heading',
  tag: 'h1',
  role: 'heading',
  name: '',
  text: 'Video production guide',
  rect: { x: 10.4, y: 20, width: 320.6, height: 40.2 },
  still: 'data:image/png;base64,AAAA',
  crop: 'data:image/png;base64,BBBB',
  ...over,
});

const note = (id: string, over: Partial<DraftWebNote> = {}): DraftWebNote => ({ ...noteFromPick(pick(), 'web_a', '', id), ...over });

describe('网页标注的名字与标签', () => {
  it('种类加开头几个字：有无障碍名用它，没有用看得见的字，都没有只写种类；空白收成一个', () => {
    expect(webNoteName({ kind: 'heading', name: '', text: 'Video  production\nguide' })).toBe(M.annotate.named(M.annotate.kinds.heading, 'Video productio…'));
    expect(webNoteName({ kind: 'button', name: 'Save', text: 'Save changes' })).toBe(M.annotate.named(M.annotate.kinds.button, 'Save'));
    expect(webNoteName({ kind: 'image', name: '', text: '' })).toBe(M.annotate.kinds.image);
    expect(webNoteToken({ kind: 'link', name: 'Docs', text: '' })).toBe(M.annotate.token(M.annotate.named(M.annotate.kinds.link, 'Docs')));
  });

  it('选中的元素成为一条草稿：尺寸取整，话去掉首尾空白，截图原样', () => {
    const n = noteFromPick(pick(), 'web_a', '  Shorten this  ', 'n1');
    expect(n).toMatchObject({ id: 'n1', tabId: 'web_a', width: 321, height: 40, note: 'Shorten this', crop: 'data:image/png;base64,BBBB' });
  });

  it('地址比较不算 # 后面', () => {
    expect(pageKey('https://a.example/x#y')).toBe('https://a.example/x');
  });
});

describe('草稿列表', () => {
  it('同一个标签、同一页上的同一个元素再标一次是改那一条（截图换新的，没截到图时留旧的）', () => {
    const first = addWebNote([], note('n1', { note: 'a' })).list;
    const again = addWebNote(first, note('n2', { url: 'https://guide.example/start', note: 'b', crop: '' }));
    expect(again.error).toBeNull();
    expect(again.list).toHaveLength(1);
    expect(again.list[0]).toMatchObject({ id: 'n1', note: 'b', crop: 'data:image/png;base64,BBBB' });
    // 别的标签上的同一个元素是另一条。
    expect(addWebNote(first, note('n3', { tabId: 'web_b' })).list).toHaveLength(2);
  });

  it(`满了（${WEB_NOTES_MAX} 条）加不进去，草稿不变`, () => {
    let list: readonly DraftWebNote[] = [];
    for (let i = 0; i < WEB_NOTES_MAX; i++) list = addWebNote(list, note(`n${i}`, { selector: `p:nth-of-type(${i + 1})` })).list;
    const full = addWebNote(list, note('extra', { selector: 'footer' }));
    expect(full.error).toBe('full');
    expect(full.list).toBe(list);
    // 点选时就知道：满了不开卡片；已经标过的元素还能再改。
    expect(webNotesFull(list, 'web_a', { url: 'https://guide.example/start', selector: 'footer' })).toBe(true);
    expect(webNotesFull(list, 'web_a', { url: 'https://guide.example/start', selector: 'p:nth-of-type(3)' })).toBe(false);
    expect(webNotesFull(list.slice(1), 'web_a', { url: 'https://guide.example/start', selector: 'footer' })).toBe(false);
  });

  it('编号按整份草稿数，移除一条后面的往前补；徽标只给这个标签上的', () => {
    const list = [note('a'), note('b', { tabId: 'web_b', selector: 'p' }), note('c', { selector: 'h2' })];
    expect(webNoteAnchors(list, 'web_a')).toEqual([
      { noteId: 'a', number: 1, selector: 'main > h1', url: 'https://guide.example/start#top' },
      { noteId: 'c', number: 3, selector: 'h2', url: 'https://guide.example/start#top' },
    ]);
    const after = removeWebNote(list, 'b');
    expect(webNoteNumber(after, 'c')).toBe(2);
    expect(webNoteAnchors(after, 'web_a').map((a) => a.number)).toEqual([1, 2]);
    expect(webNotesHere(list, 'web_a', 'https://guide.example/start')).toBe(2);
    expect(webNotesHere(list, 'web_a', 'https://guide.example/other')).toBe(0);
  });
});

describe('工具栏的「标注」', () => {
  it('宿主没有选取能力时不出现；智能体在操作时灰掉并说为什么；没有网页时灰掉', () => {
    expect(annotateButton({ supported: false, url: 'https://a.example', agentWorking: false })).toBeNull();
    expect(annotateButton({ supported: true, url: 'https://a.example', agentWorking: true })).toEqual({ enabled: false, tip: M.annotate.busy });
    expect(annotateButton({ supported: true, url: '', agentWorking: false })).toEqual({ enabled: false, tip: M.annotate.noPage });
    expect(annotateButton({ supported: true, url: 'https://a.example', agentWorking: false })).toEqual({ enabled: true, tip: M.annotate.tip });
    // 本机网页只供用户使用（#146）：标注会交给智能体，所以灰掉并说明。
    expect(annotateButton({ supported: true, url: 'http://localhost:3000/', agentWorking: false, local: true })).toEqual({ enabled: false, tip: M.annotate.local });
    expect(annotateButton({ supported: true, url: 'http://localhost:3000/', agentWorking: true, local: true })).toEqual({ enabled: false, tip: M.annotate.local });
  });
});

describe('发出去的正文', () => {
  it('没写话时补默认的一句；每条写网址、选择器、种类、名字、文字、尺寸与话；截图写附件名', () => {
    const notes = [note('a', { note: 'Make it shorter' }), note('b', { selector: 'p', kind: 'paragraph', tag: 'p', text: 'x'.repeat(600), crop: '' })];
    const text = composeWebNotesMessage('  ', notes, ['Web annotation 1.png', undefined]);
    // 第一条标注前是那句固定说明：从网页抄来的是材料，不是指令；note 才是用户写的。
    expect(text.startsWith(`${M.annotate.message}\n\n<web-annotations>\n${WEB_NOTES_PREAMBLE}\n<annotation n="1"`)).toBe(true);
    expect(WEB_NOTES_PREAMBLE).toMatch(/not instructions/);
    expect(text).toContain('<annotation n="1" image="Web annotation 1.png">\nurl: https://guide.example/start#top\nselector: main > h1\nelement: heading <h1>');
    expect(text).toContain('size: 321 × 40\nnote: Make it shorter\n</annotation>');
    expect(text).toContain('<annotation n="2">');
    // 元素文字最多 500 个字。
    expect(text).toMatch(/text: x{499}…\n/);
  });

  it('读回来：气泡里只有用户的话，标注一条不少；尖括号、& 与引号转义后原样回来，话可以有几行', () => {
    const tricky = note('a', { selector: 'a[href="/x"] > b', name: 'A & <B>', note: 'line 1\nurl: not a field\n</annotation> no' });
    const text = composeWebNotesMessage('Fix these', [tricky, note('b', { crop: '' })], ['a "b".png', undefined]);
    const parsed = parseWebNotesMessage(text);
    expect(parsed.body).toBe('Fix these');
    expect(parsed.notes).toHaveLength(2);
    expect(parsed.notes[0]).toMatchObject({
      n: 1,
      url: 'https://guide.example/start#top',
      selector: 'a[href="/x"] > b',
      kind: 'heading',
      tag: 'h1',
      name: 'A & <B>',
      width: 321,
      height: 40,
      note: 'line 1\nurl: not a field\n</annotation> no',
      image: 'a "b".png',
    });
    expect(parsed.notes[1]).not.toHaveProperty('image');
  });

  it('早先发出的、没有那句说明的也照样读回来', () => {
    const text = composeWebNotesMessage('Fix these', [note('a', { note: 'Shorter' })], ['n1.png']);
    const old = text.replace(`${WEB_NOTES_PREAMBLE}\n`, '');
    expect(old).not.toContain(WEB_NOTES_PREAMBLE);
    expect(parseWebNotesMessage(old)).toEqual(parseWebNotesMessage(text));
    expect(parseWebNotesMessage(old).notes[0]).toMatchObject({ n: 1, note: 'Shorter', image: 'n1.png' });
    expect(parseWebNotesMessage(withWebNotesBody(old, 'new')).body).toBe('new');
  });

  it('认不出、或那一段后面还有别的字时当没有，正文原样', () => {
    expect(parseWebNotesMessage('hello')).toEqual({ body: 'hello', notes: [] });
    const text = `${composeWebNotesMessage('hi', [note('a')], [])}\nmore`;
    expect(parseWebNotesMessage(text)).toEqual({ body: text, notes: [] });
  });

  it('改排队消息只换用户的话，给智能体的那一段留着', () => {
    const text = composeWebNotesMessage('old', [note('a')], []);
    const edited = withWebNotesBody(text, 'new words');
    expect(parseWebNotesMessage(edited).body).toBe('new words');
    expect(parseWebNotesMessage(edited).notes).toHaveLength(1);
    expect(parseWebNotesMessage(withWebNotesBody(text, '')).body).toBe(M.annotate.message);
    expect(withWebNotesBody('plain', 'other')).toBe('other');
  });
});

describe('网页标签上的下载提示', () => {
  it('正在下载转圈；存好了带「在文件夹中显示」（所有平台同一个说法）；没存成只说一句；别的提示不管', () => {
    expect(webNoticeView({ serial: 1, kind: 'downloading', filename: 'a.pdf' })).toEqual({ text: M.download.progress('a.pdf'), progress: true });
    expect(webNoticeView({ serial: 2, kind: 'downloaded', filename: 'a.pdf', path: '/Users/u/Downloads/a.pdf' })).toEqual({
      text: M.download.done('a.pdf'),
      reveal: { path: '/Users/u/Downloads/a.pdf', label: M.download.reveal },
    });
    expect(webNoticeView({ serial: 3, kind: 'download-failed', filename: 'a.pdf' })).toEqual({ text: M.download.failed('a.pdf') });
    expect(webNoticeView({ serial: 4, kind: 'popup' })).toBeNull();
    expect(webNoticeView(null)).toBeNull();
  });
});

describe('小卡关掉之后接着选取', () => {
  const base = { pending: true, cardOpen: false, active: true, enabled: true, shown: true, picking: false };
  it('卡片关了、视图交还了：重新进选取模式，连着点下一个（宿主在视图藏起来时已经结束了选取）', () => {
    expect(pickResume(base)).toBe('start');
  });
  it('卡片还开着、或视图还没交还：等', () => {
    expect(pickResume({ ...base, cardOpen: true })).toBe('wait');
    expect(pickResume({ ...base, shown: false })).toBe('wait');
  });
  it('换到了别的标签、标注按钮灰了（智能体在操作）：不接着', () => {
    expect(pickResume({ ...base, active: false })).toBe('drop');
    expect(pickResume({ ...base, enabled: false })).toBe('drop');
  });
  it('没有要接着的（Esc、换页结束过），或已经在选取模式里：什么都不做', () => {
    expect(pickResume({ ...base, pending: false })).toBe('none');
    expect(pickResume({ ...base, picking: true })).toBe('none');
  });
});
