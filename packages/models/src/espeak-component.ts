import path from 'node:path';
import { ModelsAudioCppCatalog as M } from '@baocut/protocol/messages/models/audio-cpp-catalog.ts';
import type { BundleComponentSource, ComponentRelease } from './bundle-registry.ts';
import { hostPlatformKey, releaseAsset } from './release-component.ts';

/**
 * 语音合成模型包的 eSpeak NG 组件（架构设计 §6.3）：把文字转成音素的动态库与发音数据。audio.cpp 的七个模型族靠它读文字：Piper、
 * sanoTTS、Inflect、KittenTTS、kale、ZipVoice 没有它一个字也念不了，Kokoro 只有中文不用它。引擎运行期 `dlopen` 它，不静态链接：
 * eSpeak NG 是 GPL-3.0-or-later，引擎是 Apache-2.0，所以分开下载、各自更新。
 *
 * 压缩包由 BaoCut 从官方 1.52.0 源码构建（来源、重建步骤与对应源码见 `packages/models/vendor/espeak-ng/README.md`），放在 BaoCut 的
 * GitHub 发布页。macOS 的正式安装包里引擎开着 hardened runtime，只加载同一个 Apple 开发者团队签名的库，所以不能换成 Homebrew 的。
 *
 * 目前只有 Apple 芯片的包；别的平台没有实测过，那里这些模型仍显示用不上（`espeakAvailable`）。
 */

/** 上游项目名：各种语言的界面都这样写，不翻译。 */
export const ESPEAK_NAME = 'eSpeak NG';

export const ESPEAK_VERSION = '1.52.0';

/** 组件目录里的发音数据目录（引擎要求就叫这个名字，里面有 `phontab`）。 */
export const ESPEAK_DATA_DIR = 'espeak-ng-data';

export const ESPEAK_RELEASE: ComponentRelease = {
  name: 'espeak-ng',
  version: ESPEAK_VERSION,
  urlTemplate: 'https://github.com/JimLiu/baocut/releases/download/espeak-ng-v{version}/{file}',
  assets: {
    'darwin-arm64': {
      fileName: `espeak-ng-${ESPEAK_VERSION}-darwin-arm64.tar.gz`,
      size: 9366150,
      sha256: 'e7a9f0390922de18380bbf058188efe6dce767ae31e8b90a420dc2a44a01ce8d',
      archive: { format: 'tar.gz', skip: [], trees: [ESPEAK_DATA_DIR] },
      executable: 'libespeak-ng.dylib',
    },
  },
  messages: {
    notInstalled: (version) => M.espeakNotInstalled({ version }),
    noBuild: (platform) => M.espeakNoBuild({ platform }),
  },
};

export const ESPEAK_COMPONENT: BundleComponentSource = {
  family: 'espeak-ng',
  repo: 'espeak-ng/espeak-ng',
  revision: ESPEAK_VERSION,
  license: {
    name: 'GPL-3.0-or-later',
    url: 'https://github.com/espeak-ng/espeak-ng/blob/1.52.0/COPYING',
    commercialUse: true,
    // 许可摘要给人看：用 getter，读的时候按当前语言生成。
    get summary() {
      return M.espeakLicense().text;
    },
  },
  release: ESPEAK_RELEASE,
};

/** 这个平台有没有 eSpeak NG 的包：没有时靠它的模型用不上，Kokoro 只有中文。 */
export function espeakAvailable(platformKey: string = hostPlatformKey()): boolean {
  return releaseAsset(ESPEAK_RELEASE, platformKey) !== null;
}

/** 装好的 eSpeak NG 组件里交给引擎的两条路径；这个平台没有包时 null。 */
export function espeakPaths(dir: string, platformKey: string = hostPlatformKey()): { library: string; data: string } | null {
  const asset = releaseAsset(ESPEAK_RELEASE, platformKey);
  return asset && { library: path.join(dir, asset.executable), data: path.join(dir, ESPEAK_DATA_DIR) };
}
