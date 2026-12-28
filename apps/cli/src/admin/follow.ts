import readline from 'node:readline/promises';
import { applyConversationEvent } from '@baocut/client';
import {
  localizeText,
  type AccessMode,
  type AgentQuestion,
  type AgentQuestionAnswers,
  type ApprovalDecision,
  type ConversationSnapshot,
  type Id,
  type TimelineItem,
} from '@baocut/protocol';
import { CliError } from '../envelope.ts';
import { describeApprovalRequest, formatMode } from './approvals-output.ts';
import { M } from './chat-copy.ts';
import type { AdminRun } from './context.ts';

/**
 * 在一个会话里发一条消息并跟到这次任务结束：`baocut chat` 与 `baocut bots send` 共用。给人读时回复正文流到 stdout、工具调用与提示
 * 流到 stderr；`--json` 时过程全部写 stderr，stdout 只留给最后的信封。
 * 审批：`yes` 自动批准（仅当前会话）；终端里逐个问；不在终端里又没给 `yes` 时拒绝并说明。
 */
export interface TurnResult {
  taskId: Id;
  status: string;
  error: string | null;
  /** 这一回合的条目（跟到结束那一刻）。 */
  items: TimelineItem[];
}

export async function followTurn(
  ctx: AdminRun<unknown>,
  options: {
    conversationId: Id;
    yes: boolean;
    /** 发消息，返回这次任务的 id；订阅好之后才调用。 */
    send: () => Promise<Id>;
    onSent?: () => void;
  },
): Promise<TurnResult> {
  const { client, output } = ctx;
  const { conversationId: id, yes } = options;
  const body = output.json ? output.stderr : output.stdout;
  const log = ctx.log.bind(ctx);
  const rl = openPrompt(yes);
  let mirror: ConversationSnapshot | null = null;
  let taskId: Id | null = null;
  const printed = new Map<string, number>();
  const answered = new Set<string>();
  let done = false;
  let render = (): void => {};
  let unsubscribe = (): void => {};
  let offState = (): void => {};

  const finished = new Promise<{ status: string; error: string | null }>((resolve, reject) => {
    offState = client.onState((state) => {
      if (state.status === 'disconnected' || state.status === 'incompatible') {
        reject(new CliError('RUNTIME_UNAVAILABLE', M.disconnected(state.reason)));
      }
    });
    render = () => {
      if (!mirror || !taskId || done) return;
      for (const item of mirror.items) {
        if (item.taskId !== taskId) continue;
        renderItem(item, printed, body, log);
        if (item.kind === 'approval' && item.status === 'pending' && !answered.has(item.approvalId)) {
          answered.add(item.approvalId);
          const ref = { conversationId: id, approvalId: item.approvalId };
          if (item.request.kind === 'question') {
            void askQuestions(item.request.questions, rl, yes, log).then(async (answers) => {
              if (answers) await client.request('agents.answerQuestion', { ...ref, answers });
              else await client.request('agents.respondToApproval', { ...ref, decision: 'decline' });
            });
          } else if (item.request.kind === 'plan') {
            void askPlan(item.request.plan, rl, yes, log).then((accessMode) =>
              client.request('agents.respondToApproval', accessMode ? { ...ref, decision: 'accept', accessMode } : { ...ref, decision: 'decline' }),
            );
          } else {
            void askApproval(item, rl, yes, log).then((decision) => client.request('agents.respondToApproval', { ...ref, decision }));
          }
        }
        if (item.kind === 'task' && item.id === taskId && item.status !== 'running' && item.status !== 'stopping') {
          done = true;
          body.write('\n');
          resolve({ status: item.status, error: localizeText(item.error, item.errorRef) ?? null });
          return;
        }
      }
    };
    unsubscribe = client.subscribeConversation(id, {
      snapshot: (snapshot) => {
        mirror = snapshot;
        render();
      },
      event: (event) => {
        if (!mirror) return;
        mirror = applyConversationEvent(mirror, event);
        if (!mirror) reject(new CliError('CONVERSATION_NOT_FOUND', M.sessionDeleted));
        else render();
      },
    });
  });
  // 发消息那一步先失败时，断线的那个拒绝没有人等。
  finished.catch(() => {});

  const stop = (): void => {
    if (!taskId) return;
    log(`\n${M.stopping}`);
    void client.request('tasks.stop', { taskId });
  };
  process.once('SIGINT', stop);
  try {
    taskId = await options.send();
    options.onSent?.();
    render();
    const { status, error } = await finished;
    log(M.taskEnded(M.taskStatus[status] ?? status, error));
    const items: TimelineItem[] = (mirror as ConversationSnapshot | null)?.items ?? [];
    return { taskId, status, error, items: items.filter((item) => item.taskId === taskId) };
  } finally {
    process.off('SIGINT', stop);
    unsubscribe();
    offState();
    rl?.close();
  }
}

/** 能在终端里问时的提问口；`yes`（自动批准）与不在终端里时没有。 */
export function openPrompt(yes: boolean): readline.Interface | null {
  return !yes && process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stderr }) : null;
}

function renderItem(item: TimelineItem, printed: Map<string, number>, body: NodeJS.WritableStream, log: (line: string) => void): void {
  const seen = printed.get(item.id) ?? -1;
  switch (item.kind) {
    case 'agent-message': {
      if (seen < 0) body.write('\n');
      const from = Math.max(seen, 0);
      if (item.text.length > from) body.write(item.text.slice(from));
      printed.set(item.id, item.text.length);
      return;
    }
    case 'tool-call': {
      const key = item.status === 'running' ? 0 : 1;
      if (seen >= key) return;
      printed.set(item.id, key);
      if (key === 0) log(`\n▸ ${item.title}`);
      else log(`\n${M.toolCallFinished(item.title, item.status, item.exitCode)}`);
      return;
    }
    case 'notice':
      if (seen >= 0) return;
      printed.set(item.id, 0);
      log(`\n[${item.level}] ${localizeText(item.text, item.textRef)}`);
      return;
    default:
      return;
  }
}

/**
 * 智能体的提问：逐题列出编号选项，读一行回答。`--yes` 与不在终端里时跳过（Agent 自己拿主意）；
 * 任何一题留空也算跳过整组。返回 null 表示跳过。
 */
async function askQuestions(
  questions: AgentQuestion[],
  rl: readline.Interface | null,
  yes: boolean,
  log: (line: string) => void,
): Promise<AgentQuestionAnswers | null> {
  const answers: AgentQuestionAnswers = {};
  for (const [index, q] of questions.entries()) {
    log(`\n${M.questionLine(q.header, q.question)}`);
    q.options.forEach((o, i) => log(M.questionOption(i + 1, o.label, o.description)));
    if (index === 0 && yes) {
      log(M.questionAutoSkipped);
      return null;
    }
    if (index === 0 && !rl) {
      log(M.questionNotTty);
      return null;
    }
    let picked: string[] | null = null;
    while (picked === null) {
      const reply = (await rl!.question(M.questionPrompt(q.multiSelect, q.allowOther))).trim();
      if (!reply) {
        log(M.questionSkipped);
        return null;
      }
      picked = parseQuestionReply(q, reply);
    }
    answers[q.id] = picked;
  }
  return answers;
}

/**
 * 一行回答 → 选中的选项名：选项名本身，或编号（多选题用逗号、顿号分隔）；越界或不是编号时，能自己写答案的题把整行当答案，
 * 不能的返回 null（再问一次）。单选题只认一个编号。
 */
export function parseQuestionReply(q: AgentQuestion, reply: string): string[] | null {
  const byLabel = q.options.find((o) => o.label.toLowerCase() === reply.toLowerCase());
  if (byLabel) return [byLabel.label];
  const parts = reply.split(/[,，、]/).map((p) => p.trim()).filter(Boolean);
  const numbers = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  const valid = numbers.every((n) => n >= 1 && n <= q.options.length) && (q.multiSelect || numbers.length === 1);
  if (valid) return [...new Set(numbers.map((n) => q.options[n - 1]!.label))];
  return q.allowOther ? [reply] : null;
}

/** 批准方案时可选的访问模式，推荐的在前（与界面方案卡的默认一致）。 */
const PLAN_MODES: readonly AccessMode[] = ['autoAcceptEdits', 'ask', 'auto', 'fullAccess'];

/**
 * 方案审批：打出方案全文，列出可选的访问模式，读一个编号。`--yes` 按推荐的模式批准；不在终端里、留空或输入不认识的值时
 * 不批准（Agent 继续改方案）。返回选中的访问模式，null 表示不批准。
 */
async function askPlan(plan: string, rl: readline.Interface | null, yes: boolean, log: (line: string) => void): Promise<AccessMode | null> {
  log(`\n${M.planReady}\n${plan.replace(/^/gm, '  ')}\n`);
  PLAN_MODES.forEach((mode, i) => log(M.questionOption(i + 1, formatMode(mode), i === 0 ? M.planRecommended : null)));
  if (yes) {
    log(M.planAutoApproved(formatMode(PLAN_MODES[0]!)));
    return PLAN_MODES[0]!;
  }
  if (!rl) {
    log(M.planNotTty);
    return null;
  }
  const reply = (await rl.question(M.planPrompt)).trim();
  const mode = /^\d+$/.test(reply) ? PLAN_MODES[Number(reply) - 1] : undefined;
  if (!mode) log(M.planKept);
  return mode ?? null;
}

async function askApproval(
  item: Extract<TimelineItem, { kind: 'approval' }>,
  rl: readline.Interface | null,
  yes: boolean,
  log: (line: string) => void,
): Promise<ApprovalDecision> {
  const what = describeApprovalRequest(item.request);
  const reason = item.request.reason ? `\n  ${M.approvalReason(item.request.kind === 'tool', item.request.reason)}` : '';
  const basis = item.mode ? `\n  ${M.approvalMode(formatMode(item.mode))}` : '';
  log(`\n${M.approvalNeeded(what)}${reason}${basis}`);
  if (yes) {
    log(`  ${M.autoApproved}`);
    return 'accept-for-session';
  }
  if (!rl) {
    log(`  ${M.declinedNotTty}`);
    return 'decline';
  }
  const answer = (await rl.question(`  ${M.approvalQuestion}`)).trim().toLowerCase();
  return answer === 'y' || answer === 'yes' ? 'accept' : answer === 's' ? 'accept-for-session' : 'decline';
}
