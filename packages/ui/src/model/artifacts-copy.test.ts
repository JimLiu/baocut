import { describe, expect, it } from 'vitest';
import { artifactKindLabel, artifactSourceLabel, artifactTypeLabel } from './artifacts-copy.ts';

describe('作品的种类与来由', () => {
  it('按播客精华模板做的写模板的名字，别的模板与没有模板的写类型；自装的类型没有译名', () => {
    expect(artifactKindLabel({ type: 'docs', template: 'podcast-digest' })).toBe('播客精华');
    expect(artifactKindLabel({ type: 'docs', template: 'weekly-report' })).toBe(artifactTypeLabel('docs'));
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
