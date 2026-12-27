import { describe, expect, it } from 'vitest';
import { pastesText, restoreDraft } from './composer-draft.ts';

const clipboard = (data: Record<string, string>, files = true) => ({
  types: [...Object.keys(data), ...(files ? ['Files'] : [])],
  getData: (type: string) => data[type] ?? '',
});

describe('粘贴时文字算不算数', () => {
  it('Word、Excel 的文字带着截图：文字进正文', () => {
    expect(pastesText(clipboard({ 'text/plain': 'Q3 revenue\t42', 'text/html': '<table></table>' }))).toBe(true);
  });

  it('复制文件时的文件名、复制图片时的 HTML 都不算文字', () => {
    expect(pastesText(clipboard({ 'text/plain': 'clip.mp4' }))).toBe(false);
    expect(pastesText(clipboard({ 'text/html': '<img src="a.png">' }))).toBe(false);
    expect(pastesText(clipboard({ 'text/html': '<img src="a.png">', 'text/plain': ' \n' }))).toBe(false);
    expect(pastesText(clipboard({}))).toBe(false);
  });
});

describe('发送没成时放回正文', () => {
  it('等结果时又写的字接在原文后面；没写就是原文', () => {
    expect(restoreDraft('first', 'second')).toBe('first\n\nsecond');
    expect(restoreDraft('first', '')).toBe('first');
    expect(restoreDraft('first', '  ')).toBe('first');
    expect(restoreDraft('', 'second')).toBe('second');
  });
});
