import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const fr: RcArtifactsMessages = {
  unavailable: "Les artefacts ne sont pas disponibles : Open Artifacts n'a pas pu démarrer.",
  unavailableBecause: (p: { reason: string }) => `Les artefacts ne sont pas disponibles : ${p.reason}`,
  runtimeMissing: "Les artefacts ne sont pas disponibles : il manque à BaoCut les fichiers d’Open Artifacts. Réinstallez BaoCut, puis réessayez.",
  startFailed: "Les artefacts ne sont pas disponibles : Open Artifacts n’a pas démarré. Réessayez ou redémarrez BaoCut.",
  wrongVersion: "Les artefacts ne sont pas disponibles : la version d’Open Artifacts en cours d’exécution ne correspond pas à cette version de BaoCut. Redémarrez BaoCut, puis réessayez.",
  disconnected: "BaoCut a perdu la connexion à Open Artifacts. Réessayez dans un instant.",
  sharedUnavailable: "Cet artefact se trouve dans la bibliothèque utilisée par vos autres applications, que BaoCut ne peut pas ouvrir pour le moment. Réessayez dans un instant.",
  collaboratorComment: (p: { title: string }) => `Une personne avec qui vous avez partagé « ${p.title} » a laissé un commentaire. L’agent le lira la prochaine fois qu’il travaillera sur cet artefact.`,
  notFound: "Cet artefact est introuvable. Il a peut-être été supprimé.",
  viewGone: "Cette vue de l'artefact est fermée. Rouvrez l'artefact.",
  confirmAction: (p: { tool: string; action: string }) => `Exécuter « ${p.action} » sur un artefact (${p.tool})`,
  skillName: "Artefacts",
  skillSummary: "Créez diapositives, documents, maquettes, feuilles et plus avec Open Artifacts",
};
