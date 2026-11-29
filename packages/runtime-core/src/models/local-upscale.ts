import { localImageResources, upscaleImageDemand, type LocalTranscribeProvider, type LocalUpscaler } from '@baocut/jobs';
import { bundleUsable, type ModelCatalog } from '@baocut/models';
import { RpcError } from '@baocut/protocol';
import { JobsUpscaleImage as J } from '@baocut/protocol/messages/jobs/upscale-image.ts';

/** 「图片超分」本机模型的设置页（界面路由，同 `capabilitySettingsHref`）。 */
const UPSCALE_SETTINGS_HREF = '/settings/models/upscale';

/**
 * 本机超分的启动检查（流程启动时与智能体确认前共用）：找这台机器上列出的、`upscale.family` 对得上的模型包，看它下好了没有。
 */
export function localUpscalePrepare(catalog: ModelCatalog): LocalUpscaler['prepare'] {
  return async (family) => {
    const def = catalog.definitions().find((d) => d.upscale?.family === family);
    if (!def) throw new RpcError('invalid-request', J.localNotListed(), { code: 'UPSCALE_MODEL_UNSUPPORTED', family });
    const status = await catalog.status(def.bundleId);
    if (!status || !bundleUsable(status)) {
      const hint = J.localNotInstalled({ name: def.label });
      throw new RpcError('conflict', hint, {
        code: 'MODEL_NOT_INSTALLED',
        bundleId: def.bundleId,
        state: status?.state ?? 'not-installed',
        remedy: { action: 'install-model', bundleId: def.bundleId, hint: hint.text, settingsHref: UPSCALE_SETTINGS_HREF },
      });
    }
    return { bundleId: def.bundleId, device: catalog.upscalePeak(def.bundleId)?.pool === 'memory' ? 'cpu' : 'gpu' };
  };
}

/**
 * 「图片超分」的本机模型（`kandinsky`，架构设计 §7.9）在 Runtime 里的执行者：模型包来自模型目录（这台机器上列出的、`upscale.family`
 * 对得上的那只，Apple Silicon 是 MLX 的、别处是 candle 的），由本地 Provider 交给它的 Model Worker（`job.run` 的 `upscale`）。
 *
 * - 启动时：没有列出的模型包是 `UPSCALE_MODEL_UNSUPPORTED`；没下载好（或下载中、出错）是 `conflict` 的 `MODEL_NOT_INSTALLED`，
 *   补救是到 设置 › 模型 › 图片放大 下载（`remedy.action: 'install-model'`）。`device` 按模型包的峰值在哪个池（GPU 内存还是内存）。
 * - 资源：模型包的 Model Worker 按登记的实测峰值（`ModelCatalog.upscalePeak`）计在它的 holder 上，这一步自己按输出像素计 PNG 的
 *   缓冲与 staging（同受管工具的超分，不占 GPU 内存）；同一个模型包一次只跑一个。
 * - 执行：取消时以 `signal.reason` 抛出；Provider 的失败原样抛给流程（由它换成步骤的错误码）。
 */
export function localUpscaler(options: { catalog: ModelCatalog; provider: Pick<LocalTranscribeProvider, 'upscale'> }): LocalUpscaler {
  const { catalog, provider } = options;
  return {
    prepare: localUpscalePrepare(catalog),

    resources(bundleId, outputPixels) {
      const { holder } = localImageResources(bundleId, catalog.upscalePeak(bundleId));
      return { demand: upscaleImageDemand(outputPixels, false), holder, queue: { key: bundleId, concurrency: 1 } };
    },

    async upscale(request) {
      const outcome = await provider.upscale(
        {
          bundleId: request.bundleId,
          jobId: request.jobId,
          image: request.image,
          factor: request.factor,
          creativity: request.creativity,
          staging: request.staging,
        },
        request.signal,
        request.onProgress,
      );
      if (outcome.outcome === 'cancelled') throw request.signal.reason ?? new DOMException('aborted', 'AbortError');
      return { file: outcome.file, width: outcome.width, height: outcome.height, workerVersion: outcome.workerVersion };
    },
  };
}
