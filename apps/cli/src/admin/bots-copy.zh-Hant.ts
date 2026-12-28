import type { BotsMessages } from './bots-copy.ts';

export const zhHant: BotsMessages = {
  help: `用法：
  baocut bots list                列出全部 bot、可以啟用的內建 bot，以及各自在做什麼
  baocut bots show <bot>          說明、還缺什麼、沒做完的任務
  baocut bots enable <bot>        啟用一個內建 bot，或還原已封存的
  baocut bots memory <bot>        bot 記住了什麼
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  給 bot 派工作；傳回它開了哪幾件任務
    --bot <bot>                   派給哪個 bot，寫名稱或 id（預設：預設 bot）
    --file <path>                 要處理的本機檔案或資料夾，可以寫多次
    --wait                        等到每件任務都做完或需要你
    --yes                         自動核准權限要求；提問仍留給你回答
  baocut bots tasks [<bot>] [--all]
                                  沒做完的任務和成果；--all 列出全部
  baocut bots task <task id>      一件任務：步驟、報告、問題和全部成果
  baocut bots wait <task id>… [--yes]
                                  等到這些任務做完或需要你
  baocut bots reply <task id> <text>
                                  回答任務的提問（選項編號或文字），或對它說一句話
  baocut bots start|stop|done|reopen <task id>
                                  開始、停止、標為完成或重新開啟任務`,
  status: {
    suggested: '建議',
    upNext: '接下來',
    scheduled: '定時',
    working: '工作中',
    needsReview: '待你審閱',
    needsInput: '需要你輸入',
    blocked: '已停下',
    waitingOnOthers: '等別人',
    done: '已完成',
    dismissed: '已放棄',
    merged: '已合併',
  },
  tags: { default: '預設', builtIn: '內建', off: '未啟用', archived: '已封存' },
  labels: { instructions: '說明', missing: '還缺', tasks: '沒做完的任務', steps: '步驟', report: '報告', outputs: '成果' },
  missingBot: '請指明 bot 的名稱或 id',
  missingMessage: '請寫要傳送的內容',
  missingTask: '請指明任務的 id',
  botNotFound: (query: string, names: readonly string[]) => `沒有名為「${query}」的 bot。現有：${names.join('、')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `有多個 bot 叫「${query}」，請改用 id：${ids.join('、')}`,
  botOff: (name: string, id: string) => `「${name}」未啟用或已封存。先啟用：baocut bots enable ${id}`,
  enabled: (name: string) => `「${name}」已啟用`,
  noTasks: '沒有任務',
  noMemory: '還沒有記住什麼',
  busy: 'bot 正在回別的話，等它說完就傳送',
  fileMissing: (file: string) => `沒有這個檔案：${file}`,
  replyPrompt: '你的回答（留空則以後再答）：',
  approvalPrompt: '允許嗎？yes / no（留空則以後再答）：',
  answerYesNo: '請回答 yes 或 no',
  replied: '已傳送',
  notStarted: '這件任務還沒開始。先開始：baocut bots start <task id>',
  cannotSteer: '任務正忙，現在收不了訊息。等它停下再試',
  needsYou: (count: number) => `有 ${count} 件任務需要你`,
};
