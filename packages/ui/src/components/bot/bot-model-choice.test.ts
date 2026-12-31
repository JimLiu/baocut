import { describe, expect, it } from 'vitest';
import type { DriverInfo, DriverModel } from '@baocut/protocol';
import { defaultModelText, namedModels } from './bot-editor-fields.tsx';

const model = (id: string, label: string): DriverModel => ({ id, label, description: null, tier: null, isDefault: false, efforts: [], defaultEffort: null });
const driver = (patch: Partial<DriverInfo>) => ({ id: 'codex', name: 'Codex', models: [], defaultModel: null, configModel: null, configModelKnown: null, ...patch }) as DriverInfo;

describe('bot 设置里的模型', () => {
  it('不指定模型那一项写「默认」，读得到 CLI 配置时写出是哪个', () => {
    expect(defaultModelText(null)).toBe('默认');
    expect(defaultModelText(driver({}))).toBe('默认');
    expect(defaultModelText(driver({ configModel: 'gpt-x', models: [model('gpt-x', 'GPT X')] }))).toBe('默认（GPT X）');
  });

  it('没拿到模型表时，换到「默认」之后设置里的默认模型还选得回来', () => {
    const empty = driver({ defaultModel: 'gpt-sol' });
    expect(namedModels(empty, 'gpt-sol').map((row) => row.id)).toEqual(['gpt-sol']);
    expect(namedModels(empty, null).map((row) => row.id)).toEqual(['gpt-sol']);
    expect(namedModels(empty, 'other').map((row) => row.id)).toEqual(['other', 'gpt-sol']);
  });

  it('有模型表时只列表里的', () => {
    expect(namedModels(driver({ defaultModel: 'gone', models: [model('a', 'A'), model('b', 'B')] }), null)).toEqual([{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]);
  });
});
