import { defineMessages } from '@baocut/protocol';
import { zhHans } from './background-copy.zh-Hans.ts';
import { zhHant } from './background-copy.zh-Hant.ts';
import { ja } from './background-copy.ja.ts';
import { ko } from './background-copy.ko.ts';
import { es } from './background-copy.es.ts';
import { fr } from './background-copy.fr.ts';
import { de } from './background-copy.de.ts';
import { nl } from './background-copy.nl.ts';
import { ptBR } from './background-copy.pt-BR.ts';
import { it } from './background-copy.it.ts';
import { ru } from './background-copy.ru.ts';
import { pl } from './background-copy.pl.ts';
import { tr } from './background-copy.tr.ts';
import { vi } from './background-copy.vi.ts';

/**
 * 输入框上方后台命令条的文案（产品设计 §3.2.3「后台命令」，原型 agent-background.jsx `AgentBackgroundDock`）。英文是键与类型的来源，
 * 译文在 `background-copy.<语言>.ts`。命令与智能体写的说明是原话，不翻译。
 */
const en = {
  dock: 'Background commands',
  /** 收起时的一行：不止一项时先写几项，再写最近开始的那一项。 */
  summary: (count: number, current: string) => (count > 1 ? `${count} · ${current}` : current),
  /** 智能体既没写说明、也拿不到命令时的名字。 */
  kind: { shell: 'Command', monitor: 'Monitor', other: 'Background work' },
  stop: 'Stop',
  stopLabel: (title: string) => `Stop: ${title}`,
  stopFailed: (message: string) => `Couldn’t stop it: ${message}`,
  /** 请求发了，没有等到它结束的确认。 */
  stopUnknown: (title: string) => `Couldn’t confirm that this stopped, so it may still be running: ${title}`,
  stopUnsupported: 'This agent can’t stop background commands one at a time.',
};

export type BackgroundMessages = typeof en;

export const BACKGROUND_COPY = defineMessages(en, {
  'zh-Hans': zhHans,
  'zh-Hant': zhHant,
  ja,
  ko,
  es,
  fr,
  de,
  nl,
  'pt-BR': ptBR,
  it,
  ru,
  pl,
  tr,
  vi,
});
