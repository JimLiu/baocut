const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-nav.js');
const N = global.window.BC_NAV;

const store = (init) => {
  let v = init;
  return {getItem: () => v, setItem: (k, x) => { v = x; }};
};

test('初始态是 Home 一条', () => {
  const n = N.fresh();
  assert.deepEqual(N.current(n), {r: 'home'});
  assert.equal(N.canBack(n), false);
  assert.equal(N.canFwd(n), false);
});

test('push / back / fwd', () => {
  let n = N.fresh();
  n = N.push(n, {r: 'projects'});
  n = N.push(n, {r: 'editor', id: 'p1'});
  assert.equal(n.stack.length, 3);
  assert.deepEqual(N.current(n), {r: 'editor', id: 'p1'});
  n = N.back(n);
  assert.deepEqual(N.current(n), {r: 'projects'});
  assert.equal(N.canFwd(n), true);
  n = N.fwd(n);
  assert.deepEqual(N.current(n), {r: 'editor', id: 'p1'});
  assert.equal(N.canFwd(n), false);
});

test('后退后再 push 会丢掉前进历史', () => {
  let n = N.fresh();
  n = N.push(n, {r: 'projects'});
  n = N.push(n, {r: 'tasks'});
  n = N.back(n);
  n = N.push(n, {r: 'remote'});
  assert.deepEqual(n.stack.map((r) => r.r), ['home', 'projects', 'remote']);
  assert.equal(N.canFwd(n), false);
});

test('push 同一条路由原地不动（连点不堆栈）', () => {
  let n = N.fresh();
  n = N.push(n, {r: 'editor', id: 'p1'});
  const before = n;
  n = N.push(n, {r: 'editor', id: 'p1'});
  assert.equal(n, before);
  n = N.push(n, {r: 'editor', id: 'p2'});
  assert.equal(n.stack.length, 3, 'id 不同就是另一条');
});

test('replace 不进历史', () => {
  let n = N.push(N.fresh(), {r: 'settings', sec: 'general'});
  const depth = n.stack.length;
  n = N.replace(n, {r: 'settings', sec: 'local'});
  assert.equal(n.stack.length, depth);
  assert.deepEqual(N.current(n), {r: 'settings', sec: 'local'});
});

test('栈深上限 50，超了从头丢', () => {
  let n = N.fresh();
  for (let i = 0; i < 80; i++) n = N.push(n, {r: 'editor', id: 'p' + i});
  assert.equal(n.stack.length, 50);
  assert.equal(n.pos, 49);
  assert.deepEqual(N.current(n), {r: 'editor', id: 'p79'});
});

test('端点不越界', () => {
  let n = N.fresh();
  assert.equal(N.back(n), n);
  assert.equal(N.fwd(n), n);
});

test('load 拒绝坏数据，回到初始态', () => {
  assert.deepEqual(N.load(store(null)), N.fresh());
  assert.deepEqual(N.load(store('not json')), N.fresh());
  assert.deepEqual(N.load(store('{"stack":[],"pos":0}')), N.fresh());
  assert.deepEqual(N.load(store('{"stack":[{"r":"home"}],"pos":9}')), N.fresh(), 'pos 越界');
  assert.deepEqual(N.load(store('{"stack":[{"x":1}],"pos":0}')), N.fresh(), '条目没有 r');
});

test('save → load 往返', () => {
  const s = store(null);
  let n = N.push(N.fresh(), {r: 'editor', id: 'p1', tab: 'subtitle'});
  N.save(n, s);
  assert.deepEqual(N.load(s), n);
});

test('项目页的 from（只看某个项目切出的短视频）算不同的一条路由', () => {
  let n = N.push(N.fresh(), {r: 'projects'});
  n = N.push(n, {r: 'projects', from: 'p1'});
  assert.equal(n.stack.length, 3);
  assert.deepEqual(N.current(n), {r: 'projects', from: 'p1'});
  assert.equal(N.push(n, {r: 'projects', from: 'p1'}), n);
  n = N.replace(n, {r: 'projects'});
  assert.deepEqual(N.current(n), {r: 'projects'});
});

test('编辑器的 via（从 Home 还是 Space 打开视频）算不同的一条路由', () => {
  let n = N.push(N.fresh(), {r: 'editor', id: 'p1', via: 'home'});

test('新会话页的 dir（在哪个项目里起）算不同的一条路由', () => {
  const n = N.push(N.fresh(), {r: 'agent', dir: 'd1'});
  assert.equal(n.stack.length, 2);
  assert.equal(N.push(n, {r: 'agent', dir: 'd2'}).stack.length, 3);
  assert.equal(N.push(n, {r: 'agent', dir: 'd1'}), n);
});
  n = N.push(n, {r: 'editor', id: 'p1', via: 'space'});
  assert.equal(n.stack.length, 3);
  assert.equal(N.push(n, {r: 'editor', id: 'p1', via: 'space'}), n);
  assert.ok(!N.isSame({r: 'editor', id: 'p1'}, {r: 'editor', id: 'p1', via: 'home'}));
  assert.ok(!N.isSame({r: 'editor', id: 'p1', via: 'home'}, {r: 'editor', id: 'p1', via: 'home', t: 4}));
});


test('作品标签的 art 算不同的一条路由，并能经地址往返', () => {
  const route = {r: 'agent', id: 's25', art: 'art-deck1'};
  assert.ok(!N.isSame({r: 'agent', id: 's25'}, route));
  assert.ok(!N.isSame(route, {...route, art: 'art-plan1'}));
  assert.ok(N.isSame(route, {...route}));
  assert.deepEqual(N.routeFromHref(N.hrefFor(route)), route);
  assert.deepEqual(N.routeFromHref(N.hrefFor({r: 'home', art: 'art-deck1'})), {r: 'home', art: 'art-deck1'});
  // 旧链接里的幻灯片、设计稿、设计系统与协作文档参数不再认
  assert.deepEqual(N.routeFromHref('#/agent/s34?docs=docs-r1&dtab=plan'), {r: 'agent', id: 's34'});
});

test('子智能体标签的 sub 算不同的一条路由，并能经地址往返（issue 149）', () => {
  const route = {r: 'agent', id: 's48', sub: 'm6'};
  assert.ok(!N.isSame({r: 'agent', id: 's48'}, route));
  assert.ok(!N.isSame(route, {...route, sub: 'm3'}));
  assert.deepEqual(N.routeFromHref(N.hrefFor(route)), route);
});

test('旧模型 URL 迁入设置，保留能力与子页并兼容已有设置链接', () => {
  for (const page of [{sec: 'local', tab: 'tts'}, {sec: 'cloud', tab: 'image'}, {sec: 'voices'}]) {
    const route = {r: 'settings', ...page};
    assert.deepEqual(N.routeFromHref(N.hrefFor(route)), route);
    assert.deepEqual(N.routeFromHref(N.hrefFor({r: 'models', ...page})), route);
    const query = new URLSearchParams(page).toString();
    assert.deepEqual(N.routeFromHref('#/settings?' + query), route);
    assert.deepEqual(N.routeFromHref('#/models?' + query), route);
  }
  assert.deepEqual(N.routeFromHref('#/models'), {r: 'settings', sec: 'local'});
  assert.deepEqual(N.routeFromHref('#/settings?sec=agent'), {r: 'settings', sec: 'agent'});
});

test('已归档会话页经地址往返，带 id 时高亮刚归档的那条', () => {
  assert.deepEqual(N.routeFromHref(N.hrefFor({r: 'archived'})), {r: 'archived'});
  assert.equal(N.hrefFor({r: 'archived', id: 's7'}), '#/archived/s7');
  assert.deepEqual(N.routeFromHref('#/archived/s7'), {r: 'archived', id: 's7'});
});

test('编辑器的 view（轻量 / 时间线）进 URL，也算路由的一部分', () => {
  assert.equal(N.hrefFor({r: 'editor', id: 'p1', view: 'lite', t: 20}), '#/movie/p1?view=lite&t=20');
  assert.deepEqual(N.routeFromHref('#/movie/p1?view=timeline'), {r: 'editor', id: 'p1', view: 'timeline'});
  assert.ok(!N.isSame({r: 'editor', id: 'p1', view: 'lite'}, {r: 'editor', id: 'p1', view: 'timeline'}));
  assert.ok(N.isSame({r: 'editor', id: 'p1', view: 'lite'}, {r: 'editor', id: 'p1', view: 'lite'}));
});

test('定时任务详情页经地址往返；没有 id 时落到后台任务', () => {
  assert.equal(N.hrefFor({r: 'schedule', id: 'sc1'}), '#/schedule/sc1');
  assert.deepEqual(N.routeFromHref('#/schedule/sc1'), {r: 'schedule', id: 'sc1'});
  assert.deepEqual(N.routeFromHref('#/schedule'), {r: 'tasks'});
});

test('Bots：bot 进路径，打开的任务与记忆页进 query，任务不同算两条历史；旧地址 #/bot 与「等你处理」链接照收', () => {
  assert.equal(N.hrefFor({r: 'bot'}), '#/bots');
  assert.equal(N.hrefFor({r: 'bot', id: 'chan_main', task: 'wi_cut'}), '#/bots/chan_main?task=wi_cut');
  assert.deepEqual(N.routeFromHref('#/bots/chan_main?task=wi_cut'), {r: 'bot', id: 'chan_main', task: 'wi_cut'});
  assert.deepEqual(N.routeFromHref('#/bots'), {r: 'bot'});
  assert.deepEqual(N.routeFromHref('#/bot/chan_main?task=wi_cut'), {r: 'bot', id: 'chan_main', task: 'wi_cut'});
  assert.deepEqual(N.routeFromHref('#/bot?view=inbox'), {r: 'bot'});
  assert.deepEqual(N.routeFromHref('#/bot/chan_shorts?task=wi_short&view=inbox'), {r: 'bot', id: 'chan_shorts', task: 'wi_short'});
  assert.equal(N.hrefFor({r: 'bot', view: 'inbox'}), '#/bots');
  assert.equal(N.hrefFor({r: 'bot', id: 'chan_main', task: 'wi_cut', out: '0'}), '#/bots/chan_main?task=wi_cut&out=0');
  assert.deepEqual(N.routeFromHref('#/bots/chan_main?task=wi_cut&out=0'), {r: 'bot', id: 'chan_main', task: 'wi_cut', out: '0'});
  assert.deepEqual(N.routeFromHref('#/bots/chan_main?view=memory'), {r: 'bot', id: 'chan_main', view: 'memory'});
  assert.ok(!N.isSame({r: 'bot', id: 'chan_main', task: 'a'}, {r: 'bot', id: 'chan_main', task: 'b'}));
  assert.ok(!N.isSame({r: 'bot', id: 'chan_main', task: 'a'}, {r: 'bot', id: 'chan_main', task: 'a', out: '0'}));
});

test('没用过的内置 bot：#/bots/new/<定义> 往返，#/bots/new 是「添加 bot」；别的三段路径仍回 Home', () => {
  assert.equal(N.hrefFor({r: 'bot', def: 'video-edit'}), '#/bots/new/video-edit');
  assert.deepEqual(N.routeFromHref('#/bots/new/video-edit'), {r: 'bot', def: 'video-edit'});
  assert.deepEqual(N.routeFromHref('#/bots/x/video-edit'), {r: 'home'});
  assert.deepEqual(N.routeFromHref('#/bots/new'), {r: 'bot', view: 'add'});
  assert.equal(N.hrefFor({r: 'bot', view: 'add'}), '#/bots/new');
  assert.deepEqual(N.routeFromHref('#/bots/all'), {r: 'bot', view: 'all'});
  assert.equal(N.hrefFor({r: 'bot', view: 'all'}), '#/bots/all');
  assert.ok(!N.isSame({r: 'bot', view: 'add'}, {r: 'bot'}));
  assert.ok(!N.isSame({r: 'bot', def: 'video-edit'}, {r: 'bot', def: 'short-clips'}));
  assert.ok(!N.isSame({r: 'bot', def: 'video-edit'}, {r: 'bot'}));
});
