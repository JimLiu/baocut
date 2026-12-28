import type { BotsMessages } from './bots-copy.ts';

export const ptBR: BotsMessages = {
  help: `Uso:
  baocut bots list                Seus bots, os integrados que você pode ativar e o que cada um faz
  baocut bots show <bot>          Instruções, o que falta e tarefas abertas
  baocut bots enable <bot>        Ativar um bot integrado ou recuperar um arquivado
  baocut bots memory <bot>        O que o bot lembra
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Pedir algo a um bot; retorna as tarefas iniciadas
    --bot <bot>                   Qual bot, por nome ou id (padrão: o bot padrão)
    --file <path>                 Arquivo ou pasta local; pode repetir
    --wait                        Esperar cada tarefa terminar ou precisar de você
    --yes                         Aprovar permissões; as perguntas são com você
  baocut bots tasks [<bot>] [--all]
                                  Tarefas abertas e resultados; --all mostra todas
  baocut bots task <task id>      Uma tarefa: etapas, relatório, pergunta e todos os resultados
  baocut bots wait <task id>… [--yes]
                                  Esperar estas tarefas terminarem ou precisarem de você
  baocut bots reply <task id> <text>
                                  Responder à tarefa (número da opção ou texto) ou dizer algo a ela
  baocut bots start|stop|done|reopen <task id>
                                  Iniciar, parar, concluir ou reabrir uma tarefa`,
  status: {
    suggested: 'Sugerida',
    upNext: 'A seguir',
    scheduled: 'Agendada',
    working: 'Em andamento',
    needsReview: 'Pronta para revisão',
    needsInput: 'Precisa da sua resposta',
    blocked: 'Parada',
    waitingOnOthers: 'Aguardando outra coisa',
    done: 'Concluída',
    dismissed: 'Descartada',
    merged: 'Mesclada',
  },
  tags: { default: 'padrão', builtIn: 'integrado', off: 'desativado', archived: 'arquivado' },
  labels: { instructions: 'Instruções', missing: 'Falta', tasks: 'Tarefas abertas', steps: 'Etapas', report: 'Relatório', outputs: 'Resultados' },
  missingBot: 'Informe o bot pelo nome ou id',
  missingMessage: 'Escreva o que enviar',
  missingTask: 'Informe a tarefa pelo id',
  botNotFound: (query: string, names: readonly string[]) => `Nenhum bot chamado “${query}”. Bots: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `Há mais de um bot chamado “${query}”. Use um id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} está desativado ou arquivado. Ative primeiro: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} está ativado`,
  noTasks: 'Nenhuma tarefa',
  noMemory: 'Nada na memória ainda',
  busy: 'O bot está respondendo a outra coisa; será enviado assim que terminar',
  fileMissing: (file: string) => `Arquivo não encontrado: ${file}`,
  replyPrompt: 'Sua resposta (deixe em branco para responder depois): ',
  approvalPrompt: 'Permitir? yes / no (deixe em branco para responder depois): ',
  answerYesNo: 'Responda yes ou no',
  replied: 'Enviado',
  notStarted: 'Esta tarefa ainda não começou. Inicie primeiro: baocut bots start <task id>',
  cannotSteer: 'A tarefa está ocupada e não pode receber mensagens agora. Tente quando ela parar',
  needsYou: (count: number) => `Tarefas que precisam de você: ${count}`,
};
