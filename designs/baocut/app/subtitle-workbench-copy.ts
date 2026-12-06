import {defineMessages, setLocale, LOCALES} from '@baocut/protocol/i18n';
import {zhHans} from './subtitle-workbench-copy.zh-Hans.ts';
import {zhHant} from './subtitle-workbench-copy.zh-Hant.ts';
import {ja} from './subtitle-workbench-copy.ja.ts';
import {ko} from './subtitle-workbench-copy.ko.ts';
import {es} from './subtitle-workbench-copy.es.ts';
import {fr} from './subtitle-workbench-copy.fr.ts';
import {de} from './subtitle-workbench-copy.de.ts';
import {nl} from './subtitle-workbench-copy.nl.ts';
import {ptBR} from './subtitle-workbench-copy.pt-BR.ts';
import {it} from './subtitle-workbench-copy.it.ts';
import {ru} from './subtitle-workbench-copy.ru.ts';
import {pl} from './subtitle-workbench-copy.pl.ts';
import {tr} from './subtitle-workbench-copy.tr.ts';
import {vi} from './subtitle-workbench-copy.vi.ts';
const en = {
  "batch": "Batch transcription",
  "proofread": "Proofread subtitles",
  "demo": "Prototype: uses fictional examples; no model calls or source files are changed.",
  "addFiles": "Add sample files",
  "addFolder": "Add sample folder",
  "inputHint": "Preview supported media before starting. One TXT and SRT pair per file; duplicate names get a suffix.",
  "model": "Speech model",
  "local": "On-device model",
  "cloud": "Configured API model",
  "grant": "Audio would be sent to the selected API provider. Review this batch before authorizing upload and any charges.",
  "start": "Start batch",
  "advance": "Advance demo",
  "stop": "Stop batch",
  "retry": "Retry unfinished files",
  "export": "Export sample SRT",
  "load": "Load sample SRT",
  "suggest": "Show sample AI suggestions",
  "review": "Review each change. AI has no audio context. Keep timings and meaning; export a new SRT for final human review.",
  "original": "Original",
  "revised": "Revised text",
  "accept": "Accept suggestion",
  "reject": "Reject suggestion",
  "reset": "Restore original",
  "close": "Close",
  "download": "Download reviewed SRT",
  "invalid": "Invalid SRT or empty cue. Keep valid timestamps and non-empty cue text.",
  "queued": "Queued",
  "running": "Running",
  "done": "Completed",
  "failed": "Failed",
  "stopped": "Stopped",
  "error": "Sample model failure; retry this file.",
  "sourceText": "SRT source",
  "editText": "Edit cue text",
  "apply": "Load SRT text",
  "consent": "In the product, subtitle text would be sent to your configured text-model provider. No audio is uploaded. This demo sends nothing.",
  "approve": "Allow this example",
  "cancel": "Cancel"
};
export type WorkbenchCopy = typeof en;
export const COPY = defineMessages(en, {"zh-Hans": zhHans, "zh-Hant": zhHant, "ja": ja, "ko": ko, "es": es, "fr": fr, "de": de, "nl": nl, "pt-BR": ptBR, "it": it, "ru": ru, "pl": pl, "tr": tr, "vi": vi});
export {setLocale, LOCALES};
