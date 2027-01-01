import type { ModelsBundleRegistryMessages } from './bundle-registry.ts';

export const it: ModelsBundleRegistryMessages = {
  speakerDiarizationLabel: 'Diarizzazione dei parlanti',
  qwen3AsrLicense: 'La scheda del modello originale Qwen3-ASR indica Apache-2.0 e consente l’uso commerciale; il pacchetto quantizzato MLX mantiene la stessa licenza',
  qwen3AlignerLicense: 'La scheda del modello originale Qwen3-ForcedAligner indica Apache-2.0 e consente l’uso commerciale; il pacchetto quantizzato MLX mantiene la stessa licenza',
  wespeakerLicense: 'Uso commerciale consentito con attribuzione. Attribuzione: il modello di embedding del parlante wespeaker-voxceleb-resnet34-LM proviene da WeSpeaker (wenet-e2e/wespeaker; Wang e altri, ICASSP 2023), addestrato su VoxCeleb e pubblicato in pyannote.audio (Bredin, Interspeech 2023) con CC-BY-4.0; questa è la sua conversione MLX (aufklarer/WeSpeaker-ResNet34-LM-MLX)',
  pyannoteLicense: 'Il modello originale pyannote/segmentation-3.0 indica MIT e consente l’uso commerciale; il modello di impronta vocale WeSpeaker è separatamente CC-BY-4.0 (attribuisci il merito a WeSpeaker e pyannote.audio)',
  whisperV3CoremlLicense: 'La scheda del modello originale openai/whisper-large-v3 indica Apache-2.0 e consente l’uso commerciale; il repository di conversione Core ML di WhisperKit indica MIT',
  whisperTurboCoremlLicense: 'La scheda del modello originale openai/whisper-large-v3-turbo indica MIT e consente l’uso commerciale; anche la conversione Core ML è MIT',
  whisperV3MlxLicense: 'La scheda del modello originale openai/whisper-large-v3 indica Apache-2.0 e consente l’uso commerciale; anche il repository di conversione MLX di mlx-community è Apache-2.0',
  whisperTurboMlxLicense: 'La scheda del modello originale openai/whisper-large-v3-turbo indica MIT e consente l’uso commerciale; il repository di conversione MLX di mlx-community indica Apache-2.0',
  stemFissionLicense: 'Il progetto originale facebookresearch/stem-fission (codice e pesi) è MIT e consente l’uso commerciale; il codificatore audio deriva da PupuM2D, anch’esso MIT',
  htdemucsLicense: 'Il modello originale facebookresearch/demucs (codice e pesi) è MIT e consente l’uso commerciale; la scheda del modello della conversione MLX non specifica una licenza',
  whisperV3GgmlLicense: 'La scheda del modello originale openai/whisper-large-v3 indica Apache-2.0 e consente l’uso commerciale; il repository di conversione GGML di whisper.cpp indica MIT',
  whisperTurboGgmlLicense: 'La scheda del modello originale openai/whisper-large-v3-turbo indica MIT e consente l’uso commerciale; anche la conversione GGML è MIT',
  mossLicense: 'La scheda del modello originale indica Apache-2.0 e consente l’uso commerciale',
  haasLicense: 'La scheda del modello originale third-intelligence/Haas-ja-v1.5 indica Apache-2.0 e consente l’uso commerciale; il GGUF (Q8_0) dello stesso editore mantiene la stessa licenza',
};
