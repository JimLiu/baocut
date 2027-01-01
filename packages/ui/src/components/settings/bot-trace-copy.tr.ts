import type { BotTraceMessages } from './bot-trace-copy.ts';

export const tr: BotTraceMessages = {
  title: 'Botlar',
  hint: 'Her durum değişikliği ve rapor, göreve göre.',
  bot: 'Bot',
  task: 'Görev',
  pickTask: 'Bir görev seçin',
  botSession: 'Bot oturumu',
  taskSession: 'Görev oturumu',
  changes: 'Durum değişiklikleri',
  reports: 'Raporlar',
  restarts: 'Bağlam değişimleri',
  none: 'Yok',
  delivery: { pending: 'Henüz iletilmedi', delivered: 'İletildi', superseded: 'Daha yeni bir raporla değiştirildi' },
  fallback: 'BaoCut yazdı',
  copy: 'Kopyala',
  noBots: 'Henüz bot yok',
};
