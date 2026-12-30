/* 用已有的 Voice ID 添加音色（model-voice-link.js，issue 169）：哪几家收、和克隆互斥、只有 ID 的音色处处当「没有录音」 */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./model-voice-link.js');
const C = require('./model-cloud-tts.js');
const V = require('./model-voices.js');
const TTS = require('./model-tts.js');

const recorded = (o) => V.makeVoice(Object.assign({id: 'r1', name: '我自己', dur: 7.8, sourceDur: 29, consent: 'self', text: '一句原文'}, o));
const linked = (o) => V.makeVoice(Object.assign({id: 'l1', name: '播客旁白', source: {kind: 'linked'}, consent: 'self',
  links: {qwen: {voiceId: 'demo-voice-1', at: '昨天'}}}, o));

test('收 Voice ID 的服务商：内置八家与自建都收，OpenAI 只有 gpt-4o-mini-tts', () => {
  assert.deepEqual(C.PROVIDERS.filter((p) => L.canLink(p)).map((p) => p.id),
    ['openai', 'elevenlabs', 'minimax', 'google', 'volcengine-speech', 'volcengine', 'qwen', 'moss']);
  const openai = C.providerById('openai');
  assert.deepEqual(openai.models.filter((m) => L.canLink(openai, m.id)).map((m) => m.id), ['gpt-4o-mini-tts']);
  assert.equal(L.canLink(C.customProvider({id: 'my-tts-link', name: '我的服务', url: 'http://localhost:9', models: ['m1']}), 'm1'), true);
  assert.equal(L.canLink(null), false);
  assert.deepEqual([C.capabilities('qwen').clone, C.capabilities('qwen').link], [false, true]);
  assert.equal(C.capabilities('openai', 'tts-1').link, false);
});

test('添加页的服务商列表：已连接的在前，没连的也能先选；建过克隆或填过的那家置灰并写原因', () => {
  const list = L.linkTargets(C.PROVIDERS, ['qwen', 'elevenlabs']);
  assert.deepEqual(list.slice(0, 2).map((t) => [t.id, t.connected, t.disabled]), [['elevenlabs', true, false], ['qwen', true, false]]);
  assert.equal(list.length, 8);
  assert.equal(L.initialTarget(list, 'qwen'), 'qwen');
  assert.equal(L.initialTarget(list, null), null, '不知道是哪家就让人选');
  const v = recorded({cloud: {elevenlabs: {voiceId: 'bc_1'}}, links: {qwen: {voiceId: 'x'}}});
  const mine = L.linkTargets(C.PROVIDERS, ['qwen', 'elevenlabs'], v);
  assert.match(mine.find((t) => t.id === 'elevenlabs').why, /已经在这家建了克隆/);
  assert.match(mine.find((t) => t.id === 'qwen').why, /已经填过/);
  assert.equal(L.initialTarget(mine, 'qwen'), null, '入口那家选不了也让人选');
  assert.equal(L.initialTarget(mine.filter((t) => t.disabled || t.id === 'openai'), null), 'openai', '只剩一家就直接选上');
});

test('ID 只去首尾空白、原样保存；空的不报错只是不能存；同一家同一个 ID 不重复加', () => {
  assert.equal(L.linkAfter(null, 'minimax', 'set', {voiceId: '  Chinese (Mandarin)_Warm_Girl \n'}).minimax.voiceId, 'Chinese (Mandarin)_Warm_Girl');
  assert.deepEqual(L.linkProblem('   ', 'qwen', []), {k: 'empty', line: ''});
  assert.match(L.linkProblem('demo-voice-1', 'qwen', [linked()]).line, /「播客旁白」已经用了这个 ID/);
  assert.equal(L.linkProblem('demo-voice-1', 'elevenlabs', [linked()]), null, '别家的同名 ID 不算重复');
});

test('填了 ID 就能合成：不能克隆的百炼也能用；没填的能选去填；tts-1 不收', () => {
  const v = linked();
  assert.deepEqual([C.cloneStatus(v, 'qwen').k, C.cloneStatus(v, 'qwen').ok], ['linked', true]);
  assert.match(C.valueLine('qwen', {kind: 'my', id: 'l1'}, [v]), /Voice ID · demo-voice-1$/);
  assert.deepEqual(C.validate({engine: 'cloud:qwen', cloudModel: 'cloud:qwen/qwen-audio-3.1-tts-plus', text: '你好', cloudVoice: {kind: 'my', id: 'l1'}}, [v], {}), []);
  const other = C.cloneStatus(v, 'elevenlabs');
  assert.deepEqual([other.k, other.ok, other.fix], ['link', false, 'link'], '没有录音：在能克隆的那家也只能填 ID，不给上传');
  const rec = C.cloneStatus(recorded(), 'qwen');
  assert.deepEqual([rec.k, rec.fix], ['link', 'link']);
  assert.match(rec.line, /不能克隆 · 填上这个声音在它那边的 Voice ID 就能用/);
  const o = linked({links: {openai: {voiceId: 'voice_x'}}});
  assert.equal(C.cloneStatus(o, 'openai', {model: 'cloud:openai/gpt-4o-mini-tts'}).ok, true);
  const old = C.cloneStatus(o, 'openai', {model: 'cloud:openai/tts-1'});
  assert.deepEqual([old.k, old.ok], ['link-model', false]);
  assert.match(old.line, /换成 gpt-4o-mini-tts/);
  assert.equal(C.validate({engine: 'cloud:openai', cloudModel: 'cloud:openai/tts-1', text: '你好', cloudVoice: {kind: 'my', id: 'l1'}}, [o], {}).length, 1);
});

test('没有本人声明就不拿它合成', () => {
  const st = C.cloneStatus(linked({consent: 'unspecified'}), 'qwen');
  assert.deepEqual([st.k, st.ok, st.fix], ['consent', false, 'declare']);
  assert.doesNotMatch(st.line, /上传/);
});

test('填的 ID 与 BaoCut 建的克隆分开：填在能克隆的那家就不再谈上传；换参考段、删克隆都不动它', () => {
  const v = recorded({links: {elevenlabs: {voiceId: 'mine-1'}}, cloud: {google: {voiceId: 'voice_a'}}});
  assert.equal(C.cloneStatus(v, 'elevenlabs').k, 'linked');
  const cloud = C.bindAfter(v, null, 'retake');
  assert.deepEqual([Object.keys(cloud), cloud.google.stale], [['google'], true]);
  assert.equal(C.cloneStatus(Object.assign({}, v, {cloud}), 'elevenlabs').ok, true);
  const gone = Object.assign({}, v, {links: L.linkAfter(v, 'elevenlabs', 'remove')});
  assert.equal(C.cloneStatus(gone, 'elevenlabs').k, 'first', '移除之后可以重新拿录音去建克隆');
  assert.deepEqual(v.links, {elevenlabs: {voiceId: 'mine-1'}}, '不改原对象');
  assert.equal(L.deleteNote([], [], ['MOSS']), 'MOSS 上的克隆 BaoCut 删不了，会留在你的账户里，请到平台上删除。');
  assert.equal(L.deleteNote(['Google Gemini'], ['ElevenLabs']), '会一并删除 Google Gemini 上的克隆。你在 ElevenLabs 建的音色不受影响，只清掉这里记的 Voice ID。');
  assert.equal(L.deleteNote([], []), '');
});

test('只有 ID 的音色没有录音：不冒充时长、试听与种子，本机引擎用不了', () => {
  const v = linked();
  assert.equal(L.hasRecording(v), false);
  assert.deepEqual([v.dur, v.file, v.seed, v.seeds], [0, null, 0, {}]);
  assert.equal(V.metaLine(v), '简体中文 · 没有录音 · 填的 Voice ID · 刚刚');
  assert.equal(V.idLine(v, C.PROVIDERS), '阿里云百炼（Qwen） demo-voice-1（自己填的）');
  const p = V.profileFor('indextts2', v);
  assert.equal(p.ok, false);
  assert.match(p.why, /没有录音，只有 Voice ID/);
  assert.deepEqual(V.voicesBoundTo([v, recorded()], {kind: 'local', id: 'voxcpm2'}).map((x) => x.v.id), ['r1']);
  assert.deepEqual(V.voicesBoundTo([v, recorded()], {kind: 'cloud', id: 'qwen'}).map((x) => x.value), ['demo-voice-1']);
  assert.ok(!TTS.refSources('indextts2', false, [v]).some((s) => s.my), '参考来源的芯片里不列');
  assert.equal(TTS.pickRef({engine: 'indextts2', refText: ''}, 'my:l1', null, [v]).ref, null);
});
