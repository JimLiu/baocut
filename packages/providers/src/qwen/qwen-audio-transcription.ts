// Qwen-Audio 3.0/3.1/4 ASR uses DashScope, not the Qwen3-ASR Chat Completions API.
// https://www.alibabacloud.com/help/en/model-studio/qwen-audio-asr-http-api
// Request/response contract checked 2026-10-19 (3.x) and 2027-01-01 (4); no live provider call was made.
// All of them take the same request. 3.x wraps the result in `output`; qwen-audio-4-asr puts `text` and `sentence` at
// the top level of the response.
import fs from 'node:fs/promises';
import { ProviderFailure } from '@baocut/models';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import { primaryLanguage, requestTimeoutMs, type ChunkRequest, type ChunkTranscript } from '../adapter.ts';
import { CHUNK_FORMATS } from '../audio/audio-prep.ts';
import { providerFetch } from '../http/provider-fetch.ts';
import { authOf, httpOptions } from '../openai/openai-transcription.ts';
import { dashscopeUrl } from './dashscope-url.ts';

/** qwen-audio-4-asr and its snapshots. qwen-audio-4-asr-streaming is a realtime model with another protocol. */
export const QWEN_AUDIO_4_ASR = /^qwen-audio-4-asr(?:-(?:latest|\d{4}-\d{2}-\d{2}))?$/;

export async function qwenAudioTranscribeChunk(request: ChunkRequest, label: string): Promise<ChunkTranscript> {
  const { config, model } = request;
  const response = await providerFetch(httpOptions(label, config, request.http), {
    method: 'POST',
    url: dashscopeUrl(config.baseUrl, '/services/aigc/multimodal-generation/generation'),
    headers: { 'Content-Type': 'application/json', 'X-DashScope-SSE': 'disable' },
    auth: authOf(config),
    timeoutMs: requestTimeoutMs(request.durationSec, request.http),
    signal: request.signal,
    body: async () => JSON.stringify({
      model: model.modelId,
      input: {
        messages: [
          ...(request.hint && model.acceptsHint ? [{
            role: 'user',
            content: [{ type: 'input_text', text: Array.from(request.hint).slice(0, 400).join('') }],
          }] : []),
          {
            role: 'user',
            content: [{
              type: 'input_audio',
              input_audio: { data: `data:${CHUNK_FORMATS[request.format].mimeType};base64,${(await fs.readFile(request.file)).toString('base64')}` },
            }],
          },
        ],
      },
      parameters: {
        format: request.format,
        sample_rate: '16000',
        ...(request.language.mode === 'assert' ? { language_hints: [primaryLanguage(request.language.tag)] } : {}),
      },
    }),
  });
  const value = response.json<unknown>();
  if (!isObject(value)) throw new ProviderFailure('protocol', PH.notObject({ label }));
  const output = QWEN_AUDIO_4_ASR.test(model.modelId) ? value : value.output;
  if (!isObject(output) || typeof output.text !== 'string') {
    throw new ProviderFailure('protocol', PH.missingText({ label }));
  }
  const text = output.text;
  const sentence = isObject(output.sentence) ? output.sentence : null;
  if (sentence && sentence.sentence_end !== true) {
    throw new ProviderFailure('protocol', PH.unexpectedFinish({ label, reason: 'sentence.sentence_end is not true' }));
  }
  const transcript: ChunkTranscript = { text, ...(value.usage !== undefined ? { usage: value.usage } : {}) };
  if (!sentence || !Array.isArray(sentence.words) || sentence.words.length === 0) return transcript;
  const words: NonNullable<ChunkTranscript['words']> = [];
  for (const word of sentence.words) {
    if (!isObject(word) || word.fixed !== true || typeof word.text !== 'string' ||
        !isMillis(word.begin_time) || !isMillis(word.end_time) || word.end_time <= word.begin_time ||
        typeof word.punctuation !== 'string') return transcript;
    words.push({ start: word.begin_time / 1000, end: word.end_time / 1000, text: word.text + word.punctuation });
  }
  // `text` is cumulative, while `sentence` may describe only its last sentence.
  // Partial/unstable word lists must never replace the full transcript in buildAsrResult.
  if (withoutSpaces(words.map((w) => w.text).join('')) === withoutSpaces(text)) transcript.words = words;
  return transcript;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMillis(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function withoutSpaces(text: string): string {
  return text.replace(/\s/gu, '');
}
