import type { ModelsModelAssetsMessages } from './model-assets.ts';

export const ru: ModelsModelAssetsMessages = {
  voiceActivityModelLabel: '«модель обнаружения речи»',
  appFileMissing: (p: { what: string }) => `Компонент ${p.what}, поставляемый с приложением, отсутствует или не читается. Установка BaoCut неполная. Переустановите BaoCut`,
};
