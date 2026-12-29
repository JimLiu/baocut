import { describe, expect, it } from 'vitest';
import { deriveCues } from './derive-cues.ts';
import { speechBody, texts, type W } from './fixtures/speech-body.ts';
import { readSpeechWords, type SpeechWord } from './speech-words.ts';

/** 一串词（素材时钟，秒）。 */
function placed(list: W[], extra: Partial<SpeechWord>[] = []): SpeechWord[] {
  return list.map(([id, start, end, text, speaker], i) => ({
    id,
    start,
    end,
    text,
    ...(speaker ? { speaker } : {}),
    paragraphStart: false,
    ...extra[i],
  }));
}

/** 一串词，时间首尾相接（不留停顿）。 */
function contiguous(tokens: string[], step: number, prefix = 'w'): SpeechWord[] {
  return placed(tokens.map((text, i): W => [`${prefix}${i}`, i * step, (i + 1) * step, text]));
}

/** 中文按字切词，标点贴在前一个字上（cue.rs 的夹具这样切）。 */
function cjkTokens(text: string): string[] {
  const tokens: string[] = [];
  for (const char of text) {
    if (/[。，！？、；：]/.test(char) && tokens.length) tokens[tokens.length - 1] += char;
    else tokens.push(char);
  }
  return tokens;
}

describe('切条（cue.rs 的夹具）', () => {
  it('西文行宽正好 42 格', () => {
    const words = placed([
      ['w0', 0, 1, 'abcdefghijklmnopqrst'],
      ['w1', 1, 2, 'abcdefghijklmnopqrstu'],
      ['w2', 2, 3, 'ABCDEFGHIJKLMNOPQRST'],
      ['w3', 3, 4, 'ABCDEFGHIJKLMNOPQRST'],
      ['w4', 4, 5, 'x'],
    ]);
    const cues = deriveCues(words);
    expect(cues.map((cue) => [cue.id, cue.start, cue.end, cue.text])).toEqual([
      ['q-w0', 0, 2, 'abcdefghijklmnopqrst abcdefghijklmnopqrstu'],
      ['q-w2', 2, 4, 'ABCDEFGHIJKLMNOPQRST ABCDEFGHIJKLMNOPQRST'],
      ['q-w4', 4, 5, 'x'],
    ]);
  });

  it('中日韩字算双宽、不加空格：21 个字一条，第 22 个另起', () => {
    const cues = deriveCues(contiguous([...'字幕系统需要在中文字符之间保持自然换行规则稳'], 0.1, 'c'));
    expect(cues.map((cue) => [cue.id, cue.text])).toEqual([
      ['q-c0', '字幕系统需要在中文字符之间保持自然换行规则'],
      ['q-c21', '稳'],
    ]);
    expect(cues[0]!.end).toBeCloseTo(2.1);
  });

  it('短句的句号照样收口，不把下一句吞进来', () => {
    const cues = deriveCues(contiguous('take their job. Maybe they use a new tool.'.split(' '), 0.5));
    expect(texts(cues)).toEqual(['take their job.', 'Maybe they use a new tool.']);
  });

  it('中文句号断开', () => {
    const cues = deriveCues(contiguous(cjkTokens('今天我们来聊一聊这个产品的设计。然后再看看它的实现细节究竟如何。'), 0.2));
    expect(cues).toHaveLength(2);
    expect(cues[0]!.text.endsWith('。')).toBe(true);
  });

  it('说话人切换一定断', () => {
    const cues = deriveCues(
      placed([
        ['w0', 0, 1, '你好', 'A'],
        ['w1', 1, 2, '再见', 'B'],
      ]),
    );
    expect(cues.map((cue) => [cue.text, cue.speaker])).toEqual([
      ['你好', 'A'],
      ['再见', 'B'],
    ]);
  });

  it('从句标点：逗号要行宽满 12，破折号满 6', () => {
    expect(texts(deriveCues(contiguous(['Hello,', 'I', 'am', 'here'], 0.3)))).toEqual(['Hello, I am here']);
    expect(texts(deriveCues(contiguous(['This', 'is', 'a', 'long', 'clause,', 'and', 'more'], 0.3)))).toEqual([
      'This is a long clause,',
      'and more',
    ]);
    expect(texts(deriveCues(contiguous(['wait—', 'no'], 0.3)))).toEqual(['wait— no']);
    expect(texts(deriveCues(contiguous(['Stop', 'it—', 'now'], 0.3)))).toEqual(['Stop it—', 'now']);
  });

  it('停顿：0.6 秒以上且行宽满 20 才断；超过 1 秒一定断（远端的分句规则）', () => {
    const long = placed([
      ['w0', 0, 1, 'abcdefghij'],
      ['w1', 1, 2, 'klmnopqrst'],
      ['w2', 2.7, 3, 'next'],
    ]);
    expect(texts(deriveCues(long))).toEqual(['abcdefghij klmnopqrst', 'next']);
    const short = placed([
      ['w0', 0, 1, 'short'],
      ['w1', 1.7, 2, 'next'],
    ]);
    expect(texts(deriveCues(short))).toEqual(['short next']);
    const gap = placed([
      ['w0', 0, 1, 'Hi'],
      ['w1', 2.5, 3, 'there'],
    ]);
    expect(texts(deriveCues(gap))).toEqual(['Hi', 'there']);
  });

  it('溢出：下一个词收在标点上、总宽不超 50 时收进来', () => {
    const head = 'abcdefghijklmnopqrstuvwxyzabcdefghijklmn'; // 40
    expect(texts(deriveCues(contiguous([head, 'opq,', 'rest'], 0.3)))).toEqual([`${head} opq,`, 'rest']);
    expect(texts(deriveCues(contiguous([head, 'opqr', 'rest'], 0.3)))).toEqual([head, 'opqr rest']);
  });

  it('一条不超过 7 秒（远端导出的上限）', () => {
    const cues = deriveCues(contiguous(Array.from({ length: 10 }, () => 'a'), 1));
    expect(cues.map((cue) => [cue.start, cue.end])).toEqual([
      [0, 7],
      [7, 10],
    ]);
  });

  it('前导空格的词：拼接与行宽按原样', () => {
    const cues = deriveCues(contiguous([' Hello', ' world.', ' Next'], 0.3));
    expect(texts(cues)).toEqual(['Hello world.', 'Next']);
  });
});

describe('切条：成对符号里不切，太短的条并进同一句', () => {
  const even = (tokens: string[], step: number): W[] => tokens.map((text, i) => [`w${i}`, i * step, (i + 1) * step, text]);
  /** 整个词表是一句。 */
  const oneSentence = (list: W[]) => speechBody(list, { sentences: [{ id: 's1', first: list[0]![0], last: list.at(-1)![0] }] });
  const cut = (body: unknown) => deriveCues(readSpeechWords(body)!.words);
  const texts = (body: unknown) => cut(body).map((cue) => cue.text);

  it('再收一个词就超行宽时，书名号、引号从开符号起整段挪进下一条（中文《》、日文「」、英文直引号）；没存句子时一样', () => {
    const zh = even([...'伍尔夫在日记里很不客气地写道狄更斯的《大卫·科波菲尔》不过是业余作者的粗劣之作。'], 0.2);
    expect(texts(oneSentence(zh))).toEqual(['伍尔夫在日记里很不客气地写道狄更斯的', '《大卫·科波菲尔》不过是业余作者的粗劣之作。']);
    expect(texts(speechBody(zh))).toEqual(texts(oneSentence(zh)));
    const ja = even([...'トルストイは日記の中で「絞首台は恐ろしい道具だ」と書いている。'], 0.2);
    expect(texts(oneSentence(ja))).toEqual(['トルストイは日記の中で', '「絞首台は恐ろしい道具だ」と書いている。']);
    // 末尾的「an amateur.」只有 0.7 秒，并回上一条超宽，改成从上一条挪一个词过来。
    const en = even('Woolf wrote in her diary that "David Copperfield" was merely the clumsy work of an amateur.'.split(' '), 0.35);
    expect(texts(oneSentence(en))).toEqual(['Woolf wrote in her diary that', '"David Copperfield" was merely the clumsy', 'work of an amateur.']);
  });

  it('太短的条并不进去时从同一句相邻的一条挪词，两条都不短于 1 秒；并回去超过 7 秒时同样挪词；句子的时间范围不变', () => {
    const zh = even([...'我们今天来讲一讲这个很有名的模型就是它修程序崩溃的问题。'], 0.15);
    expect(cut(oneSentence(zh)).map((cue) => cue.text)).toEqual(['我们今天来讲一讲这个很有名的', '模型就是它修程序崩溃的问题。']);
    const en = even('one two three four five six seven eight.'.split(' '), 0.9);
    expect(cut(oneSentence(en)).map((cue) => [cue.text, cue.start, cue.end])).toEqual([
      ['one two three four', 0, 3.6],
      ['five six seven eight.', 3.6, 7.2],
    ]);
  });

  it('不跨句、不跨说话人并；没存句子的转写不并', () => {
    const list: W[] = [...even('It is a fine day for a walk in the park today.'.split(' '), 0.3), ['y', 3.6, 4, 'Yes.']];
    const body = speechBody(list, { sentences: [{ id: 's1', first: 'w0', last: 'w11' }, { id: 's2', first: 'y', last: 'y' }] });
    expect(cut(body).map((cue) => [cue.text, cue.start, cue.end])).toEqual([
      ['It is a fine day for a walk in the park today.', 0, 3.6],
      ['Yes.', 3.6, 4],
    ]);
    const en = even('one two three four five six seven eight.'.split(' '), 0.9);
    expect(texts(speechBody(en))).toEqual(['one two three four five six seven', 'eight.']);
    const swapped = oneSentence(en.map(([id, start, end, text], i): W => [id, start, end, text, i === 7 ? 'S2' : 'S1']));
    expect(texts(swapped)).toEqual(['one two three four five six seven', 'eight.']);
  });
});
