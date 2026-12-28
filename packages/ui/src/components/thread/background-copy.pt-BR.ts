import type { BackgroundMessages } from './background-copy.ts';

export const ptBR: BackgroundMessages = {
  dock: 'Comandos em segundo plano',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Comando', monitor: 'Monitoramento', other: 'Trabalho em segundo plano' },
  stop: 'Parar',
  stopLabel: (title) => `Parar: ${title}`,
  stopFailed: (message) => `Não foi possível parar: ${message}`,
  stopUnknown: (title) => `Não foi possível confirmar a parada; talvez ainda esteja em execução: ${title}`,
  stopUnsupported: 'Este agente não consegue parar comandos em segundo plano individualmente.',
};
