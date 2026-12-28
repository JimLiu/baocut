import fs from 'node:fs/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AcpInstall } from '../acp/acp-binary.ts';

/**
 * 测试用的假 ACP 智能体：一个可执行文件，回答 `--version`，带别的参数时在 stdio 上说 ACP（JSON 行上的 JSON-RPC）。
 * 它不联网、不碰本机真实的智能体；收到的每条消息记进 `log.jsonl`，测试据此核对会话参数（工作目录、MCP 服务、模式、模型、
 * 输入）与审批的答复。
 *
 * 用法：`createFakeAcp(dir)` 得到 `locate`，交给 `new AcpDriver('gemini', log, { locate })`；`scenario()` 改下一次的行为
 * （每个进程启动时读一次）。
 */

/** 一个回合里智能体做什么。 */
export interface FakeAcpTurn {
  /** 先发的思考。 */
  thought?: string;
  /** 计划条目。 */
  plan?: string[];
  /** 一次工具调用。 */
  tool?: {
    kind: string;
    title: string;
    rawInput?: unknown;
    locations?: string[];
    output?: string;
    /** `tool_call` 带的 `diff` 内容块（claude-code-acp 这样给：完成的更新里不再带内容）。 */
    diffs?: Array<{ path: string; oldText: string | null; newText: string }>;
  };
  /** 工具执行之前来问几次（同一类工具连续几次，用来测「本会话放行」）；0 不问。 */
  ask?: number;
  /** 先借权限请求让用户挑一个（Kimi Code 的 AskUserQuestion 那样）：`text` 放进工具调用的内容，`options` 原样作为选项。 */
  chooser?: { title?: string; text?: string; options: Array<{ optionId: string; name: string; kind: string }> };
  /**
   * agy 的 `ask_question` 那样：先发 in_progress 的工具调用 `Run ask_question`，再发表单征询（`elicitation/create`，
   * `schema` 原样作为 `requestedSchema`）等回答；回答 accept / decline 时工具完成，cancel 时工具失败、回合以 cancelled 结束。
   * BaoCut 没在 `initialize` 声明 `elicitation.form` 时不发征询，像 agy 一样把选项写成文字。
   */
  form?: { schema: Record<string, unknown>; message?: string };
  /** 文字回复（分两段发）。 */
  reply?: string;
  /** 回复的两段之间推一条先前那次工具调用（`tool`）的进展。 */
  progressMidReply?: boolean;
  /** 回复两段各带的消息号。 */
  replyIds?: [string, string];
  /** 一直不结束，直到收到 `session/cancel`。 */
  hang?: boolean;
  /**
   * agy 那样的后台工具：`tool_call` 以 in_progress 发出，回复与 `end_turn` 照常；`afterMs` 之后推 completed，再续写
   * `followUp`（两段）与一条 `usage_update`。回合结束后收到 `session/cancel` 时改推 failed，不再续写。
   */
  background?: { title: string; rawInput?: unknown; afterMs: number; followUp: string; usageFirst?: boolean };
  /** `session/prompt` 回这个错误。 */
  error?: { code: number; message: string };
  /** 回合里智能体自己换到这个模式（退出计划模式、切到 yolo 之类），按 `modesVia` 推 `current_mode_update` 或 `config_option_update`。 */
  selfMode?: string;
  /** 和 `tool` + `ask` 一起用：发出审批请求后不等答复，直接把这次工具调用标为 failed 并结束回合（智能体自己放弃了审批）。 */
  abandonApproval?: boolean;
}

export interface FakeAcpScenario {
  /** false：`locate` 返回 null（没有安装）。 */
  installed: boolean;
  version: string;
  /** false：`session/new` 与 `session/load` 回 -32000（需要登录）。 */
  loggedIn: boolean;
  loadSession: boolean;
  /** `sessionCapabilities.resume`。 */
  resume: boolean;
  /** `session/load` 回错误：`gone` 会话不在了（-32002，同 agy、copilot），`gone-text` 只在原文里说（同 Cursor），`busy` 会话还在、这次读不出来。 */
  loadFails: false | 'gone' | 'gone-text' | 'busy';
  /** `mcpCapabilities.http`；`undeclared`：不给 `mcpCapabilities`（agy 1.5.x 那样）。 */
  mcpHttp: boolean | 'undeclared';
  /** `initialize` 的 `agentCapabilities._meta` 声明能往系统提示追加（`antigravity.systemPrompt.append`）。 */
  systemPromptMeta?: boolean;
  image: boolean;
  /** 会话模式；null 不给 `modes`。`config`：改用分类为 mode 的配置项。 */
  modes: string[] | null;
  modesVia: 'modes' | 'config';
  /** 给一个 Copilot 那样的「全部放行」配置项（`allow_all`，on / off，初始 off）。 */
  allowAll: boolean;
  /** 模型表的来源：旧版 `models`、分类为 model 的配置项、两处都有且 id 是两套（Antigravity 那样），或没有。 */
  models: 'legacy' | 'config' | 'both' | 'none';
  /** 回答 `cursor/list_available_models`。 */
  cursorModels: boolean;
  /**
   * 启动时派生一个一直运行、不理会 SIGTERM 的子进程（像 cursor-agent 启动时为 @ 文件建索引跑的 `rg`），自己退出时不管它。
   * 进程号记在 `start` 日志的 `helper` 里。
   */
  helper: boolean;
  /** 收到 `initialize` 时不应答，直接以退出码 1 退出。 */
  exitOnInitialize: boolean;
  /** 和 `exitOnInitialize` 一起用：它自己先退出，留下的进程约 150 ms 后往同一个 stderr 写这些（例如「请先登录」）。 */
  exitStderr?: string;
  /** 收到这些方法的请求时一直不应答。 */
  silent?: string[];
  /** `session/new` 应答之前先推一条更新，把当前模式换成这个（BaoCut 这时还不知道会话号）。 */
  earlyMode?: string;
  turn: FakeAcpTurn;
}

export interface FakeAcpLogEntry {
  t: number;
  pid: number;
  kind: 'start' | 'in' | 'exit';
  cwd?: string;
  args?: string[];
  env?: Record<string, string | undefined>;
  /** `helper` 场景里派生的子进程。 */
  helper?: number;
  msg?: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: unknown };
}

export interface FakeAcp {
  dir: string;
  locate: () => Promise<AcpInstall | null>;
  scenario(patch: Partial<FakeAcpScenario>): void;
  log(): FakeAcpLogEntry[];
  /** 收到的某个方法的请求或通知参数，按到达顺序。 */
  requests(method: string): Array<{ pid: number; params: Record<string, unknown> }>;
  /** BaoCut 对审批请求的答复（`outcome`），按到达顺序。 */
  permissionAnswers(): Array<{ outcome: string; optionId?: string }>;
  /** BaoCut 对表单征询的答复（`action` 与 `content`），按到达顺序。 */
  elicitationAnswers(): Array<{ action: string; content?: Record<string, unknown> }>;
}

const DEFAULT_SCENARIO: FakeAcpScenario = {
  installed: true,
  version: '0.46.0',
  loggedIn: true,
  loadSession: true,
  resume: false,
  loadFails: false,
  mcpHttp: true,
  image: true,
  modes: ['default', 'autoEdit', 'yolo', 'plan'],
  modesVia: 'modes',
  allowAll: false,
  models: 'legacy',
  cursorModels: false,
  helper: false,
  exitOnInitialize: false,
  turn: { reply: 'done' },
};

const ENTRY = fileURLToPath(new URL('./fake-acp-agent.ts', import.meta.url));

export async function createFakeAcp(dir: string, scenario: Partial<FakeAcpScenario> = {}): Promise<FakeAcp> {
  await fs.mkdir(dir, { recursive: true });
  const command = path.join(dir, 'fake-acp');
  // 假智能体是 .ts：22.18 之前的 Node 要显式打开类型剥离；环境被收窄过，不能靠 NODE_OPTIONS。
  await fs.writeFile(command, `#!/bin/sh\nexec "${process.execPath}" --experimental-strip-types --no-warnings "${ENTRY}" "$@"\n`, {
    mode: 0o755,
  });
  const scenarioFile = path.join(dir, 'scenario.json');
  const logFile = path.join(dir, 'log.jsonl');
  let current: FakeAcpScenario = { ...DEFAULT_SCENARIO, ...scenario };
  const write = () => writeFileSync(scenarioFile, JSON.stringify(current));
  write();
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', FAKE_ACP_DIR: dir };

  const log = (): FakeAcpLogEntry[] => {
    let text = '';
    try {
      text = readFileSync(logFile, 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as FakeAcpLogEntry);
  };

  return {
    dir,
    locate: async () => (current.installed ? { command, version: current.version, env } : null),
    scenario(patch) {
      current = { ...current, ...patch };
      write();
    },
    log,
    requests(method) {
      return log()
        .filter((e) => e.kind === 'in' && e.msg?.method === method)
        .map((e) => ({ pid: e.pid, params: (e.msg!.params ?? {}) as Record<string, unknown> }));
    },
    permissionAnswers() {
      return log()
        .filter((e) => e.kind === 'in' && !e.msg?.method && (e.msg?.result as { outcome?: unknown } | undefined)?.outcome)
        .map((e) => (e.msg!.result as { outcome: { outcome: string; optionId?: string } }).outcome);
    },
    elicitationAnswers() {
      return log()
        .filter((e) => e.kind === 'in' && !e.msg?.method && typeof (e.msg?.result as { action?: unknown } | undefined)?.action === 'string')
        .map((e) => e.msg!.result as { action: string; content?: Record<string, unknown> });
    },
  };
}
