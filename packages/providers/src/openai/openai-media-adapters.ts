// OpenAI 语音合成与图片生成的模型（架构设计 §6.4）。2026-10-03 读过的文档（图片编辑 2026-10-13 重读）：
//   https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create
//   https://developers.openai.com/api/docs/guides/text-to-speech
//   https://developers.openai.com/api/reference/resources/images/methods/generate
//   https://developers.openai.com/api/reference/resources/images
//   https://developers.openai.com/api/docs/guides/image-generation
// 文档确认的：语音模型 tts-1、tts-1-hd、gpt-4o-mini-tts；13 个内置音色，tts-1 / tts-1-hd 只有其中 9 个；指南推荐 marin、cedar；
// 文本 ≤ 4096 字符；语言大体同 Whisper（指南列出的语言）；mp3 是默认格式；`speed` 0.25–4.0；`instructions` 不用于 tts-1 系列；
// 没有 `seed`。历史图片模型 gpt-image-1、gpt-image-1-mini、gpt-image-1.5、gpt-image-2（dall-e-2/3 已于 2026-05-12 退役）；
// 停用日期（https://developers.openai.com/api/docs/deprecations，2026-12-27 核对）：gpt-image-1 是 2026-10-23，gpt-image-1.5 与
// gpt-image-1-mini 是 2026-12-01，gpt-image-2 是 2027-02-10（所以默认改为 2.6）；三个语音模型都是 2027-01-06，官方的替代只有
// Realtime API，与这里的 `/audio/speech` 不是同一种接口；
// 尺寸 1024x1024、1536x1024、1024x1536 与 `auto`（不给 `size`）；gpt-image-2 接受任意 WIDTHxHEIGHT（边长是 16 的倍数、
// 宽高比 1:3–3:1、最大 3840x2160，超过 2560x1440 为实验性）；`n` 1–10；提示词 ≤ 32000 字符；没有 `seed`；
// 输入图走 `/images/edits`，按提示词改图，GPT image 模型至多 16 张；没有以图为底按强度重画的参数（`img2img` 为 null）。
// 没能确认的：自定义音色（`{ id }`）只按 gpt-4o-mini-tts 声明；opus、aac 的容器（不提供）；输入图的单张大小上限（参考文档
// 没写，按图片编辑指南的每张小于 50 MB 声明）与格式（按 PNG、JPEG、WebP 声明）；
// gpt-image-2 的非标准尺寸只列出几个 16:9 的常用值，不开放任意尺寸。
import type { ImageAspectRatio, ImageModelInfo, SpeechModelInfo, SpeechVoice } from '@baocut/protocol';
import type { AdapterConfig, ImageAdapter, ImageOutput, ImageRequest, SpeechAdapter, SpeechOutput, SpeechRequest } from '../adapter.ts';
import { openAiGenerateImages, openAiSynthesize } from './openai-generation.ts';
import { WHISPER_LANGUAGES } from './openai-transcription.ts';

const LABEL = 'OpenAI';

const ALL_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer', 'verse', 'marin', 'cedar'];
const TTS1_VOICES = ['alloy', 'ash', 'coral', 'echo', 'fable', 'onyx', 'nova', 'sage', 'shimmer'];

function voices(ids: string[]): SpeechVoice[] {
  return ids.map((voiceId) => ({ voiceId, label: voiceId[0]!.toUpperCase() + voiceId.slice(1) }));
}

const SPEECH_BASE = {
  languages: WHISPER_LANGUAGES,
  maxInputChars: 4096,
  formats: ['mp3', 'wav', 'flac'],
  defaultFormat: 'mp3',
  speedRange: { min: 0.25, max: 4 },
  acceptsSeed: false,
  cost: 'unknown',
} satisfies Partial<SpeechModelInfo>;

const SPEECH_MODELS: SpeechModelInfo[] = [
  {
    ...SPEECH_BASE,
    modelId: 'gpt-4o-mini-tts',
    label: 'GPT-4o mini TTS',
    default: true,
    voices: voices(ALL_VOICES),
    defaultVoice: 'marin',
    voiceModes: ['preset', 'custom'],
    acceptsInstructions: true,
  },
  {
    ...SPEECH_BASE,
    modelId: 'tts-1-hd',
    label: 'TTS-1 HD',
    voices: voices(TTS1_VOICES),
    defaultVoice: 'alloy',
    voiceModes: ['preset'],
    acceptsInstructions: false,
  },
  {
    ...SPEECH_BASE,
    modelId: 'tts-1',
    label: 'TTS-1',
    voices: voices(TTS1_VOICES),
    defaultVoice: 'alloy',
    voiceModes: ['preset'],
    acceptsInstructions: false,
  },
];

const STANDARD_RATIOS: ImageAspectRatio[] = [
  { ratio: '1:1', size: '1024x1024' },
  { ratio: '3:2', size: '1536x1024' },
  { ratio: '2:3', size: '1024x1536' },
];
const WIDE_RATIOS: ImageAspectRatio[] = [...STANDARD_RATIOS, { ratio: '16:9', size: '1536x864' }, { ratio: '9:16', size: '864x1536' }];

const IMAGE_BASE = {
  defaultSize: null,
  maxCount: 10,
  maxPromptChars: 32_000,
  formats: ['png', 'jpeg', 'webp'],
  defaultFormat: 'png',
  // 编辑接口：一次至多 16 张（GPT image 模型），每张按小于 50 MB 声明。
  referenceImages: { max: 16, edit: true, maxBytesEach: 50 * 1000 * 1000, maxBytesTotal: null },
  img2img: null,
  acceptsSeed: false,
  cost: 'unknown',
} satisfies Partial<ImageModelInfo>;

const STANDARD_SIZES = STANDARD_RATIOS.map((r) => r.size);

// Shared raster capabilities for GPT Image 2, 2.5, and 2.6.
// https://developers.openai.com/api/docs/guides/image-generation (checked 2026-11-06)
// GPT Image 2.6 uses complexity=high when omitted. SVG, GIF, markup, and complexity
// controls are outside BaoCut's current raster image request contract.
const WIDE_IMAGE_BASE = {
  ...IMAGE_BASE,
  sizes: [...WIDE_RATIOS.map((r) => r.size), '2560x1440', '1440x2560'],
  aspectRatios: WIDE_RATIOS.map((r) =>
    r.ratio === '16:9'
      ? { ...r, tiers: [{ tier: '1K', size: r.size }, { tier: '2K', size: '2560x1440' }] }
      : r.ratio === '9:16'
        ? { ...r, tiers: [{ tier: '1K', size: r.size }, { tier: '2K', size: '1440x2560' }] }
        : r,
  ),
} satisfies Partial<ImageModelInfo>;

// Keep retired IDs visible for saved selections, but reject them before dispatch.
const RETIRED_IMAGE_BASE = {
  ...IMAGE_BASE,
  sizes: STANDARD_SIZES,
  aspectRatios: STANDARD_RATIOS,
  available: false,
  unavailableReason: 'unsupported',
} satisfies Partial<ImageModelInfo>;

const IMAGE_MODELS: ImageModelInfo[] = [
  { ...WIDE_IMAGE_BASE, modelId: 'gpt-image-2.6-sunburst', label: 'GPT Image 2.6 Sunburst', default: true },
  { ...WIDE_IMAGE_BASE, modelId: 'gpt-image-2.6-flare', label: 'GPT Image 2.6 Flare' },
  { ...WIDE_IMAGE_BASE, modelId: 'gpt-image-2.5-sunburst', label: 'GPT Image 2.5 Sunburst' },
  { ...WIDE_IMAGE_BASE, modelId: 'gpt-image-2.5-flare', label: 'GPT Image 2.5 Flare' },
  { ...WIDE_IMAGE_BASE, modelId: 'gpt-image-2', label: 'GPT Image 2' },
  { ...RETIRED_IMAGE_BASE, modelId: 'gpt-image-1.5', label: 'GPT Image 1.5' },
  { ...RETIRED_IMAGE_BASE, modelId: 'gpt-image-1', label: 'GPT Image 1' },
  { ...RETIRED_IMAGE_BASE, modelId: 'gpt-image-1-mini', label: 'GPT Image 1 mini' },
];

export class OpenAiSpeechAdapter implements SpeechAdapter {
  readonly version = 'baocut-providers/openai-speech@1';

  models(_config: AdapterConfig): SpeechModelInfo[] {
    return structuredClone(SPEECH_MODELS);
  }

  synthesize(request: SpeechRequest): Promise<SpeechOutput> {
    return openAiSynthesize(request, { label: LABEL, compatible: false });
  }
}

export class OpenAiImageAdapter implements ImageAdapter {
  readonly version = 'baocut-providers/openai-image@1';

  models(_config: AdapterConfig): ImageModelInfo[] {
    return structuredClone(IMAGE_MODELS);
  }

  generate(request: ImageRequest): Promise<ImageOutput> {
    return openAiGenerateImages(request, { label: LABEL, compatible: false });
  }
}
