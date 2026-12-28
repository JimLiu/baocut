import type { BackgroundMessages } from './background-copy.ts';

export const pl: BackgroundMessages = {
  dock: 'Polecenia w tle',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Polecenie', monitor: 'Monitorowanie', other: 'Praca w tle' },
  stop: 'Zatrzymaj',
  stopLabel: (title) => `Zatrzymaj: ${title}`,
  stopFailed: (message) => `Nie udało się zatrzymać: ${message}`,
  stopUnknown: (title) => `Nie udało się potwierdzić zatrzymania; polecenie może nadal działać: ${title}`,
  stopUnsupported: 'Ten agent nie może zatrzymywać poleceń w tle pojedynczo.',
};
