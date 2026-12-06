const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-time.js');
require('./model-agent.js');
require('./model-tool-targets.js');
require('./model-space.js');
require('./model-space-groups.js');
const SP = global.window.BC_SPACE;
const G = global.window.BC_SPACE_GROUPS;

const dirs = [{id: 'd1', name: '科浪访谈', path: '~/BaoCut/科浪访谈/'}, {id: 'd2', name: '新品发布', path: '~/BaoCut/新品发布/'}];
const movies = [
  {id: 'm1', title: '双语版', dir: 'd1', folder: '双语版', status: 'complete', src: {res: '1920×1080', bytes: 1000, path: '~/BaoCut/科浪访谈/双语版/a.mp4', state: 'ok'}, mtime: 120},
  {id: 'm2', title: '主视频', dir: 'd2', status: 'transcribing', progress: 45, src: {bytes: 7000, path: '~/Movies/keynote.mov', state: 'ok'}, mtime: 12},
  {id: 'm5', title: '回顾', dir: 'd2', status: 'complete', src: {state: 'ok'}, mtime: 11520, archived: true},
  {id: 'm6', title: '切片', dir: 'd1', status: 'complete', src: {bytes: 300, path: '~/BaoCut/科浪访谈/切片/b.mp4', state: 'ok'}, origin: {project: 'm1'}, mtime: 10080},
];
const outputs = [
  {id: 'o1', kind: 'final', name: '双语版.mp4', dir: 'd1', movie: 'm1', status: 'stale', bytes: 500, mtime: 60},
  {id: 'o2', kind: 'subtitle', name: '英文字幕.srt', dir: 'd1', movie: 'm1', bytes: 20, mtime: 18},
  {id: 'o3', kind: 'final', name: '切片.mp4', dir: 'd1', movie: 'm6', bytes: 200, mtime: 30},
  {id: 'o4', kind: 'template', name: '访谈模板', dir: 'd1', movie: 'm1', mtime: 400},
  {id: 'o5', kind: 'doc', name: '回顾稿.md', dir: 'd2', movie: 'm5', mtime: 9000},
  {id: 'o6', kind: 'subtitle', name: '回顾字幕.srt', dir: 'd2', movie: 'm5', mtime: 9100},
  {id: 't1', kind: 'audio', name: '合成语音 1.wav', toolId: 'tts', bytes: 40, mtime: 5},
  {id: 't2', kind: 'audio', name: '合成语音 2.wav', toolId: 'tts', bytes: 60, mtime: 7},
  {id: 'x1', kind: 'image', name: '橘猫.png', status: 'generating', mtime: 0},
  {id: 'l1', kind: 'clip', name: '航拍.mov', lib: 'f1', libName: '素材库', bytes: 9000, mtime: 2000},
  {id: 'l2', kind: 'image', name: '海报.jpg', lib: 'f1', libName: '素材库', bytes: 10, mtime: 3000},
];
const ctx = {dirs: Object.fromEntries(dirs.map((d) => [d.id, d])), movies: Object.fromEntries(movies.map((m) => [m.id, m])),
  toolName: (id) => (id === 'tts' ? '文字转语音' : null), trashedMovies: new Set(['m5'])};
const all = (marks) => SP.items({movies, outputs, dirs, marks});
const live = (list) => list.filter((it) => !it.trashed);
const keys = (nodes) => nodes.map((n) => n.key);

test('分组：视频连同名下文件与切出的短视频成一组；散文件按来处成堆，一个文件不成堆', () => {
  const top = G.tree(live(all()), ctx);
  const m1 = top.find((n) => n.key === 'm1');
  assert.equal(m1.type, 'movie');
  assert.deepEqual(m1.children.map((c) => c.key).sort(), ['m6', 'o1', 'o2'], '短视频挂在父视频下，模板不收');
  assert.deepEqual(m1.children.find((c) => c.key === 'm6').children.map((c) => c.key), ['o3'], '短视频带着自己的文件');
  assert.ok(!top.some((n) => n.key === 'm6'), '短视频不再单独占顶层');
  const tts = top.find((n) => n.key === 'g:tool:tts');
  assert.deepEqual([tts.type, tts.bucket.name, tts.children.length], ['bucket', '文字转语音', 2]);
  const gone = top.find((n) => n.key === 'g:movie:m5');
  assert.deepEqual([gone.bucket.name, gone.bucket.desc], ['「回顾」的文件', '视频在回收站'], '视频进了回收站，它的文件还认这部视频');
  assert.ok(top.some((n) => n.key === 'g:lib:f1'), '索引文件夹成一堆');
  assert.ok(top.some((n) => n.key === 'o4' && n.type === 'item'), '只有一个文件的堆不成堆（模板留在顶层）');
  assert.ok(top.some((n) => n.key === 'x1' && n.type === 'item'));
});

test('大小：视频只算项目目录里的；链接在项目外的原始素材单记，不算进组', () => {
  const m2 = G.tree(live(all()), ctx).find((n) => n.key === 'm2');
  assert.deepEqual([G.stats(m2).bytes, G.stats(m2).outside], [0, 7000]);
  const by = Object.fromEntries(all().map((it) => [it.id, it]));
  assert.deepEqual([by.m1.own, by.m1.outside, by.m1.bytes], [1000, null, 1000], '规格列仍写源文件大小');
});

test('统计：组的条目、大小与最近活动含短视频；明细先写短视频', () => {
  const m1 = G.tree(live(all()), ctx).find((n) => n.key === 'm1');
  const s = G.stats(m1);
  assert.deepEqual(s.ids.sort(), ['m1', 'm6', 'o1', 'o2', 'o3']);
  assert.equal(s.bytes, 1000 + 300 + 500 + 20 + 200);
  assert.equal(s.activity, 18);
  assert.equal(G.summaryText(m1), '短视频 1 · 成片 2 · 字幕 1');
  assert.equal(G.countText(m1), '1 支短视频、3 个文件');
  assert.equal(G.memberCount(m1), 4);
});

test('筛选：组名对上整组留下；只靠文件对上的留下那几个并标 via，摊平时自动展开', () => {
  const top = G.tree(live(all()), ctx);
  const byName = G.filter(top, (it) => it.name.indexOf('双语') >= 0);
  const m1 = byName.find((n) => n.key === 'm1');
  assert.equal(m1.children.length, 3, '视频名对上：整组');
  assert.ok(!m1.via);
  const bySub = G.filter(top, (it) => it.name.indexOf('英文字幕') >= 0);
  assert.deepEqual(keys(bySub), ['m1']);
  assert.deepEqual([bySub[0].via, keys(bySub[0].children)], [true, ['o2']]);
  const rows = G.flatten(bySub, new Set());
  assert.deepEqual(rows.map((r) => [r.node.key, r.depth]), [['m1', 0], ['o2', 1]]);
});

test('排序：顶层按大小从大到小（未知在后）；组里短视频在前，文件按成片 · 字幕 … 的次序', () => {
  const top = G.sortTree(G.tree(live(all()), ctx), 'size');
  assert.deepEqual(keys(top).slice(0, 3), ['g:lib:f1', 'm1', 'g:tool:tts']);
  assert.ok(['x1', 'o4', 'm2', 'g:movie:m5'].every((k) => keys(top).indexOf(k) > 2), '大小未知的在最后');
  const recent = G.sortTree(G.tree(live(all()), ctx), 'recent');
  assert.deepEqual(keys(recent.find((n) => n.key === 'm1').children), ['m6', 'o1', 'o2']);
});

test('摊平：只展开记下的组；「全部展开」拿到每个有子节点的 key', () => {
  const top = G.sortTree(G.tree(live(all()), ctx), 'recent');
  assert.equal(G.flatten(top, new Set()).length, top.length);
  const open = G.flatten(top, new Set(['m1']));
  const at = open.findIndex((r) => r.node.key === 'm1');
  assert.deepEqual(open.slice(at, at + 4).map((r) => [r.node.key, r.depth]), [['m1', 0], ['m6', 1], ['o1', 1], ['o2', 1]]);
  const deep = G.flatten(top, new Set(G.groupKeys(top)));
  assert.ok(deep.some((r) => r.node.key === 'o3' && r.depth === 2), '短视频的文件在第二层');
  assert.equal(G.find(top, 'm6').key, 'm6');
});

test('选择：勾一组 = 它里面的全部条目；部分选中是半选；全选与取消', () => {
  const top = G.tree(live(all()), ctx);
  const m1 = top.find((n) => n.key === 'm1');
  let sel = G.toggle(new Set(), m1);
  assert.deepEqual(Array.from(sel).sort(), ['m1', 'm6', 'o1', 'o2', 'o3']);
  assert.equal(G.stateOf(m1, sel), 'all');
  sel.delete('o2');
  assert.equal(G.stateOf(m1, sel), 'some');
  sel = G.toggle(sel, m1);
  assert.equal(G.stateOf(m1, sel), 'all', '半选时再点一下补齐');
  sel = G.toggle(sel, m1);
  assert.equal(sel.size, 0);
  assert.equal(G.stateOfAll(top, sel), 'none');
  sel = G.toggleAll(sel, top);
  assert.equal(G.stateOfAll(top, sel), 'all');
  assert.equal(G.toggleAll(sel, top).size, 0);
  const s = G.selection(new Set(['m1', 'o1', 'l1', 'nope']), all());
  assert.deepEqual([s.videos, s.files, s.bytes, s.readOnly, s.text], [1, 2, 1000 + 500 + 9000, 1, '1 部视频、2 个文件']);
});

test('移入回收站：索引文件夹只读、还在跑的与正在打开的视频挡住，说明原因', () => {
  const by = Object.fromEntries(all().map((it) => [it.id, it]));
  assert.equal(G.trashBlock(by.l1), '索引文件夹里的文件只读');
  assert.equal(G.trashBlock(by.m2), '转录还在进行');
  assert.equal(G.trashBlock(by.x1), '还在生成');
  assert.equal(G.trashBlock(by.m1, {open: new Set(['m1'])}), '正在编辑器里打开');
  assert.equal(G.trashBlock(by.o1), null);
  const p = G.partitionTrash([by.o1, by.l1, by.m5], {});
  assert.deepEqual([p.ok.map((it) => it.id), p.blocked.map((b) => b.it.id)], [['o1'], ['l1']], '已经在回收站里的不重复移');
});

test('清理一组：按类型勾选名下文件，视频本身与短视频另算；挡住的不进计划', () => {
  const m1 = G.tree(live(all()), ctx).find((n) => n.key === 'm1');
  const o = G.cleanupOptions(m1);
  assert.equal(o.self.id, 'm1');
  assert.deepEqual(o.kinds.map((k) => [k.kind, k.n, k.bytes]), [['final', 1, 500], ['subtitle', 1, 20]]);
  assert.deepEqual([o.shorts.n, o.shorts.files, o.shorts.bytes], [1, 1, 500]);
  const files = G.cleanupPlan(m1, {self: false, kinds: new Set(['final', 'subtitle']), shorts: false});
  assert.deepEqual([files.ids, files.videos, files.files, files.bytes], [['o1', 'o2'], 0, 2, 520]);
  const whole = G.cleanupPlan(m1, {self: true, kinds: new Set(['final', 'subtitle']), shorts: true}, {open: new Set(['m6'])});
  assert.deepEqual(whole.ids.sort(), ['m1', 'o1', 'o2', 'o3']);
  assert.deepEqual(whole.blocked.map((b) => [b.it.id, b.reason]), [['m6', '正在编辑器里打开']]);
});

test('归入视频：文件移进那部视频的素材目录，收进那一组；候选里同项目的在前', () => {
  const by = Object.fromEntries(all().map((it) => [it.id, it]));
  assert.ok(G.canAssign(by.t1));
  assert.ok(!G.canAssign(by.l1) && !G.canAssign(by.m1) && !G.canAssign(by.x1));
  const t = G.assignTargets(all(), ['o5'], dirs);
  assert.equal(t.some((x) => x.id === 'm5'), false, '回收站里的视频不是候选');
  assert.equal(t[0].dir, 'd2', '同项目的在前');
  const moved = all({assign: {t1: 'm1'}});
  const t1 = moved.find((it) => it.id === 't1');
  assert.deepEqual([t1.movie, t1.dir, t1.file], ['m1', 'd1', '双语版/素材/合成语音 1.wav']);
  const top = G.tree(live(moved), ctx);
  assert.ok(G.find(top, 'm1').children.some((c) => c.key === 't1'));
  assert.ok(!top.some((n) => n.key === 'g:tool:tts'), '只剩一个文件的堆不成堆');
});

test('未归入视频与清空回收站：散文件单独成类；永久删除的不再投影；大小排序', () => {
  const list = all();
  assert.deepEqual(SP.looseOf(list).map((it) => it.id).sort(), ['o5', 'o6', 't1', 't2', 'x1'], '不含模板与索引文件夹');
  assert.equal(SP.counts(list).loose, 5);
  assert.deepEqual(SP.view(list, {cat: 'loose', sort: 'name'}).map((it) => it.id).length, 5);
  const purged = all({purged: {m5: true, o5: true}});
  assert.ok(!purged.some((it) => it.id === 'm5' || it.id === 'o5'));
  assert.deepEqual(SP.view(list, {cat: 'audio', sort: 'size'}).map((it) => it.id), ['t2', 't1']);
  const st = G.storage(list, ctx);
  assert.equal(st.biggest.key, 'm1', '索引文件夹里的不归 BaoCut 管，不算占用');
  assert.equal(st.bytes, 1000 + 300 + 500 + 20 + 200 + 40 + 60);
  assert.equal(st.trashBytes, 0);
});
