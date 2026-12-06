import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const ja: SpaceGroupsMessages = {
  bucket: {
    folderType: 'インデックスフォルダー',
    folderDesc: '読み取り専用。ファイルはそのままの場所に残ります',
    videoName: (name) => `「${name}」のファイル`,
    videoType: '動画のファイル',
    videoTrashed: '動画はゴミ箱にあります',
    videoGone: '動画はもう Space にありません',
    projectType: 'プロジェクトのファイル',
    projectDesc: 'このプロジェクトにあり、動画に入っていないファイル',
    conversationType: 'セッションのファイル',
    conversationDesc: 'プロジェクトに属さないセッションで作成',
    noneName: 'プロジェクトに属さない',
    noneType: '未分類',
    noneDesc: 'プロジェクトにもセッションにも属さないファイル',
  },
  videos: (n) => `動画 ${n} 本`,
  shorts: (n) => `ショート動画 ${n} 本`,
  files: (n) => `ファイル ${n} 件`,
  list: (parts) => parts.join('、'),
  noFiles: 'ファイルなし',
  shortsKind: (n) => `ショート動画 ${n}`,
  block: {
    readOnly: 'インデックスフォルダー内のファイルは読み取り専用です',
    generating: '生成中です',
    placeholder: '生成に失敗したため、削除のみ可能です',
  },
};
