import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUDIO_CPP_TRANSCRIBE_BUNDLES,
  MODEL_ASSETS_ENV,
  ModelCatalog,
  ProviderFailure,
  SENSEVOICE_SMALL_BUNDLE,
  validateAsrResult,
  voiceActivityModelFile,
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
 * audio.cpp 的本地转写（Cohere Transcribe 2、TinyASR、SenseVoice Small，Model Worker 协议规范 §4.4「本地转写」）：每次转写起一个引擎进程。引擎是假的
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
/** 与内置模型包同样的跑法（`transcription` 照抄），权重是原地引用的本机文件。 */
const SENSE = 'sense-test@audio-cpp-q8';
const TINY = 'tiny-test@audio-cpp-q4';
const TINY_ZH = 'tiny-zh-test@audio-cpp-q4';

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
    for (const [bundleId, builtinId] of [
      [SENSE, SENSEVOICE_SMALL_BUNDLE],
      [TINY, 'tinyasr-fr-de@audio-cpp-q4'],
      [TINY_ZH, 'tinyasr-zh@audio-cpp-q4'],
    ] as const) {
      const builtin = AUDIO_CPP_TRANSCRIBE_BUNDLES.find((b) => b.bundleId === builtinId)!;
      const { family } = builtin.components.asr!;
      catalog.register({
        definition: {
          ...builtin,
          bundleId,
          components: { asr: { family, repo: `audio-cpp-added/${family}-${bundleId.split('@')[0]}`, revision: 'local', local: { path: file, size: 7 } } },
        },
        manifest: null,
        info: { kind: 'local-file', family: builtin.transcription!.family, familyName: builtin.label, source: file },
      });
    }
    // 48 kHz 立体声、带视频的输入：引擎只收 16 kHz 单声道，先解码换算。
    input = path.join(dir, 'input.mp4');
    execFileSync('ffmpeg', [
      '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=10',
      '-t', '4', '-ac', '2', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', input,
    ]);
    transcriber = new LocalAudioCppTranscriber({ catalog, engine: () => fake.cli, env, ffmpeg, threads: 2, cancelGraceMs: 200 });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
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

  /** 命令行里这个参数的每一个值。 */
  const flags = (args: readonly string[] | undefined, name: string) => (args ?? []).flatMap((arg, i) => (arg === name ? [args![i + 1]!] : []));

  it('SenseVoice：先检测语音，再识别；标签去掉、给出语言，太短的词补到下一个词', async () => {
    await fake.control({
      vadSegments: [[0, 24000], [32000, 48000]],
      asrText: '<|zh|><|NEUTRAL|><|Speech|><|withitn|>你好,世界。<|zh|><|NEUTRAL|><|Speech|><|withitn|>再见。',
      asrWords: [['你', 0, 960], ['好,', 3200, 4160], ['世', 9600, 10560], ['界。', 22400, 23360], ['再', 32000, 32960], ['见。', 36800, 37760]],
    });
    const run = await request({ bundleId: SENSE, modelId: SENSE });
    const { log, sink } = events();
    const attempt = await transcriber.transcribe(run, sink, new AbortController().signal);
    const result = await resultOf(run, attempt);
    expect(log.phases).toEqual(['decoding', 'vad', 'transcribing', 'finalizing']);
    expect(log.languages).toEqual(['zh']);
    expect(result.language).toEqual({ tag: 'zh', source: 'detected', confidence: null });
    const words = result.segments.flatMap((s) => s.words);
    expect(words.map((w) => w.text).join('')).toBe('你好，世界。再见。');
    // 0.06 秒的词补到下一个词的起点（200 ms），最多补 0.3 秒（560 ms），不越过语音段的结尾（1500 ms）。
    expect(words.map((w) => [w.start, w.end])).toEqual([[0, 200], [200, 560], [600, 960], [1400, 1500], [2000, 2300], [2300, 2660]]);
    expect(attempt).toMatchObject({ timing: { speechSeconds: 2.5, vadMs: expect.any(Number) } });

    const [vad] = await fake.recorded('vad');
    const [asr] = await fake.recorded('asr');
    expect([flags(vad!.args, '--family'), flags(vad!.args, '--backend'), flags(vad!.args, '--model')]).toEqual([['silero_vad'], ['cpu'], [voiceActivityModelFile()]]);
    expect(flags(asr!.args, '--family')).toEqual(['sense_asr']);
    expect(flags(asr!.args, '--session-option')).toEqual([`sense_asr.vad_model_path=${voiceActivityModelFile()}`]);
    expect(flags(asr!.args, '--request-option')).toEqual(['return_timestamps=true', 'keep_tags=true']);
    expect(asr!.args).not.toContain('--language');
    expect(await fs.readdir(run.staging)).toEqual(['result.json']);
  });

  it('SenseVoice：断言的语言交给引擎，也写进结果，不看标签', async () => {
    await fake.control({ asrText: '<|zh|><|NEUTRAL|><|Speech|><|withitn|>你好,世界。' });
    const run = await request({ bundleId: SENSE, modelId: SENSE }, { language: { mode: 'assert', tag: 'yue' } });
    const { log, sink } = events();
    const result = await resultOf(run, await transcriber.transcribe(run, sink, new AbortController().signal));
    expect(result.language).toMatchObject({ tag: 'yue', source: 'asserted' });
    expect(result.segments.map((s) => s.text).join('')).toBe('你好，世界。');
    expect(log.languages).toEqual([]);
    expect(flags((await fake.recorded('asr'))[0]!.args, '--language')).toEqual(['yue']);
  });

  it('SenseVoice：没有人说话时是 no-speech，不跑识别；检测失败照引擎失败报', async () => {
    await fake.control({ vadSegments: [], asrText: '<|en|><|EMO_UNKNOWN|><|Speech|><|withitn|>I.' });
    const run = await request({ bundleId: SENSE, modelId: SENSE });
    const attempt = await transcriber.transcribe(run, events().sink, new AbortController().signal);
    expect(await resultOf(run, attempt)).toMatchObject({ outcome: 'no-speech', segments: [] });
    expect(attempt).toMatchObject({ timing: { asrMs: 0, speechSeconds: 0 } });
    expect(await fake.recorded('asr')).toEqual([]);

    await fake.control({ vadFail: 'boom' });
    await expect(
      transcriber.transcribe(await request({ bundleId: SENSE, modelId: SENSE }), events().sink, new AbortController().signal),
    ).rejects.toMatchObject({ kind: 'crashed' });
    expect(await fake.recorded('asr')).toEqual([]);
  });

  it('SenseVoice：语音检测模型的文件不在是安装不完整（APP_FILE_MISSING），不改用别的切法', async () => {
    const assets = path.join(dir, 'empty-assets');
    await fs.mkdir(assets);
    vi.stubEnv(MODEL_ASSETS_ENV, assets);
    await expect(
      transcriber.transcribe(await request({ bundleId: SENSE, modelId: SENSE }), events().sink, new AbortController().signal),
    ).rejects.toMatchObject({ kind: 'input-unreadable', details: { code: 'APP_FILE_MISSING' } });
    expect(await fake.recorded('asr')).toEqual([]);
    // 不用语音检测的模型不受影响。
    const run = await request();
    await resultOf(run, await transcriber.transcribe(run, events().sink, new AbortController().signal));
  });

  it('TinyASR：没有断言时用认得的偏好，结果的语言是它；要词时间；认几种语言却没有可给的就拒绝', async () => {
    await fake.control({ asrText: 'Guten Morgen.', asrWords: [['Guten', 0, 640], ['Morgen.', 8000, 16000]] });
    const run = await request({ bundleId: TINY, modelId: TINY }, { language: { mode: 'prefer', tag: 'de-AT' } });
    const { log, sink } = events();
    const result = await resultOf(run, await transcriber.transcribe(run, sink, new AbortController().signal));
    expect(log.phases).toEqual(['decoding', 'transcribing', 'finalizing']);
    expect(result.language).toEqual({ tag: 'de', source: 'detected', confidence: null });
    expect(result.segments.flatMap((s) => s.words).map((w) => [w.text, w.start, w.end])).toEqual([['Guten', 0, 340], ['Morgen.', 500, 1000]]);
    const [recorded] = await fake.recorded('asr');
    expect(flags(recorded!.args, '--language')).toEqual(['de']);
    expect(flags(recorded!.args, '--request-option')).toEqual(['return_timestamps=true']);
    expect(await fake.recorded('vad')).toEqual([]);

    await expect(
      transcriber.transcribe(await request({ bundleId: TINY, modelId: TINY }, { language: { mode: 'prefer', tag: 'ja' } }), events().sink, new AbortController().signal),
    ).rejects.toMatchObject({ kind: 'load-failed', details: { reason: 'unsupported', languages: ['fr', 'de'] } });
    expect(await fake.recorded('asr')).toHaveLength(1);
  });

  it('TinyASR：只认一种语言的包不用给语言；台湾、香港的中文按 zh-Hant 要繁体', async () => {
    await fake.control({ asrText: '今天。' });
    const plain = await request({ bundleId: TINY_ZH, modelId: TINY_ZH });
    expect((await resultOf(plain, await transcriber.transcribe(plain, events().sink, new AbortController().signal))).language.tag).toBe('zh');
    const taiwan = await request({ bundleId: TINY_ZH, modelId: TINY_ZH }, { language: { mode: 'assert', tag: 'zh-TW' } });
    expect((await resultOf(taiwan, await transcriber.transcribe(taiwan, events().sink, new AbortController().signal))).language.tag).toBe('zh-TW');
    expect((await fake.recorded('asr')).map((r) => flags(r.args, '--language'))).toEqual([['zh'], ['zh-Hant']]);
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
