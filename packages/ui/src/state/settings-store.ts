import { create } from 'zustand';
import { applySettingsEvent } from '@baocut/client';
import type { SettingValues, SettingsEvent, SettingsSnapshot } from '@baocut/protocol';
import { useRuntime } from '../runtime/context.tsx';

/** 偏好设置的镜像（`settings` 主题）：全部键的有效值与默认值；没连上之前是 null。 */
export interface SettingsStore {
  snapshot: SettingsSnapshot | null;
  replace(snapshot: SettingsSnapshot): void;
  apply(event: SettingsEvent): void;
}

export const useSettings = create<SettingsStore>()((set) => ({
  snapshot: null,
  replace: (snapshot) => set({ snapshot }),
  apply: (event) => set((s) => (s.snapshot ? { snapshot: applySettingsEvent(s.snapshot, event) } : s)),
}));

/** 一个键的有效值；快照没到时 null。 */
export function useSetting<K extends keyof SettingValues>(key: K): SettingValues[K] | null {
  return useSettings((s) => s.snapshot?.settings[key] ?? null);
}

/**
 * 这里有没有 bot：功能开关 `features.bot` 开着，并且是桌面应用（Web 是第二期，docs/design/bots §1.2；Web 服务也不开放 bot 的方法）。
 * 快照没到时当作没有，不先露出来再藏回去。
 */
export function useBotEnabled(): boolean {
  const { host } = useRuntime();
  return useSetting('features.bot') === true && host.platform !== 'web';
}
