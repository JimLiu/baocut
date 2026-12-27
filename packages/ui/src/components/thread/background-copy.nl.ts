import type { BackgroundMessages } from './background-copy.ts';

export const nl: BackgroundMessages = {
  dock: 'Achtergrondopdrachten',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Opdracht', monitor: 'Bewaking', other: 'Achtergrondwerk' },
  stop: 'Stoppen',
  stopLabel: (title) => `Stoppen: ${title}`,
  stopFailed: (message) => `Kan niet stoppen: ${message}`,
  stopUnknown: (title) => `Kan niet bevestigen dat dit is gestopt; het wordt mogelijk nog uitgevoerd: ${title}`,
  stopUnsupported: 'Deze agent kan achtergrondopdrachten niet afzonderlijk stoppen.',
};
