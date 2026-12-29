import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBundledBinary } from '@baocut/process-host';

/** 画面推理进程（`crates/vision-worker`）：人脸检测与抠像是它的两个子命令，共用一份推理库。 */
export const VISION_WORKER = 'vision-worker';

/** `vision-worker` 的位置：这项功能自己的环境变量；随应用分发的原生程序目录；或从本模块往上找 cargo 产物目录。 */
export function resolveVisionWorker(override: string, env: NodeJS.ProcessEnv = process.env): string | null {
  return env[override] || findBundledBinary(VISION_WORKER, path.dirname(fileURLToPath(import.meta.url)), env);
}
