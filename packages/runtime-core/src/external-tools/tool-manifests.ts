import { ffmpegMissingRemedyMessage } from '@baocut/process-host';
import { refOf, type ExternalToolOffer, type Localized } from '@baocut/protocol';
import type { ToolUpdateRecipe } from './tool-update-plan.ts';
import { RcExternalTools, RcGit } from '@baocut/protocol/messages/runtime-core';
import { macosGitUsable } from './git-probe.ts';

/**
 * 受管外部工具的登记表（架构设计 §12.9）。每个工具一份清单：用途、最低版本、探测方式，能由 BaoCut 下载的再带固定的发布版本、
 * 各平台的文件、大小、sha256 与许可。本地语音合成与音乐生成用的 audio.cpp 引擎不在这里：它随应用内置，不另外下载（`@baocut/models`
 * 的 `audio-cpp-engine.ts`，Model Worker 协议规范 §4.4）。
 *
 * 不编造摘要：没有核实过的 sha256 与大小留空（null），这时安装以 `TOOL_MANIFEST_INCOMPLETE` 拒绝（与模型包的内置清单
 * `MODEL_MANIFEST_INCOMPLETE` 同一条规则）。
 */

/** 一个平台要下载的文件。 */
export interface ToolAsset {
  /** 发布里的文件名。 */
  fileName: string;
  /** 字节数；未知时 null。 */
  size: number | null;
  /** sha256（小写十六进制）；未知时 null，不能安装。 */
  sha256: string | null;
  /**
   * 发布文件是压缩包时的格式：核对之后只解开包根目录里的普通文件到 `tools/<工具>/<版本>/`（`skip` 里的不解开；`dirs` 里的子目录
   * 连同其中直接的文件一并解开，例如可执行文件旁边的模型；`trees` 里的子目录整棵解开，例如 PyInstaller 目录版的 `_internal/`），
   * 可执行文件是其中的 `command`。包里的可执行文件叫别的名字时写在 `executable`，解开后改名成 `command`（受管副本的路径不随
   * 发布文件变）。没有 `archive` 时发布文件本身就是可执行文件。
   */
  archive?: {
    format: 'tar.gz' | 'zip';
    skip: readonly string[];
    root?: string;
    dirs?: readonly string[];
    trees?: readonly string[];
    executable?: string;
  };
}

/** 数据包里的一个文件。 */
export interface ToolDataFile {
  /** 发布地址里的文件名，也是装好之后的文件名。 */
  fileName: string;
  size: number;
  /** sha256（小写十六进制）。 */
  sha256: string;
}

/**
 * 数据包：只有数据、没有可执行文件的受管「工具」（Upscayl 的超分权重）。不分平台，一组文件逐个下载、核对后放进
 * `tools/<名字>/<版本>/<dir>/`，交给用它的工具当参数（Real-ESRGAN 的 `-m`）。探测只看文件在不在（受管副本另核对大小），不执行；
 * 用户也可以指定一个已有这些文件的目录（例如装好的 Upscayl 自带的那一份）。
 */
export interface ToolDataPack {
  /** 受管副本里放文件的子目录名。 */
  dir: string;
  files: readonly ToolDataFile[];
}

export interface ToolRelease {
  /** 固定的发布版本（发布页的标签）。 */
  version: string;
  /** 按 `process.platform-process.arch` 取文件，例如 `darwin-arm64`；数据包为空。 */
  assets: Readonly<Record<string, ToolAsset>>;
  /** 数据包的文件（不分平台）；有它时这份发布是数据包。 */
  pack?: ToolDataPack;
  /** 官方发布的下载地址：`{version}`、`{file}` 换成版本与文件名。 */
  officialUrl: string;
  /** 大小未知时给人看的估计。 */
  estimatedBytes: number;
  license: string;
  homepage: string;
}

/**
 * 上游的 GitHub 发布（`tool-upstream.ts`）：`latestApi` 是最新稳定版的发布接口，`checksums` 是发布里的 sha256 清单文件名，
 * `settingKey` 是开关自动更新的设置。版本号要能被 `versionPattern` 整个匹配，文件名沿用清单这个平台的发布文件。
 */
export interface ToolUpstream {
  latestApi: string;
  checksums: string;
  versionPattern: RegExp;
  settingKey: 'tools.ytDlp.autoUpdate';
}

export interface ToolManifest {
  name: string;
  label: string;
  purpose: Localized;
  /** 可执行文件的名字（在 PATH 里找它）；数据包不在 PATH 里找，填它的名字。 */
  command: string;
  /** 探测参数：打印版本。 */
  versionArgs: readonly string[];
  /**
   * 从探测输出里取版本号。`known` 是探测的那一份已知的版本（受管副本是它的发布版本），没有时 null：不打印版本号的工具
   * （Real-ESRGAN）据此报告版本。
   */
  parseVersion(output: string, known: string | null): string | null;
  /** 除 0 以外也算探测成功的退出码：只能打印用法、打印完以非零退出的工具（Real-ESRGAN 的 `-h`）。 */
  probeExitCodes?: readonly number[];
  /** 低于它报告为「需要更新」；null 表示不检查。 */
  minVersion: string | null;
  /** 用之前要不要先得到用户同意（会联网下载第三方内容的工具要）。 */
  consentRequired: boolean;
  /** 能由 BaoCut 下载的工具的发布；null 表示只能由用户自己安装（ffmpeg）。 */
  release: ToolRelease | null;
  /** 环境变量指定的路径（ffmpeg 的 `BAOCUT_FFMPEG`）；优先于其余来源。 */
  envVar?: string;
  /** 用到它的任务种类：这些任务没结束时不删除受管副本（`TOOL_IN_USE`）。 */
  usedByJobKinds?: readonly string[];
  /** 用到它的流程：这些流程没结束时同样不删除受管副本。 */
  usedByPipelines?: readonly string[];
  /** 按原安装方式更新系统里的那一份（`externalTools.update`）；没有时不提供更新。 */
  update?: ToolUpdateRecipe;
  /**
   * 受管副本的自动更新（架构设计 §12.9「自动更新」）：联网查上游最新的稳定版，按发布里的摘要文件核对后换掉受管副本。
   * 没有时受管副本只按清单换版本。
   */
  upstream?: ToolUpstream;
  /** 缺失时的补救（按 Runtime 所在的平台给）。 */
  missingRemedy: Localized;
  /**
   * 找到的可执行文件能不能用（在执行 `--version` 之前判断）：不能用时给原因。PATH 里不能用的跳过、接着往后找；环境变量与用户指定的
   * 路径不能用时报告为不可用。macOS 上没装开发者工具时的 `/usr/bin/git` 是会弹出安装窗口的占位程序（`git-probe.ts`）。
   */
  usable?(file: string, platform: NodeJS.Platform): Promise<Localized | null>;
}

export const YT_DLP = 'yt-dlp';
export const FFMPEG = 'ffmpeg';
export const GIT = 'git';
export const REALESRGAN = 'realesrgan-ncnn-vulkan';
export const WAIFU2X = 'waifu2x-ncnn-vulkan';
export const UPSCAYL_MODELS = 'upscayl-models';
export const RIFE = 'rife-ncnn-vulkan';
export const MATTE_MODELS = 'matte-models';
export const MATTE_MODELS_ISNET = 'matte-models-isnet';

/**
 * yt-dlp 的发布：上游 2026.10.26 稳定版（2026-11-02 核对过的最新版，2026-11-19 再核对仍是最新）。sha256 取自发布里的
 * `SHA2-256SUMS`，与 GitHub 发布接口给的摘要与大小逐个对过；macOS 的文件另按这个版本下载后在本机计算过、实际跑过（universal2，
 * 两种 Mac 共用一份）。换版本时这几个值要一起换。Windows ARM64 的 `yt-dlp_arm64.exe` 按上游发布页从 2025.08.20 起才有（之前
 * ARM64 的 Windows 只能跑 x64 版）。
 *
 * macOS 用目录版 `yt-dlp_macos.zip`（可执行文件 `yt-dlp_macos` 加 `_internal/` 里的 Python 运行时与扩展模块，包里没有链接），
 * 不用单文件的 `yt-dlp_macos`：单文件版每次启动都把自带的 Python 解到临时目录，macOS 又要扫描这些新文件，每次调用（探测、
 * 解析、下载）白等几秒到十几秒（#142）；目录版只在装好后第一次启动时扫描一次。2026-11-19 在 Apple Silicon（macOS 27.2）上
 * 实测 `--version`：单文件版每次 2.2–2.6 秒，目录版第一次 2.4 秒、之后 0.16 秒。代价是占用约 124 MB（单文件版 37 MB）。
 * 目录版不支持 `yt-dlp -U`，受管副本本来就由 BaoCut 按清单换版本，不用它。
 *
 * 许可：源码是 Unlicense；按上游 README，PyInstaller 打包的独立可执行文件含 GPLv3+ 代码，整体按 GPLv3+ 发布。
 */
const YT_DLP_MAC: ToolAsset = {
  fileName: 'yt-dlp_macos.zip',
  size: 54165284,
  sha256: '20d98fa608998eff87d1d35a6e9fb65e4b874639a6cc89addc19da3becde3ef1',
  archive: { format: 'zip', skip: [], trees: ['_internal'], executable: 'yt-dlp_macos' },
};
const YT_DLP_RELEASE: ToolRelease = {
  version: '2026.10.26',
  assets: {
    'darwin-arm64': YT_DLP_MAC,
    'darwin-x64': YT_DLP_MAC,
    'linux-x64': { fileName: 'yt-dlp_linux', size: 41166968, sha256: '767ba9dce7052aa196f8b12652f433d76de128ba168966fa84b6394d5e6c6795' },
    'linux-arm64': { fileName: 'yt-dlp_linux_aarch64', size: 40789792, sha256: 'e87e9533e89fe5889abaa21f5114dfe7756d6aa6219b83551add04d48b18e483' },
    'win32-x64': { fileName: 'yt-dlp.exe', size: 23575744, sha256: 'f5389d3698ecde4ef06f4e6b1ce0294fe9ac1396228c8990b8d3416d6d177a7d' },
    'win32-arm64': { fileName: 'yt-dlp_arm64.exe', size: 22809590, sha256: '0066dbac3c124028e2dcae2a197fccee33cd91f456313d24f7af89fd54590e98' },
  },
  officialUrl: 'https://github.com/yt-dlp/yt-dlp/releases/download/{version}/{file}',
  estimatedBytes: 36 * 1024 * 1024,
  get license() {
    return RcExternalTools.ytDlpLicense().text;
  },
  homepage: 'https://github.com/yt-dlp/yt-dlp',
};

/**
 * Real-ESRGAN 的 ncnn 版（图片超分，架构设计 §7.9）：xinntao/Real-ESRGAN 发布页 v0.2.5.0 的便携包（20220424 构建），可执行文件
 * 与 `models/`（realesrgan-x4plus、realesrgan-x4plus-anime、realesr-animevideov3 的 x2/x3/x4）在同一个包里，只解开这两样；
 * Windows 包另带 OpenMP 运行库 `vcomp140.dll`。macOS 包是 x86_64 + arm64 的通用二进制，ncnn 经 MoltenVK 跑 Metal，两种 Mac
 * 共用一份。没有 ARM64 的 Windows 与 Linux 包。大小与 sha256 是 2026-10-27 按这个版本下载后在本机计算的（没有执行过里面的程序）。
 */
const REALESRGAN_DEMO_FILES = ['input.jpg', 'input2.jpg', 'onepiece_demo.mp4', 'vcomp140d.dll'];
const realesrganArchive = (readme: string): ToolAsset['archive'] => ({
  format: 'zip',
  skip: [...REALESRGAN_DEMO_FILES, readme],
  dirs: ['models'],
});
const REALESRGAN_MAC: ToolAsset = {
  fileName: 'realesrgan-ncnn-vulkan-20220424-macos.zip',
  size: 51817124,
  sha256: 'e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a',
  archive: realesrganArchive('README_macos.md'),
};
const REALESRGAN_RELEASE: ToolRelease = {
  version: 'v0.2.5.0',
  assets: {
    'darwin-arm64': REALESRGAN_MAC,
    'darwin-x64': REALESRGAN_MAC,
    'linux-x64': {
      fileName: 'realesrgan-ncnn-vulkan-20220424-ubuntu.zip',
      size: 46931474,
      sha256: 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96',
      archive: realesrganArchive('README_ubuntu.md'),
    },
    'win32-x64': {
      fileName: 'realesrgan-ncnn-vulkan-20220424-windows.zip',
      size: 45474481,
      sha256: 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d',
      archive: realesrganArchive('README_windows.md'),
    },
  },
  officialUrl: 'https://github.com/xinntao/Real-ESRGAN/releases/download/{version}/{file}',
  estimatedBytes: 52 * 1024 * 1024,
  get license() {
    return RcExternalTools.realesrganLicense().text;
  },
  homepage: 'https://github.com/xinntao/Real-ESRGAN',
};

/**
 * waifu2x 的 ncnn 版（图片超分的 waifu2x 引擎，架构设计 §7.9）：nihui/waifu2x-ncnn-vulkan 发布页 20250915 的便携包，文件都在包里
 * 一层同名目录下（`root`），只解开可执行文件、`LICENSE` 与三个模型目录（`models-cunet`、`models-upconv_7_anime_style_art_rgb`、
 * `models-upconv_7_photo`）；Windows 包另带 `vcomp140.dll`。macOS 包是通用二进制，两种 Mac 共用一份；没有 ARM64 的 Windows 与
 * Linux 包。大小与 sha256 是 2026-10-27 按这个版本下载后在本机计算的，三个模型目录在 macOS 上都实际跑过。
 */
const WAIFU2X_MODEL_DIRS = ['models-cunet', 'models-upconv_7_anime_style_art_rgb', 'models-upconv_7_photo'];
const waifu2xAsset = (platform: 'macos' | 'linux' | 'windows', size: number, sha256: string): ToolAsset => ({
  fileName: `waifu2x-ncnn-vulkan-20250915-${platform}.zip`,
  size,
  sha256,
  archive: { format: 'zip', skip: ['README.md'], root: `waifu2x-ncnn-vulkan-20250915-${platform}`, dirs: WAIFU2X_MODEL_DIRS },
});
const WAIFU2X_MAC = waifu2xAsset('macos', 41706129, 'a5b58b239eb3aa030db5464f6759637fe412d8c07891a4346ea57f708b514d42');
const WAIFU2X_RELEASE: ToolRelease = {
  version: '20250915',
  assets: {
    'darwin-arm64': WAIFU2X_MAC,
    'darwin-x64': WAIFU2X_MAC,
    'linux-x64': waifu2xAsset('linux', 36658685, '848e0fba55657d34da90b775b8139e9806dc754798b029f95e106ba8850a731f'),
    'win32-x64': waifu2xAsset('windows', 35497352, '7425be94b94e4c8f37a1e433ac0e0100c43790e2c37418f4b65d8235adfbdc87'),
  },
  officialUrl: 'https://github.com/nihui/waifu2x-ncnn-vulkan/releases/download/{version}/{file}',
  estimatedBytes: 42 * 1024 * 1024,
  get license() {
    return RcExternalTools.waifu2xLicense().text;
  },
  homepage: 'https://github.com/nihui/waifu2x-ncnn-vulkan',
};

/**
 * Upscayl 的超分权重（图片超分里 Upscayl 的几个模型，§7.9）：上游没有单独的发布包，按固定提交逐个取 `resources/models/` 里的
 * ncnn 权重。只取 Real-ESRGAN 包里没有的五个：Upscayl 的 `upscayl-standard-4x`、`digital-art-4x` 与 realesrgan-x4plus、
 * realesrgan-x4plus-anime 逐字节相同，不重复下载。它们都由 Real-ESRGAN 的可执行文件执行（`-m` 指向这个目录、`-n` 是文件名）。
 * 许可各不相同（见 `upscaylModelsLicense`）：UltraSharp 与 Remacri 不可商用。大小与 sha256 是 2026-10-27 按这个提交下载后
 * 在本机计算的，五个模型都实际跑过。
 */
const UPSCAYL_COMMIT = 'e1aeaf1217b6061b4212b87c9fd421984f73e437';
const upscaylWeights = (name: string, bin: [number, string], param: [number, string]): ToolDataFile[] => [
  { fileName: `${name}.bin`, size: bin[0], sha256: bin[1] },
  { fileName: `${name}.param`, size: param[0], sha256: param[1] },
];
const UPSCAYL_MODELS_RELEASE: ToolRelease = {
  version: UPSCAYL_COMMIT.slice(0, 8),
  assets: {},
  pack: {
    dir: 'models',
    files: [
      ...upscaylWeights(
        'upscayl-lite-4x',
        [2435272, '85ee266b632a765a725425ba6a5620c088c8aa2939a03063b2d83b3462724cc1'],
        [5019, '22174924330297357434ad21ed0af7f4b820008d2a502b492754d130d4142714'],
      ),
      ...upscaylWeights(
        'high-fidelity-4x',
        [33424520, '8a135402b4f39286121b76abb47601a6b7b7e8d4f3e999a5aaa45ed277824fb4'],
        [108039, '4576ed5c2fc5fa250d3c3d585ef02248f26abdfc1867088078f501fe71e5d61e'],
      ),
      ...upscaylWeights(
        'remacri-4x',
        [33424520, 'a43be595c0d743314c30b50fe7ef188be0c61cc55c46ce81adb79ba4b3c3fb7a'],
        [140295, '859ecba5b3592ecf3e76c93bed65e9f627b5236dd696aae5a84ecf8c93ab65ce'],
      ),
      ...upscaylWeights(
        'ultramix-balanced-4x',
        [33424520, '171cae5968485d366b4fb575d232f98d117d94b766b15f22849cfccde40d2050'],
        [140295, '859ecba5b3592ecf3e76c93bed65e9f627b5236dd696aae5a84ecf8c93ab65ce'],
      ),
      ...upscaylWeights(
        'ultrasharp-4x',
        [33424520, 'fb3e279d40d4cddb44db4e684d59e68d0aa39852c8cc14dc3f23ccc7e6eee9c1'],
        [116029, '0136ca83686809a8f17f7111f11b951e8db93610e24b7f4137c9ffe4dbc4a806'],
      ),
    ],
  },
  officialUrl: `https://raw.githubusercontent.com/upscayl/upscayl/${UPSCAYL_COMMIT}/resources/models/{file}`,
  estimatedBytes: 136643029,
  get license() {
    return RcExternalTools.upscaylModelsLicense().text;
  },
  homepage: 'https://github.com/upscayl/upscayl',
};

/**
 * RIFE 的 ncnn 版（视频插帧，架构设计 §7.9）：nihui/rife-ncnn-vulkan 发布页 20221029 的便携包，文件都在包里一层同名目录下（`root`），
 * 只解开可执行文件、`LICENSE` 与流程用的 `rife-v4.6` 模型目录（发布包一共带十几个历代模型，所以有 430 MB，解开之后约 40 MB）；Windows 包
 * 另带 `vcomp140.dll`。macOS 包是通用二进制（x86_64 + arm64），两种 Mac 共用一份；没有 ARM64 的 Windows 与 Linux 包。发布接口没有给
 * 这个版本的摘要：大小与 sha256 是 2026-11-03 按这个版本下载后在本机计算的，macOS 的那份实际跑过。
 */
const rifeAsset = (platform: 'macos' | 'ubuntu' | 'windows', size: number, sha256: string): ToolAsset => ({
  fileName: `rife-ncnn-vulkan-20221029-${platform}.zip`,
  size,
  sha256,
  archive: { format: 'zip', skip: ['README.md'], root: `rife-ncnn-vulkan-20221029-${platform}`, dirs: ['rife-v4.6'] },
});
const RIFE_MAC = rifeAsset('macos', 436537917, '4a63a1f3c9c715773c57d2ee51df1b315ed20cd6c63103e45c483ecc4400b595');
const RIFE_RELEASE: ToolRelease = {
  version: '20221029',
  assets: {
    'darwin-arm64': RIFE_MAC,
    'darwin-x64': RIFE_MAC,
    'linux-x64': rifeAsset('ubuntu', 431302796, '1e2c7ee7fa7daa326542d50622f0afedc80cf6f1858bda411d16385ffa5cdf68'),
    'win32-x64': rifeAsset('windows', 431540241, 'd8e4d772d26cd8006ef0ad0bc82eb191b53c68677d1ae2f42506d74cbbbea606'),
  },
  officialUrl: 'https://github.com/nihui/rife-ncnn-vulkan/releases/download/{version}/{file}',
  estimatedBytes: 437 * 1024 * 1024,
  get license() {
    return RcExternalTools.rifeLicense().text;
  },
  homepage: 'https://github.com/nihui/rife-ncnn-vulkan',
};

/**
 * 抠像的权重（`assets_process` 的 `remove-background`，§7.9）：rembg 发布页 v0.0.0 里的 ONNX（数据包，不分平台），由随应用分发的
 * `vision-worker`（`crates/matte`）经 tract 推理。大小与 sha256 是 2026-11-03 按这个版本下载后在本机计算的，都实际跑过。分两个包，因为许可
 * 不同：U²-Net 上游是 Apache-2.0。IS-Net 的上游只说代码是 Apache-2.0，没有单独写权重的许可，训练集 DIS5K 的条款只许可非商业的研究与
 * 教育（2026-11-03 核对），所以不和默认的放在一起，要用时才下载，下载前的许可里写明。
 */
const REMBG_RELEASE_URL = 'https://github.com/danielgatis/rembg/releases/download/{version}/{file}';
const MATTE_MODELS_RELEASE: ToolRelease = {
  version: 'v0.0.0',
  assets: {},
  pack: { dir: 'models', files: [{ fileName: 'u2netp.onnx', size: 4574861, sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8' }] },
  officialUrl: REMBG_RELEASE_URL,
  estimatedBytes: 4574861,
  get license() {
    return RcExternalTools.matteModelsLicense().text;
  },
  homepage: 'https://github.com/danielgatis/rembg',
};
const MATTE_MODELS_ISNET_RELEASE: ToolRelease = {
  version: 'v0.0.0',
  assets: {},
  pack: { dir: 'models', files: [{ fileName: 'isnet-general-use.onnx', size: 178648008, sha256: '60920e99c45464f2ba57bee2ad08c919a52bbf852739e96947fbb4358c0d964a' }] },
  officialUrl: REMBG_RELEASE_URL,
  estimatedBytes: 178648008,
  get license() {
    return RcExternalTools.matteIsnetLicense().text;
  },
  homepage: 'https://github.com/xuebinqin/DIS',
};

export const BUILTIN_TOOL_MANIFESTS: readonly ToolManifest[] = [
  {
    name: YT_DLP,
    label: 'yt-dlp',
    get purpose() {
      return RcExternalTools.ytDlpPurpose();
    },
    command: 'yt-dlp',
    versionArgs: ['--version'],
    parseVersion: (output) => /^\s*(\d{4}\.\d{2}\.\d{2}(?:\.\d+)?)/.exec(output)?.[1] ?? null,
    // 按本机 Homebrew 安装附带的 Changelog：`--plugin-dirs` / `--no-plugin-dirs` 从 2024.10.22 起才有，流程要用它关掉插件目录。
    minVersion: '2024.10.22',
    consentRequired: true,
    release: YT_DLP_RELEASE,
    // 自动更新跟稳定通道（不跟夜间版）：上游每个发布都带 `SHA2-256SUMS`，列着各平台文件的 sha256。
    upstream: {
      latestApi: 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest',
      checksums: 'SHA2-256SUMS',
      versionPattern: /^\d{4}\.\d{2}\.\d{2}(?:\.\d+)?$/,
      settingKey: 'tools.ytDlp.autoUpdate',
    },
    // 稳定版：`brew upgrade`、`pip install -U` 与 `yt-dlp -U` 都跟着各自的稳定通道；从源码装的 Homebrew 开发版照旧取最新提交。
    update: {
      formula: 'yt-dlp',
      pipxPackage: 'yt-dlp',
      pipRequirement: 'yt-dlp[default]',
      module: 'yt_dlp',
      selfUpdateArgs: ['-U'],
      wingetId: 'yt-dlp.yt-dlp',
      scoopApp: 'yt-dlp',
      chocolateyPackage: 'yt-dlp',
    },
    get missingRemedy() {
      return RcExternalTools.ytDlpMissingRemedy();
    },
  },
  {
    name: FFMPEG,
    label: 'ffmpeg',
    get purpose() {
      return RcExternalTools.ffmpegPurpose();
    },
    command: 'ffmpeg',
    versionArgs: ['-hide_banner', '-version'],
    parseVersion: (output) => /ffmpeg version (\S+)/.exec(output)?.[1] ?? null,
    minVersion: null,
    consentRequired: false,
    release: null,
    envVar: 'BAOCUT_FFMPEG',
    get missingRemedy() {
      return ffmpegMissingRemedyMessage();
    },
  },
  // git 桥（版本记录设计 §5、§7.2）：只检测、不下载，用户自己装的系统 git。2.30 起 `config --show-scope`、`--pathspec-from-file`
  // 与 `commit --only` 搭配 pathspec 文件都在。
  {
    name: GIT,
    label: 'git',
    get purpose() {
      return RcGit.gitPurpose();
    },
    command: 'git',
    versionArgs: ['--version'],
    // `git version 2.54.0 (Apple Git-157)`、`git version 2.45.1.windows.1`
    parseVersion: (output) => /git version (\d+\.\d+(?:\.\d+)?)/.exec(output)?.[1] ?? null,
    minVersion: '2.30',
    consentRequired: false,
    release: null,
    envVar: 'BAOCUT_GIT',
    usable: macosGitUsable,
    get missingRemedy() {
      return gitMissingRemedy();
    },
  },
  // 图片超分（§7.9）：只在本机推理，不联网，用之前不另要同意（下载照常要同意）。
  {
    name: REALESRGAN,
    label: 'Real-ESRGAN',
    get purpose() {
      return RcExternalTools.realesrganPurpose();
    },
    command: REALESRGAN,
    // 没有打印版本的参数：`-h` 打印用法后以 -1 退出（POSIX 上是 255，Windows 上是 0xFFFFFFFF），用法里有程序名就算能运行。
    // 版本号不在输出里：受管副本报告它的发布版本，别处的报告 `unknown`。
    versionArgs: ['-h'],
    probeExitCodes: [255, -1, 4294967295],
    parseVersion: (output, known) => (/realesrgan-ncnn-vulkan/.test(output) ? (known ?? 'unknown') : null),
    minVersion: null,
    consentRequired: false,
    release: REALESRGAN_RELEASE,
    usedByPipelines: ['upscale-image', 'upscale-video'],
    get missingRemedy() {
      return RcExternalTools.realesrganMissingRemedy();
    },
  },
  // 图片超分的 waifu2x 引擎：同 Real-ESRGAN，只在本机推理。
  {
    name: WAIFU2X,
    label: 'waifu2x',
    get purpose() {
      return RcExternalTools.waifu2xPurpose();
    },
    command: WAIFU2X,
    // 同 Real-ESRGAN：`-h` 打印用法后以 -1 退出，没有版本号。
    versionArgs: ['-h'],
    probeExitCodes: [255, -1, 4294967295],
    parseVersion: (output, known) => (/waifu2x-ncnn-vulkan/.test(output) ? (known ?? 'unknown') : null),
    minVersion: null,
    consentRequired: false,
    release: WAIFU2X_RELEASE,
    usedByPipelines: ['upscale-image'],
    get missingRemedy() {
      return RcExternalTools.waifu2xMissingRemedy();
    },
  },
  // Upscayl 的权重：数据包，由 Real-ESRGAN 执行。
  {
    name: UPSCAYL_MODELS,
    get label() {
      return RcExternalTools.upscaylModelsLabel().text;
    },
    get purpose() {
      return RcExternalTools.upscaylModelsPurpose();
    },
    command: UPSCAYL_MODELS,
    versionArgs: [],
    parseVersion: (_output, known) => known ?? 'unknown',
    minVersion: null,
    consentRequired: false,
    release: UPSCAYL_MODELS_RELEASE,
    // Real-ESRGAN 只认路径里带 `models` 的权重目录（按它定预填充与分块大小），别的报「unknown model dir type」。
    usable: async (dir) => (dir.includes('models') ? null : RcExternalTools.packDirNeedsModels()),
    usedByPipelines: ['upscale-image'],
    get missingRemedy() {
      return RcExternalTools.upscaylModelsMissingRemedy();
    },
  },
  // 视频插帧（§7.9）：同 Real-ESRGAN，只在本机推理；`-h` 打印用法后以 -1 退出，没有版本号。
  {
    name: RIFE,
    label: 'RIFE',
    get purpose() {
      return RcExternalTools.rifePurpose();
    },
    command: RIFE,
    versionArgs: ['-h'],
    probeExitCodes: [255, -1, 4294967295],
    // 用法的最后三行（`-x`、`-z`、`-u`）写到标准输出，别的写到标准错误；探测只看标准输出，程序名不在里面（2026-11-03 实测 20221029）。
    parseVersion: (output, known) => (/rife-ncnn-vulkan|enable UHD mode/.test(output) ? (known ?? 'unknown') : null),
    minVersion: null,
    consentRequired: false,
    release: RIFE_RELEASE,
    usedByPipelines: ['interpolate-video'],
    get missingRemedy() {
      return RcExternalTools.rifeMissingRemedy();
    },
  },
  // 抠像的权重：数据包，由随应用分发的 `vision-worker` 执行。
  {
    name: MATTE_MODELS,
    get label() {
      return RcExternalTools.matteModelsLabel().text;
    },
    get purpose() {
      return RcExternalTools.matteModelsPurpose();
    },
    command: MATTE_MODELS,
    versionArgs: [],
    parseVersion: (_output, known) => known ?? 'unknown',
    minVersion: null,
    consentRequired: false,
    release: MATTE_MODELS_RELEASE,
    usedByPipelines: ['remove-background'],
    get missingRemedy() {
      return RcExternalTools.matteModelsMissingRemedy();
    },
  },
  {
    name: MATTE_MODELS_ISNET,
    get label() {
      return RcExternalTools.matteIsnetLabel().text;
    },
    get purpose() {
      return RcExternalTools.matteIsnetPurpose();
    },
    command: MATTE_MODELS_ISNET,
    versionArgs: [],
    parseVersion: (_output, known) => known ?? 'unknown',
    minVersion: null,
    consentRequired: false,
    release: MATTE_MODELS_ISNET_RELEASE,
    usedByPipelines: ['remove-background'],
    get missingRemedy() {
      return RcExternalTools.matteIsnetMissingRemedy();
    },
  },
];

/** 缺 git 时的补救，按 Runtime 所在的平台。 */
export function gitMissingRemedy(platform: NodeJS.Platform = process.platform): Localized {
  if (platform === 'darwin') return RcGit.gitMissingRemedyMac();
  if (platform === 'win32') return RcGit.gitMissingRemedyWin();
  return RcGit.gitMissingRemedyLinux();
}

/** 这台机器的平台键。 */
export function platformKey(platform: string = process.platform, arch: string = process.arch): string {
  return `${platform}-${arch}`;
}

/**
 * 下载地址：给了镜像（设置 `tools.downloadEndpoint` 或环境变量 `BAOCUT_TOOLS_ENDPOINT`）时是 `<基址>/<工具>/<版本>/<文件名>`，
 * 否则是官方发布的地址。
 */
export function toolDownloadUrl(
  manifest: ToolManifest,
  release: ToolRelease,
  asset: Pick<ToolAsset, 'fileName'>,
  endpoint: string | null,
): string {
  if (endpoint) {
    const base = endpoint.replace(/\/+$/, '');
    return `${base}/${encodeURIComponent(manifest.name)}/${encodeURIComponent(release.version)}/${encodeURIComponent(asset.fileName)}`;
  }
  return release.officialUrl
    .replace('{version}', encodeURIComponent(release.version))
    .replace('{file}', encodeURIComponent(asset.fileName));
}

/** 下载之前告诉用户的事；不能下载时说明原因。 */
export function toolOffer(manifest: ToolManifest, endpoint: string | null, platform: string): ExternalToolOffer | null {
  const release = manifest.release;
  if (!release) return null;
  if (release.pack) {
    // 数据包：来源是文件所在的目录，大小是总和，各文件的摘要在 `files` 里。
    const files = release.pack.files.map((file) => ({
      fileName: file.fileName,
      url: toolDownloadUrl(manifest, release, file, endpoint),
      sizeBytes: file.size,
      sha256: file.sha256,
    }));
    return {
      version: release.version,
      fileName: null,
      url: toolDownloadUrl(manifest, release, { fileName: '' }, endpoint),
      sizeBytes: files.reduce((sum, file) => sum + file.sizeBytes, 0),
      estimatedBytes: release.estimatedBytes,
      sha256: null,
      license: release.license,
      homepage: release.homepage,
      blockedReason: null,
      files,
    };
  }
  const asset = release.assets[platform] ?? null;
  const blockedReason = !asset ? RcExternalTools.noReleaseForPlatform({ platform }) : asset.sha256 === null ? RcExternalTools.noTrustedSha() : null;
  return {
    version: release.version,
    fileName: asset?.fileName ?? null,
    url: asset ? toolDownloadUrl(manifest, release, asset, endpoint) : null,
    sizeBytes: asset?.size ?? null,
    estimatedBytes: release.estimatedBytes,
    sha256: asset?.sha256 ?? null,
    license: release.license,
    homepage: release.homepage,
    blockedReason: blockedReason?.text ?? null,
    ...(blockedReason ? { blockedReasonRef: refOf(blockedReason) } : {}),
  };
}

/**
 * 比较两个点分的数字版本（yt-dlp 的 `2026.07.04`、夜间版的 `2026.07.04.123456`）：a < b 为负。不是数字的段按 0 处理。
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((s) => Number.parseInt(s, 10) || 0);
  const pb = b.split('.').map((s) => Number.parseInt(s, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}
