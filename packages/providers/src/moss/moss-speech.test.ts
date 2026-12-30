import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelServiceStore, ProviderFailure, type SpeechParameters } from '@baocut/models';
import { FileCredentialStore } from '@baocut/runtime-storage';
import { OnlineProviderSource } from '../online-source.ts';
import {
  fakeMossHandler,
  mp3Fixture,
  startFakeProviderServer,
  wavFixture,
  type FakeMossVoice,
  type FakeProviderServer,
  type FakeReply,
} from '../testing/fake-provider-server.ts';
import { MOSS_TTS_MODEL_ID, MossSpeechAdapter, classifyMoss } from './moss-speech.ts';

/** MOSS（架构设计 §6.4）对着本机的假供应商；从不连接真实的云服务，密钥是这里编的字符串。错误体照 2026-12-30 真接口的原样。 */

const KEY = 'moss-test-ONLY-FOR-TESTS-0123456789';
const VOICE = '6c3152b1-1d4f-4e49-ade3-09f447712fec';
const VOICES: FakeMossVoice[] = [
  { id: VOICE, name: 'Nuan', language: 'zh-CN' },
  { id: 'v-en', name: 'Osric', language: 'en-US' },
  { id: 'v-es', name: 'Valeria', language: 'spanish' },
];
const http = { backoffMs: () => 1, timeoutMs: 5_000 };

let server: FakeProviderServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const configOf = (credential: string | null = KEY) => ({ providerId: 'moss', baseUrl: `${server!.origin}/v1`, credential, declared: [] });

function say(overrides: Partial<SpeechParameters> = {}, credential = KEY) {
  const adapter = new MossSpeechAdapter();
  const config = configOf(credential);
  const parameters: SpeechParameters = {
    capability: 'synthesizeSpeech',
    text: 'hello',
    voice: VOICE,
    language: null,
    format: 'mp3',
    instructions: null,
    speed: null,
    seed: null,
    ...overrides,
  };
  return adapter.synthesize({ config, model: adapter.models(config)[0]!, parameters, signal: new AbortController().signal, http });
}

const list = () => new MossSpeechAdapter().listModels(configOf(), new AbortController().signal, http);

async function failure(promise: Promise<unknown>): Promise<ProviderFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderFailure);
  return error as ProviderFailure;
}

const refuse = (status: number, error: Record<string, unknown>): FakeReply => ({ status, json: { error } });

describe('MOSS-TTS-2.0-Pro-Preview', () => {
  it('模型表：一只模型、43 种语言，没有内置音色，不收语气说明、语速与 seed', () => {
    const models = new MossSpeechAdapter().models({ providerId: 'moss', baseUrl: 'x', credential: null, declared: [] });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      modelId: 'moss-tts-2.0-pro-preview',
      default: true,
      voices: [],
      defaultVoice: null,
      voiceModes: ['custom'],
      maxInputChars: 3_000,
      formats: ['mp3', 'wav', 'flac'],
      defaultFormat: 'mp3',
      acceptsInstructions: false,
      speedRange: null,
      acceptsSeed: false,
      cost: 'unknown',
    });
    expect(models[0]!.languages).toHaveLength(43);
    expect(models[0]!.languages).not.toContain('yue');
  });

  it('请求形状：Bearer 与 JSON；没给语言时不带 language；响应体就是音频', async () => {
    server = await startFakeProviderServer(fakeMossHandler(KEY, VOICES));
    const out = await say({ text: 'hello [pause 1.0s] there' });
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    const [request] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: '/v1/audio/speech' });
    expect(request!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request!.json).toEqual({
      model: MOSS_TTS_MODEL_ID,
      input: 'hello [pause 1.0s] there',
      voice_id: VOICE,
      response_format: 'mp3',
      delivery_method: 'audio',
    });
  });

  it('语言标签取主语言换成接口的英文全名；wav 取 24 kHz，别的格式不带采样率', async () => {
    server = await startFakeProviderServer(fakeMossHandler(KEY, VOICES));
    for (const [language, name] of [
      ['zh-Hans', 'Chinese'],
      ['en-GB', 'English'],
      ['es-MX', 'Spanish (Spain)'],
      ['pt-BR', 'Portuguese (Portugal)'],
      ['fil', 'Filipino'],
    ] as const) {
      await say({ language });
      expect(server.requests.at(-1)!.json, language).toMatchObject({ language: name });
    }
    const wav = await say({ format: 'wav' });
    expect(wav.bytes.equals(wavFixture())).toBe(true);
    expect(server.requests.at(-1)!.json).toMatchObject({ response_format: 'wav', sample_rate: 24_000 });
    await say({ format: 'flac' });
    expect(server.requests.at(-1)!.json).not.toHaveProperty('sample_rate');
  });

  it('200 却是 JSON 或空的响应体：协议错误', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, json: { url: 'https://example.invalid/a.mp3' } }));
    expect((await failure(say())).kind).toBe('protocol');
    await server.close();
    server = await startFakeProviderServer(() => ({ status: 200, bytes: Buffer.alloc(0), headers: { 'content-type': 'audio/mpeg' } }));
    expect((await failure(say())).kind).toBe('protocol');
  });

  it('错误分类：两个网关的 403 都是密钥不对；别的 403、内容审核、余额、音色不存在各归各的', async () => {
    const cases: [number, Record<string, unknown>, string, string | undefined][] = [
      [403, { code: '102111001', type: 'permission_error', message: 'iam api key auth failed', legacy_code: 4030 }, 'PROVIDER_AUTH_FAILED', undefined],
      [403, { code: 'forbidden', type: 'permission_error', param: null, message: 'API Key 无效' }, 'PROVIDER_AUTH_FAILED', undefined],
      [403, { code: 'forbidden', type: 'permission_error', param: null, message: 'model access denied' }, 'PROVIDER_REJECTED', undefined],
      [403, { code: 'safety_guardrail_blocked', type: 'permission_error', message: 'blocked' }, 'PROVIDER_REJECTED', 'content-filter'],
      [402, { code: 'insufficient_credits', type: 'billing_error', message: 'insufficient credits' }, 'PROVIDER_QUOTA_EXCEEDED', 'insufficient-quota'],
      [404, { code: 'voice_not_found', type: 'not_found_error', message: 'resource error' }, 'PROVIDER_REJECTED', undefined],
      [429, { code: 'concurrency_limit_exceeded', type: 'rate_limit_error', message: 'too many' }, 'PROVIDER_QUOTA_EXCEEDED', undefined],
    ];
    for (const [status, body, code, reason] of cases) {
      server = await startFakeProviderServer(() => refuse(status, body));
      const error = await failure(say());
      expect(error, String(body.code)).toMatchObject({ kind: 'rejected', details: { code } });
      expect(error.details?.reason, String(body.code)).toBe(reason);
      expect(JSON.stringify(error.details) + error.message).not.toContain(KEY);
      await server.close();
    }
    expect(classifyMoss(400, '<html>')).toBeNull();
    expect(classifyMoss(400, 'null')).toBeNull();
    expect(classifyMoss(400, JSON.stringify({ status: 'FAILED', error: { error_code: 11001, error_msg: 'invalid request' } }))).toBeNull();
  });

  it('验证密钥：只读的模型列表，不重试', async () => {
    server = await startFakeProviderServer(fakeMossHandler(KEY, VOICES));
    const adapter = new MossSpeechAdapter();
    await adapter.validateCredential(configOf(), new AbortController().signal, http);
    expect(server.requests.map((r) => `${r.method} ${r.path}`)).toEqual(['GET /v1/models']);
    const error = await failure(adapter.validateCredential(configOf('moss-wrong-key'), new AbortController().signal, http));
    expect(error).toMatchObject({ kind: 'rejected', details: { code: 'PROVIDER_AUTH_FAILED' } });
    expect(server.requests).toHaveLength(2);
  });

  it('刷新：私有音色翻页取全、排在前面；公开音色每种语言一页，按 ID 去重', async () => {
    const own = Array.from({ length: 130 }, (_, i): FakeMossVoice => ({ id: `own-${i}`, name: i === 0 ? '' : `Own ${i}`, language: null, own: true }));
    const many = Array.from({ length: 140 }, (_, i): FakeMossVoice => ({ id: `ja-${i}`, name: `Ja ${i}`, language: 'ja-JP' }));
    // 同一只音色两边都列：留私有的那份。
    server = await startFakeProviderServer(fakeMossHandler(KEY, [...own, ...VOICES, ...many, { id: 'v-en', name: 'Mine', language: 'en-US', own: true }], [MOSS_TTS_MODEL_ID, 'asr']));
    const listing = await list();
    expect(listing.models).toEqual(['asr', MOSS_TTS_MODEL_ID]);
    const voices = listing.voices!;
    expect(voices.slice(0, 2)).toEqual([
      { voiceId: 'own-0', label: 'own-0' },
      { voiceId: 'own-1', label: 'Own 1' },
    ]);
    expect(voices.slice(0, 131).every((v) => v.voiceId.startsWith('own-') || v.voiceId === 'v-en')).toBe(true);
    expect(voices.filter((v) => v.voiceId === 'v-en')).toEqual([{ voiceId: 'v-en', label: 'Mine', language: 'en' }]);
    expect(voices.find((v) => v.voiceId === VOICE)).toEqual({ voiceId: VOICE, label: 'Nuan', language: 'zh' });
    expect(voices.find((v) => v.voiceId === 'v-es')!.language).toBe('es');
    expect(voices.filter((v) => v.voiceId.startsWith('ja-'))).toHaveLength(100);
    expect(server.requests.filter((r) => r.path.includes('/voices/private'))).toHaveLength(2);
    expect(server.requests.filter((r) => r.path.includes('/voices/public'))).toHaveLength(12);
  });

  it('刷新：音色列表的形状不对时整次失败，不给半份', async () => {
    const good = fakeMossHandler(KEY, VOICES);
    server = await startFakeProviderServer((request, s) => (request.path.includes('/voices/private') ? { status: 200, json: { items: [] } } : good(request, s)));
    expect((await failure(list())).kind).toBe('protocol');
  });
});

describe('MOSS 在 OnlineProviderSource 里', () => {
  it('只有语音合成；刷新之后音色补进模型，模型仍可用；能克隆，但没有删除接口', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-moss-'));
    try {
      server = await startFakeProviderServer(fakeMossHandler(KEY, VOICES));
      const store = await ModelServiceStore.open(
        { modelServicesFile: path.join(dir, 'model-services.json') },
        new FileCredentialStore(path.join(dir, 'model-credentials.json')),
      );
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }), http });
      await source.configure({ providerId: 'moss', enabled: true, credential: KEY, endpoint: `${server.origin}/v1` });
      const view = async () => (await source.list('view')).find((v) => v.providerId === 'moss')!;
      const before = await view();
      expect(Object.keys(before.capabilities)).toEqual(['synthesizeSpeech']);
      expect(before.capabilities.synthesizeSpeech!.voiceClone).toEqual({ requiresConsentClip: false, sourceSeconds: { min: 1, max: 30 }, manualDelete: true });
      expect(source.voiceCloner('moss')).toMatchObject({ label: 'MOSS', requiresConsentClip: false, remove: null });
      expect(before.capabilities.synthesizeSpeech!.models[0]).toMatchObject({ modelId: MOSS_TTS_MODEL_ID, voices: [] });
      expect(before.capabilities.synthesizeSpeech!.models[0]!.available).not.toBe(false);

      expect(await source.refresh('moss')).toMatchObject({ ok: true });
      const after = (await view()).capabilities.synthesizeSpeech!.models[0]!;
      expect(after).toMatchObject({ modelId: MOSS_TTS_MODEL_ID });
      expect(after.available).not.toBe(false);
      expect('voices' in after && after.voices.map((v) => v.voiceId)).toEqual([VOICE, 'v-en', 'v-es']);
      expect(JSON.stringify(await view())).not.toContain(KEY);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
