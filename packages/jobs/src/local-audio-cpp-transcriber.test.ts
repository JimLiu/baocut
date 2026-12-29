import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ModelCatalog,
  ProviderFailure,
  validateAsrResult,
  type AsrResult,
  type AsrWarning,
  type Segment,
  type TranscribeProvider,
  type TranscribeRun,
  type TranscribeSink,
} from '@baocut/models';
import { LocalAudioCppTranscriber, routeLocalTranscribe } from './local-audio-cpp-transcriber.ts';
import { writeFakeAudioCpp, type FakeAudioCpp } from './testing/fake-tools.ts';

/**
 * audio.cpp 的本地转写（Cohere Transcribe 2，Model Worker 协议规范 §4.4「本地转写」）：每次转写起一个引擎进程。引擎是假的
 * （`fake-audiocpp-cli.ts`：按同样的命令行写全文与词），解码用真的 ffmpeg。
 */

const hasFfmpeg = (() => {
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const ffmpeg = async () => ({ command: 'ffmpeg' });
const BUNDLE = 'cohere-test@audio-cpp-q8';

describe.skipIf(!hasFfmpeg || process.platform === 'win32')('audio.cpp 本地转写（假引擎）', () => {
  let dir: string;
  let fake: FakeAudioCpp;
  let catalog: ModelCatalog;
  let input: string;
  let transcriber: LocalAudioCppTranscriber;
  const env = async () => ({ PATH: process.env.PATH ?? '' });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-audiocpp-asr-'));
    fake = await writeFakeAudioCpp(path.join(dir, 'audiocpp'));
    catalog = new ModelCatalog({
      root: path.join(dir, 'models'),
      toolsDir: path.join(dir, 'tools'),
      engineAvailable: () => true,
      workerAvailable: () => false,
      bundles: [],
    });
    const file = path.join(dir, 'gguf', 'cohere.gguf');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, 'weights');
    // 与内置的 Cohere 模型包同样的跑法；组件是原地引用的本机文件，省去装好的清单。
    catalog.register({
      definition: {
        bundleId: BUNDLE,
        capability: 'transcribe',
        backend: 'audio-cpp',
        device: 'auto',
        label: 'Cohere test',
        components: { asr: { family: 'cohere-transcribe-2', repo: 'audio-cpp-added/cohere', revision: 'local', local: { path: file, size: 7 } } },
        transcription: { family: 'cohere_asr2', file: 'cohere.gguf', peakBytes: 2 * 1024 ** 3 },
      },
      manifest: null,
      info: { kind: 'local-file', family: 'cohere_asr2', familyName: 'Cohere', source: file },
    });
    // 48 kHz 立体声、带视频的输入：引擎只收 16 kHz 单声道，先解码换算。
    input = path.join(dir, 'input.mp4');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10',
      '-t', '4', '-ac', '2', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input,
    ]);
    transcriber = new LocalAudioCppTranscriber({ catalog, engine: () => fake.cli, env, ffmpeg, threads: 2, cancelGraceMs: 200 });
  });

  afterEach(async () => {
    await transcriber.close();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const events = () => {
    const log = { phases: [] as string[], warnings: [] as AsrWarning[], segments: [] as Segment[], languages: [] as string[] };
    const sink: TranscribeSink = {
      loading: () => {},
      phase: (phase) => log.phases.push(phase),
      progress: () => {},
      segment: (segment) => log.segments.push(segment),
      warning: (warning) => log.warnings.push(warning),
      language: (tag) => log.languages.push(tag),
    };
    return { log, sink };
  };
  const request = async (overrides: Partial<TranscribeRun> = {}, options: Partial<TranscribeRun['options']> = {}): Promise<TranscribeRun> => {
    const staging = path.join(dir, 'staging', String(Math.random()).slice(2));
    await fs.mkdir(staging, { recursive: true });
    return {
      jobId: 'job_1',
      runGeneration: 1,
      providerId: 'local',
      modelId: BUNDLE,
      bundleId: BUNDLE,
      input: { file: input, contentHash: 'sha256:abc', track: 0 },
      options: { language: { mode: 'prefer', tag: null }, diarize: false, timescale: 1000, ...options },
      staging,
      ...overrides,
    };
  };
  const resultOf = async (run: TranscribeRun, attempt: Awaited<ReturnType<TranscribeProvider['transcribe']>>): Promise<AsrResult> => {
    expect(attempt.outcome).toBe('completed');
    if (attempt.outcome !== 'completed') throw new Error('not completed');
    const parsed = JSON.parse(await fs.readFile(path.join(run.staging, attempt.output.path), 'utf8')) as AsrResult;
    expect(validateAsrResult(parsed, { runGeneration: run.runGeneration, assertedLanguage: run.options.language.tag ?? undefined })).toMatchObject({ ok: true });
    return parsed;
  };

  it('解成 16 kHz 单声道交给引擎，后端按构建选；引擎的词是 provider，结果写进 staging、中间文件删掉', async () => {
    await fake.control({ asrText: 'Hello everyone. Today we talk.', asrWords: [['Hello', 0, 8000], ['everyone.', 8000, 16000], ['Today', 24000, 32000], ['we', 32000, 36000], ['talk.', 36000, 48000]] });
    const run = await request();
    const { log, sink } = events();
    const attempt = await transcriber.transcribe(run, sink, new AbortController().signal);
    const result = await resultOf(run, attempt);
    expect(attempt).toMatchObject({ workerVersion: 'audiocpp_cli@0.9.10-preview', timing: { decodeMs: expect.any(Number), asrMs: expect.any(Number) } });
    expect(result.outcome).toBe('transcribed');
    expect(result.segments.map((s) => s.text)).toEqual(['Hello everyone.', 'Today we talk.']);
    expect(result.segments.flatMap((s) => s.words).every((w) => w.timingQuality === 'provider')).toBe(true);
    expect(result.segments[1]).toMatchObject({ start: 1500, end: 3000 });
    expect(result.language).toEqual({ tag: null, source: 'unknown', confidence: null });
    expect(result.provenance).toMatchObject({
      provider: 'local',
      bundleId: BUNDLE,
      models: { asr: { family: 'cohere-transcribe-2', revision: 'local' } },
      backend: 'audio-cpp',
      device: 'metal',
      workerVersion: 'audiocpp_cli@0.9.10-preview',
      inputHash: 'sha256:abc',
    });
    expect(log.phases).toEqual(['decoding', 'transcribing', 'finalizing']);
    expect(log.segments).toHaveLength(2);
    const [recorded] = await fake.recorded('asr');
    const flag = (name: string) => recorded!.args![recorded!.args!.indexOf(name) + 1];
    expect([flag('--family'), flag('--backend'), path.basename(flag('--model')!)]).toEqual(['cohere_asr2', 'metal', 'cohere.gguf']);
    expect(recorded!.args).not.toContain('--language');
    expect(await fs.readdir(run.staging)).toEqual(['result.json']);
  });

  it('断言的语言交给引擎；没断言时按文字猜，补回的字标 estimated；range 换回素材时钟；要说话人时带 diarization-unavailable', async () => {
    await fake.control({ asrText: '今天医疗。', asrWords: [[' 今', 0, 4000], ['天', 4000, 8000], ['医', 8000, 12000]] });
    const asserted = await request({}, { language: { mode: 'assert', tag: 'zh-CN' } });
    await resultOf(asserted, await transcriber.transcribe(asserted, events().sink, new AbortController().signal));
    const [first] = await fake.recorded('asr');
    expect(first!.args![first!.args!.indexOf('--language') + 1]).toBe('zh');

    const run = await request({ input: { file: input, contentHash: 'sha256:abc', track: 0, range: { start: 1000, end: 3000, timescale: 1000 } } }, { diarize: true });
    const { log, sink } = events();
    const result = await resultOf(run, await transcriber.transcribe(run, sink, new AbortController().signal));
    expect(result.language).toEqual({ tag: 'zh', source: 'detected', confidence: null });
    expect(log.languages).toEqual(['zh']);
    const words = result.segments.flatMap((s) => s.words);
    expect(words.map((w) => [w.text, w.timingQuality])).toEqual([
      ['今', 'provider'],
      ['天', 'provider'],
      ['医', 'provider'],
      ['疗。', 'estimated'],
    ]);
    expect(words[0]!.start).toBe(1000);
    expect(result.duration).toBe(3000);
    expect(result.warnings).toEqual([{ code: 'diarization-unavailable' }]);
    expect(log.warnings).toEqual([{ code: 'diarization-unavailable' }]);
  });

  it('中文（断言或猜出）的半角标点换成全角，词与时间照旧；日文与断言成别的语言时原样', async () => {
    const asrWords: Array<[string, number, number]> = [['你', 0, 4000], ['好', 4000, 8000], ['吗', 8000, 12000], [' Go', 12000, 16000], ['对', 16000, 20000]];
    await fake.control({ asrText: '你好吗?Go,对', asrWords });
    const transcribe = async (options: Partial<TranscribeRun['options']> = {}) => {
      const run = await request({}, options);
      const result = await resultOf(run, await transcriber.transcribe(run, events().sink, new AbortController().signal));
      return result.segments.flatMap((s) => s.words).map((w) => [w.text, w.start, w.timingQuality]);
    };
    const expected = [['你', 0, 'provider'], ['好', 250, 'provider'], ['吗？', 500, 'provider'], ['Go，', 750, 'provider'], ['对', 1000, 'provider']];
    expect(await transcribe()).toEqual(expected);
    expect(await transcribe({ language: { mode: 'assert', tag: 'zh-Hant' } })).toEqual(expected);
    // 半角的问号两边都不算中日文，「吗?」与「Go,」会并成一个词；换成全角才在标点处分开。
    expect((await transcribe({ language: { mode: 'assert', tag: 'en' } })).map(([text]) => text)).toEqual(['你', '好', '吗?Go,', '对']);

    await fake.control({ asrText: '何時に来ましたか?', asrWords: [['何時', 0, 8000], ['に', 8000, 10000], ['来ました', 10000, 18000], ['か', 18000, 20000]] });
    expect((await transcribe()).at(-1)![0]).toBe('か?');
  });

  it('没说话（全文为空、没有词文件）是 no-speech；没有这条音轨是 no-audio-track', async () => {
    await fake.control({ asrText: '' });
    const run = await request();
    const result = await resultOf(run, await transcriber.transcribe(run, events().sink, new AbortController().signal));
    expect(result).toMatchObject({ outcome: 'no-speech', segments: [] });

    const silent = path.join(dir, 'video-only.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10', '-t', '1', '-c:v', 'libx264', silent]);
    const noTrack = await request({ input: { file: silent, contentHash: 'sha256:def', track: 0 } });
    const none = await resultOf(noTrack, await transcriber.transcribe(noTrack, events().sink, new AbortController().signal));
    expect(none.outcome).toBe('no-audio-track');
    expect(await fake.recorded('asr')).toHaveLength(1);
  });

  it('失败：引擎退出报 crashed，读不了输入报 input-unreadable，Worker 版本变了报 version-changed', async () => {
    await fake.control({ asrFail: 'boom' });
    await expect(transcriber.transcribe(await request(), events().sink, new AbortController().signal)).rejects.toMatchObject({ kind: 'crashed' });
    await fake.control({});
    const broken = path.join(dir, 'broken.mp4');
    await fs.writeFile(broken, 'not media');
    await expect(
      transcriber.transcribe(await request({ input: { file: broken, contentHash: 'sha256:x', track: 0 } }), events().sink, new AbortController().signal),
    ).rejects.toMatchObject({ kind: 'input-unreadable' });
    await expect(
      transcriber.transcribe(await request({ expectedWorkerVersion: 'audiocpp_cli@0.9.3' }), events().sink, new AbortController().signal),
    ).rejects.toBeInstanceOf(ProviderFailure);
  });

  it('取消结束引擎进程，以 cancelled 兑现', async () => {
    await fake.control({ asrHang: true });
    const controller = new AbortController();
    const pending = transcriber.transcribe(await request(), events().sink, controller.signal);
    for (let i = 0; i < 100 && (await fake.recorded('asr')).length === 0; i++) await new Promise((r) => setTimeout(r, 50));
    controller.abort();
    await expect(pending).resolves.toMatchObject({ outcome: 'cancelled' });
  });

  it('按模型包分派：audio.cpp 的识别模型包交给引擎，别的交给 Model Worker', async () => {
    const calls: string[] = [];
    const worker: TranscribeProvider = {
      id: 'local',
      transcribe: async (run) => {
        calls.push(run.bundleId ?? '');
        return { outcome: 'cancelled', workerVersion: null };
      },
      enable: (bundleId) => calls.push(`enable:${bundleId}`),
      close: async () => {},
    };
    await fake.control({});
    const routed = routeLocalTranscribe(worker, transcriber);
    expect(routed.id).toBe('local');
    await routed.transcribe(await request({ bundleId: 'qwen3-asr-0.6b@mlx-4bit' }), events().sink, new AbortController().signal);
    const attempt = await routed.transcribe(await request(), events().sink, new AbortController().signal);
    routed.enable!('x');
    expect(calls).toEqual(['qwen3-asr-0.6b@mlx-4bit', 'enable:x']);
    expect(attempt.outcome).toBe('completed');
  });
});
