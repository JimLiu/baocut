import type { ModelsModelAssetsMessages } from './model-assets.ts';

export const tr: ModelsModelAssetsMessages = {
  voiceActivityModelLabel: 'konuşma algılama modeli',
  appFileMissing: (p: { what: string }) => `Uygulamayla gelen ${p.what} eksik veya okunamıyor; BaoCut tam yüklenmemiş. BaoCut uygulamasını yeniden yükleyin`,
};
