import type { ModelFamily } from './worker-contract.ts';

/**
 * 各识别模型族认的语言（主语言子标签，Model Worker 协议规范 §2.5.1）。与 Worker 的 `speech::language` 逐条一致：断言的
 * 语言不在表里时 Worker 以 `MODEL_UNSUPPORTED`（`unsupported-language`）拒绝，Runtime 据此在提交时就拒绝。
 */

/** Qwen3-ASR 0.6B / 1.7B。 */
export const QWEN3_ASR_LANGUAGES: readonly string[] = [
  'zh',
  'en',
  'yue',
  'ar',
  'de',
  'fr',
  'es',
  'pt',
  'id',
  'it',
  'ko',
  'ru',
  'th',
  'vi',
  'ja',
  'tr',
  'hi',
  'ms',
  'nl',
  'sv',
  'da',
  'fi',
  'pl',
  'cs',
  'fil',
  'fa',
  'el',
  'ro',
  'hu',
  'mk',
];

/** Whisper large-v3 / large-v3-turbo。 */
export const WHISPER_LANGUAGES: readonly string[] = [
  'en',
  'zh',
  'de',
  'es',
  'ru',
  'ko',
  'fr',
  'ja',
  'pt',
  'tr',
  'pl',
  'ca',
  'nl',
  'ar',
  'sv',
  'it',
  'id',
  'hi',
  'fi',
  'vi',
  'he',
  'uk',
  'el',
  'ms',
  'cs',
  'ro',
  'da',
  'hu',
  'ta',
  'no',
  'th',
  'ur',
  'hr',
  'bg',
  'lt',
  'la',
  'mi',
  'ml',
  'cy',
  'sk',
  'te',
  'fa',
  'lv',
  'bn',
  'sr',
  'az',
  'sl',
  'kn',
  'et',
  'mk',
  'br',
  'eu',
  'is',
  'hy',
  'ne',
  'mn',
  'bs',
  'kk',
  'sq',
  'sw',
  'gl',
  'mr',
  'pa',
  'si',
  'km',
  'sn',
  'yo',
  'so',
  'af',
  'oc',
  'ka',
  'be',
  'tg',
  'sd',
  'gu',
  'am',
  'yi',
  'lo',
  'uz',
  'fo',
  'ht',
  'ps',
  'tk',
  'nn',
  'mt',
  'sa',
  'lb',
  'my',
  'bo',
  'tl',
  'mg',
  'as',
  'tt',
  'haw',
  'ln',
  'ha',
  'ba',
  'jw',
  'su',
  'yue',
];

/** MOSS-Transcribe-Diarize：语言目录里的全部主语种。 */
export const MOSS_LANGUAGES: readonly string[] = [
  'zh',
  'en',
  'es',
  'ja',
  'fr',
  'de',
  'ko',
  'pt',
  'it',
  'ru',
  'ar',
  'hi',
  'id',
  'vi',
  'tr',
  'nl',
  'pl',
  'uk',
  'sv',
  'th',
  'el',
  'he',
  'cs',
  'ro',
  'fi',
  'hu',
  'da',
  'no',
  'ms',
  'ca',
  'ta',
  'ur',
  'hr',
  'bg',
  'lt',
  'la',
  'mi',
  'ml',
  'cy',
  'sk',
  'te',
  'fa',
  'lv',
  'bn',
  'sr',
  'az',
  'sl',
  'kn',
  'et',
  'mk',
  'br',
  'eu',
  'is',
  'hy',
  'ne',
  'mn',
  'bs',
  'kk',
  'sq',
  'sw',
  'gl',
  'mr',
  'pa',
  'si',
  'km',
  'sn',
  'yo',
  'so',
  'af',
  'oc',
  'ka',
  'be',
  'tg',
  'sd',
  'gu',
  'am',
  'yi',
  'lo',
  'uz',
  'fo',
  'ht',
  'ps',
  'tk',
  'nn',
  'mt',
  'sa',
  'lb',
  'my',
  'bo',
  'tl',
  'mg',
  'as',
  'tt',
  'haw',
  'ln',
  'ha',
  'ba',
  'jw',
  'su',
  'yue',
  'fil',
];

/** Haas-ja 只认日语（上游模型卡；Worker 同一张表）。 */
export const HAAS_LANGUAGES: readonly string[] = ['ja'];

/** Cohere Transcribe 2 与 Nano（audio.cpp 的 `cohere_asr2` 规格与模型卡的语言表；在线的 Cohere 用同一张表）。 */
export const COHERE_TRANSCRIBE_LANGUAGES: readonly string[] = ['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'];

/**
 * TinyASR 的 12 个语言包合起来认的语言（BaoCut 用的 GGUF 转换只有这些；上游自己的格式更多）。一个包只认其中几种，按模型包登记
 * （`TranscriptionBundleProfile.languages`）。乌兹别克语的包也收英语，实测很差，不列。
 */
export const TINYASR_LANGUAGES: readonly string[] = [
  'ar', 'az', 'cs', 'de', 'en', 'es', 'fa', 'fr', 'hi', 'id', 'it', 'km', 'mr', 'ms', 'pl', 'pt', 'ru', 'sk', 'tr', 'uk', 'ur', 'uz', 'zh',
];

/** SenseVoice Small 认的五种语言（上游模型卡；别的语言实测是乱码）。 */
export const SENSEVOICE_LANGUAGES: readonly string[] = ['en', 'ja', 'ko', 'yue', 'zh'];

/** 这个识别主模型族认的语言；不是识别主模型的 family 为 null。一个模型包只认其中几种时另有登记，用 `bundleTranscribeLanguages`。 */
export function transcribeLanguages(family: ModelFamily): readonly string[] | null {
  switch (family) {
    case 'qwen3-asr':
      return QWEN3_ASR_LANGUAGES;
    case 'whisper-mlx':
    case 'whisper-coreml':
    case 'whisper-ggml':
      return WHISPER_LANGUAGES;
    case 'moss-transcribe-diarize':
      return MOSS_LANGUAGES;
    case 'haas':
      return HAAS_LANGUAGES;
    case 'cohere-transcribe-2':
      return COHERE_TRANSCRIBE_LANGUAGES;
    case 'tinyasr':
      return TINYASR_LANGUAGES;
    case 'sensevoice':
      return SENSEVOICE_LANGUAGES;
    default:
      return null;
  }
}
