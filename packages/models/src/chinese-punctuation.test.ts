import { describe, expect, it } from 'vitest';
import { buildAsrResult } from './asr-assembly.ts';
import { fullWidthPunctuation, fullWidthTranscript } from './chinese-punctuation.ts';

/** 中文转写的半角标点换成全角。前两条的样本取自 2026-12-27 在 audio.cpp 0.9.9 上用 Cohere Transcribe 2 实际转写的输出。 */

describe('中文的半角标点', () => {
  it('逗号与问号换成全角，句号与顿号原样', () => {
    expect(fullWidthPunctuation('你今天几点到的?我是三点半到的。真的吗?太好了,我们马上开始吧。')).toBe(
      '你今天几点到的？我是三点半到的。真的吗？太好了，我们马上开始吧。',
    );
  });

  it('英文词、数字、百分号之后接中文的也换；数字、网址与英文词之间的不动', () => {
    expect(fullWidthPunctuation('我们用Python, Java和Go写后端,前端用React,然后部署,版本号是3.5,增长2.14%,你听说过Claude Code吗?官网是claude.com,要不要试试?')).toBe(
      '我们用Python, Java和Go写后端，前端用React，然后部署，版本号是3.5，增长2.14%，你听说过Claude Code吗？官网是claude.com，要不要试试？',
    );
    expect(fullWidthPunctuation('增长到100,000,同比')).toBe('增长到100,000，同比');
    for (const text of ['3:30', '2.14', 'Hello, world', 'Is it 1,000?', 'Yahoo!']) expect(fullWidthPunctuation(text)).toBe(text);
  });

  it('换成全角时去掉后面的空格；书名号、引号旁边的也认', () => {
    expect(fullWidthPunctuation('首先, AI 很快, 其次')).toBe('首先，AI 很快，其次');
    expect(fullWidthPunctuation('读过《三体》,GPT,《流浪地球》')).toBe('读过《三体》，GPT，《流浪地球》');
  });

  it('感叹号、冒号看前面的字；句点要两边都是中文或在结尾，省略号不动', () => {
    expect(fullWidthPunctuation('太好了!时间:3点;地点:北京')).toBe('太好了！时间：3点；地点：北京');
    expect(fullWidthPunctuation('Yahoo!的首页')).toBe('Yahoo!的首页');
    expect(fullWidthPunctuation('你好.世界.')).toBe('你好。世界。');
    expect(fullWidthPunctuation('嗯...然后访问百度.com')).toBe('嗯...然后访问百度.com');
    expect(fullWidthPunctuation('什么?!')).toBe('什么？！');
  });

  it('再做一遍结果不变', () => {
    for (const text of ['你好,世界?', '用Go,然后?!AI?,对', '嗯...好.', '首先, , AI', '已经是全角，对吗？']) {
      const once = fullWidthPunctuation(text);
      expect(fullWidthPunctuation(once)).toBe(once);
    }
  });
});

describe('正文与词一起规范', () => {
  it('词界两侧的字取相邻的词，时间不变；拼成的段与正文一致', () => {
    const text = '谢谢Player,要 100,000,好吗?Yes, OK.';
    const words = ['谢谢', 'Player,', '要', '100,000,', '好', '吗?', 'Yes,', ' OK.'].map((word, i) => ({ start: i * 0.2, end: i * 0.2 + 0.2, text: word }));
    const out = fullWidthTranscript({ text, words });
    expect(out.text).toBe('谢谢Player，要 100,000，好吗？Yes, OK.');
    expect(out.words!.map((w) => w.text)).toEqual(['谢谢', 'Player，', '要', '100,000，', '好', '吗？', 'Yes,', 'OK.']);
    expect(out.words!.map((w) => [w.start, w.end])).toEqual(words.map((w) => [w.start, w.end]));
    const result = buildAsrResult({
      chunks: [{ startSec: 0, endSec: 2, transcript: out }],
      context: { providerId: 'cohere', modelId: 'm', workerVersion: 'v', contentHash: 'sha256:abc', runGeneration: 1, timescale: 1000, language: { mode: 'prefer', tag: null }, offsetSec: 0 },
      decodedSec: 2,
    });
    expect(result.segments.map((s) => s.text)).toEqual(['谢谢Player，要100,000，好吗？', 'Yes, OK.']);
  });

  it('标点自成一个词也认；没有词时只有正文', () => {
    const words = ['你好', ',', 'AI', '?', '!'].map((word, i) => ({ start: i, end: i + 1, text: word }));
    expect(fullWidthTranscript({ text: '你好,AI?!', words }).words!.map((w) => w.text)).toEqual(['你好', '，', 'AI', '?', '!']);
    expect(fullWidthTranscript({ text: '你好,世界' })).toEqual({ text: '你好，世界' });
  });
});
