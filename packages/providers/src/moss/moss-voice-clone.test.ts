import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ProviderFailure } from '@baocut/models';
import { fakeMossHandler, startFakeProviderServer, wavFixture, type FakeHandler, type FakeProviderServer } from '../testing/fake-provider-server.ts';
import { MOSS_CLONE_SOURCE_SECONDS, MossVoiceCloneAdapter } from './moss-voice-clone.ts';

/** MOSS 的音色克隆（架构设计 §6.4）对着本机的假供应商；从不连接真实的云服务，密钥是这里编的字符串。 */

const KEY = 'moss-test-ONLY-FOR-TESTS-0123456789';

let dir: string;
let server: FakeProviderServer;
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-moss-clone-'));
  server = await startFakeProviderServer(fakeMossHandler(KEY));
});
afterEach(async () => {
  await server.close();
  await fs.rm(dir, { recursive: true, force: true });
});

async function clone(seconds = 2, credential = KEY): Promise<{ voiceId: string }> {
  const file = path.join(dir, 'reference.wav');
  await fs.writeFile(file, wavFixture(seconds));
  return new MossVoiceCloneAdapter().createVoiceClone({
    config: { providerId: 'moss', baseUrl: `${server.origin}/v1`, credential, declared: [] },
    name: '我的声音',
    file,
    fileName: 'reference.wav',
    mediaType: 'audio/wav',
    description: 'BaoCut voice (zh-Hans)',
    signal: new AbortController().signal,
    http: { backoffMs: () => 1, timeoutMs: 5_000 },
  });
}

async function failure(handler: FakeHandler | null, credential = KEY): Promise<ProviderFailure> {
  if (handler) server.handler = handler;
  try {
    await clone(2, credential);
  } catch (error) {
    if (error instanceof ProviderFailure) return error;
    throw error;
  }
  throw new Error('应该失败');
}

describe('MOSS 音色克隆', () => {
  it('multipart 只带文档写的两个字段，取响应的 id', async () => {
    expect(await clone()).toEqual({ voiceId: 'moss-clone-1' });
    const request = server.requests[0]!;
    expect(`${request.method} ${request.path}`).toBe('POST /v1/audio/voices');
    expect(request.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(request.headers['content-type']).toContain('multipart/form-data');
    expect(request.fields).toEqual({ name: ['我的声音'] });
    expect(request.body.toString('latin1')).toContain('name="audio_sample"; filename="reference.wav"');
    expect(request.file).toMatchObject({ name: 'reference.wav', type: 'audio/wav' });
  });

  it('比 30 秒长的录音只传开头一段', async () => {
    const whole = wavFixture(33).length;
    await clone(33);
    const { size } = server.requests[0]!.file!;
    expect(size).toBeLessThanOrEqual(44 + ((whole - 44) * MOSS_CLONE_SOURCE_SECONDS.max) / 33);
    expect(size).toBeGreaterThan(((whole - 44) * 26) / 33);
  });

  it('只发一次：5xx 之后不重发（会多建一个删不掉的音色）', async () => {
    const error = await failure(() => ({ status: 502, json: { error: { message: 'upstream failed', type: 'upstream_error', code: 'upstream_failed' } } }));
    expect(error.kind).toBe('unavailable-remote');
    expect(server.requests).toHaveLength(1);
  });

  it('响应里没有 id、密钥不对时如实失败', async () => {
    expect((await failure(null, 'wrong-key')).details).toMatchObject({ code: 'PROVIDER_AUTH_FAILED' });
    expect((await failure(() => ({ status: 200, json: { object: 'audio.voice' } }))).kind).toBe('protocol');
    expect((await failure(() => ({ status: 200, text: 'null' }))).kind).toBe('protocol');
  });

  it('接口没有删除音色的方法：适配器不给 deleteVoiceClone', () => {
    expect('deleteVoiceClone' in new MossVoiceCloneAdapter()).toBe(false);
  });
});
