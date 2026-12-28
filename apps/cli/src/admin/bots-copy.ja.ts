import type { BotsMessages } from './bots-copy.ts';

export const ja: BotsMessages = {
  help: `使い方:
  baocut bots list                すべてのボット、有効にできる組み込みボット、それぞれの状況
  baocut bots show <bot>          指示、足りないもの、未完了のタスク
  baocut bots enable <bot>        組み込みボットを有効にする、またはアーカイブから戻す
  baocut bots memory <bot>        ボットが覚えていること
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  ボットに仕事を頼み、始まったタスクを返す
    --bot <bot>                   頼むボットの名前か id（既定: デフォルトのボット）
    --file <path>                 使うローカルのファイルかフォルダ（複数回指定可）
    --wait                        すべてのタスクが終わるか、対応が必要になるまで待つ
    --yes                         権限の要求を自動で許可する（質問には自分で答える）
  baocut bots tasks [<bot>] [--all]
                                  未完了のタスクと成果物。--all ですべて表示
  baocut bots task <task id>      1 件のタスク: 手順、報告、質問、すべての成果物
  baocut bots wait <task id>… [--yes]
                                  タスクが終わるか、対応が必要になるまで待つ
  baocut bots reply <task id> <text>
                                  タスクの質問に答える（選択肢の番号か文章）、または話しかける
  baocut bots start|stop|done|reopen <task id>
                                  タスクを開始、停止、完了、再開する`,
  status: {
    suggested: '提案',
    upNext: '次にやること',
    scheduled: '予定',
    working: '作業中',
    needsReview: '確認待ち',
    needsInput: '入力が必要',
    blocked: '停止中',
    waitingOnOthers: 'ほかを待っています',
    done: '完了',
    dismissed: '取りやめ',
    merged: '統合済み',
  },
  tags: { default: 'デフォルト', builtIn: '組み込み', off: 'オフ', archived: 'アーカイブ済み' },
  labels: { instructions: '指示', missing: '足りないもの', tasks: '未完了のタスク', steps: '手順', report: '報告', outputs: '成果物' },
  missingBot: 'ボットの名前か id を指定してください',
  missingMessage: '送る内容を書いてください',
  missingTask: 'タスクの id を指定してください',
  botNotFound: (query: string, names: readonly string[]) => `「${query}」というボットはありません。ボット: ${names.join('、')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `「${query}」という名前のボットが複数あります。id を使ってください: ${ids.join('、')}`,
  botOff: (name: string, id: string) => `${name} はオフかアーカイブ済みです。先に有効にしてください: baocut bots enable ${id}`,
  enabled: (name: string) => `${name} を有効にしました`,
  noTasks: 'タスクはありません',
  noMemory: 'まだ何も覚えていません',
  busy: 'ボットは別の返答中です。終わりしだい送ります',
  fileMissing: (file: string) => `ファイルがありません: ${file}`,
  replyPrompt: '回答（あとで答えるなら空のまま）: ',
  approvalPrompt: '許可しますか？ yes / no（あとで答えるなら空のまま）: ',
  answerYesNo: 'yes か no で答えてください',
  replied: '送りました',
  notStarted: 'このタスクはまだ始まっていません。先に開始してください: baocut bots start <task id>',
  cannotSteer: 'タスクは作業中で、今はメッセージを受け取れません。止まってからもう一度お試しください',
  needsYou: (count: number) => `${count} 件のタスクで対応が必要です`,
};
