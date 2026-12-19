import type { HarnessRunsMessages } from './harness-runs.ts';

export const vi: HarnessRunsMessages = {
retrying: (p) => `${p.message} (đang thử lại)`, modeChanged: (p) => `Chế độ truy cập đã đổi thành “${p.to}” (trước là “${p.from}”). Áp dụng cho hành động sau.`, jobsCancelled: (p) => `Đã yêu cầu hủy tác vụ nền chưa hoàn tất của phiên này (${p.count}). Giữ kết quả đã hoàn tất.`, jobsCancelledGenerated: (p) => `Đã yêu cầu hủy tác vụ nền chưa hoàn tất của phiên này (${p.count}, tạo hoặc chép lời). Giữ kết quả đã hoàn tất.`, goalChangedStopped: 'Mục tiêu đã đổi: tác vụ cũ đã dừng. Bắt đầu tác vụ mới cho mục tiêu mới.', goalChangedKept: 'Mục tiêu đã đổi: lượt của tác vụ cũ đã dừng. Tác vụ nền đã gửi sẽ hoàn tất như thường lệ và đầu ra giữ làm phương án. Bắt đầu tác vụ mới cho mục tiêu mới.', stopReplyUnconfirmed: (p) => `Đã yêu cầu dừng phản hồi nhưng chưa xác nhận được ${p.agent} đã dừng.`, stopUnconfirmed: (p) => `Đã yêu cầu dừng nhưng chưa xác nhận được ${p.agent} đã dừng.`, stopTimedOut: (p) => `${p.agent} chưa xác nhận dừng trong 10 giây nên đã kết thúc tiến trình. Bước chưa xác nhận hủy có thể đã có hiệu lực.`, agentRemovedNotice: (p) => `Agent ${p.agent} đã bị gỡ nên tác vụ chưa hoàn tất. Thay đổi đã thực hiện không được hoàn tác tự động.`, agentRemoved: (p) => `Agent ${p.agent} đã bị gỡ`, runtimeStoppedNotice: 'Tác vụ vẫn chạy khi Runtime dừng nên đã bị gián đoạn.', runtimeExitedNotice: 'Runtime thoát khi tác vụ đang chạy nên tác vụ chưa hoàn tất. Thay đổi đã thực hiện không được hoàn tác tự động.', runtimeExited: 'Runtime thoát khi tác vụ đang chạy', turnFailed: 'Lượt thất bại', processExited: (p) => `Tiến trình ${p.agent} kết thúc đột ngột: ${p.error}`, noErrorMessage: 'không có thông báo lỗi', fileChangeSummary: 'Chỉnh sửa tệp',
  jobSteered: 'Một tác vụ nền đã kết thúc. Agent đã được báo trong lượt hiện tại.',
  jobWoke: 'Một tác vụ nền đã kết thúc, nên Agent tiếp tục tác vụ này.',
  jobHeld: 'Một tác vụ nền đã kết thúc. Agent sẽ được báo khi lượt hiện tại kết thúc.',
  jobDropped: 'Một tác vụ nền đã kết thúc, nhưng tác vụ này đã dừng hoặc thất bại, hoặc phiên hiện không dùng được, nên Agent không được báo.',
  unfinishedNudged: 'Agent đã kết thúc lượt khi công việc chưa xong, nên BaoCut yêu cầu tiếp tục.',
  unfinishedStalled: 'Tác vụ chưa hoàn tất. Hai lượt liên tiếp không ghi nhận tiến triển.',
  unfinishedLimit: 'Tác vụ chưa hoàn tất. Đã đạt giới hạn số lần tự động tiếp tục.',
  unfinishedBlocked: 'Tác vụ chưa hoàn tất. BaoCut không thể tự động tiếp tục.',
  contextCompacted: 'Agent đã nén ngữ cảnh để tiếp tục làm việc. Các chi tiết trước đó giờ có thể chỉ còn bản tóm tắt.',
  forkTitle: (p) => `${p.title} (nhánh)`,
  forkedFrom: (p) => `Tách nhánh từ “${p.title}” · đến lượt ${p.turn}`,
  importedFrom: (p) => `Đã nhập từ ${p.name}`,
};
