import type { RcAgentToolsMessages } from './rc-agent-tools.ts';
import { pluralForm } from '../../i18n.ts';
function exportKindLabel(kind: string): string { return ({ subtitles: 'subtítulos', transcript: 'transcripción', audio: 'audio', video: 'archivo de vídeo', portable: 'paquete portable', project: 'archivo de proyecto' } as Record<string, string>)[kind] ?? kind; }
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
 // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
 if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, guardando el archivo descargado en ${p.dir}`;
 const recognition = `${p.language ? `, idioma ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
 if (p.target === 'create') return `, crear un vídeo${p.name ? ` «${p.name}»` : ' (con el título de la página como nombre)'} y añadirlo a la línea de tiempo${p.transcribe ? `, después transcribirlo${recognition}${p.captions ? ' y crear una capa de subtítulos' : ''}` : ''}`;
 if (p.target === 'video') return `, importarlo al vídeo${p.transcribe ? ' y transcribirlo' : ''}`;
 if (p.target === 'project') return `, guardar en downloads/ del proyecto${p.transcribe ? ' y transcribir a TXT y SRT' : ''}`;
 if (p.target === 'download') return `, guardar en la carpeta Descargas${p.transcribe ? ' y transcribir a TXT y SRT' : ''}`;
 if (p.target === 'folder') return `, guardar en ${p.dir}${p.transcribe ? ' y transcribir a TXT y SRT' : ''}`;
 return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; usar las cookies de inicio de sesión de ${p.cookies}` : '';
}
const countEs = (n: number, one: string, other: string) => `${n} ${pluralForm('es', n, { one, other })}`;
export const es: RcAgentToolsMessages = {
 instructionsNotSet: 'No se han establecido las instrucciones de la sesión: el orden de montaje del Runtime es incorrecto', listSeparator: ', ', clauseSeparator: '; ',
 createVideoSummary: (p) => `Crear el vídeo «${p.name}»`,
 editsSummary: (p) => `${p.label} (${countEs(p.count, 'operación', 'operaciones')}: ${p.types})`, captionsSummary: (p) => `Añadir una capa de subtítulos${p.bilingual ? ' bilingües' : ''} para el documento ${p.documentId}`, captionsLabel: 'Añadir capa de subtítulos', undoSummary: (p) => `Deshacer el cambio ${p.transactionId}`, undoLatestSummary: 'Deshacer el último cambio', saveVersionSummary: (p) => `Guardar el estado actual como la versión «${p.name}»`, restoreVersionSummary: (p) => `Volver a la versión ${p.version}`, restoreBeforeVersionSummary: (p) => `Volver a antes de la versión ${p.version}`,
 deleteVideoSummary: (p) => `Eliminar el vídeo «${p.name}» (${p.path}): moverlo a la Papelera, desde donde se puede restaurar en Space durante ${countEs(p.days, 'día', 'días')}. Los archivos originales de materiales vinculados permanecen donde están`, importPackageSummary: (p) => `Abrir el paquete portable ${p.file}`, renameVideoLabel: 'Cambiar nombre del vídeo',
 putDocumentSummary: (p) => `Escribir una versión nueva del documento ${p.documentId}`, newDocumentSummary: (p) => `Crear un documento (${p.kind})`, updateDocumentLabel: (p) => `Actualizar el documento «${p.name}»`, newDocumentLabel: (p) => `Crear el documento «${p.name}»`, translationDocumentName: (p) => `Traducción en ${p.language}`, importAssetSummary: (p) => `Importar el material ${p.name}${p.place ? ' y añadirlo a la línea de tiempo' : ''}`, importAssetLabel: (p) => `Importar ${p.name}${p.place ? ' y añadirlo a la línea de tiempo' : ''}`,
  openMediaSaveSummary: (p) => `Descargar «${p.title}» de ${p.source} (${p.license}) en ${p.target} (se numera si el nombre ya existe, nunca se sobrescribe)`,
  openMediaDownloadSummary: (p) => `Descargar «${p.title}» de ${p.source} (${p.license}) e importarlo${p.place ? ' en la línea de tiempo' : ''}`,
  sfxSummary: (p) => `Generar el efecto de sonido «${p.recipe}» e importarlo${p.place ? ' en la línea de tiempo' : ''}`,
 
  replaceCompositionSummary: (p) => `Importar ${p.name} y reemplazar el clip ${p.clip} de la línea de tiempo`,
  replaceCompositionLabel: (p) => `Reemplazar el gráfico animado por ${p.name}`,
  pruneAssetsSummary: (p) => `Quitar del vídeo el material sin usar (${p.count}): ${p.names}`,
  pruneAssetsLabel: (p) => `Quitar material sin usar (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Prerrenderizar estos gráficos animados: ${p.items}` : 'Prerrenderizar todos los gráficos animados del vídeo sin prerrenderizado actualizado'),
  assembleSummary: (p) => `Colocar el plan de producción en la línea de tiempo: segmentos (${p.segments}), clips de metraje (${p.clips}), tarjetas (${p.cards}), marcas de agua (${p.watermarks})`,
  assembleTracksLabel: 'Preparar las pistas del plan de producción',
  assembleRoomLabel: (p) => `Hacer sitio para el segmento ${p.segment}`,
  assembleRemoveLabel: (p) => `Quitar elementos obsoletos del plan (${p.count})`,
  assembleNarrationLabel: (p) => `Colocar la narración (${p.count})`,
  assembleFootageLabel: (p) => `Colocar clips de metraje (${p.count})`,
  assembleWatermarkLabel: (p) => `Colocar marcas de agua (${p.count})`,
  assembleTransitionsLabel: 'Añadir transiciones al metraje',
  assembleMoveLabel: (p) => `Mover tarjetas (${p.count})`,
  assembleRecordName: 'Plan de producción',
  adoptChaptersSummary: (p) =>
    `Usar los capítulos de origen de ${p.asset} (${p.count})${p.existing ? `, reemplazando los capítulos actuales (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Usar capítulos de origen',
 transcribePurpose: (p) => `Transcribir el material ${p.assetId}`, transcribeSummary: (p) => `Transcribir el material ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`,
 speechPurpose: (p) => `Sintetizar voz (${countEs(p.chars, 'carácter', 'caracteres')})`, speechSummary: (p) => `Sintetizar voz (${countEs(p.chars, 'carácter', 'caracteres')}${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, voz ${p.voice}` : ''})`, imageInputsSpaceUnavailable: 'El catálogo de Space aún no está listo, así que no se pueden dar imágenes de entrada como entradas de Space', imageInputsPurpose: (p) => `Generar imagen (imágenes de entrada: ${p.inputs}): ${p.prompt}`, imagePurpose: (p) => `Generar imagen: ${p.prompt}`, musicPurpose: (p: { style: string }) => `Generar música: ${p.style}`, musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Generar ${p.mode === 'song' ? 'una canción' : 'música instrumental'}${p.seconds ? `, hasta ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.style}`, imageSummary: (p) => `Generar ${countEs(p.count, 'imagen', 'imágenes')}${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''}: ${p.prompt}`,
 cancelJobSummary: (p) => `Cancelar la tarea ${p.jobId}`, retryPipelineSummary: (p) => `Volver a ejecutar el flujo ${p.jobId} (${p.pipeline}, intento ${p.attempt}) desde el paso que falló`, saveArtifactSummary: (p) => `Guardar el resultado ${p.artifactId} como ${p.path}`, overwriteArtifactSummary: (p) => `Sobrescribir el archivo existente ${p.path} con el resultado ${p.artifactId}`,
 exportSummary: (p) => {
 const range = p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} s` : p.rangeCount !== null ? `, ${countEs(p.rangeCount, 'intervalo', 'intervalos')}` : '';
 const size = p.width !== null && p.height !== null ? `, ${p.width}×${p.height}` : p.width !== null ? `, ancho ${p.width}` : p.height !== null ? `, alto ${p.height}` : '';
 const source = p.originalOnly ? ', solo audio original' : p.dubGroupId ? `, solo doblaje ${p.dubGroupId}` : '';
 return `Exportar ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` como ${p.fileName}` : ''}${p.overwrite ? ', sobrescribiendo el archivo existente' : ''}`;
 },
 installToolSummary: (p) => `Instalar ${p.tool} ${p.version} (${p.estimated ? `unos ${p.size}` : p.size}, ${p.license}) desde ${p.url} para descargar vídeos desde enlaces; descargar desde ${p.host} lo necesita`, linkImportSummary: (p) => `Descargar desde ${p.host} con ${p.tool}${p.version ? ` ${p.version}` : ''}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
 linkImportConsentSummary: (p) => `Permitir a BaoCut usar ${p.tool}${p.version ? ` ${p.version}` : ''} en este ordenador${p.path ? ` (${p.path})` : ''} para descargar vídeos de sitios web y descargar desde ${p.host}: ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
 downloadSaveSummary: (p) => `Copiar ${p.source} (${p.size}) de la carpeta de trabajo a la carpeta Descargas: ${p.target} (se numera si el nombre ya existe, nunca se sobrescribe)`,
 grantSummary: (p) => `Compartir datos con ${p.recipients}: ${p.items}`, grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? 'sin límite de llamadas' : `hasta ${countEs(p.maxCalls, 'llamada', 'llamadas')}`})`,
 testModelSummary: (p) => `Comprobar el paquete de modelos local ${p.bundleId}: ejecutarlo de principio a fin con una muestra fija`, installModelSummary: (p) => `Descargar el modelo local ${p.bundleId}: ${p.estimated ? `unos ${p.size} (tamaño desconocido, estimado)` : p.size}${p.resumed ? `, reanudando ${p.resumed} ya descargados` : ''}, desde ${p.source} (${p.parts})`,
 registerProjectSummary: (p) => `Registrar la carpeta existente ${p.path} como proyecto${p.name ? ` (${p.name})` : ''}`, createProjectSummary: (p) => `Crear la carpeta de proyecto ${p.path}${p.name ? ` (${p.name})` : ''}`, adoptSessionSummary: (p) => `Crear un proyecto ${p.name ? `«${p.name}»` : 'con el nombre del primer vídeo'} y mover a él los vídeos y archivos de esta sesión`,
  bindSessionSummary: (p) =>
    `${p.action}, en ${p.project ? `el proyecto «${p.project}» (${p.path})` : `${p.path} (se registra como proyecto nuevo)`}; esta sesión pasa a ese proyecto y los vídeos y archivos de su carpeta de trabajo se mueven con ella`,
  adoptSessionIntoSummary: (p) =>
    `Mover esta sesión a ${p.project ? `el proyecto «${p.project}» (${p.path})` : `${p.path} (se registra como proyecto nuevo)`}, junto con los vídeos y archivos de su carpeta de trabajo`,
  deriveVideoSummary: (p) => `Crear el vídeo derivado «${p.name}» a partir de ${p.from}–${p.to} de este vídeo`,
  deriveVideoLabel: (p) => `Derivado de «${p.name}»`,
  derivationDocumentName: 'Origen de la derivación',
  deriveRangeEmpty: 'El intervalo queda vacío al ajustarlo a fotogramas',
  deriveUnsupportedItem: (p) => `El intervalo contiene un clip que no se puede copiar a un vídeo derivado (${p.kind})`,
  deriveParentUnplaced: 'Este vídeo no está en una carpeta de proyecto o de sesión, así que no se puede crear un vídeo derivado a su lado',
  derivePanelsInvalid: (p) =>
    `Una división ${p.layout} necesita ${p.layout === 'grid' ? 'exactamente 4' : p.layout === 'spotlight' ? 'exactamente 3' : '2 o 3'} paneles, pero se dieron ${p.count}`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Una división spotlight necesita main: el índice (0–2) del panel que va arriba' : `Solo una división spotlight admite main; quítalo de la división ${p.layout}`,
  shotsRangeEmpty: 'El intervalo queda vacío al ajustarlo a fotogramas',
  shotsRangeTooLong: (p) => `El intervalo dura más de ${p.minutes} minutos; detecta los planos por partes más cortas`,
  shotsNoSpeakers: 'La transcripción de este video aún no distingue dos o más hablantes; identifica primero a los hablantes',
  shotsNotSingleCamera: 'La mayoría de los fotogramas muestreados no muestran las mismas 2–4 caras, así que no es una sola cámara abierta',
  shotsSpeakersUnmatched: 'No se pudo saber qué cara de la imagen corresponde a ninguno de los hablantes',
  shotsFacesUnavailable: 'La detección de caras no está disponible',
  installFootageToolSummary: (p) => `Instalar ${p.tool} ${p.version} (${p.size}, ${p.license}) desde ${p.url} para procesar material de vídeo`,
  footageSummary: (p) => `${p.tool}: procesar archivos (${p.count}) con ${p.executor} y guardar los resultados en ${p.dir}`,
  separateAudioSummary: (p) => `Separar audio (${p.count} archivos) en ${p.stems} pistas con ${p.model} y guardar los WAV en ${p.dir}`,
  installUpscalerSummary: (p) => `Instalar ${p.tool} ${p.version} (${p.size}, ${p.license}) desde ${p.url} para ampliar imágenes`,
  upscaleSummary: (p) => `Ampliar imágenes (${p.count}) ${p.scale}× con ${p.executor} y guardar los PNG en ${p.dir}`,
  enhanceSummary: (p) => `Mejorar imágenes (${p.count}) al mismo tamaño con ${p.executor} y guardar los PNG en ${p.dir}`,
  imageEditSummary: (p) => `${p.tool}: procesar imágenes (${p.count}) con ${p.executor} y guardar los PNG en ${p.dir}`,
  imageEditDefaultModel: 'el modelo de imagen predeterminado',
  upscaleGenerativeSummary: (p) => `Enviar imágenes (${p.count}) a ${p.model} para redibujarlas ${p.scale}× más grandes y guardar los PNG en ${p.dir}`,
  saveElementSummary: (p) => `Guardar ${p.path} como plantilla de elemento «${p.name}» para todos los proyectos de este equipo`,
  copyElementSummary: (p) => `Copiar la plantilla de elemento «${p.name}» en ${p.path}`,
  browserReadSummary: (p) => `Leer la página web ${p.url}`,
  browserReadManySummary: (p) => `Leer ${p.count} páginas web de ${p.hosts}`,
  browserOpenSummary: (p) => `Abrir ${p.url} en el navegador integrado`,
  browserActClick: (p) => `Hacer clic en «${p.target}» en ${p.site}`,
  browserActDoubleClick: (p) => `Hacer doble clic en «${p.target}» en ${p.site}`,
  browserActType: (p) => `Escribir «${p.text}» en «${p.target}» en ${p.site}`,
  browserActTypeSubmit: (p) => `Escribir «${p.text}» en «${p.target}» en ${p.site} y pulsar Intro`,
  browserActFill: (p) => `Rellenar «${p.target}» con «${p.text}» en ${p.site}`,
  browserActSelect: (p) => `Elegir «${p.values}» en «${p.target}» en ${p.site}`,
  browserActPress: (p) => `Pulsar ${p.key} en ${p.site}`,
  browserActPressIn: (p) => `Pulsar ${p.key} en «${p.target}» en ${p.site}`,
  browserActHover: (p) => `Señalar «${p.target}» en ${p.site}`,
  browserActScroll: (p) => `Desplazar la página en ${p.site}`,
  browserActNavigate: (p) => `Ir de ${p.site} a ${p.url} en la misma pestaña`,
  browserActBack: (p) => `Volver una página en ${p.site}`,
  browserActForward: (p) => `Avanzar una página en ${p.site}`,
  browserActReload: (p) => `Recargar la página en ${p.site}`,
  browserActWait: (p) => `Esperar a la página en ${p.site}`,
  browserActUpload: (p) => `Subir ${p.files} a «${p.target}» en ${p.site}`,
  browserActSends: (p) => `${p.summary}. Esto envía: ${p.fields}`,
  browserActField: (p) => `${p.name}: «${p.value}»`,
  browserActFieldHidden: (p) => `${p.name}: •••`,
  browserActAcceptDialog: (p) => `${p.summary}, y aceptar la confirmación que pide la página`,
};
