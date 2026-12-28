import type { BotTraceMessages } from './bot-trace-copy.ts';

export const zhHans: BotTraceMessages = {
  title: 'Bot',
  hint: '按任务查每一次状态变化、报告和自动运行。',
  bot: 'Bot',
  task: '任务',
  pickTask: '选一个任务',
  botSession: 'Bot 会话',
  taskSession: '任务会话',
  changes: '状态变化',
  reports: '报告',
  runs: '自动建议',
  restarts: '换上下文',
  none: '没有',
  delivery: { pending: '还没送到', delivered: '已送到', superseded: '被更新的报告取代' },
  fallback: 'BaoCut 代写',
  run: (drafted, shown) => `写出 ${drafted} 条，留下 ${shown} 条`,
  skipped: (reason) => `没有运行：${reason}`,
  failed: (error) => `失败：${error}`,
  trigger: { manual: '手动', 'channel-created': '新建 bot', 'item-resolved': '任务完成', 'thread-report': '报告里的后续', 'new-media': '新文件' },
  copy: '复制',
  noBots: '还没有 bot',
};
