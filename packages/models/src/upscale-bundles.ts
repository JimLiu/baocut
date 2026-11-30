import type { ModelLicense } from '@baocut/protocol';
import { ModelsUpscaleBundles as M } from '@baocut/protocol/messages/models/upscale-bundles.ts';
import type { BundleDefinition } from './bundle-registry.ts';

/**
 * 本地图片放大的模型包（架构设计 §6.3、§7.9）：Kandinsky ImageSR 2.0（一步流匹配的 4B DiT 加 FLUX.1 的 VAE），由 Model Worker 执行
 * （`job.run` 的 `upscale`）。整个仓库是一个 `upscale` 组件；只下载清单（`repo-manifests.ts`）里列出的 `transformer/` 与 `vae/`，
 * 用的是零文本条件已烘进表里的版本（`zero_text_baked`），没有文本编码器。
 *
 * MLX 的只在 Apple Silicon 上列出，别的平台列 candle 的（`platformBundles`）：CPU 上 f32、一块 1024² 约两分钟，CUDA 上 bf16（没有实测）。
 * 只做「图片超分」流程的一个引擎，不对外暴露为生成能力，所以没有默认模型。
 */

const GiB = 1024 * 1024 * 1024;

const KANDINSKY_SR_LICENSE: ModelLicense = {
  name: 'MIT',
  url: 'https://huggingface.co/kandinskylab/Kandinsky-ImageSR-2.0',
  commercialUse: true,
  // 许可摘要给人看：用 getter，读的时候（列出状态、序列化过线）按当前语言生成。
  get summary() {
    return M.kandinskySrLicense().text;
  },
};

const KANDINSKY_SR_MLX: BundleDefinition = {
  bundleId: 'kandinsky-image-sr-2.0@mlx',
  capability: 'upscale',
  backend: 'mlx',
  device: 'metal',
  components: {
    upscale: { family: 'kandinsky-image-sr', repo: 'kandinskylab/Kandinsky-ImageSR-2.0', revision: 'a4c0b6cdb9456c7dca23771303d5059d8b610807' },
  },
  label: 'Kandinsky ImageSR 2.0',
  license: KANDINSKY_SR_LICENSE,
  upscale: {
    family: 'kandinsky-image-sr',
    factors: [1, 2, 4],
    creativity: { min: 0, max: 8, default: 4 },
    maxOutputEdge: 8192,
    // 实测（M5 Max，1200×630 放大 2 倍与 4 倍）：DiT 加载时量化成 8 bit，与 VAE 常驻约 4.1 GiB；VAE 分条后 MLX 活跃
    // 峰值约 5.5 GiB，加上限住的缓存，进程峰值约 6.7 GiB，块数多少都一样。拼接只留一块高的行，输出 8192² 时再多约
    // 0.35 GiB，留到 8 GiB：16 GiB 的 Mac 上资源调度给的约 10 GiB 放得下。
    peakBytes: 8 * GiB,
  },
};

/**
 * candle 后端的同一个模型包：同一个仓库，CPU 上 f32 计算，DiT 的 bf16 权重按层从映射的文件现读（文件页约 7.8 GB 算在常驻里），
 * 一块 1024² 约 140 秒。实测（M5 Max CPU，512² 放大 2 倍）：VAE 分条后进程常驻峰值约 11.3 GiB（分条前 16.9 GiB）；
 * 输出 8192² 时拼接缓冲再多约 0.35 GiB，留到 12 GiB。CUDA 上 bf16、DiT 不量化，没有实测，按 MLX 量化前的峰值登记 12 GiB。
 */
const KANDINSKY_SR_CANDLE: BundleDefinition = {
  ...KANDINSKY_SR_MLX,
  bundleId: 'kandinsky-image-sr-2.0@candle',
  backend: 'candle',
  device: 'cpu',
  upscale: {
    ...KANDINSKY_SR_MLX.upscale!,
    peakBytes: 12 * GiB,
    devicePeakBytes: { cuda: 12 * GiB },
  },
};

export const UPSCALE_BUNDLES: readonly BundleDefinition[] = [KANDINSKY_SR_MLX, KANDINSKY_SR_CANDLE];
