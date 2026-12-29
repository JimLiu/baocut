import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { FakeCodexLogEntry, FakeCodexScenario } from './fake-codex.ts';

/**
 * 假 codex 的进程入口（见 `fake-codex.ts`）。由 node 直接运行，只用 Node 自带的模块。
 * 行为来自 `$FAKE_CODEX_DIR/scenario.json`，收到的消息记进 `$FAKE_CODEX_DIR/log.jsonl`。
 */

const dir = process.env.FAKE_CODEX_DIR;
if (!dir) {
  process.stderr.write('FAKE_CODEX_DIR 没有设置\n');
  process.exit(2);
}
const scenario = JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8')) as FakeCodexScenario;
const logFile = path.join(dir, 'log.jsonl');

function log(entry: Omit<FakeCodexLogEntry, 't' | 'pid'> & { t?: number }): void {
  fs.appendFileSync(logFile, `${JSON.stringify({ t: Date.now(), pid: process.pid, ...entry })}\n`);
}

const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write(`codex-cli ${scenario.version}\n`);
  process.exit(0);
}
// 同真实的 codex（clap）：`--yolo` 只有不带子命令时才认，`--version` 不看后面的参数。
if (args.includes('--yolo')) {
  process.stderr.write(`error: unexpected argument '--yolo' found\n\nUsage: codex ${args.filter((a) => a !== '--yolo').join(' ')} [OPTIONS]\n\nFor more information, try '--help'.\n`);
  process.exit(2);
}
if (args[0] === 'login' && args[1] === 'status') {
  log({ kind: 'login-status' });
  if (scenario.loggedIn) {
    process.stdout.write(scenario.auth === 'api-key' ? 'Logged in using an API key - sk-proj-***abcd\n' : 'Logged in using ChatGPT\n');
    process.exit(0);
  }
  process.stderr.write('Not logged in\n');
  process.exit(1);
}
if (args[0] !== 'app-server') {
  process.stderr.write(`假 codex 不支持：${args.join(' ')}\n`);
  process.exit(2);
}

type Message = { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: unknown };

// 是会话还是探测取模型表，要等初始化之后的第一个请求才知道（见 `fake-codex.ts`）；启动时间先记下。
const startedAt = Date.now();
let role: 'session' | 'catalog' | 'account' | null = null;
const START_KIND = { session: 'start', catalog: 'catalog-start', account: 'account-start' } as const;
const EXIT_KIND = { session: 'exit', catalog: 'catalog-exit', account: 'account-exit' } as const;
function classify(method: string | undefined): void {
  if (role || !method || method === 'initialize') return;
  role = method === 'account/read' ? 'account' : method === 'model/list' || method === 'thread/list' || method === 'thread/read' ? 'catalog' : 'session';
  log({ kind: START_KIND[role], t: startedAt, cwd: process.cwd(), env: { SESSION_ENV: process.env.SESSION_ENV } });
}

const send = (message: Message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const threadId = 'thr_fake';
let threadCwd = process.cwd();
let nextServerId = 1000;
let turnCount = 0;
let terminals = scenario.terminals;
const serverRequests = new Map<number | string, (message: Message) => void>();
let turn: { id: string; done: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line) as Message;
  if (message.id !== undefined) classify(message.method);
  log({ kind: 'in', msg: message });
  if (message.method && message.id !== undefined) handleRequest(message);
  else if (message.id !== undefined) serverRequests.get(message.id)?.(message);
});
// BaoCut 关闭连接时先关 stdin：立即退出（不让它等到 SIGTERM）。
rl.on('close', () => {
  if (!role) classify('(closed)');
  log({ kind: EXIT_KIND[role ?? 'session'] });
  process.exit(0);
});

function handleRequest(message: Message): void {
  const id = message.id!;
  const params = message.params ?? {};
  switch (message.method) {
    case 'initialize':
      send({ id, result: { userAgent: 'fake-codex' } });
      return;
    case 'thread/start':
      threadCwd = typeof params.cwd === 'string' ? params.cwd : threadCwd;
      send({ id, result: { thread: { id: threadId }, model: 'fake-model' } });
      return;
    case 'thread/resume': {
      const resumed = String(params.threadId);
      if (scenario.resume === 'exit') process.exit(1);
      if (scenario.resume === 'gone') {
        send({ id, error: { code: -32600, message: `no rollout found for thread id ${resumed}` } });
        return;
      }
      if (scenario.resume === 'archived') {
        send({ id, error: { code: -32600, message: `session ${resumed} is archived. Run \`codex unarchive ${resumed}\` to unarchive it first.` } });
        return;
      }
      send({ id, result: { thread: { id: resumed }, model: 'fake-model' } });
      return;
    }
    case 'account/read':
      send({ id, result: { account: null, requiresOpenaiAuth: scenario.requiresOpenaiAuth ?? true } });
      return;
    case 'model/list': {
      if (scenario.models === 'hang') return;
      if (scenario.models === 'error') {
        send({ id, error: { code: -32603, message: 'failed to load models' } });
        return;
      }
      const all = params.includeHidden === true ? scenario.models : scenario.models.filter((m) => !m.hidden);
      const start = typeof params.cursor === 'string' ? Number(params.cursor) : 0;
      const end = start + 2;
      send({ id, result: { data: all.slice(start, end), nextCursor: end < all.length ? String(end) : null } });
      return;
    }
    case 'thread/list': {
      const all = scenario.threads ?? [];
      const start = typeof params.cursor === 'string' ? Number(params.cursor) : 0;
      const end = start + 2;
      const data = all.slice(start, end).map(({ turns: _turns, historyMode: _mode, ...row }) => row);
      send({ id, result: { data, nextCursor: end < all.length ? String(end) : null } });
      return;
    }
    case 'thread/read': {
      const thread = (scenario.threads ?? []).find((t) => t.id === params.threadId);
      if (!thread) {
        send({ id, error: { code: -32600, message: `thread not found: ${String(params.threadId)}` } });
        return;
      }
      const { turns, ...row } = thread;
      send({ id, result: { thread: params.includeTurns === true && thread.historyMode !== 'paginated' ? { ...row, turns } : row } });
      return;
    }
    case 'thread/items/list': {
      const thread = (scenario.threads ?? []).find((t) => t.id === params.threadId);
      const rows = (thread?.turns ?? []).flatMap((turn) => turn.items.map((item) => ({ turnId: turn.id, item, startedAtMs: null, completedAtMs: null })));
      const start = typeof params.cursor === 'string' ? Number(params.cursor) : 0;
      const end = start + 2;
      send({ id, result: { data: rows.slice(start, end), nextCursor: end < rows.length ? String(end) : null } });
      return;
    }
    case 'turn/steer': {
      const active = turn && !turn.done ? turn.id : null;
      if (scenario.steer === 'unsupported') send({ id, error: { code: -32601, message: 'method not found: turn/steer' } });
      else if (scenario.steer === 'error') send({ id, error: { code: -32603, message: 'internal error' } });
      else if (scenario.steer === 'no-active-turn' || !active) send({ id, error: { code: -32600, message: 'no active turn to steer' } });
      else if (params.expectedTurnId !== active) {
        send({ id, error: { code: -32600, message: `expected active turn id \`${String(params.expectedTurnId)}\` but found \`${active}\`` } });
      } else send({ id, result: { turnId: active } });
      return;
    }
    case 'turn/start': {
      const turnId = `turn_${++turnCount}`;
      turn = { id: turnId, done: false, timer: null };
      send({ id, result: { turn: { id: turnId, status: 'inProgress', error: null } } });
      send({ method: 'turn/started', params: { threadId, turn: { id: turnId, status: 'inProgress', error: null } } });
      void runTurn(turnId);
      return;
    }
    case 'turn/interrupt':
      if (scenario.interrupt === 'finished-first') {
        if (turn && !turn.done) complete('completed');
        send({ id, error: { code: -32600, message: 'no active turn to interrupt' } });
        return;
      }
      send({ id, result: {} });
      if (turn && !turn.done) complete('interrupted');
      return;
    case 'thread/backgroundTerminals/list': {
      if (!terminals) return unknownVariant(message);
      const start = typeof params.cursor === 'string' ? Number(params.cursor) : 0;
      const data = terminals.slice(start, start + 1).map((t) => ({ cwd: threadCwd, osPid: null, cpuPercent: null, rssKb: null, ...t }));
      send({ id, result: { data, nextCursor: start + 1 < terminals.length ? String(start + 1) : null } });
      return;
    }
    case 'thread/backgroundTerminals/terminate': {
      if (!terminals) return unknownVariant(message);
      const found = terminals.some((t) => t.processId === params.processId);
      if (!scenario.stuck?.includes(String(params.processId))) terminals = terminals.filter((t) => t.processId !== params.processId);
      send({ id, result: { terminated: found } });
      return;
    }
    case 'config/read':
      if (scenario.configDeveloperInstructions === undefined) break;
      send({ id, result: { config: { developer_instructions: scenario.configDeveloperInstructions }, origins: {}, layers: null } });
      return;
    default:
      send({ id, error: { code: -32601, message: `假 codex 不支持 ${message.method}` } });
      return;
  }
  send({ id, error: { code: -32601, message: `假 codex 不支持 ${message.method}` } });
}

function unknownVariant(message: Message): void {
  send({ id: message.id!, error: { code: -32600, message: `Invalid request: unknown variant \`${message.method}\`` } });
}

async function runTurn(turnId: string): Promise<void> {
  const spec = scenario.turn;
  if (spec.askApproval) {
    const requestId = nextServerId++;
    await new Promise<void>((resolve) => {
      serverRequests.set(requestId, () => resolve());
      send({
        id: requestId,
        method: 'item/commandExecution/requestApproval',
        params: { threadId, turnId, itemId: 'item_cmd', command: 'curl https://example.com', cwd: threadCwd, reason: '需要联网' },
      });
    });
  }
  let reply = spec.reply;
  if (spec.askQuestions) {
    const requestId = nextServerId++;
    const response = await new Promise<Message>((resolve) => {
      serverRequests.set(requestId, resolve);
      const ask = { threadId, turnId, itemId: 'item_ask', questions: spec.askQuestions };
      send({ id: requestId, method: 'item/tool/requestUserInput', params: ask });
    });
    reply = `answered ${JSON.stringify(response.result ?? null)}`;
  }
  for (const error of spec.errors ?? []) {
    send({
      method: 'error',
      params: {
        threadId,
        turnId,
        willRetry: error.willRetry,
        error: { message: error.message, codexErrorInfo: error.codexErrorInfo ?? null, additionalDetails: null },
      },
    });
  }
  for (const { method, params } of spec.notifications ?? []) send({ method, params: { threadId, turnId, ...params } });
  if (spec.status === 'hang') return;
  await new Promise<void>((resolve) => {
    turn!.timer = setTimeout(resolve, spec.delayMs ?? 0);
  });
  if (!turn || turn.done) return;
  for (const [name, base64] of Object.entries(spec.files ?? {})) {
    const file = path.join(threadCwd, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
  }
  for (const [index, base64] of (spec.images ?? []).entries()) {
    let savedPath: string | null = null;
    if (base64 !== null) {
      savedPath = path.join(dir!, 'generated_images', threadId, `${turnId}-${index}.png`);
      fs.mkdirSync(path.dirname(savedPath), { recursive: true });
      fs.writeFileSync(savedPath, Buffer.from(base64, 'base64'));
    }
    const item = { type: 'imageGeneration', id: `item_img_${index}`, status: 'completed', revisedPrompt: 'fake', savedPath };
    send({ method: 'item/completed', params: { threadId, turnId, item } });
  }
  if (reply) {
    send({ method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', id: 'item_msg', text: reply } } });
  }
  complete(spec.status === 'failed' ? 'failed' : 'completed', spec.error, spec.errorInfo);
}

function complete(status: 'completed' | 'failed' | 'interrupted', error?: string, errorInfo?: unknown): void {
  if (!turn) return;
  turn.done = true;
  if (turn.timer) clearTimeout(turn.timer);
  const failure = status === 'failed' ? { message: error ?? 'failed', codexErrorInfo: errorInfo ?? null, additionalDetails: null } : null;
  send({ method: 'turn/completed', params: { threadId, turn: { id: turn.id, status, error: failure } } });
}
