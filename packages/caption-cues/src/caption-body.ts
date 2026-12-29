import type { Id } from '@baocut/protocol';
import type { DerivedCue } from './derive-cues.ts';
import type { Json } from './speech-words.ts';

/** 切好的字幕条写成字幕文档的正文（`baocut.caption/1`）。 */

export const CAPTION_SCHEMA = 'baocut.caption/1';
/** 原文字幕的来源记录（文档 `extensions` 的键）：派生自哪份转写的哪个版本、哪个素材。 */
export const SPEECH_CAPTION_EXTENSION = 'baocut.speechCues';
/** 译文字幕的来源记录：派生自哪份译文、哪份转写的哪个版本、哪个素材。 */
export const TRANSLATION_CAPTION_EXTENSION = 'baocut.translationCues';

/**
 * 字幕条 → `baocut.caption/1` 正文：素材时钟、毫秒刻度，每条用 `words`（首词到末词）指向转写里的词。取整后照 text-export.ts 的 `quantize` 修：结束不早于开始、
 * 不压到下一条，取整撞在一起时把下一条的开始推到这一条的结束。只有出现两个以上说话人时才写 `speaker`（写显示名）。
 */
export function captionBody(cues: readonly DerivedCue[], speakers: ReadonlyMap<string, string>): Json {
  const many = new Set(cues.map((cue) => cue.speaker ?? '')).size > 1;
  const ticks = cues.map((cue) => ({ a: Math.round(cue.start * 1000), b: Math.round(cue.end * 1000) }));
  ticks.forEach((cue, i) => {
    const next = ticks[i + 1];
    if (next && cue.b > next.a) cue.b = next.a;
    if (cue.b <= cue.a) cue.b = cue.a + 1;
    if (next && next.a < cue.b) next.a = cue.b;
  });
  return {
    schema: CAPTION_SCHEMA,
    clock: 'source-asset',
    timescale: 1000,
    cues: cues.map((cue, i) => {
      const { a, b } = ticks[i]!;
      return {
        id: cue.id,
        start: a,
        end: b,
        text: cue.text,
        ...(many && cue.speaker !== undefined ? { speaker: speakers.get(cue.speaker) ?? cue.speaker } : {}),
        ...(cue.wordIds.length ? { words: { first: cue.wordIds[0]!, last: cue.wordIds[cue.wordIds.length - 1]! } } : {}),
      };
    }),
  };
}

/**
 * Speech Worker 切好的译文字幕条 → `baocut.caption/1` 正文：素材时钟、转写的刻度（整数刻度原样写，不经秒）。字幕条的 ID 是
 * `q-<单元 ID>`，同一单元的后几条跟 `~2`、`~3`……；只有出现两个以上说话人时才写 `speaker`（写显示名）。
 */
export function workerCaptionBody(
  cues: { timescale: number; cues: ReadonlyArray<{ unitId: Id | null; sentenceId: Id; text: string; start: number; end: number }> },
  sentenceSpeakers: ReadonlyMap<string, string>,
  speakers: ReadonlyMap<string, string>,
): Json {
  const seen = new Map<string, number>();
  const rows = cues.cues
    .filter((cue) => cue.text.trim() !== '' && cue.end > cue.start)
    .map((cue) => {
      const base = `q-${cue.unitId ?? cue.sentenceId}`;
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      const speaker = sentenceSpeakers.get(cue.sentenceId);
      return { id: n === 1 ? base : `${base}~${n}`, start: cue.start, end: cue.end, text: cue.text.trim(), speaker };
    });
  const many = new Set(rows.map((row) => row.speaker ?? '')).size > 1;
  return {
    schema: CAPTION_SCHEMA,
    clock: 'source-asset',
    timescale: cues.timescale,
    cues: rows.map(({ speaker, ...row }) => ({
      ...row,
      ...(many && speaker !== undefined ? { speaker: speakers.get(speaker) ?? speaker } : {}),
    })),
  };
}
