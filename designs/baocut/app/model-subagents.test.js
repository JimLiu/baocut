const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-subagents.js');
const S = window.BC_SUBAGENTS;
test('a returned dispatch never proves a background task completed', () => {
  assert.equal(S.status({dispatched: true, dispatchStatus: 'completed'}), 'waiting');
  assert.equal(S.status({dispatchStatus: 'failed'}), 'unknown');
  assert.equal(S.status({dispatched: true, progressState: 'running'}), 'waiting');
  assert.equal(S.status({dispatched: true, progressReported: true, progressState: 'running'}), 'running');
  for (const outcome of ['completed', 'failed', 'stopped']) assert.equal(S.status({outcome, progressReported: true, progressState: 'running'}), outcome);
});
test('the inspector isolates conversations and excludes reasoning and private activity', () => {
  const tasks = [{id: 'a', conversationId: 'one', dispatched: true, steps: [
    {kind: 'tool', id: 'read'}, {kind: 'reasoning', text: 'private'}, {kind: 'tool', private: true, id: 'hidden'}]},
    {id: 'b', conversationId: 'two', outcome: 'completed'}, {id: '', conversationId: 'one'}];
  const [task] = S.project(tasks, 'one');
  assert.deepEqual(task.steps, [{kind: 'tool', id: 'read'}]);
  assert.equal(task.state, 'waiting');
  assert.equal(S.project(tasks, 'one').length, 1);
  assert.deepEqual(S.project(tasks, ''), []);
  assert.deepEqual(S.project(null, 'one'), []);
  assert.equal(tasks[0].steps.length, 3);
});
