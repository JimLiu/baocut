import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const it: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Cartella indicizzata',
    folderDesc: 'Sola lettura; i file restano dove sono',
    videoName: (name) => `File di «${name}»`,
    videoType: 'File del video',
    videoTrashed: 'Il video è nel Cestino',
    videoGone: 'Il video non è più in Space',
    projectType: 'File del progetto',
    projectDesc: 'File di questo progetto che non sono in nessun video',
    conversationType: 'File della sessione',
    conversationDesc: 'Creati in una sessione che non è in un progetto',
    noneName: 'Non in un progetto',
    noneType: 'Non classificati',
    noneDesc: 'File che non sono in nessun progetto o sessione',
  },
  videos: (n) => `${n} video`,
  shorts: (n) => `${n} short`,
  files: (n) => `${n} file`,
  list: (parts) => parts.join(', '),
  noFiles: 'Nessun file',
  shortsKind: (n) => `Short ${n}`,
  block: {
    readOnly: 'I file in una cartella indicizzata sono di sola lettura',
    generating: 'Ancora in generazione',
    placeholder: 'Non riuscito: può solo essere rimosso',
  },
};
