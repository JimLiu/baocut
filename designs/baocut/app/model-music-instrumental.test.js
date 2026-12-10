const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window = {}; require('./model-music-instrumental.js');
const M = window.BC_MUSIC_INSTRUMENTAL;
const form = {model: 'yue2-3b', mode: 'instrumental', planning: 'melody'};
test('instrumental setup requires consent, a completed adapter and explicit full planning', () => {
  let s = M.initial();
  assert.equal(M.gate(form, s), 'adapter');
  assert.strictEqual(M.transition(s, {type: 'start'}), s);
  assert.strictEqual(M.transition(s, {type: 'complete'}), s);
  s = M.transition(s, {type: 'consent', value: true});
  s = M.transition(s, {type: 'start'});
  assert.equal(s.phase, 'queued');
  assert.equal(M.gate({...form, planning: 'full'}, s), 'adapter');
  s = M.transition(s, {type: 'complete'});
  assert.equal(M.gate(form, s), 'planning');
  assert.equal(M.gate({...form, planning: 'full'}, s), null);
  assert.equal(form.planning, 'melody');
});
test('cancel and failure do not mark an adapter ready; retry needs consent', () => {
  const queued = M.transition(M.transition(M.initial(), {type: 'consent', value: true}), {type: 'start'});
  const canceled = M.transition(queued, {type: 'cancel'});
  assert.equal(canceled.phase, 'missing');
  assert.equal(M.gate(form, canceled), 'adapter');
  let failed = M.transition(queued, {type: 'fail'});
  assert.equal(failed.phase, 'failed');
  failed = M.transition(failed, {type: 'consent', value: false});
  assert.strictEqual(M.transition(failed, {type: 'start'}), failed);
  assert.deepEqual(M.transition(queued, {type: 'reset'}), M.initial());
});
test('song mode and other model families keep their existing planning choices', () => {
  for (const planning of ['off', 'melody', 'full']) {
    assert.equal(M.gate({...form, mode: 'song', planning}, M.initial()), null);
    assert.equal(M.gate({...form, model: 'other', planning}, M.initial()), null);
  }
});
