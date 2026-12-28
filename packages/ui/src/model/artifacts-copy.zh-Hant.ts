import type { ArtifactsMessages } from './artifacts-copy.ts';

export const zhHant: ArtifactsMessages = {
  kind: '作品',
  opening: '正在開啟作品…',
  unavailable: '作品暫時無法使用。',
  openFailed: '無法開啟這份作品。',
  retry: '重試',
  openInBrowser: '在瀏覽器中開啟',
  stale: '這個頁面與 Open Artifacts 斷開過，之後的改動可能沒有儲存。重新載入前，請先複製要保留的內容。',
  reload: '重新載入',
  remote: '頁面遲遲沒有開啟。作品只能在執行 BaoCut 的那台電腦上開啟。',
  commentsGoTo: (p: { title: string }) => `在這個頁面上傳送的評論會回到「${p.title}」。`,
  openSession: '開啟對話',
  from: {
    comment: (p: { title: string }) => `對「${p.title}」的評論`,
    request: (p: { title: string }) => `來自「${p.title}」的請求`,
    task: (p: { title: string }) => `「${p.title}」有新進展`,
    page: '作品上的評論',
  },
  templates: {
    podcastDigest: 'Podcast 精華',
  },
  types: {
    slides: '投影片',
    docs: '文件',
    design: '設計稿',
    designSystem: '設計系統',
    sheets: '表格',
    data: '資料看板',
    whiteboard: '白板',
    page: '網頁',
    motion: '動畫',
  },
};
