import type { RcAgentToolsMessages } from './rc-agent-tools.ts';
import { pluralForm } from '../../i18n.ts';

function exportKindLabel(kind: string): string {
  switch (kind) { case 'subtitles': return 'les sous-titres'; case 'transcript': return 'la transcription'; case 'audio': return 'l’audio'; case 'video': return 'le fichier vidéo'; case 'portable': return 'le paquet portable'; case 'project': return 'le fichier de projet'; default: return kind; }
}
function linkImportAfter(p: { target: string; name: string | null; transcribe: boolean; language: string | null; provider: string | null; model: string | null; captions: boolean; dir?: string | null }): string {
  // 文件放进指定目录：导入视频的照常说完，再说文件放在哪。
  if (p.dir && (p.target === 'create' || p.target === 'video')) return `${linkImportAfter({ ...p, dir: null })}, en enregistrant le fichier téléchargé dans ${p.dir}`;
  const recognition = `${p.language ? `, langue ${p.language}` : ''}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`;
  if (p.target === 'create') return `, créer une vidéo${p.name ? ` « ${p.name} »` : ' (nommée d’après le titre de la page)'} et l’ajouter à la timeline${p.transcribe ? `, puis la transcrire${recognition}${p.captions ? ' et créer un calque de sous-titres' : ''}` : ''}`;
  if (p.target === 'video') return `, l’importer dans la vidéo${p.transcribe ? ' et la transcrire' : ''}`;
  if (p.target === 'project') return `, l’enregistrer dans downloads/ du projet${p.transcribe ? ' et la transcrire en TXT et SRT' : ''}`;
  if (p.target === 'download') return `, l’enregistrer dans le dossier Téléchargements${p.transcribe ? ' et la transcrire en TXT et SRT' : ''}`;
  if (p.target === 'folder') return `, l’enregistrer dans ${p.dir}${p.transcribe ? ' et la transcrire en TXT et SRT' : ''}`;
  return '';
}

function linkImportCookies(p: { cookies: string | null }): string {
  return p.cookies ? `; utiliser les cookies de connexion de ${p.cookies}` : '';
}

export const fr: RcAgentToolsMessages = {
  instructionsNotSet: 'Les instructions de session n’ont pas été définies : l’ordre d’assemblage du Runtime est incorrect', listSeparator: ', ', clauseSeparator: ' ; ',
  createVideoSummary: (p) => `Créer la vidéo « ${p.name} »`,
  editsSummary: (p) => `${p.label} (${p.count} ${pluralForm('fr', p.count, { one: 'opération', other: 'opérations' })} : ${p.types})`,
  captionsSummary: (p) => `Ajouter un calque de sous-titres ${p.bilingual ? 'bilingue ' : ''}pour le document ${p.documentId}`, captionsLabel: 'Ajouter un calque de sous-titres',
  undoSummary: (p) => `Annuler la modification ${p.transactionId}`, undoLatestSummary: 'Annuler la dernière modification', saveVersionSummary: (p) => `Enregistrer l’état actuel comme version « ${p.name} »`, restoreVersionSummary: (p) => `Revenir à la version ${p.version}`, restoreBeforeVersionSummary: (p) => `Revenir avant la version ${p.version}`,
  deleteVideoSummary: (p) => `Supprimer la vidéo « ${p.name} » (${p.path}) : la déplacer dans la corbeille, où elle peut être restaurée dans Space pendant ${p.days} ${pluralForm('fr', p.days, { one: 'jour', other: 'jours' })}. Les fichiers originaux des médias liés restent à leur emplacement`,
  importPackageSummary: (p) => `Ouvrir le paquet portable ${p.file}`, renameVideoLabel: 'Renommer la vidéo', putDocumentSummary: (p) => `Écrire une nouvelle version du document ${p.documentId}`,
  newDocumentSummary: (p) => `Créer un document (${p.kind})`, updateDocumentLabel: (p) => `Mettre à jour le document « ${p.name} »`, newDocumentLabel: (p) => `Créer le document « ${p.name} »`, translationDocumentName: (p) => `Traduction en ${p.language}`,
  importAssetSummary: (p) => `Importer le média ${p.name}${p.place ? ' et l’ajouter à la timeline' : ''}`, importAssetLabel: (p) => `Importer ${p.name}${p.place ? ' et l’ajouter à la timeline' : ''}`,
  openMediaSaveSummary: (p) => `Télécharger « ${p.title} » depuis ${p.source} (${p.license}) vers ${p.target} (numéroté si le nom existe déjà, jamais écrasé)`,
  openMediaDownloadSummary: (p) => `Télécharger « ${p.title} » depuis ${p.source} (${p.license}) et l’importer${p.place ? ' dans la timeline' : ''}`,
  sfxSummary: (p) => `Générer l’effet sonore « ${p.recipe} » et l’importer${p.place ? ' dans la timeline' : ''}`,
  replaceCompositionSummary: (p) => `Importer ${p.name} et remplacer le clip ${p.clip} de la timeline`,
  replaceCompositionLabel: (p) => `Remplacer le graphisme animé par ${p.name}`,
  pruneAssetsSummary: (p) => `Retirer de la vidéo les médias inutilisés (${p.count}) : ${p.names}`,
  pruneAssetsLabel: (p) => `Retirer les médias inutilisés (${p.count})`,
  bakeCompositionsSummary: (p) => (p.items ? `Précalculer ces graphismes animés : ${p.items}` : 'Précalculer tous les graphismes animés de la vidéo dont le rendu manque ou est périmé'),
  assembleSummary: (p) => `Placer le plan de production sur la timeline : segments (${p.segments}), plans tournés (${p.clips}), cartes (${p.cards}), filigranes (${p.watermarks})`,
  assembleTracksLabel: 'Préparer les pistes du plan de production',
  assembleRoomLabel: (p) => `Faire de la place pour le segment ${p.segment}`,
  assembleRemoveLabel: (p) => `Retirer les éléments obsolètes du plan (${p.count})`,
  assembleNarrationLabel: (p) => `Placer la narration (${p.count})`,
  assembleFootageLabel: (p) => `Placer les plans tournés (${p.count})`,
  assembleWatermarkLabel: (p) => `Placer les filigranes (${p.count})`,
  assembleTransitionsLabel: 'Ajouter des transitions aux plans tournés',
  assembleMoveLabel: (p) => `Déplacer des cartes (${p.count})`,
  assembleRecordName: 'Plan de production',
  adoptChaptersSummary: (p) =>
    `Reprendre les chapitres d’origine de ${p.asset} (${p.count})${p.existing ? `, en remplaçant les chapitres actuels (${p.existing})` : ''}`,
  adoptChaptersLabel: 'Reprendre les chapitres d’origine',
  transcribePurpose: (p) => `Transcrire le média ${p.assetId}`, transcribeSummary: (p) => `Transcrire le média ${p.assetId}${p.provider ? ` (${p.provider}${p.model ? ` ${p.model}` : ''})` : ''}`,
  speechPurpose: (p) => `Synthétiser la voix (${p.chars} ${pluralForm('fr', p.chars, { one: 'caractère', other: 'caractères' })})`,
  speechSummary: (p) => `Synthétiser la voix (${p.chars} ${pluralForm('fr', p.chars, { one: 'caractère', other: 'caractères' })}${p.provider ? `, ${p.provider}` : ''}${p.voice ? `, voix ${p.voice}` : ''})`,
  imageInputsSpaceUnavailable: 'Le catalogue Space n’est pas encore prêt : impossible de donner des images d’entrée par entrée Space',
  imageInputsPurpose: (p) => `Générer une image (images d’entrée : ${p.inputs}) : ${p.prompt}`,
  imagePurpose: (p) => `Générer une image : ${p.prompt}`,
  musicPurpose: (p: { style: string }) => `Générer de la musique : ${p.style}`,
  musicSummary: (p: { mode: string; seconds: number | null; provider: string | null; style: string }) => `Générer ${p.mode === 'song' ? 'une chanson' : 'un morceau instrumental'}${p.seconds ? `, jusqu’à ${p.seconds} s` : ''}${p.provider ? `, ${p.provider}` : ''} : ${p.style}`, imageSummary: (p) => `Générer ${p.count} ${pluralForm('fr', p.count, { one: 'image', other: 'images' })}${p.size ? `, ${p.size}` : ''}${p.provider ? `, ${p.provider}` : ''} : ${p.prompt}`,
  cancelJobSummary: (p) => `Annuler la tâche ${p.jobId}`, retryPipelineSummary: (p) => `Relancer le processus ${p.jobId} (${p.pipeline}, tentative ${p.attempt}) depuis l’étape en échec`,
  saveArtifactSummary: (p) => `Enregistrer le résultat ${p.artifactId} sous ${p.path}`, overwriteArtifactSummary: (p) => `Écraser le fichier existant ${p.path} avec le résultat ${p.artifactId}`,
  exportSummary: (p) => {
    const range = p.rangeStart !== null ? `, ${p.rangeStart}–${p.rangeEnd} s` : p.rangeCount !== null ? `, ${p.rangeCount} ${pluralForm('fr', p.rangeCount, { one: 'plage', other: 'plages' })}` : '';
    const size = p.width !== null && p.height !== null ? `, ${p.width}×${p.height}` : p.width !== null ? `, largeur ${p.width}` : p.height !== null ? `, hauteur ${p.height}` : '';
    const source = p.originalOnly ? ', audio original uniquement' : p.dubGroupId ? `, doublage ${p.dubGroupId} uniquement` : '';
    return `Exporter ${exportKindLabel(p.kind)} (${p.format}${range}${size}${source})${p.fileName ? ` sous ${p.fileName}` : ''}${p.overwrite ? ', en écrasant le fichier existant' : ''}`;
  },
  installToolSummary: (p) => `Installer ${p.tool} ${p.version} (${p.estimated ? `environ ${p.size}` : p.size}, ${p.license}) depuis ${p.url} pour télécharger des vidéos depuis des liens ; le téléchargement depuis ${p.host} en a besoin`,
  linkImportSummary: (p) => `Télécharger depuis ${p.host} avec ${p.tool}${p.version ? ` ${p.version}` : ''} : ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  linkImportConsentSummary: (p) => `Autoriser BaoCut à utiliser ${p.tool}${p.version ? ` ${p.version}` : ''} sur cet ordinateur${p.path ? ` (${p.path})` : ''} pour télécharger des vidéos depuis des sites web, et télécharger depuis ${p.host} : ${p.url}${linkImportAfter(p)}${linkImportCookies(p)}`,
  downloadSaveSummary: (p) => `Copier ${p.source} (${p.size}) du dossier de travail vers le dossier Téléchargements : ${p.target} (numéroté si le nom existe déjà, jamais écrasé)`,
  grantSummary: (p) => `Partager des données avec ${p.recipients} : ${p.items}`, grantSummaryItem: (p) => `${p.purpose} (${p.maxCalls === null ? 'sans limite d’appels' : `${p.maxCalls} ${pluralForm('fr', p.maxCalls, { one: 'appel maximum', other: 'appels maximum' })}`})`,
  testModelSummary: (p) => `Vérifier le paquet de modèle local ${p.bundleId} : l’exécuter de bout en bout sur un exemple fixe`,
  installModelSummary: (p) => `Télécharger le modèle local ${p.bundleId} : ${p.estimated ? `environ ${p.size} (taille inconnue, estimée)` : p.size}${p.resumed ? `, reprise des ${p.resumed} déjà téléchargés` : ''}, depuis ${p.source} (${p.parts})`,
  registerProjectSummary: (p) => `Enregistrer le dossier existant ${p.path} comme projet${p.name ? ` (${p.name})` : ''}`, createProjectSummary: (p) => `Créer le dossier du projet ${p.path}${p.name ? ` (${p.name})` : ''}`, adoptSessionSummary: (p) => `Créer un projet ${p.name ? `« ${p.name} »` : 'nommé d’après la première vidéo'} et y déplacer les vidéos et fichiers de cette session`,
  bindSessionSummary: (p) =>
    `${p.action}, dans ${p.project ? `le projet « ${p.project} » (${p.path})` : `${p.path} (enregistré comme nouveau projet)`} ; cette session rejoint ce projet, et les vidéos et fichiers de son dossier de travail y sont déplacés`,
  adoptSessionIntoSummary: (p) =>
    `Déplacer cette session dans ${p.project ? `le projet « ${p.project} » (${p.path})` : `${p.path} (enregistré comme nouveau projet)`}, avec les vidéos et fichiers de son dossier de travail`,
  deriveVideoSummary: (p) => `Créer la vidéo dérivée « ${p.name} » à partir de ${p.from}–${p.to} de cette vidéo`,
  deriveVideoLabel: (p) => `Dérivée de « ${p.name} »`,
  derivationDocumentName: 'Origine de la dérivation',
  deriveRangeEmpty: 'La plage est vide une fois alignée sur les images',
  deriveUnsupportedItem: (p) => `La plage contient un clip qui ne peut pas être copié dans une vidéo dérivée (${p.kind})`,
  deriveParentUnplaced: 'Cette vidéo n’est pas dans un dossier de projet ou de session : impossible de créer une vidéo dérivée à côté',
  derivePanelsInvalid: (p) =>
    `Un écran partagé ${p.layout} nécessite ${p.layout === 'grid' ? 'exactement 4' : p.layout === 'spotlight' ? 'exactement 3' : '2 ou 3'} panneaux, mais ${p.count} ont été fournis`,
  derivePanelsMain: (p) =>
    p.layout === 'spotlight' ? 'Un écran partagé spotlight nécessite main : l’indice (0–2) du panneau placé en haut' : `Seul un écran partagé spotlight accepte main ; retirez-le de l’écran partagé ${p.layout}`,
  shotsRangeEmpty: 'La plage est vide une fois alignée sur les images',
  shotsRangeTooLong: (p) => `La plage dépasse ${p.minutes} minutes : détectez les plans par morceaux plus courts`,
  shotsNoSpeakers: 'La transcription de cette vidéo ne distingue pas encore deux interlocuteurs ou plus ; identifiez d’abord les interlocuteurs',
  shotsNotSingleCamera: 'La plupart des images échantillonnées ne montrent pas les mêmes 2 à 4 visages : ce n’est pas une seule caméra en plan large',
  shotsSpeakersUnmatched: 'Impossible de savoir quel visage à l’écran correspond à l’un des interlocuteurs',
  shotsFacesUnavailable: 'La détection de visages n’est pas disponible',
  installFootageToolSummary: (p) => `Installer ${p.tool} ${p.version} (${p.size}, ${p.license}) depuis ${p.url} pour traiter des séquences vidéo`,
  footageSummary: (p) => `${p.tool} : traiter des fichiers (${p.count}) avec ${p.executor} et enregistrer les résultats dans ${p.dir}`,
  separateAudioSummary: (p) => `Séparer l’audio (${p.count} fichiers) en ${p.stems} pistes avec ${p.model} et enregistrer les WAV dans ${p.dir}`,
  installUpscalerSummary: (p) => `Installer ${p.tool} ${p.version} (${p.size}, ${p.license}) depuis ${p.url} pour agrandir des images`,
  upscaleSummary: (p) => `Agrandir des images (${p.count}) ${p.scale}× avec ${p.executor} et enregistrer les PNG dans ${p.dir}`,
  enhanceSummary: (p) => `Améliorer des images (${p.count}) à la même taille avec ${p.executor} et enregistrer les PNG dans ${p.dir}`,
  imageEditSummary: (p) => `${p.tool} : traiter des images (${p.count}) avec ${p.executor} et enregistrer les PNG dans ${p.dir}`,
  imageEditDefaultModel: 'le modèle d’image par défaut',
  upscaleGenerativeSummary: (p) => `Envoyer des images (${p.count}) à ${p.model} pour les redessiner ${p.scale}× plus grandes et enregistrer les PNG dans ${p.dir}`,
  saveElementSummary: (p) => `Enregistrer ${p.path} comme modèle d’élément « ${p.name} » pour tous les projets sur cet ordinateur`,
  copyElementSummary: (p) => `Copier le modèle d’élément « ${p.name} » dans ${p.path}`,
  browserReadSummary: (p) => `Lire la page web ${p.url}`,
  browserReadManySummary: (p) => `Lire ${p.count} pages web sur ${p.hosts}`,
  browserOpenSummary: (p) => `Ouvrir ${p.url} dans le navigateur intégré`,
  browserActClick: (p) => `Cliquer sur « ${p.target} » sur ${p.site}`,
  browserActDoubleClick: (p) => `Double-cliquer sur « ${p.target} » sur ${p.site}`,
  browserActType: (p) => `Saisir « ${p.text} » dans « ${p.target} » sur ${p.site}`,
  browserActTypeSubmit: (p) => `Saisir « ${p.text} » dans « ${p.target} » sur ${p.site} et appuyer sur Entrée`,
  browserActFill: (p) => `Remplir « ${p.target} » avec « ${p.text} » sur ${p.site}`,
  browserActSelect: (p) => `Choisir « ${p.values} » dans « ${p.target} » sur ${p.site}`,
  browserActPress: (p) => `Appuyer sur ${p.key} sur ${p.site}`,
  browserActPressIn: (p) => `Appuyer sur ${p.key} dans « ${p.target} » sur ${p.site}`,
  browserActHover: (p) => `Pointer « ${p.target} » sur ${p.site}`,
  browserActScroll: (p) => `Faire défiler la page sur ${p.site}`,
  browserActNavigate: (p) => `Aller de ${p.site} à ${p.url} dans le même onglet`,
  browserActBack: (p) => `Revenir d’une page sur ${p.site}`,
  browserActForward: (p) => `Avancer d’une page sur ${p.site}`,
  browserActReload: (p) => `Recharger la page sur ${p.site}`,
  browserActWait: (p) => `Attendre la page sur ${p.site}`,
  browserActUpload: (p) => `Envoyer ${p.files} dans « ${p.target} » sur ${p.site}`,
  browserActSends: (p) => `${p.summary}. Ceci envoie : ${p.fields}`,
  browserActField: (p) => `${p.name} : « ${p.value} »`,
  browserActFieldHidden: (p) => `${p.name} : •••`,
  browserActAcceptDialog: (p) => `${p.summary}, et accepter la confirmation demandée par la page`,
};
