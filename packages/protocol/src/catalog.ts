import type { RiskLevel } from './access.ts';
import type { ToolEffect, ToolSurface } from './services.ts';

/**
 * Agent 面的工具目录经网关给 CLI（架构设计 §3.5、§4.1；命令与协议规范 §4.1）：`catalog.list` 列出目录，`catalog.call`
 * 按名调用。目录与会话里的智能体、MCP 服务是同一份（`ToolCatalog`），主体是 `LocalPrincipal`：用户本人在终端里操作，
 * 写入算 `user_local`，不走 BaoCut 的审批。只给 `cli` 与 `desktop` 连接，不在 Web 服务的白名单里。
 */

/** 目录里的一个工具。`inputSchema` 是参数的 JSON Schema（由 zod 生成）。 */
export interface CatalogTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  /** 动作的默认风险等级（架构设计 §3.12 的 `TOOL_RISK`；取决于参数的按调用时的为准）。 */
  risk: RiskLevel;
  /** 效果：`query` 只读、`mutation` 改状态、`job` 返回 `jobId`、`destructive` 不可撤销（CLI 要 `--yes`）。 */
  effect: ToolEffect;
  /** 一到三个最小调用示例（JSON 参数），`help <命令>` 与 `spec` 带出。 */
  examples: ReadonlyArray<{ title: string; args: Record<string, unknown> }>;
  /** 出现在哪些面；终端的目录里都含 `cli`。 */
  surfaces: ReadonlyArray<ToolSurface>;
  /** CLI 唯一的位置参数对应的字段名。 */
  positional?: string;
  /** CLI 的快捷开关：`--<flag>` 等于给 `field` 这个取值（`transcribe --replace` 即 `--target replace`）。不进 MCP 的 tools/list。 */
  cliSwitches?: ReadonlyArray<CatalogCliSwitch>;
  /** 结果的 `text` 就是全部内容：没有给 `--json` 时 CLI 打印它与 `next`，不打印信封，输出到管道时也是。 */
  textResult?: true;
}

/** 一个 CLI 快捷开关（`CatalogTool.cliSwitches`）。旗标不得与字段派生的旗标或 CLI 保留的旗标重名。 */
export interface CatalogCliSwitch {
  flag: string;
  field: string;
  value: string | number | boolean;
}

/**
 * `edits_ops` 的结果（操作族与每个操作的说明、JSON Schema 与示例）：CLI 的离线快照带上它，`spec edits.<op>` 不连 Runtime 也能给。
 */
export interface CatalogEditOperations {
  conventions: string;
  families: { family: string; operations: { type: string; family: string; description: string; schema: Record<string, unknown>; example: Record<string, unknown> }[] }[];
}

/** CLI 离线用的目录快照（`apps/cli/src/generated/catalog.json`，由 `tools/catalog-snapshot.ts` 生成）：`catalog.list` 的结果加操作目录。 */
export interface CatalogSnapshot extends CatalogListResult {
  editOps: CatalogEditOperations;
}

export interface CatalogListResult {
  /** 工具名与参数的合同版本，Agent 面三处（工具桥、MCP 服务、CLI）共用一个版本号（`MCP_INTERFACE_VERSION`）。 */
  interfaceVersion: string;
  tools: CatalogTool[];
}

export interface CatalogCallParams {
  name: string;
  /** 工具的参数（JSON），按工具的 schema 校验；不合时 `{ ok: false, error: { code: 'INVALID_ARGUMENTS' } }`。 */
  args: unknown;
  /** CLI 的工作目录（绝对路径）：相对路径（素材、导出目标、视频目录）按它解析，也从它向上找项目。 */
  cwd: string;
  /** 显式指定的项目目录（绝对路径，CLI 负责把 `--project` 按 cwd 解析好）；不给时从 `cwd` 向上找 `.bcut/project.json`。 */
  project?: string | null;
}

/** 工具的拒绝：与 MCP 工具结果里的 `error` 完全相同（`code` 是封闭的错误码，`next` / `remedy` / `retryability` 说怎么恢复）。 */
export interface CatalogToolError {
  code: string;
  message: string;
  [key: string]: unknown;
}

/** 调用的结果：工具的结果对象，或工具层的拒绝。网关层的拒绝（连接种类不对、参数形状不对）仍是 RPC 错误。 */
export type CatalogCallResult = { ok: true; result: unknown } | { ok: false; error: CatalogToolError };

/**
 * `catalog.agentSkill` 的结果：给外部 Agent 的说明书（`skills/baocut/`，Agent 面设计 §8.6）按 CLI 面渲染好的全部文件，
 * `baocut skill install` 原样写进宿主的 skills 目录。
 */
export interface CatalogAgentSkill {
  interfaceVersion: string;
  /** skill 的 id，也是宿主 skills 目录里的目录名（`baocut`）。 */
  id: string;
  /** Runtime 读的来源目录（本机绝对路径）。 */
  sourceDir: string;
  /** 相对路径（`/` 分隔）与内容，按路径排序。 */
  files: { path: string; content: string }[];
}

/**
 * 外部 Agent 的说明书装在哪（Agent 面设计 §8.2）：两个宿主目录下的 `baocut/`。`.agents/skills` 给 Codex 等遵循 Agent Skills 约定的
 * Agent，`.claude/skills` 给 Claude Code。全局在用户主目录下，按目录装在任意一个文件夹下。
 */
export const AGENT_SKILL_HOST_FOLDERS = ['.agents/skills', '.claude/skills'] as const;
export type AgentSkillHostFolder = (typeof AGENT_SKILL_HOST_FOLDERS)[number];
/** `link`：放一个指向 App 自带那份的软链接（默认）；`copy`：复制一份。 */
export type AgentSkillInstallMode = 'link' | 'copy';
/**
 * 一处位置的状态：`none` 没有；`current` 软链接指向 App 自带的那份，或副本与它逐字相同；`stale` 副本与它不同，或软链接指向另一份
 * BaoCut 说明书；`broken` 软链接指向的位置不在了；`foreign` 那里有一个不是 BaoCut 说明书的东西，BaoCut 永不覆盖或删除它。
 */
export type AgentSkillLocationState = 'none' | 'current' | 'stale' | 'broken' | 'foreign';

/** 一处位置：`root` 为 null 是全局（用户主目录），否则是按目录装的那个文件夹（绝对路径）。 */
export interface AgentSkillTarget {
  root: string | null;
  folder: AgentSkillHostFolder;
}

export interface AgentSkillLocation extends AgentSkillTarget {
  /** `<root>/<folder>/baocut` 的绝对路径。 */
  path: string;
  state: AgentSkillLocationState;
  /** BaoCut 的说明书是怎么放的；`none` 与 `foreign` 为 null。 */
  mode: AgentSkillInstallMode | null;
  /** 装着的那份 `SKILL.md` 的 `version`；没有或读不到时 null。 */
  version: string | null;
  /** 软链接指向的绝对路径；不是软链接时 null。 */
  linkTarget: string | null;
}

/** App 自带的命令行入口，与终端里的 `baocut` 实际是哪一个。 */
export interface AgentSkillCliStatus {
  /** 打包后的 App 里的入口（macOS `BaoCut.app/Contents/MacOS/baocut-cli`，Windows 安装目录里的 `baocut.cmd`）；开发时 null。 */
  entry: string | null;
  /** PATH（与常见的安装位置）里找到的 `baocut`；`target` 是它解析软链接后的位置（与 `path` 相同时 null），`fromApp` 指它就是 `entry`。 */
  onPath: { path: string; target: string | null; fromApp: boolean } | null;
}

/** `agentSkill.status` 与写操作的结果。 */
export interface AgentSkillStatus {
  /** App 自带那份 `SKILL.md` 的 `version`。 */
  version: string | null;
  /** App 自带的那份（软链接指向它，副本从它复制）。 */
  source: string;
  /** `source` 在打包后的 App 里；开发时为 false（Runtime 渲染进 Runtime Home）。 */
  bundled: boolean;
  /** macOS 上 App 不在「应用程序」文件夹里运行：之后移动或删除它，软链接就会失效。 */
  appOutsideApplications: boolean;
  cli: AgentSkillCliStatus;
  /** 全局的两处在前，再按 `dirs` 的顺序每个文件夹两处。 */
  locations: AgentSkillLocation[];
  /** 按目录装过、现在至少还有一处 BaoCut 说明书的文件夹。 */
  dirs: string[];
}

/**
 * 终端里的 `baocut` 入口（CLI 独立使用与发布 §3.2）：`none` 没有；`current` 指向本 App 的入口；`stale` 指向另一份 BaoCut 入口
 * （例如移动前的 App）；`broken` 指向的位置不在了；`standalone` 指向独立 CLI 包（§9）的入口，由独立包管（`baocut update`），App 不改也不删；
 * `foreign` 那里有一个不是 BaoCut 入口的东西，BaoCut 永不覆盖或删除它。
 */
export type CliEntryState = 'none' | 'current' | 'stale' | 'broken' | 'standalone' | 'foreign';

/** `cliEntry.status` 与写操作的结果。 */
export interface CliEntryStatus {
  /** App 自带的命令行入口（macOS `BaoCut.app/Contents/MacOS/baocut-cli`，Windows 安装目录里的 `baocut.cmd`）；源码 Runtime 为 null，这时装不了。 */
  entry: string | null;
  /** BaoCut 放入口的位置：macOS 与 Linux 是 `~/.local/bin/baocut`（软链接），Windows 是 `%LOCALAPPDATA%\BaoCut\bin\baocut.cmd`（转发脚本）。 */
  path: string;
  state: CliEntryState;
  /** 软链接指向、或转发脚本转发到的位置；`none` 与认不出的 `foreign` 为 null。 */
  target: string | null;
  /** 这个位置是 BaoCut 放的，而且还是放时的样子（记在 Runtime Home 的 `cli-entry.json`）：App 启动时只修这种。 */
  managed: boolean;
  /**
   * 终端里会找到哪个 `baocut`：macOS 与 Linux 按用户登录交互 shell 的 PATH 找，Windows 按注册表里的系统与用户 PATH 找。
   * `found` 为 null 是没找到；`dirOnPath` 指 `path` 所在的目录在这个 PATH 上。整个为 null 是查不出（超时、没有 shell）。
   */
  shell: { found: string | null; dirOnPath: boolean } | null;
  /** `path` 所在的目录不在 PATH 上时要加进 shell 配置的那一行与文件（不认识的 shell 时 `file` 为 null）；Windows 安装时自己加，为 null。 */
  pathHint: { line: string; file: string | null } | null;
}

/**
 * 工具名与参数名在 CLI 上的写法（Agent 面设计 §4.1）。CLI 的命令树与旗标、Runtime 给 CLI 渲染的 `next`、说明书的渲染器
 * （`agent-skill-renderer.ts`）与 craft 同步脚本共用这一份规则：
 *
 * - 工具名 `<名词>_<动词>` 是 `<名词> <动词>`，多词动词的 `_` 换成 `-`（`videos_import_package` → `videos import-package`）；
 *   没有 `_` 的是一级动词，两边同名（`transcribe`）。
 * - 字段名 `camelCase` 是旗标 `--kebab-case`（`documentId` → `--document-id`）。
 */
export interface ToolCommandName {
  /** 名词组；一级动词为 null。 */
  noun: string | null;
  verb: string;
  /** 命令行上的写法（不含 `baocut`）：`videos import-package`、`export`。 */
  display: string;
}

export function toolCommandName(name: string): ToolCommandName {
  const [head, ...rest] = name.split('_');
  if (rest.length === 0) return { noun: null, verb: head!, display: head! };
  const verb = rest.join('-');
  return { noun: head!, verb, display: `${head} ${verb}` };
}

/** 字段名 → 旗标名（不含 `--`）：`documentId` → `document-id`。 */
export function fieldFlagName(field: string): string {
  return field.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
}

/**
 * 一段文字里的工具名换成 CLI 命令（`videos_list` → `baocut videos list`）：只换 `names` 里带 `_` 的名字，按整词匹配；
 * 一级动词两边同名、又常是普通词，不动。
 */
export function renderCliToolNames(text: string, names: readonly string[]): string {
  const compound = names.filter((name) => name.includes('_')).sort((a, b) => b.length - a.length);
  if (compound.length === 0) return text;
  const pattern = new RegExp(`(?<![A-Za-z0-9_])(${compound.join('|')})(?![A-Za-z0-9_])`, 'g');
  return text.replace(pattern, (name) => `baocut ${toolCommandName(name).display}`);
}
