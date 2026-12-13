const {test} = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-music-melody.js');
const M = window.BC_MUSIC_MELODY;
const EXAMPLE = 'X:1\nT:Test\nM:4/4\nL:1/8\nQ:1/4=96\nK:C\nC2 E2 G2 c2 | B2 G2 A4 | A2 F2 D2 G2 | E4 C4 |';
const form = {model: 'yue2-3b', planning: 'full', style: 'quiet piano', seed: ''};
function ready() {
  let s = M.reduce(M.initial(), {type: 'start', key: M.fingerprint(form)});
  return M.reduce(s, {type: 'complete', token: s.token, abc: EXAMPLE});
}
test('only the verified YuE2 symbolic routes offer the proposal', () => {
  assert.ok(M.supported(form));
  assert.ok(M.supported({...form, planning: 'melody'}));
  assert.equal(M.supported({...form, planning: 'off'}), false);
  assert.equal(M.supported({...form, model: 'ace-music-v1-flash'}), false);
  assert.ok(M.supported({...form, model: 'catalog:opaque-id'}, {family: 'yue2'}));
  assert.equal(M.supported({...form, model: 'yue2-unverified'}), false);
  assert.equal(M.supported(form, {family: 'ace_music'}), false);
});
test('continuation needs validation and explicit acceptance of the same revision and frozen form', () => {
  let s = ready(); const key = M.fingerprint(form);
  assert.equal(M.canContinue(s, key), false);
  s = M.reduce(s, {type: 'accept', value: true});
  assert.equal(M.canContinue(s, key), false);
  s = M.reduce(s, {type: 'validate', revision: 1, valid: true});
  s = M.reduce(s, {type: 'accept', value: true});
  assert.ok(M.canContinue(s, key));
  for (const [name, value] of Object.entries({model: 'yue2-q4', mode: 'song', lyrics: 'New words', style: 'brass', seed: '8', targetDurationSec: 45, maxDurationSec: 60, planning: 'melody'})) {
    assert.equal(M.canContinue(s, M.fingerprint({...form, [name]: value})), false, name);
  }
});
test('editing revokes acceptance immediately and ignores stale validation', () => {
  let s = M.reduce(ready(), {type: 'validate', revision: 1, valid: true});
  s = M.reduce(s, {type: 'accept', value: true});
  s = M.reduce(s, {type: 'edit', abc: 'invalid'});
  assert.equal(M.canContinue(s, M.fingerprint(form)), false);
  s = M.reduce(s, {type: 'validate', revision: 1, valid: true});
  assert.equal(s.valid, false);
  s = M.reduce(s, {type: 'validate', revision: 2, valid: false});
  s = M.reduce(s, {type: 'accept', value: true});
  assert.equal(s.accepted, null);
});
test('cancel and a new planning attempt invalidate late results', () => {
  let s = M.reduce(M.initial(), {type: 'start', key: 'a'}); const token = s.token;
  s = M.reduce(s, {type: 'cancel'});
  assert.equal(M.reduce(s, {type: 'complete', token, abc: EXAMPLE}).phase, 'idle');
  s = M.reduce(s, {type: 'start', key: 'b'});
  assert.equal(M.reduce(s, {type: 'complete', token, abc: EXAMPLE}).phase, 'planning');
});
test('timing adapter preserves note/rest positions and concurrent voices without re-parsing ABC', () => {
  const audio = {totalDuration: 1, tracks: [[{cmd: 'program'}, {cmd: 'note', pitch: 60, start: 0.25, duration: 0.25, volume: 127}], [{cmd: 'note', pitch: 64, start: 0.25, duration: 0.5, volume: 64}]]};
  const t = M.timeline(audio, 2);
  assert.equal(t.duration, 2);
  assert.deepEqual(t.notes.map((n) => [n.start, n.seconds, n.pitch]), [[0.5, 0.5, 60], [0.5, 1, 64]]);
  assert.equal(M.timeline(audio, Infinity), null);
  assert.equal(M.timeline({...audio, totalDuration: 100}, 2), null);
  assert.equal(M.timeline({totalDuration: 1, tracks: []}, 2), null);
  assert.equal(M.timeline({totalDuration: 1, tracks: [[{cmd: 'note', pitch: 999, start: 0, duration: 1, volume: 127}]]}, 2), null);
});
test('the pinned ABCJS parser supplies real pitches, tempo and meter for the offline preview', () => {
  const abcjs = require('abcjs');
  function parse(abc) {
    const tune = abcjs.parseOnly(abc)[0], audio = tune.setUpAudio({chordsOff: true, drumsOff: true});
    const meter = tune.getMeterFraction();
    return M.timeline(audio, tune.millisecondsPerMeasure(audio.tempo) / 1000 / (meter.num / meter.den));
  }
  const t = parse(EXAMPLE);
  assert.ok(t);
  assert.equal(t.duration, 10);
  assert.deepEqual(t.notes.slice(0, 4).map((n) => n.pitch), [60, 64, 67, 72]);
  assert.equal(t.voices, 1);
  const waltz = parse('X:1\nM:3/4\nL:1/4\nQ:1/4=120\nK:C\nC z E |');
  assert.equal(waltz.duration, 1.5);
  assert.deepEqual(waltz.notes.map((n) => n.start), [0, 1]);
});
