const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-subtitle-workbench.js');
const M = window.BC_SUBTITLE_WORKBENCH;
test('folder preview filters media, deduplicates sources and allocates stable collision-free stems', () => {
  const rows = M.enqueue([], [{path: 'a/talk.wav'}, {path: 'b/TALK.mp3'}, {path: 'a/talk.wav'}, {path: 'a/notes.txt'}, {path: 'C:\\clips\\talk.wav'}]);
  assert.deepEqual(rows.map(x => x.output), ['talk', 'TALK-2', 'talk-3']);
  assert.equal(M.enqueue(rows, [{path: 'b/talk-2.m4a'}])[3].output, 'talk-2-2');
  assert.equal(M.enqueue([], [{path: 'C:\\字幕\\CON.wav'}])[0].output, '_CON');
  assert.deepEqual(rows.map(x => x.state), ['queued', 'queued', 'queued']);
});
test('one active file; failure does not stop others; stopping preserves completed outputs; retry is explicit', () => {
  let rows = M.start(M.enqueue([], [{path: 'one.wav'}, {path: 'bad.wav', failDemo: true}, {path: 'three.mp3'}]));
  assert.deepEqual(M.start(rows), rows);
  rows = M.advance(M.advance(rows));
  assert.deepEqual(rows.map(x => x.state), ['done', 'failed', 'running']);
  rows = M.stop(rows);
  assert.deepEqual(rows.map(x => x.state), ['done', 'failed', 'stopped']);
  rows = M.advance(M.advance(M.start(M.retry(rows))));
  assert.deepEqual(rows.map(x => x.state), ['done', 'done', 'done']);
  assert.deepEqual(rows.map(x => x.attempts), [1, 2, 2]);
});
test('SRT review preserves cue identifiers, exact timestamps, multilingual text and line breaks', () => {
  const source = '\uFEFF7\r\n00:00:01,010 --> 00:00:02,500\r\nHola\r\nmundo\r\n\r\n9\r\n00:00:03,000 --> 00:00:04,000\r\n字幕';
  const cues = M.parse(source);
  const changed = M.review(cues, '7', 'Hola,\nmundo.');
  assert.equal(cues[0].text, 'Hola\nmundo');
  assert.deepEqual(changed.map(c => [c.id, c.time]), cues.map(c => [c.id, c.time]));
  assert.equal(M.parse(M.serialize(changed))[1].text, '字幕');
  assert.equal(M.review(changed, '7', changed[0].original)[0].text, cues[0].text);
});
test('malformed or destructive cue edits are rejected instead of inventing timings', () => {
  for (const source of ['', '1\n00:00:02,000 --> 00:00:01,000\nText', '1\n00:99:00,000 --> 00:99:01,000\nText', '1\n00:00:01,000 --> 00:00:02,000', '1\n00:00:01,000 --> 00:00:02,000\na\n\n1\n00:00:03,000 --> 00:00:04,000\nb']) assert.throws(() => M.parse(source), /invalid-srt/);
  assert.throws(() => M.serialize([{id: '1', time: '', text: ''}]), /invalid-text/);
  assert.throws(() => M.serialize([{id: '1', time: '', text: 'a\n\nb'}]), /invalid-text/);
});
