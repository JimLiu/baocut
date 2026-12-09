import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { agentEnv, findOnPath, isExecutable, pickNewest } from '../login-shell.ts';
import { resolveCliCommand, windowsSpawnOptions } from '../cli-command.ts';
import type { AcpPreset } from './acp-presets.ts';

const run = promisify(execFile);

export interface AcpInstall {
  command: string;
  version: string | null;
  /** `--version` 没跑起来或没正常退出时的原因（`spawn EINVAL`、退出码与 stderr 的结尾），探测把它显示出来。 */
  versionError?: string;
  env: NodeJS.ProcessEnv;
}

const located = new Map<string, { at: number; result: Promise<AcpInstall | null> }>();

const LOCALAPPDATA = '%LOCALAPPDATA%/';

/**
 * Windows 同时支持独立 exe 与 npm cmd shim；macOS / Linux 使用原命令与预设安装位置。
 * 已知位置里 `~/` 开头的相对于用户主目录；`%LOCALAPPDATA%/` 开头的只在 Windows 上用（没有这个变量时取 `~\AppData\Local`）。
 */
export function acpSearch(preset: Pick<AcpPreset, 'command' | 'knownLocations'>, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): { names: string[]; locations: string[] } {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const locations = (preset.knownLocations ?? []).flatMap((file) => {
    if (file.startsWith(LOCALAPPDATA)) {
      if (platform !== 'win32') return [];
      return [path.win32.join(env.LOCALAPPDATA || path.win32.join(home, 'AppData', 'Local'), ...file.slice(LOCALAPPDATA.length).split('/'))];
    }
    return [file.startsWith('~/') ? paths.join(home, file.slice(2)) : file];
  });
  if (platform !== 'win32') return { names: [preset.command], locations };
  const win = path.win32;
  return {
    names: /\.(exe|cmd)$/i.test(preset.command) ? [preset.command] : [`${preset.command}.exe`, `${preset.command}.cmd`],
    locations: [
      win.join(home, '.local', 'bin', `${preset.command}.exe`),
      win.join(env.APPDATA || win.join(home, 'AppData', 'Roaming'), 'npm', `${preset.command}.cmd`),
      ...locations,
    ],
  };
}

/** 覆盖可执行文件位置的环境变量：`BAOCUT_GEMINI_PATH` 之类；id 里的连字符换成下划线（`my-agent` → `BAOCUT_MY_AGENT_PATH`）。 */
export function acpPathVariable(preset: Pick<AcpPreset, 'id'>): string {
  return `BAOCUT_${preset.id.toUpperCase().replace(/-/g, '_')}_PATH`;
}

/**
 * `BAOCUT_<ID>_PATH` 优先；否则在登录 shell 的 PATH 与已知安装位置里取版本最新的一个。
 * 结果按预设缓存 30 秒，避免每次开会话都跑一遍 `--version`。
 */
export function locateAcp(preset: AcpPreset): Promise<AcpInstall | null> {
  // 键里带上命令：用户移除再以同一个 id 添加另一个命令时不沿用旧结果。
  const key = `${preset.id}\0${preset.command}`;
  const hit = located.get(key);
  if (hit && Date.now() - hit.at <= 30_000) return hit.result;
  const entry = { at: Date.now(), result: findAcp(preset) };
  located.set(key, entry);
  return entry.result;
}

async function findAcp(preset: AcpPreset): Promise<AcpInstall | null> {
  const env = await agentEnv();
  // 没有最低版本的（用户添加的）不跑 `--version`：命令可能是 npx 这类，报的不是智能体的版本。
  const readVersion = preset.minVersion !== null;
  const inspect = async (command: string): Promise<AcpInstall> => (readVersion ? { command, ...(await readAcpVersion(command, env)), env } : { command, version: null, env });
  const override = process.env[acpPathVariable(preset)];
  if (override) return inspect(override);
  // 绝对路径（用户添加时可以这样写）：只认这一个。
  if (path.isAbsolute(preset.command)) {
    return (await isExecutable(preset.command)) ? inspect(preset.command) : null;
  }

  const candidates: string[] = [];
  const search = acpSearch(preset, process.platform, env, os.homedir());
  for (const name of search.names) {
    const onPath = await findOnPath(name, env.PATH ?? env.Path ?? '');
    if (onPath) candidates.push(onPath);
  }
  if (!readVersion) return candidates[0] ? { command: candidates[0], version: null, env } : null;
  for (const file of search.locations) {
    if (await isExecutable(file)) candidates.push(file);
  }
  return pickNewest(candidates, inspect);
}

/** 用户手动指定的可执行文件：只认这一个，不再到别处找。不存在或不可执行时为 null。 */
export async function acpAt(command: string, options: { readVersion?: boolean } = {}): Promise<AcpInstall | null> {
  if (!(await isExecutable(command))) return null;
  const env = await agentEnv();
  return options.readVersion === false ? { command, version: null, env } : { command, ...(await readAcpVersion(command, env)), env };
}

/** `--version` 输出里的第一个版本号（`0.46.0`、`2026.03.30-abc` 里的 `2026.03.30`、`kimi, version 0.11.0`）。 */
export function parseAcpVersion(output: string): string | null {
  return /(\d+(?:\.\d+)+)/.exec(output)?.[1] ?? null;
}

async function readAcpVersion(command: string, env: NodeJS.ProcessEnv): Promise<{ version: string | null; versionError?: string }> {
  try {
    const launch = await resolveCliCommand(command, ['--version'], env);
    const { stdout, stderr } = await run(launch.file, launch.args, { env, timeout: 10_000, ...windowsSpawnOptions(launch) });
    const version = parseAcpVersion(stdout) ?? parseAcpVersion(stderr);
    return version ? { version } : { version: null, versionError: outputTail(stderr || stdout) ?? 'no version number in the output' };
  } catch (error) {
    return { version: null, versionError: commandError(error) };
  }
}

/** 一条命令失败的原因：错误码（`EINVAL`、`ENOENT`）或退出码，加上 stderr 的结尾。 */
export function commandError(error: unknown): string {
  const failure = error as { message?: unknown; code?: unknown; killed?: unknown; signal?: unknown; stderr?: unknown };
  const tail = outputTail(typeof failure.stderr === 'string' ? failure.stderr : '');
  const head =
    failure.killed === true && failure.signal
      ? `timed out (${String(failure.signal)})`
      : typeof failure.code === 'number'
        ? `exit code ${failure.code}`
        : typeof failure.message === 'string'
          ? failure.message.split(/\r?\n/)[0]!
          : String(error);
  return tail ? `${head}: ${tail}` : head;
}

/** 输出最后一行非空的文字，截到 200 个字符。 */
function outputTail(output: string): string | null {
  const line = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).at(-1);
  return line ? line.slice(-200) : null;
}
