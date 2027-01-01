import type { BotTraceMessages } from './bot-trace-copy.ts';

export const fr: BotTraceMessages = {
  title: 'Bots',
  hint: 'Chaque changement d’état et rapport, par tâche.',
  bot: 'Bot',
  task: 'Tâche',
  pickTask: 'Choisir une tâche',
  botSession: 'Session du bot',
  taskSession: 'Session de la tâche',
  changes: 'Changements d’état',
  reports: 'Rapports',
  restarts: 'Changements de contexte',
  none: 'Aucun',
  delivery: { pending: 'Pas encore remis', delivered: 'Remis', superseded: 'Remplacé par un rapport plus récent' },
  fallback: 'Rédigé par BaoCut',
  copy: 'Copier',
  noBots: 'Aucun bot pour le moment',
};
