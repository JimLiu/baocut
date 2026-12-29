import path from 'node:path';
import { REALESRGAN_TOOL, RIFE_TOOL, footagePipeline, type PipelineDefinition, type ProbeToolResolver } from '@baocut/jobs';
import { FOOTAGE_OPS } from '@baocut/protocol';
import { resolveVisionWorker } from '../vision-worker.ts';
import type { ExternalToolService } from './external-tool-service.ts';

/**
 * 「素材处理」五条流程在 Runtime 里的接线（架构设计 §7.9）：Real-ESRGAN、RIFE 与抠像权重包由外部工具服务给出（受管副本、用户指定的路径
 * 或 PATH，已安装、能运行）；Real-ESRGAN 的权重是可执行文件旁边的 `models/`，RIFE 的模型目录与可执行文件在同一层，权重包解析出的路径
 * 就是它的目录。抠像由随应用分发的 `vision-worker` 做（§12.9 之外，同人脸检测）。外部工具服务在 Runtime 启动的后面几步才有，调用时再取。
 */
export interface FootageWiring {
  tools: () => ExternalToolService;
  ffmpeg: ProbeToolResolver;
  ffprobe: ProbeToolResolver;
  saveDirectory?: () => string;
}

/** 指定抠像用哪个 `vision-worker` 的环境变量（开发与测试用）。 */
export const MATTE_ENV = 'BAOCUT_MATTE';

/** 做抠像的 `vision-worker`：先看 `BAOCUT_MATTE`。 */
export function resolveMatteCommand(env: NodeJS.ProcessEnv = process.env): string | null {
  return resolveVisionWorker(MATTE_ENV, env);
}

export function footageDefinitions(wiring: FootageWiring): PipelineDefinition<any, any>[] {
  return FOOTAGE_OPS.map((op) =>
    footagePipeline(op, {
      tool: async (name) => {
        const resolved = await wiring.tools().resolveForUse(name);
        const dir = path.dirname(resolved.command);
        const modelsDir = name === REALESRGAN_TOOL ? path.join(dir, 'models') : name === RIFE_TOOL ? dir : undefined;
        return { command: resolved.command, version: resolved.version, env: resolved.env, ...(modelsDir ? { modelsDir } : {}) };
      },
      ffmpeg: wiring.ffmpeg,
      ffprobe: wiring.ffprobe,
      matteWorker: () => resolveMatteCommand(),
      ...(wiring.saveDirectory ? { saveDirectory: wiring.saveDirectory } : {}),
    }),
  );
}
