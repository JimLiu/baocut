import type { BotsMessages } from './bots-copy.ts';

export const vi: BotsMessages = {
  help: `Cách dùng:
  baocut bots list                Các bot của bạn, bot có sẵn để bật và việc mỗi bot đang làm
  baocut bots show <bot>          Hướng dẫn, những gì còn thiếu và việc chưa xong
  baocut bots enable <bot>        Bật một bot có sẵn hoặc khôi phục bot đã lưu trữ
  baocut bots memory <bot>        Những gì bot ghi nhớ
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Giao việc cho bot; trả về những việc nó đã bắt đầu
    --bot <bot>                   Bot nào, theo tên hoặc id (mặc định: bot mặc định)
    --file <path>                 Tệp hoặc thư mục trên máy; có thể lặp lại
    --wait                        Chờ đến khi mọi việc xong hoặc cần bạn
    --yes                         Chấp thuận yêu cầu quyền; câu hỏi vẫn do bạn trả lời
  baocut bots tasks [<bot>] [--all]
                                  Việc chưa xong và kết quả; --all hiện tất cả
  baocut bots task <task id>      Một việc: các bước, báo cáo, câu hỏi và mọi kết quả
  baocut bots wait <task id>… [--yes]
                                  Chờ đến khi những việc này xong hoặc cần bạn
  baocut bots reply <task id> <text>
                                  Trả lời câu hỏi của việc (số lựa chọn hoặc chữ), hoặc nhắn cho nó
  baocut bots start|stop|done|reopen <task id>
                                  Bắt đầu, dừng, đánh dấu xong hoặc mở lại một việc`,
  status: {
    suggested: 'Đề xuất',
    upNext: 'Tiếp theo',
    scheduled: 'Đã lên lịch',
    working: 'Đang làm',
    needsReview: 'Chờ bạn xem',
    needsInput: 'Cần bạn trả lời',
    blocked: 'Đã dừng',
    waitingOnOthers: 'Đang chờ việc khác',
    done: 'Xong',
    dismissed: 'Đã bỏ',
    merged: 'Đã gộp',
  },
  tags: { default: 'mặc định', builtIn: 'có sẵn', off: 'đang tắt', archived: 'đã lưu trữ' },
  labels: { instructions: 'Hướng dẫn', missing: 'Còn thiếu', tasks: 'Việc chưa xong', steps: 'Các bước', report: 'Báo cáo', outputs: 'Kết quả' },
  missingBot: 'Hãy cho biết bot theo tên hoặc id',
  missingMessage: 'Hãy viết nội dung cần gửi',
  missingTask: 'Hãy cho biết id của việc',
  botNotFound: (query: string, names: readonly string[]) => `Không có bot tên “${query}”. Các bot: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Có nhiều bot tên “${query}”. Hãy dùng id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} đang tắt hoặc đã lưu trữ. Hãy bật trước: baocut bots enable ${id}`,
  enabled: (name: string) => `Đã bật ${name}`,
  noTasks: 'Không có việc nào',
  noMemory: 'Chưa ghi nhớ gì',
  busy: 'Bot đang trả lời việc khác; sẽ gửi ngay khi xong',
  fileMissing: (file: string) => `Không có tệp này: ${file}`,
  replyPrompt: 'Câu trả lời của bạn (để trống nếu muốn trả lời sau): ',
  approvalPrompt: 'Cho phép? yes / no (để trống nếu muốn trả lời sau): ',
  answerYesNo: 'Hãy trả lời yes hoặc no',
  replied: 'Đã gửi',
  notStarted: 'Việc này chưa bắt đầu. Hãy bắt đầu trước: baocut bots start <task id>',
  cannotSteer: 'Việc đang bận và chưa nhận được tin nhắn. Hãy thử lại khi nó dừng',
  needsYou: (count: number) => `Có ${count} việc cần bạn`,
};
