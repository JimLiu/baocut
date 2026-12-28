import type { BotTraceMessages } from './bot-trace-copy.ts';

export const fr: BotTraceMessages = {
  title: 'Bots',
  hint: 'Chaque changement d’état, rapport et exécution automatique, par tâche.',
  bot: 'Bot',
  task: 'Tâche',
  pickTask: 'Choisir une tâche',
  botSession: 'Session du bot',
  taskSession: 'Session de la tâche',
  changes: 'Changements d’état',
  reports: 'Rapports',
  runs: 'Suggestions automatiques',
  restarts: 'Changements de contexte',
  none: 'Aucun',
  delivery: { pending: 'Pas encore remis', delivered: 'Remis', superseded: 'Remplacé par un rapport plus récent' },
  fallback: 'Rédigé par BaoCut',
  run: (drafted, shown) => `${drafted} rédigées, ${shown} affichées`,
  skipped: (reason) => `Non exécuté : ${reason}`,
  failed: (error) => `Échec : ${error}`,
  trigger: { manual: 'Demandé', 'channel-created': 'Nouveau bot', 'item-resolved': 'Tâche terminée', 'thread-report': 'Suites d’un rapport', 'new-media': 'Nouveaux fichiers' },
  copy: 'Copier',
  noBots: 'Aucun bot pour le moment',
};
