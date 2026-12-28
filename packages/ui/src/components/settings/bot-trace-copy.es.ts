import type { BotTraceMessages } from './bot-trace-copy.ts';

export const es: BotTraceMessages = {
  title: 'Bots',
  hint: 'Cada cambio de estado, informe y ejecución automática, por tarea.',
  bot: 'Bot',
  task: 'Tarea',
  pickTask: 'Elige una tarea',
  botSession: 'Sesión del bot',
  taskSession: 'Sesión de la tarea',
  changes: 'Cambios de estado',
  reports: 'Informes',
  runs: 'Sugerencias automáticas',
  restarts: 'Reinicios de contexto',
  none: 'Ninguno',
  delivery: { pending: 'Aún sin entregar', delivered: 'Entregado', superseded: 'Sustituido por un informe más reciente' },
  fallback: 'Escrito por BaoCut',
  run: (drafted, shown) => `${drafted} redactadas, ${shown} mostradas`,
  skipped: (reason) => `No se ejecutó: ${reason}`,
  failed: (error) => `Error: ${error}`,
  trigger: { manual: 'Solicitado', 'channel-created': 'Bot nuevo', 'item-resolved': 'Tarea terminada', 'thread-report': 'Seguimiento de un informe', 'new-media': 'Archivos nuevos' },
  copy: 'Copiar',
  noBots: 'Aún no hay bots',
};
