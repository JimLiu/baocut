import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const vi: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Thư mục chỉ mục',
    folderDesc: 'Chỉ đọc; các tệp vẫn nằm nguyên chỗ cũ',
    videoName: (name) => `Tệp của “${name}”`,
    videoType: 'Tệp của video',
    videoTrashed: 'Video đang ở trong Thùng rác',
    videoGone: 'Video không còn trong Space',
    projectType: 'Tệp của dự án',
    projectDesc: 'Các tệp trong dự án này chưa thuộc video nào',
    conversationType: 'Tệp của phiên',
    conversationDesc: 'Tạo trong một phiên không thuộc dự án nào',
    noneName: 'Không thuộc dự án',
    noneType: 'Chưa phân loại',
    noneDesc: 'Các tệp không thuộc dự án hay phiên nào',
  },
  videos: (n) => `${n} video`,
  shorts: (n) => `${n} video ngắn`,
  files: (n) => `${n} tệp`,
  list: (parts) => parts.join(', '),
  noFiles: 'Không có tệp',
  shortsKind: (n) => `Video ngắn ${n}`,
  block: {
    readOnly: 'Các tệp trong thư mục chỉ mục là chỉ đọc',
    generating: 'Vẫn đang được tạo',
    placeholder: 'Đã thất bại, chỉ có thể xóa khỏi danh sách',
  },
};
