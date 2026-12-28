import type { ArtifactsMessages } from './artifacts-copy.ts';

export const fr: ArtifactsMessages = {
  kind: 'Artefact',
  opening: 'Ouverture de l’artefact…',
  unavailable: 'Les artefacts ne sont pas disponibles pour le moment.',
  openFailed: 'Impossible d’ouvrir cet artefact.',
  retry: 'Réessayer',
  openInBrowser: 'Ouvrir dans le navigateur',
  stale: 'Cette page a perdu la connexion à Open Artifacts. Les modifications faites depuis ne sont peut-être pas enregistrées. Avant de recharger, copiez ce que vous voulez garder.',
  reload: 'Recharger',
  remote: 'La page tarde à s’ouvrir. Les artefacts ne s’ouvrent que sur l’ordinateur qui exécute BaoCut.',
  commentsGoTo: (p: { title: string }) => `Les commentaires envoyés depuis cette page vont à « ${p.title} ».`,
  openSession: 'Ouvrir la session',
  from: {
    comment: (p: { title: string }) => `Commentaire sur « ${p.title} »`,
    request: (p: { title: string }) => `Demande depuis « ${p.title} »`,
    task: (p: { title: string }) => `Du nouveau dans « ${p.title} »`,
    page: 'Commentaire sur un artefact',
  },
  templates: {
    podcastDigest: 'Résumé de podcast',
  },
  types: {
    slides: 'Diapositives',
    docs: 'Document',
    design: 'Design',
    designSystem: 'Système de design',
    sheets: 'Feuille',
    data: 'Données',
    whiteboard: 'Tableau blanc',
    page: 'Page web',
    motion: 'Animation',
  },
};
