import { enableCompileCache } from './compile-cache.ts';

/** `out/main/cli.js`：先打开编译缓存，再载入 CLI 的正文（`cli-main.js`，`apps/cli/src/main.ts`）。 */
enableCompileCache();
void import('../../../cli/src/main.ts');
