import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { ChunkRequest } from '../adapter.ts';
import { openAiTranscriptionReply, startFakeProviderServer, type FakeProviderServer } from '../testing/fake-provider-server.ts';
import { OpenAiAdapter } from './openai-adapter.ts';

/** OpenAI 转写的请求字段（架构设计 §6.4）：同一个地址，三种模型的字段不同。只对着本机的假供应商。 */

let server: FakeProviderServer | undefined;
let dir: string | undefined;
afterEach(async () => {
  await server?.close();
  if (dir) await fs.rm(dir, { recursive: true, force: true });
  server = undefined;
  dir = undefined;
});

async function transcribe(modelId: string, overrides: Partial<ChunkRequest> = {}) {
  dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-openai-transcribe-'));
  const file = path.join(dir, 'chunk.m4a');
  await fs.writeFile(file, 'audio');
  const config = { providerId: 'openai', baseUrl: `${server!.origin}/v1`, credential: 'sk-test-ONLY', declared: [] };
  const adapter = new OpenAiAdapter();
  const model = adapter.models(config).find((m) => m.modelId === modelId)!;
  expect(model).toBeDefined();
  return adapter.transcribeChunk({
    config,
    model,
    file,
    byteLength: 5,
    format: 'm4a',
    durationSec: 1,
    language: { mode: 'assert', tag: 'zh-Hans' },
    hint: 'BaoCut',
    signal: new AbortController().signal,
    http: { backoffMs: () => 1, timeoutMs: 5_000 },
    ...overrides,
  });
}

describe('OpenAI 转写的请求字段', () => {
  it('gpt-transcribe：languages[] 代替 language，不发 response_format 与时间粒度；读回 languages[].code', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, json: { text: '你好', languages: [{ code: 'zh' }] } }));
    expect(await transcribe('gpt-transcribe')).toEqual({ text: '你好', language: 'zh' });
    const { fields, path: url } = server.requests[0]!;
    expect(url).toBe('/v1/audio/transcriptions');
    expect(fields).toMatchObject({ model: ['gpt-transcribe'], 'languages[]': ['zh'], prompt: ['BaoCut'] });
    for (const name of ['language', 'response_format', 'timestamp_granularities[]']) expect(fields).not.toHaveProperty(name);
  });

  it('gpt-transcribe：没有断言语言时不发；认不准（空数组）或混说时不填语言', async () => {
    let languages: unknown[] = [];
    server = await startFakeProviderServer(() => ({ status: 200, json: { text: 'hi', languages } }));
    expect(await transcribe('gpt-transcribe', { language: { mode: 'prefer', tag: 'en' } })).toEqual({ text: 'hi' });
    expect(server.requests[0]!.fields).not.toHaveProperty('languages[]');
    languages = [{ code: 'en' }, { code: 'fr' }];
    expect(await transcribe('gpt-transcribe')).toEqual({ text: 'hi' });
  });

  it('另外的模型照旧：whisper-1 取 verbose_json 与词时间，gpt-4o-transcribe 只取 json；都发 language', async () => {
    server = await startFakeProviderServer((request) => openAiTranscriptionReply(request));
    expect(await transcribe('whisper-1')).toMatchObject({ language: 'en', words: [{ text: 'hello' }, { text: 'world' }] });
    await transcribe('gpt-4o-transcribe');
    expect(server.requests[0]!.fields).toMatchObject({ response_format: ['verbose_json'], language: ['zh'] });
    expect(server.requests[1]!.fields).toMatchObject({ response_format: ['json'], language: ['zh'] });
    for (const { fields } of server.requests) expect(fields).not.toHaveProperty('languages[]');
  });
});
