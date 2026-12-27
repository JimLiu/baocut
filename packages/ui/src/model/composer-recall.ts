/**
 * 输入框里按 ↑ 找回发过的消息（产品设计 §3.2.3「找回发过的消息」），像终端的历史。
 *
 * 移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：按键事件换成 BaoCut 输入框的（只给光标前后的文字），
 * 相邻两条一样的合并成一条。
 * - packages/app/src/composer/recall.ts
 */

import type { TimelineItem } from '@baocut/protocol';

export interface RecallKey {
  key: string;
  /** 带着 Shift / Alt / Meta / Ctrl：留给选字、跳行这些输入框自己的操作。 */
  modified: boolean;
  /** 输入框里现在的整段文字。 */
  text: string;
  /** 光标之前与之后的文字；选中了一段时为 null。 */
  caret: { before: string; after: string } | null;
}

/**
 * 从空输入框开始往回翻。找回来的话只要没改过，↑ ↓ 就继续换下一条；改了一个字，箭头键就还给光标。
 * 多行的话先在行间移动，到了第一行（最后一行）再按才换。
 */
export class ComposerRecall {
  #recalled: { index: number; text: string } | null = null;

  /** 输入框里正显示着一条找回来、还没改过的话。 */
  isShowing(text: string): boolean {
    return this.#recalled !== null && this.#recalled.text === text;
  }

  /** 这一下之后输入框该显示的文字；null = 不归这里管，交给输入框。`readSent` 新的在前，用得着时才读。 */
  press(event: RecallKey, readSent: () => readonly string[]): string | null {
    if ((event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || event.modified || !event.caret) return null;
    const recalled = this.isShowing(event.text) ? this.#recalled : null;
    if (!recalled) {
      this.#recalled = null;
      return event.key === 'ArrowUp' && event.text === '' ? this.#show(readSent(), 0) : null;
    }
    if (event.key === 'ArrowUp') return event.caret.before.includes('\n') ? null : this.#show(readSent(), recalled.index + 1);
    if (event.caret.after.includes('\n')) return null;
    if (recalled.index === 0) {
      this.#recalled = null;
      return '';
    }
    return this.#show(readSent(), recalled.index - 1);
  }

  #show(sent: readonly string[], index: number): string | null {
    const text = sent[index];
    if (text === undefined) return null;
    this.#recalled = { index, text };
    return text;
  }
}

/** 会话里用户发过的话，新的在前；空的（只带附件、标注）与相邻重复的不算。点提示、点表情发出的不是用户打的字，也不算。 */
export function sentMessages(items: readonly TimelineItem[]): string[] {
  const out: string[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind !== 'user-message' || !item.text.trim() || (item.via && item.via !== 'typed')) continue;
    if (out.at(-1) !== item.text) out.push(item.text);
  }
  return out;
}
