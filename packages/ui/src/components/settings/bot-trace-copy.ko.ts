import type { BotTraceMessages } from './bot-trace-copy.ts';

export const ko: BotTraceMessages = {
  title: 'Bot',
  hint: '상태 변화와 보고를 작업별로 확인합니다.',
  bot: 'Bot',
  task: '작업',
  pickTask: '작업 선택',
  botSession: 'Bot 세션',
  taskSession: '작업 세션',
  changes: '상태 변화',
  reports: '보고',
  restarts: '컨텍스트 교체',
  none: '없음',
  delivery: { pending: '아직 전달되지 않음', delivered: '전달됨', superseded: '더 새로운 보고로 대체됨' },
  fallback: 'BaoCut이 작성',
  copy: '복사',
  noBots: '아직 bot이 없습니다',
};
