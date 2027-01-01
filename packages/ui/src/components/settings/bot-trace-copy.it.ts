import type { BotTraceMessages } from './bot-trace-copy.ts';

export const it: BotTraceMessages = {
  title: 'Bot',
  hint: 'Ogni cambio di stato e rapporto, per attività.',
  bot: 'Bot',
  task: 'Attività',
  pickTask: 'Scegli un’attività',
  botSession: 'Sessione del bot',
  taskSession: 'Sessione dell’attività',
  changes: 'Cambi di stato',
  reports: 'Rapporti',
  restarts: 'Cambi di contesto',
  none: 'Nessuno',
  delivery: { pending: 'Non ancora consegnato', delivered: 'Consegnato', superseded: 'Sostituito da un rapporto più recente' },
  fallback: 'Scritto da BaoCut',
  copy: 'Copia',
  noBots: 'Ancora nessun bot',
};
