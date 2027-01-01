import type { ModelBundleStatus } from '@baocut/protocol';
import type { ModelBundleReason } from '@baocut/protocol';
import type { ModelsLocalMessages } from './models-local-copy.ts';

export const fr: ModelsLocalMessages = {

  reason: {
    unsupported: "Non pris en charge ici",
    resource: "Désactivé",
    'worker-missing': "Model Worker manquant",
    'missing-manifest': "Manifeste manquant",
    'missing-file': "Fichiers manquants",
    'size-mismatch': "Taille de fichier incorrecte",
    'hash-mismatch': "Empreinte incorrecte",
    incomplete: "Composants manquants",
    'load-failed': "Chargement impossible",
    relocating: "Déplacement",
  } as Record<ModelBundleReason, string>,
  chipDefault: "Par défaut",
  chipLoading: "Chargement",
  chipReady: "Chargé",
  chipBusy: "En cours",
  chipUnloading: "Déchargement",
  chipUnavailable: "Indisponible",
  chipMissing: (names) => `Manquant : ${names.join(', ')}`,

  separateSummary: { htdemucs: 'Voix et fond, ou aussi batterie, basse et reste · petit téléchargement', stemFissionSmall: 'Voix et fond, ou aussi batterie, basse et reste · rapide · utilise environ 3 Go de mémoire', stemFissionLarge: 'Voix et fond, ou aussi batterie, basse et reste · meilleure qualité · bien plus lent, surtout avec toutes les pistes · utilise environ 7 Go de mémoire' },
  capability: {
    transcribe: "Transcrire",
    align: "Alignement",
    synthesize: "Synthétiser",
    image: "Images",
    separate: "Séparation",
    music: 'Musique',
    upscale: 'Agrandir',
    diarize: "Diarisation des locuteurs",
    embed: "Index sémantique",
  } as Record<ModelBundleStatus['capability'], string>,

  auto: "Automatique",

  notInstalled: (name: string) => `${name} (non installé)`,

  componentName: { instrumental: 'Adaptateur instrumental', 'espeak-ng': 'eSpeak NG', 'litertlm-runtime': "Environnement d’exécution LiteRT-LM", aligner: "Aligneur forcé", speaker: "Représentation des locuteurs", vad: "VAD (détection d’activité vocale)", tokenizer: "Tokeniseur", segmentation: "Segmentation des locuteurs", codec: "Codec vocal", aux: "Modèles auxiliaires" } as Record<string, string>,
  componentDesc: { instrumental: 'Permet au modèle de faire de la musique sans voix en mode Instrumental', 'espeak-ng': 'Convertit le texte en prononciation pour les modèles vocaux ; Kokoro en a besoin pour toutes les langues sauf le chinois', 'litertlm-runtime': "Exécute les modèles de l’index sémantique · téléchargé pour votre plateforme", vad: "Repère les passages où quelqu’un parle", aligner: "Aligne le texte sur le minutage de chaque mot", tokenizer: "Convertit entre le texte et les jetons du modèle", speaker: "Distingue les locuteurs", segmentation: "Repère où chaque personne commence et cesse de parler", codec: "Reconvertit les jetons acoustiques en forme d’onde", aux: "Modèles supplémentaires requis par le modèle principal" },
  githubRelease: (repo, tag) => `Version GitHub ${repo} ${tag}`,
  weights: "Poids du modèle",
  chipNoGpu: 'Ne fonctionne pas sur ce Mac',
  gpuLine: (backend) => `S’exécute sur le GPU (${backend}), que BaoCut ne peut pas utiliser sur ce Mac pour le moment`,
  gpuPick: 'Le GPU de ce Mac n’est pas disponible',
  gpuStale: (name) => `${name} (ne fonctionne pas sur ce Mac)`,
  gpuStaleDefault: 'Ce Mac ne peut pas l’exécuter pour le moment. Il sera de nouveau utilisé dès que le GPU sera disponible ; pour travailler maintenant, choisissez un modèle qui peut s’exécuter.',
  gpuAutoSub: 'Choisit selon cet ordinateur et la tâche ; tant que le GPU de ce Mac n’est pas disponible, les modèles qui en ont besoin ne sont pas choisis',
  gpuTitle: 'BaoCut ne peut pas utiliser le GPU de ce Mac',
  gpuBody: (kinds) => `Les modèles ${kinds.join(' et ')} de cette catégorie s’exécutent sur le GPU (Metal) : ils ne peuvent pas s’exécuter pour le moment et ne sont pas choisis automatiquement. Les modèles installés sont conservés et refonctionnent dès que le GPU est disponible.`,
  gpuWhy: 'Causes fréquentes : BaoCut tourne dans une machine virtuelle sans accélération GPU, ou il a été ouvert par une app soumise à un bac à sable. Ouvrez BaoCut directement depuis le dossier Applications et réessayez ; dans une machine virtuelle, utilisez plutôt un modèle d’un fournisseur d’API.',
  gpuWhyLocal: 'Causes fréquentes : BaoCut tourne dans une machine virtuelle sans accélération GPU, ou il a été ouvert par une app soumise à un bac à sable. Ouvrez BaoCut directement depuis le dossier Applications et réessayez.',
  gpuRecheck: 'Vérifier à nouveau',
  gpuStill: 'Le GPU est toujours indisponible',
  gpuBack: 'Le GPU est de nouveau disponible',
  gpuRecheckFailed: 'Vérification impossible : le Model Worker n’a pas démarré',
  gpuGateTitle: (name) => `${name} ne peut pas tourner sur ce Mac`,
  gpuGateBody: (backend) => `Il tourne sur le GPU (${backend}), que BaoCut ne peut pas utiliser sur ce Mac pour l’instant.`,
};
