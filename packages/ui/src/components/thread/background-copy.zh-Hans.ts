import type { BackgroundMessages } from './background-copy.ts';

export const zhHans: BackgroundMessages = {
  dock: '后台命令',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: '命令', monitor: '监视', other: '后台工作' },
  stop: '停止',
  stopLabel: (title) => `停止：${title}`,
  stopFailed: (message) => `没能停止：${message}`,
  stopUnknown: (title) => `没有确认它停下，可能还在跑：${title}`,
  stopUnsupported: '这个 Agent 不能单独停止后台命令。',
};
