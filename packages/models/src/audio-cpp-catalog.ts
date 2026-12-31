import type { AudioCppAddableFamily, AudioCppAddablePackage, AudioCppIdleReason, ModelAddedInfo, ModelLicense } from '@baocut/protocol';
import { ModelsAudioCppCatalog as M } from '@baocut/protocol/messages/models/audio-cpp-catalog.ts';
import crypto from 'node:crypto';
import path from 'node:path';
import { AUDIO_CPP_REVISION } from './audio-cpp-engine.ts';
import type { BundleDefinition, AudioCppMusicBundleProfile, SeparationBundleProfile, SpeechBundleProfile, SpeechEngineModel } from './bundle-registry.ts';
import { ESPEAK_COMPONENT, ESPEAK_NAME, ESPEAK_RELEASE, espeakAvailable } from './espeak-component.ts';
import { hostPlatformKey, releaseAsset } from './release-component.ts';
import { AUDIO_CPP_CATALOG_DATA } from './audio-cpp-catalog.data.ts';
import { ACE_MUSIC_V1_FLASH_Q8, YUE2_3B_Q8, YUE2_INSTRUMENTAL_ADAPTER } from './music-bundles.ts';
import { SPEECH_BUNDLES } from './speech-bundles.ts';
import type { RepoManifestSpec } from './repo-manifests.ts';

/**
 * 添加 audio.cpp 模型（架构设计 §6.3「添加 audio.cpp 模型」，issue 113）：内置之外，随应用分发的 audio.cpp 引擎支持的模型都能加进
 * 模型列表，加进来的与内置的一样下载、检查、试听、删除。
 *
 * 目录是生成的数据（`audio-cpp-catalog.data.ts`，`tools/audio-cpp-catalog.ts`）：上游在引擎同一版本上的模型规格、许可表与引擎的
 * 加载器清单，每个 GGUF 包钉在下载来源的一个提交上，每个文件带大小与 sha256。这里按 BaoCut 的用法分组、换成模型包登记：
 *
 * - 语音合成（`tts`）：引擎在 `tts` 路由上服务的模型族都能加，请求按规格列出的参数换算（`genericSpeechProfile`）；
 * - 音乐生成（`music`）：YuE2 与 ACE Music V1 Flash，别的音乐模型族的请求另有形状，列为暂时用不上；
 * - 音源分离（`sep`）：只开分成人声与背景、能直接接上翻译配音、速度也能用的两族（`SEP_FAMILIES`：HTDemucs、Mel-Band RoFormer），
 *   每次分离起一个引擎进程，不经 Model Worker；别的分离族按族写原因；
 * - 识别与其余任务：列出来、写清为什么用不上，不能添加。
 *
 * 一个包加进来是一个模型包，只有一个自己的组件（`tts`、`music` 或 `separator`；YuE2 另带与内置模型包共用的可选纯音乐适配器，靠
 * eSpeak NG 读文字的合成模型族另带共用的 `espeak-ng` 组件），装在模型目录的 `audio-cpp-added/<包 ID>/`，从包的上游
 * 仓库下载；包要的同族配件（YuE2 的 VAE、AuK 的 Qwen 与 VAE）一并列进这个组件：引擎只认相对模型根的路径，配件得和主模型在同一个
 * 目录里。
 */

/** 生成的目录数据的形状（`tools/audio-cpp-catalog.ts` 写出）。 */
export interface AudioCppCatalogData {
  engine: string;
  generated: string;
  families: AudioCppCatalogFamily[];
}

export interface AudioCppCatalogFamily {
  family: string;
  name: string;
  group: 'tts' | 'music' | 'asr' | 'sep' | 'other';
  tasks: string[];
  status: string | null;
  languages: string[];
  traits: { clone?: true; design?: true; voices?: number; style?: true; emotion?: true; lyrics?: true; instrumental?: true };
  license: { name: string; url: string | null; commercial: string } | null;
  engine: { endpoints: string[]; instructions: string; tasks: string[] };
  request: { options: string[]; voices?: string[]; speed?: { min: number; max: number; default: number } };
  packages: AudioCppCatalogPackage[];
}

export interface AudioCppCatalogPackage {
  id: string;
  name: string;
  precision: string | null;
  default?: true;
  repo: string;
  revision: string;
  /** 包的根（相对仓库）：多文件的包交给引擎的是这个目录。 */
  root: string;
  files: Array<{ path: string; size: number; sha256: string }>;
}

/** 已经内置的包（上游包 ID → 内置模型包）：目录里标「已内置」，不能再加。 */
export const BUILTIN_PACKAGES: Readonly<Record<string, string>> = {
  qwen3_tts_0_6b_base_q8_0: 'qwen3-tts-0.6b-base@audio-cpp-q8',
  qwen3_tts_1_7b_base_q8_0: 'qwen3-tts-1.7b-base@audio-cpp-q8',
  qwen3_tts_1_7b_customvoice_q8_0: 'qwen3-tts-1.7b-customvoice@audio-cpp-q8',
  qwen3_tts_1_7b_voicedesign_q8_0: 'qwen3-tts-1.7b-voicedesign@audio-cpp-q8',
  index_tts2_q8_0: 'indextts2@audio-cpp-q8',
  index_tts2_5_q8_0: 'index-tts2.5@audio-cpp-q8',
  voxcpm2_q8_0: 'voxcpm2@audio-cpp-q8',
  omnivoice_q8_0: 'omnivoice@audio-cpp-q8',
  fish_audio_s2_pro_q8_0: 'fish-s2-pro@audio-cpp-q8',
  ace_music_v1_flash_q8_0: 'ace-music-v1-flash@audio-cpp-q8',
  yue2_main_q8_0: 'yue2-3b@audio-cpp-q8',
  cohere_transcribe_2_nano_q8_0: 'cohere-transcribe-2-nano@audio-cpp-q8',
  cohere_transcribe_2_q8_0: 'cohere-transcribe-2@audio-cpp-q8',
  tinyasr_ar_q4_0: 'tinyasr-ar@audio-cpp-q4',
  tinyasr_en_es_it_pt_q4_0: 'tinyasr-en-es-it-pt@audio-cpp-q4',
  tinyasr_en_fa_q4_0: 'tinyasr-en-fa@audio-cpp-q4',
  tinyasr_en_km_q4_0: 'tinyasr-en-km@audio-cpp-q4',
  tinyasr_en_ru_uk_q4_0: 'tinyasr-en-ru-uk@audio-cpp-q4',
  tinyasr_fr_de_q4_0: 'tinyasr-fr-de@audio-cpp-q4',
  tinyasr_hi_mr_ur_q4_0: 'tinyasr-hi-mr-ur@audio-cpp-q4',
  tinyasr_id_ms_q4_0: 'tinyasr-id-ms@audio-cpp-q4',
  tinyasr_pl_cs_sk_q4_0: 'tinyasr-pl-cs-sk@audio-cpp-q4',
  tinyasr_tr_az_q4_0: 'tinyasr-tr-az@audio-cpp-q4',
  tinyasr_uz_q4_0: 'tinyasr-uz@audio-cpp-q4',
  tinyasr_zh_q4_0: 'tinyasr-zh@audio-cpp-q4',
  sensevoice_small_q8: 'sensevoice-small@audio-cpp-q8',
};

/**
 * 配件：同一族里不单独用、跟着主模型一起下的包（上游规格没有依赖字段，按包 ID 的段认）。每种配件取规格里排在前面的那个精度
 * （上游列在前面的是推荐的）。
 */
const PART_KINDS: Readonly<Record<string, readonly string[]>> = { auk: ['qwen', 'vae'], yue2: ['vae'] };

/** 已接通各自的引擎参数的音乐模型族。 */
const MUSIC_FAMILIES: ReadonlySet<string> = new Set(['ace_music', 'yue2']);

/**
 * 能添加的分离模型族：分成人声与背景两路（HTDemucs 的背景是鼓、贝斯与其他之和），与内置的 HTDemucs-FT 一样直接接上翻译配音。
 * 依据 2026-10-28 在 M4 16 GB 上的实测（80 秒人声叠音乐，人声 / 背景 SDR；内置 HTDemucs-FT 走 MLX：36 秒、17.8 / 14.3 dB）：
 * HTDemucs Q8 17 秒、17.6 / 14.4 dB；Mel-Band RoFormer Q8 72 秒、20.9 / 17.9 dB。BS-RoFormer 21.4 / 18.4 dB 但要 300 秒、许可也不明；
 * 6 轨版配音用不上多出来的轨；MossFormer2、TF-GridNet、Dialogue Sidon 2 拆的是几个人的说话声。只是一段样本、一台机器，速度别写进界面文字。
 *
 * `peakBytes` 是引擎进程的峰值，按十分钟的输入估计：同一台机器 Metal 上 640 秒输入实测 HTDemucs 2.7 GB（128 秒）、Mel-Band
 * RoFormer 2.4 GB（488 秒），10 秒输入约 0.46 GB。引擎整段读入、各轨整段写出，峰值随时长增长（约每分钟 0.2 GB），更长的素材
 * 会超过这个估计。
 */
const SEP_FAMILIES: Readonly<Record<string, Omit<SeparationBundleProfile, 'family' | 'file'>>> = {
  htdemucs: { vocals: ['vocals'], background: ['drums', 'bass', 'other'], peakBytes: 3 * 1024 ** 3 },
  mel_band_roformer: { vocals: ['vocals'], background: ['instrumental'], peakBytes: 3 * 1024 ** 3 },
};

/**
 * 引擎只肯用 CPU 跑的合成模型族：会话一建就拒绝别的后端，而合成服务按引擎构建编进去的 GPU 后端起（`audioCppServerBackend`）。
 * Chotu TTS 另要系统里装好的 eSpeak NG，发布包不带。依据是上游 0.9.9 的源码（`chotu_tts/session.cpp`、`frontend.cpp`），没有实际运行。
 */
const CPU_ONLY_FAMILIES: ReadonlySet<string> = new Set(['chotu_tts']);

/**
 * 靠 eSpeak NG 把文字转成读音的合成模型族：模型包带 `espeak-ng` 组件（`espeak-component.ts`），没有这个组件的平台归入「暂时用
 * 不上」。Piper TTS、sanoTTS、Inflect Micro v2 与 KittenTTS（`kitten_tts`；另一族 `kitten_tts2` 不需要）会话一建就要；kale-tts-1
 * 遇到数字或词表外的词才要，ZipVoice 正文或参考录音的原文里有英文字母才要，换一句话就失败，所以整族都带。
 *
 * 值是能新添加的包与它们会念的语言（主语言子标签）、说话人：只列用真实权重念过、再用识别模型核对过文字的（2026-12-26，Apple M4，
 * 引擎 0.9.9）。上游规格按族列语言与声音，`kitten_tts` 列的是两代模型合在一起的，这里按包写。没列的包不能新添加，也不收自己指定
 * 的文件；以前加过的照常登记（`packageSpeech`）。
 */
const ESPEAK_FAMILIES: Readonly<Record<string, Readonly<Record<string, SpeechScope>>>> = {
  piper_tts: { piper_lessac_medium_orig: { languages: ['en'] } },
  sanotts: { sanotts_heart_nano_orig: { languages: ['en'] } },
  inflect_v2: { inflect_micro_v2_orig: { languages: ['en'] } },
  kitten_tts: {
    kitten_tts_mini_0_8_orig: { languages: ['en'], voices: ['Bella', 'Jasper', 'Luna', 'Bruno', 'Rosie', 'Hugo', 'Kiki', 'Leo'] },
  },
  kale_tts: { kale_tts_1_nano_f32: { languages: ['en'] } },
  zipvoice: { zipvoice_distill_q8_0: { languages: ['zh', 'en'] } },
};

/** 一个合成模型包会念的语言（主语言子标签）与说话人；`voices` 不给时是规格列的全部。 */
interface SpeechScope {
  languages: readonly string[];
  voices?: readonly string[];
}

/** ZipVoice 的克隆不能没有参考录音的原文（上游 0.9.9 `zipvoice/session.cpp`）。 */
const TRANSCRIPT_REQUIRED: ReadonlySet<string> = new Set(['zipvoice']);

/**
 * Kokoro 的说话人各念一种语言，由名字的前缀决定。只有中文用引擎自带的发音前端；其余要 eSpeak NG（可选组件，没装时只有中文）。
 * 排在前面的是默认：没有 eSpeak NG 也能念的中文。日语（`j`）要 GGUF 没有带的 UniDic，念不了；印地语（`h`）能合成，但没有核对过
 * 念得对不对。两种都不列（2026-12-26 用 Q8 权重实测）。
 */
const KOKORO_LANGUAGES: Readonly<Record<string, string>> = { z: 'zh', a: 'en', b: 'en', e: 'es', f: 'fr', i: 'it', p: 'pt' };
const KOKORO_WITHOUT_ESPEAK: readonly string[] = ['zh'];

/** 添加的模型包放在模型目录的这个「所有者」下：`<root>/audio-cpp-added/<名字>/`。 */
export const ADDED_REPO_OWNER = 'audio-cpp-added';

const LICENSE_TABLE_URL = `https://github.com/0xShug0/audio.cpp/blob/${AUDIO_CPP_REVISION}/docs/model_licenses.md`;
const CATALOG_PROVENANCE =
  "Sizes and sha256 come from the download source's LFS records at this revision; non-LFS files were downloaded at this revision and hashed (tools/audio-cpp-catalog.ts)";
const CUSTOM_PROVENANCE = "Size and sha256 come from the download source's LFS record for this file at this revision, read when the model was added";

/**
 * 引擎支持、BaoCut 不列的合成模型族：添加列表、自己指定的文件与登记都当没有它们（生成的目录数据里照留，重新生成时不用另外处理）。
 * 只放「暂时用不上」的现有原因都说不准的族；依据是 0.9.10-preview：
 * - `neutts_mini`（NeuTTS Mini 1）：2026-12-28 在 Apple M4 上实测，质量过不了：中文内置声音念英文 15 句全错，拿中文录音克隆去念英文
 *   4 次都被引擎拒绝，MP4、4K 这类写法 9 次全错，克隆念长文 3 次都漏句；换 CPU 一样错。
 * - `voxtream3`：读文字要 eSpeak NG，而引擎对这一族只找系统固定位置的库（`voxtream3/phonemes.cpp` 传的库路径是空的，没有会话选项），
 *   BaoCut 的 eSpeak NG 组件交不进去。只读过源码，没有运行。
 * - `mesm_tts`：也要 eSpeak NG，上游没有现成的 GGUF；靠 eSpeak NG 的族不收自己指定的文件，列出来只是个空条目。只读过源码与文档。
 */
const UNLISTED_FAMILIES: ReadonlySet<string> = new Set(['mesm_tts', 'neutts_mini', 'voxtream3']);

const families: readonly AudioCppCatalogFamily[] = AUDIO_CPP_CATALOG_DATA.families.filter((f) => !UNLISTED_FAMILIES.has(f.family));
const byFamily = new Map(families.map((f) => [f.family, f]));

/** 这个平台上 Kokoro 会念的说话人 → 语言，默认的语言排在前面；别的族给 null。 */
function kokoroSpeakers(family: AudioCppCatalogFamily, platformKey: string): Record<string, string> | null {
  if (family.family !== 'kokoro_tts') return null;
  const languages = [...new Set(Object.values(KOKORO_LANGUAGES))].filter((l) => espeakAvailable(platformKey) || KOKORO_WITHOUT_ESPEAK.includes(l));
  const voices = family.request.voices ?? [];
  return Object.fromEntries(languages.flatMap((l) => voices.filter((v) => KOKORO_LANGUAGES[v[0]!] === l).map((v) => [v, l] as const)));
}

/** 规格按族列语言与声音，有的包只会其中一部分：收窄成这些包合起来会念的。 */
function narrowed(family: AudioCppCatalogFamily, scope: SpeechScope): AudioCppCatalogFamily {
  const voices = scope.voices ? [...scope.voices] : (family.request.voices ?? []);
  return {
    ...family,
    languages: [...scope.languages],
    traits: { ...family.traits, ...(voices.length > 0 ? { voices: voices.length } : {}) },
    request: { ...family.request, voices },
  };
}

/** 一个靠 eSpeak NG 的包会念什么；`pkg` 不给时（自己指定的文件，或整族的介绍）按这一族能新添加的包合起来算。 */
function packageSpeech(family: AudioCppCatalogFamily, pkg?: Pick<AudioCppCatalogPackage, 'id'>): SpeechScope | null {
  const known = ESPEAK_FAMILIES[family.family];
  if (!known) return null;
  if (pkg && known[pkg.id]) return known[pkg.id]!;
  // 以前加过、现在不能新添加的包：sanoTTS 的语言写在包 ID 里（`sanotts_de_orig`），名字不是语言的都是英语；KittenTTS 2 会念规格列的
  // 全部；其余各族的几个包语言相同。
  if (pkg && family.family === 'sanotts') {
    const code = pkg.id.split('_')[1]!;
    return { languages: [family.languages.includes(code) ? code : 'en'] };
  }
  if (pkg && family.family === 'kitten_tts') return { languages: family.languages };
  const scopes = Object.values(known);
  const voices = scopes.flatMap((s) => s.voices ?? []);
  return { languages: [...new Set(scopes.flatMap((s) => s.languages))], ...(voices.length > 0 ? { voices } : {}) };
}

/** 模型族（语言与说话人按这个平台上能用的收窄）；目录里没有时 null。 */
export function catalogFamily(family: string, platformKey: string = hostPlatformKey()): AudioCppCatalogFamily | null {
  const found = byFamily.get(family);
  return found ? usableFamily(found, platformKey) : null;
}

function usableFamily(family: AudioCppCatalogFamily, platformKey: string, pkg?: Pick<AudioCppCatalogPackage, 'id'>): AudioCppCatalogFamily {
  const speakers = kokoroSpeakers(family, platformKey);
  if (speakers) return narrowed(family, { languages: [...new Set(Object.values(speakers))], voices: Object.keys(speakers) });
  const scope = packageSpeech(family, pkg);
  return scope ? narrowed(family, scope) : family;
}

/** 包是不是配件。 */
export function isPart(family: AudioCppCatalogFamily, pkg: AudioCppCatalogPackage): boolean {
  return (PART_KINDS[family.family] ?? []).some((kind) => pkg.id.startsWith(`${family.family}_${kind}_`));
}

/** 包所在的族；目录里没有这个包时 null。 */
export function packageFamily(packageId: string): AudioCppCatalogFamily | null {
  return families.find((f) => f.packages.some((p) => p.id === packageId)) ?? null;
}

/** 包能不能新添加：不是配件；靠 eSpeak NG 的族只有实测过的包（`ESPEAK_FAMILIES`）。族能不能加另看 `idleReason`。 */
export function packageAddable(family: AudioCppCatalogFamily, pkg: AudioCppCatalogPackage): boolean {
  const known = ESPEAK_FAMILIES[family.family];
  return !isPart(family, pkg) && (!known || known[pkg.id] !== undefined);
}

/** 包要一起下的配件：每种配件取规格里排在前面的那个。 */
export function partsOf(family: AudioCppCatalogFamily, pkg: AudioCppCatalogPackage): AudioCppCatalogPackage[] {
  if (isPart(family, pkg)) return [];
  return (PART_KINDS[family.family] ?? [])
    .map((kind) => family.packages.find((p) => p.id.startsWith(`${family.family}_${kind}_`)))
    .filter((p): p is AudioCppCatalogPackage => p !== undefined);
}

/** 模型族在 BaoCut 里（这个平台上）能不能加、为什么不能。 */
export function idleReason(family: AudioCppCatalogFamily, platformKey: string = hostPlatformKey()): AudioCppIdleReason | null {
  // 有内置识别模型包的族（Cohere Transcribe 2、TinyASR、SenseVoice Small）：在本地语音识别里直接下载，别的精度不单独添加。
  if (family.group === 'asr') return family.packages.some((p) => BUILTIN_PACKAGES[p.id]) ? 'recognize-builtin' : 'recognize';
  if (family.group === 'sep') {
    if (SEP_FAMILIES[family.family]) return null;
    // DBS：人声、音乐、音效三轨；DeFormer：12 种乐器各一轨（没有一条完整的背景轨，权重也不可商用）。
    if (family.family === 'dbs' || family.family === 'deformer') return 'other';
    if (family.family === 'bs_roformer') return 'separate-slow';
    if (family.family === 'htdemucs_6stems') return 'separate-stems';
    return 'separate-speakers';
  }
  if (family.group === 'other') return 'other';
  if (family.group === 'music') return MUSIC_FAMILIES.has(family.family) ? null : 'music-request';
  if (CPU_ONLY_FAMILIES.has(family.family)) return 'engine-cpu';
  if (ESPEAK_FAMILIES[family.family] && !espeakAvailable(platformKey)) return 'engine-espeak';
  // 合成走引擎的 `tts` 路由；只在别的路由上服务的（MOSS VoiceGen 只有 `vdes`）暂时接不上。
  return family.engine.tasks.includes('tts') && family.engine.endpoints.includes('/v1/audio/speech') ? null : 'engine-route';
}

/**
 * 这一族能不能登记成模型包：能加的，以及加过以后才归入「要 eSpeak NG」的（条目要照常列出、能删除）。能不能新添加看 `idleReason` 与
 * `packageAddable`，由 `AddedModels.add` 把关。
 */
function registrable(family: AudioCppCatalogFamily, platformKey: string): boolean {
  const idle = idleReason(family, platformKey);
  return idle === null || idle === 'engine-espeak';
}

/** 目录里的包加进来的模型包 ID。 */
export function catalogBundleId(packageId: string): string {
  return `${packageId.replace(/_/g, '-')}@audio-cpp`;
}

/** 包（连同配件）的全部文件：同一路径只列一次。 */
function packageFiles(family: AudioCppCatalogFamily, pkg: AudioCppCatalogPackage): AudioCppCatalogPackage['files'] {
  const files = new Map<string, AudioCppCatalogPackage['files'][number]>();
  for (const p of [pkg, ...partsOf(family, pkg)]) for (const f of p.files) files.set(f.path, f);
  return [...files.values()];
}

/** 上游许可表的一行 → 给人看的许可。表里写「有条件」「不明」的、没有这一族的，`commercialUse` 是 null（商用待核实）。 */
export function catalogLicense(family: AudioCppCatalogFamily): ModelLicense {
  if (family.family === 'ace_music') return ACE_MUSIC_V1_FLASH_Q8.license;
  if (family.family === 'yue2') return YUE2_3B_Q8.license;
  const lic = family.license;
  const commercial = lic?.commercial ?? 'unclear';
  const commercialUse = commercial === 'yes' ? true : commercial === 'no' ? false : null;
  const name = lic?.name ?? M.noLicense().text;
  return {
    name,
    url: lic?.url ?? LICENSE_TABLE_URL,
    commercialUse,
    get summary() {
      if (!lic) return M.licenseMissing().text;
      if (commercial === 'yes') return M.licenseCommercial({ name }).text;
      if (commercial === 'no') return M.licenseNonCommercial({ name }).text;
      if (commercial === 'conditional') return M.licenseConditional({ name }).text;
      return M.licenseUnclear({ name }).text;
    },
  };
}

/** 自己指定的文件：不一定是这一族的官方权重，许可不明、商用待核实。 */
export function customLicense(): ModelLicense {
  return {
    get name() {
      return M.customLicenseName().text;
    },
    url: LICENSE_TABLE_URL,
    commercialUse: null,
    get summary() {
      return M.licenseCustom().text;
    },
  };
}

/**
 * 添加对话框用的目录（`models.addable`）：每一族的分组、为什么用不上、特点、许可与能加的包。`present` 是模型列表里已有的模型包
 * （内置的与加过的），包据此标「已内置」「已添加」。`parts` 与 `bytes` 含一起下的配件与必需的 eSpeak NG（可能已经装过，照样计入）。
 */
export function addableFamilies(present: ReadonlySet<string>, platformKey: string = hostPlatformKey()): AudioCppAddableFamily[] {
  return families.map((listed) => {
    const idle = idleReason(listed, platformKey);
    const family = idle === null ? usableFamily(listed, platformKey) : listed;
    const addable = family.packages.filter((p) => packageAddable(family, p));
    const espeak = ESPEAK_FAMILIES[family.family] ? releaseAsset(ESPEAK_RELEASE, platformKey) : null;
    const packages: AudioCppAddablePackage[] =
      idle === null
        ? addable.map((p) => {
              const builtin = BUILTIN_PACKAGES[p.id] ?? null;
              const bundleId = builtin ?? catalogBundleId(p.id);
              return {
                id: p.id,
                name: p.name,
                precision: p.precision,
                bytes: packageFiles(family, p).reduce((sum, f) => sum + f.size, 0) + (espeak?.size ?? 0),
                parts: [...partsOf(family, p).map((part) => part.name), ...(espeak ? [ESPEAK_NAME] : [])],
                ...(p.default || !addable.some((a) => a.default) ? { default: true } : {}),
                bundleId,
                state: builtin ? 'builtin' : present.has(bundleId) ? 'added' : null,
              };
            })
        : [];
    return {
      family: family.family,
      name: family.name,
      group: idle === null ? (family.group as 'tts' | 'music' | 'sep') : 'idle',
      ...(idle ? { idle } : {}),
      tasks: [...family.tasks],
      status: family.status,
      languages: [...family.languages],
      traits: { ...family.traits },
      license: catalogLicense(family),
      packages,
    };
  });
}

/** 一个添加的模型包：登记、它的仓库清单（原地引用的本机文件没有清单）与来源。 */
export interface AddedBundle {
  definition: BundleDefinition;
  manifest: RepoManifestSpec | null;
  info: ModelAddedInfo;
}

/** 目录里的一个包 → 模型包。不认识的包、配件、内置的包、不能登记的族（`registrable`）返回 null。 */
export function catalogBundle(packageId: string, platformKey: string = hostPlatformKey()): AddedBundle | null {
  for (const listed of families) {
    const pkg = listed.packages.find((p) => p.id === packageId);
    if (!pkg) continue;
    if (isPart(listed, pkg) || BUILTIN_PACKAGES[pkg.id] || !registrable(listed, platformKey)) return null;
    const family = usableFamily(listed, platformKey, pkg);
    const files = packageFiles(family, pkg);
    const repo = `${ADDED_REPO_OWNER}/${pkg.id}`;
    const manifest: RepoManifestSpec = {
      repo,
      sourceRepo: pkg.repo,
      revision: pkg.revision,
      files: files.map((f) => ({ ...f })),
      estimatedBytes: files.reduce((sum, f) => sum + f.size, 0),
      provenance: CATALOG_PROVENANCE,
    };
    const label = pkg.name.replace(/\s+GGUF$/i, '');
    const license = catalogLicense(family);
    const source = { family: 'audio-cpp-gguf' as const, repo, revision: pkg.revision };
    const info: ModelAddedInfo = { kind: 'catalog', family: family.family, familyName: family.name, source: pkg.id };
    if (family.group === 'sep') {
      const main = pkg.files.find((f) => f.path.endsWith('.gguf'));
      if (!main) return null;
      return { definition: separateDefinition(catalogBundleId(pkg.id), label, license, family, source, main.path), manifest, info };
    }
    if (family.group === 'music') {
      const music = musicProfile(family, pkg);
      if (!music) return null;
      return {
        definition: {
          bundleId: catalogBundleId(pkg.id),
          capability: 'music',
          backend: 'audio-cpp',
          device: 'auto',
          // 纯音乐适配器与内置的 YuE2 共用（可选组件，同一个仓库与版本只装一份）：适配器并进主模型的 AR 权重，哪种精度都能用。
          components: music.family === 'yue2' ? { music: source, instrumental: YUE2_INSTRUMENTAL_ADAPTER } : { music: source },
          label,
          license,
          music,
        },
        manifest,
        info,
      };
    }
    // 一个文件的包交给引擎那个文件；多个文件的（权重、分词表、声音、配件……）交给包的根目录，引擎在里面按自己的布局找（上游的
    // 服务配置示例就是给目录）。
    const file = files.length === 1 ? files[0]!.path : pkg.root;
    const sibling = family.packages.find((p) => p.root === pkg.root && builtinSpeech(p.id) !== null);
    return {
      definition: speechDefinition(catalogBundleId(pkg.id), label, license, family, source, file, manifest.estimatedBytes, sibling?.id ?? null, platformKey),
      manifest,
      info,
    };
  }
  return null;
}

/** 添加的模型包的组件来源（`tts`、`music` 或 `separator`）。 */
type AddedSource = BundleDefinition['components']['tts'] & object;

/** 分离模型包：一个 `separator` 组件，由 audio.cpp 引擎每次起一个进程跑（`separation`），不交给 Model Worker。 */
function separateDefinition(
  bundleId: string,
  label: string,
  license: ModelLicense,
  family: AudioCppCatalogFamily,
  source: AddedSource,
  file: string,
): BundleDefinition {
  return {
    bundleId,
    capability: 'separate',
    backend: 'audio-cpp',
    device: 'auto',
    components: { separator: source },
    label,
    license,
    separation: { family: family.family, file, ...SEP_FAMILIES[family.family]! },
  };
}

/** 自己指定的文件的模型包：按它的族是合成还是分离。 */
function customDefinition(
  bundleId: string,
  label: string,
  family: AudioCppCatalogFamily,
  source: AddedSource,
  file: string,
  bytes: number,
  variant: string | null,
  platformKey: string,
): BundleDefinition {
  return family.group === 'sep'
    ? separateDefinition(bundleId, label, customLicense(), family, source, file)
    : speechDefinition(bundleId, label, customLicense(), family, source, file, bytes, variant, platformKey);
}

function speechDefinition(
  bundleId: string,
  label: string,
  license: ModelLicense,
  family: AudioCppCatalogFamily,
  source: AddedSource,
  file: string,
  bytes: number,
  variant: string | null,
  platformKey: string,
): BundleDefinition {
  const speech = (variant !== null ? variantProfile(variant, family, file, bytes) : null) ?? genericSpeechProfile(family, file, bytes);
  const espeak = espeakAvailable(platformKey) ? espeakUse(family) : null;
  return {
    bundleId,
    capability: 'synthesize',
    backend: 'audio-cpp',
    device: 'auto',
    components: { tts: source, ...(espeak ? { 'espeak-ng': espeak === 'env' ? { ...ESPEAK_COMPONENT, optional: true } : ESPEAK_COMPONENT } : {}) },
    label,
    license,
    speech: espeak ? { ...speech, engine: { ...speech.engine, espeak } } : speech,
  };
}

/** 这一族用不用 eSpeak NG、位置怎么告诉引擎（`SpeechEngineModel.espeak`）：Kokoro 只认环境变量，中文不用它，所以是可选组件。 */
function espeakUse(family: AudioCppCatalogFamily): SpeechEngineModel['espeak'] | null {
  if (family.family === 'kokoro_tts') return 'env';
  return ESPEAK_FAMILIES[family.family] ? 'session' : null;
}

/** 内置合成模型包的特性，按上游包 ID；不是内置的给 null。 */
function builtinSpeech(packageId: string): SpeechBundleProfile | null {
  const bundleId = BUILTIN_PACKAGES[packageId];
  return (bundleId && SPEECH_BUNDLES.find((d) => d.bundleId === bundleId)?.speech) || null;
}

/**
 * 同一个模型（上游同一个根目录，或本机文件认出的那一个）已经内置时，用内置那只的特性，只换权重文件：上游按族列请求参数与声音，
 * 一族里的几个模型（Qwen3-TTS 的 Base、CustomVoice、VoiceDesign）合在一起，按族配的特性会给 Base 配上 CustomVoice 的说话人。
 * 比内置的权重大一半以上（BF16、原始精度）时标慢。
 */
function variantProfile(packageId: string, family: AudioCppCatalogFamily, file: string, bytes: number): SpeechBundleProfile | null {
  const builtin = builtinSpeech(packageId);
  if (!builtin || builtin.engine.family !== family.family) return null;
  const builtinBytes = family.packages.find((p) => p.id === packageId)?.files.reduce((sum, f) => sum + f.size, 0) ?? bytes;
  return { ...builtin, engine: { ...builtin.engine, file }, slow: builtin.slow || bytes > builtinBytes * 1.5 };
}

/** Qwen3-TTS 文件里上游 `config.json` 的 `tts_model_type` → 同一种的内置包。 */
const QWEN3_TTS_VARIANTS: Readonly<Record<string, string>> = {
  base: 'qwen3_tts_1_7b_base_q8_0',
  custom_voice: 'qwen3_tts_1_7b_customvoice_q8_0',
  voice_design: 'qwen3_tts_1_7b_voicedesign_q8_0',
};

/**
 * 本机 GGUF 是哪一只内置模型的别的精度（添加时读文件头，`gguf-header.ts`）：`general.name` 加 `-GGUF` 是某个内置包的根目录时
 * 就是它；Qwen3-TTS 另看打包进文件的 `config.json` 的 `tts_model_type`。认不出时 null，按族配通用的特性。
 */
export function localVariant(familyId: string, header: { name: string | null; config: string | null }): string | null {
  const family = catalogFamily(familyId);
  if (!family) return null;
  if (header.name) {
    const root = `${header.name}-GGUF`;
    const hit = family.packages.find((p) => p.root === root && builtinSpeech(p.id) !== null);
    if (hit) return hit.id;
  }
  if (family.family === 'qwen3_tts' && header.config) {
    try {
      const type = (JSON.parse(header.config) as { tts_model_type?: unknown }).tts_model_type;
      if (typeof type === 'string' && QWEN3_TTS_VARIANTS[type]) return QWEN3_TTS_VARIANTS[type]!;
    } catch {
      return null;
    }
  }
  return null;
}

/** 加载后约慢于实时的大模型：界面提示耗时。没有逐个实测，按存储大小划线（内置的 1.7B Q8 约 2 GB，标的是慢）。 */
const SLOW_BYTES = 1.8e9;
/** 参考录音的建议时长（秒），同内置的克隆模型。 */
const REFERENCE_SECONDS: [number, number] = [3, 15];
/**
 * 引擎输出的采样率：上游规格不写，按 WAV 头为准（合成结果原样交出、不重采样）。模型描述里的这个数只给界面说明，这里写多数模型的
 * 24 kHz。
 */
const DEFAULT_SAMPLE_RATE = 24_000;

/**
 * 规格按族写参数，其中有的权重不收 `instruct`：Irodori-TTS v5 的 MeanFlow 版（文件名带 `-mf-`）蒸馏时没有声音描述，带着它的请求会被
 * 引擎拒绝。目录里的包与自己指定的文件都按文件名认。
 */
function rejectsInstruct(family: string, file: string): boolean {
  return family === 'irodori_tts_v5' && /-mf[-.]/i.test(path.posix.basename(file));
}

/**
 * 按上游规格给一个没有专门登记的模型族配合成特性（架构设计 §6.3）。只发规格列出的请求参数（`engine.options`），不套用别的模型族
 * 的写法：
 *
 * - 声音：规格列了说话人（`voice_id` 的取值或界面的内置声音）就是模型自带的说话人；能克隆（`clone` 任务或说话人参考）的另有克隆，
 *   没有说话人时用内置音色的参考录音当预设；能按描述造声（`design` 且有 `instruct`）的另有描述。都没有的是单一声音的模型，
 *   预设只有一个 `default`（不发 `voice_id`）。
 * - 风格说明：规格有 `instruct`、引擎按 OpenAI 的 `instructions` 读时交给 `instruct`；引擎按正文前缀读的（VoxCPM）接在正文前；
 *   软标签（OmniVoice）不接。
 * - 语言：只把规格里像 BCP 47 的语言 ID 交给引擎的 `language`；规格写「auto」「50+ languages」之类的，语言不限、由模型自己判断。
 * - 语速：规格给了 `speed` 的范围才有。
 */
export function genericSpeechProfile(family: AudioCppCatalogFamily, file: string, bytes: number): SpeechBundleProfile {
  const options = new Set(family.request.options);
  if (rejectsInstruct(family.family, file)) options.delete('instruct');
  const speakers = family.request.voices ?? [];
  const clone = family.traits.clone === true;
  const describe = family.traits.design === true && options.has('instruct');
  const codes = family.languages.filter((l) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(l) && l.toLowerCase() !== 'auto').map((l) => l.toLowerCase());
  const anyLanguage = codes.length === 0 || codes.length !== family.languages.length;
  const presets: SpeechBundleProfile['presets'] =
    speakers.length > 0 ? 'model' : clone ? 'builtin-reference' : describe ? 'builtin-description' : 'model';
  const instructionsAs = family.engine.instructions === 'text_prefix' ? 'prefix' : family.engine.instructions === 'openai_instruct' && options.has('instruct') ? 'option' : null;
  const speed = family.request.speed;
  const kokoro = family.family === 'kokoro_tts';
  return {
    family: family.family,
    engine: {
      family: family.family,
      task: 'tts',
      file,
      // 靠 eSpeak NG 的族不给 `language`：Kokoro 按说话人定语言，给的不一致会被拒绝；ZipVoice 把它当成念英文用的 eSpeak 声音，给
      // `zh` 时英文词会用中文的读法；其余的包只会一种语言。
      ...(options.has('language') && codes.length && espeakUse(family) === null ? { languages: codes } : {}),
      options: [...options],
      ...(instructionsAs === 'prefix' ? { instructionsAs } : {}),
    },
    languages: anyLanguage ? 'any' : codes,
    voiceModes: ['preset', ...(clone ? (['clone'] as const) : []), ...(describe ? (['describe'] as const) : [])],
    presets,
    ...(presets === 'model' ? { speakers: speakers.length > 0 ? [...speakers] : ['default'] } : {}),
    ...(kokoro
      ? { speakerLanguages: Object.fromEntries(speakers.map((v) => [v, KOKORO_LANGUAGES[v[0]!]!])), languagesWithoutEspeak: KOKORO_WITHOUT_ESPEAK }
      : {}),
    reference: clone
      ? {
          recommendedSeconds: REFERENCE_SECONDS,
          withTranscriptSeconds: null,
          acceptsTranscript: options.has('reference_text'),
          ...(TRANSCRIPT_REQUIRED.has(family.family) ? { requiresTranscript: true } : {}),
        }
      : null,
    voiceDescription: describe ? { kind: 'free' } : null,
    // 按描述造声也用 `instruct`：两样都有时风格说明让给描述。
    instructions: instructionsAs !== null && !describe ? 'style' : null,
    emotion: false,
    knobs: speed ? { speed: { min: speed.min, max: speed.max, step: 0.05, default: speed.default } } : {},
    maxDurationSec: null,
    acceptsSeed: true,
    readings: 'unsupported',
    sampleRate: DEFAULT_SAMPLE_RATE,
    slow: bytes >= SLOW_BYTES,
  };
}

/** 使用内置模型的请求合同；权重大于内置 Q8 时，按增加的字节数调高峰值。 */
function musicProfile(family: AudioCppCatalogFamily, pkg: AudioCppCatalogPackage): AudioCppMusicBundleProfile | null {
  const main = pkg.files.find((f) => f.path.endsWith('.gguf'));
  if (!main) return null;
  const peak = (builtin: AudioCppMusicBundleProfile) => {
    const original = family.packages.flatMap((p) => p.files).find((f) => f.path === builtin.files.model);
    return builtin.peakBytes + Math.max(0, main.size - (original?.size ?? main.size));
  };
  if (family.family === 'ace_music') {
    const builtin = ACE_MUSIC_V1_FLASH_Q8.music;
    return { ...builtin, peakBytes: peak(builtin), files: { model: main.path } };
  }
  if (family.family !== 'yue2') return null;
  const vae = partsOf(family, pkg)[0]?.files.find((f) => f.path.endsWith('.gguf'));
  if (!vae) return null;
  const builtin = YUE2_3B_Q8.music;
  return { ...builtin, peakBytes: peak(builtin), files: { model: main.path, vae: vae.path } };
}

/**
 * 自己指定的文件能按哪些族跑：能添加的合成与分离模型族（一个 GGUF 文件就是整套权重；音乐只接受目录中已核对过的包，靠 eSpeak NG 的
 * 合成模型族也只收实测过的包）。
 */
export function customFamilies(platformKey: string = hostPlatformKey()): AudioCppCatalogFamily[] {
  return families.filter((f) => takesOwnFile(f) && !ESPEAK_FAMILIES[f.family] && idleReason(f, platformKey) === null).map((f) => usableFamily(f, platformKey));
}

function takesOwnFile(family: AudioCppCatalogFamily): boolean {
  return family.group === 'tts' || family.group === 'sep';
}

/** Hugging Face 上的一个 GGUF：添加时从下载来源读出的提交、大小与 sha256。 */
export interface RepoFileEntry {
  family: string;
  /** 上游 `<owner>/<repo>`。 */
  repo: string;
  /** 解析成的提交。 */
  revision: string;
  path: string;
  size: number;
  sha256: string;
  label: string;
}

/** 自己指定的文件的模型包 ID：按来源算，同一个文件加两次是同一个。 */
export function customBundleId(key: string): string {
  return `custom-${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}@audio-cpp`;
}

export function repoFileBundle(entry: RepoFileEntry, bundleId: string, platformKey: string = hostPlatformKey()): AddedBundle | null {
  const family = catalogFamily(entry.family, platformKey);
  if (!family || !takesOwnFile(family) || !registrable(family, platformKey)) return null;
  const repo = `${ADDED_REPO_OWNER}/${bundleId.replace(/@.*$/, '')}`;
  const manifest: RepoManifestSpec = {
    repo,
    sourceRepo: entry.repo,
    revision: entry.revision,
    files: [{ path: entry.path, size: entry.size, sha256: entry.sha256 }],
    estimatedBytes: entry.size,
    provenance: CUSTOM_PROVENANCE,
  };
  const source = { family: 'audio-cpp-gguf' as const, repo, revision: entry.revision };
  return {
    definition: customDefinition(bundleId, entry.label, family, source, entry.path, entry.size, repoFileVariant(entry), platformKey),
    manifest,
    info: { kind: 'repo-file', family: family.family, familyName: family.name, source: `${entry.repo}/${entry.path}` },
  };
}

/**
 * Hugging Face 上的文件是哪一只内置模型的别的精度：添加时还没下载、读不到文件头，只看它所在的目录或仓库名是不是某个内置包的
 * 根目录（上游的 `audio-cpp/audio.cpp-gguf` 与常见的转换仓库都按 `<模型名>-GGUF` 命名）。
 */
function repoFileVariant(entry: Pick<RepoFileEntry, 'family' | 'repo' | 'path'>): string | null {
  for (const dir of [path.posix.basename(path.posix.dirname(entry.path)), entry.repo.split('/').pop() ?? '']) {
    if (dir.endsWith('-GGUF')) {
      const variant = localVariant(entry.family, { name: dir.slice(0, -'-GGUF'.length), config: null });
      if (variant) return variant;
    }
  }
  return null;
}

/** 这台电脑上的一个 GGUF：原地引用，不复制。 */
export interface LocalFileEntry {
  family: string;
  /** 绝对路径。 */
  path: string;
  size: number;
  label: string;
  /** 添加时从文件头认出的内置模型（`localVariant`）；认不出时没有。 */
  variant?: string;
}

export function localFileBundle(entry: LocalFileEntry, bundleId: string, platformKey: string = hostPlatformKey()): AddedBundle | null {
  const family = catalogFamily(entry.family, platformKey);
  if (!family || !takesOwnFile(family) || !registrable(family, platformKey)) return null;
  const source = {
    family: 'audio-cpp-gguf' as const,
    repo: `${ADDED_REPO_OWNER}/${bundleId.replace(/@.*$/, '')}`,
    revision: 'local',
    local: { path: entry.path, size: entry.size },
  };
  return {
    definition: customDefinition(bundleId, entry.label, family, source, path.basename(entry.path), entry.size, entry.variant ?? null, platformKey),
    manifest: null,
    info: { kind: 'local-file', family: family.family, familyName: family.name, source: entry.path },
  };
}

/** 目录数据对应的引擎版本。 */
export const AUDIO_CPP_CATALOG_ENGINE = AUDIO_CPP_CATALOG_DATA.engine;
