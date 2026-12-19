import type { TranscribeSpeakersMessages } from './transcribe-speakers.ts';

export const ko: TranscribeSpeakersMessages = {
  packFallback: '화자 구분',
  builtinNote: (model: string) => `${model} 모델이 전사하는 동안 직접 화자를 구분합니다`,
  builtinSummary: '화자 식별 · 모델에 내장',
  noneNote: (model: string) => `${model} 모델은 화자를 구분하지 않습니다. 필요하면 로컬 모델이나 화자 구분이 내장된 서비스로 바꾸세요`,
  missingNote: (pack: string, size: string | null) => `화자를 구분하려면 먼저 “${pack}”${size ? `(${size})` : ''} 모델을 다운로드하세요`,
  missingSummary: '화자 식별 · 먼저 모델 다운로드 필요',
  onNote: '전사 후 “화자 구분”이 문장마다 화자를 표시하며, 자막과 전사본에 이름이 포함됩니다',
  summaryOn: '화자 식별',
  offNote: '화자를 구분하지 않습니다. 자막과 전사본에 이름이 포함되지 않습니다',
  summaryOff: '화자 식별 안 함',
  downloading: (pack: string, pct: number | null) => `“${pack}” 다운로드 중${pct === null ? '…' : ` · ${pct}%`}`,
  cleanLabel: "군말 빼기",
  cleanOnNote: "말하려던 내용대로 전사합니다. “음, 그” 같은 군말과 다시 말하느라 끊긴 반쪽 문장은 넣지 않아 자막이 깔끔해집니다. 대신 “잘라낼 곳 찾기”에서 이런 부분을 찾을 수 없으니, 잘라내려면 끄세요.",
  cleanOffNote: "말한 그대로 전사합니다. 군말과 다시 말한 부분이 남아 있어 “잘라낼 곳 찾기”가 잘라낼 곳을 찾을 수 있습니다. 자막만 필요하면 켜서 전사본을 깔끔하게 만드세요.",
  cleanSummary: "군말 빼기",
};
