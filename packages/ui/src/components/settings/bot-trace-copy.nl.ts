import type { BotTraceMessages } from './bot-trace-copy.ts';

export const nl: BotTraceMessages = {
  title: 'Bots',
  hint: 'Elke statuswijziging, elk rapport en elke automatische uitvoering, per taak.',
  bot: 'Bot',
  task: 'Taak',
  pickTask: 'Kies een taak',
  botSession: 'Botsessie',
  taskSession: 'Taaksessie',
  changes: 'Statuswijzigingen',
  reports: 'Rapporten',
  runs: 'Automatische voorstellen',
  restarts: 'Contextwissels',
  none: 'Geen',
  delivery: { pending: 'Nog niet bezorgd', delivered: 'Bezorgd', superseded: 'Vervangen door een nieuwer rapport' },
  fallback: 'Geschreven door BaoCut',
  run: (drafted, shown) => `${drafted} opgesteld, ${shown} getoond`,
  skipped: (reason) => `Niet uitgevoerd: ${reason}`,
  failed: (error) => `Mislukt: ${error}`,
  trigger: { manual: 'Aangevraagd', 'channel-created': 'Nieuwe bot', 'item-resolved': 'Taak voltooid', 'thread-report': 'Vervolg in een rapport', 'new-media': 'Nieuwe bestanden' },
  copy: 'Kopiëren',
  noBots: 'Nog geen bots',
};
