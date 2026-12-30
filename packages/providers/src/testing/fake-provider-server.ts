import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { mp3Fixture, pngFixture, wavFixture } from './media-fixtures.ts';

export * from './media-fixtures.ts';

/**
 * 测试用的假供应商：只监听本机回环地址的临时端口，记下收到的每个请求（含请求头，用来检查密钥只出现在该出现的地方），
 * 按脚本回复（正常结果、401、5xx、挂起、重定向……）。测试永远不连真实的云服务。
 */

export interface RecordedRequest {
  method: string;
  /** 路径（含查询串）。 */
  path: string;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
  /** multipart 请求的文本字段（同名多值）。 */
  fields: Record<string, string[]>;
  /** multipart 请求里的文件。 */
  file: { name: string; type: string; size: number } | null;
  /** JSON 请求体。 */
  json: unknown;
}

export type FakeReply =
  | { status: number; json?: unknown; text?: string; bytes?: Buffer; headers?: Record<string, string> }
  /** 不回复，直到客户端断开。 */
  | 'hang';

export type FakeHandler = (request: RecordedRequest, server: FakeProviderServer) => FakeReply | Promise<FakeReply>;

export interface FakeProviderServer {
  /** `http://127.0.0.1:<port>`。 */
  origin: string;
  requests: RecordedRequest[];
  /** 没有回复完、客户端就断开的请求数（取消时连接应当关闭）。 */
  closedEarly: number;
  handler: FakeHandler;
  /** 等到收到第 n 个请求。 */
  waitForRequests(count: number, timeoutMs?: number): Promise<void>;
  /** 等到有 n 个请求被客户端提前断开。 */
  waitForClosedEarly(count: number, timeoutMs?: number): Promise<void>;
  close(): Promise<void>;
}

export async function startFakeProviderServer(handler: FakeHandler): Promise<FakeProviderServer> {
  const waiters = new Set<() => void>();
  const notify = () => {
    for (const waiter of waiters) waiter();
  };
  const sockets = new Set<import('node:net').Socket>();
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    let replied = false;
    res.on('close', () => {
      if (!replied || !res.writableFinished) {
        state.closedEarly++;
        notify();
      }
    });
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      void (async () => {
        const recorded = await record(req, Buffer.concat(chunks));
        state.requests.push(recorded);
        notify();
        const reply = await state.handler(recorded, state);
        if (reply === 'hang') return;
        replied = true;
        const body = reply.json !== undefined ? JSON.stringify(reply.json) : (reply.bytes ?? reply.text ?? '');
        res.writeHead(reply.status, {
          ...(reply.json !== undefined ? { 'content-type': 'application/json' } : {}),
          ...reply.headers,
        });
        res.end(body);
      })().catch((error: unknown) => {
        replied = true;
        res.writeHead(500);
        res.end(String(error));
      });
    });
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  const until = (check: () => boolean, timeoutMs: number, what: string) =>
    new Promise<void>((resolve, reject) => {
      if (check()) return resolve();
      const timer = setTimeout(() => {
        waiters.delete(waiter);
        reject(new Error(`等待超时：${what}`));
      }, timeoutMs);
      const waiter = () => {
        if (!check()) return;
        clearTimeout(timer);
        waiters.delete(waiter);
        resolve();
      };
      waiters.add(waiter);
    });
  const state: FakeProviderServer = {
    origin: `http://127.0.0.1:${port}`,
    requests: [],
    closedEarly: 0,
    handler,
    waitForRequests: (count, timeoutMs = 10_000) => until(() => state.requests.length >= count, timeoutMs, `${count} 个请求`),
    waitForClosedEarly: (count, timeoutMs = 10_000) => until(() => state.closedEarly >= count, timeoutMs, `${count} 个断开的请求`),
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
  return state;
}

async function record(req: http.IncomingMessage, body: Buffer): Promise<RecordedRequest> {
  const contentType = String(req.headers['content-type'] ?? '');
  const recorded: RecordedRequest = {
    method: req.method ?? 'GET',
    path: req.url ?? '/',
    headers: req.headers,
    body,
    fields: {},
    file: null,
    json: undefined,
  };
  if (contentType.startsWith('multipart/form-data')) {
    const form = await new Response(new Uint8Array(body), { headers: { 'content-type': contentType } }).formData();
    for (const [name, value] of form.entries()) {
      if (typeof value === 'string') (recorded.fields[name] ??= []).push(value);
      else recorded.file = { name: value.name, type: value.type, size: value.size };
    }
  } else if (contentType.startsWith('application/json')) {
    try {
      recorded.json = JSON.parse(body.toString('utf8'));
    } catch {
      recorded.json = undefined;
    }
  }
  return recorded;
}

// ---- 各供应商的默认回复 ----

/** OpenAI `POST /audio/transcriptions` 的回复：`verbose_json` 时带段与词，`json` 时只有文本。 */
export function openAiTranscriptionReply(request: RecordedRequest, text = 'hello world'): FakeReply {
  const words = text.split(' ');
  if (request.fields.response_format?.[0] === 'verbose_json') {
    return {
      status: 200,
      json: {
        task: 'transcribe',
        language: 'english',
        duration: 1,
        text,
        segments: [{ id: 0, start: 0.1, end: 0.9, text: ` ${text}` }],
        words: words.map((word, i) => ({ word, start: 0.1 + i * 0.4, end: 0.1 + i * 0.4 + 0.3 })),
        usage: { type: 'duration', seconds: 1 },
      },
    };
  }
  return { status: 200, json: { text, usage: { type: 'tokens', input_tokens: 10, output_tokens: 3, total_tokens: 13 } } };
}

/** 按格式回一段能解码的音频（flac 没有现成的样本：回 WAV 的字节，只用在不解码的测试里）。 */
export function audioReply(format: string): FakeReply {
  if (format.startsWith('mp3')) return { status: 200, bytes: mp3Fixture(), headers: { 'content-type': 'audio/mpeg' } };
  if (format.startsWith('flac')) return { status: 200, bytes: wavFixture(), headers: { 'content-type': 'audio/flac' } };
  return { status: 200, bytes: wavFixture(), headers: { 'content-type': 'audio/wav' } };
}

/** OpenAI `POST /images/generations` 的回复：`n` 张内容各不相同的 PNG（第 i 张是 `pngFixture(16, 9, i)`）的 `b64_json`。 */
export function openAiImagesReply(request: RecordedRequest): FakeReply {
  const body = (request.json ?? {}) as { n?: number };
  const n = body.n ?? 1;
  return {
    status: 200,
    json: {
      created: 1_700_000_000,
      data: Array.from({ length: n }, (_, i) => ({ b64_json: pngFixture(16, 9, i).toString('base64') })),
      usage: { total_tokens: 100, input_tokens: 10, output_tokens: 90 },
    },
  };
}

export interface TextReplyOptions {
  /** OpenAI 的 `finish_reason`（默认 `stop`）或 Gemini 的 `finishReason`（默认 `STOP`）。 */
  finishReason?: string | null;
  /** 响应里的模型版本（默认 `<请求的模型>-2026-09-01`）。 */
  modelVersion?: string;
  inputTokens?: number;
  outputTokens?: number;
}

/** OpenAI（与兼容端点）`POST /chat/completions` 的回复。 */
export function chatCompletionReply(request: RecordedRequest, content: string, options: TextReplyOptions = {}): FakeReply {
  const model = String((request.json as { model?: unknown } | undefined)?.model ?? 'model');
  return {
    status: 200,
    json: {
      id: 'chatcmpl-1',
      object: 'chat.completion',
      model: options.modelVersion ?? `${model}-2026-09-01`,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content, refusal: null },
          finish_reason: options.finishReason === undefined ? 'stop' : options.finishReason,
        },
      ],
      usage: { prompt_tokens: options.inputTokens ?? 12, completion_tokens: options.outputTokens ?? 5, total_tokens: 17 },
    },
  };
}

/** Gemini `POST /models/<model>:generateContent` 的回复：一段思考摘要（应当被跳过）加上正文。 */
export function geminiTextReply(request: RecordedRequest, text: string, options: TextReplyOptions = {}): FakeReply {
  const model = /\/models\/([^/:]+):generateContent/.exec(request.path)?.[1] ?? 'model';
  return {
    status: 200,
    json: {
      candidates: [
        {
          content: { role: 'model', parts: [{ text: 'thinking about it', thought: true }, { text }] },
          finishReason: options.finishReason === undefined ? 'STOP' : options.finishReason,
          index: 0,
        },
      ],
      usageMetadata: {
        promptTokenCount: options.inputTokens ?? 12,
        candidatesTokenCount: options.outputTokens ?? 5,
        thoughtsTokenCount: 3,
      },
      modelVersion: options.modelVersion ?? `${decodeURIComponent(model)}-001`,
    },
  };
}

/** 假 OpenAI：`/models`、`/audio/transcriptions`、`/audio/speech`、`/images/generations`、`/images/edits` 与 `/chat/completions`。 */
export function fakeOpenAiHandler(text = 'hello world'): FakeHandler {
  return (request) => {
    if (request.method === 'GET' && request.path.endsWith('/models')) return { status: 200, json: { object: 'list', data: [] } };
    if (request.method === 'POST' && request.path.endsWith('/chat/completions')) return chatCompletionReply(request, text);
    if (request.method === 'POST' && request.path.endsWith('/audio/transcriptions')) return openAiTranscriptionReply(request, text);
    if (request.method === 'POST' && request.path.endsWith('/audio/speech')) {
      return audioReply(String((request.json as { response_format?: string } | undefined)?.response_format ?? 'mp3'));
    }
    if (request.method === 'POST' && /\/images\/(generations|edits)$/.test(request.path)) return openAiImagesReply(request);
    return { status: 404, json: { error: { message: 'not found' } } };
  };
}

/** 假 ElevenLabs：`GET /models`、`GET /voices` 与 `POST /text-to-speech/<voice_id>?output_format=…`。 */
export function fakeElevenLabsHandler(): FakeHandler {
  return (request) => {
    const url = new URL(request.path, 'http://fake');
    if (request.method === 'GET' && url.pathname.endsWith('/models')) return { status: 200, json: [] };
    if (request.method === 'GET' && url.pathname.endsWith('/voices')) return { status: 200, json: { voices: [] } };
    if (request.method === 'POST' && /\/text-to-speech\/[^/]+$/.test(url.pathname)) {
      return audioReply(url.searchParams.get('output_format') ?? 'mp3_44100_128');
    }
    return { status: 404, json: { detail: { status: 'not_found', message: 'not found' } } };
  };
}

/** Gemini 生图的回复：一个带中间图的 `thought` step，加上带最终图片的 `model_output` step。 */
export function googleImageReply(request: RecordedRequest, image: Buffer = pngFixture()): FakeReply {
  const format = (request.json as { response_format?: { mime_type?: string } } | undefined)?.response_format;
  const mimeType = format?.mime_type ?? 'image/png';
  return {
    status: 200,
    json: {
      id: 'interaction-image',
      status: 'completed',
      steps: [
        { type: 'thought', content: [{ type: 'image', data: Buffer.from('draft').toString('base64'), mime_type: mimeType }] },
        {
          type: 'model_output',
          content: [
            { type: 'text', text: 'Here is your image.' },
            { type: 'image', data: image.toString('base64'), mime_type: mimeType },
          ],
        },
      ],
      usage: { total_input_tokens: 12, total_output_tokens: 1120 },
    },
  };
}

/** Gemini 语音合成的回复：`model_output` step 里一段 base64 的 WAV（带 RIFF 头）。 */
export function googleSpeechReply(audio: Buffer = wavFixture()): FakeReply {
  return {
    status: 200,
    json: {
      id: 'interaction-speech',
      status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'audio', data: audio.toString('base64'), mime_type: 'audio/wav' }] }],
      usage: { total_input_tokens: 8, total_output_tokens: 75 },
    },
  };
}

/**
 * 假 Gemini：Interactions（转写模型回词级标注，通用模型回结构化的段；生图；语音合成）、文本的 `generateContent`，
 * 与 Voices 的复刻音色（`POST /voices` 回 `voice_test…`，`DELETE /voices/<id>` 只认它建过的）。
 */
export function fakeGoogleHandler(text = 'hello world'): FakeHandler {
  const voices = new Set<string>();
  let created = 0;
  return (request) => {
    const pathname = new URL(request.path, 'http://fake').pathname;
    if (request.method === 'GET' && pathname.endsWith('/models')) {
      return { status: 200, json: { models: [] } };
    }
    if (request.method === 'POST' && pathname.endsWith('/voices')) {
      const id = `voice_test${++created}`;
      voices.add(id);
      return { status: 200, json: { id, type: 'replicated', model: 'gemini-3.8-flash-tts', expire_time: '2027-10-15T00:00:00Z' } };
    }
    const voice = /\/voices\/([^/]+)$/.exec(pathname);
    if (request.method === 'DELETE' && voice) {
      const id = decodeURIComponent(voice[1]!);
      if (!voices.delete(id)) return { status: 404, json: { error: { code: 404, message: `Voice ${id} not found`, status: 'NOT_FOUND' } } };
      return { status: 200, json: {} };
    }
    if (request.method === 'POST' && request.path.endsWith(':generateContent')) return geminiTextReply(request, text);
    if (request.method !== 'POST' || !request.path.endsWith('/interactions'))
      return { status: 404, json: { error: { message: 'not found' } } };
    const body = request.json as { model?: string; response_format?: { type?: string } } | undefined;
    if (body?.response_format?.type === 'image') return googleImageReply(request);
    if (body?.response_format?.type === 'audio') return googleSpeechReply();
    const words = text.split(' ');
    if (body?.model === 'gemini-3.5-transcribe') {
      return {
        status: 200,
        json: {
          id: 'interaction-1',
          status: 'completed',
          output_text: text,
          steps: [
            {
              type: 'model_output',
              content: [
                {
                  type: 'text',
                  text,
                  annotations: words.map((word, i) => ({
                    type: 'word_info',
                    text: word,
                    start_offset: `${(0.1 + i * 0.4).toFixed(3)}s`,
                    end_offset: `${(0.4 + i * 0.4).toFixed(3)}s`,
                  })),
                },
              ],
            },
          ],
          usage: { total_input_tokens: 32, total_output_tokens: 4 },
        },
      };
    }
    return {
      status: 200,
      json: {
        id: 'interaction-2',
        status: 'completed',
        output_text: JSON.stringify({ language: 'en', segments: [{ start: 0.1, end: 0.9, text }] }),
        usage: { total_input_tokens: 40, total_output_tokens: 20 },
      },
    };
  };
}

/**
 * 假火山方舟的 Seed Audio：`POST /contents/generations` 回一个下载地址（缺省指回本服务器的 `/outputs/…`，GET 它回
 * `output_format` 对应的音频）；`POST /files` 建音色文件、`GET /files/{id}` 查状态、`DELETE /files/{id}` 删。接口的密钥
 * 不是 `key` 时回 401。`outputOrigin` 换下载地址的源；`fileStatuses` 依次是建文件的响应与之后每次查询报的状态。
 */
export function fakeArkAudioHandler(key: string, options: { outputOrigin?: string; fileStatuses?: string[] } = {}): FakeHandler {
  const statuses = [...(options.fileStatuses ?? ['active'])];
  const files = new Set<string>();
  const formats: string[] = [];
  return (request, server) => {
    if (request.method === 'GET' && request.path.includes('/outputs/')) {
      const wav = formats[Number(request.path.split('/outputs/')[1]!.split('.')[0]) - 1] === 'wav';
      return { status: 200, bytes: wav ? wavFixture() : mp3Fixture(), headers: { 'content-type': wav ? 'audio/wav' : 'audio/mpeg' } };
    }
    if (request.headers.authorization !== `Bearer ${key}`) {
      return { status: 401, json: { error: { code: 'AuthenticationError', message: 'the API key is invalid' } } };
    }
    if (request.method === 'POST' && request.path.endsWith('/contents/generations')) {
      const format = (request.json as { output_format?: string } | undefined)?.output_format ?? 'wav';
      formats.push(format);
      const url = `${options.outputOrigin ?? server.origin}/outputs/${formats.length}.${format}?X-Tos-Signature=signed`;
      return {
        status: 200,
        json: { id: `cgt-${formats.length}`, model: 'doubao-seed-audio-1-5-261128', content: { audios: [{ url }] }, usage: { duration_ms: 1500 } },
      };
    }
    const status = () => (statuses.length > 1 ? statuses.shift()! : statuses[0]!);
    const file = (id: string) => ({ status: 200, json: { id, object: 'file', purpose: 'voice', status: status() } });
    if (request.method === 'POST' && request.path.endsWith('/files')) {
      files.add('file-v-test1');
      return file('file-v-test1');
    }
    const id = decodeURIComponent(request.path.split('/files/')[1] ?? '');
    if (!files.has(id)) return { status: 404, json: { error: { code: 'InvalidParameter', message: `file ${id} not found` } } };
    if (request.method === 'GET') return file(id);
    if (request.method === 'DELETE') {
      files.delete(id);
      return { status: 200, json: { object: 'file', id, deleted: true } };
    }
    return { status: 404, json: { error: { code: 'InvalidParameter', message: 'not found' } } };
  };
}

/**
 * 假百炼的语音合成：`POST /api/v1/services/audio/tts/SpeechSynthesizer` 回一个下载地址（缺省指回本服务器的 `/outputs/…`，
 * GET 它回 `format` 对应的音频）。密钥不是 `key` 时回 401；没有这条路由时回 404。`outputOrigin` 换下载地址的源。
 */
export function fakeQwenSpeechHandler(key: string, options: { outputOrigin?: string } = {}): FakeHandler {
  let count = 0;
  return (request, server) => {
    if (request.method === 'GET' && request.path.includes('/outputs/')) return audioReply(request.path.includes('.wav') ? 'wav' : 'mp3');
    if (request.headers.authorization !== `Bearer ${key}`) {
      return { status: 401, json: { code: 'InvalidApiKey', message: 'Invalid API-key provided.', request_id: 'req-test' } };
    }
    if (request.method !== 'POST' || !request.path.endsWith('/api/v1/services/audio/tts/SpeechSynthesizer')) {
      return { status: 404, json: { code: 'NotFound', message: 'not found', request_id: 'req-test' } };
    }
    const input = (request.json as { input?: { text?: string; format?: string } } | undefined)?.input;
    const url = `${options.outputOrigin ?? server.origin}/outputs/${++count}.${input?.format ?? 'mp3'}?Signature=signed`;
    return {
      status: 200,
      json: {
        output: { audio: { data: '', id: `audio_${count}`, expires_at: 1_795_794_025, url }, finish_reason: 'stop' },
        usage: { characters: input?.text?.length ?? 0 },
        request_id: 'req-test',
      },
    };
  };
}

/** 假 MOSS 的音色：`language` 是接口的筛选键；`own` 是账号里的私有音色。 */
export interface FakeMossVoice {
  id: string;
  name: string;
  language: string | null;
  own?: boolean;
}

/**
 * 假 MOSS：`GET /models`、`GET /audio/voices/public`、`GET /audio/voices/private`（`limit`、`after`、`language`；`limit` 超过
 * 100 回 502，与真接口一致）、`POST /audio/voices`（multipart 注册一个私有音色，ID 依次是 `moss-clone-1`、`moss-clone-2`……，
 * 之后能列出、能合成）与 `POST /audio/speech`（直接回音频）。没有删除音色的路由，与真接口一致。密钥不是 `key` 时回网关的 403；
 * 音色不在 `voices` 里、也不是注册出来的回 404。
 */
export function fakeMossHandler(key: string, library: readonly FakeMossVoice[] = [], models = ['moss-tts-2.0-pro-preview']): FakeHandler {
  const voices = [...library];
  let clones = 0;
  const failed = (status: number, type: string, code: string, message: string): FakeReply => ({ status, json: { error: { message, type, param: null, code } } });
  return (request) => {
    if (request.headers.authorization !== `Bearer ${key}`) return failed(403, 'permission_error', 'forbidden', 'API Key 无效');
    const url = new URL(request.path, 'http://fake');
    if (request.method === 'GET' && url.pathname.endsWith('/models')) {
      return { status: 200, json: { object: 'list', data: models.map((id) => ({ id, object: 'model' })) } };
    }
    const list = /\/audio\/voices\/(public|private)$/.exec(url.pathname);
    if (request.method === 'GET' && list) {
      const limit = Number(url.searchParams.get('limit') ?? 20);
      if (limit > 100) return failed(502, 'upstream_error', 'upstream_failed', 'upstream failed');
      const language = url.searchParams.get('language');
      const all = voices.filter((v) => (v.own ?? false) === (list[1] === 'private') && (!language || v.language === language));
      const start = Number(url.searchParams.get('after') ?? 0);
      const page = all.slice(start, start + limit);
      const more = start + limit < all.length;
      return {
        status: 200,
        json: {
          object: 'list',
          data: page.map((v) => ({ id: v.id, voice_id: v.id, name: v.name, language: v.language })),
          has_more: more,
          next_cursor: more ? String(start + limit) : null,
        },
      };
    }
    if (request.method === 'POST' && url.pathname.endsWith('/audio/voices')) {
      if (!request.file) {
        return failed(400, 'invalid_request_error', 'missing_required_field', 'audio_sample is required');
      }
      const voice = { id: `moss-clone-${++clones}`, name: request.fields.name?.[0] ?? '', language: null, own: true };
      voices.push(voice);
      return { status: 200, json: { id: voice.id, object: 'audio.voice', name: voice.name, created_at: 1_798_600_000 } };
    }
    if (request.method === 'POST' && url.pathname.endsWith('/audio/speech')) {
      const body = (request.json ?? {}) as { voice_id?: string; response_format?: string };
      if (!voices.some((v) => v.id === body.voice_id)) return failed(404, 'not_found_error', 'voice_not_found', 'resource error');
      return audioReply(body.response_format ?? 'mp3');
    }
    return failed(404, 'not_found_error', 'not_found', 'not found');
  };
}

/**
 * 假豆包语音：2.0 的 `POST /tts/unidirectional` 回一串首尾相接的 JSON 包（音频分两片，再加结束包）。`format: 'pcm'` 回
 * `wavFixture()` 去掉 44 字节头的 PCM，`mp3` 回 `mp3Fixture()`；空文本回流里的错误码；密钥不是 `key` 时回网关的 401。
 * 3.0 的 `POST /text-to-speech/{voice}/streaming` 回 JSONL 事件（`ready`、两片 `audio`、`final`）；错误回 `error` 事件：
 * 密钥不对 401，空文本 400 `empty_text`，不是 3.0 的音色 400 `invalid_voice_id`。`grants` 是这把密钥开通了哪几代
 * （默认都开通）：没开通 2.0 时 2.0 回 403，没开通 3.0 时 3.0 回 403 `model_access_denied`。
 */
export function fakeVolcengineSpeechHandler(key: string, grants: readonly ('2.0' | '3.0')[] = ['2.0', '3.0']): FakeHandler {
  return (request) => {
    const v3 = /\/text-to-speech\/([^/]+)\/streaming$/.exec(request.path);
    if (request.method === 'POST' && v3) return seedTts3Response(request, decodeURIComponent(v3[1]!), key, grants.includes('3.0'));
    if (request.method !== 'POST' || !request.path.endsWith('/tts/unidirectional')) {
      return { status: 404, json: { header: { code: 40400000, message: 'not found' } } };
    }
    if (request.headers['x-api-key'] !== key) return { status: 401, json: { header: { code: 45000010, message: 'Invalid X-Api-Key' } } };
    if (!grants.includes('2.0')) return { status: 403, json: { header: { code: 45000030, message: 'requested resource not granted' } } };
    const params = (request.json as { req_params?: { text?: string; audio_params?: { format?: string } } } | undefined)?.req_params;
    if (!params?.text) return { status: 200, text: JSON.stringify({ code: 45002001, message: 'No readable text!', data: null }) };
    const audio = params.audio_params?.format === 'pcm' ? wavFixture().subarray(44) : mp3Fixture();
    const half = Math.floor(audio.length / 2);
    const packets = [
      { code: 0, message: '', data: audio.subarray(0, half).toString('base64') },
      { code: 0, message: '', data: audio.subarray(half).toString('base64') },
      { code: 20000000, message: 'ok', data: null, usage: { text_words: params.text.length } },
    ];
    return { status: 200, text: packets.map((p) => JSON.stringify(p)).join('\n'), headers: { 'content-type': 'application/json' } };
  };
}

/** 假豆包语音 3.0 的一次合成（`fakeVolcengineSpeechHandler`）。 */
function seedTts3Response(request: RecordedRequest, voice: string, key: string, granted: boolean): FakeReply {
  const error = (status: number, type: string, code: string, message: string): FakeReply => ({
    status,
    json: { event: 'error', error: { type, code, message, param: null, request_id: 'req-test' } },
  });
  if (request.headers['x-api-key'] !== key) return error(401, 'authentication_error', 'invalid_api_key', 'Invalid API key');
  if (!granted) return error(403, 'authorization_error', 'model_access_denied', 'model not activated');
  const body = request.json as { text?: string; output_format?: { format?: string } } | undefined;
  if (!body?.text) return error(400, 'validation_error', 'empty_text', 'text is empty');
  if (!/_v3_/.test(voice)) return error(400, 'validation_error', 'invalid_voice_id', 'only Seed TTS 3.0 voices are supported');
  const audio = body.output_format?.format === 'pcm' ? wavFixture().subarray(44) : mp3Fixture();
  const half = Math.floor(audio.length / 2);
  const events = [
    { event: 'ready', session_id: 'session-test' },
    { event: 'audio', audio: audio.subarray(0, half).toString('base64') },
    { event: 'audio', audio: audio.subarray(half).toString('base64') },
    { event: 'final', is_final: true, reason: 'TTS_STREAM_FINAL_REASON_CLOSED' },
  ];
  return { status: 200, text: events.map((e) => JSON.stringify(e)).join('\n') + '\n', headers: { 'content-type': 'text/plain; charset=utf-8' } };
}
