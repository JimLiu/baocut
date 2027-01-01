import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ru: BotTraceMessages = {
  title: 'Боты',
  hint: 'Каждая смена состояния и отчёт — по задачам.',
  bot: 'Бот',
  task: 'Задача',
  pickTask: 'Выберите задачу',
  botSession: 'Сеанс бота',
  taskSession: 'Сеанс задачи',
  changes: 'Смены состояния',
  reports: 'Отчёты',
  restarts: 'Смены контекста',
  none: 'Нет',
  delivery: { pending: 'Ещё не доставлен', delivered: 'Доставлен', superseded: 'Заменён более новым отчётом' },
  fallback: 'Написан BaoCut',
  copy: 'Копировать',
  noBots: 'Ботов пока нет',
};
