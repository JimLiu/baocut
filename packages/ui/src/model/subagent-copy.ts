import { defineMessages } from '@baocut/protocol';
import { zhHans } from './subagent-copy.zh-Hans.ts';
import { zhHant } from './subagent-copy.zh-Hant.ts';
import { ja } from './subagent-copy.ja.ts';
import { ko } from './subagent-copy.ko.ts';
import { es } from './subagent-copy.es.ts';
import { fr } from './subagent-copy.fr.ts';
import { de } from './subagent-copy.de.ts';
import { nl } from './subagent-copy.nl.ts';
import { ptBR } from './subagent-copy.pt-BR.ts';
import { it } from './subagent-copy.it.ts';
import { ru } from './subagent-copy.ru.ts';
import { pl } from './subagent-copy.pl.ts';
import { tr } from './subagent-copy.tr.ts';
import { vi } from './subagent-copy.vi.ts';

/**
 * 子智能体（产品设计 §3.2.2「子智能体」、§3.2.3、§3.3；原型 model-agent-subagents.js）：步骤行、输入框上方那一行与功能区标签的文案。
 * 英文是键与类型的来源，译文在 `subagent-copy.<语言>.ts`。
 */
const en = {
  /** 没有交给它的事时的名字（功能区标签、列表行）。 */
  untitled: 'Subagent',
  /** 输入框上方那一行的行首与无障碍标签。 */
  dock: 'Subagents',
  state: { running: 'Running', completed: 'Done', failed: 'Failed', stopped: 'Stopped' },
  /** 步骤行的标签：在后台跑（交出它的那一步当场返回）。 */
  background: 'Background',
  /** 功能区头部的状态：在后台跑。 */
  inBackground: 'Running in background',
  failedWith: (error: string) => `Failed · ${error}`,
  /** 在跑、还没有任何记录。 */
  justStarted: 'Just started',
  /** 输入框上方那一行收起时的概括。 */
  running: (n: number) => `${n} running`,
  runningFailed: (n: number, failed: number) => `${n} running, ${failed} failed`,
  failed: (n: number) => `${n} failed`,
  endedFailed: (ended: number, failed: number) => `${ended} finished, ${failed} failed`,
  stopped: (n: number) => (n === 1 ? 'Stopped' : `${n} stopped`),
  done: (n: number) => (n === 1 ? 'Done' : `All ${n} finished`),
  /** 步骤行尾的按钮：在功能区开它的标签。 */
  view: 'View',
  viewLabel: (what: string) => `View subagent: ${what}`,
  /** 输入框上方那一行里一行的无障碍标签。 */
  openLabel: (what: string, state: string) => `View in the side panel: ${what}, ${state}`,
  /** 展开后的几段：交给它的话、它此刻在做的、交回的结论。 */
  task: 'Task',
  now: 'Now',
  result: 'Result',
  didNotFinish: 'The subagent didn’t finish.',
  /** 展开后它的步骤列表的无障碍标签。 */
  steps: 'Subagent steps',
  tokens: (count: string) => `${count} tokens`,
  /** 功能区标签底部的说明：只读。 */
  note: 'Read-only: this is the subagent’s own record. To change course, tell the main agent in the session.',
  gone: 'This subagent is no longer in this session.',
};

export type SubagentMessages = typeof en;

export const SUBAGENT_COPY = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
