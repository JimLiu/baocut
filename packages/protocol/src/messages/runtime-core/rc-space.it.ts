import type { RcSpaceMessages } from './rc-space.ts';
import { pluralForm } from '../../i18n.ts';

export const it: RcSpaceMessages = {
  dirUnreadable: (p) => `Impossibile leggere la cartella (${p.code})`, tooManyDirEntries: (p) => pluralForm('it', p.max, { one: `Più di ${p.max} voce nella cartella; ne vengono elencate solo alcune`, other: `Più di ${p.max} voci nella cartella; ne vengono elencate solo alcune` }), tooManyFiles: (p) => `Più di ${p.max} file; ne vengono elencati solo alcuni`,
  entryGone: 'Questa voce non è più nello Space', trashVideoUseDelete: 'Per eliminare un video, usa videos.delete', restoreVideoUseRestore: 'Per ripristinare un video eliminato, usa videos.restore', videoDeletedRestoreFirst: 'Questo video è stato eliminato. Ripristinalo prima', videoDeleted: 'Questo video è stato eliminato', notInSourceDir: 'Questa voce non è in una cartella di progetto o sessione', stillGeneratingNoFile: 'Generazione in corso; non c’è ancora un file', noReadableFile: 'Questa voce non ha un file leggibile', entryStillGeneratingNoFile: 'Questa voce è ancora in generazione; non c’è ancora un file', entryInTrash: 'Questa voce è nel Cestino. Ripristinala prima', entryKindNotAccepted: (p) => `Una voce di tipo ${p.kind} non può essere usata qui`, notVideo: 'Questa voce non è un video',
  projectNotFound: 'Il progetto non esiste', needAbsolutePath: 'Indica il percorso assoluto del file', fileNotFound: 'Il file non esiste', unrecognizedFileType: 'Impossibile riconoscere il tipo di file. Si possono aggiungere solo file video, immagini, audio, sottotitoli e documenti', projectDirNotFound: 'La cartella del progetto non esiste', hiddenDirFile: 'Non è possibile aggiungere file nelle cartelle nascoste o delle dipendenze', videoDirFile: 'I file in una cartella video appartengono al video e non possono essere aggiunti da soli', tooManySameName: 'Troppi file con lo stesso nome in imports/ del progetto',
  purgeVideoDeleteFirst: 'Elimina prima il video (videos.delete) per spostarlo nel Cestino, poi eliminalo definitivamente dal Cestino', purgeTaskRunning: 'L’attività è ancora in corso. Annullala prima (jobs.cancel)', purgeNotTrashed: 'Spostalo prima nel Cestino, poi eliminalo dal Cestino', videoSourceGone: 'L’origine di questo video non esiste più', refRunningTaskUsesVideo: (p) => `L’attività ${p.jobId} in corso sta usando questo video`, refTaskAwaitsDecision: (p) => `L’attività ${p.jobId} ha risultati in attesa della tua decisione sull’aggiunta a questo video`,
  refStrayFiles: (p) => `La cartella del video ha file non gestiti dal video (${new Intl.ListFormat('it', { style: 'long', type: 'conjunction' }).format(p.names.split('/'))}${p.total > 3 ? `, ${p.total} in totale` : ''}). Ripristina il video e spostali fuori prima di eliminare`,
  refRunningTaskUsesOutput: (p) => `L’attività ${p.jobId} in corso sta usando questo risultato`, refVideoUnreadable: (p) => `Il video ${p.dir} non è leggibile al momento (o il suo indice si sta ancora aggiornando), quindi non puoi confermare che non usi questo file`, refVideoAssetLinks: (p) => `Il materiale «${p.asset}» nel video «${p.video}» è collegato a questo file`,
  importedFileGone: 'Il file aggiunto non è più nella cartella del progetto', resultNotApplied: 'Il risultato non è stato applicato al video', taskNotFinished: 'L’attività non è terminata', outputFileGone: 'Il file del risultato non esiste più', exportedFileGone: 'Il file esportato non esiste più', labelSynthesizeSpeech: 'Voce sintetizzata', labelGenerateImage: 'Immagine generata', labelGenerateMusic: 'Musica generata', labelGenerateText: 'Testo generato',
  labelSummary: 'Riepilogo',
  labelBlog: 'Articolo del blog',
  labelTitles: 'Titoli',
  labelDescription: 'Descrizione', labelExport: 'Esportazione',
  engineUnavailable: 'Il motore video non è disponibile', continueFromTrash: 'Non è possibile continuare dalle voci del Cestino. Ripristina prima questa voce', conversationCantSee: 'Questa sessione non può vedere questa voce. Le voci di un progetto devono essere portate in una sessione dello stesso progetto', serviceUsesMcp: 'I servizi esterni accedono allo Space tramite strumenti MCP', materialTextOnly: (p) => `Si può leggere solo testo da documenti .txt e .md e sottotitoli .srt e .vtt: ${p.fileName}`, materialTooLarge: (p) => `${p.fileName} ha ${p.bytes} B, oltre il limite del materiale di ${p.limit}`, afterMaterial: (p) => `Dopo l’aggiunta del materiale: ${p.reason}`, invalidParams: 'Parametri non validi',
  relatedNotVideo: 'Solo i video mostrano video correlati',
  indexDirNested:
    'La nuova posizione e la cartella attuale dell’indice si contengono a vicenda. Scegli una cartella che non sia al suo interno né la contenga',
  indexDirNoSpace:
    'Il disco della nuova posizione non ha spazio per l’indice. Scegli un’altra cartella o ricrea l’indice lì invece di spostarlo',
  indexDirOccupied: 'Questa cartella ha già un indice semantico. Scegli una cartella vuota o ricrea l’indice lì per usare quello presente',
  indexDirMoving: 'L’indice è in fase di spostamento. Attendi che finisca',
  indexDirMoveFailed: (p: { reason: string }) => `Impossibile spostare l’indice; resta dov’era: ${p.reason}`,
  folderReadOnly: 'Si trova in una cartella indicizzata, che BaoCut legge soltanto. Non si può spostare nel cestino, eliminare né modificare',
  folderNotFound: 'La cartella non esiste',
  folderUnknown: 'Questa cartella indicizzata non è nell’elenco',
  folderInside: (p: { name: string }) => `Questa cartella è già indicizzata come parte di «${p.name}»`,
  assignVideoEntry: 'Un video non può essere inserito in un altro video',
  assignTargetGone: 'Quel video non è più in Space o è nel cestino',
};
