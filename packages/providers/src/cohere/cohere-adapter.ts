// Cohere Transcribe 转写适配器（架构设计 §6.4）。2026-12-08 读过的文档：
//   https://cohere.com/blog/transcribe-2
//   https://docs.cohere.com/docs/transcribe
//   https://docs.cohere.com/docs/audio-transcription-quickstart
//   https://docs.cohere.com/reference/create-audio-transcription
//   https://docs.cohere.com/reference/list-models
// 文档确认的：`POST https://api.cohere.com/v2/audio/transcriptions`，multipart 字段 `file`（flac、mp3、mpeg、mpga、ogg、wav）、
// `model`、`language`（必填：ISO-639-1，或 `auto` 自动识别，只有 Transcribe 2 系列认 `auto`）；quickstart 另有
// `response_format=verbose_json` 与 `timestamp_granularities[]=word`，响应是 `text`、`words[].word/start/end`（秒）、
// `duration`，`segments` 为空，`language` 只是回显请求的值（自动识别时是 "auto"），所以不读它；单个文件 ≤ 25 MB；
// 不支持说话人区分、术语提示（自定义词表）与翻译；14 种语言；鉴权 `Authorization: Bearer`；错误体带 `message`。
// `GET https://api.cohere.com/v1/models` 列模型，但 `endpoint` 过滤只有文本类的端点，转写模型不一定在列表里：只用它验证密钥。
// 没能确认的：单次请求的时长上限（只写了文件大小）；`verbose_json` 与 `timestamp_granularities[]` 不在 API 参考里，只在
// quickstart 里，所以响应缺 `words` 时照样接受，词时间按插值。转写接口的错误表里 498 是请求或响应含被屏蔽的 token（内容问题，
// 不是密钥），按默认归为 `PROVIDER_REJECTED`；响应的 `duration` 是音频时长、不是供应商报告的用量，不记用量。
// 没有真实调用过接口（手头没有密钥）。
import fs from 'node:fs';
import path from 'node:path';
import { COHERE_TRANSCRIBE_LANGUAGES, ProviderFailure, fullWidthTranscript, guessTranscriptLanguage } from '@baocut/models';
import type { TranscribeModelInfo } from '@baocut/protocol';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import {
  primaryLanguage,
  requestTimeoutMs,
  type AdapterConfig,
  type AdapterHttp,
  type ChunkRequest,
  type ChunkTranscript,
  type ModelLister,
  type ProviderListing,
  type TranscribeAdapter,
} from '../adapter.ts';
import { CHUNK_FORMATS, type ChunkFormat } from '../audio/audio-prep.ts';
import { providerFetch } from '../http/provider-fetch.ts';
import { authOf, httpOptions } from '../openai/openai-transcription.ts';

export const COHERE_DEFAULT_BASE_URL = 'https://api.cohere.com/v2';
export const COHERE_LABEL = 'Cohere';
const LABEL = COHERE_LABEL;
const MAX_BYTES = 25_000_000;

/** Transcribe 2 与 Nano 共用的 14 种语言（模型卡的代码表，与本地的 audio.cpp 转写同一张表）。 */
export { COHERE_TRANSCRIBE_LANGUAGES };

function model(modelId: string, label: string, isDefault = false): TranscribeModelInfo {
  return {
    modelId,
    label,
    ...(isDefault ? { default: true } : {}),
    maxInputBytes: MAX_BYTES,
    maxDurationSec: null,
    wordTimestamps: 'native',
    languages: [...COHERE_TRANSCRIBE_LANGUAGES],
    acceptsHint: false,
    cost: 'unknown',
  };
}

const MODELS: TranscribeModelInfo[] = [
  model('cohere-transcribe-2.0', 'Cohere Transcribe 2', true),
  model('cohere-transcribe-2.0-nano', 'Cohere Transcribe 2 Nano'),
];

export class CohereAdapter implements TranscribeAdapter, ModelLister {
  readonly version = 'baocut-providers/cohere@1';

  models(_config: AdapterConfig): TranscribeModelInfo[] {
    return MODELS.map((m) => ({ ...m, languages: [...(m.languages as string[])] }));
  }

  /** FLAC 无损，25 MB 约能装下 13 分钟的 16 kHz 单声道。 */
  chunkFormat(_model: TranscribeModelInfo): ChunkFormat {
    return 'flac';
  }

  preferredChunkSec(_model: TranscribeModelInfo): number | null {
    return null;
  }

  async transcribeChunk(request: ChunkRequest): Promise<ChunkTranscript> {
    const { config } = request;
    const format = CHUNK_FORMATS[request.format];
    const body = async () => {
      const form = new FormData();
      const blob = await fs.openAsBlob(request.file, { type: format.mimeType });
      form.append('file', blob, `audio${path.extname(request.file)}`);
      form.append('model', request.model.modelId);
      // 必填；只有断言的语言才固定，偏好与不指定都交给模型自动识别。
      form.append('language', request.language.mode === 'assert' ? primaryLanguage(request.language.tag) : 'auto');
      form.append('response_format', 'verbose_json');
      form.append('timestamp_granularities[]', 'word');
      return form;
    };
    const response = await providerFetch(httpOptions(LABEL, config, request.http), {
      method: 'POST',
      url: `${config.baseUrl}/audio/transcriptions`,
      auth: authOf(config),
      body,
      timeoutMs: requestTimeoutMs(request.durationSec, request.http),
      signal: request.signal,
    });
    const transcript = parseCohereTranscription(response.json(), LABEL);
    // 中文的半角逗号与问号换成全角（与本地的同一只模型相同）；按文字猜出的语言只用来决定换不换，不当作识别结果。
    const { language } = request;
    const tag = language.mode === 'assert' ? language.tag : guessTranscriptLanguage(transcript.text, COHERE_TRANSCRIBE_LANGUAGES);
    return tag && primaryLanguage(tag) === 'zh' ? fullWidthTranscript(transcript) : transcript;
  }

  /** `GET /v1/models`（只读）：基址是 v2 的，换成同一个源下的 v1。 */
  async validateCredential(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<void> {
    await providerFetch(httpOptions(LABEL, config, { ...http, attempts: 1 }), {
      method: 'GET',
      url: modelsUrl(config.baseUrl),
      auth: authOf(config),
      timeoutMs: http.timeoutMs ?? 15_000,
      signal,
    });
  }

  /** 模型列表管不到转写模型：只验证密钥，不按列表标注。 */
  async listModels(config: AdapterConfig, signal: AbortSignal, http: AdapterHttp): Promise<ProviderListing> {
    await this.validateCredential(config, signal, http);
    return {};
  }
}

/** 基址的路径去掉结尾的 `/v2`（保留代理前缀），换成 `/v1/models`。 */
export function modelsUrl(baseUrl: string): string {
  const url = new URL(baseUrl);
  const prefix = url.pathname.replace(/\/+$/, '').replace(/\/v2$/, '');
  url.pathname = `${prefix}/v1/models`;
  url.search = '?page_size=1';
  return url.href;
}

/** 读 `json` 或 `verbose_json` 的响应：`language` 是请求的回显，不当作识别结果。 */
export function parseCohereTranscription(value: unknown, label: string): ChunkTranscript {
  if (!isObject(value) || typeof value.text !== 'string') throw new ProviderFailure('protocol', PH.missingText({ label }).text);
  const transcript: ChunkTranscript = { text: value.text };
  if (Array.isArray(value.words)) {
    const words = value.words
      .filter(isObject)
      .flatMap((w) =>
        typeof w.start === 'number' && typeof w.end === 'number' && typeof w.word === 'string'
          ? [{ start: w.start, end: w.end, text: w.word }]
          : [],
      );
    if (words.length > 0) transcript.words = words;
  }
  return transcript;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
