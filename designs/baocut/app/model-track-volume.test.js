const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-track-volume.js');
const V = global.window.BC_TVOL;

test('clamp：取整、夹在 0–400，读不出回 100', () => {
  assert.equal(V.clamp(72.4), 72);
  assert.equal(V.clamp(-5), 0);
  assert.equal(V.clamp(999), 400);
  assert.equal(V.clamp('abc'), 100);
  assert.equal(V.of(undefined), 100);
  assert.equal(V.of(null), 100);
});

test('adjusted：只有不等于 100% 才算调过', () => {
  assert.equal(V.adjusted(undefined), false);
  assert.equal(V.adjusted(100), false);
  assert.equal(V.adjusted(70), true);
  assert.equal(V.adjusted(0), true);
});

test('db：0 是 −∞，100% 是 0 dB，减半约 −6 dB，翻倍约 +6 dB', () => {
  assert.equal(V.db(0), '−∞ dB');
  assert.equal(V.db(100), '0 dB');
  assert.equal(V.db(50), '−6.0 dB');
  assert.equal(V.db(200), '+6.0 dB');
  assert.equal(V.db(70), '−3.1 dB');
});

test('icon：静音与 0 划掉，低于 100 一道弧，100 两道，高于 100 三道', () => {
  assert.equal(V.icon(100, true), 'vol0');
  assert.equal(V.icon(0, false), 'vol0');
  assert.equal(V.icon(40, false), 'vol1');
  assert.equal(V.icon(undefined, false), 'vol2');
  assert.equal(V.icon(150, false), 'vol3');
});

test('tip 与 toast 写出当前值与变化', () => {
  assert.equal(V.tip('旁白', 70, false), '「旁白」音量 70% · −3.1 dB · 点开调整');
  assert.equal(V.tip('旁白', 70, true), '「旁白」已静音 · 点开调音量或取消静音');
  assert.equal(V.toast('配乐', undefined, 40), '「配乐」音量 100% → 40%');
});

test('effective：片段音量与轨道音量相乘', () => {
  assert.equal(V.effective(80, 50), 40);
  assert.equal(V.effective(undefined, 150), 150);
  assert.equal(V.effective(200, 200), 400);
});
