import type { BotTraceMessages } from './bot-trace-copy.ts';

export const nl: BotTraceMessages = {
  title: 'Bots',
  hint: 'Elke statuswijziging en elk rapport, per taak.',
  bot: 'Bot',
  task: 'Taak',
  pickTask: 'Kies een taak',
  botSession: 'Botsessie',
  taskSession: 'Taaksessie',
  changes: 'Statuswijzigingen',
  reports: 'Rapporten',
  restarts: 'Contextwissels',
  none: 'Geen',
  delivery: { pending: 'Nog niet bezorgd', delivered: 'Bezorgd', superseded: 'Vervangen door een nieuwer rapport' },
  fallback: 'Geschreven door BaoCut',
  copy: 'Kopiëren',
  noBots: 'Nog geen bots',
};
