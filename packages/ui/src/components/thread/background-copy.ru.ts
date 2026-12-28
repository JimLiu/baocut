import type { BackgroundMessages } from './background-copy.ts';

export const ru: BackgroundMessages = {
  dock: 'Фоновые команды',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Команда', monitor: 'Наблюдение', other: 'Фоновая работа' },
  stop: 'Остановить',
  stopLabel: (title) => `Остановить: ${title}`,
  stopFailed: (message) => `Не удалось остановить: ${message}`,
  stopUnknown: (title) => `Не удалось подтвердить остановку; возможно, команда ещё выполняется: ${title}`,
  stopUnsupported: 'Этот агент не может останавливать фоновые команды по отдельности.',
};
