import { describe, expect, it } from 'vitest';
import { captionBody } from './caption-body.ts';
import { deriveCues } from './derive-cues.ts';
import { speechBody, texts, type W } from './fixtures/speech-body.ts';
import { CUE_PARAMS, readSpeechWords, splitUntimed } from './speech-words.ts';

describe('读转写', () => {
  it('glue 保留到字幕文字与量宽，包括并入相邻词的零时长词', () => {
    const body = (words: unknown[]) => ({ schema: 'baocut.speech/1', timescale: 1000, words, speakers: [], sentences: null });
    const words = [
      { id: 'w1', start: 0, end: 500, text: 'inter' },
      { id: 'w2', start: 500, end: 1000, text: 'national', glue: true },
    ];
    const read = readSpeechWords(body(words))!;
    expect(deriveCues(read.words, { ...CUE_PARAMS, maxChars: 13 }).map((cue) => cue.text)).toEqual(['international']);
    const zero = readSpeechWords(body([
      { id: 'w1', start: 0, end: 0, text: 'i' },
      { id: 'w2', start: 0, end: 500, text: 'nter', glue: true },
      { id: 'w3', start: 500, end: 500, text: 'na', glue: true },
      { id: 'w4', start: 500, end: 1000, text: 'tional', glue: true },
    ]))!;
    expect(deriveCues(zero.words).map((cue) => cue.text)).toEqual(['international']);
  });

  it('转写把西文词切成几段（后一段贴前）：停顿、溢出都不在词内断，整词跟着上一条', () => {
    const body = (words: unknown[]) => ({ schema: 'baocut.speech/1', timescale: 1000, words, speakers: [], sentences: null });
    const tokens = [...'我们今天来讲一讲这个很有名的模型就是它', 'Tra', 'nsformer', ...'的注意力'];
    const words = (pause: number) =>
      tokens.map((text, i) => ({
        id: `w${i}`,
        start: i * 200 + (i >= 20 ? pause : 0),
        end: i * 200 + 200 + (i >= 20 ? pause : 0),
        text,
        ...(i === 20 ? { glue: true } : {}),
      }));
    // 19 个汉字 + 空格 + `Tra` 正好 42 格，`nsformer` 一接上就溢出。
    const overflow = deriveCues(readSpeechWords(body(words(0)))!.words).map((cue) => cue.text);
    expect(overflow.some((text) => text.includes('Transformer')), overflow.join('|')).toBe(true);
    const paused = deriveCues(readSpeechWords(body(words(700)))!.words).map((cue) => cue.text);
    expect(paused.some((text) => text.includes('Transformer')), paused.join('|')).toBe(true);
  });

  it('中文转写一个字一个词时，溢出落在词里就延长到词尾（「修程｜序崩溃」「代｜码审查」）；没有词时间的段按宽度切也不拆词', () => {
    const body = (text: string) => ({
      schema: 'baocut.speech/1',
      timescale: 1000,
      words: [...text].map((char, i) => ({ id: `w${i}`, start: i * 200, end: i * 200 + 200, text: char })),
      speakers: [],
      sentences: null,
    });
    const texts = (text: string) => deriveCues(readSpeechWords(body(text))!.words).map((cue) => cue.text);
    expect(texts('我们今天来讲一讲这个很有名的模型就是它修程序崩溃的问题')).toEqual([
      '我们今天来讲一讲这个很有名的模型就是它修程序',
      '崩溃的问题',
    ]);
    expect(texts('我们今天来讲一讲这个很有名的模型就是它的代码审查流程')).toEqual(['我们今天来讲一讲这个很有名的模型就是它的代码', '审查流程']);
    for (const maxChars of [14, 16, 18, 20]) {
      const pieces = splitUntimed('我们让它帮忙修程序崩溃然后再做代码审查', 0, 5, maxChars).map((p) => p.text);
      expect(pieces.join('')).toBe('我们让它帮忙修程序崩溃然后再做代码审查');
      for (const [a, b] of pieces.slice(1).map((piece, n) => [pieces[n]!, piece] as const))
        for (const word of ['程序', '崩溃', '代码', '审查']) expect(a.endsWith(word[0]!) && b.startsWith(word[1]!), pieces.join('|')).toBe(false);
    }
  });

  it('没有词时间的长段按宽度切时，一串西文整串挪进下一段；只有一串西文自己就超宽时才切开它', () => {
    const pieces = splitUntimed('我们今天要讲的是Transformer模型为什么能够理解上下文', 0, 5, 20).map((p) => p.text);
    expect(pieces.join('')).toBe('我们今天要讲的是Transformer模型为什么能够理解上下文');
    expect(pieces.some((piece) => piece.includes('Transformer'))).toBe(true);
    expect(pieces.every((piece) => !/^[，。、]/.test(piece))).toBe(true);
    const long = splitUntimed('看这个abcdefghijklmnopqrstuvwxyz词', 0, 5, 20).map((p) => p.text);
    expect(long.join('')).toBe('看这个abcdefghijklmnopqrstuvwxyz词');
    expect(long.every((piece) => [...piece].length <= 20)).toBe(true);
  });

  it('隐藏的词不进字幕（cue.rs 契约）', () => {
    const body = speechBody([
      ['w0', 0, 0.2, 'Um', undefined, { hidden: true }],
      ['w1', 0.2, 0.7, 'Hello'],
      ['w2', 0.7, 0.9, 'secret', undefined, { hidden: true }],
      ['w3', 0.9, 1.4, 'world.'],
    ]);
    const words = readSpeechWords(body)!.words;
    const cues = deriveCues(words);
    expect(cues.map((cue) => [cue.id, cue.text, cue.wordIds])).toEqual([['q-w1', 'Hello world.', ['w1', 'w3']]]);
    expect(cues[0]!.start).toBeCloseTo(0.2);
    expect(cues[0]!.end).toBeCloseTo(1.4);
  });

  it('全部隐藏就没有字幕；不是转写正文返回 null', () => {
    const body = speechBody([
      ['w0', 0, 0.5, 'Hidden', undefined, { hidden: true }],
      ['w1', 0.5, 1, 'line.', undefined, { hidden: true }],
    ]);
    expect(deriveCues(readSpeechWords(body)!.words)).toEqual([]);
    expect(readSpeechWords({ schema: 'baocut.caption/1', cues: [] })).toBeNull();
  });

  it('没有词时间的整段：按空白与标点拆开，过宽的按宽度切，时间按宽度插值；数字里的点不断', () => {
    const pieces = splitUntimed('今天聊产品设计，然后看实现。接着讲 2.14 版', 10, 30, 42);
    expect(pieces.map((p) => p.text)).toEqual(['今天聊产品设计，', '然后看实现。', '接着讲', '2.14', '版']);
    expect(pieces[0]!.start).toBe(10);
    expect(pieces.at(-1)!.end).toBe(30);
    pieces.slice(1).forEach((p, i) => expect(p.start).toBeCloseTo(pieces[i]!.end));
    expect(pieces[0]!.end - pieces[0]!.start).toBeCloseTo((20 * 16) / 40);

    const wide = splitUntimed('一二三四五六七八九十一二三四五六七八九十一二三四五', 0, 5, 20);
    // 词典把「八九」「十一」「二三四」各当一个词，切点落在词边界上、取词前后离目标宽度近的一边，各段仍不超过 20 格。
    expect(wide.map((p) => p.text)).toEqual(['一二三四五六七八九', '十一二三四五六七', '八九十一二三四五']);
    expect(splitUntimed('好', 0, 1, 42)).toEqual([{ text: '好', start: 0, end: 1 }]);

    // 读进来时拆开：ID 依次加 ~2、~3；段首只标在第一块上。
    const body = speechBody([
      ['w1', 0, 8, 'Hello there. This is a long untimed segment, with many words', undefined, { timingQuality: 'missing' }],
      ['w2', 8, 8.5, 'Done.'],
    ]);
    const words = readSpeechWords(body)!.words;
    expect(words.slice(0, 3).map((w) => [w.id, w.text])).toEqual([
      ['w1', 'Hello'],
      ['w1~2', 'there.'],
      ['w1~3', 'This'],
    ]);
    const cues = deriveCues(words);
    expect(cues.map((cue) => cue.text)).toEqual(['Hello there.', 'This is a long untimed segment,', 'with many words Done.']);
    expect(cues.every((cue) => cue.end - cue.start <= 7)).toBe(true);
  });

  it('零时长的词不丢：后面有空隙就占一小段（至多 0.08 秒），紧挨着下一个词的并进相邻的词', () => {
    // 真实样本：对齐器把「ask—you」的起止解到同一格，后面有 0.24 秒的空隙。
    const gap = readSpeechWords(
      speechBody([
        ['w1', 14.716, 14.956, 'just'],
        ['w2', 14.956, 14.956, 'ask—you'],
        ['w3', 15.196, 15.436, 'know,'],
      ]),
    )!.words;
    expect(gap.map((w) => [w.id, w.text])).toEqual([
      ['w1', 'just'],
      ['w2', 'ask—you'],
      ['w3', 'know,'],
    ]);
    expect(gap[1]!.start).toBeCloseTo(14.956);
    expect(gap[1]!.end).toBeCloseTo(15.036);
    const cues = deriveCues(gap);
    expect(cues.map((cue) => [cue.text, cue.wordIds])).toEqual([['just ask—you know,', ['w1', 'w2', 'w3']]]);

    // 没有空隙：前面有词就接到前一个词上，还没有词就接到下一个词的前面；隐藏的词的时间照样算空隙的边界（w4 从 1.3 开始）。
    const merged = readSpeechWords(
      speechBody([
        ['w1', 1, 1, 'to'],
        ['w2', 1, 1.3, 'be'],
        ['w3', 1.3, 1.3, 'frank,'],
        ['w4', 1.3, 1.5, 'um', undefined, { hidden: true }],
        ['w5', 1.5, 1.8, 'yes.'],
      ]),
    )!.words;
    expect(merged.map((w) => [w.id, w.text, w.start, w.end])).toEqual([
      ['w2', 'to be frank,', 1, 1.3],
      ['w5', 'yes.', 1.5, 1.8],
    ]);
    // 行尾的零时长词补一段名义时长。
    const tail = readSpeechWords(
      speechBody([
        ['w1', 0, 0.5, 'Hi'],
        ['w2', 0.5, 0.5, 'there.'],
      ]),
    )!.words;
    expect(tail[1]!.end).toBeCloseTo(0.58);
  });

  it('存了句子时按句子断：句中的「Dr.」不断，句子换了就断，段首标在句子第一个成员上', () => {
    const list: W[] = [
      ['w0', 0, 0.3, 'Dr.'],
      ['w1', 0.3, 0.6, 'Smith'],
      ['w2', 0.6, 0.9, 'arrived'],
      ['w3', 0.9, 1.2, 'ok'],
      ['w4', 1.2, 1.5, 'fine'],
    ];
    const body = speechBody(list, {
      sentences: [
        { id: 's1', wordIds: ['w0', 'w1', 'w2'] },
        { id: 's2', first: 'w3', last: 'w4', paragraphStart: true },
      ],
    });
    const read = readSpeechWords(body)!;
    expect(read.words.map((word) => [word.sentenceId, word.paragraphStart])).toEqual([
      ['s1', false],
      ['s1', false],
      ['s1', false],
      ['s2', true],
      ['s2', false],
    ]);
    expect(texts(deriveCues(read.words))).toEqual(['Dr. Smith arrived', 'ok fine']);
    // 没存句子时按远端的句末正则断（「Dr.」也算），与导出一致。
    const bare = readSpeechWords(speechBody(list))!;
    expect(texts(deriveCues(bare.words))).toEqual(['Dr.', 'Smith arrived ok fine']);
  });

  it('没有空隙的零时长词隔着句末时接后一个词：句末照样断开，字幕句子的 words 从这个词起（ElevenLabs 导入的 `video.` + `A`）', () => {
    // 真实样本：Scribe 把句首的「A」解成 4.96–4.96，紧接着「motion」也从 4.96 开始；导入的转写没有句子（sentences 为 null）。
    const scribe: Array<[string, number, number]> = [
      ['Hi!', 0.3, 0.8], ["I'm", 0.8, 1], ['Jimmy!', 1, 1.565], ['Today', 1.69, 2.39], ["I'll", 2.39, 2.59], ['show', 2.59, 2.79],
      ['you', 2.79, 2.99], ['how', 2.99, 3.09], ['to', 3.09, 3.19], ['make', 3.19, 3.59], ['a', 3.59, 3.59], ['motion', 3.59, 4.19],
      ['video.', 4.19, 4.59], ['A', 4.96, 4.96], ['motion', 4.96, 5.46], ['video', 5.46, 5.86], ['is', 5.86, 6.06], ['made', 6.06, 6.26],
      ['up', 6.26, 6.46], ['of', 6.46, 6.86], ['shapes,', 6.86, 7.66], ['words', 7.66, 8.26], ['and', 8.26, 8.46], ['pictures', 8.46, 8.96],
      ['that', 8.96, 9.16], ['move.', 9.16, 9.455],
    ];
    const read = readSpeechWords(speechBody(scribe.map(([text, start, end], i): W => [`e${i + 1}`, start, end, text])))!;
    // 句中的「a」照旧接前一个词；句首的「A」接到后一个词上，记下它的 ID。
    expect(read.words.filter((w) => w.text.includes(' ')).map((w) => [w.id, w.text, w.lead])).toEqual([
      ['e10', 'make a', undefined],
      ['e15', 'A motion', 'e14'],
    ]);
    const cues = deriveCues(read.words);
    expect(texts(cues)).toEqual([
      'Hi!',
      "I'm Jimmy!",
      "Today I'll show you how to make a motion video.",
      'A motion video is made up of shapes,',
      'words and pictures that move.',
    ]);
    // 句末标点只出现在一条的末尾：没有一条跨过句子的边界。
    for (const cue of cues) expect(/[.!?]\s/.test(cue.text), cue.text).toBe(false);
    const body = captionBody(cues, read.speakers);
    expect((body.cues as Array<{ id: string; words: unknown }>)[3]).toMatchObject({ id: 'q-e15', words: { first: 'e14', last: 'e21' } });
  });

  it('存了句子时，零时长的句首词（标了段首）接后一个词：段首跟着挪过去，前一句没有句末标点也不并进去', () => {
    const body = speechBody(
      [
        ['w1', 0, 0.4, 'so'],
        ['w2', 0.4, 0.8, 'yeah'],
        ['w3', 1, 1, 'and'],
        ['w4', 1, 1.4, 'then'],
        ['w5', 1.4, 1.8, 'more.'],
      ],
      {
        sentences: [
          { id: 's1', first: 'w1', last: 'w2' },
          { id: 's2', first: 'w3', last: 'w5', paragraphStart: true },
        ],
      },
    );
    const read = readSpeechWords(body)!;
    expect(read.words.map((w) => [w.id, w.text, w.sentenceId, w.paragraphStart, w.lead])).toEqual([
      ['w1', 'so', 's1', false, undefined],
      ['w2', 'yeah', 's1', false, undefined],
      ['w4', 'and then', 's2', true, 'w3'],
      ['w5', 'more.', 's2', false, undefined],
    ]);
    expect(deriveCues(read.words).map((cue) => [cue.text, cue.wordIds])).toEqual([
      ['so yeah', ['w1', 'w2']],
      ['and then more.', ['w3', 'w4', 'w5']],
    ]);
  });

  it('零时长的词不丢：后面有空隙就占一小段（至多 0.08 秒），整句进同一条字幕', () => {
    // 真实样本：对齐器把「ask—you」的起止解到同一格，后面有 0.24 秒的空隙。
    const read = readSpeechWords(
      speechBody([
        ['w1', 14.716, 14.956, 'just'],
        ['w2', 14.956, 14.956, 'ask—you'],
        ['w3', 15.196, 15.436, 'know,'],
      ]),
    )!;
    expect(read.words.map((w) => [w.id, w.text])).toEqual([
      ['w1', 'just'],
      ['w2', 'ask—you'],
      ['w3', 'know,'],
    ]);
    expect(read.words[1]!.start).toBeCloseTo(14.956);
    expect(read.words[1]!.end).toBeCloseTo(15.036);
    const cues = deriveCues(read.words);
    expect(cues.map((cue) => [cue.text, cue.wordIds])).toEqual([['just ask—you know,', ['w1', 'w2', 'w3']]]);
    const body = captionBody(cues, read.speakers);
    expect(body.cues).toEqual([{ id: 'q-w1', start: 14716, end: 15436, text: 'just ask—you know,', words: { first: 'w1', last: 'w3' } }]);
  });

  it('带点的数字后面的句点是句末：「Fable 5.2.」和下一句不进同一条', () => {
    const words = ['And', 'earlier', 'this', 'week,', 'we', 'also', 'launched', 'Fable', '5.2.', 'And', 'these', 'models'];
    const read = readSpeechWords(speechBody(words.map((text, i): W => [`w${i}`, i * 0.25, i * 0.25 + 0.25, text])))!;
    const texts = deriveCues(read.words).map((cue) => cue.text);
    expect(texts.some((text) => /5\.2\. And/.test(text)), texts.join('|')).toBe(false);
    expect(texts.some((text) => text.endsWith('Fable 5.2.')), texts.join('|')).toBe(true);
  });

  it('没有空隙的零时长词把文字并进相邻的词（前面有词接前面，没有就接后面）；隐藏的词不进字幕，但它的时间照样算空隙的边界', () => {
    const read = readSpeechWords(
      speechBody([
        ['w1', 1, 1, 'to'],
        ['w2', 1, 1.3, 'be'],
        ['w3', 1.3, 1.3, 'frank,'],
        ['w4', 1.3, 1.5, 'um', undefined, { hidden: true }],
        ['w5', 1.5, 1.8, 'yes.'],
        ['w6', 1.8, 1.8, 'Bye.'],
      ]),
    )!;
    expect(read.words.map((w) => [w.id, w.text, w.start, w.end])).toEqual([
      ['w2', 'to be frank,', 1, 1.3],
      ['w5', 'yes.', 1.5, 1.8],
      ['w6', 'Bye.', 1.8, 1.88],
    ]);
    expect(deriveCues(read.words).map((cue) => cue.text)).toEqual(['to be frank,', 'yes.', 'Bye.']);
  });

  it('隐藏的、空白的词不进字幕；不是转写正文返回 null', () => {
    const read = readSpeechWords(
      speechBody([
        ['w1', 0, 0.5, 'Hello'],
        ['w2', 0.5, 0.7, ' '],
        ['w3', 0.7, 1, 'world.', undefined, { hidden: true }],
      ]),
    )!;
    expect(read.words.map((w) => w.id)).toEqual(['w1']);
    expect(readSpeechWords({ schema: 'baocut.caption/1', cues: [] })).toBeNull();
  });

  it('溢出余量比词还短时照样按宽度断（中文一个字一个词）', () => {
    const list = [...'我们今天来讲一讲这个很有名的模型就是它修程序崩溃的问题'].map((char, i): W => [`w${i}`, i * 0.2, i * 0.2 + 0.2, char]);
    const cues = deriveCues(readSpeechWords(speechBody(list))!.words, { ...CUE_PARAMS, overflowSlack: 0 });
    expect(cues[0]!.text).toBe('我们今天来讲一讲这个很有名的模型就是它修程');
  });
});
