/*
 * `.cmd` / `.bat` 经 cmd.exe 起的做法移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/plugin/src/server/process.ts 的 `resolveSpawnInvocation`（命令行的转义见 `windows-command.ts`）。
 * BaoCut 先试着读出 npm 垫片真正启动的文件，读不出的才经 cmd.exe。
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { isExecutable } from './login-shell.ts';
import { isWindowsCommandScript, windowsCommandLine, windowsCommandShell } from './windows-command.ts';

/**
 * npm 在 Windows 上装的 CLI `.cmd` 是批处理垫片，写成 `"%dp0%\<相对路径>"`，取最后一个（前面可能是 `%dp0%\node.exe`）。
 * `.exe` 直接用；`.js` 用 node 跑（见 `cliLaunch`；SDK 遇到 `.js` 的 pathToClaudeCodeExecutable 也自己用 node 起）。
 * 读不出时为 null（例如 Cursor Agent 的 `cursor-agent.cmd` 转给 PowerShell 跑 `.ps1`）。
 */
export function parseCmdShimTarget(content: string, shimDir: string): string | null {
  const targets = [...content.matchAll(/"%~?dp0%?\\([^"%]+)"/gi)].map((m) => m[1]!).filter((rel) => !/^node\.exe$/i.test(rel));
  const last = targets.at(-1);
  // 只认能不经 shell 起的入口：`.ps1`、没有扩展名的 shebang 脚本直接起不来，留给 cmd.exe 照垫片自己的写法去跑。
  return last && /\.(?:[cm]?js|exe)$/i.test(last) ? path.win32.join(shimDir, last) : null;
}

/**
 * `.cmd` 换成 npm 垫片指向的文件：不经 cmd.exe 起，带引号的 JSON 参数与带换行的参数（系统提示）都原样交给它，
 * Claude SDK 的 `pathToClaudeCodeExecutable` 也要一个真正的文件。不是 `.cmd`、读不出时原样返回，启动时经 cmd.exe（`cliLaunch`）。
 */
export async function resolveCmdShim(file: string): Promise<string> {
  if (!/\.cmd$/i.test(file)) return file;
  try {
    const target = parseCmdShimTarget(await fs.readFile(file, 'utf8'), path.win32.dirname(file));
    return target && (await isExecutable(target)) ? target : file;
  } catch {
    return file;
  }
}

/** 起一个 CLI 用的程序、参数，与 Node 要不要原样传参数（经 cmd.exe 时整行是一个参数）。 */
export interface CliLaunch {
  file: string;
  args: string[];
  windowsVerbatimArguments?: boolean;
}

/**
 * 起 `command` 加 `args`：`.js` 入口交给 node；Windows 上的 `.cmd` / `.bat` 经 cmd.exe（`cmd.exe /d /s /c "<一行>"`），
 * 不经 shell 直接起它们 Node 会同步抛出 `spawn EINVAL`。其余直接起。经 cmd.exe 时带换行的参数抛错（cmd.exe 在换行处结束命令）。
 * spawn / execFile 时把 `windowsVerbatimArguments` 一并传上。
 */
export function cliLaunch(
  command: string,
  args: readonly string[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
): CliLaunch {
  if (/\.[cm]?js$/i.test(command)) return { file: 'node', args: [command, ...args] };
  if (!isWindowsCommandScript(command, platform)) return { file: command, args: [...args] };
  return {
    file: windowsCommandShell(env),
    args: ['/d', '/s', '/c', windowsCommandLine(command, args, { commandScript: true })],
    windowsVerbatimArguments: true,
  };
}

/** 起一个 CLI：Windows 上先把 npm 的 `.cmd` 垫片还原成入口，还原不了的经 cmd.exe（`cliLaunch`）。 */
export async function resolveCliCommand(
  command: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<CliLaunch> {
  return cliLaunch(platform === 'win32' ? await resolveCmdShim(command) : command, args, platform, env);
}

/** spawn / execFile 的 Windows 选项：经 cmd.exe 时原样传参数，不弹控制台窗口。 */
export function windowsSpawnOptions(launch: CliLaunch): { windowsVerbatimArguments?: boolean; windowsHide: true } {
  return launch.windowsVerbatimArguments ? { windowsVerbatimArguments: true, windowsHide: true } : { windowsHide: true };
}
