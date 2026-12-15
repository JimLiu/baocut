/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/plugin/src/server/acp-internal/elicitation.ts 的 AcpFormElicitation：单选取 `oneOf` / `enum`、多选取
 * `items.anyOf` / `items.oneOf` / `items.enum`；同级可选的 `<字段>_other` 文字字段并成「其他」（agy 的 `ask_question`
 * 这样给），有 `"other"` 哨兵选项时一起填；选项名去重。
 * 改成 BaoCut 的 AgentQuestion 与按题号的答案数组；数字、整数与布尔字段不转，整张表单按拒绝作答。
 */
import type { AgentQuestion, AgentQuestionAnswers, AgentQuestionOption } from '@baocut/protocol';
import type { CreateElicitationRequest, ElicitationContentValue } from '@agentclientprotocol/sdk';

/** 表单征询转成的提问，和把回答换回表单内容的方法。 */
export interface FormElicitation {
  questions: AgentQuestion[];
  /** BaoCut 的回答（Harness 核对过）→ 表单内容。对不上表单的要求时为 null，按拒绝作答。 */
  content(answers: AgentQuestionAnswers): Record<string, ElicitationContentValue> | null;
}

interface Choice {
  value: string;
  label: string;
  description: string | null;
}

interface Field {
  question: AgentQuestion;
  /** 这一题的回答 → 表单内容的若干项；对不上时为 null。 */
  entries(picked: string[]): Array<[string, ElicitationContentValue]> | null;
}

const OTHER_SUFFIX = '_other';
/** 有的智能体在选项里放一个 `"other"`，选了它再填 `<字段>_other`。 */
const OTHER_SENTINEL = 'other';
/** 题目同时有标题与说明时，标题不超过这么长才当短标题，否则并进题目。 */
const MAX_HEADER_CHARS = 40;

/**
 * ACP 的表单征询（`elicitation/create`，mode `form`）→ BaoCut 的提问：每个字段一题，题号按顺序编（`q1`、`q2`…）。
 * 字段的标题是题目；标题与说明都有、标题够短时标题作短标题、说明作题目。并进「其他」的 `<字段>_other` 不单独成题。
 * 认不出的表单（URL 模式、不是对象、没有字段、有数字或布尔字段、选项写错）为 null。
 */
export function parseFormElicitation(request: CreateElicitationRequest): FormElicitation | null {
  if (request.mode !== 'form') return null;
  const schema = record(request.requestedSchema);
  if (!schema || (schema.type !== undefined && schema.type !== 'object')) return null;
  const properties = record(schema.properties);
  if (!properties) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((k): k is string => typeof k === 'string') : []);
  const keys = Object.keys(properties);

  // 字段 → 并进它的「其他」字段。字段必填（或多选至少选几项）又没有哨兵时不并：只写自己的答案满足不了它。
  const others = new Map<string, string>();
  for (const key of keys) {
    const otherKey = `${key}${OTHER_SUFFIX}`;
    const choice = readChoice(properties[key]);
    if (!choice || !Object.hasOwn(properties, otherKey) || required.has(otherKey) || !isPlainText(properties[otherKey])) continue;
    const mustPick = required.has(key) || choice.minItems > 0;
    if (mustPick && !choice.options.some((o) => o.value === OTHER_SENTINEL)) continue;
    others.set(key, otherKey);
  }
  const absorbed = new Set(others.values());

  const fields: Field[] = [];
  for (const key of keys) {
    if (absorbed.has(key)) continue;
    const field = readField(`q${fields.length + 1}`, key, properties[key], others.get(key) ?? null, request.message);
    if (!field) return null;
    fields.push(field);
  }
  if (fields.length === 0) return null;

  return {
    questions: fields.map((f) => f.question),
    content(answers) {
      const entries: Array<[string, ElicitationContentValue]> = [];
      for (const field of fields) {
        const picked = answers[field.question.id] ?? [];
        if (picked.length === 0) return null;
        const part = field.entries(picked);
        if (!part) return null;
        entries.push(...part);
      }
      // 字段名来自智能体：fromEntries 定义自有属性，`__proto__` 之类的名字也不会改原型。
      return Object.fromEntries(entries);
    },
  };
}

function readField(id: string, key: string, raw: unknown, otherKey: string | null, message: string): Field | null {
  const schema = record(raw);
  if (!schema) return null;
  const { header, question } = questionText(schema, key, message);
  if (schema.type === 'string') {
    if (schema.oneOf == null && schema.enum == null && schema.anyOf == null) return textField(id, key, header, question);
    const choice = readChoice(schema);
    return choice ? choiceField(id, key, header, question, choice.options, false, choice.minItems, otherKey) : null;
  }
  if (schema.type === 'array') {
    const choice = readChoice(schema);
    return choice ? choiceField(id, key, header, question, choice.options, true, choice.minItems, otherKey) : null;
  }
  return null;
}

/** 没有选项的填空题：回答就是字段的值。 */
function textField(id: string, key: string, header: string, question: string): Field {
  return {
    question: { id, header, question, options: [], multiSelect: false, allowOther: true },
    entries: (picked) => [[key, picked[0]!]],
  };
}

/**
 * 单选或多选题。选项名就是回答：换回选项的取值；不是选项名的回答是用户自己写的，填进 `<字段>_other`（有哨兵时字段里同时
 * 填哨兵）。多选题写了几条时用 `, ` 连起来。
 */
function choiceField(
  id: string,
  key: string,
  header: string,
  question: string,
  rawOptions: Choice[],
  multiSelect: boolean,
  minItems: number,
  otherKey: string | null,
): Field {
  const sentinel = otherKey ? rawOptions.find((o) => o.value === OTHER_SENTINEL) : undefined;
  const choices = sentinel ? rawOptions.filter((o) => o !== sentinel) : rawOptions;
  const byLabel = new Map<string, string>();
  const options: AgentQuestionOption[] = [];
  for (const choice of choices) {
    const label = uniqueLabel(choice, byLabel);
    byLabel.set(label, choice.value);
    options.push({ label, description: choice.description });
  }
  return {
    question: { id, header, question, options, multiSelect, allowOther: otherKey !== null },
    entries(picked) {
      if (!multiSelect && picked.length !== 1) return null;
      const values: string[] = [];
      const custom: string[] = [];
      for (const answer of picked) {
        const value = byLabel.get(answer);
        if (value !== undefined) values.push(value);
        else custom.push(answer);
      }
      if (custom.length > 0) {
        if (!otherKey) return null;
        if (sentinel) values.push(sentinel.value);
      }
      if (values.length < minItems) return null;
      const entries: Array<[string, ElicitationContentValue]> = [];
      if (values.length > 0) entries.push([key, multiSelect ? values : values[0]!]);
      if (custom.length > 0) entries.push([otherKey!, custom.join(', ')]);
      return entries;
    },
  };
}

/** 选项名：标题，没有时用取值；同名的后面加取值，还重名再加序号。 */
function uniqueLabel(choice: Choice, used: ReadonlyMap<string, string>): string {
  if (!used.has(choice.label)) return choice.label;
  const tagged = `${choice.label} (${choice.value})`;
  let label = tagged;
  for (let n = 2; used.has(label); n++) label = `${tagged} ${n}`;
  return label;
}

/** 短标题与题目：标题与说明都有、标题够短且只有一行时分开放；只有一个时作题目；都没有时用表单的说明，再没有用字段名。 */
function questionText(schema: Record<string, unknown>, key: string, message: string): { header: string; question: string } {
  const title = nonEmpty(schema.title);
  const description = nonEmpty(schema.description);
  if (title && description && title !== description) {
    if (title.length <= MAX_HEADER_CHARS && !title.includes('\n')) return { header: title, question: description };
    return { header: '', question: `${title}\n\n${description}` };
  }
  return { header: '', question: title ?? description ?? nonEmpty(message) ?? key };
}

/** 选择字段的选项与最少选几项；不是选择字段或选项写错时为 null。 */
function readChoice(raw: unknown): { options: Choice[]; minItems: number } | null {
  const schema = record(raw);
  if (!schema) return null;
  if (schema.type === 'string') {
    const options = schema.oneOf != null ? titledOptions(schema.oneOf) : schema.enum != null ? enumOptions(schema.enum) : null;
    return options ? { options, minItems: 0 } : null;
  }
  if (schema.type === 'array') {
    const items = record(schema.items);
    if (!items) return null;
    const list = items.anyOf ?? items.oneOf;
    const options = list != null ? titledOptions(list) : items.enum != null ? enumOptions(items.enum) : null;
    const minItems = typeof schema.minItems === 'number' && Number.isFinite(schema.minItems) ? Math.max(0, schema.minItems) : 0;
    return options ? { options, minItems } : null;
  }
  return null;
}

/** `[{ const, title?, description? }]`。 */
function titledOptions(value: unknown): Choice[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const options: Choice[] = [];
  for (const entry of value) {
    const option = record(entry);
    if (!option || typeof option.const !== 'string') return null;
    options.push({ value: option.const, label: nonEmpty(option.title) ?? option.const, description: nonEmpty(option.description) });
  }
  return options;
}

/** `["a", "b"]`。 */
function enumOptions(value: unknown): Choice[] | null {
  if (!Array.isArray(value) || value.length === 0 || !value.every((v): v is string => typeof v === 'string')) return null;
  return value.map((v) => ({ value: v, label: v, description: null }));
}

function isPlainText(raw: unknown): boolean {
  const schema = record(raw);
  return schema?.type === 'string' && schema.oneOf == null && schema.enum == null && schema.anyOf == null;
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
