import { create } from 'zustand';
import type { MessageFile } from '../host.ts';
import { MAX_ATTACHMENTS_PER_MESSAGE } from '@baocut/protocol';

export type DraftFile = Pick<MessageFile, 'path' | 'kind'>;
const EMPTY: DraftFile[] = [];

interface DraftFilesStore {
  files: Record<string, DraftFile[]>;
  /** `max`：这个输入框一条消息能带几个，缺省同附件；返回没放下的个数。 */
  add(key: string, files: readonly DraftFile[], max?: number): number;
  remove(key: string, path: string): void;
  /** 只清掉本次发出的引用；发送期间新加的文件保留。 */
  sent(key: string, paths: readonly string[]): void;
}

/** 本机引用按会话草稿存；只带路径，不改 Agent 的权限范围。 */
export const useDraftFiles = create<DraftFilesStore>()((set, get) => ({
  files: {},
  add(key, incoming, max = MAX_ATTACHMENTS_PER_MESSAGE) {
    const next = [...(get().files[key] ?? EMPTY)];
    let rejected = 0;
    for (const file of incoming) {
      if (!file.path || next.some(entry => entry.path === file.path)) continue;
      if (next.length >= max) rejected++;
      else next.push({ path: file.path, kind: file.kind });
    }
    set(state => ({ files: { ...state.files, [key]: next } }));
    return rejected;
  },
  remove(key, path) { get().sent(key, [path]); },
  sent(key, paths) {
    const removed = new Set(paths);
    set(state => {
      const files = { ...state.files };
      const rest = (files[key] ?? EMPTY).filter(file => !removed.has(file.path));
      if (rest.length) files[key] = rest;
      else delete files[key];
      return { files };
    });
  },
}));

export function useDraftFileList(key: string): DraftFile[] {
  return useDraftFiles(state => state.files[key] ?? EMPTY);
}
