import type { ModelsLocalMessages } from './models-local-copy.ts';

export const vi: ModelsLocalMessages = {
reason: { unsupported: 'Không hỗ trợ trên máy tính này', resource: 'Đã tắt', 'worker-missing': 'Thiếu Model Worker', 'missing-manifest': 'Thiếu bản kê', 'missing-file': 'Thiếu tệp', 'size-mismatch': 'Kích thước tệp không khớp', 'hash-mismatch': 'Tổng kiểm tra không khớp', incomplete: 'Thiếu thành phần', 'load-failed': 'Không tải được', relocating: 'Đang chuyển' }, chipDefault: 'Mặc định', chipLoading: 'Đang tải', chipReady: 'Đã tải', chipBusy: 'Đang xử lý', chipUnloading: 'Đang giải phóng', chipUnavailable: 'Không khả dụng', chipMissing: (names) => `Thiếu ${names.join(', ')}`, separateSummary: { htdemucs: 'Giọng và nền, hoặc thêm trống, bass và phần còn lại · tải xuống nhỏ', stemFissionSmall: 'Giọng và nền, hoặc thêm trống, bass và phần còn lại · nhanh · dùng khoảng 3 GB bộ nhớ', stemFissionLarge: 'Giọng và nền, hoặc thêm trống, bass và phần còn lại · chất lượng tốt nhất · chậm hơn nhiều, nhất là khi tách mọi rãnh · dùng khoảng 7 GB bộ nhớ' }, capability: { transcribe: 'Chép lời', align: 'Căn chỉnh', synthesize: 'Tổng hợp', image: 'Hình ảnh', separate: 'Phân tách', music: 'Nhạc', upscale: 'Phóng to', diarize: 'Phân biệt người nói', embed: 'Chỉ mục ngữ nghĩa' }, auto: 'Tự động', notInstalled: (name) => `${name} (chưa cài)`, componentName: { instrumental: 'Bộ chuyển đổi nhạc không lời', 'espeak-ng': 'eSpeak NG', 'litertlm-runtime': 'Môi trường chạy LiteRT-LM', aligner: 'Bộ căn chỉnh cưỡng bức', speaker: 'Nhúng người nói', vad: 'VAD (phát hiện hoạt động giọng nói)', tokenizer: 'Bộ tách token', segmentation: 'Phân đoạn người nói', codec: 'Codec giọng nói', aux: 'Mô hình phụ trợ' }, componentDesc: { instrumental: 'Giúp mô hình tạo nhạc không có giọng hát ở chế độ Không lời', 'espeak-ng': 'Chuyển văn bản thành cách phát âm cho các mô hình giọng nói; Kokoro cần nó cho mọi ngôn ngữ trừ tiếng Trung', 'litertlm-runtime': 'Chạy các mô hình chỉ mục ngữ nghĩa · tải theo nền tảng của bạn', vad: 'Tìm các đoạn có người nói', aligner: 'Căn văn bản theo thời điểm của từng từ', tokenizer: 'Chuyển đổi giữa văn bản và token của mô hình', speaker: 'Phân biệt người nói', segmentation: 'Tìm chỗ mỗi người bắt đầu và ngừng nói', codec: 'Chuyển token âm học trở lại thành dạng sóng', aux: 'Mô hình bổ sung mà mô hình chính cần' }, githubRelease: (repo, tag) => `Bản phát hành GitHub ${repo} ${tag}`, weights: 'Trọng số mô hình',
  chipNoGpu: 'Không chạy được trên máy Mac này',
  gpuLine: (backend) => `Chạy trên GPU (${backend}), nhưng hiện BaoCut không dùng được GPU của máy Mac này`,
  gpuPick: 'GPU của máy Mac này không dùng được',
  gpuStale: (name) => `${name} (không chạy được trên máy Mac này)`,
  gpuStaleDefault: 'Máy Mac này hiện không chạy được nó. Khi GPU dùng được, nó sẽ lại được dùng; muốn dùng ngay, hãy chọn một mô hình chạy được.',
  gpuAutoSub: 'Chọn theo máy tính này và tác vụ; khi GPU của máy Mac này không dùng được, các mô hình cần GPU sẽ không được chọn',
  gpuTitle: 'BaoCut không dùng được GPU của máy Mac này',
  gpuBody: (kinds) => `Các mô hình ${kinds.join(' và ')} trong mục này chạy trên GPU (Metal), nên hiện không chạy được và sẽ không được tự động chọn. Mô hình đã cài vẫn được giữ và sẽ chạy lại khi GPU dùng được.`,
  gpuWhy: 'Nguyên nhân thường gặp: BaoCut đang chạy trong máy ảo không có tăng tốc GPU, hoặc được mở bởi một ứng dụng bị giới hạn sandbox. Hãy mở BaoCut trực tiếp từ thư mục Ứng dụng rồi thử lại; nếu đang ở trong máy ảo, hãy dùng mô hình của nhà cung cấp API.',
  gpuWhyLocal: 'Nguyên nhân thường gặp: BaoCut đang chạy trong máy ảo không có tăng tốc GPU, hoặc được mở bởi một ứng dụng bị giới hạn sandbox. Hãy mở BaoCut trực tiếp từ thư mục Ứng dụng rồi thử lại.',
  gpuRecheck: 'Kiểm tra lại',
  gpuStill: 'Vẫn chưa dùng được GPU',
  gpuBack: 'GPU đã dùng được trở lại',
  gpuRecheckFailed: 'Không kiểm tra được: Model Worker không khởi động',
  gpuGateTitle: (name) => `${name} không chạy được trên máy Mac này`,
  gpuGateBody: (backend) => `Mô hình chạy trên GPU (${backend}), mà hiện BaoCut không dùng được GPU của máy Mac này.`,
};
