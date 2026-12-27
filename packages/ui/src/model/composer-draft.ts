/** 输入框正文的两条小规则：粘贴时文字算不算数，发送没成时怎么放回去。 */

/**
 * 剪贴板里既有文件又有文字时，文字要不要进正文。从 Word、Excel 复制的文字同时带着一张自己的截图，只收截图就把文字丢了
 * （paseo a3873cfac）。只认带 `text/html` 的：在访达、资源管理器里复制文件时也有 `text/plain`，那只是文件名；在浏览器里
 * 复制图片时有 `text/html` 而没有文字。
 */
export function pastesText(data: Pick<DataTransfer, 'types' | 'getData'>): boolean {
  return data.types.includes('text/html') && data.getData('text/plain').trim() !== '';
}

/** 发送没成，把原文放回输入框；等结果时又写的字接在后面，不盖掉。 */
export function restoreDraft(original: string, typed: string): string {
  return [original, typed].filter((text) => text.trim()).join('\n\n');
}
