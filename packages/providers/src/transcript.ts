/**
 * 把各块的转写拼成 `baocut.asr-result/v1`：规则与实现在 `@baocut/models` 的 `asr-assembly.ts`（在线 Provider 与 audio.cpp 的
 * 本地转写共用），这里原样转出，供在线转写与既有调用方使用。
 */
export {
  buildAsrResult,
  chunkSegments,
  groupWords,
  joinWords,
  noAudioResult,
  repairWordTimes,
  resolveOverlaps,
  type ChunkResult,
  type ResultContext,
} from '@baocut/models';
