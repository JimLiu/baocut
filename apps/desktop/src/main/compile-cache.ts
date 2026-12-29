import { existsSync } from 'node:fs';
import module from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';

/**
 * CLI 与 Runtime 的编译缓存（架构设计 §5.1 `cache/compile-cache/`）。两者的正文各有几 MB，每次启动都要从头解析、编译；
 * 让 Node 把 V8 编译好的代码存进 Runtime Home 的缓存目录，下一次启动直接用。Node 按文件路径与内容核对，换了版本自己重建；
 * 目录可以整个删掉。
 *
 * 要在载入正文之前打开，所以 `cli.js`、`runtime.js` 是很薄的启动入口（`cli-entry.ts`、`runtime-entry.ts`），正文在同一目录的
 * `cli-main.js`、`runtime-main.js`。这个文件不引工作区的包：引进来的都赶不上缓存。
 */

/** 放编译缓存的目录；Runtime Home 还不存在时 null（`baocut --help` 不该替用户建出它来）。 */
export function compileCacheDir(env: NodeJS.ProcessEnv, exists: (dir: string) => boolean = existsSync): string | null {
  // 与 `@baocut/runtime-storage` 的 `resolveRuntimeHome`、CLI 的 `runtimeHome` 同一条规则。
  const home = path.resolve(env.BAOCUT_HOME || path.join(homedir(), '.baocut'));
  return exists(home) ? path.join(home, 'cache', 'compile-cache') : null;
}

/** 打开编译缓存。写不了、版本不支持时 Node 不抛错，照常启动。 */
export function enableCompileCache(): void {
  const dir = compileCacheDir(process.env);
  if (dir) module.enableCompileCache?.(dir);
}
