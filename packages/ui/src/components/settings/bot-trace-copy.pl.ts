import type { BotTraceMessages } from './bot-trace-copy.ts';

export const pl: BotTraceMessages = {
  title: 'Boty',
  hint: 'Każda zmiana stanu, raport i automatyczne uruchomienie, według zadań.',
  bot: 'Bot',
  task: 'Zadanie',
  pickTask: 'Wybierz zadanie',
  botSession: 'Sesja bota',
  taskSession: 'Sesja zadania',
  changes: 'Zmiany stanu',
  reports: 'Raporty',
  runs: 'Automatyczne propozycje',
  restarts: 'Zmiany kontekstu',
  none: 'Brak',
  delivery: { pending: 'Jeszcze niedostarczony', delivered: 'Dostarczony', superseded: 'Zastąpiony nowszym raportem' },
  fallback: 'Napisany przez BaoCut',
  run: (drafted, shown) => `Napisano: ${drafted}, pokazano: ${shown}`,
  skipped: (reason) => `Nie uruchomiono: ${reason}`,
  failed: (error) => `Niepowodzenie: ${error}`,
  trigger: { manual: 'Na prośbę', 'channel-created': 'Nowy bot', 'item-resolved': 'Zadanie ukończone', 'thread-report': 'Dalsze kroki z raportu', 'new-media': 'Nowe pliki' },
  copy: 'Kopiuj',
  noBots: 'Nie ma jeszcze botów',
};
