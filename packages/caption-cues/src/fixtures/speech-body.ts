/** 测试用的转写正文。 */

export type W = [id: string, start: number, end: number, text: string, speaker?: string];
export type FixtureWord = W | [string, number, number, string, string | undefined, { hidden?: boolean; timingQuality?: string; glue?: true }];

/** 转写正文：秒写成毫秒刻度。 */
export function speechBody(list: readonly FixtureWord[], more: Record<string, unknown> = {}) {
  return {
    schema: 'baocut.speech/1',
    clock: 'source-asset',
    timescale: 1000,
    speakers: [
      { id: 'S1', name: '主持人' },
      { id: 'S2', name: '嘉宾' },
    ],
    words: list.map(([id, start, end, text, speaker, flags]) => ({
      id,
      start: Math.round(start * 1000),
      end: Math.round(end * 1000),
      text,
      ...(speaker ? { speaker } : {}),
      ...(flags ?? {}),
    })),
    sentences: null,
    ...more,
  };
}

export const texts = (cues: readonly { text: string }[]) => cues.map((cue) => cue.text);
