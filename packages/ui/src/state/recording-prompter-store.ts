import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_PROMPTER, mergePrompterPrefs, type PrompterPrefs } from '../model/recording-prompter.ts';

/**
 * 录制提词器记在本机的稿子与外观（docs/design/teleprompter §3、§8）：开没开、稿子、滚动方式、语言、速度、字号、不透明度、镜像、
 * 位置与大小。念到哪不记。主窗口、启动器、控制条与提词窗是同一个源，共用这一份 localStorage：稿子与外观只由提词窗写，
 * 开没开谁按谁写（`setPrompterOpen`），别的窗口在 `storage` 事件里读回来。
 */
export const PROMPTER_STORAGE = 'baocut.recording.prompter';

export interface PrompterStore extends PrompterPrefs {
  patch(patch: Partial<PrompterPrefs>): void;
}

export const useRecordingPrompter = create<PrompterStore>()(
  persist(
    (set) => ({
      ...DEFAULT_PROMPTER,
      patch: (patch) => set(patch),
    }),
    {
      name: PROMPTER_STORAGE,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ patch: _patch, ...prefs }) => prefs,
      merge: (saved, current) => ({ ...current, ...mergePrompterPrefs(saved) }),
    },
  ),
);

/** 记下开没开。先读回最新的那份再写：提词窗里可能刚改过稿子，这边手上的还是旧的。 */
export function setPrompterOpen(open: boolean): void {
  void useRecordingPrompter.persist.rehydrate();
  useRecordingPrompter.getState().patch({ open });
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === PROMPTER_STORAGE) void useRecordingPrompter.persist.rehydrate();
  });
}
