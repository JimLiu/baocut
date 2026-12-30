import type { RcLibraryMessages } from './rc-library.ts';
export const es: RcLibraryMessages = {
 problemSeparator: '; ', referenceUndecodable: (p) => `La grabación de referencia no se puede decodificar: ${p.problems}`, clonesNotReady: 'La clonación de voz aún no está lista', entryHasNoFile: 'Este elemento no tiene un archivo',
 notCopyable: (p) => `${p.library === 'glossaries' ? 'Los glosarios' : p.library === 'voices' ? 'Las voces' : 'Los colores'} no se pueden copiar directamente a un vídeo: los glosarios se eligen al transcribir y traducir, las voces al sintetizar voz y los colores al editar estilos`,
 captionItemIdsStyleOnly: 'captionItemIds solo se aplica a estilos de subtítulos', addFromLibraryLabel: (p) => `Añadir «${p.name}» desde la biblioteca`, duplicateGlossaries: (p) => `glossaries.${p.step} lista el mismo glosario más de una vez`, tooManyGlossaries: (p) => `Cada paso puede usar como máximo ${p.max} glosarios`,
 glossaryWrongStep: (p) => `«${p.name}» es un glosario de ${p.transcription ? 'transcripción' : 'traducción'} y no se puede usar para ${p.transcribeStep ? 'transcribir' : 'traducir'}`,
 selectionDocumentName: 'Elementos de biblioteca en uso', changeSelectionLabel: 'Cambiar elementos de biblioteca en uso', adoptDefaultsLabel: 'Usar los elementos predeterminados de la biblioteca', noDocumentIdAfterWrite: 'No se obtuvo un ID de documento después de escribir', speakerBoundTwice: (p) => `El hablante ${p.speakerId} está asignado dos veces`,
 noSuchDocument: (p) => `El vídeo no tiene el documento ${p.documentId}`, documentNotSpeech: (p) => `El documento ${p.documentId} es ${p.kind}; los hablantes solo existen en transcripciones (speech)`, speakerNotInTranscript: (p) => `La transcripción ${p.documentId} no tiene el hablante ${p.speakerId}`,
 libraryVoiceNoProvider: 'Las voces de la biblioteca se sustituyen por el clon del proveedor elegido para el doblaje: no pases providerId', outputNotFound: 'El resultado no existe', pathNotAbsolute: 'La ruta del archivo debe ser absoluta',
 serviceClientNoLibraryVoice: 'Los clientes de servicios externos no pueden usar voces de la biblioteca', clonerNotConfigured: (p) => `${p.label} no está activado o no tiene clave, por lo que no se pueden clonar voces`, cloneExists: (p) => `La voz «${p.name}» ya tiene un clon válido en ${p.label}`, clonePurpose: (p) => `Clonar la voz «${p.name}»`, noClone: 'Esta voz no tiene un clon en este proveedor',
 remoteCloneNotDeleted: (p) => `El clon de ${p.label} no se eliminó, por lo que se conservó el registro: ${p.reason}`, cloneUnsupported: (p) => `${p.providerId} no tiene una API de clonación de voz`, cloneVersionGone: 'La versión de voz que clonar ya no existe', oldCloneManualDelete: (p) => `El clon antiguo reemplazado (${p.voiceId}) sigue en tu cuenta de ${p.label}. ${p.label} no tiene una API para eliminar voces: elimínalo en su plataforma`, oldCloneNotDeleted: (p) => `El clon anterior reemplazado (${p.voiceId}) no se eliminó de ${p.label}: ${p.reason}`,
  cloneNeedsReference: (p: { name: string }) => `La voz «${p.name}» no tiene grabación, así que no se puede clonar`,
  cloneInProgress: (p: { name: string; label: string }) =>
    `La voz «${p.name}» se está clonando en ${p.label}. Espera a que termine o cancélalo antes de añadir un ID de voz`,
  linkUnsupported: (p: { label: string }) => `Ningún modelo de voz de ${p.label} acepta un ID de voz personalizado`,
  linkBlocksClone: (p: { name: string; label: string }) =>
    `La voz «${p.name}» usa tu propio ID de voz en ${p.label}. Quita el ID de voz antes de clonarla`,
};
