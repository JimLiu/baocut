import { existsSync } from 'node:fs';
import type { Interface } from 'node:readline/promises';
import { applyWorkItemsEvent } from '@baocut/client';
import { RpcError, isApprovalQuestion, newId, type Channel, type Id, type RpcResult, type WorkItem, type WorkItemsSnapshot } from '@baocut/protocol';
import { CliError, EXIT, type ExitCode } from '../envelope.ts';
import { M } from './bots-copy.ts';
import {
  botId,
  botRow,
  botTargets,
  findBot,
  formatBot,
  formatBots,
  formatTask,
  formatTasks,
  isOff,
  isSettled,
  isStuck,
  parseBotsArgs,
  planReply,
  questionLines,
  taskLine,
  tasksOfTurn,
  type BotTarget,
} from './bots-output.ts';
import { M as CHAT } from './chat-copy.ts';
import { absolutePath, defineNoun, type AdminRun } from './context.ts';
import { followTurn, openPrompt } from './follow.ts';

/** bot 正在回别的话时，隔多久再发一次。 */
const BUSY_RETRY_MS = 1000;

interface BotsValues {
  bot?: string | undefined;
  file?: string[] | undefined;
  wait?: boolean | undefined;
  yes?: boolean | undefined;
  all?: boolean | undefined;
}

/**
 * `baocut bots`：给 bot 派活、看任务与全部成果（docs/design/bots §8.5）。走公共 RPC，与界面同一套规则；bot 自己的工具不进 CLI。
 *
 * `send` 在 bot 答完这句话时返回：任务往往要做很久，返回的是它开了哪几件。`--wait` 接着等到每一件都做完或需要用户，
 * 有需要用户的以退出码 2 结束。任务会话里的审批与提问都在任务的 `question` 上，终端里等的时候当场问，别处用 `reply` 答；
 * 没有人在终端前时不替用户拒绝，留给之后回答。
 */
export const bots = defineNoun({
  name: 'bots',
  get usage() {
    return M.help;
  },
  options: {
    bot: { type: 'string' },
    file: { type: 'string', multiple: true },
    wait: { type: 'boolean' },
    yes: { type: 'boolean' },
    all: { type: 'boolean' },
  },
  async run(ctx) {
    const { client, values } = ctx;
    const command = ctx.parse(() => parseBotsArgs(ctx.args));
    switch (command.kind) {
      case 'list': {
        const targets = botTargets(await client.request('channels.list', {}));
        return ctx.done({ bots: targets.map(botRow) }, formatBots(targets));
      }
      case 'show': {
        const bot = await pickBot(ctx, command.bot);
        const readiness = await client.request('channels.readiness', bot.channel ? { channelId: bot.channel.id } : { definitionId: bot.definition!.id });
        const tasks = bot.channel ? await openTasks(ctx, bot.channel.id) : [];
        return ctx.done({ channel: bot.channel, definition: bot.definition, readiness, tasks }, formatBot(bot, readiness, tasks));
      }
      case 'enable': {
        const bot = await pickBot(ctx, command.bot);
        if (isOff(bot)) await client.request('channels.setDefinitionEnabled', { definitionId: bot.definition!.id, enabled: true });
        else if (bot.channel?.archived) await client.request('channels.unarchive', { id: bot.channel.id });
        return ctx.done({ id: botId(bot), enabled: true }, [M.enabled(bot.name)]);
      }
      case 'memory': {
        const bot = await pickBot(ctx, command.bot);
        const memory = bot.channel ? await client.request('channels.readMemory', { id: bot.channel.id }) : { content: '', version: 0 };
        return ctx.done(memory, [memory.content.trim() || M.noMemory]);
      }
      case 'send':
        return send(ctx, command.message);
      case 'tasks': {
        const directory = await client.request('channels.list', {});
        const targets = botTargets(directory);
        const picked = command.bot === null ? targets.filter((bot) => bot.channel && !bot.channel.archived) : [ctx.parse(() => findBot(targets, command.bot))];
        const rows = await Promise.all(
          picked.map(async (bot) => ({
            bot: { id: botId(bot), name: bot.name },
            tasks: !bot.channel ? [] : values.all ? await allTasks(ctx, bot.channel.id) : await openTasks(ctx, bot.channel.id),
          })),
        );
        const lines = rows.filter((row) => row.tasks.length).flatMap((row) => [...(command.bot === null ? [row.bot.name] : []), ...formatTasks(row.tasks)]);
        return ctx.done({ bots: rows }, lines.length ? lines : [M.noTasks]);
      }
      case 'task': {
        const detail = await client.request('workItems.get', { id: command.taskId });
        return ctx.done(detail, formatTask(detail.item, detail.reports));
      }
      case 'wait': {
        const items = await Promise.all(command.taskIds.map(async (id) => (await client.request('workItems.get', { id })).item));
        return finish(ctx, {}, await waitForTasks(ctx, items, values.yes === true));
      }
      case 'reply': {
        const { item } = await client.request('workItems.get', { id: command.taskId });
        await reply(ctx, item, command.text);
        return ctx.done({ taskId: item.id }, [M.replied], `baocut bots wait ${item.id}`);
      }
      case 'stop': {
        const { item } = await client.request('workItems.stop', { id: command.taskId });
        return ctx.done({ item }, formatTasks([item]));
      }
      case 'start': {
        const { item: current } = await client.request('workItems.get', { id: command.taskId });
        const event = current.status === 'suggested' ? ({ type: 'accept', start: true } as const) : ({ type: 'start' } as const);
        const { item } = await client.request('workItems.transition', { id: command.taskId, event });
        return ctx.done({ item }, formatTasks([item]));
      }
      case 'done':
      case 'reopen': {
        const event = command.kind === 'done' ? ({ type: 'resolve', evidence: null } as const) : ({ type: 'reopen' } as const);
        const { item } = await client.request('workItems.transition', { id: command.taskId, event });
        return ctx.done({ item }, formatTasks([item]));
      }
    }
  },
});

type Ctx = AdminRun<BotsValues>;

async function pickBot(ctx: Ctx, query: string | null): Promise<BotTarget> {
  const directory = await ctx.client.request('channels.list', {});
  return ctx.parse(() => findBot(botTargets(directory), query));
}

/** 没解决的任务（建议不算）。 */
async function openTasks(ctx: Ctx, channelId: Id): Promise<WorkItem[]> {
  return (await allTasks(ctx, channelId)).filter((item) => item.status !== 'resolved' && item.status !== 'suggested');
}

async function allTasks(ctx: Ctx, channelId: Id): Promise<WorkItem[]> {
  return (await ctx.client.request('workItems.list', { channelId })).items;
}

/** 能派活的 bot 的频道：启用了还没用过的内置 bot 这时候建出来；没启用、归档的不替用户打开。 */
async function channelFor(ctx: Ctx, bot: BotTarget): Promise<Channel> {
  if (isOff(bot) || bot.channel?.archived) {
    throw new CliError('BOT_NOT_ENABLED', M.botOff(bot.name, botId(bot)));
  }
  if (bot.channel) return bot.channel;
  const started = bot.definition!.isDefault
    ? await ctx.client.request('channels.ensureMain', {})
    : await ctx.client.request('channels.startDefinition', { definitionId: bot.definition!.id });
  return started.channel;
}

async function send(ctx: Ctx, message: string): Promise<ExitCode> {
  const { client, values } = ctx;
  const localPaths = (values.file ?? []).map((file) => absolutePath(file, ctx.cwd));
  const missing = localPaths.find((file) => !existsSync(file));
  if (missing) throw ctx.usageError(M.fileMissing(missing));
  const channel = await channelFor(ctx, await pickBot(ctx, values.bot ?? null));
  const before = await allTasks(ctx, channel.id);
  const commandId = newId('cmd');
  const turn = await followTurn(ctx, {
    conversationId: channel.conversationId,
    yes: values.yes === true,
    send: async () => {
      for (let told = false; ; told = true) {
        try {
          const sent = await client.request('conversations.send', {
            conversationId: channel.conversationId,
            text: message,
            commandId,
            ...(localPaths.length ? { localPaths } : {}),
          });
          return sent.taskId;
        } catch (error) {
          if (!(error instanceof RpcError && error.code === 'busy')) throw error;
          if (!told) ctx.log(M.busy);
          await new Promise((resolve) => setTimeout(resolve, BUSY_RETRY_MS));
        }
      }
    },
  });
  const base = { botId: channel.id, conversationId: channel.conversationId, taskId: turn.taskId };
  if (turn.status === 'failed') {
    return ctx.fail({ code: 'TASK_FAILED', message: turn.error ?? CHAT.taskFailed, ...base });
  }
  const reply = turn.items
    .flatMap((item) => (item.kind === 'agent-message' ? [item.text] : []))
    .join('\n\n');
  const started = new Set(turn.items.flatMap((item) => (item.kind === 'work-item-ref' ? [item.workItemId] : [])));
  const tasks = tasksOfTurn(before, await allTasks(ctx, channel.id), started);
  const result = { ...base, status: turn.status, reply };
  if (values.wait && tasks.length) return finish(ctx, result, await waitForTasks(ctx, tasks, values.yes === true));
  const next = tasks.length ? `baocut bots wait ${tasks.map((item) => item.id).join(' ')}` : null;
  return ctx.done({ ...result, tasks }, formatTasks(tasks), next);
}

/** 等完了：每件任务与它的全部成果。有停在用户这里的，用退出码 2 说明，`tasks` 里带着在问什么。 */
function finish(ctx: Ctx, result: Record<string, unknown>, tasks: WorkItem[]): ExitCode {
  const stuck = tasks.filter(isStuck);
  if (!stuck.length) return ctx.done({ ...result, tasks }, formatTasks(tasks));
  if (!ctx.output.json) for (const line of formatTasks(tasks)) ctx.log(line);
  return ctx.fail(
    { code: 'BOT_TASK_NEEDS_USER', message: M.needsYou(stuck.length), next: `baocut bots reply ${stuck[0]!.id} <text>`, ...result, tasks },
    EXIT.actionRequired,
  );
}

/** 等到每一件都做完、需要用户或停下。状态变了打一行；终端里当场问，`--yes` 只替用户批准审批，不替用户回答提问。 */
async function waitForTasks(ctx: Ctx, tasks: readonly WorkItem[], yes: boolean): Promise<WorkItem[]> {
  const rl = openPrompt(yes);
  const byChannel = new Map<Id, Id[]>();
  for (const item of tasks) byChannel.set(item.channelId, [...(byChannel.get(item.channelId) ?? []), item.id]);
  // 几件同时问时一个一个来。
  let asking: Promise<void> = Promise.resolve();
  const ask = (item: WorkItem): Promise<boolean> => {
    const answer = asking.then(() => answerNow(ctx, item, rl, yes));
    asking = answer.then(
      () => {},
      () => {},
    );
    return answer;
  };
  try {
    const settled = (await Promise.all([...byChannel].map(([channelId, ids]) => waitInChannel(ctx, channelId, ids, ask)))).flat();
    return tasks.map((item) => settled.find((done) => done.id === item.id) ?? item);
  } finally {
    rl?.close();
  }
}

function waitInChannel(ctx: Ctx, channelId: Id, ids: readonly Id[], ask: (item: WorkItem) => Promise<boolean>): Promise<WorkItem[]> {
  const { client } = ctx;
  let offState = (): void => {};
  let unsubscribe = (): void => {};
  let state: WorkItemsSnapshot | null = null;
  const printed = new Map<Id, string>();
  /** 每件任务问过的那一次（问题出现的时刻）：答过的等它往前走，没答的就停在这里。 */
  const asked = new Map<Id, { key: string; answered: boolean | null }>();
  const waiting = new Promise<WorkItem[]>((resolve, reject) => {
    offState = client.onState((s) => {
      if (s.status === 'disconnected' || s.status === 'incompatible') reject(new CliError('RUNTIME_UNAVAILABLE', CHAT.disconnected(s.reason)));
    });
    const check = (): void => {
      if (!state) return;
      const items = ids.flatMap((id) => state!.items.find((item) => item.id === id) ?? []);
      let open = false;
      for (const item of items) {
        const line = taskLine(item);
        if (printed.get(item.id) !== line) ctx.log(line);
        printed.set(item.id, line);
        if (!isSettled(item, state.reports)) {
          open = true;
          continue;
        }
        if (!item.question || !isStuck(item)) continue;
        const key = `${item.active?.since}/${item.question.approvalId ?? ''}/${item.question.text}`;
        const last = asked.get(item.id);
        if (last?.key === key) {
          if (last.answered !== false) open = true;
          continue;
        }
        const entry: { key: string; answered: boolean | null } = { key, answered: null };
        asked.set(item.id, entry);
        open = true;
        ask(item).then((answered) => {
          entry.answered = answered;
          check();
        }, reject);
      }
      if (!open) resolve(items);
    };
    unsubscribe = client.subscribeWorkItems(channelId, {
      snapshot: (snapshot) => {
        state = snapshot;
        check();
      },
      event: (event) => {
        if (!state) return;
        state = applyWorkItemsEvent(state, event);
        check();
      },
    });
  });
  return waiting.finally(() => {
    offState();
    unsubscribe();
  });
}

/** 等的时候当场回答一件任务在问的；没答（不在终端里、留空）时返回 false，任务停在那里等之后再答。 */
async function answerNow(ctx: Ctx, item: WorkItem, rl: Interface | null, yes: boolean): Promise<boolean> {
  const approval = item.question && isApprovalQuestion(item.question);
  if (yes && approval) {
    for (const line of questionLines(item)) ctx.log(line);
    ctx.log(`  ${CHAT.autoApproved}`);
    await reply(ctx, item, 'yes');
    return true;
  }
  if (!rl) return false;
  for (const line of questionLines(item)) ctx.log(line);
  for (;;) {
    const text = (await rl.question(`  ${approval ? M.approvalPrompt : M.replyPrompt}`)).trim();
    if (!text) return false;
    try {
      await reply(ctx, item, text);
      return true;
    } catch (error) {
      if (!(error instanceof CliError && error.code === 'INVALID_ARGUMENTS')) throw error;
      ctx.log(`  ${error.message}`);
    }
  }
}

async function reply(ctx: Ctx, item: WorkItem, text: string): Promise<void> {
  const { client } = ctx;
  const plan = ctx.parse(() => planReply(item.question, text));
  if (plan.via === 'runtime') {
    if (plan.resume) await client.request('workItems.transition', { id: item.id, event: { type: 'unblocked', cause: 'user' } });
    else await client.request('workItems.stop', { id: item.id });
    return;
  }
  const conversationId = item.threadId;
  if (!conversationId) throw new CliError('BOT_TASK_NOT_STARTED', M.notStarted);
  if (plan.via === 'approval') {
    await client.request('agents.respondToApproval', { conversationId, approvalId: plan.approvalId, decision: plan.allow ? 'accept' : 'decline' });
    return;
  }
  if (plan.via === 'card') {
    await client.request('agents.answerQuestion', { conversationId, approvalId: plan.approvalId, answers: { [plan.questionId]: [plan.answer] } });
    return;
  }
  const message = { conversationId, text: plan.text, commandId: newId('cmd') };
  try {
    await client.request('conversations.send', message);
  } catch (error) {
    if (!(error instanceof RpcError && error.code === 'busy')) throw error;
    // 正在做的任务：把话插进这一回合。
    const steered: RpcResult<'conversations.steer'> = await client.request('conversations.steer', message);
    if (steered.status !== 'steered') throw new CliError('BOT_TASK_BUSY', M.cannotSteer);
  }
}
