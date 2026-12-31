import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { RuntimeAlreadyRunningError, installBuild, installOf, runtimeSelfCheck, startRuntime } from '@baocut/runtime-core';
import { hostEnvironment } from './host-environment.ts';
import { findLoginSession, watchLoginSession } from './login-session.ts';
import { SessionServices } from './session-services.ts';
import { createParentChannel } from './parent-channel.ts';

/**
 * 构建时可以注入的凭据后端（`file` | `keychain`，架构设计 §6.8）。没有注入时是 `file`；
 * 桌面端的正式版本用隐藏参数 `--credential-store keychain` 指定。这不是用户设置。
 */
declare const __BAOCUT_CREDENTIAL_STORE__: string | undefined;
const BUILT_CREDENTIAL_STORE = typeof __BAOCUT_CREDENTIAL_STORE__ === 'string' ? __BAOCUT_CREDENTIAL_STORE__ : 'file';

/**
 * 从仓库运行时（源码入口，或开发态桌面端编出的 `out/main/runtime.js`）的仓库根：构建产物按它比对源码（CLI 独立使用与发布 §7.4）。
 * 打包的 App 与独立 CLI 包没有源码可比，null。
 */
function sourceRootOf(script: string): string | null {
  const install = installOf(script);
  return install?.kind === 'repo' ? install.entry : null;
}

function credentialStoreKind(value: string): 'file' | 'keychain' {
  if (value === 'file' || value === 'keychain') return value;
  throw new Error(`Unknown credential store: ${value}`);
}

/**
 * Runtime 进程入口。桌面端用 Electron 自带的 Node（ELECTRON_RUN_AS_NODE）启动它；
 * 开发时也可以直接 `npm run runtime`。
 *
 * 就绪后向 stdout 写一行 `{"type":"ready",...}`。令牌不经过 stdout，客户端从发现文件读。
 *
 * `--launched-by cli --idle-exit`：CLI 自动拉起时带上（架构设计 §2.2）。`--launched-by` 记进发现文件（`baocut runtime stop` 只停 CLI 拉起的）；
 * `--idle-exit` 让 Runtime 在没有连接、没有任务、没有开着的对外服务满设置 `runtime.idleExitMinutes` 后自己退出。桌面端不带它们。
 *
 * `--self-check [--probe]` 不启动 Runtime：报告随应用分发的原生程序与数据解析到哪里（`runtimeSelfCheck`），写一行 JSON，
 * 有问题时退出码 1。打包产物的检查（`apps/desktop/tools/check-packaged-app.mjs`）用它。
 */
async function main(): Promise<void> {
  // stdout 只送就绪消息：读它的一端（桌面端主进程）不在了就送不到，不让写入失败（EPIPE）成为未捕获的异常。stderr 上的
  // 回显由日志自己处理（`createFileLogger`）。
  process.stdout.on('error', () => {});
  const { values } = parseArgs({
    options: {
      host: { type: 'string', default: '127.0.0.1' },
      port: { type: 'string', default: '0' },
      'allow-origin': { type: 'string', multiple: true },
      quiet: { type: 'boolean', default: false },
      'credential-store': { type: 'string', default: BUILT_CREDENTIAL_STORE },
      'self-check': { type: 'boolean', default: false },
      probe: { type: 'boolean', default: false },
      'launched-by': { type: 'string' },
      'idle-exit': { type: 'boolean', default: false },
    },
  });
  const launchedBy = values['launched-by'];
  if (launchedBy !== undefined && launchedBy !== 'cli') throw new Error(`Unknown --launched-by: ${launchedBy}`);

  if (values['self-check']) {
    const report = await runtimeSelfCheck({ probe: values.probe, sourceRoot: sourceRootOf(fileURLToPath(import.meta.url)) });
    // 不直接 exit：写进管道的输出要先送出去。
    process.exitCode = report.problems.length > 0 ? 1 : 0;
    process.stdout.write(`${JSON.stringify(report)}\n`);
    return;
  }

  // 在启动之前记下：启动期间会话就没了的话，盯上之后马上能发现。
  const loginSession = await findLoginSession();
  const sessionServices = process.platform === 'darwin' ? new SessionServices() : null;
  const lostAtStart = (await sessionServices?.check()) ?? false;

  // 不是桌面端拉起的（CLI、Agent 宿主）没有主机的下载、文稿文件夹与系统语言：自己按平台解析，补进环境。
  Object.assign(process.env, await hostEnvironment());

  const allowedOrigins = [
    ...(values['allow-origin'] ?? []),
    ...(process.env.BAOCUT_ALLOWED_ORIGINS?.split(',').filter(Boolean) ?? []),
  ];

  // 这份安装与构建（CLI 独立使用与发布 §4.1）：写进发现信息，对方不连接就能判断要不要替换。
  const entry = installOf(fileURLToPath(import.meta.url))?.entry ?? null;
  const install = { entry, build: await installBuild(entry) };
  const sourceRoot = sourceRootOf(fileURLToPath(import.meta.url));

  let runtime: Awaited<ReturnType<typeof startRuntime>>;
  // 空闲退出在 Runtime 起好之后才可能触发：那时 `stop` 已经定义好。
  let onIdle = () => {};
  let onStopRequest = () => {};
  try {
    runtime = await startRuntime({
      host: values.host,
      port: Number(values.port),
      allowedOrigins,
      echoLogs: !values.quiet,
      credentials: credentialStoreKind(values['credential-store']),
      launchedBy: launchedBy ?? null,
      idleExit: values['idle-exit'] ? { onIdle: () => onIdle() } : null,
      requestStop: () => onStopRequest(),
      sessionServices,
      install,
      sourceRoot,
      // Open Artifacts（docs/design/artifacts §2）：本机已有 daemon 在跑时启动后就连上，页面上的评论能马上回到会话。
      artifacts: { connectAtStart: true },
    });
  } catch (error) {
    if (error instanceof RuntimeAlreadyRunningError) {
      process.stdout.write(`${JSON.stringify({ type: 'already-running', pid: error.pid, endpoint: error.discovery?.endpoint ?? null })}\n`);
      process.exit(3);
    }
    throw error;
  }

  const { info, discovery } = runtime;
  process.stdout.write(
    `${JSON.stringify({ type: 'ready', instanceId: info.instanceId, endpoint: discovery.endpoint, home: info.home, pid: info.pid })}\n`,
  );

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    runtime.log.info('Received stop signal', { signal });
    const force = setTimeout(() => process.exit(1), 15_000);
    force.unref();
    void runtime.close().then(() => process.exit(0));
  };
  onIdle = () => stop('idle');
  onStopRequest = () => stop('runtime.stop');
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  // 终端关了（直接在终端里跑时）：照常收尾。不处理的话默认动作是立即结束，来不及按停止顺序收尾、删发现文件。
  process.on('SIGHUP', () => stop('SIGHUP'));
  // 所属的 macOS 登录会话没了：留着也用不了系统的会话服务，不管谁拉起的、手上有没有活都收尾退出（login-session.ts）。
  runtime.log.info(loginSession === null ? 'Not watching a login session' : 'Watching the login session', { pid: loginSession });
  if (loginSession !== null) watchLoginSession(loginSession, () => stop('login session ended'));
  // 会话进程还在，但够不着系统的会话服务了：手上没活就退出，由下一个要用的客户端重新拉起（session-services.ts）。
  if (lostAtStart) runtime.log.warn('Started without access to the macOS session services; restart from a normal login session');
  else
    sessionServices?.watch({
      busy: () => {
        const work = runtime.activeWork();
        return work.jobs + work.tasks > 0;
      },
      onLost: () => runtime.log.warn('Lost access to the macOS session services; stopping once idle'),
      onIdle: () => stop('session services lost'),
    });
  // 由父进程以 IPC 通道启动时（桌面端），父进程经通道发 `{ type: 'stop' }` 请 Runtime 停下：Windows 上 SIGTERM 等于直接
  // 结束进程，处理不到。通道断开（父进程退出或崩溃）不停：Runtime 照旧留着，下一次启动经发现文件找回它（架构设计 §2.2）。
  // 桌面端退出前经 `{ type: 'status' }` 问手上的活；用户选了在后台继续时发 `{ type: 'detach' }`：开启空闲退出，活做完自己停。
  // Bot 后台服务常驻时发 `{ type: 'resident', on: true }`：常驻期间不进入空闲退出（Bot 技术方案 §15.2，见 parent-channel.ts）。
  const parent = createParentChannel({
    stop,
    activeWork: () => runtime.activeWork(),
    detach: (idle) => runtime.detach(idle),
    onIdle: () => stop('idle'),
    send: (message) => process.send?.(message),
    log: runtime.log,
  });
  process.on('message', (message) => parent.handle(message));
  process.on('uncaughtException', (error) => {
    runtime.log.error('Uncaught exception', { error: error.stack ?? String(error) });
  });
  process.on('unhandledRejection', (reason) => {
    runtime.log.error('Unhandled promise rejection', { error: String(reason) });
  });
}

main().catch((error) => {
  process.stderr.write(`Runtime failed to start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
