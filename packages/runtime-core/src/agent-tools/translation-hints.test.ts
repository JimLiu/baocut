import { describe, expect, it } from 'vitest';
import { CUE_PARAMS } from '@baocut/caption-cues';
import { agentHints, editorWasmAvailable } from '@baocut/editor-wasm';

/**
 * 读句子时预计的条数要按画面上切条的行宽算：Rust 的 `CUE_LINE_EM`（speech-doc 的 split.rs）与 TypeScript 的
 * `CUE_PARAMS.maxChars` 是同一个宽度，改其一这里会红（重编 WASM：`npm run build:wasm`）。
 */
describe.skipIf(!editorWasmAvailable())('读句子时的提示：行宽与切条相同', () => {
  /** 英译中的译文长度按原文字符数的 0.34 估（`lines_translation.rs` 的 `estimated_units`）。 */
  const expectedUnits = (chars: number) => Math.ceil(chars * 0.34);
  const pieces = (chars: number) => {
    const text = 'a'.repeat(chars - 1).replace(/.{5}(?=.)/g, '$& ') + '.';
    const words = text.split(' ').map((word, i) => ({ id: `w${i}`, text: word, start: i * 800, end: i * 800 + 700 }));
    const hints = agentHints({ speech: { schema: 'baocut.speech/1', timescale: 1000, words }, sourceLanguage: 'en', targetLanguage: 'zh-Hans', texts: [text] });
    return (hints.get('s-w0')?.pieces ?? '').split('¦').length;
  };

  it('预计一条放得下的最长译文正好是一行字幕的全角字数', () => {
    const line = CUE_PARAMS.maxChars / 2;
    for (let chars = 20; chars <= 110; chars++) {
      expect([chars, pieces(chars) > 1]).toEqual([chars, expectedUnits(chars) > line]);
    }
  });
});
