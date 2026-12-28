import type { BotTraceMessages } from './bot-trace-copy.ts';

export const de: BotTraceMessages = {
  title: 'Bots',
  hint: 'Jede Statusänderung, jeder Bericht und jeder automatische Lauf, nach Aufgabe.',
  bot: 'Bot',
  task: 'Aufgabe',
  pickTask: 'Aufgabe wählen',
  botSession: 'Bot-Sitzung',
  taskSession: 'Aufgabensitzung',
  changes: 'Statusänderungen',
  reports: 'Berichte',
  runs: 'Automatische Vorschläge',
  restarts: 'Kontextwechsel',
  none: 'Keine',
  delivery: { pending: 'Noch nicht zugestellt', delivered: 'Zugestellt', superseded: 'Durch neueren Bericht ersetzt' },
  fallback: 'Von BaoCut verfasst',
  run: (drafted, shown) => `${drafted} entworfen, ${shown} angezeigt`,
  skipped: (reason) => `Nicht gelaufen: ${reason}`,
  failed: (error) => `Fehlgeschlagen: ${error}`,
  trigger: { manual: 'Angefordert', 'channel-created': 'Neuer Bot', 'item-resolved': 'Aufgabe erledigt', 'thread-report': 'Folgeaufgaben im Bericht', 'new-media': 'Neue Dateien' },
  copy: 'Kopieren',
  noBots: 'Noch keine Bots',
};
