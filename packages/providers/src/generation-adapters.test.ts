import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelServiceStore, ProviderFailure, freezeImageInput, inspectWav, type GenerationRun, type ImageParameters, type SpeechParameters } from '@baocut/models';
import { FileCredentialStore } from '@baocut/runtime-storage';
import type { AdapterConfig, ImageAdapter, ImageInputBytes, SpeechAdapter, VoiceCloneConsentClip, VoiceCloneRequest } from './adapter.ts';
import { ElevenLabsAdapter } from './elevenlabs/elevenlabs-adapter.ts';
import { GoogleImageAdapter, parseImageInteraction } from './google/google-image.ts';
import { GoogleSpeechAdapter, parseSpeechInteraction } from './google/google-speech.ts';
import { GoogleVoiceCloneAdapter } from './google/google-voice-clone.ts';
import { ProviderAborted } from './http/provider-fetch.ts';
import { OnlineGenerator } from './online-generator.ts';
import { OnlineProviderSource } from './online-source.ts';
import { CompatibleImageAdapter, CompatibleSpeechAdapter, declaredImageInfo } from './openai-compatible/compatible-media.ts';
import { OpenAiImageAdapter, OpenAiSpeechAdapter } from './openai/openai-media-adapters.ts';
import { SEED_AUDIO_MODEL_ID, SeedAudioSpeechAdapter, SeedAudioVoiceAdapter, seedAudioPrompt, seedAudioVoiceUrl } from './volcengine/seed-audio.ts';
import { VOLCENGINE_SPEECH_DEFAULT_BASE_URL, VolcengineSpeechAdapter, parseSpeechStream } from './volcengine/volcengine-speech.ts';
import { SEED_TTS_3_DEFAULT_BASE_URL, SEED_TTS_3_MODEL_ID, classifySeedTts3, parseSeedTts3Stream, seedTts3BaseUrl, seedTts3Language } from './volcengine/seed-tts-3.ts';
import {
  audioReply,
  fakeArkAudioHandler,
  fakeElevenLabsHandler,
  fakeGoogleHandler,
  fakeOpenAiHandler,
  fakeVolcengineSpeechHandler,
  mp3Fixture,
  jpegFixture,
  pngFixture,
  startFakeProviderServer,
  wavFixture,
  type FakeProviderServer,
} from './testing/fake-provider-server.ts';

/**
 * 生成类适配器（架构设计 §6.4）对着本机的假供应商：请求形状、响应解析、错误分类与密钥卫生。从不连接真实的云服务；
 * 密钥是这里编的字符串。
 */

const OPENAI_KEY = 'sk-test-ONLY-FOR-TESTS-0123456789abcdef';
const GOOGLE_KEY = 'AIzaTESTONLY-0123456789abcdefghijklmn';
const ELEVENLABS_KEY = 'sk_test_ONLY_FOR_TESTS_0123456789abcdef';
const VOLC_KEY = 'volc-test-ONLY-FOR-TESTS-0123456789abcdef';
const http = { backoffMs: () => 1, timeoutMs: 5_000 };

let server: FakeProviderServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

function config(base: string, credential: string | null, declared: AdapterConfig['declared'] = []): AdapterConfig {
  return { providerId: 'test', baseUrl: base, credential, declared };
}

function speech(overrides: Partial<SpeechParameters> = {}): SpeechParameters {
  return {
    capability: 'synthesizeSpeech',
    text: 'hello',
    voice: 'marin',
    language: null,
    format: 'mp3',
    instructions: null,
    speed: null,
    seed: null,
    ...overrides,
  };
}

function image(overrides: Partial<ImageParameters> = {}): ImageParameters {
  return { capability: 'generateImage', prompt: 'a fox', size: null, aspectRatio: null, count: 1, format: 'png', seed: null, ...overrides };
}

function synthesize(
  adapter: SpeechAdapter,
  cfg: AdapterConfig,
  modelId: string,
  parameters: SpeechParameters,
  signal = new AbortController().signal,
) {
  const model = adapter.models(cfg).find((m) => m.modelId === modelId)!;
  return adapter.synthesize({ config: cfg, model, parameters, signal, http });
}

function generate(
  adapter: ImageAdapter,
  cfg: AdapterConfig,
  modelId: string,
  parameters: ImageParameters,
  progress: number[] = [],
  inputs: ImageInputBytes[] = [],
) {
  const model = adapter.models(cfg).find((m) => m.modelId === modelId)!;
  return adapter.generate({
    config: cfg,
    model,
    parameters,
    inputs,
    signal: new AbortController().signal,
    http,
    progress: (n) => progress.push(n),
  });
}

async function failure(promise: Promise<unknown>): Promise<ProviderFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderFailure);
  return error as ProviderFailure;
}

describe('OpenAI 语音', () => {
  it('模型表：默认 gpt-4o-mini-tts / marin；tts-1 只有 9 个音色、不接受 instructions；都不接受 seed', () => {
    const models = new OpenAiSpeechAdapter().models(config('x', null));
    const byId = Object.fromEntries(models.map((m) => [m.modelId, m]));
    expect(models.find((m) => m.default)).toMatchObject({ modelId: 'gpt-4o-mini-tts', defaultVoice: 'marin', acceptsInstructions: true });
    expect(byId['tts-1']!.voices).toHaveLength(9);
    expect(byId['tts-1']!.voices.some((v) => v.voiceId === 'marin')).toBe(false);
    expect(byId['tts-1']).toMatchObject({ acceptsInstructions: false, voiceModes: ['preset'], maxInputChars: 4096 });
    expect(models.every((m) => !m.acceptsSeed && m.formats.join() === 'mp3,wav,flac')).toBe(true);
  });

  it('请求形状：JSON、Bearer、预置音色是字符串、自定义音色是 { id }；响应体就是音频', async () => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const cfg = config(`${server.origin}/v1`, OPENAI_KEY);
    const adapter = new OpenAiSpeechAdapter();
    const out = await synthesize(adapter, cfg, 'gpt-4o-mini-tts', speech({ instructions: 'calm', speed: 0.9 }));
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/v1/audio/speech' });
    expect(request!.headers.authorization).toBe(`Bearer ${OPENAI_KEY}`);
    expect(request!.json).toEqual({
      model: 'gpt-4o-mini-tts',
      input: 'hello',
      voice: 'marin',
      response_format: 'mp3',
      instructions: 'calm',
      speed: 0.9,
    });

    await synthesize(adapter, cfg, 'gpt-4o-mini-tts', speech({ voice: 'voice_1234', format: 'wav' }));
    expect(server.requests[1]!.json).toMatchObject({ voice: { id: 'voice_1234' }, response_format: 'wav' });
  });

  it('回 JSON 或空体是协议错误；401 是 PROVIDER_AUTH_FAILED，回显的密钥被去掉', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, json: { ok: true } }));
    const cfg = config(`${server.origin}/v1`, OPENAI_KEY);
    expect((await failure(synthesize(new OpenAiSpeechAdapter(), cfg, 'tts-1', speech({ voice: 'alloy' })))).kind).toBe('protocol');
    server.handler = () => ({ status: 200, bytes: Buffer.alloc(0) });
    expect((await failure(synthesize(new OpenAiSpeechAdapter(), cfg, 'tts-1', speech({ voice: 'alloy' })))).kind).toBe('protocol');
    server.handler = () => ({ status: 401, json: { error: { message: `bad key ${OPENAI_KEY}` } } });
    const auth = await failure(synthesize(new OpenAiSpeechAdapter(), cfg, 'tts-1', speech({ voice: 'alloy' })));
    expect(auth.details.code).toBe('PROVIDER_AUTH_FAILED');
    expect(JSON.stringify({ message: auth.message, details: auth.details })).not.toContain(OPENAI_KEY);
  });

  it('取消：中止在途请求，抛 ProviderAborted，连接关闭', async () => {
    server = await startFakeProviderServer(() => 'hang');
    const controller = new AbortController();
    const pending = synthesize(
      new OpenAiSpeechAdapter(),
      config(`${server.origin}/v1`, OPENAI_KEY),
      'tts-1',
      speech({ voice: 'alloy' }),
      controller.signal,
    );
    await server.waitForRequests(1);
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(ProviderAborted);
    await server.waitForClosedEarly(1);
  });
});

const CURRENT_OPENAI_IMAGE_MODELS = ['gpt-image-2.6-sunburst', 'gpt-image-2.6-flare', 'gpt-image-2.5-sunburst', 'gpt-image-2.5-flare', 'gpt-image-2'];

describe('OpenAI 图片', () => {
  it.each(CURRENT_OPENAI_IMAGE_MODELS)('%s sends raster generation parameters and decodes image bytes and usage', async (modelId) => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const progress: number[] = [];
    const out = await generate(
      new OpenAiImageAdapter(),
      config(`${server.origin}/v1`, OPENAI_KEY),
      modelId,
      image({ count: 3, size: '1536x864', format: 'png' }),
      progress,
    );
    expect(out.images).toHaveLength(3);
    expect(out.images[0]!.equals(pngFixture(16, 9, 0))).toBe(true);
    expect(out.usage).toMatchObject({ total_tokens: 100 });
    expect(progress).toEqual([3]);
    expect(server.requests[0]!.json).toEqual({ model: modelId, prompt: 'a fox', n: 3, size: '1536x864', output_format: 'png' });
  });

  it.each(CURRENT_OPENAI_IMAGE_MODELS)('%s sends reference images to /images/edits in order', async (modelId) => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const inputs: ImageInputBytes[] = [
      { bytes: pngFixture(4, 4, 0), mediaType: 'image/png', name: 'a.png' },
      { bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0]), mediaType: 'image/jpeg', name: 'b.jpg' },
    ];
    const out = await generate(
      new OpenAiImageAdapter(),
      config(`${server.origin}/v1`, OPENAI_KEY),
      modelId,
      image({ count: 2, size: '1024x1024' }),
      [],
      inputs,
    );
    expect(out.images).toHaveLength(2);
    expect(server.requests[0]!.path).toBe('/v1/images/edits');
    expect(server.requests[0]!.json).toEqual({
      model: modelId,
      images: [
        { image_url: `data:image/png;base64,${pngFixture(4, 4, 0).toString('base64')}` },
        { image_url: 'data:image/jpeg;base64,/9j/4A==' },
      ],
      prompt: 'a fox',
      n: 2,
      size: '1024x1024',
      output_format: 'png',
    });
  });

  it('张数不对、没有 b64_json：协议错误（官方端点不按 url 取图）', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, json: { data: [{ b64_json: 'AAAA' }] } }));
    const cfg = config(`${server.origin}/v1`, OPENAI_KEY);
    expect((await failure(generate(new OpenAiImageAdapter(), cfg, 'gpt-image-2', image({ count: 2 })))).kind).toBe('protocol');
    server.handler = () => ({ status: 200, json: { data: [{ url: 'https://example.invalid/a.png' }] } });
    expect((await failure(generate(new OpenAiImageAdapter(), cfg, 'gpt-image-2', image()))).kind).toBe('protocol');
  });

  it('模型表：gpt-image-2.6-sunburst 是默认，宽高比 16:9 对应 1536x864、另有 2K 一档；参考图与 seed 按声明', () => {
    const models = new OpenAiImageAdapter().models(config('x', null));
    const def = models.find((m) => m.default)!;
    expect(def.modelId).toBe('gpt-image-2.6-sunburst');
    expect(models.filter((m) => m.default)).toHaveLength(1);
    expect(models.slice(0, 5).map((m) => m.modelId)).toEqual(CURRENT_OPENAI_IMAGE_MODELS);
    for (const model of models.slice(0, 5)) {
      expect(model.sizes).toEqual(def.sizes);
      expect(model.aspectRatios).toEqual(def.aspectRatios);
      expect(model.referenceImages).toEqual(def.referenceImages);
      expect(model.formats).toEqual(['png', 'jpeg', 'webp']);
      expect(model.available).not.toBe(false);
    }
    for (const modelId of ['gpt-image-1.5', 'gpt-image-1', 'gpt-image-1-mini']) {
      expect(models.find((m) => m.modelId === modelId)).toMatchObject({ available: false, unavailableReason: 'unsupported' });
    }
    expect(def.aspectRatios).toContainEqual({
      ratio: '16:9',
      size: '1536x864',
      tiers: [
        { tier: '1K', size: '1536x864' },
        { tier: '2K', size: '2560x1440' },
      ],
    });
    // 每一档的尺寸都在 sizes 里，按尺寸提交能过提交时的检查。
    for (const a of def.aspectRatios) for (const t of a.tiers ?? []) expect(def.sizes).toContain(t.size);
    expect(def.aspectRatios.find((a) => a.ratio === '1:1')!.tiers).toBeUndefined();
    expect(models.every((m) => m.maxCount === 10 && m.maxPromptChars === 32_000 && !m.acceptsSeed)).toBe(true);
    expect(def.referenceImages).toEqual({ max: 16, edit: true, maxBytesEach: 50_000_000, maxBytesTotal: null });
    expect(models.every((m) => m.img2img === null)).toBe(true);
  });
});

describe('ElevenLabs 语音', () => {
  it('路径带音色与 output_format，密钥在 xi-api-key；multilingual_v2 不发 language_code，v3 发', async () => {
    server = await startFakeProviderServer(fakeElevenLabsHandler());
    const adapter = new ElevenLabsAdapter();
    const cfg = config(`${server.origin}/v1`, ELEVENLABS_KEY);
    const out = await synthesize(adapter, cfg, 'eleven_multilingual_v2', speech({ voice: 'JB/fq', language: 'zh-Hans', seed: 7 }));
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    const [first] = server.requests;
    expect(first!.path).toBe('/v1/text-to-speech/JB%2Ffq?output_format=mp3_44100_128');
    expect(first!.headers['xi-api-key']).toBe(ELEVENLABS_KEY);
    expect(first!.headers.authorization).toBeUndefined();
    expect(first!.json).toEqual({ text: 'hello', model_id: 'eleven_multilingual_v2', seed: 7 });

    const wav = await synthesize(adapter, cfg, 'eleven_v3', speech({ voice: 'v1', language: 'zh-Hans', format: 'wav' }));
    expect(wav.bytes.equals(wavFixture())).toBe(true);
    expect(server.requests[1]!.path).toBe('/v1/text-to-speech/v1?output_format=wav_24000');
    expect(server.requests[1]!.json).toMatchObject({ language_code: 'zh' });
  });

  it('模型表：音色属于账号（没有预置音色、没有默认音色）；字符上限按模型；不提供 flac', () => {
    const models = new ElevenLabsAdapter().models(config('x', null));
    expect(models.find((m) => m.default)?.modelId).toBe('eleven_multilingual_v2');
    expect(models.every((m) => m.voices.length === 0 && m.defaultVoice === null && m.voiceModes.join() === 'custom')).toBe(true);
    expect(Object.fromEntries(models.map((m) => [m.modelId, m.maxInputChars]))).toEqual({
      eleven_multilingual_v2: 10_000,
      eleven_v4: 10_000,
      eleven_v3: 5_000,
      eleven_flash_v2_5: 40_000,
    });
    expect(models.every((m) => !m.formats.includes('flac') && m.acceptsSeed)).toBe(true);
  });

  it('额度用尽（错误体 quota_exceeded）是 PROVIDER_QUOTA_EXCEEDED；sk_ 形式的密钥不出现在错误里', async () => {
    server = await startFakeProviderServer(() => ({
      status: 401,
      json: { detail: { status: 'quota_exceeded', message: `quota for ${ELEVENLABS_KEY}` } },
    }));
    const error = await failure(
      synthesize(new ElevenLabsAdapter(), config(`${server.origin}/v1`, ELEVENLABS_KEY), 'eleven_v3', speech({ voice: 'v' })),
    );
    expect(error.details.code).toBe('PROVIDER_QUOTA_EXCEEDED');
    expect(JSON.stringify({ message: error.message, details: error.details })).not.toContain(ELEVENLABS_KEY);
  });

  it('验证密钥：GET /models', async () => {
    server = await startFakeProviderServer(fakeElevenLabsHandler());
    await new ElevenLabsAdapter().validateCredential(config(`${server.origin}/v1`, ELEVENLABS_KEY), new AbortController().signal, http);
    expect(server.requests[0]).toMatchObject({ method: 'GET', path: '/v1/models' });
  });

  it('验证密钥：限定了权限的密钥（没有 models_read）算通过；不对的密钥仍是认证失败', async () => {
    server = await startFakeProviderServer(() => ({ status: 401, json: missingPermission('models_read') }));
    const cfg = config(`${server.origin}/v1`, ELEVENLABS_KEY);
    await new ElevenLabsAdapter().validateCredential(cfg, new AbortController().signal, http);
    expect(server.requests).toHaveLength(1);

    await server.close();
    server = await startFakeProviderServer(() => ({
      status: 401,
      json: { detail: { type: 'authentication_error', code: 'unauthorized', message: 'Invalid API key', status: 'invalid_api_key' } },
    }));
    const error = await failure(new ElevenLabsAdapter().validateCredential(config(`${server.origin}/v1`, ELEVENLABS_KEY), new AbortController().signal, http));
    expect(error.details.code).toBe('PROVIDER_AUTH_FAILED');

    // 格式不对的密钥答 400 而不是 401，错误体同样是 invalid_api_key。
    await server.close();
    server = await startFakeProviderServer(() => ({
      status: 400,
      json: { detail: { type: 'authentication_error', code: 'invalid_api_key', message: 'API key is invalid.', status: 'invalid_api_key' } },
    }));
    const malformed = await failure(
      new ElevenLabsAdapter().validateCredential(config(`${server.origin}/v1`, ELEVENLABS_KEY), new AbortController().signal, http),
    );
    expect(malformed.details.code).toBe('PROVIDER_AUTH_FAILED');
  });

  it('合成时密钥缺权限（text_to_speech）是请求被拒绝，不当作密钥无效', async () => {
    server = await startFakeProviderServer(() => ({ status: 401, json: missingPermission('text_to_speech') }));
    const error = await failure(
      synthesize(new ElevenLabsAdapter(), config(`${server.origin}/v1`, ELEVENLABS_KEY), 'eleven_v3', speech({ voice: 'v' })),
    );
    expect(error.details).toMatchObject({ code: 'PROVIDER_REJECTED', reason: 'missing-permissions', status: 401 });
    expect(error.message).toContain('text_to_speech');
  });
});

/** ElevenLabs 对缺权限的密钥的回答（2026-11-08 实测的错误体）。 */
function missingPermission(permission: string) {
  return {
    detail: {
      type: 'authentication_error',
      code: 'unauthorized',
      message: `The API key you used is missing the permission ${permission} to execute this operation.`,
      status: 'missing_permissions',
    },
  };
}

describe('Google 语音', () => {
  it('Interactions：文本逐字念，风格放进 speech_metadata.style，音色在 speech_config；取 model_output 的 WAV', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const out = await synthesize(
      new GoogleSpeechAdapter(),
      cfg,
      'gemini-3.8-flash-tts',
      speech({ voice: 'Puck', format: 'wav', instructions: ' warm and slow ', language: 'zh-Hans' }),
    );
    expect(out.bytes.equals(wavFixture())).toBe(true);
    expect(out.usage).toEqual({ total_input_tokens: 8, total_output_tokens: 75 });
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/v1beta/interactions' });
    expect(request!.headers['x-goog-api-key']).toBe(GOOGLE_KEY);
    expect(request!.headers['api-revision']).toBeTruthy();
    expect(request!.json).toEqual({
      model: 'gemini-3.8-flash-tts',
      input: [
        {
          type: 'user_input',
          content: [{ type: 'text', text: 'hello', annotations: [{ type: 'speech_metadata', style: 'warm and slow' }] }],
        },
      ],
      response_format: { type: 'audio', mime_type: 'audio/wav' },
      generation_config: { speech_config: [{ voice: 'Puck' }] },
      store: false,
    });

    // 没有风格说明时不带 annotations。
    await synthesize(new GoogleSpeechAdapter(), cfg, 'gemini-3.8-flash-lite-tts', speech({ voice: 'voice_abc123', format: 'wav' }));
    const second = server.requests[1]!.json as { input: Array<{ content: Array<Record<string, unknown>> }> };
    expect(second.input[0]!.content[0]).toEqual({ type: 'text', text: 'hello' });
  });

  it('模型表：30 个预置音色、默认 Kore；只出 WAV；接受风格说明，不接受语速与 seed', () => {
    const models = new GoogleSpeechAdapter().models(config('x', null));
    expect(models.map((m) => m.modelId)).toEqual(['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts']);
    expect(models.find((m) => m.default)?.modelId).toBe('gemini-3.8-flash-tts');
    for (const m of models) {
      expect(m.voices).toHaveLength(30);
      expect(m.defaultVoice).toBe('Kore');
      expect(m.voiceModes).toEqual(['preset', 'custom']);
      expect(m.formats).toEqual(['wav']);
      expect(m).toMatchObject({ acceptsInstructions: true, speedRange: null, acceptsSeed: false, languages: 'any' });
    }
  });

  it('要 mp3 是 PROVIDER_REJECTED，不发请求；返回的不是 WAV、没有音频或交互失败都报错', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const mp3 = await failure(synthesize(new GoogleSpeechAdapter(), config(`${server.origin}/v1beta`, GOOGLE_KEY), 'gemini-3.8-flash-tts', speech({ voice: 'Kore' })));
    expect(mp3.details.code).toBe('PROVIDER_REJECTED');
    expect(server.requests).toHaveLength(0);

    const pcm = { steps: [{ type: 'model_output', content: [{ type: 'audio', data: Buffer.from('raw-pcm').toString('base64'), mime_type: 'audio/l16' }] }] };
    expect(() => parseSpeechInteraction(pcm)).toThrow(/audio\/l16/);
    expect(() => parseSpeechInteraction({ steps: [{ type: 'model_output', content: [{ type: 'text', text: 'no' }] }] })).toThrow(ProviderFailure);
    expect(() => parseSpeechInteraction({ status: 'failed', steps: [] })).toThrow(ProviderFailure);
  });
});

describe('Google 复刻音色', () => {
  let dir: string | undefined;
  afterEach(async () => {
    if (dir) await fs.rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  /** 参考录音是 WAV，授权声明录音是 MP3：两段各自带自己的 mime_type。 */
  async function cloneRequest(
    cfg: AdapterConfig,
    clip: Partial<VoiceCloneConsentClip> | null = {},
    overrides: Partial<VoiceCloneRequest> = {},
  ): Promise<VoiceCloneRequest> {
    dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-gclone-'));
    const reference = path.join(dir, 'reference.wav');
    const consent = path.join(dir, 'consent.mp3');
    await fs.writeFile(reference, wavFixture());
    await fs.writeFile(consent, mp3Fixture());
    return {
      config: cfg,
      name: '我的声音',
      file: reference,
      fileName: 'reference.wav',
      mediaType: 'audio/wav',
      description: null,
      ...(clip ? { consentClip: { file: consent, fileName: 'consent.mp3', mediaType: 'audio/mpeg', language: 'en-US', text: null, ...clip } } : {}),
      signal: new AbortController().signal,
      http,
      ...overrides,
    };
  }

  it('POST /voices：store 为 true，两段录音 base64 内联，授权声明的语言写进 language_code；取响应的 id', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const adapter = new GoogleVoiceCloneAdapter();
    expect(adapter.requiresConsentClip).toBe(true);
    const created = await adapter.createVoiceClone(await cloneRequest(cfg, {}, { description: 'BaoCut 我的声音' }));
    expect(created).toEqual({ voiceId: 'voice_test1' });
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/v1beta/voices' });
    expect(request!.headers['x-goog-api-key']).toBe(GOOGLE_KEY);
    expect(request!.headers['content-type']).toMatch(/application\/json/);
    expect(request!.json).toEqual({
      store: true,
      voice: {
        type: 'replicated',
        display_name: '我的声音',
        description: 'BaoCut 我的声音',
        language_code: 'en-US',
        replicated: {
          source_audio: { mime_type: 'audio/wav', data: wavFixture().toString('base64') },
          consent_audio: { mime_type: 'audio/mpeg', data: mp3Fixture().toString('base64') },
        },
      },
    });

    // 自定义的一句不是官方语言：不给 language_code；没有说明时不给 description。
    await adapter.createVoiceClone(await cloneRequest(cfg, { language: 'custom', text: 'This is my voice.' }));
    const second = server.requests[1]!.json as { voice: Record<string, unknown> };
    expect(second.voice).not.toHaveProperty('language_code');
    expect(second.voice).not.toHaveProperty('description');
  });

  it('没有授权声明录音时不发请求；5xx 不重发；响应没有 id 是协议错误；错误里没有密钥', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const adapter = new GoogleVoiceCloneAdapter();
    const missing = await failure(adapter.createVoiceClone(await cloneRequest(cfg, null)));
    expect(missing.details.code).toBe('VOICE_CONSENT_CLIP_REQUIRED');
    expect(server.requests).toHaveLength(0);

    server.handler = () => ({ status: 503, json: { error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } } });
    const busy = await failure(adapter.createVoiceClone(await cloneRequest(cfg)));
    expect(server.requests).toHaveLength(1);
    expect(busy.message).not.toContain(GOOGLE_KEY);

    server.handler = () => ({ status: 200, json: { type: 'replicated', key: 'voicekey_abc' } });
    const noId = await failure(adapter.createVoiceClone(await cloneRequest(cfg)));
    expect(noId.kind).toBe('protocol');
  });

  it('比 30 秒长的 WAV 只传开头、切在静音处；短的 WAV 与别的格式原样上传', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const adapter = new GoogleVoiceCloneAdapter();
    expect(adapter.sourceSeconds).toEqual({ min: 10, max: 30 });
    const uploaded = (index: number) => {
      const body = server!.requests[index]!.json as { voice: { replicated: { source_audio: { mime_type: string; data: string } } } };
      return { ...body.voice.replicated.source_audio, bytes: Buffer.from(body.voice.replicated.source_audio.data, 'base64') };
    };

    // 48 kHz、45 秒：一直是 440 Hz 的音，只有 28.5–28.8 秒是静音。
    const sampleRate = 48_000;
    const long = wavFixture(45, sampleRate);
    for (let i = 0; i < 45 * sampleRate; i++) {
      const t = i / sampleRate;
      long.writeInt16LE(t >= 28.5 && t < 28.8 ? 0 : Math.round(Math.sin(2 * Math.PI * 440 * t) * 16_000), 44 + i * 2);
    }
    const file = path.join((dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-gclone-'))), 'long.wav');
    await fs.writeFile(file, long);
    await adapter.createVoiceClone(await cloneRequest(cfg, {}, { file, fileName: 'long.wav' }));
    const trimmed = uploaded(0);
    expect(trimmed.mime_type).toBe('audio/wav');
    const wav = inspectWav(trimmed.bytes);
    expect(wav.ok).toBe(true);
    const seconds = wav.ok ? wav.wav.durationSec : 0;
    expect(seconds).toBeGreaterThan(28.5);
    expect(seconds).toBeLessThan(28.8);
    expect(trimmed.bytes.subarray(44).equals(long.subarray(44, trimmed.bytes.length))).toBe(true);

    // 不是 WAV：原样上传（太长时由 Gemini 拒绝）。
    const mp3 = path.join(dir, 'long.mp3');
    await fs.writeFile(mp3, mp3Fixture(3000));
    await adapter.createVoiceClone(await cloneRequest(cfg, {}, { file: mp3, fileName: 'long.mp3', mediaType: 'audio/mpeg' }));
    expect(uploaded(1)).toMatchObject({ mime_type: 'audio/mpeg' });
    expect(uploaded(1).bytes.equals(mp3Fixture(3000))).toBe(true);
  });

  it('被拒时按原因归类：details 带 reason 与 status；音色到上限的 429 不按限速重试；密钥无效仍是认证失败', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const adapter = new GoogleVoiceCloneAdapter();
    const reply = (status: number, grpc: string, message: string, headers: Record<string, string> = {}) => () => ({
      status,
      json: { error: { code: status, message, status: grpc } },
      headers,
    });

    server.handler = reply(400, 'INVALID_ARGUMENT', 'Consent verification failed: the consent audio does not contain the required consent statement.');
    const consent = await failure(adapter.createVoiceClone(await cloneRequest(cfg)));
    expect(consent.kind).toBe('rejected');
    expect(consent.details).toMatchObject({ code: 'PROVIDER_REJECTED', status: 400, reason: 'consent-unrecognized' });
    expect(consent.message).toContain('consent statement');

    server.handler = reply(429, 'RESOURCE_EXHAUSTED', 'You have reached the maximum number of voices (200) for this project.', { 'retry-after': '1' });
    const before = server.requests.length;
    const limit = await failure(adapter.createVoiceClone(await cloneRequest(cfg, {}, { http: { ...http, attempts: 3 } })));
    expect(limit.details).toMatchObject({ code: 'PROVIDER_REJECTED', status: 429, reason: 'voice-limit' });
    expect(server.requests.length - before).toBe(1);

    server.handler = reply(400, 'INVALID_ARGUMENT', 'API key not valid. Please pass a valid API key.');
    const key = await failure(adapter.createVoiceClone(await cloneRequest(cfg)));
    expect(key.details).toMatchObject({ code: 'PROVIDER_AUTH_FAILED', status: 400 });
    expect(key.details).not.toHaveProperty('reason');
    expect(key.message).not.toContain(GOOGLE_KEY);
  });

  it('DELETE /voices/<id>：删掉为 deleted，远端已经没有（404）为 not-found', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    const adapter = new GoogleVoiceCloneAdapter();
    const { voiceId } = await adapter.createVoiceClone(await cloneRequest(cfg));
    const remove = () => adapter.deleteVoiceClone({ config: cfg, voiceId, signal: new AbortController().signal, http });
    await expect(remove()).resolves.toBe('deleted');
    expect(server.requests[1]).toMatchObject({ method: 'DELETE', path: `/v1beta/voices/${voiceId}` });
    expect(server.requests[1]!.headers['x-goog-api-key']).toBe(GOOGLE_KEY);
    await expect(remove()).resolves.toBe('not-found');
  });
});

describe('豆包语音', () => {
  it('X-Api-Key 与资源 ID；mp3 把分片拼起来，结束包的用量原样带回；语速换算成 speech_rate，风格放进 additions', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const cfg = config(`${server.origin}/api/v3`, VOLC_KEY);
    const out = await synthesize(
      new VolcengineSpeechAdapter(),
      cfg,
      'seed-tts-2.0',
      speech({ voice: 'zh_female_vv_uranus_bigtts', speed: 1.5, instructions: '语气欢快些', language: 'ja' }),
    );
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    expect(out.usage).toEqual({ text_words: 5 });
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/api/v3/tts/unidirectional' });
    expect(request!.headers['x-api-key']).toBe(VOLC_KEY);
    expect(request!.headers.authorization).toBeUndefined();
    expect(request!.headers['x-api-resource-id']).toBe('seed-tts-2.0');
    expect(request!.headers['x-api-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    const params = (request!.json as { req_params: Record<string, unknown> }).req_params;
    expect(params).toMatchObject({
      text: 'hello',
      speaker: 'zh_female_vv_uranus_bigtts',
      audio_params: { format: 'mp3', sample_rate: 24000, speech_rate: 50 },
    });
    expect(JSON.parse(params.additions as string)).toEqual({ enable_auto_language_recognition: true, context_texts: ['语气欢快些'] });
  });

  it('WAV：取 24 kHz PCM 自己补头；中英文不开自动识别、没有说明时不带 additions', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const out = await synthesize(
      new VolcengineSpeechAdapter(),
      config(`${server.origin}/api/v3`, VOLC_KEY),
      'seed-tts-2.0',
      speech({ voice: 'en_male_tim_uranus_bigtts', format: 'wav', language: 'en-US' }),
    );
    expect(out.bytes.equals(wavFixture())).toBe(true);
    const params = (server.requests[0]!.json as { req_params: Record<string, unknown> }).req_params;
    expect(params.audio_params).toEqual({ format: 'pcm', sample_rate: 24000 });
    expect(params.additions).toBeUndefined();
  });

  it('密钥不对是 PROVIDER_AUTH_FAILED，密钥不出现在错误里；流里的错误码按分类抛出', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler('another-key'));
    const auth = await failure(
      synthesize(new VolcengineSpeechAdapter(), config(`${server.origin}/api/v3`, VOLC_KEY), 'seed-tts-2.0', speech({ voice: 'x' })),
    );
    expect(auth.details.code).toBe('PROVIDER_AUTH_FAILED');
    expect(JSON.stringify({ message: auth.message, details: auth.details })).not.toContain(VOLC_KEY);

    const stream = (...packets: unknown[]) => packets.map((p) => JSON.stringify(p)).join('');
    const tooLong = (() => {
      try {
        parseSpeechStream(stream({ code: 40402003, message: 'text too long' }));
      } catch (error) {
        return error as ProviderFailure;
      }
      return null;
    })();
    expect(tooLong?.details.code).toBe('INPUT_TOO_LONG');
    expect(() => parseSpeechStream(stream({ code: 45000000, message: 'quota exceeded for types: concurrency' }))).toThrow(ProviderFailure);
    expect(() => parseSpeechStream('{"code":0,"data":"AA"')).toThrow(ProviderFailure);
    // 字符串里的花括号不影响切分；没有 code 的包跳过。
    const ok = parseSpeechStream(stream({ code: 0, data: Buffer.from('a').toString('base64'), message: '{}' }, { sentence: { text: '}' } }, { code: 20000000, message: 'ok' }));
    expect(Buffer.concat(ok.chunks).toString()).toBe('a');
  });

  it('验证密钥：空文本的合成请求，服务端拒绝空文本算通过、401 算失败；列模型只验证不给模型', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const adapter = new VolcengineSpeechAdapter();
    await adapter.validateCredential(config(`${server.origin}/api/v3`, VOLC_KEY), new AbortController().signal, http);
    expect((server.requests[0]!.json as { req_params: { text: string } }).req_params.text).toBe('');
    expect(await adapter.listModels(config(`${server.origin}/api/v3`, VOLC_KEY), new AbortController().signal, http)).toEqual({});
    const bad = await failure(adapter.validateCredential(config(`${server.origin}/api/v3`, 'wrong'), new AbortController().signal, http));
    expect(bad.details.code).toBe('PROVIDER_AUTH_FAILED');
  });
});

describe('豆包语音 3.0', () => {
  const say3 = (cfg: AdapterConfig, overrides: Partial<SpeechParameters> = {}) =>
    synthesize(new VolcengineSpeechAdapter(), cfg, SEED_TTS_3_MODEL_ID, speech({ voice: 'multi_female_tuanzi_v3_uranus_bigtts', ...overrides }));

  it('模型表：2.0 仍是默认，3.0 另列一只，带自己的 3.0 音色与 100 多种语言', () => {
    const models = new VolcengineSpeechAdapter().models(config('x', null));
    expect(models.map((m) => [m.modelId, m.default])).toEqual([
      ['seed-tts-2.0', true],
      [SEED_TTS_3_MODEL_ID, false],
    ]);
    const v3 = models[1]!;
    expect(v3).toMatchObject({
      defaultVoice: 'multi_female_tuanzi_v3_uranus_bigtts',
      voiceModes: ['preset', 'custom'],
      maxInputChars: 5000,
      formats: ['mp3', 'wav'],
      acceptsInstructions: true,
      speedRange: { min: 0.5, max: 2 },
      acceptsSeed: false,
    });
    expect(v3.voices.every((v) => /_v3_uranus_bigtts$/.test(v.voiceId))).toBe(true);
    expect(v3.voices.some((v) => v.voiceId === v3.defaultVoice)).toBe(true);
    expect(v3.languages).toEqual(expect.arrayContaining(['zh', 'yue', 'en', 'ja', 'it', 'hi', 'sw']));
    expect((v3.languages as string[]).length).toBeGreaterThan(100);
  });

  it('请求形状：音色在路径里、X-Api-Key、没有资源 ID；语速与风格放进 voice_settings，语言换成 language_code', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const out = await say3(config(`${server.origin}/api/v3`, VOLC_KEY), { speed: 1.25, instructions: ' 温柔自然 ', language: 'pt-BR' });
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    expect(out.usage).toBeUndefined();
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/api/v3/text-to-speech/multi_female_tuanzi_v3_uranus_bigtts/streaming' });
    expect(request!.headers['x-api-key']).toBe(VOLC_KEY);
    expect(request!.headers['x-api-resource-id']).toBeUndefined();
    expect(request!.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(request!.json).toEqual({
      text: 'hello',
      model_id: 'doubao-seed-tts-3.0',
      language_code: 'pt-BR',
      output_format: { format: 'mp3', sample_rate: 24000 },
      voice_settings: { speed: 1.25, instructions: ['温柔自然'] },
    });
  });

  it('WAV：取 24 kHz PCM 自己补头；没有语言、语速与风格时不带这几项', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const out = await say3(config(`${server.origin}/api/v3`, VOLC_KEY), { format: 'wav' });
    expect(out.bytes.equals(wavFixture())).toBe(true);
    expect(server.requests[0]!.json).toEqual({ text: 'hello', model_id: 'doubao-seed-tts-3.0', output_format: { format: 'pcm', sample_rate: 24000 } });
  });

  it('基址：账号用豆包语音的默认基址时换成 3.0 的域名，改写过的端点照用', () => {
    expect(seedTts3BaseUrl(VOLCENGINE_SPEECH_DEFAULT_BASE_URL, VOLCENGINE_SPEECH_DEFAULT_BASE_URL)).toBe(SEED_TTS_3_DEFAULT_BASE_URL);
    expect(SEED_TTS_3_DEFAULT_BASE_URL).toBe('https://voice.cn-beijing.volces.com/api/v3');
    expect(seedTts3BaseUrl('https://proxy.example/api/v3', VOLCENGINE_SPEECH_DEFAULT_BASE_URL)).toBe('https://proxy.example/api/v3');
  });

  it('language_code：带地区的三种原样、其余取主语言，别名换成文档的写法，列表外的不发', () => {
    expect(seedTts3Language(null)).toBeNull();
    expect(seedTts3Language('zh-Hans')).toBe('zh');
    expect(seedTts3Language('en-GB')).toBe('en-GB');
    expect(seedTts3Language('en-US')).toBe('en');
    expect(seedTts3Language('es-MX')).toBe('es-MX');
    expect(seedTts3Language('pt-br')).toBe('pt-BR');
    expect(seedTts3Language('yue-Hant-HK')).toBe('yue');
    expect(seedTts3Language('or')).toBe('ory');
    expect(seedTts3Language('nb-NO')).toBe('no');
    expect(seedTts3Language('tlh')).toBeNull();
  });

  it('错误：密钥不对是 PROVIDER_AUTH_FAILED 且不带密钥；2.0 的音色被拒；没开通 3.0 不算密钥不对；错误码按分类', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler('another-key'));
    const auth = await failure(say3(config(`${server.origin}/api/v3`, VOLC_KEY)));
    expect(auth.details.code).toBe('PROVIDER_AUTH_FAILED');
    expect(JSON.stringify({ message: auth.message, details: auth.details })).not.toContain(VOLC_KEY);
    await server.close();

    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY));
    const oldVoice = await failure(say3(config(`${server.origin}/api/v3`, VOLC_KEY), { voice: 'zh_female_vv_uranus_bigtts' }));
    expect(oldVoice.details.code).toBe('PROVIDER_REJECTED');
    expect(oldVoice.message).toContain('only Seed TTS 3.0 voices');
    await server.close();

    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY, ['2.0']));
    expect((await failure(say3(config(`${server.origin}/api/v3`, VOLC_KEY)))).details.code).toBe('PROVIDER_REJECTED');

    const body = (code: string) => JSON.stringify({ event: 'error', error: { type: 'x', code, message: 'm' } });
    expect(classifySeedTts3(402, body('insufficient_credits'))).toEqual({ code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' });
    expect(classifySeedTts3(429, body('concurrent_limit_exceeded'))).toBe('PROVIDER_QUOTA_EXCEEDED');
    expect(classifySeedTts3(400, body('text_too_long'))).toBe('INPUT_TOO_LONG');
    expect(classifySeedTts3(403, body('voice_access_denied'))).toBe('PROVIDER_REJECTED');
    expect(classifySeedTts3(403, body('forbidden'))).toBe('PROVIDER_AUTH_FAILED');
    expect(classifySeedTts3(400, 'not json')).toBeNull();
  });

  it('JSONL：按行拼音频，ready 与字幕不管；没有 final 或没有音频是协议错误，流里的 error 按分类抛出', () => {
    const lines = (...events: unknown[]) => events.map((e) => JSON.stringify(e)).join('\n');
    const a = Buffer.from('ab').toString('base64');
    const b = Buffer.from('cd').toString('base64');
    const final = { event: 'final', is_final: true, reason: 'TTS_STREAM_FINAL_REASON_CLOSED' };
    const ok = parseSeedTts3Stream(lines({ event: 'ready', session_id: 's' }, { event: 'audio', audio: a }, { event: 'alignment', text: '}', words: [] }, { event: 'audio', audio: b }, final));
    expect(Buffer.concat(ok).toString()).toBe('abcd');
    expect(() => parseSeedTts3Stream(lines({ event: 'audio', audio: a }))).toThrow(ProviderFailure);
    expect(() => parseSeedTts3Stream(lines(final))).toThrow(ProviderFailure);
    expect(() => parseSeedTts3Stream('{"event":"audio"')).toThrow(ProviderFailure);
    const tooLong = (() => {
      try {
        parseSeedTts3Stream(lines({ event: 'audio', audio: a }, { event: 'error', error: { code: 'text_too_long', message: 'too long' } }));
      } catch (error) {
        return error as ProviderFailure;
      }
      return null;
    })();
    expect(tooLong?.details.code).toBe('INPUT_TOO_LONG');
  });

  it('验证密钥：只开通了 3.0 的密钥在 2.0 那边是 403，再问 3.0 被拒空文本算通过；两边都说认证失败才算不对', async () => {
    server = await startFakeProviderServer(fakeVolcengineSpeechHandler(VOLC_KEY, ['3.0']));
    const adapter = new VolcengineSpeechAdapter();
    await adapter.validateCredential(config(`${server.origin}/api/v3`, VOLC_KEY), new AbortController().signal, http);
    expect(server.requests.map((r) => r.path)).toEqual([
      '/api/v3/tts/unidirectional',
      '/api/v3/text-to-speech/multi_female_tuanzi_v3_uranus_bigtts/streaming',
    ]);
    expect(server.requests[1]!.json).toEqual({ text: '', model_id: 'doubao-seed-tts-3.0' });
    const bad = await failure(adapter.validateCredential(config(`${server.origin}/api/v3`, 'wrong'), new AbortController().signal, http));
    expect(bad.details.code).toBe('PROVIDER_AUTH_FAILED');
  });
});

describe('火山方舟 Seed Audio', () => {
  let dir: string | undefined;
  let outputs: FakeProviderServer | undefined;
  afterEach(async () => {
    await outputs?.close();
    outputs = undefined;
    if (dir) await fs.rm(dir, { recursive: true, force: true });
    dir = undefined;
  });

  const ark = () => config(`${server!.origin}/api/v3`, VOLC_KEY);
  const say = (overrides: Partial<SpeechParameters> = {}, cfg = ark()) =>
    synthesize(new SeedAudioSpeechAdapter(), cfg, SEED_AUDIO_MODEL_ID, speech({ voice: 'zh_female_vv_uranus_bigtts', ...overrides }));

  async function voiceRequest(overrides: Partial<VoiceCloneRequest> = {}): Promise<VoiceCloneRequest> {
    dir ??= await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-ark-voice-'));
    const reference = path.join(dir, 'reference.wav');
    await fs.writeFile(reference, wavFixture());
    return {
      config: ark(),
      name: '我的声音',
      file: reference,
      fileName: 'reference.wav',
      mediaType: 'audio/wav',
      description: null,
      signal: new AbortController().signal,
      http,
      ...overrides,
    };
  }

  it('模型表：一只模型，预置音色沿用豆包语音 2.0，mp3 / wav，接受语气说明与 0.5–2 倍语速，不接受 seed', () => {
    const models = new SeedAudioSpeechAdapter().models(config('x', null));
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      modelId: 'doubao-seed-audio-1-5-261128',
      default: true,
      voiceModes: ['preset', 'custom'],
      formats: ['mp3', 'wav'],
      defaultFormat: 'mp3',
      acceptsInstructions: true,
      speedRange: { min: 0.5, max: 2 },
      acceptsSeed: false,
      cost: 'unknown',
    });
    expect(models[0]!.voices).toEqual(new VolcengineSpeechAdapter().models(config('x', null))[0]!.voices);
    expect(models[0]!.voices.some((v) => v.voiceId === models[0]!.defaultVoice)).toBe(true);
  });

  it('请求形状：Bearer、参考音色加一条提示词、不加水印；结果按地址取回，同源才带密钥', async () => {
    server = await startFakeProviderServer(fakeArkAudioHandler(VOLC_KEY));
    const out = await say();
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    expect(out.usage).toEqual({ duration_ms: 1500 });
    const [request, download] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/api/v3/contents/generations' });
    expect(request!.headers.authorization).toBe(`Bearer ${VOLC_KEY}`);
    expect(request!.json).toEqual({
      model: 'doubao-seed-audio-1-5-261128',
      content: [
        { type: 'audio_url', audio_url: { url: 'speaker://zh_female_vv_uranus_bigtts' }, role: 'reference_audio' },
        { type: 'text', text: seedAudioPrompt({ text: 'hello', language: null, instructions: null }) },
      ],
      output_format: 'mp3',
      watermark: false,
    });
    expect(download).toMatchObject({ method: 'GET', path: '/outputs/1.mp3?X-Tos-Signature=signed' });
    expect(download!.headers.authorization).toBe(`Bearer ${VOLC_KEY}`);
  });

  it('下载地址在别的源（对象存储）时不带密钥', async () => {
    outputs = await startFakeProviderServer(() => audioReply('wav'));
    server = await startFakeProviderServer(fakeArkAudioHandler(VOLC_KEY, { outputOrigin: outputs.origin }));
    const out = await say({ format: 'wav' });
    expect(out.bytes.equals(wavFixture())).toBe(true);
    expect(outputs.requests).toHaveLength(1);
    expect(outputs.requests[0]!.headers.authorization).toBeUndefined();
  });

  it('语速换算成 speech_rate；语言与语气说明写进提示词；音色文件用 file://', async () => {
    server = await startFakeProviderServer(fakeArkAudioHandler(VOLC_KEY));
    await say({ voice: 'file-v-abc', speed: 1.5, language: 'ja', instructions: 'cheerful', text: 'say “hi”' });
    await say({ speed: 0.5, format: 'wav' });
    const [first, , second] = server.requests.map((r) => r.json as { content: Array<Record<string, unknown>>; audio_config?: unknown });
    expect(first!.audio_config).toEqual({ speech_rate: 50 });
    expect(second!.audio_config).toEqual({ speech_rate: -50 });
    expect(first!.content[0]).toEqual({ type: 'audio_url', audio_url: { url: 'file://file-v-abc' }, role: 'reference_audio' });
    const prompt = first!.content[1]!.text as string;
    expect(prompt).toContain('@音频1');
    expect(prompt).toContain('Language of the line: ja.');
    expect(prompt).toContain('Direction: cheerful');
    expect(prompt.endsWith('Line: “say "hi"”')).toBe(true);
  });

  it('音色写法：音色文件 file://，别的 speaker://，完整地址原样', () => {
    expect(seedAudioVoiceUrl('zh_male_x')).toBe('speaker://zh_male_x');
    expect(seedAudioVoiceUrl('file-v-1')).toBe('file://file-v-1');
    expect(seedAudioVoiceUrl('file://file-v-2')).toBe('file://file-v-2');
    expect(seedAudioVoiceUrl('speaker://s')).toBe('speaker://s');
  });

  it('错误分类：密钥不对、没开通模型、内容审核；响应体里的 error；密钥不出现在错误里', async () => {
    server = await startFakeProviderServer(fakeArkAudioHandler('another-key'));
    const auth = await failure(say());
    expect(auth.details.code).toBe('PROVIDER_AUTH_FAILED');
    expect(JSON.stringify({ message: auth.message, details: auth.details })).not.toContain(VOLC_KEY);

    server.handler = () => ({ status: 404, json: { error: { code: 'ModelNotOpen', message: 'activate the model first' } } });
    const closed = await failure(say());
    expect(closed.details.code).toBe('PROVIDER_REJECTED');
    expect(closed.message).toContain('activate the model first');

    server.handler = () => ({ status: 400, json: { error: { code: 'InputTextSensitiveContentDetected', message: 'blocked' } } });
    expect((await failure(say())).details).toMatchObject({ code: 'PROVIDER_REJECTED', reason: 'content-filter' });

    server.handler = () => ({ status: 200, json: { error: { code: 'OutputAudioSensitiveContentDetected', message: `no ${VOLC_KEY}` } } });
    const inBody = await failure(say());
    expect(inBody.details).toMatchObject({ code: 'PROVIDER_REJECTED', reason: 'content-filter' });
    expect(inBody.message).not.toContain(VOLC_KEY);
  });

  it('没有地址、地址不是 http(s)、地址回的不是音频或是空的：协议错误', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, json: { id: 'x', content: {} } }));
    expect((await failure(say())).kind).toBe('protocol');
    server.handler = () => ({ status: 200, json: { content: { audios: [{ url: 'file:///etc/hosts' }] } } });
    expect((await failure(say())).kind).toBe('protocol');
    expect(server.requests).toHaveLength(2);

    const reply = (output: { status: number; text?: string; bytes?: Buffer; headers?: Record<string, string> }) => {
      server!.handler = (request, s) =>
        request.method === 'GET' ? output : { status: 200, json: { content: { audios: [{ url: `${s.origin}/outputs/1.mp3` }] } } };
    };
    reply({ status: 200, text: '<html></html>', headers: { 'content-type': 'text/html' } });
    expect((await failure(say())).kind).toBe('protocol');
    reply({ status: 200, bytes: Buffer.alloc(0), headers: { 'content-type': 'audio/mpeg' } });
    expect((await failure(say())).kind).toBe('protocol');
  });

  it('参考音色：multipart 传一次，预处理完才返回文件 ID；删除后再删是 not-found', async () => {
    server = await startFakeProviderServer(fakeArkAudioHandler(VOLC_KEY, { fileStatuses: ['processing', 'processing', 'active'] }));
    const adapter = new SeedAudioVoiceAdapter();
    expect(adapter.sourceSeconds).toEqual({ min: 2, max: 30 });
    await expect(adapter.createVoiceClone(await voiceRequest())).resolves.toEqual({ voiceId: 'file-v-test1' });
    expect(server.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /api/v3/files',
      'GET /api/v3/files/file-v-test1',
      'GET /api/v3/files/file-v-test1',
    ]);
    const [upload] = server.requests;
    expect(upload!.headers.authorization).toBe(`Bearer ${VOLC_KEY}`);
    expect(upload!.fields).toEqual({ purpose: ['voice'], model: [SEED_AUDIO_MODEL_ID], expire_at: ['-1'], description: ['我的声音'] });
    expect(upload!.file).toEqual({ name: 'reference.wav', type: 'audio/wav', size: wavFixture().length });

    const remove = () => adapter.deleteVoiceClone({ config: ark(), voiceId: 'file-v-test1', signal: new AbortController().signal, http });
    await expect(remove()).resolves.toBe('deleted');
    expect(server.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/v3/files/file-v-test1' });
    await expect(remove()).resolves.toBe('not-found');
  });

  it('预处理失败：把传上去的文件删掉；上传遇到 5xx 不重发', async () => {
    server = await startFakeProviderServer(fakeArkAudioHandler(VOLC_KEY, { fileStatuses: ['processing', 'failed'] }));
    const failed = await failure(new SeedAudioVoiceAdapter().createVoiceClone(await voiceRequest()));
    expect(failed.details.code).toBe('PROVIDER_REJECTED');
    expect(failed.message).toContain('failed');
    expect(server.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/api/v3/files/file-v-test1' });

    server.requests.length = 0;
    server.handler = () => ({ status: 500, json: { error: { code: 'InternalServiceError' } } });
    const down = await failure(new SeedAudioVoiceAdapter().createVoiceClone(await voiceRequest({ http: { ...http, attempts: 3 } })));
    expect(down.details.code).toBe('PROVIDER_UNAVAILABLE');
    expect(server.requests).toHaveLength(1);
  });

  it('方舟这一家：列出语音合成与参考音色；方舟的模型列表里没有 Seed Audio，刷新后它仍然可用', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-ark-src-'));
    try {
      server = await startFakeProviderServer(() => ({ status: 200, json: { data: [{ id: 'doubao-seed-2-1-pro-260915' }] } }));
      const store = await ModelServiceStore.open(
        { modelServicesFile: path.join(tmp, 'model-services.json') },
        new FileCredentialStore(path.join(tmp, 'model-credentials.json')),
      );
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }), http });
      await source.configure({ providerId: 'volcengine', enabled: true, endpoint: `${server.origin}/api/v3`, credential: VOLC_KEY });
      expect((await source.refresh('volcengine')).ok).toBe(true);
      const view = (await source.describe('volcengine', 'view'))!;
      expect(view.capabilities.synthesizeSpeech!.models.map((m) => [m.modelId, m.available ?? true])).toEqual([[SEED_AUDIO_MODEL_ID, true]]);
      expect(view.capabilities.synthesizeSpeech!.voiceClone).toEqual({ requiresConsentClip: false, sourceSeconds: { min: 2, max: 30 } });
      expect(view.capabilities.generateText!.models.find((m) => m.modelId === 'doubao-seed-2-1-lite-260915')!.available).toBe(false);
      expect(source.generator('volcengine', 'synthesizeSpeech')).not.toBeNull();
      expect(source.voiceCloner('volcengine')).not.toBeNull();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('Google 图片', () => {
  it('尺寸换成宽高比与分辨率；一张一次请求；取 model_output 的图片，不取 thought 的中间图', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const progress: number[] = [];
    const out = await generate(
      new GoogleImageAdapter(),
      config(`${server.origin}/v1beta`, GOOGLE_KEY),
      'gemini-3-pro-image',
      image({ size: '2752x1536', count: 2, format: 'jpeg' }),
      progress,
    );
    expect(out.images.map((b) => b.equals(pngFixture()))).toEqual([true, true]);
    expect(progress).toEqual([1, 2]);
    expect(server.requests).toHaveLength(2);
    expect(server.requests[0]!.headers['x-goog-api-key']).toBe(GOOGLE_KEY);
    expect(server.requests[0]!.headers['api-revision']).toBe('2026-05-20');
    expect(server.requests[0]!.json).toEqual({
      model: 'gemini-3-pro-image',
      input: [{ type: 'text', text: 'a fox' }],
      response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '16:9', image_size: '2K' },
    });
  });

  it('参考图接在提示词后面内联成 image 块；每次请求都带上', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const ref = { bytes: pngFixture(4, 4, 0), mediaType: 'image/png' as const, name: 'a.png' };
    await generate(new GoogleImageAdapter(), config(`${server.origin}/v1beta`, GOOGLE_KEY), 'gemini-3.1-flash-image', image({ count: 2 }), [], [ref]);
    expect(server.requests).toHaveLength(2);
    for (const request of server.requests) {
      expect((request.json as { input: unknown }).input).toEqual([
        { type: 'text', text: 'a fox' },
        { type: 'image', mime_type: 'image/png', data: pngFixture(4, 4, 0).toString('base64') },
      ]);
    }
    const models = new GoogleImageAdapter().models(config('x', null));
    expect(models.find((m) => m.modelId === 'gemini-3.1-flash-image')!.referenceImages).toMatchObject({ max: 14, edit: false });
    expect(models.every((m) => m.img2img === null)).toBe(true);
  });

  it('不给尺寸时不发宽高比；2.5 只发宽高比', async () => {
    server = await startFakeProviderServer(fakeGoogleHandler());
    const cfg = config(`${server.origin}/v1beta`, GOOGLE_KEY);
    await generate(new GoogleImageAdapter(), cfg, 'gemini-3.1-flash-image', image());
    expect((server.requests[0]!.json as { response_format: unknown }).response_format).toEqual({ type: 'image', mime_type: 'image/png' });
    await generate(new GoogleImageAdapter(), cfg, 'gemini-2.5-flash-image', image({ size: '1344x768' }));
    expect((server.requests[1]!.json as { response_format: unknown }).response_format).toEqual({
      type: 'image',
      mime_type: 'image/png',
      aspect_ratio: '16:9',
    });
  });

  it('只回文字是被拒绝；媒体类型不符是协议错误；失败的交互是被拒绝', () => {
    const textOnly = { status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I cannot draw that.' }] }] };
    expect(() => parseImageInteraction(textOnly, 'png')).toThrow(/I cannot draw that/);
    const wrongType = { steps: [{ type: 'model_output', content: [{ type: 'image', data: 'AAAA', mime_type: 'image/jpeg' }] }] };
    expect(() => parseImageInteraction(wrongType, 'png')).toThrow(ProviderFailure);
    expect(() => parseImageInteraction({ status: 'failed', steps: [] }, 'png')).toThrow(/failed/);
  });

  it('模型表：尺寸各不相同（每个尺寸只对应一种写法），默认 3.1 Flash Image，最多 4 张', () => {
    for (const model of new GoogleImageAdapter().models(config('x', null))) {
      expect(new Set(model.sizes).size).toBe(model.sizes.length);
      expect(model.aspectRatios.every((a) => model.sizes.includes(a.size))).toBe(true);
      expect(model).toMatchObject({ maxCount: 4, defaultSize: null, acceptsSeed: false, formats: ['png', 'jpeg'] });
    }
    const flash = new GoogleImageAdapter().models(config('x', null)).find((m) => m.default)!;
    expect(flash.modelId).toBe('gemini-3.1-flash-image');
    expect(flash.aspectRatios).toHaveLength(14);
    expect(flash.sizes).toHaveLength(56);
  });

  it('尺寸档：3.x 每个宽高比列 1K/2K/4K 里模型有的几档（512 不进界面），每档的尺寸都在 sizes 里；2.5 不分档', () => {
    const models = new GoogleImageAdapter().models(config('x', null));
    const byId = (id: string) => models.find((m) => m.modelId === id)!;
    const tiersOf = (id: string, ratio: string) => byId(id).aspectRatios.find((a) => a.ratio === ratio)!.tiers;
    expect(tiersOf('gemini-3.1-flash-image', '16:9')).toEqual([
      { tier: '1K', size: '1376x768' },
      { tier: '2K', size: '2752x1536' },
      { tier: '4K', size: '5504x3072' },
    ]);
    expect(tiersOf('gemini-3-pro-image', '1:1')!.map((t) => t.tier)).toEqual(['1K', '2K', '4K']);
    expect(tiersOf('gemini-3.1-flash-lite-image', '1:1')).toEqual([{ tier: '1K', size: '1024x1024' }]);
    expect(tiersOf('gemini-2.5-flash-image', '1:1')).toBeUndefined();
    for (const model of models) {
      for (const a of model.aspectRatios) {
        if (a.tiers) expect(a.tiers.map((t) => t.size)).toContain(a.size);
        for (const t of a.tiers ?? []) expect(model.sizes).toContain(t.size);
      }
    }
  });
});

describe('OpenAI 兼容端点', () => {
  const declared: AdapterConfig['declared'] = [
    { modelId: 'whisper', capability: 'transcribe' },
    { modelId: 'kokoro', capability: 'synthesizeSpeech', voices: ['af_bella', 'am_adam'], maxInputChars: 1000, formats: ['wav', 'mp3'] },
    { modelId: 'sdxl', capability: 'generateImage', sizes: ['512x512'], maxCount: 2 },
  ];

  it('按声明的能力分开列模型，补上保守的默认值', () => {
    const cfg = config('x', null, declared);
    expect(new CompatibleSpeechAdapter(() => '本机').models(cfg)).toEqual([
      expect.objectContaining({
        modelId: 'kokoro',
        default: true,
        declared: true,
        defaultVoice: 'af_bella',
        voiceModes: ['preset', 'custom'],
        maxInputChars: 1000,
        formats: ['wav', 'mp3'],
        defaultFormat: 'wav',
      }),
    ]);
    expect(new CompatibleImageAdapter(() => '本机').models(cfg)).toEqual([
      expect.objectContaining({ modelId: 'sdxl', defaultSize: '512x512', maxCount: 2, maxPromptChars: 4000, formats: ['png'] }),
    ]);
  });

  it('不带密钥时不发 Authorization；图片省略格式提示，任意音色原样传', async () => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const cfg = config(`${server.origin}/v1`, null, declared);
    await synthesize(new CompatibleSpeechAdapter(() => '本机'), cfg, 'kokoro', speech({ voice: 'zf_xiaobei', format: 'wav' }));
    expect(server.requests[0]!.headers.authorization).toBeUndefined();
    expect(server.requests[0]!.json).toMatchObject({ model: 'kokoro', voice: 'zf_xiaobei', response_format: 'wav' });
    await generate(new CompatibleImageAdapter(() => '本机'), cfg, 'sdxl', image({ size: '512x512' }));
    expect(server.requests[1]!.json).toEqual({
      model: 'sdxl',
      prompt: 'a fox',
      size: '512x512',
    });
  });
});

describe('OpenAI-compatible image requests with strict optional fields', () => {
  it.each(['base64', 'url'] as const)('generates through OnlineGenerator when the endpoint rejects format hints (%s)', async (responseKind) => {
    const bytes = pngFixture(16, 9, 0);
    server = await startFakeProviderServer((req, srv) => {
      if (req.method === 'GET' && req.path === '/files/result.png') {
        return { status: 200, bytes, headers: { 'content-type': 'image/png' } };
      }
      if (req.method !== 'POST' || req.path !== '/v1/images/generations') return { status: 404 };
      const body = req.json as Record<string, unknown>;
      const extra = Object.keys(body).filter((key) => !['model', 'prompt', 'size'].includes(key));
      if (extra.length) return { status: 400, json: { error: { message: `Unsupported fields: ${extra.join(', ')}` } } };
      const item = responseKind === 'base64' ? { b64_json: bytes.toString('base64') } : { url: `${srv.origin}/files/result.png` };
      return { status: 200, json: { data: [item] } };
    });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-compatible-image-'));
    const store = await ModelServiceStore.open(
      { modelServicesFile: path.join(dir, 'model-services.json') },
      new FileCredentialStore(path.join(dir, 'model-credentials.json')),
    );
    try {
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }), http });
      await source.configure({
        providerId: 'custom:strict-image',
        label: 'Strict Image',
        enabled: true,
        endpoint: `${server.origin}/v1`,
        credential: OPENAI_KEY,
        verify: false,
        models: [{ modelId: 'agnes-image-2.5-flash', capability: 'generateImage', sizes: ['1024x768'] }],
      });
      expect(server.requests).toHaveLength(0);
      const generator = source.generator('custom:strict-image', 'generateImage')!;
      const progress: number[] = [];
      const attempt = await generator.generate({
        jobId: 'job_strict', attempt: 1, providerId: generator.id, modelId: 'agnes-image-2.5-flash',
        parameters: image({ prompt: 'a paper crane on a wooden desk', size: '1024x768' }), staging: dir,
      }, { generating: () => {}, progress: (done) => progress.push(done) }, new AbortController().signal);
      expect(attempt).toMatchObject({ outcome: 'completed', outputs: [{ path: 'output-1.png', mediaType: 'image/png' }] });
      expect((await fs.readFile(path.join(dir, 'output-1.png'))).equals(bytes)).toBe(true);
      expect(progress).toEqual([1]);
      expect(server.requests[0]).toMatchObject({ method: 'POST', path: '/v1/images/generations', json: {
        model: 'agnes-image-2.5-flash', prompt: 'a paper crane on a wooden desk', size: '1024x768',
      } });
      expect(server.requests[0]!.headers.authorization).toBe(`Bearer ${OPENAI_KEY}`);
      expect(server.requests).toHaveLength(responseKind === 'url' ? 2 : 1);
    } finally {
      await store.flush();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('sends n only for explicitly requested batches and omits an absent size', async () => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const cfg = config(`${server.origin}/v1`, null, [{ modelId: 'sdxl', capability: 'generateImage', maxCount: 2 }]);
    const out = await generate(new CompatibleImageAdapter(() => 'Custom'), cfg, 'sdxl', image({ count: 2 }));
    expect(out.images).toHaveLength(2);
    expect(server.requests[0]!.json).toEqual({ model: 'sdxl', prompt: 'a fox', n: 2 });
  });

  it('verifies and generates against the base when a full operation URL was pasted, using the documented Agnes shapes', async () => {
    const bytes = pngFixture(16, 9, 0);
    server = await startFakeProviderServer((req, srv) => {
      if (req.method === 'GET' && req.path === '/v1/models') return { status: 200, json: { data: [] } };
      if (req.method === 'GET' && req.path === '/files/result.png') {
        return { status: 200, bytes, headers: { 'content-type': 'image/png' } };
      }
      if (req.method !== 'POST' || req.path !== '/v1/images/generations') return { status: 404 };
      return {
        status: 200,
        json: { created: 1780000000, data: [{ url: `${srv.origin}/files/result.png`, b64_json: null, revised_prompt: null }] },
      };
    });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-compatible-image-'));
    const store = await ModelServiceStore.open(
      { modelServicesFile: path.join(dir, 'model-services.json') },
      new FileCredentialStore(path.join(dir, 'model-credentials.json')),
    );
    try {
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }), http });
      const declaredModel = { modelId: 'agnes-image-2.5-flash', capability: 'generateImage' } as const;
      await source.configure({
        providerId: 'custom:agnes',
        label: 'Agnes',
        enabled: true,
        endpoint: `${server.origin}/v1/images/generations/`,
        credential: OPENAI_KEY,
        verify: true,
        models: [declaredModel],
      });
      expect(server.requests.map((req) => req.path)).toEqual(['/v1/models']);
      const generator = source.generator('custom:agnes', 'generateImage')!;
      const attempt = await generator.generate({
        jobId: 'job_agnes', attempt: 1, providerId: generator.id, modelId: declaredModel.modelId,
        parameters: image({ prompt: 'a paper crane', size: declaredImageInfo(declaredModel, true).defaultSize }), staging: dir,
      }, { generating: () => {}, progress: () => {} }, new AbortController().signal);
      expect(attempt).toMatchObject({ outcome: 'completed', outputs: [{ path: 'output-1.png', mediaType: 'image/png' }] });
      expect((await fs.readFile(path.join(dir, 'output-1.png'))).equals(bytes)).toBe(true);
      expect(server.requests[1]).toMatchObject({ method: 'POST', path: '/v1/images/generations' });
      expect(server.requests[1]!.json).toEqual({ model: declaredModel.modelId, prompt: 'a paper crane', size: '1024x1024' });
    } finally {
      await store.flush();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('OpenAI-compatible image output format', () => {
  async function generateWith(providerId: string, bytes: Buffer, declared: AdapterConfig['declared']) {
    server = await startFakeProviderServer(() => ({ status: 200, json: { data: [{ b64_json: bytes.toString('base64') }] } }));
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-image-format-'));
    try {
      const custom = providerId.startsWith('custom:');
      const adapter = custom ? new CompatibleImageAdapter(() => 'Custom') : new OpenAiImageAdapter();
      const generator = new OnlineGenerator({
        providerId,
        label: () => 'Test',
        speech: null,
        image: adapter,
        config: async () => ({ ...config(`${server!.origin}/v1`, OPENAI_KEY, declared), providerId }),
        http,
      });
      const modelId = adapter.models(config(`${server.origin}/v1`, OPENAI_KEY, declared))[0]!.modelId;
      const attempt = await generator.generate(
        { jobId: 'job_format', attempt: 1, providerId, modelId, parameters: image({ size: null }), staging: dir },
        { generating: () => {}, progress: () => {} },
        new AbortController().signal,
      );
      const files = await fs.readdir(dir);
      return { attempt, files };
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
  const declared: AdapterConfig['declared'] = [{ modelId: 'sdxl', capability: 'generateImage' }];

  it.each([
    ['jpeg', jpegFixture(), 'output-1.jpg', 'image/jpeg'],
    ['webp', Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1'), 'output-1.webp', 'image/webp'],
    ['png', pngFixture(), 'output-1.png', 'image/png'],
  ] as const)('writes a compatible %s response under the format it actually returned', async (_name, bytes, file, mediaType) => {
    const { attempt, files } = await generateWith('custom:any', bytes, declared);
    expect(attempt).toMatchObject({ outcome: 'completed', formatAsReturned: true, outputs: [{ path: file, mediaType }] });
    expect(files).toEqual([file]);
  });

  it('leaves an unrecognized compatible response on the requested format for validation to reject', async () => {
    const { attempt } = await generateWith('custom:any', Buffer.from('GIF89a-not-accepted'), declared);
    expect(attempt).toMatchObject({ outputs: [{ path: 'output-1.png', mediaType: 'image/png' }] });
  });

  it('keeps official OpenAI requests held to the format they asked for', async () => {
    const { attempt } = await generateWith('openai', jpegFixture(), []);
    expect(attempt).toMatchObject({ outcome: 'completed', outputs: [{ path: 'output-1.png', mediaType: 'image/png' }] });
    expect(attempt).not.toHaveProperty('formatAsReturned');
  });
});

describe('OpenAI 兼容端点：只给图片地址', () => {
  const declared: AdapterConfig['declared'] = [{ modelId: 'sdxl', capability: 'generateImage', sizes: ['512x512'], maxCount: 2 }];
  const KEY = 'sk-compat-ONLY-FOR-TESTS-0123456789abcdef';
  let other: FakeProviderServer | undefined;
  afterEach(async () => {
    await other?.close();
    other = undefined;
  });

  it('同源地址带密钥下载，跨源地址不带密钥；data: 地址就地解码', async () => {
    other = await startFakeProviderServer(() => ({ status: 200, bytes: pngFixture(16, 9, 1), headers: { 'content-type': 'image/png' } }));
    server = await startFakeProviderServer((req, srv) => {
      if (req.path.startsWith('/files/')) return { status: 200, bytes: pngFixture(16, 9, 0), headers: { 'content-type': 'image/png' } };
      return {
        status: 200,
        json: {
          data: [
            { url: `${srv.origin}/files/a.png` },
            { url: `${other!.origin}/cdn/b.png?sig=1` },
            { url: `data:image/png;base64,${pngFixture(16, 9, 2).toString('base64')}` },
          ],
        },
      };
    });
    const progress: number[] = [];
    const out = await generate(
      new CompatibleImageAdapter(() => '本机'),
      config(`${server.origin}/v1`, KEY, [{ ...declared[0]!, maxCount: 3 }]),
      'sdxl',
      image({ count: 3, size: '512x512' }),
      progress,
    );
    expect(out.images.map((b, i) => b.equals(pngFixture(16, 9, i)))).toEqual([true, true, true]);
    expect(progress).toEqual([3]);
    expect(server.requests[1]!).toMatchObject({ method: 'GET', path: '/files/a.png' });
    expect(server.requests[1]!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(other.requests).toHaveLength(1);
    expect(other.requests[0]!).toMatchObject({ method: 'GET', path: '/cdn/b.png?sig=1' });
    expect(other.requests[0]!.headers.authorization).toBeUndefined();
  });

  it('地址回来的是网页或 JSON、地址不是 http(s)、既没有 b64_json 也没有地址：协议错误', async () => {
    server = await startFakeProviderServer((req, srv) =>
      req.path.startsWith('/files/')
        ? { status: 200, text: '<html>login</html>', headers: { 'content-type': 'text/html; charset=utf-8' } }
        : { status: 200, json: { data: [{ url: `${srv.origin}/files/a.png` }] } },
    );
    const cfg = config(`${server.origin}/v1`, null, declared);
    const run = () => generate(new CompatibleImageAdapter(() => '本机'), cfg, 'sdxl', image({ size: '512x512' }));
    expect(await failure(run())).toMatchObject({ kind: 'protocol', message: expect.stringContaining('text/html') });
    for (const item of [{ url: 'file:///etc/passwd' }, { url: 'not a url' }, {}]) {
      server.handler = () => ({ status: 200, json: { data: [item] } });
      expect((await failure(run())).kind).toBe('protocol');
    }
    expect(server.requests.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  it('张数不对时不去下载', async () => {
    server = await startFakeProviderServer((_req, srv) => ({ status: 200, json: { data: [{ url: `${srv.origin}/files/a.png` }] } }));
    const cfg = config(`${server.origin}/v1`, null, declared);
    expect((await failure(generate(new CompatibleImageAdapter(() => '本机'), cfg, 'sdxl', image({ count: 2, size: '512x512' })))).kind).toBe(
      'protocol',
    );
    expect(server.requests).toHaveLength(1);
  });
});

describe('OnlineGenerator', () => {
  it('把输出写进 staging 并给出摘要；没有配置时 unavailable；取消时 cancelled', async () => {
    server = await startFakeProviderServer(fakeOpenAiHandler());
    const staging = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-gen-'));
    try {
      let current: AdapterConfig | null = config(`${server.origin}/v1`, OPENAI_KEY);
      const generator = new OnlineGenerator({
        providerId: 'openai',
        label: () => 'OpenAI',
        speech: new OpenAiSpeechAdapter(),
        image: new OpenAiImageAdapter(),
        config: async () => current,
        http,
      });
      const phases: string[] = [];
      const sink = { generating: () => phases.push('generating'), progress: (d: number, t: number) => phases.push(`${d}/${t}`) };
      const run = (parameters: GenerationRun['parameters'], modelId: string): GenerationRun => ({
        jobId: 'job_1',
        attempt: 1,
        providerId: 'openai',
        modelId,
        parameters,
        staging,
      });
      const attempt = await generator.generate(run(image({ count: 2 }), 'gpt-image-2.6-sunburst'), sink, new AbortController().signal);
      expect(attempt).toMatchObject({ outcome: 'completed', workerVersion: 'baocut-providers/openai-image@1' });
      const outputs = attempt.outcome === 'completed' ? attempt.outputs : [];
      expect(outputs.map((o) => [o.path, o.mediaType])).toEqual([
        ['output-1.png', 'image/png'],
        ['output-2.png', 'image/png'],
      ]);
      expect((await fs.readFile(path.join(staging, 'output-2.png'))).equals(pngFixture(16, 9, 1))).toBe(true);
      expect(phases).toEqual(['generating', '2/2']);

      const wrongModel = await failure(generator.generate(run(speech(), 'gpt-image-2.6-sunburst'), sink, new AbortController().signal));
      expect(wrongModel.kind).toBe('unavailable');

      server.handler = () => 'hang';
      const controller = new AbortController();
      const pending = generator.generate(run(speech(), 'gpt-4o-mini-tts'), sink, controller.signal);
      await server.waitForRequests(2);
      controller.abort();
      expect(await pending).toEqual({ outcome: 'cancelled' });

      // 输入图按冻结的摘要核对后才发出：文件改过就是 input-unreadable，不发请求。
      server.handler = fakeOpenAiHandler();
      const refFile = path.join(staging, 'ref.png');
      await fs.writeFile(refFile, pngFixture(4, 4, 0));
      const frozen = await freezeImageInput({ source: 'file', path: refFile });
      const withRef = image({ images: [frozen], imageMode: 'ref' });
      const before = server.requests.length;
      expect(await generator.generate(run(withRef, 'gpt-image-2.6-flare'), sink, new AbortController().signal)).toMatchObject({ outcome: 'completed' });
      expect(server.requests[before]!.path).toBe('/v1/images/edits');
      await fs.writeFile(refFile, pngFixture(4, 4, 1));
      const changed = await failure(generator.generate(run(withRef, 'gpt-image-2.6-flare'), sink, new AbortController().signal));
      expect(changed).toMatchObject({ kind: 'input-unreadable', details: { reason: 'changed', name: 'ref.png' } });
      expect(server.requests).toHaveLength(before + 1);

      current = null;
      expect((await failure(generator.generate(run(speech(), 'gpt-4o-mini-tts'), sink, new AbortController().signal))).kind).toBe(
        'unavailable',
      );
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  });
});

describe('OnlineProviderSource 的生成能力', () => {
  it('按 Provider 列能力；自定义端点只列声明的能力；没有那种能力的 generator 是 null；视图不回显密钥', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-src-'));
    try {
      const store = await ModelServiceStore.open(
        { modelServicesFile: path.join(dir, 'model-services.json') },
        new FileCredentialStore(path.join(dir, 'model-credentials.json')),
      );
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }) });
      await source.configure({ providerId: 'elevenlabs', enabled: true, credential: ELEVENLABS_KEY });
      await source.configure({
        providerId: 'custom:studio',
        enabled: true,
        endpoint: 'http://127.0.0.1:9/v1',
        models: [{ modelId: 'kokoro', capability: 'synthesizeSpeech', voices: ['af_bella'] }],
      });
      const views = Object.fromEntries((await source.list('view')).map((v) => [v.providerId, v]));
      expect(Object.keys(views.openai!.capabilities).sort()).toEqual(['generateImage', 'generateText', 'synthesizeSpeech', 'transcribe']);
      expect(Object.keys(views.google!.capabilities).sort()).toEqual(['generateImage', 'generateText', 'synthesizeSpeech', 'transcribe']);
      expect(Object.keys(views['volcengine-speech']!.capabilities)).toEqual(['synthesizeSpeech']);
      expect(Object.keys(views.volcengine!.capabilities)).toEqual(['synthesizeSpeech', 'generateText']);
      expect(Object.keys(views.qwen!.capabilities).sort()).toEqual(['generateText', 'synthesizeSpeech', 'transcribe']);
      // 目录标 P1 的能力只在 `vendor.planned` 里，不报告为能力（AT-34）。
      for (const view of Object.values(views)) {
        for (const planned of view.vendor?.planned ?? []) expect(view.capabilities[planned], `${view.providerId} ${planned}`).toBeUndefined();
      }
      expect(views.volcengine!.vendor?.planned).toEqual(['generateImage']);
      expect(views.siliconflow!.vendor).toMatchObject({ kind: 'relay', planned: ['synthesizeSpeech', 'transcribe'] });
      expect(views.openai!.vendor?.planned).toBeUndefined();
      expect(views.qwen!.vendor?.planned).toBeUndefined();
      expect(views.openai!.vendor?.baseUrl).toBe('https://api.openai.com/v1');
      expect(views.moonshot!.vendor?.regionBaseUrls).toEqual({ global: 'https://api.moonshot.ai/v1', cn: 'https://api.moonshot.cn/v1' });
      expect(Object.keys(views.elevenlabs!.capabilities)).toEqual(['synthesizeSpeech']);
      expect(views.elevenlabs!.capabilities.synthesizeSpeech!.available).toBe(true);
      // 能克隆的 Provider 在合成能力上带 voiceClone：ElevenLabs 不要求授权声明录音、没有公开的时长范围，Google 要授权声明录音、
      // 参考录音 10–30 秒；没有克隆接口的不带。
      expect(views.elevenlabs!.capabilities.synthesizeSpeech!.voiceClone).toEqual({ requiresConsentClip: false });
      expect(views.google!.capabilities.synthesizeSpeech!.voiceClone).toEqual({ requiresConsentClip: true, sourceSeconds: { min: 10, max: 30 } });
      expect(views.volcengine!.capabilities.synthesizeSpeech!.voiceClone).toEqual({ requiresConsentClip: false, sourceSeconds: { min: 2, max: 30 } });
      expect(views.openai!.capabilities.synthesizeSpeech!.voiceClone).toBeUndefined();
      expect(views.qwen!.capabilities.synthesizeSpeech!.voiceClone).toBeUndefined();
      expect(views['volcengine-speech']!.capabilities.synthesizeSpeech!.voiceClone).toBeUndefined();
      expect(source.voiceCloner('elevenlabs')!.requiresConsentClip).toBe(false);
      expect(source.voiceCloner('elevenlabs')!.sourceSeconds).toBeUndefined();
      expect(source.voiceCloner('google')!.requiresConsentClip).toBe(true);
      expect(source.voiceCloner('google')!.sourceSeconds).toEqual({ min: 10, max: 30 });
      expect(source.voiceCloner('openai')).toBeNull();
      expect(views.openai!.capabilities.synthesizeSpeech).toMatchObject({ available: false, unavailableReason: 'not-configured' });
      expect(Object.keys(views['custom:studio']!.capabilities)).toEqual(['synthesizeSpeech']);
      expect(views['custom:studio']!.capabilities.synthesizeSpeech).toMatchObject({ available: true });
      expect(JSON.stringify(views)).not.toContain(ELEVENLABS_KEY);

      expect(source.generator('google', 'synthesizeSpeech')).not.toBeNull();
      expect(source.generator('elevenlabs', 'generateImage')).toBeNull();
      expect(source.transcriber('elevenlabs')).toBeNull();
      const eleven = source.generator('elevenlabs', 'synthesizeSpeech');
      expect(eleven).not.toBeNull();
      expect(source.generator('elevenlabs', 'synthesizeSpeech')).toBe(eleven);
      expect(source.generator('custom:studio', 'synthesizeSpeech')).not.toBeNull();
      expect(source.generators()).toHaveLength(3);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
