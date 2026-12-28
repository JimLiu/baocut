import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const pl: RcArtifactsMessages = {
  unavailable: "Artefakty są niedostępne: nie udało się uruchomić Open Artifacts.",
  unavailableBecause: (p: { reason: string }) => `Artefakty są niedostępne: ${p.reason}`,
  runtimeMissing: "Artefakty są niedostępne: w BaoCut brakuje plików Open Artifacts. Zainstaluj BaoCut ponownie i spróbuj jeszcze raz.",
  startFailed: "Artefakty są niedostępne: Open Artifacts się nie uruchomił. Spróbuj ponownie albo uruchom BaoCut od nowa.",
  wrongVersion: "Artefakty są niedostępne: uruchomiona wersja Open Artifacts nie pasuje do tej wersji BaoCut. Uruchom BaoCut od nowa i spróbuj ponownie.",
  disconnected: "BaoCut utracił połączenie z Open Artifacts. Spróbuj ponownie za chwilę.",
  sharedUnavailable: "Ten artefakt jest w bibliotece używanej przez inne aplikacje, a BaoCut nie może jej teraz otworzyć. Spróbuj ponownie za chwilę.",
  collaboratorComment: (p: { title: string }) => `Ktoś, komu udostępniono „${p.title}”, zostawił komentarz. Agent przeczyta go, gdy następnym razem będzie pracować nad tym artefaktem.`,
  notFound: "Nie znaleziono tego artefaktu. Mógł zostać usunięty.",
  viewGone: "Ten widok artefaktu został zamknięty. Otwórz artefakt ponownie.",
  confirmAction: (p: { tool: string; action: string }) => `Wykonaj „${p.action}” na artefakcie (${p.tool})`,
  skillName: "Artefakty",
  skillSummary: "Twórz slajdy, dokumenty, projekty, arkusze i więcej w Open Artifacts",
};
