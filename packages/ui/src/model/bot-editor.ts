import {
  BOT_LIMITS,
  DEFAULT_BOT_AGENTS,
  type AgentMode,
  type BotAgents,
  type BotDefinitionSummary,
  type BotSetup,
  type Channel,
  type ChannelColor,
  type ChannelIcon,
  type ChannelPatch,
  type Id,
  type Money,
} from '@baocut/protocol';
import { sameAgents } from './bots.ts';

/** 新建、「先改再启用」与设置共用的表单（docs/design/bots §11.4）。 */
export interface BotForm {
  /** 从哪个内置 bot 复制说明；只有新建时有。 */
  from: string | null;
  name: string;
  purpose: string;
  icon: ChannelIcon | null;
  color: ChannelColor | null;
  agents: BotAgents;
  outputLanguage: string | null;
  projectId: Id | null;
  /** 选了一个文件夹当作品项目：存下时才登记（`projects.open`），取消时什么都不留。 */
  folder: string | null;
  defaultAccessMode: AgentMode | null;
  maxAccessMode: AgentMode | null;
  concurrentThreads: number;
  stallMinutes: number | null;
  dailyBudget: string;
  monthlyBudget: string;
  currency: string;
  muted: boolean;
  private: boolean;
}

/** 新建时先填好的内容：对话里的草稿、「添加 bot」页选过的模型。 */
export type BotSeed = Pick<BotSetup, 'name' | 'purpose' | 'icon' | 'color' | 'agents'>;

const BLANK: BotForm = {
  from: null,
  name: '',
  purpose: '',
  icon: 'Chat',
  color: 'blue',
  agents: DEFAULT_BOT_AGENTS,
  outputLanguage: null,
  projectId: null,
  folder: null,
  defaultAccessMode: null,
  maxAccessMode: null,
  concurrentThreads: BOT_LIMITS.concurrentThreads,
  stallMinutes: null,
  dailyBudget: '',
  monthlyBudget: '',
  currency: 'USD',
  muted: false,
  private: false,
};

export function newForm(seed: BotSeed = {}): BotForm {
  const given = Object.fromEntries(Object.entries(seed).filter(([, value]) => value != null));
  return { ...BLANK, ...given };
}

/** 没用过的内置 bot：内置的内容，其余是默认。 */
export const definitionForm = ({ name, purpose, icon, color }: BotDefinitionSummary): BotForm => ({ ...BLANK, name, purpose, icon, color });

export function channelForm(channel: Channel): BotForm {
  const { limits } = channel;
  return {
    from: null,
    name: channel.name,
    purpose: channel.purpose,
    icon: channel.icon,
    color: channel.color,
    agents: channel.agents,
    outputLanguage: channel.outputLanguage,
    projectId: channel.projectId,
    folder: null,
    defaultAccessMode: channel.defaultAccessMode,
    maxAccessMode: channel.maxAccessMode,
    concurrentThreads: limits.concurrentThreads,
    stallMinutes: channel.stallMinutes,
    dailyBudget: limits.dailyBudget?.amount ?? '',
    monthlyBudget: limits.monthlyBudget?.amount ?? '',
    currency: limits.dailyBudget?.currency ?? limits.monthlyBudget?.currency ?? 'USD',
    muted: channel.muted,
    private: channel.private,
  };
}

/** 选了从哪个内置 bot 开始：换成它的名字、说明与图标，选回「空白」就清掉；智能体与其余设置留着。 */
export function startFrom(form: BotForm, def: BotDefinitionSummary | null): BotForm {
  const { name, purpose, icon, color } = def ?? BLANK;
  return { ...form, from: def?.id ?? null, name, purpose, icon, color };
}

function money(amount: string, currency: string): Money | null {
  const value = amount.trim();
  return value && Number.isFinite(Number(value)) && Number(value) > 0 ? { amount: value, currency: currency.trim().toUpperCase() || 'USD' } : null;
}

const sameMoney = (a: Money | null, b: Money | null): boolean => a === b || (!!a && !!b && a.amount === b.amount && a.currency === b.currency);

/** 表单里的值，写成协议的字段。 */
function valuesOf(form: BotForm) {
  return {
    name: form.name.trim(),
    purpose: form.purpose.trim(),
    icon: form.icon,
    color: form.color,
    agents: form.agents,
    outputLanguage: form.outputLanguage,
    projectId: form.projectId,
    defaultAccessMode: form.defaultAccessMode,
    maxAccessMode: form.maxAccessMode,
    concurrentThreads: form.concurrentThreads,
    dailyBudget: money(form.dailyBudget, form.currency),
    monthlyBudget: money(form.monthlyBudget, form.currency),
  } satisfies BotSetup;
}

/**
 * 改了的字段。没动过的不写进去：`base` 是打开时的样子，内置 bot 没改过的字段要继续跟随升级与界面语言。
 * 选了文件夹时由调用方先登记，再把 `projectId` 换成登记出来的那个。
 */
export function changedSetup(form: BotForm, base: BotForm): BotSetup {
  const next = valuesOf(form);
  const old = valuesOf(base);
  const same = (key: keyof BotSetup): boolean => {
    if (key === 'agents') return sameAgents(next.agents, old.agents);
    if (key === 'dailyBudget' || key === 'monthlyBudget') return sameMoney(next[key], old[key]);
    return next[key] === old[key];
  };
  return Object.fromEntries((Object.keys(next) as (keyof typeof next)[]).filter((key) => !same(key)).map((key) => [key, next[key]]));
}

/** 只有已有的 bot 才有的几个字段（`BotSetup` 里没有）：静音、私密、多久没进展就停。 */
export function changedPatch(form: BotForm, base: BotForm): ChannelPatch {
  return {
    ...changedSetup(form, base),
    ...(form.muted !== base.muted ? { muted: form.muted } : {}),
    ...(form.private !== base.private ? { private: form.private } : {}),
    ...(form.stallMinutes !== base.stallMinutes ? { stallMinutes: form.stallMinutes } : {}),
  };
}

export const formChanged = (form: BotForm, base: BotForm): boolean =>
  form.from !== base.from || form.folder !== null || form.currency.trim() !== base.currency.trim() || Object.keys(changedPatch(form, base)).length > 0;

/** 新建时名字必有，其余没动过的交给 Runtime 取默认；图标颜色总是写出来，表单里看到什么就建成什么。 */
export function createSetup(form: BotForm): BotSetup & { name: string } {
  const { name, icon, color } = valuesOf(form);
  return { ...changedSetup(form, BLANK), name, icon, color };
}
