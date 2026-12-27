const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-teleprompter.js');
const TP = window.BC_TELEPROMPTER;
const VP = {w: 1440, h: 900};

test('缺省值与读写归一化：不认识的字段丢掉，越界值夹回范围', () => {
  assert.deepEqual(TP.normalize(null), {text: '', speed: 20, fontSize: 24, mirrored: false, w: 400, h: 540, pos: null});
  assert.deepEqual(TP.normalize({text: 3, speed: 'fast', fontSize: NaN, mirrored: 'yes', w: 10, h: 9999, pos: {x: 'a', y: 2}}),
    {text: '', speed: 20, fontSize: 24, mirrored: false, w: 360, h: 720, pos: null});
  const v = TP.normalize({text: '稿子', speed: 150, fontSize: 1, mirrored: true, w: 900, h: 10, pos: {x: 12.4, y: 30.6}});
  assert.deepEqual(v, {text: '稿子', speed: 100, fontSize: 14, mirrored: true, w: 640, h: 400, pos: {x: 12, y: 31}});
  assert.equal(TP.clampSpeed(19.4), 19);
  assert.equal(TP.clampFontSize(49), 48);
});

test('滚动帧：首帧、倒退与异常值算 0；掉帧最多按 100ms 算', () => {
  assert.deepEqual(TP.getFrame(null, 1000), {elapsedMs: 0, nextTimestamp: 1000});
  assert.deepEqual(TP.getFrame(1000, 1016), {elapsedMs: 16, nextTimestamp: 1016});
  assert.deepEqual(TP.getFrame(1016, 1010), {elapsedMs: 0, nextTimestamp: 1010});
  assert.deepEqual(TP.getFrame(1010, 1510), {elapsedMs: 100, nextTimestamp: 1510});
  assert.deepEqual(TP.getFrame(1010, NaN), {elapsedMs: 0, nextTimestamp: null});
});

test('下一帧位置：按 px/s 推进、不越过底部；最低速的小数位移能累积', () => {
  assert.equal(TP.nextScrollTop(0, 20, 500, 1000), 10);
  assert.equal(TP.nextScrollTop(990, 20, 500, 1000), 1000);
  assert.equal(TP.nextScrollTop(0, 999, 1000, 5000), 100);
  let pos = 0;
  for (let i = 0; i < 60; i++) pos = TP.nextScrollTop(pos, 10, 1000 / 60, 1000);
  assert.ok(Math.abs(pos - 10) < 1e-6, '10 px/s 一秒走 10px，不被整数取整吃掉');
});

test('手动滚动接管：偏移超过 1px 用 DOM；不足 1px 保持自己记的小数位置', () => {
  assert.equal(TP.resolvePosition(10.4, 10), 10.4);
  assert.equal(TP.resolvePosition(10.4, 12), 12);
  assert.equal(TP.resolvePosition(10.4, 9.2), 9.2);
  assert.equal(TP.resolvePosition(10.4, NaN), 10.4);
  assert.equal(TP.resolvePosition(NaN, 7), 7);
  assert.equal(TP.resolvePosition(-5, 0.2), 0.2);
});

test('到底与不足一屏：不足一屏不算到底；滚动位置在容差内算到底', () => {
  assert.equal(TP.maxScrollTop(900, 500), 400);
  assert.equal(TP.maxScrollTop(300, 500), 0);
  assert.equal(TP.isAtEnd(0, 0), false);
  assert.equal(TP.isAtEnd(0, -10), false);
  assert.equal(TP.isAtEnd(399.2, 400), true);
  assert.equal(TP.isAtEnd(398, 400), false);
  assert.equal(TP.isAtEnd(400, 400), true);
});

test('开播从头：光标在末行时底部内边距还差一点，也算在底部；滚动到中途不算', () => {
  /* scrollHeight 2500、clientHeight 539、底部内边距 20：max 是 1961，光标停在末尾时 scrollTop 1939 */
  assert.equal(TP.isAtBottom(1939, 2500, 539, 20), true);
  assert.equal(TP.isAtBottom(1961, 2500, 539, 20), true);
  assert.equal(TP.isAtBottom(1930, 2500, 539, 20), false);
  assert.equal(TP.isAtBottom(1800, 2500, 539, 20), false);
  assert.equal(TP.isAtBottom(0, 500, 539, 20), false, '不足一屏不触发从头');
  assert.equal(TP.isAtBottom(0, 2500, 539, 0), false);
});

test('当前行高亮渐变带：以阅读线为中心、上下各一行，位置随内边距与行高变化且不产生 NaN', () => {
  /* 顶部内边距 16、行高 40：阅读线在 36，渐变带覆盖 36 上下各 40（顶边 -4、高 80） */
  assert.deepEqual(TP.focusBand(16, 40), {center: 36, top: -4, height: 80});
  const b = TP.focusBand(16, 38.4);
  assert.ok(Math.abs(b.center - 35.2) < 1e-9 && Math.abs(b.top - (-3.2)) < 1e-9 && Math.abs(b.height - 76.8) < 1e-9);
  assert.deepEqual(TP.focusBand(0, 40), {center: 20, top: -20, height: 80});
  assert.deepEqual(TP.focusBand(NaN, 40), {center: 20, top: -20, height: 80});
  assert.deepEqual(TP.focusBand(16, 0), {center: 16, top: 16, height: 0});
  assert.deepEqual(TP.focusBand(-10, NaN), {center: 0, top: 0, height: 0});
});

test('窗口位置：默认右侧距 100、竖直居中；记住的位置夹回视口', () => {
  assert.deepEqual(TP.placeWindow(null, {w: 400, h: 540}, VP), {x: 940, y: 180, w: 400, h: 540});
  assert.deepEqual(TP.placeWindow({x: 5000, y: -9}, {w: 400, h: 540}, VP), {x: 1040, y: 0, w: 400, h: 540});
  assert.deepEqual(TP.moveWindow({x: 940, y: 180}, 200, -500, {w: 400, h: 540}, VP), {x: 1040, y: 0});
});

test('拖四角缩放：夹在 360×400 到 640×720；拖左上两角时右下角不动', () => {
  const start = {x: 100, y: 100, w: 400, h: 540};
  assert.deepEqual(TP.resizeBox(start, 'se', 40, 20, VP), {x: 100, y: 100, w: 440, h: 560});
  assert.deepEqual(TP.resizeBox(start, 'nw', -20, -20, VP), {x: 80, y: 80, w: 420, h: 560});
  assert.deepEqual(TP.resizeBox(start, 'sw', -50, 30, VP), {x: 50, y: 100, w: 450, h: 570});
  assert.deepEqual(TP.resizeBox(start, 'ne', 50, -50, VP), {x: 100, y: 50, w: 450, h: 590});
  assert.deepEqual(TP.resizeBox(start, 'se', -9999, -9999, VP), {x: 100, y: 100, w: 360, h: 400});
  assert.deepEqual(TP.resizeBox(start, 'se', 9999, 9999, VP), {x: 100, y: 100, w: 640, h: 720});
  /* 拖出屏幕时边界收住，不把窗口拖出视口 */
  const edge = TP.resizeBox({x: 0, y: 0, w: 400, h: 540}, 'nw', -80, -80, VP);
  assert.deepEqual(edge, {x: 0, y: 0, w: 400, h: 540});
  const right = TP.resizeBox({x: 1040, y: 0, w: 400, h: 540}, 'se', 200, 100, VP);
  assert.ok(right.x + right.w <= VP.w && right.y + right.h <= VP.h);
});
