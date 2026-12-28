import { defineCatalog } from '../../message-ref.ts';
import { zhHans } from './rc-bot.zh-Hans.ts';
import { zhHant } from './rc-bot.zh-Hant.ts';
import { ja } from './rc-bot.ja.ts';
import { ko } from './rc-bot.ko.ts';
import { es } from './rc-bot.es.ts';
import { fr } from './rc-bot.fr.ts';
import { de } from './rc-bot.de.ts';
import { nl } from './rc-bot.nl.ts';
import { ptBR } from './rc-bot.pt-BR.ts';
import { it } from './rc-bot.it.ts';
import { ru } from './rc-bot.ru.ts';
import { pl } from './rc-bot.pl.ts';
import { tr } from './rc-bot.tr.ts';
import { vi } from './rc-bot.vi.ts';

/**
 * Bot 模式（docs/design/bot-mode）里 Runtime 自己写给用户的文字：任务的原因与问题、兜底转述、提醒、通知、静态的第一条消息、
 * 方法的错误。智能体看的指令与工具说明不在这里（英文，写在 `runtime-core/src/bot/`）。
 */
const en = {
  // ---- 频道 ----
  mainChannelName: 'Everything',
  channelNotFound: (p: { id: string }) => `Channel not found: ${p.id}`,
  groupNotFound: (p: { id: string }) => `Group not found: ${p.id}`,
  mainChannelLocked: "The default channel can't be archived or deleted.",
  channelArchived: 'This channel is archived. Restore it before working in it.',
  channelDeleteCountsChanged: 'The number of tasks or scheduled tasks in this channel changed. Check again before deleting.',
  memoryVersionConflict: 'The memory changed since you opened it. Review the latest version and try again.',
  memoryTooLarge: (p: { max: number }) => `Memory can be at most ${p.max} KB. Tidy it up before adding more.`,
  memorySensitive: "Don't put keys, passwords, ID numbers or card numbers in memory.",
  accessAboveChannelMax: "The task's access mode can't be higher than the channel's limit.",

  // ---- 任务 ----
  workItemNotFound: (p: { id: string }) => `Task not found: ${p.id}`,
  workItemCursorInvalid: 'The position in the task list is not valid. Load the list again.',
  transitionDenied: (p: { from: string; event: string }) => `This task can't do "${p.event}" while it is ${p.from}.`,
  textHasLinkOrNumber: 'Task text should not contain links, email addresses or long numbers. Put them in resources instead.',
  titleByUser: "You wrote this title, so the agent can't change it.",
  userTasksNoThread: "Your own tasks don't start a thread.",
  stoppedByYou: 'You stopped this.',
  continueOrStop: 'Keep going or stop?',
  optionContinue: 'Continue',
  optionStop: 'Stop',
  stalledNoProgress: (p: { minutes: number }) => `No progress for ${p.minutes} minutes.`,
  stalledJobHung: (p: { job: string }) => `${p.job} has gone quiet for much longer than expected.`,
  stalledBudget: 'This task has used 80% of its budget.',
  interruptedOnExit: 'Interrupted when BaoCut last quit.',
  threadLost: "This task's thread is missing.",
  agentUnavailable: (p: { agent: string }) => `${p.agent} isn't available right now, so this task couldn't run. Check it in Settings, then continue.`,
  agentNoneReady: 'No agent is ready yet. Install one or sign in under Settings › Agents.',
  agentNotInstalled: (p: { agent: string }) => `${p.agent} isn't installed.`,
  agentOutdated: (p: { agent: string }) => `${p.agent} needs an update before it can run.`,
  agentSignedOut: (p: { agent: string }) => `${p.agent} isn't signed in.`,
  agentTurnedOff: (p: { agent: string }) => `${p.agent} is turned off in Settings.`,
  agentNotRegistered: (p: { agent: string }) => `There is no agent called ${p.agent} any more.`,
  agentBroken: (p: { agent: string }) => `${p.agent} can't start right now.`,
  agentModelGone: (p: { agent: string; model: string }) => `${p.agent} no longer has the model ${p.model}. Pick another model.`,
  agentEffortGone: (p: { model: string; effort: string }) => `${p.model} doesn't have the reasoning effort ${p.effort}. Pick another one.`,
  agentTaskStopped: (p: { reason: string }) => `${p.reason} You can switch just this task to another agent, or fix it and try again.`,
  agentSwitched: (p: { choice: string }) => `Switched to ${p.choice}. Continue when you're ready.`,
  filesMissing: (p: { files: string; more: number }) => `Some of the files you gave aren't where they were: ${p.files}${p.more ? ` and ${p.more} more` : ''}. Put them back or reconnect the drive, then continue. Or tell this task what to use instead.`,
  projectNotFound: "That project isn't in BaoCut any more. Pick another one.",
  projectMissing: (p: { name: string; dir: string }) => `The folder of the project ${p.name} isn't there: ${p.dir}. Reconnect the drive, or pick another place in the bot's settings, then continue.`,
  filesHaveVideos: (p: { videos: number }) =>
    `${p.videos === 1 ? 'A video is' : `${p.videos} videos are`} still in this bot's own folder. Move ${p.videos === 1 ? 'it' : 'them'} to a project first, or choose to delete ${p.videos === 1 ? 'it' : 'them'} too.`,
  needsYouToRun: (p: { agent: string }) => `This step needs you here: ${p.agent} can't ask for approval step by step. Continue now?`,
  approvalWaiting: (p: { summary: string }) => `Waiting for your approval: ${p.summary}`,
  youAnswered: (p: { text: string }) => `You answered: ${p.text}`,
  youConfirmedDone: 'You confirmed it is done.',
  youReopened: 'You reopened this task.',
  previousQuestion: (p: { text: string }) => `Earlier question: ${p.text}`,
  implicitReopenNote: (p: { what: string }) => `The thread changed ${p.what} after the task was resolved.`,
  movedFrom: (p: { channel: string }) => `Moved from ${p.channel}.`,
  queued: (p: { position: number }) => `Waiting for a free slot (#${p.position}).`,
  revertUserEdits: (p: { video: string; version: number }) => `You edited ${p.video} in version ${p.version}, so only undoing the agent's changes isn't possible.`,
  revertMixedVersion: (p: { video: string; version: number }) =>
    `Version ${p.version} of ${p.video} mixes your edits with the agent's, so only undoing the agent's changes isn't possible.`,

  // ---- 频道对话里 Runtime 写的 ----
  fallbackRelay: (p: { title: string; headline: string }) => `${p.title}: ${p.headline}`,
  reminder: (p: { title: string }) => `Reminder: ${p.title}`,
  reminderOverdue: (p: { title: string; date: string }) => `${p.title} was due on ${p.date}. It's still open.`,
  reminderStale: (p: { title: string; days: number }) => `${p.title} has been waiting on you for ${p.days} days.`,
  welcome:
    "Tell me what you want done with your videos and I'll take care of it, and I'll check in when something needs you.",
  welcomeWithProjects: (p: { projects: number; videos: number }) =>
    `I can see ${p.projects} projects with ${p.videos} videos. Tell me what you want done and I'll take care of it.`,
  starterSummarize: 'Summarize a video',
  starterSummarizeText: 'Summarize my latest video for me',
  starterCaptions: 'Add captions',
  starterCaptionsText: 'Add captions to my latest video',
  starterHighlights: 'Find highlights',
  starterHighlightsText: 'Find the best moments in my latest video',
  markDone: 'Mark done',
  handoffDriver: (p: { agent: string }) => `Continuing with ${p.agent}.`,
  editedMessage: 'You edited this message.',
  reactionYes: 'Yes',
  reactionNo: 'No',
  approvalNeedsYou: 'An approval is waiting for you.',
  makeNoGenerator: 'No text model is set up, so suggestions are not available.',
  scheduleNotReady: 'Scheduled tasks are not available right now.',
  proposalChannelExists: 'A channel with this name already exists.',
  dependencyWaiting: (p: { title: string }) => `Waiting for "${p.title}".`,
  lateStart: (p: { minutes: number }) => `Started ${p.minutes} minutes late.`,

  // ---- 通知 ----
  notifyNeedsReview: (p: { title: string }) => `${p.title} is ready for you to review`,
  notifyNeedsInput: (p: { title: string }) => `${p.title} needs your answer`,
  notifyStalled: (p: { title: string }) => `${p.title} is stuck`,
  notifyReminder: (p: { title: string }) => `Reminder: ${p.title}`,

  // ---- 提议 ----
  proposalNotFound: 'This card is no longer available.',
  proposalHandled: 'This card was already handled.',
  chipStale: 'These suggestions are out of date.',
  userOnly: 'Only the user can do this.',
  notReady: 'Bot mode is not ready yet.',
  automationPaused: 'Automation is paused.',
};

export type RcBotMessages = typeof en;

export const RcBot = defineCatalog('rcBot', en, { 'zh-Hans': zhHans, 'zh-Hant': zhHant, ja, ko, es, fr, de, nl, 'pt-BR': ptBR, it, ru, pl, tr, vi });
