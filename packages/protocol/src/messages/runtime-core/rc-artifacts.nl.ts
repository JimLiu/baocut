import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const nl: RcArtifactsMessages = {
  unavailable: "Artefacten zijn niet beschikbaar: Open Artifacts kon niet starten.",
  unavailableBecause: (p: { reason: string }) => `Artefacten zijn niet beschikbaar: ${p.reason}`,
  runtimeMissing: "Artefacten zijn niet beschikbaar: de Open Artifacts-bestanden van BaoCut ontbreken. Installeer BaoCut opnieuw en probeer het nog eens.",
  startFailed: "Artefacten zijn niet beschikbaar: Open Artifacts is niet gestart. Probeer het opnieuw of start BaoCut opnieuw.",
  wrongVersion: "Artefacten zijn niet beschikbaar: de actieve versie van Open Artifacts past niet bij deze versie van BaoCut. Start BaoCut opnieuw en probeer het nog eens.",
  disconnected: "BaoCut is de verbinding met Open Artifacts kwijt. Probeer het zo opnieuw.",
  sharedUnavailable: "Dit artefact staat in de bibliotheek die je andere apps gebruiken, en BaoCut kan die bibliotheek nu niet openen. Probeer het zo opnieuw.",
  collaboratorComment: (p: { title: string }) => `Iemand met wie je ‘${p.title}’ hebt gedeeld, heeft een opmerking geplaatst. De agent leest die de volgende keer dat hij aan dit artefact werkt.`,
  notFound: "Dit artefact is niet gevonden. Het is mogelijk verwijderd.",
  viewGone: "Deze weergave van het artefact is gesloten. Open het artefact opnieuw.",
  confirmAction: (p: { tool: string; action: string }) => `“${p.action}” uitvoeren op een artefact (${p.tool})`,
  skillName: "Artefacten",
  skillSummary: "Maak dia's, documenten, ontwerpen, sheets en meer met Open Artifacts",
};
