import type { RcArtifactsMessages } from './rc-artifacts.ts';

export const ko: RcArtifactsMessages = {
  unavailable: "아티팩트를 사용할 수 없습니다: Open Artifacts를 시작하지 못했습니다.",
  unavailableBecause: (p: { reason: string }) => `아티팩트를 사용할 수 없습니다: ${p.reason}`,
  runtimeMissing: "아티팩트를 사용할 수 없습니다: BaoCut에 Open Artifacts 파일이 없습니다. BaoCut을 다시 설치한 뒤 다시 시도하세요.",
  startFailed: "아티팩트를 사용할 수 없습니다: Open Artifacts가 시작되지 않았습니다. 다시 시도하거나 BaoCut을 다시 시작하세요.",
  wrongVersion: "아티팩트를 사용할 수 없습니다: 실행 중인 Open Artifacts가 이 버전의 BaoCut과 맞지 않습니다. BaoCut을 다시 시작한 뒤 다시 시도하세요.",
  disconnected: "Open Artifacts와의 연결이 끊어졌습니다. 잠시 후 다시 시도하세요.",
  sharedUnavailable: "이 아티팩트는 다른 앱과 함께 쓰는 라이브러리에 있으며, 지금은 그 라이브러리를 열 수 없습니다. 잠시 후 다시 시도하세요.",
  collaboratorComment: (p: { title: string }) => `공유한 “${p.title}”에 누군가 댓글을 남겼습니다. 에이전트가 다음에 이 아티팩트를 작업할 때 읽습니다.`,
  notFound: "이 아티팩트를 찾을 수 없습니다. 삭제되었을 수 있습니다.",
  viewGone: "이 아티팩트 보기가 닫혔습니다. 아티팩트를 다시 여세요.",
  confirmAction: (p: { tool: string; action: string }) => `아티팩트에서 “${p.action}” 실행(${p.tool})`,
  skillName: "아티팩트",
  skillSummary: "Open Artifacts로 슬라이드, 문서, 디자인, 표 등을 만듭니다",
};
