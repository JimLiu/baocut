import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const it: RcArtifactsMessages = {
  unavailable: "Gli artefatti non sono disponibili: Open Artifacts non è riuscito ad avviarsi.",
  unavailableBecause: (p: { reason: string }) => `Gli artefatti non sono disponibili: ${p.reason}`,
  runtimeMissing: "Gli artefatti non sono disponibili: in BaoCut mancano i file di Open Artifacts. Reinstalla BaoCut e riprova.",
  startFailed: "Gli artefatti non sono disponibili: Open Artifacts non si è avviato. Riprova o riavvia BaoCut.",
  wrongVersion: "Gli artefatti non sono disponibili: la versione di Open Artifacts in esecuzione non corrisponde a questa versione di BaoCut. Riavvia BaoCut e riprova.",
  disconnected: "BaoCut ha perso la connessione a Open Artifacts. Riprova tra un attimo.",
  sharedUnavailable: "Questo artefatto si trova nella libreria usata dalle altre app e al momento BaoCut non riesce ad aprirla. Riprova tra un attimo.",
  collaboratorComment: (p: { title: string }) => `Una persona con cui hai condiviso “${p.title}” ha lasciato un commento. L’agente lo leggerà la prossima volta che lavorerà su questo artefatto.`,
  notFound: "Questo artefatto non è stato trovato. Potrebbe essere stato eliminato.",
  viewGone: "Questa vista dell'artefatto è stata chiusa. Riapri l'artefatto.",
  confirmAction: (p: { tool: string; action: string }) => `Eseguire “${p.action}” su un artefatto (${p.tool})`,
  skillName: "Artefatti",
  skillSummary: "Crea slide, documenti, design, fogli e altro con Open Artifacts",
};
