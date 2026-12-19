import { pluralForm } from '../../i18n.ts';
import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

function exportKindLabel(kind: string): string {
  const labels: Record<string, string> = { subtitles: 'napisy', transcript: 'transkrypcja', audio: 'audio', video: 'plik wideo', portable: 'pakiet przenośny', project: 'plik projektu' };
  return labels[kind] ?? kind;
}
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, pobrany plik zapisz w ${p.dir}`;
  const recognition = `${p.language ? `, język ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') return `, utwórz wideo${p.name ? ` „${p.name}”` : ' (nazwa z tytułu strony)'} i dodaj na oś czasu${p.transcribe ? `, potem transkrybuj${recognition}${p.captions ? ' i utwórz warstwę napisów' : ''}` : ''}`;
  if (p.target === 'video') return `, importuj do wideo${p.transcribe ? ' i transkrybuj' : ''}`;
  if (p.target === 'project') return `, zapisz w downloads/ projektu${p.transcribe ? ' i transkrybuj do TXT i SRT' : ''}`;
  if (p.target === 'download') return `, zapisz w folderze „Pobrane”${p.transcribe ? ' i transkrybuj do TXT i SRT' : ''}`;
  if (p.target === 'folder') return `, zapisz w ${p.dir}${p.transcribe ? ' i transkrybuj do TXT i SRT' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; użyj plików cookie logowania z ${p.cookies}` : '';
}

export const pl: RcAgentToolsMessages = {
  instructionsNotSet: "Instrukcje sesji nieustawione: błędna kolejność składania Runtime",

  listSeparator: ", ",
  clauseSeparator: "; ",

  createVideoSummary: (p) => `Utwórz wideo „${p.name}"`,
  editsSummary: (p) => `${p.label} (${pluralForm('pl', p.count, { one: `${p.count} operacja`, few: `${p.count} operacje`, many: `${p.count} operacji`, other: `${p.count} operacji` })}: ${p.types})`,
  captionsSummary: (p) => `Dodaj: ${p.bilingual ? "dwujęzyczną " : ""}warstwę napisów dokumentu ${p.documentId}`,
  captionsLabel: "Dodaj warstwę napisów",
  undoSummary: (p) => `Cofnij zmianę ${p.transactionId}`,
  undoLatestSummary: "Cofnij ostatnią zmianę",
  saveVersionSummary: (p) => `Zapisz bieżący stan jako wersję „${p.name}”`,
  restoreVersionSummary: (p) => `Wróć do wersji ${p.version}`,
  restoreBeforeVersionSummary: (p) => `Wróć do stanu sprzed wersji ${p.version}`,
  deleteVideoSummary: (p) => `Usuń wideo „${p.name}" (${p.path}): przenieś do kosza, skąd można przywrócić w Space przez ${pluralForm('pl', p.days, { one: `${p.days} dzień`, few: `${p.days} dni`, many: `${p.days} dni`, other: `${p.days} dnia` })}. Oryginalne pliki powiązanych materiałów zostają na miejscu`,
  importPackageSummary: (p) => `Otwórz pakiet przenośny ${p.file}`,
  renameVideoLabel: "Zmień nazwę wideo",
  putDocumentSummary: (p) => `Zapisz nową wersję dokumentu ${p.documentId}`,
  newDocumentSummary: (p) => `Utwórz dokument (${p.kind})`,
  updateDocumentLabel: (p) => `Zaktualizuj dokument „${p.name}"`,
  newDocumentLabel: (p) => `Utwórz dokument „${p.name}"`,
  translationDocumentName: (p) => `${p.language} – tłumaczenie`,
  importAssetSummary: (p) => `Importuj materiał ${p.name}${p.place ? " i dodaj na oś czasu" : ""}`,
  importAssetLabel: (p) => `Importuj ${p.name}${p.place ? " i dodaj na oś czasu" : ""}`,
  openMediaSaveSummary: (p) => `Pobierz „${p.title}” z ${p.source} (${p.license}) do ${p.target} (z numerem przy zajętej nazwie, bez nadpisywania)`,
  openMediaDownloadSummary: (p) => `Pobierz „${p.title}” z ${p.source} (${p.license}) i zaimportuj${p.place ? " na oś czasu" : ""}`,
  sfxSummary: (p) => `Wygeneruj efekt dźwiękowy „${p.recipe}” i zaimportuj go${p.place ? ' na oś czasu' : ''}`,
 
  replaceCompositionSummary: (p) => `Importuj ${p.name} i zastąp nim klip ${p.clip} na osi czasu`,
  replaceCompositionLabel: (p) => `Zastąp grafikę animowaną przez ${p.name}`,
  pruneAssetsSummary: (p) => `Usuń z wideo nieużywane materiały (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Usuń nieużywane materiały (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Wyrenderuj te grafiki animowane: ${p.items}` : 'Wyrenderuj wszystkie grafiki animowane w filmie bez aktualnego renderu'),
  assembleSummary: (p) => `Umieść plan produkcji na osi czasu: segmenty (${p.segments}), klipy z nagraniami (${p.clips}), karty (${p.cards}), znaki wodne (${p.watermarks})`,
  assembleTracksLabel: 'Przygotuj ścieżki dla planu produkcji',
  assembleRoomLabel: (p) => `Zrób miejsce na segment ${p.segment}`,
  assembleRemoveLabel: (p) => `Usuń nieaktualne elementy planu (${p.count})`,
  assembleNarrationLabel: (p) => `Umieść narrację (${p.count})`,
  assembleFootageLabel: (p) => `Umieść klipy z nagraniami (${p.count})`,
  assembleWatermarkLabel: (p) => `Umieść znaki wodne (${p.count})`,
  assembleTransitionsLabel: 'Dodaj przejścia do klipów z nagraniami',
  assembleMoveLabel: (p) => `Przenieś karty (${p.count})`,
  assembleRecordName: 'Plan produkcji',
  adoptChaptersSummary: (p) =>
    `Użyj rozdziałów ze źródła ${p.asset} (${p.count})${p.existing ? `, zastępując obecne rozdziały (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Użyj rozdziałów ze źródła',

  transcribePurpose: (p) => `Transkrybuj materiał ${p.assetId}`,
  transcribeSummary: (p) => `Transkrybuj materiał ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ""})` : ""}`,
  speechPurpose: (p) => `Syntezuj mowę (${pluralForm('pl', p.chars, { one: `${p.chars} znak`, few: `${p.chars} znaki`, many: `${p.chars} znaków`, other: `${p.chars} znaku` })})`,
  speechSummary: (p) => `Syntezuj mowę (${pluralForm('pl', p.chars, { one: `${p.chars} znak`, few: `${p.chars} znaki`, many: `${p.chars} znaków`, other: `${p.chars} znaku` })}${p.provider ? `, ${p.provider}` : ""}${p.voice ? `, głos ${p.voice}` : ""})`,
  imageInputsSpaceUnavailable: 'Katalog Space nie jest jeszcze gotowy, więc nie można podać obrazów wejściowych jako pozycji Space',
  imageInputsPurpose: (p) => `Generuj obraz (obrazy wejściowe: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p) => `Generuj obraz: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Wygeneruj muzykę: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Wygeneruj ${p.mode === 'song' ? 'piosenkę' : 'muzykę instrumentalną'}${p.seconds ? `, do ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p) => `Generuj ${pluralForm('pl', p.count, { one: `${p.count} obraz`, few: `${p.count} obrazy`, many: `${p.count} obrazów`, other: `${p.count} obrazu` })}${p.size ? `, ${p.size}` : ""}${p.provider ? `, ${p.provider}` : ""}: ${p.prompt}`,
  cancelJobSummary: (p) => `Anuluj zadanie ${p.jobId}`,
  retryPipelineSummary: (p) => `Ponów potok ${p.jobId} (${p.pipeline}, próba ${p.attempt}) od nieudanego kroku`,
  saveArtifactSummary: (p) => `Zapisz wynik ${p.artifactId} jako ${p.path}`,
  overwriteArtifactSummary: (p) => `Nadpisz istniejący plik ${p.path} wynikiem ${p.artifactId}`,

  exportSummary: (p) => {
    const range =
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd}s` : p.rangeCount !== null ? `, ${pluralForm('pl', p.rangeCount, { one: `${p.rangeCount} zakres`, few: `${p.rangeCount} zakresy`, many: `${p.rangeCount} zakresów`, other: `${p.rangeCount} zakresu` })}` : "";
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, szerokość ${p.width}`
          : p.height !== null
            ? `, wysokość ${p.height}`
            : "";
    const source = p.originalOnly ? ", tylko oryginalne audio" : p.dubGroupId ? `, dubbing ${p.dubGroupId} – tylko` : "";
    return `Eksportuj ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` jako ${p.fileName}` : ""}${p.overwrite ? ", nadpisując istniejący plik" : ""}`;
  },

  installToolSummary: (p) => `Zainstaluj ${p.tool} ${p.version} (${p.estimated ? `około ${p.size}` : p.size}, ${p.license}) z ${p.url} dla pobierania wideo z linków; pobieranie z ${p.host} wymaga go`,
  linkImportSummary: (p) => `Pobierz z ${p.host} przez ${p.tool}${p.version ? ` ${p.version}` : ""}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) => `Zezwól BaoCut używać ${p.tool}${p.version ? ` ${p.version}` : ""} na tym komputerze${p.path ? ` (${p.path})` : ""} dla pobierania wideo ze stron i pobierz z ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p) => `Skopiuj ${p.source} (${p.size}) z folderu roboczego do „Pobrane”: ${p.target} (z numerem przy zajętej nazwie, bez nadpisywania)`,

  grantSummary: (p) => `Udostępnij dane ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? "bez limitu wywołań" : `do ${pluralForm('pl', p.maxCalls, { one: `${p.maxCalls} wywołanie`, few: `${p.maxCalls} wywołania`, many: `${p.maxCalls} wywołań`, other: `${p.maxCalls} wywołania` })}`})`,

  testModelSummary: (p) => `Sprawdź lokalny pakiet modelu ${p.bundleId}: wykonaj w całości na stałej próbce`,
  installModelSummary: (p) => `Pobierz model lokalny ${p.bundleId}: ${p.estimated ? `około ${p.size} (rozmiar nieznany, szacunek)` : p.size}${p.resumed ? `, wznawiając ${p.resumed} już pobrane` : ""}, z ${p.source} (${p.parts})`,

  registerProjectSummary: (p) => `Zarejestruj istniejący folder ${p.path} jako projekt${p.name ? ` (${p.name})` : ""}`,
  createProjectSummary: (p) => `Utwórz folder projektu ${p.path}${p.name ? ` (${p.name})` : ""}`,
  adoptSessionSummary: (p) => `Utwórz projekt ${p.name ? `„${p.name}”` : 'o nazwie pierwszego wideo'} i przenieś do niego wideo i pliki tej sesji`,
  bindSessionSummary: (p) =>
    `${p.action}, ${p.project ? `w projekcie „${p.project}” (${p.path})` : `w ${p.path} (folder zostanie zarejestrowany jako nowy projekt)`}; ta sesja przejdzie do tego projektu, a wideo i pliki z jej folderu roboczego zostaną tam przeniesione`,
  adoptSessionIntoSummary: (p) =>
    `Przenieś tę sesję ${p.project ? `do projektu „${p.project}” (${p.path})` : `do ${p.path} (folder zostanie zarejestrowany jako nowy projekt)`} razem z wideo i plikami z jej folderu roboczego`,
  deriveVideoSummary: (p) => `Utwórz wideo pochodne „${p.name}” z fragmentu ${p.from}–${p.to} tego wideo`,
  deriveVideoLabel: (p) => `Pochodne od „${p.name}”`,
  derivationDocumentName: 'Źródło wideo pochodnego',
  deriveRangeEmpty: 'Po wyrównaniu do klatek zakres jest pusty',
  deriveUnsupportedItem: (p) => `Zakres zawiera klip, którego nie można skopiować do wideo pochodnego (${p.kind})`,
  deriveParentUnplaced: 'To wideo nie znajduje się w folderze projektu ani sesji, więc nie można obok niego utworzyć wideo pochodnego',
  derivePanelsInvalid: (p) => `Podział ${p.layout} wymaga ${p.layout === 'grid' ? 'dokładnie 4' : p.layout === 'spotlight' ? 'dokładnie 3' : '2 lub 3'} paneli, a podano ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Podział spotlight wymaga main: indeksu (0–2) panelu, który trafia na górę' : `Tylko podział spotlight przyjmuje main; usuń go z podziału ${p.layout}`,
  shotsRangeEmpty: 'Po wyrównaniu do klatek zakres jest pusty',
  shotsRangeTooLong: (p) => `Zakres jest dłuższy niż ${p.minutes} min; wykrywaj ujęcia w krótszych częściach`,
  shotsNoSpeakers: 'Transkrypcja tego wideo nie rozróżnia jeszcze dwóch lub więcej mówców; najpierw rozpoznaj mówców',
  shotsNotSingleCamera: 'Na większości próbkowanych klatek nie widać tych samych 2–4 twarzy, więc to nie jest jedna kamera w planie ogólnym',
  shotsSpeakersUnmatched: 'Nie udało się ustalić, która twarz w kadrze należy do któregokolwiek z mówców',
  shotsFacesUnavailable: 'Wykrywanie twarzy jest niedostępne',
  installFootageToolSummary: (p) => `Zainstaluj ${p.tool} ${p.version} (${p.size}, ${p.license}) z ${p.url}, aby przetwarzać nagrania`,
  footageSummary: (p) => `${p.tool}: przetwórz pliki (${p.count}) za pomocą ${p.executor} i zapisz wyniki w ${p.dir}`,
  separateAudioSummary: (p) => `Rozdziel dźwięk (pliki: ${p.count}) na ścieżki (liczba: ${p.stems}) za pomocą ${p.model} i zapisz pliki WAV w ${p.dir}`,
  installUpscalerSummary: (p) => `Zainstaluj ${p.tool} ${p.version} (${p.size}, ${p.license}) z ${p.url}, aby powiększać obrazy`,
  upscaleSummary: (p) => `Powiększ obrazy (${p.count}) ${p.scale}× za pomocą ${p.executor} i zapisz pliki PNG w ${p.dir}`,
  enhanceSummary: (p) => `Popraw obrazy (${p.count}) w tym samym rozmiarze za pomocą ${p.executor} i zapisz pliki PNG w ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: przetwórz obrazy (${p.count}) za pomocą ${p.executor} i zapisz pliki PNG w ${p.dir}`,
  imageEditDefaultModel: 'domyślnego modelu obrazów',
  upscaleGenerativeSummary: (p) => `Wyślij obrazy (${p.count}) do ${p.model}, aby narysować je od nowa ${p.scale}× większe, i zapisz pliki PNG w ${p.dir}`,
  saveElementSummary: (p) => `Zapisz ${p.path} jako szablon elementu „${p.name}” dla wszystkich projektów na tym komputerze`,
  copyElementSummary: (p) => `Skopiuj szablon elementu „${p.name}” do ${p.path}`,
  browserReadSummary: (p) => `Odczytaj stronę ${p.url}`,
  browserReadManySummary: (p) => `Odczytaj strony (${p.count}) w ${p.hosts}`,
  browserOpenSummary: (p) => `Otwórz ${p.url} we wbudowanej przeglądarce`,
  browserActClick: (p) => `Kliknij „${p.target}” w ${p.site}`,
  browserActDoubleClick: (p) => `Kliknij dwukrotnie „${p.target}” w ${p.site}`,
  browserActType: (p) => `Wpisz „${p.text}” w „${p.target}” w ${p.site}`,
  browserActTypeSubmit: (p) => `Wpisz „${p.text}” w „${p.target}” w ${p.site} i naciśnij Enter`,
  browserActFill: (p) => `Wypełnij „${p.target}” wartością „${p.text}” w ${p.site}`,
  browserActSelect: (p) => `Wybierz „${p.values}” w „${p.target}” w ${p.site}`,
  browserActPress: (p) => `Naciśnij ${p.key} w ${p.site}`,
  browserActPressIn: (p) => `Naciśnij ${p.key} w „${p.target}” w ${p.site}`,
  browserActHover: (p) => `Wskaż „${p.target}” w ${p.site}`,
  browserActScroll: (p) => `Przewiń stronę w ${p.site}`,
  browserActNavigate: (p) => `Przejdź z ${p.site} do ${p.url} w tej samej karcie`,
  browserActBack: (p) => `Cofnij o stronę w ${p.site}`,
  browserActForward: (p) => `Przejdź o stronę dalej w ${p.site}`,
  browserActReload: (p) => `Odśwież stronę w ${p.site}`,
  browserActWait: (p) => `Poczekaj na stronę w ${p.site}`,
  browserActUpload: (p) => `Prześlij ${p.files} do „${p.target}” w ${p.site}`,
  browserActSends: (p) => `${p.summary}. Zostanie wysłane: ${p.fields}`,
  browserActField: (p) => `${p.name}: „${p.value}”`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary} i zaakceptuj potwierdzenie, o które prosi strona`,
};
