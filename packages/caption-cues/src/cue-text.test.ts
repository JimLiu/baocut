import { describe, expect, it } from 'vitest';
import { clauseEndChar, countSentences, displayWidth, joinWords, sentenceEnd } from './cue-text.ts';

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
