import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const ptBR: RcArtifactsMessages = {
  unavailable: "Os artefatos não estão disponíveis: o Open Artifacts não conseguiu iniciar.",
  unavailableBecause: (p: { reason: string }) => `Os artefatos não estão disponíveis: ${p.reason}`,
  runtimeMissing: "Os artefatos não estão disponíveis: faltam os arquivos do Open Artifacts no BaoCut. Reinstale o BaoCut e tente novamente.",
  startFailed: "Os artefatos não estão disponíveis: o Open Artifacts não iniciou. Tente novamente ou reinicie o BaoCut.",
  wrongVersion: "Os artefatos não estão disponíveis: o Open Artifacts em execução não corresponde a esta versão do BaoCut. Reinicie o BaoCut e tente novamente.",
  disconnected: "O BaoCut perdeu a conexão com o Open Artifacts. Tente novamente em instantes.",
  sharedUnavailable: "Este artefato está na biblioteca que seus outros aplicativos usam, e o BaoCut não consegue abri-la agora. Tente novamente em instantes.",
  collaboratorComment: (p: { title: string }) => `Alguém com quem você compartilhou “${p.title}” deixou um comentário. O agente vai lê-lo na próxima vez que trabalhar neste artefato.`,
  notFound: "Este artefato não foi encontrado. Ele pode ter sido excluído.",
  viewGone: "Esta visualização do artefato foi fechada. Abra o artefato novamente.",
  confirmAction: (p: { tool: string; action: string }) => `Executar “${p.action}” em um artefato (${p.tool})`,
  skillName: "Artefatos",
  skillSummary: "Crie slides, documentos, designs, planilhas e mais com o Open Artifacts",
};
