import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { CodeBundleError, CompositionHost, resolveElectronBinary } from '@baocut/code-runtime';
import { editorSemantics, locateEditorWasm } from '@baocut/editor-wasm';
import { resolveSpeechWorkerCommand } from '@baocut/jobs';
import {
  LITERTLM_RUNTIME_RELEASE,
  WORKER_CONTRACT_VERSION,
  audioCppServerOf,
  bundledReleaseAsset,
  hostPlatformKey,
  resolveModelAssetsDir,
} from '@baocut/models';
import { findBundledToolDir } from '@baocut/process-host';
import { PACKAGE_KIND_ENV, STANDALONE_PACKAGE_KIND, type ComponentBuild } from '@baocut/protocol';
import { buildTargets, checkBuilds } from './build-freshness.ts';
import { resolveBuiltinBotsDir } from './bot/bot-definitions.ts';
import { resolveCredentialHelperCommand } from './credentials.ts';
import { resolveExportWorkerCommand } from './exports/video-export.ts';
import { resolveAudioCppCli } from './models/model-jobs.ts';
import { resolveModelWorkerCommand } from './models/model-worker.ts';
import { resolveWebDist } from './services/web-static.ts';
import { resolveBuiltinAgentSkillsDir } from './skills/agent-skill-renderer.ts';
import { resolveBuiltinSkillsDir } from './skills/skill-catalog.ts';
import { resolveBuiltinTemplatesDir } from './templates/template-catalog.ts';
import { resolveEngineHostCommand } from './videos/engine-host.ts';

/**
 * Runtime 的自检（`runtime --self-check [--probe]`）：不启动 Runtime，只用它找东西的同一批解析函数，报告随应用分发的原生程序
 * （Worker、凭据助手、内置的 audio.cpp 引擎）、内置模板与 skill、模型数据、Web 客户端、`editor.wasm` 与随应用分发的 LiteRT-LM C 库
 * （Windows x64）解析到哪里、在不在。给了 `probe` 时再把每个原生程序
 * 起一次、走一遍它的握手，证明在这台机器上能启动（缺 DLL、架构不对都在这里暴露）；代码包的 Electron 离屏宿主也起一次、等到 ready 再关掉
 * （`probeCompositionHost`），打包后走的是主进程入口的 `--composition-host` 分支。
 *
 * 主要给打包产物用：桌面应用的检查脚本（`apps/desktop/tools/check-packaged-app.mjs`）以应用的可执行文件按 Node 方式运行打进
 * asar 的 `runtime.js`，环境变量与主进程启动 Runtime 时给的一样。不碰 Runtime Home、不联网。独立 CLI 包（`BAOCUT_PACKAGE_KIND=standalone`，
 * CLI 独立使用与发布 §9）没有 Electron：不要求 `electron`，离屏宿主记为跳过。
 */

export interface SelfCheckProbe {
  ok: boolean;
  /** 这个包里本来就没有、没去起（独立 CLI 包的离屏宿主）。 */
  skipped?: boolean;
  detail: string;
  reply?: unknown;
}

export interface SelfCheckReport {
  platform: NodeJS.Platform;
  arch: string;
  binaries: Record<string, string | null>;
  dirs: Record<string, string | null>;
  editorWasm: string | null;
  probes: Record<string, SelfCheckProbe>;
  /** 不对的项；空表示通过。 */
  problems: string[];
  /** 从源码运行时（给了 `sourceRoot`）：各构建产物与源码是否一致（CLI 独立使用与发布 §7.4）。过期不算 `problems`。 */
  builds?: ComponentBuild[];
}

const PROBE_TIMEOUT_MS = 20_000;

interface ProbeSpec {
  args: string[];
  timeoutMs?: number;
  /** 写给它的一行请求；null 表示不写，只关掉 stdin 看退出码。 */
  request: unknown;
  /** 回复算不算成功。 */
  accept?: (reply: unknown) => boolean;
  /** 不写请求时期望的退出码。 */
  exitCode?: number;
}

export function probeNativeCommand(command: string, spec: ProbeSpec): Promise<SelfCheckProbe> {
  const timeoutMs = spec.timeoutMs ?? PROBE_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    let stderr = '';
    const child = spawn(command, spec.args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const finish = (result: SelfCheckProbe) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.kill();
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, detail: `timed out (${timeoutMs} ms): ${stderr.trim()}` }), timeoutMs);
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2000);
    });
    child.once('error', (error) => finish({ ok: false, detail: `failed to start: ${error.message}` }));
    // 用 close（stdio 都关了之后）而不是 exit：答一行就退出的程序，回复要先读到。Windows 上缺 DLL 是 0xC0000135（-1073741515）。
    child.once('close', (code, signal) => {
      if (spec.request === null && code === spec.exitCode) finish({ ok: true, detail: `exit code ${code}` });
      else finish({ ok: false, detail: `exited (${signal ?? `exit code ${code}`}): ${stderr.trim()}` });
    });
    child.stdin.on('error', () => {});
    if (spec.request === null) {
      child.stdin.end();
      return;
    }
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      let reply: unknown;
      try {
        reply = JSON.parse(line);
      } catch {
        return;
      }
      const ok = spec.accept ? spec.accept(reply) : true;
      finish({ ok, detail: ok ? 'ok' : 'unexpected reply', reply });
    });
    child.stdin.write(`${JSON.stringify(spec.request)}\n`);
  });
}

/**
 * 离屏宿主：按 Runtime 同样的方式（`resolveElectronBinary`、`CompositionHost.start` 的默认超时）拉起，等到 `ready` 再关掉。
 * 宿主脚本与它的 Electron 数据目录写在系统临时目录（不给 `cacheDir`），不碰 Runtime Home。
 */
export async function probeCompositionHost(env: NodeJS.ProcessEnv = process.env): Promise<SelfCheckProbe> {
  if (!resolveElectronBinary(env)) return { ok: false, detail: 'Electron was not found; set BAOCUT_ELECTRON to the Electron executable' };
  const started = Date.now();
  let host: CompositionHost;
  try {
    host = await CompositionHost.start({ env });
  } catch (error) {
    if (!(error instanceof CodeBundleError)) return { ok: false, detail: error instanceof Error ? error.message : String(error) };
    const { stderr } = (error.details ?? {}) as { stderr?: unknown };
    const tail = typeof stderr === 'string' && stderr.trim() ? `: ${stderr.trim().slice(-1500)}` : '';
    return { ok: false, detail: `${error.code}: ${error.message}${tail}` };
  }
  const readyMs = Date.now() - started;
  await host.close();
  return { ok: true, detail: `ready in ${readyMs} ms` };
}

/** JSON 行 Worker 的回复：有 `result`、没有 `error`。 */
function hasResult(reply: unknown): boolean {
  return typeof reply === 'object' && reply !== null && 'result' in reply && !('error' in reply && (reply as { error?: unknown }).error);
}

/**
 * 从源码运行的 Runtime 用的构建产物与源码是否一致（CLI 独立使用与发布 §7.4）：用 Runtime 找这些产物的同一批解析函数，按构建戳比对
 * `root`（Runtime 所在的仓库根）里的源码。`runtime.status` 与自检共用。
 */
export function runtimeBuilds(root: string, env: NodeJS.ProcessEnv = process.env): Promise<ComponentBuild[]> {
  const engineHost = resolveEngineHostCommand(env);
  const workers = [
    engineHost,
    resolveExportWorkerCommand(engineHost, env),
    resolveSpeechWorkerCommand(engineHost, env),
    resolveModelWorkerCommand(env)?.command ?? null,
  ];
  return checkBuilds(root, buildTargets(root, { workers, editorWasm: locateEditorWasm(), web: resolveWebDist(env) }));
}

export async function runtimeSelfCheck(
  options: { probe?: boolean; env?: NodeJS.ProcessEnv; sourceRoot?: string | null } = {},
): Promise<SelfCheckReport> {
  const env = options.env ?? process.env;
  const standalone = env[PACKAGE_KIND_ENV] === STANDALONE_PACKAGE_KIND;
  const engineHost = resolveEngineHostCommand(env);
  const audioCpp = resolveAudioCppCli(env);
  const binaries: Record<string, string | null> = {
    'engine-host': engineHost,
    'export-worker': resolveExportWorkerCommand(engineHost, env),
    'model-worker': resolveModelWorkerCommand(env)?.command ?? null,
    'speech-worker': resolveSpeechWorkerCommand(engineHost, env),
    'credential-helper': resolveCredentialHelperCommand(env)?.command ?? null,
    // 本地语音合成与音乐共用的引擎（Model Worker 协议规范 §4.4）。
    'audiocpp-cli': audioCpp,
    'audiocpp-server': audioCpp ? audioCppServerOf(audioCpp) : null,
    // 代码包的离屏宿主用的 Electron：打包后是应用自己的可执行文件。独立 CLI 包不带。
    ...(standalone ? {} : { electron: resolveElectronBinary(env) }),
  };
  const dirs: Record<string, string | null> = {
    templates: resolveBuiltinTemplatesDir(env),
    bots: resolveBuiltinBotsDir(env),
    skills: resolveBuiltinSkillsDir(env),
    agentSkills: resolveBuiltinAgentSkillsDir(env),
    modelAssets: resolveModelAssetsDir(env),
    web: resolveWebDist(env),
  };
  // 随应用分发的 LiteRT-LM C 库（本机语义检索，Windows x64）：与模型目录同一个解析（`model-jobs.ts`），库与清单都要在。
  const litert = bundledReleaseAsset(LITERTLM_RUNTIME_RELEASE, hostPlatformKey());
  if (litert) dirs[LITERTLM_RUNTIME_RELEASE.name] = findBundledToolDir(LITERTLM_RUNTIME_RELEASE.name, path.dirname(fileURLToPath(import.meta.url)), env);
  const editorWasm = locateEditorWasm();

  const problems: string[] = [];
  for (const [name, file] of Object.entries(binaries)) {
    if (!file || !isFile(file)) problems.push(`${name}: did not resolve to an existing file (${file ?? 'null'})`);
  }
  for (const [name, dir] of Object.entries(dirs)) {
    if (!dir || !isDirectory(dir)) problems.push(`${name}: did not resolve to an existing directory (${dir ?? 'null'})`);
  }
  if (dirs.web && !isFile(path.join(dirs.web, 'index.html'))) problems.push(`web: no index.html in the directory (${dirs.web})`);
  const litertDir = dirs[LITERTLM_RUNTIME_RELEASE.name];
  if (litert && litertDir) {
    for (const file of [litert.executable, '.bcut-manifest.json']) {
      if (!isFile(path.join(litertDir, file))) problems.push(`${LITERTLM_RUNTIME_RELEASE.name}: no ${file} in the directory (${litertDir})`);
    }
  }
  try {
    editorSemantics();
  } catch (error) {
    problems.push(`editor.wasm: failed to load (${editorWasm ?? 'null'}): ${error instanceof Error ? error.message : String(error)}`);
  }

  const probes: Record<string, SelfCheckProbe> = {};
  if (options.probe) {
    const specs: Record<string, ProbeSpec> = {
      'engine-host': { args: [], request: { id: 1, method: 'host.hello', params: {} }, accept: hasResult },
      'model-worker': {
        args: ['--parent-pid', String(process.pid)],
        // Match the Intel Runtime handshake budget for first-use Metal compilation.
        timeoutMs: process.platform === 'darwin' && process.arch === 'x64' ? 60_000 : PROBE_TIMEOUT_MS,
        request: { id: 1, method: 'worker.hello', params: { contractVersion: WORKER_CONTRACT_VERSION } },
        accept: hasResult,
      },
      'speech-worker': { args: [], request: { id: 1, method: 'hello', params: {} }, accept: hasResult },
      // Render Worker 每次一个命令、没有握手：不给参数时打印用法并以 2 退出，足以证明能启动。
      'export-worker': { args: [], request: null, exitCode: 2 },
      // audio.cpp 的两个程序都认 `--version`：打印版本与编进去的后端后以 0 退出。Windows 的 Vulkan 包启动就要 vulkan-1.dll。
      'audiocpp-cli': { args: ['--version'], request: null, exitCode: 0 },
      'audiocpp-server': { args: ['--version'], request: null, exitCode: 0 },
      // 凭据助手答一行就退出。macOS 以外答 unsupported 也算能启动：凭据不可用由 Runtime 如实报告（架构设计 §6.8）。
      'credential-helper': {
        args: [],
        request: { op: 'has', key: 'baocut.self-check' },
        accept: (reply) => typeof reply === 'object' && reply !== null && typeof (reply as { ok?: unknown }).ok === 'boolean',
      },
    };
    for (const [name, spec] of Object.entries(specs)) {
      const file = binaries[name];
      if (!file) continue;
      const result = await probeNativeCommand(file, spec);
      probes[name] = result;
      if (!result.ok) problems.push(`${name}: does not start (${result.detail})`);
    }
    const host = standalone
      ? { ok: true, skipped: true, detail: 'skipped: the standalone command line package has no Electron' }
      : await probeCompositionHost(env);
    probes['composition-host'] = host;
    if (!host.ok) problems.push(`composition-host: does not start (${host.detail})`);
  }

  const builds = options.sourceRoot ? await runtimeBuilds(options.sourceRoot, env) : null;
  return { platform: process.platform, arch: process.arch, binaries, dirs, editorWasm, probes, problems, ...(builds ? { builds } : {}) };
}

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

function isDirectory(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
