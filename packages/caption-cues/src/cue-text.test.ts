import { describe, expect, it } from 'vitest';
import { clauseEndChar, countSentences, displayWidth, joinTokens, joinWords, numberUnits, sentenceEnd } from './cue-text.ts';

describe('字符规则（与远端导出一致，谚文空格除外）', () => {
  it('全角字算 2；西文词之间加空格，全角字与标点前不加；前导空格的词原样接', () => {
    expect(displayWidth('ab中文')).toBe(6);
    expect(joinWords(['Hello', ',', 'world'], false)).toBe('Hello, world');
    expect(joinWords(['我', '用', 'BaoCut', '剪', '。'], false)).toBe('我用BaoCut剪。');
    expect(joinWords([' Hello', ' world.'], true)).toBe('Hello world.');
    // 韩文词之间用空格；挨着汉字的不加。
    expect(joinWords(['안녕하세요', '여러분', '.'], false)).toBe('안녕하세요 여러분.');
    expect(joinWords(['한국', 'iPhone', '中文'], false)).toBe('한국 iPhone中文');
  });

  it('原来就有的空格照样加；每个词记着自己在拼出的文字里的位置', () => {
    expect(joinWords(['过去的', 'PR', '里'], false, [], [false, true, true])).toBe('过去的 PR 里');
    expect(joinTokens(['过去的', '', 'PR', '里'], false, [], [false, false, true])).toEqual({
      text: '过去的 PR里',
      spans: [[0, 3], [3, 3], [4, 6], [6, 7]],
    });
    expect(joinTokens([' Hello', '  big ', ' world. '], true)).toEqual({ text: 'Hello big world.', spans: [[0, 5], [6, 9], [10, 16]] });
  });

  it('数字单元：数字连同量词、单位、范围；名字里的数字与单独一个「一」不算', () => {
    const shown = (text: string) => numberUnits(text).map(([from, to]) => text.slice(from, to));
    expect(shown('大概 3 个特别大的')).toEqual(['3 个']);
    expect(shown('每月 2 到 3 万块钱')).toEqual(['2 到 3 万块']);
    expect(shown('三四十个人，第 3 章，百分之 30 的')).toEqual(['三四十个', '第 3 章', '百分之 30']);
    expect(shown('存了 300 万，还有 20K 的')).toEqual(['300 万', '20K']);
    expect(shown('于 3 月 10 日开始')).toEqual(['3 月', '10 日']);
    expect(shown('it takes 3 to 5 days and $3 million')).toEqual(['3 to 5', '3 million']);
    expect(shown('the A320, GPT-4 and Claude 5, from 3 together')).toEqual([]);
    expect(shown('一直这样')).toEqual([]);
  });

  it('句末与从句标点照 cue.rs：缩写、带点的词干不算句末；至多跳过一个右引号', () => {
    expect(sentenceEnd('ready.')).toBe(true);
    expect(sentenceEnd('好。')).toBe(true);
    expect(sentenceEnd('done."')).toBe(true);
    expect(sentenceEnd('2.14')).toBe(false);
    expect(sentenceEnd('agents.md')).toBe(false);
    expect(sentenceEnd('Dr.')).toBe(false);
    expect(sentenceEnd('e.g.')).toBe(false);
    expect(sentenceEnd('hello,')).toBe(false);
    expect(clauseEndChar('hello,')).toBe(',');
    expect(clauseEndChar('wait—')).toBe('—');
    expect(clauseEndChar('said,"')).toBe(',');
    expect(clauseEndChar('plain')).toBeNull();
  });

  it('带点的数字或名字后面的句点是句末（Fable 5.2.）；首字母缩写与省略号不是', () => {
    for (const token of ['5.2.', '3.14.', '1.2.3.', '$3.50.', '3.5%.', '(v5.2).', 'claude.ai.', 'CLAUDE.md.', '报告.pdf.', '5.2."']) {
      expect(sentenceEnd(token), token).toBe(true);
    }
    for (const token of ['5.2', 'U.S.', 'e.g.', 'i.e.', 'Ph.D.', 'a.m.', 'U.S.A.', 'so...', '5.2...', 'Dr.', 'etc.']) {
      expect(sentenceEnd(token), token).toBe(false);
    }
  });
});

describe('句数', () => {
  it('终止标点收住一句；缩写、小数、网址不算；没收尾的最后一段也算一句', () => {
    expect(countSentences(['今天聊设计。再看实现。'])).toBe(2);
    expect(countSentences(['Hello world, this is', 'a test. And more'])).toBe(2);
    expect(countSentences(['Dr. Smith is here.'])).toBe(1);
    expect(countSentences(['Pi is 3.14 exactly.'])).toBe(1);
    expect(countSentences(['e.g. this one.', 'Visit a.com now!'])).toBe(2);
    expect(countSentences(['你好？', '“好的。”'])).toBe(2);
    expect(countSentences(['', '……'])).toBe(0);
    expect(countSentences([])).toBe(0);
  });
});
