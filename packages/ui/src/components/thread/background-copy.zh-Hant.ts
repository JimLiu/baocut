import type { BackgroundMessages } from './background-copy.ts';

export const zhHant: BackgroundMessages = {
  dock: '背景指令',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: '指令', monitor: '監視', other: '背景工作' },
  stop: '停止',
  stopLabel: (title) => `停止：${title}`,
  stopFailed: (message) => `無法停止：${message}`,
  stopUnknown: (title) => `無法確認已停止，可能仍在執行：${title}`,
  stopUnsupported: '這個 Agent 無法單獨停止背景指令。',
};
