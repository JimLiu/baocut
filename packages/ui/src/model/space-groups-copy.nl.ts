import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const nl: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Indexmap',
    folderDesc: 'Alleen-lezen; de bestanden blijven waar ze zijn',
    videoName: (name) => `Bestanden van ‘${name}’`,
    videoType: 'Videobestanden',
    videoTrashed: 'De video staat in de Prullenmand',
    videoGone: 'De video staat niet meer in Space',
    projectType: 'Projectbestanden',
    projectDesc: 'Bestanden in dit project die in geen enkele video zitten',
    conversationType: 'Sessiebestanden',
    conversationDesc: 'Gemaakt in een sessie die niet in een project zit',
    noneName: 'Niet in een project',
    noneType: 'Niet gesorteerd',
    noneDesc: 'Bestanden die in geen enkel project of geen enkele sessie zitten',
  },
  videos: (n) => (n === 1 ? '1 video' : `${n} video’s`),
  shorts: (n) => (n === 1 ? '1 short' : `${n} shorts`),
  files: (n) => (n === 1 ? '1 bestand' : `${n} bestanden`),
  list: (parts) => parts.join(', '),
  noFiles: 'Geen bestanden',
  shortsKind: (n) => `Shorts ${n}`,
  block: {
    readOnly: 'Bestanden in een indexmap zijn alleen-lezen',
    generating: 'Wordt nog gegenereerd',
    placeholder: 'Mislukt en kan alleen worden gewist',
  },
};
