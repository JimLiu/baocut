import type { BotTraceMessages } from './bot-trace-copy.ts';

export const es: BotTraceMessages = {
  title: 'Bots',
  hint: 'Cada cambio de estado e informe, por tarea.',
  bot: 'Bot',
  task: 'Tarea',
  pickTask: 'Elige una tarea',
  botSession: 'Sesión del bot',
  taskSession: 'Sesión de la tarea',
  changes: 'Cambios de estado',
  reports: 'Informes',
  restarts: 'Reinicios de contexto',
  none: 'Ninguno',
  delivery: { pending: 'Aún sin entregar', delivered: 'Entregado', superseded: 'Sustituido por un informe más reciente' },
  fallback: 'Escrito por BaoCut',
  copy: 'Copiar',
  noBots: 'Aún no hay bots',
};
