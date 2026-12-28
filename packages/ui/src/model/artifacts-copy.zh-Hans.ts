import type { ArtifactsMessages } from './artifacts-copy.ts';

export const zhHans: ArtifactsMessages = {
  kind: '作品',
  opening: '正在打开作品…',
  unavailable: '作品暂时不可用。',
  openFailed: '打不开这份作品。',
  retry: '重试',
  openInBrowser: '在浏览器中打开',
  stale: '这个页面与 Open Artifacts 断开过，之后的改动可能没有保存。重新载入前，请先复制要保留的内容。',
  reload: '重新载入',
  remote: '页面迟迟没有打开。作品只能在运行 BaoCut 的那台电脑上打开。',
  commentsGoTo: (p: { title: string }) => `在这个页面上发送的评论会回到「${p.title}」。`,
  openSession: '打开会话',
  from: {
    comment: (p: { title: string }) => `对「${p.title}」的评论`,
    request: (p: { title: string }) => `来自「${p.title}」的请求`,
    task: (p: { title: string }) => `「${p.title}」有新进展`,
    page: '作品上的评论',
  },
  templates: {
    podcastDigest: '播客精华',
  },
  types: {
    slides: '幻灯片',
    docs: '文档',
    design: '设计稿',
    designSystem: '设计系统',
    sheets: '表格',
    data: '数据看板',
    whiteboard: '白板',
    page: '网页',
    motion: '动画',
  },
};
