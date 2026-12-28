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
  assert.deepEqual(S.list(demo).map(r => r.name), ['通用助手', '每周讲解', '字幕翻译', '视频剪辑', '长视频切短片', '会议纪要']);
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
  assert.deepEqual(['general', 'short-clips', 'screen-recording'].map(on), [true, true, false]);
  assert.ok(S.isEnabled(S.definition('general'), {...D.fresh(), enabled: []}));
  assert.ok(S.isEnabled(S.definition('short-clips'), archived), '归档的恢复后就能用，不算没启用');
});

test('行尾标记：等你处理 > 进行中 > 有新结果；停下的任务也算等你处理', () => {
  const marks = Object.fromEntries(S.list(D.demo(NOW)).map(r => [r.name, r.mark]));
  assert.deepEqual(marks, {通用助手: 'waiting', 每周讲解: 'waiting', 字幕翻译: 'working', 视频剪辑: 'waiting', 长视频切短片: 'fresh', 会议纪要: 'waiting'});
  assert.equal(S.rowMark({needsYou: 0, working: false, fresh: false}), null);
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

test('开场页说用哪个模型的那一行', () => {
  const both = S.resolveAgents(DEFAULTS, env());
  assert.equal(S.modelLine(both), '协调者和任务都用你的默认模型：Claude Code · Sonnet 5.6 · 中。想给这个 bot 单独换，点输入框里的模型。');
  const two = S.resolveAgents({coordinator: custom('claude', 'haiku', 'low'), threads: custom('claude', 'opus', 'high')}, env());
  assert.equal(S.modelLine(two), '协调者用 Claude Code · Haiku 5.5 · 低；任务用 Claude Code · Opus 5.6 · 高。');
  assert.equal(S.modelLine(S.resolveAgents(DEFAULTS, env({harnesses: []}))), null);
  const one = S.resolveAgents({coordinator: custom('claude', 'opus', 'high'), threads: custom('claude', 'opus', 'high')}, env());
  assert.equal(S.modelLine(one), '协调者和任务都用 Claude Code · Opus 5.6 · 高。');
});

test('在输入框里选模型：主会话只换协调者，「添加 bot」页两份一起定；没碰的那份不动', () => {
  const BOTH = ['coordinator', 'threads'];
  const opus = {harness: 'claude', model: 'opus'};
  assert.deepEqual(S.pickAgents(null, BOTH, opus, env()), {coordinator: custom('claude', 'opus', 'mid'), threads: custom('claude', 'opus', 'mid')});
  assert.deepEqual(S.pickAgents(null, ['coordinator'], opus, env()), {coordinator: custom('claude', 'opus', 'mid'), threads: {kind: 'default'}});
  const two = {coordinator: custom('claude', 'haiku', 'low'), threads: custom('claude', 'opus', 'high')};
  assert.deepEqual(S.pickAgents(two, ['coordinator'], {harness: 'codex', model: 'gpt'}, env()), {coordinator: custom('codex', 'gpt', 'low'), threads: two.threads}, '换 Agent 沿用原来的强度');
  assert.deepEqual(S.pickAgents(two, ['coordinator'], {effort: 'mid'}, env()), {coordinator: custom('claude', 'haiku', 'mid'), threads: two.threads}, '只改强度，模型不动');
  assert.deepEqual(S.pickAgents(two, ['coordinator'], null, env()), {coordinator: {kind: 'default'}, threads: two.threads});
  assert.deepEqual(S.pickAgents(null, BOTH, {effort: 'high'}, env({harnessPref: null, harnesses: []})), DEFAULTS, '一个 Agent 都没有时只改强度不算数');
  assert.ok(S.followsDefault(null) && S.followsDefault(DEFAULTS) && !S.followsDefault(two));
  const same = agents => S.sameAgents(S.resolveAgents(agents, env()));
  assert.deepEqual([same(DEFAULTS), same(two), same({coordinator: {kind: 'default'}, threads: custom('claude', 'sonnet', 'mid')})], [true, false, false], '跟随默认与指定了同一个模型不算一样');
});

const brief = r => [r.harness && r.harness.id, r.model, r.effort, r.problem && r.problem.kind];
const task = patch => ({id: 'wi', owner: 'agent', status: 'active', active: {state: 'working'}, ...patch});

test('任务用什么：开工前跟着 bot，开工后定住，单独换过的用自己的', () => {
  const agents = {coordinator: {kind: 'default'}, threads: custom('claude', 'opus', 'high')};
  assert.deepEqual(brief(S.resolveTask(task(), agents, env())), ['claude', 'opus', 'high', null]);
  const started = task({started: {driverId: 'claude', model: 'haiku', effort: 'low'}});
  assert.deepEqual(brief(S.resolveTask(started, agents, env())), ['claude', 'haiku', 'low', null], 'bot 后来改了，已经开的不变');
  assert.deepEqual([S.followsBot(task(), agents, env()), S.followsBot(started, agents, env())], [true, false]);
  // 只覆盖 Agent：不带原来的模型与强度
  assert.deepEqual(brief(S.resolveTask({...started, overrides: {driverId: 'codex'}}, agents, env())), ['codex', null, 'mid', null]);
  // 只覆盖强度或模型：其余沿用开工时的；还没开工就沿用 bot 的
  assert.deepEqual(brief(S.resolveTask({...started, overrides: {effort: 'high'}}, agents, env())), ['claude', 'haiku', 'high', null]);
  assert.deepEqual(brief(S.resolveTask(task({overrides: {effort: 'low'}}), agents, env())), ['claude', 'opus', 'low', null]);
  assert.deepEqual(brief(S.resolveTask(task({overrides: {effort: 'low'}}), DEFAULTS, env({harnesses: []}))).slice(0, 1), [null], '一个 Agent 都没有');
});

test('开工时记下用的是谁：你做的、没开工的、换过 Agent 的、用不了的都不记', () => {
  const gone = {coordinator: {kind: 'default'}, threads: custom('codex', 'gpt', 'mid')};
  const off = env({harnesses: [claude, {...codex, found: false}]});
  assert.equal(S.needsStart(task(), DEFAULTS, env()), true);
  assert.equal(S.needsStart(task({status: 'resolved'}), DEFAULTS, env()), true);
  const no = [task({owner: 'user'}), task({status: 'upNext'}), task({status: 'scheduled'}), task({started: {driverId: 'claude'}}), task({overrides: {driverId: 'claude', model: 'opus', effort: 'low'}})];
  assert.deepEqual(no.map(i => S.needsStart(i, DEFAULTS, env())), no.map(() => false));
  assert.equal(S.needsStart(task(), gone, off), false);
  // 开工前只改了强度：开工时照样记下，bot 后来换了模型也只剩强度是自己的
  const quiet = task({overrides: {effort: 'low'}});
  assert.equal(S.needsStart(quiet, DEFAULTS, env()), true);
  const begun = {...quiet, started: S.partsOf(S.resolveAgents(DEFAULTS, env()).threads)};
  assert.deepEqual(brief(S.resolveTask(begun, {threads: custom('claude', 'opus', 'high')}, env())), ['claude', 'sonnet', 'low', null]);
});

test('在任务里换：只改这一件；停在「Agent 用不了」上的换好就能接着做，换回去又说用不了', () => {
  const gone = {coordinator: {kind: 'default'}, threads: custom('codex', null, 'mid')};
  const off = env({harnesses: [claude, {...codex, found: false}]});
  const stuck = task({active: {state: 'blocked', reason: 'Codex 没有安装'}, fix: S.AGENT_STOP});
  const fixed = S.switchTask(stuck, {harness: 'claude', model: 'opus'}, gone, off);
  assert.deepEqual(fixed.overrides, {driverId: 'claude', model: 'opus', effort: 'mid'});
  assert.deepEqual([fixed.active.state, fixed.active.reason, fixed.fix.label], ['blocked', '已换成 Claude Code · Opus 5.6 · 中', '接着做']);
  const back = S.switchTask(fixed, null, gone, off);
  assert.deepEqual([back.overrides, back.active.reason, back.fix], [null, 'Codex 没有安装', S.AGENT_STOP]);
  // 只改强度只写强度；再换模型就是一次完整的选择
  const louder = S.switchTask(task({started: {driverId: 'claude', model: 'sonnet', effort: 'mid'}, usedModel: 'x'}), {effort: 'high'}, DEFAULTS, env());
  assert.deepEqual([louder.overrides, louder.usedModel, louder.active], [{effort: 'high'}, undefined, {state: 'working'}]);
  assert.deepEqual(S.switchTask(louder, {harness: 'claude', model: 'haiku'}, DEFAULTS, env()).overrides, {driverId: 'claude', model: 'haiku', effort: 'high'});
  // 跟随 bot：按 bot 现在的设置重新取，不回到开工时那份
  const follow = S.switchTask(louder, null, {coordinator: {kind: 'default'}, threads: custom('claude', 'opus', 'high')}, env());
  assert.deepEqual(brief(S.resolveTask(follow, {threads: custom('claude', 'opus', 'high')}, env())), ['claude', 'opus', 'high', null]);
});

test('草稿卡上的模型那一行：没选写跟随默认，选了写选的是什么、现在用不用得了', () => {
  const opus = custom('claude', 'opus', 'high');
  assert.equal(S.draftModelLine(null, env(), '建好后'), '模型跟随你的默认（Claude Code · Sonnet 5.6 · 中），建好后随时能换。');
  assert.equal(S.draftModelLine({coordinator: opus, threads: opus}, env(), '建好后'), '按你选的，协调者和任务都用 Claude Code · Opus 5.6 · 高，建好后随时能换。');
  assert.equal(S.draftModelLine({coordinator: {kind: 'default'}, threads: opus}, env(), '启用后'), '按你选的，协调者用你的默认模型（Claude Code · Sonnet 5.6 · 中）；任务用 Claude Code · Opus 5.6 · 高，启用后随时能换。');
  const gone = custom('codex', 'gpt', 'mid');
  assert.match(S.draftModelLine({coordinator: gone, threads: gone}, env({harnesses: [claude, {...codex, found: false}]}), '建好后'), /（Codex 没有安装，现在用不了）/);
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
  for (const c of d.channels.filter(c => !c.archived)) assert.ok(d.timelines[c.id].some(t => t.role === 'user') && d.timelines[c.id].some(t => t.role === 'assistant'), `${c.name} 要有示例对话`);
  for (const [id, list] of Object.entries(d.timelines)) {
    list.reduce((at, t) => { assert.ok(!t.at || t.at >= at, `${id} 的时间往回走了：${t.text}`); return t.at || at; }, 0);
    for (const t of list) if (t.kind === 'proposal') assert.ok(ids.has(t.resultId), t.id);
  }
});

test('原型开关：切到第一次用只多一个参数，切回来去掉它，都回到默认 bot', () => {
  assert.equal(D.scenarioUrl('http://x.test/BaoCut.html?t=1#/bots/chan_edit', 'new'), 'http://x.test/BaoCut.html?t=1&bots=new#/bots');
  assert.equal(D.scenarioUrl('http://x.test/BaoCut.html?bots=new&t=1#/settings', 'demo'), 'http://x.test/BaoCut.html?t=1#/bots');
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

test('产物卡跟着说一件任务做好了的最后一条，报告行也算', () => {
  const said = report => ({kind: 'message', role: 'assistant', text: 'x', ...(report ? {report} : {})});
  const entries = [said('w1'), said(), {kind: 'relay', direction: 'report', workItemId: 'w2', text: 'x'}, said('w1'), {kind: 'relay', direction: 'brief', workItemId: 'w3', text: 'x'}];
  assert.deepEqual([...S.reportCards(entries)].sort(), [[2, 'w2'], [3, 'w1']]);
  assert.equal(S.reportCards([]).size, 0);
});

test('侧栏展开的任务与行尾标记是同一批：等你处理与停下的在前，正在做的在后', () => {
  const task = (id, over) => ({id, channelId: 'c1', owner: 'agent', title: id, status: 'active', priority: 'medium', updatedAt: 1, ...over});
  const items = [
    task('w', {active: {state: 'working'}}), task('q', {active: {state: 'needsInput'}, updatedAt: 5}), task('b', {active: {state: 'blocked'}, updatedAt: 3}),
    task('done', {status: 'resolved', active: undefined, resolution: {kind: 'done', at: 9}}), task('next', {status: 'upNext', active: undefined}),
    task('other', {channelId: 'c2', active: {state: 'working'}}),
  ];
  assert.deepEqual(S.rowTasks('c1', items).map(i => i.id), ['b', 'q', 'w']);
  assert.deepEqual(S.rowTasks('c3', items), []);
});

test('总览页跨 bot 分四组：归档的不算，忽略的与太早的不进最近完成，空的组不列', () => {
  const now = 100 * 86400000;
  const channels = [{id: 'c1', name: '甲'}, {id: 'c2', name: '乙'}, {id: 'old', name: '丙', archived: true}];
  const task = (id, channelId, over) => ({id, channelId, owner: 'agent', title: id, status: 'active', priority: 'medium', updatedAt: now, ...over});
  const done = (id, days, kind = 'done') => task(id, 'c2', {status: 'resolved', active: undefined, resolution: {kind, at: now - days * 86400000}});
  const groups = S.overview({channels, now, items: [
    task('low', 'c1', {active: {state: 'needsReview'}, priority: 'low'}), task('high', 'c2', {active: {state: 'needsInput'}, priority: 'high'}),
    task('run', 'c1', {active: {state: 'working'}}), task('wait', 'c2', {active: {state: 'waitingOnOthers'}, updatedAt: now - 1}),
    task('gone', 'old', {active: {state: 'needsInput'}}), done('d2', 2), done('d1', 1), done('d9', 9), done('no', 1, 'dismissed'),
  ]});
  assert.deepEqual(groups.map(g => [g.key, g.rows.map(r => `${r.channel.name}/${r.item.id}`)]), [
    ['waiting', ['乙/high', '甲/low']], ['working', ['甲/run', '乙/wait']], ['done', ['乙/d1', '乙/d2']],
  ]);
  assert.deepEqual(S.overview({channels, now, items: []}), []);
});
