// MOSS（platform.moss.cn）MOSS-TTS-2.0-Pro-Preview 的语音合成（架构设计 §6.4）。2026-12-30 读过的文档：
//   https://platform.moss.cn/en/docs/models/moss-tts-2.0-pro-preview（模型页：限额、快照、价格）
//   https://platform.moss.cn/en/docs/reference/speech（接口参考）
//   https://platform.moss.cn/en/docs/reference/voices-public、…/voices-private（音色列表）
//   https://platform.moss.cn/en/docs/errors-and-limits/error-codes
// 文档确认的：`POST {base}/audio/speech`，Bearer；JSON `{ model, input, voice_id, language?, response_format, delivery_method }`。
// `language` 是英文全名（`Chinese`、`Spanish (Spain)`），不收 `zh` 这样的代号，文档建议这只模型给出；`delivery_method: 'audio'`
// 时响应体就是音频。只收音色 ID，不收参考音频。文本里的 `[pause 1.0s]`、拼音与 IPA 由接口自己认，这里原样发送。
// 没有语速、语气说明与 seed；`expected_duration_sec` 这只模型不支持。70 RPM、同时 4 个合成请求。
// 用真密钥核对过的（2026-12-30）：不给 `language` 也能合成；非流式一次最多 5000 字符（错误体里写的，文档没写）；mp3 与 flac 是
// 48 kHz 单声道，wav 默认是 48 kHz 双声道，带 `sample_rate`（16000、24000、48000）时 24000 是单声道；密钥不对答 403（不是 401），
// 错误体的 `code` 按网关不同是 `102111001` 或 `forbidden`，只有 `message` 都提到 API key；公开音色有几千只，`limit` 写的上限
// 是 150，实际 150 必答 502，100 正常；`GET {base}/models` 列出这只模型。
// 没有接的：音色注册（`POST {base}/audio/voices`，文档没有删除接口，建好的音色可以填 ID 使用）、流式输出、AIGC 标识，以及同一
// 接口上的 Flash 与旧模型。
import { ProviderFailure } from '@baocut/models';
import type { SpeechModelInfo, SpeechVoice } from '@baocut/protocol';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import {
  generationTimeoutMs,
  primaryLanguage,
  type AdapterConfig,
  type AdapterHttp,
  type ModelLister,
  type ProviderListing,
  type SpeechAdapter,
  type SpeechOutput,
  type SpeechRequest,
} from '../adapter.ts';
import { providerFetch, type RejectionCode } from '../http/provider-fetch.ts';
import { authOf, httpOptions } from '../openai/openai-transcription.ts';

export const MOSS_DEFAULT_BASE_URL = 'https://api.moss.cn/v1';
export const MOSS_LABEL = 'MOSS';
export const MOSS_TTS_MODEL_ID = 'moss-tts-2.0-pro-preview';

/** BCP 47 主语言子标签 → 接口的 `language`（英文全名，大小写与地区限定照文档）。常用的在前：界面只点名前两种。 */
const LANGUAGES: Readonly<Record<string, string>> = {
  zh: 'Chinese',
  en: 'English',
  ja: 'Japanese',
  ko: 'Korean',
  es: 'Spanish (Spain)',
  fr: 'French',
  de: 'German',
  pt: 'Portuguese (Portugal)',
  ru: 'Russian',
  it: 'Italian',
  ar: 'Arabic',
  be: 'Belarusian',
  bg: 'Bulgarian',
  bs: 'Bosnian',
  ca: 'Catalan',
  cs: 'Czech',
  da: 'Danish',
  el: 'Greek',
  fa: 'Farsi',
  fi: 'Finnish',
  fil: 'Filipino',
  hi: 'Hindi',
  hr: 'Croatian',
  hu: 'Hungarian',
  id: 'Indonesian',
  is: 'Icelandic',
  ka: 'Georgian',
  lt: 'Lithuanian',
  lv: 'Latvian',
  mk: 'Macedonian',
  ms: 'Malay',
  nl: 'Dutch',
  no: 'Norwegian',
  pl: 'Polish',
  ro: 'Romanian',
  sk: 'Slovak',
  sl: 'Slovenian',
  sv: 'Swedish',
  sw: 'Swahili',
  th: 'Thai',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
};

/** 公开音色的 `language` 筛选键（文档的全部 12 个）→ BCP 47 主语言子标签。 */
const VOICE_LANGUAGES: Readonly<Record<string, string>> = {
  'zh-CN': 'zh',
  'en-US': 'en',
  'ja-JP': 'ja',
  'ko-KR': 'ko',
  spanish: 'es',
  french: 'fr',
  german: 'de',
  russian: 'ru',
  'pt-PT': 'pt',
  farsi: 'fa',
  norwegian: 'no',
  polish: 'pl',
};

/** wav 的采样率：默认的 48 kHz 双声道一千字就有 44 MB，传得慢，也很快超过一次响应的上限；24 kHz 单声道是它的四分之一。 */
const WAV_SAMPLE_RATE = 24_000;
/** 一页音色的个数：文档写最多 150，实际 150 必答 502。 */
const VOICES_PER_PAGE = 100;
/** 私有音色至多取几页（防止游标不收敛）。 */
const MAX_PRIVATE_PAGES = 5;

const MODELS: SpeechModelInfo[] = [
  {
    modelId: MOSS_TTS_MODEL_ID,
    label: 'MOSS-TTS 2.0 Pro (Preview)',
    default: true,
    // 音色从接口取（`listModels`），没有写进文档的内置音色：必须指定 voice。
    voices: [],
    defaultVoice: null,
    voiceModes: ['custom'],
    languages: Object.keys(LANGUAGES),
    // 接口收 5000；三种格式都要在一次请求的期限（5 分钟）内传完，取 3000。
    maxInputChars: 3_000,
    formats: ['mp3', 'wav', 'flac'],
    defaultFormat: 'mp3',
    acceptsInstructions: false,
    speedRange: null,
    acceptsSeed: false,
    cost: 'unknown',
  },
];

export class MossSpeechAdapter implements SpeechAdapter, ModelLister {
  readonly version = 'baocut-providers/moss-tts@1';

  models(_config: AdapterConfig): SpeechModelInfo[] {
    return structuredClone(MODELS);
  }

  async synthesize(request: SpeechRequest): Promise<SpeechOutput> {
    const { config, parameters } = request;
    const language = parameters.language ? LANGUAGES[primaryLanguage(parameters.language)] : undefined;
    const body = JSON.stringify({
      model: request.model.modelId,
      input: parameters.text,
      voice_id: parameters.voice,
      ...(language ? { language } : {}),
      response_format: parameters.format,
      ...(parameters.format === 'wav' ? { sample_rate: WAV_SAMPLE_RATE } : {}),
      delivery_method: 'audio',
    });
    const response = await providerFetch(httpOptions(MOSS_LABEL, config, request.http), {
      method: 'POST',
      url: `${config.baseUrl}/audio/speech`,
      headers: { 'content-type': 'application/json' },
      auth: authOf(config),
      body: () => body,
      timeoutMs: generationTimeoutMs(request.http),
      signal: request.signal,
      classify: classifyMoss,
    });
    if (response.contentType?.startsWith('application/json')) {
      throw new ProviderFailure('protocol', PH.jsonNotAudio({ label: MOSS_LABEL }).text);
    }
    if (response.bytes.length === 0) throw new ProviderFailure('protocol', PH.emptyAudio({ label: MOSS_LABEL }).text);
    return { bytes: response.bytes };
  }

  /** `GET {base}/models`：这把密钥能用的模型。 */
  async validateCredential(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<void> {
    await this.#get(config, 'models', signal, { ...http, attempts: 1 });
  }

  /**
   * 模型列表，以及账号里的私有音色加公开音色。公开音色有几千只，每种语言只取第一页（接口自己的排序）；没取到的照样能用，
   * 填它的音色 ID。
   */
  async listModels(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<ProviderListing> {
    const [models, own, ...shared] = await Promise.all([
      this.#modelIds(config, signal, http),
      this.#privateVoices(config, signal, http),
      ...Object.keys(VOICE_LANGUAGES).map(async (language) => {
        const query = new URLSearchParams({ limit: String(VOICES_PER_PAGE), language });
        return voicePage(await this.#get(config, `audio/voices/public?${query}`, signal, http)).voices;
      }),
    ]);
    const voices = new Map<string, SpeechVoice>();
    for (const voice of [...own, ...shared.flat()]) if (!voices.has(voice.voiceId)) voices.set(voice.voiceId, voice);
    return { models, voices: [...voices.values()] };
  }

  async #modelIds(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<string[]> {
    const value = await this.#get(config, 'models', signal, http);
    if (!isObject(value) || !Array.isArray(value.data)) throw new ProviderFailure('protocol', PH.missingField({ label: MOSS_LABEL, field: 'data' }).text);
    return [...new Set(value.data.flatMap((m) => (isObject(m) && typeof m.id === 'string' && m.id ? [m.id] : [])))].sort();
  }

  async #privateVoices(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<SpeechVoice[]> {
    const voices: SpeechVoice[] = [];
    let after: string | null = null;
    for (let page = 0; page < MAX_PRIVATE_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(VOICES_PER_PAGE), ...(after ? { after } : {}) });
      const result = voicePage(await this.#get(config, `audio/voices/private?${query}`, signal, http));
      voices.push(...result.voices);
      after = result.next;
      if (!after) break;
    }
    return voices;
  }

  async #get(config: AdapterConfig, resource: string, signal: AbortSignal, http: AdapterHttp): Promise<unknown> {
    const response = await providerFetch(httpOptions(MOSS_LABEL, config, http), {
      method: 'GET',
      url: `${config.baseUrl}/${resource}`,
      auth: authOf(config),
      timeoutMs: http.timeoutMs ?? 15_000,
      signal,
      classify: classifyMoss,
    });
    return response.json<unknown>();
  }
}

/** 一页音色 `{ data: [{ id, name, language? }], has_more, next_cursor? }`。 */
function voicePage(value: unknown): { voices: SpeechVoice[]; next: string | null } {
  if (!isObject(value) || !Array.isArray(value.data)) throw new ProviderFailure('protocol', PH.missingField({ label: MOSS_LABEL, field: 'data' }).text);
  const voices = value.data.flatMap((v): SpeechVoice[] => {
    if (!isObject(v) || typeof v.id !== 'string' || !v.id) return [];
    const language = typeof v.language === 'string' ? VOICE_LANGUAGES[v.language] : undefined;
    return [{ voiceId: v.id, label: typeof v.name === 'string' && v.name ? v.name : v.id, ...(language ? { language } : {}) }];
  });
  const next = value.has_more === true && typeof value.next_cursor === 'string' && value.next_cursor ? value.next_cursor : null;
  return { voices, next };
}

/** MOSS 的 4xx 错误体 `{ error: { code, type, message } }` → 我们的分类；认不出时 null（按 HTTP 状态归类）。 */
export function classifyMoss(status: number, body: string): RejectionCode | { code: RejectionCode; reason: string } | null {
  let error: Record<string, unknown>;
  try {
    const parsed = JSON.parse(body) as { error?: unknown } | null;
    if (!isObject(parsed?.error)) return null;
    error = parsed.error;
  } catch {
    return null;
  }
  if (status === 402 || error.type === 'billing_error' || error.code === 'insufficient_credits') {
    return { code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' };
  }
  if (error.code === 'safety_guardrail_blocked') return { code: 'PROVIDER_REJECTED', reason: 'content-filter' };
  // 403 既是密钥不对，也是没有权限：两个网关的 `code` 不同，密钥的问题只能从 `message` 认。别的 403 不把账号标成密钥无效。
  if (status === 403) return /api key/i.test(String(error.message ?? '')) ? 'PROVIDER_AUTH_FAILED' : 'PROVIDER_REJECTED';
  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
