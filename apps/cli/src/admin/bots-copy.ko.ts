import type { BotsMessages } from './bots-copy.ts';

export const ko: BotsMessages = {
  help: `사용법:
  baocut bots list                모든 봇, 켤 수 있는 기본 제공 봇, 각 봇의 현황
  baocut bots show <bot>          지침, 아직 필요한 것, 끝나지 않은 작업
  baocut bots enable <bot>        기본 제공 봇을 켜거나 보관된 봇을 되돌리기
  baocut bots memory <bot>        봇이 기억하는 내용
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  봇에게 일을 맡기고, 시작된 작업을 반환
    --bot <bot>                   맡길 봇의 이름 또는 id(기본값: 기본 봇)
    --file <path>                 작업할 로컬 파일이나 폴더. 여러 번 쓸 수 있음
    --wait                        모든 작업이 끝나거나 확인이 필요할 때까지 대기
    --yes                         권한 요청을 자동으로 승인(질문은 직접 답변)
  baocut bots tasks [<bot>] [--all]
                                  끝나지 않은 작업과 결과물. --all이면 모두 표시
  baocut bots task <task id>      작업 하나: 단계, 보고, 질문, 모든 결과물
  baocut bots wait <task id>… [--yes]
                                  작업이 끝나거나 확인이 필요할 때까지 대기
  baocut bots reply <task id> <text>
                                  작업의 질문에 답하거나(선택지 번호 또는 글) 메시지 보내기
  baocut bots start|stop|done|reopen <task id>
                                  작업 시작, 중지, 완료 표시, 다시 열기`,
  status: {
    suggested: '제안',
    upNext: '다음 할 일',
    scheduled: '예약됨',
    working: '작업 중',
    needsReview: '검토 대기',
    needsInput: '입력 필요',
    blocked: '멈춤',
    waitingOnOthers: '다른 작업 대기',
    done: '완료',
    dismissed: '취소됨',
    merged: '병합됨',
  },
  tags: { default: '기본', builtIn: '기본 제공', off: '꺼짐', archived: '보관됨' },
  labels: { instructions: '지침', missing: '아직 필요한 것', tasks: '끝나지 않은 작업', steps: '단계', report: '보고', outputs: '결과물' },
  missingBot: '봇의 이름 또는 id를 지정하세요',
  missingMessage: '보낼 내용을 적으세요',
  missingTask: '작업의 id를 지정하세요',
  botNotFound: (query: string, names: readonly string[]) => `“${query}”라는 봇이 없습니다. 봇: ${names.join(', ')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `“${query}”라는 봇이 여러 개입니다. id를 쓰세요: ${ids.join(', ')}`,
  botOff: (name: string, id: string) => `${name} 봇이 꺼져 있거나 보관되어 있습니다. 먼저 켜세요: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} 봇을 켰습니다`,
  noTasks: '작업이 없습니다',
  noMemory: '아직 기억한 내용이 없습니다',
  busy: '봇이 다른 답변을 하고 있습니다. 끝나면 바로 보냅니다',
  fileMissing: (file: string) => `파일이 없습니다: ${file}`,
  replyPrompt: '답변(나중에 답하려면 비워 두세요): ',
  approvalPrompt: '허용할까요? yes / no(나중에 답하려면 비워 두세요): ',
  answerYesNo: 'yes 또는 no로 답하세요',
  replied: '보냈습니다',
  notStarted: '아직 시작하지 않은 작업입니다. 먼저 시작하세요: baocut bots start <task id>',
  cannotSteer: '작업이 진행 중이라 지금은 메시지를 받을 수 없습니다. 멈춘 뒤 다시 시도하세요',
  needsYou: (count: number) => `확인이 필요한 작업이 ${count}개 있습니다`,
};
