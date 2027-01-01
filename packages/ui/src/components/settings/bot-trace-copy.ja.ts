import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ja: BotTraceMessages = {
  title: 'Bot',
  hint: '状態の変化と報告をタスクごとに確認できます。',
  bot: 'Bot',
  task: 'タスク',
  pickTask: 'タスクを選択',
  botSession: 'Bot のセッション',
  taskSession: 'タスクのセッション',
  changes: '状態の変化',
  reports: '報告',
  restarts: 'コンテキストの引き継ぎ',
  none: 'なし',
  delivery: { pending: '未配信', delivered: '配信済み', superseded: '新しい報告に置き換え' },
  fallback: 'BaoCut が記入',
  copy: 'コピー',
  noBots: 'bot はまだありません',
};
