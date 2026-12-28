import type { BackgroundMessages } from './background-copy.ts';

export const ko: BackgroundMessages = {
  dock: '백그라운드 명령',
  summary: (count, current) => (count > 1 ? `${count} · ${current}` : current),
  kind: { shell: '명령', monitor: '모니터링', other: '백그라운드 작업' },
  stop: '중지',
  stopLabel: (title) => `중지: ${title}`,
  stopFailed: (message) => `중지하지 못했습니다: ${message}`,
  stopUnknown: (title) => `중지되었는지 확인하지 못했습니다. 아직 실행 중일 수 있습니다: ${title}`,
  stopUnsupported: '이 에이전트는 백그라운드 명령을 개별적으로 중지할 수 없습니다.',
};
