import type { SpaceGroupsMessages } from './space-groups-copy.ts';

export const ptBR: SpaceGroupsMessages = {
  bucket: {
    folderType: 'Pasta indexada',
    folderDesc: 'Somente leitura; os arquivos ficam onde estão',
    videoName: (name) => `Arquivos de “${name}”`,
    videoType: 'Arquivos do vídeo',
    videoTrashed: 'O vídeo está na Lixeira',
    videoGone: 'O vídeo não está mais no Space',
    projectType: 'Arquivos do projeto',
    projectDesc: 'Arquivos deste projeto que não estão em nenhum vídeo',
    conversationType: 'Arquivos da sessão',
    conversationDesc: 'Criados em uma sessão que não está em um projeto',
    noneName: 'Fora de um projeto',
    noneType: 'Sem classificação',
    noneDesc: 'Arquivos que não estão em nenhum projeto nem sessão',
  },
  videos: (n) => (n === 1 ? '1 vídeo' : `${n} vídeos`),
  shorts: (n) => (n === 1 ? '1 short' : `${n} shorts`),
  files: (n) => (n === 1 ? '1 arquivo' : `${n} arquivos`),
  list: (parts) => parts.join(', '),
  noFiles: 'Nenhum arquivo',
  shortsKind: (n) => `Shorts ${n}`,
  block: {
    readOnly: 'Arquivos de uma pasta indexada são somente leitura',
    generating: 'Ainda sendo gerado',
    placeholder: 'Falhou e só pode ser removido',
  },
};
