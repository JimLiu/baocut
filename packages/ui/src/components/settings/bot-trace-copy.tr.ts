import type { BotTraceMessages } from './bot-trace-copy.ts';

export const tr: BotTraceMessages = {
  title: 'Botlar',
  hint: 'Her durum değişikliği, rapor ve otomatik çalışma, göreve göre.',
  bot: 'Bot',
  task: 'Görev',
  pickTask: 'Bir görev seçin',
  botSession: 'Bot oturumu',
  taskSession: 'Görev oturumu',
  changes: 'Durum değişiklikleri',
  reports: 'Raporlar',
  runs: 'Otomatik öneriler',
  restarts: 'Bağlam değişimleri',
  none: 'Yok',
  delivery: { pending: 'Henüz iletilmedi', delivered: 'İletildi', superseded: 'Daha yeni bir raporla değiştirildi' },
  fallback: 'BaoCut yazdı',
  run: (drafted, shown) => `${drafted} yazıldı, ${shown} gösterildi`,
  skipped: (reason) => `Çalışmadı: ${reason}`,
  failed: (error) => `Başarısız: ${error}`,
  trigger: { manual: 'İstek üzerine', 'channel-created': 'Yeni bot', 'item-resolved': 'Görev bitti', 'thread-report': 'Rapordaki sonraki adımlar', 'new-media': 'Yeni dosyalar' },
  copy: 'Kopyala',
  noBots: 'Henüz bot yok',
};
