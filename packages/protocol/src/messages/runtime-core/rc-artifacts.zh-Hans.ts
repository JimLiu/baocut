import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const zhHans: RcArtifactsMessages = {
  unavailable: "作品暂时不可用：Open Artifacts 没能启动。",
  unavailableBecause: (p: { reason: string }) => `作品暂时不可用：${p.reason}`,
  runtimeMissing: "作品暂时不可用：BaoCut 缺少 Open Artifacts 的文件。请重新安装 BaoCut 后再试。",
  startFailed: "作品暂时不可用：Open Artifacts 没有启动。请重试，或重启 BaoCut。",
  wrongVersion: "作品暂时不可用：正在运行的 Open Artifacts 与这个版本的 BaoCut 不匹配。请重启 BaoCut 后再试。",
  disconnected: "与 Open Artifacts 的连接断了，请稍后重试。",
  sharedUnavailable: "这份作品在你的其他应用共用的作品库里，现在打不开那个作品库。请稍后重试。",
  collaboratorComment: (p: { title: string }) => `有人在你分享的「${p.title}」上写了评论。智能体下次处理这份作品时会读到。`,
  notFound: "没有找到这份作品，可能已被删除。",
  viewGone: "这个作品视图已经关闭，请重新打开作品。",
  confirmAction: (p: { tool: string; action: string }) => `对作品执行「${p.action}」（${p.tool}）`,
  skillName: "作品",
  skillSummary: "用 Open Artifacts 做幻灯片、文档、设计稿、表格等可在线编辑的作品",
};
