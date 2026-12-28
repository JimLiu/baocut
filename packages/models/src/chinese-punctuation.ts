import { isCjk, type ChunkTranscript } from './asr-assembly.ts';
import { isHanIdeograph } from './word-timing.ts';

/**
 * 中文转写的半角标点换成全角。Cohere Transcribe 2 写中文时句号、顿号是全角，逗号与问号却是半角（2026-12-27 在 audio.cpp 0.9.9
 * 上用 Nano 与 2B 实测：「你今天几点到的?我是三点半到的。真的吗?」），本地（`LocalAudioCppTranscriber`）与在线
 * （`CohereAdapter`）的转写在断言或按文字猜出是中文时经这里规范，别的语言与别的模型不经过。
 *
 * 只看标点两侧的字，数字、网址与英文词之间的标点（`3.5`、`100,000`、`3:30`、`claude.com`、`Python, Java`）原样：
 *
 * - `,` `?` `;`：前面是汉字或全角标点，或后面是汉字或全角的开引号、开括号（「2.14%,同比」「React,然后」）；
 * - `!` `:`：前面是汉字或全角标点（「Yahoo!的」不动）；
 * - `.`：前面是汉字或全角标点，且后面是汉字或没有字了（「嗯...」不动）。
 *
 * 换成全角时后面的空格一并去掉。引号与括号不动：半角的分不出方向。规则是 `crates/speech-doc/src/autocorrect.rs` 全角标点
 * 那几条的超集，后面润色、翻译再排版时不会改回去；对规范过的文本再做一遍结果不变。
 */

const FULL_WIDTH = new Map([
  [',', '\uFF0C'],
  ['?', '\uFF1F'],
  [';', '\uFF1B'],
  ['!', '\uFF01'],
  [':', '\uFF1A'],
  ['.', '\u3002'],
]);

/** 全角的开引号与开括号：〈《「『【〔〖（。 */
const OPENING = /[\u3008\u300A\u300C\u300E\u3010\u3014\u3016\uFF08]/u;

/** `before` / `after` 是这段文字前后紧挨着的字（没有时空串），文本切成词时用它们看词界两侧。 */
export function fullWidthPunctuation(text: string, before = '', after = ''): string {
  const chars = Array.from(text);
  let out = '';
  let previous = before;
  for (let i = 0; i < chars.length; i++) {
    let char = chars[i]!;
    const full = FULL_WIDTH.get(char);
    if (full !== undefined) {
      let next = i + 1;
      while (chars[next] === ' ') next++;
      if (isChineseMark(char, previous, chars[next] ?? after)) {
        char = full;
        i = next - 1;
      }
    }
    out += char;
    previous = char;
  }
  return out;
}

function isChineseMark(mark: string, previous: string, next: string): boolean {
  const follows = previous !== '' && isCjk(previous);
  const precedes = next !== '' && (isHanIdeograph(next) || OPENING.test(next));
  if (mark === '.') return follows && (precedes || next === '');
  if (mark === '!' || mark === ':') return follows;
  return follows || precedes;
}

/** 一块转写的正文与各个词一起规范：词界两侧的字取相邻的词（`Player,` 后面是「要」）。时间不变。 */
export function fullWidthTranscript(transcript: ChunkTranscript): ChunkTranscript {
  const result: ChunkTranscript = { ...transcript, text: fullWidthPunctuation(transcript.text) };
  if (transcript.words) {
    const pieces = transcript.words.map((w) => w.text.trim());
    let before = '';
    result.words = transcript.words.map((w, i) => {
      const text = fullWidthPunctuation(pieces[i]!, before, Array.from(pieces[i + 1] ?? '')[0]);
      before = Array.from(text).at(-1) ?? before;
      return { ...w, text };
    });
  }
  return result;
}
