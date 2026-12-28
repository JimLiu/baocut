import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const de: RcArtifactsMessages = {
  unavailable: "Artefakte sind nicht verfügbar: Open Artifacts konnte nicht starten.",
  unavailableBecause: (p: { reason: string }) => `Artefakte sind nicht verfügbar: ${p.reason}`,
  runtimeMissing: "Artefakte sind nicht verfügbar: In BaoCut fehlen die Dateien von Open Artifacts. Installieren Sie BaoCut neu und versuchen Sie es dann noch einmal.",
  startFailed: "Artefakte sind nicht verfügbar: Open Artifacts wurde nicht gestartet. Versuchen Sie es noch einmal oder starten Sie BaoCut neu.",
  wrongVersion: "Artefakte sind nicht verfügbar: Das laufende Open Artifacts passt nicht zu dieser Version von BaoCut. Starten Sie BaoCut neu und versuchen Sie es dann noch einmal.",
  disconnected: "BaoCut hat die Verbindung zu Open Artifacts verloren. Versuchen Sie es gleich noch einmal.",
  sharedUnavailable: "Dieses Artefakt liegt in der Bibliothek, die Ihre anderen Apps verwenden, und BaoCut kann sie gerade nicht öffnen. Versuchen Sie es gleich noch einmal.",
  collaboratorComment: (p: { title: string }) => `Jemand, mit dem Sie „${p.title}“ geteilt haben, hat einen Kommentar hinterlassen. Der Agent liest ihn, wenn er das nächste Mal an diesem Artefakt arbeitet.`,
  notFound: "Dieses Artefakt wurde nicht gefunden. Es wurde möglicherweise gelöscht.",
  viewGone: "Diese Ansicht des Artefakts wurde geschlossen. Öffne das Artefakt erneut.",
  confirmAction: (p: { tool: string; action: string }) => `„${p.action}“ für ein Artefakt ausführen (${p.tool})`,
  skillName: "Artefakte",
  skillSummary: "Folien, Dokumente, Designs, Tabellen und mehr mit Open Artifacts erstellen",
};
