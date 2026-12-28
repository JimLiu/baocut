const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-nav.js');
require('./model-app-ia.js');
const IA = global.window.BC_APP_IA;

test('rail 分层且每个入口只出现一次，所有根路由仍可往返', () => {
  assert.deepEqual(IA.TABS.map(t => t.k), ['home', 'space', 'skills', 'tools']);
  assert.deepEqual(IA.SECONDARY.map(t => t.k), ['services', 'tasks']);
  assert.deepEqual(IA.END.map(t => t.k), ['settings']);
  const tabs = IA.SECTIONS.flatMap(s => s.items);
  assert.equal(new Set(tabs.map(t => t.k)).size, 7);
  tabs.forEach(t => {
    assert.equal(IA.tabOf(t.root), t.k);
    assert.deepEqual(IA.routeFromHref(IA.hrefFor(t.root)), t.root);
  });
});

test('路由归哪一格：工具 / 服务各亮自己那格；打开的视频按 via 亮 Home 或 Space', () => {
  const cases = [
    [{r: 'home'}, 'home'], [{r: 'agent', id: 's1'}, 'home'], [{r: 'agent', dir: 'd1'}, 'home'],
    [{r: 'models'}, 'settings'], [{r: 'models', sec: 'cloud', tab: 'llm'}, 'settings'],
    [{r: 'tools'}, 'tools'], [{r: 'tools', id: 'tts'}, 'tools'],
    [{r: 'services'}, 'services'], [{r: 'services', id: 'mcp'}, 'services'],
    [{r: 'remote'}, 'services'], [{r: 'tools', id: 'remote'}, 'services'],
    [{r: 'projects'}, 'space'], [{r: 'sessions'}, 'space'], [{r: 'tasks'}, 'tasks'], [{r: 'task', id: 'j1'}, 'tasks'], [{r: 'schedule', id: 'sc1'}, 'tasks'],
    [{r: 'settings', sec: 'agent'}, 'settings'], [{r: 'skill'}, 'skills'],
    [{r: 'skills'}, 'skills'], [{r: 'skills', id: 'caption-layout', tab: 'files'}, 'skills'], [{r: 'settings', sec: 'skills'}, 'skills'],
    [{r: 'editor', id: 'p1'}, 'home'], [{r: 'editor', id: 'p1', via: 'home'}, 'home'], [{r: 'editor', id: 'p1', via: 'space'}, 'space'],
    [{r: 'bot'}, 'home'], [{r: 'bot', id: 'chan_main', task: 'wi_cut'}, 'home'], [{r: 'bot', def: 'video-edit'}, 'home'],
  ];
  cases.forEach(([r, t]) => assert.equal(IA.tabOf(r), t, JSON.stringify(r)));
});

test('页面侧栏：入口及其子页保留对应目录；视频保留入口侧栏，设置内置导航', () => {
  assert.equal(IA.sideOf({r: 'home'}), 'home');
  assert.equal(IA.sideOf({r: 'agent', id: 's1'}), 'home');
  assert.equal(IA.sideOf({r: 'agent', dir: 'd1'}), 'home');
  assert.equal(IA.sideOf({r: 'archived'}), 'home');
  assert.equal(IA.tabOf({r: 'archived'}), 'home');
  assert.equal(IA.sideOf({r: 'projects'}), 'space');
  assert.equal(IA.sideOf({r: 'bot', id: 'chan_main'}), 'home');
  assert.equal(IA.sideOf({r: 'projects', sec: 'final'}), 'space');
  assert.equal(IA.sideOf({r: 'editor', id: 'p1', via: 'space'}), 'space');
  assert.equal(IA.sideOf({r: 'editor', id: 'p1', via: 'home'}), 'home');
  [{r: 'tools'}, {r: 'tools', id: 'tts'}].forEach(r => assert.equal(IA.sideOf(r), 'tools'));
  [{r: 'services'}, {r: 'services', id: 'web'}, {r: 'remote'}, {r: 'tools', id: 'remote'}].forEach(r => assert.equal(IA.sideOf(r), 'services'));
  [{r: 'tasks'}, {r: 'task', id: 'j1'}, {r: 'schedule', id: 'sc1'}].forEach(r => assert.equal(IA.sideOf(r), 'tasks'));
  [{r: 'settings'}, {r: 'models'}, {r: 'skill'}, {r: 'skills'}, {r: 'skills', id: 'x'}].forEach(r => assert.equal(IA.sideOf(r), null));
});

test('点 rail：在这一格里回根，不在就回上次停留的地方（视频不算）', () => {
  const nav = {stack: [{r: 'home'}, {r: 'agent', id: 's2'}, {r: 'projects', sec: 'final'}, {r: 'editor', id: 'p1', via: 'space'}, {r: 'tasks'}], pos: 4};
  assert.deepEqual(IA.railTarget(nav, 'home'), {r: 'agent', id: 's2'});
  assert.deepEqual(IA.railTarget(nav, 'space'), {r: 'projects', sec: 'final'});
  assert.deepEqual(IA.railTarget(nav, 'tasks'), {r: 'tasks'});
  // 工具 / 服务：在这一格里（子页）回根；不在就回上次停留的子页
  const nav2 = {stack: [{r: 'services', id: 'mcp'}, {r: 'tools', id: 'tts'}, {r: 'home'}], pos: 2};
  assert.deepEqual(IA.railTarget(nav2, 'services'), {r: 'services', id: 'mcp'});
  assert.deepEqual(IA.railTarget(nav2, 'tools'), {r: 'tools', id: 'tts'});
  assert.deepEqual(IA.railTarget({stack: [{r: 'tools', id: 'tts'}], pos: 0}, 'tools'), {r: 'tools'});
  assert.deepEqual(IA.railTarget({stack: [{r: 'home'}], pos: 0}, 'services'), {r: 'services'});
  assert.deepEqual(IA.railTarget({stack: [{r: 'agent', id: 's2'}], pos: 0}, 'home'), {r: 'home'});
  assert.deepEqual(IA.railTarget({stack: [{r: 'home'}], pos: 0}, 'space'), {r: 'projects'});
  assert.equal(IA.railTarget(nav, 'nope'), null);
  // 前进历史里的不算
  assert.deepEqual(IA.railTarget({stack: [{r: 'home'}, {r: 'projects', sec: 'doc'}], pos: 0}, 'space'), {r: 'projects'});
});

test('关闭视频：Home 打开的回到那条会话；Space 打开的回到 Space 上次的列表', () => {
  const nav = {stack: [{r: 'projects', sec: 'movie', id: 'd1'}, {r: 'editor', id: 'p1', via: 'space'}], pos: 1};
  assert.deepEqual(IA.closeMovieTarget({r: 'editor', id: 'p1', via: 'space'}, {open: true, sid: 's1'}, nav), {r: 'projects', sec: 'movie', id: 'd1'});
  assert.deepEqual(IA.closeMovieTarget({r: 'editor', id: 'p1', via: 'space'}, {open: true, sid: 's1'}, {stack: [], pos: 0}), {r: 'projects'});
  assert.deepEqual(IA.closeMovieTarget({r: 'editor', id: 'p1', via: 'home'}, {open: true, sid: 's1'}), {r: 'agent', id: 's1'});
  assert.deepEqual(IA.closeMovieTarget({r: 'editor', id: 'p1'}, {open: false, sid: null}), {r: 'home'});
});

test('关闭视频：从 bot 页打开的回那个 bot；先看会话再开视频的仍回会话', () => {
  const bot = {r: 'bot', id: 'chan_subtitle', task: 'wi_1'};
  const movie = {r: 'agent', id: 's1', movie: 'p1'};
  const tab = {...movie, tab: 'video'};
  assert.deepEqual(IA.closeMovieTarget(tab, null, {stack: [bot, movie, tab], pos: 2}), bot);
  assert.deepEqual(IA.closeMovieTarget(movie, null, {stack: [bot, {r: 'agent', id: 's1'}, movie], pos: 2}), {r: 'agent', id: 's1'});
  assert.deepEqual(IA.closeMovieTarget(movie, null, {stack: [movie], pos: 0}), {r: 'agent', id: 's1'});
});

test('侧栏链接：href 与路由互换', () => {
  const routes = [
    {r: 'agent', id: 's1'}, {r: 'agent', dir: 'd2'}, {r: 'projects'}, {r: 'projects', sec: 'final', id: 'd1'}, {r: 'projects', from: 'p1'},
    {r: 'editor', id: 'p1', via: 'space'}, {r: 'tools'}, {r: 'services', id: 'mcp'}, {r: 'tasks'}, {r: 'settings'}, {r: 'home'},
  ];
  routes.forEach((r) => assert.deepEqual(IA.routeFromHref(IA.hrefFor(r)), r, IA.hrefFor(r)));
  assert.equal(IA.hrefFor({r: 'agent', id: 'a b'}), '#/agent/a%20b');
  assert.deepEqual(IA.routeFromHref('#/agent/a%20b'), {r: 'agent', id: 'a b'});
  assert.deepEqual(IA.routeFromHref(''), {r: 'home'});
  assert.deepEqual(IA.routeFromHref('#/whatever'), {r: 'home'});
});

test('任务目录与总览同步排序、状态迁移，不改变源记录顺序', () => {
  const tasks = [{id:'a', status:'running', seq:1}, {id:'b', status:'queued', seq:3}, {id:'c', status:'error', seq:2}, {id:'d', status:'done'}];
  assert.deepEqual(IA.taskGroups(tasks).map(g => g.items.map(t => t.id)), [['b','a'], ['c','d']]);
  assert.deepEqual(tasks.map(t => t.id), ['a','b','c','d']);
  tasks[1] = {...tasks[1], status:'done'};
  assert.deepEqual(IA.taskGroups(tasks).map(g => g.items.map(t => t.id)), [['a'], ['b','c','d']]);
  assert.deepEqual(IA.taskGroups([]).map(g => g.items), [[],[]]);
});


test('历史只列最近 20 条、30 天内、没清空的；要用户决定的总是列出', () => {
  const now = Date.UTC(2026, 9, 18);
  const day = 24 * 3600 * 1000;
  const done = Array.from({length: 25}, (_, i) => ({id: `d${i}`, status: 'done'}));
  const view = IA.historyView(done, {now});
  assert.equal(view.items.length, 20);
  assert.equal(view.older, 5);
  const more = IA.historyView(done, {now, more: IA.HISTORY_PAGE});
  assert.deepEqual(more.items.map(t => t.id), done.map(t => t.id));
  assert.deepEqual([more.older, more.expanded], [0, 5]);
  // 上千条也一批 50 条地往下列
  const many = Array.from({length: 1200}, (_, i) => ({id: `m${i}`, status: 'done'}));
  const page = IA.historyView(many, {now, more: IA.HISTORY_PAGE});
  assert.deepEqual([page.items.length, page.older, page.items.at(-1).id], [70, 1130, 'm69']);

  const items = [
    {id: 'new', status: 'done', endedAt: now - day},
    {id: 'old', status: 'error', endedAt: now - 31 * day},
    {id: 'ask', status: 'done', attention: '2 个项目没导入', endedAt: now - 60 * day},
    {id: 'gone', status: 'done'},
  ];
  const v = IA.historyView(items, {now, cleared: ['gone', 'ask']});
  assert.deepEqual(v.items.map(t => t.id), ['new', 'ask']);
  assert.equal(v.older, 2);
  assert.deepEqual(v.clearable, ['new']);
  assert.deepEqual(v.clearIds, ['new', 'old']);
  // 清空记下全部已结束的：更早的不会因为上限空出来而顶上来
  const cleared = IA.historyView(done, {now, cleared: IA.historyView(done, {now}).clearIds});
  assert.deepEqual([cleared.items.length, cleared.older], [0, 25]);
});

test('视频保留 Space 来源筛选，直接打开不把视频 id 当作目录', () => {
  const route = {r:'editor', id:'p11', via:'space'};
  const source = {r:'projects', id:'d1', sec:'movie'};
  const nav = {stack:[source, route, {r:'projects', id:'d2'}], pos:1};
  assert.deepEqual(IA.sidebarRoute(route, nav), source);
  assert.deepEqual(IA.sidebarRoute(route, {stack:[route], pos:0}), {r:'projects'});
  assert.deepEqual(IA.closeMovieTarget(route, null, nav), source);
});

test('快捷聊天转入 Home 的正常会话，保留视频和 Tab，关闭视频仍是同一条会话', () => {
  const route = IA.movieChatRoute({r:'editor', id:'p11', tab:'video', via:'space'}, 's9');
  assert.deepEqual(route, {r:'agent', id:'s9', movie:'p11', tab:'video'});
  assert.equal(IA.tabOf(route), 'home');
  assert.deepEqual(IA.sidebarRoute(route), route);
  assert.deepEqual(IA.routeFromHref(IA.hrefFor(route)), route);
  assert.deepEqual(IA.closeMovieTarget(route), {r:'agent', id:'s9'});
  assert.equal(IA.movieChatRoute({r:'home'}, 's9'), null);
  assert.equal(IA.movieChatRoute({r:'editor', id:'p11'}, ''), null);
  const NAV = window.BC_NAV;
  assert.equal(NAV.isSame(route, {...route, movie:'p12'}), false);
  assert.equal(NAV.isSame(route, {r:'agent', id:'s9', tab:'video'}), false);
  const history = NAV.push(NAV.push(NAV.fresh(), {r:'editor', id:'p11', via:'space'}), route);
  assert.equal(NAV.current(NAV.back(history)).via, 'space');
  assert.deepEqual(NAV.current(NAV.fwd(NAV.back(history))), route);
});

test('打开会话落在哪：Space 入口与留在原地的工具只记悬浮会话，别的入口转成 Home 会话 + 右侧视频', () => {
  const L = IA.landTarget;
  assert.equal(L({r: 'editor', id: 'p1'}, true, false), 'movie');
  assert.equal(L({r: 'editor', id: 'p1'}, true, true), 'chat');
  assert.equal(L({r: 'editor', id: 'p1', via: 'space'}, true, false), 'chat');
  assert.equal(L({r: 'agent', id: 's1', movie: 'p1'}, true, false), 'movie');
  assert.equal(L({r: 'agent', id: 's1', movie: 'p1'}, true, true), 'chat');
  assert.equal(L({r: 'home'}, false, true), 'agent');
});

test('Skills 页的链接：列表、详情与文件页往返；旧的 设置 › Skills 与 skill 链接落到 Skills', () => {
  [{r: 'skills'}, {r: 'skills', id: 'caption-layout'}, {r: 'skills', id: 'caption-layout', tab: 'files', file: 'references/line-rules.md'}, {r: 'skills', tab: 'external'}]
    .forEach((r) => assert.deepEqual(IA.routeFromHref(IA.hrefFor(r)), r));
  assert.deepEqual(IA.routeFromHref('#/settings?sec=skills'), {r: 'skills'});
  assert.deepEqual(IA.routeFromHref('#/settings?sec=skills&tab=external'), {r: 'skills', tab: 'external'});
  assert.deepEqual(IA.routeFromHref('#/settings?sec=integrations'), {r: 'skills'});
  assert.deepEqual(IA.routeFromHref('#/skill'), {r: 'skills'});
  assert.equal(IA.hrefFor({r: 'settings', sec: 'skills'}), '#/skills');
});
