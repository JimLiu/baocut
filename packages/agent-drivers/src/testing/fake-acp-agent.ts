import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { FakeAcpLogEntry, FakeAcpScenario } from './fake-acp.ts';

/**
 * 假 ACP 智能体的进程入口（见 `fake-acp.ts`）。由 node 直接运行，只用 Node 自带的模块，不用 ACP 的 SDK：
 * 线上的形状照协议手写，免得测试与实现共用同一份理解。
 */

const dir = process.env.FAKE_ACP_DIR;
if (!dir) {
  process.stderr.write('FAKE_ACP_DIR 没有设置\n');
  process.exit(2);
}
const scenario = JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8')) as FakeAcpScenario;
const logFile = path.join(dir, 'log.jsonl');

function log(entry: Omit<FakeAcpLogEntry, 't' | 'pid'>): void {
  fs.appendFileSync(logFile, `${JSON.stringify({ t: Date.now(), pid: process.pid, ...entry })}\n`);
}

const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write(`fake-acp ${scenario.version}\n`);
  process.exit(0);
}
// 像 cursor-agent 为 @ 文件建索引跑的 rg：在智能体的进程组里，不理会 SIGTERM。装好信号处理之后才说 ready，免得请停来得太早、
// 它照常被 SIGTERM 结束，测不到强杀。
const HELPER = "process.on('SIGTERM', () => {}); process.stdout.write('ready'); setInterval(() => {}, 1000);";
const helper = scenario.helper ? spawn(process.execPath, ['-e', HELPER], { stdio: ['ignore', 'pipe', 'ignore'] }) : null;
if (helper) await once(helper.stdout, 'data');
log({
  kind: 'start',
  cwd: process.cwd(),
  args,
  env: { NO_BROWSER: process.env.NO_BROWSER, NO_OPEN_BROWSER: process.env.NO_OPEN_BROWSER, SESSION_ENV: process.env.SESSION_ENV },
  ...(helper ? { helper: helper.pid } : {}),
});

type Message = {
  jsonrpc?: '2.0';
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
};

function send(message: Message): void {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
}
// 混进一行不是 JSON 的日志：BaoCut 应该忽略它。
process.stdout.write('fake-acp: starting up\n');

let nextId = 5000;
let sessionCount = 0;
let allowAll = 'off';
let mode = 'default';
/** `models: 'both'` 时配置项的当前值（不带档位的另一套 id）。 */
let configModel = 'fake-pro';
const pending = new Map<number | string, (message: Message) => void>();
let cancel: (() => void) | null = null;
/** BaoCut 在 `initialize` 里声明了表单征询（`clientCapabilities.elicitation.form`）。 */
let formElicitation = false;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line) as Message;
  log({ kind: 'in', msg: message });
  if (message.method && message.id !== undefined) void handleRequest(message);
  else if (message.method) handleNotification(message);
  else if (message.id !== undefined) pending.get(message.id)?.(message);
});
rl.on('close', () => {
  log({ kind: 'exit' });
  process.exit(0);
});

function request(method: string, params: Record<string, unknown>): Promise<Message> {
  const id = nextId++;
  return new Promise((resolve) => {
    pending.set(id, (message) => {
      pending.delete(id);
      resolve(message);
    });
    send({ id, method, params });
  });
}

function update(sessionId: string, update: Record<string, unknown>): void {
  send({ method: 'session/update', params: { sessionId, update } });
}

function sessionState(): Record<string, unknown> {
  const state: Record<string, unknown> = {};
  const configOptions: unknown[] = [];
  if (scenario.modes && scenario.modesVia === 'modes') {
    state.modes = { availableModes: scenario.modes.map((id) => ({ id, name: id })), currentModeId: mode };
  }
  if (scenario.modes && scenario.modesVia === 'config') {
    configOptions.push({
      id: 'mode',
      name: 'Mode',
      type: 'select',
      category: 'mode',
      currentValue: mode,
      options: scenario.modes.map((value) => ({ value, name: value })),
    });
  }
  if (scenario.models === 'both') {
    // Antigravity 那样：旧版表带推理档位，配置项只有基础 id。
    state.models = {
      availableModels: [
        { modelId: 'fake-pro-high', name: 'Fake Pro (High)' },
        { modelId: 'fake-flash-low', name: 'Fake Flash (Low)' },
      ],
      currentModelId: 'fake-pro-high',
    };
    configOptions.push({
      id: 'model',
      name: 'Model',
      type: 'select',
      category: 'model',
      currentValue: configModel,
      options: [{ value: 'fake-pro', name: 'Fake Pro' }, { value: 'fake-flash', name: 'Fake Flash' }],
    });
  }
  if (scenario.models === 'legacy') {
    state.models = {
      availableModels: [
        { modelId: 'fake-pro', name: 'Fake Pro' },
        { modelId: 'fake-flash', name: 'Fake Flash', description: 'Fast' },
      ],
      currentModelId: 'fake-pro',
    };
  }
  if (scenario.models === 'config') {
    configOptions.push({
      id: 'model',
      name: 'Model',
      type: 'select',
      category: 'model',
      currentValue: 'fake-pro',
      options: [
        { group: 'all', name: 'All', options: [{ value: 'fake-pro', name: 'Fake Pro' }] },
        { group: 'fast', name: 'Fast', options: [{ value: 'fake-flash', name: 'Fake Flash' }] },
      ],
    });
  }
  if (scenario.allowAll) {
    configOptions.push({
      id: 'allow_all',
      name: 'Allow All',
      type: 'select',
      category: 'permissions',
      currentValue: allowAll,
      options: [
        { value: 'on', name: 'On' },
        { value: 'off', name: 'Off' },
      ],
    });
  }
  if (configOptions.length > 0) state.configOptions = configOptions;
  return state;
}

const AUTH_REQUIRED = { code: -32000, message: 'Authentication required', data: { details: 'API key is missing' } };

async function handleRequest(message: Message): Promise<void> {
  const id = message.id!;
  const params = message.params ?? {};
  if (scenario.silent?.includes(message.method!)) return;
  const reply = (result: unknown) => send({ id, result });
  const fail = (error: unknown) => send({ id, error });
  switch (message.method) {
    case 'initialize':
      if (scenario.exitOnInitialize) {
        if (scenario.exitStderr) {
          // 像一个启动器：自己先退出，留下的工作进程（另起进程组，不随它被结束）稍后才把原因写到同一个 stderr。
          const writer = spawn(
            process.execPath,
            ['-e', `setTimeout(() => process.stderr.write(${JSON.stringify(scenario.exitStderr)}), 150)`],
            { detached: true, stdio: ['ignore', 'ignore', 'inherit'] },
          );
          writer.unref();
        }
        process.exit(1);
        return;
      }
      formElicitation = !!(params.clientCapabilities as { elicitation?: { form?: unknown } } | undefined)?.elicitation?.form;
      return reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: scenario.loadSession,
          promptCapabilities: { image: scenario.image },
          // agy 那样完全不声明 mcpCapabilities。
          ...(scenario.mcpHttp === 'undeclared' ? {} : { mcpCapabilities: { http: scenario.mcpHttp } }),
          sessionCapabilities: { ...(scenario.resume ? { resume: {} } : {}), close: {} },
          ...(scenario.systemPromptMeta ? { _meta: { antigravity: { systemPrompt: { append: true } } } } : {}),
        },
        authMethods: [],
      });
    case 'session/new':
      if (!scenario.loggedIn) return fail(AUTH_REQUIRED);
      sessionCount += 1;
      if (scenario.earlyMode) {
        const state = sessionState();
        switchMode(`sess-${process.pid}-${sessionCount}`, scenario.earlyMode);
        return reply({ sessionId: `sess-${process.pid}-${sessionCount}`, ...state });
      }
      return reply({ sessionId: `sess-${process.pid}-${sessionCount}`, ...sessionState() });
    case 'session/load': {
      if (!scenario.loggedIn) return fail(AUTH_REQUIRED);
      if (scenario.loadFails === 'gone') return fail({ code: -32002, message: `Resource not found: ${String(params.sessionId)}` });
      if (scenario.loadFails === 'gone-text') return fail({ code: -32602, message: 'Invalid params', data: { message: `Session "${String(params.sessionId)}" not found` } });
      if (scenario.loadFails === 'busy') return fail({ code: -32603, message: `Failed to read session ${String(params.sessionId)}; retry` });
      // 回放历史：BaoCut 不应把它当成新内容。
      update(String(params.sessionId), { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'OLD HISTORY' } });
      return reply(sessionState());
    }
    case 'session/resume':
      return reply(sessionState());
    case 'session/set_mode':
      mode = String(params.modeId);
      return reply({});
    case 'session/set_model':
      if (scenario.models === 'both') {
        // 切了带档位的模型之后，配置项报出不带档位的基础 id。
        configModel = String(params.modelId).replace(/-(high|low)$/, '');
        update(String(params.sessionId), { sessionUpdate: 'config_option_update', configOptions: sessionState().configOptions });
      }
      return reply({});
    case 'session/close':
      return reply({});
    case 'session/set_config_option':
      if (params.configId === 'allow_all') allowAll = String(params.value);
      if (params.configId === 'mode') mode = String(params.value);
      if (params.configId === 'model' && scenario.models === 'both' && !['fake-pro', 'fake-flash'].includes(String(params.value))) {
        return fail({ code: -32602, message: `Invalid model: ${String(params.value)}` });
      }
      return reply({ configOptions: sessionState().configOptions ?? [] });
    case 'cursor/list_available_models':
      if (!scenario.cursorModels) return fail({ code: -32601, message: 'Method not found' });
      return reply({
        models: [
          { value: 'auto', name: 'Auto', configOptions: [] },
          { value: 'cursor-fast', name: 'Cursor Fast', configOptions: [] },
        ],
      });
    case 'session/prompt':
      return runTurn(String(params.sessionId), reply, fail);
    default:
      return fail({ code: -32601, message: `Method not found: ${message.method}` });
  }
}

/** 智能体自己换模式：按 `modesVia` 推一条更新。 */
function switchMode(sessionId: string, next: string): void {
  mode = next;
  if (scenario.modesVia === 'config') update(sessionId, { sessionUpdate: 'config_option_update', configOptions: sessionState().configOptions });
  else update(sessionId, { sessionUpdate: 'current_mode_update', currentModeId: next });
}

function handleNotification(message: Message): void {
  if (message.method === 'session/cancel') cancel?.();
}

async function runTurn(sessionId: string, reply: (result: unknown) => void, fail: (error: unknown) => void): Promise<void> {
  const turn = scenario.turn;
  let cancelled = false;
  const cancelledPromise = new Promise<void>((resolve) => {
    cancel = () => {
      cancelled = true;
      resolve();
    };
  });
  if (turn.error) return fail(turn.error);
  if (turn.selfMode) switchMode(sessionId, turn.selfMode);
  if (turn.thought) update(sessionId, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: turn.thought } });
  if (turn.plan) {
    update(sessionId, {
      sessionUpdate: 'plan',
      entries: turn.plan.map((content, i) => ({ content, priority: 'medium', status: i === 0 ? 'completed' : 'pending' })),
    });
  }
  if (turn.chooser) {
    const toolCallId = 'chooser-1';
    const title = turn.chooser.title;
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: title ?? 'AskUserQuestion', kind: 'other', status: 'pending' });
    const answer = await request('session/request_permission', {
      sessionId,
      toolCall: {
        toolCallId,
        ...(title === undefined ? {} : { title }),
        status: 'pending',
        ...(turn.chooser.text ? { content: [{ type: 'content', content: { type: 'text', text: turn.chooser.text } }] } : {}),
      },
      options: turn.chooser.options,
    });
    const outcome = (answer.result as { outcome?: { outcome: string } } | undefined)?.outcome;
    if (outcome?.outcome === 'cancelled' || cancelled) {
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
      return reply({ stopReason: 'cancelled' });
    }
    update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
  }
  if (turn.form) {
    const toolCallId = 'ask-1';
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: 'Run ask_question', kind: 'other', status: 'in_progress' });
    if (!formElicitation) {
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '- [1] Red\n- [2] Blue\n' } });
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
    } else {
      const answer = await request('elicitation/create', {
        sessionId,
        toolCallId,
        mode: 'form',
        message: turn.form.message ?? 'The agent has a question.',
        requestedSchema: turn.form.schema,
      });
      const action = (answer.result as { action?: string } | undefined)?.action;
      if (action === 'cancel' || cancelled) {
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
        return reply({ stopReason: 'cancelled' });
      }
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
    }
  }
  if (turn.tool) {
    const asks = Math.max(turn.ask ?? 0, 0);
    for (let i = 0; i < Math.max(asks, 1); i++) {
      const toolCallId = `tool-${i + 1}`;
      const toolCall = {
        toolCallId,
        title: turn.tool.title,
        kind: turn.tool.kind,
        status: 'pending',
        rawInput: turn.tool.rawInput,
        locations: (turn.tool.locations ?? []).map((p) => ({ path: p })),
        ...(turn.tool.diffs ? { content: turn.tool.diffs.map((d) => ({ type: 'diff', ...d })) } : {}),
      };
      update(sessionId, { sessionUpdate: 'tool_call', ...toolCall });
      let allowed = true;
      if (asks > 0 && turn.abandonApproval) {
        void request('session/request_permission', {
          sessionId,
          toolCall: { toolCallId, title: turn.tool.title, kind: turn.tool.kind, rawInput: turn.tool.rawInput },
          options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }],
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
        return reply({ stopReason: 'end_turn' });
      }
      if (asks > 0) {
        const answer = await request('session/request_permission', {
          sessionId,
          toolCall: { toolCallId, title: turn.tool.title, kind: turn.tool.kind, rawInput: turn.tool.rawInput },
          options: [
            { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
            { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
            { optionId: 'reject', name: 'Reject', kind: 'reject_once' },
          ],
        });
        const outcome = (answer.result as { outcome?: { outcome: string; optionId?: string } } | undefined)?.outcome;
        if (outcome?.outcome === 'cancelled' || cancelled) {
          update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
          return reply({ stopReason: 'cancelled' });
        }
        allowed = outcome?.optionId === 'allow' || outcome?.optionId === 'always';
      }
      update(sessionId, {
        sessionUpdate: 'tool_call_update',
        toolCallId,
        status: allowed ? 'completed' : 'failed',
        ...(allowed && turn.tool.output ? { content: [{ type: 'content', content: { type: 'text', text: turn.tool.output } }] } : {}),
        ...(allowed ? { rawOutput: { exitCode: 0 } } : {}),
      });
    }
  }
  if (turn.hang) {
    await cancelledPromise;
    return reply({ stopReason: 'cancelled' });
  }
  const background = turn.background;
  if (background) {
    const toolCallId = 'bg-1';
    update(sessionId, { sessionUpdate: 'tool_call', toolCallId, title: background.title, kind: 'execute', status: 'in_progress', rawInput: background.rawInput });
    let stopped = false;
    cancel = () => {
      if (stopped) return;
      stopped = true;
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'failed' });
    };
    setTimeout(() => {
      if (stopped) return;
      stopped = true;
      update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId, status: 'completed' });
      const half = Math.ceil(background.followUp.length / 2);
      const usage = () => update(sessionId, { sessionUpdate: 'usage_update', used: 100, size: 1000 });
      if (background.usageFirst) usage();
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: background.followUp.slice(0, half) } });
      update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: background.followUp.slice(half) } });
      if (!background.usageFirst) usage();
    }, background.afterMs);
  }
  if (turn.reply) {
    const half = Math.ceil(turn.reply.length / 2);
    const id = (n: 0 | 1) => (turn.replyIds ? { messageId: turn.replyIds[n] } : {});
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: turn.reply.slice(0, half) }, ...id(0) });
    if (turn.progressMidReply) update(sessionId, { sessionUpdate: 'tool_call_update', toolCallId: 'tool-1', status: 'completed' });
    update(sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: turn.reply.slice(half) }, ...id(1) });
  }
  reply({ stopReason: cancelled ? 'cancelled' : 'end_turn' });
}
