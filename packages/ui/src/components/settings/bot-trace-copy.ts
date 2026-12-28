import { defineMessages } from '@baocut/protocol';
import { zhHans } from './bot-trace-copy.zh-Hans.ts';
import { zhHant } from './bot-trace-copy.zh-Hant.ts';
import { ja } from './bot-trace-copy.ja.ts';
import { ko } from './bot-trace-copy.ko.ts';
import { de } from './bot-trace-copy.de.ts';
import { es } from './bot-trace-copy.es.ts';
import { fr } from './bot-trace-copy.fr.ts';
import { it } from './bot-trace-copy.it.ts';
import { nl } from './bot-trace-copy.nl.ts';
import { pl } from './bot-trace-copy.pl.ts';
import { ptBR } from './bot-trace-copy.pt-BR.ts';
import { ru } from './bot-trace-copy.ru.ts';
import { tr } from './bot-trace-copy.tr.ts';
import { vi } from './bot-trace-copy.vi.ts';

/** 设置 → 诊断 →「Bot」（docs/design/bots §14、BOT-NF-09）。 */
const en = {
  title: 'Bots',
  hint: 'Every state change, report and automatic run, by task.',
  bot: 'Bot',
  task: 'Task',
  pickTask: 'Choose a task',
  botSession: 'Bot session',
  taskSession: 'Task session',
  changes: 'State changes',
  reports: 'Reports',
  runs: 'Automatic suggestion runs',
  restarts: 'Context restarts',
  none: 'None',
  delivery: { pending: 'Not delivered yet', delivered: 'Delivered', superseded: 'Replaced by a newer report' },
  fallback: 'Written by BaoCut',
  run: (drafted: number, shown: number) => `${drafted} drafted, ${shown} shown`,
  skipped: (reason: string) => `Not run: ${reason}`,
  failed: (error: string) => `Failed: ${error}`,
  trigger: { manual: 'Asked for', 'channel-created': 'New bot', 'item-resolved': 'Task finished', 'thread-report': 'Follow-ups in a report', 'new-media': 'New files' },
  copy: 'Copy',
  noBots: 'No bots yet',
};

export type BotTraceMessages = typeof en;

export const BOT_TRACE_COPY = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, de, es, fr, it, nl, pl, 'pt-BR': ptBR, ru, tr, vi });
