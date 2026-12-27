import type { BackgroundMessages } from './background-copy.ts';

export const es: BackgroundMessages = {
  dock: 'Comandos en segundo plano',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Comando', monitor: 'Supervisión', other: 'Trabajo en segundo plano' },
  stop: 'Detener',
  stopLabel: (title) => `Detener: ${title}`,
  stopFailed: (message) => `No se pudo detener: ${message}`,
  stopUnknown: (title) => `No se pudo confirmar que se haya detenido; puede que siga en ejecución: ${title}`,
  stopUnsupported: 'Este agente no puede detener los comandos en segundo plano por separado.',
};
