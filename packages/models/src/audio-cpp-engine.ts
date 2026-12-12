import path from 'node:path';

/**
 * 随应用分发的 audio.cpp（架构设计 §6.3、Model Worker 协议 §4.4）。上游 v0.9.8 尚不含 ACE Music，
 * 因此用下方固定的同一个提交构建 CLI 和常驻服务，所有模型共用。开发与打包都经 tools/fetch-audiocpp.ts。
 * 应用内安装模型只下载权重，不编译、不下载引擎。许可原文在 packages/models/licenses/audio.cpp.txt。
 */

/** 引擎所在的目录名（`<resources>/bin/audiocpp/`、`<cargo target>/audiocpp/`），也是镜像路径里的名字。 */
export const AUDIO_CPP_TOOL = 'audiocpp';

/** 命令行引擎的名字（不带 `.exe`）：音乐、分离与转写每个任务一个进程。 */
export const AUDIO_CPP_COMMAND = 'audiocpp_cli';

/** 常驻服务的名字（不带 `.exe`）：语音合成每个模型包一个进程。 */
export const AUDIO_CPP_SERVER = 'audiocpp_server';

/** 引擎可执行文件的环境变量：给了就只用它（开发时指向自己构建的 `audiocpp_cli`，`audiocpp_server` 取同目录的），不找内置的。 */
export const AUDIO_CPP_CLI_ENV = 'BAOCUT_AUDIOCPP_CLI';

/**
 * 引擎后端的环境变量（`metal` / `cuda` / `vulkan` / `cpu`）：不给时命令行引擎自己选，合成服务按构建编进去的后端选
 * （`audioCppServerBackend`）。
 */
export const AUDIO_CPP_BACKEND_ENV = 'BAOCUT_AUDIOCPP_BACKEND';

const REVISION = '5c3becb5bbab461a4e5bc7ec9eb4d67fa81a3222';

type AudioCppBackend = 'metal' | 'cpu' | 'vulkan';

/** 版本后缀用于区分上游 v0.9.8、开发构建与这个提交。大小和 SHA-256 针对完整提交的 GitHub 源码归档。 */
export const AUDIO_CPP_RELEASE = {
  name: AUDIO_CPP_TOOL,
  version: `0.9.8-${REVISION.slice(0, 9)}`,
  revision: REVISION,
  source: {
    url: `https://codeload.github.com/0xShug0/audio.cpp/tar.gz/${REVISION}`,
    fileName: `audio.cpp-${REVISION}.tar.gz`,
    size: 118978194,
    sha256: '2a803aa04dc6d1828d58ac9d998088b1319c38589d85dd63c963e5da4474f33f',
  },
  // Intel Mac、Windows 标准版与 Linux CPU 构建不要求 GPU。Windows CUDA 版和 Vulkan 版共用 Vulkan 引擎。
  targets: {
    'darwin-arm64': 'metal',
    'darwin-x64': 'cpu',
    'linux-x64': 'vulkan',
    'linux-x64-cpu': 'cpu',
    'win32-x64': 'vulkan',
    'win32-x64-cpu': 'cpu',
  } as Record<string, AudioCppBackend>,
};

/**
 * 一台主机（或一个安装包）用哪种构建：`<platform>-<arch>`；`variant` 是 `cpu`（Windows 的 CPU 安装包、Linux 的 CPU 构建）且有
 * CPU 构建时加 `-cpu`。其余变体（`cuda`、`vulkan`、没有）用默认后端。
 */
export function audioCppAssetKey(platform: string, arch: string, variant?: string | null): string {
  const key = `${platform}-${arch}`;
  return variant === 'cpu' && AUDIO_CPP_RELEASE.targets[`${key}-cpu`] ? `${key}-cpu` : key;
}

/** `audiocpp_server` 的路径：与 `audiocpp_cli` 在同一目录。 */
export function audioCppServerOf(cli: string): string {
  const ext = path.extname(cli);
  return path.join(path.dirname(cli), `${AUDIO_CPP_SERVER}${ext.toLowerCase() === '.exe' ? '.exe' : ''}`);
}

/** 合成服务优先用的后端：有 GPU 后端时用它（构建里只会有其中一种），都没有时 `cpu`。 */
const SERVER_BACKEND_ORDER = ['metal', 'cuda', 'vulkan', 'hip'];

/**
 * 合成服务（`audiocpp_server`）用哪个后端：`--version` 的 `backends:` 行列出构建编进去的后端（如 `cpu,metal`），取
 * `SERVER_BACKEND_ORDER` 里第一个有的，都没有时 `cpu`。服务不给后端时默认 `cuda`，不带 CUDA 的构建（macOS 的 Metal 包与 CPU 包、
 * Windows 与 Linux 的 Vulkan 包和 CPU 包）起不来，所以总要给；读不出 `backends:` 行时也给 `cpu`。
 */
export function audioCppServerBackend(versionOutput: string): string {
  const line = /^\s*backends:\s*(.+)$/m.exec(versionOutput)?.[1] ?? '';
  const backends = new Set(line.split(',').map((name) => name.trim().toLowerCase()));
  return SERVER_BACKEND_ORDER.find((name) => backends.has(name)) ?? 'cpu';
}

/**
 * 从 `audiocpp_cli --version` 的输出取版本：第一行是 `audio.cpp <版本>`（发布构建保留完整版本后缀，自己构建没给版本时是 `dev`）。
 */
export function parseAudioCppVersion(output: string): string | null {
  return /^\s*audio\.cpp\s+v?(\S+)/m.exec(output)?.[1] ?? null;
}
