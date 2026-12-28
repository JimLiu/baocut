import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ja: BotTraceMessages = {
  title: 'Bot',
  hint: '状態の変化、報告、自動実行をタスクごとに確認できます。',
  bot: 'Bot',
  task: 'タスク',
  pickTask: 'タスクを選択',
  botSession: 'Bot のセッション',
  taskSession: 'タスクのセッション',
  changes: '状態の変化',
  reports: '報告',
  runs: '自動の提案',
  restarts: 'コンテキストの引き継ぎ',
  none: 'なし',
  delivery: { pending: '未配信', delivered: '配信済み', superseded: '新しい報告に置き換え' },
  fallback: 'BaoCut が記入',
  run: (drafted, shown) => `${drafted} 件作成、${shown} 件表示`,
  skipped: (reason) => `実行なし：${reason}`,
  failed: (error) => `失敗：${error}`,
  trigger: { manual: '手動', 'channel-created': '新しい bot', 'item-resolved': 'タスク完了', 'thread-report': '報告内の次の作業', 'new-media': '新しいファイル' },
  copy: 'コピー',
  noBots: 'bot はまだありません',
};
