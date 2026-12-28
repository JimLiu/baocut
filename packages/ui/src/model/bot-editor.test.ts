import { describe, expect, it } from 'vitest';
import type { BotDefinitionSummary, Channel } from '@baocut/protocol';
import { changedPatch, changedSetup, channelForm, createSetup, definitionForm, formChanged, newForm, startFrom } from './bot-editor.ts';

const def = { id: 'video-cut', name: 'Video editing', purpose: 'Cut it.', icon: 'Filmstrip', color: 'purple' } as BotDefinitionSummary;
const channel = {
  name: 'Mine',
  purpose: 'Do it.',
  icon: null,
  color: null,
  agents: { coordinator: { kind: 'default' }, threads: { kind: 'default' } },
  outputLanguage: null,
  projectId: 'prj_1',
  defaultAccessMode: null,
  maxAccessMode: null,
  limits: { concurrentThreads: 3, dailyBudget: { amount: '5', currency: 'EUR' }, monthlyBudget: null },
  stallMinutes: null,
  muted: false,
  private: false,
} as unknown as Channel;

describe('bot 表单', () => {
  it('没动过就没有要写的字段，图标为空的默认 bot 也不写死一个', () => {
    const base = channelForm(channel);
    expect(changedPatch(base, base)).toEqual({});
    expect(formChanged(base, base)).toBe(false);
    expect(changedPatch({ ...base, name: ' Mine ' }, base)).toEqual({});
  });

  it('只写改了的字段；预算没动过不重写，清空写 null', () => {
    const base = channelForm(channel);
    expect(changedPatch({ ...base, muted: true, outputLanguage: 'ja' }, base)).toEqual({ muted: true, outputLanguage: 'ja' });
    expect(changedPatch({ ...base, dailyBudget: '' }, base)).toEqual({ dailyBudget: null });
    expect(changedPatch({ ...base, currency: 'usd' }, base)).toEqual({ dailyBudget: { amount: '5', currency: 'USD' } });
  });

  it('先改再启用只带改了的，其余继续跟随内置的内容', () => {
    const base = definitionForm(def);
    expect(changedSetup(base, base)).toEqual({});
    expect(changedSetup({ ...base, purpose: 'Cut it short.' }, base)).toEqual({ purpose: 'Cut it short.' });
  });

  it('从内置 bot 开始时复制它的内容，换回空白时清掉，选过的模型留着', () => {
    const agents = { coordinator: { kind: 'default' }, threads: { kind: 'custom', driverId: 'claude', model: null, effort: null } } as const;
    const picked = startFrom(newForm({ agents }), def);
    expect(picked).toMatchObject({ from: 'video-cut', name: 'Video editing', purpose: 'Cut it.', icon: 'Filmstrip', agents });
    expect(startFrom(picked, null)).toMatchObject({ from: null, name: '', purpose: '', icon: 'Chat', agents });
  });

  it('新建带上名字与图标；草稿里没给的用默认的图标颜色', () => {
    expect(createSetup({ ...newForm({ name: 'Shorts', icon: null }), folder: null })).toEqual({ name: 'Shorts', icon: 'Chat', color: 'blue' });
  });
});
