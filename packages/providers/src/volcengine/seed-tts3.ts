/** Seed TTS 3.0 HTTP: https://docs.volcengine.com/docs/doubao-voice/seed-tts-3-0-http-streaming?lang=zh
 * 与 2.0 分开：新域名、顶层请求、JSONL 事件和 3.0 音色；不使用旧的 resource-id/req_params。
 * 只接已有合成合同的 mp3 / WAV（24 kHz PCM 补头），不声明克隆、SSML、时间戳或实时 WebSocket。
 */
import { randomUUID } from 'node:crypto';
import { ProviderFailure } from '@baocut/models';
import type { SpeechModelInfo } from '@baocut/protocol';
import { ProvidersConfig as PC, ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import { generationTimeoutMs, primaryLanguage, type SpeechRequest, type SpeechOutput } from '../adapter.ts';
import { providerFetch, redact, type RejectionCode } from '../http/provider-fetch.ts';
import { SAMPLE_RATE, VOLCENGINE_SPEECH_DEFAULT_BASE_URL, wavOf } from './volcengine-speech-common.ts';

export const SEED_TTS3_MODEL_ID = 'doubao-seed-tts-3.0';
export const SEED_TTS3_DEFAULT_BASE_URL = 'https://voice.cn-beijing.volces.com/api/v3';
/** 首批列出已核对的常用主语言；不把上游的 100+ 宣称成任意语言。 */
export const SEED_TTS3_LANGUAGES = ['zh', 'en', 'ja', 'ko', 'es', 'pt', 'id', 'ms', 'th', 'vi', 'fil', 'de', 'fr', 'ru', 'ar', 'it', 'nl', 'pl', 'tr', 'yue', 'hi', 'uk', 'sv'];
export const SEED_TTS3_VOICES = [
  // i18n-ignore-start: Official voice names, not translated UI copy.
  { voiceId: 'multi_female_tuanzi_v3_uranus_bigtts', label: '团子 3.0', language: 'zh' },
  { voiceId: 'multi_male_taocheng_v3_uranus_bigtts', label: '小天 3.0', language: 'zh' },
  { voiceId: 'multi_male_m191_v3_uranus_bigtts', label: '云舟 3.0', language: 'zh' },
  // i18n-ignore-end
];
export const SEED_TTS3_MODEL: SpeechModelInfo = {
  modelId: SEED_TTS3_MODEL_ID,
  label: 'Doubao TTS 3.0',
  voices: SEED_TTS3_VOICES,
  defaultVoice: SEED_TTS3_VOICES[0]!.voiceId,
  voiceModes: ['preset', 'custom'],
  languages: SEED_TTS3_LANGUAGES,
  maxInputChars: 10_000,
  formats: ['mp3', 'wav'],
  defaultFormat: 'mp3',
  acceptsInstructions: true,
  speedRange: { min: 0.5, max: 2 },
  acceptsSeed: false,
  cost: 'unknown',
};

/** 只把原厂 2.0 默认地址映射到原厂 3.0；自定义代理的主机、端口、路径前缀原样保留。 */
export function seedTts3BaseUrl(baseUrl: string): string {
  return baseUrl === VOLCENGINE_SPEECH_DEFAULT_BASE_URL ? SEED_TTS3_DEFAULT_BASE_URL : baseUrl;
}

/** 保留上游文档的三种地区代码；其余按现有合成合同的主语言送出，没指定时用 auto。 */
export function seedTts3Language(tag: string | null): string {
  if (!tag) return 'auto';
  const regional = ['en-GB', 'es-MX', 'pt-BR'].find((code) => code.toLowerCase() === tag.toLowerCase());
  return regional ?? primaryLanguage(tag);
}

export async function synthesizeSeedTts3(request: SpeechRequest): Promise<SpeechOutput> {
  const { config, parameters, http, signal } = request;
  if (parameters.format !== 'mp3' && parameters.format !== 'wav') {
    throw new ProviderFailure('rejected', PH.formatUnsupported({ label: label(), format: parameters.format }).text, { code: 'PROVIDER_REJECTED' });
  }
  if (!parameters.voice.trim() || parameters.voice === '.' || parameters.voice === '..') {
    throw new ProviderFailure('rejected', PH.generateIncomplete({ label: label(), status: 'invalid_voice_id' }).text, { code: 'PROVIDER_REJECTED' });
  }
  const instructions = parameters.instructions?.trim();
  const body = JSON.stringify({
    text: parameters.text,
    model_id: SEED_TTS3_MODEL_ID,
    language_code: seedTts3Language(parameters.language),
    output_format: { format: parameters.format === 'wav' ? 'pcm' : 'mp3', sample_rate: SAMPLE_RATE },
    ...(parameters.speed !== null ? { voice_settings: { speed: parameters.speed } } : {}),
    ...(instructions ? { instructions: [instructions] } : {}),
    enable_subtitle: false,
  });
  const response = await providerFetch({
    label: label(), secrets: config.credential ? [config.credential] : [],
    ...(http.attempts ? { attempts: http.attempts } : {}),
    ...(http.backoffMs ? { backoffMs: http.backoffMs } : {}),
  }, {
    method: 'POST',
    url: `${seedTts3BaseUrl(config.baseUrl)}/text-to-speech/${encodeURIComponent(parameters.voice)}/streaming`,
    headers: { 'content-type': 'application/json', 'x-request-id': randomUUID() },
    auth: config.credential ? { header: 'x-api-key', value: config.credential } : null,
    body: () => body,
    timeoutMs: generationTimeoutMs(http), signal,
    classify: classifySeedTts3,
  });
  const audio = parseSeedTts3Stream(response.text, config.credential ? [config.credential] : []);
  if (parameters.format === 'wav' && audio.length % 2 !== 0) {
    throw incomplete('invalid-pcm');
  }
  return { bytes: parameters.format === 'wav' ? wavOf(audio) : audio };
}

/** 缺少 closed-final、畸形 JSON/Base64 或流内错误时，不能把部分音频记为成功。 */
export function parseSeedTts3Stream(text: string, secrets: readonly string[] = []): Buffer {
  const chunks: Buffer[] = [];
  let ready = false;
  let closed = false;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let packet: unknown;
    try { packet = JSON.parse(line); } catch { throw new ProviderFailure('protocol', PH.invalidJson({ label: label() }).text); }
    if (!isObject(packet)) throw new ProviderFailure('protocol', PH.notObject({ label: label() }).text);
    if (packet.event === 'error') {
      const error = isObject(packet.error) ? packet.error : {};
      throw new ProviderFailure('rejected', PH.withMessage({ text: PH.generateIncomplete({ label: label(), status: redact(String(error.code ?? 'error'), secrets) }).text, message: redact(String(error.message ?? ''), secrets) }).text,
        { code: classifyError(error) ?? 'PROVIDER_REJECTED' });
    }
    if (packet.event === 'ready') { if (ready || closed) throw incomplete('unexpected-ready'); ready = true; }
    else if (packet.event === 'audio') {
      if (!ready || closed) throw incomplete('unexpected-audio');
      const data = packet.audio;
      // Nested repetition can exhaust the regexp stack on valid multi-MiB packets.
      if (typeof data !== 'string' || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw incomplete('invalid-base64');
      chunks.push(Buffer.from(data, 'base64'));
    } else if (packet.event === 'final') {
      if (!ready || closed || packet.is_final !== true || packet.reason !== 'TTS_STREAM_FINAL_REASON_CLOSED') throw incomplete('unexpected-final');
      closed = true;
    }
  }
  if (!closed) throw incomplete('missing-final');
  const audio = Buffer.concat(chunks);
  if (!audio.length) throw new ProviderFailure('protocol', PH.emptyAudio({ label: label() }).text);
  return audio;
}

/** 3.0 用 error.code/type 分类；权限/音色不兼容不等于密钥失效。 */
function classifyError(error: Record<string, unknown>): RejectionCode | null {
  if (['invalid_api_key', 'missing_api_key', 'invalid_authorization_header', 'unauthorized'].includes(String(error.code)) || error.type === 'authentication_error') return 'PROVIDER_AUTH_FAILED';
  if (['insufficient_credits', 'rate_limit_exceeded', 'concurrent_limit_exceeded'].includes(String(error.code)) || ['payment_required', 'rate_limit_error'].includes(String(error.type))) return 'PROVIDER_QUOTA_EXCEEDED';
  if (error.code === 'text_too_long') return 'INPUT_TOO_LONG';
  return null;
}
export function classifySeedTts3(status: number, body: string): RejectionCode | { code: RejectionCode; reason: string } | null {
  try {
    const packet: unknown = JSON.parse(body);
    if (isObject(packet) && isObject(packet.error)) {
      if (packet.error.code === 'insufficient_credits' || packet.error.type === 'payment_required') return { code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' };
      const classified = classifyError(packet.error);
      if (classified) return classified;
      if (![401, 402, 429].includes(status)) return 'PROVIDER_REJECTED';
    }
  } catch { /* Non-JSON HTTP errors use the status fallback. */ }
  if (status === 401) return 'PROVIDER_AUTH_FAILED';
  if (status === 402) return { code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' };
  if (status === 429) return 'PROVIDER_QUOTA_EXCEEDED';
  // 403 is model/voice permission, not necessarily invalid authentication.
  return status === 403 ? 'PROVIDER_REJECTED' : null;
}
function label(): string { return PC.vendorVolcengineSpeech().text; }
function isObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function incomplete(status: string): ProviderFailure { return new ProviderFailure('protocol', PH.generateIncomplete({ label: label(), status }).text); }
