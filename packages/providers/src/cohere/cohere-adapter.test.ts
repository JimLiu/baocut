import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelServiceStore } from '@baocut/models';
import { FileCredentialStore } from '@baocut/runtime-storage';
import type { ChunkRequest } from '../adapter.ts';
import { OnlineProviderSource } from '../online-source.ts';
import { startFakeProviderServer, wavFixture, type FakeProviderServer, type FakeReply, type RecordedRequest } from '../testing/fake-provider-server.ts';
import { COHERE_TRANSCRIBE_LANGUAGES, CohereAdapter, modelsUrl, parseCohereTranscription } from './cohere-adapter.ts';

/**
 * Cohere Transcribe 2 的转写适配器（架构设计 §6.4）：multipart 请求的字段、`verbose_json` 的词时间、密钥验证走 v1 的模型列表、
 * 内置服务商的登记。只对着本机的假供应商；密钥是这里编的字符串，响应形状照 quickstart 的示例。
 */

const KEY = 'co-test-ONLY-FOR-TESTS-0123456789';

let server: FakeProviderServer | undefined;
let dir: string | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  dir = undefined;
});

// quickstart 的 verbose_json 示例（截短）：`language` 回显请求的 "auto"，`segments` 为空。
const verboseReply = {
  duration: 1.2,
  language: 'auto',
  text: 'I speak only one language.',
  segments: [],
  words: [
    { word: 'I', start: 0.32, end: 0.4 },
    { word: 'speak', start: 0.4, end: 0.64 },
    { word: 'only', start: 0.64, end: 0.88 },
    { word: 'one', start: 0.88, end: 1.0 },
    { word: 'language.', start: 1.0, end: 1.2 },
  ],
};

function contractReply(r: RecordedRequest): FakeReply {
  if (r.method === 'GET' && r.path === '/v1/models?page_size=1') {
    return r.headers.authorization === `Bearer ${KEY}` ? { status: 200, json: { models: [] } } : { status: 401, json: { message: 'invalid api token' } };
  }
  if (r.method !== 'POST' || r.path !== '/v2/audio/transcriptions') return { status: 404, json: { message: 'not found' } };
  if (!r.file || !r.fields.model?.[0] || !r.fields.language?.[0]) return { status: 422, json: { message: 'missing field' } };
  return { status: 200, json: verboseReply };
}

async function request(language: ChunkRequest['language'], modelId = 'cohere-transcribe-2.0'): Promise<ChunkRequest> {
  dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-cohere-'));
  const audio = wavFixture(0.5, 16_000);
  const file = path.join(dir, 'chunk.flac');
  await fs.writeFile(file, audio);
  const config = { providerId: 'cohere', baseUrl: `${server!.origin}/v2`, credential: KEY, declared: [] };
  const model = new CohereAdapter().models(config).find((m) => m.modelId === modelId)!;
  return {
    config, model, file, byteLength: audio.length, format: 'flac', durationSec: 0.5, language, hint: 'BaoCut',
    signal: new AbortController().signal, http: { attempts: 1, timeoutMs: 2_000 },
  };
}

describe('Cohere Transcribe 2', () => {
  it('内置两个模型：Transcribe 2 是默认，14 种语言、词级时间、不收术语提示', () => {
    const models = new CohereAdapter().models({ providerId: 'cohere', baseUrl: 'https://api.cohere.com/v2', credential: null, declared: [] });
    expect(models.map((m) => [m.modelId, m.default ?? false])).toEqual([
      ['cohere-transcribe-2.0', true],
      ['cohere-transcribe-2.0-nano', false],
    ]);
    for (const m of models) {
      expect(m).toMatchObject({ wordTimestamps: 'native', acceptsHint: false, maxInputBytes: 25_000_000, maxDurationSec: null });
      expect(m.languages).toEqual(COHERE_TRANSCRIBE_LANGUAGES);
    }
    expect(COHERE_TRANSCRIBE_LANGUAGES).toHaveLength(14);
  });

  it('自动识别：language 发 auto，要 verbose_json 的词时间，不发术语提示；回显的 language 不当作识别结果', async () => {
    server = await startFakeProviderServer(contractReply);
    const result = await new CohereAdapter().transcribeChunk(await request({ mode: 'prefer', tag: 'en' }));
    const sent = server.requests[0]!;
    expect(sent.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(sent.fields).toEqual({
      model: ['cohere-transcribe-2.0'],
      language: ['auto'],
      response_format: ['verbose_json'],
      'timestamp_granularities[]': ['word'],
    });
    expect(sent.file).toMatchObject({ name: 'audio.flac', type: 'audio/flac' });
    expect(result).toEqual({
      text: verboseReply.text,
      words: verboseReply.words.map((w) => ({ start: w.start, end: w.end, text: w.word })),
    });
    expect(result).not.toHaveProperty('language');
    expect(result).not.toHaveProperty('usage');
  });

  it('断言的语言只发主语言子标签；Nano 同一个接口', async () => {
    server = await startFakeProviderServer(contractReply);
    await new CohereAdapter().transcribeChunk(await request({ mode: 'assert', tag: 'zh-Hans' }, 'cohere-transcribe-2.0-nano'));
    expect(server.requests[0]!.fields).toMatchObject({ model: ['cohere-transcribe-2.0-nano'], language: ['zh'] });
  });

  it('中文（断言或按文字猜出）的半角逗号与问号换成全角，正文与词一起换，不报语言；别的语言原样', async () => {
    let reply = { text: '你好吗?用Go,对', words: ['你好', '吗?', '用', 'Go,', '对'].map((word, i) => ({ word, start: i * 0.1, end: i * 0.1 + 0.1 })) };
    server = await startFakeProviderServer(() => ({ status: 200, json: reply }));
    for (const language of [{ mode: 'prefer', tag: null }, { mode: 'assert', tag: 'zh-Hans' }] as const) {
      const result = await new CohereAdapter().transcribeChunk(await request(language));
      expect(result.text).toBe('你好吗？用Go，对');
      expect(result.words).toEqual(reply.words.map((w, i) => ({ start: w.start, end: w.end, text: ['你好', '吗？', '用', 'Go，', '对'][i] })));
      expect(result).not.toHaveProperty('language');
    }
    reply = { text: '何時に来ましたか?', words: [{ word: '何時に来ましたか?', start: 0, end: 0.4 }] };
    expect(await new CohereAdapter().transcribeChunk(await request({ mode: 'prefer', tag: 'zh' }))).toMatchObject({ text: reply.text, words: [{ text: reply.text }] });
  });

  it('498（含被屏蔽的 token）是内容被拒，不算密钥不对', async () => {
    server = await startFakeProviderServer(() => ({ status: 498, json: { message: 'deny-listed token' } }));
    await expect(new CohereAdapter().transcribeChunk(await request({ mode: 'prefer', tag: null }))).rejects.toMatchObject({
      kind: 'rejected',
      details: { code: 'PROVIDER_REJECTED', status: 498 },
    });
  });

  it('只有 text 的响应照样接受（词时间交给插值）；没有 text 是协议错误', () => {
    expect(parseCohereTranscription({ text: 'hello' }, 'Cohere')).toEqual({ text: 'hello' });
    expect(parseCohereTranscription({ text: 'hello', words: [] }, 'Cohere')).toEqual({ text: 'hello' });
    expect(() => parseCohereTranscription({ words: [] }, 'Cohere')).toThrow(expect.objectContaining({ kind: 'protocol' }));
  });

  it('验证密钥：同一个源下的 GET /v1/models；401 算密钥不对', async () => {
    expect(modelsUrl('https://api.cohere.com/v2')).toBe('https://api.cohere.com/v1/models?page_size=1');
    expect(modelsUrl('https://proxy.example.test/cohere/v2/')).toBe('https://proxy.example.test/cohere/v1/models?page_size=1');
    server = await startFakeProviderServer(contractReply);
    const config = { providerId: 'cohere', baseUrl: `${server.origin}/v2`, credential: KEY, declared: [] };
    const signal = new AbortController().signal;
    await new CohereAdapter().validateCredential(config, signal, { timeoutMs: 2_000 });
    expect(await new CohereAdapter().listModels(config, signal, { timeoutMs: 2_000 })).toEqual({});
    await expect(
      new CohereAdapter().validateCredential({ ...config, credential: 'wrong' }, signal, { timeoutMs: 2_000 }),
    ).rejects.toMatchObject({ kind: 'rejected', details: { code: 'PROVIDER_AUTH_FAILED', status: 401 } });
  });

  it('登记为内置服务商：只有转写，启用并加了密钥才可用', async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-cohere-source-'));
    const store = await ModelServiceStore.open(
      { modelServicesFile: path.join(dir, 'model-services.json') },
      new FileCredentialStore(path.join(dir, 'model-credentials.json')),
    );
    const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }) });
    const view = (await source.describe('cohere', 'view'))!;
    expect(view.label).toBe('Cohere');
    expect(view.vendor).toMatchObject({ kind: 'vendor', baseUrl: 'https://api.cohere.com/v2' });
    expect(Object.keys(view.capabilities)).toEqual(['transcribe']);
    expect(view.capabilities.transcribe!.models.map((m) => m.modelId)).toEqual(['cohere-transcribe-2.0', 'cohere-transcribe-2.0-nano']);
    expect(source.transcriber('cohere')).not.toBeNull();
    await store.flush();
  });
});
