import { describe, expect, it } from 'vitest';
import { captionBody } from './caption-body.ts';
import { deriveCues } from './derive-cues.ts';
import { rewordSpeechCaption } from './reword-caption.ts';
import { readSpeechWords } from './speech-words.ts';

type W = [id: string, start: number, end: number, text: string, flags?: { hidden?: boolean; timingQuality?: string; glue?: true }];

/** 转写正文：秒写成微秒刻度（本地转写流程写的刻度）。 */
function speechBody(list: W[]) {
  return {
    schema: 'baocut.speech/1',
    clock: 'source-asset',
    timescale: 1_000_000,
    speakers: [{ id: 'spk-1', name: '说话人 1' }],
    words: list.map(([id, start, end, text, flags]) => ({
      id,
      start: Math.round(start * 1_000_000),
      end: Math.round(end * 1_000_000),
      text,
      speaker: 'spk-1',
      ...(flags ?? {}),
    })),
    sentences: null,
  };
}

describe('转写改了字，原文字幕跟着改（rewordSpeechCaption）', () => {
  /** 按转写建一层原文字幕（与 captions_create 同一条路）。 */
  const layer = (body: ReturnType<typeof speechBody>) => {
    const read = readSpeechWords(body)!;
    return captionBody(deriveCues(read.words), read.speakers);
  };
  /** 照 updateWords 改词文本。 */
  const update = (body: ReturnType<typeof speechBody>, texts: Record<string, string>) => ({
    ...body,
    words: body.words.map((word) => (word.id in texts ? { ...word, text: texts[word.id]! } : word)),
  });
  const rows = (body: Record<string, unknown>) =>
    (body.cues as Array<{ id: string; text: string; start: number; end: number }>).map((c) => [c.id, c.text, c.start, c.end]);

  const english = speechBody([
    ['w1', 0, 0.5, 'inter'],
    ['w2', 0.5, 1, 'national', { glue: true }],
    ['w3', 1, 1.5, 'news.'],
    ['w4', 3, 3.5, 'Good'],
    ['w5', 3.5, 4, 'night.'],
  ]);

  it('用到改过的词的句子按切条的拼法重拼（认贴前），时间、ID 与别的句子不动', () => {
    const caption = layer(english);
    expect(rows(caption)).toEqual([
      ['q-w1', 'international news.', 0, 1500],
      ['q-w4', 'Good night.', 3000, 4000],
    ]);
    const result = rewordSpeechCaption(caption, english, update(english, { w2: 'nationale', w3: 'news!' }))!;
    expect(result.changed).toBe(1);
    expect(result.kept).toEqual([]);
    expect(rows(result.body)).toEqual([
      ['q-w1', 'internationale news!', 0, 1500],
      ['q-w4', 'Good night.', 3000, 4000],
    ]);
    const cues = result.body.cues as unknown[];
    expect(cues[1]).toBe((caption.cues as unknown[])[1]);
    // 词文本没变：原样返回。
    const same = rewordSpeechCaption(caption, english, english)!;
    expect(same).toEqual({ body: caption, changed: 0, kept: [] });
  });

  it('文字被手改过的句子不覆盖；用到了改过的词的报在 kept，没用到的不报', () => {
    const caption = layer(english);
    const cues = caption.cues as Array<{ text: string }>;
    cues[0]!.text = 'International News';
    cues[1]!.text = 'Good night!';
    const result = rewordSpeechCaption(caption, english, update(english, { w1: 'Inter' }))!;
    expect(result.changed).toBe(0);
    expect(result.kept).toEqual(['q-w1']);
    expect(result.body).toBe(caption);
  });

  it('字幕生成在隐藏之前：连隐藏的词一起拼对得上，照样改（隐藏的词画的时候再拿掉）', () => {
    const caption = layer(english);
    const hidden = { ...english, words: english.words.map((word) => (word.id === 'w2' ? { ...word, hidden: true } : word)) };
    const result = rewordSpeechCaption(caption, hidden, update(hidden, { w3: 'today.' }))!;
    expect(result.changed).toBe(1);
    expect(rows(result.body)[0]).toEqual(['q-w1', 'international today.', 0, 1500]);
  });

  it('中文按字拼、不加空格；句子用 wordIds 指词时同样认', () => {
    const chinese = speechBody([
      ['c1', 0, 0.4, '我们'],
      ['c2', 0.4, 0.6, '修'],
      ['c3', 0.6, 1, '程序。'],
    ]);
    const caption = {
      schema: 'baocut.caption/1',
      clock: 'source-asset',
      timescale: 1000,
      cues: [{ id: 'k1', start: 0, end: 1000, text: '我们修程序。', words: { wordIds: ['c1', 'c2', 'c3'] } }],
    };
    const result = rewordSpeechCaption(caption, chinese, update(chinese, { c3: '程式。' }))!;
    expect(rows(result.body)).toEqual([['k1', '我们修程式。', 0, 1000]]);
  });

  it('改过的词拆块的方式变了（中间多了空白，成了没有词时间的几块）时对不上切法，不换，报出来', () => {
    const caption = layer(english);
    const result = rewordSpeechCaption(caption, english, update(english, { w5: 'good night.' }))!;
    expect(result.changed).toBe(0);
    expect(result.kept).toEqual(['q-w4']);
  });

  it('句首的零时长词接在后一个词前面：句子从它起，改它或接住它的词照样改；wordIds 写法同样认', () => {
    const scribe = speechBody([
      ['e1', 0, 0.4, 'video.'],
      ['e2', 0.8, 0.8, 'A'],
      ['e3', 0.8, 1.3, 'motion'],
      ['e4', 1.3, 1.7, 'video.'],
    ]);
    const caption = layer(scribe);
    expect((caption.cues as Array<{ words: unknown }>).map((cue) => cue.words)).toEqual([
      { first: 'e1', last: 'e1' },
      { first: 'e2', last: 'e4' },
    ]);
    expect(rows(rewordSpeechCaption(caption, scribe, update(scribe, { e2: 'The', e3: 'moving' }))!.body)[1]).toEqual([
      'q-e3',
      'The moving video.',
      800,
      1700,
    ]);
    const listed = {
      ...caption,
      cues: (caption.cues as Array<Record<string, unknown>>).map((cue, i) => (i === 1 ? { ...cue, words: { wordIds: ['e2', 'e3', 'e4'] } } : cue)),
    };
    const result = rewordSpeechCaption(listed, scribe, update(scribe, { e3: 'moving' }))!;
    expect(result.changed).toBe(1);
    expect(rows(result.body)[1]![1]).toBe('A moving video.');
  });

  it('没写 words 的句子不动；有一份不是转写时 null', () => {
    const caption = { schema: 'baocut.caption/1', timescale: 1000, cues: [{ id: 'x', start: 0, end: 1500, text: 'international news.' }] };
    expect(rewordSpeechCaption(caption, english, update(english, { w3: 'today.' }))).toEqual({ body: caption, changed: 0, kept: [] });
    expect(rewordSpeechCaption(caption, english, { schema: 'baocut.caption/1' })).toBeNull();
  });
});
