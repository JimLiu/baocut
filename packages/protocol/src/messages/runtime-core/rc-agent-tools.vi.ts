import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string { const labels: Record<string, string> = {'subtitles': 'phụ đề', 'transcript': 'bản chép lời', 'audio': 'âm thanh', 'video': 'tệp video', 'portable': 'gói di động', 'project': 'tệp dự án'}; return labels[kind] ?? kind; }
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
// 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, tệp đã tải lưu vào ${p.dir}`;
const recognition = `${p.language ? `, ngôn ngữ ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
if (p.target === 'create') return `, tạo video${p.name ? ` “${p.name}”` : ' (tên theo tiêu đề trang)'} và thêm lên dòng thời gian${p.transcribe ? ` rồi chép lời${recognition}${p.captions ? ' và tạo lớp phụ đề' : ''}` : ''}`;
if (p.target === 'video') return `, nhập vào video${p.transcribe ? ' và chép lời' : ''}`;
if (p.target === 'project') return `, lưu vào downloads/ của dự án${p.transcribe ? ' và chép lời thành TXT, SRT' : ''}`;
if (p.target === 'download') return `, lưu vào thư mục Tải xuống${p.transcribe ? ' và chép lời thành TXT, SRT' : ''}`;
if (p.target === 'folder') return `, lưu vào ${p.dir}${p.transcribe ? ' và chép lời thành TXT, SRT' : ''}`;
return ''; }

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; dùng cookie đăng nhập từ ${p.cookies}` : '';
}

export const vi: RcAgentToolsMessages = {
instructionsNotSet: 'Chưa đặt hướng dẫn phiên: thứ tự lắp ráp Runtime sai', listSeparator: ', ', clauseSeparator: '; ', createVideoSummary: (p) => `Tạo video “${p.name}”`, editsSummary: (p) => `${p.label} (${p.count} thao tác: ${p.types})`, captionsSummary: (p) => `Thêm lớp phụ đề ${p.bilingual ? 'song ngữ ' : ''}cho tài liệu ${p.documentId}`, captionsLabel: 'Thêm lớp phụ đề', undoSummary: (p) => `Hoàn tác chỉnh sửa ${p.transactionId}`, undoLatestSummary: 'Hoàn tác chỉnh sửa mới nhất', saveVersionSummary: (p) => `Lưu trạng thái hiện tại thành phiên bản “${p.name}”`, restoreVersionSummary: (p) => `Quay về phiên bản ${p.version}`, restoreBeforeVersionSummary: (p) => `Quay về trước phiên bản ${p.version}`, deleteVideoSummary: (p) => `Xóa video “${p.name}” (${p.path}): chuyển vào Thùng rác, có thể khôi phục trong Space trong ${p.days} ngày. Tệp gốc tư liệu liên kết giữ nguyên vị trí`, importPackageSummary: (p) => `Mở gói di động ${p.file}`, renameVideoLabel: 'Đổi tên video', putDocumentSummary: (p) => `Ghi phiên bản mới của tài liệu ${p.documentId}`, newDocumentSummary: (p) => `Tạo tài liệu (${p.kind})`, updateDocumentLabel: (p) => `Cập nhật tài liệu “${p.name}”`, newDocumentLabel: (p) => `Tạo tài liệu “${p.name}”`, translationDocumentName: (p) => `Bản dịch ${p.language}`, importAssetSummary: (p) => `Nhập tư liệu ${p.name}${p.place ? ' và thêm lên dòng thời gian' : ''}`, importAssetLabel: (p) => `Nhập ${p.name}${p.place ? ' và thêm lên dòng thời gian' : ''}`, openMediaSaveSummary: (p) => `Tải “${p.title}” từ ${p.source} (${p.license}) vào ${p.target} (đánh số nếu trùng tên, không ghi đè)`, openMediaDownloadSummary: (p) => `Tải “${p.title}” từ ${p.source} (${p.license}) và nhập${p.place ? ' lên dòng thời gian' : ''}`, sfxSummary: (p) => `Tạo hiệu ứng âm thanh “${p.recipe}” và nhập vào${p.place ? ' rồi thêm vào dòng thời gian' : ''}`, replaceCompositionSummary: (p) => `Nhập ${p.name} và thay clip ${p.clip} trên dòng thời gian`, replaceCompositionLabel: (p) => `Thay đồ họa chuyển động bằng ${p.name}`, pruneAssetsSummary: (p) => `Xóa khỏi video các tư liệu không dùng (${p.count}): ${p.names}`, pruneAssetsLabel: (p) => `Xóa tư liệu không dùng (${p.count})`, bakeCompositionsSummary: (p) => (p.items ? `Kết xuất các đồ họa chuyển động này: ${p.items}` : 'Kết xuất mọi đồ họa chuyển động trong video chưa có bản kết xuất mới'), assembleSummary: (p) => `Đặt kế hoạch sản xuất lên dòng thời gian: phân đoạn (${p.segments}), đoạn phim quay (${p.clips}), thẻ (${p.cards}), hình mờ (${p.watermarks})`, assembleTracksLabel: 'Chuẩn bị các rãnh cho kế hoạch sản xuất', assembleRoomLabel: (p) => `Chừa chỗ cho phân đoạn ${p.segment}`, assembleRemoveLabel: (p) => `Xóa các mục cũ của kế hoạch (${p.count})`, assembleNarrationLabel: (p) => `Đặt lời dẫn (${p.count})`, assembleFootageLabel: (p) => `Đặt các đoạn phim quay (${p.count})`, assembleWatermarkLabel: (p) => `Đặt hình mờ (${p.count})`, assembleTransitionsLabel: 'Thêm chuyển cảnh cho đoạn phim quay', assembleMoveLabel: (p) => `Di chuyển thẻ (${p.count})`, assembleRecordName: 'Kế hoạch sản xuất', adoptChaptersSummary: (p) => `Dùng các chương từ nguồn của ${p.asset} (${p.count})${p.existing ? `, thay cho các chương hiện có (${p.existing})` : ''}`, adoptChaptersLabel: 'Dùng chương từ nguồn', transcribePurpose: (p) => `Chép lời tư liệu ${p.assetId}`, transcribeSummary: (p) => `Chép lời tư liệu ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`, speechPurpose: (p) => `Tổng hợp giọng nói (${p.chars} ký tự)`, speechSummary: (p) => `Tổng hợp giọng nói (${p.chars} ký tự${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, giọng ${p.voice}` : ''})`, imageInputsSpaceUnavailable: 'Danh mục Space chưa sẵn sàng nên không thể chỉ định ảnh đầu vào theo mục Space', imageInputsPurpose: (p) => `Tạo hình ảnh (ảnh đầu vào: ${p.inputs}): ${p.prompt}`, imagePurpose: (p) => `Tạo hình ảnh: ${p.prompt}`, musicPurpose: (p: { style: string }) => `Tạo nhạc: ${p.style}`, musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Tạo ${p.mode === 'song' ? 'bài hát' : 'nhạc không lời'}${p.seconds ? `, tối đa ${p.seconds} giây` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`, imageSummary: (p) => `Tạo ${p.count} hình ảnh${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.prompt}`, cancelJobSummary: (p) => `Hủy tác vụ ${p.jobId}`, retryPipelineSummary: (p) => `Chạy lại quy trình ${p.jobId} (${p.pipeline}, lần ${p.attempt}) từ bước thất bại`, saveArtifactSummary: (p) => `Lưu đầu ra ${p.artifactId} thành ${p.path}`, overwriteArtifactSummary: (p) => `Ghi đè tệp hiện có ${p.path} bằng đầu ra ${p.artifactId}`, exportSummary: (p) => { const range = p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} giây` : p.rangeCount !== null ? `, ${p.rangeCount} phạm vi` : ''; const size = p.width !== null && p.height !== null ? `, ${p.width}×${p.height}` : p.width !== null ? `, rộng ${p.width}` : p.height !== null ? `, cao ${p.height}` : ''; const source = p.originalOnly ? ', chỉ âm thanh gốc' : p.dubGroupId ? `, chỉ lồng tiếng ${p.dubGroupId}` : ''; return `Xuất ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` thành ${p.fileName}` : ''}${p.overwrite ? ', ghi đè tệp hiện có' : ''}`; }, installToolSummary: (p) => `Cài ${p.tool} ${p.version} (${p.estimated ? `khoảng ${p.size}` : p.size}, ${p.license}) từ ${p.url} để tải video qua liên kết; tải từ ${p.host} cần công cụ này`, linkImportSummary: (p) => `Tải từ ${p.host} bằng ${p.tool}${p.version ? ` ${p.version}` : ''}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`, linkImportConsentSummary: (p) => `Cho phép BaoCut dùng ${p.tool}${p.version ? ` ${p.version}` : ''} trên máy tính này${p.path ? ` (${p.path})` : ''} để tải video từ trang web và tải từ ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`, downloadSaveSummary: (p) => `Sao chép ${p.source} (${p.size}) từ thư mục làm việc vào Tải xuống: ${p.target} (đánh số nếu trùng tên, không ghi đè)`, grantSummary: (p) => `Chia sẻ dữ liệu với ${p.recipients}: ${p.items}`, grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? 'không giới hạn lệnh gọi' : `tối đa ${p.maxCalls} lệnh gọi`})`, testModelSummary: (p) => `Kiểm tra gói mô hình cục bộ ${p.bundleId}: chạy toàn bộ với mẫu cố định`, installModelSummary: (p) => `Tải mô hình cục bộ ${p.bundleId}: ${p.estimated ? `khoảng ${p.size} (chưa rõ kích thước, ước tính)` : p.size}${p.resumed ? `, tiếp tục ${p.resumed} đã tải` : ''}, từ ${p.source} (${p.parts})`, registerProjectSummary: (p) => `Đăng ký thư mục hiện có ${p.path} thành dự án${p.name ? ` (${p.name})` : ''}`, createProjectSummary: (p) => `Tạo thư mục dự án ${p.path}${p.name ? ` (${p.name})` : ''}`, adoptSessionSummary: (p) => `Tạo dự án ${p.name ? `“${p.name}”` : 'theo tên video đầu tiên'} và chuyển video, tệp của phiên này vào đó`,
  bindSessionSummary: (p) =>
    `${p.action}, tại ${p.project ? `dự án “${p.project}” (${p.path})` : `${p.path} (đăng ký làm dự án mới)`}; phiên này chuyển vào dự án đó, video và tệp trong thư mục làm việc của phiên cũng được chuyển theo`,
  adoptSessionIntoSummary: (p) =>
    `Chuyển phiên này vào ${p.project ? `dự án “${p.project}” (${p.path})` : `${p.path} (đăng ký làm dự án mới)`}, cùng video và tệp trong thư mục làm việc`,
  deriveVideoSummary: (p) => `Tạo video con “${p.name}” từ đoạn ${p.from}–${p.to} của video này`,
  deriveVideoLabel: (p) => `Tạo từ “${p.name}”`,
  derivationDocumentName: 'Nguồn video con',
  deriveRangeEmpty: 'Khoảng trống sau khi căn theo khung hình',
  deriveUnsupportedItem: (p) => `Khoảng có đoạn không thể sao chép sang video con (${p.kind})`,
  deriveParentUnplaced: 'Video này không nằm trong thư mục dự án hoặc phiên nên không thể tạo video con bên cạnh',
  derivePanelsInvalid: (p) => `Chia khung ${p.layout} cần ${p.layout === 'grid' ? 'đúng 4' : p.layout === 'spotlight' ? 'đúng 3' : '2 hoặc 3'} ô nhưng đã cho ${p.count} ô`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Chia khung spotlight cần main: chỉ số (0–2) của ô được đặt lên trên' : `Chỉ chia khung spotlight mới dùng main; hãy bỏ nó khỏi chia khung ${p.layout}`,
  shotsRangeEmpty: 'Sau khi căn theo khung hình, khoảng này trống',
  shotsRangeTooLong: (p) => `Khoảng này dài hơn ${p.minutes} phút; hãy phát hiện cảnh quay theo từng đoạn ngắn hơn`,
  shotsNoSpeakers: 'Bản chép lời của video này chưa tách được từ hai người nói trở lên; hãy nhận diện người nói trước',
  shotsNotSingleCamera: 'Phần lớn khung hình lấy mẫu không có cùng 2–4 khuôn mặt, nên đây không phải một máy quay toàn cảnh duy nhất',
  shotsSpeakersUnmatched: 'Không xác định được khuôn mặt nào trên hình là của người nói nào',
  shotsFacesUnavailable: 'Không dùng được tính năng phát hiện khuôn mặt',
  installFootageToolSummary: (p) => `Cài ${p.tool} ${p.version} (${p.size}, ${p.license}) từ ${p.url} để xử lý video`,
  footageSummary: (p) => `${p.tool}: xử lý tệp (${p.count}) bằng ${p.executor} và lưu kết quả vào ${p.dir}`,
  separateAudioSummary: (p) => `Tách âm thanh (${p.count} tệp) thành ${p.stems} rãnh bằng ${p.model} và lưu WAV vào ${p.dir}`,
  installUpscalerSummary: (p) => `Cài ${p.tool} ${p.version} (${p.size}, ${p.license}) từ ${p.url} để phóng to ảnh`,
  upscaleSummary: (p) => `Phóng to ảnh (${p.count}) ${p.scale}× bằng ${p.executor} và lưu PNG vào ${p.dir}`,
  enhanceSummary: (p) => `Làm nét ảnh (${p.count}) giữ nguyên kích thước bằng ${p.executor} và lưu PNG vào ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: xử lý ảnh (${p.count}) bằng ${p.executor} và lưu PNG vào ${p.dir}`,
  imageEditDefaultModel: 'mô hình ảnh mặc định',
  upscaleGenerativeSummary: (p) => `Gửi ảnh (${p.count}) cho ${p.model} vẽ lại lớn gấp ${p.scale} lần và lưu PNG vào ${p.dir}`,
  saveElementSummary: (p) => `Lưu ${p.path} thành mẫu phần tử “${p.name}” cho tất cả dự án trên máy tính này`,
  copyElementSummary: (p) => `Sao chép mẫu phần tử “${p.name}” vào ${p.path}`,
  browserReadSummary: (p) => `Đọc trang web ${p.url}`,
  browserReadManySummary: (p) => `Đọc ${p.count} trang web trên ${p.hosts}`,
  browserOpenSummary: (p) => `Mở ${p.url} trong trình duyệt tích hợp`,
  browserActClick: (p) => `Nhấp “${p.target}” trên ${p.site}`,
  browserActDoubleClick: (p) => `Nhấp đúp “${p.target}” trên ${p.site}`,
  browserActType: (p) => `Nhập “${p.text}” vào “${p.target}” trên ${p.site}`,
  browserActTypeSubmit: (p) => `Nhập “${p.text}” vào “${p.target}” trên ${p.site} rồi nhấn Enter`,
  browserActFill: (p) => `Điền “${p.text}” vào “${p.target}” trên ${p.site}`,
  browserActSelect: (p) => `Chọn “${p.values}” trong “${p.target}” trên ${p.site}`,
  browserActPress: (p) => `Nhấn ${p.key} trên ${p.site}`,
  browserActPressIn: (p) => `Nhấn ${p.key} trong “${p.target}” trên ${p.site}`,
  browserActHover: (p) => `Trỏ vào “${p.target}” trên ${p.site}`,
  browserActScroll: (p) => `Cuộn trang trên ${p.site}`,
  browserActNavigate: (p) => `Chuyển từ ${p.site} sang ${p.url} trong cùng thẻ`,
  browserActBack: (p) => `Quay lại một trang trên ${p.site}`,
  browserActForward: (p) => `Tiến tới một trang trên ${p.site}`,
  browserActReload: (p) => `Tải lại trang trên ${p.site}`,
  browserActWait: (p) => `Chờ trang trên ${p.site}`,
  browserActUpload: (p) => `Tải ${p.files} lên “${p.target}” trên ${p.site}`,
  browserActSends: (p) => `${p.summary}. Sẽ gửi đi: ${p.fields}`,
  browserActField: (p) => `${p.name}: “${p.value}”`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, và chấp nhận xác nhận mà trang yêu cầu`,
};
