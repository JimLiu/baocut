import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string { const labels: Record<string, string> = {'subtitles': 'altyazı', 'transcript': 'döküm', 'audio': 'ses', 'video': 'video dosyası', 'portable': 'taşınabilir paket', 'project': 'proje dosyası'}; return labels[kind] ?? kind; }
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
// 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, indirilen dosyayı ${p.dir} klasörüne kaydet`;
const recognition = `${p.language ? `, dil ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
if (p.target === 'create') return `, video oluştur${p.name ? ` “${p.name}”` : ' (adı sayfa başlığından alınır)'} ve zaman çizelgesine ekle${p.transcribe ? `, sonra yazıya dök${recognition}${p.captions ? ' ve altyazı katmanı oluştur' : ''}` : ''}`;
if (p.target === 'video') return `, videoya içe aktar${p.transcribe ? ' ve yazıya dök' : ''}`;
if (p.target === 'project') return `, projenin downloads/ klasörüne kaydet${p.transcribe ? ' ve TXT ile SRT olarak yazıya dök' : ''}`;
if (p.target === 'download') return `, İndirilenler klasörüne kaydet${p.transcribe ? ' ve TXT ile SRT olarak yazıya dök' : ''}`;
if (p.target === 'folder') return `, ${p.dir} klasörüne kaydet${p.transcribe ? ' ve TXT ile SRT olarak yazıya dök' : ''}`;
return ''; }

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; ${p.cookies} oturum açma çerezlerini kullan` : '';
}

export const tr: RcAgentToolsMessages = {
instructionsNotSet: 'Oturum yönergeleri ayarlanmadı: Runtime birleştirme sırası yanlış', listSeparator: ', ', clauseSeparator: '; ', createVideoSummary: (p) => `Video oluştur: “${p.name}”`, editsSummary: (p) => `${p.label} (${p.count} işlem: ${p.types})`, captionsSummary: (p) => `${p.documentId} belgesi için ${p.bilingual ? 'iki dilli ' : ''}altyazı katmanı ekle`, captionsLabel: 'Altyazı katmanı ekle', undoSummary: (p) => `${p.transactionId} düzenlemesini geri al`, undoLatestSummary: 'Son düzenlemeyi geri al', saveVersionSummary: (p) => `Geçerli durumu “${p.name}” sürümü olarak kaydet`, restoreVersionSummary: (p) => `${p.version} sürümüne dön`, restoreBeforeVersionSummary: (p) => `${p.version} sürümünden öncesine dön`, deleteVideoSummary: (p) => `“${p.name}” adlı videoyu sil (${p.path}): Çöp sepetine taşı; ${p.days} gün boyunca Space içinde geri yüklenebilir. Bağlantılı medyanın özgün dosyaları yerinde kalır`, importPackageSummary: (p) => `Taşınabilir paketi aç: ${p.file}`, renameVideoLabel: 'Videoyu yeniden adlandır', putDocumentSummary: (p) => `${p.documentId} belgesinin yeni sürümünü yaz`, newDocumentSummary: (p) => `Belge oluştur (${p.kind})`, updateDocumentLabel: (p) => `Belgeyi güncelle: “${p.name}”`, newDocumentLabel: (p) => `Belge oluştur: “${p.name}”`, translationDocumentName: (p) => `${p.language} çevirisi`, importAssetSummary: (p) => `${p.name} medyasını içe aktar${p.place ? ' ve zaman çizelgesine ekle' : ''}`, importAssetLabel: (p) => `İçe aktar: ${p.name}${p.place ? ' ve zaman çizelgesine ekle' : ''}`, openMediaSaveSummary: (p) => `${p.source} kaynağından “${p.title}” (${p.license}) öğesini ${p.target} konumuna indir (ad doluysa numaralandırılır, üzerine yazılmaz)`, openMediaDownloadSummary: (p) => `${p.source} kaynağından “${p.title}” (${p.license}) indir ve içe aktar${p.place ? ' ve zaman çizelgesine ekle' : ''}`, sfxSummary: (p) => `“${p.recipe}” ses efektini oluştur ve içe aktar${p.place ? ' ve zaman çizelgesine ekle' : ''}`, replaceCompositionSummary: (p) => `${p.name} içe aktar ve zaman çizelgesindeki ${p.clip} klibinin yerine koy`, replaceCompositionLabel: (p) => `Hareketli grafiği ${p.name} ile değiştir`, pruneAssetsSummary: (p) => `Kullanılmayan materyali videodan kaldır (${p.count}): ${p.names}`, pruneAssetsLabel: (p) => `Kullanılmayan materyali kaldır (${p.count})`, bakeCompositionsSummary: (p) => (p.items ? `Bu hareketli grafikleri işle: ${p.items}` : 'Videodaki işlenmemiş veya güncel olmayan tüm hareketli grafikleri işle'), assembleSummary: (p) => `Üretim planını zaman çizelgesine yerleştir: bölümler (${p.segments}), çekim klipleri (${p.clips}), kartlar (${p.cards}), filigranlar (${p.watermarks})`, assembleTracksLabel: 'Üretim planı için parçaları hazırla', assembleRoomLabel: (p) => `${p.segment} bölümü için yer aç`, assembleRemoveLabel: (p) => `Plandaki eski öğeleri kaldır (${p.count})`, assembleNarrationLabel: (p) => `Anlatımı yerleştir (${p.count})`, assembleFootageLabel: (p) => `Çekim kliplerini yerleştir (${p.count})`, assembleWatermarkLabel: (p) => `Filigranları yerleştir (${p.count})`, assembleTransitionsLabel: 'Çekim kliplerine geçiş ekle', assembleMoveLabel: (p) => `Kartları taşı (${p.count})`, assembleRecordName: 'Üretim planı', adoptChaptersSummary: (p) => `${p.asset} kaynağındaki bölümleri kullan (${p.count})${p.existing ? `, mevcut bölümlerin yerine (${p.existing})` : ''}`, adoptChaptersLabel: 'Kaynak bölümlerini kullan', transcribePurpose: (p) => `${p.assetId} medyasını yazıya dök`, transcribeSummary: (p) => `${p.assetId} medyasını yazıya dök${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`, speechPurpose: (p) => `Konuşma sentezle (${p.chars} karakter)`, speechSummary: (p) => `Konuşma sentezle (${p.chars} karakter${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, ses ${p.voice}` : ''})`, imageInputsSpaceUnavailable: 'Space kataloğu henüz hazır değil; giriş görselleri Space öğesi olarak verilemiyor', imageInputsPurpose: (p) => `Görsel oluştur (girdi görselleri: ${p.inputs}): ${p.prompt}`, imagePurpose: (p) => `Görsel oluştur: ${p.prompt}`, musicPurpose: (p: { style: string }) => `Müzik oluştur: ${p.style}`, musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `${p.mode === 'song' ? 'Şarkı' : 'Enstrümantal müzik'} oluştur${p.seconds ? `, en fazla ${p.seconds} sn` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`, imageSummary: (p) => `${p.count} görsel oluştur${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.prompt}`, cancelJobSummary: (p) => `${p.jobId} görevini iptal et`, retryPipelineSummary: (p) => `${p.jobId} işlem hattını (${p.pipeline}, deneme ${p.attempt}) başarısız adımdan yeniden çalıştır`, saveArtifactSummary: (p) => `${p.artifactId} çıktısını ${p.path} olarak kaydet`, overwriteArtifactSummary: (p) => `${p.path} mevcut dosyasının üzerine ${p.artifactId} çıktısını yaz`, exportSummary: (p) => { const range = p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} sn` : p.rangeCount !== null ? `, ${p.rangeCount} aralık` : ''; const size = p.width !== null && p.height !== null ? `, ${p.width}×${p.height}` : p.width !== null ? `, genişlik ${p.width}` : p.height !== null ? `, yükseklik ${p.height}` : ''; const source = p.originalOnly ? ', yalnızca özgün ses' : p.dubGroupId ? `, yalnızca ${p.dubGroupId} dublajı` : ''; return `${exportKindLabel(p.kind)} dışa aktar (${p.format}${range}${size}${source})${p.fileName ? `, dosya ${p.fileName}` : ''}${p.overwrite ? ', mevcut dosyanın üzerine yaz' : ''}`; }, installToolSummary: (p) => `Bağlantılardan video indirmek için ${p.tool} ${p.version} (${p.estimated ? `yaklaşık ${p.size}` : p.size}, ${p.license}) ${p.url} kaynağından yükle; ${p.host} kaynağından indirmek için gerekir`, linkImportSummary: (p) => `${p.tool}${p.version ? ` ${p.version}` : ''} ile ${p.host} kaynağından indir: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`, linkImportConsentSummary: (p) => `BaoCut sitelerden video indirmek için bu bilgisayardaki ${p.tool}${p.version ? ` ${p.version}` : ''}${p.path ? ` (${p.path})` : ''} kullanmasına izin ver ve ${p.host} kaynağından indir: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`, downloadSaveSummary: (p) => `${p.source} (${p.size}) dosyasını çalışma klasöründen İndirilenler klasörüne kopyala: ${p.target} (ad doluysa numaralandırılır, üzerine yazılmaz)`, grantSummary: (p) => `${p.recipients} alıcılarıyla veri paylaş: ${p.items}`, grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? 'çağrı sınırı yok' : `en fazla ${p.maxCalls} çağrı`})`, testModelSummary: (p) => `${p.bundleId} yerel model paketini denetle: sabit örnekle uçtan uca çalıştır`, installModelSummary: (p) => `${p.bundleId} yerel modelini indir: ${p.estimated ? `yaklaşık ${p.size} (boyut bilinmiyor, tahmini)` : p.size}${p.resumed ? `, indirilen ${p.resumed} devam ediyor` : ''}, kaynak ${p.source} (${p.parts})`, registerProjectSummary: (p) => `${p.path} mevcut klasörünü proje olarak kaydet${p.name ? ` (${p.name})` : ''}`, createProjectSummary: (p) => `${p.path} proje klasörünü oluştur${p.name ? ` (${p.name})` : ''}`, adoptSessionSummary: (p) => `${p.name ? `“${p.name}” adlı bir proje` : 'İlk videonun adıyla bir proje'} oluştur ve bu oturumun videolarını ve dosyalarını oraya taşı`,
  bindSessionSummary: (p) =>
    `${p.action}; konum: ${p.project ? `“${p.project}” projesi (${p.path})` : `${p.path} (yeni proje olarak kaydedilir)`}. Bu oturum o projeye geçer; çalışma klasöründeki videolar ve dosyalar da oraya taşınır`,
  adoptSessionIntoSummary: (p) =>
    `Bu oturumu ${p.project ? `“${p.project}” projesine (${p.path})` : `${p.path} klasörüne (yeni proje olarak kaydedilir)`} taşı; çalışma klasöründeki videolar ve dosyalar da birlikte taşınır`,
  deriveVideoSummary: (p) => `Bu videonun ${p.from}–${p.to} aralığından “${p.name}” türetilmiş videosunu oluştur`,
  deriveVideoLabel: (p) => `“${p.name}” videosundan türetildi`,
  derivationDocumentName: 'Türetme kaynağı',
  deriveRangeEmpty: 'Karelere hizalandıktan sonra aralık boş',
  deriveUnsupportedItem: (p) => `Aralıkta türetilmiş videoya kopyalanamayan bir klip var (${p.kind})`,
  deriveParentUnplaced: 'Bu video bir proje ya da oturum klasöründe değil; yanında türetilmiş video oluşturulamaz',
  derivePanelsInvalid: (p) =>
    `${p.layout} bölünmüş ekran ${p.layout === 'grid' ? 'tam 4' : p.layout === 'spotlight' ? 'tam 3' : '2 ya da 3'} panel gerektirir, ancak ${p.count} panel verildi`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'spotlight bölünmüş ekran main gerektirir: üstteki panelin sırası (0–2)' : `main yalnızca spotlight bölünmüş ekranda kullanılır; ${p.layout} bölünmüş ekrandan kaldırın`,
  shotsRangeEmpty: 'Karelere hizalandıktan sonra aralık boş kalıyor',
  shotsRangeTooLong: (p) => `Aralık ${p.minutes} dakikadan uzun; çekimleri daha kısa parçalarda algılayın`,
  shotsNoSpeakers: 'Bu videonun dökümünde henüz iki veya daha fazla konuşmacı ayrılmamış; önce konuşmacıları tanıyın',
  shotsNotSingleCamera: 'Örneklenen karelerin çoğunda aynı 2–4 yüz görünmüyor, yani bu tek bir geniş açı kamera değil',
  shotsSpeakersUnmatched: 'Konuşmacılardan hiçbirinin ekrandaki hangi yüz olduğu anlaşılamadı',
  shotsFacesUnavailable: 'Yüz algılama kullanılamıyor',
  installFootageToolSummary: (p) => `Videoları işlemek için ${p.url} adresinden ${p.tool} ${p.version} (${p.size}, ${p.license}) yükle`,
  footageSummary: (p) => `${p.tool}: dosyaları (${p.count}) ${p.executor} ile işle ve sonuçları ${p.dir} konumuna kaydet`,
  separateAudioSummary: (p) => `Sesi (${p.count} dosya) ${p.model} ile ${p.stems} ize ayır ve WAV'leri ${p.dir} konumuna kaydet`,
  installUpscalerSummary: (p) => `Görüntüleri büyütmek için ${p.url} adresinden ${p.tool} ${p.version} (${p.size}, ${p.license}) yükle`,
  upscaleSummary: (p) => `Görüntüleri (${p.count}) ${p.executor} ile ${p.scale}× büyüt ve PNG'leri ${p.dir} konumuna kaydet`,
  enhanceSummary: (p) => `Görüntüleri (${p.count}) ${p.executor} ile aynı boyutta iyileştir ve PNG'leri ${p.dir} konumuna kaydet`,
  imageEditSummary: (p) => `${p.tool}: görüntüleri (${p.count}) ${p.executor} ile işle ve PNG'leri ${p.dir} konumuna kaydet`,
  imageEditDefaultModel: 'varsayılan görüntü modeli',
  upscaleGenerativeSummary: (p) => `Görüntüleri (${p.count}) ${p.scale}× daha büyük yeniden çizmesi için ${p.model} modeline gönder ve PNG'leri ${p.dir} konumuna kaydet`,
  saveElementSummary: (p) => `${p.path} klasörünü bu bilgisayardaki tüm projeler için “${p.name}” adlı öğe şablonu olarak kaydet`,
  copyElementSummary: (p) => `“${p.name}” öğe şablonunu ${p.path} konumuna kopyala`,
  browserReadSummary: (p) => `${p.url} web sayfasını oku`,
  browserReadManySummary: (p) => `${p.hosts} üzerindeki ${p.count} web sayfasını oku`,
  browserOpenSummary: (p) => `${p.url} adresini yerleşik tarayıcıda aç`,
  browserActClick: (p) => `${p.site} üzerinde “${p.target}” öğesine tıkla`,
  browserActDoubleClick: (p) => `${p.site} üzerinde “${p.target}” öğesine çift tıkla`,
  browserActType: (p) => `${p.site} üzerinde “${p.target}” alanına “${p.text}” yaz`,
  browserActTypeSubmit: (p) => `${p.site} üzerinde “${p.target}” alanına “${p.text}” yaz ve Enter'a bas`,
  browserActFill: (p) => `${p.site} üzerinde “${p.target}” alanını “${p.text}” ile doldur`,
  browserActSelect: (p) => `${p.site} üzerinde “${p.target}” içinde “${p.values}” seç`,
  browserActPress: (p) => `${p.site} üzerinde ${p.key} tuşuna bas`,
  browserActPressIn: (p) => `${p.site} üzerinde “${p.target}” içinde ${p.key} tuşuna bas`,
  browserActHover: (p) => `${p.site} üzerinde işaretçiyi “${p.target}” üzerine getir`,
  browserActScroll: (p) => `${p.site} üzerinde sayfayı kaydır`,
  browserActNavigate: (p) => `Aynı sekmede ${p.site} adresinden ${p.url} adresine git`,
  browserActBack: (p) => `${p.site} üzerinde bir sayfa geri git`,
  browserActForward: (p) => `${p.site} üzerinde bir sayfa ileri git`,
  browserActReload: (p) => `${p.site} üzerindeki sayfayı yeniden yükle`,
  browserActWait: (p) => `${p.site} üzerinde sayfayı bekle`,
  browserActUpload: (p) => `${p.site} üzerinde “${p.target}” alanına ${p.files} yükle`,
  browserActSends: (p) => `${p.summary}. Gönderilecekler: ${p.fields}`,
  browserActField: (p) => `${p.name}: “${p.value}”`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary} ve sayfanın istediği onayı kabul et`,
};
