import type { BotTraceMessages } from './bot-trace-copy.ts';

export const vi: BotTraceMessages = {
  title: 'Bot',
  hint: 'Mọi thay đổi trạng thái và báo cáo, theo từng việc.',
  bot: 'Bot',
  task: 'Việc',
  pickTask: 'Chọn một việc',
  botSession: 'Phiên của bot',
  taskSession: 'Phiên của việc',
  changes: 'Thay đổi trạng thái',
  reports: 'Báo cáo',
  restarts: 'Đổi ngữ cảnh',
  none: 'Không có',
  delivery: { pending: 'Chưa chuyển đến', delivered: 'Đã chuyển đến', superseded: 'Đã được thay bằng báo cáo mới hơn' },
  fallback: 'Do BaoCut viết',
  copy: 'Sao chép',
  noBots: 'Chưa có bot nào',
};
