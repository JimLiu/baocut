import type { BotTraceMessages } from './bot-trace-copy.ts';

export const it: BotTraceMessages = {
  title: 'Bot',
  hint: 'Ogni cambio di stato, rapporto ed esecuzione automatica, per attività.',
  bot: 'Bot',
  task: 'Attività',
  pickTask: 'Scegli un’attività',
  botSession: 'Sessione del bot',
  taskSession: 'Sessione dell’attività',
  changes: 'Cambi di stato',
  reports: 'Rapporti',
  runs: 'Suggerimenti automatici',
  restarts: 'Cambi di contesto',
  none: 'Nessuno',
  delivery: { pending: 'Non ancora consegnato', delivered: 'Consegnato', superseded: 'Sostituito da un rapporto più recente' },
  fallback: 'Scritto da BaoCut',
  run: (drafted, shown) => `${drafted} scritti, ${shown} mostrati`,
  skipped: (reason) => `Non eseguito: ${reason}`,
  failed: (error) => `Non riuscito: ${error}`,
  trigger: { manual: 'Richiesto', 'channel-created': 'Nuovo bot', 'item-resolved': 'Attività conclusa', 'thread-report': 'Seguiti di un rapporto', 'new-media': 'Nuovi file' },
  copy: 'Copia',
  noBots: 'Ancora nessun bot',
};
