import type { BundleDefinition } from './bundle-registry.ts';
import { transcribeLanguages } from './asr-languages.ts';

/**
 * audio.cpp 的识别模型包与语言（Model Worker 协议规范 §4.4「本地转写」）：包认哪些语言、要不要请求给出语言、`--language` 传什么。
 * 描述模型（`LocalProvider`）与转写（`LocalAudioCppTranscriber`）用同一份规则。
 */

/** 请求里的语言（`TranscribeInputSpec.language`）。 */
export interface RequestedLanguage {
  mode: 'prefer' | 'assert';
  tag: string | null;
}

/** 这个识别模型包认的语言（BCP 47 主语言子标签）：包自己登记的优先，没有时按 `asr` 的模型族；认不出的模型族是 null（不限）。 */
export function bundleTranscribeLanguages(def: BundleDefinition | null | undefined): readonly string[] | null {
  if (def?.transcription?.languages) return def.transcription.languages;
  const family = def?.components.asr?.family;
  return family ? transcribeLanguages(family) : null;
}

/** 请求是不是非给出语言不可：模型不会自己认语言，而这个包认的不止一种（只认一种的不用给）。 */
export function transcribeLanguageRequired(def: BundleDefinition | null | undefined): boolean {
  return def?.transcription?.languageRequired === true && (bundleTranscribeLanguages(def)?.length ?? 0) > 1;
}

/**
 * 交给引擎的 `--language`；null 表示不给。会自己认语言的模型只在断言时给。不会认的（`languageRequired`）依次用断言的、偏好的（在这个包认的
 * 语言里才算）、包唯一的那种；都没有时 null，调用方要拒绝（`transcribeLanguageRequired`）。
 *
 * 引擎认的是主语言子标签；不会认语言的 TinyASR 另认 `zh-Hant`，写繁体。它不认地区（`zh-TW` 也写成简体），所以由这里换过去。
 */
export function audioCppAsrLanguage(def: BundleDefinition, language: RequestedLanguage): string | null {
  const asserted = language.mode === 'assert' ? language.tag : null;
  if (!def.transcription?.languageRequired) return asserted ? primaryLanguage(asserted) : null;
  const languages = bundleTranscribeLanguages(def) ?? [];
  const only = languages.length === 1 ? languages[0]! : null;
  const preferred = language.tag && languages.includes(primaryLanguage(language.tag)) ? language.tag : null;
  const tag = asserted ?? preferred ?? only;
  if (!tag) return null;
  return isTraditionalChinese(tag) ? 'zh-Hant' : primaryLanguage(tag);
}

/** BCP 47 标签的主语言子标签（小写）。 */
export function primaryLanguage(tag: string): string {
  return tag.split('-')[0]!.toLowerCase();
}

/** 写明 `Hant`，或没写明文字而地区是台湾、香港、澳门的中文（与界面语言同一条规则，`localeOfTag`）。 */
function isTraditionalChinese(tag: string): boolean {
  const [primary, ...rest] = tag.toLowerCase().split('-');
  return primary === 'zh' && !rest.includes('hans') && rest.some((part) => ['hant', 'tw', 'hk', 'mo'].includes(part));
}
