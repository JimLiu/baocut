import type { BotTraceMessages } from './bot-trace-copy.ts';

export const zhHans: BotTraceMessages = {
  title: 'Bot',
  hint: '按任务查每一次状态变化和报告。',
  bot: 'Bot',
  task: '任务',
  pickTask: '选一个任务',
  botSession: 'Bot 会话',
  taskSession: '任务会话',
  changes: '状态变化',
  reports: '报告',
  restarts: '换上下文',
  none: '没有',
  delivery: { pending: '还没送到', delivered: '已送到', superseded: '被更新的报告取代' },
  fallback: 'BaoCut 代写',
  copy: '复制',
  noBots: '还没有 bot',
};
