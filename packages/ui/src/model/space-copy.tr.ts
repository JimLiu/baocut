import type { SpaceMessages } from './space-copy.ts';

export const tr: SpaceMessages = {
kind: { video: 'Video', export: 'Dışa aktarma', 'video-file': 'Video medyası', image: 'Görsel', audio: 'Ses', subtitle: 'Altyazı', document: 'Belge', package: 'Video paketi', template: 'Şablon' }, categoryAll: 'Hepsi', favorite: 'Favoriler', loose: 'Videoda değil', trash: 'Çöp sepeti', sort: { created: 'Oluşturulma tarihi', updated: 'Güncellenme tarihi', recent: 'Son etkinlik', name: 'Ad', kind: 'Tür', size: 'Boyut' }, status: { generating: 'Oluşturuluyor', candidate: 'Aday', applied: 'Uygulandı', published: 'Yayımlandı', 'source-changed': 'Kaynak değişti', missing: 'Eksik', failed: 'Başarısız' }, statusAny: 'Tüm durumlar', statusNone: 'Durum yok', noProject: 'Projede değil', removedProject: 'Kaldırılan proje', indexFolder: (name: string | null) => (name ? `“${name}” dizin klasörü` : 'Dizin klasörü'), conversation: (title) => `“${title}” oturumu`,
  derivedFrom: (name) => `“${name}” videosundan`,
kindCount: (kind, n) => `${kind} ${n}`, foundFiles: (name, n) => (n === 1 ? `Bulundu: ${name}` : `Bulundu: ${name} ve ${n - 1} dosya daha`), fileStatus: (kind, status) => `${kind}: ${status}`, filesStatus: (n, status) => `${n} dosya: ${status}`,
};
