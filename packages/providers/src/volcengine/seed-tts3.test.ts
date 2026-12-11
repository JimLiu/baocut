import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ModelServiceStore, ProviderFailure, speechParameters, type GenerationRun, type SpeechParameters } from '@baocut/models';
import { FileCredentialStore } from '@baocut/runtime-storage';
import { OnlineProviderSource } from '../online-source.ts';
import { ProviderAborted } from '../http/provider-fetch.ts';
import { mp3Fixture, wavFixture, startFakeProviderServer, type FakeProviderServer } from '../testing/fake-provider-server.ts';
import { VolcengineSpeechAdapter } from './volcengine-speech.ts';
import { classifySeedTts3, parseSeedTts3Stream, SEED_TTS3_MODEL, SEED_TTS3_MODEL_ID, seedTts3BaseUrl, seedTts3Language } from './seed-tts3.ts';

const KEY = 'seed3-ONLY-FOR-TESTS-0123456789abcdef';
const READY = { event: 'ready', session_id: 'fictional' };
const FINAL = { event: 'final', is_final: true, reason: 'TTS_STREAM_FINAL_REASON_CLOSED' };
const jsonl = (...packets: unknown[]) => packets.map((p) => JSON.stringify(p)).join('\r\n');
const audioEvent = (bytes: Buffer) => ({ event: 'audio', audio: bytes.toString('base64') });
let server: FakeProviderServer | undefined;
afterEach(async () => { await server?.close(); server = undefined; });
const parameters = (patch: Partial<SpeechParameters> = {}): SpeechParameters => ({
  capability: 'synthesizeSpeech', text: 'A fictional narration', voice: SEED_TTS3_MODEL.defaultVoice!, language: null,
  format: 'mp3', instructions: null, speed: null, seed: null, ...patch,
});
const config = () => ({ providerId: 'volcengine-speech', baseUrl: `${server!.origin}/proxy/api/v3`, credential: KEY, declared: [] });
const say = (patch: Partial<SpeechParameters> = {}, signal = new AbortController().signal, timeoutMs = 2000) =>
  new VolcengineSpeechAdapter().synthesize({ config: config(), model: SEED_TTS3_MODEL, parameters: parameters(patch), signal, http: { attempts: 1, timeoutMs } });

describe('Seed TTS 3.0 offline HTTP integration', () => {
  it('adds a separate model and 3.0 voices without replacing the 2.0 default', () => {
    const models = new VolcengineSpeechAdapter().models({ providerId: 'volcengine-speech', baseUrl: '', credential: null, declared: [] });
    expect(models.map((m) => m.modelId)).toEqual(['seed-tts-2.0', SEED_TTS3_MODEL_ID]);
    expect(models[0]!.default).toBe(true);
    expect(models[0]!.defaultVoice).toBe('zh_female_vv_uranus_bigtts');
    expect(models[1]).toMatchObject({ maxInputChars: 10000, formats: ['mp3', 'wav'], acceptsInstructions: true, acceptsSeed: false });
    expect(models[1]!.voices.every((v) => v.voiceId.includes('_v3_'))).toBe(true);
    expect(models[1]!.languages).toEqual(expect.arrayContaining(['ja', 'pt', 'fil', 'ar', 'tr', 'yue']));
    models[1]!.voices.length = 0;
    expect(new VolcengineSpeechAdapter().models({ providerId: 'volcengine-speech', baseUrl: '', credential: null, declared: [] })[1]!.voices).toHaveLength(3);
  });

  it('routes only the canonical old default to the new official origin, preserving custom endpoints', () => {
    expect(seedTts3BaseUrl('https://openspeech.bytedance.com/api/v3')).toBe('https://voice.cn-beijing.volces.com/api/v3');
    for (const base of ['http://127.0.0.1:12345/proxy/api/v3', 'https://proxy.example.test/prefix', 'https://voice.cn-beijing.volces.com/api/v3']) expect(seedTts3BaseUrl(base)).toBe(base);
    expect(seedTts3Language(null)).toBe('auto');
    expect(seedTts3Language('pt-BR')).toBe('pt-BR');
    expect(seedTts3Language('en-GB')).toBe('en-GB');
    expect(seedTts3Language('es-MX')).toBe('es-MX');
    expect(seedTts3Language('ja-JP')).toBe('ja');
    expect(seedTts3Language('zh-Hant')).toBe('zh');
  });

  it('sends the documented headers, flat body, speed multiplier and instructions, then joins JSONL audio', async () => {
    const bytes = mp3Fixture();
    server = await startFakeProviderServer(() => ({ status: 200, text: jsonl(READY, audioEvent(bytes.subarray(0, 7)), audioEvent(bytes.subarray(7)), FINAL) }));
    const result = await say({ language: 'pt-BR', speed: 1.5, instructions: '  Speak warmly  ' });
    expect(result.bytes).toEqual(bytes);
    expect(result.usage).toBeUndefined();
    const req = server.requests[0]!;
    expect(req.path).toBe(`/proxy/api/v3/text-to-speech/${SEED_TTS3_MODEL.defaultVoice}/streaming`);
    expect(req.headers['x-api-key']).toBe(KEY);
    expect(req.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(req.headers['x-api-resource-id']).toBeUndefined();
    expect(req.headers.authorization).toBeUndefined();
    expect(req.json).toEqual({ text: 'A fictional narration', model_id: SEED_TTS3_MODEL_ID, language_code: 'pt-BR',
      output_format: { format: 'mp3', sample_rate: 24000 }, voice_settings: { speed: 1.5 }, instructions: ['Speak warmly'], enable_subtitle: false });
  });

  it('wraps PCM once as WAV and encodes an account voice as one path segment', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, text: jsonl(READY, audioEvent(wavFixture().subarray(44)), FINAL) }));
    const result = await say({ format: 'wav', voice: 'account/voice ?#%', instructions: '   ' });
    expect(result.bytes).toEqual(wavFixture());
    expect(server.requests[0]!.path).toBe('/proxy/api/v3/text-to-speech/account%2Fvoice%20%3F%23%25/streaming');
    expect(server.requests[0]!.json).toMatchObject({ language_code: 'auto', output_format: { format: 'pcm', sample_rate: 24000 } });
    expect(server.requests[0]!.json).not.toHaveProperty('voice_settings');
    expect(server.requests[0]!.json).not.toHaveProperty('instructions');
  });

  it('rejects structural voice IDs and unsupported formats before making a request', async () => {
    server = await startFakeProviderServer(() => ({ status: 500 }));
    for (const voice of ['', '.', '..', 'zh_female_vv_uranus_bigtts']) await expect(say({ voice })).rejects.toMatchObject({ kind: 'rejected' });
    await expect(say({ format: 'flac' })).rejects.toMatchObject({ kind: 'rejected' });
    expect(server.requests).toHaveLength(0);
  });

  it('separates authentication, permissions, quota and length errors and redacts the key', async () => {
    server = await startFakeProviderServer(() => ({ status: 401, json: { event: 'error', error: { type: 'authentication_error', code: 'invalid_api_key', message: KEY } } }));
    const auth = await say().catch((e: unknown) => e);
    expect(auth).toBeInstanceOf(ProviderFailure);
    expect(auth).toMatchObject({ details: { code: 'PROVIDER_AUTH_FAILED' } });
    expect(JSON.stringify(auth)).not.toContain(KEY);
    server.handler = () => ({ status: 403, json: { event: 'error', error: { type: 'authorization_error', code: 'voice_access_denied' } } });
    await expect(say()).rejects.toMatchObject({ details: { code: 'PROVIDER_REJECTED' } });
    expect(classifySeedTts3(400, JSON.stringify({ error: { code: 'text_too_long' } }))).toBe('INPUT_TOO_LONG');
    expect(classifySeedTts3(401, '{}')).toBe('PROVIDER_AUTH_FAILED');
    expect(classifySeedTts3(402, '{}')).toEqual({ code: 'PROVIDER_QUOTA_EXCEEDED', reason: 'insufficient-quota' });
    expect(classifySeedTts3(429, '{}')).toBe('PROVIDER_QUOTA_EXCEEDED');
  });

  it('does not return partial audio on a stream error, malformed data or a missing closed-final', () => {
    const audio = audioEvent(Buffer.from('mp3'));
    for (const text of [jsonl(READY, audio), jsonl(audio, FINAL), jsonl(READY, FINAL), jsonl(READY, audio, { ...FINAL, reason: 'TTS_STREAM_FINAL_REASON_FLUSHED' }), jsonl(READY, audio, FINAL, audio), jsonl(READY, { event: 'audio', audio: '**bad**' }, FINAL), jsonl(READY, audio)+'\n{"event":', '[]']) {
      expect(() => parseSeedTts3Stream(text)).toThrow(ProviderFailure);
    }
    try { parseSeedTts3Stream(jsonl(READY, audio, { event: 'error', error: { code: KEY, message: KEY } }), [KEY]); throw new Error('should fail'); }
    catch (e) { expect(e).toBeInstanceOf(ProviderFailure); expect(String(e)).not.toContain(KEY); }
  });

  it('handles a valid 8 MiB Base64 event below the transport cap without exhausting the regexp stack', () => {
    const packet = 'A'.repeat(8 * 1024 * 1024);
    const decoded = parseSeedTts3Stream(jsonl(READY, { event: 'audio', audio: packet }, FINAL));
    expect(decoded.equals(Buffer.alloc(6 * 1024 * 1024))).toBe(true);
    for (const audio of [packet.slice(1), packet.slice(0, -1) + '!', 'AA=A', 'A===']) {
      expect(() => parseSeedTts3Stream(jsonl(READY, { event: 'audio', audio }, FINAL))).toThrow(ProviderFailure);
    }
  });

  it('rejects odd PCM and propagates timeout and cancellation without touching real media', async () => {
    server = await startFakeProviderServer(() => ({ status: 200, text: jsonl(READY, audioEvent(Buffer.from([1])), FINAL) }));
    await expect(say({ format: 'wav' })).rejects.toMatchObject({ kind: 'protocol' });
    server.handler = () => 'hang';
    await expect(say({}, new AbortController().signal, 20)).rejects.toMatchObject({ kind: 'unavailable-remote', details: { reason: 'timeout' } });
    const controller = new AbortController(); controller.abort();
    await expect(say({}, controller.signal)).rejects.toBeInstanceOf(ProviderAborted);
  });

  it('publishes the model in capabilities and actually writes a fake generation to private staging', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-seed3-test-'));
    server = await startFakeProviderServer(() => ({ status: 200, text: jsonl(READY, audioEvent(mp3Fixture()), FINAL) }));
    try {
      const store = await ModelServiceStore.open({ modelServicesFile: path.join(dir, 'settings.json') }, new FileCredentialStore(path.join(dir, 'credentials.json')));
      const source = new OnlineProviderSource({ store, ffmpeg: async () => ({ command: 'ffmpeg', env: {} }) });
      await source.configure({ providerId: 'volcengine-speech', enabled: true, endpoint: config().baseUrl, credential: KEY });
      const view = (await source.list('view')).find((p) => p.providerId === 'volcengine-speech')!;
      expect(view.capabilities.synthesizeSpeech!.models.map((m) => m.modelId)).toContain(SEED_TTS3_MODEL_ID);
      expect(JSON.stringify(view)).not.toContain(KEY);
      const choice = { capability: 'synthesizeSpeech' as const, providerId: 'volcengine-speech', modelId: SEED_TTS3_MODEL_ID, kind: 'online' as const, label: 'Seed TTS 3.0', source: 'explicit' as const, model: SEED_TTS3_MODEL };
      const frozen = speechParameters(choice, { text: 'A fictional narration', model: SEED_TTS3_MODEL_ID });
      const staging = path.join(dir, 'staging'); await fs.mkdir(staging);
      const run: GenerationRun = { jobId: 'seed3-test', attempt: 1, providerId: 'volcengine-speech', modelId: SEED_TTS3_MODEL_ID, parameters: frozen, staging };
      const generator = source.generator('volcengine-speech', 'synthesizeSpeech')!;
      const result = await generator.generate(run, { generating() {}, progress() {} }, new AbortController().signal);
      expect(result).toMatchObject({ outcome: 'completed', outputs: [{ path: 'output-1.mp3', mediaType: 'audio/mpeg', byteLength: mp3Fixture().length, sha256: createHash('sha256').update(mp3Fixture()).digest('hex') }] });
      expect(await fs.readFile(path.join(staging, 'output-1.mp3'))).toEqual(mp3Fixture());
      const before = server.requests.length;
      expect(() => speechParameters(choice, { text: 'x'.repeat(10001) })).toThrow();
      expect(server.requests).toHaveLength(before);
      const interrupted = path.join(dir, 'interrupted'); await fs.mkdir(interrupted);
      server.handler = () => ({ status: 200, text: jsonl(READY, audioEvent(mp3Fixture())) });
      await expect(generator.generate({ ...run, staging: interrupted }, { generating() {}, progress() {} }, new AbortController().signal)).rejects.toMatchObject({ kind: 'protocol' });
      expect(await fs.readdir(interrupted)).toEqual([]);
    } finally { await fs.rm(dir, { recursive: true, force: true }); }
  });
});
