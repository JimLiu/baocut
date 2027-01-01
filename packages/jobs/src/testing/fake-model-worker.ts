/**
 * 假的 Model Worker：一个 Node 脚本，按 Model Worker 协议规范说话（hello、load、unload、status、run、cancel，
 * `model.phase` / `job.phase` / `job.progress` / `job.segment` / `job.language` / `job.warning` 事件，
 * staging 里的 `segments.jsonl` 与 `result.json`）。测试不需要真实的 Rust Worker。
 *
 * 用法：`node fake-model-worker.ts [--control <file>] --parent-pid <pid>`
 *
 * 故障注入：模型包 ID 里 `#` 之后用逗号分隔的标记，或者控制文件 `{ "faults": [...], "transcript": "..." }`
 * （控制文件在每次 `model.load` / `job.run` 时重新读取）：
 *
 * - `crash-on-run`：第一段之后 `process.exit(70)`；
 * - `crash-once`：只在 `runGeneration === 1` 时这样崩溃（Runtime 的自动重试用 2，所以第二次成功）；
 * - `hang-on-cancel`：收到 `job.cancel` 照常确认，但任务再也不返回（Runtime 要在期限后结束进程）；
 * - `slow`：20 段，每 300 ms 一段；
 * - `slow-load`：`model.load` 要 1 秒；
 * - 控制文件 `helloDelayMs`：延迟握手回应，模拟首次 GPU 内核编译；
 * - `invalid-output`：第二段的 start 早于第一段的 end（违反单调）；
 * - `load-fail:<code>`：`model.load` 返回这个错误码；
 * - `run-error:<code>`：`job.run` 返回这个错误码（`WORKER_PANIC` 之后进程退出，与规范一致；识别的 `OUTPUT_INVALID`
 *   像自检不过的 Worker 一样不可重试，带 `details.problems`）；
 * - `no-speech`：`outcome: 'no-speech'`，没有分段。
 *
 * 说话人区分（`options.diarize`）：模型包带 `segmentation` 与 `speaker` 组件（装了「说话人区分」模型包）时，识别之后进
 * `diarizing` 阶段，单数段是 `spk-1`、双数段是 `spk-2`（段与词都标；流式的段不带）；不带这两个组件时报
 * `diarization-unavailable` 警告。
 *
 * 识别：`capabilities`（默认 `['transcribe']`）含 `transcribe` 时 `transcribeFamilies` 默认列出全部识别 family，控制文件的
 * `transcribeFamilies` 可以收窄。`record` 给出时，每次 `job.run` 的参数追加一行到那个文件。本地语音合成不在合同里（第 2 版起
 * 由内置的 audio.cpp 引擎执行）：`capability: 'synthesize'` 的 `job.run` 与真的 Worker 一样是 `INVALID_PARAMS`。
 *
 * 转写检查点：`checkpoints` 默认随 `transcribe` 声明 `['transcribe']`；`job.run` 带了 `checkpoint` 时开跑前往那个文件追加一行
 * `{ "runGeneration": n }`（不读它）。
 *
 * 人声分离（`capability: 'separate'`）：`capabilities` 含 `separate` 时报告它，`separateFamilies` 默认 `['htdemucs-ft', 'stem-fission']`。
 * 分离按 `options.sampleRate`（null 为 44100）写 16-bit 立体声 `vocals.wav`（440 Hz）与 `background.wav`（110 Hz，
 * 比人声低 12 dB），长度是控制文件的 `separateSeconds`，没有时输入是 WAV 就取它的时长，否则 1 秒；4 步进度；输入不存在时
 * `INPUT_UNREADABLE`，`slow` 每步 200 ms，`silent-output` 时人声是静音。
 *
 * 已有转写的说话人区分（`capability: 'diarize'`）：`capabilities` 含 `diarize` 时报告它。前一半的词是 `spk-1`、后一半是
 * `spk-2`（只有一个词时只有 `spk-1`），写 staging 里的 `speakers.json`；2 步进度，输入不存在时 `INPUT_UNREADABLE`，`slow` 每步 200 ms。
 *
 * 本地文生图（`capability: 'image'`）：控制文件的 `capabilities` 含 `image` 时 `worker.hello` 才报告它，`imageFamilies`
 * 默认列出全部文生图 family，控制文件的 `imageFamilies` 可以收窄。生图按请求的宽高写一张渐变的 RGB PNG，故障标记
 * `flat-output` 写一整片纯色，`slow` 每步 200 ms。
 *
 * 本地图片放大（`capability: 'upscale'`）：`capabilities` 含 `upscale` 时报告它，`upscaleFamilies` 默认 `['kandinsky-image-sr']`。
 * 输入只认 PNG（读文件头的宽高，读不出是 `INPUT_UNREADABLE`），倍数只收 1、2、4、创意 0–8（否则 `MODEL_UNSUPPORTED`），按
 * 宽高乘倍数写 staging 里的 `upscaled.png`（渐变）；2 块的进度（`tiles`，从 0 开始），`slow` 每块 200 ms，`run-error:<code>` 照常。
 *
 * 本地音乐生成（`capability: 'music'`）：`capabilities` 含 `music` 时报告它，`musicFamilies` 默认 `['groova-music']`。写一首 2 秒的
 * 48 kHz 双声道 WAV 到 staging 里的 `music.wav`（一个音），进度是写出的秒数、没有总数；故障标记 `truncated` 报到了上限，
 * `silent-output` 写静音，`slow` 每秒 200 ms，`run-error:<code>` 照常。
 *
 * 本机 embedding（`embed.run`，§2.5.6）：`capabilities` 含 `embed` 时报告它与 `embeddingCapabilities`（family 默认
 * `['embeddinggemma2-litert']`，控制文件的 `embeddingFamilies` 可以收窄）。每条文本按字符二元组哈希成 `outputSize` 维、归一化的
 * 向量（字面相近 → 余弦高），base64 编码；`embed-too-long:<i>` 时第 i 条（从 0 数）报 `INPUT_TOO_LONG`，`slow` 时一批 200 ms，
 * 运行期间状态是 `busy`。`record` 给出时参数同样追加到那个文件。图片（`images`）读出文件内容当文字哈希；加载时没带 `vision` 报
 * `MODEL_UNSUPPORTED`，文件读不了报 `INPUT_UNREADABLE`。`loads` 给出时每次 `model.load` 的 `{ bundleId, device, vision }` 追加到那个文件。
 * 后端：`mlx`、`coreml`、`candle`、`ggml` 与 `litert-lm` 都报可用；控制文件的 `unavailableBackends`（后端 → 原因，例如
 * `{ "mlx": "no-metal-device" }`）把它们报成不可用，模拟拿不到 Metal 设备的 Mac（没有 GPU 的虚拟机、继承了沙箱的进程）。
 * `litert-lm` 后端的设备默认 `['cpu']`，控制文件的 `litertDevices` 可以改（`['metal', 'cpu']` 模拟 macOS 的 GPU）：像真的 Worker 一样，
 * 文字与图片都在加载时给的 `metal` 上算（真的 Worker 图像编码器在 CPU、主干在 GPU，报主干的设备）；故障标记 `gpu-fallback`
 * 模拟 GPU 起不来、退回 CPU。
 *
 * 听一小段（`listen.run`，§2.5.8）：`capabilities` 含 `listen` 时报告它。声音里 `freshFromMs` 之后有不是 0 的样本就算有人声，
 * 文字是控制文件的 `heard`（默认 `testing one two three`）；`listenMs` 是一次要多久，`listen-error:<code>` 返回这个错误码，
 * `crash-on-listen` 直接退出。`record` 给出时追加 `{ method, requestId, language, freshFromMs, seconds }`（不记声音本身）。
 *
 * 本文件不引用仓库里的任何包：它作为独立脚本运行。
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import zlib from 'node:zlib';

const WORKER_VERSION = '0.0.0-fake';
const DEFAULT_TRANSCRIPT = 'testing one two three baocut is ready';
/** `clean` 写法去掉的「口癖」。 */
const FAKE_FILLERS = new Set(['um', 'uh', 'えー', 'あの']);

const TRANSCRIBE_FAMILIES = ['qwen3-asr', 'whisper-mlx', 'whisper-coreml', 'whisper-ggml', 'moss-transcribe-diarize', 'haas'];
const SEPARATE_FAMILIES = ['htdemucs-ft', 'stem-fission'];
const IMAGE_FAMILIES = ['qwen-image'];
const UPSCALE_FAMILIES = ['kandinsky-image-sr'];
const MUSIC_FAMILIES = ['groova-music'];

interface Request {
  id: number;
  method: string;
  params: Record<string, unknown>;
}

interface Control {
  helloDelayMs?: number;
  faults?: string[];
  transcript?: string;
  capabilities?: string[];
  transcribeFamilies?: string[];
  checkpoints?: string[];
  separateFamilies?: string[];
  separateSeconds?: number;
  imageFamilies?: string[];
  upscaleFamilies?: string[];
  musicFamilies?: string[];
  embeddingFamilies?: string[];
  litertDevices?: string[];
  unavailableBackends?: Record<string, string>;
  record?: string;
  loads?: string;
  heard?: string;
  listenMs?: number;
}

interface Bundle {
  bundleId: string;
  backend: string;
  device: string;
  components: Record<string, { family: string; revision: string }>;
  vision?: { tokensPerImage?: number };
}

interface RunningJob {
  jobId: string;
  phase: string;
  startedAt: string;
  cancelled: boolean;
}

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const controlFile = argValue('--control');
const parentPid = Number(argValue('--parent-pid') ?? process.ppid);

let state: 'empty' | 'loading' | 'ready' | 'busy' | 'unloading' = 'empty';
let bundle: Bundle | null = null;
let job: RunningJob | null = null;

const send = (message: unknown): void => {
  process.stdout.write(`${JSON.stringify(message)}\n`);
};
const respond = (id: number, result: unknown) => send({ id, result });
const fail = (id: number, code: string, message: string, retryable = false, details?: unknown) =>
  send({ id, error: { code, message, retryable, ...(details !== undefined ? { details } : {}) } });
const emit = (event: string, params: unknown) => send({ event, params });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** `worker.hello` 的 `backends`：控制文件的 `unavailableBackends` 里的后端报不可用（带原因、没有设备）。 */
function backendStatuses(): Array<{ id: string; available: boolean; reason?: string; devices: string[] }> {
  const unavailable = control().unavailableBackends ?? {};
  const all: Array<[string, string[]]> = [
    ['mlx', ['metal']],
    ['coreml', ['ane']],
    ['candle', ['cpu']],
    ['ggml', ['cpu']],
    ['litert-lm', control().litertDevices ?? ['cpu']],
  ];
  return all.map(([id, devices]) =>
    unavailable[id] ? { id, available: false, reason: unavailable[id], devices: [] } : { id, available: true, devices },
  );
}

function control(): Control {
  if (!controlFile) return {};
  try {
    return JSON.parse(fs.readFileSync(controlFile, 'utf8')) as Control;
  } catch {
    return {};
  }
}

function faults(): string[] {
  const fromId = bundle?.bundleId.includes('#') ? bundle.bundleId.slice(bundle.bundleId.indexOf('#') + 1).split(',') : [];
  return [...fromId, ...(control().faults ?? [])].filter(Boolean);
}

function fault(name: string): boolean {
  return faults().includes(name);
}

function faultArg(prefix: string): string | null {
  const found = faults().find((f) => f.startsWith(`${prefix}:`));
  return found ? found.slice(prefix.length + 1) : null;
}

// ---- 看护：stdin 关闭或父进程不在就退出（协议规范 §1） ----

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on('line', (line) => {
  let request: Request;
  try {
    request = JSON.parse(line) as Request;
  } catch {
    process.stderr.write('fake-model-worker: 无法解析的请求行\n');
    process.exit(2);
  }
  void handle(request);
});
lines.on('close', () => process.exit(0));
setInterval(() => {
  if (process.ppid !== parentPid) process.exit(0);
}, 2000).unref();
process.stderr.write(`fake-model-worker ${WORKER_VERSION} pid ${process.pid}\n`);

async function handle(request: Request): Promise<void> {
  const { id, method, params } = request;
  switch (method) {
    case 'worker.hello':
      if (params.contractVersion !== 2) return fail(id, 'CONTRACT_MISMATCH', '合同版本不符');
      if (control().helloDelayMs) await sleep(control().helloDelayMs!);
      return respond(id, {
        workerVersion: WORKER_VERSION,
        contractVersion: 2,
        pid: process.pid,
        backends: backendStatuses(),
        capabilities: control().capabilities ?? ['transcribe'],
        transcribeFamilies: (control().capabilities ?? ['transcribe']).includes('transcribe')
          ? (control().transcribeFamilies ?? TRANSCRIBE_FAMILIES)
          : [],
        checkpoints: control().checkpoints ?? ((control().capabilities ?? ['transcribe']).includes('transcribe') ? ['transcribe'] : []),
        separateFamilies: (control().capabilities ?? []).includes('separate') ? (control().separateFamilies ?? SEPARATE_FAMILIES) : [],
        imageFamilies: (control().capabilities ?? []).includes('image') ? (control().imageFamilies ?? IMAGE_FAMILIES) : [],
        upscaleFamilies: (control().capabilities ?? []).includes('upscale') ? (control().upscaleFamilies ?? UPSCALE_FAMILIES) : [],
        musicFamilies: (control().capabilities ?? []).includes('music') ? (control().musicFamilies ?? MUSIC_FAMILIES) : [],
        ...((control().capabilities ?? []).includes('embed')
          ? {
              embeddingCapabilities: {
                families: control().embeddingFamilies ?? ['embeddinggemma2-litert'],
                outputSizes: [128, 256, 512, 768],
                maxBatch: 16,
                maxInputTokens: 2048,
                inputs: ['text', 'image'],
                maxImageBatch: 4,
              },
            }
          : {}),
      });
    case 'model.load': {
      if (state !== 'empty') return fail(id, 'ALREADY_LOADED', '已经加载了一个模型包');
      const next = params.bundle as Bundle | undefined;
      if (!next || typeof next.bundleId !== 'string') return fail(id, 'INVALID_PARAMS', '缺少 bundle');
      bundle = next;
      const loads = control().loads;
      if (loads)
        fs.appendFileSync(loads, `${JSON.stringify({ bundleId: next.bundleId, device: next.device, vision: next.vision ?? null })}\n`);
      const loadFailure = faultArg('load-fail');
      if (loadFailure) {
        bundle = null;
        return fail(id, loadFailure, '模拟的加载失败', false, { file: 'model.safetensors' });
      }
      state = 'loading';
      emit('model.phase', { phase: 'loading-weights' });
      if (fault('slow-load')) await sleep(1000);
      emit('model.phase', { phase: 'warming-up' });
      state = 'ready';
      return respond(id, { loaded: true, residentBytes: null, warmupMs: 1 });
    }
    case 'model.unload':
      state = 'empty';
      bundle = null;
      return respond(id, { unloaded: true });
    case 'worker.status':
      return respond(id, {
        state,
        bundleId: bundle?.bundleId ?? null,
        job: job ? { jobId: job.jobId, phase: job.phase, startedAt: job.startedAt } : null,
        memory: null,
      });
    case 'job.run': {
      if (state !== 'ready') return fail(id, 'WORKER_BUSY', `Worker 状态是 ${state}`);
      const record = control().record;
      if (record) fs.appendFileSync(record, `${JSON.stringify(params)}\n`);
      if (params.capability === 'separate') return separate(id, params);
      if (params.capability === 'image') return image(id, params);
      if (params.capability === 'upscale') return upscale(id, params);
      if (params.capability === 'music') return music(id, params);
      if (params.capability === 'diarize') return diarize(id, params);
      if (params.capability === 'synthesize') return fail(id, 'INVALID_PARAMS', '合同里没有本地语音合成');
      return run(id, params);
    }
    case 'embed.run': {
      if (state !== 'ready') return fail(id, 'WORKER_BUSY', `Worker 状态是 ${state}`, true, { state });
      const record = control().record;
      if (record) fs.appendFileSync(record, `${JSON.stringify({ method, ...params })}\n`);
      return embed(id, params);
    }
    case 'listen.run': {
      if (state !== 'ready') return fail(id, 'WORKER_BUSY', 'the worker is not ready for a job', true, { state });
      return listen(id, params);
    }
    case 'job.cancel':
      if (!job || job.jobId !== params.jobId) return fail(id, 'NOT_FOUND', '没有这个任务');
      job.cancelled = true;
      return respond(id, { acknowledged: true });
    default:
      return fail(id, 'UNKNOWN_METHOD', `未知方法 ${method}`);
  }
}

interface FakeWord {
  start: number;
  end: number;
  text: string;
  confidence: number | null;
  timingQuality: 'estimated';
  speakerId?: string;
}

async function run(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const runGeneration = Number(params.runGeneration);
  const staging = String(params.staging);
  const input = params.input as { contentHash: string };
  const options = params.options as {
    language: { mode: 'assert'; tag: string } | { mode: 'prefer'; tag: string | null };
    diarize: boolean;
    style?: 'verbatim' | 'clean';
    timescale: number;
  };
  // 写法（§2.5.1）：只有 `haas` 收 `clean`，别的模型族在读音频之前拒绝。
  if (options.style === 'clean' && bundle!.components.asr?.family !== 'haas') {
    fail(id, 'MODEL_UNSUPPORTED', 'the loaded model cannot write the clean transcript style', false, { style: 'clean', reason: 'unsupported-style' });
    return;
  }
  const current: RunningJob = { jobId, phase: 'decoding', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const finish = (result: unknown) => {
    job = null;
    state = 'ready';
    respond(id, result);
  };

  const runError = faultArg('run-error');
  if (runError) {
    job = null;
    state = 'ready';
    if (runError === 'OUTPUT_INVALID') {
      fail(id, runError, 'the assembled result failed self-validation', false, { problems: ['模拟的自检问题'] });
      return;
    }
    fail(id, runError, '模拟的推理失败', true);
    if (runError === 'WORKER_PANIC') process.exit(101);
    return;
  }

  if (typeof params.checkpoint === 'string') fs.appendFileSync(params.checkpoint, `${JSON.stringify({ runGeneration })}\n`);

  const timescale = options.timescale;
  const segmentsFile = path.join(staging, 'segments.jsonl');
  fs.writeFileSync(
    segmentsFile,
    `${JSON.stringify({ header: true, jobId, contentHash: input.contentHash, bundleId: bundle!.bundleId, workerVersion: WORKER_VERSION, timescale })}\n`,
  );
  const phase = (name: string) => {
    current.phase = name;
    emit('job.phase', { jobId, phase: name });
  };
  phase('decoding');
  phase('vad');

  const language =
    options.language.mode === 'assert'
      ? { tag: options.language.tag, source: 'asserted' as const, confidence: null }
      : { tag: options.language.tag ?? 'en', source: 'detected' as const, confidence: 0.87 };
  if (language.source === 'detected') emit('job.language', { jobId, tag: language.tag, confidence: language.confidence });
  const warnings: Array<{ code: string; segmentId?: string; detail?: string }> = [];
  const diarizes = options.diarize && bundle!.components.segmentation !== undefined && bundle!.components.speaker !== undefined;
  if (options.diarize && !diarizes) {
    const warning = { code: 'diarization-unavailable' };
    warnings.push(warning);
    emit('job.warning', { jobId, warning });
  }

  const slow = fault('slow');
  const noSpeech = fault('no-speech');
  // `clean` 写法：口癖不写进去（假的口癖表，够测试看出写法到了 Worker）。
  const words = (control().transcript ?? DEFAULT_TRANSCRIPT)
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => options.style !== 'clean' || !FAKE_FILLERS.has(word.toLowerCase()));
  const groups: string[][] = [];
  if (!noSpeech) {
    if (slow) for (let i = 0; i < 20; i++) groups.push([words[i % words.length]!]);
    else for (let i = 0; i < words.length; i += 3) groups.push(words.slice(i, i + 3));
  }

  const tick = (seconds: number) => Math.round(seconds * timescale);
  const segments: Array<{ id: string; start: number; end: number; text: string; speakerId: string | null; words: FakeWord[] }> = [];
  let cursor = 0;
  phase('transcribing');
  for (const [index, group] of groups.entries()) {
    if (current.cancelled) break;
    await sleep(slow ? 300 : 5);
    if (current.cancelled) break;
    const segmentWords: FakeWord[] = group.map((text, i) => ({
      start: cursor + tick(i * 0.5),
      end: cursor + tick(i * 0.5 + 0.4),
      text,
      confidence: null,
      timingQuality: 'estimated',
    }));
    const start = cursor;
    const end = segmentWords[segmentWords.length - 1]!.end;
    const segment = {
      id: `seg-${String(index + 1).padStart(4, '0')}`,
      start,
      end,
      text: group.join(' '),
      speakerId: null as string | null,
      words: segmentWords,
    };
    if (fault('invalid-output') && index === 1) {
      // 第二段从第一段中间开始：违反「递增且不重叠」。
      const shift = segment.start - Math.floor(segments[0]!.end / 2);
      segment.start -= shift;
      segment.words = segment.words.map((w) => ({ ...w, start: w.start - shift, end: w.end - shift }));
      segment.end -= shift;
    }
    segments.push(segment);
    cursor = end + tick(0.2);
    fs.appendFileSync(segmentsFile, `${JSON.stringify(segment)}\n`);
    emit('job.segment', { jobId, segment });
    emit('job.progress', { jobId, phase: 'transcribing', done: index + 1, total: groups.length, unit: 'segments' });
    if (fault('crash-on-run') || (fault('crash-once') && runGeneration === 1)) {
      process.stderr.write('fake-model-worker: 模拟崩溃（推理途中退出）\n');
      process.exit(70);
    }
  }

  if (current.cancelled) {
    // hang-on-cancel：确认过取消，但再也不返回。
    if (fault('hang-on-cancel')) return;
    return finish({ outcome: 'cancelled', output: null, segmentsFile, stats: stats(0) });
  }

  const speakers: Array<{ id: string; label: null }> = [];
  if (diarizes && segments.length > 0) {
    phase('diarizing');
    for (const [index, segment] of segments.entries()) {
      const speakerId = `spk-${(index % 2) + 1}`;
      segment.speakerId = speakerId;
      segment.words = segment.words.map((w) => ({ ...w, speakerId }));
    }
    speakers.push(...['spk-1', 'spk-2'].slice(0, Math.min(2, segments.length)).map((id) => ({ id, label: null })));
  }

  phase('finalizing');
  const duration = cursor + tick(0.5);
  const components = bundle!.components;
  const result = {
    schema: 'baocut.asr-result/v1',
    outcome: noSpeech ? 'no-speech' : 'transcribed',
    timescale,
    clock: 'source-asset',
    duration,
    language: noSpeech ? { tag: null, source: 'unknown', confidence: null } : language,
    segments,
    speakers,
    coverage: [{ start: 0, end: duration }],
    warnings,
    provenance: {
      provider: 'local',
      bundleId: bundle!.bundleId,
      models: Object.fromEntries(Object.entries(components).map(([k, c]) => [k, { family: c.family, revision: c.revision }])),
      backend: bundle!.backend,
      device: bundle!.device,
      workerVersion: WORKER_VERSION,
      // `job.run` 不携带输入 hash（协议规范 §2.5），Worker 无从回填。
      inputHash: '',
      runGeneration,
    },
  };
  const bytes = Buffer.from(JSON.stringify(result));
  const output = path.join(staging, 'result.json');
  fs.writeFileSync(`${output}.tmp`, bytes);
  fs.renameSync(`${output}.tmp`, output);
  finish({
    outcome: 'completed',
    output: { path: output, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
    segmentsFile,
    stats: stats(duration / timescale),
  });
}

/** 16-bit PCM WAV：`frames` 帧、`channels` 声道，样本由 `sample(i)` 给出（各声道相同）。 */
function pcmWav(sampleRate: number, channels: number, frames: number, sample: (i: number) => number): Buffer {
  const dataBytes = frames * channels * 2;
  const bytes = Buffer.alloc(44 + dataBytes);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + dataBytes, 4);
  bytes.write('WAVE', 8, 'ascii');
  bytes.write('fmt ', 12, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * channels * 2, 28);
  bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < frames; i++) {
    const v = Math.round(sample(i));
    for (let c = 0; c < channels; c++) bytes.writeInt16LE(v, 44 + (i * channels + c) * 2);
  }
  return bytes;
}

/** WAV 文件的时长（秒）；不是 WAV 或读不了时 null。 */
function wavSeconds(file: string): number | null {
  let bytes: Buffer;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    return null;
  }
  if (bytes.length < 12 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return null;
  let byteRate = 0;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    if (id === 'fmt ') byteRate = bytes.readUInt32LE(offset + 16);
    else if (id === 'data') return byteRate > 0 ? Math.min(size, bytes.length - offset - 8) / byteRate : null;
    offset += 8 + size + (size % 2);
  }
  return null;
}

/** 分离：解码 → 4 步分离（`steps`）→ 编码，写 staging 里的 `vocals.wav` 与 `background.wav`。 */
async function separate(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const staging = String(params.staging);
  const input = params.input as { file: string };
  const sampleRate = (params.options as { sampleRate: number | null }).sampleRate ?? 44_100;
  const current: RunningJob = { jobId, phase: 'decoding', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const done = () => {
    job = null;
    state = 'ready';
  };
  const runError = faultArg('run-error');
  if (runError) {
    done();
    return fail(id, runError, '模拟的分离失败', runError === 'INFERENCE_FAILED');
  }
  const phase = (name: string) => {
    current.phase = name;
    emit('job.phase', { jobId, phase: name });
  };
  phase('decoding');
  if (!fs.existsSync(input.file)) {
    done();
    return fail(id, 'INPUT_UNREADABLE', '素材读不出来', false, { reason: 'unreadable' });
  }
  phase('separating');
  const steps = 4;
  emit('job.progress', { jobId, phase: 'separating', done: 0, total: steps, unit: 'steps' });
  for (let step = 1; step <= steps; step++) {
    await sleep(fault('slow') ? 200 : 2);
    if (current.cancelled) {
      if (fault('hang-on-cancel')) return;
      done();
      return respond(id, { outcome: 'cancelled', stems: null, audio: null, stats: { decodeMs: 1, separationMs: 0, encodeMs: 0 } });
    }
    emit('job.progress', { jobId, phase: 'separating', done: step, total: steps, unit: 'steps' });
  }
  phase('encoding');
  const seconds = control().separateSeconds ?? wavSeconds(input.file) ?? 1;
  const frames = Math.round(seconds * sampleRate);
  const stems: Record<string, { path: string; sha256: string; byteLength: number }> = {};
  for (const [name, freq, amplitude] of [
    ['vocals', 440, fault('silent-output') ? 0 : 6_000],
    ['background', 110, 1_500],
  ] as const) {
    const bytes = pcmWav(sampleRate, 2, frames, (i) => Math.sin((2 * Math.PI * freq * i) / sampleRate) * amplitude);
    const file = path.join(staging, `${name}.wav`);
    fs.writeFileSync(`${file}.tmp`, bytes);
    fs.renameSync(`${file}.tmp`, file);
    stems[name] = { path: file, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length };
  }
  done();
  respond(id, {
    outcome: 'completed',
    stems,
    audio: { sampleRate, channels: 2, durationSec: frames / sampleRate },
    stats: { decodeMs: 1, separationMs: steps, encodeMs: 1 },
  });
}

/** 说话人区分：解码 → 2 步区分 → 整理，写 staging 里的 `speakers.json`（`baocut.speakers/v1`）。 */
async function diarize(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const staging = String(params.staging);
  const input = params.input as { file: string };
  const options = params.options as { timescale: number; words: Array<[number, number]> };
  const current: RunningJob = { jobId, phase: 'decoding', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const done = () => {
    job = null;
    state = 'ready';
  };
  const phase = (name: string) => {
    current.phase = name;
    emit('job.phase', { jobId, phase: name });
  };
  phase('decoding');
  if (!fs.existsSync(input.file)) {
    done();
    return fail(id, 'INPUT_UNREADABLE', '素材读不出来', false, { reason: 'unreadable' });
  }
  phase('diarizing');
  for (let step = 1; step <= 2; step++) {
    await sleep(fault('slow') ? 200 : 2);
    if (current.cancelled) {
      done();
      return respond(id, { outcome: 'cancelled', output: null, speakers: 0, stats: { decodeMs: 1, diarizeMs: 0 } });
    }
    emit('job.progress', { jobId, phase: 'diarizing', done: step, total: 2, unit: 'steps' });
  }
  phase('finalizing');
  const half = Math.ceil(options.words.length / 2);
  const words = options.words.map((_, i) => (i < half ? 'spk-1' : 'spk-2'));
  const ids = [...new Set(words)];
  const body = {
    schema: 'baocut.speakers/v1',
    clock: 'source-asset',
    timescale: options.timescale,
    speakers: ids.map((sid) => ({ id: sid, words: words.filter((w) => w === sid).length, seconds: 1 })),
    ranges: [],
    words,
    provenance: { workerVersion: WORKER_VERSION },
  };
  const bytes = Buffer.from(JSON.stringify(body));
  const file = path.join(staging, 'speakers.json');
  fs.writeFileSync(file, bytes);
  done();
  respond(id, {
    outcome: 'completed',
    output: { path: file, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
    speakers: ids.length,
    stats: { decodeMs: 1, diarizeMs: 2 },
  });
}

/**
 * 生图：编码提示词 → 去噪（`job.progress` 的 `steps`，从 0 开始）→ 解码，写 staging 里的 `image.png`。输入图读不出时
 * `INPUT_UNREADABLE`（`details.index`）；以图为底重画只跑后面 `round(steps·strength)` 步（至少一步），与真的 Worker 一样。
 */
async function image(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const staging = String(params.staging);
  const options = params.options as {
    width: number;
    height: number;
    steps: number | null;
    seed: number;
    images?: { file: string }[];
    imageMode?: 'ref' | 'img2img';
    strength?: number;
  };
  const unreadable = (options.images ?? []).findIndex((image) => !fs.existsSync(image.file));
  if (unreadable >= 0) {
    return fail(id, 'INPUT_UNREADABLE', `input image ${unreadable + 1} could not be read`, false, { input: 'image', index: unreadable });
  }
  const current: RunningJob = { jobId, phase: 'encoding-prompt', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const finish = (result: unknown) => {
    job = null;
    state = 'ready';
    respond(id, result);
  };
  const runError = faultArg('run-error');
  if (runError) {
    job = null;
    state = 'ready';
    return fail(id, runError, '模拟的生图失败', runError === 'INFERENCE_FAILED');
  }
  const phase = (name: string) => {
    current.phase = name;
    emit('job.phase', { jobId, phase: name });
  };
  phase('encoding-prompt');
  phase('denoising');
  const steps = options.steps ?? 20;
  const run = options.imageMode === 'img2img' ? Math.max(1, Math.round(steps * options.strength!)) : steps;
  emit('job.progress', { jobId, phase: 'denoising', done: 0, total: run, unit: 'steps' });
  for (let step = 1; step <= run; step++) {
    await sleep(fault('slow') ? 200 : 1);
    if (current.cancelled) {
      if (fault('hang-on-cancel')) return;
      return finish({ outcome: 'cancelled', output: null, image: null, stats: { generationMs: 0, encodeMs: 0 } });
    }
    emit('job.progress', { jobId, phase: 'denoising', done: step, total: run, unit: 'steps' });
  }
  phase('decoding');
  const bytes = fakePng(options.width, options.height, fault('flat-output'));
  const output = path.join(staging, 'image.png');
  fs.writeFileSync(`${output}.tmp`, bytes);
  fs.renameSync(`${output}.tmp`, output);
  finish({
    outcome: 'completed',
    output: { path: output, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
    image: { width: options.width, height: options.height, format: 'png', seed: options.seed, steps },
    stats: { generationMs: steps, encodeMs: 1 },
  });
}

/** 放大：读 PNG 文件头的宽高 → 逐块（`tiles`）→ 编码，写 staging 里的 `upscaled.png`。 */
async function upscale(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const staging = String(params.staging);
  const options = params.options as { image: { file: string }; factor: number; creativity: number };
  if (![1, 2, 4].includes(options.factor) || !Number.isInteger(options.creativity) || options.creativity < 0 || options.creativity > 8) {
    return fail(id, 'MODEL_UNSUPPORTED', 'unsupported factor or creativity', false, { reason: 'unsupported-request' });
  }
  let header: Buffer;
  try {
    header = fs.readFileSync(options.image.file).subarray(0, 24);
  } catch {
    header = Buffer.alloc(0);
  }
  if (header.length < 24 || header.toString('ascii', 12, 16) !== 'IHDR') {
    return fail(id, 'INPUT_UNREADABLE', 'input image could not be read', false, { input: 'image', index: 0 });
  }
  const width = header.readUInt32BE(16) * options.factor;
  const height = header.readUInt32BE(20) * options.factor;
  const current: RunningJob = { jobId, phase: 'upscaling', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const finish = (result: unknown) => {
    job = null;
    state = 'ready';
    respond(id, result);
  };
  const runError = faultArg('run-error');
  if (runError) {
    job = null;
    state = 'ready';
    return fail(id, runError, 'simulated upscale failure', runError === 'INFERENCE_FAILED');
  }
  emit('job.phase', { jobId, phase: 'upscaling' });
  const tiles = 2;
  emit('job.progress', { jobId, phase: 'upscaling', done: 0, total: tiles, unit: 'tiles' });
  for (let tile = 1; tile <= tiles; tile++) {
    await sleep(fault('slow') ? 200 : 1);
    if (current.cancelled) {
      if (fault('hang-on-cancel')) return;
      return finish({ outcome: 'cancelled', output: null, image: null, stats: { tiles: tile - 1, upscaleMs: 0, encodeMs: 0 } });
    }
    emit('job.progress', { jobId, phase: 'upscaling', done: tile, total: tiles, unit: 'tiles' });
  }
  current.phase = 'encoding';
  emit('job.phase', { jobId, phase: 'encoding' });
  const bytes = fakePng(width, height, false);
  const output = path.join(staging, 'upscaled.png');
  fs.writeFileSync(`${output}.tmp`, bytes);
  fs.renameSync(`${output}.tmp`, output);
  finish({
    outcome: 'completed',
    output: { path: output, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
    image: { width, height, format: 'png' },
    stats: { tiles, upscaleMs: tiles, encodeMs: 1 },
  });
}

/** 音乐：（要编排时）写乐谱 → 逐秒生成（`seconds`，没有总数）→ 编码，写 staging 里的 `music.wav`。 */
async function music(id: number, params: Record<string, unknown>): Promise<void> {
  const jobId = String(params.jobId);
  const options = params.options as { planning: 'off' | 'full' };
  const current: RunningJob = { jobId, phase: 'generating', startedAt: new Date().toISOString(), cancelled: false };
  job = current;
  state = 'busy';
  const done = (settle: () => void) => {
    job = null;
    state = 'ready';
    settle();
  };
  const runError = faultArg('run-error');
  if (runError) return done(() => fail(id, runError, 'simulated music failure', runError === 'INFERENCE_FAILED'));
  if (options.planning === 'full') emit('job.phase', { jobId, phase: 'planning' });
  emit('job.phase', { jobId, phase: 'generating' });
  const seconds = 2;
  for (let second = 1; second <= seconds; second++) {
    await sleep(fault('slow') ? 200 : 1);
    if (current.cancelled) {
      if (fault('hang-on-cancel')) return;
      const stats = { scoreTokens: 0, planningMs: 0, generationMs: 0, encodeMs: 0 };
      return done(() => respond(id, { outcome: 'cancelled', output: null, audio: null, stats }));
    }
    emit('job.progress', { jobId, phase: 'generating', done: second, total: null, unit: 'seconds' });
  }
  emit('job.phase', { jobId, phase: 'encoding' });
  const rate = 48_000;
  const samples = Buffer.alloc(seconds * rate * 4);
  if (!fault('silent-output')) {
    for (let i = 0; i < seconds * rate; i++) {
      const value = Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 8000);
      samples.writeInt16LE(value, i * 4);
      samples.writeInt16LE(value, i * 4 + 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(36 + samples.length, 4);
  header.write('WAVEfmt ', 8, 'latin1');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 4, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'latin1');
  header.writeUInt32LE(samples.length, 40);
  const bytes = Buffer.concat([header, samples]);
  const output = path.join(String(params.staging), 'music.wav');
  fs.writeFileSync(`${output}.tmp`, bytes);
  fs.renameSync(`${output}.tmp`, output);
  done(() =>
    respond(id, {
      outcome: 'completed',
      output: { path: output, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), byteLength: bytes.length },
      audio: { sampleRate: rate, channels: 2, durationSec: seconds, truncated: fault('truncated') },
      stats: { scoreTokens: options.planning === 'full' ? 12 : 0, planningMs: 0, generationMs: seconds, encodeMs: 1 },
    }),
  );
}

/** 一张 8 位 RGB PNG：横竖两个方向的渐变；`flat` 时一整片灰。 */
function fakePng(width: number, height: number, flat: boolean): Buffer {
  const raw = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x++) {
      const at = row + 1 + x * 3;
      raw[at] = flat ? 128 : (x * 255) / Math.max(1, width - 1);
      raw[at + 1] = flat ? 128 : (y * 255) / Math.max(1, height - 1);
      raw[at + 2] = 128;
    }
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function stats(speechSeconds: number) {
  return { decodeMs: 1, vadMs: 1, asrMs: 1, diarizeMs: 0, alignMs: 0, speechSeconds };
}

async function embed(id: number, params: Record<string, unknown>): Promise<void> {
  const images = params.images as string[] | undefined;
  if (images && !bundle?.vision) {
    return fail(id, 'MODEL_UNSUPPORTED', 'the image encoder is not loaded', false, { capability: 'embed', reason: 'vision-not-loaded' });
  }
  const texts: string[] = [];
  for (const [index, image] of (images ?? []).entries()) {
    try {
      texts.push(fs.readFileSync(image, 'utf8'));
    } catch {
      return fail(id, 'INPUT_UNREADABLE', 'the image is unreadable', false, { index, reason: 'not-found' });
    }
  }
  if (!images) texts.push(...(params.texts as string[]));
  const size = Number(params.outputSize);
  const started = Date.now();
  state = 'busy';
  job = { jobId: String(params.requestId), phase: 'embedding', startedAt: new Date().toISOString(), cancelled: false };
  try {
    if (fault('slow')) await sleep(200);
    const tooLong = faultArg('embed-too-long');
    if (tooLong !== null && Number(tooLong) < texts.length) {
      return fail(id, 'INPUT_TOO_LONG', 'the text is longer than the model input limit', false, { index: Number(tooLong) });
    }
    const vectors = texts.map((text) => {
      const v = new Float32Array(size);
      const chars = [...text];
      for (let i = 0; i + 1 < chars.length; i++) {
        const h = crypto.createHash('md5').update(chars[i]! + chars[i + 1]!).digest();
        v[h.readUInt32LE(0) % size]! += h[4]! & 1 ? 1 : -1;
      }
      if (chars.length < 2) v[0] = 1;
      let norm = 0;
      for (const x of v) norm += x * x;
      norm = Math.sqrt(norm) || 1;
      for (let i = 0; i < size; i++) v[i]! /= norm;
      return Buffer.from(v.buffer).toString('base64');
    });
    const gpu = bundle?.device === 'metal' && !fault('gpu-fallback');
    return respond(id, { vectors, dims: size, device: gpu ? 'metal' : 'cpu', elapsedMs: Date.now() - started });
  } finally {
    state = 'ready';
    job = null;
  }
}

async function listen(id: number, params: Record<string, unknown>): Promise<void> {
  const pcm = Buffer.from(String(params.pcm), 'base64');
  const freshFromMs = Number(params.freshFromMs ?? 0);
  const record = control().record;
  if (record) {
    const line = { method: 'listen.run', requestId: params.requestId, language: params.language ?? null, freshFromMs, seconds: pcm.length / 32_000 };
    fs.appendFileSync(record, `${JSON.stringify(line)}\n`);
  }
  if (fault('crash-on-listen')) process.exit(70);
  state = 'busy';
  job = { jobId: String(params.requestId), phase: 'listening', startedAt: new Date().toISOString(), cancelled: false };
  const started = Date.now();
  try {
    if (control().listenMs) await sleep(control().listenMs!);
    const error = faultArg('listen-error');
    if (error !== null) return fail(id, error, 'simulated listening failure', false, { reason: 'simulated' });
    const speech = pcm.subarray(Math.round(freshFromMs * 32)).some((byte) => byte !== 0);
    return respond(id, { speech, text: speech ? (control().heard ?? 'testing one two three') : '', elapsedMs: Date.now() - started });
  } finally {
    state = 'ready';
    job = null;
  }
}
