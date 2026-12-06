import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

export const nl: SpaceOrganizeMessages = {
  // Werkbalk
  groupPicker: 'Groeperen',
  groupByVideo: 'Groeperen op video',
  groupNone: 'Niet groeperen',
  emptyTrash: 'Prullenmand legen…',

  // Selectiebalk boven de lijst
  selectAll: 'Alles selecteren',
  selected: (count) => `Geselecteerd: ${count}`,
  total: (size) => `${size} in totaal`,
  expandAll: 'Alles uitklappen',
  collapseAll: 'Alles invouwen',
  selectItem: (name) => `‘${name}’ selecteren`,
  expand: (name) => `‘${name}’ uitklappen`,
  collapse: (name) => `‘${name}’ invouwen`,

  // Groepsmenu
  viewGroup: 'Deze groep bekijken',
  assign: 'In een video plaatsen…',
  assignHint: 'Bewaar het bij een video in Space. Het bestand blijft waar het is.',
  assignAll: 'Alles in een video plaatsen…',
  cleanup: 'Opruimen…',
  cleanupHint: 'Kies wat naar de Prullenmand gaat',
  trashGroup: 'Groep naar de Prullenmand verplaatsen',
  trashGroupVideo: (count) => `De video en bijbehorende ${count}`,
  restoreGroup: 'Groep herstellen',
  purgeMore: 'Permanent verwijderen…',
  select: 'Selecteren',
  deselect: 'Deselecteren',

  // Knop op rasterkaarten
  itemsButton: (n) => (n === 1 ? '1 item' : `${n} items`),
  groupButtonLabel: (count, summary) => (summary ? `Deze groep bekijken: ${count}, ${summary}` : `Deze groep bekijken: ${count}`),
  groupSize: (size) => `${size} in totaal`,
  groupSizeTitle: (size) => `Deze groep gebruikt ${size}`,
  columnSize: 'Grootte',

  // Actiebalk na selectie
  favorite: 'Favoriet maken',
  unfavorite: 'Uit favorieten verwijderen',
  trash: 'Naar prullenmand verplaatsen',
  restore: 'Herstellen',

  // Groepspagina
  location: 'Locatie',
  searchGroup: 'Deze groep doorzoeken',
  openVideo: 'Video openen',
  emptyGroup: 'Geen bestanden in deze groep',
  emptyGroupBody: 'Bestanden die uit de video zijn geëxporteerd of gegenereerd, staan hier.',
  emptyLoose: 'Elk bestand zit in een video',
  emptyLooseBody: 'Resultaten van tools en losse projectbestanden verschijnen hier en je kunt ze in een video plaatsen.',

  // Meldingen
  trashedMany: (count) => `${count} naar de Prullenmand verplaatst`,
  trashedGroup: (name) => `‘${name}’ naar de Prullenmand verplaatst`,
  notMoved: (text, n, reason) => `${text}. ${n === 1 ? '1 item is' : `${n} items zijn`} niet verplaatst: ${reason}`,
  cannotTrash: (name, reason) => `‘${name}’ kan niet naar de Prullenmand worden verplaatst: ${reason}`,
  restoredMany: (count) => `${count} hersteld`,
  restoredGroup: (name) => `‘${name}’ hersteld`,
  favoritedMany: (count) => `${count} aan Favorieten toegevoegd`,
  unfavoritedMany: (count) => `${count} uit Favorieten verwijderd`,
  assigned: (count, name) => `${count} in ‘${name}’ geplaatst`,
  purgedMany: (count, size) => (size ? `${count} permanent verwijderd en ${size} vrijgemaakt` : `${count} permanent verwijderd`),
  keptInTrash: (n) => (n === 1 ? '1 item is nog in gebruik en bleef in de Prullenmand' : `${n} items zijn nog in gebruik en bleven in de Prullenmand`),
  someFailed: (n, reason) => (n === 1 ? `1 item kon niet worden gewijzigd: ${reason}` : `${n} items konden niet worden gewijzigd: ${reason}`),

  // Een groep opruimen
  cleanupTitle: (name) => `‘${name}’ opruimen`,
  cleanupBody: 'Kies wat naar de Prullenmand gaat. Je kunt het uit de Prullenmand herstellen totdat het permanent is verwijderd.',
  cleanupSelf: 'De video zelf',
  cleanupSelfDesc: 'Tijdlijn, transcriptie en versies',
  cleanupShorts: (n) => `Shorts uit deze video (${n})`,
  cleanupShortsFiles: (count) => `Met hun ${count}`,
  cleanupShortsAlone: 'Elke short is een aparte video',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Gekoppelde bronbestanden blijven waar ze zijn.',
  cleanupBlocked: (n) => (n === 1 ? '1 item kan niet naar de Prullenmand worden verplaatst' : `${n} items kunnen niet naar de Prullenmand worden verplaatst`),
  cleanupSum: (count, size) => (size ? `Naar de Prullenmand: ${count} · ${size}` : `Naar de Prullenmand: ${count}`),
  cleanupNone: 'Niets geselecteerd',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // In een video plaatsen
  assignTitle: 'In een video plaatsen',
  assignLabel: (count) => `Plaats ${count} in`,
  assignSame: 'Hetzelfde project',
  assignOther: 'Andere projecten',
  assignVideos: 'Video’s',
  assignCurrent: 'Zit al in deze video',
  assignNoProject: 'Niet in een project',
  assignNone: 'Er is nog geen video om ze in te plaatsen. Maak eerst een video.',
  assignNote: 'De bestanden blijven waar ze zijn. Space bewaart ze voortaan bij deze video en je kunt ze op elk moment in een andere video plaatsen.',
  assignConfirm: 'In video plaatsen',

  // Permanent verwijderen en de Prullenmand legen
  purgeTitle: 'Permanent verwijderen',
  emptyTrashTitle: 'Prullenmand legen',
  purgeBody: (count, size) =>
    size ? `${count} permanent verwijderen en ${size} vrijmaken. Dit kan niet ongedaan worden gemaakt.` : `${count} permanent verwijderen. Dit kan niet ongedaan worden gemaakt.`,
  purgeNote: 'Bestanden die nog door een andere video, een sjabloon of een lopende taak worden gebruikt, blijven in de Prullenmand. Gekoppelde bronbestanden blijven waar ze zijn.',
  purgeConfirm: 'Permanent verwijderen',

  // Opslag onderaan de zijbalk
  storage: 'Opslag',
  storageBiggest: (name, size) => `Grootste: ${name} · ${size}`,
  storageTrash: (size) => `Prullenmand gebruikt ${size}`,
  sortBySize: 'Sorteren op grootte',

  issuesMore: (first, more) => `${first} en nog ${more}`,
};
