import type { BotsMessages } from './bots-copy.ts';

export const tr: BotsMessages = {
  help: `Kullanım:
  baocut bots list                Botlarınız, açabileceğiniz yerleşik botlar ve her birinin durumu
  baocut bots show <bot>          Talimatlar, eksikler ve açık görevler
  baocut bots enable <bot>        Yerleşik bir botu aç veya arşivdekini geri getir
  baocut bots memory <bot>        Botun hatırladıkları
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Bota bir iş ver; başlattığı görevleri döndürür
    --bot <bot>                   Hangi bot, ad veya id (varsayılan: varsayılan bot)
    --file <path>                 Yerel dosya veya klasör; yinelenebilir
    --wait                        Her görev bitene veya size ihtiyaç duyana kadar bekle
    --yes                         İzin isteklerini onayla; soruları siz yanıtlarsınız
  baocut bots tasks [<bot>] [--all]
                                  Açık görevler ve çıktılar; --all hepsini gösterir
  baocut bots task <task id>      Tek görev: adımlar, rapor, soru ve tüm çıktılar
  baocut bots wait <task id>… [--yes]
                                  Bu görevler bitene veya size ihtiyaç duyana kadar bekle
  baocut bots reply <task id> <text>
                                  Göreve yanıt ver (seçenek numarası veya metin) ya da yaz
  baocut bots start|stop|done|reopen <task id>
                                  Görevi başlat, durdur, tamamla veya yeniden aç`,
  status: {
    suggested: 'Önerilen',
    upNext: 'Sıradaki',
    scheduled: 'Zamanlanmış',
    working: 'Çalışıyor',
    needsReview: 'İncelemeye hazır',
    needsInput: 'Yanıtınızı bekliyor',
    blocked: 'Durdu',
    waitingOnOthers: 'Başka bir şeyi bekliyor',
    done: 'Bitti',
    dismissed: 'Vazgeçildi',
    merged: 'Birleştirildi',
  },
  tags: { default: 'varsayılan', builtIn: 'yerleşik', off: 'kapalı', archived: 'arşivlendi' },
  labels: { instructions: 'Talimatlar', missing: 'Eksikler', tasks: 'Açık görevler', steps: 'Adımlar', report: 'Rapor', outputs: 'Çıktılar' },
  missingBot: 'Botu adı veya id’siyle belirtin',
  missingMessage: 'Ne gönderileceğini yazın',
  missingTask: 'Görevi id’siyle belirtin',
  botNotFound: (query: string, names: readonly string[]) => `“${query}” adlı bot yok. Botlar: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `“${query}” adlı birden fazla bot var. Bir id kullanın: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} kapalı veya arşivde. Önce açın: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} açık`,
  noTasks: 'Görev yok',
  noMemory: 'Henüz bir şey hatırlamıyor',
  busy: 'Bot başka bir şeyi yanıtlıyor; bitince gönderilecek',
  fileMissing: (file: string) => `Dosya yok: ${file}`,
  replyPrompt: 'Yanıtınız (sonra yanıtlamak için boş bırakın): ',
  approvalPrompt: 'İzin verilsin mi? yes / no (sonra yanıtlamak için boş bırakın): ',
  answerYesNo: 'yes veya no yazın',
  replied: 'Gönderildi',
  notStarted: 'Bu görev henüz başlamadı. Önce başlatın: baocut bots start <task id>',
  cannotSteer: 'Görev meşgul, şu an ileti alamıyor. Durunca yeniden deneyin',
  needsYou: (count: number) => `Size ihtiyaç duyan görev: ${count}`,
};
