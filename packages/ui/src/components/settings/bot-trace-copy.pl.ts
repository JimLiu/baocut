import type { BotTraceMessages } from './bot-trace-copy.ts';

export const pl: BotTraceMessages = {
  title: 'Boty',
  hint: 'Każda zmiana stanu i raport, według zadań.',
  bot: 'Bot',
  task: 'Zadanie',
  pickTask: 'Wybierz zadanie',
  botSession: 'Sesja bota',
  taskSession: 'Sesja zadania',
  changes: 'Zmiany stanu',
  reports: 'Raporty',
  restarts: 'Zmiany kontekstu',
  none: 'Brak',
  delivery: { pending: 'Jeszcze niedostarczony', delivered: 'Dostarczony', superseded: 'Zastąpiony nowszym raportem' },
  fallback: 'Napisany przez BaoCut',
  copy: 'Kopiuj',
  noBots: 'Nie ma jeszcze botów',
};
