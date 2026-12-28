import type { BackgroundMessages } from './background-copy.ts';

export const vi: BackgroundMessages = {
  dock: 'Lệnh chạy nền',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Lệnh', monitor: 'Theo dõi', other: 'Công việc nền' },
  stop: 'Dừng',
  stopLabel: (title) => `Dừng: ${title}`,
  stopFailed: (message) => `Không dừng được: ${message}`,
  stopUnknown: (title) => `Không xác nhận được là đã dừng; lệnh có thể vẫn đang chạy: ${title}`,
  stopUnsupported: 'Agent này không thể dừng riêng từng lệnh chạy nền.',
};
