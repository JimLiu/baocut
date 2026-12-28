import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ptBR: BotTraceMessages = {
  title: 'Bots',
  hint: 'Cada mudança de estado, relatório e execução automática, por tarefa.',
  bot: 'Bot',
  task: 'Tarefa',
  pickTask: 'Escolha uma tarefa',
  botSession: 'Sessão do bot',
  taskSession: 'Sessão da tarefa',
  changes: 'Mudanças de estado',
  reports: 'Relatórios',
  runs: 'Sugestões automáticas',
  restarts: 'Trocas de contexto',
  none: 'Nenhum',
  delivery: { pending: 'Ainda não entregue', delivered: 'Entregue', superseded: 'Substituído por um relatório mais recente' },
  fallback: 'Escrito pelo BaoCut',
  run: (drafted, shown) => `${drafted} escritas, ${shown} exibidas`,
  skipped: (reason) => `Não executado: ${reason}`,
  failed: (error) => `Falhou: ${error}`,
  trigger: { manual: 'Solicitado', 'channel-created': 'Novo bot', 'item-resolved': 'Tarefa concluída', 'thread-report': 'Próximos passos de um relatório', 'new-media': 'Novos arquivos' },
  copy: 'Copiar',
  noBots: 'Ainda não há bots',
};
