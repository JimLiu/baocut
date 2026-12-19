import type { TranscribeSpeakersMessages } from './transcribe-speakers.ts';

export const vi: TranscribeSpeakersMessages = {
packFallback: 'Phân biệt người nói',
builtinNote: (model) => `${model} tự phân biệt người nói trong khi chép lời`,
builtinSummary: 'Nhận dạng người nói · có sẵn trong mô hình',
noneNote: (model) => `${model} không phân biệt người nói. Nếu cần, hãy chuyển sang mô hình cục bộ hoặc dịch vụ có sẵn tính năng này`,
missingNote: (pack, size) => `Tải xuống “${pack}”${size ? ` (${size})` : ''} trước để phân biệt người nói`,
missingSummary: 'Nhận dạng người nói · tải mô hình trước',
onNote: 'Sau khi chép lời, “Phân biệt người nói” gắn nhãn người nói cho từng câu; phụ đề và bản chép lời sẽ có tên',
summaryOn: 'Nhận dạng người nói',
offNote: 'Không phân biệt người nói; phụ đề và bản chép lời sẽ không có tên',
summaryOff: 'Không nhận dạng người nói',
downloading: (pack, pct) => `Đang tải xuống “${pack}”${pct === null ? '…' : ` · ${pct}%`}`,
  cleanLabel: "Bỏ từ đệm",
  cleanOnNote: "Bản chép lời ghi điều người nói muốn nói: các từ đệm như “ờ” hay “kiểu như” và nửa câu nói lại không được ghi, phụ đề gọn hơn. “Tìm chỗ cắt” sẽ không tìm thấy chúng nữa; hãy tắt nếu bạn muốn cắt chúng.",
  cleanOffNote: "Ghi đúng như nói: từ đệm và chỗ nói lại vẫn giữ nguyên để “Tìm chỗ cắt” tìm ra. Nếu chỉ cần phụ đề, hãy bật để bản chép lời gọn hơn.",
  cleanSummary: "Bỏ từ đệm",
};
