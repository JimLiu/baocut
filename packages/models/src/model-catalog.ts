import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ModelAddedInfo,
  ModelBackend,
  ModelBundleReason,
  ModelBundleState,
  ModelBundleStatus,
  ModelComponentStatus,
  ModelInstallProgress,
  ModelWorkerBackend,
} from '@baocut/protocol';
import { sha256File } from '@baocut/runtime-storage';
import { MODEL_BACKEND_NO_METAL_DEVICE } from '@baocut/protocol';
import { ModelsModelCatalog as M } from '@baocut/protocol/messages/models/model-catalog.ts';
import { ModelsEmbedding as E } from '@baocut/protocol/messages/models/embedding.ts';
import {
  backendSupported,
  candleResidentBytes,
  defaultTranscribeBundle,
  platformBundles,
  requiredSources,
  type BundleComponentSource,
  type BundleDefinition,
  type ComponentReleaseAsset,
  type SeparationBundleProfile,
} from './bundle-registry.ts';
import { EMBEDDING_VISION_OVERHEAD_BYTES, EMBEDDING_WORKER_OVERHEAD_BYTES } from './embedding-bundles.ts';
import { readInstallRecord } from './install-record.ts';
import { isAudioCppMusic } from './local-music.ts';
import { ModelLocations } from './model-locations.ts';
import { stagedBytes } from './model-staging.ts';
import { modelDetail, type ModelText } from './model-text.ts';
import { bundledReleaseAsset, hostPlatformKey, releaseAsset, releaseDir, releaseNoBuild, releaseNotInstalled, releaseStagedBytes } from './release-component.ts';
import { REPO_MANIFESTS, repoManifestFor, weightBytes, type RepoManifestSpec } from './repo-manifests.ts';
import type { AddedBundle } from './audio-cpp-catalog.ts';
import type { BundleComponent, ModelBundle, ModelFiles } from './worker-contract.ts';

/**
 * 本地模型目录（架构设计 §6.3；Model Worker 协议规范 §4）。
 *
 * 布局：`<models-root>/<owner>/<repo>/`，每个仓库目录带 `.bcut-manifest.json`（与旧版 BaoCut 的下载器兼容）。下载时选了别的文件夹的
 * 仓库在 `<文件夹>/<owner>/<repo>/`（同样的布局），位置记在 `ModelLocations`（`locationsFile`），不随模型目录移动。
 * `installed` 只要求清单存在、`revision` 与登记一致、列出的每个文件都存在且大小相符；sha256 的校验是单独的
 * `verify()`，结果缓存在内存里——不在每次查询状态时把几百 MB 读一遍。
 *
 * Worker 的运行状态（`loading` / `ready` / `busy` / `unloading`）由 Worker 池经 `setRuntimeState` 告知；
 * 加载失败与反复崩溃经 `block` 记下，`enable` 清掉。安装与修复的进度由安装任务经 `setInstallState` 告知（`downloading`）。
 *
 * 状态按组件算：部分组件装好、另一些缺失时是 `not-installed` / `incomplete`，`components` 列出每个组件；暂存区里留着
 * 没下完的部分时带 `install.state: 'paused'`。这些状态的变化经 `onChange` 通知（`models` 主题的 `bundle.updated`）。
 *
 * 来自 GitHub 发布页的组件（`release`，embedding 模型包的 LiteRT-LM C 库）是平台专属的：按 `platformKey` 取压缩包，装在
 * `<toolsDir>/<名字>/<版本>/`（同样带清单）。随应用分发的平台（`ComponentRelease.bundled`，Windows x64 的 LiteRT-LM）不下载：组件目录
 * 是 `bundledToolDir` 给的应用目录，按打包时写的清单判断。这台主机既没有压缩包、应用里也没有时模型包是 `error` / `unsupported`。
 *
 * audio.cpp 模型包（`backend: 'audio-cpp'`，本地语音合成与音乐）不经 Model Worker，由随应用分发的 audio.cpp 引擎执行：找不到引擎
 * （`engineAvailable` 为 false：这个平台没有内置引擎，或开发时还没下载）时已安装的模型包是 `error` / `unsupported`。
 *
 * 添加的 audio.cpp 模型（`register` / `unregister`，架构设计 §6.3「添加 audio.cpp 模型」）随时登记与撤下，带自己的仓库清单
 * （`manifests` 与安装器共用）。原地引用的本机文件（`BundleComponentSource.local`）没有清单：文件存在、大小与添加时一致就算装好，
 * 组件目录是文件所在的文件夹，校验只核对大小。
 */

export const MANIFEST_FILE = '.bcut-manifest.json';
/** 分离模型包加载后的权重是文件的几倍：16 位存、32 位算（HTDemucs-FT 实测 673 MB 对 336 MB）。 */
const SEPARATE_LOADED_WEIGHT_FACTOR = 2;
/** 分离模型包的 Worker 约占多少：登记了实测峰值（Stem Fission）的用它，别的按文件大小乘倍数。 */
const separateWorkerBytes = (def: BundleDefinition, fileBytes: number): number =>
  def.workerPeakBytes ?? fileBytes * SEPARATE_LOADED_WEIGHT_FACTOR;
/**
 * 合成模型包的 audio.cpp 服务加载后约占用 GGUF 存储字节的几倍：权重按存储精度常驻，另有激活、KV 缓存与声码器的工作区。
 * 2026-10-15 在 Apple M4 的 Metal 上实测 OmniVoice Q8：GGUF 1.35 GB，服务就绪后进程常驻约 2.02 GB，合成一句 6 秒的话不再上涨。
 * 其他模型族没有实测，同样按这个倍数；某个模型包实测出入大时登记 `SpeechBundleProfile.residentBytes`。
 */
const SPEECH_LOADED_WEIGHT_FACTOR = 1.5;

export interface BcutManifest {
  format_version: 1;
  repo: string;
  revision: string;
  source?: string;
  files: Array<{ path: string; size: number; sha256: string; source_verified?: boolean }>;
}

export interface ModelCatalogOptions {
  /** 模型目录的根。见 `resolveModelsRoot`。 */
  root: string;
  /** 换掉内置的模型包登记（测试用）：原样登记，不按平台筛。不给时用 `platformBundles` 筛过的内置登记。 */
  bundles?: readonly BundleDefinition[];
  platform?: NodeJS.Platform;
  arch?: string;
  /** 有没有 Model Worker 可执行文件。没有时已安装的模型包显示为 `error` / `worker-missing`。 */
  workerAvailable?: () => boolean;
  /** 有没有内置的 audio.cpp 引擎。没有时 audio.cpp 模型包显示为 `error` / `unsupported`。不给时算有。 */
  engineAvailable?: () => boolean;
  /**
   * 随应用分发的发布页组件的目录（`<resources>/bin/<name>/`，开发时 cargo 产物目录里的 `<name>/`）；应用里没有时 null。只对
   * `ComponentRelease.bundled` 里有这个平台的组件问。不给时都没有。
   */
  bundledToolDir?: (name: string) => string | null;
  /**
   * Runtime Home 的 `tools/`：发布页组件（LiteRT-LM 的 C 库）装在 `<toolsDir>/<名字>/<版本>/`。不给时是 `<root>/.bcut-tools`（测试用；
   * Runtime 总是给）。
   */
  toolsDir?: string;
  /** 发布页组件按哪个平台键取压缩包（测试用）。不给时是 `<platform>-<arch>`。 */
  platformKey?: string;
  /** 交给 Worker 的 CPU 线程数上限。默认取可用核数减二，至少 1、至多 8。 */
  threads?: number;
  /**
   * LiteRT-LM 的引擎缓存目录（绝对路径，Runtime 传 `<home>/cache/litertlm`）：`litert-lm` 模型包交给 Worker 时带上（`cacheDir`，
   * Model Worker 协议规范 §4.5）。不给时 Worker 用系统临时目录。
   */
  engineCacheDir?: string;
  /** 换掉内置的仓库清单（测试用）：暂停的安装据它报告总字节数。 */
  manifests?: readonly RepoManifestSpec[];
  /** 放在模型目录以外的仓库的位置记录（Runtime 传 `<home>/store/model-locations.json`）。不给时只在内存里。 */
  locationsFile?: string;
}

export type RuntimeBundleState = 'loading' | 'ready' | 'busy' | 'unloading';

/** Model Worker 加载一个识别模型包之后约常驻多少（文生图模型包是峰值，见 `imagePeak`）、计在哪个池里（架构设计 §6.5、§7.7）。 */
export interface WorkerFootprint {
  /**
   * 约常驻的字节数：MLX、Core ML 按存储字节；candle 按位宽换算（`candleResidentBytes`）；GGML 是 Whisper 权重的存储字节
   * （whisper.cpp 按量化原样加载）加上 candle 的 VAD 与对齐器。
   */
  bytes: number;
  /**
   * `gpuMemory`：权重在 GPU 上（Metal 的统一内存、CUDA 或 Vulkan 的显存）；`memory`：candle 或 GGML 在 CPU 上跑，权重在进程
   * 内存里。
   */
  pool: 'gpuMemory' | 'memory';
}

export interface VerifyResult {
  ok: boolean;
  problems: Array<{ repo: string; path: string; problem: 'missing' | 'size-mismatch' | 'hash-mismatch' }>;
  verifiedAt: string;
}

interface DiskCheck {
  ok: boolean;
  reason?: ModelBundleReason;
  detail?: ModelText;
  /** 齐全时清单里的大小之和。 */
  bytes?: number;
}

/**
 * 模型目录的根（架构设计 §6.3）：环境变量 `BAOCUT_MODELS_DIR` 优先，其次设置 `models.dir`（`setting`），都没有时
 * `<runtime-home>/models`。
 */
export function resolveModelsRoot(runtimeHomeRoot: string, env: NodeJS.ProcessEnv = process.env, setting: string | null = null): string {
  return resolveModelsDir(runtimeHomeRoot, env, setting).path;
}

/** 同 `resolveModelsRoot`，另说明来源：`env`、`setting` 或 `default`。 */
export function resolveModelsDir(
  runtimeHomeRoot: string,
  env: NodeJS.ProcessEnv = process.env,
  setting: string | null = null,
): { path: string; source: 'env' | 'setting' | 'default'; defaultPath: string } {
  const defaultPath = path.join(runtimeHomeRoot, 'models');
  if (env.BAOCUT_MODELS_DIR) return { path: path.resolve(env.BAOCUT_MODELS_DIR), source: 'env', defaultPath };
  if (setting && path.resolve(setting) !== defaultPath) return { path: path.resolve(setting), source: 'setting', defaultPath };
  return { path: defaultPath, source: 'default', defaultPath };
}

/** 读一个仓库目录的清单；缺失或不合形状时返回 null。 */
export async function readManifest(repoDir: string): Promise<BcutManifest | null> {
  let raw: unknown;
  try {
    raw = JSON.parse(await fs.readFile(path.join(repoDir, MANIFEST_FILE), 'utf8'));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  if (m.format_version !== 1 || typeof m.repo !== 'string' || typeof m.revision !== 'string' || !Array.isArray(m.files)) return null;
  for (const file of m.files as unknown[]) {
    if (typeof file !== 'object' || file === null) return null;
    const f = file as Record<string, unknown>;
    if (typeof f.path !== 'string' || !safeRelative(f.path)) return null;
    if (!Number.isSafeInteger(f.size) || (f.size as number) < 0) return null;
    if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) return null;
  }
  return raw as BcutManifest;
}

export class ModelCatalog {
  #root: string;
  /** 正在移动模型目录：模型包都报告为 `error` / `relocating`，不能提交任务，也不交出文件。 */
  #relocating = false;
  readonly #bundles: Map<string, BundleDefinition>;
  readonly #platform: NodeJS.Platform;
  readonly #arch: string;
  readonly #workerAvailable: () => boolean;
  readonly #engineAvailable: () => boolean;
  readonly #bundledToolDir: (name: string) => string | null;
  readonly #toolsDir: string | null;
  readonly #platformKey: string;
  readonly #threads: number;
  readonly #engineCacheDir: string | null;
  readonly #runtime = new Map<string, RuntimeBundleState>();
  readonly #blocked = new Map<string, { state: 'not-installed' | 'error'; reason: ModelBundleReason; detail?: ModelText }>();
  readonly #verified = new Map<string, VerifyResult>();
  readonly #install = new Map<string, ModelInstallProgress>();
  readonly #listeners = new Set<(bundleId: string) => void>();
  readonly #manifests: readonly RepoManifestSpec[];
  /** 添加的模型包的仓库清单（`register` 登记），按 `repo@revision`。 */
  readonly #addedManifests = new Map<string, RepoManifestSpec>();
  readonly #addedInfo = new Map<string, ModelAddedInfo>();
  readonly #locations: ModelLocations;
  /** Worker 握手报告的设备（按后端，首选的在前）：candle 模型包据此报告并使用 `cuda` 或 `cpu`，GGML 的 `cuda` / `vulkan` 或 `cpu`。 */
  readonly #workerDevices = new Map<ModelBackend, string>();
  /**
   * Worker 握手报告用不了的后端与原因（只记 `no-metal-device`：拿不到这台 Mac 的 GPU）。这些后端的模型包是 `error` /
   * `unsupported`，不被自动选上；之后的握手报它能用了就清掉。
   */
  readonly #backendReasons = new Map<ModelBackend, string>();

  constructor(options: ModelCatalogOptions) {
    this.#root = options.root;
    this.#platform = options.platform ?? process.platform;
    this.#arch = options.arch ?? process.arch;
    this.#bundles = new Map((options.bundles ?? platformBundles(this.#platform, this.#arch)).map((b) => [b.bundleId, b]));
    this.#workerAvailable = options.workerAvailable ?? (() => true);
    this.#engineAvailable = options.engineAvailable ?? (() => true);
    this.#bundledToolDir = options.bundledToolDir ?? (() => null);
    this.#toolsDir = options.toolsDir ?? null;
    this.#platformKey = options.platformKey ?? hostPlatformKey(this.#platform, this.#arch);
    this.#threads = options.threads ?? Math.max(1, Math.min(8, os.availableParallelism() - 2));
    this.#engineCacheDir = options.engineCacheDir ?? null;
    this.#manifests = options.manifests ?? REPO_MANIFESTS;
    this.#locations = new ModelLocations(options.locationsFile ?? null);
  }

  /** 模型目录的根。`setRoot` 之后读到的是新的目录（安装、暂存区、安装记录都跟着它）。 */
  get root(): string {
    return this.#root;
  }

  /** 发布页组件（LiteRT-LM 的 C 库）的存放处：Runtime Home 的 `tools/`。不随模型目录移动。 */
  get toolsDir(): string {
    return this.#toolsDir ?? path.join(this.#root, '.bcut-tools');
  }

  /** 发布页组件取压缩包用的平台键（`darwin-arm64`、`win32-x64`……）。 */
  get platformKey(): string {
    return this.#platformKey;
  }

  /** 添加的模型包的仓库清单。 */
  get addedManifests(): readonly RepoManifestSpec[] {
    return [...this.#addedManifests.values()];
  }

  /** 内置的仓库清单加上添加的模型包的清单：安装器与大小估计据此找组件要下载的文件。 */
  get manifests(): readonly RepoManifestSpec[] {
    return this.#addedManifests.size === 0 ? this.#manifests : [...this.#manifests, ...this.#addedManifests.values()];
  }

  /**
   * 登记一个添加的模型包（启动时从添加记录读出，或 `models.add` 刚加的）。同 ID 的已登记时换掉。调用方随后刷新能力视图。
   */
  register(added: AddedBundle): void {
    this.#bundles.set(added.definition.bundleId, added.definition);
    this.#addedInfo.set(added.definition.bundleId, added.info);
    if (added.manifest) this.#addedManifests.set(`${added.manifest.repo}@${added.manifest.revision}`, added.manifest);
    this.changed(added.definition.bundleId);
  }

  /** 撤下一个添加的模型包：清掉它的运行、停用、校验与安装进度的记录，通知监听者（`status` 从此返回 null）。 */
  unregister(bundleId: string): void {
    const def = this.#bundles.get(bundleId);
    if (!def || !this.#addedInfo.has(bundleId)) return;
    this.#bundles.delete(bundleId);
    this.#addedInfo.delete(bundleId);
    for (const [, source] of componentsOf(def)) {
      const key = `${source.repo}@${source.revision}`;
      if (![...this.#bundles.values()].some((b) => componentsOf(b).some(([, s]) => `${s.repo}@${s.revision}` === key))) {
        this.#addedManifests.delete(key);
      }
    }
    this.#runtime.delete(bundleId);
    this.#blocked.delete(bundleId);
    this.#verified.delete(bundleId);
    this.#install.delete(bundleId);
    this.changed(bundleId);
  }

  /** 添加的模型包从哪里加的；内置的模型包 null。 */
  addedInfo(bundleId: string): ModelAddedInfo | null {
    return this.#addedInfo.get(bundleId) ?? null;
  }

  /** 发布页组件在这台主机上要下载的压缩包；不是发布页组件、随应用分发或这个平台没有压缩包时 null。 */
  releaseAsset(source: Pick<BundleComponentSource, 'release'>): ComponentReleaseAsset | null {
    return source.release ? releaseAsset(source.release, this.#platformKey) : null;
  }

  /** 这个发布页组件在这台主机上随应用分发（`ComponentRelease.bundled`）：不下载、不删除，应用里没有就是不支持。 */
  isBundled(source: Pick<BundleComponentSource, 'release'>): boolean {
    return source.release ? bundledReleaseAsset(source.release, this.#platformKey) !== null : false;
  }

  /**
   * 组件的目录：模型仓库是 `<root>/<owner>/<repo>/`，发布页组件是 `<toolsDir>/<名字>/<版本>/`，随应用分发的是应用里的目录（应用里没有
   * 时仍给 `<toolsDir>/<名字>/<版本>/`，那里不会有清单）。
   */
  componentDir(source: Pick<BundleComponentSource, 'repo' | 'release' | 'local'>): string {
    if (source.local) return path.dirname(source.local.path);
    if (!source.release) return this.repoDir(source.repo);
    return (this.isBundled(source) ? this.#bundledToolDir(source.release.name) : null) ?? releaseDir(this.toolsDir, source.release);
  }

  /** 一个仓库放在模型目录以外时，存放它的文件夹（其下是 `<owner>/<repo>/`）；在模型目录里时 null。 */
  locationOf(repo: string): string | null {
    const dir = this.#locations.get(repo);
    return dir === null || dir === path.resolve(this.#root) ? null : dir;
  }

  /** 一个仓库所在的根：记下的位置，没有时是模型目录。暂存区也在这个根下（`.bcut-staging/`）。 */
  repoRoot(repo: string): string {
    return this.locationOf(repo) ?? this.#root;
  }

  /** 放在模型目录以外的全部仓库与位置。 */
  locations(): Array<{ repo: string; dir: string }> {
    return this.#locations
      .entries()
      .filter(([repo]) => this.locationOf(repo) !== null)
      .map(([repo, dir]) => ({ repo, dir }));
  }

  /**
   * 记下仓库的存放位置（下载开始时与发布之后）；`dir` 为 null 或就是模型目录时清掉记录（仓库回到模型目录里）。调用方随后告知变化。
   */
  setLocation(repo: string, dir: string | null): Promise<void> {
    return this.#locations.set(repo, dir === null || path.resolve(dir) === path.resolve(this.#root) ? null : dir);
  }

  /**
   * 换模型目录（`models.setDir`，架构设计 §6.3）。调用方先确认没有任务在用、Worker 都已卸下。换过之后，各模型包按新目录里的
   * 文件重算：清掉校验结果、停用记录与运行状态，逐个通知（`models` 主题的 `bundle.updated`）。记下了别的位置的仓库不受影响
   * （位置就是新目录的，从此算在模型目录里）。
   */
  setRoot(root: string): void {
    this.#root = root;
    this.#verified.clear();
    this.#blocked.clear();
    this.#runtime.clear();
    for (const bundleId of this.#bundles.keys()) this.changed(bundleId);
  }

  /** 正在移动模型目录（开始与结束时各调一次）：期间模型包都不可用。 */
  setRelocating(relocating: boolean): void {
    if (this.#relocating === relocating) return;
    this.#relocating = relocating;
    for (const bundleId of this.#bundles.keys()) this.changed(bundleId);
  }

  get relocating(): boolean {
    return this.#relocating;
  }

  /** 全部登记的模型包。 */
  definitions(): BundleDefinition[] {
    return [...this.#bundles.values()];
  }

  /** 一个模型包的状态可能变了（运行状态、安装进度、文件、自检）。监听者自己再读 `status`。 */
  onChange(listener: (bundleId: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** 通知监听者：文件或记录变了（安装、删除、自检之后由调用方告知）。 */
  changed(bundleId: string): void {
    for (const listener of this.#listeners) {
      try {
        listener(bundleId);
      } catch {
        // 监听者自己的错误不影响状态。
      }
    }
  }

  /** 安装任务告知进度；null 表示没有安装在进行（回到按文件判断的状态）。 */
  setInstallState(bundleId: string, progress: ModelInstallProgress | null): void {
    if (progress) this.#install.set(bundleId, { ...progress });
    else this.#install.delete(bundleId);
    this.changed(bundleId);
  }

  installState(bundleId: string): ModelInstallProgress | null {
    return this.#install.get(bundleId) ?? null;
  }

  /**
   * 一个组件（仓库与版本）在磁盘上齐不齐：清单、版本、每个文件存在且大小相符。发布页组件还要这个平台有压缩包。
   */
  async componentInstalled(source: Pick<BundleComponentSource, 'repo' | 'revision' | 'release' | 'local'>): Promise<boolean> {
    return (await this.#checkComponent(source)).ok;
  }

  definition(bundleId: string): BundleDefinition | null {
    return this.#bundles.get(bundleId) ?? null;
  }

  /**
   * 交给 Worker 的组件：必需组件，加上此刻装好了的可选组件；识别模型包用的「说话人区分」模型包（`diarization`）装好了时，
   * 再带上它的组件（`segmentation` 与 `speaker`，架构设计 §6.6）。
   */
  async #workerComponents(def: BundleDefinition): Promise<Array<[BundleComponent, BundleComponentSource]>> {
    const out: Array<[BundleComponent, BundleComponentSource]> = [];
    for (const [name, source] of componentsOf(def)) {
      if (source.optional && !(await this.#checkComponent(source)).ok) continue;
      out.push([name, source]);
    }
    const pack = def.diarization ? this.#bundles.get(def.diarization) : undefined;
    if (pack && (await this.#packInstalled(pack))) {
      for (const [name, source] of componentsOf(pack)) if (!out.some(([n]) => n === name)) out.push([name, source]);
    }
    return out;
  }

  /** 一个模型包的必需组件都装好了（「说话人区分」模型包装没装好）。 */
  async #packInstalled(def: BundleDefinition): Promise<boolean> {
    for (const [, source] of componentsOf(def)) if (!source.optional && !(await this.#checkComponent(source)).ok) return false;
    return true;
  }

  /**
   * 识别模型包此刻能不能区分说话人：`native` 是自己区分（MOSS），`pack` 是它用的「说话人区分」模型包装好了，否则 `none`
   * （架构设计 §6.6）。不是识别模型包时 `none`。
   */
  async speakers(bundleId: string): Promise<'native' | 'pack' | 'none'> {
    const def = this.#bundles.get(bundleId);
    if (!def || def.capability !== 'transcribe') return 'none';
    if (def.components.asr?.family === 'moss-transcribe-diarize') return 'native';
    const pack = def.diarization ? this.#bundles.get(def.diarization) : undefined;
    return pack && (await this.#packInstalled(pack)) ? 'pack' : 'none';
  }

  /** 用这个「说话人区分」模型包的识别模型包（它装上或删掉之后，这些模型包空闲的 Worker 要重新加载才带上或去掉它的组件）。 */
  diarizationUsers(packId: string): string[] {
    return [...this.#bundles.values()].filter((b) => b.diarization === packId).map((b) => b.bundleId);
  }

  /**
   * 识别、分离与「说话人区分」模型包的 Model Worker 要加载多少权重（字节），用来估计它的内存需求：必需组件，加上此刻装好了的可选组件（没装的
   * Worker 不加载，不计）与装好了的「说话人区分」模型包的组件，按内置清单加起来。分离的权重存成 16 位、加载时升成 32 位，按文件的两倍算（HTDemucs-FT 实测常驻
   * 673 MB，文件 336 MB），登记了实测峰值的（`workerPeakBytes`，Stem Fission）用峰值。不认识的模型包、合成的模型包（按固定的需求，待实测）、有组件没有清单时 null。
   */
  async workerWeightBytes(bundleId: string): Promise<number | null> {
    const def = this.#bundles.get(bundleId);
    if (!def || (def.capability !== 'transcribe' && def.capability !== 'separate' && def.capability !== 'diarize')) return null;
    // audio.cpp 的分离与识别模型包不经 Model Worker（每次一个引擎进程，峰值见 `separationPeak` 与 `workerFootprint`）。
    if (def.separation || def.transcription) return null;
    const sources = (await this.#workerComponents(def)).map(([, source]) => source);
    const bytes = weightBytes(sources, this.manifests);
    return bytes !== null && def.capability === 'separate' ? separateWorkerBytes(def, bytes) : bytes;
  }

  /**
   * 识别、分离与「说话人区分」模型包的 Model Worker 加载后约常驻多少、在哪个池里（`workerWeightBytes` 同样的组件）。MLX、Core ML 是存储字节
   * （分离按两倍，见 `workerWeightBytes`）、计在 GPU 内存；candle 按设备换算：`cuda` 计在 GPU 内存，`cpu` 计在内存。candle 的
   * 分离在两种设备上都升成 f32（同 v2），同样按文件的两倍。GGML 的 Whisper 权重按存储字节，VAD 与对齐器在 candle 的 CPU 上按
   * `cpu` 换算，合计在设备不是 `cpu`（`cuda` 或 `vulkan`）时计在 GPU 内存、`cpu` 时计在内存（架构设计 §6.5）。合成模型包是内置 audio.cpp
   * 引擎的常驻服务（`audiocpp_server`）：登记了 `speech.residentBytes` 时用它，否则按 GGUF 的存储字节乘 `SPEECH_LOADED_WEIGHT_FACTOR`
   * （激活、KV 缓存与解码器的工作区）；池与音乐相同（`musicPeak`）。audio.cpp 的识别模型包（`transcription`）每次转写起一个引擎
   * 进程，用登记的峰值（`transcription.peakBytes`），池同上。不知道多大时 null。
   */
  async workerFootprint(bundleId: string): Promise<WorkerFootprint | null> {
    const def = this.#bundles.get(bundleId);
    if (def?.capability === 'embed') {
      // LiteRT-LM 在 CPU 上：模型文件与 C 库映射进内存，加上推理的工作区，计在内存。
      const bytes = weightBytes(requiredSources(def), this.manifests, this.#platformKey);
      if (bytes === null) return null;
      const vision = def.embedding?.vision ? EMBEDDING_VISION_OVERHEAD_BYTES : 0;
      return { bytes: bytes + EMBEDDING_WORKER_OVERHEAD_BYTES + vision, pool: 'memory' };
    }
    if (def?.capability === 'synthesize') {
      const weights = weightBytes(requiredSources(def), this.manifests, this.#platformKey);
      const bytes = def.speech?.residentBytes ?? (weights === null ? null : Math.ceil(weights * SPEECH_LOADED_WEIGHT_FACTOR));
      return bytes === null ? null : { bytes, pool: this.#unifiedMemory() ? 'gpuMemory' : 'memory' };
    }
    if (def?.transcription) {
      // audio.cpp 的识别模型包：每次转写一个引擎进程、不常驻，按登记的峰值计（池与音乐相同，见 `musicPeak`）；JobManager 与模型检查
      // 把它直接计入这一步（`localEngineTranscribeResources`），不挂 holder。
      return { bytes: def.transcription.peakBytes, pool: this.#unifiedMemory() ? 'gpuMemory' : 'memory' };
    }
    const local = def?.capability === 'transcribe' || def?.capability === 'separate' || def?.capability === 'diarize';
    if (!def || !local || def.separation) return null;
    const sources = (await this.#workerComponents(def)).map(([, source]) => source);
    if (def.backend === 'ggml') {
      const [asr, rest] = [sources.filter((s) => s.family === 'whisper-ggml'), sources.filter((s) => s.family !== 'whisper-ggml')];
      const whisper = weightBytes(asr, this.manifests);
      const candle = this.#candleBytes('cpu', rest);
      if (whisper === null || candle === null) return null;
      return { bytes: whisper + candle, pool: this.#device(def) !== 'cpu' ? 'gpuMemory' : 'memory' };
    }
    if (def.backend !== 'candle') {
      const bytes = weightBytes(sources, this.manifests);
      if (bytes === null) return null;
      return { bytes: def.capability === 'separate' ? separateWorkerBytes(def, bytes) : bytes, pool: 'gpuMemory' };
    }
    const device = this.#device(def);
    const pool = device === 'cuda' ? 'gpuMemory' : 'memory';
    if (def.capability === 'separate') {
      const bytes = weightBytes(sources, this.manifests);
      return bytes === null ? null : { bytes: separateWorkerBytes(def, bytes), pool };
    }
    const bytes = this.#candleBytes(device, sources);
    return bytes === null ? null : { bytes, pool };
  }

  /** 这些组件在 candle 的 `device` 上约常驻多少（`candleResidentBytes`）；有组件没有清单时 null。 */
  #candleBytes(device: string, sources: readonly BundleComponentSource[]): number | null {
    const components: Parameters<typeof candleResidentBytes>[1][number][] = [];
    for (const source of sources) {
      const bytes = weightBytes([source], this.manifests);
      if (bytes === null) return null;
      components.push({
        bytes,
        ...(source.weightBits ? { weightBits: source.weightBits } : {}),
        ...(source.parameters ? { parameters: source.parameters } : {}),
      });
    }
    return candleResidentBytes(device, components);
  }

  /**
   * 文生图模型包的 Model Worker 峰值、在哪个池里（架构设计 §6.5）：按模型包登记的实测峰值（`image.peakBytes`，Worker 报告的
   * 设备在 `image.devicePeakBytes` 里时用那个值）。MLX 与 candle 的 CUDA 计在 GPU 内存，candle 的 CPU 计在内存。不是文生图
   * 模型包时 null。
   */
  imagePeak(bundleId: string): WorkerFootprint | null {
    const def = this.#bundles.get(bundleId);
    if (!def?.image) return null;
    const device = this.#device(def);
    const bytes = def.image.devicePeakBytes?.[device] ?? def.image.peakBytes;
    return { bytes, pool: def.backend === 'candle' && device !== 'cuda' ? 'memory' : 'gpuMemory' };
  }

  /**
   * 放大模型包的 Model Worker 峰值、在哪个池里（同 `imagePeak`）：按模型包登记的实测峰值（`upscale.peakBytes`，Worker 报告的设备在
   * `upscale.devicePeakBytes` 里时用那个值）。不是放大模型包时 null。
   */
  upscalePeak(bundleId: string): WorkerFootprint | null {
    const def = this.#bundles.get(bundleId);
    if (!def?.upscale) return null;
    const device = this.#device(def);
    const bytes = def.upscale.devicePeakBytes?.[device] ?? def.upscale.peakBytes;
    return { bytes, pool: def.backend === 'candle' && device !== 'cuda' ? 'memory' : 'gpuMemory' };
  }

  /**
   * 指令改图（`imageMode: 'ref'`）的 `images` 张输入图在 `imagePeak` 之外多要的字节：每张 `image.inputs.peakBytesEach`。
   * 以图为底重画不另加（源图的 VAE 编码在峰值之内）；不收输入图的模型包是 0。
   */
  imageEditBytes(bundleId: string, images: number): number {
    const each = this.#bundles.get(bundleId)?.image?.inputs?.peakBytesEach ?? 0;
    return each * images;
  }

  /**
   * 音乐生成模型包的执行进程（audio.cpp 引擎，或 MLX 的 Model Worker）的峰值、在哪个池里（架构设计 §6.5）：按模型包登记的峰值
   * （`music.peakBytes`）。Apple Silicon 的统一内存计在 GPU 内存（MLX 只在这里跑）；别的平台不知道引擎的构建用 CUDA、Vulkan 还是 CPU，保守地计在内存。不是音乐模型包时 null。
   */
  musicPeak(bundleId: string): WorkerFootprint | null {
    const def = this.#bundles.get(bundleId);
    if (!def?.music) return null;
    return { bytes: def.music.peakBytes, pool: this.#unifiedMemory() ? 'gpuMemory' : 'memory' };
  }

  /** 这个音乐模型包由 Model Worker 执行（GroovaMusic），不是 audio.cpp 的引擎：进程常驻，峰值计在它的 holder 上。 */
  musicOnWorker(bundleId: string): boolean {
    const def = this.#bundles.get(bundleId);
    return def?.music !== undefined && !isAudioCppMusic(def.music);
  }

  /**
   * audio.cpp 分离模型包的引擎进程峰值、在哪个池里：按模型包登记的估计峰值（`separation.peakBytes`），池与音乐相同（`musicPeak`）。
   * 不是 audio.cpp 的分离模型包（内置的 HTDemucs-FT 与 Stem Fission 走 Model Worker，见 `workerFootprint`）时 null。
   */
  separationPeak(bundleId: string): WorkerFootprint | null {
    const def = this.#bundles.get(bundleId);
    if (!def?.separation) return null;
    return { bytes: def.separation.peakBytes, pool: this.#unifiedMemory() ? 'gpuMemory' : 'memory' };
  }

  /** Apple Silicon 的统一内存：audio.cpp 引擎（Metal）的占用计在 GPU 内存；别的平台不知道引擎用 GPU 还是 CPU，保守地计在内存。 */
  #unifiedMemory(): boolean {
    return this.#platform === 'darwin' && this.#arch === 'arm64';
  }

  /** 这台机器上的默认转写模型包（Apple Silicon 是 MLX 的，别的平台是 candle 的）。 */
  defaultTranscribeBundle(): string {
    return defaultTranscribeBundle(this.#platform, this.#arch);
  }

  /**
   * Worker 握手报告了一个后端的设备（首选的在前；后端不可用时传 null）。candle 与 GGML 模型包的状态与交给 Worker 的设备随它：
   * candle 有 CUDA 时是 `cuda`，GGML 有 GPU 时是 `cuda` 或 `vulkan`（CUDA 安装包是 `cuda`，Vulkan 安装包是 `vulkan`），否则是登记的
   * `cpu`。MLX 与 Core ML 的设备是登记好的，不受影响。
   */
  setWorkerDevice(backend: ModelBackend, device: string | null): void {
    if (!followsWorkerDevice(backend)) return;
    const before = this.#workerDevices.get(backend) ?? null;
    if (device === before) return;
    if (device) this.#workerDevices.set(backend, device);
    else this.#workerDevices.delete(backend);
    for (const def of this.#bundles.values()) if (def.backend === backend) this.changed(def.bundleId);
  }

  /**
   * Worker 握手（加载模型包时，或 `probeWorker` 只做握手）报告的各后端可用性（Model Worker 协议规范 §2.1）。MLX 与 Core ML
   * 只在 GPU 上跑：报 `no-metal-device` 时它们的模型包标成 `error` / `unsupported`（`backendReason`），装好的文件不动；
   * 之后的握手报它能用了就回到原来的状态。Worker 没报的后端维持原样；别的原因不在这里记，仍在加载时报错。
   */
  setWorkerBackends(backends: readonly ModelWorkerBackend[]): void {
    for (const report of backends) {
      const backend = report.id as ModelBackend;
      const next = !report.available && report.reason === MODEL_BACKEND_NO_METAL_DEVICE ? report.reason : null;
      const before = this.#backendReasons.get(backend) ?? null;
      if (next === before) continue;
      if (next) this.#backendReasons.set(backend, next);
      else this.#backendReasons.delete(backend);
      for (const def of this.#bundles.values()) if (def.backend === backend) this.changed(def.bundleId);
    }
  }

  #device(def: BundleDefinition): string {
    return (followsWorkerDevice(def.backend) ? this.#workerDevices.get(def.backend) : undefined) ?? def.device;
  }

  async list(): Promise<ModelBundleStatus[]> {
    return Promise.all([...this.#bundles.keys()].map((bundleId) => this.status(bundleId) as Promise<ModelBundleStatus>));
  }

  /** 一个模型包此刻的状态；不认识的模型包返回 null。 */
  async status(bundleId: string): Promise<ModelBundleStatus | null> {
    const def = this.#bundles.get(bundleId);
    if (!def) return null;
    const base = {
      bundleId,
      capability: def.capability,
      backend: def.backend,
      device: this.#device(def),
      ...(def.label ? { label: def.label } : {}),
      ...(def.license ? { license: def.license } : {}),
      estimatedBytes: weightBytes(requiredSources(def), this.manifests, this.#platformKey),
      ...(this.#addedInfo.has(bundleId) ? { added: { ...this.#addedInfo.get(bundleId)! } } : {}),
    };
    const checks = await Promise.all(
      componentsOf(def).map(async ([name, source]) => ({ name, source, check: await this.#checkComponent(source) })),
    );
    const components: ModelComponentStatus[] = checks.map(({ name, source, check }) => ({
      component: name,
      repo: source.repo,
      revision: source.revision,
      ...(source.release ? { origin: 'github-release' as const } : {}),
      ...(source.local ? { origin: 'local-file' as const, file: source.local.path } : {}),
      state: check.ok ? 'installed' : 'missing',
      bytes: check.ok ? (check.bytes ?? 0) : null,
      estimatedBytes: weightBytes([source], this.manifests, this.#platformKey),
      sharedWith: this.#sharers(bundleId, source),
      ...(!source.release && !source.local && this.locationOf(source.repo) ? { location: this.locationOf(source.repo)! } : {}),
      ...(source.optional ? { optional: true } : {}),
      ...(source.license ? { license: source.license } : {}),
    }));
    // 缺可选的组件不影响装没装好；暂停的安装照样算上它在暂存区里的部分。
    const missingAny = checks.filter((c) => !c.check.ok);
    const required = checks.filter((c) => !c.source.optional);
    const missing = required.filter((c) => !c.check.ok);
    const install = this.#install.get(bundleId) ?? (missingAny.length > 0 ? await this.#paused(missingAny.map((c) => c.source)) : null);
    const selfTest = (await readInstallRecord(this.root)).bundles[bundleId]?.selfTest;
    const make = (state: ModelBundleState, reason?: ModelBundleReason, detail?: ModelText, backendReason?: string): ModelBundleStatus => ({
      ...base,
      state,
      ...(reason ? { reason } : {}),
      ...(detail ? modelDetail(detail) : {}),
      ...(backendReason ? { backendReason } : {}),
      components,
      ...(install ? { install: { ...install } } : {}),
      ...(selfTest ? { selfTest } : {}),
    });
    if (!backendSupported(def.backend, this.#platform, this.#arch)) {
      return make('error', 'unsupported', M.backendUnsupported({ backend: def.backend, platform: this.#platform, arch: this.#arch }));
    }
    // 发布页组件（LiteRT-LM 的 C 库）在这个平台上没有压缩包。
    const noBuild = checks.find((c) => c.check.reason === 'unsupported');
    if (noBuild) return make('error', 'unsupported', noBuild.check.detail);
    if (this.#relocating) return make('error', 'relocating', M.relocating());
    if (this.#install.has(bundleId)) return make('downloading');
    // Worker 握手报这个后端用不了（拿不到这台 Mac 的 GPU）：装没装都跑不起来，不提供安装，也不被自动选上（GitHub issue 148）。
    // 排在下载之后：已经在下的照样显示进度、能取消。
    const backendReason = this.#backendReasons.get(def.backend);
    if (backendReason) return make('error', 'unsupported', M.gpuUnavailable({ backend: BACKEND_LABELS[def.backend] ?? def.backend }), backendReason);
    if (missing.length > 0 && missing.length < required.length) {
      // 组件列表先连成一串（参数不收数组）：各组件的原因只留当前语言的文本。
      const names = missing
        .map((c) => M.missingComponent({ name: c.name, detail: c.check.detail ?? c.source.repo }).text)
        .join(M.listSeparator().text);
      return make('not-installed', 'incomplete', M.incomplete({ names }));
    }
    if (missing.length > 0) return make('not-installed', missing[0]!.check.reason, missing[0]!.check.detail);
    const verified = this.#verified.get(bundleId);
    if (verified && !verified.ok) return make('not-installed', 'hash-mismatch', describeProblems(verified));
    const blocked = this.#blocked.get(bundleId);
    if (blocked) return make(blocked.state, blocked.reason, blocked.detail);
    // audio.cpp 模型包（语音合成、音乐、分离与识别）不经 Model Worker：由内置的 audio.cpp 引擎执行。
    if (def.backend === 'audio-cpp' && !this.#engineAvailable()) return make('error', 'unsupported', M.engineMissing());
    if (def.backend !== 'audio-cpp' && !this.#workerAvailable()) return make('error', 'worker-missing', M.workerMissing());
    const runtime = this.#runtime.get(bundleId);
    return make(runtime ?? 'installed');
  }

  /**
   * Worker 交给 `model.load` 的模型包描述（协议规范 §4）。文件不齐时抛错。`device` 是这个 Worker 握手报告的设备（candle 的
   * `cuda` 或 `cpu`，GGML 的 `cuda` / `vulkan` 或 `cpu`）；不给时用 `setWorkerDevice` 记下的，再没有就用登记的。
   */
  async bundleFor(
    bundleId: string,
    options: { memoryBudgetBytes?: number | null; device?: string; vision?: boolean } = {},
  ): Promise<ModelBundle> {
    const def = this.#bundles.get(bundleId);
    if (!def) throw new Error(M.noBundle({ bundleId }).text);
    if (this.#relocating) throw new Error(M.moving().text);
    const components: ModelBundle['components'] = {};
    // 没装好的可选组件不交给 Worker；装好了的「说话人区分」模型包的组件一并交给它。
    for (const [name, source] of await this.#workerComponents(def)) {
      const dir = this.componentDir(source);
      if (source.local) {
        // 原地引用的本机文件：没有清单与摘要，交出文件夹与这一个文件（audio.cpp 引擎直接读，不经 Worker 的摘要核对）。
        if (!(await this.#checkComponent(source)).ok) throw new Error(M.notInstalled({ repo: path.basename(source.local.path) }).text);
        components[name] = { family: source.family, revision: source.revision, dir, files: [{ path: path.basename(source.local.path), sha256: '', byteLength: source.local.size }] };
        continue;
      }
      const manifest = await readManifest(dir);
      if (!manifest || manifest.revision !== source.revision) throw new Error(M.notInstalled({ repo: source.repo }).text);
      const files: ModelFiles['files'] = manifest.files.map((f) => ({ path: f.path, sha256: f.sha256, byteLength: f.size }));
      components[name] = source.subdir
        ? scopedFiles(source.family, source.revision, dir, files, source.subdir)
        : { family: source.family, revision: source.revision, dir, files };
    }
    return {
      bundleId,
      backend: def.backend,
      device: options.device ?? this.#device(def),
      components,
      threads: this.#threads,
      memoryBudgetBytes: options.memoryBudgetBytes ?? null,
      ...(def.backend === 'litert-lm' && this.#engineCacheDir ? { cacheDir: this.#engineCacheDir } : {}),
      // 图像编码器多占约 1 GB：只在要编码图片时（`vision`）打开（协议规范 §4.5）。
      ...(options.vision && def.embedding?.vision ? { vision: { tokensPerImage: def.embedding.vision.tokensPerImage } } : {}),
    };
  }

  /** 逐个文件算 sha256 并与清单比对。结果缓存在内存里，`status` 据此报告 `hash-mismatch`。 */
  async verify(bundleId: string): Promise<VerifyResult> {
    const def = this.#bundles.get(bundleId);
    if (!def) throw new Error(M.noBundle({ bundleId }).text);
    const problems: VerifyResult['problems'] = [];
    for (const [, source] of componentsOf(def)) {
      const dir = this.componentDir(source);
      if (source.local) {
        // 原地引用的本机文件：添加时没有算摘要（几 GB 的文件），只核对还在、大小没变。
        const stat = await fs.stat(source.local.path).catch(() => null);
        const file = path.basename(source.local.path);
        if (!stat?.isFile()) problems.push({ repo: source.repo, path: file, problem: 'missing' });
        else if (stat.size !== source.local.size) problems.push({ repo: source.repo, path: file, problem: 'size-mismatch' });
        continue;
      }
      const manifest = await readManifest(dir);
      // 没装的可选组件不算问题。
      if (source.optional && manifest?.revision !== source.revision) continue;
      if (!manifest) {
        problems.push({ repo: source.repo, path: MANIFEST_FILE, problem: 'missing' });
        continue;
      }
      for (const file of manifest.files) {
        const full = path.join(dir, file.path);
        const stat = await fs.stat(full).catch(() => null);
        if (!stat?.isFile()) problems.push({ repo: source.repo, path: file.path, problem: 'missing' });
        else if (stat.size !== file.size) problems.push({ repo: source.repo, path: file.path, problem: 'size-mismatch' });
        else if ((await sha256File(full)) !== file.sha256) problems.push({ repo: source.repo, path: file.path, problem: 'hash-mismatch' });
      }
    }
    const result: VerifyResult = { ok: problems.length === 0, problems, verifiedAt: new Date().toISOString() };
    this.#verified.set(bundleId, result);
    return result;
  }

  /** 仓库目录：`<repoRoot>/<owner>/<repo>/`。 */
  repoDir(repo: string): string {
    return path.join(this.repoRoot(repo), ...repo.split('/'));
  }

  /** Worker 池告知运行状态；null 表示没有 Worker 持有它（回到 `installed`）。 */
  setRuntimeState(bundleId: string, state: RuntimeBundleState | null): void {
    const before = this.#runtime.get(bundleId) ?? null;
    if (state) this.#runtime.set(bundleId, state);
    else this.#runtime.delete(bundleId);
    if (before !== state) this.changed(bundleId);
  }

  /** 加载失败或反复崩溃：不再自动拉起，直到 `enable`。 */
  block(bundleId: string, state: 'not-installed' | 'error', reason: ModelBundleReason, detail?: ModelText): void {
    this.#blocked.set(bundleId, { state, reason, ...(detail ? { detail } : {}) });
    this.#runtime.delete(bundleId);
    this.changed(bundleId);
  }

  blocked(bundleId: string): boolean {
    return this.#blocked.has(bundleId);
  }

  /** 用户重新启用：清掉加载失败、停用与校验的记录。 */
  enable(bundleId: string): void {
    this.#blocked.delete(bundleId);
    this.#verified.delete(bundleId);
    this.changed(bundleId);
  }

  async #checkComponent(source: Pick<BundleComponentSource, 'repo' | 'revision' | 'release' | 'local'>): Promise<DiskCheck> {
    if (source.local) {
      const file = path.basename(source.local.path);
      const stat = await fs.stat(source.local.path).catch(() => null);
      if (!stat?.isFile()) return { ok: false, reason: 'missing-file', detail: M.localFileMissing({ file }) };
      if (stat.size !== source.local.size) return { ok: false, reason: 'size-mismatch', detail: M.localFileChanged({ file }) };
      return { ok: true, bytes: stat.size };
    }
    const bundled = this.isBundled(source);
    if (source.release && !bundled && !this.releaseAsset(source)) {
      return { ok: false, reason: 'unsupported', detail: releaseNoBuild(source.release, this.#platformKey) };
    }
    const dir = this.componentDir(source);
    const manifest = await readManifest(dir);
    // 随应用分发的组件不在应用里（开发时没放进去，或不是带它的安装包）：装不上，不是「没安装」。
    if (!manifest && bundled) return { ok: false, reason: 'unsupported', detail: E.runtimeNotBundled({ platform: this.#platformKey }) };
    if (!manifest && source.release) {
      return { ok: false, reason: 'missing-file', detail: releaseNotInstalled(source.release) };
    }
    if (!manifest) return { ok: false, reason: 'missing-manifest', detail: M.noManifest({ repo: source.repo }) };
    if (manifest.revision !== source.revision) {
      return { ok: false, reason: 'missing-manifest', detail: M.wrongRevision({ repo: source.repo, revision: source.revision.slice(0, 7) }) };
    }
    let bytes = 0;
    for (const file of manifest.files) {
      const stat = await fs.stat(path.join(dir, file.path)).catch(() => null);
      if (!stat?.isFile()) return { ok: false, reason: 'missing-file', detail: M.missingFile({ repo: source.repo, file: file.path }) };
      if (stat.size !== file.size) return { ok: false, reason: 'size-mismatch', detail: M.sizeMismatch({ repo: source.repo, file: file.path }) };
      bytes += file.size;
    }
    return { ok: true, bytes };
  }

  /** 同样用到这个组件（同一仓库与版本）的其他模型包。 */
  #sharers(bundleId: string, source: BundleComponentSource): string[] {
    return [...this.#bundles.values()]
      .filter((b) => !source.local && b.bundleId !== bundleId && componentsOf(b).some(([, s]) => s.repo === source.repo && s.revision === source.revision))
      .map((b) => b.bundleId);
  }

  /** 缺的组件在暂存区里留下的部分：有时报告为暂停的安装。总字节数只在内置清单给出全部大小时才有。 */
  async #paused(sources: BundleComponentSource[]): Promise<ModelInstallProgress | null> {
    let received = 0;
    let total: number | null = 0;
    for (const source of sources) {
      if (source.local || this.isBundled(source)) continue;
      if (source.release) {
        const asset = this.releaseAsset(source);
        if (asset) received += await releaseStagedBytes(this.toolsDir, source.release, asset);
        total = total === null || !asset ? null : total + asset.size;
        continue;
      }
      received += await stagedBytes(this.repoRoot(source.repo), source.repo, source.revision);
      const spec = repoManifestFor(source.repo, source.revision, this.manifests);
      const sizes = spec?.files.map((f) => f.size) ?? [null];
      total = total === null || sizes.some((size) => size === null) ? null : total + sizes.reduce<number>((a, b) => a + (b ?? 0), 0);
    }
    if (received === 0) return null;
    return { jobId: null, state: 'paused', receivedBytes: received, totalBytes: total };
  }
}

/**
 * 分离模型能不能另出鼓、贝斯与其他三轨（分轨的 `stems: 'four'`）。没有 `separation` 的是内置的 HTDemucs-FT 与 Stem Fission，经 Model Worker，总能出；
 * audio.cpp 的看模型族的背景是不是这三轨。
 */
export function separationHasFourStems(profile: Pick<SeparationBundleProfile, 'background'> | undefined): boolean {
  return !profile || ['drums', 'bass', 'other'].every((stem) => profile.background.includes(stem));
}

/** 状态是否允许提交任务。 */
export function bundleUsable(status: ModelBundleStatus): boolean {
  return status.state !== 'not-installed' && status.state !== 'error' && status.state !== 'downloading';
}

/** 设备随 Worker 握手的后端：candle（`cuda` / `cpu`）与 GGML（`cuda` / `vulkan` / `cpu`）。 */
/** 给人看的后端名（状态说明里用）。 */
const BACKEND_LABELS: Partial<Record<ModelBackend, string>> = { mlx: 'MLX', coreml: 'Core ML' };

function followsWorkerDevice(backend: ModelBackend): boolean {
  return backend === 'candle' || backend === 'ggml';
}

function componentsOf(def: BundleDefinition): Array<[BundleComponent, BundleComponentSource]> {
  return Object.entries(def.components) as Array<[BundleComponent, BundleComponentSource]>;
}

/** 组件在仓库子目录里（`BundleComponentSource.subdir`）：目录是子目录，只带其下的文件，路径相对它。 */
function scopedFiles(
  family: ModelFiles['family'],
  revision: string,
  repoDir: string,
  files: ModelFiles['files'],
  subdir: string,
): ModelFiles {
  const prefix = `${subdir}/`;
  const scoped = files.filter((f) => f.path.startsWith(prefix)).map((f) => ({ ...f, path: f.path.slice(prefix.length) }));
  if (scoped.length === 0) throw new Error(M.noFilesInSubdir({ subdir }).text);
  return { family, revision, dir: path.join(repoDir, ...subdir.split('/')), files: scoped };
}

function safeRelative(file: string): boolean {
  if (file === '' || path.isAbsolute(file) || file.includes('\\')) return false;
  return file.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

function describeProblems(result: VerifyResult): string {
  return result.problems
    .slice(0, 3)
    .map((p) => `${p.repo}/${p.path}: ${p.problem}`)
    .join('; ');
}
