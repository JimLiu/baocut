import { live, type Localized } from '@baocut/protocol';
import { ModelsModelAssets as M } from '@baocut/protocol/messages/models/model-assets.ts';
import { modelAssetPath } from './model-assets.ts';

/**
 * 随应用分发的语音活动检测模型：Silero VAD（MIT，约 1.2 MB，audio.cpp 转好的 safetensors，16 kHz）。SenseVoice 靠它把长音频切成
 * 一段段话，也靠它认出没有人说话的录音（`BundleDefinition.transcription.vad`）；发布的引擎里不带这份权重，不给就起不来。来源、许可
 * 与校验和见 `packages/models/assets/silero-vad/COPYING.txt`。
 */
export interface VoiceActivityModel {
  /** audio.cpp 的模型族（`--family`）。 */
  family: 'silero_vad';
  /** 模型数据目录里的相对路径（`model-assets.ts`）；绝对路径用 `voiceActivityModelFile` 在用时求。 */
  asset: string;
  /** 文件的 SHA-256（十六进制）：与来源核对，测试据此防止被换掉。 */
  sha256: string;
}

export const VOICE_ACTIVITY_MODEL: VoiceActivityModel = {
  family: 'silero_vad',
  asset: 'silero-vad/silero-vad-16k.safetensors',
  sha256: 'd7fb67a5b4de0414a0178270ee81439b9e3067c883c304aa758c247d50ffd79d',
};

/** 给人看的名字：文件缺失时说（`appFileMissing`）。 */
export const VOICE_ACTIVITY_MODEL_LABEL: Localized = live(() => M.voiceActivityModelLabel());

/** 模型的绝对路径；找不到模型数据目录时 null（不检查文件在不在）。 */
export function voiceActivityModelFile(env: NodeJS.ProcessEnv = process.env): string | null {
  return modelAssetPath(VOICE_ACTIVITY_MODEL.asset, env);
}
