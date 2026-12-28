import { defineMessages } from '@baocut/protocol';
import { zhHans } from './bots-copy.zh-Hans.ts';
import { zhHant } from './bots-copy.zh-Hant.ts';
import { ja } from './bots-copy.ja.ts';
import { ko } from './bots-copy.ko.ts';
import { es } from './bots-copy.es.ts';
import { fr } from './bots-copy.fr.ts';
import { de } from './bots-copy.de.ts';
import { nl } from './bots-copy.nl.ts';
import { ptBR } from './bots-copy.pt-BR.ts';
import { it } from './bots-copy.it.ts';
import { ru } from './bots-copy.ru.ts';
import { pl } from './bots-copy.pl.ts';
import { tr } from './bots-copy.tr.ts';
import { vi } from './bots-copy.vi.ts';

/** `baocut bots` 的文案（英文是键与类型的来源，译文在 `bots-copy.<语言>.ts`）；`status` 与界面的任务状态用词一致。 */
const en = {
  /** `baocut bots --help` 与 `baocut help bots` 的正文。 */
  help: `Usage:
  baocut bots list                Your bots, the built-in ones you can turn on, and what each is doing
  baocut bots show <bot>          Instructions, what is still missing, and open tasks
  baocut bots enable <bot>        Turn on a built-in bot, or bring back an archived one
  baocut bots memory <bot>        What the bot remembers
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  Give a bot something to do; returns the tasks it started
    --bot <bot>                   Which bot, by name or id (default: the default bot)
    --file <path>                 A local file or folder to work on; can be repeated
    --wait                        Wait until every task is finished or needs you
    --yes                         Approve permission requests; questions are still yours
  baocut bots tasks [<bot>] [--all]
                                  Open tasks and their outputs; --all adds the rest
  baocut bots task <task id>      One task: steps, report, question and every output
  baocut bots wait <task id>… [--yes]
                                  Wait until these tasks are finished or need you
  baocut bots reply <task id> <text>
                                  Answer what the task asks (option number or text), or tell it something
  baocut bots start|stop|done|reopen <task id>
                                  Start, stop, mark done or reopen a task`,
  status: {
    suggested: 'Suggested',
    upNext: 'Up next',
    scheduled: 'Scheduled',
    working: 'Working',
    needsReview: 'Ready for review',
    needsInput: 'Needs your input',
    blocked: 'Stopped',
    waitingOnOthers: 'Waiting on others',
    done: 'Done',
    dismissed: 'Dismissed',
    merged: 'Merged',
  },
  tags: { default: 'default', builtIn: 'built-in', off: 'off', archived: 'archived' },
  labels: { instructions: 'Instructions', missing: 'Still missing', tasks: 'Open tasks', steps: 'Steps', report: 'Report', outputs: 'Outputs' },
  missingBot: 'Say which bot, by name or id',
  missingMessage: 'Say what to send',
  missingTask: 'Say which task, by its id',
  botNotFound: (query: string, names: readonly string[]) => `No bot named “${query}”. Bots: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `More than one bot is named “${query}”. Use an id: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} is off or archived. Turn it on first: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} is on`,
  noTasks: 'No tasks',
  noMemory: 'Nothing remembered yet',
  busy: 'The bot is still answering something else; sending as soon as it is done',
  fileMissing: (file: string) => `No such file: ${file}`,
  replyPrompt: 'Your answer (leave empty to answer later): ',
  approvalPrompt: 'Allow? yes / no (leave empty to answer later): ',
  answerYesNo: 'Answer yes or no',
  replied: 'Sent',
  notStarted: 'This task has not started yet. Start it first: baocut bots start <task id>',
  cannotSteer: 'The task is busy and cannot take a message right now. Try again when it stops',
  needsYou: (count: number) => (count === 1 ? 'A task needs you' : `${count} tasks need you`),
};

export type BotsMessages = typeof en;

export const M = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
