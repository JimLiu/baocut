import type { ChapterMessages } from './chapter-copy.ts';

export const vi: ChapterMessages = {
band: 'Chương', prev: 'Chương trước', next: 'Chương sau', noChapters: 'Chưa có chương', gap: 'Không có chương', beforeFirst: 'Trước chương đầu', add: 'Thêm chương tại đầu phát', rename: 'Đổi tên…', remove: 'Xóa chương này', menuLabel: (title) => `Chương “${title}”`, gapMenuLabel: 'Thanh chương', dragHint: 'Kéo để chuyển điểm bắt đầu chương', addTitle: 'Thêm chương', renameTitle: 'Đổi tên chương', confirmAdd: 'Thêm', confirmRename: 'Đổi tên', cancel: 'Hủy', refusal: { exists: 'Đã có chương tại đầu phát', beyond: 'Đầu phát ở cuối; không thêm chương tại đây được', blank: 'Tiêu đề không được rỗng' }, added: (title) => `Đã thêm chương “${title}”`, renamed: (title) => `Đã đổi tên thành “${title}”`, removed: (title) => `Đã xóa chương “${title}”`, undo: 'Hoàn tác', clickRename: 'Nhấp để đổi tên', jump: 'Đến đầu chương này', paragraphs: (n) => `${n} đoạn`, empty: 'Chương này chưa có đoạn',
};
