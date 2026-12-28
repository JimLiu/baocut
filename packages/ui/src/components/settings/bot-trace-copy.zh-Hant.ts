import type { BotTraceMessages } from './bot-trace-copy.ts';

export const zhHant: BotTraceMessages = {
  title: 'Bot',
  hint: '按任務查每一次狀態變化、報告和自動執行。',
  bot: 'Bot',
  task: '任務',
  pickTask: '選一個任務',
  botSession: 'Bot 會話',
  taskSession: '任務會話',
  changes: '狀態變化',
  reports: '報告',
  runs: '自動建議',
  restarts: '換上下文',
  none: '沒有',
  delivery: { pending: '還沒送到', delivered: '已送到', superseded: '被更新的報告取代' },
  fallback: 'BaoCut 代寫',
  run: (drafted, shown) => `寫出 ${drafted} 條，留下 ${shown} 條`,
  skipped: (reason) => `沒有執行：${reason}`,
  failed: (error) => `失敗：${error}`,
  trigger: { manual: '手動', 'channel-created': '新增 bot', 'item-resolved': '任務完成', 'thread-report': '報告裡的後續', 'new-media': '新檔案' },
  copy: '複製',
  noBots: '還沒有 bot',
};
