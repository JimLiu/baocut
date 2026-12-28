import path from 'node:path';
import {
  type ActiveState,
  type ArtifactRef,
  type BotActor,
  type Evidence,
  type Id,
  type ResourceRef,
  type TaskOrigin,
  type ThreadReport,
  type ThreadStop,
  type WorkItem,
  type WorkItemEvent,
  type WorkItemQuestion,
  type WorkItemStateName,
  type WorkItemTransition,
  BOT_LIMITS,
} from '@baocut/protocol';
import { RcBot } from '@baocut/protocol/messages/runtime-core';

/*
 * 任务状态机（技术方案 §9）：唯一能改 `status`、`active`、`resolution`、`question` 的地方。纯函数：给当前任务、事件、谁发的、
 * 当前回合的事实，返回新任务、转换记录与要做的副作用；表外的事件抛 `TransitionDenied`。副作用由 BotService 执行。
 */

/** 发出事件的那一回合的事实（Harness 起回合时写定，智能体无法自己声称）。 */
export interface MachineRun {
  conversationId: Id;
  origin: TaskOrigin;
  attended: boolean;
  tainted: boolean;
  userCitations: ReadonlySet<Id>;
  /** 起这一回合的用户 typed 消息。 */
  userMessageId: Id | null;
}

export interface MachineContext {
  actor: BotActor;
  now: string;
  /** 智能体发的事件：它所在会话正在跑的回合。 */
  run?: MachineRun | null;
  /** 协调者的 schedule / merge / eventOn：引用的消息已由调用方核对过是本频道用户 typed 的。 */
  citedUserTyped?: boolean;
  /** 协调者的 schedule / merge 引用的那条消息：要是这一回合的用户原话（`citesThisTurn`）。 */
  citedMessageId?: Id;
  /** `resolve(confirmedBy)`：调用方核对过 confirmedBy 是那条会话里的用户 typed 消息。 */
  confirmedIsTyped?: boolean;
  /** `resolve(evidence)`：调用方逐条核验过证据（§9.5）。 */
  evidenceVerified?: boolean;
  /** 同一个刷新回合刚刚关了这条任务（§9.2 的 resolved·done 行）。 */
  resolvedInThisRefresh?: boolean;
  /** 卡住检测的分钟数（stalled 的 reason 用）。 */
  stallMinutes?: number;
}

export type MachineEffect =
  | { kind: 'start-thread' }
  | { kind: 'stop-thread' }
  | { kind: 'interrupt-thread' }
  | { kind: 'notify'; reason: 'needs-review' | 'needs-input' | 'reminder' | 'stalled' | 'unattended-approval' }
  | { kind: 'schedule-once'; startAt: string }
  | { kind: 'unschedule' }
  | { kind: 'ignore-subject'; subjectKey: string }
  | { kind: 'reminder' }
  | { kind: 'continue'; reason: 'stalled' | 'stopped' | 'needs-you' | 'recording' | 'other' }
  | { kind: 'merge'; into: Id }
  | { kind: 'maybe-start' }
  | { kind: 'release-session' };

export interface MachineResult {
  item: WorkItem;
  transitions: WorkItemTransition[];
  effects: MachineEffect[];
}

export class TransitionDenied extends Error {
  readonly reason: string;
  constructor(reason: string, message: string) {
    super(message);
    this.reason = reason;
  }
}

export function stateName(item: Pick<WorkItem, 'status' | 'active' | 'resolution'>): WorkItemStateName {
  if (item.status === 'active') return item.active?.state ?? 'working';
  if (item.status === 'resolved') return item.resolution?.kind ?? 'done';
  return item.status;
}

const STOP_STATE: Record<ThreadStop, ActiveState> = {
  done: 'needsReview',
  'needs-review': 'needsReview',
  'needs-input': 'needsInput',
  blocked: 'blocked',
  waiting: 'waitingOnOthers',
};

/** 「继续还是停止？」：卡住、停下之后的问题。 */
export function continueQuestion(): WorkItemQuestion {
  return {
    text: RcBot.continueOrStop().text,
    kind: 'input',
    options: [
      { label: RcBot.optionContinue().text, description: null },
      { label: RcBot.optionStop().text, description: null },
    ],
    pick: null,
    risky: false,
    askedBy: 'system',
    approvalId: null,
  };
}

export function applyEvent(current: WorkItem, event: WorkItemEvent, ctx: MachineContext): MachineResult {
  const item: WorkItem = structuredClone(current);
  const transitions: WorkItemTransition[] = [];
  const effects: MachineEffect[] = [];
  const { actor, now } = ctx;
  const from = stateName(current);
  const deny = (reason: string): never => {
    throw new TransitionDenied(reason, RcBot.transitionDenied({ from, event: event.type }).text);
  };
  const requireActor = (...allowed: BotActor[]) => {
    if (!allowed.includes(actor)) deny(`actor-${actor}`);
  };
  const record = (cause: string, note: string | null = null, extra: Partial<WorkItemTransition> = {}) => {
    const to = stateName(item);
    transitions.push({ workItemId: item.id, from, to, actor, cause, note, at: now, ...extra });
  };
  const setActive = (state: ActiveState, reason: string | null = null) => {
    const since = item.status === 'active' && item.active?.state === state ? item.active.since : now;
    item.status = 'active';
    item.active = { state, reason, since };
    item.resolution = null;
  };
  const toWorking = () => {
    setActive('working');
    item.question = null;
    item.beforeInput = null;
    item.lastProgressAt = now;
  };
  const pushUpdate = (text: string, by: BotActor = actor) => {
    item.updates = [...item.updates, { text: [...text].slice(0, BOT_LIMITS.updateText).join(''), at: now, by }].slice(-BOT_LIMITS.updatesKept);
  };
  const resolve = (kind: 'done' | 'dismissed' | 'merged', by: BotActor, extra: { evidence?: Evidence[] | null; confirmedBy?: Id | null; mergedInto?: Id | null } = {}) => {
    item.status = 'resolved';
    item.active = null;
    item.question = null;
    item.beforeInput = null;
    item.deferredStop = null;
    item.startAt = null;
    item.resolution = {
      kind,
      by,
      at: now,
      evidence: extra.evidence ?? null,
      confirmedBy: extra.confirmedBy ?? null,
      mergedInto: extra.mergedInto ?? null,
    };
  };
  const unresolved = current.status !== 'resolved';
  const hasThreadRun = current.status === 'active' && current.threadId !== null;

  switch (event.type) {
    case 'accept': {
      requireActor('user');
      if (current.status !== 'suggested') deny('not-suggested');
      const owner = event.owner ?? current.suggestion?.owner ?? current.owner;
      if (event.start && owner === 'user') deny('user-owned');
      item.owner = owner;
      if (event.title) {
        item.title = event.title;
        item.titleBy = 'user';
      }
      item.suggestion = null;
      if (event.start) {
        toWorking();
        effects.push({ kind: 'start-thread' });
      } else {
        item.status = 'upNext';
        item.active = null;
      }
      record(event.start ? 'user:accept-start' : 'user:accept');
      break;
    }
    case 'dismiss': {
      requireActor('user');
      if (!unresolved) deny('resolved');
      if (current.suggestion) effects.push({ kind: 'ignore-subject', subjectKey: current.suggestion.subjectKey });
      if (hasThreadRun) effects.push({ kind: 'stop-thread' });
      if (current.status === 'scheduled') effects.push({ kind: 'unschedule' });
      resolve('dismissed', 'user');
      record('user:dismiss');
      break;
    }
    case 'expire': {
      requireActor('system');
      if (current.status !== 'suggested') deny('not-suggested');
      if (current.suggestion) effects.push({ kind: 'ignore-subject', subjectKey: current.suggestion.subjectKey });
      resolve('dismissed', 'system');
      record('system:expire');
      break;
    }
    case 'schedule': {
      if (actor === 'coordinator') {
        if (!citesThisTurn(ctx)) deny('needs-user-time');
      } else requireActor('user');
      if (current.status !== 'upNext' && current.status !== 'scheduled') deny('not-up-next');
      item.status = 'scheduled';
      item.active = null;
      item.startAt = event.startAt;
      effects.push({ kind: 'schedule-once', startAt: event.startAt });
      record(`${actor}:schedule`);
      break;
    }
    case 'unschedule': {
      requireActor('user');
      if (current.status !== 'scheduled') deny('not-scheduled');
      item.status = 'upNext';
      item.startAt = null;
      effects.push({ kind: 'unschedule' });
      record('user:unschedule');
      break;
    }
    case 'start': {
      requireActor('user', 'system');
      // 定好时间的任务也可以提前开始（任务菜单的「开始」）：先撤掉定时。
      if (current.status !== 'upNext' && !(current.status === 'scheduled' && actor === 'user')) deny('not-up-next');
      if (current.owner === 'user') deny('user-owned');
      if (current.status === 'scheduled') {
        item.startAt = null;
        effects.push({ kind: 'unschedule' });
      }
      toWorking();
      effects.push({ kind: 'start-thread' });
      record(`${actor}:start`);
      break;
    }
    case 'due': {
      requireActor('system');
      if (current.status !== 'scheduled') deny('not-scheduled');
      item.startAt = null;
      if (current.owner === 'agent') {
        toWorking();
        effects.push({ kind: 'start-thread' });
        record('system:due');
      } else {
        // 用户自己的事到点不开线程（BOT-TK-04）：回到接下来，频道里提醒一行、发通知。
        item.status = 'upNext';
        item.active = null;
        effects.push({ kind: 'reminder' }, { kind: 'notify', reason: 'reminder' });
        record('system:due-reminder');
      }
      break;
    }
    case 'report': {
      const report = event.report;
      requireActor('thread', 'system');
      if (current.status === 'resolved') {
        // 同一个刷新回合刚刚关了它：只追加报告并投递，供转述（D6）。
        if (actor === 'thread' && ctx.resolvedInThisRefresh && report.stop === 'done' && current.resolution?.kind === 'done') {
          item.lastReportId = report.id;
          mergeOutputs(item, report);
          break;
        }
        deny('resolved');
      }
      if (current.status !== 'active') deny('not-active');
      const state = current.active?.state ?? 'working';
      // 审批在等时收到的报告：只记下停点，审批结束再落（§9.3）。
      if (state === 'needsInput' && current.question?.approvalId) {
        item.deferredStop = report.stop;
        item.lastReportId = report.id;
        mergeOutputs(item, report);
        break;
      }
      if (state !== 'working') {
        // 刷新回合里的报告可以从任一子状态落到新的子状态（BOT-EX-08）。
        if (!(actor === 'thread' && ctx.run?.origin === 'refresh')) deny('not-working');
        if (current.question) pushUpdate(RcBot.previousQuestion({ text: current.question.text }).text, 'system');
      }
      applyStop(item, report, now);
      record(`report:${report.stop}`, report.headline);
      effects.push(...stopNotice(item));
      break;
    }
    case 'approval': {
      requireActor('system');
      if (current.status !== 'active') return { item: current, transitions, effects };
      const state = current.active?.state ?? 'working';
      if (event.pending) {
        const question = event.question ?? null;
        if (state === 'needsInput') {
          if (question) item.question = question;
          if (!item.question?.approvalId && question) item.question = question;
          if (isDeepSame(item, current)) return { item: current, transitions, effects };
          break;
        }
        if (state !== 'working' && state !== 'waitingOnOthers' && state !== 'blocked') return { item: current, transitions, effects };
        item.beforeInput = state;
        setActive('needsInput', null);
        item.question = question;
        record('approval:pending', question?.text ?? null);
        effects.push({ kind: 'notify', reason: 'needs-input' });
        break;
      }
      if (state !== 'needsInput' || (current.question?.approvalId && current.question.approvalId !== event.approvalId)) {
        return { item: current, transitions, effects };
      }
      const back = current.beforeInput ?? 'working';
      setActive(back === 'needsInput' ? 'working' : back, current.active?.reason ?? null);
      item.question = null;
      item.beforeInput = null;
      record('approval:settled');
      if (current.deferredStop) {
        const stop = current.deferredStop;
        item.deferredStop = null;
        const deferred = event.deferredReport;
        // 记下的那份报告还在：照它落（提问、选项、卡住的原因都回来）；找不到时只落停点。
        if (deferred && deferred.id === current.lastReportId && deferred.stop === stop) applyStop(item, deferred, now);
        else setActive(STOP_STATE[stop]);
        transitions.push({ workItemId: item.id, from: back, to: stateName(item), actor: 'system', cause: `report:${stop}`, note: null, at: now });
        effects.push(...stopNotice(item));
      }
      break;
    }
    case 'user-replied': {
      requireActor('system', 'user');
      if (current.status !== 'active') return { item: current, transitions, effects };
      const state = current.active?.state;
      if (state !== 'needsReview' && state !== 'needsInput' && state !== 'blocked') return { item: current, transitions, effects };
      // 审批在等时用户在线程里说话不结束审批：审批卡还在。
      if (state === 'needsInput' && current.question?.approvalId) return { item: current, transitions, effects };
      toWorking();
      record('user:replied', event.note ? RcBot.youAnswered({ text: [...event.note].slice(0, 40).join('') }).text : null);
      break;
    }
    case 'unblocked': {
      requireActor('system', 'thread', 'user');
      if (current.status !== 'active') deny('not-active');
      const state = current.active?.state;
      const runtimeQuestion = state === 'needsInput' && current.question?.askedBy === 'system' && !current.question.approvalId;
      if (state !== 'blocked' && state !== 'waitingOnOthers' && !(runtimeQuestion && actor === 'user')) deny('not-blocked');
      const wasStopped = current.active?.reason === RcBot.stoppedByYou().text;
      const recordingEnded = current.active?.code === 'BOT_RECORDING_ENDED';
      // 用户叫停的、Runtime 自己停下来问「继续还是停」的（预算、卡住）：只有用户能放行，线程不能自己接着干。
      if (actor === 'thread' && heldForUser(current)) deny('needs-user');
      toWorking();
      record(`${actor}:unblocked`, null);
      if (actor === 'user') {
        effects.push({
          kind: 'continue',
          reason: runtimeQuestion ? 'needs-you' : wasStopped ? 'stopped' : recordingEnded ? 'recording' : current.question?.askedBy === 'system' ? 'stalled' : 'other',
        });
      }
      transitions[transitions.length - 1]!.cause = `unblocked:${event.cause}`;
      break;
    }
    case 'stalled': {
      requireActor('system');
      if (current.status !== 'active') deny('not-active');
      const state = current.active?.state;
      const allowed = state === 'working' || (state === 'waitingOnOthers' && event.reason === 'job-hung');
      if (!allowed) deny('not-working');
      setActive('blocked', event.note);
      item.question = continueQuestion();
      if (event.reason === 'budget') item.budgetWarnedAt = now;
      effects.push({ kind: 'interrupt-thread' }, { kind: 'notify', reason: 'stalled' });
      record(`stalled:${event.reason}`, event.note);
      break;
    }
    case 'stop': {
      requireActor('user');
      if (current.status !== 'active') deny('not-active');
      setActive('blocked', RcBot.stoppedByYou().text);
      item.question = continueQuestion();
      effects.push({ kind: 'stop-thread' });
      record('user:stop', RcBot.stoppedByYou().text);
      break;
    }
    case 'resolve': {
      if (current.status === 'suggested' || current.status === 'resolved') deny(current.status);
      if (actor === 'user') {
        if (hasThreadRun) effects.push({ kind: 'stop-thread' });
        if (current.status === 'scheduled') effects.push({ kind: 'unschedule' });
        resolve('done', 'user');
        effects.push({ kind: 'release-session' });
        record('user:resolve');
        break;
      }
      if (actor !== 'coordinator' && actor !== 'thread') deny(`actor-${actor}`);
      const run = ctx.run;
      if (event.confirmedBy) {
        // 智能体替用户关：本回合由那条用户 typed 消息起，且没插进过转交（§9.2）。
        if (!run || !run.attended || run.tainted || run.userMessageId !== event.confirmedBy || !ctx.confirmedIsTyped) deny('not-confirmed');
        if (actor === 'coordinator' && hasThreadRun) effects.push({ kind: 'stop-thread' });
        if (current.status === 'scheduled') effects.push({ kind: 'unschedule' });
        resolve('done', 'user', { confirmedBy: event.confirmedBy });
        effects.push({ kind: 'release-session' });
        record('user:confirmed', RcBot.youConfirmedDone().text, { citedMessageId: event.confirmedBy });
        break;
      }
      // 线程只在刷新回合、凭核验过的证据关（§9.5）。
      if (actor !== 'thread' || run?.origin !== 'refresh' || current.status !== 'active') deny('needs-refresh');
      if (!event.evidence?.length || !ctx.evidenceVerified) deny('evidence-rejected');
      resolve('done', 'thread', { evidence: event.evidence });
      effects.push({ kind: 'release-session' });
      record('thread:evidence', null, event.evidence ? { evidence: event.evidence } : {});
      break;
    }
    case 'reopen': {
      if (current.status !== 'resolved') deny('not-resolved');
      if (actor === 'thread' || actor === 'system') {
        const run = ctx.run;
        const typedTurn = !!run && run.attended && run.userMessageId !== null;
        const cited = !!event.citedMessageId && !!run && run.userCitations.has(event.citedMessageId);
        if (!typedTurn && !cited) deny('needs-user-words');
      } else requireActor('user');
      if (current.owner === 'user') {
        item.status = 'upNext';
        item.active = null;
        item.resolution = null;
      } else {
        toWorking();
        if (actor === 'user') effects.push({ kind: 'start-thread' });
      }
      item.resolution = null;
      record(actor === 'system' ? 'system:implicit-reopen' : `${actor}:reopen`, actor === 'user' ? RcBot.youReopened().text : null, {
        ...(event.citedMessageId ? { citedMessageId: event.citedMessageId } : {}),
      });
      break;
    }
    case 'merge': {
      requireActor('coordinator', 'user');
      if (actor === 'coordinator' && !citesThisTurn(ctx)) deny('needs-user-consent');
      if (!unresolved) deny('resolved');
      if (event.into === current.id) deny('self');
      if (hasThreadRun) effects.push({ kind: 'stop-thread' });
      if (current.status === 'scheduled') effects.push({ kind: 'unschedule' });
      resolve('merged', actor, { mergedInto: event.into });
      effects.push({ kind: 'merge', into: event.into });
      record(`${actor}:merge`);
      break;
    }
    case 'set-owner': {
      requireActor('user');
      if (!unresolved) deny('resolved');
      if (event.owner === current.owner) return { item: current, transitions, effects };
      item.owner = event.owner;
      if (event.owner === 'user' && current.status === 'active') {
        item.status = 'upNext';
        item.active = null;
        item.question = null;
        effects.push({ kind: 'stop-thread' });
      } else if (event.owner === 'agent' && current.status === 'upNext') {
        effects.push({ kind: 'maybe-start' });
      }
      record(`user:set-owner-${event.owner}`);
      break;
    }
    default:
      deny('unknown');
  }
  item.updatedAt = now;
  return { item, transitions, effects };
}

/** 报告落下后要用户处理的停点发通知（BOT-NF-08）：待审阅、需要你输入、已停下。等别人的不发。 */
function stopNotice(item: WorkItem): MachineEffect[] {
  switch (item.active?.state) {
    case 'needsReview':
      return [{ kind: 'notify', reason: 'needs-review' }];
    case 'needsInput':
      return [{ kind: 'notify', reason: 'needs-input' }];
    case 'blocked':
      return [{ kind: 'notify', reason: 'stalled' }];
    default:
      return [];
  }
}

/** 报告的停点落到子状态（`done` 一律落成待审阅：线程不能直接关任务）。 */
function applyStop(item: WorkItem, report: ThreadReport, now: string): void {
  const state = STOP_STATE[report.stop];
  item.status = 'active';
  item.active = { state, reason: state === 'blocked' ? report.headline : null, since: now };
  item.question = state === 'needsInput' || state === 'needsReview' || state === 'blocked' ? report.question : null;
  item.lastReportId = report.id;
  item.deferredStop = null;
  item.beforeInput = null;
  item.lastProgressAt = now;
  mergeOutputs(item, report);
}

/**
 * 协调者替用户合并、排期（§14.6、BOT-SF-04）：引用的是用户亲手打的，而且是这一回合的原话（起回合的那条，或 Runtime 投进来的），
 * 回合有人在场。报告、转交起的回合没有这样的消息，早先的「好」也不算。
 */
/**
 * 等用户放行的任务：用户叫停的，或 Runtime 停下来问「继续还是停」的（预算、卡住、要逐次审批的 Agent）。
 * 线程不能自己放行；协调者转交时要带上用户这一回合的话才起线程回合。
 */
export function heldForUser(item: WorkItem): boolean {
  if (item.status !== 'active') return false;
  if (item.active?.reason === RcBot.stoppedByYou().text) return true;
  return item.question?.askedBy === 'system' && !item.question.approvalId;
}

function citesThisTurn(ctx: MachineContext): boolean {
  const { run, citedMessageId } = ctx;
  if (!ctx.citedUserTyped || !run || !run.attended || !citedMessageId) return false;
  return run.userMessageId === citedMessageId || run.userCitations.has(citedMessageId);
}

function mergeOutputs(item: WorkItem, report: ThreadReport): void {
  if (report.outputs.length === 0) return;
  // 已经在产物里的不再列一份：名字与版本由交报告的工具按频道目录并过（`mergeArtifacts`）。
  const key = ({ label: _label, version: _version, ...ref }: ArtifactRef) => JSON.stringify(ref);
  const seen = new Set(item.outputs.map(key));
  item.outputs = [...item.outputs, ...report.outputs.filter((o) => !seen.has(key(o)))];
}

/** 引用本身的键：文件按频道文件目录 `filesDir` 解析成绝对路径，相对路径与绝对路径写的同一个文件算一个。 */
function refKey(ref: ResourceRef, filesDir: string): string {
  return JSON.stringify(ref.kind === 'file' ? { kind: 'file', path: path.resolve(filesDir, ref.path) } : ref);
}

/** 自动记进任务的资源最多留这么多：做短片的任务可能新建很多个视频。 */
const RESOURCES_KEPT = 20;

/** 任务的资源加上新的（已经有的不重复，满了不再加，不挤掉用户给的）；没有新的时返回原来那个数组。 */
export function addResources(old: ResourceRef[], add: readonly ResourceRef[], filesDir: string): ResourceRef[] {
  const seen = new Set(old.map((r) => refKey(r, filesDir)));
  const fresh: ResourceRef[] = [];
  for (const ref of add) {
    const key = refKey(ref, filesDir);
    if (seen.has(key) || old.length + fresh.length >= RESOURCES_KEPT) continue;
    seen.add(key);
    fresh.push(ref);
  }
  return fresh.length ? [...old, ...fresh] : old;
}

/**
 * 任务的产物并进新的（技术方案 §5 `outputs`：同一产物只留最新版本）：按引用本身认同一个产物，名字取新的，版本新的没写时留着
 * 原来的（交付的文档按它认自己上次写的那份）。每一份都要在主会话里看得到（docs/design/bots §7.2），只在超过 `BOT_LIMITS.outputs`
 * 时丢最早的。
 */
export function mergeArtifacts(old: readonly ArtifactRef[], add: readonly ArtifactRef[], filesDir: string): ArtifactRef[] {
  const key = (a: ArtifactRef) => {
    const { label: _l, version: _v, ...ref } = a;
    return refKey(ref as ResourceRef, filesDir);
  };
  const map = new Map(old.map((a) => [key(a), a]));
  for (const a of add) map.set(key(a), { ...a, version: a.version ?? map.get(key(a))?.version ?? null });
  return [...map.values()].slice(-BOT_LIMITS.outputs);
}

function isDeepSame(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 一条新任务的空白字段（工具与 RPC 建任务时用）。 */
export function newWorkItem(fields: Pick<WorkItem, 'id' | 'channelId' | 'title' | 'owner'> & Partial<WorkItem>, now: string): WorkItem {
  return {
    titleBy: 'agent',
    description: '',
    status: 'upNext',
    active: null,
    resolution: null,
    priority: 'medium',
    dueOn: null,
    eventOn: null,
    startAt: null,
    steps: [],
    finishedSteps: [],
    updates: [],
    outcome: null,
    question: null,
    resources: [],
    outputs: [],
    dependsOn: [],
    overrides: null,
    baseVersions: [],
    lastProgressAt: null,
    budgetWarnedAt: null,
    files: [],
    suggestion: null,
    source: { kind: 'manual', messageId: null, scheduleId: null, runId: null },
    threadId: null,
    threadStarts: 0,
    lastReportId: null,
    deferredStop: null,
    beforeInput: null,
    reminded: [],
    createdAt: now,
    updatedAt: now,
    ...fields,
  };
}
