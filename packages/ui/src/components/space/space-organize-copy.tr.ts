import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

export const tr: SpaceOrganizeMessages = {
  // Araç çubuğu
  groupPicker: 'Gruplama',
  groupByVideo: 'Videoya göre grupla',
  groupNone: 'Gruplama',
  emptyTrash: 'Çöp sepetini boşalt…',

  // Listenin üstündeki seçim çubuğu
  selectAll: 'Tümünü seç',
  selected: (count) => `Seçilen: ${count}`,
  total: (size) => `Toplam ${size}`,
  expandAll: 'Tümünü genişlet',
  collapseAll: 'Tümünü daralt',
  selectItem: (name) => `“${name}” öğesini seç`,
  expand: (name) => `“${name}” öğesini genişlet`,
  collapse: (name) => `“${name}” öğesini daralt`,

  // Grup menüsü
  viewGroup: 'Bu grubu gör',
  assign: 'Videoya ekle…',
  assignHint: 'Space içinde bir videoyla birlikte tut. Dosya yerinde kalır.',
  assignAll: 'Tümünü videoya ekle…',
  cleanup: 'Temizle…',
  cleanupHint: 'Çöp sepetine taşınacakları seçin',
  trashGroup: 'Grubu çöp sepetine taşı',
  trashGroupVideo: (count) => `Video ve ${count}`,
  restoreGroup: 'Grubu geri yükle',
  purgeMore: 'Kalıcı sil…',
  select: 'Seç',
  deselect: 'Seçimi kaldır',

  // Izgara kartlarındaki düğme
  itemsButton: (n) => `${n} öğe`,
  groupButtonLabel: (count, summary) => (summary ? `Bu grubu gör: ${count}, ${summary}` : `Bu grubu gör: ${count}`),
  groupSize: (size) => `Toplam ${size}`,
  groupSizeTitle: (size) => `Bu grup ${size} yer kaplıyor`,
  columnSize: 'Boyut',

  // Seçimden sonraki eylem çubuğu
  favorite: 'Favorilere ekle',
  unfavorite: 'Favorilerden kaldır',
  trash: 'Çöp sepetine taşı',
  restore: 'Geri yükle',

  // Grup sayfası
  location: 'Konum',
  searchGroup: 'Bu grupta ara',
  openVideo: 'Video aç',
  emptyGroup: 'Bu grupta dosya yok',
  emptyGroupBody: 'Videodan dışa aktarılan veya oluşturulan dosyalar burada tutulur.',
  emptyLoose: 'Her dosya bir videoda',
  emptyLooseBody: 'Araç sonuçları ve ayrı duran proje dosyaları burada görünür; bunları bir videoya ekleyebilirsiniz.',

  // Bildirimler
  trashedMany: (count) => `Çöp sepetine taşındı: ${count}`,
  trashedGroup: (name) => `“${name}” çöp sepetine taşındı`,
  notMoved: (text, n, reason) => `${text}. ${n} öğe taşınmadı: ${reason}`,
  cannotTrash: (name, reason) => `“${name}” çöp sepetine taşınamıyor: ${reason}`,
  restoredMany: (count) => `Geri yüklendi: ${count}`,
  restoredGroup: (name) => `“${name}” geri yüklendi`,
  favoritedMany: (count) => `Favorilere eklendi: ${count}`,
  unfavoritedMany: (count) => `Favorilerden kaldırıldı: ${count}`,
  assigned: (count, name) => `“${name}” videosuna eklendi: ${count}`,
  purgedMany: (count, size) => (size ? `Kalıcı olarak silindi: ${count}; ${size} boşaldı` : `Kalıcı olarak silindi: ${count}`),
  keptInTrash: (n) => `${n} öğe hâlâ kullanımda olduğu için çöp sepetinde kaldı`,
  someFailed: (n, reason) => `${n} öğe değiştirilemedi: ${reason}`,

  // Bir grubu temizleme
  cleanupTitle: (name) => `“${name}” grubunu temizle`,
  cleanupBody: 'Çöp sepetine taşınacakları seçin. Kalıcı olarak silinene kadar çöp sepetinden geri yükleyebilirsiniz.',
  cleanupSelf: 'Videonun kendisi',
  cleanupSelfDesc: 'Zaman çizelgesi, yazıya dökme ve sürümler',
  cleanupShorts: (n) => `Bu videodan çıkarılan kısa videolar (${n})`,
  cleanupShortsFiles: (count) => `Dosyalarıyla birlikte: ${count}`,
  cleanupShortsAlone: 'Her biri ayrı bir video',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Bağlı kaynak dosyalar yerinde kalır.',
  cleanupBlocked: (n) => `${n} öğe çöp sepetine taşınamıyor`,
  cleanupSum: (count, size) => (size ? `Çöp sepetine taşınacak: ${count} · ${size}` : `Çöp sepetine taşınacak: ${count}`),
  cleanupNone: 'Hiçbir şey seçilmedi',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Videoya ekleme
  assignTitle: 'Videoya ekle',
  assignLabel: (count) => `Eklenecek: ${count}`,
  assignSame: 'Aynı proje',
  assignOther: 'Diğer projeler',
  assignVideos: 'Videolar',
  assignCurrent: 'Zaten bu videoda',
  assignNoProject: 'Projede değil',
  assignNone: 'Ekleyebileceğiniz bir video henüz yok. Önce bir video oluşturun.',
  assignNote: 'Dosyalar yerinde kalır. Space bundan sonra bunları bu videoyla birlikte tutar; istediğiniz zaman başka bir videoya ekleyebilirsiniz.',
  assignConfirm: 'Videoya ekle',

  // Kalıcı silme ve çöp sepetini boşaltma
  purgeTitle: 'Kalıcı sil',
  emptyTrashTitle: 'Çöp sepetini boşalt',
  purgeBody: (count, size) =>
    size ? `${count} kalıcı olarak silinecek ve ${size} boşalacak. Bu işlem geri alınamaz.` : `${count} kalıcı olarak silinecek. Bu işlem geri alınamaz.`,
  purgeNote: 'Başka bir video, şablon veya çalışan bir görev tarafından hâlâ kullanılan dosyalar çöp sepetinde kalır. Bağlı kaynak dosyalar yerinde kalır.',
  purgeConfirm: 'Kalıcı sil',

  // Kenar çubuğunun altındaki kullanılan alan
  storage: 'Depolama',
  storageBiggest: (name, size) => `En büyük: ${name} · ${size}`,
  storageTrash: (size) => `Çöp sepeti ${size} yer kaplıyor`,
  sortBySize: 'Boyuta göre sırala',

  issuesMore: (first, more) => `${first} ve ${more} tane daha`,
};
