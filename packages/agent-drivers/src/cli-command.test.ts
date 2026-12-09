import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { cliLaunch, parseCmdShimTarget, resolveCliCommand, windowsSpawnOptions } from './cli-command.ts';
import { commandError } from './acp/acp-binary.ts';

const COMSPEC = { ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
/** Cursor Agent 官方安装（2026.11.22）里的 `cursor-agent.cmd`：转给 PowerShell 跑同目录的 `.ps1`，不是 npm 垫片（issue 153）。 */
const CURSOR_CMD = '@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0\\cursor-agent.ps1" %*\r\n';

describe('starting a CLI on Windows', () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it('runs a .cmd that forwards to PowerShell through cmd.exe instead of spawning it directly (issue 153)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-cursor-cmd-'));
    roots.push(dir);
    const file = path.join(dir, 'cursor-agent.cmd');
    await fs.writeFile(file, CURSOR_CMD);
    await fs.writeFile(path.join(dir, 'cursor-agent.ps1'), '');
    expect(parseCmdShimTarget(CURSOR_CMD, dir)).toBeNull();
    const launch = await resolveCliCommand(file, ['--version'], COMSPEC, 'win32');
    expect(launch).toEqual({
      file: 'C:\\Windows\\system32\\cmd.exe',
      args: ['/d', '/s', '/c', `"${file} --version"`],
      windowsVerbatimArguments: true,
    });
    expect(windowsSpawnOptions(launch)).toEqual({ windowsVerbatimArguments: true, windowsHide: true });
  });

  // 只在 Windows 上跑（CI 的 Windows 任务）：真的经 cmd.exe 起一个转发 `%*` 的 `.cmd`，参数原样到达。
  it.runIf(process.platform === 'win32')('starts a forwarding .cmd under a path with spaces and passes arguments intact', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut cmd (x) '));
    roots.push(dir);
    await fs.writeFile(path.join(dir, 'print.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
    const file = path.join(dir, 'fake-agent.cmd');
    await fs.writeFile(file, `@echo off\r\n"${process.execPath}" "%~dp0print.js" %*\r\n`);
    const args = ['--version', 'acp', 'a&b', 'x y', '100% of %PATH%', '--model=m,1'];
    const launch = await resolveCliCommand(file, args, process.env);
    expect(launch.windowsVerbatimArguments).toBe(true);
    const { stdout } = await promisify(execFile)(launch.file, launch.args, { ...windowsSpawnOptions(launch), timeout: 10_000 });
    expect(JSON.parse(stdout)).toEqual(args);
  });

  it('quotes a profile path with spaces, parentheses and non-ASCII names, and escapes arguments cmd.exe would read', () => {
    const file = 'C:\\Users\\用户 甲\\AppData\\Local\\cursor-agent (beta)\\cursor-agent.cmd';
    expect(cliLaunch(file, ['acp', '--model=a&b', '%PATH%'], 'win32', COMSPEC).args).toEqual([
      '/d',
      '/s',
      '/c',
      `""${file}" acp ^"--model=a^&b^" ^"^%PATH^%^""`,
    ]);
    expect(cliLaunch('D:\\tools\\agent.BAT', [], 'win32', { comspec: 'D:\\cmd.exe' }).file).toBe('D:\\cmd.exe');
  });

  it('still starts an npm shim entry without cmd.exe, so quoted JSON and multi-line arguments arrive intact', () => {
    const shim = '@ECHO off\r\n"%dp0%\\node.exe" "%dp0%\\node_modules\\@github\\copilot\\index.js" %*\r\n';
    const entry = parseCmdShimTarget(shim, 'C:\\npm');
    expect(cliLaunch(entry!, ['--acp', 'line one\nline two'], 'win32')).toEqual({
      file: 'node',
      args: ['C:\\npm\\node_modules\\@github\\copilot\\index.js', '--acp', 'line one\nline two'],
    });
    // 指向 `.ps1` 或没有扩展名的脚本不能直接起：读不出入口，交给 cmd.exe。
    expect(parseCmdShimTarget('"%dp0%\\node.exe" "%dp0%\\node_modules\\opencode-ai\\bin\\opencode" %*', 'C:\\npm')).toBeNull();
  });

  it('refuses a line break on a cmd.exe line, and leaves .cmd files alone off Windows', () => {
    expect(() => cliLaunch('C:\\x\\pi.cmd', ['--append-system-prompt', 'a\nb'], 'win32', COMSPEC)).toThrow(/line break/);
    expect(cliLaunch('/opt/agent.cmd', ['acp'], 'darwin')).toEqual({ file: '/opt/agent.cmd', args: ['acp'] });
    expect(windowsSpawnOptions({ file: 'x', args: [] })).toEqual({ windowsHide: true });
  });
});

describe('the reason a version check failed', () => {
  it('names the spawn error, the exit code or the timeout, with the last stderr line', () => {
    expect(commandError(Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' }))).toBe('spawn EINVAL');
    expect(commandError(Object.assign(new Error('Command failed'), { code: 1, stderr: 'warming up\nnot logged in\n' }))).toBe(
      'exit code 1: not logged in',
    );
    expect(commandError(Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM', stderr: '' }))).toBe('timed out (SIGTERM)');
  });
});
