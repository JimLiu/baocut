import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { expect, it, vi } from 'vitest';
import { findLoginSession, loginWindowPid, watchLoginSession } from './login-session.ts';

const LOGINWINDOW = '/System/Library/CoreServices/loginwindow.app/Contents/MacOS/loginwindow';

it("finds this user's loginwindow and ignores other users' and lookalikes", () => {
  const processes = [`    1     0 /sbin/launchd`, `  432   502 ${LOGINWINDOW}`, `  500   501 /tmp/not-loginwindow`, `67285   501 ${LOGINWINDOW}`, ''].join('\n');
  expect(loginWindowPid(processes, 501)).toBe(67285);
  expect(loginWindowPid(processes, 502)).toBe(432);
  expect(loginWindowPid(processes, 503)).toBeNull();
});

it('does not watch outside a macOS graphical login', async () => {
  await expect(findLoginSession('linux', {})).resolves.toBeNull();
  await expect(findLoginSession('win32', {})).resolves.toBeNull();
  await expect(findLoginSession('darwin', { SSH_CONNECTION: '10.0.0.1 1 10.0.0.2 22' })).resolves.toBeNull();
});

it('reports the end of the session once, only after its process is gone', async () => {
  const session = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  await once(session, 'spawn');
  const onEnd = vi.fn();
  const stop = watchLoginSession(session.pid!, onEnd, 5);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(onEnd).not.toHaveBeenCalled();
  session.kill('SIGKILL');
  await once(session, 'exit');
  await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(onEnd).toHaveBeenCalledTimes(1);
  stop();
});

it('treats a process it may not signal as alive', async () => {
  const kill = vi.spyOn(process, 'kill').mockImplementation(() => {
    throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
  });
  const onEnd = vi.fn();
  const stop = watchLoginSession(67285, onEnd, 5);
  await vi.waitFor(() => expect(kill.mock.calls.length).toBeGreaterThan(2));
  expect(onEnd).not.toHaveBeenCalled();
  stop();
  kill.mockRestore();
});
