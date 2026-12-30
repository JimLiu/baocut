import { catalogFamily, catalogLicense } from './audio-cpp-catalog.ts';
import type { BundleDefinition, TranscriptionBundleProfile } from './bundle-registry.ts';

/**
 * audio.cpp 的本地识别模型包（架构设计 §6.3、§6.6；Model Worker 协议规范 §4.4「本地转写」）：
 *
 * - Cohere Transcribe 2 与 Nano 的 Q8 GGUF（Apache-2.0）。权重在上游大仓库 `audio-cpp/audio.cpp-gguf` 的 `Cohere-Transcribe-2-GGUF/`
 *   里，与本地语音合成一样各自登记成兄弟目录（`repo-manifests.ts`），只下载自己那个 GGUF；
 * - Telegram 的 TinyASR，12 个语言包（各约 40–55 MB，GPL-3.0）；
 * - SenseVoice Small 的 Q8 GGUF（约 254 MB，FunASR 模型许可）。
 *
 * 不经 Model Worker：每次转写起一个内置 audio.cpp 引擎进程（`audiocpp_cli --task asr`，`LocalAudioCppTranscriber`），与 audio.cpp
 * 的分离、音乐生成一样不常驻。词时间是模型自己给的（`provider`），不用强制对齐器；不收识别提示，不区分说话人（要说话人时转写之后用
 * 「识别说话人」）。模型之间的差别（要不要给语言、要不要语音活动检测……）登记在 `transcription` 里。
 *
 * 引擎按构建选设备（macOS 上 Apple Silicon 是 Metal、Intel 是 CPU，Windows 与 Linux 是 Vulkan 或 CPU），登记的 `device` 是 `auto`；
 * 全平台列出，主机没有内置引擎时报告为 `unsupported`。
 */

const GiB = 1024 ** 3;

/** GGUF 仓库的固定版本（`audio-cpp/audio.cpp-gguf`，audio.cpp 0.9.8 的模型目录取的那一次）。 */
const COHERE_GGUF_REVISION = '445cb2157d72040b54cff1809424bd072fa9707b';

/** audio.cpp 的模型族（`--family`）。 */
export const COHERE_ASR_FAMILY = 'cohere_asr2';

/** 许可取 audio.cpp 许可表里这一族的那一行。 */
const licenseOf = (family: string) => catalogLicense(catalogFamily(family)!);

export const COHERE_TRANSCRIBE_2_NANO_BUNDLE = 'cohere-transcribe-2-nano@audio-cpp-q8';
export const COHERE_TRANSCRIBE_2_BUNDLE = 'cohere-transcribe-2@audio-cpp-q8';

/**
 * 峰值按 2026-12-08 在 M4 16 GB（Metal）上的实测：20 分钟的输入 Nano 1.3 GB、2B 3.3 GB，52 秒的与之相近（引擎按 35 秒的块推理，峰值
 * 几乎不随时长增长）；取整留余量。
 */
function cohereBundle(bundleId: string, label: string, name: string, file: string, peakBytes: number): BundleDefinition {
  return {
    bundleId,
    capability: 'transcribe',
    backend: 'audio-cpp',
    device: 'auto',
    label,
    license: licenseOf(COHERE_ASR_FAMILY),
    components: {
      asr: { family: 'cohere-transcribe-2', repo: `audio-cpp/audio.cpp-gguf-${name}`, revision: COHERE_GGUF_REVISION },
    },
    transcription: { family: COHERE_ASR_FAMILY, file: `Cohere-Transcribe-2-GGUF/${file}`, peakBytes },
  };
}

/** TinyASR 的模型族（`--family`）与 GGUF 仓库的固定版本（`amx-community/TinyASR-GGUF`，audio.cpp 0.9.10-preview 的模型目录用的仓库）。 */
export const TINYASR_FAMILY = 'tinyasr';
const TINYASR_GGUF_REVISION = '56a6230b4e486b5cd00caff028644a8051bc3992';

/**
 * TinyASR 的语言包：名字、认的语言、检查用的语言。上游按语言拆成几十个小模型，GGUF 转换只有这 12 个，合起来 23 种语言。
 *
 * 检查用的英文样本只有收英语的四个包认得出（`en-fa` 会漏掉开头的「Testing」，所以只比数字）；别的包不认英语，只看能不能载入、跑完。
 */
const TINYASR_PACKS: ReadonlyArray<{ pack: string; label: string; languages: readonly string[] }> = [
  { pack: 'ar', label: 'Arabic', languages: ['ar'] },
  { pack: 'en-es-it-pt', label: 'English/Spanish/Italian/Portuguese', languages: ['en', 'es', 'it', 'pt'] },
  { pack: 'en-fa', label: 'English/Persian', languages: ['en', 'fa'] },
  { pack: 'en-km', label: 'English/Khmer', languages: ['en', 'km'] },
  { pack: 'en-ru-uk', label: 'English/Russian/Ukrainian', languages: ['en', 'ru', 'uk'] },
  { pack: 'fr-de', label: 'French/German', languages: ['fr', 'de'] },
  { pack: 'hi-mr-ur', label: 'Hindi/Marathi/Urdu', languages: ['hi', 'mr', 'ur'] },
  { pack: 'id-ms', label: 'Indonesian/Malay', languages: ['id', 'ms'] },
  { pack: 'pl-cs-sk', label: 'Polish/Czech/Slovak', languages: ['pl', 'cs', 'sk'] },
  { pack: 'tr-az', label: 'Turkish/Azerbaijani', languages: ['tr', 'az'] },
  { pack: 'uz', label: 'Uzbek', languages: ['uz'] },
  { pack: 'zh', label: 'Chinese', languages: ['zh'] },
];

export const TINYASR_BUNDLE_PREFIX = 'tinyasr-';

/**
 * 引擎每段最长 20 秒（模型文件里带着自己的语音活动检测），不会认语言（`languageRequired`），词时间要另外开口要。峰值按 2026-12-29 在
 * M4 16 GB 上的实测：30 分钟的输入 0.7–0.8 GB（CPU 与 Metal 相近），随时长涨，每小时约 0.95 GB；按两小时估。
 */
function tinyAsrBundle({ pack, label, languages }: (typeof TINYASR_PACKS)[number]): BundleDefinition {
  const selfTest: TranscriptionBundleProfile['selfTest'] = languages.includes('en')
    ? { language: 'en', expected: 'one two three' }
    : { language: languages[0]!, expected: null };
  return {
    bundleId: `${TINYASR_BUNDLE_PREFIX}${pack}@audio-cpp-q4`,
    capability: 'transcribe',
    backend: 'audio-cpp',
    device: 'auto',
    label: `TinyASR ${label}`,
    license: licenseOf(TINYASR_FAMILY),
    components: { asr: { family: 'tinyasr', repo: `amx-community/TinyASR-GGUF-${pack}`, revision: TINYASR_GGUF_REVISION } },
    transcription: {
      family: TINYASR_FAMILY,
      file: `tinyasr-${pack}-q4_0.gguf`,
      peakBytes: 2 * GiB,
      languages,
      languageRequired: true,
      requestOptions: { return_timestamps: 'true' },
      shortWords: true,
      selfTest,
    },
  };
}

/** SenseVoice 的模型族（`--family`）。 */
export const SENSEVOICE_FAMILY = 'sense_asr';
export const SENSEVOICE_SMALL_BUNDLE = 'sensevoice-small@audio-cpp-q8';

/**
 * SenseVoice Small：自己认语言（中、英、粤、日、韩）。正文留着标签（`keep_tags`）才知道认出的是哪种语言，也才分得清段落的交界。没有人
 * 说话的录音会让引擎退回「整段当一句话」，凭空写出一个字，所以先用语音活动检测把关。峰值按 2026-12-29 在 M4 16 GB 上的实测：10 分钟
 * 0.83–0.87 GB、30 分钟 1.25 GB，每小时约涨 1.1 GB；按两小时估。
 */
const senseVoiceSmall: BundleDefinition = {
  bundleId: SENSEVOICE_SMALL_BUNDLE,
  capability: 'transcribe',
  backend: 'audio-cpp',
  device: 'auto',
  label: 'SenseVoice Small',
  license: licenseOf(SENSEVOICE_FAMILY),
  components: { asr: { family: 'sensevoice', repo: 'FunAudioLLM/SenseVoiceSmall-GGUF-audiocpp', revision: '5c3fcfe748a8714216bc135476d5863084fddb72' } },
  transcription: {
    family: SENSEVOICE_FAMILY,
    file: 'sensevoice-small-q8-audiocpp-v1.gguf',
    peakBytes: 3 * GiB,
    requestOptions: { return_timestamps: 'true', keep_tags: 'true' },
    vad: { sessionOption: 'sense_asr.vad_model_path' },
    tagged: true,
    shortWords: true,
  },
};

export const AUDIO_CPP_TRANSCRIBE_BUNDLES: readonly BundleDefinition[] = [
  cohereBundle(COHERE_TRANSCRIBE_2_NANO_BUNDLE, 'Cohere Transcribe 2 Nano', 'cohere-transcribe-2-nano', 'cohere-transcribe-2.0-nano-q8_0.gguf', 2 * GiB),
  cohereBundle(COHERE_TRANSCRIBE_2_BUNDLE, 'Cohere Transcribe 2', 'cohere-transcribe-2', 'cohere-transcribe-2.0-q8_0.gguf', 4 * GiB),
  senseVoiceSmall,
  ...TINYASR_PACKS.map(tinyAsrBundle),
];
