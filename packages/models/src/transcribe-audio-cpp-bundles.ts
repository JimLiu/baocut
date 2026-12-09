import { catalogFamily, catalogLicense } from './audio-cpp-catalog.ts';
import type { BundleDefinition } from './bundle-registry.ts';

/**
 * audio.cpp 的本地识别模型包（架构设计 §6.3、§6.6；Model Worker 协议规范 §4.4「本地转写」）：Cohere Transcribe 2 与 Nano 的 Q8
 * GGUF（Apache-2.0）。权重在上游大仓库 `audio-cpp/audio.cpp-gguf` 的 `Cohere-Transcribe-2-GGUF/` 里，与本地语音合成一样各自登记成
 * 兄弟目录（`repo-manifests.ts`），只下载自己那个 GGUF。
 *
 * 不经 Model Worker：每次转写起一个内置 audio.cpp 引擎进程（`audiocpp_cli --task asr`，`LocalAudioCppTranscriber`），与 audio.cpp
 * 的分离、音乐生成一样不常驻。词时间是模型自己给的（`provider`），不用 VAD 与强制对齐器（引擎按 35 秒切块）；不收识别提示，
 * 不区分说话人（要说话人时转写之后用「识别说话人」）。
 *
 * 引擎按构建选设备（macOS 上 Apple Silicon 是 Metal、Intel 是 CPU，Windows 与 Linux 是 Vulkan 或 CPU），登记的 `device` 是 `auto`；
 * 全平台列出，主机没有内置引擎时报告为 `unsupported`。
 *
 * 峰值（`peakBytes`）按 2026-12-08 在 M4 16 GB（Metal）上的实测：20 分钟的输入 Nano 1.3 GB、2B 3.3 GB，52 秒的与之相近（引擎按块
 * 推理，峰值几乎不随时长增长）；取整留余量。
 */

const GiB = 1024 ** 3;

/** GGUF 仓库的固定版本（`audio-cpp/audio.cpp-gguf`，audio.cpp 0.9.8 的模型目录取的那一次）。 */
const COHERE_GGUF_REVISION = '445cb2157d72040b54cff1809424bd072fa9707b';

/** audio.cpp 的模型族（`--family`）。 */
export const COHERE_ASR_FAMILY = 'cohere_asr2';

/** 许可取 audio.cpp 许可表里这一族的那一行（Apache-2.0，可商用）。 */
const license = catalogLicense(catalogFamily(COHERE_ASR_FAMILY)!);

export const COHERE_TRANSCRIBE_2_NANO_BUNDLE = 'cohere-transcribe-2-nano@audio-cpp-q8';
export const COHERE_TRANSCRIBE_2_BUNDLE = 'cohere-transcribe-2@audio-cpp-q8';

function cohereBundle(bundleId: string, label: string, name: string, file: string, peakBytes: number): BundleDefinition {
  return {
    bundleId,
    capability: 'transcribe',
    backend: 'audio-cpp',
    device: 'auto',
    label,
    license,
    components: {
      asr: { family: 'cohere-transcribe-2', repo: `audio-cpp/audio.cpp-gguf-${name}`, revision: COHERE_GGUF_REVISION },
    },
    transcription: { family: COHERE_ASR_FAMILY, file: `Cohere-Transcribe-2-GGUF/${file}`, peakBytes },
  };
}

export const AUDIO_CPP_TRANSCRIBE_BUNDLES: readonly BundleDefinition[] = [
  cohereBundle(COHERE_TRANSCRIBE_2_NANO_BUNDLE, 'Cohere Transcribe 2 Nano', 'cohere-transcribe-2-nano', 'cohere-transcribe-2.0-nano-q8_0.gguf', 2 * GiB),
  cohereBundle(COHERE_TRANSCRIBE_2_BUNDLE, 'Cohere Transcribe 2', 'cohere-transcribe-2', 'cohere-transcribe-2.0-q8_0.gguf', 4 * GiB),
];
