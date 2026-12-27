const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
global.window = {};
require('./model-home-workspace.js');
require('./model-agent-setup.js');
require('./model-bot.js');
require('./model-bots.js');
require('./model-bot-sim.js');
require('./model-bot-demo.js');
const {BC_BOT: B, BC_BOTS: S, BC_BOT_DEMO: D} = global.window;

const NOW = Date.parse('2026-12-27T12:00:00Z');
const EFFORTS = [{k: 'low', label: '低'}, {k: 'mid', label: '中'}, {k: 'high', label: '高'}];
const claude = {id: 'claude', name: 'Claude Code', enabled: true, found: true, dflt: true, models: [{id: 'sonnet', name: 'Sonnet 5.6', dflt: true}, {id: 'opus', name: 'Opus 5.6'}, {id: 'haiku', name: 'Haiku 5.5'}]};
const codex = {id: 'codex', name: 'Codex', enabled: true, found: true, models: [{id: 'gpt', name: 'GPT', dflt: true}]};
const env = patch => ({harnesses: [claude, codex], harnessPref: 'claude', agentModels: {}, efforts: EFFORTS, defaultEffort: 'mid', ...patch});
const custom = (driverId, model, effort) => ({kind: 'custom', driverId, model, effort});
const DEFAULTS = S.DEFAULT_AGENTS;

test('内置定义：恰好一个默认 bot，起手提示最多三句，说明不超上限，图标、颜色与技能都认得，不写模型', () => {
  assert.deepEqual(S.DEFINITIONS.map(d => d.id), ['general', 'subtitle-translate', 'video-edit', 'short-clips', 'video-maker', 'meeting-notes', 'screen-recording']);
  assert.deepEqual(S.DEFINITIONS.filter(d => d.isDefault).map(d => d.id), ['general']);
  assert.deepEqual(S.DEFAULT_ENABLED, ['subtitle-translate', 'video-edit']);
  for (const d of S.DEFINITIONS) {
    assert.ok(d.starters.length >= 1 && d.starters.length <= 3, d.id);
    assert.ok(d.instructions.length > 40 && d.instructions.length <= S.INSTRUCTIONS_MAX, d.id);
    assert.ok(d.icon === 'Layers' || B.CHANNEL_ICONS.includes(d.icon), d.id);
    assert.ok(d.color === null || B.CHANNEL_COLORS.includes(d.color), d.id);
    d.skills.forEach(k => assert.ok(S.SKILL_LABEL[k], k));
    ['agents', 'model', 'driverId', 'effort'].forEach(k => assert.ok(!(k in d), `${d.id}.${k}`));
    assert.match(d.instructions, /导出|发布/, `${d.id} 要写明导不导出`);
  }
  assert.ok(!/转给|交给别的 bot/.test(S.definition('general').instructions.replace('不要让用户去找别的 bot', '')));
});

test('说明原文与设计稿附录 A 逐字一致', () => {
  const doc = fs.readFileSync(path.join(__dirname, '../../../docs/design/bots/bots-design.md'), 'utf8');
  for (const d of S.DEFINITIONS) assert.ok(doc.includes('```text\n' + d.instructions + '\n```'), d.id);
});

test('列表：默认 bot 总在第一个，再是固定的、内置的按 order、自己建的按建立时间；归档的与没启用的不列', () => {
  const demo = D.demo(NOW);
  assert.deepEqual(S.list(demo).map(r => r.name), ['通用助手', '每周讲解', '字幕翻译', '视频剪辑', '长视频切短片']);
  assert.deepEqual(S.list(D.fresh()).map(r => r.key), ['def:general', 'def:subtitle-translate', 'def:video-edit']);
  assert.deepEqual(S.list({...D.fresh(), enabled: undefined}).map(r => r.id), ['general', 'subtitle-translate', 'video-edit'], '没存过就用默认启用的');
  assert.deepEqual(S.list({...D.fresh(), enabled: []}).map(r => r.id), ['general'], '默认 bot 删不掉');
  assert.deepEqual(S.list({...D.fresh(), enabled: ['screen-recording', 'video-edit']}).map(r => r.id), ['general', 'video-edit', 'screen-recording']);
  const archived = S.list({...demo, channels: demo.channels.map(c => (c.id === 'chan_shorts' ? {...c, archived: true} : c))});
  assert.ok(!archived.some(r => r.definitionId === 'short-clips'), '归档的内置 bot 不由定义补一行');
});

test('「添加 bot」的内置目录：不列默认 bot；启用了、归档了、没启用各是一种，建过记录的带上它', () => {
  const states = s => Object.fromEntries(S.catalog(s).map(c => [c.def.id, c.state]));
  assert.deepEqual(states(D.fresh()), {'subtitle-translate': 'on', 'video-edit': 'on', 'short-clips': 'off', 'video-maker': 'off', 'meeting-notes': 'off', 'screen-recording': 'off'});
  const demo = D.demo(NOW);
  assert.equal(S.catalog(demo).find(c => c.def.id === 'short-clips').channel.id, 'chan_shorts');
  const archived = {...demo, channels: demo.channels.map(c => (c.id === 'chan_shorts' ? {...c, archived: true} : c))};
  assert.equal(states(archived)['short-clips'], 'archived');
  const on = id => S.isEnabled(S.definition(id), demo);
  assert.deepEqual(['general', 'short-clips', 'meeting-notes'].map(on), [true, true, false]);
  assert.ok(S.isEnabled(S.definition('general'), {...D.fresh(), enabled: []}));
  assert.ok(S.isEnabled(S.definition('short-clips'), archived), '归档的恢复后就能用，不算没启用');
});

test('行尾标记：等你处理 > 进行中 > 有新结果；停下的任务也算等你处理', () => {
  const marks = Object.fromEntries(S.list(D.demo(NOW)).map(r => [r.name, r.mark]));
  assert.deepEqual(marks, {通用助手: 'waiting', 每周讲解: 'waiting', 字幕翻译: 'working', 视频剪辑: 'waiting', 长视频切短片: 'fresh'});
  assert.equal(S.rowMark({needsYou: 1, working: true, fresh: true}), 'waiting');
  Object.keys(S.MARK_LABEL).forEach(k => assert.ok(S.MARK_LABEL[k]));
});

test('行菜单：默认 bot 不能固定、归档、删除；启用了没用过的内置 bot 也能删除；有作品项目才有「打开作品项目」', () => {
  const rows = Object.fromEntries(S.list(D.demo(NOW)).map(r => [r.name, S.menuFor(r).flat()]));
  assert.deepEqual(rows.通用助手, ['open', 'rename', 'settings']);
  assert.deepEqual(rows.字幕翻译, ['open', 'pin', 'rename', 'project', 'settings', 'archive', 'delete']);
  assert.ok(!rows.每周讲解.includes('project'));
  assert.deepEqual(S.menuFor(S.list(D.fresh())[1]).flat(), ['open', 'pin', 'settings', 'delete']);
  assert.deepEqual(S.menuFor(S.list(D.fresh())[0]).flat(), ['open', 'settings']);
});

test('路由：没带 id 是默认 bot；没用过的内置 bot 只有定义，用过后换成它的频道', () => {
  const demo = D.demo(NOW);
  assert.equal(S.resolveRoute({r: 'bot'}, demo).channel.id, 'chan_main');
  assert.equal(S.resolveRoute({r: 'bot'}, D.fresh()).channel, null);
  assert.equal(S.resolveRoute({r: 'bot'}, D.fresh()).def.id, 'general');
  assert.deepEqual([S.resolveRoute({r: 'bot', def: 'video-maker'}, demo)].map(x => [x.channel, x.def.id]), [[null, 'video-maker']]);
  assert.equal(S.resolveRoute({r: 'bot', def: 'subtitle-translate'}, demo).channel.id, 'chan_subtitle');
  assert.deepEqual(S.resolveRoute({r: 'bot', def: 'nope'}, demo), {channel: null, def: null});
  assert.deepEqual(S.resolveRoute({r: 'bot', id: 'nope'}, demo), {channel: null, def: null});
  assert.equal(S.resolveRoute({r: 'bot', id: 'chan_weekly'}, demo).def, null);
});

test('「项目」段不列 bot 自己建的作品项目，用户自己的照列', () => {
  assert.deepEqual([...S.hiddenProjectIds([{id: 'd6'}, ...D.dirs])], ['dbot-subtitle']);
});

test('从内置建出来：默认 bot 的本体是主频道；改过的字段记下来，恢复后就不算改过', () => {
  const def = S.definition('video-edit');
  const c = S.channelFromDefinition(def, {id: 'x', now: NOW});
  assert.deepEqual([c.id, c.kind, c.definition.customized, c.projectId], ['x', 'custom', [], null]);
  assert.deepEqual(S.customizedFields(def, c), []);
  const edited = {...c, name: '我的剪辑', purpose: ''};
  assert.deepEqual(S.customizedFields(def, edited), ['name', 'purpose']);
  assert.deepEqual(S.customizedFields(def, S.restoreField(def, 'purpose', edited)), ['name']);
  const main = S.channelFromDefinition(S.definition('general'), {id: 'x', now: NOW});
  assert.deepEqual([main.id, main.kind], ['chan_main', 'main']);
  assert.deepEqual(S.customizedFields(S.definition('general'), main), []);
});

test('默认 Agent（§4.5）：没指定或指定的停用了就换一个就绪的；指定的没装没登录就停下；一个都没有也停下', () => {
  assert.equal(S.defaultHarness(env()).harness.id, 'claude');
  assert.equal(S.defaultHarness(env({harnessPref: null})).harness.id, 'claude');
  assert.equal(S.defaultHarness(env({harnesses: [{...claude, enabled: false}, codex]})).harness.id, 'codex');
  assert.equal(S.defaultHarness(env({harnesses: [{...claude, found: false}, codex]})).problem.kind, 'missing');
  assert.deepEqual(S.defaultHarness(env({harnessPref: null, harnesses: [{...claude, enabled: false}]})).problem, {kind: 'none'});
});

test('一份设置解成什么：默认模型不在表里换推荐的，单独指定的不替换', () => {
  const picked = S.resolveChoice({kind: 'default'}, env({agentModels: {claude: 'opus'}}));
  assert.deepEqual([picked.modelName, picked.substituted, picked.problem], ['Opus 5.6', null, null]);
  const swapped = S.resolveChoice({kind: 'default'}, env({agentModels: {claude: 'retired'}}));
  assert.deepEqual([swapped.modelName, swapped.substituted], ['Sonnet 5.6', 'retired']);
  const own = S.resolveChoice(custom('claude', 'retired', 'high'), env());
  assert.equal(own.problem.kind, 'model');
  assert.equal(S.problemText(own.problem), 'Claude Code 里没有模型「retired」');
  assert.equal(S.problemText(S.resolveChoice(custom('codex', null, 'low'), env({harnesses: [claude, {...codex, found: false}]})).problem), 'Codex 没有安装');
  assert.equal(S.describeChoice(S.resolveChoice(custom('claude', 'haiku', 'low'), env())), 'Claude Code · Haiku 5.5 · 低');
});

test('页头的模型标签与开场页那一行', () => {
  const both = S.resolveAgents(DEFAULTS, env());
  assert.equal(S.modelTag(both), '默认模型');
  assert.equal(S.modelLine(both), '协调者和任务都用你的默认模型：Claude Code · Sonnet 5.6 · 中。可以给这个 bot 单独换。');
  const two = S.resolveAgents({coordinator: custom('claude', 'haiku', 'low'), threads: custom('claude', 'opus', 'high')}, env());
  assert.equal(S.modelTag(two), 'Haiku 5.5 / Opus 5.6');
  assert.equal(S.modelLine(two), '协调者用 Claude Code · Haiku 5.5 · 低；任务用 Claude Code · Opus 5.6 · 高。');
  assert.equal(S.modelTag(S.resolveAgents({coordinator: {kind: 'default'}, threads: custom('claude', 'opus', 'high')}, env())), '默认 / Opus 5.6');
  assert.equal(S.modelTag(S.resolveAgents({coordinator: custom('claude', 'opus', 'low'), threads: custom('claude', 'opus', 'high')}, env())), 'Opus 5.6');
  assert.equal(S.modelLine(S.resolveAgents(DEFAULTS, env({harnesses: []}))), null);
});

test('输出语言：没选过跟随界面语言，选过用选的', () => {
  const native = c => ({'zh-Hans': '简体中文', ja: '日本語'})[c];
  assert.deepEqual(S.outputLanguage(null, 'zh-Hans', native), {code: 'zh-Hans', follows: true, label: '简体中文'});
  assert.deepEqual(S.outputLanguage({settings: {outputLanguage: 'ja'}}, 'zh-Hans', native), {code: 'ja', follows: false, label: '日本語'});
});

test('准备项：全部就绪就没有要显示的；自己建的 bot 只查 Agent 与两个目录；两份缺同一个 Agent 只说一次', () => {
  const agents = S.resolveAgents(DEFAULTS, env());
  const ready = {'link-download': 'ready', transcription: 'ready', speech: 'ready', 'image-generation': 'ready', 'screen-recording': 'ready'};
  for (const d of S.DEFINITIONS) assert.deepEqual(S.unready(S.readiness(d, {agents, setup: ready})), [], d.id);
  const maker = S.unready(S.readiness(S.definition('video-maker'), {agents, setup: {speech: 'paid'}}));
  assert.deepEqual(maker.map(i => [i.kind, i.state, !!i.action]), [['speech', 'paid', false], ['image-generation', 'missing', true]]);
  assert.deepEqual(S.readiness(null, {agents}).map(i => i.kind), ['coordinator-agent', 'thread-agent', 'save-directory', 'projects-directory']);
  const none = S.unready(S.readiness(null, {agents: S.resolveAgents(DEFAULTS, env({harnessPref: null, harnesses: []})), saveDirMissing: true}));
  assert.deepEqual(none.map(i => i.kind), ['coordinator-agent', 'save-directory']);
  assert.equal(none[0].detail, '还没有可用的 Agent');
});

test('演示数据：状态、产物、线程引用与 Agent 都对得上', () => {
  const d = D.demo(NOW);
  const ids = new Set(d.channels.map(c => c.id));
  for (const i of d.items) {
    assert.ok(ids.has(i.channelId), i.id);
    assert.ok(B.STATUS[B.statusKey(i)], i.id);
    for (const o of i.outputs) assert.ok(o.kind === 'video' ? o.project : o.kind === 'file' ? o.path : o.body || o.images || o.cues, o.label);
    for (const m of i.thread) for (const n of m.outputs || []) assert.ok(i.outputs[n], `${i.id} → ${n}`);
  }
  for (const list of Object.values(d.timelines)) for (const t of list) if (t.workItemId) assert.ok(d.items.some(i => i.id === t.workItemId), t.workItemId);
  for (const c of d.channels) if (c.definition) assert.deepEqual(S.customizedFields(S.definition(c.definition.id), c), c.definition.customized, c.id);
  assert.ok(d.memories.chan_main && d.memories.user);
  assert.ok(D.isFresh('?bots=new') && !D.isFresh('?bots=newer') && !D.isFresh(''));
});

test('对话头「更多」：不重复设置与打开；默认 bot 不能归档删除；归档的能恢复', () => {
  const row = channel => S.rowOf({channel, def: null, items: []});
  const keys = r => S.headMenuFor(r).flat();
  assert.deepEqual(keys(row({id: 'c1', kind: 'custom', name: 'x', projectId: 'p'})), ['pin', 'rename', 'memory', 'schedule', 'project', 'archive', 'delete']);
  assert.deepEqual(keys(row({id: S.MAIN_CHANNEL, kind: 'main', name: 'x', projectId: null})), ['rename', 'memory', 'schedule']);
  assert.deepEqual(keys(row({id: 'c1', kind: 'custom', name: 'x', projectId: null, archived: true})), ['memory', 'restore', 'delete']);
  assert.deepEqual(keys(S.rowOf({channel: null, def: S.definition('video-edit')})), ['pin', 'delete']);
  assert.deepEqual(keys(S.rowOf({channel: null, def: S.definition(S.DEFAULT_DEFINITION)})), []);
});
