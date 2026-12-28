const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-agent-background.js');
const B = global.window.BC_AGENT_BACKGROUND;

const SERVER = {id: 'b1', kind: 'shell', description: '启动预览服务', command: 'npm run dev', canStop: true, ago: 372};
const WATCH = {id: 'b2', kind: 'monitor', description: null, command: 'tail -f build.log\n| grep error', canStop: false, ago: 40};

test('items：没有这个字段时是空的', () => {
  assert.deepEqual(B.items({backgroundWork: [SERVER]}), [SERVER]);
  assert.deepEqual(B.items({}), []);
  assert.deepEqual(B.items(null), []);
});

test('title：说明 → 命令第一行 → 种类', () => {
  assert.equal(B.title(SERVER), '启动预览服务');
  assert.equal(B.title(WATCH), 'tail -f build.log');
  assert.equal(B.title({kind: 'monitor'}), '监视');
  assert.equal(B.title({kind: 'something-new'}), '后台工作');
});

test('line：一项只写名字，不止一项先写几项、再写最近开始的', () => {
  assert.equal(B.line([SERVER]), '启动预览服务');
  assert.equal(B.line([SERVER, WATCH]), '2 · tail -f build.log');
  assert.equal(B.line([]), '');
});

test('commandLine：与名字相同时不重复', () => {
  assert.equal(B.commandLine(SERVER), 'npm run dev');
  assert.equal(B.commandLine({kind: 'shell', command: 'npm run dev'}), '');
  assert.equal(B.commandLine({kind: 'other'}), '');
});

test('without：停掉一项；全停了是 null', () => {
  assert.deepEqual(B.without([SERVER, WATCH], 'b1'), [WATCH]);
  assert.equal(B.without([SERVER], 'b1'), null);
});
