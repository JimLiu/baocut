import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ptBR: BotTraceMessages = {
  title: 'Bots',
  hint: 'Cada mudança de estado e relatório, por tarefa.',
  bot: 'Bot',
  task: 'Tarefa',
  pickTask: 'Escolha uma tarefa',
  botSession: 'Sessão do bot',
  taskSession: 'Sessão da tarefa',
  changes: 'Mudanças de estado',
  reports: 'Relatórios',
  restarts: 'Trocas de contexto',
  none: 'Nenhum',
  delivery: { pending: 'Ainda não entregue', delivered: 'Entregue', superseded: 'Substituído por um relatório mais recente' },
  fallback: 'Escrito pelo BaoCut',
  copy: 'Copiar',
  noBots: 'Ainda não há bots',
};
