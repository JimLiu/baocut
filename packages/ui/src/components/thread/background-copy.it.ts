import type { BackgroundMessages } from './background-copy.ts';

export const it: BackgroundMessages = {
  dock: 'Comandi in background',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Comando', monitor: 'Monitoraggio', other: 'Lavoro in background' },
  stop: 'Interrompi',
  stopLabel: (title) => `Interrompi: ${title}`,
  stopFailed: (message) => `Impossibile interrompere: ${message}`,
  stopUnknown: (title) => `Impossibile confermare l’interruzione; potrebbe essere ancora in esecuzione: ${title}`,
  stopUnsupported: 'Questo agente non può interrompere i comandi in background singolarmente.',
};
