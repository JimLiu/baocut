import type { ModelsModelAssetsMessages } from './model-assets.ts';

export const pl: ModelsModelAssetsMessages = {
  voiceActivityModelLabel: 'model wykrywania mowy',
  appFileMissing: (p: { what: string }) => `Dołączony do aplikacji komponent ${p.what} nie istnieje lub jest nieczytelny, więc instalacja BaoCut jest niepełna. Zainstaluj BaoCut ponownie`,
};
