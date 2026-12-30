import type { RcLibraryMessages } from './rc-library.ts';

export const fr: RcLibraryMessages = {
  problemSeparator: ' ; ', referenceUndecodable: (p) => `Impossible de décoder l’enregistrement de référence : ${p.problems}`, clonesNotReady: 'Le clonage de voix n’est pas encore prêt', entryHasNoFile: 'Cet élément n’a pas de fichier',
  notCopyable: (p) => `${p.library === 'glossaries' ? 'Les glossaires' : p.library === 'voices' ? 'Les voix' : 'Les couleurs'} ne peuvent pas être copiés directement dans une vidéo : les glossaires sont choisis pendant la transcription et la traduction, les voix pendant la synthèse vocale, et les couleurs pendant la modification des styles`,
  captionItemIdsStyleOnly: 'captionItemIds s’applique uniquement aux styles de sous-titres', addFromLibraryLabel: (p) => `Ajouter « ${p.name} » depuis la bibliothèque`, duplicateGlossaries: (p) => `glossaries.${p.step} liste le même glossaire plusieurs fois`, tooManyGlossaries: (p) => `Chaque étape peut utiliser au maximum ${p.max} glossaires`,
  glossaryWrongStep: (p) => `« ${p.name} » est un glossaire de ${p.transcription ? 'transcription' : 'traduction'} et ne peut pas être utilisé pour la ${p.transcribeStep ? 'transcription' : 'traduction'}`, selectionDocumentName: 'Éléments de bibliothèque utilisés', changeSelectionLabel: 'Changer les éléments de bibliothèque utilisés', adoptDefaultsLabel: 'Utiliser les éléments par défaut de la bibliothèque',
  noDocumentIdAfterWrite: 'Aucun ID de document obtenu après l’écriture', speakerBoundTwice: (p) => `Le locuteur ${p.speakerId} est attribué deux fois`, noSuchDocument: (p) => `La vidéo n’a pas de document ${p.documentId}`, documentNotSpeech: (p) => `Le document ${p.documentId} est ${p.kind} ; les locuteurs existent uniquement dans les transcriptions (speech)`,
  speakerNotInTranscript: (p) => `La transcription ${p.documentId} n’a pas de locuteur ${p.speakerId}`, libraryVoiceNoProvider: 'Les voix de bibliothèque sont remplacées par le clone du fournisseur choisi pour le doublage : ne transmettez pas providerId', outputNotFound: 'Le résultat n’existe pas', pathNotAbsolute: 'Le chemin du fichier doit être absolu',
  serviceClientNoLibraryVoice: 'Les clients de services externes ne peuvent pas utiliser les voix de la bibliothèque', clonerNotConfigured: (p) => `${p.label} est désactivé ou n’a pas de clé ; les voix ne peuvent donc pas être clonées`, cloneExists: (p) => `La voix « ${p.name} » a déjà un clone valide sur ${p.label}`,
  clonePurpose: (p) => `Cloner la voix « ${p.name} »`, noClone: 'Cette voix n’a pas de clone chez ce fournisseur', remoteCloneNotDeleted: (p) => `Le clone sur ${p.label} n’a pas été supprimé ; l’enregistrement a donc été conservé : ${p.reason}`, cloneUnsupported: (p) => `${p.providerId} n’a pas d’API de clonage vocal`,
  cloneVersionGone: 'La version de la voix à cloner n’existe plus', oldCloneManualDelete: (p) => `L’ancien clone remplacé (${p.voiceId}) est toujours dans votre compte ${p.label}. ${p.label} n’a pas d’API pour supprimer des voix : supprimez-le sur sa plateforme`, oldCloneNotDeleted: (p) => `L’ancien clone remplacé (${p.voiceId}) n’a pas été supprimé de ${p.label} : ${p.reason}`,
  cloneNeedsReference: (p: { name: string }) => `La voix « ${p.name} » n’a pas d’enregistrement et ne peut pas être clonée`,
  cloneInProgress: (p: { name: string; label: string }) =>
    `La voix « ${p.name} » est en cours de clonage sur ${p.label}. Attendez la fin ou annulez avant d’ajouter un ID de voix`,
  linkUnsupported: (p: { label: string }) => `Aucun modèle vocal de ${p.label} n’accepte un ID de voix personnalisé`,
  linkBlocksClone: (p: { name: string; label: string }) =>
    `La voix « ${p.name} » utilise votre propre ID de voix sur ${p.label}. Retirez l’ID de voix avant de la cloner`,
};
