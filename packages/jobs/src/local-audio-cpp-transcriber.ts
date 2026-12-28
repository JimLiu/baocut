import { execFile, spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  COHERE_TRANSCRIBE_LANGUAGES,
  ProviderFailure,
  audioCppServerBackend,
  buildAsrResult,
  fullWidthPunctuation,
  guessTranscriptLanguage,
  noAudioResult,
  parseAudioCppVersion,
  parseAudioCppWords,
  reconcileWords,
  type AsrResult,
  type AsrWarning,
  type AudioCppWord,
  type ModelCatalog,
  type ResultContext,
  type TranscribeAttempt,
  type TranscribeProvider,
  type TranscribeRun,
  type TranscribeSink,
} from '@baocut/models';
import { audioWindow, killProcessTree } from '@baocut/process-host';
import { ModelsModelCatalog as MC } from '@baocut/protocol/messages/models/model-catalog.ts';
import { ModelsModelSelection as MS } from '@baocut/protocol/messages/models/model-selection.ts';
import { JobsLocalProvider as L } from '@baocut/protocol/messages/jobs/local-provider.ts';
import { ProvidersHttp as PH } from '@baocut/protocol/messages/providers';
import { audioCppExitFailure, runAudioCppEngine } from './audio-cpp-process.ts';
import { silentLog, type JobsLogger } from './jobs-logger.ts';
import { runFfmpeg, type MediaToolResolver } from './pipelines/ffmpeg.ts';
import { PipelineStepError } from './pipelines/pipeline.ts';

/**
 * audio.cpp 的本地转写（架构设计 §6.6；Model Worker 协议规范 §4.4「本地转写」）：Cohere Transcribe 2 与 Nano 的模型包
 * （`BundleDefinition.transcription`）不经 Model Worker，每次转写起一个内置引擎进程（`audiocpp_cli --task asr`），与 audio.cpp 的
 * 分离、音乐生成一样不常驻。交出的结果与 Model Worker 的转写同一份 `baocut.asr-result/v1`，由 JobManager 统一校验、发布与应用：
 *
 * 1. ffmpeg 把输入的第 `track` 条音轨（请求了 range 时只取这一段）解成 16 kHz 单声道 16 位 WAV；没有这条音轨时结果是
 *    `no-audio-track`，解不了是 `input-unreadable`；
 * 2. 引擎按 35 秒切块识别，全文写进 `--text-out`，词时间写进 `--words-out`；`--backend` 总是给（引擎对这一族的缺省是 CPU，
 *    按构建的 `--version` 选 GPU 后端，与合成服务相同）；断言了语言时交给 `--language`，否则由模型自动识别；
 * 3. 中文（断言的，或按文字猜出的）正文里的半角标点先换成全角（`fullWidthPunctuation`）；词与正文合并（`reconcileWords`）：
 *    引擎的词是 `provider`，正文里没有词的字按字符长度插值、标 `estimated`；按停顿、句末与段长分段（与在线 Provider 同一套
 *    规则，`buildAsrResult`）；没有说出话时（全文为空）是 `no-speech`。
 *
 * 引擎不报告识别出的语言：没有断言时按文字猜（`guessTranscriptLanguage`，只认文字本身分得清的几种），猜不出是 `unknown`。
 * 引擎不报告进度，识别中只有开始与结束；没有检查点，取消结束进程。不收识别提示（提交时就记 `hint-ignored`），不区分说话人
 * （要说话人时结果带 `diarization-unavailable`）。
 */

export interface LocalAudioCppTranscriberOptions {
  catalog: ModelCatalog;
  /** 内置引擎 `audiocpp_cli` 的路径；null 表示找不到。每次转写重新解析。 */
  engine: () => string | null;
  /** 启动引擎的环境（与本地音乐生成相同）。 */
  env: () => Promise<NodeJS.ProcessEnv>;
  ffmpeg: MediaToolResolver;
  /** 引擎后端（`metal` / `cuda` / `vulkan` / `cpu`）；null 时按构建编进去的后端选（`audioCppServerBackend`）。 */
  backend?: string | null;
  threads?: number;
  log?: JobsLogger;
  cancelGraceMs?: number;
  /** 测试用：换掉 `spawn`。 */
  spawn?: typeof spawn;
  /** 测试用：读引擎的 `--version` 输出。 */
  version?: (engine: string) => Promise<string>;
}

/** 引擎的工作采样率：Cohere Transcribe 2 读 16 kHz 单声道。 */
const SAMPLE_RATE = 16_000;
const WORK_DIR = 'audio-cpp';
const RESULT_FILE = 'result.json';
/** 解出来的音频短于这个长度就不交给引擎，直接是 `no-speech`（与在线 Provider 相同）。 */
const MIN_AUDIO_SEC = 0.05;
/** 请求的 range 比解出来的长出这么多以上时记 `range-clamped`（与在线 Provider 相同）。 */
const RANGE_CLAMP_TOLERANCE_SEC = 0.05;
const DEMUXER_ALLOWLIST = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,aac,mp3,wav,flac,ogg';

interface EngineBuild {
  version: string;
  backend: string;
}

export class LocalAudioCppTranscriber implements TranscribeProvider {
  readonly id = 'local';
  readonly #catalog: ModelCatalog;
  readonly #engine: () => string | null;
  readonly #env: () => Promise<NodeJS.ProcessEnv>;
  readonly #ffmpeg: MediaToolResolver;
  readonly #backend: string | null;
  readonly #threads: number;
  readonly #log: JobsLogger;
  readonly #cancelGraceMs: number;
  readonly #spawn: typeof spawn;
  readonly #version: (engine: string) => Promise<string>;
  readonly #builds = new Map<string, Promise<EngineBuild>>();
  readonly #active = new Set<ChildProcess>();
  #closed = false;

  constructor(options: LocalAudioCppTranscriberOptions) {
    this.#catalog = options.catalog;
    this.#engine = options.engine;
    this.#env = options.env;
    this.#ffmpeg = options.ffmpeg;
    this.#backend = options.backend ?? null;
    this.#threads = options.threads ?? Math.max(1, Math.min(8, os.availableParallelism() - 2));
    this.#log = options.log ?? silentLog;
    this.#cancelGraceMs = options.cancelGraceMs ?? 5000;
    this.#spawn = options.spawn ?? spawn;
    this.#version = options.version ?? readVersion;
  }

  /** 这个模型包是不是由这里跑（audio.cpp 的识别模型包）。 */
  handles(bundleId: string | null): boolean {
    return bundleId !== null && this.#catalog.definition(bundleId)?.transcription !== undefined;
  }

  async transcribe(run: TranscribeRun, sink: TranscribeSink, signal: AbortSignal): Promise<TranscribeAttempt> {
    if (signal.aborted) return { outcome: 'cancelled', workerVersion: null };
    if (this.#closed) throw new ProviderFailure('unavailable', L.runtimeStopping());
    const bundleId = run.bundleId;
    if (!bundleId) throw new ProviderFailure('unavailable', L.bundleRequired());
    const def = this.#catalog.definition(bundleId);
    const profile = def?.transcription;
    const asr = def?.components.asr;
    if (!profile || !asr) throw new ProviderFailure('unavailable', L.notHandled({ capability: 'transcribe' }), { bundleId });
    // 引擎只照说的写：`clean` 提交时就该挡住（模型没登记这种写法），到这里也不悄悄写成逐字稿。
    if (run.options.style === 'clean') {
      throw new ProviderFailure('load-failed', MS.styleUnsupported({ modelId: bundleId }), { reason: 'unsupported', style: 'clean', bundleId });
    }
    const engine = this.#engine();
    if (engine === null) throw new ProviderFailure('unavailable', MC.engineMissing(), { reason: 'unsupported', bundleId });
    if (this.#catalog.blocked(bundleId)) {
      const status = await this.#catalog.status(bundleId);
      throw new ProviderFailure('unavailable', L.bundleDisabled(), { reason: status?.reason ?? 'resource', state: status?.state });
    }
    const loadStart = Date.now();
    let modelDir: string | undefined;
    try {
      modelDir = (await this.#catalog.bundleFor(bundleId)).components.asr?.dir;
    } catch (error) {
      throw new ProviderFailure('load-failed', L.loadFailed({ reason: error instanceof Error ? error.message : String(error) }), { bundleId });
    }
    if (!modelDir) throw new ProviderFailure('load-failed', L.notHandled({ capability: 'transcribe' }), { bundleId });
    const build = await this.#build(engine);
    const workerVersion = `audiocpp_cli@${build.version}`;
    if (run.expectedWorkerVersion && run.expectedWorkerVersion !== workerVersion) {
      throw new ProviderFailure('version-changed', L.workerVersionChanged(), { expected: run.expectedWorkerVersion, actual: workerVersion });
    }
    const loadMs = Date.now() - loadStart;

    const work = path.join(run.staging, WORK_DIR);
    await fs.mkdir(work, { recursive: true });
    try {
      const range = run.input.range;
      const offsetSec = range ? range.start / range.timescale : 0;
      const requestedSec = range ? (range.end - range.start) / range.timescale : null;
      const context: ResultContext = {
        providerId: 'local',
        modelId: bundleId,
        workerVersion,
        contentHash: run.input.contentHash,
        runGeneration: run.runGeneration,
        timescale: run.options.timescale,
        language: run.options.language,
        offsetSec,
        local: { bundleId, family: asr.family, revision: asr.revision, backend: 'audio-cpp', device: build.backend },
      };

      // 1. 解码
      sink.phase('decoding');
      const decodeStart = Date.now();
      const input = path.join(work, 'input.wav');
      const window = audioWindow(offsetSec, requestedSec);
      try {
        await runFfmpeg(
          this.#ffmpeg,
          [
            '-y',
            '-v',
            'error',
            '-nostdin',
            '-format_whitelist',
            DEMUXER_ALLOWLIST,
            ...window.inputArgs,
            '-i',
            `file:${run.input.file}`,
            '-map',
            `0:a:${run.input.track}`,
            '-vn',
            '-sn',
            '-dn',
            ...(window.filters.length > 0 ? ['-af', window.filters.join(',')] : []),
            '-ac',
            '1',
            '-ar',
            String(SAMPLE_RATE),
            '-c:a',
            'pcm_s16le',
            '-f',
            'wav',
            `file:${input}`,
          ],
          { signal },
        );
      } catch (error) {
        if (signal.aborted) return { outcome: 'cancelled', workerVersion };
        if (error instanceof PipelineStepError && error.code === 'TRANSCODE_FAILED') {
          if (String(error.details?.stderr ?? '').includes('matches no streams')) {
            sink.phase('finalizing');
            return await this.#write(run, noAudioResult(context), workerVersion, { loadMs, decodeMs: Date.now() - decodeStart });
          }
          throw new ProviderFailure('input-unreadable', L.assetUnreadable(), { file: run.input.file, ...error.details });
        }
        throw error;
      }
      const decodedSec = await wavSeconds(input);
      const decodeMs = Date.now() - decodeStart;
      const warnings: AsrWarning[] = [];
      const warn = (warning: AsrWarning) => {
        warnings.push(warning);
        sink.warning(warning);
      };
      if (requestedSec !== null && requestedSec - decodedSec > RANGE_CLAMP_TOLERANCE_SEC) {
        warn({ code: 'range-clamped', detail: PH.rangeClamped({ decoded: decodedSec.toFixed(3), requested: requestedSec.toFixed(3) }).text });
      }
      if (run.options.diarize) warn({ code: 'diarization-unavailable' });
      if (decodedSec < MIN_AUDIO_SEC) {
        sink.phase('finalizing');
        return await this.#write(run, buildAsrResult({ chunks: [], context, decodedSec, warnings }), workerVersion, { loadMs, decodeMs });
      }

      // 2. 识别
      sink.phase('transcribing');
      sink.progress({ phase: 'transcribing', done: 0, total: round(decodedSec), unit: 'seconds' });
      const asrStart = Date.now();
      const wordsFile = path.join(work, 'words.json');
      const textFile = path.join(work, 'text.txt');
      const language = run.options.language;
      const args = [
        '--task',
        'asr',
        '--family',
        profile.family,
        '--model',
        path.join(modelDir, profile.file),
        '--backend',
        build.backend,
        '--threads',
        String(this.#threads),
        '--audio',
        input,
        '--words-out',
        wordsFile,
        '--text-out',
        textFile,
      ];
      if (language.mode === 'assert') args.push('--language', primaryLanguage(language.tag));
      const exit = await runAudioCppEngine({
        spawn: this.#spawn,
        engine,
        args,
        cwd: work,
        env: await this.#env(),
        signal,
        cancelGraceMs: this.#cancelGraceMs,
        active: this.#active,
        log: this.#log,
        jobId: run.jobId,
      });
      if (exit.cancelled) return { outcome: 'cancelled', workerVersion };
      if (exit.code !== 0) throw audioCppExitFailure(exit);
      // 没说出话时引擎不写词文件，全文为空。
      const engineText = (await readOptional(textFile))?.trim() ?? '';
      const rawWords = await readOptional(wordsFile);
      let engineWords: AudioCppWord[] = [];
      if (rawWords !== null) {
        let parsed: AudioCppWord[] | null = null;
        try {
          parsed = parseAudioCppWords(JSON.parse(rawWords), SAMPLE_RATE);
        } catch {
          parsed = null;
        }
        if (parsed === null) throw new ProviderFailure('protocol', L.inferenceFailed({ code: 'AUDIOCPP_WORDS_INVALID' }), { tail: exit.tail });
        engineWords = parsed;
      }
      const asrMs = Date.now() - asrStart;

      // 3. 合成结果
      sink.progress({ phase: 'transcribing', done: round(decodedSec), total: round(decodedSec), unit: 'seconds' });
      sink.phase('finalizing');
      const tag = language.mode === 'assert' ? language.tag : guessTranscriptLanguage(engineText, COHERE_TRANSCRIBE_LANGUAGES);
      if (language.mode !== 'assert' && tag) sink.language(tag, null);
      const text = tag && primaryLanguage(tag) === 'zh' ? fullWidthPunctuation(engineText) : engineText;
      const words = reconcileWords(text, engineWords, tag, decodedSec);
      const chunks = text ? [{ startSec: 0, endSec: decodedSec, transcript: { text, words, language: language.mode === 'assert' ? null : tag } }] : [];
      const result = buildAsrResult({ chunks, context, decodedSec, warnings });
      for (const segment of result.segments) sink.segment(segment);
      return await this.#write(run, result, workerVersion, { loadMs, decodeMs, vadMs: 0, asrMs, alignMs: 0, speechSeconds: round(decodedSec) });
    } finally {
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
    }
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const child of this.#active) killProcessTree(child, 'SIGTERM');
  }

  /** 结果写进 staging 的 `result.json`（与在线 Provider 相同）。 */
  async #write(
    run: TranscribeRun,
    result: AsrResult,
    workerVersion: string,
    timing: NonNullable<Extract<TranscribeAttempt, { outcome: 'completed' }>['timing']>,
  ): Promise<TranscribeAttempt> {
    const bytes = Buffer.from(`${JSON.stringify(result)}\n`, 'utf8');
    try {
      await fs.writeFile(path.join(run.staging, RESULT_FILE), bytes);
    } catch (error) {
      throw new ProviderFailure('output-unwritable', L.stagingUnwritable(), { reason: error instanceof Error ? error.message : String(error) });
    }
    return {
      outcome: 'completed',
      output: { path: RESULT_FILE, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
      workerVersion,
      timing,
    };
  }

  /** 引擎的构建（`audiocpp_cli --version`）：版本取第一行，读不出时用文件名；后端按 `backends:` 行选。按路径缓存。 */
  #build(engine: string): Promise<EngineBuild> {
    let build = this.#builds.get(engine);
    if (!build) {
      build = this.#version(engine).then((output) => ({
        version: parseAudioCppVersion(output) ?? path.basename(engine),
        backend: this.#backend ?? audioCppServerBackend(output),
      }));
      this.#builds.set(engine, build);
    }
    return build;
  }
}

function readVersion(engine: string): Promise<string> {
  return new Promise((resolve) => {
    execFile(engine, ['--version'], { timeout: 10_000, windowsHide: true }, (_error, stdout, stderr) => resolve(`${stdout}\n${stderr}`));
  });
}

async function readOptional(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** 16 位单声道 WAV 的时长：`data` 块的长度 ÷ 每秒字节数（ffmpeg 写的头，只读开头）。 */
async function wavSeconds(file: string): Promise<number> {
  const handle = await fs.open(file, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await handle.read(head, 0, head.length, 0);
    const bytes = head.subarray(0, bytesRead);
    let offset = 12;
    while (offset + 8 <= bytes.length) {
      const id = bytes.toString('ascii', offset, offset + 4);
      const size = bytes.readUInt32LE(offset + 4);
      if (id === 'data') {
        const { size: fileSize } = await handle.stat();
        // ffmpeg 不能回写头时 `data` 的长度是 0 或 0xFFFFFFFF：按文件的其余部分算。
        const length = size === 0 || size === 0xffffffff ? fileSize - offset - 8 : Math.min(size, fileSize - offset - 8);
        return length / (SAMPLE_RATE * 2);
      }
      offset += 8 + size + (size % 2);
    }
    return 0;
  } finally {
    await handle.close();
  }
}

/** BCP 47 标签的主语言子标签（引擎的 `--language` 认的是 ISO 639-1）。 */
function primaryLanguage(tag: string): string {
  return tag.split('-')[0]!.toLowerCase();
}

function round(seconds: number): number {
  return Math.round(seconds * 1000) / 1000;
}

/**
 * 按模型包分派转写：audio.cpp 的识别模型包交给内置引擎，别的交给 Model Worker（`LocalProvider`）。本机转写、模型包自检与节点
 * 服务都经这里。
 */
export function routeLocalTranscribe(worker: TranscribeProvider, audioCpp: LocalAudioCppTranscriber): TranscribeProvider {
  return {
    id: worker.id,
    transcribe: (run, sink, signal) => (audioCpp.handles(run.bundleId) ? audioCpp.transcribe(run, sink, signal) : worker.transcribe(run, sink, signal)),
    ...(worker.enable ? { enable: (bundleId: string) => worker.enable!(bundleId) } : {}),
    close: async () => {
      await Promise.all([worker.close(), audioCpp.close()]);
    },
  };
}
