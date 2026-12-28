const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-home-workspace.js');
require('./model-bot.js');
require('./model-bots.js');
require('./model-bot-sim.js');
require('./model-bot-demo.js');
require('./model-bot-create.js');
const M = global.window.BC_BOT_CREATE;
const BOTS = global.window.BC_BOTS;

const fresh = () => global.window.BC_BOT_DEMO.fresh();
const user = text => ({kind: 'message', role: 'user', text});
const bot = (text, extra) => ({kind: 'message', role: 'assistant', text, ...extra});
const card = (proposal, status = 'pending', id = 'p1') => ({kind: 'proposal', id, status, resultId: null, proposal});
const turn = (text, entries = [], patch) => M.turn({text, files: [], entries, state: fresh(), ...patch});

test('认得出是在说建 bot，也留得下它要做的事', () => {
  const briefs = {
    '建一个 bot，每周把播客切成 3 条竖屏短片': '每周把播客切成 3 条竖屏短片',
    '帮我新建一个翻译日语视频的 bot': '翻译日语视频',
    '我想要一个 bot 专门给产品视频写标题': '给产品视频写标题',
    '新建一个 bot：把英文课程翻译成中文，术语保留英文': '把英文课程翻译成中文，术语保留英文',
    '建个机器人': '',
  };
  for (const [text, brief] of Object.entries(briefs)) { assert.ok(M.wants(text), text); assert.equal(M.briefOf(text), brief); }
});

test('只是提到 bot 的活不算：照平常接活', () => {
  for (const text of ['录一段讲怎么新建 bot', '做一个讲 bot 怎么用的视频', '做一个 bot 介绍视频', '怎么建一个 bot？', '把讲 bot 的这一段剪掉', '给这个 bot 的演示加字幕']) {
    assert.equal(M.wants(text), false, text);
    assert.equal(turn(text), null, text);
  }
});

test('「添加 bot」页里写的话：没提到 bot 就补上，提到了照原样发', () => {
  assert.equal(M.ask(' 每周切播客 '), '新建一个 bot：每周切播客');
  assert.equal(M.ask('建一个 bot，每周切播客'), '建一个 bot，每周切播客');
  // 从那一页发出去的一定归「建 bot」管，不会变成一件活
  for (const text of ['每周切播客', '录一段讲怎么新建 bot', '怎么建一个 bot', '看 https://a.example/1 这种风格的', '第一行\n第二行', 'bot']) assert.ok(turn(M.ask(text)), text);
});

test('起草：第一句是职责，后面的各成一条要求，再加默认做法；不带模型与权限', () => {
  const {say, proposal} = turn('建一个 bot，每周把我的播客切成 3 条竖屏短片，标题用疑问句');
  assert.match(say, /点「建立」/);
  assert.equal(proposal.name, '播客短片');
  assert.match(proposal.purpose, /^你负责每周把用户的播客切成 3 条竖屏短片。\n/);
  assert.match(proposal.purpose, /默认做法：\n- 标题用疑问句。\n/);
  assert.equal(proposal.scene, 'short-clips');
  assert.deepEqual(Object.keys(proposal).sort(), ['brief', 'color', 'icon', 'name', 'purpose', 'scene', 'type']);
  assert.ok(proposal.purpose.length < BOTS.INSTRUCTIONS_MAX);
});

test('默认做法不和用户说的打架；名字照用户说的，和已有的重名就加序号', () => {
  assert.match(turn('建一个 bot，把直播切成横屏短片，不要字幕').proposal.purpose, /\n- 横屏，开头几秒/);
  assert.equal(turn('建一个 bot，每天早上汇总我关注的博主更新了什么').proposal.name, '汇总助手');
  assert.equal(turn('建一个 bot，专门给口播加花字').proposal.name, '口播加花字');
  assert.equal(turn('建一个 bot，把日语访谈做成双语字幕，叫「小译」').proposal.name, '小译');
  assert.doesNotMatch(turn('建一个 bot，把日语访谈做成双语字幕，叫「小译」').proposal.purpose, /小译/);
  const state = {...fresh(), channels: [...fresh().channels, {id: 'c1', name: '播客短片'}]};
  assert.equal(turn('建一个 bot，把播客切成短片，每条 30 秒', [], {state}).proposal.name, '播客短片 2');
});

test('没说做什么先问；下一句就当成回答', () => {
  const r = turn('新建一个 bot');
  assert.equal(r.proposal, undefined);
  assert.equal(r.asksBot, true);
  const entries = [user('新建一个 bot'), bot(r.say, {asksBot: true})];
  assert.equal(turn('给新闻视频写标题和简介', entries).proposal.name, '新闻发布文案');
  assert.deepEqual(turn('算了', entries), {say: '好，先不建。'});
  assert.equal(turn('https://a.example/1', entries), null);
});

test('内置的就能做：没启用、在用、归档各有说法；说出哪里不一样才另外起草', () => {
  const off = turn('建一个会议纪要的 bot');
  assert.deepEqual(off.proposal, {type: 'definition', definitionId: 'meeting-notes', brief: '会议纪要'});
  assert.match(off.say, /内置的「会议纪要」/);
  assert.match(turn('建一个 bot，翻译视频字幕').say, /你已经有「字幕翻译」了/);
  const archived = {...fresh(), channels: [...fresh().channels, {id: 'c1', name: '开会', archived: true, definition: {id: 'meeting-notes', customized: ['name']}}]};
  assert.match(turn('建一个会议纪要的 bot', [], {state: archived}).say, /归档过一个「开会」/);

  const entries = [user('x'), card(off.proposal), bot(off.say)];
  const other = turn('只列待办，发给客户看的语气', entries);
  assert.equal(other.proposal.type, 'channel');
  assert.match(other.proposal.purpose, /- 只列待办。\n- 发给客户看的语气。/);
  assert.doesNotMatch(other.proposal.purpose, /依次写决定/, '默认做法不和「只列待办」打架');
  assert.doesNotMatch(turn('用哪个模型？', entries).say, /先改再建/, '内置的卡上没有这个按钮');
  assert.deepEqual(other.settle, {id: 'p1', status: 'stale'});
  assert.equal(turn('还是新建一个', entries).proposal.name, '会议纪要 2', '和内置的同名时加序号');
  assert.deepEqual(M.another(entries[1], fresh()), turn('还是新建一个', entries), '卡上的按钮和说这句一样');
});

test('接着说就是改草稿：旧卡作废，出一张新的', () => {
  const {proposal} = turn('建一个 bot，每周把播客切成 3 条竖屏短片');
  const entries = [user('x'), bot('y'), card(proposal)];
  const named = turn('名字改成「小剪刀」', entries);
  assert.equal(named.proposal.name, '小剪刀');
  assert.equal(named.proposal.purpose, proposal.purpose);
  assert.deepEqual(named.settle, {id: 'p1', status: 'stale'});
  assert.equal(turn('叫小剪刀', entries).proposal.name, '小剪刀');
  assert.equal(turn('换成绿色', entries).proposal.color, 'green');
  assert.match(turn('再加一条：结尾放订阅提示', entries).proposal.purpose, /默认做法：\n- 结尾放订阅提示。\n/);
});

test('打字说「好」不会替你建；不要了就收起', () => {
  const entries = [user('x'), card(turn('建一个 bot，把播客切成短片，每条 30 秒').proposal)];
  const yes = turn('好的', entries);
  assert.equal(yes.proposal, undefined);
  assert.equal(yes.settle, undefined);
  assert.match(yes.say, /要你自己点/);
  const after = [...entries, {...user('好的'), aside: true}, bot(yes.say)];
  assert.equal(turn('名字改成「小剪刀」', after).proposal.name, '小剪刀', '说过「好」之后还能接着改');
  assert.deepEqual(turn('不用了', entries).settle, {id: 'p1', status: 'declined'});
});

test('模型、权限与预算不写进草稿，只说去哪里改', () => {
  const entries = [user('x'), card(turn('建一个 bot，把播客切成短片，每条 30 秒').proposal)];
  for (const text of ['它会用哪个模型？', '用最贵的模型', '每天预算 10 美元', '权限给到最高']) {
    const r = turn(text, entries);
    assert.match(r.say, /不由我定/, text);
    assert.equal(r.proposal, undefined, text);
    assert.equal(r.aside, true, text);
  }
});

test('在「添加 bot」页选的模型跟着草稿走：改草稿、另起一份、问了一句再答都不丢，也不写进草稿本身', () => {
  const agents = {coordinator: {kind: 'default'}, threads: {kind: 'custom', driverId: 'codex', model: null, effort: 'high'}};
  const say = (text, entries, patch) => turn(text, entries, patch);
  const first = say('建一个 bot，把播客切成短片，每条 30 秒', [], {agents});
  assert.equal(first.agents, agents);
  assert.ok(!('agents' in first.proposal));
  const entries = [user('x'), {...card(first.proposal), agents: first.agents}];
  assert.equal(say('名字改成「小剪刀」', entries).agents, agents);
  assert.match(say('它会用哪个模型？', entries).say, /模型先用你选的那个/);
  const asked = say('建个机器人', [], {agents});
  assert.equal(asked.agents, agents);
  assert.equal(say('把播客切成短片，每条 30 秒', [user('建个机器人'), bot(asked.say, {asksBot: true, agents: asked.agents})]).agents, agents);
  const plain = say('建一个翻译字幕的 bot', [], {agents});
  assert.equal(plain.proposal.type, 'definition');
  assert.equal(M.another({id: 'p1', proposal: plain.proposal, agents: plain.agents}, fresh()).agents, agents);
  assert.equal(say('建一个 bot，把播客切成短片，每条 30 秒').agents, undefined, '没选过就不带，跟随默认');
});

test('卡还在也照样接别的活：带链接、文件、要录屏、在提问，或者中间说过别的', () => {
  const p = card(turn('建一个 bot，把播客切成短片，每条 30 秒').proposal);
  const entries = [user('x'), p];
  assert.equal(turn('把这个做成字幕 https://a.example/1', entries), null);
  assert.equal(M.turn({text: '剪一下', files: ['a.mp4'], entries, state: fresh()}), null);
  assert.equal(turn('录一段屏幕，讲导出', entries), null);
  assert.equal(turn('刚才那个字幕做好了吗？', entries), null);
  assert.equal(turn('标题短一点', [...entries, user('别的活')]), null);
  assert.equal(turn('标题短一点', [user('x'), {...p, status: 'accepted'}]), null);
});
