import { intlLocale, type SpeechModelInfo, type SpeechVoiceDescription } from '@baocut/protocol';
import { clip } from './task-list.ts';
import { detectLang, primaryLanguage } from './tools-models.ts';
import { M } from './tools-tts-copy.ts';
import type { TtsDraft } from './tools-tts.ts';
import { DESCRIBE_VOICES } from './tts-quick-test.ts';
import { M as QUICK } from './tts-quick-test-copy.ts';

/**
 * 生成语音页「描述一个声音」那一档（设计稿 tool-tts-form.jsx `VoiceSection` 的 describe、panel-tts-local.jsx `OmniDescribe`、
 * model-tts.js `omni*`）：认自由描述的模型写一句话；按封闭词表描述的（OmniVoice）每类挑一项。只有本机模型有这一档。
 */

type Vocabulary = Extract<SpeechVoiceDescription, { kind: 'vocabulary' }>;
type VocabularyCategory = Vocabulary['categories'][number];
/** 每类挑的那一项：类别 → 词条。词条存这一类的规范写法（有英文用英文，否则用它唯一的那种语言）。 */
export type DescribeTerms = Readonly<Record<string, string>>;

type DescribeInfo = Pick<SpeechModelInfo, 'voiceModes' | 'local'>;
type DescribeDraft = Pick<TtsDraft, 'voiceBy' | 'description' | 'describeTerms' | 'language' | 'text'>;

/** 这只模型怎么描述声音；不收描述的（含所有云端模型）为 null。 */
export function describeSpec(info: DescribeInfo): SpeechVoiceDescription | null {
  return info.voiceModes.includes('describe') ? (info.local?.voiceDescription ?? null) : null;
}

/** 除了描述，还有没有别的声音可挑（音色、手填 ID、克隆）。 */
function hasVoices(info: Pick<SpeechModelInfo, 'voiceModes' | 'voices' | 'defaultVoice'>): boolean {
  return !!info.defaultVoice || info.voices.length > 0 || info.voiceModes.includes('custom') || info.voiceModes.includes('clone');
}

/** 「选一个音色 / 描述一个声音」两种都有时才给切换。 */
export function canChooseVoiceBy(info: SpeechModelInfo): boolean {
  return describeSpec(info) !== null && hasVoices(info);
}

/** 这份草稿在这只模型上是不是按描述造声：模型不收描述时回到选音色，只收描述时总是。 */
export function describing(draft: Pick<TtsDraft, 'voiceBy'>, info: SpeechModelInfo): boolean {
  return describeSpec(info) !== null && (draft.voiceBy === 'describe' || !hasVoices(info));
}

// ---- 封闭词表 ----

const canonicalTerms = (category: VocabularyCategory): readonly string[] => category.terms.en ?? Object.values(category.terms)[0] ?? [];

/** 只有一种语言有的类别（英语口音、汉语方言）是哪种语言；几种语言都有时 null。 */
function onlyLanguage(category: VocabularyCategory): string | null {
  const languages = Object.keys(category.terms);
  return languages.length === 1 ? languages[0]! : null;
}

/** 语言选成某一种时用得上的类别：口音只在念英语时有、方言只在念中文时有，「自动」两类都没有（设计稿 `omniCats`）。 */
function categoriesFor(spec: Vocabulary, language: string): VocabularyCategory[] {
  const spoken = language ? primaryLanguage(language) : null;
  return spec.categories.filter((c) => {
    const only = onlyLanguage(c);
    return only === null || only === spoken;
  });
}

/** 口音词条说的是哪个地区；名字按界面语言从 `Intl` 取。 */
const ACCENT_REGION: Readonly<Record<string, string>> = {
  'american accent': 'US',
  'british accent': 'GB',
  'australian accent': 'AU',
  'chinese accent': 'CN',
  'canadian accent': 'CA',
  'indian accent': 'IN',
  'korean accent': 'KR',
  'portuguese accent': 'PT',
  'russian accent': 'RU',
  'japanese accent': 'JP',
};

function regionName(code: string): string {
  try {
    return new Intl.DisplayNames([intlLocale()], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}

/** 词条在界面上的写法；目录里没有的（方言本来就是中文名、往后新加的词条）写原文。 */
function termLabel(term: string): string {
  const region = ACCENT_REGION[term];
  if (region) return regionName(region);
  return (M.describe.terms as Readonly<Record<string, string>>)[term] ?? term;
}

export interface DescribeCategory {
  id: string;
  label: string;
  options: { term: string; label: string }[];
}

/** 表单上的几类选项。 */
export function describeCategories(spec: Vocabulary, language: string): DescribeCategory[] {
  return categoriesFor(spec, language).map((c) => ({
    id: c.category,
    label: (M.describe.categories as Readonly<Record<string, string>>)[c.category] ?? c.category,
    options: canonicalTerms(c).map((term) => ({ term, label: termLabel(term) })),
  }));
}

/** 眼下算数的几项，按词表的类别次序：换了语言用不上的口音 / 方言、词表里没有的都不算（设计稿 `omniFit`）。 */
export function pickedTerms(terms: DescribeTerms, spec: Vocabulary, language: string): { category: string; term: string }[] {
  return categoriesFor(spec, language).flatMap((c) => {
    const term = terms[c.category];
    return term !== undefined && canonicalTerms(c).includes(term) ? [{ category: c.category, term }] : [];
  });
}

/** 点一项：再点一次取消，同一类只留一项。 */
export function toggleTerm(terms: DescribeTerms, category: string, term: string): Record<string, string> {
  const { [category]: current, ...rest } = terms;
  return current === term ? rest : { ...rest, [category]: term };
}

/** 三组现成的（设计稿 `OMNI_PRESETS`）。 */
const VOCABULARY_PRESETS = [
  { key: 'youngWoman', terms: { gender: 'female', age: 'young adult' } },
  { key: 'middleAgedMan', terms: { gender: 'male', age: 'middle-aged', pitch: 'low pitch' } },
  { key: 'whisperingWoman', terms: { gender: 'female', style: 'whisper' } },
] as const satisfies readonly { key: keyof typeof M.describe.presets; terms: DescribeTerms }[];

export interface VocabularyPreset {
  key: string;
  label: string;
  terms: DescribeTerms;
  selected: boolean;
}

/** 现成的几组：词表里缺了哪一项的那组不给。 */
export function vocabularyPresets(terms: DescribeTerms, spec: Vocabulary, language: string): VocabularyPreset[] {
  const same = (list: { category: string; term: string }[]) => list.map((p) => `${p.category}=${p.term}`).join('|');
  const picked = same(pickedTerms(terms, spec, language));
  return VOCABULARY_PRESETS.flatMap((preset) => {
    const fit = pickedTerms(preset.terms, spec, language);
    if (fit.length !== Object.keys(preset.terms).length) return [];
    return [{ key: preset.key, label: M.describe.presets[preset.key], terms: preset.terms, selected: same(fit) === picked }];
  });
}

/**
 * 交给模型的那串词条：按类别次序用半角逗号接起来，整串只用一种语言。挑了方言（只有中文）或口音（只有英文）就跟着它，
 * 否则念中文用中文词条，念别的用英文词条。
 */
function vocabularyText(draft: Pick<TtsDraft, 'describeTerms' | 'language' | 'text'>, spec: Vocabulary): string {
  const picked = pickedTerms(draft.describeTerms, spec, draft.language);
  const of = (id: string) => spec.categories.find((c) => c.category === id)!;
  const forced = picked.map((p) => onlyLanguage(of(p.category))).find((l) => l !== null);
  const spoken = draft.language || detectLang(draft.text);
  const language = forced ?? (spoken && primaryLanguage(spoken) === 'zh' ? 'zh' : 'en');
  return picked
    .map((p) => {
      const category = of(p.category);
      return category.terms[language]?.[canonicalTerms(category).indexOf(p.term)] ?? p.term;
    })
    .join(', ');
}

/** 把冻结的那串词条认回每类一项；认不出的词条丢掉。 */
function parseVocabulary(text: string, spec: Vocabulary): Record<string, string> {
  const terms: Record<string, string> = {};
  for (const raw of text.split(/[,，]/)) {
    const word = raw.trim().toLowerCase();
    for (const c of spec.categories) {
      const at = Object.values(c.terms)
        .map((list) => list.findIndex((t) => t.toLowerCase() === word))
        .find((i) => i >= 0);
      if (at !== undefined) terms[c.category] = canonicalTerms(c)[at]!;
    }
  }
  return terms;
}

// ---- 请求、校验、名字、认回 ----

/** 交给模型的描述；还没写、没挑时为空串。现成的三句界面上跟着界面语言，交给模型的是它的英文（见 `DESCRIBE_VOICES`）。 */
export function descriptionToSend(draft: DescribeDraft, spec: SpeechVoiceDescription): string {
  if (spec.kind === 'vocabulary') return vocabularyText(draft, spec);
  const text = draft.description.trim();
  return DESCRIBE_VOICES.find((v) => v.text === text)?.prompt ?? text;
}

/** 描述还缺什么。 */
export function describeProblem(draft: DescribeDraft, spec: SpeechVoiceDescription): string | null {
  if (descriptionToSend(draft, spec)) return null;
  return spec.kind === 'vocabulary' ? M.describe.pickOne : QUICK.describeRequired;
}

/** 词表描述只在中文、英语上训练过：念别的语言时提醒一句，不拦（设计稿 `omniLangNote`）。 */
export function describeLanguageNote(draft: Pick<TtsDraft, 'language' | 'text'>): string | null {
  const tag = draft.language || detectLang(draft.text);
  return tag && !['zh', 'en'].includes(primaryLanguage(tag)) ? M.describe.untrained : null;
}

/** 词表那几行下面的一句：交给模型的是什么、每类怎么挑、口音与方言什么时候有。一项没挑时说缺什么。 */
export function vocabularyNote(draft: DescribeDraft, spec: Vocabulary): string {
  const text = vocabularyText(draft, spec);
  const language = draft.language ? primaryLanguage(draft.language) : null;
  const has = (only: string) => spec.categories.some((c) => onlyLanguage(c) === only);
  const extra =
    language === 'en' && has('en') ? M.describe.accentNote : language === 'zh' && has('zh') ? M.describe.dialectNote : has('en') || has('zh') ? M.describe.moreNote : null;
  return [describeLanguageNote(draft), text ? M.describe.sends(text) : M.describe.pickOne, M.describe.oneEach, extra].filter(Boolean).join(' · ');
}

/** 描述出来的声音的短名：现成那句的名字、挑的几项，否则「描述的声音」（设计稿 model-tools.js `voiceLabel`）。 */
export function describedName(draft: DescribeDraft, spec: SpeechVoiceDescription): string {
  if (spec.kind === 'free') return DESCRIBE_VOICES.find((v) => v.text === draft.description.trim())?.label ?? M.describe.named;
  const names = pickedTerms(draft.describeTerms, spec, draft.language).map((p) => (ACCENT_REGION[p.term] ? M.describe.accentOf(termLabel(p.term)) : termLabel(p.term)));
  return names.join(' · ') || M.describe.named;
}

/** 记录里那只描述的声音：现成的写名字，别的写描述的开头。 */
export function describedRecord(description: string): string {
  return DESCRIBE_VOICES.find((v) => v.prompt === description)?.label ?? M.describe.quoted(clip(description, 24));
}

/** 冻结的描述回到表单：现成那句换回界面语言，词表的认回每类一项。 */
export function describeDraft(description: string, info: DescribeInfo | null): Pick<TtsDraft, 'voiceBy'> & Partial<Pick<TtsDraft, 'description' | 'describeTerms'>> {
  const spec = info ? describeSpec(info) : null;
  if (spec?.kind === 'vocabulary') return { voiceBy: 'describe', describeTerms: parseVocabulary(description, spec) };
  return { voiceBy: 'describe', description: DESCRIBE_VOICES.find((v) => v.prompt === description)?.text ?? description };
}
