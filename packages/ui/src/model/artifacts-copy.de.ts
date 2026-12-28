import type { ArtifactsMessages } from './artifacts-copy.ts';

export const de: ArtifactsMessages = {
  kind: 'Artefakt',
  opening: 'Artefakt wird geöffnet…',
  unavailable: 'Artefakte sind gerade nicht verfügbar.',
  openFailed: 'Dieses Artefakt konnte nicht geöffnet werden.',
  retry: 'Erneut versuchen',
  openInBrowser: 'Im Browser öffnen',
  stale: 'Diese Seite hat die Verbindung zu Open Artifacts verloren. Änderungen seitdem sind möglicherweise nicht gespeichert. Kopieren Sie vor dem Neuladen, was Sie behalten möchten.',
  reload: 'Neu laden',
  remote: 'Die Seite braucht ungewöhnlich lange. Artefakte lassen sich nur auf dem Computer öffnen, auf dem BaoCut läuft.',
  commentsGoTo: (p: { title: string }) => `Kommentare von dieser Seite gehen an „${p.title}“.`,
  openSession: 'Sitzung öffnen',
  from: {
    comment: (p: { title: string }) => `Kommentar zu „${p.title}“`,
    request: (p: { title: string }) => `Anfrage aus „${p.title}“`,
    task: (p: { title: string }) => `Neues aus „${p.title}“`,
    page: 'Kommentar zu einem Artefakt',
  },
  templates: {
    podcastDigest: 'Podcast-Zusammenfassung',
  },
  types: {
    slides: 'Folien',
    docs: 'Dokument',
    design: 'Design',
    designSystem: 'Designsystem',
    sheets: 'Tabelle',
    data: 'Daten',
    whiteboard: 'Whiteboard',
    page: 'Webseite',
    motion: 'Animation',
  },
};
