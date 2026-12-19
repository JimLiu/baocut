function exportKindLabel(kind: string): string {
  const labels: Record<string, string> = { subtitles: 'ondertitels', transcript: 'transcript', audio: 'audio', video: 'videobestand', portable: 'draagbaar pakket', project: 'projectbestand' };
  return labels[kind] ?? kind;
}
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, het gedownloade bestand opslaan in ${p.dir}`;
  const recognition = `${p.language ? `, taal ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') return `, video maken${p.name ? ` ‘${p.name}’` : ' (vernoemd naar de paginatitel)'} en toevoegen aan de tijdlijn${p.transcribe ? `, daarna transcriberen${recognition}${p.captions ? ' en een ondertitellaag maken' : ''}` : ''}`;
  if (p.target === 'video') return `, importeren in de video${p.transcribe ? ' en transcriberen' : ''}`;
  if (p.target === 'project') return `, opslaan in downloads/ van het project${p.transcribe ? ' en transcriberen naar TXT en SRT' : ''}`;
  if (p.target === 'download') return `, opslaan in de downloadmap${p.transcribe ? ' en transcriberen naar TXT en SRT' : ''}`;
  if (p.target === 'folder') return `, opslaan in ${p.dir}${p.transcribe ? ' en transcriberen naar TXT en SRT' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; inlogcookies uit ${p.cookies} gebruiken` : '';
}
import { pluralForm } from '../../i18n.ts';
import type { RcAgentToolsMessages } from './rc-agent-tools.ts';

export const nl: RcAgentToolsMessages = {
  instructionsNotSet: "Sessie-instructies zijn niet ingesteld: de samenstellingsvolgorde van de Runtime is onjuist",


  listSeparator: ", ",

  clauseSeparator: "; ",

  createVideoSummary: (p: { name: string }) => `Video maken: ‘${p.name}’`,
  editsSummary: (p: { label: string; count: number; types: string }) =>
    `${p.label} (${`${p.count} ${pluralForm('nl', p.count, { one: "actie", other: "acties" })}`}: ${p.types})`,
  captionsSummary: (p: { documentId: string; bilingual: boolean }) =>
    `Toevoegen: ${p.bilingual ? "tweetalige " : ""}ondertitellaag voor document ${p.documentId}`,

  captionsLabel: "Ondertitellaag toevoegen",
  undoSummary: (p: { transactionId: string }) => `Bewerking ongedaan maken: ${p.transactionId}`,
  undoLatestSummary: "Laatste bewerking ongedaan maken",
  saveVersionSummary: (p: { name: string }) => `Huidige stand opslaan als versie ‘${p.name}’`,
  restoreVersionSummary: (p: { version: number }) => `Terug naar versie ${p.version}`,
  restoreBeforeVersionSummary: (p: { version: number }) => `Terug naar vóór versie ${p.version}`,
  deleteVideoSummary: (p: { name: string; path: string; days: number }) =>
    `Video verwijderen: ‘${p.name}’ (${p.path}): verplaatsen naar de prullenmand; herstellen in Space kan gedurende ${`${p.days} ${pluralForm('nl', p.days, { one: "dag", other: "dagen" })}`}. De oorspronkelijke bestanden van gekoppelde media blijven staan`,
  importPackageSummary: (p: { file: string }) => `Draagbaar pakket openen: ${p.file}`,

  renameVideoLabel: "Video hernoemen",
  putDocumentSummary: (p: { documentId: string }) => `Nieuwe versie van document schrijven: ${p.documentId}`,
  newDocumentSummary: (p: { kind: string }) => `Document maken (${p.kind})`,

  updateDocumentLabel: (p: { name: string }) => `Document bijwerken: ‘${p.name}’`,
  newDocumentLabel: (p: { name: string }) => `Document maken: ‘${p.name}’`,

  translationDocumentName: (p: { language: string }) => `${p.language} vertaling`,
  importAssetSummary: (p: { name: string; place: boolean }) => `Media importeren: ${p.name}${p.place ? " en toevoegen aan de tijdlijn" : ""}`,

  importAssetLabel: (p: { name: string; place: boolean }) => `Importeren: ${p.name}${p.place ? " en toevoegen aan de tijdlijn" : ""}`,
  openMediaSaveSummary: (p) => `“${p.title}” downloaden van ${p.source} (${p.license}) naar ${p.target} (genummerd als de naam al bestaat, nooit overschreven)`,
  openMediaDownloadSummary: (p: { title: string; source: string; license: string; place: boolean }) => `“${p.title}” downloaden van ${p.source} (${p.license}) en importeren${p.place ? " en toevoegen aan de tijdlijn" : ""}`,
  sfxSummary: (p: { recipe: string; place: boolean }) => `Geluidseffect ‘${p.recipe}’ maken en importeren${p.place ? ' op de tijdlijn' : ''}`,
  replaceCompositionSummary: (p: { name: string; clip: string }) => `${p.name} importeren en clip ${p.clip} op de tijdlijn ermee vervangen`,
  replaceCompositionLabel: (p: { name: string }) => `Bewegende graphic vervangen door ${p.name}`,
  pruneAssetsSummary: (p) => `Ongebruikt materiaal uit de video verwijderen (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Ongebruikt materiaal verwijderen (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Deze bewegende graphics renderen: ${p.items}` : 'Alle bewegende graphics in de video renderen die nog niet of verouderd gerenderd zijn'),
  assembleSummary: (p) => `Productieplan op de tijdlijn zetten: segmenten (${p.segments}), filmclips (${p.clips}), kaarten (${p.cards}), watermerken (${p.watermarks})`,
  assembleTracksLabel: 'Sporen voor het productieplan voorbereiden',
  assembleRoomLabel: (p) => `Ruimte maken voor segment ${p.segment}`,
  assembleRemoveLabel: (p) => `Verouderde planonderdelen verwijderen (${p.count})`,
  assembleNarrationLabel: (p) => `Voice-over plaatsen (${p.count})`,
  assembleFootageLabel: (p) => `Filmclips plaatsen (${p.count})`,
  assembleWatermarkLabel: (p) => `Watermerken plaatsen (${p.count})`,
  assembleTransitionsLabel: 'Overgangen aan filmclips toevoegen',
  assembleMoveLabel: (p) => `Kaarten verplaatsen (${p.count})`,
  assembleRecordName: 'Productieplan',
  adoptChaptersSummary: (p) =>
    `Hoofdstukken uit de bron van ${p.asset} overnemen (${p.count})${p.existing ? `, vervangt de huidige hoofdstukken (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Hoofdstukken uit de bron overnemen',

  transcribePurpose: (p: { assetId: string }) => `Media transcriberen: ${p.assetId}`,
  transcribeSummary: (p: { assetId: string; provider: string | null; model: string | null }) =>
    `Media transcriberen: ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ""})` : ""}`,
  speechPurpose: (p: { chars: number }) => `Spraak synthetiseren (${`${p.chars} ${pluralForm('nl', p.chars, { one: "teken", other: "tekens" })}`})`,
  speechSummary: (p: { chars: number; provider: string | null; voice: string | null }) =>
    `Spraak synthetiseren (${`${p.chars} ${pluralForm('nl', p.chars, { one: "teken", other: "tekens" })}`}${p.provider ? `, ${p.provider}` : ""}${p.voice ? `, stem ${p.voice}` : ""})`,
  imageInputsSpaceUnavailable: 'De Space-catalogus is nog niet klaar, dus invoerafbeeldingen kunnen niet als Space-items worden opgegeven',
  imageInputsPurpose: (p) => `Afbeelding genereren (invoerafbeeldingen: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p: { prompt: string }) => `Afbeelding genereren: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Muziek genereren: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `${p.mode === 'song' ? 'Een liedje' : 'Instrumentale muziek'} genereren${p.seconds ? `, tot ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p: { count: number; size: string | null; provider: string | null; prompt: string }) =>
    `Genereren: ${`${p.count} ${pluralForm('nl', p.count, { one: "afbeelding", other: "afbeeldingen" })}`}${p.size ? `, ${p.size}` : ""}${p.provider ? `, ${p.provider}` : ""}: ${p.prompt}`,
  cancelJobSummary: (p: { jobId: string }) => `Taak annuleren: ${p.jobId}`,
  retryPipelineSummary: (p: { jobId: string; pipeline: string; attempt: number }) =>
    `Pipeline opnieuw uitvoeren: ${p.jobId} (${p.pipeline}, poging ${p.attempt}) vanaf de mislukte stap`,
  saveArtifactSummary: (p: { artifactId: string; path: string }) => `Uitvoer opslaan: ${p.artifactId} als ${p.path}`,
  overwriteArtifactSummary: (p: { artifactId: string; path: string }) =>
    `Bestaand bestand overschrijven: ${p.path} met uitvoer ${p.artifactId}`,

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
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd}s` : p.rangeCount !== null ? `, ${`${p.rangeCount} ${pluralForm('nl', p.rangeCount, { one: "bereik", other: "bereiken" })}`}` : "";
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, breedte ${p.width}`
          : p.height !== null
            ? `, hoogte ${p.height}`
            : "";
    const source = p.originalOnly ? ", alleen oorspronkelijke audio" : p.dubGroupId ? `, nasynchronisatie ${p.dubGroupId} alleen` : "";
    return `Exporteren: ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` als ${p.fileName}` : ""}${p.overwrite ? ", het bestaande bestand overschrijven" : ""}`;
  },

  installToolSummary: (p: { tool: string; version: string; size: string; estimated: boolean; license: string; url: string; host: string }) =>
    `Installeren: ${p.tool} ${p.version} (${p.estimated ? `ongeveer ${p.size}` : p.size}, ${p.license}) van ${p.url} om video’s te downloaden via links; downloaden van ${p.host} vereist dit`,
  linkImportSummary: (p: { tool: string; version: string; host: string; url: string; target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; cookies: string | null }) =>
    `Downloaden van ${p.host} met ${p.tool}${p.version ? ` ${p.version}` : ""}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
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
    `BaoCut toestemming geven voor het gebruik van ${p.tool}${p.version ? ` ${p.version}` : ""} op deze computer${p.path ? ` (${p.path})` : ""} om video’s van websites te downloaden en downloaden van ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p: { source: string; size: string; target: string }) =>
    `Kopiëren: ${p.source} (${p.size}) vanuit de werkmap naar de downloadmap: ${p.target} (genummerd als de naam al bestaat, nooit overschreven)`,

  grantSummary: (p: { recipients: string; items: string }) => `Gegevens delen met ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p: { purpose: string; maxCalls: number | null }) =>
    `${p.purpose} (${p.maxCalls === null ? "geen aanroeplimiet" : `tot ${`${p.maxCalls} ${pluralForm('nl', p.maxCalls, { one: "aanroep", other: "aanroepen" })}`}`})`,

  testModelSummary: (p: { bundleId: string }) => `Lokaal modelpakket controleren: ${p.bundleId}: volledig uitvoeren op een vast voorbeeld`,
  installModelSummary: (p: { bundleId: string; size: string; estimated: boolean; resumed: string | null; source: string; parts: string }) =>
    `Lokaal model downloaden: ${p.bundleId}: ${p.estimated ? `ongeveer ${p.size} (grootte onbekend, geschat)` : p.size}${p.resumed ? `, hervatten met ${p.resumed} al gedownload` : ""}, van ${p.source} (${p.parts})`,

  registerProjectSummary: (p: { path: string; name: string | null }) =>
    `Bestaande map registreren: ${p.path} als project${p.name ? ` (${p.name})` : ""}`,
  createProjectSummary: (p: { path: string; name: string | null }) => `Projectmap maken: ${p.path}${p.name ? ` (${p.name})` : ""}`,
  adoptSessionSummary: (p: { name: string | null }) =>
    `Project ${p.name ? `‘${p.name}’` : 'met de naam van de eerste video'} maken en de video’s en bestanden van deze sessie erheen verplaatsen`,
  bindSessionSummary: (p: { action: string; path: string; project: string | null }) =>
    `${p.action}, in ${p.project ? `project ‘${p.project}’ (${p.path})` : `${p.path} (wordt als nieuw project geregistreerd)`}; deze sessie hoort daarna bij dat project en de video’s en bestanden uit de werkmap gaan mee`,
  adoptSessionIntoSummary: (p: { path: string; project: string | null }) =>
    `Deze sessie verplaatsen naar ${p.project ? `project ‘${p.project}’ (${p.path})` : `${p.path} (wordt als nieuw project geregistreerd)`}, samen met de video’s en bestanden uit de werkmap`,
  deriveVideoSummary: (p) => `Afgeleide video ‘${p.name}’ maken van ${p.from}–${p.to} van deze video`,
  deriveVideoLabel: (p) => `Afgeleid van ‘${p.name}’`,
  derivationDocumentName: 'Bron van afleiding',
  deriveRangeEmpty: 'Het bereik is leeg na uitlijnen op frames',
  deriveUnsupportedItem: (p) => `Het bereik bevat een clip die niet naar een afgeleide video kan worden gekopieerd (${p.kind})`,
  deriveParentUnplaced: 'Deze video staat niet in een project- of sessiemap, dus er kan geen afgeleide video naast worden gemaakt',
  derivePanelsInvalid: (p) =>
    `Een gesplitst beeld ${p.layout} heeft ${p.layout === 'grid' ? 'precies 4' : p.layout === 'spotlight' ? 'precies 3' : '2 of 3'} vakken nodig, maar er zijn er ${p.count} opgegeven`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Een gesplitst beeld spotlight heeft main nodig: de index (0–2) van het vak dat bovenaan komt' : `Alleen een gesplitst beeld spotlight neemt main; haal het weg bij ${p.layout}`,
  shotsRangeEmpty: 'Het bereik is leeg na uitlijnen op frames',
  shotsRangeTooLong: (p) => `Het bereik is langer dan ${p.minutes} minuten; detecteer shots in kortere stukken`,
  shotsNoSpeakers: 'Het transcript van deze video onderscheidt nog geen twee of meer sprekers; herken eerst de sprekers',
  shotsNotSingleCamera: 'De meeste steekproefbeelden tonen niet dezelfde 2–4 gezichten, dus dit is geen enkele vaste totaalcamera',
  shotsSpeakersUnmatched: 'Kon bij geen enkele spreker vaststellen welk gezicht in beeld van hem is',
  shotsFacesUnavailable: 'Gezichtsherkenning is niet beschikbaar',
  installFootageToolSummary: (p) => `${p.tool} ${p.version} (${p.size}, ${p.license}) installeren vanaf ${p.url} om videomateriaal te verwerken`,
  footageSummary: (p) => `${p.tool}: bestanden (${p.count}) verwerken met ${p.executor} en de resultaten opslaan in ${p.dir}`,
  separateAudioSummary: (p) => `Audio (${p.count} bestanden) met ${p.model} splitsen in ${p.stems} sporen en WAV's opslaan in ${p.dir}`,
  installUpscalerSummary: (p) => `${p.tool} ${p.version} (${p.size}, ${p.license}) installeren vanaf ${p.url} om afbeeldingen op te schalen`,
  upscaleSummary: (p) => `Afbeeldingen (${p.count}) ${p.scale}× opschalen met ${p.executor} en PNG's opslaan in ${p.dir}`,
  enhanceSummary: (p) => `Afbeeldingen (${p.count}) op dezelfde grootte verbeteren met ${p.executor} en PNG's opslaan in ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: afbeeldingen (${p.count}) bewerken met ${p.executor} en PNG's opslaan in ${p.dir}`,
  imageEditDefaultModel: 'het standaard-beeldmodel',
  upscaleGenerativeSummary: (p) => `Afbeeldingen (${p.count}) naar ${p.model} sturen om ze ${p.scale}× groter opnieuw te tekenen en PNG's opslaan in ${p.dir}`,
  saveElementSummary: (p) => `${p.path} opslaan als elementsjabloon ‘${p.name}’ voor alle projecten op deze computer`,
  copyElementSummary: (p) => `Elementsjabloon ‘${p.name}’ kopiëren naar ${p.path}`,
  browserReadSummary: (p) => `Webpagina ${p.url} lezen`,
  browserReadManySummary: (p) => `${p.count} webpagina’s op ${p.hosts} lezen`,
  browserOpenSummary: (p) => `${p.url} openen in de ingebouwde browser`,
  browserActClick: (p) => `Op ${p.site} op ‘${p.target}’ klikken`,
  browserActDoubleClick: (p) => `Op ${p.site} dubbelklikken op ‘${p.target}’`,
  browserActType: (p) => `Op ${p.site} ‘${p.text}’ typen in ‘${p.target}’`,
  browserActTypeSubmit: (p) => `Op ${p.site} ‘${p.text}’ typen in ‘${p.target}’ en op Enter drukken`,
  browserActFill: (p) => `Op ${p.site} ‘${p.target}’ invullen met ‘${p.text}’`,
  browserActSelect: (p) => `Op ${p.site} ‘${p.values}’ kiezen in ‘${p.target}’`,
  browserActPress: (p) => `Op ${p.site} op ${p.key} drukken`,
  browserActPressIn: (p) => `Op ${p.site} op ${p.key} drukken in ‘${p.target}’`,
  browserActHover: (p) => `Op ${p.site} naar ‘${p.target}’ wijzen`,
  browserActScroll: (p) => `Op ${p.site} de pagina scrollen`,
  browserActNavigate: (p) => `In hetzelfde tabblad van ${p.site} naar ${p.url} gaan`,
  browserActBack: (p) => `Op ${p.site} een pagina terug`,
  browserActForward: (p) => `Op ${p.site} een pagina vooruit`,
  browserActReload: (p) => `De pagina op ${p.site} opnieuw laden`,
  browserActWait: (p) => `Op ${p.site} op de pagina wachten`,
  browserActUpload: (p) => `Op ${p.site} ${p.files} uploaden naar ‘${p.target}’`,
  browserActSends: (p) => `${p.summary}. Dit verstuurt: ${p.fields}`,
  browserActField: (p) => `${p.name}: ‘${p.value}’`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, en de bevestiging van de pagina accepteren`,
};
