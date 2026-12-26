import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelServiceStore, ProviderFailure, type SpeechParameters } from '@baocut/models';
import { FileCredentialStore } from '@baocut/runtime-storage';
import { OnlineProviderSource } from '../online-source.ts';
import {
  audioReply,
  fakeQwenSpeechHandler,
  mp3Fixture,
  startFakeProviderServer,
  wavFixture,
  type FakeProviderServer,
  type FakeReply,
} from '../testing/fake-provider-server.ts';
import { dashscopeUrl } from './dashscope-url.ts';
import { QWEN_AUDIO_TTS_MODEL_ID, QwenAudioSpeechAdapter, classifyDashscope } from './qwen-audio-speech.ts';

/** 百炼 Qwen-Audio-TTS（架构设计 §6.4）对着本机的假供应商；从不连接真实的云服务，密钥是这里编的字符串。 */

const KEY = 'sk-qwen-test-ONLY-FOR-TESTS-0123456789';
const PATH = '/api/v1/services/audio/tts/SpeechSynthesizer';
const http = { backoffMs: () => 1, timeoutMs: 5_000 };

let server: FakeProviderServer | undefined;
let outputs: FakeProviderServer | undefined;
afterEach(async () => {
  await server?.close();
  await outputs?.close();
  server = outputs = undefined;
});

function say(overrides: Partial<SpeechParameters> = {}, baseUrl = `${server!.origin}/compatible-mode/v1`) {
  const adapter = new QwenAudioSpeechAdapter();
  const config = { providerId: 'qwen', baseUrl, credential: KEY, declared: [] };
  const parameters: SpeechParameters = {
    capability: 'synthesizeSpeech',
    text: 'hello',
    voice: 'longanlingxin_v3.1',
    language: null,
    format: 'mp3',
    instructions: null,
    speed: null,
    seed: null,
    ...overrides,
  };
  return adapter.synthesize({ config, model: adapter.models(config)[0]!, parameters, signal: new AbortController().signal, http });
}

async function failure(promise: Promise<unknown>): Promise<ProviderFailure> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProviderFailure);
  return error as ProviderFailure;
}

describe('阿里云百炼 Qwen-Audio-TTS', () => {
  it('模型表：3.1 Plus 一只，四个系统音色加自定义音色，接受语气说明与 0.5–2 倍语速', () => {
    const models = new QwenAudioSpeechAdapter().models({ providerId: 'qwen', baseUrl: 'x', credential: null, declared: [] });
    expect(models).toHaveLength(1);
    expect(models[0]).toMatchObject({
      modelId: 'qwen-audio-3.1-tts-plus',
      default: true,
      voiceModes: ['preset', 'custom'],
      formats: ['mp3', 'wav'],
      defaultFormat: 'mp3',
      acceptsInstructions: true,
      speedRange: { min: 0.5, max: 2 },
      acceptsSeed: false,
      cost: 'unknown',
    });
    expect(models[0]!.voices.map((v) => v.voiceId)).toEqual([
      'longanlingxin_v3.1',
      'xunanchuan_v3.1',
      'longanhuan_v3.1',
      'longanfengyue_v3.1',
    ]);
    expect(models[0]!.defaultVoice).toBe('longanlingxin_v3.1');
  });

  it('请求形状：换到 DashScope 的路径、Bearer、参数都在 input 里；没给的参数不带；结果按地址取回', async () => {
    server = await startFakeProviderServer(fakeQwenSpeechHandler(KEY));
    const out = await say();
    expect(out.bytes.equals(mp3Fixture())).toBe(true);
    expect(out.usage).toEqual({ characters: 5 });
    const [request, download] = server.requests;
    expect(request).toMatchObject({ method: 'POST', path: PATH });
    expect(request!.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request!.headers['x-dashscope-sse']).toBeUndefined();
    expect(request!.json).toEqual({
      model: 'qwen-audio-3.1-tts-plus',
      input: { text: 'hello', voice: 'longanlingxin_v3.1', format: 'mp3', sample_rate: 24000 },
    });
    expect(download).toMatchObject({ method: 'GET', path: '/outputs/1.mp3?Signature=signed' });
  });

  it('语速、语言（取主语言）、语气说明与自定义音色', async () => {
    server = await startFakeProviderServer(fakeQwenSpeechHandler(KEY));
    const out = await say({ voice: 'qwen-audio-3.1-tts-plus-myvoice-1', format: 'wav', speed: 1.5, language: 'zh-Hans', instructions: '请讲上海话。' });
    expect(out.bytes.equals(wavFixture())).toBe(true);
    expect(server.requests[0]!.json).toMatchObject({
      input: {
        voice: 'qwen-audio-3.1-tts-plus-myvoice-1',
        format: 'wav',
        rate: 1.5,
        language_hints: ['zh'],
        instruction: '请讲上海话。',
      },
    });
  });

  it('下载地址在别的源（对象存储）时不带密钥，同源才带', async () => {
    outputs = await startFakeProviderServer(() => audioReply('mp3'));
    server = await startFakeProviderServer(fakeQwenSpeechHandler(KEY, { outputOrigin: outputs.origin }));
    await say();
    expect(outputs.requests).toHaveLength(1);
    expect(outputs.requests[0]!.headers.authorization).toBeUndefined();

    server.handler = fakeQwenSpeechHandler(KEY);
    await say();
    expect(server.requests.at(-1)).toMatchObject({ method: 'GET' });
    expect(server.requests.at(-1)!.headers.authorization).toBe(`Bearer ${KEY}`);
  });

  it.each([
    ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'https://dashscope.aliyuncs.com'],
    ['https://dashscope-intl.aliyuncs.com/api/v1/', 'https://dashscope-intl.aliyuncs.com'],
    ['https://ws-1.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', 'https://ws-1.cn-beijing.maas.aliyuncs.com'],
    ['https://proxy.example/dashscope/compatible-mode/v1', 'https://proxy.example/dashscope'],
    ['https://proxy.example/dashscope', 'https://proxy.example/dashscope'],
  ])('地址换算：%s', (baseUrl, origin) => {
    expect(dashscopeUrl(baseUrl, '/services/audio/tts/SpeechSynthesizer')).toBe(`${origin}${PATH}`);
  });

  it('错误分类：密钥不对才是鉴权失败；没开通、没权限、欠费、免费额度用尽不把密钥标成无效', () => {
    const of = (status: number, code: string) => classifyDashscope(status, JSON.stringify({ code, message: 'm', request_id: 'r' }));
    expect(of(401, 'InvalidApiKey')).toBe('PROVIDER_AUTH_FAILED');
    for (const code of ['AccessDenied', 'AccessDenied.Unpurchased', 'Model.AccessDenied', 'Workspace.AccessDenied']) {
      expect(of(403, code), code).toBe('PROVIDER_REJECTED');
    }
    for (const [status, code] of [[400, 'Arrearage'], [403, 'AllocationQuota.FreeTierOnly']] as const) {
      expect(of(status, code), code).toEqual({ code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' });
    }
    expect(of(404, 'ModelNotFound')).toEqual({ code: 'PROVIDER_REJECTED', reason: 'model-not-found' });
    expect(of(400, 'DataInspectionFailed')).toEqual({ code: 'PROVIDER_REJECTED', reason: 'content-filter' });
    expect(of(400, 'InvalidParameter')).toBeNull();
    expect(of(429, 'Throttling.RateQuota')).toBeNull();
    expect(classifyDashscope(502, '<html>')).toBeNull();
    expect(classifyDashscope(400, 'null')).toBeNull();
  });

  it('错误带供应商的原话，密钥不出现在里面', async () => {
    server = await startFakeProviderServer(fakeQwenSpeechHandler('another-key'));
    expect((await failure(say())).details.code).toBe('PROVIDER_AUTH_FAILED');
    server.handler = () => ({ status: 400, json: { code: 'InvalidParameter', message: `[tts:]Engine return error code: 418 ${KEY}` } });
    const rejected = await failure(say());
    expect(rejected.details.code).toBe('PROVIDER_REJECTED');
    expect(rejected.message).toContain('418');
    expect(JSON.stringify({ message: rejected.message, details: rejected.details })).not.toContain(KEY);
  });

  it('没有地址、地址不是 http(s)、地址回的不是音频或是空的：协议错误', async () => {
    const replies = (url: unknown, output?: FakeReply) => {
      server!.handler = (request) => (request.method === 'GET' ? output! : { status: 200, json: { output: { audio: { url } } } });
    };
    server = await startFakeProviderServer(() => ({ status: 200, json: { output: {} } }));
    expect((await failure(say())).kind).toBe('protocol');
    replies('file:///etc/hosts');
    expect((await failure(say())).kind).toBe('protocol');
    replies(`${server.origin}/outputs/1.mp3`, { status: 200, text: '<Error/>', headers: { 'content-type': 'application/xml' } });
    expect((await failure(say())).kind).toBe('protocol');
    replies(`${server.origin}/outputs/1.mp3`, { status: 200, bytes: Buffer.alloc(0), headers: { 'content-type': 'audio/mpeg' } });
    expect((await failure(say())).kind).toBe('protocol');
  });

  it('百炼这一家：列出语音合成、没有克隆；模型列表里没有 Qwen-Audio-TTS，刷新后它仍然可用', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-qwen-tts-'));
    try {
      server = await startFakeProviderServer(() => ({ status: 200, json: { data: [{ id: 'qwen3.8-max' }] } }));
      const store = await ModelServiceStore.open(
        { modelServicesFile: path.join(dir, 'model-services.json') },
        new FileCredentialStore(path.join(dir, 'model-credentials.json')),
      );
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }), http });
      await source.configure({ providerId: 'qwen', enabled: true, endpoint: `${server.origin}/compatible-mode/v1`, credential: KEY });
      expect((await source.refresh('qwen')).ok).toBe(true);
      const view = (await source.describe('qwen', 'view'))!;
      expect(view.capabilities.synthesizeSpeech!.models.map((m) => [m.modelId, m.available ?? true])).toEqual([[QWEN_AUDIO_TTS_MODEL_ID, true]]);
      expect(view.capabilities.synthesizeSpeech!.voiceClone).toBeUndefined();
      expect(view.capabilities.generateText!.models.find((m) => m.modelId === 'qwen3.8-flash')!.available).toBe(false);
      expect(source.generator('qwen', 'synthesizeSpeech')).not.toBeNull();
      expect(source.voiceCloner('qwen')).toBeNull();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
