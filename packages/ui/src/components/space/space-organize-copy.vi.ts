import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

export const vi: SpaceOrganizeMessages = {
  // Thanh công cụ
  groupPicker: 'Nhóm',
  groupByVideo: 'Nhóm theo video',
  groupNone: 'Không nhóm',
  emptyTrash: 'Dọn sạch Thùng rác…',

  // Thanh chọn phía trên danh sách
  selectAll: 'Chọn tất cả',
  selected: (count) => `Đã chọn: ${count}`,
  total: (size) => `Tổng cộng ${size}`,
  expandAll: 'Mở rộng tất cả',
  collapseAll: 'Thu gọn tất cả',
  selectItem: (name) => `Chọn “${name}”`,
  expand: (name) => `Mở rộng “${name}”`,
  collapse: (name) => `Thu gọn “${name}”`,

  // Menu của nhóm
  viewGroup: 'Xem nhóm này',
  assign: 'Đưa vào video…',
  assignHint: 'Giữ cùng một video trong Space. Tệp vẫn nằm nguyên chỗ cũ.',
  assignAll: 'Đưa tất cả vào video…',
  cleanup: 'Dọn dẹp…',
  cleanupHint: 'Chọn những gì sẽ chuyển vào Thùng rác',
  trashGroup: 'Chuyển nhóm vào Thùng rác',
  trashGroupVideo: (count) => `Video và ${count} của nó`,
  restoreGroup: 'Khôi phục nhóm',
  purgeMore: 'Xóa vĩnh viễn…',
  select: 'Chọn',
  deselect: 'Bỏ chọn',

  // Nút trên thẻ dạng lưới
  itemsButton: (n) => `${n} mục`,
  groupButtonLabel: (count, summary) => (summary ? `Xem nhóm này: ${count}, ${summary}` : `Xem nhóm này: ${count}`),
  groupSize: (size) => `Tổng cộng ${size}`,
  groupSizeTitle: (size) => `Nhóm này chiếm ${size}`,
  columnSize: 'Kích thước',

  // Thanh thao tác sau khi chọn
  favorite: 'Yêu thích',
  unfavorite: 'Bỏ yêu thích',
  trash: 'Chuyển vào Thùng rác',
  restore: 'Khôi phục',

  // Trang của một nhóm
  location: 'Vị trí',
  searchGroup: 'Tìm trong nhóm này',
  openVideo: 'Mở video',
  emptyGroup: 'Nhóm này không có tệp',
  emptyGroupBody: 'Các tệp được xuất hoặc tạo ra từ video sẽ nằm ở đây.',
  emptyLoose: 'Mọi tệp đều đã thuộc một video',
  emptyLooseBody: 'Kết quả của các công cụ và các tệp dự án rời sẽ hiện ở đây, và bạn có thể đưa chúng vào một video.',

  // Thông báo
  trashedMany: (count) => `Đã chuyển vào Thùng rác: ${count}`,
  trashedGroup: (name) => `Đã chuyển “${name}” vào Thùng rác`,
  notMoved: (text, n, reason) => `${text}. ${n} mục không được chuyển: ${reason}`,
  cannotTrash: (name, reason) => `Không thể chuyển “${name}” vào Thùng rác: ${reason}`,
  restoredMany: (count) => `Đã khôi phục: ${count}`,
  restoredGroup: (name) => `Đã khôi phục “${name}”`,
  favoritedMany: (count) => `Đã thêm vào Yêu thích: ${count}`,
  unfavoritedMany: (count) => `Đã bỏ khỏi Yêu thích: ${count}`,
  assigned: (count, name) => `Đã đưa vào “${name}”: ${count}`,
  purgedMany: (count, size) => (size ? `Đã xóa vĩnh viễn: ${count}, giải phóng ${size}` : `Đã xóa vĩnh viễn: ${count}`),
  keptInTrash: (n) => `${n} mục vẫn đang được dùng nên còn lại trong Thùng rác`,
  someFailed: (n, reason) => `${n} mục không thể thay đổi: ${reason}`,

  // Dọn dẹp một nhóm
  cleanupTitle: (name) => `Dọn dẹp “${name}”`,
  cleanupBody: 'Chọn những gì sẽ chuyển vào Thùng rác. Bạn có thể khôi phục từ Thùng rác cho đến khi chúng bị xóa vĩnh viễn.',
  cleanupSelf: 'Chính video',
  cleanupSelfDesc: 'Dòng thời gian, bản chép lời và các phiên bản',
  cleanupShorts: (n) => `Video ngắn cắt từ video này (${n})`,
  cleanupShortsFiles: (count) => `Kèm ${count} của chúng`,
  cleanupShortsAlone: 'Mỗi video ngắn là một video riêng',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Các tệp nguồn được liên kết vẫn nằm nguyên chỗ cũ.',
  cleanupBlocked: (n) => `${n} mục không thể chuyển vào Thùng rác`,
  cleanupSum: (count, size) => (size ? `Sẽ chuyển vào Thùng rác: ${count} · ${size}` : `Sẽ chuyển vào Thùng rác: ${count}`),
  cleanupNone: 'Chưa chọn gì',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Đưa vào video
  assignTitle: 'Đưa vào video',
  assignLabel: (count) => `Đưa vào video: ${count}`,
  assignSame: 'Cùng dự án',
  assignOther: 'Dự án khác',
  assignVideos: 'Video',
  assignCurrent: 'Đã thuộc video này',
  assignNoProject: 'Không thuộc dự án',
  assignNone: 'Chưa có video nào để đưa vào. Hãy tạo một video trước.',
  assignNote: 'Các tệp vẫn nằm nguyên chỗ cũ. Từ nay Space sẽ giữ chúng cùng video này, và bạn có thể đưa chúng sang video khác bất cứ lúc nào.',
  assignConfirm: 'Đưa vào video',

  // Xóa vĩnh viễn và dọn sạch Thùng rác
  purgeTitle: 'Xóa vĩnh viễn',
  emptyTrashTitle: 'Dọn sạch Thùng rác',
  purgeBody: (count, size) =>
    size ? `Xóa vĩnh viễn ${count} và giải phóng ${size}. Không thể hoàn tác.` : `Xóa vĩnh viễn ${count}. Không thể hoàn tác.`,
  purgeNote: 'Các tệp vẫn đang được video khác, mẫu hoặc tác vụ đang chạy sử dụng sẽ ở lại trong Thùng rác. Các tệp nguồn được liên kết vẫn nằm nguyên chỗ cũ.',
  purgeConfirm: 'Xóa vĩnh viễn',

  // Dung lượng ở cuối thanh bên
  storage: 'Dung lượng',
  storageBiggest: (name, size) => `Lớn nhất: ${name} · ${size}`,
  storageTrash: (size) => `Thùng rác chiếm ${size}`,
  sortBySize: 'Sắp xếp theo kích thước',

  issuesMore: (first, more) => `${first} và ${more} mục khác`,
};
