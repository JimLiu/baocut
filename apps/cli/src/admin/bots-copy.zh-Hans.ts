import type { BotsMessages } from './bots-copy.ts';

export const zhHans: BotsMessages = {
  help: `用法：
  baocut bots list                列出全部 bot、可以启用的内置 bot，以及各自在做什么
  baocut bots show <bot>          说明、还缺什么、没做完的任务
  baocut bots enable <bot>        启用一个内置 bot，或恢复已归档的
  baocut bots memory <bot>        bot 记住了什么
  baocut bots send <message> [--bot <bot>] [--file <path>]… [--wait] [--yes]
                                  给 bot 派活；返回它开了哪几件任务
    --bot <bot>                   派给哪个 bot，写名称或 id（默认：默认 bot）
    --file <path>                 要处理的本机文件或文件夹，可以写多次
    --wait                        等到每件任务都做完或需要你
    --yes                         自动批准权限请求；提问仍留给你回答
  baocut bots tasks [<bot>] [--all]
                                  没做完的任务和成果；--all 列出全部
  baocut bots task <task id>      一件任务：步骤、报告、问题和全部成果
  baocut bots wait <task id>… [--yes]
                                  等到这些任务做完或需要你
  baocut bots reply <task id> <text>
                                  回答任务的提问（选项编号或文字），或对它说一句话
  baocut bots start|stop|done|reopen <task id>
                                  开始、停止、标为完成或重新打开任务`,
  status: {
    suggested: '建议',
    upNext: '接下来',
    scheduled: '定时',
    working: '工作中',
    needsReview: '待你审阅',
    needsInput: '需要你输入',
    blocked: '已停下',
    waitingOnOthers: '等别人',
    done: '已完成',
    dismissed: '已放弃',
    merged: '已合并',
  },
  tags: { default: '默认', builtIn: '内置', off: '未启用', archived: '已归档' },
  labels: { instructions: '说明', missing: '还缺', tasks: '没做完的任务', steps: '步骤', report: '报告', outputs: '成果' },
  missingBot: '请指明 bot 的名称或 id',
  missingMessage: '请写要发送的内容',
  missingTask: '请指明任务的 id',
  botNotFound: (query: string, names: readonly string[]) => `没有名为「${query}」的 bot。现有：${names.join('、')}`,
  botAmbiguous: (query: string, ids: readonly string[]) => `有多个 bot 叫「${query}」，请改用 id：${ids.join('、')}`,
  botOff: (name: string, id: string) => `「${name}」未启用或已归档。先启用：baocut bots enable ${id}`,
  enabled: (name: string) => `「${name}」已启用`,
  noTasks: '没有任务',
  noMemory: '还没有记住什么',
  busy: 'bot 正在回别的话，等它说完就发',
  fileMissing: (file: string) => `没有这个文件：${file}`,
  replyPrompt: '你的回答（留空则以后再答）：',
  approvalPrompt: '允许吗？yes / no（留空则以后再答）：',
  answerYesNo: '请回答 yes 或 no',
  replied: '已发送',
  notStarted: '这件任务还没开始。先开始：baocut bots start <task id>',
  cannotSteer: '任务正忙，现在收不了消息。等它停下再试',
  needsYou: (count: number) => `有 ${count} 件任务需要你`,
};
