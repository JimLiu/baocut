import { MODEL_SERVICE_CAPABILITIES, USAGE_PERIODS } from '@baocut/protocol';
import type { ModelsMessages } from './models-copy.ts';

export const tr: ModelsMessages = {
help: `Kullanım:
  baocut models cancel <bundleId> [--discard]
                                   Yüklemeyi durdur (indirilen kısım korunur; devam etmek için yeniden yükleyin);
                                   --discard indirilen kısmı da siler
  baocut models repair <bundleId> [--yes]
                                   Her dosyanın sha256 değerini doğrula, yalnızca eksik veya bozuk dosyaları yeniden indir
                                   (onay yüklemeyle aynı çalışır)
  baocut models dir                Yerel modeller klasörü: konum, kaynak, kullanılan ve boş alan, tanınan model sayısı
  baocut models dir --set <path> [--move|--switch]
                                   Modeller klasörünü değiştir: --move mevcut modelleri taşır (arka plan görevi, başarısızlıkta
                                   geri alınır); --switch yalnızca konumu değiştirir (eski dosyalar kalır; yalnızca yeni konumdaki
                                   modeller kullanılabilir); mevcut klasörde model varsa biri gereklidir.
                                   Görev yerel model kullanıyorsa reddedilir; BAOCUT_MODELS_DIR ortam değişkeni
                                   belirliyorsa salt okunurdur
  baocut models dir --reset [--move|--switch]
                                   Varsayılan konumu geri yükle (<BAOCUT_HOME>/models), --set ile aynı kurallar
  baocut models configure <providerId> [options]
                                   Çevrimiçi sağlayıcı ayarla: katalog sağlayıcısı (openai, google, elevenlabs, anthropic, deepseek,
                                   qwen ve diğerleri; baocut models capabilities komutuna bakın) veya özel OpenAI uyumlu custom:<name> uç noktası.
                                   agent:codex ve agent:claude ajan sağlayıcılarında yalnızca aç/kapat vardır (bu bilgisayarın Codex veya Claude Code girişini kullanır, anahtar yok)
    --enable | --disable           Etkinleştir (sürekli izinler gerektiğinde medya sesi, metin veya istem gönderir) veya kapat
    --key-stdin                    API anahtarını stdin üzerinden oku (komut argümanında anahtar kabul edilmez): ilk hesabın
                                   anahtarını değiştirir veya hesap yoksa oluşturur (birden fazla hesap için
                                   baocut models accounts kullanın)
    --endpoint <url>               Özel uç noktanın temel URL’si (ilk sefer gerekli); katalog sağlayıcıları proxy
                                   veya ağ geçidine yönlendirilebilir
    --model <id> ...               Özel uç noktanın yazıya dökme modelleri (tekrarlanabilir; ilki varsayılan)
    --speech-model <id> ...        Özel uç noktanın konuşma sentezi modelleri (/audio/speech; tekrarlanabilir)
    --image-model <id> ...         Özel uç noktanın görsel modelleri (/images/generations; tekrarlanabilir)
    --text-model <id> ...          Özel uç noktanın metin modelleri (/chat/completions; tekrarlanabilir)
                                   Buna izin veren katalog sağlayıcıları (qwen) da --model ve --text-model alır; yerleşik modellerden sonra listelenir
                                   Herhangi model türünün verilmesi tüm bildirilen modelleri değiştirir
    --verify                       Kaydetmeden önce yeni anahtar ve uç noktayı sağlayıcıyla bir kez doğrula
  baocut models accounts <providerId>
                                   Sağlayıcı hesapları: sıra, ad, maskelenmiş anahtar, açık/kapalı ve durum (çağrılar anahtarı olan
                                   ilk etkin hesabı kullanır; hata olursa diğerine geçmez)
  baocut models accounts add <providerId> [--label <name>] [--region <region>] [--endpoint <url>] [--verify]
                                   Hesap ekle; anahtar stdin üzerinden okunur; --region katalog bölgesi kabul eder (global veya cn
                                   gibi); --verify önce sağlayıcıyla denetler, başarısızsa kaydetmez.
                                   Hesap eklemek sağlayıcıyı etkinleştirmez
  baocut models accounts remove <providerId> <accountId|name>
                                   Hesabı ve anahtarını kaldır (son hesap kaldırıldığında sağlayıcı kalır,
                                   ancak kullanılabilir anahtarı olmaz)
  baocut models accounts use <providerId> <accountId|name>
                                   Tercih edilen yap: hesabı en üste taşı
  baocut models accounts link --from <home> [--provider <id>] [--account <accountId>]
                                   Başka bir BaoCut klasöründeki (ör. ~/.baocut) hesapları salt okunur bağla: anahtarlar o klasörün
                                   sistem anahtar zincirinde kalır, çağrı sırasında okunur, asla kopyalanmaz; çağrılar gerçek
                                   hesaplarınızı kullanır ve her zamanki gibi ücretlendirilir. Anahtarları orada değiştirin; burada
                                   kaldırmak yalnızca bağlantıyı keser. Kaynak, anahtarları sistem anahtar zincirinde tutmalıdır
  baocut models usage [--period <${USAGE_PERIODS.join('|')}>] [--provider <id>]
                                   Çevrimiçi sağlayıcı ve ajan çağrıları, kullanımı ve harcaması (varsayılan son 30 gün):
                                   liste fiyatından tahmin edilen, sağlayıcının bildirdiği ve bilinmeyen maliyetler ayrı
                                   listelenir; para birimi dönüştürülmez; sağlayıcı, yetenek, model ve hesaba göre ayrılır
  baocut models default <capability> <providerId|none> [modelId]
                                   Yetenek için varsayılan sağlayıcı ve modeli ayarla veya temizle (${MODEL_SERVICE_CAPABILITIES.join(', ')})
  baocut models addable [--all]    Yerleşik audio.cpp motorunun model listesine ekleyebileceği modelleri gösterir: her paketin kimliği, hassasiyeti,
                                   indirme boyutu, lisansı ve yerleşik mi yoksa zaten eklenmiş mi olduğu; --all, BaoCut'un henüz kullanamadığı
                                   aileleri de nedeniyle gösterir
  baocut models add <packageId>    Bu listeden bir paket ekler (henüz indirilmez: ardından baocut models install <bundleId> çalıştırın).
                                   BaoCut eklenen modelleri tek tek test etmez; baocut models test ile kontrol edin
  baocut models add --family <family> --hf <address> [--label <name>]
                                   Hugging Face'teki kendi .gguf dosyanızı ekler (web adresi veya owner/repo/yol.gguf), verilen aile olarak çalışır
                                   (kendi dosyanızı kabul eden aileleri models addable gösterir)
  baocut models add --family <family> --file <path> [--label <name>]
                                   Bu bilgisayardaki bir .gguf dosyasını ekler: yerinde kullanılır (kopyalanmaz, değiştirilmez), eklenince hazırdır
  baocut models unlist <bundleId>  Eklenen bir modeli listeden çıkarır (indirildiyse önce baocut models remove ile silin, o da listeden çıkarır;
                                   yerinde kullanılan dosya olduğu yerde kalır)
  baocut models remove <bundleId|providerId>
                                   Yerel model paketi sil (diğer paketlerin kullandığı ortak bileşenler korunur; görev
                                   kullanıyorsa reddedilir); veya çevrimiçi sağlayıcı kaldır: özel custom:<name> tamamen silinir;
                                   katalog sağlayıcısı kapatılır ve tüm hesaplarıyla anahtarları silinir
  baocut models refresh <providerId>
                                   Çevrimiçi sağlayıcıdan model (ve ses) listesini alıp önbelleğe yaz: listede olmayan yerleşik
                                   modeller kullanılamaz işaretlenir; liste alınamazsa yerleşik liste eskisi gibi kullanılır
  baocut models parameters generateText [--effort <level|default>] [--concurrency <n|default>]
                                   Metin oluşturma varsayılan akıl yürütme düzeyini ve her sağlayıcının eşzamanlılık sınırını
                                   göster veya ayarla (varsayılan 4); default fabrika değerini geri yükler`,
byteProgressUnknown: (done) => `${done} alındı (toplam boyut bilinmiyor)`, byteProgress: (done, total, percent) => `${done} / ${total} (%${percent})`, bundleStates: { 'not-installed': 'Yüklü değil', downloading: 'İndiriliyor', installed: 'Yüklü', loading: 'Yükleniyor', ready: 'Hazır', busy: 'Meşgul', unloading: 'Bellekten kaldırılıyor', error: 'Kullanılamıyor' }, installStates: { queued: 'Sırada', downloading: 'İndiriliyor', verifying: 'Doğrulanıyor ve yayımlanıyor', paused: 'Duraklatıldı' }, bundleState: (label, state, reason) => `${label} (${state}${reason ? ` / ${reason}` : ''})`, componentInstalled: 'yüklü', componentMissing: 'eksik', sharedWith: (bundles) => `  şunlarla ortak: ${bundles.join(', ')}`, installTask: (jobId) => `  görev ${jobId}`, resumeHint: (bundleId) => `; baocut models install ${bundleId} ile devam edin`, installLine: (state, progress, task, hint) => `  Yükleme: ${state}  ${progress}${task}${hint}`, checkPassed: 'geçti', checkFailed: (code) => `başarısız${code ? ` (${code})` : ''}`, checkLine: (result, at, detail) => `  Denetim: ${result}  ${at}${detail ? `  ${detail}` : ''}`, remedyAppFileMissing: 'Çözüm: BaoCut yeniden yükleyin; modeli onarmak yardımcı olmaz', remedyRepair: (bundleId) => `Çözüm: baocut models repair ${bundleId} yalnızca bozuk dosyaları yeniden indirir; sonra tekrar denetleyin`, remedyMaybeRepair: (bundleId) => `Çözüm: önce baocut models repair ${bundleId} deneyin (yalnızca bozuk dosyaları yeniden indirir), sonra tekrar denetleyin`, remedyOutOfMemory: 'Çözüm: çok bellek kullanan diğer uygulamaları kapatın veya daha küçük model seçin, sonra tekrar denetleyin', remedyGpuUnavailable: "Çözüm: Runtime bu Mac'in GPU'sunu kullanamıyor (grafik hızlandırması olmayan bir sanal makine ya da korumalı alandaki bir uygulamadan başlatılan Runtime). BaoCut'ı doğrudan başlatın ve yeniden kontrol edin", remedy: (text) => `Çözüm: ${text}`, upToDate: (repair, bundleId) => repair ? `${bundleId} dosyaları sağlam; onarılacak bir şey yok` : `${bundleId} zaten yüklü; indirilecek bir şey yok`, planHeader: (repair, bundleId, source) => `${repair ? 'Onar' : 'Yükle'}: ${bundleId}, kaynak ${source}`, planKeep: (component, repo) => `  ${component}  ${repo}  yüklü, korundu`, planDownload: (component, repo, files, size) => `  ${component}  ${repo}  ${files} dosya indir, ${size}`, sizeUnknown: 'boyut bilinmiyor', toDownloadEstimate: (estimate) => `İndirilecek: boyut bilinmiyor, yaklaşık ${estimate}`, toDownload: (size) => `İndirilecek: ${size}`, resumed: (size) => `Devam: ${size} zaten staging alanında, yeniden indirilmez`, freeSpace: (size, short) => `Boş alan: ${size}${short ? ' (yetersiz)' : ''}`, sizeAbout: (size) => `yaklaşık ${size}`, installPrompt: (repair, size) => `${repair ? 'Onarılsın' : 'Yüklensin'} ve ${size} indirilsin mi? [y/N] `, noSpace: (need, have) => `Disk alanı: ${need} gerekiyor, yalnızca ${have} kaldı`, removed: (files) => `Silindi: ${files.join(', ')}`, nothingRemoved: 'Dosya silinmedi', keptInUse: (repo, users) => `${repo} korundu: hâlâ ${users.join(', ')} kullanıyor`, keptOtherVersion: (repo) => `${repo} korundu: klasör bu model paketine ait olmayan farklı sürüm içeriyor`,
dirSources: { default: 'varsayılan konum', setting: 'Ayarlar kısmında seçilen klasör', env: 'BAOCUT_MODELS_DIR ortam değişkeni (salt okunur: değiştirmek için değişkeni değiştirip BaoCut yeniden başlatın)' }, dirSource: (label) => `  Kaynak: ${label}`, dirMissing: '  Bu klasör yok (harici disk bağlı olmadığında da olabilir)', dirNotWritable: '  BaoCut bu klasöre yazamıyor', dirUsage: (used, free, models) => `  ${used} kullanıldı${free ? ` · bu diskte ${free} boş` : ''} · ${models} model bulundu`, dirDefault: (path) => `  Varsayılan konum: ${path}`, dirMoving: (to, jobId) => `  Taşınıyor${to ? `, hedef ${to}` : ''} (görev ${jobId})`, dirEnvLocked: 'Modeller klasörü BAOCUT_MODELS_DIR ortam değişkeniyle ayarlanıyor: değiştirmek için değişkeni değiştirip BaoCut yeniden başlatın', dirProblemMissing: 'Bu klasör yok: harici disk bağlı olmadığında da olabilir; bağlayıp yeniden deneyin', dirProblemNotWritable: 'BaoCut bu klasöre yazamıyor: yazılabilir konum seçin veya önce izinlerini değiştirin', dirProblemNested: 'Yeni konum ve mevcut modeller klasörü birbirini içeriyor: ne içinde olan ne onu içeren klasör seçin', dirProblemSame: 'Bu zaten mevcut modeller klasörü', dirFound: (count, size) => `${count} indirilmiş model bulundu (${size}), kullanıma hazır`, dirEmpty: 'Bu klasörde henüz model yok; bundan sonra indirilen modeller buraya gider', dirFree: (size) => `Bu diskte ${size} boş`, moveSameVolume: 'Aynı disk: taşıma yalnızca yeniden adlandırır, ek alan gerektirmez', moveSize: (size, fits) => `${size} taşınacak${fits ? '' : ', sığmayacak'}`, dirCurrentHas: (size, move) => `Mevcut klasörde ${size} model var: ${move}`, moveOrSwitch: '--move ve --switch seçeneklerinden yalnızca birini kullanın',
accountStates: { unknown: 'Doğrulanmadı', ok: 'Tamam', 'invalid-key': 'Geçersiz anahtar', 'rate-limited': 'Hız sınırlandı', 'quota-exhausted': 'Kota tükendi' }, rateLimitedUntil: (label, until) => `${label} (${until} zamanına kadar)`, noAccounts: 'Henüz hesap yok: baocut models accounts add <providerId> anahtarı standart girdiden okur', accountEnabled: 'etkin', accountDisabled: 'devre dışı', accountKeyUnreadable: 'anahtar okunamıyor', accountRegion: (region) => `bölge ${region}`, accountEndpoint: (endpoint) => `uç nokta ${endpoint}`, accountLastUsed: (at) => `son kullanım ${at}`, accountCurrent: 'kullanılıyor', accountChoice: (accountId, label) => `${accountId} (${label})`, noAccountChoices: 'hesap yok', listSep: ', ', accountAmbiguous: (count, ref, choices) => `“${ref}” adlı ${count} hesap var; accountId kullanın: ${choices}`, accountNotFound: (ref, choices) => `Böyle hesap yok: ${ref} (seçenekler: ${choices})`, usagePeriods: { today: 'Bugün', '7d': 'Son 7 gün', '30d': 'Son 30 gün', all: 'Tüm zamanlar' }, unitTokens: (input, output) => `girdi ${input} / çıktı ${output} token`, unitCached: (cached) => `${cached} önbellekte`, unitAudio: (minutes) => `${minutes} dk ses`, unitChars: (chars) => `${chars} karakter`, unitImages: (images) => `${images} görsel`, clauseSep: ', ', costKinds: { reported: 'sağlayıcının bildirdiği', estimated: 'liste fiyatından tahmini', mixed: 'bildirilen ve tahmini', unknown: 'maliyet bilinmiyor', subscription: 'aboneliğe dahil' }, rowCalls: (calls, failed) => `${calls} çağrı${failed > 0 ? ` (${failed} başarısız)` : ''}`, costApprox: (money, kind) => `≈ ${money} (${kind})`, usageHeader: (scope, period, from, to) => `Kullanım (${scope ? `${scope}, ` : ''}${period}: ${from} – ${to})`, noCalls: '  Henüz çağrı yok', totalCalls: (calls, failed) => `  ${calls} çağrı${failed > 0 ? ` (${failed} başarısız)` : ''}`, usageUnits: (units) => `  Kullanım: ${units}`, spentEstimated: (money) => `  Harcama ≈ ${money} (liste fiyatından tahmini)`, spentReported: (money) => `  Harcama ${money} (sağlayıcının bildirdiği)`, unknownCostCalls: (calls) => `  ${calls} çağrının daha maliyeti bilinmiyor`, subscriptionCalls: (calls) => `  ${calls} çağrı daha aboneliğe dahil`, noBilledCalls: '  Ücretli çağrı yok', byProvider: 'Sağlayıcıya göre', byCapability: 'Yeteneğe göre', byModel: 'Modele göre', byAccount: 'Hesaba göre',
usageRepair: 'Kullanım: baocut models repair <bundleId> [--yes]', usageCancel: 'Kullanım: baocut models cancel <bundleId> [--discard]', usageConfigure: 'Kullanım: baocut models configure <providerId> [--enable|--disable] [--key-stdin] [--endpoint <url>] …', usageDefault: 'Kullanım: baocut models default <capability> <providerId|none> [modelId]', usageRemove: 'Kullanım: baocut models remove <bundleId|providerId>', usageRefresh: 'Kullanım: baocut models refresh <providerId>', usageParameters: 'Kullanım: baocut models parameters generateText [--effort <level|default>] [--concurrency <n|default>]', usageAccounts: 'Kullanım: baocut models accounts <providerId> | add <providerId> [--label <name>] [--region <region>] [--verify] | remove <providerId> <account> | use <providerId> <account> | link --from <home> [--provider <id>] [--account <accountId>]', usageDir: 'Kullanım: baocut models dir [--set <path> [--move|--switch] | --reset [--move|--switch]]', cancelledDiscarded: 'Durduruldu ve indirilen kısım silindi', cancelledKept: 'Durduruldu (indirilen kısım korundu; devam etmek için yeniden install çalıştırın)', unknownCapability: (capability, choices) => `Bilinmeyen yetenek: ${capability} (${choices.join(', ')} seçeneklerinden biri)`, clearDefaultNoModel: 'Varsayılanı temizlerken model vermeyin', defaultSet: (label, provider, model) => `${label} varsayılanı: ${provider} / ${model}`, defaultCleared: (label) => `${label} varsayılanı temizlendi`, customProviderDeleted: (id) => `${id} silindi (ona işaret eden varsayılanlar korunur ve kullanılamıyor görünür)`, providerRemoved: (id) => `${id} kaldırıldı: devre dışı, tüm hesapları ve anahtarları silindi (ona işaret eden varsayılanlar korunur ve kullanılamıyor görünür)`, providerRefreshFailed: (id, error) => `${id} yenilenemedi: ${error ?? 'bilinmeyen neden'}; yerleşik model listesi kullanılmaya devam ediyor`, providerRefreshed: (id, models, voices, at) => `${id} yenilendi: ${models} model${voices !== undefined ? `, ${voices} ses` : ''} (${at})`, periodChoices: (periods) => `--period şunlardan biri olmalı: ${periods.join(', ')}`, enableDisableConflict: '--enable ve --disable seçeneklerinden yalnızca birini kullanın', saved: (description) => `Kaydedildi: ${description}`, verifiedAndSaved: 'Doğrulandı ve kaydedildi', savedPlain: 'Kaydedildi', providerNotEnabled: (id) => `${id} henüz etkin değil: baocut models configure ${id} --enable`, accountRemoved: (name) => `${name} adlı hesap kaldırıldı`, accountPreferred: (name) => `Tercih edilen olarak ayarlandı: ${name}`, providerHasNoAccounts: (id) => `${id} sağlayıcısında hesap yok`, noSuchProvider: (id) => `Böyle sağlayıcı yok: ${id}`, alreadyRepairing: (jobId) => `Zaten onarılıyor (görev ${jobId}); ilerleme gösteriliyor`, nothingToRepair: 'Onarılacak dosya yok', notTtyConfirmDownload: 'Terminalde çalışmıyor: kullanıcı indirmeyi onayladıktan sonra --yes ekleyin', notDownloaded: 'İndirilmedi', nothingToDownload: 'İndirilecek bir şey yok', repairDone: 'Onarım tamamlandı', repairPartialKept: (bundleId) => `İndirilen kısım korundu: devam için baocut models repair ${bundleId} çalıştırın`, setResetConflict: (usage) => `--set ve --reset seçeneklerinden yalnızca birini kullanın. ${usage}`, dirHasModels: 'Mevcut klasörde model var: taşımak için --move veya yalnızca konum değiştirmek için --switch ekleyin (eski dosyalar korunur)', dirChanged: (dir, oldFilesKept) => `Modeller klasörü değişti: ${dir}${oldFilesKept ? ' (eski konumdaki dosyalar korundu)' : ''}`, modelsMoved: (dir) => `Modeller taşındı: ${dir}`, dirRolledBack: 'Geri alındı: özgün modeller klasörü değişmedi', pasteKeyHint: 'API anahtarını yapıştırın, Return basın, bitirmek için Ctrl-D basın:', noKeyOnStdin: 'Standart girdide API anahtarı yok', keyHasWhitespace: 'API anahtarı boşluk veya satır sonu içermemeli: standart girdiye yalnızca anahtarı yazın', positiveInteger: (option) => `${option} pozitif tam sayı olmalı`, effortChoices: (efforts) => `--effort şunlardan biri olmalı: ${efforts.join(', ')}`,
capabilityLabels: { transcribe: 'Yazıya dökme', synthesizeSpeech: 'Konuşma sentezi', generateImage: 'Görsel oluşturma', generateText: 'Metin oluşturma', separateAudio: 'Ses ayrımı' , generateMusic: 'Müzik oluşturma'}, unavailableLabels: { 'not-configured': 'etkin değil', 'missing-credential': 'API anahtarı eksik', 'not-installed': 'yüklü değil', 'signed-out': 'oturum açmamış', outdated: 'sürüm çok eski', 'not-paired': 'eşleştirilmemiş', 'not-connected': 'bağlanılamıyor', unsupported: 'desteklenmiyor', resource: 'tekrarlanan hatalardan sonra devre dışı' }, unavailable: 'kullanılamıyor', capabilityState: (label, available, reason) => `${label} ${available ? 'kullanılabilir' : `kullanılamıyor (${reason})`}`, capabilitySep: ', ', configEnabled: 'etkin', configDisabled: 'devre dışı', keyState: (set) => `anahtar ${set ? 'ayarlı' : 'ayarlı değil'}`, configEndpoint: (url) => `uç nokta ${url}`, modelListRefreshed: (at) => `model listesi yenilendi ${at}`, lastRefreshFailed: (at) => `son yenileme başarısız (${at}); yerleşik liste kullanılıyor`, textParameters: (effort, concurrency) => `Varsayılan akıl yürütme düzeyi: ${effort ?? 'modelin kendi ayarı'} · sağlayıcı başına eşzamanlılık ${concurrency}`, markDefault: 'varsayılan', markDeclared: 'kullanıcının bildirdiği', wordTimestampsNative: 'sözcük zaman damgaları', wordTimestampsEstimated: 'uzunluktan tahmini sözcük zamanları', maxInputMegabytes: (mb) => `çağrı başına ≤ ${mb} MB`, maxDurationMinutes: (minutes) => `çağrı başına ≤ ${minutes} dk`, voiceCount: (count, defaultVoice) => `${count} ses (varsayılan ${defaultVoice ?? 'yok'})`, noPresetVoices: 'ön ayarlı ses yok; ses verilmeli', acceptsCustomVoices: 'özel ses kabul eder', maxInputChars: (count) => `çağrı başına ≤ ${count} karakter`, acceptsInstructions: 'stil yönergeleri kabul eder', sizeCount: (count, defaultSize) => `${count} boyut${defaultSize ? ` (varsayılan ${defaultSize})` : ''}`, aspectRatios: (ratios) => `en boy oranları ${ratios}`, maxImageCount: (count) => `çağrı başına ≤ ${count} görsel`, sizeAndSeedFixed: 'boyut ve tohum ayarlanamaz', contextTokens: (count) => `bağlam ${count} token`, maxOutputTokens: (count) => `çıktı ≤ ${count} token`, efforts: (efforts, defaultEffort) => `akıl yürütme düzeyi ${efforts}${defaultEffort ? ` (varsayılan ${defaultEffort})` : ''}`, structuredOutput: 'yapılandırılmış çıktı', subscription: 'aboneliğe dahil, kota bilinmiyor', modelName: (id, label) => `${id} (${label})`,
  usageAdd: 'Kullanım: baocut models add <packageId> | --family <family> (--hf <address> | --file <path>) [--label <name>]',
  usageUnlist: 'Kullanım: baocut models unlist <bundleId>',
  addableHeader: (engine) => `Yerleşik audio.cpp motorunun (${engine}) model listesine ekleyebileceği modeller`,
  addableIdleGroup: 'Henüz kullanılamıyor',
  licenseNonCommercial: 'yalnızca ticari olmayan',
  licenseUnverified: 'ticari kullanım doğrulanmadı',
  packageRecommended: 'önerilen',
  packageParts: (parts) => `${parts.join(', ')} ile`,
  packageBuiltin: (bundleId) => `yerleşik: ${bundleId}`,
  packageAdded: (bundleId) => `eklendi: ${bundleId}`,
  idleReasons: {
    recognize: 'Döküm almak için BaoCut’ın kendi tanıma modelleri kullanılmaya devam eder: audio.cpp üzerinde tanıma daha yavaştır ve konuşmacı etiketi yoktur',
    'recognize-builtin': 'Yerel konuşma tanıma modellerinde zaten yerleşik; oradan indirin. Diğer hassasiyetler henüz eklenemez',
    'separate-slow': 'En temiz ayırır ama çok daha yavaştır ve lisansı belirsizdir; şimdilik Mel-Band RoFormer kullanın',
    'separate-stems': 'Sesi 6 parçaya ayırır; dublaj yalnızca ses ve arka plan ister, bu yüzden HTDemucs kullanın',
    'separate-speakers': 'Birkaç kişinin konuşmasını ayırır, sesi arka plandan ayırmaz; BaoCut bunu henüz kullanmıyor',
    other: 'BaoCut bunu henüz kullanmıyor',
    'music-request': 'Bu müzik modeli YuE2’den farklı istekler alır ve BaoCut bunları henüz desteklemiyor',
    'engine-route': 'Motor bu modeli yalnızca BaoCut’ın henüz kullanmadığı görevler için sunar',
    'engine-cpu': 'Yalnızca CPU’da çalışır ve eSpeak NG’nin ayrıca kurulması gerekir; BaoCut bunu henüz desteklemiyor',
    'engine-espeak': 'Metni telaffuza dönüştürmek için eSpeak NG gerekir; BaoCut’ta bu platform için henüz yok',
  },
  idleHidden: (count) => `Henüz kullanılamayan ${count} aile daha var (baocut models addable --all nedenleriyle gösterir)`,
  customFamilies: (families) => `Kendi .gguf dosyanızı kabul eden aileler (--family): ${families.join(', ')}`,
  addedBundle: (bundleId) => `${bundleId} model listesine eklendi`,
  addedInstallHint: (bundleId) => `İndirmek için: baocut models install ${bundleId}`,
  addedInPlace: 'Dosya kopyalanmadan yerinde kullanılır ve model hazırdır',
  addedDefaultHint: (capability, bundleId) => `Varsayılan yapmak için: baocut models default ${capability} local ${bundleId}`,
  addSourceConflict: 'Yalnızca birini verin: paket kimliği, --hf veya --file',
  addNeedsFamily: '--hf ve --file için --family gerekir: kendi dosyanızı kabul eden aileleri baocut models addable gösterir',
  unlisted: (bundleId) => `${bundleId} model listesinden çıkarıldı`,
  removedUnlisted: 'Eklenen bir model olduğu için model listesinden de çıkarıldı',
  accountLinkedFrom: (home) => `${home} konumundan bağlı`,
  linkedHeader: (home) => `${home} konumundan bağlandı:`,
  linkNothing: (home) => `${home} içinde bağlanacak hesap yok`,
  linkBilling: 'Bağlı hesaplarla yapılan çağrılar gerçek hesaplarınızı kullanır ve her zamanki gibi ücretlendirilir; anahtarlar kaynak klasörde kalır',
  accountUnlinked: (name, home) => `${name} bağlantısı kesildi; anahtarı ${home} içinde kalıyor`,
};
