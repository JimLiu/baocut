import { randomInt } from 'node:crypto';
import path from 'node:path';

import type { GenerationParameters, ModelBundleStatus, MusicModelInfo } from '@baocut/protocol';
import { ModelsLocalMusic as M } from '@baocut/protocol/messages/models/local-music.ts';
import type { AudioCppMusicBundleProfile, BundleDefinition, MusicBundleProfile } from './bundle-registry.ts';
import { MUSIC_OUTPUT_FILE, type MusicRunParams } from './worker-contract.ts';

/**
 * 本地音乐生成（架构设计 §6.1、§6.3）：模型包的描述、提交时冻结的 seed，与冻结参数到 audio.cpp 引擎命令行或 Model Worker 参数的
 * 换算。内置引擎（`audiocpp_cli`）每个任务起一个进程，读模型包目录里的 GGUF，把 WAV 写进 staging；MLX 的模型包交给 Model Worker
 * （Model Worker 协议规范 §2.5.9）。
 */

export type MusicParameters = Extract<GenerationParameters, { capability: 'generateMusic' }>;

/** 由内置 audio.cpp 引擎执行（登记了引擎）；否则交给 Model Worker。 */
export function isAudioCppMusic(profile: MusicBundleProfile): profile is AudioCppMusicBundleProfile {
  return profile.engine !== undefined;
}

/**
 * `generateMusic` 的模型描述：只出 WAV、接受 seed 与步数；形式与上限来自模型包登记的特性。`engine` 是内置引擎的可执行文件（找不到时
 * null，audio.cpp 的模型整体不可用；模型目录同样把模型包报告为 `unsupported`，说明在模型包状态的 `detail` 里）；交给 Model Worker 的
 * 模型不看它，`local.engine` 是 null。
 */
export function localMusicModelInfo(def: BundleDefinition, status: ModelBundleStatus, usable: boolean, engine: string | null): MusicModelInfo {
  const profile = def.music!;
  const audioCpp = isAudioCppMusic(profile);
  const available = usable && (!audioCpp || engine !== null);
  return {
    modelId: def.bundleId,
    label: def.label,
    modes: [...profile.modes],
    maxStyleChars: profile.maxStyleChars,
    maxLyricsChars: profile.maxLyricsChars,
    ...(profile.minDurationSec !== undefined ? { minDurationSec: profile.minDurationSec } : {}),
    maxDurationSec: profile.maxDurationSec,
    ...(profile.limitOnly ? { acceptsTargetDuration: false } : {}),
    defaultDurationSec: profile.defaultDurationSec,
    formats: ['wav'],
    defaultFormat: 'wav',
    acceptsSeed: true,
    cost: 'free-local',
    available,
    local: {
      family: profile.family,
      engine: audioCpp ? { id: profile.engine, executable: engine } : null,
      sampleRate: profile.sampleRate,
      lyricLanguages: profile.lyricLanguages === 'unverified' ? 'unverified' : [...profile.lyricLanguages],
      planning: { options: [...profile.planning.options], default: profile.planning.default },
      steps: { ...profile.steps },
      slow: profile.slow,
      license: def.license!,
    },
    ...notesOf(profile, status),
    ...(!available && status.detail
      ? { detail: status.detail, ...(status.detailRef ? { detailRef: status.detailRef } : {}) }
      : {}),
  };
}

/**
 * 模型描述的 `notes`：在本机生成很慢；模型包登记了纯音乐适配器、组件却没装时，再说一句纯音乐可能仍带人声、补齐即可（GitHub issue
 * 154）。工具页模型那一行与智能体的能力视图都读它。
 */
function notesOf(profile: MusicBundleProfile, status: ModelBundleStatus): { notes?: string } {
  const adapterMissing =
    profile.modes.includes('instrumental') &&
    profile.instrumentalAdapter !== undefined &&
    status.components?.some((c) => c.component === 'instrumental' && c.state === 'missing') === true;
  const slow = isAudioCppMusic(profile) ? M.slowLocal() : M.slowSong();
  const notes = [profile.slow ? slow.text : null, adapterMissing ? M.instrumentalAdapterMissing().text : null].filter(
    (n): n is string => n !== null,
  );
  return notes.length > 0 ? { notes: notes.join(' · ') } : {};
}

/**
 * 本地音乐的 seed 在提交时冻结：请求没给时在这里抽一个（`0..2^32-1`）。重试与重新执行用同一个，同一台机器上得到同一段。
 */
export function localMusicSeed(seed: number | undefined | null): number {
  return seed ?? randomInt(0, 2 ** 32);
}

/** `maxDurationSec` → 引擎的语义 token 上限（整数，至少 1）。 */
export function semanticMaxTokens(maxDurationSec: number, profile: { semanticTokensPerSec: number }): number {
  return Math.max(1, Math.round(maxDurationSec * profile.semanticTokensPerSec));
}

export interface MusicEngineRun {
  /** 引擎的命令行参数（不含可执行文件）。 */
  args: string[];
  /** 输出文件（绝对路径，在 staging 里）。 */
  output: string;
  /** 交给引擎的 token 上限（判断有没有撞上限）。 */
  semanticMaxTokens: number | null;
  /**
   * 纯音乐缺适配器：模型包登记了纯音乐适配器（`instrumentalAdapter`），这次是 `instrumental` 却没有交给引擎（组件没装）。结果可能
   * 仍带人声，任务记 `instrumental-adapter-missing` 警告。
   */
  instrumentalAdapterMissing: boolean;
}

/**
 * 纯音乐交给引擎的「歌词」：只有一个段落标签，让模型自己定结构（纯音乐适配器训练时的三种写法之一，上游 audio.cpp 文档也这样建议）。
 * YuE2 是按歌词唱的模型，空歌词并不等于不唱。
 */
// i18n-ignore: 交给模型的段落标签，不是界面文字
export const INSTRUMENTAL_LYRICS = '[instrumental]';

/**
 * 冻结的参数 → audio.cpp 引擎的命令行（上游 `audiocpp_cli --task gen`）。ACE Music 直接接受目标时长（秒），没有目标时取预算；YuE2 的编排是 `cot`；时长没有直接的参数，按语义帧率
 * 换成 `semantic_max_tokens`；它小于权重自带的下限（YuE2 是 200，即 8 秒）时引擎拒绝请求，所以同时传 `semantic_min_tokens` 等于
 * 上限，正好生成这么长。步数取冻结的 `steps`，没有时取调用方给的（模型包自检用少步数出一小段），都没有时不传（引擎用默认值）。
 * 没有显式指定后端时给 `best`，让引擎优先用可用的加速设备。省略参数会固定在 CPU。
 *
 * YuE2 纯音乐（GitHub issue 154）：歌词是 `[instrumental]`；`instrumentalAdapter` 是纯音乐适配器的绝对路径（组件装好时由调用方给），给了
 * 就作为会话选项 `<族>.ar_lora` 交给引擎，并把编排 `melody` 换成 `full`——适配器只学过带和弦的完整乐谱（`full`）与不写乐谱（`off`）
 * 两种布局，没见过只写旋律的。没有适配器时照旧生成，结果可能仍带人声（`instrumentalAdapterMissing`）。
 */
export function musicEngineRunOf(
  parameters: MusicParameters,
  profile: AudioCppMusicBundleProfile,
  options: {
    modelDir: string;
    staging: string;
    threads: number;
    backend?: string | null;
    steps?: number | null;
    instrumentalAdapter?: string | null;
  },
): MusicEngineRun {
  const steps = parameters.steps ?? options.steps ?? null;
  const common = [
    '--task', 'gen',
    '--family', profile.family,
    '--model', profile.family === 'ace_music' ? path.join(options.modelDir, profile.files.model) : options.modelDir,
    '--threads', String(options.threads),
  ];
  const output = path.join(options.staging, MUSIC_OUTPUT_FILE);
  const tail = [
    ...(steps !== null ? ['--request-option', `num_inference_steps=${steps}`] : []),
    '--out-dir', options.staging, '--out', MUSIC_OUTPUT_FILE, '--log',
    '--backend', options.backend ?? 'best',
  ];
  if (profile.family === 'ace_music') {
    // 上游先解析成 float 再与 double 的 .08 比较，正好 0.08 秒会被拒。向上取到安全值，仍为 2 帧（25 Hz）。
    const duration = parameters.targetDurationSec ?? parameters.maxDurationSec;
    const seconds = Math.fround(duration) < 0.08 ? 0.08000001 : duration;
    const args = [
      ...common,
      '--text', parameters.style,
      '--seed', String(parameters.seed),
      '--request-option', `duration_sec=${seconds}`,
      '--request-option', `generate_score=${parameters.planning === 'full'}`,
      ...(parameters.mode === 'song' ? ['--request-option', `lyrics=${parameters.lyrics}`] : []),
      // 使用上游节省内存模式的分块长度，减半解码工作区，保留加速后端的文本编码。
      '--session-option', 'decoder_tile_frames=64',
      ...tail,
    ];
    return { args, output, semanticMaxTokens: null, instrumentalAdapterMissing: false };
  }

  const tokens = semanticMaxTokens(parameters.maxDurationSec, profile);
  const instrumental = parameters.mode === 'instrumental';
  const adapter = instrumental && profile.instrumentalAdapter ? (options.instrumentalAdapter ?? null) : null;
  const planning = adapter !== null && parameters.planning === 'melody' ? 'full' : parameters.planning;
  const args = [
    ...common,
    '--lyrics',
    instrumental ? INSTRUMENTAL_LYRICS : (parameters.lyrics ?? ''),
    '--request-option',
    `style=${parameters.style}`,
    '--request-option',
    `cot=${planning}`,
    '--request-option',
    `seed=${parameters.seed}`,
    '--request-option',
    `semantic_max_tokens=${tokens}`,
    ...(tokens < profile.semanticMinTokens ? ['--request-option', `semantic_min_tokens=${tokens}`] : []),
    // 引擎要求 GGUF 的路径相对于 `--model` 给的模型根（绝对路径被拒：`yue2.model_gguf must be relative to the Yue2 model root`）。
    '--session-option',
    `${profile.family}.model_gguf=${profile.files.model}`,
    '--session-option',
    `${profile.family}.vae_gguf=${profile.files.vae}`,
    // 适配器不在模型根里（另一个仓库），给绝对路径；引擎只要求 GGUF 相对模型根，适配器的相对路径才按模型根解析。
    ...(adapter !== null ? ['--session-option', `${profile.family}.ar_lora=${adapter}`] : []),
    ...tail,
  ];
  return {
    args,
    output,
    semanticMaxTokens: tokens,
    instrumentalAdapterMissing: instrumental && profile.instrumentalAdapter !== undefined && adapter === null,
  };
}

/**
 * 冻结的参数 → `job.run`（capability `music`）的 `options`（Model Worker 协议规范 §2.5.9）。这类模型只写带歌词的歌、只有「不写乐谱」与
 * 「先写完整乐谱」两种编排，提交时已经按模型描述检查过。步数取冻结的 `steps`，没有时取调用方给的（模型包自检），都没有时是 null（模型的
 * 默认步数）。
 */
export function musicRunOf(parameters: MusicParameters, steps: number | null = null): MusicRunParams['options'] {
  return {
    style: parameters.style,
    lyrics: parameters.lyrics ?? '',
    maxDurationSec: parameters.maxDurationSec,
    planning: parameters.planning === 'full' ? 'full' : 'off',
    steps: parameters.steps ?? steps,
    seed: parameters.seed,
  };
}
