// 豆包语音合成 3.0（Seed TTS 3.0，架构设计 §6.4）。2026-12-13 读过的文档：
//   https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-intro（概述）
//   https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming（单向流式 HTTP）
//   https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-errors（错误码）
//   https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-language-support（语种列表）
//   https://docs.volcengine.com/docs/doubao-voice/voice-list-3-0-1（音色列表）
// 文档确认的：与 2.0 是两套接口。`POST {base}/text-to-speech/{voice_id}/streaming`（基址
// `https://voice.cn-beijing.volces.com/api/v3`，音色 ID 编码成一个路径段），密钥同样是豆包语音控制台的 API Key，放在
// `X-Api-Key`，不要资源 ID；`X-Request-Id` 可选（uuid）。请求体 `{ text, model_id, language_code, output_format: { format,
// sample_rate }, voice_settings: { speed, instructions } }`：`model_id` 默认 `doubao-seed-tts-3.0`；`language_code` 默认
// `auto`，取值见语种列表（主语言代码，另有 `en-GB`、`es-MX`、`pt-BR` 与 `zh-CN-x-<方言>`）；`format` 取 mp3、pcm、
// ogg_opus，`sample_rate` 默认 24000；`speed` 取 0.5–2（倍率）；`instructions` 是表达指令数组；不加水印是默认。
// 只收 3.0 音色（`multi_…_v3_uranus_bigtts`），2.0 与 1.0 的音色不收。文本最长 10 000 字符。
// 响应是 JSONL（`text/plain`），每行一个事件：`ready`、`audio`（`audio` 是 base64 片段，按顺序拼）、`alignment`（字幕，
// 没开不来）、`final`（`reason: TTS_STREAM_FINAL_REASON_CLOSED`，收到才算完）。校验与鉴权失败是 HTTP 错误，正文是
// `{ event: 'error', error: { type, code, message, param, request_id } }`，`code` 见错误码表。
// 没能确认的：10 000 字符是否按计费口径算（汉字计 2 个；声明按 5 000 码点）；流里中途出错的形状（按同样的 `error`
// 事件处理）；未开通 3.0 时回哪个错误码（`model_access_denied` 归为供应商拒绝，不当成密钥不对）。
import { randomUUID } from 'node:crypto';
import { ProviderFailure } from '@baocut/models';
import type { SpeechModelInfo } from '@baocut/protocol';
import { generationTimeoutMs, type AdapterConfig, type AdapterHttp, type SpeechRequest } from '../adapter.ts';
import { providerFetch, type ProviderHttpOptions, type RejectionCode } from '../http/provider-fetch.ts';
import { ProvidersConfig as PC, ProvidersHttp as PH } from '@baocut/protocol/messages/providers';

export const SEED_TTS_3_MODEL_ID = 'doubao-seed-tts-3.0';
export const SEED_TTS_3_DEFAULT_BASE_URL = 'https://voice.cn-beijing.volces.com/api/v3';
const SAMPLE_RATE = 24_000;
const FINAL_CLOSED = 'TTS_STREAM_FINAL_REASON_CLOSED';

/** 豆包语音合成 3.0 的音色（文档音色列表里挑的常用几只）。每只都能跨语种念，`language` 是它的母语。 */
export const DOUBAO_3_VOICES = [
  // i18n-ignore-start：音色名是火山引擎控制台里的原名，与 voiceId 一一对应，不翻译。
  { voiceId: 'multi_female_tuanzi_v3_uranus_bigtts', label: '团子 3.0', language: 'zh' },
  { voiceId: 'multi_male_taocheng_v3_uranus_bigtts', label: '小天 3.0', language: 'zh' },
  { voiceId: 'multi_male_m191_v3_uranus_bigtts', label: '云舟 3.0', language: 'zh' },
  { voiceId: 'multi_female_zhixingnv_v3_uranus_bigtts', label: '知性女声 3.0', language: 'zh' },
  { voiceId: 'multi_female_wenroushunv_v3_uranus_bigtts', label: '温柔淑女 3.0', language: 'zh' },
  { voiceId: 'multi_male_yangguangqingnian_v3_uranus_bigtts', label: '阳光青年 3.0', language: 'zh' },
  { voiceId: 'multi_male_qingcang_v3_uranus_bigtts', label: '擎苍 3.0', language: 'zh' },
  { voiceId: 'multi_male_xuanyijieshuo_v3_uranus_bigtts', label: '悬疑解说 3.0', language: 'zh' },
  { voiceId: 'multi_male_shenyeboke_v3_uranus_bigtts', label: '深夜播客 3.0', language: 'zh' },
  { voiceId: 'multi_male_yizhipiannan_v3_uranus_bigtts', label: '译制片男 3.0', language: 'zh' },
  { voiceId: 'multi_female_xiaoxue_v3_uranus_bigtts', label: '儿童绘本 3.0', language: 'zh' },
  { voiceId: 'multi_female_xiaohe_taiwan_v3_uranus_bigtts', label: '小何 3.0', language: 'zh' },
  { voiceId: 'multi_female_sichuandialectfemalevoicedb_3_v3_uranus_bigtts', label: '安逸川妹 3.0', language: 'zh' },
  { voiceId: 'multi_female_cantonesefemalevoicedb_4_v3_uranus_bigtts', label: '粤语小洁 3.0', language: 'yue' },
  // i18n-ignore-end
  { voiceId: 'multi_male_jamie_v3_uranus_bigtts', label: 'Jamie 3.0', language: 'en' },
  { voiceId: 'multi_female_sarah_v3_uranus_bigtts', label: 'Sarah 3.0', language: 'en' },
  { voiceId: 'multi_male_tim_v3_uranus_bigtts', label: 'Tim 3.0', language: 'en' },
  { voiceId: 'multi_female_dacey_v3_uranus_bigtts', label: 'Dacey 3.0', language: 'en' },
  { voiceId: 'multi_female_stokie_v3_uranus_bigtts', label: 'Stokie 3.0', language: 'en' },
];

/**
 * 语种列表里的合成语种（BCP 47 主语言子标签）。文档写 `ory` 的奥里亚语这里记成 `or`（发出去时换回 `ory`）；
 * 挪威语文档写 `no`，`nb` / `nn` 发出去时也换成 `no`。
 */
const LANGUAGES = [
  'af', 'am', 'ar', 'as', 'ast', 'az', 'be', 'bg', 'bn', 'bs', 'ca', 'ceb', 'ckb', 'cs', 'cy', 'da', 'de', 'el', 'en', 'es',
  'et', 'fa', 'fi', 'fil', 'fr', 'fuv', 'gl', 'gu', 'ha', 'he', 'hi', 'hr', 'hu', 'hy', 'id', 'ig', 'is', 'it', 'ja', 'jv',
  'ka', 'kam', 'kea', 'kk', 'km', 'kn', 'ko', 'ky', 'lb', 'lg', 'ln', 'lo', 'lt', 'luo', 'lv', 'mi', 'mk', 'ml', 'mn', 'mr',
  'ms', 'mt', 'my', 'nb', 'ne', 'nl', 'nn', 'no', 'nso', 'ny', 'oc', 'or', 'pa', 'pl', 'ps', 'pt', 'ro', 'ru', 'sd', 'sk',
  'sl', 'sn', 'sq', 'sr', 'sv', 'sw', 'ta', 'te', 'tg', 'th', 'tr', 'uk', 'umb', 'ur', 'uz', 'vi', 'wo', 'xh', 'yo', 'yue',
  'zh', 'zu',
];
/** 带地区的语种代码（文档原样）。 */
const REGIONAL = new Map([
  ['en-gb', 'en-GB'],
  ['es-mx', 'es-MX'],
  ['pt-br', 'pt-BR'],
]);
const ALIASES: Record<string, string> = { or: 'ory', nb: 'no', nn: 'no' };

export const SEED_TTS_3_MODEL: SpeechModelInfo = {
  modelId: SEED_TTS_3_MODEL_ID,
  label: 'Doubao TTS 3.0',
  default: false,
  voices: DOUBAO_3_VOICES,
  defaultVoice: 'multi_female_tuanzi_v3_uranus_bigtts',
  // 音色列表之外的 3.0 音色（含账号里的复刻音色）照样能用（填音色 ID）。
  voiceModes: ['preset', 'custom'],
  languages: LANGUAGES,
  // 文档写最长 10 000 字符，计费时汉字计 2 个：按 5 000 码点声明，中文满额也不越界。
  maxInputChars: 5_000,
  formats: ['mp3', 'wav'],
  defaultFormat: 'mp3',
  acceptsInstructions: true,
  speedRange: { min: 0.5, max: 2 },
  acceptsSeed: false,
  cost: 'unknown',
};

/** 断言的语言 → `language_code`；不在语种列表里时不发（服务端按 `auto` 识别）。 */
export function seedTts3Language(tag: string | null): string | null {
  if (!tag) return null;
  const lower = tag.toLowerCase();
  const regional = REGIONAL.get(lower.split('-').slice(0, 2).join('-'));
  if (regional) return regional;
  const primary = lower.split('-')[0]!;
  if (!LANGUAGES.includes(primary)) return null;
  return ALIASES[primary] ?? primary;
}

/**
 * 3.0 的基址：账号用的是豆包语音的默认基址（2.0 的 `openspeech.bytedance.com`）时换成 3.0 的默认基址；用户改写了
 * 端点（代理、测试的假服务）时照用，3.0 的路径接在它后面。
 */
export function seedTts3BaseUrl(baseUrl: string, speechDefault: string): string {
  return baseUrl === speechDefault ? SEED_TTS_3_DEFAULT_BASE_URL : baseUrl;
}

/** 合成一次：返回原样的 mp3 字节，或 24 kHz 单声道 16 位 PCM（WAV 的头由调用方补）。 */
export async function synthesizeSeedTts3(
  request: SpeechRequest,
  baseUrl: string,
): Promise<{ audio: Buffer; format: 'mp3' | 'pcm' }> {
  const { config, parameters } = request;
  const language = seedTts3Language(parameters.language);
  const instructions = parameters.instructions?.trim();
  const voiceSettings = {
    ...(parameters.speed !== null ? { speed: parameters.speed } : {}),
    ...(instructions ? { instructions: [instructions] } : {}),
  };
  const format = parameters.format === 'wav' ? 'pcm' : 'mp3';
  const chunks = await callSeedTts3(request.http, config, baseUrl, request.signal, parameters.voice, {
    text: parameters.text,
    model_id: request.model.modelId,
    ...(language ? { language_code: language } : {}),
    output_format: { format, sample_rate: SAMPLE_RATE },
    ...(Object.keys(voiceSettings).length > 0 ? { voice_settings: voiceSettings } : {}),
  });
  return { audio: Buffer.concat(chunks), format };
}

/** 验证密钥用：一个空文本的合成请求（服务端回 400 `empty_text`，不出音频、不计费）。 */
export async function probeSeedTts3(
  http: AdapterHttp,
  config: AdapterConfig,
  baseUrl: string,
  signal: AbortSignal,
): Promise<void> {
  await callSeedTts3({ ...http, attempts: 1 }, config, baseUrl, signal, SEED_TTS_3_MODEL.defaultVoice!, {
    text: '',
    model_id: SEED_TTS_3_MODEL_ID,
  });
}

async function callSeedTts3(
  http: AdapterHttp,
  config: AdapterConfig,
  baseUrl: string,
  signal: AbortSignal,
  voice: string,
  body: Record<string, unknown>,
): Promise<Buffer[]> {
  const json = JSON.stringify(body);
  const response = await providerFetch(httpOptions(config, http), {
    method: 'POST',
    url: `${baseUrl}/text-to-speech/${encodeURIComponent(voice)}/streaming`,
    headers: { 'content-type': 'application/json', 'x-request-id': randomUUID() },
    auth: config.credential ? { header: 'x-api-key', value: config.credential } : null,
    body: () => json,
    timeoutMs: generationTimeoutMs(http),
    signal,
    classify: classifySeedTts3,
  });
  return parseSeedTts3Stream(response.text);
}

/** JSONL 事件 → 按顺序的音频片段；要收到 `final` 才算完，`error` 事件按分类抛出。 */
export function parseSeedTts3Stream(text: string): Buffer[] {
  const chunks: Buffer[] = [];
  let closed = false;
  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw) continue;
    let event: unknown;
    try {
      event = JSON.parse(raw);
    } catch {
      throw new ProviderFailure('protocol', PH.invalidJson({ label: label() }).text);
    }
    if (!isObject(event)) throw new ProviderFailure('protocol', PH.notObject({ label: label() }).text);
    switch (event.event) {
      case 'audio':
        if (typeof event.audio === 'string' && event.audio) chunks.push(Buffer.from(event.audio, 'base64'));
        break;
      case 'final':
        if (event.reason === undefined || event.reason === FINAL_CLOSED) closed = true;
        break;
      case 'error': {
        const error = errorOf(event);
        const rejection = rejectionOf(error.code) ?? 'PROVIDER_REJECTED';
        const { code, reason } = typeof rejection === 'string' ? { code: rejection, reason: undefined } : rejection;
        throw new ProviderFailure(
          'rejected',
          PH.withMessage({ text: PH.generateIncomplete({ label: label(), status: error.code || 'error' }).text, message: error.message }).text,
          { code, ...(reason ? { reason } : {}) },
        );
      }
      default:
        // `ready`、`alignment` 与认不出的事件不管。
        break;
    }
  }
  if (!closed || chunks.length === 0) throw new ProviderFailure('protocol', PH.emptyAudio({ label: label() }).text);
  return chunks;
}

type Rejection = RejectionCode | { code: RejectionCode; reason: string };

/** 4xx 的错误正文 `{ event: 'error', error: { code, message } }` → 我们的分类；认不出时按 HTTP 状态。 */
export function classifySeedTts3(_status: number, body: string): Rejection | null {
  try {
    return rejectionOf(errorOf(JSON.parse(body)).code);
  } catch {
    return null;
  }
}

function rejectionOf(code: string): Rejection | null {
  switch (code) {
    case 'invalid_api_key':
    case 'missing_api_key':
    case 'invalid_authorization_header':
    case 'unauthorized':
    case 'forbidden':
    case 'insufficient_permissions':
      return 'PROVIDER_AUTH_FAILED';
    // 密钥是对的，只是这只音色或模型没开通：不把账号标成密钥不对。
    case 'voice_access_denied':
    case 'model_access_denied':
      return 'PROVIDER_REJECTED';
    case 'insufficient_credits':
      return { code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' };
    case 'rate_limit_exceeded':
    case 'concurrent_limit_exceeded':
      return 'PROVIDER_QUOTA_EXCEEDED';
    case 'text_too_long':
      return 'INPUT_TOO_LONG';
    default:
      return null;
  }
}

function errorOf(value: unknown): { code: string; message: string } {
  const error = isObject(value) && isObject(value.error) ? value.error : null;
  return { code: typeof error?.code === 'string' ? error.code : '', message: typeof error?.message === 'string' ? error.message : '' };
}

/** 名字随界面语言（读取时取）。 */
function label(): string {
  return PC.vendorVolcengineSpeech().text;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function httpOptions(config: AdapterConfig, http: AdapterHttp): ProviderHttpOptions {
  return {
    label: label(),
    secrets: config.credential ? [config.credential] : [],
    ...(http.backoffMs ? { backoffMs: http.backoffMs } : {}),
    ...(http.attempts ? { attempts: http.attempts } : {}),
  };
}
