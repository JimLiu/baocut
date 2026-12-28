const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-composer-recall.js');
const R = global.window.BC_COMPOSER_RECALL;

const up = (text, caret = {before: '', after: text}) => ({key: 'ArrowUp', text, caret});
const down = (text, caret = {before: text, after: ''}) => ({key: 'ArrowDown', text, caret});

test('sent：新的在前，空的与相邻重复的不算', () => {
  assert.deepEqual(R.sent([
    {role: 'user', text: '一'}, {role: 'assistant', text: '好'}, {role: 'user', text: '二'}, {role: 'user', text: ' '}, {role: 'user', text: '二'},
  ]), ['二', '一']);
  assert.deepEqual(R.sent(null), []);
});

test('press：从空输入框往回翻，↓ 回到空输入框', () => {
  const list = ['二', '一'];
  const a = R.press(null, up(''), list);
  assert.equal(a.text, '二');
  const b = R.press(a.at, up('二'), list);
  assert.equal(b.text, '一');
  assert.equal(R.press(b.at, up('一'), list), null);
  const c = R.press(b.at, down('一'), list);
  assert.equal(c.text, '二');
  assert.deepEqual(R.press(c.at, down('二'), list), {text: '', at: null});
});

test('press：写着字、改过了、带修饰键、选中了一段时都不接', () => {
  const list = ['二'];
  assert.equal(R.press(null, up('写到一半'), list), null);
  assert.equal(R.press({index: 0, text: '二'}, up('二改'), list), null);
  assert.equal(R.press(null, {...up(''), modified: true}, list), null);
  assert.equal(R.press(null, {...up(''), caret: null}, list), null);
  assert.equal(R.press(null, down(''), list), null);
});

test('press：多行的先在行间移动', () => {
  const list = ['甲\n乙', '丙'];
  const at = {index: 0, text: '甲\n乙'};
  assert.equal(R.press(at, up('甲\n乙', {before: '甲\n', after: '乙'}), list), null);
  assert.equal(R.press(at, up('甲\n乙', {before: '甲', after: '\n乙'}), list).text, '丙');
});
