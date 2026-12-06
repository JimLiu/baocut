import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const fr: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Dossier indexé',
    folderDesc: 'Lecture seule ; les fichiers restent où ils sont',
    videoName: (name) => `Fichiers de « ${name} »`,
    videoType: 'Fichiers de la vidéo',
    videoTrashed: 'La vidéo est dans la corbeille',
    videoGone: 'La vidéo n’est plus dans Space',
    projectType: 'Fichiers du projet',
    projectDesc: 'Fichiers de ce projet qui ne sont dans aucune vidéo',
    conversationType: 'Fichiers de session',
    conversationDesc: 'Créés dans une session hors projet',
    noneName: 'Hors projet',
    noneType: 'Non classés',
    noneDesc: 'Fichiers qui ne sont dans aucun projet ni aucune session',
  },
  videos: (n) => (n < 2 ? `${n} vidéo` : `${n} vidéos`),
  shorts: (n) => (n < 2 ? `${n} vidéo courte` : `${n} vidéos courtes`),
  files: (n) => (n < 2 ? `${n} fichier` : `${n} fichiers`),
  list: (parts) => parts.join(', '),
  noFiles: 'Aucun fichier',
  shortsKind: (n) => `Vidéos courtes ${n}`,
  block: {
    readOnly: 'Les fichiers d’un dossier indexé sont en lecture seule',
    generating: 'Génération en cours',
    placeholder: 'Échec de la génération ; il ne peut qu’être effacé',
  },
};
