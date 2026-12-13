import {defineMessages} from '@baocut/protocol/i18n';
import {zhHans} from './music-melody-copy.zh-Hans.ts';
import {zhHant} from './music-melody-copy.zh-Hant.ts';
import {ja} from './music-melody-copy.ja.ts';
import {ko} from './music-melody-copy.ko.ts';
import {es} from './music-melody-copy.es.ts';
import {fr} from './music-melody-copy.fr.ts';
import {de} from './music-melody-copy.de.ts';
import {nl} from './music-melody-copy.nl.ts';
import {ptBR} from './music-melody-copy.pt-BR.ts';
import {it} from './music-melody-copy.it.ts';
import {ru} from './music-melody-copy.ru.ts';
import {pl} from './music-melody-copy.pl.ts';
import {tr} from './music-melody-copy.tr.ts';
import {vi} from './music-melody-copy.vi.ts';
const en = {
  heading: "Melody preview",
  enable: "Preview the melody before generating",
  hint: "Available for YuE2 with Melody or Full planning.",
  title: "Review the melody",
  demo: "Prototype: planning uses a fixed example score. No model is called.",
  plan: "Create demo score",
  planning: "Preparing the example score…",
  abc: "ABC score",
  invalid: "Fix the notation before continuing.",
  limit: "One tune, up to 12,000 characters and two minutes.",
  audio: "Synthesized notes preview pitch and rhythm, not the final voice or arrangement.",
  play: "Play melody",
  stop: "Stop",
  accept: "I confirm this version of the score",
  continue: "Confirm and generate demo",
  cancel: "Back",
  reset: "Restore example",
  changed: "The score changed. Confirm the new version before continuing.",
  playbackFailed: "Audio could not start. Try again.",
  verified: "Confirmed ABC · the prototype uses example audio",
  unsupported: "Choose YuE2 and Melody or Full planning, or turn preview off.",
  stale: "Settings changed. Create a new plan.",
};
export type MusicMelodyCopy = typeof en;
export const COPY = defineMessages(en, {"zh-Hans": zhHans, "zh-Hant": zhHant, "ja": ja, "ko": ko, "es": es, "fr": fr, "de": de, "nl": nl, "pt-BR": ptBR, "it": it, "ru": ru, "pl": pl, "tr": tr, "vi": vi});
