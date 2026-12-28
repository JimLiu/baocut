import type { BotTraceMessages } from './bot-trace-copy.ts';

export const vi: BotTraceMessages = {
  title: 'Bot',
  hint: 'Mọi thay đổi trạng thái, báo cáo và lần chạy tự động, theo từng việc.',
  bot: 'Bot',
  task: 'Việc',
  pickTask: 'Chọn một việc',
  botSession: 'Phiên của bot',
  taskSession: 'Phiên của việc',
  changes: 'Thay đổi trạng thái',
  reports: 'Báo cáo',
  runs: 'Đề xuất tự động',
  restarts: 'Đổi ngữ cảnh',
  none: 'Không có',
  delivery: { pending: 'Chưa chuyển đến', delivered: 'Đã chuyển đến', superseded: 'Đã được thay bằng báo cáo mới hơn' },
  fallback: 'Do BaoCut viết',
  run: (drafted, shown) => `Viết ${drafted}, hiển thị ${shown}`,
  skipped: (reason) => `Không chạy: ${reason}`,
  failed: (error) => `Thất bại: ${error}`,
  trigger: { manual: 'Theo yêu cầu', 'channel-created': 'Bot mới', 'item-resolved': 'Việc hoàn thành', 'thread-report': 'Việc tiếp theo trong báo cáo', 'new-media': 'Tệp mới' },
  copy: 'Sao chép',
  noBots: 'Chưa có bot nào',
};
