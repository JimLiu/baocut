import type { RcAgentToolsMessages } from './rc-agent-tools.ts';
import { pluralForm } from '../../i18n.ts';

function exportKindLabel(kind: string): string {
  switch (kind) {
    case 'subtitles':
      return 'sottotitoli';
    case 'transcript':
      return 'trascrizione';
    case 'audio':
      return 'audio';
    case 'video':
      return 'file video';
    case 'portable':
      return 'pacchetto portatile';
    case 'project':
      return 'file del progetto';
    default:
      return kind;
  }
}

/** 从链接导入的摘要结尾：下载之后做什么。 */
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, salvando il file scaricato in ${p.dir}`;
  const recognition = `${p.language ? `, lingua ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') {
    return `, crea il video${p.name ? ` «${p.name}»` : ' (con il titolo della pagina come nome)'} e aggiungilo alla timeline${p.transcribe ? `, poi trascrivilo${recognition}${p.captions ? ' e crea un livello di sottotitoli' : ''}` : ''}`;
  }
  if (p.target === 'video') return `, importalo nel video${p.transcribe ? ' e trascrivilo' : ''}`;
  if (p.target === 'project') return `, salva in downloads/ del progetto${p.transcribe ? ' e trascrivi in TXT e SRT' : ''}`;
  if (p.target === 'download') return `, salva nella cartella Download${p.transcribe ? ' e trascrivi in TXT e SRT' : ''}`;
  if (p.target === 'folder') return `, salva in ${p.dir}${p.transcribe ? ' e trascrivi in TXT e SRT' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; usa i cookie di accesso di ${p.cookies}` : '';
}

function plural(count: number, one: string, many: string): string {
  return pluralForm('it', count, { one: `${count} ${one}`, other: `${count} ${many}` });
}

export const it: RcAgentToolsMessages = {
  instructionsNotSet: 'Le istruzioni della sessione non sono state impostate: l’ordine di assemblaggio del Runtime è errato',

  /** 列表里各项之间的分隔。 */
  listSeparator: ', ',
  /** 几段说明之间的分隔。 */
  clauseSeparator: '; ',

  createVideoSummary: (p: { name: string }) => `Crea il video «${p.name}»`,
  editsSummary: (p: { label: string; count: number; types: string }) =>
    `${p.label} (${plural(p.count, 'operazione', 'operazioni')}: ${p.types})`,
  captionsSummary: (p: { documentId: string; bilingual: boolean }) =>
    `Aggiungi un livello di sottotitoli ${p.bilingual ? 'bilingue ' : ''}per il documento ${p.documentId}`,
  /** 建立字幕层这笔修改在视频历史与撤销里的说明。 */
  captionsLabel: 'Aggiungi livello di sottotitoli',
  undoSummary: (p: { transactionId: string }) => `Annulla la modifica ${p.transactionId}`,
  undoLatestSummary: 'Annulla l’ultima modifica',
  saveVersionSummary: (p: { name: string }) => `Salva lo stato attuale come versione «${p.name}»`,
  restoreVersionSummary: (p: { version: number }) => `Torna alla versione ${p.version}`,
  restoreBeforeVersionSummary: (p: { version: number }) => `Torna a prima della versione ${p.version}`,
  deleteVideoSummary: (p: { name: string; path: string; days: number }) =>
    `Elimina il video «${p.name}» (${p.path}): spostalo nel Cestino, da cui puoi ripristinarlo nello Space per ${plural(p.days, 'giorno', 'giorni')}. I file originali dei materiali collegati restano dove sono`,
  importPackageSummary: (p: { file: string }) => `Apri il pacchetto portatile ${p.file}`,
  /** 打开便携包时给了 name、改视频名这笔修改在视频历史里的说明。 */
  renameVideoLabel: 'Rinomina video',
  putDocumentSummary: (p: { documentId: string }) => `Scrivi una nuova versione del documento ${p.documentId}`,
  newDocumentSummary: (p: { kind: string }) => `Crea un documento (${p.kind})`,
  /** 写文档这笔修改在视频历史与撤销里的说明（智能体没有给 label 时）。 */
  updateDocumentLabel: (p: { name: string }) => `Aggiorna il documento «${p.name}»`,
  newDocumentLabel: (p: { name: string }) => `Crea il documento «${p.name}»`,
  /** 新建译文没有给名字时，说明里用的名字。 */
  translationDocumentName: (p: { language: string }) => `${p.language} — traduzione`,
  importAssetSummary: (p: { name: string; place: boolean }) => `Importa il materiale ${p.name}${p.place ? ' e aggiungilo alla timeline' : ''}`,
  /** 导入素材这笔修改在视频历史与撤销里的说明。 */
  importAssetLabel: (p: { name: string; place: boolean }) => `Importa ${p.name}${p.place ? ' e aggiungilo alla timeline' : ''}`,
  openMediaSaveSummary: (p) => `Scarica «${p.title}» da ${p.source} (${p.license}) in ${p.target} (con un numero se il nome è già usato, senza sovrascrivere)`,
  openMediaDownloadSummary: (p: { title: string; source: string; license: string; place: boolean }) => `Scarica «${p.title}» da ${p.source} (${p.license}) e importalo${p.place ? ' nella timeline' : ''}`,
  sfxSummary: (p: { recipe: string; place: boolean }) => `Genera l’effetto sonoro «${p.recipe}» e importalo${p.place ? ' nella timeline' : ''}`,
  replaceCompositionSummary: (p: { name: string; clip: string }) => `Importa ${p.name} e sostituisci la clip ${p.clip} nella timeline`,
  replaceCompositionLabel: (p: { name: string }) => `Sostituisci la grafica animata con ${p.name}`,
  pruneAssetsSummary: (p) => `Rimuovi dal video il materiale non usato (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Rimuovi il materiale non usato (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Renderizza queste grafiche animate: ${p.items}` : 'Renderizza tutte le grafiche animate del video senza un rendering aggiornato'),
  assembleSummary: (p) => `Posiziona il piano di produzione sulla timeline: segmenti (${p.segments}), clip girate (${p.clips}), schede (${p.cards}), filigrane (${p.watermarks})`,
  assembleTracksLabel: 'Prepara le tracce per il piano di produzione',
  assembleRoomLabel: (p) => `Fai spazio al segmento ${p.segment}`,
  assembleRemoveLabel: (p) => `Rimuovi gli elementi obsoleti del piano (${p.count})`,
  assembleNarrationLabel: (p) => `Posiziona la narrazione (${p.count})`,
  assembleFootageLabel: (p) => `Posiziona le clip girate (${p.count})`,
  assembleWatermarkLabel: (p) => `Posiziona le filigrane (${p.count})`,
  assembleTransitionsLabel: 'Aggiungi transizioni alle clip girate',
  assembleMoveLabel: (p) => `Sposta le schede (${p.count})`,
  assembleRecordName: 'Piano di produzione',
  adoptChaptersSummary: (p) =>
    `Usa i capitoli della fonte di ${p.asset} (${p.count})${p.existing ? `, sostituendo i capitoli attuali (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Usa i capitoli della fonte',

  transcribePurpose: (p: { assetId: string }) => `Trascrivi il materiale ${p.assetId}`,
  transcribeSummary: (p: { assetId: string; provider: string | null; model: string | null }) =>
    `Trascrivi il materiale ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`,
  speechPurpose: (p: { chars: number }) => `Sintetizza voce (${plural(p.chars, 'carattere', 'caratteri')})`,
  speechSummary: (p: { chars: number; provider: string | null; voice: string | null }) =>
    `Sintetizza voce (${plural(p.chars, 'carattere', 'caratteri')}${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, voce ${p.voice}` : ''})`,
  imageInputsSpaceUnavailable: 'Il catalogo di Space non è ancora pronto, quindi non si possono indicare immagini di input come voci di Space',
  imageInputsPurpose: (p) => `Genera immagine (immagini di input: ${p.inputs}): ${p.prompt}`,
  imagePurpose: (p: { prompt: string }) => `Genera immagine: ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Genera musica: ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Genera ${p.mode === 'song' ? 'una canzone' : 'musica strumentale'}${p.seconds ? `, fino a ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`,
  imageSummary: (p: { count: number; size: string | null; provider: string | null; prompt: string }) =>
    `Genera ${plural(p.count, 'immagine', 'immagini')}${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.prompt}`,
  cancelJobSummary: (p: { jobId: string }) => `Annulla l’attività ${p.jobId}`,
  retryPipelineSummary: (p: { jobId: string; pipeline: string; attempt: number }) =>
    `Riesegui la pipeline ${p.jobId} (${p.pipeline}, tentativo ${p.attempt}) dal passaggio non riuscito`,
  saveArtifactSummary: (p: { artifactId: string; path: string }) => `Salva il risultato ${p.artifactId} come ${p.path}`,
  overwriteArtifactSummary: (p: { artifactId: string; path: string }) =>
    `Sovrascrivi il file esistente ${p.path} con il risultato ${p.artifactId}`,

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
    const intervallo =
      p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} s` : p.rangeCount !== null ? `, ${plural(p.rangeCount, 'intervallo', 'intervalli')}` : '';
    const size =
      p.width !== null && p.height !== null
        ? `, ${p.width}×${p.height}`
        : p.width !== null
          ? `, larghezza ${p.width}`
          : p.height !== null
            ? `, altezza ${p.height}`
            : '';
    const source = p.originalOnly ? ', solo audio originale' : p.dubGroupId ? `, doppiaggio ${p.dubGroupId} soltanto` : '';
    return `Esporta ${exportKindLabel(p.kind)} (${p.format}${intervallo}${size}${source})${p.fileName ? ` come ${p.fileName}` : ''}${p.overwrite ? ', sovrascrivendo il file esistente' : ''}`;
  },

  installToolSummary: (p: { tool: string; version: string; size: string; estimated: boolean; license: string; url: string; host: string }) =>
    `Installa ${p.tool} ${p.version} (${p.estimated ? `circa ${p.size}` : p.size}, ${p.license}) da ${p.url} per scaricare video da link; serve per scaricare da ${p.host}`,
  linkImportSummary: (p: { tool: string; version: string; host: string; url: string; target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; cookies: string | null }) =>
    `Scarica da ${p.host} con ${p.tool}${p.version ? ` ${p.version}` : ''}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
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
    `Consenti a BaoCut di usare ${p.tool}${p.version ? ` ${p.version}` : ''} su questo computer${p.path ? ` (${p.path})` : ''} per scaricare video dai siti web e scarica da ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,

  downloadSaveSummary: (p: { source: string; size: string; target: string }) =>
    `Copia ${p.source} (${p.size}) dalla cartella di lavoro alla cartella Download: ${p.target} (con un numero se il nome è già usato, senza sovrascrivere)`,

  grantSummary: (p: { recipients: string; items: string }) => `Condividi dati con ${p.recipients}: ${p.items}`,
  grantSummaryItem: (p: { purpose: string; maxCalls: number | null }) =>
    `${p.purpose} (${p.maxCalls === null ? 'nessun limite di chiamate' : `fino a ${plural(p.maxCalls, 'chiamata', 'chiamate')}`})`,

  testModelSummary: (p: { bundleId: string }) => `Verifica il pacchetto di modelli locali ${p.bundleId}: eseguilo dall’inizio alla fine su un campione prestabilito`,
  installModelSummary: (p: { bundleId: string; size: string; estimated: boolean; resumed: string | null; source: string; parts: string }) =>
    `Scarica il modello locale ${p.bundleId}: ${p.estimated ? `circa ${p.size} (dimensioni sconosciute, stimate)` : p.size}${p.resumed ? `, riprendendo ${p.resumed} già scaricati` : ''}, da ${p.source} (${p.parts})`,

  registerProjectSummary: (p: { path: string; name: string | null }) =>
    `Registra la cartella esistente ${p.path} come progetto${p.name ? ` (${p.name})` : ''}`,
  createProjectSummary: (p: { path: string; name: string | null }) => `Crea la cartella del progetto ${p.path}${p.name ? ` (${p.name})` : ''}`,
  adoptSessionSummary: (p: { name: string | null }) =>
    `Crea un progetto ${p.name ? `«${p.name}»` : 'con il nome del primo video'} e spostaci i video e i file di questa sessione`,
  bindSessionSummary: (p: { action: string; path: string; project: string | null }) =>
    `${p.action}, ${p.project ? `nel progetto «${p.project}» (${p.path})` : `in ${p.path} (registrata come nuovo progetto)`}; questa sessione passa a quel progetto e i video e i file della sua cartella di lavoro vengono spostati con essa`,
  adoptSessionIntoSummary: (p: { path: string; project: string | null }) =>
    `Sposta questa sessione ${p.project ? `nel progetto «${p.project}» (${p.path})` : `in ${p.path} (registrata come nuovo progetto)`}, insieme ai video e ai file della sua cartella di lavoro`,
  deriveVideoSummary: (p) => `Crea il video derivato «${p.name}» da ${p.from}–${p.to} di questo video`,
  deriveVideoLabel: (p) => `Derivato da «${p.name}»`,
  derivationDocumentName: 'Origine della derivazione',
  deriveRangeEmpty: 'L’intervallo è vuoto dopo l’allineamento ai fotogrammi',
  deriveUnsupportedItem: (p) => `L’intervallo contiene una clip che non si può copiare in un video derivato (${p.kind})`,
  deriveParentUnplaced: 'Questo video non si trova in una cartella di progetto o di sessione, quindi non si può creare un video derivato accanto',
  derivePanelsInvalid: (p) =>
    `Uno schermo diviso ${p.layout} richiede ${p.layout === 'grid' ? 'esattamente 4' : p.layout === 'spotlight' ? 'esattamente 3' : '2 o 3'} riquadri, ma ne sono stati dati ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Uno schermo diviso spotlight richiede main: l’indice (0–2) del riquadro da mettere in alto' : `Solo uno schermo diviso spotlight accetta main; toglilo dallo schermo diviso ${p.layout}`,
  shotsRangeEmpty: 'L’intervallo è vuoto dopo l’allineamento ai fotogrammi',
  shotsRangeTooLong: (p) => `L’intervallo supera i ${p.minutes} minuti: rileva le inquadrature in parti più brevi`,
  shotsNoSpeakers: 'La trascrizione di questo video non distingue ancora due o più parlanti; identifica prima i parlanti',
  shotsNotSingleCamera: 'La maggior parte dei fotogrammi campionati non mostra gli stessi 2–4 volti, quindi non è una sola camera in campo largo',
  shotsSpeakersUnmatched: 'Non è stato possibile capire quale volto inquadrato appartenga a uno dei parlanti',
  shotsFacesUnavailable: 'Il rilevamento dei volti non è disponibile',
  installFootageToolSummary: (p) => `Installa ${p.tool} ${p.version} (${p.size}, ${p.license}) da ${p.url} per elaborare i filmati`,
  footageSummary: (p) => `${p.tool}: elaborare file (${p.count}) con ${p.executor} e salvare i risultati in ${p.dir}`,
  separateAudioSummary: (p) => `Separare l’audio (${p.count} file) in ${p.stems} tracce con ${p.model} e salvare i WAV in ${p.dir}`,
  installUpscalerSummary: (p) => `Installa ${p.tool} ${p.version} (${p.size}, ${p.license}) da ${p.url} per ingrandire le immagini`,
  upscaleSummary: (p) => `Ingrandire immagini (${p.count}) ${p.scale}× con ${p.executor} e salvare i PNG in ${p.dir}`,
  enhanceSummary: (p) => `Migliorare immagini (${p.count}) alle stesse dimensioni con ${p.executor} e salvare i PNG in ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: elaborare immagini (${p.count}) con ${p.executor} e salvare i PNG in ${p.dir}`,
  imageEditDefaultModel: 'il modello di immagini predefinito',
  upscaleGenerativeSummary: (p) => `Inviare immagini (${p.count}) a ${p.model} per ridisegnarle ${p.scale}× più grandi e salvare i PNG in ${p.dir}`,
  saveElementSummary: (p) => `Salva ${p.path} come modello di elemento «${p.name}» per tutti i progetti su questo computer`,
  copyElementSummary: (p) => `Copia il modello di elemento «${p.name}» in ${p.path}`,
  browserReadSummary: (p) => `Leggere la pagina web ${p.url}`,
  browserReadManySummary: (p) => `Leggere ${p.count} pagine web su ${p.hosts}`,
  browserOpenSummary: (p) => `Aprire ${p.url} nel browser integrato`,
  browserActClick: (p) => `Fare clic su «${p.target}» su ${p.site}`,
  browserActDoubleClick: (p) => `Fare doppio clic su «${p.target}» su ${p.site}`,
  browserActType: (p) => `Scrivere «${p.text}» in «${p.target}» su ${p.site}`,
  browserActTypeSubmit: (p) => `Scrivere «${p.text}» in «${p.target}» su ${p.site} e premere Invio`,
  browserActFill: (p) => `Compilare «${p.target}» con «${p.text}» su ${p.site}`,
  browserActSelect: (p) => `Scegliere «${p.values}» in «${p.target}» su ${p.site}`,
  browserActPress: (p) => `Premere ${p.key} su ${p.site}`,
  browserActPressIn: (p) => `Premere ${p.key} in «${p.target}» su ${p.site}`,
  browserActHover: (p) => `Puntare su «${p.target}» su ${p.site}`,
  browserActScroll: (p) => `Scorrere la pagina su ${p.site}`,
  browserActNavigate: (p) => `Andare da ${p.site} a ${p.url} nella stessa scheda`,
  browserActBack: (p) => `Tornare indietro di una pagina su ${p.site}`,
  browserActForward: (p) => `Andare avanti di una pagina su ${p.site}`,
  browserActReload: (p) => `Ricaricare la pagina su ${p.site}`,
  browserActWait: (p) => `Attendere la pagina su ${p.site}`,
  browserActUpload: (p) => `Caricare ${p.files} in «${p.target}» su ${p.site}`,
  browserActSends: (p) => `${p.summary}. Questo invia: ${p.fields}`,
  browserActField: (p) => `${p.name}: «${p.value}»`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, e accettare la conferma chiesta dalla pagina`,
};
