import type { ArtifactsMessages } from './artifacts-copy.ts';

export const nl: ArtifactsMessages = {
  kind: 'Artefact',
  opening: 'Artefact openen…',
  unavailable: 'Artefacten zijn nu niet beschikbaar.',
  openFailed: 'Dit artefact kon niet worden geopend.',
  retry: 'Opnieuw proberen',
  openInBrowser: 'Openen in browser',
  stale: 'Deze pagina is de verbinding met Open Artifacts kwijtgeraakt. Wijzigingen van daarna zijn mogelijk niet opgeslagen. Kopieer wat je wilt bewaren voordat je opnieuw laadt.',
  reload: 'Opnieuw laden',
  remote: 'De pagina laat op zich wachten. Artefacten openen alleen op de computer waarop BaoCut draait.',
  commentsGoTo: (p: { title: string }) => `Opmerkingen die je vanaf deze pagina verstuurt, gaan naar ‘${p.title}’.`,
  openSession: 'Sessie openen',
  from: {
    comment: (p: { title: string }) => `Opmerking bij ‘${p.title}’`,
    request: (p: { title: string }) => `Verzoek vanuit ‘${p.title}’`,
    task: (p: { title: string }) => `Nieuws van ‘${p.title}’`,
    page: 'Opmerking bij een artefact',
  },
  templates: {
    podcastDigest: 'Podcastsamenvatting',
  },
  types: {
    slides: 'Dia\'s',
    docs: 'Document',
    design: 'Ontwerp',
    designSystem: 'Ontwerpsysteem',
    sheets: 'Werkblad',
    data: 'Gegevens',
    whiteboard: 'Whiteboard',
    page: 'Webpagina',
    motion: 'Animatie',
  },
};
