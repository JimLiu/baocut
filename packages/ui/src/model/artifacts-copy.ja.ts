import type { ArtifactsMessages } from './artifacts-copy.ts';

export const ja: ArtifactsMessages = {
  kind: 'アーティファクト',
  opening: 'アーティファクトを開いています…',
  unavailable: '現在アーティファクトを利用できません。',
  openFailed: 'このアーティファクトを開けませんでした。',
  retry: '再試行',
  openInBrowser: 'ブラウザで開く',
  stale: 'このページと Open Artifacts の接続が切れました。それ以降の変更は保存されていない可能性があります。残したい内容は、再読み込みの前にコピーしてください。',
  reload: '再読み込み',
  remote: 'ページの表示に時間がかかっています。アーティファクトを開けるのは、BaoCut を実行しているコンピューターだけです。',
  commentsGoTo: (p: { title: string }) => `このページから送ったコメントは「${p.title}」に届きます。`,
  openSession: 'セッションを開く',
  from: {
    comment: (p: { title: string }) => `「${p.title}」へのコメント`,
    request: (p: { title: string }) => `「${p.title}」からのリクエスト`,
    task: (p: { title: string }) => `「${p.title}」の更新`,
    page: 'アーティファクトへのコメント',
  },
  templates: {
    podcastDigest: 'ポッドキャストの要点',
  },
  types: {
    slides: 'スライド',
    docs: 'ドキュメント',
    design: 'デザイン',
    designSystem: 'デザインシステム',
    sheets: 'シート',
    data: 'データ',
    whiteboard: 'ホワイトボード',
    page: 'Webページ',
    motion: 'アニメーション',
  },
};
