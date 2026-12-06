import { pluralForm } from '@baocut/protocol';
import type { SpaceGroupsMessages } from './space-groups-copy.ts';

const plural = (n: number, one: string, few: string, many: string) => pluralForm('pl', n, { one, few, many, other: few });

export const pl: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Folder indeksu',
    folderDesc: 'Tylko do odczytu; pliki zostają na miejscu',
    videoName: (name) => `Pliki „${name}”`,
    videoType: 'Pliki wideo',
    videoTrashed: 'Wideo jest w koszu',
    videoGone: 'Wideo nie ma już w Space',
    projectType: 'Pliki projektu',
    projectDesc: 'Pliki tego projektu, które nie należą do żadnego wideo',
    conversationType: 'Pliki sesji',
    conversationDesc: 'Utworzone w sesji spoza projektu',
    noneName: 'Poza projektem',
    noneType: 'Nieposortowane',
    noneDesc: 'Pliki spoza projektów i sesji',
  },
  videos: (n) => `${n} wideo`,
  shorts: (n) => `${n} ${plural(n, 'krótkie wideo', 'krótkie wideo', 'krótkich wideo')}`,
  files: (n) => `${n} ${plural(n, 'plik', 'pliki', 'plików')}`,
  list: (parts) => parts.join(', '),
  noFiles: 'Brak plików',
  shortsKind: (n) => `Krótkie wideo ${n}`,
  block: {
    readOnly: 'Pliki w folderze indeksu są tylko do odczytu',
    generating: 'Nadal się generuje',
    placeholder: 'Nie udało się go utworzyć, można go tylko usunąć z listy',
  },
};
