import type { LibraryEntry, LibraryEntrySummary, ModelCapabilitiesView, SpeechModelInfo } from '@baocut/protocol';
import { isCustomProvider, providerConnected } from './models-cloud.ts';
import { languageOptions, primaryLanguage, speaks, type LanguageOption } from './tools-models.ts';
import { VOICE_LINK_COPY as M } from './voice-link-copy.ts';

/**
 * 填已有的音色 ID（架构设计 §5.9，设计稿 model-voice-link.js、settings-voice-link.jsx）：用户已经在服务商那边有自己的声音，
 * 把 ID 填进来就是一只音色，也能填到已有的音色上。填的 ID（`links`）与 BaoCut 建的克隆（`clones`）分开记，同一家只能有一个；
 * 移除或删音色都只清本机这条，不动对方账户。只有 ID 的音色（`linkedOnly`）没有录音：本机模型用不了，也不能拿去别家克隆。
 *
 * 这里只有判断与文案，命令在 components/models/voice-actions.ts，表单页在 components/models/voice-link.tsx。
 */

type LinkedVoice = Pick<LibraryEntrySummary, 'links' | 'linkedOnly'>;

/** 收用户自己的音色 ID 的一家。 */
export interface LinkProvider {
  providerId: string;
  label: string;
  /** 已经设好密钥（自建服务是地址）；没有时也能先把 ID 存下来。 */
  connected: boolean;
  /** ID 从哪来。 */
  where: string;
  /** ID 的样子，格式确定的才有。 */
  sample: string | null;
  /** 只有几只模型收自己的音色时点名（`gpt-4o-mini-tts`）；整家都收时 null。 */
  models: string | null;
  /** 收自己音色的模型会念的语言。 */
  languages: 'any' | string[];
}

/** 这只模型收不收用户自己的音色 ID：云端看 `custom`，本机的都不收。 */
export function acceptsVoiceId(info: Pick<SpeechModelInfo, 'voiceModes' | 'local'>): boolean {
  return !info.local && info.voiceModes.includes('custom');
}

function whereOf(providerId: string): string {
  if (isCustomProvider(providerId)) return M.whereCustom;
  switch (providerId) {
    case 'openai':
      return M.whereOpenai;
    case 'elevenlabs':
      return M.whereElevenlabs;
    case 'google':
      return M.whereGoogle;
    case 'volcengine-speech':
      return M.whereVolcengineSpeech;
    case 'volcengine':
      return M.whereVolcengine;
    case 'qwen':
      return M.whereQwen;
    case 'moss':
      return M.whereMoss;
    default:
      return M.whereOther;
  }
}

const SAMPLES: Readonly<Record<string, string>> = { google: 'voice_…', volcengine: 'file-v-…' };

function languagesOf(models: readonly SpeechModelInfo[]): 'any' | string[] {
  const all: string[] = [];
  for (const m of models) {
    if (m.languages === 'any') return 'any';
    for (const tag of m.languages) if (!all.includes(tag)) all.push(tag);
  }
  return all;
}

/** 能填音色 ID 的服务商（与 Runtime `library.linkVoice` 收的同一条件），已连接的在前。 */
export function linkProviders(view: ModelCapabilitiesView | null): LinkProvider[] {
  const list = (view?.synthesizeSpeech.providers ?? []).flatMap((p): LinkProvider[] => {
    if (p.kind === 'local') return [];
    const online = p.models.filter((m) => !m.local);
    const taking = online.filter(acceptsVoiceId);
    if (!taking.length) return [];
    return [
      {
        providerId: p.providerId,
        label: p.label,
        connected: providerConnected(p.providerId, p.config),
        where: whereOf(p.providerId),
        sample: SAMPLES[p.providerId] ?? null,
        models: taking.length < online.length ? taking.map((m) => m.modelId).join(' / ') : null,
        languages: languagesOf(taking),
      },
    ];
  });
  return [...list.filter((p) => p.connected), ...list.filter((p) => !p.connected)];
}

/** 语音合成各家的名字：音色上记着的服务商可能已经不收 ID、不能克隆，名字仍要写得出来。 */
export function speechLabels(view: ModelCapabilitiesView | null): Record<string, string> {
  return Object.fromEntries((view?.synthesizeSpeech.providers ?? []).map((p) => [p.providerId, p.label]));
}

/** 表单里服务商下拉的一行；`why` 是选不了的原因（已经有克隆，或已经填过）。 */
export interface LinkTarget extends LinkProvider {
  why: string | null;
}

/** `voice` 是要往上填的已有音色；新建时 null，都能选。 */
export function linkTargets(providers: readonly LinkProvider[], voice: Pick<LibraryEntrySummary, 'clones' | 'links'> | null): LinkTarget[] {
  return providers.map((p) => ({
    ...p,
    why: voice?.clones?.some((c) => c.providerId === p.providerId)
      ? M.whyCloned
      : voice?.links?.some((l) => l.providerId === p.providerId)
        ? M.whyLinked
        : null,
  }));
}

/** 一开始选哪家：入口带来的那家；只剩一家能选时选它；其余空着让人选（ID 长得都差不多，猜错了要到合成时才发现）。 */
export function initialTarget(targets: readonly LinkTarget[], entry: string | null): string | null {
  const free = targets.filter((t) => !t.why);
  return free.find((t) => t.providerId === entry)?.providerId ?? (free.length === 1 ? free[0]!.providerId : null);
}

/** 原样保存，只去掉首尾空白：有的家的 ID 里带空格与括号。 */
export function cleanVoiceId(id: string): string {
  return id.trim();
}

export type LinkProblem = { kind: 'empty' } | { kind: 'duplicate'; line: string };

/** 能不能存；null = 能。`self` 是正在改的那只，不与自己比。 */
export function linkProblem(
  id: string,
  providerId: string,
  entries: readonly Pick<LibraryEntry<'voices'>, 'id' | 'content' | 'links'>[],
  self: string | null = null,
): LinkProblem | null {
  const voiceId = cleanVoiceId(id);
  if (!voiceId) return { kind: 'empty' };
  const taken = entries.find((e) => e.id !== self && e.links?.[providerId]?.voiceId === voiceId);
  return taken ? { kind: 'duplicate', line: M.duplicate(taken.content.name) } : null;
}

/** 表单里的语言：这家会念的（没有「自动」：试听要知道念哪种）。 */
export function linkLanguages(provider: Pick<LinkProvider, 'languages'> | null): LanguageOption[] {
  return provider ? languageOptions(provider.languages).filter((o) => o.key) : [];
}

/** 换了服务商之后的语言：会念就留着（写法跟这家的走），不会念时用第一种。 */
export function linkLanguage(provider: Pick<LinkProvider, 'languages'> | null, wanted: string): string {
  const options = linkLanguages(provider);
  if (!options.length || options.some((o) => o.key === wanted)) return wanted;
  if (provider && speaks(provider.languages, wanted)) {
    return options.find((o) => primaryLanguage(o.key) === primaryLanguage(wanted))?.key ?? options[0]!.key;
  }
  return options[0]!.key;
}

// ---- 音色上的状态 ----

export function linkedProviderIds(voice: LinkedVoice): string[] {
  return (voice.links ?? []).map((l) => l.providerId);
}

export function hasLink(voice: LinkedVoice, providerId: string): boolean {
  return linkedProviderIds(voice).includes(providerId);
}

/** 这只音色没有录音，在本机模型上为什么用不了、哪家能用。 */
export function noRecordingLine(voice: LinkedVoice, labels: Readonly<Record<string, string>> = {}): string {
  return M.noRecording(
    linkedProviderIds(voice)
      .map((id) => labels[id] ?? id)
      .join(' / '),
  );
}

export interface LinkOption {
  providerId: string;
  provider: string;
  modelId: string;
  info: Pick<SpeechModelInfo, 'voiceModes' | 'local'>;
}

/**
 * 还没在这家填、但填上就能用时那一句；不适用时 null。这家能克隆、音色又有录音时走上传克隆，不劝人填 ID。
 */
export function linkOfferLine(voice: LinkedVoice, option: LinkOption, canClone: boolean): string | null {
  if (!acceptsVoiceId(option.info) || hasLink(voice, option.providerId)) return null;
  if (voice.linkedOnly) return M.linkMissing(option.provider);
  return canClone ? null : M.linkCannotClone(option.provider);
}

/** 删音色时说清填的 ID 怎么处理；没填过时空串。 */
export function linksDeleteNote(voice: LinkedVoice, labels: Readonly<Record<string, string>>): string {
  const names = linkedProviderIds(voice).map((id) => labels[id] ?? id);
  return names.length ? M.deleteLinks(names.join(' / ')) : '';
}

/** 没有录音的音色拿哪只模型试听：填过 ID 的那几家里收自己音色的第一只，已经连好密钥的先用；一只都没有时 null。 */
export function linkAudition(
  view: ModelCapabilitiesView | null,
  voice: LinkedVoice,
): { providerId: string; label: string; modelId: string; connected: boolean } | null {
  const usable = linkProviders(view).filter((p) => hasLink(voice, p.providerId));
  const pick = usable[0];
  const model = view?.synthesizeSpeech.providers.find((p) => p.providerId === pick?.providerId)?.models.find(acceptsVoiceId);
  return pick && model ? { providerId: pick.providerId, label: pick.label, modelId: model.modelId, connected: pick.connected } : null;
}

/** 音色列表里能不能再填一家。 */
export function canAddLink(providers: readonly LinkProvider[], voice: Pick<LibraryEntrySummary, 'clones' | 'links'>): boolean {
  return linkTargets(providers, voice).some((t) => !t.why);
}
