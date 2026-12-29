import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALES, setLocale, type Locale, type JobRecord, type SpeechModelInfo } from '@baocut/protocol';
import { speechModel } from './models-test-fixtures.ts';
import { toolJob } from './tools-test-fixtures.ts';
import { BLANK_TTS, draftFromJob, headerChip, speechMeta, speechRequest, speechRetry, switchModel, ttsProblems, ttsStatus, type SpeechOption, type TtsDraft } from './tools-tts.ts';
import {
  canChooseVoiceBy,
  describeCategories,
  describeLanguageNote,
  describeSpec,
  describing,
  pickedTerms,
  toggleTerm,
  vocabularyNote,
  vocabularyPresets,
} from './tts-describe.ts';
import { DESCRIBE_VOICES } from './tts-quick-test.ts';
import { OMNIVOICE, OMNIVOICE_VOCABULARY, QWEN_BASE, QWEN_DESIGN, VOXCPM2 } from './tts-test-fixtures.ts';

const local = (info: SpeechModelInfo): SpeechOption => ({
  key: `local/${info.modelId}`,
  providerId: 'local',
  provider: '本机',
  modelId: info.modelId,
  label: info.label,
  connected: true,
  usable: true,
  why: null,
  local: true,
  info,
});
const cloudInfo = speechModel('gpt-4o-mini-tts', ['alloy'], { acceptsInstructions: true });
const cloud: SpeechOption = { ...local(cloudInfo), key: 'openai/gpt-4o-mini-tts', providerId: 'openai', provider: 'OpenAI', local: undefined };

const draft = (patch: Partial<TtsDraft> = {}): TtsDraft => ({ ...BLANK_TTS, text: '你好', voiceBy: 'describe', ...patch });
/** 只能描述、没有别的声音的模型（眼下没有随附的，形状按协议允许）。 */
const describeOnly: SpeechModelInfo = { ...VOXCPM2, voices: [], defaultVoice: null, voiceModes: ['describe'] };

const spoken = (patch: object): JobRecord =>
  toolJob({
    providerId: 'local',
    modelId: VOXCPM2.modelId,
    generation: {
      capability: 'synthesizeSpeech',
      text: '你好',
      voice: 'description',
      language: null,
      format: 'wav',
      instructions: null,
      speed: null,
      seed: null,
      voiceMode: 'describe',
      ...patch,
    },
  });

describe('描述一个声音：哪些模型有这一档', () => {
  it('收描述的本机模型才有；还能选音色时给切换，只能描述的直接就是描述', () => {
    expect([VOXCPM2, OMNIVOICE, QWEN_DESIGN].map(canChooseVoiceBy)).toEqual([true, true, true]);
    expect([QWEN_BASE, cloudInfo].map(canChooseVoiceBy)).toEqual([false, false]);
    expect(describeSpec(QWEN_BASE)).toBeNull();
    expect(describing(draft(), VOXCPM2)).toBe(true);
    expect(describing(draft({ voiceBy: 'pick' }), VOXCPM2)).toBe(false);
    expect(canChooseVoiceBy(describeOnly)).toBe(false);
    expect(describing(draft({ voiceBy: 'pick' }), describeOnly)).toBe(true);
  });

  it('换到不收描述的模型回到选音色，不发描述也不为描述报错；换回来描述还在', () => {
    const written = draft({ description: '低沉的老年男声', instructions: '慢一点' });
    const there: TtsDraft = { ...written, ...switchModel(written, cloud) };
    expect(describing(there, cloudInfo)).toBe(false);
    expect(ttsProblems({ ...there, description: '' }, cloud)).toEqual([]);
    expect(speechRequest(there, cloud)).toEqual({ text: '你好', provider: 'openai', model: 'gpt-4o-mini-tts', format: 'mp3', instructions: '慢一点' });
    const back: TtsDraft = { ...there, ...switchModel(there, local(VOXCPM2)) };
    expect(speechRequest(back, local(VOXCPM2)).voiceDescription).toBe('低沉的老年男声');
  });
});

describe('自由描述', () => {
  it('没写描述时说缺什么；描述时不管音色填没填', () => {
    expect(ttsProblems(draft(), local(VOXCPM2))).toEqual(['先用一句话描述想要的声音']);
    expect(ttsProblems(draft({ description: '低沉', voice: 'library:gone' }), local(VOXCPM2), [])).toEqual([]);
    expect(ttsProblems(draft({ description: '低沉', voiceBy: 'pick' }), local(describeOnly))).toEqual([]);
  });

  it('请求只带描述：不带音色与风格说明', () => {
    const request = speechRequest(draft({ description: ' 低沉的老年男声 ', voice: 'preset:zh-female', instructions: '慢一点' }), local(VOXCPM2));
    expect(request.voiceDescription).toBe('低沉的老年男声');
    expect(request).not.toHaveProperty('voice');
    expect(request).not.toHaveProperty('instructions');
    // 切回选音色：原来那只音色与风格还在，描述不发。
    const picked = speechRequest(draft({ description: '低沉', voiceBy: 'pick', voice: 'preset:zh-female', instructions: '慢一点' }), local(VOXCPM2));
    expect(picked).toMatchObject({ voice: 'zh-female', instructions: '慢一点' });
    expect(picked).not.toHaveProperty('voiceDescription');
  });

  it('现成的三句交给模型的是英文，改过一个字就原样发', () => {
    const anchor = DESCRIBE_VOICES.find((v) => v.k === 'anchor')!;
    expect(anchor.text).not.toBe(anchor.prompt);
    expect(speechRequest(draft({ description: anchor.text }), local(VOXCPM2)).voiceDescription).toBe(anchor.prompt);
    expect(speechRequest(draft({ description: `${anchor.text}！` }), local(VOXCPM2)).voiceDescription).toBe(`${anchor.text}！`);
  });

  it('状态句写现成那句的名字，自己写的写「描述的声音」', () => {
    const warm = DESCRIBE_VOICES.find((v) => v.k === 'warm')!;
    expect(ttsStatus(draft({ description: warm.text }), local(VOXCPM2), true).text).toContain(` · ${warm.label} · `);
    expect(ttsStatus(draft({ description: '低沉' }), local(VOXCPM2), true).text).toContain(' · 描述的声音 · ');
  });
});

describe('按词表描述', () => {
  const option = local(OMNIVOICE);
  const sent = (patch: Partial<TtsDraft>) => speechRequest(draft(patch), option).voiceDescription;
  /** 单测用 `BAOCUT_LOCALE` 锁着语言，换的时候两处一起换。 */
  const speak = (locale: Locale) => {
    vi.stubEnv('BAOCUT_LOCALE', locale);
    setLocale(locale);
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    setLocale('zh-Hans');
  });

  it('每类至多一项，再点一次取消；一项没挑时拦下来', () => {
    expect(toggleTerm({}, 'gender', 'female')).toEqual({ gender: 'female' });
    expect(toggleTerm({ gender: 'female' }, 'gender', 'male')).toEqual({ gender: 'male' });
    expect(toggleTerm({ gender: 'female', age: 'child' }, 'gender', 'female')).toEqual({ age: 'child' });
    expect(ttsProblems(draft(), option)).toEqual(['先在性别、年龄、音高等几项里至少挑一项']);
    expect(ttsProblems(draft({ describeTerms: { gender: 'female' } }), option)).toEqual([]);
  });

  it('整串只用一种语言：念中文用中文词条，念别的用英文词条；次序按词表，不按点的先后', () => {
    const describeTerms = { pitch: 'low pitch', gender: 'male' };
    expect(sent({ describeTerms })).toBe('男, 低音调');
    expect(sent({ describeTerms, text: 'Hello there' })).toBe('male, low pitch');
    expect(sent({ describeTerms, text: 'Hello', language: 'zh-CN' })).toBe('男, 低音调');
    expect(sent({ describeTerms, language: 'ja' })).toBe('male, low pitch');
    // 读 Space 条目时文字还不知道，草稿里剩下的字不算。
    expect(speechRequest(draft({ describeTerms }), option, { entryId: 'e1', name: '稿子' }).voiceDescription).toBe('male, low pitch');
  });

  it('口音只在念英语时有、方言只在念中文时有；换了语言就不算数，也不发', () => {
    const ids = (language: string) => describeCategories(OMNIVOICE_VOCABULARY, language).map((c) => c.id);
    expect(ids('')).toEqual(['gender', 'age', 'pitch', 'style']);
    expect(ids('en-US')).toEqual(['gender', 'age', 'pitch', 'style', 'accent']);
    expect(ids('zh')).toEqual(['gender', 'age', 'pitch', 'style', 'dialect']);
    const describeTerms = { gender: 'female', accent: 'british accent', dialect: '四川话' };
    expect(sent({ describeTerms, language: 'en' })).toBe('female, british accent');
    expect(sent({ describeTerms, language: 'zh' })).toBe('女, 四川话');
    expect(sent({ describeTerms })).toBe('女');
    expect(ttsProblems(draft({ describeTerms: { dialect: '四川话' }, language: 'en' }), option)).toEqual(['先在性别、年龄、音高等几项里至少挑一项']);
  });

  it('现成的几组：点了就整组换上，刚好是这几项时亮着', () => {
    const presets = vocabularyPresets({ gender: 'female', style: 'whisper' }, OMNIVOICE_VOCABULARY, '');
    expect(presets.map((p) => [p.label, p.selected])).toEqual([
      ['青年女声', false],
      ['中年男声', false],
      ['耳语女声', true],
    ]);
    // 词表里缺了用到的那一项时不给这一组。
    const bare = { ...OMNIVOICE_VOCABULARY, categories: OMNIVOICE_VOCABULARY.categories.filter((c) => c.category !== 'style') };
    expect(vocabularyPresets({}, bare, '').map((p) => p.key)).toEqual(['youngWoman', 'middleAgedMan']);
  });

  it('选项与名字跟界面语言；目录里没有的词条写原文', () => {
    const label = () => ttsStatus(draft({ text: 'Hello', language: 'en', describeTerms: { gender: 'female', accent: 'british accent' } }), option, true).text;
    expect(label()).toContain(' · 女 · 英国口音 · ');
    speak('en');
    expect(label()).toContain(' · Female · Accent: United Kingdom · ');
    expect(describeCategories(OMNIVOICE_VOCABULARY, 'zh').at(-1)).toMatchObject({ label: 'Dialect', options: expect.arrayContaining([{ term: '四川话', label: '四川话' }]) });
  });

  it('每种界面语言下，类别与英文词条都有译名，同一类里不重名', () => {
    for (const locale of LOCALES) {
      speak(locale);
      for (const category of describeCategories(OMNIVOICE_VOCABULARY, 'en')) {
        expect(category.label).not.toBe(category.id);
        for (const o of category.options) expect(o.label).not.toBe(o.term);
        expect(new Set(category.options.map((o) => o.label)).size).toBe(category.options.length);
      }
    }
  });

  it('下面那句写出交给模型的描述，念中英以外的语言时提醒一句、不拦', () => {
    const describeTerms = { gender: 'female' };
    expect(vocabularyNote(draft({ describeTerms }), OMNIVOICE_VOCABULARY)).toBe(
      '交给模型的描述：女 · 每类至多挑一项，不挑的那类由模型自己定 · 语言选成中文或英语时还能挑方言或口音',
    );
    expect(vocabularyNote(draft({ language: 'en' }), OMNIVOICE_VOCABULARY)).toContain('英语口音只在念英语时生效');
    expect(describeLanguageNote({ language: '', text: 'こんにちは' })).toContain('可能不像');
    expect(describeLanguageNote({ language: 'zh-TW', text: '' })).toBeNull();
    expect(ttsProblems(draft({ describeTerms, language: 'fr' }), option)).toEqual([]);
    // 念 Space 里的条目时正文不在表单里：和请求一样按空文字算，用英文词条。
    expect(vocabularyNote(draft({ describeTerms: { gender: 'female' }, text: '' }), OMNIVOICE_VOCABULARY)).toContain('交给模型的描述：female · ');
  });
});

describe('描述造声的记录', () => {
  it('重试照原样发描述，不把占位的 voice 当音色发', () => {
    const request = speechRetry(spoken({ voiceDescription: '低沉的老年男声' }));
    expect(request).toMatchObject({ voiceDescription: '低沉的老年男声' });
    expect(request).not.toHaveProperty('voice');
  });

  it('带回表单：自己写的原样，现成的换回界面语言，词表的认回每类一项（中英词条都认）', () => {
    const anchor = DESCRIBE_VOICES.find((v) => v.k === 'anchor')!;
    expect(draftFromJob(spoken({ voiceDescription: '低沉的老年男声' }), VOXCPM2)).toMatchObject({ voiceBy: 'describe', description: '低沉的老年男声' });
    const back = draftFromJob(spoken({ voiceDescription: anchor.prompt }), VOXCPM2)!;
    expect(back).toMatchObject({ voiceBy: 'describe', description: anchor.text });
    expect(back).not.toHaveProperty('voice');
    const terms = (text: string) => draftFromJob(spoken({ voiceDescription: text }), OMNIVOICE)!.describeTerms;
    expect(terms('女， 四川话')).toEqual({ gender: 'female', dialect: '四川话' });
    expect(terms('Male, low pitch, ???')).toEqual({ gender: 'male', pitch: 'low pitch' });
    expect(pickedTerms(terms('女, 四川话')!, OMNIVOICE_VOCABULARY, 'zh')).toHaveLength(2);
  });

  it('VoiceDesign 的内置音色也冻结了描述，但它仍是选的音色', () => {
    const job = spoken({ voiceMode: 'preset', voice: 'zh-male', voiceDescription: 'A calm man' });
    expect(draftFromJob(job, QWEN_DESIGN)).toMatchObject({ voiceBy: 'pick', voice: 'preset:zh-male' });
    expect(speechRetry(job)).toMatchObject({ voice: 'zh-male' });
    expect(speechRetry(job)).not.toHaveProperty('voiceDescription');
    expect(speechMeta(job, '本机')).toContain(' · zh-male · ');
  });

  it('元数据行写现成那句的名字或描述的开头，不写占位', () => {
    const warm = DESCRIBE_VOICES.find((v) => v.k === 'warm')!;
    expect(speechMeta(spoken({ voiceDescription: warm.prompt }), '本机')).toBe(`本机 · ${VOXCPM2.modelId} · ${warm.label} · 2 字`);
    expect(speechMeta(spoken({ voiceDescription: '低沉的老年男声' }), '本机')).toContain(' · 描述的声音：低沉的老年男声 · ');
  });
});

describe('页头标签', () => {
  it('本机模型说在这台电脑上合成，云端说走谁的服务', () => {
    expect(headerChip(local(VOXCPM2))).toBe('在这台电脑上合成 · 不联网');
    expect(headerChip(cloud)).toBe('联网 · OpenAI · 按用量计费');
    expect(headerChip(null)).toBeNull();
  });
});
