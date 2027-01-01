import type { SpaceMessages } from './space-copy.ts';
import { pluralForm } from '@baocut/protocol';
import { revealLabel } from '../../copy.ts';
const count = (n: number, one: string, other: string) => `${n} ${pluralForm('es', n, { one, other })}`;
export const es: SpaceMessages = {
 searchPlaceholder: 'Buscar nombres, archivos o lo que se dice en vídeos', searchLabel: 'Buscar en Space', openVideo: 'Abrir vídeo', viewInfo: 'Ver información', viewInfoFiles: 'Ver información y archivos', filesButton: (n) => count(n, 'archivo', 'archivos'), filesButtonLabel: (n, summary) => `${count(n, 'archivo', 'archivos')}: ${summary}`, filesLine: (n, summary) => `${count(n, 'archivo', 'archivos')} · ${summary}`, filesTitle: 'Archivos', filesListLabel: 'Archivos de este vídeo', viewVideo: 'Ver vídeo', factFolder: 'Carpeta', transcribe: { first: 'Transcribir…', redo: 'Retranscribir…', retry: 'Reintentar transcripción…' }, info: 'Detalles del vídeo…', view: 'Ver', continue: 'Continuar en sesión', favorite: 'Añadir a favoritos', unfavorite: 'Quitar de favoritos', rename: 'Cambiar nombre', get reveal() { return revealLabel(); }, viewTask: 'Ver tarea', trash: 'Mover a la Papelera', restore: 'Restaurar desde la Papelera', purge: 'Eliminar permanentemente', clear: 'Borrar', columnMeasure: 'Duración o dimensiones', columnStatus: 'Estado', noValue: '—', favorited: 'En favoritos', statusPicker: 'Estado', refreshMenu: 'Actualizar', rescan: 'Explorar carpetas de proyectos de nuevo', rescanHint: 'Volver a leer archivos de cada carpeta de proyecto y sesión', rebuild: 'Reconstruir índice', rebuildHint: 'Descartar y reconstruir el catálogo derivado y el índice de contenido; se conservan favoritos, nombres mostrados y Papelera', scanning: 'Explorando carpetas de proyectos', rebuilt: (entries, pending) => pending > 0 ? `Índice reconstruido · ${count(entries, 'elemento', 'elementos')} · el índice de contenido de ${count(pending, 'vídeo', 'vídeos')} sigue actualizándose en segundo plano` : `Índice reconstruido · ${count(entries, 'elemento', 'elementos')}`,
 newLabel: 'Nuevo', newBlank: 'Nuevo vídeo vacío', newBlankHint: 'Un vídeo vacío 16:9 que se abre inmediatamente, sin transcripción ni cola', newFromFile: 'Nuevo vídeo desde archivo', newFromFileHint: 'Vídeo o audio va a la entrada de Home para indicar qué hacer; las imágenes van directamente a la línea de tiempo', newFromPackage: 'Nuevo vídeo desde paquete portable', newFromPackageHint: 'Un .baocut exportado en otro lugar, con todos sus materiales dentro', pickPackageTitle: 'Elegir un paquete portable', pickPackageButton: 'Abrir', pickPackageFilter: 'Paquete portable de BaoCut', openPackage: 'Abrir como vídeo nuevo', packageBlocked: (reason) => `Abrir como vídeo nuevo: ${reason}`, packageOpening: (name) => `Abriendo «${name}»…`, packageOpened: (name) => `«${name}» abierto como vídeo nuevo`, importAssets: 'Importar materiales', importAssetsHint: 'Registrar archivos como materiales del proyecto; los archivos externos se copian a imports/', whichProject: 'Qué proyecto', noProject: 'Abre una carpeta de proyecto en Home primero', pickNotMedia: 'No es un archivo de vídeo, audio o imagen', createdFromFile: (name) => `Vídeo «${name}» creado y material colocado`, createdEmpty: (reason) => `El vídeo se creó, pero no se colocó el material: ${reason}`, importTitle: 'Importar materiales', importProject: 'Importar al proyecto', importHint: 'Elige vídeos, audio o imágenes. Los archivos de la carpeta del proyecto se registran donde están; los externos se copian a imports/ del proyecto y los originales permanecen donde están. No se añade nada a ningún vídeo.', importPick: 'Elegir archivos…', importNoProject: 'Aún no hay proyectos: abre una carpeta de proyecto en Home primero.', importing: 'Importando',
 factSource: 'Origen', factFile: 'Archivo', factMeasure: 'Duración o dimensiones', factSize: 'Tamaño', factStatus: 'Estado', factActivity: 'Última actividad', factConversation: 'Sesión de origen', factGenerated: 'Generado', factVersion: 'Versión', factNote: 'Nota', viewConversation: 'Ver sesión de origen', close: 'Cerrar', editBlocked: (reason) => `Editar de nuevo: ${reason}`, version: (frozen, current) => current && current !== frozen ? `Versión del vídeo ${frozen}; ahora está en ${current}` : `Versión del vídeo ${frozen}`, missingTitle: 'No se encuentra este archivo', missingFile: 'Archivo no encontrado', missingBody: 'El elemento sigue aquí. Su estado se recupera cuando vuelve el archivo.', failedTitle: 'La generación falló', failedBody: 'No se produjo un archivo. Consulta el motivo y reintenta en Tareas, o bórralo si no lo necesitas.', changedTitle: 'El vídeo de origen cambió después', changedBody: 'Este resultado coincide con una versión anterior del vídeo. Sigue funcionando, pero ya no refleja el vídeo actual.', reexport: 'Exportar de nuevo desde el vídeo de origen', inIndexFolder: (folder: string | null) => (folder ? `En la carpeta indexada «${folder}», solo lectura: BaoCut no cambia, mueve ni elimina este archivo.` : 'En una carpeta indexada y de solo lectura: BaoCut no modifica, mueve ni elimina este archivo.'), capability: { synthesizeSpeech: 'Doblaje', generateImage: 'Generar imagen', generateMusic: 'Generar música', generateText: 'Generar texto', export: 'Exportar', 'videos-derive': 'Cortar en vídeos cortos' },
 trashed: (name) => `Movido a la Papelera · ${name}`, undo: 'Deshacer', restored: (name) => `Restaurado · ${name}`, purged: (name) => `Eliminado permanentemente · ${name}`, cleared: (name) => `Borrado · ${name}`, renamed: 'Nombre cambiado', continued: (created, name, title) => created ? `Sesión nueva creada con «${name}» adjunto: escribe qué hacer y envía` : `De vuelta en «${title}» con «${name}» adjunto: escribe qué hacer y envía`, sourceGone: 'El vídeo de origen no está en ninguna carpeta de proyecto o sesión ahora, por lo que no se puede abrir', failed: (what, reason) => `Error al ${what}: ${reason}`, trashVideoTitle: '¿Eliminar este vídeo?', trashVideoBody: 'Toda la carpeta del vídeo se mueve a la Papelera del proyecto y se puede restaurar. Los materiales originales vinculados permanecen donde están.', trashVideoRelated: (n) => `${count(n, 'elemento', 'elementos')} exportados o generados a partir de él permanecerán en Space y no se eliminarán con el vídeo:`, trashVideoConfirm: 'Eliminar vídeo', purgeTitle: '¿Eliminar permanentemente?', purgeBody: (name) => `«${name}» se eliminará del disco y no se puede restaurar. Si un vídeo o tarea en curso aún lo usa, no se elimina nada y verás qué lo usa.`, purgeVideoBody: (name) => `Toda la carpeta del vídeo «${name}» se eliminará del disco y no se puede restaurar. No afecta a materiales originales vinculados.`, purgeConfirm: 'Eliminar permanentemente', blockedTitle: 'Aún no se puede eliminar', blockedBody: (name) => `«${name}» sigue en uso, por lo que no se eliminó nada:`, gotIt: 'Entendido',
 renameTitle: 'Cambiar nombre', renameLabel: 'Nombre mostrado', renameHint: (fileName) => `Solo cambia el nombre mostrado en Space; el archivo sigue igual. Déjalo vacío para volver a «${fileName}».`, save: 'Guardar', changedDialogTitle: 'El vídeo de origen ha cambiado', changedDialogBody: (frozen, current) => `Este resultado coincide con la versión de vídeo ${frozen ?? '(desconocida)'}; ahora está en ${current ?? '(desconocida)'}. Se abrirá la copia de trabajo actual.`, changedOpenCurrent: 'Abrir copia de trabajo actual', changedFromFrozen: 'Continuar desde esa versión', changedFromFrozenReason: 'Aún no se puede continuar desde la versión que produjo esta exportación (el Runtime no tiene un comando para volver a una versión). Puedes abrir la copia de trabajo actual y ver esa versión en Historial.',
 hitsTitle: 'Dicho en vídeos', hitsCount: (n) => count(n, 'coincidencia', 'coincidencias'), hitsSearching: 'Buscando en el índice de contenido', hitsNone: 'Nada dicho en vídeos coincide', hitsError: (reason) => `No se puede buscar en el índice de contenido: ${reason}`, hitUnopenable: 'Este vídeo no está en ninguna carpeta de proyecto o sesión ahora, o está en la Papelera, por lo que no se puede abrir', hitSourceClock: 'Está en un material, no en la línea de tiempo: abre el vídeo y búscalo', hitStale: 'El vídeo cambió después de indexarse, por lo que la posición puede variar', hitsGrouped: (n, videos) => `${count(n, 'coincidencia', 'coincidencias')} · ${count(videos, 'vídeo', 'vídeos')}`, hitKind: 'Tipo de documento', hitKindAll: 'Todos los tipos', hitSpeaker: 'Hablante', hitSpeakerAll: 'Todos los hablantes', hitSpeakerNone: 'Ninguna de estas coincidencias tiene hablante', hitsNoneFiltered: 'Nada coincide con este tipo o hablante. Prueba otro.', hitsMore: (n) => `Mostrar ${n} más`, cancel: 'Cancelar', openForEdit: 'Abrir para editar', newVideo: 'Nuevo vídeo', revealUnavailable: 'Este archivo no está en ninguna carpeta de proyecto o sesión, por lo que no hay una ubicación que mostrar', sidebarLabel: 'Categorías de Space', kindsHeader: 'Categorías', mineHeader: 'Organizar', sidebarNote: 'Space muestra los vídeos, materiales y resultados de todos tus proyectos. Los archivos permanecen en sus carpetas de proyecto. Los archivos exportados o generados a partir de un vídeo se agrupan con él; explora por tipo para verlos uno a uno.', all: 'Todo', emptyFiltered: 'Sin elementos coincidentes', emptyTrash: 'La Papelera está vacía', emptyFavorite: 'Aún no hay favoritos', emptyAll: 'Aún no hay elementos', emptyCategory: (label) => `Aún no hay nada en ${label}`, emptyFilteredBody: 'Prueba otras palabras clave o borra los filtros de proyecto y estado.', namesTitle: 'Nombres y archivos', emptyNames: (query: string, filters: boolean) => `Ningún nombre ni archivo contiene «${query}»${filters ? ' con los filtros de proyecto y estado actuales' : ''}.`, emptyTrashBody: 'Los elementos que mueves a la Papelera aparecen aquí. Puedes restaurarlos o eliminarlos permanentemente.', emptyBody: 'Pide al agente en una sesión y sus resultados aparecerán aquí. También puedes importar materiales desde «Nuevo» o abrir una carpeta existente en Home.', projectPicker: 'Proyecto', allProjects: 'Todos los proyectos', sortPicker: 'Ordenar', viewPicker: 'Vista', viewGrid: 'Cuadrícula', viewList: 'Lista', issueTruncated: (detail) => `Demasiados archivos; solo se listaron algunos: ${detail}`, issueUnreadable: (detail) => `No se puede leer: ${detail}`, preparing: 'Preparando Space…', preparingBody: 'La primera vez hay que explorar las carpetas de proyectos. Tarda un momento.', createIn: (project, hint) => `En «${project}» · ${hint}`, whichProjectFor: (label) => `${label}: qué proyecto`, entryActions: (name) => `Acciones de «${name}»`, entriesLabel: 'Elementos de Space', columnName: 'Nombre', columnKind: 'Tipo', columnSource: 'Origen', columnActivity: 'Última actividad', columnMenu: 'Acciones', relatedMore: (n) => `…${n} en total`, importSummaryIn: (text, project) => `${text} (${project})`, activityAt: (ago, at) => `${ago} (${at})`, withReason: (reason, body) => `${reason}. ${body}`,
  shortsCount: (n: number) => (n === 1 ? '1 short' : `${n} shorts`),
  shortsView: 'Ver los shorts cortados',
  shortsTitle: 'Shorts cortados de este vídeo',
  shortsInList: 'Ver en la lista',
  shortsMore: (n: number) => (n === 1 ? '1 short más. Míralos todos en la lista.' : `${n} shorts más. Míralos todos en la lista.`),
  relatedTitle: 'Videos con contenido parecido',
  relatedEmpty: 'Ningún otro video habla de algo parecido',
  relatedNoNames: 'No hay videos con nombres parecidos',
  relatedShared: (word: string) => `Los dos nombres incluyen «${word}»`,
  shortsSpan: (from: string, to: string) => `Original ${from}–${to}`,
  viewSourceVideo: 'Ver vídeo de origen',
  shortsFilter: (name: string) => `Shorts cortados de «${name}»`,
  shortsFilterClear: 'Quitar filtro',
  trashVideoShorts: (n: number) => (n === 1 ? 'Hay 1 vídeo derivado; se conserva por separado.' : `Hay ${n} vídeos derivados; cada uno se conserva por separado.`),
  searchMode: 'Buscar por',
  modeHybrid: 'Significado y texto',
  modeLexical: 'Texto exacto',
  channelsLabel: 'Canales',
  channelSpeech: 'Lo hablado',
  channelVisual: 'Imagen',
  channelAudio: 'Sonido',
  byBoth: 'Coinciden palabras y significado',
  byLexical: 'Coinciden las palabras',
  bySemantic: 'Significado parecido; estas palabras no aparecen',
  byWeak: 'Relación débil; estas palabras no aparecen',
  whySaid: (words: readonly string[]) => `Dice ${words.map((w) => `«${w}»`).join(', ')}`,
  whySaidMeaning: (words: readonly string[]) => `Dice ${words.map((w) => `«${w}»`).join(', ')} y el sentido coincide`,
  momentWhy: (why: string) => `Por qué coincide: ${why}`,
  momentPlay: 'Reproducir este fragmento',
  momentLoading: 'Cargando este momento',
  momentPause: 'Pausa',
  momentOpen: 'Abrir en la línea de tiempo',
  momentClose: 'Cerrar',
  momentNoClip: 'No hay imagen que reproducir en este momento. Ábrelo en la línea de tiempo para verlo.',
  momentFailed: (text: string) => `No se pudo cargar este momento: ${text}`,
  hitsWeakShow: (n: number) => `Mostrar los de relación débil (${n})`,
  hitsWeakHide: 'Ocultar los de relación débil',
  hitNotInTimeline: 'Esta frase se recortó de la línea de tiempo: el vídeo se abre sin mover el cabezal',
  hitGone: 'Esta frase ya no está en el vídeo',
  hitWrite: 'Usar para escribir',
  hitHandoverDraft: (name: string, at: string, text: string) => `Mira esta frase de «${name}» en ${at}: «${text}»`,
  hitWriting: (tool: string, query: string) => `${tool}: material elegido por el tema «${query}»`,
  hitAsk: 'Responder a esta pregunta',
  hitAskHint: 'Se la pasa al Agent: busca en tus videos y cita cada punto con un tiempo en el que puedes hacer clic',
  hitAskDraft: (question: string, where: 'project' | 'unfiled' | 'all') =>
    where === 'project'
      ? `Responde a partir de los videos de este proyecto: ${question}`
      : where === 'unfiled'
        ? `Responde a partir de mis videos sin proyecto: ${question}`
        : `Responde a partir de mis videos: ${question}`,
  hitsNoneSemantic: 'Nada de lo dicho en los vídeos trata de esto. Prueba con otras palabras.',
  // 画面通道
  hitsTitleBoth: 'Dicho o visto en vídeos',
  hitsTitleVisual: 'Visto en vídeos e imágenes',
  hitsNoneVisual: 'Nada de lo dicho o visto coincide con esto. Prueba con otras palabras.',
  soundsLater: 'El sonido aún no se indexa en esta versión',
  visualBlocked: (block: 'model' | 'off' | 'lexical') =>
    block === 'model'
      ? 'Imagen: no hay ningún modelo semántico local instalado'
      : block === 'off'
        ? 'Imagen: el índice de imagen está desactivado. Actívalo en Ajustes › Índice semántico'
        : 'Imagen: se busca solo por significado, así que Texto exacto no las busca',
  framesTitle: 'Imagen',
  frameWhy: 'Imagen · significado parecido',
  frameWhyWeak: 'Imagen · relación débil',
  frameInFolder: (folder: string | null) => (folder ? `Carpeta indexada «${folder}» · solo lectura` : 'En una carpeta indexada · solo lectura'),
  frameCut: 'Recortado de la línea de tiempo',
  frameView: 'Ver en Space',
  frameNotInTimeline: 'Este momento se recortó de la línea de tiempo: el vídeo se abre sin mover el cabezal',
  frameGone: 'Esta imagen ya no está en el vídeo',
  frameHandoverDraft: (name: string, at: string | null) =>
    at === null ? `Mira esta imagen: «${name}»` : `Mira esta imagen de «${name}» en ${at}`,
};
