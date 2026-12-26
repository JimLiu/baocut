const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-recording-prompter.js');
const P = window.BC_REC_PROMPTER;
const VP = {x: 0, y: 0, w: 1440, h: 900};

test('单元：汉字假名谚文按字，泰文按字素，其余按词', () => {
  assert.deepEqual(P.units('打开 BaoCut，看 3 遍。'), ['打', '开', 'BaoCut', '看', '3', '遍']);
  assert.deepEqual(P.units("It's a frame-clock, isn't it?"), ["It's", 'a', 'frame-clock', "isn't", 'it']);
  assert.equal(P.units('ひらがな').length, 4);
  assert.equal(P.units('안녕하세요').length, 5);
  assert.deepEqual(P.units('ที่นี่'), ['ที่', 'นี่']);
  assert.equal(P.units('مرحبا بكم').length, 2);
  assert.deepEqual(P.units('——……'), []);
});

test('切句：空行分段，段里换行也断句，序号连续', () => {
  const d = P.parse('第一句。第二句！\n第三句\n\nHello there. Second one.');
  assert.deepEqual(d.sents.map((s) => s.text.trim()), ['第一句。', '第二句！', '第三句', 'Hello there.', 'Second one.']);
  assert.deepEqual(d.sents.map((s) => s.start), [0, 3, 6, 9, 11]);
  assert.deepEqual(d.paras.map((p) => p.length), [3, 2]);
  assert.deepEqual(d.sents.map((s) => s.br), [false, true, false, false, false]);
  assert.equal(d.total, 13);
  assert.equal(d.words, false);
  assert.equal(P.parse('Hello there. Second one.').words, true);
  const none = P.parse(' \n\n……');
  assert.deepEqual([none.total, none.sents.length, none.paras.length], [0, 0, 0]);
});

test('Markdown 去掉标记，只留要念的字', () => {
  const t = P.stripMarkdown('---\ntitle: x\n---\n# 标题\n\n看**重点**和 [链接](https://example.com)。\n\n- 第一\n2. 第二\n\n```js\nno()\n```\n> 引用 `code`\n\n| a | b |\n|---|---|\n![图](a.png)');
  assert.doesNotMatch(t, /[#*`>]|https|no\(\)|title|---|a\.png/);
  assert.match(t, /^标题\n\n看重点和 链接。\n\n第一\n第二/);
  assert.match(t, /引用 code/);
  assert.equal(P.stripMarkdown('snake_case_name 与 2 * 3 * 4'), 'snake_case_name 与 2 * 3 * 4');
  assert.equal(P.stripMarkdown('这是 *斜体* 与 _另一种_。'), '这是 斜体 与 另一种。');
  const demo = P.parse(P.stripMarkdown(P.DEMO_FILE.text));
  assert.ok(demo.sents.length > 15 && demo.sents.every((s) => !/[#*]/.test(s.text)));
});

test('当前视频的文稿：只取文字，换人另起一段', () => {
  assert.equal(P.fromCues([{sp: 'a', text: '第一句。'}, {sp: 'a', text: '第二句。'}, {sp: 'b', text: 'Hello.'}, {sp: 'b', text: 'World.'}, {sp: 'b', text: ' '}]),
    '第一句。第二句。\n\nHello. World.');
  assert.equal(P.fromCues(null), '');
});

test('改稿之后留在原来那一句，找不到就停在差不多的地方', () => {
  const a = P.parse('一二三。四五六。七八九。');
  assert.equal(P.carry(a, 4, P.parse('新加的开头。一二三。四五六。七八九。')), 9);
  assert.equal(P.carry(a, 4, P.parse('全都换了。')), 4);
  assert.equal(P.carry(a, 4, P.parse('')), 0);
  assert.equal(P.carry(P.parse(''), 0, a), 0);
});

test('打开编辑时光标在正念到的那一句，重复的句子不认错', () => {
  const text = '好。先说一。\n\n好。再说二。\n好。';
  const d = P.parse(text);
  const at = (pos) => P.caretAt(text, d, pos);
  assert.deepEqual([at(0), at(1), at(4), at(5), at(8), at(99)], [0, 2, 8, 10, 15, 15]);
  assert.equal(P.caretAt('', P.parse(''), 0), 0);
  const demo = P.stripMarkdown(P.DEMO_FILE.text), dd = P.parse(demo);
  dd.sents.forEach((x) => assert.ok(demo.slice(P.caretAt(demo, dd, x.start)).startsWith(x.text.trim())));
});

test('上一句先回到本句开头，再往前；下一句到结尾为止', () => {
  const d = P.parse('一二三四。五六七八。');
  assert.equal(P.stepSentence(d, 6, -1), 4);
  assert.equal(P.stepSentence(d, 4, -1), 0);
  assert.equal(P.stepSentence(d, 0, -1), 0);
  assert.equal(P.stepSentence(d, 1, 1), 4);
  assert.equal(P.stepSentence(d, 5, 1), 8);
});

test('字数与时长；超过 10 万字时说明，不截断', () => {
  assert.equal(P.sizeLine(P.parse('字'.repeat(440)), 220).text, '440 字 · 约 2 分钟');
  assert.equal(P.sizeLine(P.parse('one two three'), 140).text, '3 词 · 约 1 秒');
  assert.equal(P.sizeLine(P.parse(''), 220).text, '');
  const over = P.sizeLine({total: 123456, words: false}, 220);
  assert.equal(over.over, true);
  assert.match(over.text, /10 万字.*123,456/);
});

test('速度：没调过时按稿子是字还是词；加减按 10 取整，有上下限', () => {
  assert.equal(P.speedOf({words: false}, null), 220);
  assert.equal(P.speedOf({words: true}, null), 140);
  assert.equal(P.speedOf({words: true}, 300), 300);
  assert.equal(P.nudgeSpeed(220, 1), 230);
  assert.equal(P.nudgeSpeed(60, -1), 60);
  assert.equal(P.nudgeSpeed(400, 1), 400);
});

test('兜底：没有麦克风退到匀速，识别用不了退到有声才滚，都写明原因', () => {
  const at = (mode, env) => P.resolveMode(mode, env).mode;
  assert.equal(at('steady', {mic: false, perm: false}), 'steady');
  assert.equal(P.resolveMode('steady', {mic: false}).note, '');
  assert.equal(at('gated', {}), 'gated');
  assert.equal(at('gated', {mic: false}), 'steady');
  assert.equal(at('follow', {mic: false}), 'steady');
  assert.equal(P.resolveMode('follow', {perm: false}).action.k, 'permission');
  assert.equal(at('follow', {}), 'follow');
  ['missing', 'downloading', 'busy', 'slow', 'failed', 'offline'].forEach((model) => {
    const r = P.resolveMode('follow', {model, size: '680 MB'});
    assert.equal(r.mode, 'gated', model);
    assert.ok(r.note, model);
  });
  assert.equal(at('follow', {langOk: false}), 'gated');
  assert.equal(P.resolveMode('follow', {model: 'missing', size: '680 MB'}).action.label, '下载 680 MB');
  assert.equal(at('gated', {model: 'missing', langOk: false}), 'gated');
});

test('自动滚：匀速一直走，有声才滚停顿时停住，跟随对上之后边念边走', () => {
  const o = {speed: 240, total: 1000, now: 0};
  const run0 = Object.assign(P.initRun(), {playing: true});
  const go = (mode, sec, extra) => { let r = run0; for (let i = 0; i < Math.round(sec * 10); i++) r = P.advance(r, 0.1, Object.assign({mode}, o, extra)); return r; };
  assert.ok(Math.abs(go('steady', 5).pos - 20) < 0.01);
  assert.ok(Math.abs(go('gated', 5).pos - 16.8) < 0.5, '说 4.2 秒停 0.8 秒');
  assert.equal(go('follow', 0.5).pos, 0);
  assert.ok(Math.abs(go('follow', 1.3).pos - 5.2) < 0.01, '两次识别之间按语速往前推，不停在上一次认到的地方');
  assert.ok(Math.abs(go('follow', 5).pos - 16.8) < 0.5, '停顿时不往前推');
  assert.equal(P.moveTo(go('follow', 2), 40, 1000, 'recording', 0).matched, false, '手动挪开之后要重新对上');
  const lost = go('follow', 6, {lost: true});
  assert.equal(lost.pos, 0);
  assert.ok(lost.lostFor > P.LOST_AFTER);
  assert.equal(P.advance(run0, 0.1, {mode: 'steady', speed: 240, total: 0.2, now: 0}).pos, 0.2);
  assert.equal(P.advance(Object.assign({}, run0, {holdUntil: 10}), 0.1, Object.assign({mode: 'steady'}, o)).pos, 0);
});

test('跟着录制走：倒计时回到试讲前的起点，录制中自动滚，暂停停下', () => {
  let r = P.moveTo(P.initRun(), 30, 500, 'launcher', 0); // 先手动挪到第 30 个字
  assert.equal(r.start, 30);
  r = P.toggle(r, 500);
  r = Object.assign({}, r, {pos: 80}); // 试讲滚到 80
  r = P.onPhase(r, 'launcher', 'picker');
  assert.deepEqual([r.pos, r.playing], [80, true]);
  r = P.onPhase(r, 'picker', 'countdown');
  assert.deepEqual([r.pos, r.playing], [30, false]);
  r = P.onPhase(r, 'countdown', 'starting');
  r = P.onPhase(r, 'starting', 'recording');
  assert.equal(r.playing, true);
  r = P.onPhase(Object.assign({}, r, {pos: 90}), 'recording', 'paused');
  assert.deepEqual([r.pos, r.playing], [90, false]);
  r = P.onPhase(r, 'paused', 'recording');
  assert.equal(r.playing, true);
  assert.equal(P.onPhase(r, 'recording', 'finishing').playing, false);
  r = P.onPhase(r, 'recording', 'countdown'); // 重新开始
  assert.deepEqual([r.pos, r.playing], [30, false]);
  assert.equal(P.onPhase(r, 'countdown', 'launcher').pos, 30);
  assert.deepEqual(P.onPhase(r, 'finishing', 'closed'), P.initRun());
});

test('用户自己按了暂停：录制的继续不替他恢复；重新开始之后照常自动滚', () => {
  let r = P.onPhase(P.initRun(), 'starting', 'recording');
  r = P.toggle(r, 500);
  assert.equal(r.held, true);
  r = P.onPhase(P.onPhase(r, 'recording', 'paused'), 'paused', 'recording');
  assert.equal(r.playing, false);
  r = P.onPhase(P.onPhase(r, 'recording', 'starting'), 'starting', 'recording');
  assert.equal(r.playing, true);
  assert.equal(P.toggle(Object.assign(P.initRun(), {pos: 500}), 500).pos, 0);
});

test('手动滚动优先：滚着时停 1.5 秒再接着走，录制中挪位置不改起点', () => {
  const run = Object.assign(P.initRun(), {playing: true, start: 5});
  const r = P.moveTo(run, 60, 500, 'recording', 1000);
  assert.deepEqual([r.pos, r.start, r.holdUntil], [60, 5, 2500]);
  assert.equal(P.moveTo(run, 900, 500, 'recording', 0).pos, 500);
  assert.equal(P.moveTo(P.initRun(), -5, 500, 'paused', 0).pos, 0);
  assert.equal(P.moveTo(P.initRun(), 9, 500, 'paused', 0).start, 0);
});

test('位置与像素按行换算：一行有几句、一句占几行都匀着走', () => {
  const d = P.parse('一二。三四。五六七八九十。');
  // 第一行放下前两句，第三句占两行：第一行四个字、第二行四个字、第三行两个字
  const lines = P.lineMap(d, [[{y: 0, w: 40}], [{y: 0, w: 40}], [{y: 50, w: 80}, {y: 100, w: 40}]]);
  assert.deepEqual(lines, [{y: 0, pos: 0}, {y: 50, pos: 4}, {y: 100, pos: 8}]);
  assert.deepEqual([0, 1, 2, 3, 4, 6, 8, 10].map((p) => P.yAt(lines, p)), [0, 12.5, 25, 37.5, 50, 75, 100, 100]);
  [0, 1.5, 4, 7, 8].forEach((p) => assert.ok(Math.abs(P.posAt(lines, P.yAt(lines, p)) - p) < 1e-9));
  assert.equal(P.posAt(lines, -20), 0);
  assert.deepEqual([3.9, 4, 7.9, 10].map((p) => P.snapLine(lines, p)), [0, 50, 50, 100]);
  assert.deepEqual([P.lineMap(P.parse(''), []), P.yAt([], 3), P.posAt([], 10), P.snapLine([], 1)], [[], 0, 0, 0]);
});

test('当前句切成一个个字词：标点跟着前一个，拼回来一字不差', () => {
  const doc = P.parse('先看，“这个”例子。We call this the frame clock.');
  const cut = doc.sents.map(P.pieces);
  assert.deepEqual(cut[0].map((x) => x.t), ['先', '看，“', '这', '个”', '例', '子。']);
  assert.deepEqual(cut[1].map((x) => x.t), ['We ', 'call ', 'this ', 'the ', 'frame ', 'clock.']);
  assert.equal(cut[1][0].pos, 6);
  doc.sents.forEach((s, i) => { assert.equal(cut[i].map((x) => x.t).join(''), s.text); assert.equal(cut[i].length, s.len); });
});

test('一行一行地走：到头停住', () => {
  const lines = [{y: 0, pos: 0}, {y: 48, pos: 9}, {y: 120, pos: 20}];
  assert.equal(P.stepLine(lines, 0, 1), 9);
  assert.equal(P.stepLine(lines, 9, 1), 20);
  assert.equal(P.stepLine(lines, 12, -1), 9);
  assert.equal(P.stepLine(lines, 9, -1), 0);
  assert.equal(P.stepLine(lines, 24, 1), 24);
  assert.equal(P.stepLine([], 0, -1), 0);
});

test('窗：顶部居中贴菜单栏；不在屏幕上回缺省；缩放不小于 320 × 120', () => {
  assert.deepEqual(P.defaultBox(VP), {x: 400, y: 24, w: 640, h: 240});
  assert.deepEqual(P.placeBox({x: 2000, y: 40, w: 640, h: 240}, VP), P.defaultBox(VP));
  assert.deepEqual(P.placeBox({x: 1200, y: 40, w: 640, h: 240}, VP), {x: 800, y: 40, w: 640, h: 240});
  assert.deepEqual(P.placeBox({x: 10, y: 0, w: 100, h: 50}, VP), {x: 10, y: 24, w: 320, h: 120});
  const b = {x: 400, y: 100, w: 640, h: 240};
  assert.deepEqual(P.resizeBox(b, 'se', 60, 20, VP), {x: 400, y: 100, w: 700, h: 260});
  assert.deepEqual(P.resizeBox(b, 'nw', 900, 900, VP), {x: 720, y: 220, w: 320, h: 120});
  assert.deepEqual(P.resizeBox(b, 'n', 0, -500, VP), {x: 400, y: 24, w: 640, h: 316});
  assert.deepEqual(P.moveBox(b, 9999, -9999, VP), {x: 800, y: 24, w: 640, h: 240});
  assert.deepEqual(P.fullBox(VP), {x: 0, y: 24, w: 1440, h: 876});
});

test('别的小窗缺省位置被压住时让到下面，放不下就不动', () => {
  const box = P.defaultBox(VP);
  assert.equal(P.clearOf({x: 555, y: 230, w: 330, h: 440}, box, VP, 12).y, 276);
  assert.equal(P.clearOf({x: 555, y: 300, w: 330, h: 440}, box, VP, 12).y, 300);
  assert.equal(P.clearOf({x: 555, y: 100, w: 330, h: 440}, Object.assign({}, box, {h: 600}), VP, 12).y, 100);
  assert.equal(P.clearOf({x: 0, y: 0, w: 10, h: 10}, null, VP, 12).y, 0);
});

test('键盘：编辑时只接 Esc，焦点在按钮上时空格让给按钮', () => {
  assert.equal(P.keyAction(' '), 'toggle');
  assert.equal(P.keyAction(' ', {onControl: true}), null);
  assert.equal(P.keyAction('PageDown'), 'next');
  assert.equal(P.keyAction('ArrowUp'), 'line-prev');
  assert.equal(P.keyAction('ArrowRight'), 'faster');
  assert.equal(P.keyAction('ArrowDown', {editing: true}), null);
  assert.equal(P.keyAction('Escape', {editing: true}), 'blur');
  assert.equal(P.keyAction('a'), null);
});

test('读回记住的设置：不认识的值退回缺省，数值收进范围', () => {
  assert.deepEqual(P.merge(null), P.DEFAULTS);
  const v = P.merge({open: true, text: '稿子', mode: 'magic', speed: 9999, size: 10, alpha: 'x', box: {x: 1, y: 2, w: 'a', h: 3}});
  assert.deepEqual([v.open, v.text, v.mode, v.speed, v.size, v.alpha, v.box], [true, '稿子', 'steady', 400, 20, 80, null]);
  assert.deepEqual(P.merge({box: {x: 1, y: 2, w: 3, h: 4}}).box, {x: 1, y: 2, w: 3, h: 4});
  assert.equal(P.pill(true).label, '已打开');
  assert.equal(P.pill(false).state, 'off');
});
