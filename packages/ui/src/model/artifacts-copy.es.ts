import type { ArtifactsMessages } from './artifacts-copy.ts';

export const es: ArtifactsMessages = {
  kind: 'Artefacto',
  opening: 'Abriendo el artefacto…',
  unavailable: 'Los artefactos no están disponibles en este momento.',
  openFailed: 'No se pudo abrir este artefacto.',
  retry: 'Reintentar',
  openInBrowser: 'Abrir en el navegador',
  stale: 'Esta página perdió la conexión con Open Artifacts. Es posible que los cambios posteriores no se hayan guardado. Antes de volver a cargar, copia lo que quieras conservar.',
  reload: 'Volver a cargar',
  remote: 'La página está tardando. Los artefactos solo se abren en el equipo que ejecuta BaoCut.',
  commentsGoTo: (p: { title: string }) => `Los comentarios que envíes desde esta página van a «${p.title}».`,
  openSession: 'Abrir sesión',
  from: {
    comment: (p: { title: string }) => `Comentario sobre «${p.title}»`,
    request: (p: { title: string }) => `Solicitud desde «${p.title}»`,
    task: (p: { title: string }) => `Novedades de «${p.title}»`,
    page: 'Comentario sobre un artefacto',
  },
  templates: {
    podcastDigest: 'Resumen de pódcast',
  },
  types: {
    slides: 'Diapositivas',
    docs: 'Documento',
    design: 'Diseño',
    designSystem: 'Sistema de diseño',
    sheets: 'Hoja',
    data: 'Datos',
    whiteboard: 'Pizarra',
    page: 'Página web',
    motion: 'Animación',
  },
};
