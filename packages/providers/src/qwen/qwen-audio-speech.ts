// 阿里云百炼 Qwen-Audio-3.1-TTS-Plus 的语音合成（架构设计 §6.4）。2026-12-25 读过的文档：
//   https://help.aliyun.com/zh/model-studio/qwen-audio-tts-http-api（接口参考）
//   https://help.aliyun.com/zh/model-studio/non-realtime-tts-user-guide（指令控制）
//   https://help.aliyun.com/zh/model-studio/qwen-audio-tts-voice-list（音色）
//   https://help.aliyun.com/zh/model-studio/tts-model（语言与地域）
//   https://help.aliyun.com/zh/model-studio/error-code
// 文档确认的：`POST {源}/api/v1/services/audio/tts/SpeechSynthesizer`，百炼的 API Key 走 Bearer（与文本、转写同一把）。
// 请求体 `{ model, input: { text, voice, format, sample_rate, rate, language_hints, instruction } }`，参数都在 `input` 里；
// 不带 `X-DashScope-SSE` 就是非流式。`rate` 取 0.5–2；`language_hints` 只认第一个元素；`instruction` 至多 100 字符（汉字按 2 计），
// 超出的部分由供应商截断，这里原样发送。成功响应 `{ output: { audio: { url, … }, finish_reason }, usage, request_id }`，地址 24 小时内
// 有效；错误是顶层的 `{ code, message, request_id }`。北京与新加坡都有这只模型，系统音色相同；180 RPM。
// 文档的示例用业务空间专属域名，这里沿用账号的基址：北京地域的默认域名 `dashscope.aliyuncs.com` 已由 issue 169 的提出者用真密钥
// 实测可用（2026-12-28）。没有用真密钥核对、列在架构设计 §14：新加坡地域的默认域名；HTTP 单次文本的上限（没有写，下面取保守值）；
// 长文本的耗时；错误码的实际状态码。
// 没有接的：音色复刻与设计（建好的音色可以填 ID 使用）、SSML、热修复读音、流式输出、字级时间戳，以及 flash 与 3.0 的模型。
import { ProviderFailure } from '@baocut/models';
import type { SpeechModelInfo } from '@baocut/protocol';
import { ProvidersConfig as PC, ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import {
  generationTimeoutMs,
  primaryLanguage,
  type AdapterConfig,
  type SpeechAdapter,
  type SpeechOutput,
  type SpeechRequest,
} from '../adapter.ts';
import { downloadSpeechAudio } from '../http/audio-download.ts';
import { providerFetch, type RejectionCode } from '../http/provider-fetch.ts';
import { authOf, httpOptions } from '../openai/openai-transcription.ts';
import { dashscopeUrl } from './dashscope-url.ts';

export const QWEN_AUDIO_TTS_MODEL_ID = 'qwen-audio-3.1-tts-plus';

/** 文档示例用的采样率（缺省是 22050）。 */
const SAMPLE_RATE = 24_000;

/** `language_hints` 的语种代号里这只模型能用的；`other` 与方言代号只适用于 flash，方言用语气说明指定。 */
const LANGUAGES = ['zh', 'en', 'fr', 'de', 'ja', 'ko', 'ru', 'pt', 'th', 'id', 'vi', 'es', 'it', 'ms', 'fil', 'ar'];

const MODELS: SpeechModelInfo[] = [
  {
    modelId: QWEN_AUDIO_TTS_MODEL_ID,
    label: 'Qwen-Audio 3.1 TTS Plus',
    default: true,
    voices: [
      // i18n-ignore-start：音色名是百炼音色列表里的原名，与 voiceId 一一对应，不翻译。
      { voiceId: 'longanlingxin_v3.1', label: '龙安灵心', language: 'zh' },
      { voiceId: 'xunanchuan_v3.1', label: '许南川', language: 'zh' },
      { voiceId: 'longanhuan_v3.1', label: '龙安欢', language: 'zh' },
      { voiceId: 'longanfengyue_v3.1', label: '龙安风悦', language: 'zh' },
      // i18n-ignore-end
    ],
    defaultVoice: 'longanlingxin_v3.1',
    // 自定义：在百炼为这只模型复刻或设计的音色 ID。
    voiceModes: ['preset', 'custom'],
    languages: LANGUAGES,
    // 文档没写 HTTP 单次的上限，取保守值。WAV 每秒 48 KB，一次响应的 64 MB 约 23 分钟：正常语速远够，最慢的 0.5 倍接近上限，超了报响应过大。
    maxInputChars: 3_000,
    formats: ['mp3', 'wav'],
    defaultFormat: 'mp3',
    acceptsInstructions: true,
    speedRange: { min: 0.5, max: 2 },
    // 接口有 `seed`，但只收 0–65535，比我们的 seed 范围窄。
    acceptsSeed: false,
    cost: 'unknown',
  },
];

export class QwenAudioSpeechAdapter implements SpeechAdapter {
  readonly version = 'baocut-providers/qwen-audio-tts@1';

  models(_config: AdapterConfig): SpeechModelInfo[] {
    return structuredClone(MODELS);
  }

  async synthesize(request: SpeechRequest): Promise<SpeechOutput> {
    const { config, parameters } = request;
    const label = PC.vendorQwen().text;
    if (parameters.format !== 'mp3' && parameters.format !== 'wav') {
      throw new ProviderFailure('rejected', PH.formatUnsupported({ label, format: parameters.format }).text, { code: 'PROVIDER_REJECTED' });
    }
    const body = JSON.stringify({
      model: request.model.modelId,
      input: {
        text: parameters.text,
        voice: parameters.voice,
        format: parameters.format,
        sample_rate: SAMPLE_RATE,
        ...(parameters.speed !== null ? { rate: parameters.speed } : {}),
        ...(parameters.language ? { language_hints: [primaryLanguage(parameters.language)] } : {}),
        ...(parameters.instructions ? { instruction: parameters.instructions } : {}),
      },
    });
    const options = httpOptions(label, config, request.http);
    const response = await providerFetch(options, {
      method: 'POST',
      url: dashscopeUrl(config.baseUrl, '/services/audio/tts/SpeechSynthesizer'),
      headers: { 'content-type': 'application/json' },
      auth: authOf(config),
      body: () => body,
      timeoutMs: generationTimeoutMs(request.http),
      signal: request.signal,
      classify: classifyDashscope,
    });
    const value = response.json<unknown>();
    if (!isObject(value)) throw new ProviderFailure('protocol', PH.notObject({ label }).text);
    const audio = isObject(value.output) ? value.output.audio : null;
    if (!isObject(audio) || typeof audio.url !== 'string' || !audio.url) {
      throw new ProviderFailure('protocol', PH.missingField({ label, field: 'output.audio.url' }).text);
    }
    const bytes = await downloadSpeechAudio(audio.url, request, options, authOf(config));
    return { bytes, ...(value.usage !== undefined ? { usage: value.usage } : {}) };
  }
}

/** DashScope 的 4xx 错误体 `{ code, message }` → 我们的分类；认不出时 null（按 HTTP 状态归类）。 */
export function classifyDashscope(_status: number, body: string): RejectionCode | { code: RejectionCode; reason: string } | null {
  let code: string;
  try {
    code = String((JSON.parse(body) as { code?: unknown } | null)?.code ?? '');
  } catch {
    return null;
  }
  if (code === 'InvalidApiKey') return 'PROVIDER_AUTH_FAILED';
  // 欠费、免费额度用完即停：前者是 400，后者是 403，都不是密钥的问题。
  if (code === 'Arrearage' || code.startsWith('AllocationQuota')) return { code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' };
  // 没开通模型、这把密钥或业务空间没有权限（403）：密钥本身有效，别的模型照样能用。
  if (/(?:^|\.)AccessDenied(?:\.|$)/.test(code)) return 'PROVIDER_REJECTED';
  if (code === 'ModelNotFound') return { code: 'PROVIDER_REJECTED', reason: 'model-not-found' };
  if (code === 'DataInspectionFailed') return { code: 'PROVIDER_REJECTED', reason: 'content-filter' };
  return null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
