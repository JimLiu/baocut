import { describe, expect, it } from 'vitest';
import type { CreateElicitationRequest } from '@agentclientprotocol/sdk';
import { parseFormElicitation } from './acp-elicitation.ts';

/** 表单征询 → BaoCut 的提问，回答 → 表单内容。 */

function form(properties: Record<string, unknown>, extra: { required?: string[]; message?: string } = {}): CreateElicitationRequest {
  return {
    sessionId: 's1',
    toolCallId: 'ask-1',
    mode: 'form',
    message: extra.message ?? 'The agent has a question.',
    requestedSchema: { type: 'object', properties, ...(extra.required ? { required: extra.required } : {}) },
  } as CreateElicitationRequest;
}

describe('parseFormElicitation', () => {
  it('agy 的 ask_question：单选（oneOf）加同级的 _other，转成允许「其他」的单选题；选项名换回取值，自己写的填 _other', () => {
    const parsed = parseFormElicitation(
      form({
        q1: { type: 'string', title: 'Pick a color:', oneOf: [{ const: '1', title: '(Recommended) Red' }, { const: '2', title: 'Blue' }] },
        q1_other: { type: 'string', title: 'Other', description: 'Optional free-form answer to: Pick a color:' },
      }),
    );
    expect(parsed?.questions).toEqual([
      {
        id: 'q1',
        header: '',
        question: 'Pick a color:',
        options: [
          { label: '(Recommended) Red', description: null },
          { label: 'Blue', description: null },
        ],
        multiSelect: false,
        allowOther: true,
      },
    ]);
    expect(parsed!.content({ q1: ['Blue'] })).toEqual({ q1: '2' });
    expect(parsed!.content({ q1: ['Green'] })).toEqual({ q1_other: 'Green' });
    expect(parsed!.content({})).toBeNull();
  });

  it('几道题：多选（items.anyOf）的回答是取值数组，选项之外写的连起来填 _other；字段名不同也按顺序编题号', () => {
    const parsed = parseFormElicitation(
      form({
        style: { type: 'string', title: 'Style', enum: ['calm', 'bold'] },
        parts: {
          type: 'array',
          title: 'Which parts?',
          items: { type: 'string', anyOf: [{ const: 'a', title: 'Intro' }, { const: 'b', title: 'Outro', description: 'last 10 s' }] },
        },
        parts_other: { type: 'string', title: 'Other' },
      }),
    );
    expect(parsed?.questions.map((q) => [q.id, q.question, q.multiSelect, q.allowOther])).toEqual([
      ['q1', 'Style', false, false],
      ['q2', 'Which parts?', true, true],
    ]);
    expect(parsed!.questions[1]!.options).toEqual([
      { label: 'Intro', description: null },
      { label: 'Outro', description: 'last 10 s' },
    ]);
    expect(parsed!.content({ q1: ['bold'], q2: ['Outro', 'Intro', 'Credits', 'Logo'] })).toEqual({
      style: 'bold',
      parts: ['b', 'a'],
      parts_other: 'Credits, Logo',
    });
    expect(parsed!.content({ q1: ['bold'], q2: ['Credits'] })).toEqual({ style: 'bold', parts_other: 'Credits' });
    // 不许「其他」的题写了选项之外的：对不上，按拒绝。
    expect(parsed!.content({ q1: ['loud'], q2: ['Intro'] })).toBeNull();
  });

  it('选项里有 "other" 哨兵：不列出来，自己写的同时填哨兵与 _other；必填也能并', () => {
    const parsed = parseFormElicitation(
      form(
        {
          q: { type: 'string', title: 'Format', oneOf: [{ const: 'mp4', title: 'MP4' }, { const: 'other', title: 'Other' }] },
          q_other: { type: 'string', title: 'Other format' },
          tags: { type: 'array', title: 'Tags', minItems: 1, items: { type: 'string', enum: ['x', 'other'] } },
          tags_other: { type: 'string' },
        },
        { required: ['q'] },
      ),
    );
    expect(parsed?.questions.map((q) => [q.options.map((o) => o.label), q.allowOther])).toEqual([
      [['MP4'], true],
      [['x'], true],
    ]);
    expect(parsed!.content({ q1: ['MOV'], q2: ['webm'] })).toEqual({ q: 'other', q_other: 'MOV', tags: ['other'], tags_other: 'webm' });
    expect(parsed!.content({ q1: ['MP4'], q2: ['x'] })).toEqual({ q: 'mp4', tags: ['x'] });
  });

  it('必填（或多选至少选几项）又没有哨兵：_other 不并，单独成一道填空题', () => {
    const parsed = parseFormElicitation(
      form(
        {
          q: { type: 'string', title: 'Speed', enum: ['fast', 'slow'] },
          q_other: { type: 'string', title: 'Notes', description: 'Anything else' },
          many: { type: 'array', minItems: 1, items: { enum: ['a', 'b'] } },
          many_other: { type: 'string' },
        },
        { required: ['q'] },
      ),
    );
    expect(parsed?.questions.map((q) => [q.id, q.header, q.question, q.options.length, q.allowOther])).toEqual([
      ['q1', '', 'Speed', 2, false],
      ['q2', 'Notes', 'Anything else', 0, true],
      ['q3', '', 'The agent has a question.', 2, false],
      ['q4', '', 'The agent has a question.', 0, true],
    ]);
    expect(parsed!.content({ q1: ['fast'], q2: ['steady'], q3: ['a'], q4: ['none'] })).toEqual({
      q: 'fast',
      q_other: 'steady',
      many: ['a'],
      many_other: 'none',
    });
  });

  it('题目：长标题与说明并成题目；没有标题与说明、表单也没说明时用字段名；同名选项加取值区分', () => {
    const long = 'Which of these openings should the final cut use?';
    const parsed = parseFormElicitation(
      form(
        {
          opening: { type: 'string', title: long, description: 'Pick one.', oneOf: [{ const: 'a', title: 'Hook' }, { const: 'b', title: 'Hook' }, { const: 'c' }] },
          note: { type: 'string' },
        },
        { message: '' },
      ),
    );
    expect(parsed?.questions[0]).toMatchObject({ header: '', question: `${long}\n\nPick one.` });
    expect(parsed!.questions[0]!.options.map((o) => o.label)).toEqual(['Hook', 'Hook (b)', 'c']);
    expect(parsed!.questions[1]).toMatchObject({ question: 'note', options: [], allowOther: true });
    expect(parsed!.content({ q1: ['Hook (b)'], q2: ['hello'] })).toEqual({ opening: 'b', note: 'hello' });
  });

  it('字段名来自智能体：__proto__ 照样是表单内容的自有字段', () => {
    const properties = JSON.parse('{"__proto__": {"type": "string", "title": "Name"}}') as Record<string, unknown>;
    const parsed = parseFormElicitation(form(properties));
    const content = parsed!.content({ q1: ['Ada'] })!;
    expect(Object.hasOwn(content, '__proto__')).toBe(true);
    expect(Object.getPrototypeOf(content)).toBe(Object.prototype);
  });

  it('转不成提问的表单为 null：URL 模式、没有字段、数字或布尔字段、选项写错', () => {
    const url = { sessionId: 's1', mode: 'url', message: 'Sign in', url: 'https://example.com', elicitationId: 'e1' } as CreateElicitationRequest;
    expect(parseFormElicitation(url)).toBeNull();
    expect(parseFormElicitation(form({}))).toBeNull();
    expect(parseFormElicitation(form({ n: { type: 'number', title: 'How many?' } }))).toBeNull();
    expect(parseFormElicitation(form({ ok: { type: 'boolean', title: 'Proceed?' } }))).toBeNull();
    expect(parseFormElicitation(form({ q: { type: 'string', oneOf: [{ title: 'missing const' }] } }))).toBeNull();
    expect(parseFormElicitation(form({ q: { type: 'string', anyOf: [{ const: 'a' }] } }))).toBeNull();
    expect(parseFormElicitation(form({ q: { type: 'array', items: { type: 'string' } } }))).toBeNull();
  });
});
