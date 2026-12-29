import { enableCompileCache } from './compile-cache.ts';

/**
 * `out/main/runtime.js`：先打开编译缓存，再载入 Runtime 的正文（`runtime-main.js`，`apps/runtime/src/main.ts`）。
 * 正文载入失败时与正文自己启动失败一样：写进 stderr，退出码 1（拉起它的一方等着就绪消息）。
 */
enableCompileCache();
import('../../../runtime/src/main.ts').catch((error: unknown) => {
  process.stderr.write(`Runtime failed to load: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
