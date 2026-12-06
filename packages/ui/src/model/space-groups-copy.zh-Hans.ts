import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const zhHans: SpaceGroupsMessages = {
  bucket: {
    folderType: '索引文件夹',
    folderDesc: '只读，文件留在原处',
    videoName: (name) => `「${name}」的文件`,
    videoType: '视频的文件',
    videoTrashed: '视频在回收站里',
    videoGone: '视频已经不在 Space 里',
    projectType: '项目文件',
    projectDesc: '项目里没有归入视频的文件',
    conversationType: '会话文件',
    conversationDesc: '在不属于项目的会话里做的',
    noneName: '不属于任何项目',
    noneType: '未归类',
    noneDesc: '不属于任何项目或会话的文件',
  },
  videos: (n) => `${n} 部视频`,
  shorts: (n) => `${n} 支短视频`,
  files: (n) => `${n} 个文件`,
  list: (parts) => parts.join('、'),
  noFiles: '没有文件',
  shortsKind: (n) => `短视频 ${n}`,
  block: {
    readOnly: '索引文件夹里的文件只读',
    generating: '还在生成',
    placeholder: '生成失败，只能清除',
  },
};
