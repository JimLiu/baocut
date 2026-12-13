function exportKindLabel(kind: string): string {
  const labels: Record<string, string> = { subtitles: 'Untertitel', transcript: 'Transkript', audio: 'Audio', video: 'Videodatei', portable: 'portables Paket', project: 'Projektdatei' };
  return labels[kind] ?? kind;
}
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, die heruntergeladene Datei in ${p.dir} ablegen`;
  const recognition = `${p.language ? `, Sprache ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') return `, Video erstellen${p.name ? ` „${p.name}“` : ' (nach dem Seitentitel benannt)'} und in die Zeitleiste einfügen${p.transcribe ? `, dann transkribieren${recognition}${p.captions ? ' und eine Untertitel-Ebene erstellen' : ''}` : ''}`;
  if (p.target === 'video') return `, ins Video importieren${p.transcribe ? ' und transkribieren' : ''}`;
  if (p.target === 'project') return `, im Projektordner downloads/ speichern${p.transcribe ? ' und in TXT und SRT transkribieren' : ''}`;
  if (p.target === 'download') return `, im Downloadordner speichern${p.transcribe ? ' und in TXT und SRT transkribieren' : ''}`;
  if (p.target === 'folder') return `, in ${p.dir} speichern${p.transcribe ? ' und in TXT und SRT transkribieren' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; Anmelde-Cookies aus ${p.cookies} verwenden` : '';
}
import { pluralForm } from '../../i18n.ts';
import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

export const de: RcAgentToolsMessages = {
  instructionsNotSet: "Sitzungsanweisungen wurden nicht festgelegt: falsche Runtime-Zusammenstellungsreihenfolge",


  listSeparator: ", ",

  clauseSeparator: "; ",

  createVideoSummary: (p: { name: string }) => `Video erstellen: „${p.name}“`,
  editsSummary: (p: { label: string; count: number; types: string }) =>
    `${p.label} (${`${p.count} ${pluralForm('de', p.count, { one: "Operation", other: "Operationen" })}`}: ${p.types})`,
  captionsSummary: (p: { documentId: string; bilingual: boolean }) =>
    `Hinzufügen: ${p.bilingual ? "zweisprachige " : ""}Untertitel-Ebene für Dokument ${p.documentId}`,

  captionsLabel: "Untertitel-Ebene hinzufügen",
  undoSummary: (p: { transactionId: string }) => `Bearbeitung rückgängig machen: ${p.transactionId}`,
  undoLatestSummary: "Letzte Bearbeitung rückgängig machen",
  saveVersionSummary: (p: { name: string }) => `Aktuellen Stand als Version „${p.name}“ speichern`,
  restoreVersionSummary: (p: { version: number }) => `Zu Version ${p.version} zurückkehren`,
  restoreBeforeVersionSummary: (p: { version: number }) => `Zum Stand vor Version ${p.version} zurückkehren`,
  deleteVideoSummary: (p: { name: string; path: string; days: number }) =>
    `Video löschen: „${p.name}“ (${p.path}): in den Papierkorb verschieben; Wiederherstellung in Space möglich für ${`${p.days} ${pluralForm('de', p.days, { one: "Tag", other: "Tage" })}`}. Originaldateien verknüpfter Materialien bleiben an ihrem Speicherort`,
  importPackageSummary: (p: { file: string }) => `Portables Paket öffnen: ${p.file}`,

  renameVideoLabel: "Video umbenennen",
  putDocumentSummary: (p: { documentId: string }) => `Neue Version des Dokuments schreiben: ${p.documentId}`,
  newDocumentSummary: (p: { kind: string }) => `Dokument erstellen (${p.kind})`,

  updateDocumentLabel: (p: { name: string }) => `Dokument aktualisieren: „${p.name}“`,
  newDocumentLabel: (p: { name: string }) => `Dokument erstellen: „${p.name}“`,

  translationDocumentName: (p: { language: string }) => `${p.language} Übersetzung`,
  importAssetSummary: (p: { name: string; place: boolean }) => `Material importieren: ${p.name}${p.place ? " und in die Zeitleiste einfügen" : ""}`,

  importAssetLabel: (p: { name: string; place: boolean }) => `Importieren: ${p.name}${p.place ? " und in die Zeitleiste einfügen" : ""}`,
  openMediaSaveSummary: (p) => `„${p.title}“ von ${p.source} (${p.license}) herunterladen nach ${p.target} (bei vergebenem Namen nummeriert, niemals überschrieben)`,
  openMediaDownloadSummary: (p: { title: string; source: string; license: string; place: boolean }) => `„${p.title}“ von ${p.source} (${p.license}) herunterladen und importieren${p.place ? " und in die Zeitleiste einfügen" : ""}`,
  sfxSummary: (p: { recipe: string; place: boolean }) => `Soundeffekt „${p.recipe}“ erzeugen und importieren${p.place ? ' und in die Zeitleiste einfügen' : ''}`,
  replaceCompositionSummary: (p: { name: string; clip: string }) =>
    `${p.name} importieren und Clip ${p.clip} in der Zeitleiste damit ersetzen`,
  replaceCompositionLabel: (p: { name: string }) => `Motion-Grafik ersetzen durch ${p.name}`,
  pruneAssetsSummary: (p) => `Nicht verwendetes Material aus dem Video entfernen (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Nicht verwendetes Material entfernen (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Diese Motion-Grafiken rendern: ${p.items}` : 'Alle Motion-Grafiken im Video rendern, die noch nicht oder veraltet gerendert sind'),
  assembleSummary: (p) => `Produktionsplan in die Zeitleiste setzen: Segmente (${p.segments}), Filmclips (${p.clips}), Karten (${p.cards}), Wasserzeichen (${p.watermarks})`,
  assembleTracksLabel: 'Spuren für den Produktionsplan vorbereiten',
  assembleRoomLabel: (p) => `Platz für Segment ${p.segment} schaffen`,
  assembleRemoveLabel: (p) => `Veraltete Planelemente entfernen (${p.count})`,
  assembleNarrationLabel: (p) => `Sprechertext platzieren (${p.count})`,
  assembleFootageLabel: (p) => `Filmclips platzieren (${p.count})`,
  assembleWatermarkLabel: (p) => `Wasserzeichen platzieren (${p.count})`,
  assembleTransitionsLabel: 'Übergänge für Filmclips hinzufügen',
  assembleMoveLabel: (p) => `Karten verschieben (${p.count})`,
  assembleRecordName: 'Produktionsplan',
  adoptChaptersSummary: (p) =>
    `Kapitel aus der Quelle von ${p.asset} übernehmen (${p.count})${p.existing ? `, ersetzt die vorhandenen Kapitel (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Kapitel aus der Quelle übernehmen',

  transcribePurpose: (p: { assetId: string }) => `Material transkribieren: ${p.assetId}`,
  transcribeSummary: (p: { assetId: string; provider: string | null; model: string | null }) =>
    `Material transkribieren: ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ""})` : ""}`,
  speechPurpose: (p: { chars: number }) => `Sprache synthetisieren (${`${p.chars} ${pluralForm('de', p.chars, { one: "Zeichen", other: "Zeichen" })}`})`,
  speechSummary: (p: { chars: number; provider: string | null; voice: string | null }) =>
    `Sprache synthetisieren (${`${p.chars} ${pluralForm('de', p.chars, { one: "Zeichen", other: "Zeichen" })}`}${p.provider ? `, ${p.provider}` : ""}${p.voice ? `, Stimme ${p.voice}` : ""})`,
  imageInputsSpaceUnavailable: 'Der Space-Katalog ist noch nicht bereit, daher können Eingabebilder nicht als Space-Einträge angegeben werden',
  imageInputsPurpose: (p) => `Bild erzeugen (Eingabebilder: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p: { prompt: string }) => `Bild erzeugen: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Musik erzeugen: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `${p.mode === 'song' ? 'Einen Song' : 'Instrumentalmusik'} erzeugen${p.seconds ? `, bis zu ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p: { count: number; size: string | null; provider: string | null; prompt: string }) =>
    `Erzeugen: ${`${p.count} ${pluralForm('de', p.count, { one: "Bild", other: "Bilder" })}`}${p.size ? `, ${p.size}` : ""}${p.provider ? `, ${p.provider}` : ""}: ${p.prompt}`,
  cancelJobSummary: (p: { jobId: string }) => `Aufgabe abbrechen: ${p.jobId}`,
  retryPipelineSummary: (p: { jobId: string; pipeline: string; attempt: number }) =>
    `Pipeline erneut ausführen: ${p.jobId} (${p.pipeline}, Versuch ${p.attempt}) ab dem fehlgeschlagenen Schritt`,
  saveArtifactSummary: (p: { artifactId: string; path: string }) => `Ergebnis speichern: ${p.artifactId} als ${p.path}`,
  overwriteArtifactSummary: (p: { artifactId: string; path: string }) =>
    `Vorhandene Datei überschreiben: ${p.path} mit Ergebnis ${p.artifactId}`,

  exportSummary: (p: {
    kind: string;
    format: string;
    rangeStart: number | null;
    rangeEnd: number | null;
    rangeCount: number | null;
    width: number | null;
    height: number | null;
    originalOnly: boolean;
    dubGroupId: string | null;
    fileName: string | null;
    overwrite: boolean;
  }) => {
    const range =
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd}s` : p.rangeCount !== null ? `, ${`${p.rangeCount} ${pluralForm('de', p.rangeCount, { one: "Bereich", other: "Bereiche" })}`}` : "";
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, Breite ${p.width}`
          : p.height !== null
            ? `, Höhe ${p.height}`
            : "";
    const source = p.originalOnly ? ", nur Originalton" : p.dubGroupId ? `, Vertonung ${p.dubGroupId} allein` : "";
    return `Exportieren: ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` als ${p.fileName}` : ""}${p.overwrite ? ", vorhandene Datei überschreiben" : ""}`;
  },

  installToolSummary: (p: { tool: string; version: string; size: string; estimated: boolean; license: string; url: string; host: string }) =>
    `Installieren: ${p.tool} ${p.version} (${p.estimated ? `etwa ${p.size}` : p.size}, ${p.license}) von ${p.url} zum Herunterladen von Videos aus Links; Download von ${p.host} benötigt dies`,
  linkImportSummary: (p: { tool: string; version: string; host: string; url: string; target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; cookies: string | null }) =>
    `Herunterladen von ${p.host} mit ${p.tool}${p.version ? ` ${p.version}` : ""}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p: {
    tool: string;
    version: string;
    path: string;
    host: string;
    url: string;
    target: string;
    name: string | null;
    transcribe: boolean;
    language: string | null;
    provider: string | null;
    model: string | null;
    captions: boolean;
    cookies: string | null;
  }) =>
    `BaoCut die Nutzung erlauben von ${p.tool}${p.version ? ` ${p.version}` : ""} auf diesem Computer${p.path ? ` (${p.path})` : ""} zum Herunterladen von Videos von Websites und Download von ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p: { source: string; size: string; target: string }) =>
    `Kopieren: ${p.source} (${p.size}) aus dem Arbeitsordner in den Downloadordner: ${p.target} (bei vergebenem Namen nummeriert, niemals überschrieben)`,

  grantSummary: (p: { recipients: string; items: string }) => `Daten weitergeben an ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p: { purpose: string; maxCalls: number | null }) =>
    `${p.purpose} (${p.maxCalls === null ? "kein Aufruflimit" : `bis zu ${`${p.maxCalls} ${pluralForm('de', p.maxCalls, { one: "Aufruf", other: "Aufrufe" })}`}`})`,

  testModelSummary: (p: { bundleId: string }) => `Lokales Modellpaket prüfen: ${p.bundleId}: mit einer festen Probe vollständig ausführen`,
  installModelSummary: (p: { bundleId: string; size: string; estimated: boolean; resumed: string | null; source: string; parts: string }) =>
    `Lokales Modell herunterladen: ${p.bundleId}: ${p.estimated ? `etwa ${p.size} (Größe unbekannt, geschätzt)` : p.size}${p.resumed ? `, fortsetzen mit ${p.resumed} bereits heruntergeladen` : ""}, von ${p.source} (${p.parts})`,

  registerProjectSummary: (p: { path: string; name: string | null }) =>
    `Vorhandenen Ordner registrieren: ${p.path} als Projekt${p.name ? ` (${p.name})` : ""}`,
  createProjectSummary: (p: { path: string; name: string | null }) => `Projektordner erstellen: ${p.path}${p.name ? ` (${p.name})` : ""}`,
  adoptSessionSummary: (p: { name: string | null }) =>
    `Projekt ${p.name ? `„${p.name}“` : 'mit dem Namen des ersten Videos'} erstellen und die Videos und Dateien dieser Sitzung dorthin verschieben`,
  bindSessionSummary: (p: { action: string; path: string; project: string | null }) =>
    `${p.action}, in ${p.project ? `Projekt „${p.project}“ (${p.path})` : `${p.path} (wird als neues Projekt registriert)`}; diese Sitzung gehört danach zu diesem Projekt, und die Videos und Dateien aus ihrem Arbeitsordner werden mit verschoben`,
  adoptSessionIntoSummary: (p: { path: string; project: string | null }) =>
    `Diese Sitzung in ${p.project ? `Projekt „${p.project}“ (${p.path})` : `${p.path} (wird als neues Projekt registriert)`} verschieben, zusammen mit den Videos und Dateien aus ihrem Arbeitsordner`,
  deriveVideoSummary: (p) => `Abgeleitetes Video „${p.name}“ aus ${p.from}–${p.to} dieses Videos erstellen`,
  deriveVideoLabel: (p) => `Abgeleitet von „${p.name}“`,
  derivationDocumentName: 'Ableitungsquelle',
  deriveRangeEmpty: 'Der Bereich ist nach dem Ausrichten auf Frames leer',
  deriveUnsupportedItem: (p) => `Der Bereich enthält einen Clip, der nicht in ein abgeleitetes Video kopiert werden kann (${p.kind})`,
  deriveParentUnplaced: 'Dieses Video liegt in keinem Projekt- oder Sitzungsordner, daher kann daneben kein abgeleitetes Video erstellt werden',
  derivePanelsInvalid: (p) =>
    `Ein geteiltes Bild ${p.layout} braucht ${p.layout === 'grid' ? 'genau 4' : p.layout === 'spotlight' ? 'genau 3' : '2 oder 3'} Felder, angegeben wurden ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Ein geteiltes Bild spotlight braucht main: den Index (0–2) des Felds, das nach oben kommt' : `Nur ein geteiltes Bild spotlight nimmt main an; bei ${p.layout} weglassen`,
  shotsRangeEmpty: 'Nach dem Einrasten auf Frames ist der Bereich leer',
  shotsRangeTooLong: (p) => `Der Bereich ist länger als ${p.minutes} Minuten; erkenne Einstellungen in kürzeren Abschnitten`,
  shotsNoSpeakers: 'Das Transkript dieses Videos unterscheidet noch keine zwei oder mehr Sprecher; erkenne zuerst die Sprecher',
  shotsNotSingleCamera: 'Die meisten Stichprobenbilder zeigen nicht dieselben 2–4 Gesichter, es ist also keine einzelne Totale',
  shotsSpeakersUnmatched: 'Es ließ sich keinem Sprecher ein Gesicht im Bild zuordnen',
  shotsFacesUnavailable: 'Gesichtserkennung ist nicht verfügbar',
  installFootageToolSummary: (p) => `${p.tool} ${p.version} (${p.size}, ${p.license}) von ${p.url} installieren, um Videomaterial zu verarbeiten`,
  footageSummary: (p) => `${p.tool}: Dateien (${p.count}) mit ${p.executor} verarbeiten und die Ergebnisse in ${p.dir} speichern`,
  separateAudioSummary: (p) => `Audio (${p.count} Dateien) mit ${p.model} in ${p.stems} Spuren aufteilen und WAVs in ${p.dir} speichern`,
  installUpscalerSummary: (p) => `${p.tool} ${p.version} (${p.size}, ${p.license}) von ${p.url} installieren, um Bilder hochzuskalieren`,
  upscaleSummary: (p) => `Bilder (${p.count}) mit ${p.executor} ${p.scale}× hochskalieren und PNGs in ${p.dir} speichern`,
  enhanceSummary: (p) => `Bilder (${p.count}) mit ${p.executor} in gleicher Größe verbessern und PNGs in ${p.dir} speichern`,
  imageEditSummary: (p) => `${p.tool}: Bilder (${p.count}) mit ${p.executor} bearbeiten und PNGs in ${p.dir} speichern`,
  imageEditDefaultModel: 'dem Standard-Bildmodell',
  upscaleGenerativeSummary: (p) => `Bilder (${p.count}) an ${p.model} senden, ${p.scale}× größer neu zeichnen lassen und PNGs in ${p.dir} speichern`,
  saveElementSummary: (p) => `${p.path} als Elementvorlage „${p.name}“ für alle Projekte auf diesem Computer speichern`,
  copyElementSummary: (p) => `Elementvorlage „${p.name}“ nach ${p.path} kopieren`,
  browserReadSummary: (p) => `Webseite ${p.url} lesen`,
  browserReadManySummary: (p) => `${p.count} Webseiten auf ${p.hosts} lesen`,
  browserOpenSummary: (p) => `${p.url} im integrierten Browser öffnen`,
  browserActClick: (p) => `Auf ${p.site} auf „${p.target}“ klicken`,
  browserActDoubleClick: (p) => `Auf ${p.site} auf „${p.target}“ doppelklicken`,
  browserActType: (p) => `Auf ${p.site} „${p.text}“ in „${p.target}“ eingeben`,
  browserActTypeSubmit: (p) => `Auf ${p.site} „${p.text}“ in „${p.target}“ eingeben und Eingabe drücken`,
  browserActFill: (p) => `Auf ${p.site} „${p.target}“ mit „${p.text}“ ausfüllen`,
  browserActSelect: (p) => `Auf ${p.site} in „${p.target}“ „${p.values}“ wählen`,
  browserActPress: (p) => `Auf ${p.site} ${p.key} drücken`,
  browserActPressIn: (p) => `Auf ${p.site} in „${p.target}“ ${p.key} drücken`,
  browserActHover: (p) => `Auf ${p.site} auf „${p.target}“ zeigen`,
  browserActScroll: (p) => `Auf ${p.site} die Seite scrollen`,
  browserActNavigate: (p) => `Im selben Tab von ${p.site} zu ${p.url} wechseln`,
  browserActBack: (p) => `Auf ${p.site} eine Seite zurück`,
  browserActForward: (p) => `Auf ${p.site} eine Seite vor`,
  browserActReload: (p) => `Die Seite auf ${p.site} neu laden`,
  browserActWait: (p) => `Auf ${p.site} auf die Seite warten`,
  browserActUpload: (p) => `Auf ${p.site} ${p.files} in „${p.target}“ hochladen`,
  browserActSends: (p) => `${p.summary}. Das sendet: ${p.fields}`,
  browserActField: (p) => `${p.name}: „${p.value}“`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary} und die Bestätigung der Seite annehmen`,
};
