import { describe, expect, it } from 'vitest';
import { BOT_LIMITS } from '@baocut/protocol';
import { stepsFromTodo } from './steps-from-todo.ts';

const now = '2026-12-28T00:00:00.000Z';

describe('steps from the todo list of a thread (BOT-TK-07)', () => {
  it('keeps what is left as steps and moves what is done, once', () => {
    const first = stepsFromTodo(
      [
        { text: 'Transcribe', status: 'completed' },
        { text: 'Translate', status: 'inProgress' },
        { text: 'Check the timing', status: 'pending' },
      ],
      [],
      now,
    );
    expect(first).toEqual({
      steps: [
        { text: 'Translate', state: 'active' },
        { text: 'Check the timing', state: 'pending' },
      ],
      finishedSteps: [{ text: 'Transcribe', result: '', at: now }],
    });
    const kept = [{ text: 'Transcribe', result: '412 lines', at: '2026-12-27T00:00:00.000Z' }];
    const again = stepsFromTodo([{ text: 'Transcribe', status: 'completed' }], kept, now);
    expect(again).toEqual({ steps: [], finishedSteps: kept });
  });

  it('stays within the limits and leaves out entries with links or long numbers', () => {
    const many = stepsFromTodo(
      [{ text: 'Open https://example.com/x', status: 'pending' }, ...Array.from({ length: 9 }, (_, i) => ({ text: `Step ${i} ${'x'.repeat(400)}`, status: 'pending' as const }))],
      [],
      now,
    );
    expect(many.steps).toHaveLength(BOT_LIMITS.steps);
    expect(many.steps.every((s) => s.text.startsWith('Step') && s.text.length <= BOT_LIMITS.stepText)).toBe(true);
  });
});
