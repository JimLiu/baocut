import type { ModelLicense } from '@baocut/protocol';
import { ModelsMusicBundles as M } from '@baocut/protocol/messages/models/music-bundles.ts';
import type { BundleComponentSource, BundleDefinition } from './bundle-registry.ts';
import { AUDIO_CPP_COMMAND } from './audio-cpp-engine.ts';

/**
 * 本地音乐生成的模型包（架构设计 §6.3）。`bundleId` 是 `<模型>@<backend>-<量化>`。YuE2 与 ACE Music 由随应用内置的 audio.cpp 引擎
 * （`audiocpp_cli`，见 `audio-cpp-engine.ts`）执行，不经 Model Worker；GroovaMusic 由 Model Worker 执行（`job.run` 的 `music`），只有 MLX
 * 的，只在 Apple Silicon 上列出（`platformBundles`）。每个模型只下载清单（`repo-manifests.ts`）里的文件：YuE2 有 Q8 主模型、F16 VAE、
 * 配置文件与可选的纯音乐适配器，ACE Music 把推理所需的权重、分词表与语言分类器都放在单个 GGUF 里。
 *
 * 引擎按构建选设备（macOS 上 Metal，Windows 与 Linux 是 Vulkan 或 CPU），所以 audio.cpp 的模型包登记的 `device` 是 `auto`；全平台列出，主机没有内置
 * 引擎时模型包报告为 `unsupported`。
 */

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** 引擎可执行文件名（不带后缀）。 */
export const AUDIO_CPP_ENGINE = AUDIO_CPP_COMMAND;

const YUE2_LICENSE: ModelLicense = {
  name: 'CC-BY-NC-4.0',
  url: 'https://huggingface.co/audio-cpp/Yue2-3B-GGUF/blob/main/model_licenses.md',
  commercialUse: false,
  // 许可摘要给人看：用 getter，读的时候（列出状态、序列化过线）按当前语言生成。
  get summary() {
    return M.yue2License().text;
  },
};

/**
 * YuE2 的纯音乐适配器（可选组件 `instrumental`）：上游 audio.cpp 文档（`docs/models/yue2.md`「AR and NAR LoRA」）给纯音乐推荐的 AR
 * LoRA（rank 64，28 层的注意力与 MLP 投影），只下载 bf16 的那一份（FP32 的一半大，引擎两种都收）。引擎加载会话时把它并进主模型的
 * AR 权重；Q8 主模型是反量化、合并后再量化回去。许可与 YuE2 相同（权重由它派生，CC-BY-NC-4.0，不可商用）。
 *
 * 可选：新装与修复照样下载它；已装好的 YuE2 缺它仍算装好，界面在模型详情里提示补齐。缺它时纯音乐只是尽力而为（任务带
 * `instrumental-adapter-missing` 警告）。
 */
export const YUE2_INSTRUMENTAL_ADAPTER: BundleComponentSource = {
  family: 'yue2-instrumental-lora',
  repo: 'Mothersuperior/YuE2-instrumental-cot-full-loras',
  revision: '947f2f4b28978b2b6c3e316e6a87925c76bf3c4b',
  optional: true,
  license: {
    name: 'CC-BY-NC-4.0',
    url: 'https://huggingface.co/Mothersuperior/YuE2-instrumental-cot-full-loras',
    commercialUse: false,
    get summary() {
      return M.yue2InstrumentalLicense().text;
    },
  },
};

/** 适配器在组件目录里交给引擎的文件。 */
export const YUE2_INSTRUMENTAL_ADAPTER_FILE = 'ar_lora_inst_v3abc.bf16.safetensors';

/** 引擎的语义 token 帧率：YuE2 每秒 25 个语义 token（上游 `semantic_max_tokens` 的换算依据）。 */
export const YUE2_SEMANTIC_TOKENS_PER_SEC = 25;

/**
 * 登记版本的 `sidecars/yue2-generation-config.json` 里 `semantic.min_tokens`（上游没有这个文件时的缺省也是 200）：8 秒。时长上限
 * 短于它时引擎拒绝请求（`Yue2 semantic sampling options are invalid`），所以命令行要同时降低下限。
 */
export const YUE2_SEMANTIC_MIN_TOKENS = 200;

export const YUE2_3B_Q8 = {
  bundleId: 'yue2-3b@audio-cpp-q8',
  capability: 'music',
  backend: 'audio-cpp',
  device: 'auto',
  components: {
    music: { family: 'yue2', repo: 'audio-cpp/Yue2-3B-GGUF', revision: 'cca74d8980c00f30ab8d52248a367c01ad633ec2' },
    instrumental: YUE2_INSTRUMENTAL_ADAPTER,
  },
  label: 'YuE2 3B',
  license: YUE2_LICENSE,
  music: {
    family: 'yue2',
    engine: AUDIO_CPP_ENGINE,
    modes: ['song', 'instrumental'],
    maxStyleChars: 2000,
    maxLyricsChars: 4000,
    // 上游默认生成约两分钟；更长的段落按比例更慢，上限先定五分钟。
    maxDurationSec: 300,
    defaultDurationSec: 120,
    semanticTokensPerSec: YUE2_SEMANTIC_TOKENS_PER_SEC,
    semanticMinTokens: YUE2_SEMANTIC_MIN_TOKENS,
    // 随包的 sidecars/yue2-vae-config.json 中 sample_rate 为 48000。
    sampleRate: 48000,
    planning: { options: ['off', 'melody', 'full'], default: 'melody' },
    // 上游 CLI 的 `num_inference_steps` 默认 8。
    steps: { min: 1, max: 50, step: 1, default: 8 },
    lyricLanguages: 'unverified',
    files: { model: 'yue2-3b-q8_0.gguf', vae: 'yue2-vae-f16.gguf' },
    instrumentalAdapter: YUE2_INSTRUMENTAL_ADAPTER_FILE,
    // 上游在 RTX 5090 上实测 Q8 加 F16 VAE 的显存峰值约 8867 MiB；留到 10 GiB 容抖动。没有在这个仓库里重新测量。
    peakBytes: 10 * GiB,
    peakEstimated: true,
    slow: true,
  },
} satisfies BundleDefinition;

/** audio.cpp 的 ACE Music V1 Flash，采用上游推荐的 Q8_0。权重适用社区许可，商用有条件。 */
export const ACE_MUSIC_V1_FLASH_Q8 = {
  bundleId: 'ace-music-v1-flash@audio-cpp-q8',
  capability: 'music',
  backend: 'audio-cpp',
  device: 'auto',
  components: {
    music: { family: 'ace_music', repo: 'audio-cpp/ACE-Music-V1-Flash-GGUF', revision: '64e7b49ec800af688b0c7d7670d9274eb51fd8ec' },
  },
  label: 'ACE Music V1 Flash',
  license: {
    name: 'ACE Music v1 Flash Community License Agreement',
    url: 'https://huggingface.co/ACE-Music/ACE-Music-V1-Flash/blob/main/LICENSE',
    commercialUse: null,
    get summary() {
      return M.aceMusicLicense().text;
    },
  },
  music: {
    family: 'ace_music',
    engine: AUDIO_CPP_ENGINE,
    modes: ['song', 'instrumental'],
    // 上游 session.cpp 的 4096 码点包含 21 个固定字符。按两个独立上限分配，两个字段填满时也能一起提交。
    maxStyleChars: 1024,
    maxLyricsChars: 3051,
    minDurationSec: 0.08,
    maxDurationSec: 600,
    defaultDurationSec: 30,
    sampleRate: 48000,
    planning: { options: ['off', 'full'], default: 'off' },
    steps: { min: 1, max: 50, step: 1, default: 15 },
    lyricLanguages: 'unverified',
    files: { model: 'ace-music-v1-flash-q8_0.gguf' },
    // 上游 Q8 用标准 GGML 在 RTX 5090 跑 30 秒钢琴三重奏，峰值约 9600 MiB。为更长的片段与不同后端留余量。
    peakBytes: 12 * GiB,
    peakEstimated: true,
    slow: true,
  },
} satisfies BundleDefinition;

/**
 * GroovaMusic：按风格与歌词写一首带人声的歌（自回归主模型逐段写，每段 0.16 秒，由流匹配头出 latent，最后经 VAE 解成波形）。长短由模型
 * 自己决定，`maxDurationSec` 只是上限；`full` 先写一份乐谱（ABC）再出音频。
 *
 * 许可只给学术研究，不许商用，也不许做成给别人生成音乐的服务（`commercialUse: false`，摘要里写明）。只从上游的仓库下载，不另外托管。
 */
export const GROOVA_MUSIC_MLX = {
  bundleId: 'groova-music@mlx',
  capability: 'music',
  backend: 'mlx',
  device: 'metal',
  components: {
    music: { family: 'groova-music', repo: 'inclusionAI/GroovaMusic', revision: '51f5abf61b1aacc19c25e210f2d915931224c577' },
  },
  label: 'GroovaMusic',
  license: {
    name: 'GroovaMusic Academic Research License',
    url: 'https://huggingface.co/inclusionAI/GroovaMusic/blob/main/LICENSE.txt',
    commercialUse: false,
    academicOnly: true,
    get summary() {
      return M.groovaLicense().text;
    },
  },
  music: {
    family: 'groova-music',
    // 上游的说明与示例只有带歌词的歌；纯音乐没有验证过，不登记。
    modes: ['song'],
    // 风格、歌词、乐谱与音频共用 9000 个 token。两个字段填满时普通文字仍放得下最长的一首；放不下时 Worker 以 `INPUT_TOO_LONG` 拒绝。
    maxStyleChars: 1000,
    maxLyricsChars: 3000,
    maxDurationSec: 400,
    defaultDurationSec: 400,
    limitOnly: true,
    sampleRate: 48000,
    planning: { options: ['off', 'full'], default: 'off' },
    steps: { min: 1, max: 100, step: 1, default: 40 },
    lyricLanguages: 'unverified',
    // 实测（M5 Max，先写乐谱、201 秒的歌）：权重常驻 6.4 GB，MLX 峰值 8.8 GB 出在解码，进程峰值 9.1 GB。歌再长只多一点缓存（写满
    // 9000 个 token 约 0.3 GB）。
    peakBytes: 9 * GiB,
    slow: true,
  },
} satisfies BundleDefinition;

export const MUSIC_BUNDLES: readonly BundleDefinition[] = [YUE2_3B_Q8, ACE_MUSIC_V1_FLASH_Q8, GROOVA_MUSIC_MLX];
