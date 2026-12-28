import type { BackgroundMessages } from './background-copy.ts';

export const fr: BackgroundMessages = {
  dock: 'Commandes en arrière-plan',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Commande', monitor: 'Surveillance', other: 'Travail en arrière-plan' },
  stop: 'Arrêter',
  stopLabel: (title) => `Arrêter : ${title}`,
  stopFailed: (message) => `Impossible d’arrêter : ${message}`,
  stopUnknown: (title) => `Impossible de confirmer l’arrêt ; la commande est peut-être encore en cours : ${title}`,
  stopUnsupported: 'Cet agent ne peut pas arrêter les commandes en arrière-plan une par une.',
};
