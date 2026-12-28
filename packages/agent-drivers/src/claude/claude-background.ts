/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * - packages/server/src/server/agent/providers/claude/background-work.ts 的 toBackgroundWorkInputs（`background_tasks_changed` → 清单）
 * - packages/server/src/server/agent/providers/claude/runtime-safety.ts 的 ClaudeRuntimeSafety（用 `task_started` 把一项对到起它的那次
 *   Bash / Monitor 调用，取说明与命令；清单变了才报）
 * - packages/server/src/server/agent/providers/claude/agent.ts 的 stopBackgroundWork（停止以这一项真的结束为准）
 * BaoCut 不跟踪会话内的定时任务（Stop hook 才报，BaoCut 关掉了 hooks）；工作流也列出来（子智能体的跟踪不管它）。
 */
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import type { AgentBackgroundWork } from '@baocut/harness';

type RosterTask = Extract<SDKMessage, { type: 'system'; subtype: 'background_tasks_changed' }>['tasks'][number];

/** 起后台命令的一次工具调用。 */
interface Launch {
  monitor: boolean;
  description: string | null;
  command: string | null;
}

/** 一项后台命令怎么结束的：`stopped` 是被停下，`ended` 是自己结束或进程没了。 */
export type BackgroundOutcome = 'stopped' | 'ended';

/** 记住最近多少次 Bash / Monitor 调用：前台的命令也可能中途转到后台，先都记着。 */
const LAUNCH_LIMIT = 200;
/** 命令原文最多留多少字：它随会话摘要推给所有界面，长脚本没有必要整段带着。 */
const COMMAND_LIMIT = 1_000;

/**
 * 一个 claude 进程里放在后台跑的事（架构设计 §3.1「后台命令」）。清单以 `background_tasks_changed` 为准（整份替换）；它与
 * `task_started`、`task_notification` 的先后没有保证，说明与命令后到时再补一次。后台子智能体另有跟踪（claude-subagents.ts），不列在这里，
 * 但算进 `running`：进程一关它们也没了。
 */
export class ClaudeBackground {
  #tasks: readonly RosterTask[] = [];
  #published: AgentBackgroundWork[] = [];
  readonly #launches = new Map<string, Launch>();
  /** task_id → 起它的 tool_use_id。 */
  readonly #tools = new Map<string, string>();
  readonly #waiting = new Map<string, Array<(outcome: BackgroundOutcome) => void>>();

  /** 还在跑的后台任务数（后台命令、后台子智能体等），不算 ambient 的。 */
  get running(): number {
    return this.#tasks.length;
  }

  has(id: string): boolean {
    return this.#published.some((item) => item.id === id);
  }

  /** 收下一条原生消息。清单变了时返回新的整份，没变返回 null。 */
  observe(message: SDKMessage): AgentBackgroundWork[] | null {
    if (message.type === 'assistant') {
      for (const block of message.message.content as unknown as Array<{ type?: unknown; id?: unknown; name?: unknown; input?: unknown }>) {
        if (block.type === 'tool_use' && typeof block.id === 'string' && (block.name === 'Bash' || block.name === 'Monitor')) {
          this.#launched(block.id, block.name === 'Monitor', block.input);
        }
      }
      return null;
    }
    if (message.type !== 'system') return null;
    if (message.subtype === 'task_notification') {
      this.#settle(message.task_id, message.status === 'stopped' ? 'stopped' : 'ended');
      return null;
    }
    if (message.subtype === 'task_started') {
      if (!message.tool_use_id) return null;
      this.#tools.set(message.task_id, message.tool_use_id);
      return this.#publish();
    }
    if (message.subtype !== 'background_tasks_changed') return null;
    this.#tasks = message.tasks.filter((task) => !task.ambient);
    const changed = this.#publish();
    // 停止的一方多半先等到 `task_notification`；没有等到而它已经不在清单里，也是结束了。
    for (const id of [...this.#waiting.keys()]) if (!this.#tasks.some((task) => task.task_id === id)) this.#settle(id, 'stopped');
    return changed;
  }

  /** 等一项结束。停止请求发出之前先等着，免得错过。 */
  ended(id: string): Promise<BackgroundOutcome> {
    return new Promise((resolve) => this.#waiting.set(id, [...(this.#waiting.get(id) ?? []), resolve]));
  }

  /** 进程没了：里面的都结束了。原来有列出来的时返回空清单。 */
  reset(): AgentBackgroundWork[] | null {
    this.#tasks = [];
    this.#launches.clear();
    this.#tools.clear();
    for (const id of [...this.#waiting.keys()]) this.#settle(id, 'ended');
    return this.#publish();
  }

  #launched(id: string, monitor: boolean, input: unknown): void {
    const fields = input as { description?: unknown; command?: unknown } | null;
    this.#launches.set(id, { monitor, description: textOrNull(fields?.description), command: textOrNull(fields?.command)?.slice(0, COMMAND_LIMIT) ?? null });
    if (this.#launches.size <= LAUNCH_LIMIT) return;
    // 还在清单里的那几次不丢，它们的说明与命令之后还要用。
    const used = new Set(this.#tasks.map((task) => this.#tools.get(task.task_id)));
    for (const key of this.#launches.keys()) {
      if (used.has(key)) continue;
      this.#launches.delete(key);
      break;
    }
  }

  #settle(id: string, outcome: BackgroundOutcome): void {
    const waiting = this.#waiting.get(id);
    this.#waiting.delete(id);
    for (const resolve of waiting ?? []) resolve(outcome);
  }

  #publish(): AgentBackgroundWork[] | null {
    const items = this.#tasks.filter((task) => task.task_type !== 'local_agent').map((task) => this.#item(task));
    if (JSON.stringify(items) === JSON.stringify(this.#published)) return null;
    this.#published = items;
    return items;
  }

  #item(task: RosterTask): AgentBackgroundWork {
    const launch = this.#launches.get(this.#tools.get(task.task_id) ?? '');
    const shell = task.task_type === 'local_bash';
    return {
      id: task.task_id,
      kind: launch?.monitor ? 'monitor' : shell ? 'shell' : 'other',
      // `claude` 是用户自己装的，字段可能与 SDK 的类型不一致。
      description: launch?.description ?? textOrNull(task.description),
      command: launch?.command ?? null,
      canStop: shell,
    };
  }
}

function textOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}
