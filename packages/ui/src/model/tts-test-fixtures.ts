// i18n-ignore-file: 测试夹具，模拟 Runtime 发来的数据
import type { LocalSpeechTraits, ModelLicense, SpeechModelInfo, SpeechVoiceDescription } from '@baocut/protocol';

/**
 * 本地语音合成模型的单测样本：形状照 Runtime 的 `localSpeechModelInfo`（packages/models/src/local-speech.ts）与
 * 模型包表（speech-bundles.ts）。
 */

const BUILTINS: [string, string][] = [
  ['zh-female', 'zh'],
  ['zh-male', 'zh'],
  ['en-female', 'en'],
  ['en-male', 'en'],
  ['ja-female', 'ja'],
  ['ja-male', 'ja'],
  ['es-female', 'es'],
  ['es-male', 'es'],
];
const SPEAKERS = ['Vivian', 'Serena', 'Uncle_Fu', 'Dylan', 'Eric', 'Ryan', 'Aiden', 'Ono_Anna', 'Sohee'];
const QWEN_LANGS = ['zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru'];

export const APACHE: ModelLicense = { name: 'Apache-2.0', url: 'https://huggingface.co/Qwen/Qwen3-TTS', commercialUse: true, summary: '可商用' };
export const CC_BY_NC: ModelLicense = {
  name: 'CC-BY-NC-4.0',
  url: 'https://huggingface.co/k2-fsa/OmniVoice',
  commercialUse: false,
  summary: '只许非商业用途',
};

function traits(patch: Partial<LocalSpeechTraits>): LocalSpeechTraits {
  return {
    family: 'qwen3-tts',
    sampleRate: 24_000,
    slow: false,
    builtinVoices: 'reference',
    reference: { recommendedSeconds: [3, 15], withTranscriptSeconds: null, acceptsTranscript: true },
    voiceDescription: null,
    instructions: null,
    emotion: false,
    knobs: {},
    maxDurationSec: null,
    readings: 'unsupported',
    license: APACHE,
    ...patch,
  };
}

function model(modelId: string, label: string, patch: Partial<SpeechModelInfo>, local: Partial<LocalSpeechTraits>): SpeechModelInfo {
  const voices = patch.voices ?? BUILTINS.map(([id, language]) => ({ voiceId: id, label: id, source: 'builtin' as const, language }));
  return {
    modelId,
    label,
    voices,
    defaultVoice: voices[0]?.voiceId ?? null,
    voiceModes: ['preset', 'clone'],
    languages: QWEN_LANGS,
    maxInputChars: 2000,
    formats: ['wav'],
    defaultFormat: 'wav',
    acceptsInstructions: false,
    speedRange: null,
    acceptsSeed: true,
    cost: 'free-local',
    available: true,
    ...patch,
    local: traits(local),
  };
}

export const QWEN_BASE = model('qwen3-tts-0.6b-base@audio-cpp-q8', 'Qwen3-TTS 0.6B Base', {}, {});
export const QWEN_CUSTOM = model(
  'qwen3-tts-1.7b-customvoice@audio-cpp-q8',
  'Qwen3-TTS 1.7B CustomVoice',
  { voices: SPEAKERS.map((id) => ({ voiceId: id, label: id, source: 'model' as const })), voiceModes: ['preset'], acceptsInstructions: true },
  { builtinVoices: null, reference: null, instructions: 'style' },
);
export const QWEN_DESIGN = model(
  'qwen3-tts-1.7b-voicedesign@audio-cpp-q8',
  'Qwen3-TTS 1.7B VoiceDesign',
  { voiceModes: ['preset', 'describe'] },
  { builtinVoices: 'description', reference: null, voiceDescription: { kind: 'free' }, slow: true },
);
export const INDEX_TTS2 = model(
  'indextts2@audio-cpp-q8',
  'IndexTTS2',
  { languages: 'any' },
  {
    family: 'indextts2',
    sampleRate: 22_050,
    emotion: true,
    reference: { recommendedSeconds: [3, 15], withTranscriptSeconds: null, acceptsTranscript: false },
  },
);
export const VOXCPM2 = model(
  'voxcpm2@audio-cpp-q8',
  'VoxCPM2',
  { languages: 'any', acceptsInstructions: true, voiceModes: ['preset', 'clone', 'describe'] },
  { family: 'voxcpm2', sampleRate: 48_000, instructions: 'style', voiceDescription: { kind: 'free' } },
);
/** 照抄 speech-bundles.ts 的 `OMNIVOICE_VOCABULARY`：口音只有英文词条，方言只有中文词条。 */
export const OMNIVOICE_VOCABULARY: Extract<SpeechVoiceDescription, { kind: 'vocabulary' }> = {
  kind: 'vocabulary',
  categories: [
    { category: 'gender', terms: { en: ['male', 'female'], zh: ['男', '女'] } },
    { category: 'age', terms: { en: ['child', 'teenager', 'young adult', 'middle-aged', 'elderly'], zh: ['儿童', '少年', '青年', '中年', '老年'] } },
    {
      category: 'pitch',
      terms: {
        en: ['very low pitch', 'low pitch', 'moderate pitch', 'high pitch', 'very high pitch'],
        zh: ['极低音调', '低音调', '中音调', '高音调', '极高音调'],
      },
    },
    { category: 'style', terms: { en: ['whisper'], zh: ['耳语'] } },
    {
      category: 'accent',
      terms: {
        en: ['american', 'british', 'australian', 'chinese', 'canadian', 'indian', 'korean', 'portuguese', 'russian', 'japanese'].map((a) => `${a} accent`),
      },
    },
    {
      category: 'dialect',
      terms: { zh: ['河南话', '陕西话', '四川话', '贵州话', '云南话', '桂林话', '济南话', '石家庄话', '甘肃话', '宁夏话', '青岛话', '东北话'] },
    },
  ],
};
export const OMNIVOICE = model(
  'omnivoice@audio-cpp-q8',
  'OmniVoice',
  { languages: 'any', voiceModes: ['preset', 'clone', 'describe'] },
  { family: 'omnivoice', license: CC_BY_NC, maxDurationSec: 60, voiceDescription: OMNIVOICE_VOCABULARY },
);
