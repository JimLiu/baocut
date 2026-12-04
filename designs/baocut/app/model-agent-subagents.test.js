const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-agent-subagents.js');
const S = global.window.BC_AGENT_SUBAGENTS;

const fmt = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const toolStep = (m) => ({label: m.kind === 'read' ? '读取文件' : '运行命令', summary: m.summary || m.cmd || ''});

const research = {id: 'm3', role: 'tool', info: {type: 'subAgent', agentType: 'general-purpose', description: '调研风扇车'}, status: 'done', took: '1:42',
  agent: {state: 'done', took: '1:42', prompt: '查资料', result: '三条要点'},
  substeps: [
    {id: 'a', role: 'assistant', text: '先找原始资料。'},
    {id: 'b', kind: 'read', summary: 'notes.md', status: 'done'},
    {id: 'c', role: 'tool', kind: 'command', cmd: 'rg fan', status: 'done'},
  ]};
const build = {id: 'm6', role: 'tool', info: {type: 'subAgent', agentType: 'general-purpose', description: '构建 G1 打样镜头'}, status: 'done', took: '0.4s',
  out: '已在后台启动', agent: {background: true, state: 'run', elapsedMs: 192000, prompt: '构建 SC01–SC04'},
  substeps: [{id: 'x', role: 'tool', kind: 'command', cmd: 'npx remotion still sc01', status: 'done'}, {id: 'y', role: 'assistant', text: '**第 2 帧** 字幕溢出，改字号。\n细节'}]};
const failed = {id: 'm7', role: 'tool', info: {type: 'subAgent', description: '核对数字出处'}, status: 'done', took: '0.3s',
  agent: {background: true, state: 'failed', took: '0:51', error: '有 2 条找不到出处'}, substeps: []};

test('state：跟子智能体本身走；没有 agent 时按那一步的状态', () => {
  assert.equal(S.state(build), 'run'); // 交出它的调用已经完成，子智能体还在跑
  assert.equal(S.state(failed), 'failed');
  assert.equal(S.state({role: 'tool', info: {type: 'subAgent'}, status: 'run'}), 'run');
  assert.equal(S.state({role: 'tool', info: {type: 'subAgent'}, status: 'fail'}), 'failed');
  assert.equal(S.state({role: 'tool', info: {type: 'subAgent'}, status: 'done'}), 'done');
});

test('steps 只数工具步骤；transcript 带上它说的话，旧数据的步骤补成 tool', () => {
  assert.equal(S.steps(research).length, 2);
  assert.deepEqual(S.transcript(research).map((x) => x.role), ['assistant', 'tool', 'tool']);
});

test('meta：类型、后台、步数、用时；后台的不写启动那一下的用时，在跑时用已用时间', () => {
  assert.deepEqual(S.meta(research, null, fmt), ['general-purpose', '2 步', '1:42']);
  assert.deepEqual(S.meta(build, 192000, fmt), ['general-purpose', '后台', '1 步', '3:12']);
  assert.deepEqual(S.meta(failed, null, fmt), ['后台', '0:51']);
  // 没有 agent 的旧数据：和以前一样写那一步的用时
  assert.deepEqual(S.meta({role: 'tool', info: {type: 'subAgent', agentType: 'Explore'}, status: 'done', took: '14s', substeps: [{id: 1}]}, null, fmt),
    ['Explore', '1 步', '14s']);
});

test('elapsedMs：在跑的按开始时刻算，结束的或没有开始时刻的不算', () => {
  const now = 1_000_000;
  assert.equal(S.elapsedMs({...build, agent: {...build.agent, startedAt: now - 192000}}, now), 192000);
  assert.equal(S.elapsedMs(build, now), null);
  assert.equal(S.elapsedMs({...failed, agent: {...failed.agent, startedAt: now - 5000}}, now), null);
});

test('current：在跑时写最后一步或它最后一句话的第一行；结束了不写', () => {
  assert.equal(S.current(build, toolStep), '第 2 帧 字幕溢出，改字号。');
  assert.equal(S.current({...build, substeps: [build.substeps[0]]}, toolStep), '运行命令 · npx remotion still sc01');
  assert.equal(S.current({...build, substeps: []}, toolStep), '刚开始');
  assert.equal(S.current(research, toolStep), '');
});

test('dockLine：在跑写此刻在做的，失败写原因，结束写结论第一行', () => {
  assert.equal(S.dockLine(build, toolStep), '第 2 帧 字幕溢出，改字号。');
  assert.equal(S.dockLine(failed, toolStep), '有 2 条找不到出处');
  assert.equal(S.dockLine(research, toolStep), '三条要点');
  assert.equal(S.dockLine({...research, agent: {state: 'done'}}, toolStep), '已完成');
  assert.equal(S.dockLine({...research, agent: {state: 'stopped'}}, toolStep), '已停止');
  assert.equal(S.timeLabel(research, null, fmt), '1:42');
  assert.equal(S.timeLabel(build, null, fmt), null);
});

test('dockRows：在跑的，加上最近这一轮派出的', () => {
  const sess = {messages: [
    {id: 'u1', role: 'user'}, research, build,
    {id: 'u2', role: 'user'}, failed,
  ]};
  assert.deepEqual(S.dockRows(sess).map((m) => m.id), ['m6', 'm7']);
  assert.deepEqual(S.dockRows({messages: [{id: 'u1', role: 'user'}, research]}).map((m) => m.id), ['m3']);
  assert.deepEqual(S.dockRows({messages: [{id: 'u1', role: 'user'}, research, {id: 'u2', role: 'user'}]}), []);
  assert.deepEqual(S.dockRows(null), []);
});

test('line：在跑的个数（只有一个时带上它的事）、失败的个数；都结束时的说法', () => {
  assert.equal(S.line([build]), '1 个在运行 · 构建 G1 打样镜头');
  assert.equal(S.line([build, failed, research]), '1 个在运行、1 个失败 · 构建 G1 打样镜头');
  assert.equal(S.line([build, {...build, id: 'z'}]), '2 个在运行');
  assert.equal(S.line([research, failed]), '1 个已结束、1 个失败');
  assert.equal(S.line([failed]), '1 个失败');
  assert.equal(S.line([research]), '已完成');
  assert.equal(S.line([research, research]), '2 个都已结束');
  assert.equal(S.line([]), '');
});

test('paneMessages：交给它的话在最前，结束后结论放在最后（已是最后一句时不重复）', () => {
  const rows = S.paneMessages(research);
  assert.deepEqual(rows.map((r) => r.role), ['user', 'assistant', 'tool', 'tool', 'assistant']);
  assert.equal(rows[0].text, '查资料');
  assert.equal(rows.at(-1).text, '三条要点');
  assert.ok(rows.every((r) => r.id.startsWith('m3/')));
  assert.equal(S.paneMessages({...research, substeps: [{id: 'a', role: 'assistant', text: '三条要点'}]}).length, 2);
  // 在跑的不放结论
  assert.equal(S.paneMessages(build).at(-1).role, 'assistant');
  assert.equal(S.paneMessages(build).length, 3);
});

test('tokensLabel、statusLine、tabTitle', () => {
  assert.equal(S.tokensLabel(31200), '3.1 万 tokens');
  assert.equal(S.tokensLabel(120000), '12 万 tokens');
  assert.equal(S.tokensLabel(8400), '8,400 tokens');
  assert.equal(S.tokensLabel(0), null);
  assert.equal(S.statusLine(build), '在后台运行');
  assert.equal(S.statusLine(failed), '失败 · 有 2 条找不到出处');
  assert.equal(S.statusLine(research), '已完成');
  const sess = {messages: [research]};
  assert.equal(S.tabTitle(sess, 'm3'), '调研风扇车');
  assert.equal(S.tabTitle(sess, 'nope'), '子智能体');
});
