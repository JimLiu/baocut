import { create } from 'zustand';
import type { AttachmentRef } from '@baocut/protocol';
import { addWebNote, removeWebNote, type DraftWebNote } from '../model/web-notes.ts';
import { M } from '../model/browser-copy.ts';

/**
 * 网页标注的草稿（产品设计 §3.2.3「网页标注」，原型 store.jsx 的 `webNotes[book]`）：按**工作区**分（`workspaceKey`，同输入框草稿的键），
 * 因为标注挂在功能区的网页标签上，标签换着看、徽标也要留着。输入框上方一条一个标签，发送时随消息交出去，发出去的那几条摘掉。
 * 只在这个窗口里，不持久化（同视频标注）。
 */
interface DraftWebNotesStore {
  notes: Record<string, readonly DraftWebNote[]>;
  /** 加一条（同一个元素再标一次是改那一条）；满了返回 `full`，草稿不变。 */
  add(book: string, note: DraftWebNote): 'full' | null;
  remove(book: string, id: string): void;
  /** 关掉一个网页标签：那个标签上的标注一起丢（徽标没处画了）。 */
  dropTab(book: string, tabId: string): void;
  clear(book: string): void;
  /** 发出去了：摘掉发出去的那几条（发送期间新加的留着）。 */
  sent(book: string, ids: readonly string[]): void;
  /** 新会话说了第一句：草稿跟着工作区搬到会话上。 */
  move(from: string, to: string): void;
}

const EMPTY: readonly DraftWebNote[] = [];

export const useDraftWebNotes = create<DraftWebNotesStore>()((set, get) => {
  const write = (book: string, next: readonly DraftWebNote[]) =>
    set((s) => {
      if ((s.notes[book] ?? EMPTY) === next) return {};
      const notes = { ...s.notes };
      if (next.length) notes[book] = next;
      else delete notes[book];
      return { notes };
    });
  const list = (book: string) => get().notes[book] ?? EMPTY;
  return {
    notes: {},
    add: (book, note) => {
      const result = addWebNote(list(book), note);
      if (!result.error) write(book, result.list);
      return result.error;
    },
    remove: (book, id) => write(book, removeWebNote(list(book), id)),
    dropTab: (book, tabId) => {
      const before = list(book);
      const after = before.filter((n) => n.tabId !== tabId);
      if (after.length !== before.length) write(book, after);
    },
    clear: (book) => write(book, EMPTY),
    sent: (book, ids) => {
      const gone = new Set(ids);
      const before = list(book);
      const after = before.filter((n) => !gone.has(n.id));
      if (after.length !== before.length) write(book, after);
    },
    move: (from, to) => {
      if (from === to) return;
      const moving = list(from);
      if (!moving.length) return;
      set((s) => {
        const { [from]: _gone, ...notes } = s.notes;
        return { notes: { ...notes, [to]: [...(s.notes[to] ?? EMPTY), ...moving] } };
      });
    },
  };
});

/** 这个工作区草稿里的网页标注；没有时是同一个空数组（订阅不抖）。 */
export function useDraftWebNoteList(book: string | null | undefined): readonly DraftWebNote[] {
  return useDraftWebNotes((s) => (book ? (s.notes[book] ?? EMPTY) : EMPTY));
}

/** data URL → 文件（元素截图上传成附件用）。 */
export function dataUrlFile(dataUrl: string, name: string): File | null {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) return null;
  const type = match[1] || 'image/png';
  try {
    const raw = match[2] ? atob(match[3]!) : decodeURIComponent(match[3]!);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return new File([bytes], name, { type });
  } catch {
    return null;
  }
}

/**
 * 发送前把每条标注的元素截图各传一次，作为这条消息的附件（「网页标注 N.png」，N 是标注的编号）；元素不在视口里、没截到图的
 * 那条不带附件。`room` 是这条消息还能带几个附件：超出的截图不传，标注照样发（正文里有选择器和文字）。
 * 返回附件与每条标注那张图的文件名（`composeWebNotesMessage` 的 `images`）。有一张传不上去就整个抛出，草稿留着。
 */
export async function uploadWebNoteShots(
  notes: readonly DraftWebNote[],
  room: number,
  upload: (file: File) => Promise<AttachmentRef>,
): Promise<{ attachments: AttachmentRef[]; images: (string | undefined)[] }> {
  let left = Math.max(0, room);
  const files = notes.map((n, i) => {
    if (!n.crop || left <= 0) return null;
    const file = dataUrlFile(n.crop, M.annotate.shotName(i + 1));
    if (file) left -= 1;
    return file;
  });
  const refs = await Promise.all(files.map((file) => (file ? upload(file) : Promise.resolve(null))));
  return {
    attachments: refs.filter((r): r is AttachmentRef => !!r),
    images: files.map((file) => file?.name),
  };
}
