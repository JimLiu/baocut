import type { SidebarMessages } from './sidebar.ts';

export const vi: SidebarMessages = {
status: { answer: 'Đang chờ bạn trả lời', waiting: 'Đang chờ phê duyệt', failed: 'Thất bại', running: 'Đang xử lý', unread: 'Xong, chưa đọc', background: 'Lệnh nền đang chạy' }, stopping: 'Đang dừng', group: { waiting: 'Cần bạn xử lý', rest: 'Phiên khác' }, count: { answer: (n: number) => `${n} đang chờ bạn trả lời`, waiting: (n) => `${n} đang chờ phê duyệt`, failed: (n) => `${n} thất bại`, running: (n) => `${n} đang chạy`, unread: (n) => `${n} xong, chưa đọc`, background: (n: number) => `${n} có lệnh chạy nền` },
};
