import { describe, expect, it } from 'vitest';
import { COHERE_TRANSCRIBE_LANGUAGES, SENSEVOICE_LANGUAGES } from './asr-languages.ts';
import { buildAsrResult, joinWords } from './asr-assembly.ts';
import {
  extendShortWords,
  guessTranscriptLanguage,
  parseAudioCppSegments,
  parseAudioCppWords,
  parseTaggedTranscript,
  reconcileWords,
  type AudioCppWord,
} from './audio-cpp-words.ts';
import { validateAsrResult } from './asr-result.ts';

/**
 * audio.cpp 本地转写的词与正文的合并。样本取自 2026-12-08 在 audio.cpp 0.9.8 上用 Cohere Transcribe 2 Nano 实际转写的输出（16 kHz）。
 */

const at = (word: string, start: number, end: number): AudioCppWord => ({ text: word, start: start / 16000, end: end / 16000 });

/** 中文：分词器的片段（「 今」带前导空格，「我们」一片），标点与「疗」「频剪辑」「翻译」「熟」没有词。 */
const ZH_TEXT = '今天我们来聊医疗人工智能在视频剪辑里的应用。首先,自动转写可以帮我们节省大量时间。其次,翻译和配音也越来越成熟了。';
const ZH_WORDS: AudioCppWord[] = [
  [' 今', 0, 2560], ['天', 2560, 7680], ['我们', 7680, 14080], ['来', 14080, 16640], ['聊', 16640, 20480], ['医', 20480, 24320],
  ['人', 28160, 30720], ['工', 30720, 33280], ['智', 33280, 37120], ['能', 37120, 39680], ['在', 39680, 43520], ['视', 43520, 47360],
  ['里', 58880, 61440], ['的', 61440, 62720], ['应', 62720, 66560], ['用', 66560, 70400], ['首', 74240, 78080], ['先', 78080, 84480],
  ['自', 89600, 92160], ['动', 92160, 94720], ['转', 94720, 98560], ['写', 99840, 103680], ['可以', 103680, 107520], ['帮', 110080, 113920],
  ['我们', 113920, 119040], ['节', 119040, 121600], ['省', 121600, 126720], ['大', 126720, 130560], ['量', 130560, 134400],
  ['时', 134400, 138240], ['间', 138240, 143360], ['其', 147200, 151040], ['次', 151040, 154880], ['和', 167680, 170240],
  ['配', 171520, 174080], ['音', 174080, 177920], ['也', 177920, 181760], ['越', 181760, 185600], ['来', 185600, 188160],
  ['越', 188160, 190720], ['成', 190720, 194560], ['了', 198400, 202240],
].map(([w, s, e]) => at(w as string, s as number, e as number));

const EN_TEXT = 'Hello everyone. Today, we are going to talk about local speech recognition.';
const EN_WORDS: AudioCppWord[] = [
  ['Hello', 160, 5760], ['everyone.', 5760, 16000], ['Today,', 19520, 27680], ['we', 30720, 33120], ['are', 33120, 34240],
  ['going', 34240, 39680], ['to', 39680, 41760], ['talk', 41760, 46720], ['about', 46720, 51360], ['local', 51360, 57120],
  ['speech', 57120, 63520], ['recognition.', 63520, 76160],
].map(([w, s, e]) => at(w as string, s as number, e as number));

describe('引擎的词', () => {
  it('样本数按采样率换成秒；形状不对时 null', () => {
    expect(parseAudioCppWords([{ start_sample: 160, end_sample: 5760, word: 'Hello', confidence: 0 }], 16000)).toEqual([
      { start: 0.01, end: 0.36, text: 'Hello' },
    ]);
    expect(parseAudioCppWords([], 16000)).toEqual([]);
    expect(parseAudioCppWords({ words: [] }, 16000)).toBeNull();
    expect(parseAudioCppWords([{ start_sample: 'a', end_sample: 1, word: 'x' }], 16000)).toBeNull();
  });
});

describe('词与正文合并', () => {
  it('英文：逐词对上，全是引擎的时间', () => {
    const words = reconcileWords(EN_TEXT, EN_WORDS, null, 5);
    expect(words.map((w) => w.text)).toEqual(EN_TEXT.split(' '));
    expect(words.every((w) => !w.estimated)).toBe(true);
    expect(words[0]).toEqual({ start: 0.01, end: 0.36, text: 'Hello' });
  });

  it('中文：保留分词器的片段与时间，标点并进前一个词，漏掉的字按空隙插值、标 estimated', () => {
    const words = reconcileWords(ZH_TEXT, ZH_WORDS, 'zh', 13);
    expect(words.map((w) => w.text).join('')).toBe(ZH_TEXT);
    expect(words.filter((w) => w.estimated).map((w) => w.text)).toEqual(['疗', '频', '剪', '辑', '翻', '译', '熟']);
    expect(words.find((w) => w.text === '我们')).toEqual({ start: 0.48, end: 0.88, text: '我们' });
    expect(words.find((w) => w.text === '用。')).toEqual({ start: 66560 / 16000, end: 70400 / 16000, text: '用。' });
    // 「疗」插在「医」与「人」之间的空隙里。
    expect(words.find((w) => w.text === '疗')).toMatchObject({ start: 24320 / 16000, end: 28160 / 16000 });
    // 时间不倒退。
    for (let i = 1; i < words.length; i++) expect(words[i]!.start).toBeGreaterThanOrEqual(words[i - 1]!.end - 1e-9);
  });

  it('空隙太短时连同前一个词一起插值；开头与结尾漏掉的字往外估；对不上的词丢掉', () => {
    const words = reconcileWords('ab cd ef', [at('ab', 0, 1600), at('ef', 1600, 3200)], null, 1);
    expect(words).toEqual([
      expect.objectContaining({ text: 'ab', estimated: true, start: 0 }),
      expect.objectContaining({ text: 'cd', estimated: true, end: 0.1 }),
      { text: 'ef', start: 0.1, end: 0.2 },
    ]);
    const edges = reconcileWords('ab cd ef', [at('cd', 16000, 32000), at('zz', 32000, 33000)], null, 5);
    expect(edges.map((w) => [w.text, w.estimated ?? false])).toEqual([
      ['ab', true],
      ['cd', false],
      ['ef', true],
    ]);
    expect(edges[0]).toMatchObject({ start: 0.6, end: 1 });
    expect(edges[2]).toMatchObject({ start: 2, end: 2.4 });
  });

  it('一个词跨了空格（引擎把一串词并成一个）时按字符长度拆开；一个词也对不上时返回空列表', () => {
    const words = reconcileWords('one two three', [at('one two three', 0, 16000 * 3)], null, 3);
    expect(words.map((w) => [w.text, w.estimated])).toEqual([
      ['one', true],
      ['two', true],
      ['three', true],
    ]);
    expect(reconcileWords('hello', [at('bye', 0, 100)], null, 1)).toEqual([]);
  });

  it('中文里夹的英文：紧挨着的片段并成一个词，拼回文本不多出空格', () => {
    // 2026-12-08 的实测片段：「LiveLively Player」被切成「L」「ive」「L」「ively」「 Play」「er」，「项」没有词。
    const text = '一直自开源项目LiveLively Player。要谢谢他的作者。';
    const pieces = [
      ['一', 1313760, 1317600], ['直', 1317600, 1321440], ['自', 1321440, 1325280], ['开', 1325280, 1331040], ['源', 1331040, 1332960],
      ['目', 1333200, 1336800], ['L', 1336800, 1340640], ['ive', 1342560, 1350240], ['L', 1350240, 1354080], ['ively', 1354080, 1357920],
      [' Play', 1357920, 1365600], ['er', 1365600, 1367520], ['要', 1377120, 1379040], ['谢', 1379040, 1382880], ['谢', 1382880, 1384800],
      ['他', 1384800, 1388640], ['的', 1388640, 1390560], ['作', 1390560, 1394400], ['者', 1394400, 1396320],
    ].map(([w, s, e]) => at(w as string, (s as number) - 1313760, (e as number) - 1313760));
    const words = reconcileWords(text, pieces, 'zh', 6);
    expect(words.map((w) => w.text)).toEqual(['一', '直', '自', '开', '源', '项', '目', 'LiveLively', 'Player。', '要', '谢', '谢', '他', '的', '作', '者。']);
    expect(words.find((w) => w.text === 'LiveLively')).toEqual({ start: (1336800 - 1313760) / 16000, end: (1357920 - 1313760) / 16000, text: 'LiveLively' });
    expect(joinWords(words.map((w) => w.text))).toBe(text);
  });

  it('并起来的段里有漏掉的字时时间取对上的部分，标 estimated；中日文的字与有空格隔开的词不并', () => {
    const words = reconcileWords('用GPT-4o做 demo', [at('用', 0, 1600), at('GPT', 1600, 3200), at('o', 4800, 6400), at('做', 6400, 8000), at('demo', 9600, 12800)], 'zh', 1);
    expect(words).toEqual([
      { start: 0, end: 0.1, text: '用' },
      { start: 0.1, end: 0.4, text: 'GPT-4o', estimated: true },
      { start: 0.4, end: 0.5, text: '做' },
      { start: 0.6, end: 0.8, text: 'demo' },
    ]);
  });

  it('合进结果：中文的引擎词是 provider，补回的字是 estimated，结果通过校验', () => {
    const words = reconcileWords(ZH_TEXT, ZH_WORDS, 'zh', 13);
    const result = buildAsrResult({
      chunks: [{ startSec: 0, endSec: 13, transcript: { text: ZH_TEXT, words, language: 'zh' } }],
      context: {
        providerId: 'local',
        modelId: 'cohere-transcribe-2-nano@audio-cpp-q8',
        workerVersion: 'audiocpp_cli@0.9.8',
        contentHash: 'sha256:abc',
        runGeneration: 1,
        timescale: 1000,
        language: { mode: 'prefer', tag: null },
        offsetSec: 10,
        local: { bundleId: 'cohere-transcribe-2-nano@audio-cpp-q8', family: 'cohere_asr2', revision: 'rev', backend: 'audio-cpp', device: 'metal' },
      },
      decodedSec: 13,
    });
    expect(validateAsrResult(result, { runGeneration: 1 })).toMatchObject({ ok: true });
    const all = result.segments.flatMap((s) => s.words);
    expect(all.filter((w) => w.timingQuality === 'provider')).toHaveLength(42);
    expect(all.filter((w) => w.timingQuality === 'estimated')).toHaveLength(7);
    expect(result.segments[0]!.start).toBe(10_000);
    expect(result.warnings).toEqual([]);
    expect(result.language).toEqual({ tag: 'zh', source: 'detected', confidence: null });
    expect(result.provenance).toEqual({
      provider: 'local',
      bundleId: 'cohere-transcribe-2-nano@audio-cpp-q8',
      models: { asr: { family: 'cohere_asr2', revision: 'rev' } },
      backend: 'audio-cpp',
      device: 'metal',
      workerVersion: 'audiocpp_cli@0.9.8',
      inputHash: 'sha256:abc',
      runGeneration: 1,
    });
  });
});

describe('按文字猜语言', () => {
  const guess = (text: string) => guessTranscriptLanguage(text, COHERE_TRANSCRIBE_LANGUAGES);
  it('文字本身分得清的几种', () => {
    expect(guess(ZH_TEXT)).toBe('zh');
    expect(guess('今日はいい天気ですね。')).toBe('ja');
    expect(guess('오늘 날씨가 좋네요')).toBe('ko');
    expect(guess('مرحبا بكم جميعا')).toBe('ar');
    expect(guess('Καλημέρα σε όλους')).toBe('el');
    expect(guess('Xin chào mọi người, hôm nay chúng ta sẽ nói về nhận dạng giọng nói.')).toBe('vi');
  });

  it('别的拉丁字母语言、空文本与不在表里的语言：null', () => {
    expect(guess(EN_TEXT)).toBeNull();
    expect(guess('Hola a todos, hoy vamos a hablar.')).toBeNull();
    expect(guess('')).toBeNull();
    expect(guess('Привет всем')).toBeNull();
    expect(guessTranscriptLanguage(ZH_TEXT, ['en'])).toBeNull();
  });
});

describe('语音段', () => {
  it('样本数按采样率换成秒，空段不要；形状不对时 null', () => {
    expect(
      parseAudioCppSegments([{ start_sample: 8000, end_sample: 16000, confidence: 1 }, { start_sample: 20000, end_sample: 20000, confidence: 1 }], 16000),
    ).toEqual([{ start: 0.5, end: 1 }]);
    expect(parseAudioCppSegments([], 16000)).toEqual([]);
    expect(parseAudioCppSegments({ segments: [] }, 16000)).toBeNull();
    expect(parseAudioCppSegments([{ start: 0, end: 1 }], 16000)).toBeNull();
  });
});

describe('SenseVoice 的标签', () => {
  const tag = (language: string) => `<|${language}|><|EMO_UNKNOWN|><|Speech|><|withitn|>`;

  it('去掉标签，段与段之间补空格（中日文不补），语言取说得最多的那种', () => {
    expect(parseTaggedTranscript(`${tag('en')}Hello everyone.${tag('en')}Welcome back.`, SENSEVOICE_LANGUAGES)).toEqual({
      text: 'Hello everyone. Welcome back.',
      language: 'en',
    });
    expect(parseTaggedTranscript(`${tag('en')}Hi.${tag('ja')}今日は天気がいいです。${tag('ja')}行きましょう。`, SENSEVOICE_LANGUAGES)).toEqual({
      text: 'Hi.今日は天気がいいです。行きましょう。',
      language: 'ja',
    });
  });

  it('没有标签、标签里没有认得的语言时语言是 null；只有标签时没有文字', () => {
    expect(parseTaggedTranscript('Hello.', SENSEVOICE_LANGUAGES)).toEqual({ text: 'Hello.', language: null });
    expect(parseTaggedTranscript('<|nospeech|><|EMO_UNKNOWN|>x', SENSEVOICE_LANGUAGES)).toEqual({ text: 'x', language: null });
    expect(parseTaggedTranscript(`${tag('zh')}`, SENSEVOICE_LANGUAGES)).toEqual({ text: '', language: null });
  });
});

describe('太短的词', () => {
  const word = (text: string, start: number, end: number): AudioCppWord => ({ text, start, end });
  const spans = (words: readonly AudioCppWord[]) => words.map((w) => [Number(w.start.toFixed(3)), Number(w.end.toFixed(3))]);

  it('往后补到下一个词的起点，最多补 0.3 秒，不越过语音段与音频的结尾；够长的词不动', () => {
    const words = [word('a', 0, 0.06), word('b', 0.2, 0.26), word('c', 1, 1.06), word('d', 1.5, 1.9), word('e', 2.9, 2.96)];
    expect(spans(extendShortWords(words, null, 3))).toEqual([[0, 0.2], [0.2, 0.56], [1, 1.36], [1.5, 1.9], [2.9, 3]]);
    expect(spans(extendShortWords(words, [{ start: 0, end: 0.4 }, { start: 0.9, end: 2 }], 3)).slice(0, 3)).toEqual([[0, 0.2], [0.2, 0.4], [1, 1.36]]);
  });
});
