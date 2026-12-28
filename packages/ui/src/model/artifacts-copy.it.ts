import type { ArtifactsMessages } from './artifacts-copy.ts';

export const it: ArtifactsMessages = {
  kind: 'Artefatto',
  opening: 'Apertura dell’artefatto…',
  unavailable: 'Gli artefatti non sono disponibili al momento.',
  openFailed: 'Impossibile aprire questo artefatto.',
  retry: 'Riprova',
  openInBrowser: 'Apri nel browser',
  stale: 'Questa pagina ha perso la connessione a Open Artifacts. Le modifiche fatte da allora potrebbero non essere salvate. Prima di ricaricare, copia ciò che vuoi conservare.',
  reload: 'Ricarica',
  remote: 'La pagina tarda ad aprirsi. Gli artefatti si aprono solo sul computer che esegue BaoCut.',
  commentsGoTo: (p: { title: string }) => `I commenti inviati da questa pagina vanno a “${p.title}”.`,
  openSession: 'Apri sessione',
  from: {
    comment: (p: { title: string }) => `Commento su “${p.title}”`,
    request: (p: { title: string }) => `Richiesta da “${p.title}”`,
    task: (p: { title: string }) => `Novità da “${p.title}”`,
    page: 'Commento su un artefatto',
  },
  templates: {
    podcastDigest: 'Sintesi del podcast',
  },
  types: {
    slides: 'Diapositive',
    docs: 'Documento',
    design: 'Design',
    designSystem: 'Design system',
    sheets: 'Foglio',
    data: 'Dati',
    whiteboard: 'Lavagna',
    page: 'Pagina web',
    motion: 'Animazione',
  },
};
