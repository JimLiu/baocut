import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const tr: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Dizin klasörü',
    folderDesc: 'Salt okunur; dosyalar yerinde kalır',
    videoName: (name) => `“${name}” dosyaları`,
    videoType: 'Video dosyaları',
    videoTrashed: 'Video Çöp sepetinde',
    videoGone: 'Video artık Space içinde değil',
    projectType: 'Proje dosyaları',
    projectDesc: 'Bu projede olup hiçbir videoda yer almayan dosyalar',
    conversationType: 'Oturum dosyaları',
    conversationDesc: 'Bir projede olmayan bir oturumda oluşturuldu',
    noneName: 'Projede değil',
    noneType: 'Sınıflandırılmamış',
    noneDesc: 'Hiçbir projede veya oturumda olmayan dosyalar',
  },
  videos: (n) => `${n} video`,
  shorts: (n) => `${n} kısa video`,
  files: (n) => `${n} dosya`,
  list: (parts) => parts.join(', '),
  noFiles: 'Dosya yok',
  shortsKind: (n) => `Kısa videolar ${n}`,
  block: {
    readOnly: 'Dizin klasöründeki dosyalar salt okunurdur',
    generating: 'Hâlâ oluşturuluyor',
    placeholder: 'Başarısız oldu, yalnızca temizlenebilir',
  },
};
