import type { ArtifactsMessages } from './artifacts-copy.ts';

export const pl: ArtifactsMessages = {
  kind: 'Artefakt',
  opening: 'Otwieranie artefaktu…',
  unavailable: 'Artefakty są teraz niedostępne.',
  openFailed: 'Nie udało się otworzyć tego artefaktu.',
  retry: 'Spróbuj ponownie',
  openInBrowser: 'Otwórz w przeglądarce',
  stale: 'Ta strona utraciła połączenie z Open Artifacts. Późniejsze zmiany mogły się nie zapisać. Przed ponownym wczytaniem skopiuj to, co chcesz zachować.',
  reload: 'Wczytaj ponownie',
  remote: 'Strona długo się nie otwiera. Artefakty otwierają się tylko na komputerze, na którym działa BaoCut.',
  commentsGoTo: (p: { title: string }) => `Komentarze wysłane z tej strony trafią do „${p.title}”.`,
  openSession: 'Otwórz sesję',
  from: {
    comment: (p: { title: string }) => `Komentarz do „${p.title}”`,
    request: (p: { title: string }) => `Prośba z „${p.title}”`,
    task: (p: { title: string }) => `Nowości w „${p.title}”`,
    page: 'Komentarz do artefaktu',
  },
  templates: {
    podcastDigest: 'Skrót podcastu',
  },
  types: {
    slides: 'Slajdy',
    docs: 'Dokument',
    design: 'Projekt',
    designSystem: 'System projektowy',
    sheets: 'Arkusz',
    data: 'Dane',
    whiteboard: 'Tablica',
    page: 'Strona internetowa',
    motion: 'Animacja',
  },
};
