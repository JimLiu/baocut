import type { ArtifactsMessages } from './artifacts-copy.ts';

export const ptBR: ArtifactsMessages = {
  kind: 'Artefato',
  opening: 'Abrindo o artefato…',
  unavailable: 'Os artefatos não estão disponíveis no momento.',
  openFailed: 'Não foi possível abrir este artefato.',
  retry: 'Tentar novamente',
  openInBrowser: 'Abrir no navegador',
  stale: 'Esta página perdeu a conexão com o Open Artifacts. As alterações feitas desde então podem não ter sido salvas. Antes de recarregar, copie o que você quiser manter.',
  reload: 'Recarregar',
  remote: 'A página está demorando. Os artefatos só abrem no computador que executa o BaoCut.',
  commentsGoTo: (p: { title: string }) => `Os comentários enviados desta página vão para “${p.title}”.`,
  openSession: 'Abrir sessão',
  from: {
    comment: (p: { title: string }) => `Comentário sobre “${p.title}”`,
    request: (p: { title: string }) => `Pedido de “${p.title}”`,
    task: (p: { title: string }) => `Novidade em “${p.title}”`,
    page: 'Comentário sobre um artefato',
  },
  templates: {
    podcastDigest: 'Resumo de podcast',
  },
  types: {
    slides: 'Slides',
    docs: 'Documento',
    design: 'Design',
    designSystem: 'Sistema de design',
    sheets: 'Planilha',
    data: 'Dados',
    whiteboard: 'Quadro branco',
    page: 'Página da web',
    motion: 'Animação',
  },
};
