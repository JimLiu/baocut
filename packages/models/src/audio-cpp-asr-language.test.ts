import { describe, expect, it } from 'vitest';
import { audioCppAsrLanguage, bundleTranscribeLanguages, transcribeLanguageRequired, type RequestedLanguage } from './audio-cpp-asr-language.ts';
import { COHERE_TRANSCRIBE_LANGUAGES, SENSEVOICE_LANGUAGES } from './asr-languages.ts';
import {
  AUDIO_CPP_TRANSCRIBE_BUNDLES,
  COHERE_TRANSCRIBE_2_NANO_BUNDLE,
  SENSEVOICE_SMALL_BUNDLE,
} from './transcribe-audio-cpp-bundles.ts';

/** audio.cpp 识别模型包的语言：认哪些、要不要给、`--language` 传什么。 */

const bundle = (id: string) => AUDIO_CPP_TRANSCRIBE_BUNDLES.find((b) => b.bundleId === id)!;
const cohere = bundle(COHERE_TRANSCRIBE_2_NANO_BUNDLE);
const sense = bundle(SENSEVOICE_SMALL_BUNDLE);
const frDe = bundle('tinyasr-fr-de@audio-cpp-q4');
const zh = bundle('tinyasr-zh@audio-cpp-q4');
const assert = (tag: string): RequestedLanguage => ({ mode: 'assert', tag });
const prefer = (tag: string | null): RequestedLanguage => ({ mode: 'prefer', tag });

describe('audio.cpp 识别模型包的语言', () => {
  it('包自己登记的优先，没有时按模型族；不是识别模型包时 null', () => {
    expect(bundleTranscribeLanguages(cohere)).toBe(COHERE_TRANSCRIBE_LANGUAGES);
    expect(bundleTranscribeLanguages(sense)).toBe(SENSEVOICE_LANGUAGES);
    expect(bundleTranscribeLanguages(frDe)).toEqual(['fr', 'de']);
    expect(bundleTranscribeLanguages(undefined)).toBeNull();
  });

  it('不会认语言、又认几种语言的包要给语言；只认一种的不用', () => {
    expect([cohere, sense, frDe, zh].map(transcribeLanguageRequired)).toEqual([false, false, true, false]);
  });

  it('会自己认语言的只在断言时给引擎，去掉地区与文字', () => {
    expect(audioCppAsrLanguage(cohere, assert('zh-CN'))).toBe('zh');
    expect(audioCppAsrLanguage(sense, assert('yue-HK'))).toBe('yue');
    expect(audioCppAsrLanguage(cohere, prefer('fr'))).toBeNull();
    expect(audioCppAsrLanguage(sense, prefer(null))).toBeNull();
  });

  it('不会认语言的：断言的、认得的偏好、唯一的那种，都没有时 null', () => {
    expect(audioCppAsrLanguage(frDe, assert('de-AT'))).toBe('de');
    expect(audioCppAsrLanguage(frDe, prefer('fr-CA'))).toBe('fr');
    expect(audioCppAsrLanguage(frDe, prefer('ja'))).toBeNull();
    expect(audioCppAsrLanguage(frDe, prefer(null))).toBeNull();
    expect(audioCppAsrLanguage(zh, prefer('en'))).toBe('zh');
  });

  it('繁体中文写成 zh-Hant（引擎不认地区）；简体与没写明的是 zh', () => {
    for (const tag of ['zh-Hant', 'zh-TW', 'zh-HK', 'zh-Hant-TW']) expect(audioCppAsrLanguage(zh, assert(tag)), tag).toBe('zh-Hant');
    for (const tag of ['zh', 'zh-CN', 'zh-Hans', 'zh-Hans-HK']) expect(audioCppAsrLanguage(zh, assert(tag)), tag).toBe('zh');
    expect(audioCppAsrLanguage(zh, prefer('zh-TW'))).toBe('zh-Hant');
  });
});
