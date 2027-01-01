import type { ModelsLocalMessages } from './models-local-copy.ts';

export const tr: ModelsLocalMessages = {
reason: { unsupported: 'Bu bilgisayarda desteklenmiyor', resource: 'Kapatıldı', 'worker-missing': 'Model Worker eksik', 'missing-manifest': 'Bildirim eksik', 'missing-file': 'Dosyalar eksik', 'size-mismatch': 'Dosya boyutu eşleşmiyor', 'hash-mismatch': 'Sağlama toplamı eşleşmiyor', incomplete: 'Bileşenler eksik', 'load-failed': 'Yüklenemedi', relocating: 'Taşınıyor' }, chipDefault: 'Varsayılan', chipLoading: 'Yükleniyor', chipReady: 'Yüklendi', chipBusy: 'İşleniyor', chipUnloading: 'Bellekten kaldırılıyor', chipUnavailable: 'Kullanılamıyor', chipMissing: (names) => `Eksik: ${names.join(', ')}`, separateSummary: { htdemucs: 'Vokal ve arka plan ya da davul, bas ve diğerleri de · küçük indirme', stemFissionSmall: 'Vokal ve arka plan ya da davul, bas ve diğerleri de · hızlı · yaklaşık 3 GB bellek kullanır', stemFissionLarge: 'Vokal ve arka plan ya da davul, bas ve diğerleri de · en iyi kalite · özellikle tüm parçalarda çok daha yavaş · yaklaşık 7 GB bellek kullanır' }, capability: { transcribe: 'Yazıya dök', align: 'Hizala', synthesize: 'Sentezle', image: 'Görsel', separate: 'Ayır', music: 'Müzik', upscale: 'Büyüt', diarize: 'Konuşmacı ayrımı', embed: 'Anlamsal dizin' }, auto: 'Otomatik', notInstalled: (name) => `${name} (yüklü değil)`, componentName: { instrumental: 'Enstrümantal adaptör', 'espeak-ng': 'eSpeak NG', 'litertlm-runtime': 'LiteRT-LM çalışma zamanı', aligner: 'Zorunlu hizalayıcı', speaker: 'Konuşmacı gömme', vad: 'VAD (ses etkinliği algılama)', tokenizer: 'Belirteçleyici', segmentation: 'Konuşmacı bölütleme', codec: 'Ses kodeki', aux: 'Yardımcı modeller' }, componentDesc: { instrumental: 'Enstrümantal modunda modelin vokalsiz müzik üretmesini sağlar', 'espeak-ng': 'Konuşma modelleri için metni telaffuza dönüştürür; Kokoro, Çince dışındaki tüm dillerde buna ihtiyaç duyar', 'litertlm-runtime': 'Anlamsal dizin modellerini çalıştırır · platformunuza göre indirilir', vad: 'Birinin konuştuğu bölümleri bulur', aligner: 'Metni kelime düzeyinde zamanlamaya hizalar', tokenizer: 'Metinle modelin belirteçleri arasında dönüştürür', speaker: 'Konuşmacıları ayırt eder', segmentation: 'Her konuşmacının nerede başlayıp durduğunu bulur', codec: 'Akustik belirteçleri yeniden dalga biçimine çevirir', aux: 'Ana modelin ihtiyaç duyduğu ek modeller' }, githubRelease: (repo, tag) => `GitHub sürümü ${repo} ${tag}`, weights: 'Model ağırlıkları',
  chipNoGpu: 'Bu Mac\'te çalışmaz',
  gpuLine: (backend) => `GPU (${backend}) üzerinde çalışır; BaoCut şu anda bu Mac'in GPU'sunu kullanamıyor`,
  gpuPick: 'Bu Mac\'in GPU\'su kullanılamıyor',
  gpuStale: (name) => `${name} (bu Mac'te çalışmaz)`,
  gpuStaleDefault: 'Bu Mac şu anda onu çalıştıramıyor. GPU kullanılabilir olduğunda yeniden kullanılır; şimdi bir şey kullanmak için çalışabilen bir model seçin.',
  gpuAutoSub: 'Bu bilgisayara ve göreve göre seçer; bu Mac\'in GPU\'su kullanılamadığı sürece GPU gerektiren modeller seçilmez',
  gpuTitle: 'BaoCut bu Mac\'in GPU\'sunu kullanamıyor',
  gpuBody: (kinds) => `Bu kategorideki ${kinds.join(' ve ')} modelleri GPU (Metal) üzerinde çalışır; bu yüzden şu anda çalışamaz ve otomatik olarak seçilmez. Yüklü modeller silinmez ve GPU kullanılabilir olduğunda yeniden çalışır.`,
  gpuWhy: 'Yaygın nedenler: BaoCut GPU hızlandırması olmayan bir sanal makinede çalışıyor ya da sandbox kısıtlamaları olan bir uygulama tarafından açıldı. BaoCut\'u doğrudan Uygulamalar klasöründen açıp yeniden deneyin; sanal makinedeyseniz bir API sağlayıcısının modelini kullanın.',
  gpuWhyLocal: 'Yaygın nedenler: BaoCut GPU hızlandırması olmayan bir sanal makinede çalışıyor ya da sandbox kısıtlamaları olan bir uygulama tarafından açıldı. BaoCut\'u doğrudan Uygulamalar klasöründen açıp yeniden deneyin.',
  gpuRecheck: 'Yeniden denetle',
  gpuStill: 'GPU hâlâ kullanılamıyor',
  gpuBack: 'GPU yeniden kullanılabilir',
  gpuRecheckFailed: 'Denetlenemedi: Model Worker başlamadı',
  gpuGateTitle: (name) => `${name} bu Mac’te çalışamaz`,
  gpuGateBody: (backend) => `GPU’da (${backend}) çalışır; BaoCut şu anda bu Mac’in GPU’sunu kullanamıyor.`,
};
