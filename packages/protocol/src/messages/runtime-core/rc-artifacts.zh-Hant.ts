import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const zhHant: RcArtifactsMessages = {
  unavailable: "作品暫時無法使用：Open Artifacts 沒能啟動。",
  unavailableBecause: (p: { reason: string }) => `作品暫時無法使用：${p.reason}`,
  runtimeMissing: "作品暫時無法使用：BaoCut 缺少 Open Artifacts 的檔案。請重新安裝 BaoCut 後再試。",
  startFailed: "作品暫時無法使用：Open Artifacts 沒有啟動。請重試，或重新啟動 BaoCut。",
  wrongVersion: "作品暫時無法使用：正在執行的 Open Artifacts 與這個版本的 BaoCut 不相符。請重新啟動 BaoCut 後再試。",
  disconnected: "與 Open Artifacts 的連線中斷了，請稍後再試。",
  sharedUnavailable: "這份作品在你的其他應用程式共用的作品庫裡，現在打不開那個作品庫。請稍後再試。",
  collaboratorComment: (p: { title: string }) => `有人在你分享的「${p.title}」上寫了評論。智慧體下次處理這份作品時會讀到。`,
  notFound: "找不到這份作品，可能已被刪除。",
  viewGone: "這個作品檢視已經關閉，請重新開啟作品。",
  confirmAction: (p: { tool: string; action: string }) => `對作品執行「${p.action}」（${p.tool}）`,
  skillName: "作品",
  skillSummary: "用 Open Artifacts 製作投影片、文件、設計稿、表格等可線上編輯的作品",
};
