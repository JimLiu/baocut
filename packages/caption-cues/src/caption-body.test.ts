import { describe, expect, it } from 'vitest';
import { captionBody } from './caption-body.ts';

describe('写成字幕文档', () => {
  const cues = [
    { id: 'q-w0', start: 0.2, end: 1.5, text: '你好', speaker: 'S1', wordIds: ['w0', 'w0b'] },
    { id: 'q-w1', start: 1.4, end: 2.0004, text: '再见', speaker: 'S2', wordIds: ['w1'] },
  ];
  const speakers = new Map([
    ['S1', '主持人'],
    ['S2', '嘉宾'],
  ]);

  it('素材时钟、毫秒刻度；不压到下一条；两个以上说话人才写名字；每条指向转写里的首词到末词', () => {
    expect(captionBody(cues, speakers)).toEqual({
      schema: 'baocut.caption/1',
      clock: 'source-asset',
      timescale: 1000,
      cues: [
        { id: 'q-w0', start: 200, end: 1400, text: '你好', speaker: '主持人', words: { first: 'w0', last: 'w0b' } },
        { id: 'q-w1', start: 1400, end: 2000, text: '再见', speaker: '嘉宾', words: { first: 'w1', last: 'w1' } },
      ],
    });
    const single = captionBody(
      cues.map((cue) => ({ ...cue, speaker: 'S1' })),
      speakers,
    );
    expect((single.cues as object[]).every((cue) => !('speaker' in cue))).toBe(true);
  });

  it('取整撞在一起：结束至少比开始晚 1 毫秒，下一条的开始推到这一条的结束（远端 quantize）', () => {
    const same = [
      { id: 'a', start: 1.0001, end: 1.0002, text: '一', wordIds: ['a'] },
      { id: 'b', start: 1.0003, end: 1.0004, text: '二', wordIds: ['b'] },
      { id: 'c', start: 1.0004, end: 2, text: '三', wordIds: ['c'] },
    ];
    const out = captionBody(same, new Map()).cues as Array<{ start: number; end: number }>;
    expect(out.map((cue) => [cue.start, cue.end])).toEqual([
      [1000, 1001],
      [1001, 1002],
      [1002, 2000],
    ]);
  });
});
