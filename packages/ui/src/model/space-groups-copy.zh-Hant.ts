import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const zhHant: SpaceGroupsMessages = {
  bucket: {
    folderType: '索引資料夾',
    folderDesc: '唯讀，檔案留在原處',
    videoName: (name) => `「${name}」的檔案`,
    videoType: '影片的檔案',
    videoTrashed: '影片在垃圾桶裡',
    videoGone: '影片已經不在 Space 裡',
    projectType: '專案檔案',
    projectDesc: '專案裡沒有歸入影片的檔案',
    conversationType: '對話檔案',
    conversationDesc: '在不屬於專案的對話裡製作的',
    noneName: '不屬於任何專案',
    noneType: '未分類',
    noneDesc: '不屬於任何專案或對話的檔案',
  },
  videos: (n) => `${n} 部影片`,
  shorts: (n) => `${n} 支短影音`,
  files: (n) => `${n} 個檔案`,
  list: (parts) => parts.join('、'),
  noFiles: '沒有檔案',
  shortsKind: (n) => `短影音 ${n}`,
  block: {
    readOnly: '索引資料夾裡的檔案唯讀',
    generating: '還在生成',
    placeholder: '生成失敗，只能清除',
  },
};
