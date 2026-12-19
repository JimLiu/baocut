import type { HarnessRunsMessages } from './harness-runs.ts';

export const tr: HarnessRunsMessages = {
retrying: (p) => `${p.message} (yeniden deneniyor)`, modeChanged: (p) => `Erişim modu “${p.to}” olarak değişti (önceki “${p.from}”). Sonraki işlemlere uygulanır.`, jobsCancelled: (p) => `Bu oturumun tamamlanmamış arka plan görevlerini iptal etme isteği gönderildi (${p.count}). Tamamlanmış sonuçlar korunur.`, jobsCancelledGenerated: (p) => `Bu oturumun tamamlanmamış arka plan görevlerini iptal etme isteği gönderildi (${p.count}, oluşturma veya yazıya dökme). Tamamlanmış sonuçlar korunur.`, goalChangedStopped: 'Hedef değişti: eski görev durduruldu. Yeni hedef için yeni görev başlatılıyor.', goalChangedKept: 'Hedef değişti: eski görevin turu durduruldu. Gönderilmiş arka plan görevleri normal şekilde tamamlanır ve çıktıları aday olarak kalır. Yeni hedef için yeni görev başlatılıyor.', stopReplyUnconfirmed: (p) => `Yanıtı durdurma isteği gönderildi, ancak ${p.agent} durdu mu doğrulanamadı.`, stopUnconfirmed: (p) => `Durdurma isteği gönderildi, ancak ${p.agent} durdu mu doğrulanamadı.`, stopTimedOut: (p) => `${p.agent} 10 saniyede durduğunu doğrulamadı; süreç sonlandırıldı. İptali doğrulanmayan adımlar zaten etkili olmuş olabilir.`, agentRemovedNotice: (p) => `${p.agent} adlı ajan kaldırıldı; görev tamamlanmadı. Yapılmış değişiklikler otomatik geri alınmaz.`, agentRemoved: (p) => `${p.agent} adlı ajan kaldırıldı`, runtimeStoppedNotice: 'Runtime durduğunda görev hâlâ çalışıyordu; kesintiye uğradı.', runtimeExitedNotice: 'Görev çalışırken Runtime çıktı; görev tamamlanmadı. Yapılmış değişiklikler otomatik geri alınmaz.', runtimeExited: 'Görev çalışırken Runtime çıktı', turnFailed: 'Tur başarısız oldu', processExited: (p) => `${p.agent} süreci beklenmedik şekilde sonlandı: ${p.error}`, noErrorMessage: 'hata mesajı yok', fileChangeSummary: 'Dosyaları düzenle',
  jobSteered: 'Bir arka plan görevi bitti. Ajana mevcut turunda bildirildi.',
  jobWoke: 'Bir arka plan görevi bitti, bu yüzden ajan bu göreve kaldığı yerden devam etti.',
  jobHeld: 'Bir arka plan görevi bitti. Ajana mevcut turu bitince bildirilecek.',
  jobDropped: 'Bir arka plan görevi bitti, ancak bu görev durduruldu ya da başarısız oldu veya oturum kullanılamıyor; bu yüzden ajana bildirilmedi.',
  unfinishedNudged: 'Ajan işi bitirmeden turunu sonlandırdı, bu yüzden BaoCut devam etmesini istedi.',
  unfinishedStalled: 'Görev tamamlanmadı. İki tur üst üste ölçülebilir ilerleme olmadı.',
  unfinishedLimit: 'Görev tamamlanmadı. Otomatik devam sınırına ulaşıldı.',
  unfinishedBlocked: 'Görev tamamlanmadı. BaoCut otomatik olarak devam edemedi.',
  contextCompacted: 'Ajan çalışmaya devam etmek için bağlamını sıkıştırdı. Önceki ayrıntılar artık yalnızca özet olarak kalmış olabilir.',
  forkTitle: (p) => `${p.title} (dal)`,
  forkedFrom: (p) => `"${p.title}" oturumundan dal · ${p.turn}. tura kadar`,
  importedFrom: (p) => `${p.name} kaynağından içe aktarıldı`,
};
