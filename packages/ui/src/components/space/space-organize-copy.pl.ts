import { pluralForm } from '@baocut/protocol';
import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

const plural = (n: number, one: string, few: string, many: string) => pluralForm('pl', n, { one, few, many, other: few });
const items = (n: number) => `${n} ${plural(n, 'element', 'elementy', 'elementów')}`;

export const pl: SpaceOrganizeMessages = {
  // Pasek narzędzi
  groupPicker: 'Grupowanie',
  groupByVideo: 'Grupuj według wideo',
  groupNone: 'Nie grupuj',
  emptyTrash: 'Opróżnij kosz…',

  // Pasek zaznaczenia nad listą
  selectAll: 'Zaznacz wszystko',
  selected: (count) => `Zaznaczono: ${count}`,
  total: (size) => `Razem ${size}`,
  expandAll: 'Rozwiń wszystko',
  collapseAll: 'Zwiń wszystko',
  selectItem: (name) => `Zaznacz „${name}”`,
  expand: (name) => `Rozwiń „${name}”`,
  collapse: (name) => `Zwiń „${name}”`,

  // Menu grupy
  viewGroup: 'Zobacz tę grupę',
  assign: 'Przypisz do wideo…',
  assignHint: 'Trzymaj go razem z wideo w Space. Plik zostaje na miejscu.',
  assignAll: 'Przypisz wszystko do wideo…',
  cleanup: 'Wyczyść…',
  cleanupHint: 'Wybierz, co przenieść do kosza',
  trashGroup: 'Przenieś grupę do kosza',
  trashGroupVideo: (count) => `Wideo i jego ${count}`,
  restoreGroup: 'Przywróć grupę',
  purgeMore: 'Usuń trwale…',
  select: 'Zaznacz',
  deselect: 'Odznacz',

  // Przycisk na kartach siatki
  itemsButton: (n) => items(n),
  groupButtonLabel: (count, summary) => (summary ? `Zobacz tę grupę: ${count}, ${summary}` : `Zobacz tę grupę: ${count}`),
  groupSize: (size) => `Razem ${size}`,
  groupSizeTitle: (size) => `Ta grupa zajmuje ${size}`,
  columnSize: 'Rozmiar',

  // Pasek akcji po zaznaczeniu
  favorite: 'Dodaj do ulubionych',
  unfavorite: 'Usuń z ulubionych',
  trash: 'Przenieś do kosza',
  restore: 'Przywróć',

  // Strona grupy
  location: 'Lokalizacja',
  searchGroup: 'Szukaj w tej grupie',
  openVideo: 'Otwórz wideo',
  emptyGroup: 'Brak plików w tej grupie',
  emptyGroupBody: 'Tutaj trafiają pliki wyeksportowane lub wygenerowane z tego wideo.',
  emptyLoose: 'Każdy plik należy do wideo',
  emptyLooseBody: 'Wyniki narzędzi i luźne pliki projektów pojawiają się tutaj i możesz je przypisać do wideo.',

  // Powiadomienia
  trashedMany: (count) => `Przeniesiono do kosza: ${count}`,
  trashedGroup: (name) => `Przeniesiono „${name}” do kosza`,
  notMoved: (text, n, reason) => `${text}. Nie przeniesiono: ${items(n)} (${reason})`,
  cannotTrash: (name, reason) => `Nie można przenieść „${name}” do kosza: ${reason}`,
  restoredMany: (count) => `Przywrócono: ${count}`,
  restoredGroup: (name) => `Przywrócono „${name}”`,
  favoritedMany: (count) => `Dodano do ulubionych: ${count}`,
  unfavoritedMany: (count) => `Usunięto z ulubionych: ${count}`,
  assigned: (count, name) => `Przypisano do wideo „${name}”: ${count}`,
  purgedMany: (count, size) => (size ? `Usunięto trwale: ${count}, zwolniono ${size}` : `Usunięto trwale: ${count}`),
  keptInTrash: (n) => `Nadal używane i pozostawione w koszu: ${items(n)}`,
  someFailed: (n, reason) => `Nie udało się zmienić: ${items(n)} (${reason})`,

  // Czyszczenie grupy
  cleanupTitle: (name) => `Wyczyść „${name}”`,
  cleanupBody: 'Wybierz, co przenieść do kosza. Dopóki nie zostanie usunięte trwale, możesz to przywrócić z kosza.',
  cleanupSelf: 'Samo wideo',
  cleanupSelfDesc: 'Oś czasu, transkrypcja i wersje',
  cleanupShorts: (n) => `Krótkie wideo z niego (${n})`,
  cleanupShortsFiles: (count) => `Razem z plikami: ${count}`,
  cleanupShortsAlone: 'Każde jest osobnym wideo',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Połączone pliki źródłowe zostają na miejscu.',
  cleanupBlocked: (n) => `Nie można przenieść do kosza: ${items(n)}`,
  cleanupSum: (count, size) => (size ? `Do kosza: ${count} · ${size}` : `Do kosza: ${count}`),
  cleanupNone: 'Nic nie zaznaczono',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Przypisywanie do wideo
  assignTitle: 'Przypisz do wideo',
  assignLabel: (count) => `Przypisywane: ${count}`,
  assignSame: 'Ten sam projekt',
  assignOther: 'Inne projekty',
  assignVideos: 'Wideo',
  assignCurrent: 'Już w tym wideo',
  assignNoProject: 'Poza projektem',
  assignNone: 'Nie ma jeszcze wideo, do którego można je przypisać. Najpierw utwórz wideo.',
  assignNote: 'Pliki zostają na miejscu. Odtąd Space trzyma je razem z tym wideo, a w dowolnym momencie możesz je przypisać do innego wideo.',
  assignConfirm: 'Przypisz do wideo',

  // Trwałe usuwanie i opróżnianie kosza
  purgeTitle: 'Usuń trwale',
  emptyTrashTitle: 'Opróżnij kosz',
  purgeBody: (count, size) =>
    size ? `Usunąć trwale: ${count}, zwolni się ${size}. Tej operacji nie można cofnąć.` : `Usunąć trwale: ${count}. Tej operacji nie można cofnąć.`,
  purgeNote: 'Pliki nadal używane przez inne wideo, szablon lub uruchomione zadanie zostają w koszu. Połączone pliki źródłowe zostają na miejscu.',
  purgeConfirm: 'Usuń trwale',

  // Zajęte miejsce na dole paska bocznego
  storage: 'Miejsce',
  storageBiggest: (name, size) => `Największe: ${name} · ${size}`,
  storageTrash: (size) => `Kosz zajmuje ${size}`,
  sortBySize: 'Sortuj według rozmiaru',

  issuesMore: (first, more) => `${first} i ${more} więcej`,
};
