import type { ModelsGenerationOptionsMessages } from './generation-options.ts';
import { pluralForm } from '../../i18n.ts';

const characters = (n: number) => pluralForm('it', n, { one: `${n} carattere`, other: `${n} caratteri` });

export const it: ModelsGenerationOptionsMessages = {
  notLocalOnly: (p) => `Il modello ${p.modelId} non accetta ${p.key} (solo i modelli locali lo accettano)`, textEmpty: 'Il testo non può essere vuoto',
  textTooLong: (p) => `Il testo ha ${characters(p.length)}, oltre il limite di ${characters(p.limit)} per chiamata del modello ${p.modelId}. Invialo in parti.`,
  noDefaultVoice: (p) => `Il modello ${p.modelId} non ha una voce predefinita; specifica voice`, noSuchVoice: (p) => `Il modello ${p.modelId} non ha la voce ${p.voice}`,
  badLanguageTag: (p) => `Tag di lingua BCP 47 non valido: ${p.tag}`, languageUnsupported: (p) => `Il modello ${p.modelId} non supporta la lingua ${p.language}`, formatUnsupported: (p) => `Il modello ${p.modelId} non produce ${p.format}`,
  noInstructions: (p) => `Il modello ${p.modelId} non accetta istruzioni sul tono (instructions)`, noSpeed: (p) => `Il modello ${p.modelId} non accetta una velocità di parlato (speed)`, speedRange: (p) => `La velocità di parlato deve essere compresa tra ${p.min} e ${p.max}`,
  knobUnsupported: (p) => `Il modello ${p.modelId} non accetta ${p.key}`, knobRange: (p) => `${p.key} deve essere compreso tra ${p.min} e ${p.max}`, promptEmpty: 'Il prompt non può essere vuoto',
  promptTooLong: (p) => `Il prompt ha ${characters(p.length)}, oltre il limite di ${characters(p.limit)} del modello ${p.modelId}`,
  aspectUnsupported: (p) => `Il modello ${p.modelId} non supporta il rapporto d’aspetto ${p.ratio}`, sizeUnsupported: (p) => `Il modello ${p.modelId} non supporta la dimensione ${p.size}`,
  maxCount: (p) => pluralForm('it', p.max, { one: `Il modello ${p.modelId} genera al massimo ${p.max} immagine alla volta`, other: `Il modello ${p.modelId} genera al massimo ${p.max} immagini alla volta` }),
  noSteps: (p) => `Il modello ${p.modelId} non accetta steps (solo i modelli locali lo accettano)`, stepsRange: (p) => `steps deve essere un intero compreso tra ${p.min} e ${p.max}`, stepsFixed: (p) => `Il modello ${p.modelId} funziona solo con ${p.steps} steps; ometti steps o indica ${p.steps}`, noSeed: (p) => `Il modello ${p.modelId} non accetta seed`, styleEmpty: 'Lo stile non può essere vuoto', styleTooLong: (p: { length: number; modelId: string; limit: number }) => `Lo stile ha ${p.length} caratteri, oltre il limite di ${p.limit} del modello ${p.modelId}`, lyricsEmpty: 'Una canzone richiede un testo; usa la modalità instrumental per un brano senza voce', lyricsTooLong: (p: { length: number; modelId: string; limit: number }) => `Il testo ha ${p.length} caratteri, oltre il limite di ${p.limit} del modello ${p.modelId}`, lyricsNotInstrumental: 'La modalità instrumental non accetta testo', modeUnsupported: (p: { modelId: string; mode: string }) => `Il modello ${p.modelId} non supporta la modalità ${p.mode}`, durationRange: (p: { modelId: string; max: number }) => `La durata deve essere un numero positivo di secondi, al massimo ${p.max} per il modello ${p.modelId}`, targetOverMax: 'targetDurationSec non può superare maxDurationSec', planningUnsupported: (p: { modelId: string; planning: string; options: string }) => `Il modello ${p.modelId} non supporta la pianificazione ${p.planning} (opzioni: ${p.options})`,
  imagesUnsupported: (p) => `Il modello ${p.modelId} non accetta immagini di input`,
  imagesTooMany: (p) => `Il modello ${p.modelId} accetta al massimo ${p.max} immagini di input; ne sono state indicate ${p.count}`,
  img2imgUnsupported: (p) => `Il modello ${p.modelId} non può ridisegnare a partire da un’immagine (imageMode img2img)`,
  img2imgCount: (p) => `Con imageMode img2img il numero di immagini dipende dalle immagini di input (${p.count}); ometti count`,
  strengthRange: (p) => `strength deve essere tra ${p.min} e ${p.max}`,
  imageTooLarge: (p) => `L’immagine di input ${p.name} supera il limite di ${p.limitMb} MB del modello ${p.modelId}`,
  imagesTooLarge: (p) => `Le immagini di input superano in totale ${p.limitMb} MB, il limite del modello ${p.modelId}`,
  imageUnreadable: (p) => `Impossibile leggere l’immagine di input ${p.name}`,
  imageFormatUnsupported: (p) => `L’immagine di input ${p.name} non è un file PNG, JPEG o WebP`,
  imageChanged: (p) => `L’immagine di input ${p.name} è cambiata dopo l’invio dell’attività`,
  noTargetDuration: (p: { modelId: string; max: number }) => `Il modello ${p.modelId} decide la durata in base al testo e non accetta targetDurationSec; usa maxDurationSec (al massimo ${p.max}) per limitarla`,
};
