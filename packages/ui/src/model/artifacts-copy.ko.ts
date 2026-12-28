import type { ArtifactsMessages } from './artifacts-copy.ts';

export const ko: ArtifactsMessages = {
  kind: '아티팩트',
  opening: '아티팩트를 여는 중…',
  unavailable: '지금은 아티팩트를 사용할 수 없습니다.',
  openFailed: '이 아티팩트를 열 수 없습니다.',
  retry: '다시 시도',
  openInBrowser: '브라우저에서 열기',
  stale: '이 페이지와 Open Artifacts의 연결이 끊어졌습니다. 그 뒤의 변경 사항은 저장되지 않았을 수 있습니다. 남겨 둘 내용은 다시 불러오기 전에 복사해 두세요.',
  reload: '다시 불러오기',
  remote: '페이지가 열리는 데 시간이 걸리고 있습니다. 아티팩트는 BaoCut을 실행 중인 컴퓨터에서만 열 수 있습니다.',
  commentsGoTo: (p: { title: string }) => `이 페이지에서 보낸 댓글은 “${p.title}”(으)로 전달됩니다.`,
  openSession: '세션 열기',
  from: {
    comment: (p: { title: string }) => `“${p.title}”에 대한 댓글`,
    request: (p: { title: string }) => `“${p.title}”에서 보낸 요청`,
    task: (p: { title: string }) => `“${p.title}” 업데이트`,
    page: '아티팩트에 대한 댓글',
  },
  templates: {
    podcastDigest: '팟캐스트 핵심 요약',
  },
  types: {
    slides: '슬라이드',
    docs: '문서',
    design: '디자인',
    designSystem: '디자인 시스템',
    sheets: '시트',
    data: '데이터',
    whiteboard: '화이트보드',
    page: '웹 페이지',
    motion: '애니메이션',
  },
};
