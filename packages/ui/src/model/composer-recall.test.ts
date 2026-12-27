import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '@baocut/protocol';
import { ComposerRecall, sentMessages, type RecallKey } from './composer-recall.ts';

/** 用例移植自 paseo 的 packages/app/src/composer/recall.test.ts（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified。 */

const SENT = ['add tests', 'fix the auth bug'];

function key(name: string, text: string, at = text.length, over: Partial<RecallKey> = {}): RecallKey {
  return { key: name, modified: false, text, caret: { before: text.slice(0, at), after: text.slice(at) }, ...over };
}

/** 像输入框那样用：结果就是新的正文，光标在末尾。 */
function composer(sent: readonly string[] = SENT) {
  const recall = new ComposerRecall();
  const box = {
    recall,
    text: '',
    press(name: string, at?: number, over?: Partial<RecallKey>) {
      const next = recall.press(key(name, box.text, at, over), () => sent);
      if (next !== null) box.text = next;
      return next;
    },
  };
  return box;
}

describe('ComposerRecall', () => {
  it('↑ 往回翻，↓ 往前翻，过了最新一条回到空输入框', () => {
    const box = composer();
    expect(box.press('ArrowUp')).toBe('add tests');
    expect(box.press('ArrowUp')).toBe('fix the auth bug');
    expect(box.press('ArrowDown')).toBe('add tests');
    expect(box.press('ArrowDown')).toBe('');
    expect(box.recall.isShowing(box.text)).toBe(false);
  });

  it('到了最早一条再按 ↑ 不动，留给光标', () => {
    const box = composer();
    box.press('ArrowUp');
    box.press('ArrowUp');
    expect(box.press('ArrowUp')).toBeNull();
    expect(box.text).toBe('fix the auth bug');
  });

  it('只从空输入框开始；空的时候按 ↓、没发过消息时按 ↑ 都不动', () => {
    const box = composer();
    box.text = 'half written';
    expect(box.press('ArrowUp')).toBeNull();
    expect(box.press('ArrowDown')).toBeNull();
    expect(composer().press('ArrowDown')).toBeNull();
    expect(composer([]).press('ArrowUp')).toBeNull();
  });

  it('改过找回来的话，箭头键就还给光标', () => {
    const box = composer();
    box.press('ArrowUp');
    box.text = 'add tests for login';
    expect(box.recall.isShowing(box.text)).toBe(false);
    expect(box.press('ArrowUp')).toBeNull();
    expect(box.press('ArrowDown')).toBeNull();
  });

  it('多行的话先在行间移动，再换下一条', () => {
    const box = composer(['first line\nsecond line', 'older']);
    box.press('ArrowUp');
    expect(box.press('ArrowUp', 'first line\nsec'.length)).toBeNull();
    expect(box.press('ArrowUp', 3)).toBe('older');
    expect(box.press('ArrowDown')).toBe('first line\nsecond line');
    expect(box.press('ArrowDown', 3)).toBeNull();
    expect(box.press('ArrowDown')).toBe('');
  });

  it('带修饰键、别的键、选中了一段时不管', () => {
    const box = composer();
    expect(box.press('ArrowUp', undefined, { modified: true })).toBeNull();
    expect(box.press('Enter')).toBeNull();
    box.press('ArrowUp');
    expect(box.press('ArrowUp', undefined, { caret: null })).toBeNull();
  });
});

describe('sentMessages', () => {
  const said = (id: string, text: string, via?: 'typed' | 'suggestion'): TimelineItem => ({
    kind: 'user-message', id, createdAt: '2026-10-02T00:00:00.000Z', taskId: null, text, ...(via ? { via } : {}),
  });
  it('新的在前；空的、相邻重复的、点提示发出的不算', () => {
    const reply: TimelineItem = { kind: 'agent-message', id: 'a1', createdAt: '2026-10-02T00:00:00.000Z', taskId: null, text: 'ok', streaming: false };
    expect(sentMessages([said('1', '一'), reply, said('2', ' '), said('3', '二', 'typed'), said('4', '二'), said('5', '提示', 'suggestion')])).toEqual(['二', '一']);
  });
});
