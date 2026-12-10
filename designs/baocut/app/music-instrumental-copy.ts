import {defineMessages} from '@baocut/protocol/i18n';
import {zhHans} from './music-instrumental-copy.zh-Hans.ts';
import {zhHant} from './music-instrumental-copy.zh-Hant.ts';
import {ja} from './music-instrumental-copy.ja.ts';
import {ko} from './music-instrumental-copy.ko.ts';
import {es} from './music-instrumental-copy.es.ts';
import {fr} from './music-instrumental-copy.fr.ts';
import {de} from './music-instrumental-copy.de.ts';
import {nl} from './music-instrumental-copy.nl.ts';
import {ptBR} from './music-instrumental-copy.pt-BR.ts';
import {it} from './music-instrumental-copy.it.ts';
import {ru} from './music-instrumental-copy.ru.ts';
import {pl} from './music-instrumental-copy.pl.ts';
import {tr} from './music-instrumental-copy.tr.ts';
import {vi} from './music-instrumental-copy.vi.ts';
const en = {
  title: "Instrumental adapter",
  demo: "Prototype only. No download or audio generation.",
  missing: "Install the optional adapter before generating instrumental music.",
  queued: "Demo download queued",
  failed: "Demo download failed. Your base model is unchanged.",
  ready: "Demo adapter ready",
  consent: "I understand this adapter is for non-commercial use (CC BY-NC 4.0).",
  install: "Start demo download",
  cancel: "Cancel",
  complete: "Complete demo download",
  fail: "Simulate failure",
  retry: "Retry demo download",
  planning: "Instrumental mode requires full planning, which takes longer.",
  useFull: "Use full planning",
  readyNote: "Prepared for instrumental generation. Listen to the result to check for vocals.",
  configure: "Set up instrumental mode",
  reset: "Reset demo",
  close: "Close",
  gate: "Set up the instrumental adapter and full planning first.",
};
export type MusicInstrumentalCopy = typeof en;
export const COPY = defineMessages(en, {"zh-Hans": zhHans, "zh-Hant": zhHant, "ja": ja, "ko": ko, "es": es, "fr": fr, "de": de, "nl": nl, "pt-BR": ptBR, "it": it, "ru": ru, "pl": pl, "tr": tr, "vi": vi});
