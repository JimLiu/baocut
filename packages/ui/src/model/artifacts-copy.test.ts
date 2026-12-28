import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLocale, type Locale } from '@baocut/protocol';
import { artifactKindLabel, artifactSourceLabel, artifactTypeLabel } from './artifacts-copy.ts';

describe('作品的种类与来由', () => {
  // 测试进程把语言钉在简体中文，换的时候连环境变量一起换。
  const speak = (locale: Locale) => {
    vi.stubEnv('BAOCUT_LOCALE', locale);
    setLocale(locale);
  };
  afterEach(() => {
    vi.unstubAllEnvs();
    setLocale('zh-Hans');
  });

  it('用模板做的写模板的名字，按界面语言；没有这种语言的用它自己的名字', () => {
    const template = { slug: 'podcast-digest', name: 'Podcast digest', names: { 'zh-CN': '播客精华' } };
    expect(artifactKindLabel({ type: 'docs', template })).toBe('播客精华');
    speak('zh-Hant');
    expect(artifactKindLabel({ type: 'docs', template })).toBe('播客精华');
    speak('ja');
    expect(artifactKindLabel({ type: 'docs', template })).toBe('Podcast digest');
  });

  it('没用模板、模板没有名字的写类型，不显示模板 id；自装的类型没有译名', () => {
    expect(artifactKindLabel({ type: 'docs', template: { slug: 'weekly-report' } })).toBe(artifactTypeLabel('docs'));
    expect(artifactKindLabel({ type: 'docs' })).toBe(artifactTypeLabel('docs'));
    expect(artifactTypeLabel('my-type')).toBe('作品');
  });

  it('来由写作品的标题；旧条目没有来源、作品没有标题时用笼统的说法', () => {
    const source = { url: 'open-artifacts://artifact/a1', title: '季度回顾', reason: 'comment' as const };
    expect(artifactSourceLabel(source)).toContain('季度回顾');
    expect(artifactSourceLabel({ ...source, reason: 'task' })).not.toBe(artifactSourceLabel(source));
    expect(artifactSourceLabel({ ...source, title: '' })).toBe(artifactSourceLabel(undefined));
  });
});
