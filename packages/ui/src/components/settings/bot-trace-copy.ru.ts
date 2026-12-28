import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ru: BotTraceMessages = {
  title: 'Боты',
  hint: 'Каждая смена состояния, отчёт и автоматический запуск — по задачам.',
  bot: 'Бот',
  task: 'Задача',
  pickTask: 'Выберите задачу',
  botSession: 'Сеанс бота',
  taskSession: 'Сеанс задачи',
  changes: 'Смены состояния',
  reports: 'Отчёты',
  runs: 'Автоматические предложения',
  restarts: 'Смены контекста',
  none: 'Нет',
  delivery: { pending: 'Ещё не доставлен', delivered: 'Доставлен', superseded: 'Заменён более новым отчётом' },
  fallback: 'Написан BaoCut',
  run: (drafted, shown) => `Составлено: ${drafted}, показано: ${shown}`,
  skipped: (reason) => `Не запущено: ${reason}`,
  failed: (error) => `Ошибка: ${error}`,
  trigger: { manual: 'По запросу', 'channel-created': 'Новый бот', 'item-resolved': 'Задача завершена', 'thread-report': 'Дальнейшие шаги из отчёта', 'new-media': 'Новые файлы' },
  copy: 'Копировать',
  noBots: 'Ботов пока нет',
};
