const {test}=require('node:test');
const assert=require('node:assert/strict');
const A=require('./model-asr-languages');
test('ASR reuses the shared catalog and uses actual parameter counts',()=>{
  const L=require('./model-languages.js');
  assert.equal(A.data.languages,L.all,'转录不自带语言表');
  assert.equal(A.data.whisper,L.whisper);
  assert.equal(A.data.qwen,L.qwen);
  assert.equal(A.codes('whisper-large-v3').length,100);
  assert.equal(A.codes('whisper-turbo').length,100);
  assert.equal(A.codes('qwen3-asr-0.6b').length,30);
  assert.equal(A.codes('qwen3-asr-1.7b').length,30);
  assert.equal(A.codes('cohere-transcribe-2-nano').length,14);
  assert.equal(A.resolve('cohere-transcribe-2','yue'),'auto');
  const L2=require('./model-languages.js');
  assert.equal(A.codes('moss-transcribe').length,L2.all.length-2,'MOSS 可选整份目录的主语种');
  assert.ok(!A.codes('moss-transcribe').includes('zh-Hant')&&!A.codes('moss-transcribe').includes('pt-PT'));
  for(const code of [...L2.whisper,...L2.qwen])assert.ok(A.codes('moss-transcribe').includes(code),code);
});
test('model changes preserve compatible values and reset incompatible values to Auto',()=>{
  assert.equal(A.resolve('qwen3-asr-1.7b','ja'),'ja');
  assert.equal(A.resolve('qwen3-asr-1.7b','uk'),'auto');
  assert.equal(A.resolve('qwen3-asr-1.7b','yue'),'yue');
  assert.equal(A.resolve('qwen3-asr-1.7b','zh-Hant'),'zh');
  assert.equal(A.resolve('moss-transcribe','ja'),'ja','用户指定的语言优先');
  assert.equal(A.resolve('moss-transcribe','zh-Hant'),'zh');
  assert.equal(A.resolve('moss-transcribe','auto'),'auto');
  assert.equal(A.resolve('cloud:unknown','ja'),'ja','unknown is not proof of incompatibility');
});
test('packs that cannot detect the language have no Auto and start unselected',()=>{
  const pack='tinyasr-en-es-it-pt';
  assert.deepEqual(A.codes(pack),['en','es','it','pt']);
  assert.deepEqual([A.required(pack),A.initial(pack)],[true,'']);
  assert.ok(!A.groups(pack,'',[],'').flatMap(g=>g.items).some(l=>l.code==='auto'));
  assert.deepEqual([A.resolve(pack,'es'),A.resolve(pack,'auto'),A.resolve(pack,'ja')],['es','','']);
  assert.match(A.note(pack),/不会自动检测/);
  // 只认一种语言的包不用选；SenseVoice 自己认；别的模型不受影响
  assert.deepEqual([A.codes('tinyasr-zh'),A.required('tinyasr-zh'),A.initial('tinyasr-zh')],[['zh'],false,'auto']);
  assert.deepEqual([A.codes('sensevoice-small').length,A.required('sensevoice-small')],[5,false]);
  assert.deepEqual([A.codes('cloud:unknown'),A.required('cloud:unknown'),A.required('whisper-turbo')],[[],false,false]);
  // 每个包的语言都在共用目录里
  const D=require('./model-languages.js');
  ['ar','en-es-it-pt','en-fa','en-km','en-ru-uk','fr-de','hi-mr-ur','id-ms','pl-cs-sk','tr-az','uz','zh']
    .flatMap(p=>A.codes('tinyasr-'+p)).forEach(c=>assert.ok(D.find(c),c));
});
test('recent languages remain first, deduplicated, bounded and model-filtered',()=>{
  assert.deepEqual(A.recent(['uk','ja','uk','en','de','fr','es','auto']),['uk','ja','en','de','fr']);
  const groups=A.groups('qwen3-asr-1.7b','',['uk','ja','en']);
  assert.deepEqual(groups[0].items.map(l=>l.code),['ja','en']);
  assert.equal(groups[1].items[0].code,'auto');
  assert.equal(groups.flatMap(g=>g.items).length,31);
  assert.equal(A.groups('whisper-large-v3','українська',[])[1].items[0].code,'uk');
  const moss=A.groups('moss-transcribe','',[]);
  assert.equal(moss[1].items[0].code,'auto','MOSS 默认仍是 Auto，排在最前');
  assert.equal(moss.flatMap(g=>g.items).length,A.codes('moss-transcribe').length+1);
});
test('the note under the field explains MOSS verbatim transcription',()=>{
  assert.match(A.note('moss-transcribe'),/默认 Auto 自动检测；指定后 MOSS 按该语言逐字转写/);
  assert.match(A.note('qwen3-asr-1.7b'),/^可指定 30 种语言/);
  assert.match(A.note('cloud:unknown'),/尚未声明语言范围/);
});
