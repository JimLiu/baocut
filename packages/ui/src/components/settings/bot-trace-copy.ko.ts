import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ko: BotTraceMessages = {
  title: 'Bot',
  hint: '상태 변화, 보고, 자동 실행을 작업별로 확인합니다.',
  bot: 'Bot',
  task: '작업',
  pickTask: '작업 선택',
  botSession: 'Bot 세션',
  taskSession: '작업 세션',
  changes: '상태 변화',
  reports: '보고',
  runs: '자동 제안 실행',
  restarts: '컨텍스트 교체',
  none: '없음',
  delivery: { pending: '아직 전달되지 않음', delivered: '전달됨', superseded: '더 새로운 보고로 대체됨' },
  fallback: 'BaoCut이 작성',
  run: (drafted, shown) => `${drafted}개 작성, ${shown}개 표시`,
  skipped: (reason) => `실행 안 함: ${reason}`,
  failed: (error) => `실패: ${error}`,
  trigger: { manual: '수동', 'channel-created': '새 bot', 'item-resolved': '작업 완료', 'thread-report': '보고의 후속 작업', 'new-media': '새 파일' },
  copy: '복사',
  noBots: '아직 bot이 없습니다',
};
