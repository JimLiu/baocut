import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const ko: SpaceGroupsMessages = {
  bucket: {
    folderType: '인덱스 폴더',
    folderDesc: '읽기 전용이며 파일은 원래 위치에 그대로 있습니다',
    videoName: (name) => `“${name}”의 파일`,
    videoType: '영상 파일',
    videoTrashed: '영상이 휴지통에 있습니다',
    videoGone: '영상이 더 이상 Space에 없습니다',
    projectType: '프로젝트 파일',
    projectDesc: '이 프로젝트에 있지만 영상에 속하지 않은 파일',
    conversationType: '세션 파일',
    conversationDesc: '프로젝트에 속하지 않은 세션에서 만든 파일',
    noneName: '프로젝트에 속하지 않음',
    noneType: '미분류',
    noneDesc: '프로젝트나 세션에 속하지 않은 파일',
  },
  videos: (n) => `영상 ${n}개`,
  shorts: (n) => `쇼츠 ${n}개`,
  files: (n) => `파일 ${n}개`,
  list: (parts) => parts.join(', '),
  noFiles: '파일 없음',
  shortsKind: (n) => `쇼츠 ${n}`,
  block: {
    readOnly: '인덱스 폴더의 파일은 읽기 전용입니다',
    generating: '아직 생성 중입니다',
    placeholder: '생성에 실패해 삭제만 할 수 있습니다',
  },
};
