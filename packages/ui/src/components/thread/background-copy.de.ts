import type { BackgroundMessages } from './background-copy.ts';

export const de: BackgroundMessages = {
  dock: 'Hintergrundbefehle',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Befehl', monitor: 'Überwachung', other: 'Hintergrundarbeit' },
  stop: 'Stoppen',
  stopLabel: (title) => `Stoppen: ${title}`,
  stopFailed: (message) => `Stoppen fehlgeschlagen: ${message}`,
  stopUnknown: (title) => `Es ließ sich nicht bestätigen, dass dies gestoppt wurde; möglicherweise läuft es noch: ${title}`,
  stopUnsupported: 'Dieser Agent kann Hintergrundbefehle nicht einzeln stoppen.',
};
