// 火山方舟 Seed Audio 1.5 的语音合成与参考音色（架构设计 §6.4）。2026-12-02 读过的文档：
//   https://docs.volcengine.com/docs/ark/seed-audio-1-5?lang=zh（教程）
//   https://ark.volcengine.com/region:cn-beijing/docs/generate-audio-api（接口参考）
//   https://docs.volcengine.com/docs/ark/migrate-from-seed-audio-1-0?lang=zh
//   https://docs.volcengine.com/docs/ark/upload-files-api?lang=zh、…/delete-files-api、…/search-files-api
//   https://docs.volcengine.com/docs/ark/error-codes?lang=zh
// 文档确认的：同步的 `POST {base}/contents/generations`（基址 `https://ark.cn-beijing.volces.com/api/v3`，方舟的 API Key 走
// Bearer，与方舟的文本模型同一把；和豆包语音的 `volcengine-speech` 不是一套）。请求体 `{ model, content, output_format,
// audio_config?: { speech_rate }, watermark }`：`content` 里参考音频是 `{ type: 'audio_url', audio_url: { url },
// role: 'reference_audio' }`，地址是 `speaker://<豆包语音 2.0 的音色 ID>` 或 `file://<音色文件 ID>`；提示词是唯一一条
// `{ type: 'text', text }`（≤ 10,000 字符），用 `@音频1` 指参考音频，台词必须写在提示词里。`output_format` 取 wav、mp3、
// pcm、ogg_opus；`speech_rate` 取 [-50, 100]（100 约 2 倍、-50 约 0.5 倍）。成功响应 `{ id, model, content: { audios:
// [{ url }] }, usage: { duration_ms } }`，没有 `status`；请求级错误是 `error: { code, message }`。结果地址 24 小时内有效。
// 单次输出至多 6 分钟，每个账号每个模型 120 RPM、5 并发。
// 参考音色：`POST {base}/files`（multipart：`purpose=voice`、`model`、`file`、`description`、`expire_at=-1`），回
// `{ id: 'file-v-…', status }`，`status` 到 `active` 才能用（`processing` 时查 `GET {base}/files/{id}`，`failed` 带
// `error`）；参考录音 WAV / MP3、2–30 秒、≤ 15 MB。删除 `DELETE {base}/files/{id}`。
// 2026-12-02 用真密钥核对过短句：下面的英文提示词加 `@音频1` 只念台词；预置音色表里的 13 个音色都能用；参考音色的上传、
// 合成与删除走通；不存在的音色回 HTTP 404。仍没有核对、列在架构设计 §14：单次台词的上限（按 6 分钟的输出保守声明 1,200
// 字符）与长台词的耗时；其余错误码；查询与删除不存在的文件时的状态码（删除的 404 当作远端已经没有）。
// 没有接的：图片与视频参考、多段参考音频的对白、音频分轨（`separate_audio`）、视频翻译配音（`dubbing_video`）、字幕产物、
// 国际版 BytePlus。
import fs from 'node:fs/promises';
import { ProviderFailure } from '@baocut/models';
import type { SpeechModelInfo } from '@baocut/protocol';
import { ProvidersConfig as PC, ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import {
  generationTimeoutMs,
  voiceCloneTimeoutMs,
  type AdapterConfig,
  type AdapterHttp,
  type SpeechAdapter,
  type SpeechOutput,
  type SpeechRequest,
  type VoiceCloneAdapter,
  type VoiceCloneDeleteRequest,
  type VoiceCloneRequest,
} from '../adapter.ts';
import { trimWavHead } from '../audio/wav-trim.ts';
import { providerFetch, redact, type ProviderHttpOptions, type RejectionCode } from '../http/provider-fetch.ts';
import { DOUBAO_2_VOICES } from './volcengine-speech.ts';

export const SEED_AUDIO_MODEL_ID = 'doubao-seed-audio-1-5-261128';
/** 文档写的参考音色录音时长（秒）。 */
export const SEED_AUDIO_VOICE_SECONDS = { min: 2, max: 30 } as const;
/** 音色文件还在预处理时的查询间隔（毫秒）。 */
const POLL_INTERVAL_MS = 1_000;
/** 建音色失败后清掉已经传上去的文件的期限。 */
const DISCARD_TIMEOUT_MS = 10_000;

/** 文档列的生成语言（`es-MX` / `es-ES`、`pt-BR` / `pt-PT` 各折成主语言）。 */
const LANGUAGES = ['zh', 'en', 'ja', 'ko', 'es', 'de', 'fr', 'pt', 'th', 'id', 'vi', 'ms', 'ar', 'fil', 'it', 'ru', 'nl', 'pl', 'tr'];

const MODELS: SpeechModelInfo[] = [
  {
    modelId: SEED_AUDIO_MODEL_ID,
    label: 'Doubao Seed Audio 1.5',
    default: true,
    voices: DOUBAO_2_VOICES,
    defaultVoice: 'zh_female_vv_uranus_bigtts',
    // 自定义：别的预置音色 ID、建好的音色文件 ID（`file-v-…`）。
    voiceModes: ['preset', 'custom'],
    languages: LANGUAGES,
    maxInputChars: 1_200,
    formats: ['mp3', 'wav'],
    defaultFormat: 'mp3',
    acceptsInstructions: true,
    speedRange: { min: 0.5, max: 2 },
    acceptsSeed: false,
    cost: 'unknown',
  },
];

export class SeedAudioSpeechAdapter implements SpeechAdapter {
  readonly version = 'baocut-providers/volcengine-seed-audio@1';

  models(_config: AdapterConfig): SpeechModelInfo[] {
    return structuredClone(MODELS);
  }

  async synthesize(request: SpeechRequest): Promise<SpeechOutput> {
    const { config, parameters } = request;
    if (parameters.format !== 'mp3' && parameters.format !== 'wav') {
      throw new ProviderFailure('rejected', PH.formatUnsupported({ label: label(), format: parameters.format }).text, { code: 'PROVIDER_REJECTED' });
    }
    const body = JSON.stringify({
      model: request.model.modelId,
      content: [
        { type: 'audio_url', audio_url: { url: seedAudioVoiceUrl(parameters.voice) }, role: 'reference_audio' },
        { type: 'text', text: seedAudioPrompt(parameters) },
      ],
      output_format: parameters.format,
      ...(parameters.speed !== null ? { audio_config: { speech_rate: Math.round((parameters.speed - 1) * 100) } } : {}),
      watermark: false,
    });
    const response = await providerFetch(httpOptions(config, request.http), {
      method: 'POST',
      url: `${config.baseUrl}/contents/generations`,
      headers: { 'content-type': 'application/json' },
      auth: authOf(config),
      body: () => body,
      timeoutMs: generationTimeoutMs(request.http),
      signal: request.signal,
      classify: classifySeedAudio,
    });
    const value = response.json<unknown>();
    const url = audioUrlOf(value, config);
    const bytes = await download(url, request);
    const usage = (value as { usage?: unknown }).usage;
    return { bytes, ...(usage !== undefined ? { usage } : {}) };
  }
}

/** 参考音色的写法：音色文件 ID 是 `file://…`，别的都是预置音色 `speaker://…`；写成完整地址的原样用。 */
export function seedAudioVoiceUrl(voice: string): string {
  if (/^(?:speaker|file):\/\//.test(voice)) return voice;
  return voice.startsWith('file-') ? `file://${voice}` : `speaker://${voice}`;
}

/**
 * Seed Audio 是按提示词创作音频的模型，只念提示词里写出来的台词：合成语音时让它只出人声、用唯一的那段参考音频、逐字念引号里
 * 的文字。`instructions` 是用户给的语气说明；台词里的弯引号换成直引号，免得提前收尾（引号不发音）。
 */
export function seedAudioPrompt(parameters: { text: string; language: string | null; instructions: string | null }): string {
  return [
    'Speech only, with no background music or sound effects unless the direction below asks for them.',
    // i18n-ignore: 给模型的提示词；`@音频1` 是方舟文档规定的参考音频记号
    'Use the voice of @音频1. Read the line in quotation marks aloud exactly as written, and add no other words.',
    ...(parameters.language ? [`Language of the line: ${parameters.language}.`] : []),
    ...(parameters.instructions ? [`Direction: ${parameters.instructions}`] : []),
    `Line: “${parameters.text.replace(/[“”]/g, '"')}”`,
  ].join('\n');
}

/** 音色文件（方舟 Files API，`purpose=voice`）当作克隆音色（架构设计 §5.9）：上传一次，合成时按 `file://<ID>` 引用。 */
export class SeedAudioVoiceAdapter implements VoiceCloneAdapter {
  readonly version = 'baocut-providers/volcengine-voice-files@1';
  readonly sourceSeconds = SEED_AUDIO_VOICE_SECONDS;

  async createVoiceClone(request: VoiceCloneRequest): Promise<{ voiceId: string }> {
    const { config } = request;
    const reference = trimWavHead(await fs.readFile(request.file), this.sourceSeconds.max).bytes;
    const response = await providerFetch(
      // 上传只发一次：5xx 之后重发可能在账号里多存一份音色文件。
      httpOptions(config, { ...request.http, attempts: 1 }),
      {
        method: 'POST',
        url: `${config.baseUrl}/files`,
        auth: authOf(config),
        body: () => {
          const form = new FormData();
          form.append('purpose', 'voice');
          form.append('model', SEED_AUDIO_MODEL_ID);
          form.append('expire_at', '-1');
          form.append('description', request.description ?? request.name);
          form.append('file', new Blob([new Uint8Array(reference)], { type: request.mediaType }), request.fileName);
          return form;
        },
        timeoutMs: voiceCloneTimeoutMs(request.http),
        signal: request.signal,
        classify: classifySeedAudio,
      },
    );
    let file = voiceFileOf(response.json<unknown>(), config);
    try {
      const deadline = Date.now() + voiceCloneTimeoutMs(request.http);
      for (let attempt = 1; file.status === 'processing' && Date.now() < deadline; attempt++) {
        await pause(request.http.backoffMs?.(attempt) ?? POLL_INTERVAL_MS, request.signal);
        const next = await providerFetch(httpOptions(config, request.http), {
          method: 'GET',
          url: fileUrl(config, file.id),
          auth: authOf(config),
          timeoutMs: voiceCloneTimeoutMs(request.http),
          signal: request.signal,
          classify: classifySeedAudio,
        });
        file = voiceFileOf(next.json<unknown>(), config);
      }
      if (file.status !== 'active') {
        const text = PH.voiceNotReady({ label: label(), status: file.status });
        throw new ProviderFailure('rejected', (file.error ? PH.withMessage({ text, message: file.error }) : text).text, {
          code: 'PROVIDER_REJECTED',
        });
      }
    } catch (error) {
      // 没建成（或取消了）的文件不留在账号里；删不掉时照旧报原来的错误。
      await this.deleteVoiceClone({ config, voiceId: file.id, http: request.http, signal: AbortSignal.timeout(DISCARD_TIMEOUT_MS) }).catch(
        () => {},
      );
      throw error;
    }
    return { voiceId: file.id };
  }

  async deleteVoiceClone(request: VoiceCloneDeleteRequest): Promise<'deleted' | 'not-found'> {
    const { config } = request;
    try {
      await providerFetch(httpOptions(config, request.http), {
        method: 'DELETE',
        url: fileUrl(config, request.voiceId),
        auth: authOf(config),
        timeoutMs: request.http.timeoutMs ?? 30_000,
        signal: request.signal,
        classify: classifySeedAudio,
      });
      return 'deleted';
    } catch (error) {
      if (error instanceof ProviderFailure && error.details.status === 404) return 'not-found';
      throw error;
    }
  }
}

type Rejection = RejectionCode | { code: RejectionCode; reason: string };

/** 4xx 的错误体 `{ error: { code, message } }` → 我们的分类；认不出时 null（按 HTTP 状态归类）。 */
export function classifySeedAudio(_status: number, body: string): Rejection | null {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown }; code?: unknown };
    return rejectionOf(String(parsed.error?.code ?? parsed.code ?? ''));
  } catch {
    return null;
  }
}

/** 方舟的错误码。 */
function rejectionOf(code: string): Rejection | null {
  if (code === 'AuthenticationError') return 'PROVIDER_AUTH_FAILED';
  // 没开通模型、模型服务不可用也可能是 403：不是密钥的问题。
  if (code === 'ModelNotOpen' || code.startsWith('OperationDenied')) return 'PROVIDER_REJECTED';
  if (code === 'InvalidEndpointOrModel.NotFound') return { code: 'PROVIDER_REJECTED', reason: 'model-not-found' };
  if (code.endsWith('SensitiveContentDetected')) return { code: 'PROVIDER_REJECTED', reason: 'content-filter' };
  return null;
}

/** 成功响应里的音频地址；响应带 `error` 时按拒绝处理。 */
function audioUrlOf(value: unknown, config: AdapterConfig): string {
  if (!isObject(value)) throw new ProviderFailure('protocol', PH.notObject({ label: label() }).text);
  if (isObject(value.error)) {
    const code = String(value.error.code ?? '');
    const rejection = rejectionOf(code) ?? 'PROVIDER_REJECTED';
    const text = PH.generateIncomplete({ label: label(), status: code }).text;
    const message = redact(String(value.error.message ?? ''), secretsOf(config));
    throw new ProviderFailure(
      'rejected',
      message ? PH.withMessage({ text, message }).text : text,
      typeof rejection === 'string' ? { code: rejection } : { ...rejection },
    );
  }
  const audios = isObject(value.content) && Array.isArray(value.content.audios) ? (value.content.audios as unknown[]) : [];
  const first = audios[0];
  if (!isObject(first) || typeof first.url !== 'string' || !first.url) {
    throw new ProviderFailure('protocol', PH.missingField({ label: label(), field: 'content.audios[0].url' }).text);
  }
  return first.url;
}

/** 结果只给下载地址：按同一套请求规矩 GET 回来。与接口同源才带密钥（方舟给的是对象存储的地址，不带）。 */
async function download(url: string, request: SpeechRequest): Promise<Buffer> {
  const { config } = request;
  let target: URL | null = null;
  try {
    target = new URL(url);
  } catch {
    target = null;
  }
  if (!target || (target.protocol !== 'https:' && target.protocol !== 'http:')) {
    throw new ProviderFailure('protocol', PH.badAudioUrl({ label: label() }).text);
  }
  const response = await providerFetch(httpOptions(config, request.http), {
    method: 'GET',
    url: target.href,
    auth: target.origin === new URL(config.baseUrl).origin ? authOf(config) : null,
    timeoutMs: generationTimeoutMs(request.http),
    signal: request.signal,
  });
  const type = response.contentType?.split(';')[0]!.trim().toLowerCase() ?? '';
  if (type.startsWith('text/') || type.includes('json') || type.includes('xml')) {
    throw new ProviderFailure('protocol', PH.audioUrlNotAudio({ label: label(), type }).text);
  }
  if (response.bytes.length === 0) throw new ProviderFailure('protocol', PH.emptyAudio({ label: label() }).text);
  return response.bytes;
}

function voiceFileOf(value: unknown, config: AdapterConfig): { id: string; status: string; error: string | null } {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id) {
    throw new ProviderFailure('protocol', PH.missingField({ label: label(), field: 'id' }).text);
  }
  const message = isObject(value.error) ? String(value.error.message ?? '') : '';
  return { id: value.id, status: String(value.status ?? ''), error: message ? redact(message, secretsOf(config)) : null };
}

function fileUrl(config: AdapterConfig, id: string): string {
  return `${config.baseUrl}/files/${encodeURIComponent(id)}`;
}

/** 可取消的等待；取消后紧接着的请求以 `ProviderAborted` 结束。 */
function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}

/** 名字随界面语言（读取时取）。 */
function label(): string {
  return PC.vendorVolcengine().text;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function authOf(config: AdapterConfig): { header: string; value: string } | null {
  return config.credential ? { header: 'authorization', value: `Bearer ${config.credential}` } : null;
}

function secretsOf(config: AdapterConfig): string[] {
  return config.credential ? [config.credential] : [];
}

function httpOptions(config: AdapterConfig, http: AdapterHttp): ProviderHttpOptions {
  return {
    label: label(),
    secrets: secretsOf(config),
    ...(http.backoffMs ? { backoffMs: http.backoffMs } : {}),
    ...(http.attempts ? { attempts: http.attempts } : {}),
  };
}
