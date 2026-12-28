import type { ChannelColor, ChannelIcon } from './bot.ts';
import type { Id } from './domain.ts';

/*
 * 内置 bot 的定义（docs/design/bots §6）：仓库的 `bots/<id>/`，随应用分发，由 Runtime 加载。定义里没有 Agent、模型或强度：
 * 内置 bot 一律用用户的默认模型。
 */

export const BOT_DEFINITION_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** 起手提示最多几条。 */
export const BOT_DEFINITION_STARTERS = 3;
/** 一条起手提示的字数上限。 */
export const STARTER_MAX = 200;

/** 开场页按它写提示：贴链接 / 拖文件 / 写一句话。 */
export const BOT_ACCEPTS = ['url', 'media', 'text'] as const;
export type BotAccepts = (typeof BOT_ACCEPTS)[number];

/** 做这类活要先准备好的东西（§10.3）。 */
export const BOT_NEEDS = ['link-download', 'transcription', 'speech', 'image-generation', 'screen-recording'] as const;
export type BotNeed = (typeof BOT_NEEDS)[number];

/** `bots/<id>/bot.json`。 */
export interface BotDefinitionManifest {
  schema: 1;
  id: string;
  version: string;
  /** 原文语言（BCP 47）。 */
  language: string;
  order: number;
  /** 默认 bot：全部定义里有且只有一个，它不写 `enabledByDefault`。 */
  default?: true;
  /** 一开始就启用；没写是手动启用。 */
  enabledByDefault?: true;
  name: string;
  summary: string;
  icon?: ChannelIcon;
  color?: ChannelColor;
  accepts: BotAccepts[];
  starters: string[];
  skills: string[];
  needs: BotNeed[];
  /** 开场页显示「译成：…」。 */
  asksOutputLanguage: boolean;
}

/** `bots/<id>/locales/<lang>.json`：名称、一句话介绍与起手提示的译文；起手提示与原文条数相同。 */
export interface BotDefinitionTranslation {
  name: string;
  summary: string;
  starters: string[];
}

/** 给界面的内置 bot：文字已按界面语言取好（没有用英文，再没有用原文）。 */
export interface BotDefinitionSummary {
  id: string;
  version: string;
  order: number;
  isDefault: boolean;
  name: string;
  summary: string;
  /** 说明全文：设置与「先改再启用」里显示的，就是发给智能体的那一份。 */
  purpose: string;
  icon: ChannelIcon | null;
  color: ChannelColor | null;
  accepts: BotAccepts[];
  starters: string[];
  skills: string[];
  needs: BotNeed[];
  asksOutputLanguage: boolean;
  /** 默认 bot 总是 true。 */
  enabled: boolean;
  /** 已经建出来的本体（归档的也给）；还没用过时是 null。 */
  channelId: Id | null;
}

export type BotReadinessKind = 'coordinator-agent' | 'thread-agent' | 'save-directory' | 'projects-directory' | BotNeed;

export type BotReadinessAction = 'open-agent-settings' | 'install-component' | 'download-model' | 'open-save-directory' | 'open-screen-permission';

/** 开始前看缺什么（§10.3）：只读缓存与本地状态，不调用模型、不联网。 */
export interface BotReadiness {
  items: {
    kind: BotReadinessKind;
    /** `paid`：能用，但每次会问。 */
    state: 'ready' | 'missing' | 'paid';
    /** 一句话说明，按界面语言。 */
    detail: string;
    action: BotReadinessAction | null;
  }[];
}
