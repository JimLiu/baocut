import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const vi: RcArtifactsMessages = {
  unavailable: "Không dùng được tác phẩm: Open Artifacts không khởi động được.",
  unavailableBecause: (p: { reason: string }) => `Không dùng được tác phẩm: ${p.reason}`,
  runtimeMissing: "Hiện không dùng được tác phẩm: BaoCut thiếu các tệp của Open Artifacts. Hãy cài lại BaoCut rồi thử lại.",
  startFailed: "Hiện không dùng được tác phẩm: Open Artifacts không khởi động được. Hãy thử lại hoặc khởi động lại BaoCut.",
  wrongVersion: "Hiện không dùng được tác phẩm: Open Artifacts đang chạy không khớp với phiên bản BaoCut này. Hãy khởi động lại BaoCut rồi thử lại.",
  disconnected: "BaoCut mất kết nối với Open Artifacts. Hãy thử lại sau giây lát.",
  sharedUnavailable: "Tác phẩm này nằm trong thư viện mà các ứng dụng khác của bạn dùng chung, và hiện BaoCut không mở được thư viện đó. Hãy thử lại sau giây lát.",
  collaboratorComment: (p: { title: string }) => `Một người được bạn chia sẻ “${p.title}” đã để lại bình luận. Tác tử sẽ đọc bình luận vào lần tới khi làm việc với tác phẩm này.`,
  notFound: "Không tìm thấy tác phẩm này. Có thể nó đã bị xóa.",
  viewGone: "Chế độ xem tác phẩm này đã đóng. Hãy mở lại tác phẩm.",
  confirmAction: (p: { tool: string; action: string }) => `Chạy “${p.action}” trên tác phẩm (${p.tool})`,
  skillName: "Tác phẩm",
  skillSummary: "Tạo trang chiếu, tài liệu, thiết kế, bảng tính và hơn nữa bằng Open Artifacts",
};
