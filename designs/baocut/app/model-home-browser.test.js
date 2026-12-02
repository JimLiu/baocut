const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-home-workspace.js');
require('./model-home-browser.js');
const B = window.BC_HOME_BROWSER;
test('address bar distinguishes searches, public hosts and local development servers', () => {
  assert.equal(B.resolveAddress('example.org/a?b=1'), 'https://example.org/a?b=1');
  assert.equal(B.resolveAddress('example.org:8443/a'), 'https://example.org:8443/a');
  assert.equal(B.resolveAddress('localhost:4333/page'), 'http://localhost:4333/page');
  assert.equal(B.resolveAddress('127.0.0.1:4333'), 'http://127.0.0.1:4333/');
  assert.equal(B.resolveAddress('[::1]:8080'), 'http://[::1]:8080/');
  assert.equal(B.resolveAddress('视频剪辑 tips'), 'https://www.google.com/search?q=' + encodeURIComponent('视频剪辑 tips'));
  for (const input of ['', 'javascript:alert(1)', 'file:///tmp/demo', 'data:text/html,hi', 'https://name:password@example.org']) assert.equal(B.resolveAddress(input), null);
  assert.equal(B.displayUrl('https://example.org/a?q=b#c'), 'example.org/a?q=b#c');
});
test('each tab history supports blank, back, forward and truncation after branching', () => {
  const blank = B.history();
  const a = B.visit(blank, 'https://a.test/'), b = B.visit(a, 'https://b.test/');
  const back = B.step(b, -1);
  assert.equal(back.urls[back.pos], 'https://a.test/');
  assert.deepEqual(B.step(back, 1), b);
  assert.equal(B.visit(back, 'https://a.test/'), back);
  assert.deepEqual(B.visit(back, 'https://c.test/').urls, ['', 'https://a.test/', 'https://c.test/']);
  assert.equal(B.step(blank, -1), blank);
  assert.equal(B.step(b, 1), b);
  assert.deepEqual(blank, {urls:[''],pos:0});
});
test('zoom follows bounded browser steps and can return to 100%', () => {
  assert.equal(B.zoom(100, 1), 110);
  assert.equal(B.zoom(110, -1), 100);
  assert.equal(B.zoom(50, -1), 50);
  assert.equal(B.zoom(200, 1), 200);
});
test('设备尺寸有界，旋转保留宽高，查找跨页切换时可重置', () => {
  assert.deepEqual(B.rotate(B.devices.phone), {width: 844, height: 390});
  assert.equal(B.clampSize(10), 240);
  assert.equal(B.clampSize(9000), 4096);
  assert.deepEqual(B.matches('字幕 Caption 字幕', '字幕'), [0, 11]);
  assert.deepEqual(B.matches('Caption caption', 'CAPTION'), [0, 8]);
  assert.equal(B.nextMatch(0, -1, 3), 2);
  assert.equal(B.nextMatch(2, 1, 3), 0);
  assert.equal(B.nextMatch(0, 1, 0), 0);
  assert.equal(B.demoPage('https://guide.example/subtitles').title, '字幕与交付');
  assert.equal(B.demoPage('https://example.com'), null);
});

test('新建网页 creates a uniquely named HTML document in the session project', () => {
  require('./model-file-preview.js');
  const page = B.newPage([], {id: 'n1', dir: 'd1', session: 's1', now: 5});
  assert.equal(page.name, '新网页.html');
  assert.equal(page.file, page.name);
  assert.equal(page.kind, 'doc');
  assert.equal(page.dir, 'd1');
  assert.equal(page.session, 's1');
  assert.equal(page.ver, 1);
  assert.match(page.text, /^<!doctype html>/);
  assert.equal(window.BC_FILE_PREVIEW.kind(page.file, page.contentKind), 'html');
  const items = [page, {...page, id: 'n2', name: '新网页 2.html', file: '新网页 2.html'}, {id: 'x', name: '新网页 3.html', dir: 'd2'}];
  assert.equal(B.newPage(items, {id: 'n3', dir: 'd1'}).name, '新网页 3.html');
  assert.equal(B.newPage(items, {id: 'n4', dir: 'd2'}).name, '新网页.html');
  assert.equal(B.newPage(items, {id: 'n5'}).dir, null);
});
test('docs/design/browser §9: agent mark, strip and the hand-over item follow the tab', () => {
  const user = {key: 'web:u', kind: 'web', id: 'u', url: 'https://guide.example/video'};
  assert.equal(B.mark(user), null);
  assert.deepEqual(B.shareItem(user), {id: 'share', label: '交给智能体'});
  assert.equal(B.shareItem({...user, url: ''}), null);
  const shared = B.share(user);
  assert.deepEqual(B.mark(shared), {spinning: false, label: '已交给智能体'});
  assert.deepEqual(B.shareItem(shared), {id: 'revoke', label: '收回'});
  assert.deepEqual(B.strip(shared), {text: '智能体可以操作这个页面', action: 'take', label: '我来操作'});
  const busy = {...shared, busy: true};
  assert.equal(B.mark(busy).spinning, true);
  assert.deepEqual(B.strip(busy), {text: '智能体正在操作这个页面', action: 'stop', label: '停止'});
  const stopped = B.stop(busy);
  assert.equal(B.mark(stopped).spinning, false);
  assert.deepEqual(B.strip(stopped), {text: '你在操作', action: 'resume', label: '交还给智能体'});
  assert.deepEqual(B.strip(B.resume(stopped)), B.strip(busy));
  assert.deepEqual(B.strip(B.stop(shared)), B.strip(stopped));
  assert.deepEqual(B.revoke(stopped), user);
  const agent = {...user, owner: 'agent'};
  assert.equal(B.mark(agent).label, '由智能体打开');
  assert.equal(B.shareItem(agent), null);
  assert.equal(B.mark({key: 'file:x', kind: 'file', id: 'x', owner: 'agent'}), null);
});
test('demo tabs open behind the conversation; steps point 查看 at a tab or an address', () => {
  const book = B.seedBook([{id: 's', browserTabs: [{id: 'a', url: 'https://a.example/', owner: 'agent'}, {id: 'b', url: 'https://b.example/', later: 3000}]}, {id: 't'}]);
  assert.deepEqual(book, {s: {tabs: [{key: 'web:a', kind: 'web', id: 'a', url: 'https://a.example/', owner: 'agent'}], active: null}});
  assert.deepEqual(B.stepTarget({tool: 'browser_read', args: {url: 'https://a.example/'}}), {tab: null, url: 'https://a.example/'});
  assert.deepEqual(B.stepTarget({tool: 'browser_screenshot', args: {tab: 'a'}}), {tab: 'a', url: null});
  assert.equal(B.stepTarget({tool: 'browser_tabs', args: {}}), null);
  assert.equal(B.stepTarget({tool: 'videos_inspect', args: {url: 'x'}}), null);
  assert.equal(B.notice('login').title, '这个页面要登录');
  assert.equal(B.notice('human-verification').title, '这个页面要人机验证');
  assert.equal(B.notice('blocked'), null);
  assert.equal(B.demoPage('https://members.example/courses').login, true);
});

test('local preview permission stays on one exact origin and cannot authorize agent or application access', () => {
  const tab = {kind: 'web', id: 'local-a', url: 'http://127.0.0.1:61514/dashboard#example'};
  const origin = 'http://127.0.0.1:61514';
  assert.deepEqual(B.localAccess(tab), {origin, state: 'ask'});
  assert.deepEqual(B.localAccess(tab, origin), {origin, state: 'allowed'});
  assert.equal(B.localAccess({...tab, url: origin + '/episode/1?q=sample'}, origin).state, 'allowed');
  for (const url of ['http://127.0.0.1:61515/', 'http://localhost:61514/', 'https://127.0.0.1:61514/']) {
    assert.equal(B.localAccess({...tab, url}, origin).state, 'ask');
  }
  assert.equal(B.localAccess(tab, origin, [origin]).state, 'protected');
  assert.equal(B.localAccess({...tab, owner: 'agent'}, origin).state, 'agent');
  assert.equal(B.localAccess({...tab, shared: true}, origin).state, 'agent');
  assert.equal(B.shareItem(tab), null);
  assert.equal(B.share(tab), tab);
  assert.equal(B.forAgent({...tab, shared: true}), false);
  assert.equal(B.localAccess(tab, null).state, 'ask');
  assert.equal(B.localAccess({kind: 'web', url: 'https://guide.example/video'}), null);
});
test('local preview recognizes normalized loopback forms and excludes lookalike hosts', () => {
  for (const url of ['http://localhost:61514/', 'http://studio.localhost:61514/', 'http://127.1:61514/',
    'http://2130706433:61514/', 'http://[::1]:61514/', 'http://[::ffff:127.0.0.1]:61514/', 'http://0.0.0.0:61514/']) {
    assert.ok(B.localOrigin(url), url);
  }
  for (const url of ['https://localhost.example/', 'https://127.0.0.1.example/', 'file:///tmp/page.html', 'http://name:secret@localhost:61514/']) {
    assert.equal(B.localOrigin(url), null, url);
  }
});
