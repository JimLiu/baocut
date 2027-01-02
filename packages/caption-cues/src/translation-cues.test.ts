import { describe, expect, it } from 'vitest';
import { captionBody } from './caption-body.ts';
import { displayWidth } from './cue-text.ts';
import { CUE_PARAMS, readSpeechWords } from './speech-words.ts';
import { cueOfUnit, retextCaption, translationCues, workerUnitCues, type CueTranslationUnit } from './translation-cues.ts';

const speechBody = {
  schema: 'baocut.speech/1',
  timescale: 1000,
  sentences: null,
  speakers: [{ id: 'A', name: '主持人' }],
  words: [
    { id: 'w1', start: 0, end: 500, text: '今天', speaker: 'A' },
    { id: 'w2', start: 500, end: 1000, text: '很好。', speaker: 'A' },
    { id: 'w3', start: 2000, end: 2600, text: '我们', speaker: 'A' },
    { id: 'w4', start: 2600, end: 3000, text: '开始。', speaker: 'A' },
  ],
};
const speech = readSpeechWords(speechBody)!;

function unit(id: string, words: string[], text: string, extra: Partial<CueTranslationUnit> = {}): CueTranslationUnit {
  return { id, naturalText: text, alignment: { sourceWordIds: words }, status: 'draft', ...extra };
}

describe('译文 → 字幕条', () => {
  it('时间取原句成员词的时间（素材时钟）；过期与空的单元不出字幕', () => {
    const cues = translationCues(speech, [
      unit('t-s-w1', ['w1', 'w2'], 'It is fine today.'),
      unit('t-s-w3', ['w3', 'w4'], "Let's begin."),
      unit('t-s-x', ['w1'], 'stale', { status: 'stale' }),
      unit('t-s-y', ['w3'], '  '),
    ]);
    expect(cues.map((c) => [c.id, c.text, c.start, c.end, c.speaker])).toEqual([
      ['q-t-s-w1', 'It is fine today.', 0, 1, 'A'],
      ['q-t-s-w3', "Let's begin.", 2, 3, 'A'],
    ]);
  });

  it('改写的显示文本优先；没有对齐、一个词也找不到的单元不出', () => {
    const cues = translationCues(speech, [
      unit('t-s-w1', ['w1', 'w2'], 'It is fine today.', { displayRewrite: { text: 'Fine today.' } }),
      unit('t-s-w3', ['w3', 'w4'], "Let's begin.", { alignment: null }),
      unit('t-s-z', ['nope'], 'Gone.'),
    ]);
    expect(cues.map((c) => [c.id, c.text])).toEqual([['q-t-s-w1', 'Fine today.']]);
  });

  it('读不完又没有人说话时多停一会儿：停到读得完为止，不碰下一个词，也不超过一秒', () => {
    const at = (gap: number) =>
      readSpeechWords({
        ...speechBody,
        words: [
          { id: 'w1', start: 0, end: 500, text: 'New', speaker: 'A' },
          { id: 'w2', start: 500, end: 1000, text: 'Claudes.', speaker: 'A' },
          // 没译的一句也算有人在说话。
          { id: 'w3', start: 1000 + gap, end: 1600 + gap, text: 'Right.', speaker: 'B' },
        ],
      })!;
    const end = (gap: number, text: string) => translationCues(at(gap), [unit('t-s-w1', ['w1', 'w2'], text)])[0]!.end;
    // 13 个全角字宽 26，要 26 / 17 秒。
    expect(end(5000, '我们造出新模型时就会这样。')).toBeCloseTo(26 / 17, 5);
    expect(end(200, '我们造出新模型时就会这样。')).toBeCloseTo(1.2, 5);
    expect(end(0, '我们造出新模型时就会这样。')).toBe(1);
    expect(end(5000, '我们每次造出一个新的模型时这里就会发生这样的怪事。')).toBe(2);
    // 读得完的不动。
    expect(end(5000, '新模型。')).toBe(1);
  });

  it('一句拆成几条时，前面的条不伸到后一条里', () => {
    const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], '今天的天气真的是非常非常好，我们大家一起出门去海边散步吧。')]);
    expect(cues.length).toBeGreaterThan(1);
    cues.slice(1).forEach((cue, i) => expect(cues[i]!.end).toBeLessThanOrEqual(cue.start));
    // 后面 1 秒没人说话，下一个词从 2 秒起。
    expect(cues.at(-1)!.end).toBeGreaterThan(1);
    expect(cues.at(-1)!.end).toBeLessThanOrEqual(2);
  });

  it('有块对齐的单元：断行照旧，每条的起止按块取（智能体自译对齐设计 §4.6）；片的字数对不上时照旧插值', () => {
    const first = 'This translated clause is long enough,';
    const second = 'and this second clause follows it later.';
    const text = `${first} ${second}`;
    const chars = (value: string) => [...value.replace(/\s+/g, '')].length;
    const timing = new Map([
      [
        't-s-w1',
        [
          { chars: chars(first), start: 0, end: 0.3 },
          { chars: chars(second), start: 0.6, end: 1 },
        ],
      ],
    ]);
    const blocks = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)], CUE_PARAMS, timing);
    expect(blocks.map((c) => [c.text, c.start, c.end])).toEqual([
      [first, 0, 0.3],
      // 说完之后 1 秒没人说话，读不完的停到下一个词（2 秒）为止。
      [second, 0.6, 2],
    ]);
    const linear = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)]);
    expect(linear.map((c) => c.text)).toEqual([first, second]);
    expect(linear[0]!.end).toBeGreaterThan(0.4);
    const stale = new Map([['t-s-w1', [{ chars: 3, start: 0, end: 0.3 }, { chars: 3, start: 0.6, end: 1 }]]]);
    expect(translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)], CUE_PARAMS, stale)).toEqual(linear);
  });

  it('长译文按显示宽度切成几条，时间按宽度插值，不跨到下一句', () => {
    const long = 'This is a rather long translated sentence, which certainly needs to wrap onto more than one caption line.';
    const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], long)]);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues[0]!.id).toBe('q-t-s-w1');
    expect(cues.slice(1).every((c) => /^q-t-s-w1~\d+$/.test(c.id))).toBe(true);
    expect(cues[0]!.start).toBe(0);
    expect(cues.at(-1)!.end).toBe(2);
    expect(cues.map((c) => c.text).join(' ')).toBe(long);
  });

  it('中日韩的译文在全角标点后断开，按全角宽度计；拼回去与原文相同', () => {
    for (const text of [
      '今天天气非常好，我们一起去公园散步吧，然后在湖边的小餐馆里吃一顿简单的午饭，下午再慢慢走回家休息。',
      '今日はとても良い天気なので、みんなで公園を散歩して、湖のそばの小さなお店で昼ごはんを食べましょう。',
      '오늘은 날씨가 아주 좋아서 우리 모두 함께 공원을 산책하고 호숫가의 작은 식당에서 점심을 먹읍시다.',
    ]) {
      const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)]);
      expect(cues.length).toBeGreaterThan(1);
      expect(cues.every((c) => c.start >= 0 && c.start < 1 && c.end <= 2 && c.start < c.end)).toBe(true);
      expect(cues.every((c) => displayWidth(c.text) <= CUE_PARAMS.maxChars + CUE_PARAMS.overflowSlack)).toBe(true);
      expect(cues.map((c) => c.text).join(text.includes(' ') ? ' ' : '')).toBe(text);
    }
  });

  it('译文自己写的空格留着：中西文之间、数字与量词之间', () => {
    for (const text of ['我们先看看过去的 PR 里有什么', '于 3 月 10 日开始用 GPT-4o 写代码', '他说“用 BaoCut 剪”就行']) {
      const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)]);
      expect(cues.map((c) => c.text)).toEqual([text]);
    }
    const long = '我们回头看看过去的 PR 里有哪些改动是模型自己写的，然后再决定要不要把 Claude 放进 CI 里';
    const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], long)]);
    expect(cues.length).toBeGreaterThan(1);
    // 每一条都是译文的一段原样文字。
    let at = 0;
    for (const cue of cues) {
      at = long.indexOf(cue.text, at);
      expect(at).toBeGreaterThanOrEqual(0);
      at += cue.text.length;
    }
  });

  it('数字不和量词、单位或范围的另一半分在两条里，写没写空格都一样', () => {
    for (const [text, held] of [
      ['这个团队在过去一年里面一共合并了大概 3 个特别大的改动到主干上', '3 个'],
      ['这个团队在过去一年里面一共合并了大约有3个特别大的改动到主干上', '3个'],
      ['他们给新来的工程师开出的薪水大约是每月 2 到 3 万块钱左右', '2 到 3 万块'],
      ['这家公司去年在这个项目上面一共花掉了差不多 300 万美元的预算', '300 万美'],
      ['The team that runs this project said it would cost $3 million to finish', '$3 million'],
    ] as const) {
      for (const seconds of [1, 9]) {
        const body = { ...speechBody, words: [{ id: 'w1', start: 0, end: seconds * 1000, text: 'x', speaker: 'A' }] };
        const cues = translationCues(readSpeechWords(body)!, [unit('t-s-w1', ['w1'], text)]);
        expect(cues.length).toBeGreaterThan(1);
        expect(cues.some((c) => c.text.includes(held))).toBe(true);
      }
    }
  });

  it('不用空格也没有标点的文字（泰文）按显示宽度硬切', () => {
    const text = 'สวัสดีครับวันนี้อากาศดีมากเราจะไปเที่ยวทะเลด้วยกันแล้วกินข้าวเที่ยงที่ร้านริมหาดก่อนกลับบ้านตอนเย็น';
    const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], text)]);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every((c) => displayWidth(c.text) <= CUE_PARAMS.maxChars + CUE_PARAMS.overflowSlack)).toBe(true);
    expect(cues.map((c) => c.text).join('')).toBe(text);
  });

  it('长译文按 speech-cues 的规矩切成几条，时间按宽度插值，不跨到下一句', () => {
    const long = 'This is a rather long translated sentence, which certainly needs to wrap onto more than one caption line.';
    const cues = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], long)]);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues[0]!.id).toBe('q-t-s-w1');
    expect(cues.slice(1).every((c) => /^q-t-s-w1~\d+$/.test(c.id))).toBe(true);
    expect(cues[0]!.start).toBe(0);
    expect(cues[cues.length - 1]!.end).toBe(2);
    expect(cues.map((c) => c.text).join(' ')).toBe(long);
  });

  it('原句的词按 ID 找（没有词时间的段拆出来的 `w~n` 归到 `w`）；一个词也找不到的单元不出', () => {
    const words = readSpeechWords({
      schema: 'baocut.speech/1',
      timescale: 1000,
      sentences: null,
      words: [{ id: 'g1', start: 1000, end: 9000, text: '没有词时间的一大段话，中间有逗号，后半句在这里。还有下一句，也很长很长很长。', timingQuality: 'missing' }],
    })!;
    expect(words.words.length).toBeGreaterThan(1);
    const ids = ['g1'];
    const cues = translationCues(words, [unit('t-s-a', ids, 'One long paragraph.'), unit('t-s-gone', ['nope'], 'Gone.')]);
    // 8 秒一句：超过一条 7 秒的上限，切成两条。
    expect(cues.every((c) => c.id.startsWith('q-t-s-a'))).toBe(true);
    expect([cues[0]!.start, cues.at(-1)!.end]).toEqual([1, 9]);
    expect(cues.map((c) => c.text).join(' ')).toBe('One long paragraph.');
  });
});

describe('译文切条：成对符号里不切，太短的条并进同一句（中文、英文、日文）', () => {
  /** 十个词均匀铺满 `seconds` 秒的原文；对齐到全部十个词的单元，时间就是 [0, seconds]。 */
  const even = (seconds: number) =>
    readSpeechWords({
      ...speechBody,
      words: Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, start: i * seconds * 100, end: (i + 1) * seconds * 100, text: 'x', speaker: 'A' })),
    })!;
  const all = Array.from({ length: 10 }, (_, i) => `e${i}`);
  const cut = (seconds: number, text: string) => translationCues(even(seconds), [unit('t-s-e0', all, text)]);
  const longEnough = (cue: { start: number; end: number }) => cue.end - cue.start >= CUE_PARAMS.minCueDisplaySec - 1e-9;
  const fits = (cue: { text: string }) => displayWidth(cue.text) <= CUE_PARAMS.maxChars + CUE_PARAMS.overflowSlack;

  it('放得进一行的书名号、引号整段留在一条里（中文《》、日文『』、英文弯引号与直引号）；每条不短于 1 秒，拼回去与原文相同', () => {
    for (const [seconds, text, span] of [
      [3, '他认为狄更斯的小说《大卫·科波菲尔》不过是业余作者的粗劣之作，毫无价值。', '《大卫·科波菲尔》'],
      [6, 'ウルフは日記に、ディケンズの『デイヴィッド・コパフィールド』は素人の下手な作品にすぎないと書いた。', '『デイヴィッド・コパフィールド』'],
      [4, 'Woolf’s essay says the novel ‘David Copperfield’ is the clumsy work of an amateur.', '‘David Copperfield’'],
      [6, 'Woolf wrote in her diary that "David Copperfield" was merely the clumsy work of an amateur.', '"David Copperfield"'],
    ] as const) {
      const cues = cut(seconds, text);
      const shown = cues.map((c) => c.text).join('|');
      expect(cues.length, shown).toBeGreaterThan(1);
      expect(cues.some((c) => c.text.includes(span)), shown).toBe(true);
      expect(cues.every(longEnough), shown).toBe(true);
      expect(cues.every(fits), shown).toBe(true);
      expect(cues.map((c) => c.text).join(/[a-z]/i.test(text) ? ' ' : '')).toBe(text);
    }
  });

  it('撇号不当引号：弯撇号（Woolf’s）与直撇号切在同样的地方', () => {
    const curly = cut(6, 'It’s Woolf’s view that Dickens’s novel isn’t worth a reader’s time, and she’s blunt about it.');
    const straight = cut(6, "It's Woolf's view that Dickens's novel isn't worth a reader's time, and she's blunt about it.");
    expect(curly.length).toBeGreaterThan(1);
    expect(curly.map((c) => c.text.replaceAll('’', "'"))).toEqual(straight.map((c) => c.text));
  });

  it('太短的问句并进同一句的下一条（「绞刑架？」可以用满溢出余量）；并不进去时从下一条挪词过来', () => {
    const gallows = '绞刑架？那是一种在大庭广众之下把人处死的可怕刑具。';
    expect(displayWidth(gallows)).toBe(CUE_PARAMS.maxChars + CUE_PARAMS.overflowSlack);
    expect(cut(3, gallows).map((c) => [c.text, c.start, c.end])).toEqual([[gallows, 0, 3]]);
    expect(cut(3, 'Gallows? It is a terrible device for killing people in public.').map((c) => c.text)).toEqual([
      'Gallows? It is a terrible',
      'device for killing people in public.',
    ]);
    const ja = cut(3, '絞首台？それは大勢の前で人を処刑するための恐ろしい道具だ。');
    expect(ja.length).toBe(2);
    expect(ja[0]!.text.startsWith('絞首台？そ')).toBe(true);
    expect(ja.every(longEnough) && ja.every(fits)).toBe(true);
    expect(ja[0]!.start).toBe(0);
    // 最后一条读不完，后面没有词了：多停到读得完。
    expect(ja.at(-1)!.end).toBeCloseTo(3.185, 3);
  });

  it('整段宽过一行的引号照样在里面切', () => {
    const text = '她说：「这部小说写得像一个业余作者匆匆忙忙拼凑出来的粗劣之作，毫无价值，根本不值得任何人花时间去读」，然后走了。';
    const cues = cut(4, text);
    expect(cues.some((c) => c.text.includes('「') && !c.text.includes('」'))).toBe(true);
    expect(cues.every(fits) && cues.every(longEnough)).toBe(true);
    expect(cues.map((c) => c.text).join('')).toBe(text);
  });

  it('不跨句并：一个单元自己再短也单独成条，各句的时间范围不变', () => {
    const cues = translationCues(even(3), [
      unit('t-s-e0', all.slice(0, 8), 'It is a fine day, so we should all go out for a long walk in the park.'),
      unit('t-s-e8', ['e8'], 'Yes.'),
    ]);
    const of = (id: string) => cues.filter((c) => c.id === `q-${id}` || c.id.startsWith(`q-${id}~`));
    expect(of('t-s-e8').map((c) => [c.text, c.start, c.end])).toEqual([['Yes.', 2.4, 2.7]]);
    expect([of('t-s-e0')[0]!.start, of('t-s-e0').at(-1)!.end]).toEqual([0, 2.4]);
  });
});

describe('改一句译文 → 只换字幕里这一句的几条', () => {
  const units = [unit('t-s-w1', ['w1', 'w2'], 'Fine.'), unit('t-s-w10', ['w3', 'w4'], 'Go.')];
  const body = captionBody(translationCues(speech, units), speech.speakers);

  it('字幕条的归属按边界判：t-s-w1 不吞 t-s-w10', () => {
    expect(cueOfUnit('q-t-s-w1', 't-s-w1')).toBe(true);
    expect(cueOfUnit('q-t-s-w1~3', 't-s-w1')).toBe(true);
    expect(cueOfUnit('q-t-s-w10', 't-s-w1')).toBe(false);
    expect(cueOfUnit('q-t-s-w1-2', 't-s-w1')).toBe(false);
  });

  it('原处换掉，别的条（含手改过的字）不动', () => {
    const edited = { ...body, cues: (body.cues as Array<Record<string, unknown>>).map((c) => (c.id === 'q-t-s-w10' ? { ...c, text: 'Go!!' } : c)) };
    const fresh = translationCues(speech, [unit('t-s-w1', ['w1', 'w2'], 'It is a very fine day today, my friends, a truly lovely one.')]);
    const next = retextCaption(edited, 't-s-w1', fresh, speech.speakers);
    const cues = next.cues as Array<{ id: string; text: string; start: number; end: number }>;
    expect(cues.at(-1)).toMatchObject({ id: 'q-t-s-w10', text: 'Go!!', start: 2000, end: 3000 });
    expect(cues.slice(0, -1).every((c) => c.id.startsWith('q-t-s-w1') && c.end <= 2000)).toBe(true);
    expect(cues.length).toBeGreaterThan(2);
    expect(next.schema).toBe('baocut.caption/1');
  });

  it('改成空的就去掉这一句；原来没有的按时间插进去', () => {
    const removed = retextCaption(body, 't-s-w1', [], speech.speakers);
    expect((removed.cues as Array<{ id: string }>).map((c) => c.id)).toEqual(['q-t-s-w10']);
    const back = retextCaption(removed, 't-s-w1', translationCues(speech, [units[0]!]), speech.speakers);
    expect((back.cues as Array<{ id: string }>).map((c) => c.id)).toEqual(['q-t-s-w1', 'q-t-s-w10']);
  });

  it('Worker 的字幕条按单元取出、换成秒，编号与 workerCaptionBody 相同；字幕正文换回自己的刻度', () => {
    const worker = {
      timescale: 48_000,
      cues: [
        { unitId: 't-s-w1', sentenceId: 's-w1', text: 'It is', start: 0, end: 24_000 },
        { unitId: 't-s-w1', sentenceId: 's-w1', text: 'fine.', start: 24_000, end: 48_000 },
        { unitId: 't-s-w10', sentenceId: 's-w3', text: 'Go.', start: 96_000, end: 144_000 },
      ],
    };
    const fresh = workerUnitCues(worker, 't-s-w1', new Map([['s-w1', 'A']]));
    expect(fresh).toEqual([
      { id: 'q-t-s-w1', start: 0, end: 0.5, text: 'It is', speaker: 'A' },
      { id: 'q-t-s-w1~2', start: 0.5, end: 1, text: 'fine.', speaker: 'A' },
    ]);
    const next = retextCaption(body, 't-s-w1', fresh, speech.speakers);
    expect((next.cues as Array<{ id: string; start: number; end: number }>).map((c) => [c.id, c.start, c.end])).toEqual([
      ['q-t-s-w1', 0, 500],
      ['q-t-s-w1~2', 500, 1000],
      ['q-t-s-w10', 2000, 3000],
    ]);
  });
});
