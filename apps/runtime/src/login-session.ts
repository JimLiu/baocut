import { execFile } from 'node:child_process';

/**
 * 盯住 Runtime 所属的 macOS 登录会话（架构设计 §2.2）。
 *
 * 会话突然中断（例如窗口服务崩溃）时桌面端来不及请 Runtime 停下，Runtime 会活过这次登录。之后它的端点仍然通，但它和它拉起的
 * 程序都用不了系统的会话服务：打不开终端、读不到钥匙串，智能体误报未登录、拿不到模型表。这种状态恢复不了，只能退出，由下一个
 * 要用的客户端在新会话里重新拉起。
 *
 * 每次登录有自己的 `loginwindow` 进程，归登录的用户所有，注销或会话中断时换掉；快速切换用户时各人的都还在。
 */

const CHECK_MS = 2_000;
const LOOKUP_TIMEOUT_MS = 5_000;

/** `ps -axo pid=,uid=,comm=` 的输出里这个用户的 `loginwindow`；没有（没有图形登录）时 null。 */
export function loginWindowPid(processes: string, uid: number): number | null {
  for (const line of processes.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (match && Number(match[2]) === uid && /(^|\/)loginwindow$/.test(match[3]!)) return Number(match[1]);
  }
  return null;
}

/** Runtime 所属登录会话的进程。别的系统、经 SSH 起的（不属于图形会话）、没有图形登录或查不出时 null：不盯。 */
export function findLoginSession(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): Promise<number | null> {
  const uid = process.getuid?.();
  if (platform !== 'darwin' || uid === undefined || env.SSH_CONNECTION) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-axo', 'pid=,uid=,comm='], { timeout: LOOKUP_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 }, (error, stdout) =>
      resolve(error ? null : loginWindowPid(stdout, uid)),
    );
  });
}

/** 只有明确「没有这个进程」才算不在；`loginwindow` 不让普通用户发信号，`EPERM` 说明它还在。 */
function isGone(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

/** 会话的进程不在了就调一次 `onEnd`。返回停止盯的函数；定时器不留住进程。 */
export function watchLoginSession(pid: number, onEnd: () => void, checkMs = CHECK_MS): () => void {
  const timer = setInterval(() => {
    if (!isGone(pid)) return;
    clearInterval(timer);
    onEnd();
  }, checkMs);
  timer.unref();
  return () => clearInterval(timer);
}
