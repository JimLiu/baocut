import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const de: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Indexordner',
    folderDesc: 'Schreibgeschützt; die Dateien bleiben, wo sie sind',
    videoName: (name) => `Dateien aus „${name}“`,
    videoType: 'Videodateien',
    videoTrashed: 'Das Video liegt im Papierkorb',
    videoGone: 'Das Video ist nicht mehr in Space',
    projectType: 'Projektdateien',
    projectDesc: 'Dateien dieses Projekts, die in keinem Video sind',
    conversationType: 'Sitzungsdateien',
    conversationDesc: 'In einer Sitzung ohne Projekt erstellt',
    noneName: 'Ohne Projekt',
    noneType: 'Nicht zugeordnet',
    noneDesc: 'Dateien, die weder in einem Projekt noch in einer Sitzung sind',
  },
  videos: (n) => (n === 1 ? '1 Video' : `${n} Videos`),
  shorts: (n) => (n === 1 ? '1 Kurzvideo' : `${n} Kurzvideos`),
  files: (n) => (n === 1 ? '1 Datei' : `${n} Dateien`),
  list: (parts) => parts.join(', '),
  noFiles: 'Keine Dateien',
  shortsKind: (n) => `Kurzvideos ${n}`,
  block: {
    readOnly: 'Dateien in einem Indexordner sind schreibgeschützt',
    generating: 'Wird noch erzeugt',
    placeholder: 'Fehlgeschlagen und kann nur entfernt werden',
  },
};
