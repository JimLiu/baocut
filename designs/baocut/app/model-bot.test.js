const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-home-workspace.js');
require('./model-bot.js');
const B = global.window.BC_BOT;

const NOW = Date.parse('2026-10-31T12:00:00Z');
const item = (id, patch) => ({id, channelId: 'c', title: id, owner: 'agent', priority: 'medium', updatedAt: NOW, steps: [], finishedSteps: [], outputs: [], updates: [], ...patch});

test('状态键：进行中按子状态，已解决按结局，每个键都在对照表里', () => {
  assert.equal(B.statusKey(item('a', {status: 'active', active: {state: 'needsInput'}})), 'needsInput');
  assert.equal(B.statusKey(item('a', {status: 'active'})), 'working');
  assert.equal(B.statusKey(item('a', {status: 'resolved', resolution: {kind: 'dismissed', at: NOW}})), 'dismissed');
  assert.equal(B.statusKey(item('a', {status: 'scheduled'})), 'scheduled');
});

test('任务面板：进行中按子状态分组，空组不列；接下来与定时分开，定时按开始时刻；建议最多 3 条', () => {
  const items = [
    item('w', {status: 'active', active: {state: 'working'}}),
    item('in', {status: 'active', active: {state: 'needsInput'}}),
    item('rv', {status: 'active', active: {state: 'needsReview'}}),
    item('rv2', {status: 'active', active: {state: 'needsReview'}, priority: 'high'}),
    item('bl', {status: 'active', active: {state: 'blocked'}}),
    item('sc2', {status: 'scheduled', startAt: NOW + 2000}),
    item('sc', {status: 'scheduled', startAt: NOW + 1000}),
    item('up', {status: 'upNext'}),
    ...[1, 2, 3, 4].map(n => item('s' + n, {status: 'suggested'})),
  ];
  const s = B.taskSections(items, 'all', NOW, false);
  assert.deepEqual(s.active.map(g => [g.state, g.items.map(i => i.id)]),
    [['needsReview', ['rv2', 'rv']], ['needsInput', ['in']], ['blocked', ['bl']], ['working', ['w']]]);
  assert.deepEqual(s.upNext.map(i => i.id), ['up']);
  assert.deepEqual(s.scheduled.map(i => i.id), ['sc', 'sc2']);
  assert.equal(s.suggested.length, 3);
  assert.deepEqual(B.tabCounts(s), {active: 5, upNext: 1, scheduled: 2, resolved: 0});
});

test('页签：每条任务按状态落到一个页签，建议不落', () => {
  assert.deepEqual(B.TASK_TABS, ['active', 'upNext', 'scheduled', 'resolved']);
  assert.equal(B.tabOf(item('a', {status: 'scheduled'})), 'scheduled');
  assert.equal(B.tabOf(item('a', {status: 'resolved'})), 'resolved');
  assert.equal(B.tabOf(item('a', {status: 'suggested'})), null);
  B.TASK_TABS.forEach(k => assert.ok(B.TAB_LABEL[k], k));
});

test('默认页签：第一个有任务的页签，都空时是进行中', () => {
  const tab = list => B.defaultTab(B.taskSections(list, 'all', NOW, false));
  assert.equal(tab([]), 'active');
  assert.equal(tab([item('s', {status: 'suggested'})]), 'active');
  assert.equal(tab([item('up', {status: 'upNext'}), item('w', {status: 'active', active: {state: 'working'}})]), 'active');
  assert.equal(tab([item('sc', {status: 'scheduled', startAt: NOW + 1000})]), 'scheduled');
  assert.equal(tab([item('d', {status: 'resolved', resolution: {kind: 'done', at: NOW - 1000}})]), 'resolved');
});

test('任务面板：已完成只列 30 天内最近 20 条，其余计数；展开后全列', () => {
  const old = item('old', {status: 'resolved', resolution: {kind: 'done', at: NOW - 40 * 86400000}});
  const recent = Array.from({length: 22}, (_, n) => item('r' + n, {status: 'resolved', resolution: {kind: 'done', at: NOW - n * 1000}}));
  const s = B.taskSections([old, ...recent], 'all', NOW, false);
  assert.equal(s.done.length, 20);
  assert.equal(s.moreDone, 3);
  assert.equal(B.taskSections([old, ...recent], 'all', NOW, true).done.length, 23);
});

test('筛选：我的只看我来做的，智能体的只看交给智能体的', () => {
  const items = [item('u', {status: 'upNext', owner: 'user'}), item('a', {status: 'upNext', owner: 'agent'})];
  assert.deepEqual(B.taskSections(items, 'mine', NOW).upNext.map(i => i.id), ['u']);
  assert.deepEqual(B.taskSections(items, 'agent', NOW).upNext.map(i => i.id), ['a']);
});

test('摘要：等你的任务数从任务算，停下的不算', () => {
  const items = [item('a', {status: 'active', active: {state: 'needsReview'}}), item('b', {status: 'active', active: {state: 'needsInput'}}), item('c', {status: 'active', active: {state: 'blocked'}})];
  const [row] = B.channelSummaries([{id: 'c', unread: true}], items);
  assert.deepEqual([row.unread, row.counts.needsYou], [true, 2]);
});

test('图标：默认 bot 没选过时是 Layers，选了就用选的；没选过的用对话气泡与按 id 取的颜色，每次一样；选了没有的值也退回缺省', () => {
  assert.deepEqual(B.channelLook({id: 'chan_main', kind: 'main'}), {icon: 'Layers', color: null});
  assert.deepEqual(B.channelLook({id: 'chan_main', kind: 'main', icon: 'Heart', color: 'red'}), {icon: 'Heart', color: 'red'});
  const look = B.channelLook({id: 'chan_x', kind: 'custom'});
  assert.equal(look.icon, B.DEFAULT_CHANNEL_ICON);
  assert.ok(B.CHANNEL_COLORS.includes(look.color));
  assert.deepEqual(B.channelLook({id: 'chan_x', kind: 'custom'}), look);
  assert.deepEqual(B.channelLook({id: 'chan_x', kind: 'custom', icon: 'Heart', color: 'red'}), {icon: 'Heart', color: 'red'});
  assert.deepEqual(B.channelLook({id: 'chan_x', kind: 'custom', icon: 'Nope', color: 'teal'}), look);
  assert.equal(B.CHANNEL_ICONS.length, 24);
  assert.equal(new Set(B.CHANNEL_ICONS).size, 24);
  assert.ok(!B.CHANNEL_ICONS.includes('Layers'));
  B.CHANNEL_ICONS.forEach(k => assert.ok(B.CHANNEL_ICON_LABEL[k], k));
  B.CHANNEL_COLORS.forEach(k => assert.ok(B.CHANNEL_COLOR_LABEL[k], k));
});

test('名字：必填、最多 40 字，前后空白不算', () => {
  assert.equal(B.nameError('  '), '给这个 bot 起个名字');
  assert.equal(B.nameError('x'.repeat(41)), '最多 40 个字');
  assert.equal(B.nameError(` ${'x'.repeat(40)} `), null);
});

test('归档与删除确认框里的数：建议不算；归档数没解决的、其中定时的与周期任务，删除数进行中的智能体任务、全部任务与定时', () => {
  const items = [
    item('w', {status: 'active', active: {state: 'working'}}),
    item('r', {status: 'active', active: {state: 'needsReview'}}),
    item('u', {status: 'upNext', owner: 'user'}),
    item('s', {status: 'scheduled'}),
    item('p', {status: 'scheduled', recurring: true}),
    item('d', {status: 'resolved', resolution: {kind: 'done', at: NOW}}),
    item('g', {status: 'suggested'}),
    item('x', {channelId: 'other', status: 'active', active: {state: 'working'}}),
  ];
  assert.deepEqual(B.archiveImpact(items, 'c'), {open: 4, scheduled: 1, recurring: 1});
  assert.deepEqual(B.deleteImpact(items, 'c'), {working: 1, tasks: 6, scheduled: 2});
});

test('新建任务：默认我来做、进接下来；交给智能体并现在开始才直接开始', () => {
  const t = B.newTask({id: 'n', channelId: 'c', title: '  写提纲 ', ...B.NEW_TASK_DEFAULTS}, NOW);
  assert.equal(t.title, '写提纲');
  assert.equal(t.status, 'upNext');
  assert.equal(B.newTask({id: 'n', channelId: 'c', title: 'x', owner: 'user', start: true}, NOW).status, 'upNext');
  assert.equal(B.newTask({id: 'n', channelId: 'c', title: 'x', owner: 'agent', start: true}, NOW).status, 'active');
});

test('快捷操作与下一步一行', () => {
  assert.deepEqual(B.quickActions(item('a', {status: 'upNext'})), ['start', 'markDone', 'dismiss']);
  assert.deepEqual(B.quickActions(item('a', {status: 'active', active: {state: 'blocked'}})), ['refresh', 'markDone', 'dismiss']);
  assert.equal(B.applyAction(item('a', {status: 'upNext'}), 'markDone', NOW).resolution.kind, 'done');
  assert.equal(B.nextLine(item('a', {status: 'active', question: {text: '用哪张？', options: []}})), '用哪张？');
  assert.equal(B.nextLine(item('a', {status: 'resolved', outcome: '好了'})), '好了');
  const next = item('b', {status: 'upNext', dependsOn: ['a'], description: '烧录字幕'});
  assert.equal(B.nextLine(next, [item('a', {status: 'active', title: '翻译'})]), '等「翻译」做完');
  assert.equal(B.nextLine(next, [item('a', {status: 'resolved', title: '翻译'})]), '烧录字幕');
});

test('提示芯片只跟最后一条消息走：之后用户说了话就收起', () => {
  const chips = [{label: '好'}];
  assert.deepEqual(B.openChips([{kind: 'message', role: 'assistant', text: 'x', chips}, {kind: 'work-item-ref', workItemId: 'a'}]), chips);
  assert.equal(B.openChips([{kind: 'message', role: 'assistant', text: 'x', chips}, {kind: 'message', role: 'user', text: 'y'}]), null);
});

test('周期任务：交给智能体，到点自己开工；产物的种类都有图标与文字', () => {
  const task = B.taskFromTemplate({id: 'x', channelId: 'c', template: {title: '每周转录', text: '转录新素材', every: '每周一 09:00', next: now => now + 1000}}, NOW);
  assert.deepEqual([task.status, task.owner, task.startAt, B.tabOf(task)], ['scheduled', 'agent', NOW + 1000, 'scheduled']);
  // 面板行上只有暂停与恢复：它是一条定时，不能「开始」或「标为完成」。
  assert.deepEqual(B.quickActions(task), ['pause']);
  const paused = B.applyAction(task, 'pause', NOW);
  assert.deepEqual([paused.paused, B.quickActions(paused), B.applyAction(paused, 'resume', NOW).paused], [true, ['resume'], false]);
  Object.keys(B.OUTPUT_KIND).forEach(k => assert.ok(B.OUTPUT_KIND[k].icon && B.OUTPUT_KIND[k].label, k));
});

test('同一批任务的标题：语言名单独拆出来，别的标题不拆', () => {
  const batch = {id: 'b', index: 0, language: '日语', title: '发布会'};
  assert.deepEqual(B.splitBatchTitle({title: '发布会 · 上半场 · 日语', batch}), {head: '发布会 · 上半场', tail: ' · 日语'});
  assert.deepEqual(B.splitBatchTitle({title: '改了名', batch}), {head: '改了名', tail: ''});
  assert.deepEqual(B.splitBatchTitle({title: '剪辑 · 第二版'}), {head: '剪辑 · 第二版', tail: ''});
});

test('收进 bot 的会话是一件待你审阅的任务，做完之前不再收第二次', () => {
  const session = {id: 's1', title: '发布会剪辑', messages: [{role: 'user', text: '剪成一分钟'}, {role: 'assistant', text: '好了'}]};
  const task = B.taskFromSession({id: 'x', channelId: 'c', session, marker: {kind: 'fork'}}, NOW);
  assert.equal(B.statusKey(task), 'needsReview');
  assert.match(B.nextLine(task, [task]), /发布会剪辑/);
  assert.equal(B.importedTask([task], 'c', 's1'), task);
  assert.equal(B.importedTask([task], 'other', 's1'), null);
  assert.equal(B.importedTask([{...task, status: 'resolved'}], 'c', 's1'), null);
  assert.equal(B.canImportSession(session), true);
  assert.equal(B.canImportSession({...session, status: 'running'}), false);
  assert.equal(B.canImportSession({...session, messages: []}), false);
});

test('频道设置：没写的项跟随默认', () => {
  assert.deepEqual(B.channelSettings({id: 'c'}), B.CHANNEL_SETTINGS);
  const s = B.channelSettings({id: 'c', settings: {concurrentThreads: 5, currency: 'CNY'}});
  assert.equal(s.concurrentThreads, 5);
  assert.equal(s.currency, 'CNY');
  assert.equal(s.driverId, null);
});

test('记忆用量：按 UTF-8 字节算，九成以上快满，超过上限不能保存', () => {
  const ascii = B.memoryUsage('abc', 'channel');
  assert.equal(ascii.bytes, 3);
  assert.equal(ascii.limit, 16 * 1024);
  assert.equal(B.memoryUsage('中', 'user').bytes, 3);
  assert.equal(B.memoryUsage('', 'user').limit, 8 * 1024);
  const near = B.memoryUsage('a'.repeat(7400), 'user');
  assert.ok(near.near && !near.over);
  assert.match(near.label, /快满了/);
  const over = B.memoryUsage('a'.repeat(8193), 'user');
  assert.ok(over.over && !over.near);
  assert.match(over.label, /^8\.0 KB \/ 8\.0 KB · 太长/);
});

test('右栏宽度：各形态的默认宽，拖过的夹在范围里', () => {
  assert.equal(B.sideWidth('tasks', null, 1200).width, 340);
  assert.equal(B.sideWidth('detail', null, 1200).width, 540);
  assert.equal(B.sideWidth('detail', null, 2000).width, 640);
  assert.ok(B.sideWidth('detail', null, 1200).width > B.sideWidth('tasks', null, 1200).width);
  assert.equal(B.sideWidth('output', null, 1200).width, 760);
  assert.equal(B.sideWidth('tasks', 100, 1200).width, B.SIDE_MIN);
  const wide = B.sideWidth('tasks', 5000, 1200);
  assert.equal(wide.width, 1200 - B.CENTER_MIN);
  assert.equal(wide.max, 1200 - B.CENTER_MIN);
  assert.equal(B.sideWidth('output', null, 600).width, B.SIDE_MIN);
});

test('右栏页签：路由开任务与产物页签，按频道各记一份，回到固定页签时已开的留着', () => {
  let book = {};
  book = B.reconcileSideTabs(book, {id: 'c1', task: 'wi_a'});
  assert.deepEqual(book.c1, {tabs: [{key: 'task:wi_a', kind: 'task', task: 'wi_a'}], active: 'task:wi_a'});
  book = B.reconcileSideTabs(book, {id: 'c1', task: 'wi_a', out: '1'});
  assert.deepEqual(book.c1.tabs.map(t => t.key), ['task:wi_a', 'out:wi_a:1']);
  assert.equal(book.c1.active, 'out:wi_a:1');
  const same = B.reconcileSideTabs(book, {id: 'c1', task: 'wi_a', out: '1'});
  assert.equal(same, book);
  book = B.reconcileSideTabs(book, {id: 'c1'});
  assert.equal(book.c1.active, null);
  assert.equal(book.c1.tabs.length, 2);
  book = B.reconcileSideTabs(book, {id: 'c3', task: 'wi_b'});
  assert.deepEqual(book.c3.tabs.map(t => t.key), ['task:wi_b']);
  assert.equal(book.c1.tabs.length, 2);
  assert.equal(B.sideTabBook({}), 'chan_main');
  assert.equal(B.reconcileSideTabs({}, {id: 'c2'}).c2.active, null);
  assert.equal(B.sideTabFromRoute({task: 'wi_a', out: 'x'}).kind, 'task');
  for (const tab of book.c1.tabs) assert.deepEqual(B.sideTabFromRoute({id: 'c1', ...B.sideTabRoute(tab)}), tab);
  assert.deepEqual(B.sideTabRoute(null), {task: null, out: null});
});

test('关页签：关当前的选右边那个，最后一个选左边，关光了回到固定页签', () => {
  const s = {tabs: ['a', 'b', 'c'].map(key => ({key})), active: 'b'};
  assert.equal(B.closeSideTab(s, 'b').active, 'c');
  assert.equal(B.closeSideTab({...s, active: 'c'}, 'c').active, 'b');
  assert.equal(B.closeSideTab(s, 'a').active, 'b');
  assert.equal(B.closeSideTab({tabs: [{key: 'a'}], active: 'a'}, 'a').active, null);
});

test('固定页签：只有「任务」；关掉后再打开插回来，关掉正选着的选右边那个，关光了是 null', () => {
  assert.deepEqual(B.FIXED_SIDE_TABS, ['tasks']);
  assert.deepEqual(B.openFixedTab([], 'tasks'), ['tasks']);
  assert.deepEqual(B.openFixedTab(['tasks'], 'tasks'), ['tasks']);
  const tabs = [{key: 'task:a'}, {key: 'out:a:0'}];
  assert.equal(B.afterFixedClose(['tasks'], 'tasks', tabs), 'task:a');
  assert.equal(B.afterFixedClose(['tasks'], 'tasks', []), null);
  assert.equal(B.afterFixedClose([], 'tasks', tabs), null);
});

test('占满：左边是当前页签的上一层，右边是当前页签；左栏宽夹在范围里', () => {
  const out = {key: 'out:t:0', kind: 'output', task: 't', index: 0};
  const task = {key: 'task:t', kind: 'task', task: 't'};
  assert.deepEqual(B.fullColumns(out, 'tasks'), {left: {kind: 'task', task: 't'}, right: out});
  assert.deepEqual(B.fullColumns(task, 'tasks'), {left: {kind: 'tasks'}, right: task});
  assert.deepEqual(B.fullColumns(null, 'tasks'), {left: {kind: 'tasks'}, right: null});
  assert.equal(B.sideMode(out, 'tasks'), 'output');
  assert.equal(B.sideMode(task, 'tasks'), 'detail');
  assert.equal(B.sideMode(null, 'tasks'), 'tasks');
  assert.equal(B.fullSplit('task', null, 1400).width, 440);
  assert.equal(B.fullSplit('tasks', 9999, 1400).width, 1400 - B.FULL_RIGHT_MIN);
  assert.equal(B.fullSplit('tasks', 10, 1400).width, B.SIDE_MIN);
});

test('上次退出时被打断的：只数停在这个原因上、还没接着做的', () => {
  const item = (id, active, status = 'active') => ({id, status, active});
  const items = [item('a', {state: 'blocked', code: 'interrupted'}), item('b', {state: 'blocked'}), item('c', {state: 'working'}), item('d', {state: 'blocked', code: 'interrupted'}, 'resolved')];
  assert.deepEqual(B.interrupted(items).map(i => i.id), ['a']);
});

test('输入框的 # 列任务、@ 列做出来的东西；带空白的加引号', () => {
  const items = [
    {id: 'a', title: '剪第一集', status: 'resolved', resolution: {kind: 'done'}, updatedAt: 9, outputs: [{kind: 'video', label: 'EP1 成片'}]},
    {id: 'b', title: 'Cut episode 2', status: 'active', active: {state: 'working'}, updatedAt: 1, outputs: []},
    {id: 'c', title: '并掉的', status: 'resolved', resolution: {kind: 'merged'}, updatedAt: 5, outputs: []},
  ];
  assert.deepEqual(B.composerRefs('#', items).map(r => r.insert), ['#"Cut episode 2"', '#剪第一集']);
  assert.deepEqual(B.composerRefs('#剪', items).map(r => r.id), ['a']);
  assert.deepEqual(B.composerRefs('@', items).map(r => r.insert), ['@"EP1 成片"']);
});

test('一个视频要几种语言：先做的那件做出视频之前其余的等着，做好的计数含待你审阅', () => {
  const mate = (id, index, extra) => item(id, {title: id, batch: {id: 'b', index, language: id, title: '发布会'}, outputs: [], ...extra});
  const en = mate('en', 0, {status: 'active', active: {state: 'working'}});
  const ja = mate('ja', 1, {status: 'upNext'});
  assert.deepEqual(B.batchOf(ja, [ja, en]).map(i => i.id), ['en', 'ja']);
  assert.equal(B.nextLine(ja, [ja, en]), '等「en」做完');
  const ready = {...en, active: {state: 'needsReview'}, outputs: [{kind: 'video'}]};
  assert.equal(B.waitsFor(ja, [ja, ready]), null);
  assert.equal(B.batchReady([ready, ja]), 1);
  assert.deepEqual(B.batchOf(item('x', {}), [en]).map(i => i.id), ['x']);
});
