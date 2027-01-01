import type { BotTraceMessages } from './bot-trace-copy.ts';

export const de: BotTraceMessages = {
  title: 'Bots',
  hint: 'Jede Statusänderung und jeder Bericht, nach Aufgabe.',
  bot: 'Bot',
  task: 'Aufgabe',
  pickTask: 'Aufgabe wählen',
  botSession: 'Bot-Sitzung',
  taskSession: 'Aufgabensitzung',
  changes: 'Statusänderungen',
  reports: 'Berichte',
  restarts: 'Kontextwechsel',
  none: 'Keine',
  delivery: { pending: 'Noch nicht zugestellt', delivered: 'Zugestellt', superseded: 'Durch neueren Bericht ersetzt' },
  fallback: 'Von BaoCut verfasst',
  copy: 'Kopieren',
  noBots: 'Noch keine Bots',
};
