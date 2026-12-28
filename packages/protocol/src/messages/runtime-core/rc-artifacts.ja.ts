import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const ja: RcArtifactsMessages = {
  unavailable: "アーティファクトを利用できません: Open Artifacts を起動できませんでした。",
  unavailableBecause: (p: { reason: string }) => `アーティファクトを利用できません: ${p.reason}`,
  runtimeMissing: "アーティファクトを利用できません：BaoCut に Open Artifacts のファイルがありません。BaoCut を再インストールしてから、もう一度お試しください。",
  startFailed: "アーティファクトを利用できません：Open Artifacts が起動しませんでした。もう一度試すか、BaoCut を再起動してください。",
  wrongVersion: "アーティファクトを利用できません：実行中の Open Artifacts がこのバージョンの BaoCut と合っていません。BaoCut を再起動してから、もう一度お試しください。",
  disconnected: "Open Artifacts との接続が切れました。しばらくしてからもう一度お試しください。",
  sharedUnavailable: "このアーティファクトはほかのアプリと共有しているライブラリにあり、今はそのライブラリを開けません。しばらくしてからもう一度お試しください。",
  collaboratorComment: (p: { title: string }) => `共有した「${p.title}」にコメントがありました。エージェントは次にこのアーティファクトを扱うときに読みます。`,
  notFound: "このアーティファクトが見つかりません。削除された可能性があります。",
  viewGone: "このアーティファクトの表示は閉じられました。もう一度開いてください。",
  confirmAction: (p: { tool: string; action: string }) => `アーティファクトで「${p.action}」を実行（${p.tool}）`,
  skillName: "アーティファクト",
  skillSummary: "Open Artifacts でスライド、ドキュメント、デザイン、表などを作成",
};
