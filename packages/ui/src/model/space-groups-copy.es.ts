import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const es: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Carpeta indexada',
    folderDesc: 'Solo lectura; los archivos se quedan donde están',
    videoName: (name) => `Archivos de «${name}»`,
    videoType: 'Archivos del vídeo',
    videoTrashed: 'El vídeo está en la Papelera',
    videoGone: 'El vídeo ya no está en Space',
    projectType: 'Archivos del proyecto',
    projectDesc: 'Archivos de este proyecto que no están en un vídeo',
    conversationType: 'Archivos de sesión',
    conversationDesc: 'Creados en una sesión que no está en un proyecto',
    noneName: 'Fuera de un proyecto',
    noneType: 'Sin clasificar',
    noneDesc: 'Archivos que no están en un proyecto ni en una sesión',
  },
  videos: (n) => (n === 1 ? '1 vídeo' : `${n} vídeos`),
  shorts: (n) => (n === 1 ? '1 vídeo corto' : `${n} vídeos cortos`),
  files: (n) => (n === 1 ? '1 archivo' : `${n} archivos`),
  list: (parts) => parts.join(', '),
  noFiles: 'Sin archivos',
  shortsKind: (n) => `Vídeos cortos ${n}`,
  block: {
    readOnly: 'Los archivos de una carpeta indexada son de solo lectura',
    generating: 'Aún se está generando',
    placeholder: 'Falló y solo se puede borrar',
  },
};
