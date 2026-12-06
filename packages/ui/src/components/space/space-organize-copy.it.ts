import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

export const it: SpaceOrganizeMessages = {
  // Barra degli strumenti
  groupPicker: 'Raggruppamento',
  groupByVideo: 'Raggruppa per video',
  groupNone: 'Non raggruppare',
  emptyTrash: 'Svuota il Cestino…',

  // Barra di selezione sopra l’elenco
  selectAll: 'Seleziona tutto',
  selected: (count) => `Selezionati: ${count}`,
  total: (size) => `${size} in totale`,
  expandAll: 'Espandi tutto',
  collapseAll: 'Comprimi tutto',
  selectItem: (name) => `Seleziona «${name}»`,
  expand: (name) => `Espandi «${name}»`,
  collapse: (name) => `Comprimi «${name}»`,

  // Menu del gruppo
  viewGroup: 'Visualizza questo gruppo',
  assign: 'Inserisci in un video…',
  assignHint: 'Tienilo insieme a un video in Space. Il file resta dov’è.',
  assignAll: 'Inserisci tutto in un video…',
  cleanup: 'Pulisci…',
  cleanupHint: 'Scegli cosa spostare nel Cestino',
  trashGroup: 'Sposta il gruppo nel Cestino',
  trashGroupVideo: (count) => `Il video e i suoi ${count}`,
  restoreGroup: 'Ripristina il gruppo',
  purgeMore: 'Elimina definitivamente…',
  select: 'Seleziona',
  deselect: 'Deseleziona',

  // Pulsante sulle schede della griglia
  itemsButton: (n) => (n === 1 ? '1 elemento' : `${n} elementi`),
  groupButtonLabel: (count, summary) => (summary ? `Visualizza questo gruppo: ${count}, ${summary}` : `Visualizza questo gruppo: ${count}`),
  groupSize: (size) => `${size} in totale`,
  groupSizeTitle: (size) => `Questo gruppo occupa ${size}`,
  columnSize: 'Dimensione',

  // Barra delle azioni dopo la selezione
  favorite: 'Aggiungi ai preferiti',
  unfavorite: 'Rimuovi dai preferiti',
  trash: 'Sposta nel Cestino',
  restore: 'Ripristina',

  // Pagina di un gruppo
  location: 'Posizione',
  searchGroup: 'Cerca in questo gruppo',
  openVideo: 'Apri video',
  emptyGroup: 'Nessun file in questo gruppo',
  emptyGroupBody: 'I file esportati o generati dal video vengono conservati qui.',
  emptyLoose: 'Ogni file è in un video',
  emptyLooseBody: 'I risultati degli strumenti e i file sciolti dei progetti compaiono qui e puoi inserirli in un video.',

  // Avvisi
  trashedMany: (count) => `Spostati nel Cestino: ${count}`,
  trashedGroup: (name) => `«${name}» spostato nel Cestino`,
  notMoved: (text, n, reason) => `${text}. ${n === 1 ? '1 elemento non è stato spostato' : `${n} elementi non sono stati spostati`}: ${reason}`,
  cannotTrash: (name, reason) => `Impossibile spostare «${name}» nel Cestino: ${reason}`,
  restoredMany: (count) => `Ripristinati: ${count}`,
  restoredGroup: (name) => `«${name}» ripristinato`,
  favoritedMany: (count) => `Aggiunti ai Preferiti: ${count}`,
  unfavoritedMany: (count) => `Rimossi dai Preferiti: ${count}`,
  assigned: (count, name) => `Inseriti in «${name}»: ${count}`,
  purgedMany: (count, size) => (size ? `Eliminati definitivamente: ${count}, liberati ${size}` : `Eliminati definitivamente: ${count}`),
  keptInTrash: (n) => (n === 1 ? '1 elemento è ancora in uso ed è rimasto nel Cestino' : `${n} elementi sono ancora in uso e sono rimasti nel Cestino`),
  someFailed: (n, reason) => (n === 1 ? `1 elemento non ha potuto essere modificato: ${reason}` : `${n} elementi non hanno potuto essere modificati: ${reason}`),

  // Pulire un gruppo
  cleanupTitle: (name) => `Pulisci «${name}»`,
  cleanupBody: 'Scegli cosa spostare nel Cestino. Puoi ripristinarlo dal Cestino finché non viene eliminato definitivamente.',
  cleanupSelf: 'Il video stesso',
  cleanupSelfDesc: 'Timeline, trascrizione e versioni',
  cleanupShorts: (n) => `Short ricavati da esso (${n})`,
  cleanupShortsFiles: (count) => `Con i loro ${count}`,
  cleanupShortsAlone: 'Ognuno è un video a sé',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'I file di origine collegati restano dove sono.',
  cleanupBlocked: (n) => (n === 1 ? '1 elemento non può essere spostato nel Cestino' : `${n} elementi non possono essere spostati nel Cestino`),
  cleanupSum: (count, size) => (size ? `Da spostare nel Cestino: ${count} · ${size}` : `Da spostare nel Cestino: ${count}`),
  cleanupNone: 'Nessuna selezione',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Inserire in un video
  assignTitle: 'Inserisci in un video',
  assignLabel: (count) => `Inserisci ${count} in`,
  assignSame: 'Stesso progetto',
  assignOther: 'Altri progetti',
  assignVideos: 'Video',
  assignCurrent: 'Già in questo video',
  assignNoProject: 'Non in un progetto',
  assignNone: 'Non c’è ancora un video in cui inserirli. Crea prima un video.',
  assignNote: 'I file restano dove sono. D’ora in poi Space li tiene insieme a questo video e puoi inserirli in un altro video in qualsiasi momento.',
  assignConfirm: 'Inserisci nel video',

  // Eliminazione definitiva e svuotamento del Cestino
  purgeTitle: 'Elimina definitivamente',
  emptyTrashTitle: 'Svuota il Cestino',
  purgeBody: (count, size) =>
    size ? `Eliminare definitivamente ${count} e liberare ${size}. L’operazione non può essere annullata.` : `Eliminare definitivamente ${count}. L’operazione non può essere annullata.`,
  purgeNote: 'I file ancora usati da un altro video, da un template o da un’attività in corso restano nel Cestino. I file di origine collegati restano dove sono.',
  purgeConfirm: 'Elimina definitivamente',

  // Spazio occupato, in fondo alla barra laterale
  storage: 'Spazio occupato',
  storageBiggest: (name, size) => `Più grande: ${name} · ${size}`,
  storageTrash: (size) => `Il Cestino occupa ${size}`,
  sortBySize: 'Ordina per dimensione',

  issuesMore: (first, more) => `${first} e altri ${more}`,
};
