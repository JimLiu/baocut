import { defineMessages } from '@baocut/protocol';
import { zhHans } from './voice-link-copy.zh-Hans.ts';
import { zhHant } from './voice-link-copy.zh-Hant.ts';
import { ja } from './voice-link-copy.ja.ts';
import { ko } from './voice-link-copy.ko.ts';
import { es } from './voice-link-copy.es.ts';
import { fr } from './voice-link-copy.fr.ts';
import { de } from './voice-link-copy.de.ts';
import { nl } from './voice-link-copy.nl.ts';
import { ptBR } from './voice-link-copy.pt-BR.ts';
import { it } from './voice-link-copy.it.ts';
import { ru } from './voice-link-copy.ru.ts';
import { pl } from './voice-link-copy.pl.ts';
import { tr } from './voice-link-copy.tr.ts';
import { vi } from './voice-link-copy.vi.ts';

/** 填已有的音色 ID（我的声音、音色选择器、模型页与配音共用）的文案（译文在 `voice-link-copy.<语言>.ts`）。 */
const en = {
  /** 「添加音色」菜单与各处音色选择器里的那一项。 */
  menuItem: 'Add an existing voice ID…',
  menuHint: 'For voices you already have on Alibaba Cloud Model Studio, ElevenLabs, and others',
  title: 'Add an existing voice ID',
  titleFor: (name: string) => `Add a voice ID · ${name}`,
  titleChange: (name: string) => `Change voice ID · ${name}`,
  lede:
    'Already cloned or designed your voice with a provider? Enter its voice ID to generate speech with it. There’s nothing to record, and nothing is uploaded.',
  provider: 'Provider',
  pick: 'Choose one',
  /** 服务商下拉里没连密钥的那一行；`where` 是下面 `where*` 里的一句。 */
  offline: (where: string) => `No key yet · ${where}`,
  offlinePicked: 'No key yet · you can save the ID now and connect before generating',
  whyCloned: 'Already cloned here · delete the clone before using your own ID',
  whyLinked: 'Already has a voice ID for this provider',
  voiceId: 'Voice ID',
  voiceIdPlaceholder: 'Paste it from the provider',
  modelsOnly: (models: string) => `Only ${models} can use it.`,
  scopeNote:
    'Some IDs only work with the model they were created for. If the provider says the voice doesn’t exist, check the model and the ID first.',
  name: 'Name',
  language: 'Language',
  languageHint: 'The language this voice usually speaks · previews use it',
  sideFor: (label: string) =>
    `This doesn’t change the voice in your ${label} account. Removing or deleting it later only clears the ID saved on this computer.`,
  sideOther:
    'This doesn’t change the voice in your provider account. Removing or deleting it later only clears the ID saved on this computer.',
  duplicate: (name: string) => `“${name}” already uses this ID · pick that voice instead`,
  /** 各家的 ID 从哪来。 */
  whereOpenai: 'Custom voices in your OpenAI account (the account needs access)',
  whereElevenlabs: 'Copy the voice ID from the voice’s page on ElevenLabs',
  whereGoogle: 'Voices you made with the Gemini API or in AI Studio',
  whereVolcengineSpeech: 'Voices you cloned or designed in the Doubao Speech console',
  whereVolcengine: 'A voice file you uploaded to Volcengine Ark',
  whereQwen: 'Voices you cloned or designed in Alibaba Cloud Model Studio',
  whereMoss: 'A voice from the MOSS voice library, or one you cloned or designed on MOSS',
  whereCustom: 'A voice ID your own server recognizes',
  whereOther: 'A voice ID from your account with this provider',
  /** 存好之后的提示。 */
  savedNew: (name: string, label: string) => `Saved “${name}” · you can pick it when generating with ${label}`,
  savedTo: (name: string, label: string) => `Saved the ${label} voice ID for “${name}”`,
  /** 音色那一行：标签、副行与 ID。 */
  chip: (label: string) => `${label} · Voice ID`,
  metaNoRecording: 'No recording',
  metaLinked: 'Voice ID added by you',
  addedByYou: 'added by you',
  noReference: 'No reference recording',
  audition: 'Preview',
  connectFirst: (label: string) => `${label} has no key yet · connect it to preview`,
  connect: 'Connect',
  /** 音色 ⋯ 菜单里的几项。 */
  menuChange: 'Change voice ID…',
  menuChangeHint: (label: string, id: string) => `${label} · ${id}`,
  menuRemove: 'Remove voice ID',
  menuRemoveHint: (label: string) => `${label} · only clears the ID saved on this computer`,
  removeLast: 'This is the voice’s only ID · delete the voice if you don’t need it',
  menuAddMore: 'Add a voice ID for another provider…',
  menuAddHint: 'You already have this voice with a provider',
  removed: (label: string) => `Removed the ${label} voice ID · the voice in your account is still there`,
  undo: 'Undo',
  removeFailed: (message: string) => `Couldn’t remove the voice ID: ${message}`,
  deleteLinks: (labels: string) => `Your voices on ${labels} aren’t affected; only the voice IDs saved here are cleared.`,
  /** 音色选择器与控件下的那一句。 */
  linkedLine: (label: string) => `Uses your ${label} voice ID`,
  linkCannotClone: (label: string) => `${label} can’t clone · add this voice’s ID there to use it`,
  linkMissing: (label: string) => `No ${label} voice ID yet`,
  linkModel: (model: string) => `${model} only takes preset voices · switch models to use this voice ID`,
  noRecording: (labels: string) => `No recording, only a voice ID · available when generating with ${labels}`,
  actLink: 'Select to add it',
  noConsent: 'Consent not stated · won’t generate with it',
  fixLink: 'Add voice ID',
  declareBody: (label: string) =>
    `Before generating with the ${label} voice ID, confirm that it’s your own voice or that the speaker gave permission. This is saved with the voice, so you won’t be asked again. Don’t use a voice without permission.`,
  pickerHint: (label: string) => `Already have your own voice on ${label}? Paste its ID to use it`,
  /** 从别处过来时的回程条。 */
  handoffLink: (from: string, label: string) => `From “${from}” · add this voice’s ${label} voice ID, then go back from here`,
  handoffLinked: (voice: string, label: string) => `Saved the ${label} voice ID for “${voice}”`,
  /** 配音任务里某句没念成的原因。 */
  jobNoRecording: 'This voice has no reference recording',
};

export type VoiceLinkMessages = typeof en;

export const VOICE_LINK_COPY = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
