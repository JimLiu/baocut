/*
 * 用例移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra）：
 * packages/plugin/src/server/process-internal/windows-command.test.ts（去掉了在 PATH 上找命令的用例）。
 */
import { describe, expect, it } from 'vitest';
import { isWindowsCommandScript, quoteWindowsCommand, windowsCommandLine } from './windows-command.ts';

const program = { commandScript: false } as const;
const script = { commandScript: true } as const;

describe('quoteWindowsCommand', () => {
  it('quotes a path with spaces and keeps cmd.exe syntax in it as text', () => {
    expect(quoteWindowsCommand('C:\\Program Files\\Anthropic\\claude.exe')).toBe('"C:\\Program Files\\Anthropic\\claude.exe"');
    expect(quoteWindowsCommand('C:\\Program Files (x86)\\Tool & Co\\run.cmd')).toBe('"C:\\Program Files (x86)\\Tool & Co\\run.cmd"');
  });

  it('leaves a plain or already quoted path as given', () => {
    expect(quoteWindowsCommand('C:\\nvm4w\\nodejs\\codex')).toBe('C:\\nvm4w\\nodejs\\codex');
    expect(quoteWindowsCommand('"C:\\Program Files\\x.exe"')).toBe('"C:\\Program Files\\x.exe"');
  });
});

describe('windowsCommandLine', () => {
  it('passes an argument without a cmd.exe metacharacter as given', () => {
    expect(windowsCommandLine('echo', ['hello', '--flag', 'feature/x', 'C:\\dir'], program)).toBe('"echo hello --flag feature/x C:\\dir"');
  });

  it('quotes and caret-escapes every other argument once, the qntm way', () => {
    expect(windowsCommandLine('node', ['feature&bugfix', 'work profile', ''], program)).toBe('"node ^"feature^&bugfix^" ^"work^ profile^" ^"^""');
    // `%` 前的 `^` 让 cmd.exe 不把它读成变量名，引号里也一样。
    expect(windowsCommandLine('node', ['%PATH%', '100% of %PATH%'], program)).toBe('"node ^"^%PATH^%^" ^"100^%^ of^ ^%PATH^%^""');
    // 收尾引号前的反斜杠加倍，程序的 argv 解析才拿到原样。
    expect(windowsCommandLine('node', ['C:\\path with space\\'], program)).toBe('"node ^"C:\\path^ with^ space\\\\^""');
  });

  it('quotes =, comma and semicolon, where a batch script splits its arguments', () => {
    expect(windowsCommandLine('run.cmd', ['--profile=restricted', 'a,b;c'], script)).toBe('"run.cmd ^"--profile=restricted^" ^"a^,b^;c^""');
  });

  it('escapes an argument with a quote twice for a batch script, which reads it again', () => {
    expect(windowsCommandLine('node', ['say "hi"'], program)).toBe('"node ^"say^ \\^"hi\\^"^""');
    expect(windowsCommandLine('run.cmd', ['say "hi"', 'a & b'], script)).toBe('"run.cmd ^^^"say^^^ \\^^^"hi\\^^^"^^^" ^"a^ ^&^ b^""');
  });

  it('quotes the command path at the start of the line', () => {
    expect(windowsCommandLine('C:\\Program Files (x86)\\run.cmd', ['acp'], script)).toBe('""C:\\Program Files (x86)\\run.cmd" acp"');
  });

  it('refuses a line break, which ends a cmd.exe command whatever the quoting', () => {
    for (const argument of ['line one\nline two', 'line one\r\n& calc']) {
      expect(() => windowsCommandLine('run.cmd', ['--', argument], script)).toThrow('cmd.exe cannot pass an argument with a line break to run.cmd');
    }
  });
});

describe('isWindowsCommandScript', () => {
  it('matches .cmd and .bat in any case, only on Windows', () => {
    expect(isWindowsCommandScript('C:\\a\\cursor-agent.CMD', 'win32')).toBe(true);
    expect(isWindowsCommandScript('C:\\a\\run.bat', 'win32')).toBe(true);
    expect(isWindowsCommandScript('C:\\a\\agent.exe', 'win32')).toBe(false);
    expect(isWindowsCommandScript('/a/run.cmd', 'darwin')).toBe(false);
  });
});
