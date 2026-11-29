import { LOCALES } from './i18n.ts';
import type { SettingDescriptionMessages } from './settings-copy.ts';

export const pl: SettingDescriptionMessages = {
  'agent.defaultDriver': "Agent nowych sesji; null wybiera wykrytego dostępnego agenta (najpierw Codex). Ustalany przy tworzeniu sesji",
  'agent.defaultModel': "Model nowych sesji; null używa modelu zalecanego (Sonnet dla Claude Code, model -sol dla Codex), __agent-default__ nie przekazuje modelu i używa konfiguracji CLI agenta",
  'agent.defaultEffort': "Intensywność rozumowania nowych sesji; null używa domyślnej agenta",
  'agent.defaultAccessMode':
    "Dla sesji bez zmiany trybu dostępu: ask, autoAcceptEdits, auto, fullAccess lub plan (stare controlled i authorized traktowane jako ask i fullAccess)",
  'agent.customInstructions': 'Własne instrukcje dla agenta, dodawane w każdej sesji po wskazówkach BaoCut (najwyżej 8000 znaków); null oznacza brak. Trwające sesje stosują zmianę od następnej tury',
  'ui.language': `Język interfejsu: system używa języka systemu (angielski przy braku odpowiednika), lub kod języka (${LOCALES.join(", ")}). Tekst Runtime dla użytkowników także go używa`,
  'captions.maxLineLength': "Docelowa długość automatycznych podziałów wiersza (znaki): cjk dla chińskiego, japońskiego i koreańskiego, other dla reszty",
  'transcribe.afterComplete': "Po transkrypcji: open-video otwiera wideo, notify tylko powiadamia, nothing nic nie robi",
  'downloads.directory':
    "Lokalizacja zapisu wyników narzędzi bez wideo, multimediów z linków i plików downloads_save (ścieżka bezwzględna); null używa ~/Downloads na hoście niezależnie od projektu",
  'downloads.cookieBrowsers': 'Logowanie do witryny przy pobieraniu z linków (Pobieranie wideo, transkrypcja z linku oraz download i transcribe agenta): all używa wszystkich przeglądarek z magazynem cookie na tym hoście, od ostatnio używanej; lista id przeglądarek (chrome, edge, firefox, safari, brave, chromium, opera, vivaldi, whale) jest próbowana w tej kolejności; pusta lista pobiera anonimowo. Rozwijane według przeglądarek wykrytych na początku każdego pobierania',
  'models.downloadEndpoint': "Źródło modeli lokalnych (bazowy URL serwera lustrzanego, http(s)://); null używa publicznego repozytorium, https://www.modelscope.cn pobiera z ModelScope. BAOCUT_MODELS_ENDPOINT ma pierwszeństwo",
  'models.dir':
    "Folder modeli lokalnych (ścieżka bezwzględna); null używa models w folderze danych. BAOCUT_MODELS_DIR ma pierwszeństwo. Zmieniaj przez models.setDir, nie settings set",
  'tools.downloadEndpoint':
    "Źródło zarządzanych narzędzi zewnętrznych (yt-dlp) (bazowy URL serwera lustrzanego, http(s)://, pliki w <base>/<tool>/<version>/<file>); null używa oficjalnego URL wydania. BAOCUT_TOOLS_ENDPOINT ma pierwszeństwo",
  'models.downloadMirrors':
    "Dodane serwery lustrzane repozytorium modeli (lista { name, base }; base to URL http(s):// bez powtórzeń). Tylko lista do wyboru: pobieranie używa models.downloadEndpoint",
  'tools.downloadMirrors':
    "Dodane serwery lustrzane stron wydań (lista { name, base }; base to URL http(s):// bez powtórzeń). Tylko lista do wyboru: pobieranie używa tools.downloadEndpoint",
  'tools.ytDlp.autoUpdate': "Automatycznie aktualizuj yt-dlp pobrany przez BaoCut: raz dziennie sprawdza online najnowszą stabilną wersję i jeśli jest nowsza, pobiera ją i weryfikuje sha256 z SHA2-256SUMS wydania przed podmianą. yt-dlp zainstalowany samodzielnie nie jest zmieniany; w ścisłym trybie offline nic nie jest sprawdzane",
  'fonts.autoDownload': "Automatycznie pobieraj czcionki wymagane do układu, nieobecne na komputerze i dostępne w katalogu (podgląd i eksport); po wyłączeniu używa zastępczej czcionki i powiadamia",
  'fonts.cssEndpoint': "Bazowy URL CSS API czcionek (serwer lustrzany, https://); null używa https://fonts.googleapis.com",
  'fonts.fileEndpoint': "Bazowy URL plików czcionek (serwer lustrzany, https://; pliki tylko spod niego); null używa https://fonts.gstatic.com",
  'space.trashRetentionDays': "Dni przechowywania w koszu Space (1–3650): wpisy bez odwołań i usunięte wideo starsze niż okres są okresowo usuwane trwale",
  'versions.keep': "Liczba nienazwanych wersji zachowywanych w historii wersji każdego wideo (1–100); zapisane wersje są zawsze zachowywane. Pliki wersji jednego wideo mają też limit 64 MiB: powyżej usuwane są najstarsze nienazwane wersje",
  'versions.cadence': "Kiedy historia wersji wideo zaczyna nową wersję: segment po 5 minutach bez zmian, co 30 minut ciągłej edycji oraz przy zapisywaniu i przywracaniu; turn dodatkowo na początku każdej tury Agenta",
  'versions.git.autoCommit': "Automatycznie commituj pliki BaoCut z projektu do git: po 5 minutach bez zmian, gdy wszystkie wideo projektu zostaną zamknięte, i przy zamykaniu BaoCut. Tylko dla projektów w repozytorium git, według tych samych zasad co Commit do git",
  'versions.git.maxFileMiB': "Maksymalny rozmiar pliku w blobs/ wideo, który BaoCut commituje do git, w MiB (1–4096); większe pliki commitujesz sam. Ścieżki śledzone w repozytorium przez Git LFS nie mają limitu",
  'cache.maxSizeMiB': 'Limit rozmiaru pamięci podręcznej w folderze danych, w MiB (256–1048576): po jego przekroczeniu usuwane są najstarsze pliki podręczne (analiza multimediów, kopie do odtwarzania), aż rozmiar spadnie do 90%. Indeks wyszukiwania między filmami nigdy nie jest usuwany',
  'resources.capacity':
    "Zaawansowane: zasoby maszyny do planowania { memoryMiB, gpuMemoryMiB, cpuThreads }; pole null wykrywane automatycznie; całość null wykrywa wszystko (pamięć i CPU z systemu, GPU Apple silicon szacowane z pamięci zunifikowanej)",
  'runtime.idleExitMinutes':
    "Minuty bezczynności Runtime uruchomionego przez CLI do samoczynnego wyjścia (1–1440): brak połączeń, zadań i usług zewnętrznych. Runtime pozostawiony w tle przy zamykaniu aplikacji komputerowej też kończy pracę po tym czasie od zakończenia zadań. Pozostałe bez zmian",
  'browser.agentAccess': "Pozwól agentowi używać wbudowanej przeglądarki: czytać strony (także te, na których jesteś zalogowany) i otwierać karty w aplikacji. Gdy wyłączone, narzędzia browser_* odpowiadają BROWSER_DISABLED",
  'features.bot': "Włącz tryb Bot (wersja zapoznawcza): pokazuje stronę i ustawienia Bota oraz pozwala kanałom pracować w tle. Gdy jest wyłączony, Bot pozostaje ukryty, a jego automatyczna praca jest wstrzymana",
  'updates.autoCheck': "Sprawdzaj aktualizacje aplikacji automatycznie",
  'updates.autoDownload': "Pobieraj nowe wersje w tle (bez automatycznej instalacji)",
  'diagnostics.enabled': "Wysyłaj anonimowe statystyki użycia i podsumowania wydajności (bez multimediów, tekstu i ścieżek)",
  'offline.strict': "Ścisły offline: nie wysyłaj nic do usług online",
  'semantic.channels': 'Kanały indeksu semantycznego: text (wypowiedzi: transkrypcje, napisy, tłumaczenia, rozdziały); visual (klatka kluczowa co 8 sekund; wymaga multimodalnego pakietu modelu i trwa dłużej); audio nie jest jeszcze dostępne',
  'semantic.excludedProjects': 'Projekty wyłączone z indeksu semantycznego (lista id projektów): indeksowane są wszystkie projekty BaoCut i wideo spoza projektów oprócz tych; ich wideo nadal można znaleźć po dokładnych słowach',
  'semantic.folders': 'Foldery indeksu poza projektami (lista {id, path}): wideo i obrazy w nich pojawiają się w Space i są indeksowane według znaczenia, tylko do odczytu. Zmienia się przez space.folderAdd i space.folderRemove',
  'semantic.excludedVideos': 'Pojedyncze wideo wyłączone z indeksu semantycznego (lista id wideo), oprócz wyłączonych projektów; ich istniejący indeks jest usuwany',
  'semantic.indexDir':
    'Folder indeksu semantycznego (ścieżka bezwzględna); null zostawia go w pamięci podręcznej aplikacji. Zmienia się przez space.indexSetDir, które przenosi indeks albo buduje go od nowa',
  'semantic.pauseOnBattery': 'Wstrzymuj budowanie indeksu semantycznego na baterii i wznawiaj po podłączeniu zasilania (zawsze wstrzymuje, gdy system zwalnia z powodu temperatury)',
  'semantic.translationMemory': 'Podczas tłumaczenia proponuj wcześniejsze tłumaczenia niemal identycznych zdań (wymaga modelu wyszukiwania tekstu)',
  'semantic.glossaryCandidates': 'Proponuj terminy słowniczka na podstawie niemal identycznych zapisów w transkrypcjach (wymaga modelu wyszukiwania tekstu)',
};
