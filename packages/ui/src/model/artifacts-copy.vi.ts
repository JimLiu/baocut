import type { ArtifactsMessages } from './artifacts-copy.ts';

export const vi: ArtifactsMessages = {
  kind: 'Tác phẩm',
  opening: 'Đang mở tác phẩm…',
  unavailable: 'Hiện không dùng được tác phẩm.',
  openFailed: 'Không mở được tác phẩm này.',
  retry: 'Thử lại',
  openInBrowser: 'Mở trong trình duyệt',
  stale: 'Trang này đã mất kết nối với Open Artifacts. Những thay đổi sau đó có thể chưa được lưu. Hãy sao chép nội dung cần giữ trước khi tải lại.',
  reload: 'Tải lại',
  remote: 'Trang mở quá lâu. Tác phẩm chỉ mở được trên máy tính đang chạy BaoCut.',
  commentsGoTo: (p: { title: string }) => `Bình luận gửi từ trang này sẽ đến “${p.title}”.`,
  openSession: 'Mở phiên',
  from: {
    comment: (p: { title: string }) => `Bình luận về “${p.title}”`,
    request: (p: { title: string }) => `Yêu cầu từ “${p.title}”`,
    task: (p: { title: string }) => `“${p.title}” có cập nhật`,
    page: 'Bình luận về một tác phẩm',
  },
  templates: {
    podcastDigest: 'Tóm lược podcast',
  },
  types: {
    slides: 'Trang chiếu',
    docs: 'Tài liệu',
    design: 'Bản thiết kế',
    designSystem: 'Hệ thống thiết kế',
    sheets: 'Bảng tính',
    data: 'Dữ liệu',
    whiteboard: 'Bảng trắng',
    page: 'Trang web',
    motion: 'Hoạt ảnh',
  },
};
