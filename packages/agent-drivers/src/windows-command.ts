/*
 * 移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/plugin/src/server/process-internal/windows-command.ts 的 `isWindowsCommandScript`、`quoteWindowsCommand`、
 * `windowsCommandLine` 与 `windowsCommandShell`（cmd.exe 那一行的引号与转义）。去掉了在 PATH 上找命令的部分：
 * BaoCut 启动的是探测时已经找到的完整路径。
 */

/**
 * Windows 上经 cmd.exe 起一个程序：`cmd.exe /d /s /c "<一行>"`，这一行原样交给 Node（`windowsVerbatimArguments`）。
 * Node 修了 CVE-2024-27980 之后，不经 shell 直接 `spawn` / `execFile` 一个 `.cmd` / `.bat` 会同步抛出 `spawn EINVAL`。
 */

export function isWindowsCommandScript(file: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && /\.(cmd|bat)$/i.test(file);
}

/** 跑这一行的 cmd.exe：子进程环境里的 `ComSpec`，没有时用 Runtime 自己的。 */
export function windowsCommandShell(env: NodeJS.ProcessEnv): string {
  return readEnv(env, 'ComSpec') ?? readEnv(process.env, 'ComSpec') ?? 'cmd.exe';
}

// Windows 的环境变量名不分大小写，复制来的 env 对象保留原来的大小写。
function readEnv(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((candidate) => candidate.toLowerCase() === name.toLowerCase());
  return key === undefined ? undefined : env[key] || undefined;
}

// cmd.exe 的元字符，取自 cross-spawn 的 `lib/util/escape.js`。
const CMD_METACHARACTERS = /([()\][%!^"`<>&|;, *?])/g;
// 批处理还会在 `=` 与制表符处切开参数。
const NEEDS_ESCAPE = /[()\][%!^"`<>&|;, *?=\t]/u;

/**
 * 按 qntm 的算法（https://qntm.org/cmd，cross-spawn 的 `lib/util/escape.js` 实现的那个）转义一个参数：先按程序自己的
 * argv 规则加引号，再在每个 cmd.exe 元字符（含加上的引号）前加 `^`。cmd.exe 于是看不到引号区，`%NAME%` 不会展开，
 * 程序拿到的是原样的参数。`twice` 给会再读一遍参数的批处理再转义一次。
 */
function escapeCmdArgument(argument: string, twice: boolean): string {
  const quoted = `"${argument.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`;
  const escaped = quoted.replace(CMD_METACHARACTERS, '^$1');
  return twice ? escaped.replace(CMD_METACHARACTERS, '^$1') : escaped;
}

/** 行首的程序路径加引号：引号里 cmd.exe 把 `&`、`(`、`)` 当文字，`C:\Program Files (x86)\…` 才起得来。 */
export function quoteWindowsCommand(command: string): string {
  if (command.startsWith('"') && command.endsWith('"')) return command;
  if (command === '' || /[\s()!^"<>&|%;,=]/u.test(command)) return `"${command}"`;
  return command;
}

/**
 * `cmd.exe /d /s /c <一行>` 里起 `command` 加 `args` 的那一行（含外层引号）。
 *
 * - 不含元字符的参数原样放：读 `%1` 的批处理拿到的就是它。
 * - 其余转义一次。用 `%~1` 读的批处理拿到去掉引号的参数；用 `%*` 转给程序的，程序拿到带引号的参数，cmd.exe 把其中的元字符都当文字。
 * - 批处理（`commandScript`）里带 `"` 的参数转义两次：不然它再读一遍时这些引号会开合引号区，把后面的参数留在引号外。
 *
 * 不管怎么加引号，cmd.exe 都在换行处结束命令，所以带换行的参数抛错。
 */
export function windowsCommandLine(command: string, args: readonly string[], { commandScript }: { commandScript: boolean }): string {
  const escaped = args.map((argument) => {
    if (/[\r\n]/u.test(argument)) throw new Error(`cmd.exe cannot pass an argument with a line break to ${command}`);
    if (argument !== '' && !NEEDS_ESCAPE.test(argument)) return argument;
    return escapeCmdArgument(argument, commandScript && argument.includes('"'));
  });
  return `"${[quoteWindowsCommand(command), ...escaped].join(' ')}"`;
}
