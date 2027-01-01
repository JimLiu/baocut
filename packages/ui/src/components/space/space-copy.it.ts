import { revealLabel } from '../../copy.ts';
import type { SpaceMessages } from './space-copy.ts';
import { pluralForm } from '@baocut/protocol';

const count = (n: number, one: string, other: string): string => pluralForm('it', n, { one: `${n} ${one}`, other: `${n} ${other}` });

export const it: SpaceMessages = {
  searchPlaceholder: 'Cerca nomi, file o parole pronunciate nei video', searchLabel: 'Cerca nello Space', openVideo: 'Apri video', viewInfo: 'Visualizza informazioni', viewInfoFiles: 'Visualizza informazioni e file', filesButton: (n: number) => count(n, 'file', 'file'), filesButtonLabel: (n: number, summary: string) => `${count(n, 'file', 'file')}: ${summary}`, filesLine: (n: number, summary: string) => `${count(n, 'file', 'file')} · ${summary}`, filesTitle: 'File', filesListLabel: 'File di questo video', viewVideo: 'Visualizza video', factFolder: 'Cartella', transcribe: { first: 'Trascrivi…', redo: 'Ritrascrivi…', retry: 'Riprova trascrizione…' }, info: 'Dettagli del video…', view: 'Visualizza', continue: 'Continua nella sessione', favorite: 'Aggiungi ai preferiti', unfavorite: 'Rimuovi dai preferiti', rename: 'Rinomina', get reveal() { return revealLabel(); }, viewTask: 'Visualizza attività', trash: 'Sposta nel Cestino', restore: 'Ripristina dal Cestino', purge: 'Elimina definitivamente', clear: 'Cancella', columnMeasure: 'Durata o dimensioni', columnStatus: 'Stato', noValue: '—', favorited: 'Nei preferiti',
  statusPicker: 'Stato', refreshMenu: 'Aggiorna', rescan: 'Scansiona di nuovo le cartelle dei progetti', rescanHint: 'Leggi di nuovo i file in ogni cartella di progetto e sessione', rebuild: 'Ricostruisci indice', rebuildHint: 'Scarta il catalogo derivato e l’indice dei contenuti e ricostruiscili; preferiti, nomi visualizzati e Cestino vengono conservati', scanning: 'Scansione delle cartelle dei progetti', rebuilt: (entries: number, pending: number) => pending > 0 ? `Indice ricostruito · ${count(entries, 'elemento', 'elementi')} · indice dei contenuti per ${count(pending, 'video', 'video')} ancora in aggiornamento in background` : `Indice ricostruito · ${count(entries, 'elemento', 'elementi')}`,
  newLabel: 'Nuovo', newBlank: 'Nuovo video vuoto', newBlankHint: 'Un video vuoto 16:9 che si apre subito, senza trascrizione o coda', newFromFile: 'Nuovo video da file', newFromFileHint: 'Video e audio vanno al campo di messaggio nella Home, così puoi indicare cosa farne; le immagini vanno direttamente sulla timeline', newFromPackage: 'Nuovo video da pacchetto portatile', newFromPackageHint: 'Un .baocut esportato altrove, con tutti i suoi materiali inclusi', pickPackageTitle: 'Scegli un pacchetto portatile', pickPackageButton: 'Apri', pickPackageFilter: 'Pacchetto portatile BaoCut', openPackage: 'Apri come nuovo video', packageBlocked: (reason: string) => `Apri come nuovo video: ${reason}`, packageOpening: (name: string) => `Apertura di «${name}»…`, packageOpened: (name: string) => `«${name}» aperto come nuovo video`, importAssets: 'Importa materiali', importAssetsHint: 'Registra i file come materiali del progetto; i file esterni al progetto vengono copiati in imports/', whichProject: 'Quale progetto', noProject: 'Apri prima una cartella di progetto nella Home', pickNotMedia: 'Non è un file video, audio o immagine', createdFromFile: (name: string) => `Video «${name}» creato e materiale posizionato`, createdEmpty: (reason: string) => `Il video è stato creato, ma il materiale non è stato posizionato: ${reason}`,
  importTitle: 'Importa materiali', importProject: 'Importa nel progetto', importHint: 'Scegli video, audio o immagini. I file nella cartella del progetto vengono registrati dove si trovano; i file esterni vengono copiati in imports/ del progetto e gli originali restano dove sono. Non viene aggiunto nulla ad alcun video.', importPick: 'Scegli file…', importNoProject: 'Nessun progetto: apri prima una cartella di progetto nella Home.', importing: 'Importazione',
  factSource: 'Origine', factFile: 'File', factMeasure: 'Durata o dimensioni', factSize: 'Dimensioni', factStatus: 'Stato', factActivity: 'Ultima attività', factConversation: 'Sessione di origine', factGenerated: 'Generato', factVersion: 'Versione', factNote: 'Nota', viewConversation: 'Visualizza sessione di origine', close: 'Chiudi', editBlocked: (reason: string) => `Modifica di nuovo: ${reason}`, version: (frozen: string, current: string | null) => current && current !== frozen ? `Versione del video ${frozen}; il video ora è ${current}` : `Versione del video ${frozen}`, missingTitle: 'Impossibile trovare questo file', missingFile: 'File non trovato', missingBody: 'L’elemento è ancora qui. Il suo stato si ripristina quando il file torna disponibile.', failedTitle: 'Generazione non riuscita', failedBody: 'Non è stato prodotto alcun file. Vedi il motivo e riprova nella pagina Attività in background, oppure cancellalo se non ti serve.', changedTitle: 'Il video di origine è cambiato', changedBody: 'Questo risultato corrisponde a una versione precedente del video. Funziona ancora, ma non riflette più il video attuale.', reexport: 'Esporta di nuovo dal video di origine', inIndexFolder: (folder: string | null) => (folder ? `Nella cartella indicizzata «${folder}», in sola lettura: BaoCut non modifica, sposta né elimina questo file.` : 'In una cartella indicizzata, sola lettura: BaoCut non modifica, sposta né elimina questo file.'), capability: { synthesizeSpeech: 'Doppiaggio', generateImage: 'Genera immagine', generateMusic: 'Genera musica', generateText: 'Genera testo', export: 'Esporta', 'videos-derive': 'Dividi in video brevi' },
  trashed: (name: string) => `Spostato nel Cestino · ${name}`, undo: 'Annulla', restored: (name: string) => `Ripristinato · ${name}`, purged: (name: string) => `Eliminato definitivamente · ${name}`, cleared: (name: string) => `Cancellato · ${name}`, renamed: 'Rinominato', continued: (created: boolean, name: string, title: string) => created ? `Nuova sessione avviata con «${name}» allegato: scrivi cosa fare, poi invia` : `Di nuovo in «${title}» con «${name}» allegato: scrivi cosa fare, poi invia`, sourceGone: 'Il video di origine non si trova attualmente in alcuna cartella di progetto o sessione, quindi non può essere aperto', failed: (what: string, reason: string) => `${what}: operazione non riuscita: ${reason}`,
  trashVideoTitle: 'Eliminare questo video?', trashVideoBody: 'L’intera cartella del video viene spostata nel Cestino del progetto e può essere ripristinata. I materiali originali collegati restano dove sono.', trashVideoRelated: (n: number) => pluralForm('it', n, { one: `${n} elemento esportato o generato da questo video resterà nello Space e non verrà eliminato insieme al video:`, other: `${n} elementi esportati o generati da questo video resteranno nello Space e non verranno eliminati insieme al video:` }), trashVideoConfirm: 'Elimina video',
  purgeTitle: 'Eliminare definitivamente?', purgeBody: (name: string) => `«${name}» verrà eliminato dal disco e non potrà essere ripristinato. Se un video o un’attività in corso lo usa ancora, non verrà eliminato nulla e vedrai cosa lo usa.`, purgeVideoBody: (name: string) => `L’intera cartella del video «${name}» verrà eliminata dal disco e non potrà essere ripristinata. I materiali originali collegati restano invariati.`, purgeConfirm: 'Elimina definitivamente', blockedTitle: 'Impossibile eliminare al momento', blockedBody: (name: string) => `«${name}» è ancora in uso, quindi non è stato eliminato nulla:`, gotIt: 'Capito', renameTitle: 'Rinomina', renameLabel: 'Nome visualizzato', renameHint: (fileName: string) => `Cambia solo il nome mostrato nello Space; il file resta invariato. Lascia vuoto per tornare a «${fileName}».`, save: 'Salva', changedDialogTitle: 'Il video di origine è cambiato', changedDialogBody: (frozen: string | null, current: string | null) => `Questo risultato corrisponde alla versione del video ${frozen ?? '(sconosciuta)'}; il video ora è ${current ?? '(sconosciuta)'}. Verrà aperta la copia di lavoro attuale.`, changedOpenCurrent: 'Apri copia di lavoro attuale', changedFromFrozen: 'Continua da quella versione', changedFromFrozenReason: 'Non è ancora possibile continuare dalla versione da cui è stata creata questa esportazione (il Runtime non ha un comando per tornare a una versione). Puoi aprire la copia di lavoro attuale e visualizzare quella versione in Cronologia.',
  hitsTitle: 'Parole nei video', hitsCount: (n: number) => count(n, 'corrispondenza', 'corrispondenze'), hitsSearching: 'Ricerca nell’indice dei contenuti', hitsNone: 'Nessuna corrispondenza nelle parole dei video', hitsError: (reason: string) => `Impossibile cercare nell’indice dei contenuti: ${reason}`, hitUnopenable: 'Questo video non si trova attualmente in alcuna cartella di progetto o sessione, oppure è nel Cestino, quindi non può essere aperto', hitSourceClock: 'Si trova in un materiale, anziché sulla timeline: apri il video e cercalo', hitStale: 'Il video è cambiato dopo l’indicizzazione, quindi la posizione potrebbe essere imprecisa', hitsGrouped: (n: number, videos: number) => `${count(n, 'corrispondenza', 'corrispondenze')} · ${count(videos, 'video', 'video')}`, hitKind: 'Tipo di documento', hitKindAll: 'Tutti i tipi', hitSpeaker: 'Parlante', hitSpeakerAll: 'Tutti i parlanti', hitSpeakerNone: 'Nessuna di queste corrispondenze ha un parlante', hitsNoneFiltered: 'Nessuna corrispondenza per questo tipo o parlante. Provane un altro.', hitsMore: (n: number) => `Mostra altri ${n}`,
  cancel: 'Annulla', openForEdit: 'Apri per modificare', newVideo: 'Nuovo video', revealUnavailable: 'Questo file non si trova in alcuna cartella di progetto o sessione, quindi non c’è una posizione da mostrare', sidebarLabel: 'Categorie dello Space', kindsHeader: 'Categorie', mineHeader: 'Organizza', sidebarNote: 'Lo Space mostra video, materiali e risultati di tutti i tuoi progetti. I file restano nelle cartelle dei rispettivi progetti. I file esportati o generati da un video sono raggruppati con il video; sfoglia per tipo per vederli uno per uno.', all: 'Tutti', emptyFiltered: 'Nessun elemento corrispondente', emptyTrash: 'Il Cestino è vuoto', emptyFavorite: 'Nessun preferito', emptyAll: 'Nessun elemento', emptyCategory: (label: string) => `Nessun elemento in ${label}`, emptyFilteredBody: 'Prova altre parole chiave, oppure cancella i filtri di progetto e stato.', namesTitle: 'Nomi e file', emptyNames: (query: string, filters: boolean) => `Nessun nome o file contiene «${query}»${filters ? ' con i filtri di progetto e stato attuali' : ''}.`, emptyTrashBody: 'Gli elementi che sposti nel Cestino appaiono qui. Puoi ripristinarli o eliminarli definitivamente.', emptyBody: 'Chiedi all’agente in una sessione e i suoi risultati appariranno qui. Puoi anche importare materiali da «Nuovo», oppure aprire una cartella esistente nella Home.', projectPicker: 'Progetto', allProjects: 'Tutti i progetti', sortPicker: 'Ordina', viewPicker: 'Vista', viewGrid: 'Griglia', viewList: 'Elenco', issueTruncated: (detail: string) => `Troppi file, ne sono stati elencati solo alcuni: ${detail}`, issueUnreadable: (detail: string) => `Impossibile leggere: ${detail}`, preparing: 'Preparazione dello Space…', preparingBody: 'La prima volta occorre scansionare le cartelle dei progetti. Ci vuole un momento.', createIn: (project: string, hint: string) => `In «${project}» · ${hint}`, whichProjectFor: (label: string) => `${label}: quale progetto`, entryActions: (name: string) => `Azioni per «${name}»`, entriesLabel: 'Elementi dello Space', columnName: 'Nome', columnKind: 'Tipo', columnSource: 'Origine', columnActivity: 'Ultima attività', columnMenu: 'Azioni', relatedMore: (n: number) => `…${n} in totale`, importSummaryIn: (text: string, project: string) => `${text} (${project})`, activityAt: (ago: string, at: string) => `${ago} (${at})`, withReason: (reason: string, body: string) => `${reason}. ${body}`,
  shortsCount: (n: number) => (n === 1 ? '1 short' : `${n} short`),
  shortsView: 'Vedi gli short tagliati',
  shortsTitle: 'Short tagliati da questo video',
  shortsInList: 'Visualizza nell’elenco',
  shortsMore: (n: number) => (n === 1 ? 'Altro 1 short. Visualizzali tutti nell’elenco.' : `Altri ${n} short. Visualizzali tutti nell’elenco.`),
  relatedTitle: 'Video con contenuti simili',
  relatedEmpty: 'Nessun altro video parla di argomenti simili',
  relatedNoNames: 'Nessun video con nome simile',
  relatedShared: (word: string) => `Entrambi i nomi contengono «${word}»`,
  shortsSpan: (from: string, to: string) => `Originale ${from}–${to}`,
  viewSourceVideo: 'Visualizza video di origine',
  shortsFilter: (name: string) => `Short tagliati da «${name}»`,
  shortsFilterClear: 'Rimuovi filtro',
  trashVideoShorts: (n: number) => (n === 1 ? 'C’è 1 video derivato; resta a sé.' : `Ci sono ${n} video derivati; ognuno resta a sé.`),
  searchMode: 'Cerca per',
  modeHybrid: 'Significato e testo',
  modeLexical: 'Testo esatto',
  channelsLabel: 'Canali',
  channelSpeech: 'Parlato',
  channelVisual: 'Immagini',
  channelAudio: 'Suoni',
  byBoth: 'Corrispondono parole e significato',
  byLexical: 'Corrispondono le parole',
  bySemantic: 'Significato simile; queste parole non compaiono',
  byWeak: 'Attinenza debole; queste parole non compaiono',
  whySaid: (words: readonly string[]) => `Dice ${words.map((w) => `«${w}»`).join(', ')}`,
  whySaidMeaning: (words: readonly string[]) => `Dice ${words.map((w) => `«${w}»`).join(', ')} e il senso corrisponde`,
  momentWhy: (why: string) => `Perché corrisponde: ${why}`,
  momentPlay: 'Riproduci questo tratto',
  momentLoading: 'Caricamento di questo momento',
  momentPause: 'Pausa',
  momentOpen: 'Apri nella timeline',
  momentClose: 'Chiudi',
  momentNoClip: 'In questo momento non ci sono immagini da riprodurre. Aprilo nella timeline per vederlo.',
  momentFailed: (text: string) => `Impossibile caricare questo momento: ${text}`,
  hitsWeakShow: (n: number) => `Mostra quelli con attinenza debole (${n})`,
  hitsWeakHide: 'Nascondi quelli con attinenza debole',
  hitNotInTimeline: 'Questa frase è stata tagliata dalla timeline: il video si apre senza spostare la testina',
  hitGone: 'Questa frase non è più nel video',
  hitWrite: 'Usa per scrivere',
  hitHandoverDraft: (name: string, at: string, text: string) => `Guarda questa frase di «${name}» a ${at}: «${text}»`,
  hitWriting: (tool: string, query: string) => `${tool}: materiale scelto per argomento «${query}»`,
  hitAsk: 'Rispondi a questa domanda',
  hitAskHint: 'La passa all’Agent: cerca nei tuoi video e cita ogni punto con un minutaggio cliccabile',
  hitAskDraft: (question: string, where: 'project' | 'unfiled' | 'all') =>
    where === 'project'
      ? `Rispondi in base ai video di questo progetto: ${question}`
      : where === 'unfiled'
        ? `Rispondi in base ai miei video senza progetto: ${question}`
        : `Rispondi in base ai miei video: ${question}`,
  hitsNoneSemantic: 'Niente di quanto detto nei video riguarda questo. Prova con altre parole.',
  // 画面通道
  hitsTitleBoth: 'Detto o visto nei video',
  hitsTitleVisual: 'Visto nei video e nelle immagini',
  hitsNoneVisual: 'Niente di quanto detto o visto corrisponde. Prova con altre parole.',
  soundsLater: 'I suoni non sono ancora indicizzati in questa versione',
  visualBlocked: (block: 'model' | 'off' | 'lexical') =>
    block === 'model'
      ? 'Immagini: nessun modello semantico locale installato'
      : block === 'off'
        ? 'Immagini: l’indice delle immagini è disattivato. Attivalo in Impostazioni › Indice semantico'
        : 'Immagini: cerca solo per significato, quindi Testo esatto non le cerca',
  framesTitle: 'Immagini',
  frameWhy: 'Immagini · significato simile',
  frameWhyWeak: 'Immagini · attinenza debole',
  frameInFolder: (folder: string | null) => (folder ? `Cartella indicizzata «${folder}» · sola lettura` : 'In una cartella indicizzata · sola lettura'),
  frameCut: 'Tagliato dalla timeline',
  frameView: 'Visualizza in Space',
  frameNotInTimeline: 'Questo momento è stato tagliato dalla timeline: il video si apre senza spostare la testina',
  frameGone: 'Questa immagine non è più nel video',
  frameHandoverDraft: (name: string, at: string | null) =>
    at === null ? `Guarda questa immagine: «${name}»` : `Guarda questa immagine di «${name}» a ${at}`,
};
