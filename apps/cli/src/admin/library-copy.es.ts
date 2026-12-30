import type { LibraryMessages } from './library-copy.ts';
import { pluralForm } from '@baocut/protocol';
export const es: LibraryMessages = {
 help: `Uso:
  baocut library import <file>     Importar un archivo de intercambio, detectando el tipo por contenido (no
                                   extensión): glosarios Markdown, paquetes de voces .bcvoice, JSON de colores
                                   y estilos de subtítulos del kit de marca, pegatinas Lottie, imágenes, vídeos y fuentes
  baocut library export <library> <id> <path>
                                   Exportar la versión actual: glosarios como Markdown, voces como .bcvoice,
                                   materiales de marca como archivo original; no se sobrescribe un destino existente
  baocut library remove <library> <id>
                                   Eliminar un elemento (no afecta al contenido ya copiado a vídeos)
  baocut library voice-clone <voice id> --provider <id> [--name <name>]
                                   Subir la grabación de referencia de la voz al proveedor para crear un clon
                                   (elevenlabs, google o volcengine): requiere declaración de consentimiento y autorización
                                   de envío de datos que cubra "audio" (baocut grants create); es una tarea, Ctrl-C cancela
  baocut library voice-clone-remove <voice id> --provider <id> [--local-only]
                                   Eliminar un clon: pide al proveedor eliminarlo primero y después borra
                                   el registro si termina bien; --local-only solo borra el registro local
  baocut library voice-link [<voice id>] --provider <id> --voice-id <ID de voz del proveedor>
                           [--name <name>] [--language <tag>] [--consent]
                                   Usar una voz que ya tienes en el proveedor: guarda su ID en una voz de la biblioteca, o en
                                   una nueva si no se indica voice id (entonces --name es obligatorio). No se sube ni se comprueba
                                   nada. --consent declara que es tu propia voz o que tienes permiso de la persona (obligatorio
                                   salvo que la voz ya tenga declaración de consentimiento)
  baocut library voice-unlink <voice id> --provider <id>
                                   Quitar el ID de voz guardado en este ordenador; la voz del proveedor no cambia
  baocut library video-selection <video id> [options]
                                   Elementos de biblioteca activados en el vídeo (guardados en él, se puede deshacer): se muestran
                                   sin opciones; las partes proporcionadas se reemplazan completas y el resto no cambia.
                                   Los vídeos nuevos activan automáticamente los glosarios marcados como "activado por defecto"
    --transcribe-glossaries <id,…> Glosarios de transcripción (usados cuando una transcripción
                                   no especifica ninguno); una cadena vacía los borra
    --translate-glossaries <id,…>  Glosarios de traducción (usados por translate y la
                                   traducción de dub); una cadena vacía los borra
    --speaker-voice <transcript id>:<speaker>=<voice>[@<Provider>]
                                   Voz de un hablante (repetible, reemplazada completa):
                                   library:<id> o ID de voz de un proveedor (entonces con @Provider)
    --clear-speaker-voices         Borrar las voces de los hablantes`,
 importUsage: 'Uso: baocut library import <file>', exportUsage: 'Uso: baocut library export <glossaries|voices|brand> <id> <path>', removeUsage: 'Uso: baocut library remove <glossaries|voices|brand> <id>', voiceCloneUsage: 'Uso: baocut library voice-clone <voice id> --provider <id> [--name <name>]', voiceCloneRemoveUsage: 'Uso: baocut library voice-clone-remove <voice id> --provider <id> [--local-only]', videoSelectionUsage: 'Uso: baocut library video-selection <video id> [--translate-glossaries <id,…>] [--speaker-voice …]…',
 imported: (label, id, name) => `Importado a ${label}: ${id}  ${name}`, exported: (id, version, file, bytes) => `Exportado ${id}, versión ${version}, a ${file} (${bytes} ${pluralForm('es', bytes, { one: 'byte', other: 'bytes' })})`, deleted: (id) => `Eliminado ${id}`, remoteCloneOutcome: { deleted: 'eliminado remotamente', 'not-found': 'la voz ya no estaba en el servicio remoto', skipped: 'sin contactar al servicio remoto' }, voiceCloneManual: (id, provider, voiceId) => `Borrado el registro del clon de ${id} en ${provider}. ${provider} no tiene una API para eliminar voces: el clon (ID de voz ${voiceId}) sigue en tu cuenta; elimínalo en la plataforma del proveedor`, voiceCloneRemoved: (id, provider, remote) => `Eliminado el clon de ${id} en ${provider} (${remote})`, libraryLabels: { glossaries: 'Glosario', voices: 'Voz', brand: 'Kit de marca' }, unknownLibrary: (text) => `No existe esa biblioteca: ${text ?? '(falta)'}. Disponibles: glossaries, voices, brand`, speakerVoiceFormat: (text) => `--speaker-voice acepta <transcript id>:<speaker>=<voice>[@<Provider>]; se recibió ${text}`, listSep: ', ', none: '(ninguno)', selectionHead: (videoId, documentId, revision) => `Vídeo ${videoId}${documentId ? ` (documento library-selection ${documentId}, versión ${revision})` : ' (aún no hay nada activado)'}`, transcribeGlossaries: (list) => `Glosarios de transcripción: ${list}`, translateGlossaries: (list) => `Glosarios de traducción: ${list}`, speakerVoicesNone: 'Voces de hablantes: (ninguna)', speakerVoice: (documentId, speakerId, voice, providerId) => `Voz del hablante: ${documentId}:${speakerId} = ${voice}${providerId ? ` (solo en ${providerId})` : ''}`,
  voiceLinkUsage: 'Uso: baocut library voice-link [<voice id>] --provider <id> --voice-id <ID de voz del proveedor> [--name <name>] [--language <tag>] [--consent]',
  voiceUnlinkUsage: 'Uso: baocut library voice-unlink <voice id> --provider <id>',
  voiceConsentStatement: 'Es mi propia voz o tengo permiso de la persona',
  voiceLinked: (id, provider) => `ID de voz de ${provider} guardado en la voz ${id}; úsala como library:${id}`,
  voiceUnlinked: (id, provider) => `ID de voz de ${provider} quitado de la voz ${id}; la voz del proveedor no cambia`,
};
