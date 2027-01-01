import { defineMessages, type ModelBundleReason, type ModelBundleStatus } from '@baocut/protocol';
import { zhHans } from './models-local-copy.zh-Hans.ts';
import { zhHant } from './models-local-copy.zh-Hant.ts';
import { ja } from './models-local-copy.ja.ts';
import { ko } from './models-local-copy.ko.ts';
import { es } from './models-local-copy.es.ts';
import { fr } from './models-local-copy.fr.ts';
import { de } from './models-local-copy.de.ts';
import { nl } from './models-local-copy.nl.ts';
import { ptBR } from './models-local-copy.pt-BR.ts';
import { it } from './models-local-copy.it.ts';
import { ru } from './models-local-copy.ru.ts';
import { pl } from './models-local-copy.pl.ts';
import { tr } from './models-local-copy.tr.ts';
import { vi } from './models-local-copy.vi.ts';

/** 模型 › 本地模型的文案（英文是键与类型的来源，译文在 `models-local-copy.<语言>.ts`）。 */
const en = {
  /** 模型包不可用或文件不对的原因（行上的标签）。 */
  reason: {
    unsupported: 'Not supported on this computer',
    resource: 'Turned off',
    'worker-missing': 'Model Worker missing',
    'missing-manifest': 'Manifest missing',
    'missing-file': 'Files missing',
    'size-mismatch': 'File size mismatch',
    'hash-mismatch': 'Checksum mismatch',
    incomplete: 'Components missing',
    'load-failed': "Couldn't load",
    relocating: 'Moving',
  } as Record<ModelBundleReason, string>,
  chipDefault: 'Default',
  chipLoading: 'Loading',
  chipReady: 'Loaded',
  chipBusy: 'Running',
  chipUnloading: 'Unloading',
  chipUnavailable: 'Unavailable',
  /** 装好了、还缺的可选组件（行上的标签）。 */
  chipMissing: (names: string[]) => `Missing ${names.join(', ')}`,
  /** 内置分离模型在行上的一句说明（几个模型能做的一样，差在下载大小、快慢与内存）。 */
  separateSummary: {
    htdemucs: 'Vocals and background, or drums, bass and other too · small download',
    stemFissionSmall: 'Vocals and background, or drums, bass and other too · fast · uses about 3 GB of memory',
    stemFissionLarge: 'Vocals and background, or drums, bass and other too · best quality · much slower, most of all with every stem · uses about 7 GB of memory',
  },
  /** 模型包的用途。 */
  capability: {
    transcribe: 'Transcribe',
    align: 'Align',
    synthesize: 'Synthesize',
    image: 'Image',
    separate: 'Separate',
    music: 'Music',
    upscale: 'Upscale',
    diarize: 'Speaker diarization',
    embed: 'Semantic index',
  } as Record<ModelBundleStatus['capability'], string>,
  /** 默认菜单里「不设默认，用出厂默认」那一项。 */
  auto: 'Automatic',
  /** 存着的默认指向一只没装的模型包。 */
  notInstalled: (name: string) => `${name} (not installed)`,
  /** 组件给人看的名字（许可、缺件标签、公共组件）；没列的用组件名。 */
  componentName: {
    instrumental: 'Instrumental adapter',
    'espeak-ng': 'eSpeak NG',
    'litertlm-runtime': 'LiteRT-LM runtime',
    aligner: 'Forced aligner',
    speaker: 'Speaker embedding',
    vad: 'VAD (voice activity detection)',
    tokenizer: 'Tokenizer',
    segmentation: 'Speaker segmentation',
    codec: 'Speech codec',
    aux: 'Auxiliary models',
  } as Record<string, string>,
  /** 公共组件那一行写它做什么；没列的不写。 */
  componentDesc: {
    instrumental: 'Lets the model make music without vocals in Instrumental mode',
    'espeak-ng': 'Turns text into pronunciation for speech models; Kokoro needs it for every language except Chinese',
    'litertlm-runtime': 'Runs the semantic index models · downloaded for your platform',
    vad: 'Finds the stretches where someone is speaking',
    aligner: 'Aligns the text to word-level timing',
    tokenizer: 'Converts between text and the model’s tokens',
    speaker: 'Tells speakers apart',
    segmentation: 'Finds where each speaker starts and stops talking',
    codec: 'Turns acoustic tokens back into a waveform',
    aux: 'Extra models the main model needs',
  } as Record<string, string>,
  /** 从 GitHub 发布页下载的组件的来源（详情里组件那一行）：仓库与发布标签。 */
  githubRelease: (repo: string, tag: string) => `GitHub release ${repo} ${tag}`,
  weights: 'Model weights',
  /**
   * 拿不到这台 Mac 的 GPU（Model Worker 握手报 `no-metal-device`，GitHub issue 148）：行上的标签、事实下面那一句、默认菜单里
   * 置灰项的说明、存着的默认的名字与说明、分类顶部的说明与「重新检测」的结果。
   */
  chipNoGpu: "Can't run on this Mac",
  gpuLine: (backend: string) => `Runs on the GPU (${backend}), which BaoCut can't use on this Mac right now`,
  gpuPick: "This Mac's GPU isn't available",
  gpuStale: (name: string) => `${name} (can't run on this Mac)`,
  gpuStaleDefault: "This Mac can't run it right now. It's used again once the GPU is available; to use something now, pick a model that can run.",
  gpuAutoSub: "Picks by this computer and the task; models that need the GPU aren't picked while this Mac's GPU is unavailable",
  gpuTitle: "BaoCut can't use this Mac's GPU",
  gpuBody: (kinds: string[]) =>
    `The ${kinds.join(' and ')} models in this category run on the GPU (Metal), so they can't run right now and won't be picked automatically. Installed models are kept and work again once the GPU is available.`,
  gpuWhy:
    'Common causes: BaoCut is running in a virtual machine without GPU acceleration, or it was opened by an app with sandbox restrictions. Open BaoCut directly from the Applications folder and try again; in a virtual machine, use a model from an API provider instead.',
  /** 没有 API 提供方的类（图片放大、音源分离……）用的说明：不提「改用 API 提供方」。 */
  gpuWhyLocal:
    'Common causes: BaoCut is running in a virtual machine without GPU acceleration, or it was opened by an app with sandbox restrictions. Open BaoCut directly from the Applications folder and try again.',
  gpuRecheck: 'Check again',
  gpuStill: "Still can't use the GPU",
  gpuBack: 'The GPU is available again',
  gpuRecheckFailed: "Couldn't check: the Model Worker didn't start",
  /** 工具页选着的本机模型拿不到 GPU 跑不了时的门卡（设计稿 image-gen.jsx、tool-image-edit.jsx）：标题与第一句。 */
  gpuGateTitle: (name: string) => `${name} can't run on this Mac`,
  gpuGateBody: (backend: string) => `It runs on the GPU (${backend}), which BaoCut can't use on this Mac right now.`,
};

export type ModelsLocalMessages = typeof en;

export const M = defineMessages(en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
