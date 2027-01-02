import { describe, expect, it } from 'vitest';
import {
  PACK_BYTES,
  briefLines,
  lookReason,
  mergeTerms,
  parseAnswer,
  parseTerms,
  piecesOf,
  readTranslation,
  sentenceLine,
  sentenceLines,
  shrinkProblem,
  takePack,
  type PackSentence,
} from './translation-pack.ts';

/** 翻译包的文字格式（智能体自译对齐设计 §4.9）：排包、读答案、分片标记与块草稿。 */

const sentence = (number: number, pieces: string[], extra: Partial<PackSentence> = {}): PackSentence => ({
  number,
  text: pieces.join(' '),
  speaker: null,
  budget: null,
  pieces,
  ...extra,
});

const two = sentence(2, ['So what we ended up doing was', 'letting the model check it first.']);

describe('排包', () => {
  it('分片提示变成片；没有提示或提示是空片时整句一片', () => {
    expect(piecesOf('a b c d', 'a b ¦ c d')).toEqual(['a b', 'c d']);
    expect(piecesOf('a b', undefined)).toEqual(['a b']);
    expect(piecesOf('a b', 'a b ¦ ')).toEqual(['a b']);
  });

  it('一行一句，长句带预算，短句不带', () => {
    expect(sentenceLine(sentence(3, ['Hello there.'], { budget: 6 }))).toBe('3 Hello there.');
    expect(sentenceLine({ ...two, budget: 30 })).toBe('2 [30] So what we ended up doing was ¦ letting the model check it first.');
  });

  it('几个人说话时换人才写名字', () => {
    const lines = [sentence(1, ['Hi.'], { speaker: 'Ann' }), sentence(2, ['Hey.'], { speaker: 'Ann' }), sentence(3, ['Yo.'], { speaker: 'Bob' })];
    expect(sentenceLines(lines, true)).toEqual(['(Ann)', '1 Hi.', '2 Hey.', '(Bob)', '3 Yo.']);
    expect(sentenceLines(lines, false)).toEqual(['1 Hi.', '2 Hey.', '3 Yo.']);
  });

  it('一包不超过字节上限，但至少一句', () => {
    const many = Array.from({ length: 400 }, (_, i) => sentence(i + 1, ['x'.repeat(100)]));
    const pack = takePack(many);
    expect(Buffer.byteLength(pack.map(sentenceLine).join('\n'))).toBeLessThanOrEqual(PACK_BYTES);
    expect(pack.length).toBeGreaterThan(80);
    expect(takePack([sentence(1, ['y'.repeat(PACK_BYTES * 2)])])).toHaveLength(1);
  });

  it('只列这一包里出现的术语', () => {
    const brief = { summary: 'A talk\nabout evals.', terms: [], notes: 'casual' };
    const terms = [
      { source: 'model', target: '模型' },
      { source: 'token', target: 'token' },
    ];
    expect(briefLines(brief, terms, [two])).toEqual(['#summary A talk about evals.', '#note casual', '#term model = 模型']);
  });
});

describe('术语', () => {
  it('一行一条，也认分号与箭头；认不出的报出来', () => {
    expect(parseTerms('Claude Code = Claude Code; eval → 评测\n- token=token\nnonsense')).toEqual({
      terms: [
        { source: 'Claude Code', target: 'Claude Code' },
        { source: 'eval', target: '评测' },
        { source: 'token', target: 'token' },
      ],
      bad: ['nonsense'],
    });
  });

  it('同一个原文写法只留最先给的', () => {
    expect(mergeTerms([{ source: 'Eval', target: '评测' }], [{ source: 'eval', target: '评估' }, { source: 'run', target: '运行' }])).toEqual([
      { source: 'Eval', target: '评测' },
      { source: 'run', target: '运行' },
    ]);
  });
});

describe('读答案', () => {
  it('认编号行与 # 行，跳过围栏、空行与说话人行，认不出的留着', () => {
    const answer = parseAnswer(
      ['```', '#summary 一段访谈。', '#term eval = 评测', '@note: 口语', '', '(Ann)', '1 大家好。', '2. 第二句', '3 [30] 第三句', '4：第四句', '5、第五句', '顺便说一句', '```'].join('\n'),
    );
    expect([...answer.lines]).toEqual([
      [1, '大家好。'],
      [2, '第二句'],
      [3, '第三句'],
      [4, '第四句'],
      [5, '第五句'],
    ]);
    expect(answer).toMatchObject({ summary: '一段访谈。', notes: '口语', terms: [{ source: 'eval', target: '评测' }] });
    expect(answer.unread).toEqual(['顺便说一句']);
  });

  it('编号后面的 ! 是确认；后来又写了一次没带的以后一次为准', () => {
    const answer = parseAnswer('7! 短。\n8! 短。\n8 长一点。\n9 好！');
    expect([...answer.lines]).toEqual([
      [7, '短。'],
      [8, '长一点。'],
      [9, '好！'],
    ]);
    expect([...answer.confirmed]).toEqual([7]);
  });

  it('译文以数字开头时不吃掉它', () => {
    expect([...parseAnswer('7 90% 的时间\n8 3.5 万人').lines]).toEqual([
      [7, '90% 的时间'],
      [8, '3.5 万人'],
    ]);
  });
});

describe('一句译文', () => {
  const read = (source: PackSentence, text: string, to = 'zh-Hans') => readTranslation(source, text, to);

  it('没有分片的句子原样收下', () => {
    expect(read(sentence(1, ['Hello.']), '你好。')).toEqual({ text: '你好。', draft: null, finer: null });
  });

  it('分片数对上时拼出块草稿，块正文连起来就是整句', () => {
    expect(read(two, '我们最后的做法是，｜先让模型检查一遍。')).toEqual({
      text: '我们最后的做法是，先让模型检查一遍。',
      draft: '|So what we ended up doing was|我们最后的做法是，|letting the model check it first\\.|先让模型检查一遍。',
      finer: null,
    });
  });

  it('半角标记正好对得上时也认', () => {
    expect(read(two, '我们最后的做法是，| 先让模型检查一遍。')).toMatchObject({ text: '我们最后的做法是，先让模型检查一遍。' });
  });

  it('＿ 的片并进前一块；开头的并进后一块', () => {
    const three = sentence(1, ['a', 'b', 'c']);
    expect(read(three, '甲｜＿｜丙')).toMatchObject({ text: '甲丙', draft: '|a b|甲|c|丙' });
    expect(read(three, '＿｜乙｜丙')).toMatchObject({ text: '乙丙', draft: '|a b|乙|c|丙' });
    // 全并成一块：就是整句，不用草稿。
    expect(read(three, '甲｜＿｜＿')).toMatchObject({ text: '甲', draft: null });
  });

  it('接缝补空格：西文词之间，中文里的中西文之间；日文不补', () => {
    const pair = sentence(1, ['x', 'y']);
    expect(read(pair, 'weak,｜I think', 'en')).toMatchObject({ text: 'weak, I think', draft: '|x|weak, |y|I think' });
    expect(read(pair, '我们用｜Claude 来做')).toMatchObject({ text: '我们用 Claude 来做' });
    expect(read(pair, '私たちは｜Claude を使う', 'ja')).toMatchObject({ text: '私たちはClaude を使う' });
    expect(read(pair, '우리는｜모델을 쓴다', 'ko')).toMatchObject({ text: '우리는 모델을 쓴다' });
  });

  it('没分片：放得进一条的收下，放不下的说要几个标记', () => {
    expect(read(two, '先让模型检查一遍。')).toMatchObject({ text: '先让模型检查一遍。', draft: null });
    expect(read(two, '我们最后想出来的做法其实就是先让模型自己从头到尾检查一遍。')).toEqual({
      problem: 'the source has 2 parts, so the translation needs 1 ｜ mark (＿ for a merged part)',
    });
  });

  it('片数不对、空片、空译文都退回', () => {
    expect(read(two, '一｜二｜三')).toEqual({ problem: 'the source has 2 parts but the translation has 3' });
    expect(read(two, '一｜')).toMatchObject({ problem: expect.stringContaining('is empty') });
    expect(read(two, '＿｜＿')).toEqual({ problem: 'the translation is empty' });
  });
});

describe('按标点与停顿细分', () => {
  /** 一个词 0.4 秒，写了 `gap` 的词前面停这么久。 */
  const timed = (pieces: string[], gaps: Record<number, number> = {}): PackSentence => {
    let at = 0;
    const words = pieces.flatMap((piece) => piece.split(' ')).map((text, i) => {
      const start = at + (gaps[i] ?? 0);
      at = start + 0.4;
      return { text, start, end: at };
    });
    return sentence(1, pieces, { words });
  };
  const finer = (source: PackSentence, text: string, to = 'zh-Hans') => {
    const read = readTranslation(source, text, to);
    return 'problem' in read ? read : read.finer;
  };

  it('一行放得下、没有标记的句子：两边都在逗号处断开时分成两块', () => {
    expect(finer(timed(['Someone asked for it, and we made the cut.']), '有人提了要求，我们就剪了。')).toBe(
      '|Someone asked for it,|有人提了要求，|and we made the cut\\.|我们就剪了。',
    );
  });

  it('原文没有标点时认停顿；离得太远的、没有停顿的不分', () => {
    const pause = { 4: 0.5 };
    expect(finer(timed(['we tried it twice then we gave up'], pause), '我们试了两次，然后放弃了。')).toBe('|we tried it twice|我们试了两次，|then we gave up|然后放弃了。');
    expect(finer(timed(['we tried it twice then we gave up']), '我们试了两次，然后放弃了。')).toBeNull();
    expect(finer(timed(['so, we tried it twice then we gave up at last']), '我们试了两次以后终于还是放弃了，对。')).toBeNull();
  });

  it('模型标的块留着，只在块里面再分；引的原文照整句截', () => {
    expect(finer(timed(['We wrote it down, all of it,', 'and then we shipped.']), '我们写下来，全写了，｜然后就发布了。')).toBe(
      '|We wrote it down,|我们写下来，|all of it,|全写了，|and then we shipped\\.|然后就发布了。',
    );
    // 中文一字一词，词之间没有空格。
    const chars = [...'先试一次，不行再说。'];
    const words = chars.flatMap((text, i) => (/[，。]/.test(text) ? [] : [{ text: text + (/[，。]/.exec(chars[i + 1] ?? '')?.[0] ?? ''), start: i * 0.2, end: i * 0.2 + 0.2 }]));
    expect(finer(sentence(1, [chars.join('')], { words }), 'Try it once, and if it fails we talk.', 'en')).toBe('|先试一次，|Try it once, |不行再说。|and if it fails we talk\\.'.replace('\\.', '.'));
  });

  it('数字里的点与逗号不是断点；词与分片对不上时不分', () => {
    expect(finer(timed(['It is 3.5 percent, or 1,200 people.']), '是 3.5%，也就是 1,200 人。')).toBe('|It is 3\\.5 percent,|是 3.5%，|or 1,200 people\\.|也就是 1,200 人。');
    expect(finer({ ...timed(['one, two']), pieces: ['one, three'] }, '一，二')).toBeNull();
  });

  it('合并过的词（后一个是空串）不影响', () => {
    const source = timed(['We opened OpenAI, and it worked.']);
    const words = source.words!.flatMap((word, i) => (i === 2 ? [word, { text: '', start: word.end, end: word.end }] : [word]));
    expect(finer({ ...source, words }, '我们打开 OpenAI，它能用。')).toBe('|We opened OpenAI,|我们打开 OpenAI，|and it worked\\.|它能用。');
  });
});

describe('换掉已有的译文', () => {
  it('短了一大截时退回，说明怎么确认；略短、更长、原来就很短的照收', () => {
    const stored = '我记得还写了一大份文档，意思是咱们干吧，来一次大跃进。';
    expect(shrinkProblem(47, stored, '咱们干吧，来一次大飞跃。')).toContain(`"${stored}"`);
    expect(shrinkProblem(47, stored, '咱们干吧，来一次大飞跃。')).toMatch(/write the number as 47!$/);
    expect(shrinkProblem(42, '你一失手，我们就输了。', '你砸了就全输。')).toBeNull();
    expect(shrinkProblem(33, '你骗到我了！', '你把我也招来了！')).toBeNull();
    expect(shrinkProblem(4, '谢谢各位。', '谢。')).toBeNull();
  });
});

describe('写进去之后要看的', () => {
  const source = sentence(1, ['The eval harness runs every night.'], { budget: 12 });
  it('术语没照用、宽出预算、照抄原文', () => {
    expect(lookReason(source, '评测框架每晚都跑。', [{ source: 'eval', target: '评测' }])).toBeNull();
    expect(lookReason(source, '评估框架每晚都跑。', [{ source: 'eval', target: '评测' }])).toBe('term "eval" should read "评测"');
    expect(lookReason(source, '这套用来做评测的框架每天晚上都会自动地跑上一遍。', [])).toBe('long for its time: 24 wide, budget 12');
    // 一条放得下的不提醒：逼着缩短会丢意思。
    expect(lookReason(sentence(1, ['You are watching it.'], { budget: 6 }), '你现在看到的，就是这一版。', [])).toBeNull();
    expect(lookReason(sentence(1, ['one two three four']), 'one two three four', [])).toBe('same as the source');
  });
});
