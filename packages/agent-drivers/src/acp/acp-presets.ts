/*
 * 部分机制移植自 paseo（Apache-2.0，Copyright (c) 2025-present Mohamed Boudra），modified：
 * packages/server/src/server/agent/providers/generic-acp-agent.ts、cursor-acp-agent.ts、kimi-acp-agent.ts 的启动命令
 * （`cursor-agent acp`、`kimi acp`）与 provider 目录里的 `grok agent stdio`、探测时的 `NO_BROWSER`；copilot-acp-agent.ts 的
 * `copilot --acp`、URL 形式的模式 id、经 `allow_all` 配置项实现的「全部放行」与第一轮前明确设一次模型；
 * plugins/antigravity-provider/server/{turn-error,tool-calls}.ts 里 agy 的回合错误与 `update_steps` 待办。
 * 改成 BaoCut 的预设表：名称、订阅、安装方式照原型 designs/baocut/app/data.js 的 MORE_HARNESSES。
 */
import type { DriverId, DriverInstallOption, Localized, ModelTier, TodoItem } from '@baocut/protocol';
import { DriversAcp } from '@baocut/protocol/messages/agent-drivers';
import { officialScript } from '../driver-text.ts';
import type { ToolSnapshot } from './acp-items.ts';

/** 内置的 ACP 预设（`BUILTIN_DRIVER_IDS` 里经 ACP 接入的七个）。 */
export type BuiltinAcpDriverId = 'copilot' | 'antigravity' | 'qwen' | 'gemini' | 'cursor' | 'grok' | 'kimi';
/** 经 ACP 接入的 Driver：内置预设，或用户添加的智能体（`agents.addProvider`）。 */
export type AcpDriverId = DriverId;

/**
 * ACP 的共享实现是否已经验证（架构设计 §3.11 的 D08）：同一协议的共享实现在一家真机跑通完整会话即算验证，
 * 没有单独写 `verified` 的预设与用户添加的智能体都取它。已经经 claude-code-acp 适配器（Claude Code 的 ACP 包装）
 * 在真机跑通新建、审批、追问、中断与恢复，所以为 true；为 false 时只显示探测结果，不能开会话。
 */
export const ACP_SHARED_VERIFIED = true;

/**
 * 一个 ACP 智能体的预设：同一份 `AcpDriver` 实现，差别只在怎么找到、怎么启动、怎么登录。
 * 用户添加的智能体也是一个预设（`customAcpPreset`）：没有最低版本、安装方式、登录命令与已知位置。
 */
export interface AcpPreset {
  id: AcpDriverId;
  name: string;
  /** 终端里敲的名字，也是在 PATH 上找的文件名；用户添加的可以是绝对路径。 */
  command: string;
  /** 以 ACP（stdio 上的 JSON 行）启动它的参数。 */
  args: string[];
  /** 启动它时另加的环境变量（用户添加的智能体的 `env`）。可能含密钥，不写日志。 */
  env?: Record<string, string>;
  /**
   * BaoCut 能驱动的最低版本：本机实测过的版本，或移植来源记录的、带 ACP 的版本。null：没有要求，也不运行 `--version`
   * （用户添加的命令可能是 `npx` 这类，`--version` 报的不是智能体的版本）。
   */
  minVersion: string | null;
  /** 需要什么订阅或账号（BaoCut 写的文字，读的时候取当前语言）。 */
  plan?: Localized;
  /**
   * 在终端里登录的命令。几家都没有独立的登录子命令时，填启动交互界面的命令（在里面按提示登录）。
   */
  loginCommand: string | null;
  /**
   * 未登录时给人看的一句「怎么登录」。不给时按 `loginCommand` 说「在终端运行 … 登录」；几种登录方式并存时
   * （Gemini CLI 的 Google 账号与 API 密钥）写在这里。
   */
  loginHint?: Localized;
  install?: DriverInstallOption[];
  /** 没装时给人看的一句：怎么装。 */
  installHint?: Localized;
  /** PATH 之外的已知安装位置（`~` 开头的相对于用户主目录）。 */
  knownLocations?: string[];
  /** 模型表从哪来：`session` 读 `session/new` 应答里的模型（`models` 或分类为 model 的配置项）；`cursor` 另走扩展方法。 */
  models: 'session' | 'cursor';
  /** 按模型 id 标档位（推荐模型取第一个 `balanced`，`recommendedDriverModel`）；不给或返回 null 时不标。 */
  modelTier?: (modelId: string) => ModelTier | null;
  /**
   * 智能体接受 Streamable HTTP 的 MCP 服务，但 `initialize` 没有声明 `mcpCapabilities.http`（实测过才写）。
   * 不给时按声明：没声明就不传 BaoCut 的工具通道并提示。
   */
  assumeMcpHttp?: boolean;
  /** 迁移来的旧恢复句柄（同一个 Driver id 以前的原生接入存的 `data`）→ ACP 会话号；认不出时返回 null。 */
  legacySessionId?: (data: unknown) => string | null;
  /**
   * 智能体回了 `end_turn`，但还有工具在后台跑，跑完后它自己接着说（agy 把超过 `WaitMsBeforeAsync` 的命令转到后台）：
   * 回合先不结束，等这些工具结束、续写说完（见 `AcpSession` 的延后结束）。返回 false 的工具不留回合（常驻服务、定时任务）。
   */
  keepsTurnOpen?: (tool: ToolSnapshot) => boolean;
  /**
   * 智能体以 `end_turn` 结束、却把内部错误写成了回复：按回合最后一段回复（之后没有思考、工具或计划）认出时返回错误文字，
   * 回合记为失败；认不出返回 null。
   */
  turnEndError?: (reply: string) => string | null;
  /**
   * 智能体用一个工具报它的待办清单（agy 的 `update_steps`）：认得的调用不显示成步骤，完成时换成待办。
   * `items` 读不出步骤时返回 null，那次调用照常显示。
   */
  todoTool?: { matches: (tool: ToolSnapshot) => boolean; items: (tool: ToolSnapshot) => TodoItem[] | null };
  /**
   * 第一次提问之前一定要设一次模型，即使智能体报的当前模型就是它：Copilot 没有明确设过时，第一轮可能自己换成别的模型
   * （paseo 29981bac5）。
   */
  selectModelExplicitly?: boolean;
  /**
   * 访问模式 → ACP 会话模式（`session/set_mode`）的候选，按顺序取智能体有的第一个；都没有就不设并提示一次。
   * 只放不比 BaoCut 的模式更宽的原生模式（架构设计 §3.12：两边取更严的）。
   */
  modes: Record<'plan' | 'ask' | 'fullAccess', string[]>;
  /**
   * 「全部放行」不是会话模式、而是一个配置项的智能体（Copilot 的 `allow_all`）：完全访问时经 `session/set_config_option`
   * 设为 `on`，别的模式设为 `off`（离开完全访问时先关它再换模式）。会话里没有这个配置项时不设，完全访问按 `modes` 运行并提示一次。
   */
  permissionOption?: { configId: string; on: string; off: string };
  /**
   * 能不能开会话（D08，架构设计 §3.11）。不给取 `ACP_SHARED_VERIFIED`：共享实现已经验证，同一协议的预设都算验证过。
   */
  verified?: boolean;
  /**
   * 这一家的智能体本身在 BaoCut 上实测过完整会话。不给为 false：照样能开会话，界面提示「未在 BaoCut 实测」。
   * 共享实现是经 claude-code-acp 适配器验证的，内置预设都还没以自家智能体实测过。
   */
  tested?: boolean;
}

/** 未登录时的说明：`loginHint`，没有时按登录命令。 */
export function loginAdvice(preset: Pick<AcpPreset, 'loginHint' | 'loginCommand' | 'command'>): Localized {
  return preset.loginHint ?? DriversAcp.loginViaTerminal({ command: preset.loginCommand ?? preset.command });
}

/**
 * 访问模式到原生会话模式的映射（两边取更严的）：
 *
 * | BaoCut 模式 | 候选 | 说明 |
 * | --- | --- | --- |
 * | plan | plan → default | 只出方案；没有 plan 模式的退回逐项询问 |
 * | ask / autoAcceptEdits / auto | default | 动手之前来问，由 Harness 按决策表定；原生的自动编辑模式会放过工作目录外的写，不用 |
 * | fullAccess | yolo / bypassPermissions → default | 不再来问 |
 */
export const ACP_MODES: AcpPreset['modes'] = {
  plan: ['plan', 'default'],
  ask: ['default'],
  fullAccess: ['yolo', 'bypassPermissions', 'default'],
};

const LOCAL_BIN = (command: string) => [`~/.local/bin/${command}`, `/opt/homebrew/bin/${command}`, `/usr/local/bin/${command}`];

// agy 的回合失败时可能照样以 end_turn 结束，把错误写成 "\n⚠ <message>\n" 格式的回复：执行器错误（Paseo 在 1.5.17–1.5.19 上见到）
// 与带状态码的服务错误（404、429、500）。跟在一段回复后面的要前后都有换行，引用这句话的回复才不受影响。
const TRAILING_WARNING = /\r?\n⚠\ufe0f?[ \t]+([^\r\n]+)\r?\n$/;
const STANDALONE_WARNING = /^(?:\r?\n)?⚠\ufe0f?[ \t]*([^\r\n]+)(?:\r?\n)?$/;
const STATUS_ERROR = /^[A-Z][A-Z0-9_]+ \(code \d{3}\): [^\r\n]+$/;
const EXECUTOR_ERROR = /^(?:agent executor error|failed to construct executor): [^\r\n]+$/;

/** Antigravity 回合最后一段回复里的错误（移植自 Paseo plugins/antigravity-provider/server/turn-error.ts）；不是错误时返回 null。 */
export function antigravityTurnError(reply: string): string | null {
  const trailing = TRAILING_WARNING.exec(reply)?.[1];
  if (trailing && (STATUS_ERROR.test(trailing) || EXECUTOR_ERROR.test(trailing))) return trailing;
  const standalone = STANDALONE_WARNING.exec(reply)?.[1];
  if (standalone && STATUS_ERROR.test(standalone)) return standalone;
  // 旧的执行器错误可以没有图标，或图标后面跟任意空白；只在它就是整段回复时才算。
  const bare = reply.replace(/^\s*⚠\ufe0f?\s*/, '').replace(/\r?\n$/, '');
  return EXECUTOR_ERROR.test(bare) ? bare : null;
}

/**
 * agy 的 `update_steps` 是它的待办清单，不是一步操作：完成时把参数里的步骤换成待办（移植自 Paseo
 * plugins/antigravity-provider/server/tool-calls.ts 的 mapUpdateStepsTodo，modified：跳过的记成完成、失败的记成未完成，
 * 不在文字后面加英文标注）。
 */
export function antigravityTodoItems(tool: ToolSnapshot): TodoItem[] | null {
  const steps = (tool.rawInput as { steps?: unknown } | null | undefined)?.steps;
  if (!Array.isArray(steps)) return null;
  return steps.flatMap((step: unknown): TodoItem[] => {
    const { title, status } = (step ?? {}) as { title?: unknown; status?: unknown };
    const text = typeof title === 'string' ? title.trim() : '';
    if (!text) return [];
    const done = status === 'done' || status === 'completed' || status === 'skipped';
    return [{ text, status: done ? 'completed' : status === 'in_progress' ? 'inProgress' : 'pending' }];
  });
}

/** Antigravity CLI 的官方安装脚本：Windows 用 PowerShell，其余用 bash。 */
export function antigravityInstallCommand(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
}

/** Grok Build 的官方安装脚本（docs.grok.com/build/overview）：Windows 用 PowerShell，其余用 bash。 */
export function grokInstallCommand(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'irm https://x.ai/cli/unified/install.ps1 | iex' : 'curl -fsSL https://x.ai/cli/unified/install.sh | bash';
}

/** 旧的原生 stream-json 接入存的恢复句柄（`{ version: 1, conversationId }`）：会话号就是 ACP 的 sessionId（agy 1.5.14 实测 `session/load` 载入）。 */
export function antigravityLegacySessionId(data: unknown): string | null {
  const legacy = data as { version?: unknown; conversationId?: unknown } | null;
  return legacy?.version === 1 && typeof legacy.conversationId === 'string' && legacy.conversationId ? legacy.conversationId : null;
}

/**
 * agy 在后台跑的工具留住回合（agy 1.5.14 实测：end_turn 时命令还是 in_progress，跑完后推 completed 并自己续写一段）。
 * `IsDaemon` 的命令（开发服务器之类）与带 `CronExpression` 的定时任务一直不结束，不留回合。提问工具 `ask_question` 也不留：
 * 它等的是用户。客户端没声明表单征询时 agy 把选项写成文字、工具停在 pending 并 end_turn，答案在下一条消息里（1.5.31 实测）；
 * 留住回合就一直显示在跑，用户只能发消息打断（issue #164）。
 */
export function antigravityKeepsTurnOpen(tool: ToolSnapshot): boolean {
  if (/(?:^|\s)ask_question$/.test(tool.title)) return false;
  const input = tool.rawInput;
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return true;
  const fields = input as { IsDaemon?: unknown; CronExpression?: unknown };
  if (fields.IsDaemon === true) return false;
  return !(typeof fields.CronExpression === 'string' && fields.CronExpression.trim().length > 0);
}

/** Copilot 的会话模式 id 是 URL 形式（`copilot --acp` 1.0.92 实测）。 */
const COPILOT_MODE = (name: 'agent' | 'plan') => `https://agentclientprotocol.com/protocol/session-modes#${name}`;

/** 给人看的字段（`plan`、`loginHint`、`installHint`、官方脚本的 `install`）写成 getter：读的时候取当前语言。 */
export const ACP_PRESETS: Record<BuiltinAcpDriverId, AcpPreset> = {
  copilot: {
    id: 'copilot',
    name: 'GitHub Copilot',
    command: 'copilot',
    args: ['--acp'],
    // 本机实测 initialize / session/new（URL 形式的模式 id 与 allow_all 配置项）的版本。paseo 2026-04-02 起经 `copilot --acp` 接入
    // （当时 npm 上约为 1.0.15），但更早的版本有没有这些模式与配置项没有查到，先按实测的版本要求。
    minVersion: '1.0.92',
    get plan() {
      return DriversAcp.copilotPlan();
    },
    // `initialize` 的 authMethods 写的是「在终端运行 copilot login」；交互界面里的 /login 也行。
    loginCommand: 'copilot login',
    get loginHint() {
      return DriversAcp.copilotLoginHint();
    },
    install: [
      {
        kind: 'npm',
        label: 'npm',
        needs: 'Node.js',
        command: 'npm install -g @github/copilot',
        upgrade: 'npm install -g @github/copilot@latest',
      },
    ],
    get installHint() {
      return DriversAcp.copilotInstallHint();
    },
    knownLocations: LOCAL_BIN('copilot'),
    models: 'session',
    selectModelExplicitly: true,
    // #autopilot 会自己开 allow-all 并一直跑到完成，比 BaoCut 的任何模式都宽，不用；完全访问是 #agent 加 allow_all。
    modes: {
      plan: [COPILOT_MODE('plan'), 'plan'],
      ask: [COPILOT_MODE('agent'), 'default'],
      fullAccess: [COPILOT_MODE('agent'), 'default'],
    },
    permissionOption: { configId: 'allow_all', on: 'on', off: 'off' },
    tested: false,
  },
  antigravity: {
    id: 'antigravity',
    name: 'Antigravity CLI',
    command: 'agy',
    args: ['acp'],
    // `agy acp` 1.5.0 起正式提供；1.5.4 修了第二次审批卡住回合，1.5.10 修了取消后子智能体与后台任务还在跑。
    // 本机用 1.5.14 实测 MCP、审批、取消、图片、模式与模型切换、session/load 与 session/resume。
    minVersion: '1.5.10',
    get plan() {
      return DriversAcp.geminiPlan();
    },
    // 在终端里运行 agy，按提示用 Google 账号登录，或用 CLI 自己配置的 Gemini API key。
    loginCommand: 'agy',
    get install() {
      return [officialScript(antigravityInstallCommand(process.platform), 'agy update')];
    },
    knownLocations: [...LOCAL_BIN('agy'), '%LOCALAPPDATA%/agy/bin/agy.exe'],
    models: 'session',
    // 推理强度在模型 id 里（`-low` / `-high`）；日常档作为推荐，不按 CLI 自己的当前模型推断。日常档以前叫 Flash，
    // Gemini 4 起是 Hydrogen（1.5.22 的模型表里已没有 Flash，它自己的当前模型是 `gemini-4-neon-high`）。
    modelTier: (id) => (/flash|hydrogen/i.test(id) ? 'balanced' : null),
    // 会话模式只有 default / accept-edits / plan（还有按账号出现的 auto）。accept-edits 与 auto 会放过 BaoCut 模式要问的动作，不用；
    // 完全访问也留在 default，由 Harness 的决策表放行，换模式不必重启进程，也不传 `--dangerously-skip-permissions`。
    modes: { plan: ['plan', 'default'], ask: ['default'], fullAccess: ['default'] },
    // 1.5.14 的 initialize 不声明 mcpCapabilities，但 session/new 的 HTTP 服务（带请求头）实测连上并把工具交给模型。
    assumeMcpHttp: true,
    legacySessionId: antigravityLegacySessionId,
    keepsTurnOpen: antigravityKeepsTurnOpen,
    turnEndError: antigravityTurnError,
    todoTool: { matches: (tool) => /(?:^|\s)update_steps$/.test(tool.title), items: antigravityTodoItems },
    tested: false,
  },
  qwen: {
    id: 'qwen',
    name: 'Qwen Code',
    command: 'qwen',
    args: ['--acp'],
    // 已有 ACP 目录钉住的版本；不接受早期尚无这套 ACP 接口的 qwen。
    minVersion: '0.20.1',
    get plan() { return DriversAcp.qwenPlan(); },
    loginCommand: 'qwen',
    install: [
      { kind: 'npm', label: 'npm', needs: 'Node.js 22+', command: 'npm install -g @qwen-code/qwen-code@latest', upgrade: 'npm install -g @qwen-code/qwen-code@latest' },
      { kind: 'brew', label: 'Homebrew', needs: 'Homebrew', command: 'brew install qwen-code', upgrade: 'brew upgrade qwen-code' },
    ],
    get installHint() { return DriversAcp.qwenInstallHint(); },
    knownLocations: LOCAL_BIN('qwen'),
    models: 'session',
    modes: ACP_MODES,
    tested: false,
  },
  gemini: {
    id: 'gemini',
    name: 'Gemini CLI',
    command: 'gemini',
    args: ['--acp'],
    // 本机实测 initialize / session/new 的版本；更早的版本用 `--experimental-acp`。
    minVersion: '0.46.0',
    get plan() {
      return DriversAcp.geminiPlan();
    },
    // Gemini CLI 没有独立的登录子命令：启动后在交互界面里选登录方式。
    loginCommand: 'gemini',
    // 用 API 密钥的话，密钥写在 ~/.gemini/.env 里最稳：Gemini CLI 自己读它，与 BaoCut 怎么启动无关。
    get loginHint() {
      return DriversAcp.geminiLoginHint();
    },
    install: [
      { kind: 'brew', label: 'Homebrew', needs: 'Homebrew', command: 'brew install gemini-cli', upgrade: 'brew upgrade gemini-cli' },
      {
        kind: 'npm',
        label: 'npm',
        needs: 'Node.js',
        command: 'npm install -g @google/gemini-cli',
        upgrade: 'npm install -g @google/gemini-cli@latest',
      },
    ],
    get installHint() {
      return DriversAcp.geminiInstallHint();
    },
    knownLocations: LOCAL_BIN('gemini'),
    models: 'session',
    modes: ACP_MODES,
    tested: false,
  },
  cursor: {
    id: 'cursor',
    name: 'Cursor Agent',
    command: 'cursor-agent',
    args: ['acp'],
    minVersion: '2026.03.30',
    get plan() {
      return DriversAcp.cursorPlan();
    },
    loginCommand: 'cursor-agent login',
    get install() {
      return [officialScript('curl https://cursor.com/install -fsS | bash', 'cursor-agent update')];
    },
    get installHint() {
      return DriversAcp.cursorInstallHint();
    },
    knownLocations: LOCAL_BIN('cursor-agent'),
    models: 'cursor',
    modes: ACP_MODES,
    tested: false,
  },
  grok: {
    id: 'grok',
    name: 'Grok Build',
    command: 'grok',
    // 官方文档（docs.grok.com/build/cli/headless-scripting）：以 ACP 在 stdin / stdout 上运行。
    args: ['agent', 'stdio'],
    // 移植来源（paseo 的 ACP 目录）记录的版本；本机没有实测过。
    minVersion: '0.2.11',
    get plan() {
      return DriversAcp.grokPlan();
    },
    // 第一次运行 grok 时在浏览器里登录；也可以用 XAI_API_KEY。
    loginCommand: 'grok',
    get loginHint() {
      return DriversAcp.grokLoginHint();
    },
    get install() {
      return [officialScript(grokInstallCommand(process.platform), 'grok update')];
    },
    get installHint() {
      return DriversAcp.grokInstallHint();
    },
    // 官方脚本把 grok 加进 PATH，没写装在哪；这几处是旧脚本与常见的位置。
    knownLocations: [...LOCAL_BIN('grok'), '~/.grok/bin/grok'],
    models: 'session',
    modes: ACP_MODES,
    tested: false,
  },
  kimi: {
    id: 'kimi',
    name: 'Kimi Code',
    command: 'kimi',
    args: ['acp'],
    minVersion: '0.11.0',
    get plan() {
      return DriversAcp.kimiPlan();
    },
    // 在交互界面里输入 /login 登录。
    loginCommand: 'kimi',
    // 原型没有给出可以稳妥列出的安装命令：按官方说明安装。
    install: [],
    get installHint() {
      return DriversAcp.kimiInstallHint();
    },
    knownLocations: LOCAL_BIN('kimi'),
    models: 'session',
    modes: ACP_MODES,
    tested: false,
  },
};

/** 探测与会话进程的额外环境：不要自己打开浏览器去登录（后台进程弹出浏览器，用户不知道从哪来的）。 */
export const ACP_ENV: Record<string, string> = { NO_BROWSER: '1', NO_OPEN_BROWSER: '1' };
