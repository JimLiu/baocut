import {defineMessages, localeOfTag, setLocale} from '@baocut/protocol/i18n';
import {zhHans} from './subagent-copy.zh-Hans.ts';
import {zhHant} from './subagent-copy.zh-Hant.ts';
import {ja} from './subagent-copy.ja.ts';
import {ko} from './subagent-copy.ko.ts';
import {es} from './subagent-copy.es.ts';
import {fr} from './subagent-copy.fr.ts';
import {de} from './subagent-copy.de.ts';
import {nl} from './subagent-copy.nl.ts';
import {ptBR} from './subagent-copy.pt-BR.ts';
import {it} from './subagent-copy.it.ts';
import {ru} from './subagent-copy.ru.ts';
import {pl} from './subagent-copy.pl.ts';
import {tr} from './subagent-copy.tr.ts';
import {vi} from './subagent-copy.vi.ts';

const en = {
  "title": "Subagents",
  "open": "View subagents",
  "close": "Close",
  "assignment": "Assignment",
  "activity": "Reported steps",
  "result": "Result",
  "running": "Running",
  "waiting": "Waiting for updates",
  "completed": "Completed",
  "failed": "Failed",
  "stopped": "Interrupted",
  "unknown": "Status not provided",
  "launchReturned": "Dispatch call returned",
  "waitingHint": "The dispatch returned, but no task progress or outcome has been reported.",
  "emptyActivity": "No task activity has been reported.",
  "emptyResult": "No result has been reported.",
  "scopeHint": "Only reported task status, tool activity and results are shown.",
  "taskStatus": "Task status",
  "toolStatus": "Dispatch status",
  "input": "Input",
  "output": "Output"
};
export type SubagentMessages = typeof en;
export const M = defineMessages(en, {'zh-Hans': zhHans,'zh-Hant': zhHant,'ja': ja,'ko': ko,'es': es,'fr': fr,'de': de,'nl': nl,'pt-BR': ptBR,'it': it,'ru': ru,'pl': pl,'tr': tr,'vi': vi});
export function configure(tag: string | null): void { setLocale(localeOfTag(tag) ?? 'en'); }
