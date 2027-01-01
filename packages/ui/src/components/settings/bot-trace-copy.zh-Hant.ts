import type { BotTraceMessages } from './bot-trace-copy.ts';

export const zhHant: BotTraceMessages = {
  title: 'Bot',
  hint: '按任務查每一次狀態變化和報告。',
  bot: 'Bot',
  task: '任務',
  pickTask: '選一個任務',
  botSession: 'Bot 會話',
  taskSession: '任務會話',
  changes: '狀態變化',
  reports: '報告',
  restarts: '換上下文',
  none: '沒有',
  delivery: { pending: '還沒送到', delivered: '已送到', superseded: '被更新的報告取代' },
  fallback: 'BaoCut 代寫',
  copy: '複製',
  noBots: '還沒有 bot',
};
