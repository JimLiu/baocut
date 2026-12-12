#!/usr/bin/env node
/**
 * 上游 v0.9.8 没有 ACE Music。开发与打包都从同一份校验过的源码构建 CLI 和服务，产物仍在
 * <cargo target>/audiocpp/ 或 <resources>/bin/audiocpp/，用户安装应用后不需要编译器。
 * 源码压缩包与各平台构建缓存在 <cargo target>/audiocpp-download/。BAOCUT_TOOLS_ENDPOINT
 * 仍按 <基址>/audiocpp/<版本>/<文件名> 取归档。升级时同步许可与模型目录（开发流程 §5）。
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  AUDIO_CPP_COMMAND, AUDIO_CPP_RELEASE, AUDIO_CPP_SERVER, AUDIO_CPP_TOOL,
  audioCppAssetKey, audioCppServerBackend, parseAudioCppVersion,
} from '../packages/models/src/audio-cpp-engine.ts';
import { cargoTargetDirs } from '../packages/process-host/src/cargo-target.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = '.release.json';
const { source, version } = AUDIO_CPP_RELEASE;

export interface FetchAudioCppOptions {
  platform: string;
  arch: string;
  variant?: string | null;
  dest: string;
  cacheDir: string;
  /** 只供跨平台检查包结构：由目标机的 build:audiocpp 生成，必须带同一版本与后端的清单。 */
  prebuilt?: string;
  mirror?: string | null;
  log?: (line: string) => void;
}

export function audioCppBuildPlan({ platform, arch, variant }: Pick<FetchAudioCppOptions, 'platform' | 'arch' | 'variant'>) {
  const key = audioCppAssetKey(platform, arch, variant);
  const backend = AUDIO_CPP_RELEASE.targets[key];
  if (!backend) throw new Error(`audio.cpp ${version} has no build for ${key}`);
  const ext = platform === 'win32' ? '.exe' : '';
  const flags = [
    '-DCMAKE_BUILD_TYPE=Release', '-DAUDIOCPP_DEPLOYMENT_BUILD=ON', `-DAUDIOCPP_VERSION=${version}`,
    // 不继承编译机的指令集。保留上游 portable 的运行时 CPU 分派，Apple 构建静态链接。
    '-DENGINE_ENABLE_NATIVE_CPU=OFF',
    `-DENGINE_ENABLE_METAL=${backend === 'metal' ? 'ON' : 'OFF'}`,
    `-DENGINE_ENABLE_VULKAN=${backend === 'vulkan' ? 'ON' : 'OFF'}`,
    '-DENGINE_ENABLE_ANE=OFF',
  ];
  if (platform === 'darwin') {
    flags.push('-DENGINE_ENABLE_OPENMP=OFF', '-DGGML_OPENMP=OFF', '-DCMAKE_OSX_DEPLOYMENT_TARGET=13.3',
      `-DCMAKE_OSX_ARCHITECTURES=${arch === 'arm64' ? 'arm64' : 'x86_64'}`);
  } else {
    flags.push('-DENGINE_ENABLE_CPU_ALL_VARIANTS=ON');
    if (platform === 'win32') {
      // 与上游 scripts/build_windows.ps1 和 Windows portable 发布配置相同。
      flags.push('-G', 'Ninja', '-DCMAKE_C_FLAGS=/utf-8', '-DCMAKE_CXX_FLAGS=/utf-8 /EHsc',
        '-DOpenMP_C_FLAGS=/openmp:experimental', '-DOpenMP_CXX_FLAGS=/openmp:experimental',
        '-DENGINE_ENABLE_LLAMAFILE=OFF', '-DGGML_SSE42=OFF', '-DGGML_BMI2=OFF');
    }
  }
  return { key, backend, cli: AUDIO_CPP_COMMAND + ext, server: AUDIO_CPP_SERVER + ext, flags };
}

type BuildPlan = ReturnType<typeof audioCppBuildPlan>;

async function sourceArchive({ cacheDir, mirror, log }: FetchAudioCppOptions): Promise<string> {
  const archive = path.resolve(cacheDir, source.fileName);
  if (await matchesSource(archive)) return archive;
  const url = mirror
    ? `${mirror.replace(/\/+$/, '')}/${AUDIO_CPP_TOOL}/${version}/${source.fileName}`
    : source.url;
  (log ?? console.log)(`Downloading ${url} (${(source.size / 2 ** 20).toFixed(1)} MiB)`);
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok || !response.body) throw new Error(`download failed: HTTP ${response.status} ${url}`);
  const part = `${archive}.${process.pid}.part`;
  try {
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(part));
    if (!(await matchesSource(part))) throw new Error(`audio.cpp source size or SHA-256 mismatch: ${url}`);
    await fs.rename(part, archive);
  } finally {
    await fs.rm(part, { force: true });
  }
  return archive;
}

async function matchesSource(file: string): Promise<boolean> {
  return (await fs.stat(file).catch(() => null))?.size === source.size && (await sha256Of(file)) === source.sha256;
}

async function sha256Of(file: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(file), hash);
  return hash.digest('hex');
}

/** Windows 发布包同上游随附 MSVC 运行库。开发者命令行与 CI 都提供 VCToolsRedistDir。 */
async function copyWindowsRuntime(dest: string) {
  const root = process.env.VCToolsRedistDir;
  if (!root) throw new Error('VCToolsRedistDir is missing. Run in the x64 Native Tools Command Prompt.');
  const x64 = path.join(root, 'x64');
  for (const sub of await fs.readdir(x64)) {
    if (!/^Microsoft\.VC\d+\.(CRT|OPENMP)$/i.test(sub)) continue;
    const dir = path.join(x64, sub);
    for (const name of await fs.readdir(dir)) {
      if (/^(vcruntime140|msvcp140|vcomp140).*\.dll$/i.test(name)) await fs.copyFile(path.join(dir, name), path.join(dest, name));
    }
  }
  // 构建机本身可能有全局安装的运行库，不能只依赖下面的进程探针。
  for (const dll of ['vcruntime140.dll', 'msvcp140.dll', 'vcomp140.dll']) await fs.access(path.join(dest, dll));
}

/** 只在目标机的编译阶段运行探针，缺少模型族时不能发布，也不能回退到旧引擎。 */
export function checkAudioCppLoaders(json: string): void {
  const { loaders } = JSON.parse(json);
  const required = { ace_music: 'gen', yue2: 'gen', qwen3_tts: 'tts', cohere_asr2: 'asr', htdemucs: 'sep', mel_band_roformer: 'sep' };
  for (const [family, task] of Object.entries(required)) {
    if (!loaders?.[family]?.tasks?.[task]?.includes('offline')) throw new Error(`audio.cpp has no offline loader for ${family} / ${task}`);
  }
}

async function build(archive: string, plan: BuildPlan, dest: string): Promise<string[]> {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'bc-ac-'));
  const cmake = (...args: string[]) => execFileSync('cmake', args, { cwd, stdio: 'inherit' });
  try {
    cmake('-E', 'tar', 'xzf', archive);
    await fs.rename(path.join(cwd, `audio.cpp-${AUDIO_CPP_RELEASE.revision}`), path.join(cwd, 'src'));
    cmake('-S', 'src', '-B', 'build', ...plan.flags);
    const jobs = process.env.CMAKE_BUILD_PARALLEL_LEVEL || String(Math.min(8, os.availableParallelism()));
    cmake('--build', 'build', '--config', 'Release', '--parallel', jobs, '--target', AUDIO_CPP_COMMAND, AUDIO_CPP_SERVER);
    return await stageAudioCpp(cwd, plan, dest);
  } finally {
    await fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** 从原生 CMake 构建中只取发布需要的文件，在脱离构建目录的 staging 里探测版本与模型族，再登记摘要。 */
export async function stageAudioCpp(cwd: string, plan: BuildPlan, dest: string): Promise<string[]> {
  const output = path.join(cwd, 'build', 'bin');
  // Xcode、Ninja Multi-Config 等把构建类型放在输出目录的最后一层。
  const release = path.join(output, 'Release');
  const bin = (await fs.stat(path.join(release, plan.cli)).catch(() => null))?.isFile() ? release : output;
  for (const file of await fs.readdir(bin)) {
    if (file === plan.cli || file === plan.server || /^(lib)?ggml.*\.(dll|so(\.\d+)*)$/.test(file)) {
      await fs.copyFile(path.join(bin, file), path.join(dest, file));
    }
  }
  if (process.platform === 'win32') await copyWindowsRuntime(dest);
  if (plan.backend === 'vulkan') {
    await fs.access(path.join(dest, process.platform === 'win32' ? 'ggml-vulkan.dll' : 'libggml-vulkan.so'));
  }
  await fs.copyFile(path.join(cwd, 'src', 'LICENSE'), path.join(dest, 'LICENSE'));
  for (const file of [plan.cli, plan.server]) {
    const text = execFileSync(path.resolve(dest, file), ['--version'], { cwd: dest, encoding: 'utf8' });
    if (parseAudioCppVersion(text) !== version || audioCppServerBackend(text) !== plan.backend) {
      throw new Error(`unexpected audio.cpp build for ${plan.key}: ${text}`);
    }
  }
  checkAudioCppLoaders(execFileSync(path.resolve(dest, plan.cli), ['--list-loaders', '--json'], {
    cwd: dest, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  }));
  if (process.platform !== 'darwin') {
    // portable 构建的 CPU 后端在运行时动态载入。CI 未必有显卡，仍须能在独立目录下找到 CPU。
    const { devices } = JSON.parse(execFileSync(path.resolve(dest, plan.cli), ['--list-devices', '--json'], {
      cwd: dest, encoding: 'utf8',
    }));
    if (!devices?.some((device: { backend: string | null }) => device.backend === 'cpu')) {
      throw new Error(`audio.cpp cannot load the CPU backend for ${plan.key}`);
    }
  }
  const files = await fs.readdir(dest);
  const hashes: Record<string, string> = {};
  for (const file of files) hashes[file] = await sha256Of(path.join(dest, file));
  await fs.writeFile(path.join(dest, STAMP), `${JSON.stringify({ version, build: fingerprint(plan), files: hashes })}\n`);
  return [...files, STAMP];
}

function fingerprint(plan: BuildPlan): string {
  return createHash('sha256').update(JSON.stringify([source.sha256, plan])).digest('hex');
}

async function validFiles(dir: string, plan: BuildPlan): Promise<string[] | null> {
  try {
    const stamp = JSON.parse(await fs.readFile(path.join(dir, STAMP), 'utf8'));
    if (stamp.version !== version || stamp.build !== fingerprint(plan)) return null;
    const names = Object.keys(stamp.files);
    if (![plan.cli, plan.server, 'LICENSE'].every((file) => names.includes(file))) return null;
    if (process.platform !== 'win32' && !plan.cli.endsWith('.exe')) {
      for (const file of [plan.cli, plan.server]) await fs.access(path.join(dir, file), fs.constants.X_OK);
    }
    for (const file of names) {
      if (path.basename(file) !== file || (await sha256Of(path.join(dir, file))) !== stamp.files[file]) return null;
    }
    return [...names, STAMP];
  } catch {
    return null;
  }
}

/** 先构建到旁边，核对通过后再替换。打包与开发共用缓存，不把源码、编译中间件装进应用。 */
export async function fetchAudioCpp(options: FetchAudioCppOptions): Promise<string> {
  const { dest, cacheDir, platform, arch, log = console.log } = options;
  const plan = audioCppBuildPlan(options);
  const cli = path.join(dest, plan.cli);
  if (await validFiles(dest, plan)) {
    log(`audio.cpp ${version} (${plan.key}) is already in ${dest}`);
    return cli;
  }
  const native = platform === process.platform && arch === process.arch;
  const cache = native ? path.join(cacheDir, plan.key) : options.prebuilt;
  if (!cache) throw new Error(`Build audio.cpp on ${plan.key} first`);
  let files = await validFiles(cache, plan);
  if (!files) {
    if (!native) throw new Error(`Expected audio.cpp ${version} (${plan.key}) built on the target machine in ${cache}`);
    await fs.mkdir(cacheDir, { recursive: true });
    const archive = await sourceArchive(options);
    const staging = await fs.mkdtemp(`${cache}.`);
    try {
      files = await build(archive, plan, staging);
      await fs.rm(cache, { recursive: true, force: true });
      await fs.rename(staging, cache);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  const staging = await fs.mkdtemp(`${dest}.`);
  try {
    for (const file of files) await fs.copyFile(path.join(cache, file), path.join(staging, file));
    await fs.rm(dest, { recursive: true, force: true });
    await fs.rename(staging, dest);
  } finally {
    await fs.rm(staging, { recursive: true, force: true });
  }
  log(`audio.cpp ${version} (${plan.key}) -> ${dest}`);
  return cli;
}

export function devTargetDir(): string {
  return cargoTargetDirs(ROOT).next().value ?? path.join(ROOT, 'target');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string', default: process.platform },
      arch: { type: 'string', default: process.arch },
      variant: { type: 'string' },
      out: { type: 'string' },
      prebuilt: { type: 'string' },
    },
  });
  const target = devTargetDir();
  try {
    await fetchAudioCpp({
      platform: values.platform!,
      arch: values.arch!,
      variant: values.variant ?? (process.env.VULKAN_SDK || process.env.BAOCUT_WORKER_FEATURES?.includes('whisper-ggml-vulkan') ? 'vulkan' : 'cpu'),
      prebuilt: values.prebuilt ? path.resolve(values.prebuilt) : undefined,
      dest: values.out ? path.resolve(values.out) : path.join(target, AUDIO_CPP_TOOL),
      cacheDir: path.join(target, `${AUDIO_CPP_TOOL}-download`),
      mirror: process.env.BAOCUT_TOOLS_ENDPOINT || null,
    });
  } catch (error) {
    console.error(`Could not build audio.cpp: ${(error as Error).message}`);
    process.exit(1);
  }
}
