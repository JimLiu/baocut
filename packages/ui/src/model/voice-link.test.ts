import { describe, expect, it } from 'vitest';
import type { LibraryEntry, LibraryEntrySummary, ModelCapabilitiesView } from '@baocut/protocol';
import { fixtureView, speechModel } from './models-test-fixtures.ts';
import { QWEN_BASE } from './tts-test-fixtures.ts';
import {
  acceptsVoiceId,
  canAddLink,
  cleanVoiceId,
  hasLink,
  initialTarget,
  linkAudition,
  linkLanguage,
  linkLanguages,
  linkOfferLine,
  linkProblem,
  linkProviders,
  linksDeleteNote,
  linkTargets,
  noRecordingLine,
  speechLabels,
  type LinkProvider,
} from './voice-link.ts';

const at = '2026-12-28T00:00:00.000Z';
const linkedTo = (...ids: string[]): NonNullable<LibraryEntrySummary['links']> => ids.map((providerId) => ({ providerId, createdAt: at }));

/** 语音合成只有给出的这几家：没连的百炼、连好的 ElevenLabs、只有一只模型收 ID 的 OpenAI、只收预置音色的一家与本机。 */
function view(): ModelCapabilitiesView {
  const v = fixtureView();
  const off = { enabled: false, enabledAt: null, credential: 'missing' } as const;
  const keyed = { enabled: true, enabledAt: at, credential: 'set' } as const;
  v.synthesizeSpeech.providers = [
    { providerId: 'local', kind: 'local', label: '本机', config: null, models: [QWEN_BASE], available: true },
    {
      providerId: 'qwen',
      kind: 'online',
      label: '阿里云百炼',
      config: { ...off },
      models: [speechModel('qwen-audio-3.1-tts-plus', ['Cherry'], { languages: ['zh', 'en'] })],
      available: false,
    },
    {
      providerId: 'openai',
      kind: 'online',
      label: 'OpenAI',
      config: { ...keyed },
      models: [speechModel('tts-1', ['nova'], { voiceModes: ['preset'] }), speechModel('gpt-4o-mini-tts', ['alloy'])],
      available: true,
    },
    { providerId: 'custom:my-vllm', kind: 'online', label: '我的服务', config: { ...keyed, endpoint: 'http://127.0.0.1:8000/v1' }, models: [speechModel('tts', [])], available: true },
    { providerId: 'xai', kind: 'online', label: 'xAI', config: { ...keyed }, models: [speechModel('grok-tts', ['eve'], { voiceModes: ['preset'] })], available: true },
  ] as ModelCapabilitiesView['synthesizeSpeech']['providers'];
  return v;
}

const provider = (patch: Partial<LinkProvider> = {}): LinkProvider => ({
  providerId: 'qwen',
  label: '阿里云百炼',
  connected: true,
  where: '',
  sample: null,
  models: null,
  languages: ['zh', 'en'],
  ...patch,
});

describe('哪几家能填', () => {
  it('收 custom 的在线模型才收；本机的不收', () => {
    expect(acceptsVoiceId(speechModel('a', ['x']))).toBe(true);
    expect(acceptsVoiceId(speechModel('a', ['x'], { voiceModes: ['preset'] }))).toBe(false);
    expect(acceptsVoiceId(QWEN_BASE)).toBe(false);
  });

  it('已连接的在前，没连的也列；只有部分模型收时点名', () => {
    const list = linkProviders(view());
    expect(list.map((p) => [p.providerId, p.connected, p.models])).toEqual([
      ['openai', true, 'gpt-4o-mini-tts'],
      ['custom:my-vllm', true, null],
      ['qwen', false, null],
    ]);
    expect(list.map((p) => p.where)).toEqual([
      '你的 OpenAI 账户里建好的自定义音色（账户要开通过）',
      '你自建的服务认得的音色 ID',
      '在阿里云百炼复刻或设计的音色',
    ]);
    expect(linkProviders(null)).toEqual([]);
  });

  it('名字连只收预置的那几家也查得到', () => {
    expect(speechLabels(view())).toMatchObject({ xai: 'xAI', qwen: '阿里云百炼' });
  });

  it('往已有音色上填：有克隆的、填过的选不了并说原因；新建时都能选', () => {
    const providers = [provider(), provider({ providerId: 'elevenlabs' }), provider({ providerId: 'openai' })];
    const voice = { clones: [{ providerId: 'elevenlabs', state: 'valid' as const }], links: linkedTo('openai') };
    expect(linkTargets(providers, voice).map((t) => t.why)).toEqual([null, '已经在这家建了克隆 · 先删掉克隆才能换成填的 ID', '已经填过这家的 Voice ID']);
    expect(linkTargets(providers, null).every((t) => t.why === null)).toBe(true);
    expect(canAddLink(providers, voice)).toBe(true);
    expect(canAddLink(providers.slice(1), voice)).toBe(false);
  });

  it('先选哪家：入口带来的；只剩一家能选时选它；其余空着', () => {
    const targets = linkTargets([provider(), provider({ providerId: 'openai' })], null);
    expect(initialTarget(targets, 'openai')).toBe('openai');
    expect(initialTarget(targets, null)).toBeNull();
    expect(initialTarget(targets, 'gone')).toBeNull();
    expect(initialTarget(targets.slice(0, 1), null)).toBe('qwen');
  });
});

describe('填的 ID', () => {
  const entries = [{ id: 'v1', content: { name: '主播' }, links: { qwen: { voiceId: 'demo-1', createdAt: at } } }] as unknown as LibraryEntry<'voices'>[];

  it('只去首尾空白，中间原样', () => {
    expect(cleanVoiceId('  my voice (1)\n')).toBe('my voice (1)');
  });

  it('空的、同一家已经有这个 ID 的不能存；别家的同名 ID 与自己不算重复', () => {
    expect(linkProblem('  ', 'qwen', entries)).toEqual({ kind: 'empty' });
    expect(linkProblem(' demo-1 ', 'qwen', entries)).toEqual({ kind: 'duplicate', line: '「主播」已经用了这个 ID · 直接选它就行' });
    expect(linkProblem('demo-1', 'elevenlabs', entries)).toBeNull();
    expect(linkProblem('demo-1', 'qwen', entries, 'v1')).toBeNull();
  });
});

describe('语言', () => {
  it('列这家会念的，没有「自动」；没选服务商时不问', () => {
    expect(linkLanguages(provider()).map((o) => o.key)).toEqual(['zh', 'en']);
    expect(linkLanguages(null)).toEqual([]);
  });

  it('换服务商：会念就留着，写法跟这家走；不会念用第一种', () => {
    expect(linkLanguage(provider(), 'en')).toBe('en');
    expect(linkLanguage(provider({ languages: ['zh-CN', 'en-US'] }), 'en')).toBe('en-US');
    expect(linkLanguage(provider(), 'fr')).toBe('zh');
    expect(linkLanguage(null, 'fr')).toBe('fr');
  });
});

describe('音色上的状态', () => {
  const mine = { links: linkedTo('qwen'), linkedOnly: true };
  const option = { providerId: 'qwen', provider: '阿里云百炼', modelId: 'm', info: speechModel('m', []) };

  it('填过哪家、没有录音时怎么说', () => {
    expect(hasLink(mine, 'qwen')).toBe(true);
    expect(hasLink({}, 'qwen')).toBe(false);
    expect(noRecordingLine(mine, { qwen: '阿里云百炼' })).toBe('没有录音，只有 Voice ID · 用 阿里云百炼 合成时能选它');
  });

  it('劝不劝人填：填过的、只收预置的、有录音又能克隆的都不劝', () => {
    expect(linkOfferLine(mine, option, false)).toBeNull();
    expect(linkOfferLine({}, option, false)).toBe('阿里云百炼 不能克隆 · 填上这个声音在它那边的 Voice ID 就能用');
    expect(linkOfferLine({}, option, true)).toBeNull();
    expect(linkOfferLine({ ...mine, links: linkedTo('openai') }, option, true)).toBe('还没填 阿里云百炼 的 Voice ID');
    expect(linkOfferLine({}, { ...option, info: speechModel('m', ['x'], { voiceModes: ['preset'] }) }, false)).toBeNull();
  });

  it('删除时说清只清本机的 ID；没填过时没有这一句', () => {
    expect(linksDeleteNote(mine, { qwen: '阿里云百炼' })).toBe('你在 阿里云百炼 建的音色不受影响，只清掉这里记的 Voice ID。');
    expect(linksDeleteNote({}, {})).toBe('');
  });

  it('没有录音的试听：已连接的那家先用，挑收 ID 的模型；没连的如实说没连', () => {
    expect(linkAudition(view(), { links: linkedTo('qwen', 'openai'), linkedOnly: true })).toEqual({
      providerId: 'openai',
      label: 'OpenAI',
      modelId: 'gpt-4o-mini-tts',
      connected: true,
    });
    expect(linkAudition(view(), mine)).toMatchObject({ providerId: 'qwen', connected: false });
    expect(linkAudition(view(), { links: linkedTo('gone'), linkedOnly: true })).toBeNull();
  });
});
