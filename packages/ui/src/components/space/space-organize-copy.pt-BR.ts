import type { SpaceOrganizeMessages } from './space-organize-copy.ts';

export const ptBR: SpaceOrganizeMessages = {
  // Barra de ferramentas
  groupPicker: 'Agrupamento',
  groupByVideo: 'Agrupar por vídeo',
  groupNone: 'Não agrupar',
  emptyTrash: 'Esvaziar a Lixeira…',

  // Barra de seleção acima da lista
  selectAll: 'Selecionar tudo',
  selected: (count) => `Selecionados: ${count}`,
  total: (size) => `${size} no total`,
  expandAll: 'Expandir tudo',
  collapseAll: 'Recolher tudo',
  selectItem: (name) => `Selecionar “${name}”`,
  expand: (name) => `Expandir “${name}”`,
  collapse: (name) => `Recolher “${name}”`,

  // Menu do grupo
  viewGroup: 'Ver este grupo',
  assign: 'Colocar em um vídeo…',
  assignHint: 'Mantenha-o junto de um vídeo no Space. O arquivo continua onde está.',
  assignAll: 'Colocar tudo em um vídeo…',
  cleanup: 'Limpar…',
  cleanupHint: 'Escolha o que mover para a Lixeira',
  trashGroup: 'Mover grupo à Lixeira',
  trashGroupVideo: (count) => `O vídeo e seus ${count}`,
  restoreGroup: 'Restaurar grupo',
  purgeMore: 'Excluir permanentemente…',
  select: 'Selecionar',
  deselect: 'Desmarcar',

  // Botão nos cartões da grade
  itemsButton: (n) => (n === 1 ? '1 item' : `${n} itens`),
  groupButtonLabel: (count, summary) => (summary ? `Ver este grupo: ${count}, ${summary}` : `Ver este grupo: ${count}`),
  groupSize: (size) => `${size} no total`,
  groupSizeTitle: (size) => `Este grupo ocupa ${size}`,
  columnSize: 'Tamanho',

  // Barra de ações após selecionar
  favorite: 'Favoritos',
  unfavorite: 'Remover dos favoritos',
  trash: 'Mover à Lixeira',
  restore: 'Restaurar',

  // Página de um grupo
  location: 'Local',
  searchGroup: 'Buscar neste grupo',
  openVideo: 'Abrir vídeo',
  emptyGroup: 'Nenhum arquivo neste grupo',
  emptyGroupBody: 'Os arquivos exportados ou gerados a partir do vídeo ficam aqui.',
  emptyLoose: 'Todos os arquivos estão em um vídeo',
  emptyLooseBody: 'Resultados de ferramentas e arquivos soltos do projeto aparecem aqui, e você pode colocá-los em um vídeo.',

  // Avisos
  trashedMany: (count) => `${count} movidos à Lixeira`,
  trashedGroup: (name) => `“${name}” movido à Lixeira`,
  notMoved: (text, n, reason) => `${text}. ${n === 1 ? '1 item não foi movido' : `${n} itens não foram movidos`}: ${reason}`,
  cannotTrash: (name, reason) => `Não foi possível mover “${name}” à Lixeira: ${reason}`,
  restoredMany: (count) => `${count} restaurados`,
  restoredGroup: (name) => `“${name}” restaurado`,
  favoritedMany: (count) => `${count} adicionados aos Favoritos`,
  unfavoritedMany: (count) => `${count} removidos dos Favoritos`,
  assigned: (count, name) => `${count} colocados em “${name}”`,
  purgedMany: (count, size) => (size ? `${count} excluídos permanentemente, liberando ${size}` : `${count} excluídos permanentemente`),
  keptInTrash: (n) => (n === 1 ? '1 item ainda está em uso e ficou na Lixeira' : `${n} itens ainda estão em uso e ficaram na Lixeira`),
  someFailed: (n, reason) => (n === 1 ? `1 item não pôde ser alterado: ${reason}` : `${n} itens não puderam ser alterados: ${reason}`),

  // Limpar um grupo
  cleanupTitle: (name) => `Limpar “${name}”`,
  cleanupBody: 'Escolha o que mover para a Lixeira. Você pode restaurar da Lixeira até a exclusão permanente.',
  cleanupSelf: 'O próprio vídeo',
  cleanupSelfDesc: 'Linha do tempo, transcrição e versões',
  cleanupShorts: (n) => `Shorts feitos a partir dele (${n})`,
  cleanupShortsFiles: (count) => `Com seus ${count}`,
  cleanupShortsAlone: 'Cada um é um vídeo independente',
  cleanupKind: (kind, n) => `${kind} (${n})`,
  cleanupLinked: 'Os arquivos de origem vinculados ficam onde estão.',
  cleanupBlocked: (n) => (n === 1 ? '1 item não pode ser movido à Lixeira' : `${n} itens não podem ser movidos à Lixeira`),
  cleanupSum: (count, size) => (size ? `Para a Lixeira: ${count} · ${size}` : `Para a Lixeira: ${count}`),
  cleanupNone: 'Nada selecionado',
  blockedItem: (name, reason) => `${name} (${reason})`,

  // Colocar em um vídeo
  assignTitle: 'Colocar em um vídeo',
  assignLabel: (count) => `Colocar ${count} em`,
  assignSame: 'Mesmo projeto',
  assignOther: 'Outros projetos',
  assignVideos: 'Vídeos',
  assignCurrent: 'Já está neste vídeo',
  assignNoProject: 'Fora de um projeto',
  assignNone: 'Ainda não há um vídeo para recebê-los. Crie um vídeo primeiro.',
  assignNote: 'Os arquivos continuam onde estão. A partir de agora o Space os mantém junto deste vídeo, e você pode colocá-los em outro vídeo a qualquer momento.',
  assignConfirm: 'Colocar no vídeo',

  // Exclusão permanente e esvaziar a Lixeira
  purgeTitle: 'Excluir permanentemente',
  emptyTrashTitle: 'Esvaziar a Lixeira',
  purgeBody: (count, size) =>
    size ? `Excluir permanentemente ${count} e liberar ${size}. Isso não pode ser desfeito.` : `Excluir permanentemente ${count}. Isso não pode ser desfeito.`,
  purgeNote: 'Arquivos ainda usados por outro vídeo, um template ou uma tarefa em andamento ficam na Lixeira. Os arquivos de origem vinculados ficam onde estão.',
  purgeConfirm: 'Excluir permanentemente',

  // Espaço usado, no rodapé da barra lateral
  storage: 'Armazenamento',
  storageBiggest: (name, size) => `Maior: ${name} · ${size}`,
  storageTrash: (size) => `A Lixeira ocupa ${size}`,
  sortBySize: 'Ordenar por tamanho',

  issuesMore: (first, more) => `${first} e mais ${more}`,
};
