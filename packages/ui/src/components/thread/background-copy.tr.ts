import type { BackgroundMessages } from './background-copy.ts';

export const tr: BackgroundMessages = {
  dock: 'Arka plan komutları',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: 'Komut', monitor: 'İzleme', other: 'Arka plan işi' },
  stop: 'Durdur',
  stopLabel: (title) => `Durdur: ${title}`,
  stopFailed: (message) => `Durdurulamadı: ${message}`,
  stopUnknown: (title) => `Durduğu doğrulanamadı; hâlâ çalışıyor olabilir: ${title}`,
  stopUnsupported: 'Bu ajan arka plan komutlarını tek tek durduramaz.',
};
