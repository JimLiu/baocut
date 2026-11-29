import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BaoCutClient } from '@baocut/client';
import {
  AGENT_MODES,
  RpcError,
  newId,
  type AccessMode,
  type AgentMode,
  type ApprovalDetails,
  type ApprovalRequest,
  type ApprovalVerdict,
  type DriverModel,
  type Id,
  type Project,
  type TimelineItem,
} from '@baocut/protocol';
import { resolveRuntimeHome } from '@baocut/runtime-storage';
import { startRuntime, type RunningRuntime } from './runtime.ts';
import { ToolDriver, until, type ToolSession } from './agent-tools/testing/fake-agent.ts';

/**
 * 端到端（架构设计 §3.12，产品设计 §3.2.4）：真实的 Runtime、网关、MCP 端点与客户端，Driver 换成假的。
 * 覆盖 Driver 送上来的审批（访问模式 × 命令、文件修改、工具）、「总是允许」的规则、图片附件的上传与发送、
 * 模型与强度的校验，以及失败原因（errorCode）的透传。BaoCut 自己的工具按模式审批、停止与打断时的结清
 * 见 agent-tools/agent-tools.test.ts。不需要引擎。
 */

type Approval = Extract<TimelineItem, { kind: 'approval' }>;

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');

const MODELS: DriverModel[] = [
  {
    id: 'model-a',
    label: 'A',
    description: null,
    tier: null,
    isDefault: true,
    efforts: [
      { id: 'low', label: '低' },
      { id: 'high', label: '高' },
    ],
    defaultEffort: 'low',
  },
  { id: 'model-b', label: 'B', description: null, tier: null, isDefault: false, efforts: [], defaultEffort: null },
];

describe('审批、附件与模型校验（假 Agent）', () => {
  let dir: string | null = null;
  let runtime: RunningRuntime | null = null;
  let client: BaoCutClient | null = null;
  let driver: ToolDriver;
  let project: Project;

  afterEach(async () => {
    client?.close();
    await runtime?.close();
    if (dir) await fs.rm(dir, { recursive: true, force: true });
    client = null;
    runtime = null;
    dir = null;
  });

  async function start(options: ConstructorParameters<typeof ToolDriver>[0] = {}) {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'baocut-approvals-'));
    driver = new ToolDriver(options);
    runtime = await startRuntime({
      home: resolveRuntimeHome({ BAOCUT_HOME: dir }),
      drivers: () => [driver],
      watchSpace: false,
      engineHost: null,
      modelWorker: null,
    });
    const { endpoint, token } = runtime.discovery;
    client = new BaoCutClient({
      resolve: async () => ({ endpoint, token }),
      client: { kind: 'desktop', name: 'test', version: '0' },
      reconnect: false,
    });
    await client.connect();
    ({ project } = await client.request('projects.create', { name: '审批测试' }));
  }

  function rpc() {
    return client!;
  }

  async function rejection(promise: Promise<unknown>): Promise<RpcError> {
    const error = await promise.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(RpcError);
    return error as RpcError;
  }

  async function create(accessMode: AgentMode): Promise<Id> {
    const { conversation } = await rpc().request('conversations.create', { projectId: project.id, accessMode });
    return conversation.id;
  }

  /** 每个会话的原生会话：第一次发送时新建，之后沿用。 */
  const sessionOf = new Map<Id, ToolSession>();

  /** 发一条消息，等假智能体的回合开始。 */
  async function send(conversationId: Id, extra: { attachments?: Id[] } = {}) {
    const known = new Set(driver.sessions);
    const { taskId } = await rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), ...extra });
    const session = await until(() => {
      const existing = sessionOf.get(conversationId);
      if (existing) return existing.turnId ? existing : null;
      return driver.sessions.find((s) => !known.has(s) && s.turnId);
    });
    sessionOf.set(conversationId, session);
    return { taskId, session };
  }

  async function begin(accessMode: AgentMode) {
    const conversationId = await create(accessMode);
    return { conversationId, ...(await send(conversationId)) };
  }

  async function finish(conversationId: Id, session: ToolSession) {
    session.finish();
    await until(() => runtime!.harness.agentRun(conversationId).taskId === null);
  }

  async function items(conversationId: Id) {
    return (await rpc().request('conversations.get', { conversationId })).items;
  }

  async function approvals(conversationId: Id): Promise<Approval[]> {
    return (await items(conversationId)).filter((i): i is Approval => i.kind === 'approval');
  }

  async function card(conversationId: Id, approvalId: string): Promise<Approval> {
    return until(async () => (await approvals(conversationId)).find((a) => a.approvalId === approvalId));
  }

  function respond(conversationId: Id, approvalId: string, decision: 'accept' | 'decline' | 'accept-for-session' | 'accept-always') {
    return rpc().request('agents.respondToApproval', { conversationId, approvalId, decision });
  }

  // ---- 审批：Driver 送上来的 ----

  it('访问模式 × Driver 送上来的命令、文件修改与工具：按决策表自动允许、拒绝或询问，自动的留一张已决定的卡并回给原生侧', async () => {
    await start();
    const requests = (cwd: string): Record<string, ApprovalRequest> => ({
      command: { kind: 'command', command: 'npm test', cwd: null, reason: null, rule: 'npm test' },
      inside: { kind: 'file-change', reason: null, files: ['src/a.ts', path.join(cwd, 'b.ts')], rule: null },
      outside: { kind: 'file-change', reason: null, files: ['../elsewhere/c.ts'], rule: null },
      tool: { kind: 'tool', tool: 'WebFetch', server: null, reason: '抓取网页', files: [], rule: 'WebFetch' },
    });
    // 风险：命令与 Agent 自带的工具是 command，工作目录内的修改是 edit，目录外的是 high（§3.12 决策表）。
    const expected: Record<AgentMode, Record<string, ApprovalVerdict>> = {
      plan: { command: 'ask', inside: 'deny', outside: 'deny', tool: 'ask' },
      ask: { command: 'ask', inside: 'ask', outside: 'ask', tool: 'ask' },
      autoAcceptEdits: { command: 'ask', inside: 'allow', outside: 'ask', tool: 'ask' },
      auto: { command: 'allow', inside: 'allow', outside: 'ask', tool: 'allow' },
      fullAccess: { command: 'allow', inside: 'allow', outside: 'allow', tool: 'allow' },
    };

    for (const mode of AGENT_MODES) {
      const { conversationId, session } = await begin(mode);
      const cwd = runtime!.harness.agentRun(conversationId).conversation.cwd;
      for (const [label, request] of Object.entries(requests(cwd))) {
        const approvalId = session.requestApproval(request);
        const item = await card(conversationId, approvalId);
        const responded = session.responses.find((r) => r.approvalId === approvalId);
        const want = expected[mode][label]!;
        if (want === 'ask') {
          expect(item.status, `${mode} ${label}`).toBe('pending');
          expect(responded, `${mode} ${label}`).toBeUndefined();
        } else {
          const status = want === 'allow' ? 'accepted' : 'declined';
          expect(item, `${mode} ${label}`).toMatchObject({ status, decidedBy: 'auto', mode });
          expect(responded, `${mode} ${label}`).toEqual({ approvalId, decision: want === 'allow' ? 'accept' : 'decline' });
        }
      }
      const pending = (await approvals(conversationId)).filter((a) => a.status === 'pending');
      expect((await rpc().request('conversations.get', { conversationId })).conversation.activity).toBe(
        pending.length ? 'awaiting-approval' : 'running',
      );
      expect(runtime!.harness.approvals.pending().filter((a) => a.subject.kind === 'conversation' && a.subject.conversationId === conversationId)).toHaveLength(
        pending.length,
      );
      await finish(conversationId, session);
    }
  });

  it('规则：「总是允许」存进偏好，原生侧只按会话级放行；之后所有会话在「询问」时按规则答应，不放开模式拒绝的；移除后重新问', async () => {
    await start();
    const command: ApprovalRequest = { kind: 'command', command: 'git status', cwd: null, reason: null, rule: 'git status' };

    // 「本会话允许」交给原生侧（它自己不再问），不存规则。
    const first = await begin('ask');
    const asked = first.session.requestApproval(command);
    expect((await card(first.conversationId, asked)).status).toBe('pending');
    expect((await respond(first.conversationId, asked, 'accept-for-session')).status).toBe('accepted');
    expect(first.session.responses).toContainEqual({ approvalId: asked, decision: 'accept-for-session' });
    expect((await rpc().request('agents.list', {})).preferences.rules).toEqual([]);

    // 「总是允许」：规则归 BaoCut 存，原生侧按会话级放行。
    const second = await begin('ask');
    const other = second.session.requestApproval(command);
    await respond(second.conversationId, other, 'accept-always');
    expect(second.session.responses).toContainEqual({ approvalId: other, decision: 'accept-for-session' });
    expect(await card(second.conversationId, other)).toMatchObject({ status: 'accepted', decidedBy: 'user', decision: 'accept-always' });
    expect((await rpc().request('agents.list', {})).preferences.rules).toContain('git status');

    const third = await begin('ask');
    const ruled = third.session.requestApproval(command);
    expect(await card(third.conversationId, ruled)).toMatchObject({ status: 'accepted', decidedBy: 'rule' });
    expect(third.session.responses).toContainEqual({ approvalId: ruled, decision: 'accept' });

    // 规则只把「询问」变成允许：先给方案档拒绝的文件修改照样拒绝。
    const planned = await begin('plan');
    const edit = planned.session.requestApproval({ kind: 'file-change', reason: null, files: ['a.ts'], rule: 'git status' });
    expect(await card(planned.conversationId, edit)).toMatchObject({ status: 'declined', decidedBy: 'auto' });

    await rpc().request('agents.removeRule', { rule: 'git status' });
    const removed = third.session.requestApproval(command);
    expect((await card(third.conversationId, removed)).status).toBe('pending');
  });

  it('BaoCut 工具：「这个任务里不再问」只放开同名工具的同级调用，高风险的（例如把会话放进别的项目）照样问', async () => {
    await start();
    const { conversationId, session } = await begin('ask');
    const harness = runtime!.harness;
    const call = (risk: 'command' | 'high') =>
      harness.approveToolCall(conversationId, { tool: 'download', targets: [], summary: risk, risk, rule: risk === 'high' ? null : 'download' });
    const pending = (summary: string) =>
      until(async () => (await approvals(conversationId)).find((a) => a.status === 'pending' && JSON.stringify(a.request).includes(summary)));

    const first = call('command');
    await respond(conversationId, (await pending('command')).approvalId, 'accept-for-session');
    expect(await first).toMatchObject({ status: 'allowed', decidedBy: 'user' });
    expect(await call('command')).toMatchObject({ status: 'allowed', decidedBy: 'user' });

    const high = call('high');
    const asked = await pending('high');
    expect(asked.risk).toBe('high');
    await respond(conversationId, asked.approvalId, 'decline');
    expect(await high).toMatchObject({ status: 'denied', decidedBy: 'user' });
    await finish(conversationId, session);
  });

  it('BaoCut 工具：审批带的结构化内容（上传）原样进会话卡片与统一列表；不带的两处都没有', async () => {
    await start();
    const { conversationId, session } = await begin('ask');
    const harness = runtime!.harness;
    const details: ApprovalDetails = {
      kind: 'browser-upload',
      site: 'example.com',
      field: 'Cover image',
      files: [{ name: 'cover.png', path: 'img/cover.png', bytes: 3 }],
    };
    const pending = (summary: string) =>
      until(async () => (await approvals(conversationId)).find((a) => a.status === 'pending' && JSON.stringify(a.request).includes(summary)));

    const upload = harness.approveToolCall(conversationId, { tool: 'browser_act', targets: ['https://example.com/'], summary: 'upload', risk: 'high', rule: null, details });
    const card = await pending('upload');
    expect(card.request).toMatchObject({ kind: 'tool', tool: 'browser_act', reason: 'upload', details });
    const listed = (await rpc().request('approvals.list', {})).approvals.find((a) => a.approvalId === card.approvalId);
    expect(listed?.action).toEqual({ kind: 'tool', name: 'browser_act', targets: ['https://example.com/'], summary: 'upload', details });
    await respond(conversationId, card.approvalId, 'accept');
    expect(await upload).toMatchObject({ status: 'allowed' });

    const click = harness.approveToolCall(conversationId, { tool: 'browser_act', targets: ['https://example.com/'], summary: 'click', risk: 'high', rule: null });
    const plain = await pending('click');
    expect('details' in plain.request).toBe(false);
    const plainListed = (await rpc().request('approvals.list', {})).approvals.find((a) => a.approvalId === plain.approvalId);
    expect(plainListed && 'details' in plainListed.action).toBe(false);
    await respond(conversationId, plain.approvalId, 'decline');
    await click;
    await finish(conversationId, session);
  });

  // ---- 提问 ----

  const QUESTION: ApprovalRequest = {
    kind: 'question',
    reason: null,
    rule: null,
    questions: [
      {
        id: 'q1',
        header: 'Ratio',
        question: 'Which ratio?',
        options: [
          { label: '16:9', description: null },
          { label: '9:16', description: null },
        ],
        multiSelect: false,
        allowOther: false,
      },
      { id: 'q2', header: 'Tracks', question: 'Which tracks?', options: [{ label: 'Voice', description: null }], multiSelect: true, allowOther: true },
    ],
  };

  function answer(conversationId: Id, approvalId: string, answers: Record<string, string[]>) {
    return rpc().request('agents.answerQuestion', { conversationId, approvalId, answers });
  }

  it('提问：任何模式下都等用户、不进统一列表；答案逐题核对，通过后交给 Driver；只能用 respondToApproval 拒绝', async () => {
    await start();
    for (const mode of ['fullAccess', 'plan'] as AgentMode[]) {
      const { conversationId, session } = await begin(mode);
      const asked = session.requestApproval(QUESTION);
      expect(await card(conversationId, asked)).toMatchObject({ status: 'pending', mode });
      expect((await rpc().request('conversations.get', { conversationId })).conversation.activity).toBe('awaiting-answer');
      expect(runtime!.harness.approvals.pending()).toEqual([]);
      expect(session.responses).toEqual([]);

      // 漏答、单选多答、不许自填的题写了别的：都拒绝，问题还挂着。
      const bads: Record<string, string[]>[] = [{ q1: ['16:9'] }, { q1: ['16:9', '9:16'], q2: ['Voice'] }, { q1: ['4:3'], q2: ['Voice'] }];
      for (const bad of bads) {
        expect((await rejection(answer(conversationId, asked, bad))).code).toBe('invalid-request');
      }
      expect((await rejection(respond(conversationId, asked, 'accept'))).code).toBe('invalid-request');
      expect((await card(conversationId, asked)).status).toBe('pending');

      expect(await answer(conversationId, asked, { q1: [' 9:16 '], q2: ['Voice', 'My own'] })).toEqual({ status: 'answered' });
      const answers = { q1: ['9:16'], q2: ['Voice', 'My own'] };
      expect(session.responses).toEqual([{ approvalId: asked, decision: 'accept', answers }]);
      expect(await card(conversationId, asked)).toMatchObject({ status: 'accepted', decidedBy: 'user', answers });
      expect((await rpc().request('conversations.get', { conversationId })).conversation.activity).toBe('running');
      expect(await answer(conversationId, asked, answers)).toEqual({ status: 'already-resolved' });

      const declined = session.requestApproval(QUESTION);
      await card(conversationId, declined);
      expect((await respond(conversationId, declined, 'decline')).status).toBe('declined');
      expect(session.responses.at(-1)).toMatchObject({ approvalId: declined, decision: 'decline', message: expect.stringMatching(/declined to answer/) });
      await finish(conversationId, session);
    }
  });

  it('提问：只有提问在等时会话是「等待回答」，同时有待批准的动作时是「等待批准」', async () => {
    await start();
    const { conversationId, session } = await begin('ask');
    const activity = async () => (await rpc().request('conversations.get', { conversationId })).conversation.activity;
    const asked = session.requestApproval(QUESTION);
    await card(conversationId, asked);
    expect(await activity()).toBe('awaiting-answer');
    const command = session.requestApproval({ kind: 'command', command: 'ls', cwd: null, reason: null });
    await card(conversationId, command);
    expect(await activity()).toBe('awaiting-approval');
    expect((await respond(conversationId, command, 'accept')).status).toBe('accepted');
    expect(await activity()).toBe('awaiting-answer');
    expect(await answer(conversationId, asked, { q1: ['16:9'], q2: ['Voice'] })).toEqual({ status: 'answered' });
    expect(await activity()).toBe('running');
    await finish(conversationId, session);
  });

  it('提问：挂着的时候直接发消息，问题按拒绝结束（记为用消息回答），消息随后插进回合；停止时取消', async () => {
    await start({ capabilities: { steer: true } });
    const { conversationId, session } = await begin('ask');
    const asked = session.requestApproval(QUESTION);
    await card(conversationId, asked);
    expect(await rpc().request('conversations.steer', { conversationId, text: 'Use 9:16, voice only', commandId: newId('cmd') })).toEqual({
      status: 'steered',
    });
    expect(await card(conversationId, asked)).toMatchObject({ status: 'declined', answeredByMessage: true });
    expect(session.responses).toEqual([{ approvalId: asked, decision: 'decline', message: expect.stringMatching(/replied with a message/) }]);
    expect(session.inputs.at(-1)).toBe('Use 9:16, voice only');

    const stopped = session.requestApproval(QUESTION);
    await card(conversationId, stopped);
    await rpc().request('agents.interrupt', { conversationId });
    expect((await card(conversationId, stopped)).status).toBe('cancelled');
    expect(session.responses.at(-1)).toEqual({ approvalId: stopped, decision: 'cancel' });
    await finish(conversationId, session);
  });

  // ---- 批准方案 ----

  const PLAN: ApprovalRequest = { kind: 'plan', plan: '# Trim the intro\n\n1. Cut the silence\n2. Add captions', reason: null, rule: null };

  function approvePlan(conversationId: Id, approvalId: string, accessMode?: AccessMode) {
    return rpc().request('agents.respondToApproval', { conversationId, approvalId, decision: 'accept', ...(accessMode ? { accessMode } : {}) });
  }

  it('方案：任何模式下都等用户、进统一列表；批准时先把会话切到选定的访问模式（记切换提示与合同修订），再答复 Driver', async () => {
    await start();
    for (const mode of ['fullAccess', 'plan'] as AgentMode[]) {
      const { conversationId, session } = await begin(mode);
      const asked = session.requestApproval(PLAN);
      expect(await card(conversationId, asked)).toMatchObject({ status: 'pending', mode });
      expect((await rpc().request('conversations.get', { conversationId })).conversation.activity).toBe('awaiting-approval');
      expect(runtime!.harness.approvals.pending()).toMatchObject([{ action: { kind: 'tool', name: 'plan', summary: 'Trim the intro' } }]);
      expect(session.responses).toEqual([]);

      // 只认 accept / decline；访问模式只跟着批准。
      expect((await rejection(respond(conversationId, asked, 'accept-for-session'))).code).toBe('invalid-request');
      const declineWithMode = rpc().request('agents.respondToApproval', { conversationId, approvalId: asked, decision: 'decline', accessMode: 'ask' });
      expect((await rejection(declineWithMode)).code).toBe('invalid-request');
      expect((await card(conversationId, asked)).status).toBe('pending');

      expect(await approvePlan(conversationId, asked, 'ask')).toEqual({ status: 'accepted' });
      // 选定的访问模式也交给 Driver：能在回合中途换原生权限设置的先换过去再放行。
      expect(session.responses).toEqual([{ approvalId: asked, decision: 'accept', accessMode: 'ask' }]);
      expect(await card(conversationId, asked)).toMatchObject({ status: 'accepted', decidedBy: 'user', implementMode: 'ask' });
      expect((await rpc().request('conversations.get', { conversationId })).conversation.accessMode).toBe('ask');
      expect(await items(conversationId)).toContainEqual(expect.objectContaining({ kind: 'notice', modeChange: { from: mode, to: 'ask' } }));
      await finish(conversationId, session);
    }
  });

  it('方案：不指定访问模式时按「自动接受修改」实施，本回合余下的修改就按新模式自动允许；别的审批不收访问模式', async () => {
    await start();
    const { conversationId, session } = await begin('plan');
    const edit: ApprovalRequest = { kind: 'file-change', reason: null, files: ['src/a.ts'], rule: null };
    const asked = session.requestApproval(PLAN);
    await card(conversationId, asked);
    expect(await approvePlan(conversationId, asked)).toEqual({ status: 'accepted' });
    expect(await card(conversationId, asked)).toMatchObject({ status: 'accepted', implementMode: 'autoAcceptEdits' });
    expect(session.responses.at(-1)).toEqual({ approvalId: asked, decision: 'accept', accessMode: 'autoAcceptEdits' });
    const edited = session.requestApproval(edit);
    expect(await card(conversationId, edited)).toMatchObject({ status: 'accepted', decidedBy: 'auto', mode: 'autoAcceptEdits' });

    const command = session.requestApproval({ kind: 'command', command: 'ls', cwd: null, reason: null });
    await card(conversationId, command);
    expect((await rejection(approvePlan(conversationId, command, 'ask'))).code).toBe('invalid-request');
    await finish(conversationId, session);
  });

  it('方案：「继续改方案」按拒绝结束、带说明，模式不变；挂着时发消息记为用消息回复并插进回合；停止时取消', async () => {
    await start({ capabilities: { steer: true } });
    const { conversationId, session } = await begin('plan');
    const declined = session.requestApproval(PLAN);
    await card(conversationId, declined);
    expect((await respond(conversationId, declined, 'decline')).status).toBe('declined');
    expect(session.responses.at(-1)).toEqual({ approvalId: declined, decision: 'decline', message: expect.stringMatching(/didn't approve the plan/) });
    expect(await card(conversationId, declined)).toMatchObject({ status: 'declined', decision: 'decline' });
    expect((await card(conversationId, declined)).implementMode).toBeUndefined();
    expect((await rpc().request('conversations.get', { conversationId })).conversation.accessMode).toBe('plan');
    expect(runtime!.harness.approvals.pending()).toEqual([]);

    const replied = session.requestApproval(PLAN);
    await card(conversationId, replied);
    const steered = await rpc().request('conversations.steer', { conversationId, text: 'Keep the intro music', commandId: newId('cmd') });
    expect(steered).toEqual({ status: 'steered' });
    expect(await card(conversationId, replied)).toMatchObject({ status: 'declined', answeredByMessage: true });
    expect(session.responses.at(-1)).toEqual({ approvalId: replied, decision: 'decline', message: expect.stringMatching(/instead of approving the plan/) });
    expect(session.inputs.at(-1)).toBe('Keep the intro music');

    const stopped = session.requestApproval(PLAN);
    await card(conversationId, stopped);
    await rpc().request('agents.interrupt', { conversationId });
    expect((await card(conversationId, stopped)).status).toBe('cancelled');
    expect(session.responses.at(-1)).toEqual({ approvalId: stopped, decision: 'cancel' });
    expect(runtime!.harness.approvals.pending()).toEqual([]);
    await finish(conversationId, session);
  });

  // ---- 附件 ----

  async function upload(bytes: Buffer = PNG, fileName = 'shot.png') {
    const { attachment, uploadUrl } = await rpc().request('attachments.prepare', { fileName, mimeType: 'image/png', size: bytes.length });
    expect(uploadUrl.startsWith(runtime!.discovery.endpoint.replace(/^ws:/, 'http:'))).toBe(true);
    const response = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: new Uint8Array(bytes) });
    expect(response.status).toBe(204);
    return attachment;
  }

  it('普通附件以文件上下文交给不支持图片的 Driver，保留附件预览定位',async()=>{
    await start({capabilities:{images:false}});const conversationId=await create('ask');
    const bytes=Buffer.from('name,count\ncover,3');
    const {attachment,uploadUrl}=await rpc().request('attachments.prepare',{fileName:'items.csv',mimeType:'text/csv',size:bytes.length});
    expect((await fetch(uploadUrl,{method:'PUT',headers:{'Content-Type':'text/csv'},body:new Uint8Array(bytes)})).status).toBe(204);
    const {session}=await send(conversationId,{attachments:[attachment.id]});
    expect(session.images).toHaveLength(0);expect(session.inputs[0]).toContain('file.csv');
    expect((await items(conversationId)).find(item=>item.kind==='user-message')).toMatchObject({attachments:[{kind:'file',fileName:'items.csv'}]});
  });

  it('附件：prepare → PUT → send，Driver 收到本地图片，时间线上的消息带着附件；steer 同样', async () => {
    await start({ capabilities: { images: true, steer: true } });
    const conversationId = await create('ask');
    const first = await upload();
    const { session } = await send(conversationId, { attachments: [first.id] });
    expect(session.images).toHaveLength(1);
    const [image] = session.images[0]!;
    expect(image!.mimeType).toBe('image/png');
    expect(path.dirname(image!.path)).toBe(path.join(dir!, 'attachments', first.id));
    expect(await fs.readFile(image!.path)).toEqual(PNG);
    const message = (await items(conversationId)).find((i) => i.kind === 'user-message');
    expect(message).toMatchObject({ attachments: [{ id: first.id, kind: 'image', fileName: 'shot.png', mimeType: 'image/png', size: PNG.length }] });

    const second = await upload(PNG, 'second.png');
    const steered = await rpc().request('conversations.steer', { conversationId, text: '再看这张', commandId: newId('cmd'), attachments: [second.id] });
    expect(steered.status).toBe('steered');
    expect(session.images[1]!.map((i) => path.basename(path.dirname(i.path)))).toEqual([second.id]);
    const messages = (await items(conversationId)).filter((i) => i.kind === 'user-message');
    expect(messages.at(-1)).toMatchObject({ text: '再看这张', attachments: [{ id: second.id }] });
    session.finish();
    await until(() => runtime!.harness.agentRun(conversationId).taskId === null);

    // 删除会话：它的图片一起删掉。
    await rpc().request('conversations.delete', { conversationId });
    await until(async () => !(await fs.stat(path.join(dir!, 'attachments', first.id)).catch(() => null)));
    expect(await fs.readdir(path.join(dir!, 'attachments'))).toEqual([]);
  });

  it('附件：media.resolve 按会话与附件 ID 给出只读句柄；别的会话、没发出去的、不认识的都是 not-found', async () => {
    await start({ capabilities: { images: true } });
    const conversationId = await create('ask');
    const sent = await upload(PNG, '截图 1.png');
    const { session } = await send(conversationId, { attachments: [sent.id] });

    const handle = await rpc().request('media.resolve', { conversationId, attachmentId: sent.id });
    // 显示用的是用户给的文件名，不是磁盘上的 image.png；地址里不带本机路径。
    expect(handle).toMatchObject({ mimeType: 'image/png', size: PNG.length, fileName: '截图 1.png' });
    expect(handle.url).not.toContain(dir!);
    const response = await fetch(handle.url);
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PNG);

    // 附件不属于这条会话：别的会话拿同一个 ID 也取不到。
    const other = await create('ask');
    expect((await rejection(rpc().request('media.resolve', { conversationId: other, attachmentId: sent.id }))).code).toBe('not-found');
    // 传完但还没发出去的：不在任何消息里，取不到。
    const unsent = await upload(PNG, 'unsent.png');
    expect((await rejection(rpc().request('media.resolve', { conversationId, attachmentId: unsent.id }))).code).toBe('not-found');
    // 不认识的 ID、不存在的会话。
    expect((await rejection(rpc().request('media.resolve', { conversationId, attachmentId: 'att_nope' }))).code).toBe('not-found');
    expect((await rejection(rpc().request('media.resolve', { conversationId: 'conv_nope', attachmentId: sent.id }))).code).toBe('not-found');
    // 附件定位不和文件定位混用：多带 path 的按入站校验拒绝。
    const mixed = await rejection(rpc().request('media.resolve', { conversationId, attachmentId: sent.id, path: 'x' } as never));
    expect(mixed.code).toBe('invalid-request');
    await finish(conversationId, session);
  });

  it('附件：太大、格式不对、没上传完、不认识、Agent 不支持图片时如实拒绝，不悄悄丢图', async () => {
    await start();
    const tooBig = await rejection(rpc().request('attachments.prepare', { fileName: 'a.png', mimeType: 'image/png', size: 64 * 1024 * 1024 }));
    expect(tooBig.code).toBe('invalid-request');
    const svg = await rejection(rpc().request('attachments.prepare', { fileName: 'a.svg', mimeType: 'image/svg+xml', size: 10 }));
    expect(svg.code).toBe('invalid-request');

    const conversationId = await create('ask');
    const { attachment } = await rpc().request('attachments.prepare', { fileName: 'a.png', mimeType: 'image/png', size: PNG.length });
    const notUploaded = await rejection(rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), attachments: [attachment.id] }));
    // 这个 Agent 不支持图片：先于「没上传完」报出来。
    expect(notUploaded.code).toBe('invalid-request');
    expect(notUploaded.message).toContain('不支持图片');
    const uploaded = await upload();
    expect((await rejection(rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), attachments: [uploaded.id] }))).message).toContain('不支持图片');
    // 被拒绝的发送没有建任务。
    expect(runtime!.harness.agentRun(conversationId).taskId).toBeNull();
    expect((await items(conversationId)).filter((i) => i.kind === 'user-message')).toHaveLength(0);
  });

  it('附件：支持图片的 Agent 上，没上传完与不认识的附件分别报错', async () => {
    await start({ capabilities: { images: true } });
    const conversationId = await create('ask');
    const { attachment } = await rpc().request('attachments.prepare', { fileName: 'a.png', mimeType: 'image/png', size: PNG.length });
    const pending = await rejection(rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), attachments: [attachment.id] }));
    expect(pending.code).toBe('invalid-request');
    expect(pending.message).toContain('还没有上传完');
    const unknown = await rejection(
      rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), attachments: ['att_00000000000000000000000000000000'] }),
    );
    expect(unknown.code).toBe('not-found');
    const twice = await upload();
    const duplicate = await rejection(rpc().request('conversations.send', { conversationId, text: 'go', commandId: newId('cmd'), attachments: [twice.id, twice.id] }));
    expect(duplicate.code).toBe('invalid-request');
    expect(runtime!.harness.agentRun(conversationId).taskId).toBeNull();
  });

  // ---- 模型与强度 ----

  it('模型与强度按模型表校验：新建、修改与默认值；只换模型时不适用的强度回到默认', async () => {
    await start({ models: MODELS });
    const base = { projectId: project.id };
    expect((await rejection(rpc().request('conversations.create', { ...base, model: 'nope' }))).code).toBe('invalid-request');
    expect((await rejection(rpc().request('conversations.create', { ...base, model: 'model-a', effort: 'max' }))).code).toBe('invalid-request');
    expect((await rejection(rpc().request('conversations.create', { ...base, model: 'model-b', effort: 'low' }))).message).toContain('不分推理强度');
    // 不给模型：强度按新会话用的模型（推荐模型，这里是 Agent 标的默认）查。
    expect((await rpc().request('conversations.create', { ...base, effort: 'high' })).conversation).toMatchObject({ effort: 'high' });
    expect((await rejection(rpc().request('conversations.create', { ...base, effort: 'max' }))).code).toBe('invalid-request');

    const { conversation } = await rpc().request('conversations.create', { ...base, model: 'model-a', effort: 'high' });
    expect(conversation).toMatchObject({ model: 'model-a', effort: 'high' });
    const switched = await rpc().request('conversations.update', { conversationId: conversation.id, model: 'model-b' });
    expect(switched.conversation).toMatchObject({ model: 'model-b', effort: null });
    expect((await rejection(rpc().request('conversations.update', { conversationId: conversation.id, effort: 'high' }))).code).toBe('invalid-request');
    expect((await rejection(rpc().request('conversations.update', { conversationId: conversation.id, model: 'nope' }))).code).toBe('invalid-request');

    // 默认模型与强度。
    expect((await rejection(rpc().request('agents.configure', { driverId: 'codex', defaultModel: 'nope' }))).code).toBe('invalid-request');
    expect((await rejection(rpc().request('agents.configure', { driverId: 'codex', defaultModel: 'model-a', defaultEffort: 'max' }))).code).toBe('invalid-request');
    await rpc().request('agents.configure', { driverId: 'codex', defaultModel: 'model-a', defaultEffort: 'high' });
    expect((await rpc().request('conversations.create', { ...base, driverId: 'codex' })).conversation).toMatchObject({ model: 'model-a', effort: 'high' });
    // 只换默认模型：旧的强度不适用，回到模型默认。
    const view = await rpc().request('agents.configure', { driverId: 'codex', defaultModel: 'model-b' });
    expect(view.preferences.drivers.codex).toMatchObject({ defaultModel: 'model-b', defaultEffort: null });
  });

  it('模型表为空（Agent 没报模型）时不校验', async () => {
    await start();
    const { conversation } = await rpc().request('conversations.create', { projectId: project.id, model: 'anything', effort: 'whatever' });
    expect(conversation).toMatchObject({ model: 'anything', effort: 'whatever' });
  });

  // ---- 失败原因 ----

  it('失败原因（errorCode）透传到任务卡片：回合结束带的、之前的 session.error 带的、进程退出', async () => {
    await start();
    const taskCard = async (conversationId: Id, taskId: Id) =>
      until(async () => (await items(conversationId)).find((i) => i.kind === 'task' && i.id === taskId && i.status !== 'running'));

    const a = await begin('ask');
    a.session.finish('failed', 'AGENT_MODEL_UNAVAILABLE');
    expect(await taskCard(a.conversationId, a.taskId)).toMatchObject({ status: 'failed', errorCode: 'AGENT_MODEL_UNAVAILABLE' });

    const b = await begin('ask');
    b.session.emit({ type: 'session.error', turnId: b.session.turnId, message: '登录过期', willRetry: false, code: 'AGENT_AUTH_REQUIRED' });
    b.session.finish('failed');
    expect(await taskCard(b.conversationId, b.taskId)).toMatchObject({ status: 'failed', errorCode: 'AGENT_AUTH_REQUIRED' });

    const c = await begin('ask');
    c.session.emit({ type: 'session.exited', error: 'boom' });
    expect(await taskCard(c.conversationId, c.taskId)).toMatchObject({ status: 'failed', errorCode: 'AGENT_EXITED' });

    // 成功的回合不带失败原因，即使中途有过可以重试的错误。
    const d = await begin('ask');
    d.session.emit({ type: 'session.error', turnId: d.session.turnId, message: '限流，稍后重试', willRetry: true, code: 'AGENT_RATE_LIMITED' });
    d.session.finish('completed');
    const done = await taskCard(d.conversationId, d.taskId);
    expect(done).toMatchObject({ status: 'completed' });
    expect(done.kind === 'task' && (done.errorCode ?? null)).toBeNull();
  });
});
