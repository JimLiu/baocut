import { MODEL_SERVICE_CAPABILITIES, USAGE_PERIODS } from '@baocut/protocol';
import type { ModelsMessages } from './models-copy.ts';

export const vi: ModelsMessages = {
help: `Cách dùng:
  baocut models cancel <bundleId> [--discard]
                                   Dừng cài (giữ phần đã tải; cài lại để tiếp tục);
                                   --discard xóa cả phần đã tải
  baocut models repair <bundleId> [--yes]
                                   Xác minh sha256 mỗi tệp và chỉ tải lại tệp thiếu hoặc hỏng
                                   (xác nhận giống như install)
  baocut models dir                Hiện thư mục mô hình cục bộ: vị trí, nguồn, dung lượng đã dùng và trống, số mô hình nhận dạng
  baocut models dir --set <path> [--move|--switch]
                                   Đổi thư mục mô hình: --move chuyển mô hình hiện có (tác vụ nền, hoàn tác nếu thất bại);
                                   --switch chỉ đổi vị trí (giữ tệp cũ; chỉ dùng được mô hình đã có trong vị trí mới);
                                   phải chọn một khi thư mục hiện tại có mô hình.
                                   Từ chối khi tác vụ đang dùng mô hình cục bộ; chỉ đọc khi đặt bằng biến môi trường
                                   BAOCUT_MODELS_DIR
  baocut models dir --reset [--move|--switch]
                                   Khôi phục vị trí mặc định (<BAOCUT_HOME>/models), quy tắc giống --set
  baocut models configure <providerId> [options]
                                   Cấu hình nhà cung cấp trực tuyến: từ danh mục (openai, google, elevenlabs, anthropic, deepseek,
                                   qwen và loại khác; xem baocut models capabilities) hoặc điểm cuối tùy chỉnh tương thích OpenAI custom:<name>.
                                   Nhà cung cấp Agent agent:codex và agent:claude chỉ có bật/tắt (dùng đăng nhập Codex hoặc Claude Code trên máy này, không có khóa)
    --enable | --disable           Bật (ủy quyền thường trực gửi âm thanh tư liệu, văn bản hoặc lời nhắc khi cần) hoặc tắt
    --key-stdin                    Đọc khóa API từ stdin (không nhận khóa trong đối số dòng lệnh): thay khóa tài khoản đầu
                                   hoặc tạo tài khoản nếu chưa có (với nhiều tài khoản dùng
                                   baocut models accounts)
    --endpoint <url>               URL gốc của điểm cuối tùy chỉnh (bắt buộc lần đầu); nhà cung cấp danh mục có thể trỏ
                                   đến proxy hoặc cổng
    --model <id> ...               Mô hình chép lời của điểm cuối tùy chỉnh (có thể lặp; đầu tiên là mặc định)
    --speech-model <id> ...        Mô hình tổng hợp giọng nói của điểm cuối tùy chỉnh (/audio/speech; có thể lặp)
    --image-model <id> ...         Mô hình hình ảnh của điểm cuối tùy chỉnh (/images/generations; có thể lặp)
    --text-model <id> ...          Mô hình văn bản của điểm cuối tùy chỉnh (/chat/completions; có thể lặp)
                                   Nhà cung cấp trong danh mục cho phép việc này (qwen) cũng nhận --model và --text-model, xếp sau các mô hình có sẵn
                                   Cung cấp bất kỳ loại mô hình nào sẽ thay mọi mô hình đã khai báo
    --verify                       Xác minh khóa mới và điểm cuối với nhà cung cấp một lần trước khi lưu
  baocut models accounts <providerId>
                                   Liệt kê tài khoản nhà cung cấp: thứ tự, tên, khóa che, bật/tắt và trạng thái (lệnh gọi dùng
                                   tài khoản bật đầu tiên có khóa, không chuyển tài khoản tiếp khi lỗi)
  baocut models accounts add <providerId> [--label <name>] [--region <region>] [--endpoint <url>] [--verify]
                                   Thêm tài khoản; khóa đọc từ stdin; --region nhận khu vực danh mục (như global hoặc cn);
                                   --verify kiểm tra với nhà cung cấp trước, không lưu nếu thất bại.
                                   Thêm tài khoản không bật nhà cung cấp
  baocut models accounts remove <providerId> <accountId|name>
                                   Gỡ tài khoản và khóa (sau khi gỡ tài khoản cuối, nhà cung cấp vẫn còn,
                                   chỉ không có khóa dùng được)
  baocut models accounts use <providerId> <accountId|name>
                                   Đặt ưu tiên: chuyển tài khoản này lên đầu
  baocut models accounts link --from <home> [--provider <id>] [--account <accountId>]
                                   Liên kết chỉ đọc các tài khoản từ một thư mục BaoCut khác (như ~/.baocut): khóa vẫn nằm trong
                                   chuỗi khóa hệ thống của thư mục đó và được đọc khi gọi, không bao giờ sao chép; lệnh gọi dùng
                                   tài khoản thật của bạn và tính phí như thường. Đổi khóa ở đó; gỡ ở đây chỉ hủy liên kết. Nguồn
                                   phải lưu khóa trong chuỗi khóa hệ thống
  baocut models usage [--period <${USAGE_PERIODS.join('|')}>] [--provider <id>]
                                   Lệnh gọi, mức sử dụng và chi tiêu của nhà cung cấp trực tuyến và Agent (mặc định 30 ngày):
                                   số tiền ước tính theo giá niêm yết, nhà cung cấp báo cáo và chi phí chưa rõ liệt kê riêng,
                                   không đổi tiền tệ; chia theo nhà cung cấp, khả năng, mô hình và tài khoản
  baocut models default <capability> <providerId|none> [modelId]
                                   Đặt hoặc xóa nhà cung cấp và mô hình mặc định cho khả năng (${MODEL_SERVICE_CAPABILITIES.join(', ')})
  baocut models addable [--all]    Liệt kê các mô hình mà công cụ audio.cpp tích hợp có thể thêm vào danh sách: ID, độ chính xác, dung lượng tải
                                   và giấy phép của từng gói, cùng việc gói đã tích hợp sẵn hay đã được thêm; --all liệt kê cả các họ mà BaoCut
                                   chưa dùng được, kèm lý do
  baocut models add <packageId>    Thêm một gói trong danh sách đó (chưa tải xuống: sau đó chạy baocut models install <bundleId>).
                                   BaoCut không kiểm thử từng mô hình được thêm; hãy kiểm tra bằng baocut models test
  baocut models add --family <family> --hf <address> [--label <name>]
                                   Thêm tệp .gguf của riêng bạn trên Hugging Face (địa chỉ web, hoặc owner/repo/đường-dẫn.gguf), chạy theo họ
                                   đã chỉ định (models addable liệt kê các họ nhận tệp riêng)
  baocut models add --family <family> --file <path> [--label <name>]
                                   Thêm một tệp .gguf trên máy này: dùng tại chỗ (không sao chép, không thay đổi), dùng được ngay sau khi thêm
  baocut models unlist <bundleId>  Bỏ một mô hình đã thêm khỏi danh sách (nếu đã tải, hãy xóa trước bằng baocut models remove, lệnh này cũng bỏ nó
                                   khỏi danh sách; tệp dùng tại chỗ vẫn giữ nguyên)
  baocut models remove <bundleId|providerId>
                                   Xóa gói mô hình cục bộ (giữ thành phần chung gói khác dùng; từ chối khi tác vụ đang dùng);
                                   hoặc gỡ nhà cung cấp trực tuyến: điểm cuối custom:<name> xóa hoàn toàn;
                                   nhà cung cấp danh mục bị tắt và xóa mọi tài khoản, khóa
  baocut models refresh <providerId>
                                   Lấy và lưu đệm danh sách mô hình (và giọng) từ nhà cung cấp trực tuyến: mô hình có sẵn
                                   thiếu trong danh sách đánh dấu không khả dụng; nếu không lấy được thì giữ danh sách có sẵn
  baocut models parameters generateText [--effort <level|default>] [--concurrency <n|default>]
                                   Hiện hoặc đặt mức suy luận mặc định cho tạo văn bản và giới hạn đồng thời từng nhà cung cấp
                                   (mặc định 4); default khôi phục giá trị gốc`,
byteProgressUnknown: (done) => `Đã nhận ${done} (chưa rõ tổng kích thước)`, byteProgress: (done, total, percent) => `${done} / ${total} (${percent}%)`, bundleStates: { 'not-installed': 'Chưa cài', downloading: 'Đang tải xuống', installed: 'Đã cài', loading: 'Đang tải', ready: 'Sẵn sàng', busy: 'Bận', unloading: 'Đang giải phóng', error: 'Không khả dụng' }, installStates: { queued: 'Đang chờ', downloading: 'Đang tải xuống', verifying: 'Đang xác minh và xuất bản', paused: 'Đã tạm dừng' }, bundleState: (label, state, reason) => `${label} (${state}${reason ? ` / ${reason}` : ''})`, componentInstalled: 'đã cài', componentMissing: 'thiếu', sharedWith: (bundles) => `  dùng chung với ${bundles.join(', ')}`, installTask: (jobId) => `  tác vụ ${jobId}`, resumeHint: (bundleId) => `; tiếp tục bằng baocut models install ${bundleId}`, installLine: (state, progress, task, hint) => `  Cài: ${state}  ${progress}${task}${hint}`, checkPassed: 'đạt', checkFailed: (code) => `thất bại${code ? ` (${code})` : ''}`, checkLine: (result, at, detail) => `  Kiểm tra: ${result}  ${at}${detail ? `  ${detail}` : ''}`, remedyAppFileMissing: 'Khắc phục: cài lại BaoCut; sửa mô hình không có ích', remedyRepair: (bundleId) => `Khắc phục: baocut models repair ${bundleId} chỉ tải lại tệp hỏng; kiểm tra lại sau`, remedyMaybeRepair: (bundleId) => `Khắc phục: thử baocut models repair ${bundleId} trước (chỉ tải lại tệp hỏng) rồi kiểm tra lại`, remedyOutOfMemory: 'Khắc phục: thoát ứng dụng khác dùng nhiều bộ nhớ hoặc chọn mô hình nhỏ hơn rồi kiểm tra lại', remedyGpuUnavailable: 'Khắc phục: Runtime không dùng được GPU của máy Mac này (máy ảo không có tăng tốc đồ họa, hoặc Runtime được mở từ một ứng dụng chạy trong sandbox). Hãy khởi động BaoCut trực tiếp rồi kiểm tra lại', remedy: (text) => `Khắc phục: ${text}`, upToDate: (repair, bundleId) => repair ? `Mọi tệp ${bundleId} nguyên vẹn; không có gì để sửa` : `${bundleId} đã cài; không có gì để tải`, planHeader: (repair, bundleId, source) => `${repair ? 'Sửa' : 'Cài'} ${bundleId} từ ${source}`, planKeep: (component, repo) => `  ${component}  ${repo}  đã cài, giữ lại`, planDownload: (component, repo, files, size) => `  ${component}  ${repo}  tải ${files} tệp, ${size}`, sizeUnknown: 'chưa rõ kích thước', toDownloadEstimate: (estimate) => `Cần tải: chưa rõ kích thước, khoảng ${estimate}`, toDownload: (size) => `Cần tải: ${size}`, resumed: (size) => `Tiếp tục: ${size} đã có trong staging và sẽ không tải lại`, freeSpace: (size, short) => `Dung lượng trống: ${size}${short ? ' (không đủ)' : ''}`, sizeAbout: (size) => `khoảng ${size}`, installPrompt: (repair, size) => `${repair ? 'Sửa' : 'Cài'} và tải ${size}? [y/N] `, noSpace: (need, have) => `Dung lượng đĩa: cần ${need}, chỉ còn ${have}`, removed: (files) => `Đã xóa: ${files.join(', ')}`, nothingRemoved: 'Chưa xóa tệp nào', keptInUse: (repo, users) => `Giữ ${repo}: ${users.join(', ')} vẫn dùng`, keptOtherVersion: (repo) => `Giữ ${repo}: thư mục chứa phiên bản khác không thuộc gói mô hình này`,
dirSources: { default: 'vị trí mặc định', setting: 'thư mục chọn trong Cài đặt', env: 'biến môi trường BAOCUT_MODELS_DIR (chỉ đọc: đổi biến và khởi động lại BaoCut để thay đổi)' }, dirSource: (label) => `  Nguồn: ${label}`, dirMissing: '  Thư mục này không tồn tại (cũng xảy ra khi ổ ngoài chưa kết nối)', dirNotWritable: '  BaoCut không thể ghi vào thư mục này', dirUsage: (used, free, models) => `  Đã dùng ${used}${free ? ` · trống ${free} trên đĩa này` : ''} · tìm thấy ${models} mô hình`, dirDefault: (path) => `  Vị trí mặc định: ${path}`, dirMoving: (to, jobId) => `  Đang chuyển${to ? ` đến ${to}` : ''} (tác vụ ${jobId})`, dirEnvLocked: 'Thư mục mô hình do biến môi trường BAOCUT_MODELS_DIR đặt: đổi biến rồi khởi động lại BaoCut để thay đổi', dirProblemMissing: 'Thư mục này không tồn tại: cũng xảy ra khi ổ ngoài chưa kết nối; kết nối rồi thử lại', dirProblemNotWritable: 'BaoCut không thể ghi vào thư mục này: chọn vị trí có thể ghi hoặc đổi quyền trước', dirProblemNested: 'Vị trí mới và thư mục mô hình hiện tại chứa nhau: chọn thư mục không nằm trong và không chứa thư mục hiện tại', dirProblemSame: 'Đây đã là thư mục mô hình hiện tại', dirFound: (count, size) => `Tìm thấy ${count} mô hình đã tải (${size}), sẵn sàng dùng`, dirEmpty: 'Thư mục này chưa có mô hình; mô hình tải từ giờ sẽ vào đây', dirFree: (size) => `Trống ${size} trên đĩa này`, moveSameVolume: 'Cùng đĩa: chuyển chỉ đổi tên nên không cần dung lượng thêm', moveSize: (size, fits) => `chuyển ${size}${fits ? '' : ', không đủ chỗ'}`, dirCurrentHas: (size, move) => `Thư mục hiện tại có ${size} mô hình: ${move}`, moveOrSwitch: 'Chỉ dùng một trong --move và --switch',
accountStates: { unknown: 'Chưa xác minh', ok: 'OK', 'invalid-key': 'Khóa không hợp lệ', 'rate-limited': 'Bị giới hạn tốc độ', 'quota-exhausted': 'Hết hạn mức' }, rateLimitedUntil: (label, until) => `${label} (đến ${until})`, noAccounts: 'Chưa có tài khoản: baocut models accounts add <providerId> đọc khóa từ đầu vào chuẩn', accountEnabled: 'bật', accountDisabled: 'tắt', accountKeyUnreadable: 'không đọc được khóa', accountRegion: (region) => `khu vực ${region}`, accountEndpoint: (endpoint) => `điểm cuối ${endpoint}`, accountLastUsed: (at) => `dùng lần cuối ${at}`, accountCurrent: 'đang dùng', accountChoice: (accountId, label) => `${accountId} (${label})`, noAccountChoices: 'không có tài khoản', listSep: ', ', accountAmbiguous: (count, ref, choices) => `${count} tài khoản tên “${ref}”; dùng accountId: ${choices}`, accountNotFound: (ref, choices) => `Không có tài khoản này: ${ref} (lựa chọn: ${choices})`, usagePeriods: { today: 'Hôm nay', '7d': '7 ngày qua', '30d': '30 ngày qua', all: 'Toàn bộ thời gian' }, unitTokens: (input, output) => `đầu vào ${input} / đầu ra ${output} token`, unitCached: (cached) => `${cached} trong bộ nhớ đệm`, unitAudio: (minutes) => `${minutes} phút âm thanh`, unitChars: (chars) => `${chars} ký tự`, unitImages: (images) => `${images} hình ảnh`, clauseSep: ', ', costKinds: { reported: 'nhà cung cấp báo cáo', estimated: 'ước tính theo giá niêm yết', mixed: 'báo cáo và ước tính', unknown: 'chưa rõ chi phí', subscription: 'đã gồm trong gói đăng ký' }, rowCalls: (calls, failed) => `${calls} lệnh gọi${failed > 0 ? ` (${failed} thất bại)` : ''}`, costApprox: (money, kind) => `≈ ${money} (${kind})`, usageHeader: (scope, period, from, to) => `Mức sử dụng (${scope ? `${scope}, ` : ''}${period}: ${from} đến ${to})`, noCalls: '  Chưa có lệnh gọi', totalCalls: (calls, failed) => `  ${calls} lệnh gọi${failed > 0 ? ` (${failed} thất bại)` : ''}`, usageUnits: (units) => `  Mức sử dụng: ${units}`, spentEstimated: (money) => `  Đã chi ≈ ${money} (ước tính theo giá niêm yết)`, spentReported: (money) => `  Đã chi ${money} (nhà cung cấp báo cáo)`, unknownCostCalls: (calls) => `  Chưa rõ chi phí cho ${calls} lệnh gọi khác`, subscriptionCalls: (calls) => `  ${calls} lệnh gọi khác đã gồm trong gói đăng ký`, noBilledCalls: '  Không có lệnh gọi tính phí', byProvider: 'Theo nhà cung cấp', byCapability: 'Theo khả năng', byModel: 'Theo mô hình', byAccount: 'Theo tài khoản',
usageRepair: 'Cách dùng: baocut models repair <bundleId> [--yes]', usageCancel: 'Cách dùng: baocut models cancel <bundleId> [--discard]', usageConfigure: 'Cách dùng: baocut models configure <providerId> [--enable|--disable] [--key-stdin] [--endpoint <url>] …', usageDefault: 'Cách dùng: baocut models default <capability> <providerId|none> [modelId]', usageRemove: 'Cách dùng: baocut models remove <bundleId|providerId>', usageRefresh: 'Cách dùng: baocut models refresh <providerId>', usageParameters: 'Cách dùng: baocut models parameters generateText [--effort <level|default>] [--concurrency <n|default>]', usageAccounts: 'Cách dùng: baocut models accounts <providerId> | add <providerId> [--label <name>] [--region <region>] [--verify] | remove <providerId> <account> | use <providerId> <account> | link --from <home> [--provider <id>] [--account <accountId>]', usageDir: 'Cách dùng: baocut models dir [--set <path> [--move|--switch] | --reset [--move|--switch]]', cancelledDiscarded: 'Đã dừng và xóa phần đã tải', cancelledKept: 'Đã dừng (giữ phần đã tải; chạy install lại để tiếp tục)', unknownCapability: (capability, choices) => `Khả năng không xác định: ${capability} (một trong ${choices.join(', ')})`, clearDefaultNoModel: 'Không cung cấp mô hình khi xóa mặc định', defaultSet: (label, provider, model) => `Mặc định ${label}: ${provider} / ${model}`, defaultCleared: (label) => `Đã xóa mặc định ${label}`, customProviderDeleted: (id) => `Đã xóa ${id} (giữ mặc định trỏ đến và hiển thị không khả dụng)`, providerRemoved: (id) => `Đã gỡ ${id}: tắt và xóa mọi tài khoản, khóa (giữ mặc định trỏ đến và hiển thị không khả dụng)`, providerRefreshFailed: (id, error) => `Không làm mới được ${id}: ${error ?? 'chưa rõ nguyên nhân'}; vẫn dùng danh sách mô hình có sẵn`, providerRefreshed: (id, models, voices, at) => `Đã làm mới ${id}: ${models} mô hình${voices !== undefined ? `, ${voices} giọng` : ''} (${at})`, periodChoices: (periods) => `--period phải là một trong ${periods.join(', ')}`, enableDisableConflict: 'Chỉ dùng một trong --enable và --disable', saved: (description) => `Đã lưu: ${description}`, verifiedAndSaved: 'Đã xác minh và lưu', savedPlain: 'Đã lưu', providerNotEnabled: (id) => `${id} chưa bật: baocut models configure ${id} --enable`, accountRemoved: (name) => `Đã gỡ tài khoản ${name}`, accountPreferred: (name) => `Đã đặt ưu tiên: ${name}`, providerHasNoAccounts: (id) => `${id} không có tài khoản`, noSuchProvider: (id) => `Không có nhà cung cấp này: ${id}`, alreadyRepairing: (jobId) => `Đang sửa (tác vụ ${jobId}); hiện tiến độ`, nothingToRepair: 'Không có tệp để sửa', notTtyConfirmDownload: 'Không chạy trong terminal: thêm --yes sau khi người dùng xác nhận tải', notDownloaded: 'Chưa tải', nothingToDownload: 'Không có gì để tải', repairDone: 'Sửa hoàn tất', repairPartialKept: (bundleId) => `Giữ phần đã tải: chạy baocut models repair ${bundleId} để tiếp tục`, setResetConflict: (usage) => `Chỉ dùng một trong --set và --reset. ${usage}`, dirHasModels: 'Thư mục hiện tại có mô hình: thêm --move để chuyển hoặc --switch chỉ đổi vị trí (giữ tệp cũ)', dirChanged: (dir, oldFilesKept) => `Thư mục mô hình đổi thành ${dir}${oldFilesKept ? ' (giữ tệp ở vị trí cũ)' : ''}`, modelsMoved: (dir) => `Đã chuyển mô hình đến ${dir}`, dirRolledBack: 'Đã hoàn tác: thư mục mô hình gốc không đổi', pasteKeyHint: 'Dán khóa API, nhấn Return rồi Ctrl-D để kết thúc:', noKeyOnStdin: 'Không có khóa API trên đầu vào chuẩn', keyHasWhitespace: 'Khóa API không được chứa dấu cách hoặc xuống dòng: chỉ đưa khóa vào đầu vào chuẩn', positiveInteger: (option) => `${option} phải là số nguyên dương`, effortChoices: (efforts) => `--effort phải là một trong ${efforts.join(', ')}`,
capabilityLabels: { transcribe: 'Chép lời', synthesizeSpeech: 'Tổng hợp giọng nói', generateImage: 'Tạo hình ảnh', generateText: 'Tạo văn bản', separateAudio: 'Phân tách giọng' , generateMusic: 'Tạo nhạc'}, unavailableLabels: { 'not-configured': 'chưa bật', 'missing-credential': 'thiếu khóa API', 'not-installed': 'chưa cài', 'signed-out': 'chưa đăng nhập', outdated: 'phiên bản quá cũ', 'not-paired': 'chưa ghép đôi', 'not-connected': 'không thể kết nối', unsupported: 'không hỗ trợ', resource: 'tắt sau nhiều lỗi' }, unavailable: 'không khả dụng', capabilityState: (label, available, reason) => `${label} ${available ? 'khả dụng' : `không khả dụng (${reason})`}`, capabilitySep: ', ', configEnabled: 'bật', configDisabled: 'tắt', keyState: (set) => `khóa ${set ? 'đã đặt' : 'chưa đặt'}`, configEndpoint: (url) => `điểm cuối ${url}`, modelListRefreshed: (at) => `danh sách mô hình làm mới ${at}`, lastRefreshFailed: (at) => `làm mới cuối thất bại (${at}); dùng danh sách có sẵn`, textParameters: (effort, concurrency) => `Mức suy luận mặc định: ${effort ?? 'của chính mô hình'} · đồng thời mỗi nhà cung cấp ${concurrency}`, markDefault: 'mặc định', markDeclared: 'người dùng khai báo', wordTimestampsNative: 'dấu thời gian từng từ', wordTimestampsEstimated: 'thời gian từ ước tính theo độ dài', maxInputMegabytes: (mb) => `≤ ${mb} MB mỗi lệnh gọi`, maxDurationMinutes: (minutes) => `≤ ${minutes} phút mỗi lệnh gọi`, voiceCount: (count, defaultVoice) => `${count} giọng (mặc định ${defaultVoice ?? 'không có'})`, noPresetVoices: 'không có giọng thiết lập sẵn; cần cung cấp giọng', acceptsCustomVoices: 'nhận giọng tùy chỉnh', maxInputChars: (count) => `≤ ${count} ký tự mỗi lệnh gọi`, acceptsInstructions: 'nhận hướng dẫn phong cách', sizeCount: (count, defaultSize) => `${count} kích thước${defaultSize ? ` (mặc định ${defaultSize})` : ''}`, aspectRatios: (ratios) => `tỷ lệ khung hình ${ratios}`, maxImageCount: (count) => `≤ ${count} hình ảnh mỗi lệnh gọi`, sizeAndSeedFixed: 'không thể đặt kích thước và seed', contextTokens: (count) => `ngữ cảnh ${count} token`, maxOutputTokens: (count) => `đầu ra ≤ ${count} token`, efforts: (efforts, defaultEffort) => `mức suy luận ${efforts}${defaultEffort ? ` (mặc định ${defaultEffort})` : ''}`, structuredOutput: 'đầu ra có cấu trúc', subscription: 'bao gồm trong gói đăng ký, chưa rõ hạn mức', modelName: (id, label) => `${id} (${label})`,
  usageAdd: 'Cách dùng: baocut models add <packageId> | --family <family> (--hf <address> | --file <path>) [--label <name>]',
  usageUnlist: 'Cách dùng: baocut models unlist <bundleId>',
  addableHeader: (engine) => `Các mô hình mà công cụ audio.cpp tích hợp (${engine}) có thể thêm vào danh sách mô hình`,
  addableIdleGroup: 'Chưa dùng được',
  licenseNonCommercial: 'chỉ phi thương mại',
  licenseUnverified: 'chưa xác minh dùng thương mại',
  packageRecommended: 'khuyên dùng',
  packageParts: (parts) => `kèm ${parts.join(', ')}`,
  packageBuiltin: (bundleId) => `tích hợp sẵn: ${bundleId}`,
  packageAdded: (bundleId) => `đã thêm: ${bundleId}`,
  idleReasons: {
    recognize: 'Phiên âm vẫn dùng mô hình nhận dạng riêng của BaoCut: nhận dạng trên audio.cpp chậm hơn và không phân biệt người nói',
    'recognize-builtin': 'Đã có sẵn trong các mô hình nhận dạng giọng nói cục bộ; hãy tải xuống ở đó. Chưa thể thêm các độ chính xác khác',
    'separate-slow': 'Tách sạch nhất nhưng chậm hơn nhiều và giấy phép chưa rõ; tạm thời hãy dùng Mel-Band RoFormer',
    'separate-stems': 'Tách âm thanh thành 6 rãnh; lồng tiếng chỉ cần giọng và nền, nên hãy dùng HTDemucs',
    'separate-speakers': 'Tách giọng nói của nhiều người, không phải tách giọng khỏi nền; BaoCut chưa dùng đến',
    other: 'BaoCut chưa dùng đến',
    'music-request': 'Mô hình nhạc này nhận yêu cầu khác với YuE2, BaoCut chưa hỗ trợ',
    'engine-route': 'Công cụ chỉ cung cấp mô hình này cho những tác vụ BaoCut chưa dùng đến',
    'engine-cpu': 'Chỉ chạy trên CPU và cần cài riêng eSpeak NG; BaoCut chưa hỗ trợ điều này',
    'engine-espeak': 'Cần eSpeak NG để chuyển văn bản thành cách phát âm; BaoCut chưa có bản cho nền tảng này',
  },
  idleHidden: (count) => `Chưa dùng được: thêm ${count} họ nữa (baocut models addable --all liệt kê kèm lý do)`,
  customFamilies: (families) => `Các họ nhận tệp .gguf riêng (--family): ${families.join(', ')}`,
  addedBundle: (bundleId) => `Đã thêm ${bundleId} vào danh sách mô hình`,
  addedInstallHint: (bundleId) => `Tải xuống: baocut models install ${bundleId}`,
  addedInPlace: 'Dùng tệp tại chỗ, không sao chép, và đã sẵn sàng',
  addedDefaultHint: (capability, bundleId) => `Đặt làm mặc định: baocut models default ${capability} local ${bundleId}`,
  addSourceConflict: 'Chỉ đưa một trong: ID gói, --hf hoặc --file',
  addNeedsFamily: '--hf và --file cần --family: baocut models addable liệt kê các họ nhận tệp riêng',
  unlisted: (bundleId) => `Đã bỏ ${bundleId} khỏi danh sách mô hình`,
  removedUnlisted: 'Đây là mô hình được thêm nên cũng đã bị bỏ khỏi danh sách mô hình',
  accountLinkedFrom: (home) => `liên kết từ ${home}`,
  linkedHeader: (home) => `Đã liên kết từ ${home}:`,
  linkNothing: (home) => `${home} không có tài khoản nào để liên kết`,
  linkBilling: 'Lệnh gọi bằng tài khoản liên kết dùng tài khoản thật của bạn và tính phí như thường; khóa vẫn ở thư mục nguồn',
  accountUnlinked: (name, home) => `Đã hủy liên kết ${name}; khóa vẫn ở ${home}`,
};
