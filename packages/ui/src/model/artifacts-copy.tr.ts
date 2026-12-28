import type { ArtifactsMessages } from './artifacts-copy.ts';

export const tr: ArtifactsMessages = {
  kind: 'Yapıt',
  opening: 'Yapıt açılıyor…',
  unavailable: 'Yapıtlar şu anda kullanılamıyor.',
  openFailed: 'Bu yapıt açılamadı.',
  retry: 'Tekrar dene',
  openInBrowser: 'Tarayıcıda aç',
  stale: 'Bu sayfanın Open Artifacts bağlantısı kesildi. O zamandan beri yaptığınız değişiklikler kaydedilmemiş olabilir. Yeniden yüklemeden önce saklamak istediklerinizi kopyalayın.',
  reload: 'Yeniden yükle',
  remote: 'Sayfanın açılması uzun sürüyor. Yapıtlar yalnızca BaoCut’un çalıştığı bilgisayarda açılır.',
  commentsGoTo: (p: { title: string }) => `Bu sayfadan gönderdiğiniz yorumlar “${p.title}” oturumuna gider.`,
  openSession: 'Oturumu aç',
  from: {
    comment: (p: { title: string }) => `“${p.title}” için yorum`,
    request: (p: { title: string }) => `“${p.title}” sayfasından istek`,
    task: (p: { title: string }) => `“${p.title}” ile ilgili gelişme`,
    page: 'Bir yapıta yorum',
  },
  templates: {
    podcastDigest: 'Podcast özeti',
  },
  types: {
    slides: 'Slaytlar',
    docs: 'Belge',
    design: 'Tasarım',
    designSystem: 'Tasarım sistemi',
    sheets: 'Tablo',
    data: 'Veri',
    whiteboard: 'Beyaz tahta',
    page: 'Web sayfası',
    motion: 'Animasyon',
  },
};
