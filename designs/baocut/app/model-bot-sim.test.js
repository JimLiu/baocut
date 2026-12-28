const test = require('node:test');
const assert = require('node:assert');
global.window = {};
require('./model-home-workspace.js');
require('./model-bot.js');
require('./model-bots.js');
require('./model-bot-sim.js');
const M = global.window.BC_BOT_SIM;

const NOW = 1000;
const READY = {'link-download': 'ready', transcription: 'ready', speech: 'ready', 'image-generation': 'ready', 'screen-recording': 'ready'};
const start = (work, patch) => M.startWork(work, {id: 'w', channelId: 'c', lang: '简体中文', saveDir: '~/Movies/BaoCut', now: NOW, text: 'x', ...patch});
/** 一直走到停下、要问或做完。 */
const run = (item, env) => { for (let n = 0; n < 20; n++) { const next = M.advance(item, env, NOW + n); if (next === item) break; item = next; } return item; };

test('拆输入：一条消息里几个链接就是几件任务，重复的只算一个', () => {
  const r = M.intake({definitionId: 'subtitle-translate', text: 'https://a.example/1 和 https://a.example/2，还有 https://a.example/1'});
  assert.deepEqual(r.works.map(w => [w.kind, w.link]), [['subtitles', 'https://a.example/1'], ['subtitles', 'https://a.example/2']]);
  assert.match(r.say, /^2 个分开做/);
  assert.equal(M.shortLink('https://www.a.example/x/'), 'a.example/x');
});

test('剪辑：几个素材合成一件；字幕：几个文件各一件', () => {
  const files = ['~/a/one.mp4', '~/a/two.mp4'];
  assert.deepEqual(M.intake({definitionId: 'video-edit', text: '', files}).works.map(w => w.source), ['one 等 2 个素材']);
  assert.equal(M.intake({definitionId: 'subtitle-translate', text: '', files}).works.length, 2);
});

test('没给视频就先要；场景 bot 不猜', () => {
  const r = M.intake({definitionId: 'subtitle-translate', text: '帮我翻译'});
  assert.equal(r.works.length, 0);
  assert.match(r.say, /链接/);
});

test('通用助手：按话里的词挑做法；只有链接时问一句，下一句接着用那个链接', () => {
  const g = (text, patch) => M.intake({definitionId: 'general', text, ...patch});
  assert.equal(g('把这个视频做成双语字幕：https://a.example/1').works[0].kind, 'subtitles');
  const asked = g('https://a.example/1');
  assert.equal(asked.works.length, 0);
  assert.equal(asked.chips.length, 3);
  assert.deepEqual(g('切成短视频', {keep: asked.keep}).works.map(w => [w.kind, w.link]), [['shorts', 'https://a.example/1']]);
  assert.equal(g('写一份下周的选题清单').works[0].kind, 'general');
  assert.equal(g('把这场会整理成纪要：https://a.example/1').works[0].kind, 'notes');
  assert.match(g('写一份会议纪要').say, /录音或录像/);
  assert.equal(g('现在几点？').works.length, 0);
});

test('导出：用户开口才有；没有做好的视频时不当成导出', () => {
  assert.equal(M.intake({definitionId: 'subtitle-translate', text: '导出字幕文件', hasVideo: true}).works[0].kind, 'export');
  assert.equal(M.intake({definitionId: 'subtitle-translate', text: '导出字幕文件', hasVideo: false}).works.length, 0);
});

test('字幕任务走到完成：交可编辑的视频与下载的原视频，没有导出成片或字幕文件', () => {
  const done = run(start({kind: 'subtitles', source: 'a.example/1', link: 'https://a.example/1'}), {setup: READY});
  assert.equal(done.status, 'resolved');
  assert.deepEqual(done.outputs.map(o => o.kind), ['video', 'file']);
  assert.ok(!done.outputs.some(o => /\.srt|成片/.test(o.label)));
  assert.equal(done.finishedSteps.length, 5);
  assert.ok(M.fillsProject(done));
  assert.equal(start({kind: 'subtitles', source: 'one', link: null}).steps[0].text, '转写', '给文件时没有下载这步');
});

test('缺准备项：停在那一步并带上能点的按钮，弄好后接着做', () => {
  const stopped = run(start({kind: 'subtitles', source: 'a', link: 'https://a.example/1'}), {setup: {...READY, 'link-download': 'missing'}});
  assert.equal(stopped.active.state, 'blocked');
  assert.deepEqual([stopped.fix.id, stopped.fix.need], ['setup', 'link-download']);
  assert.equal(M.resume(stopped, 'speech'), stopped);
  assert.equal(run(M.resume(stopped, 'link-download'), {setup: READY}).status, 'resolved');
});

test('任务的 Agent 用不了：停下，不换别的；换过默认模型的写明实际用的', () => {
  const stopped = M.advance(start({kind: 'edit', source: 'a'}), {setup: READY, problem: 'Codex 没有安装'}, NOW);
  assert.deepEqual([stopped.active.reason, stopped.fix.id], ['Codex 没有安装', 'bot-settings']);
  assert.equal(M.advance(start({kind: 'edit', source: 'a'}), {setup: READY, usedModel: 'Sonnet 5.6'}, NOW).usedModel, 'Sonnet 5.6');
});

test('做视频：先问方案，付费那步再问；叫停就停下', () => {
  const env = {setup: {...READY, speech: 'paid'}};
  const asked = run(start({kind: 'make', source: '主题'}), env);
  assert.equal(asked.active.state, 'needsInput');
  assert.match(asked.question.text, /方案/);
  const paid = run(M.answer(asked, '就这样做', NOW), env);
  assert.match(paid.question.text, /付费/);
  assert.equal(M.answer(paid, M.STOP_LABEL, NOW).active.state, 'blocked');
  assert.equal(run(M.answer(paid, '继续', NOW), env).status, 'resolved');
});

test('回话：看过说可以就完成；提意见就再改一轮，改在原来的产物上', () => {
  const item = {id: 'w', title: '粗剪', status: 'active', active: {state: 'needsReview'}, steps: [], finishedSteps: [], outputs: [{kind: 'video', project: 'p8'}], thread: []};
  assert.equal(M.answer(item, '看起来不错', NOW).status, 'resolved');
  const again = run(M.answer(item, '节奏再快一点', NOW), {setup: READY});
  assert.equal(again.status, 'resolved');
  assert.equal(again.outputs.length, 1);
});

test('在对话里说一声：停下、要问、做完各一句，没变化不说', () => {
  const work = start({kind: 'subtitles', source: 'a', link: 'https://a.example/1'});
  const blocked = M.advance(work, {setup: {}}, NOW);
  assert.match(M.announce(work, blocked).text, /停下了.*处理好以后它会接着做/);
  assert.match(M.announce(work, M.advance(work, {setup: READY, problem: 'Codex 没有安装'}, NOW)).text, /点「重试」/);
  assert.equal(M.announce(work, work), null);
  assert.equal(M.announce(work, M.advance(work, {setup: READY}, NOW)), null);
  const done = run(work, {setup: READY});
  assert.match(M.announce(work, done).text, /双语字幕做好了/);
  assert.equal(M.announce(work, done).report, work.id);
});

test('接着说：交过东西的任务能直接在对话里提意见；新素材、导出和不相干的话不算', () => {
  const items = [{id: 'w1', owner: 'agent', status: 'resolved', outputs: [{kind: 'video'}], updatedAt: 1},
    {id: 'w2', owner: 'agent', status: 'active', active: {state: 'needsReview'}, outputs: [{kind: 'video'}], updatedAt: 2},
    {id: 'w3', owner: 'agent', status: 'active', active: {state: 'working'}, outputs: [], updatedAt: 3}];
  const pick = (definitionId, text, extra) => (M.followUp({definitionId, text, items, ...extra}) || {}).id || null;
  assert.equal(pick('video-edit', '开头用日落那一段'), 'w2');
  assert.equal(pick('general', '节奏再快一点'), 'w2');
  assert.equal(pick('general', '写第 14 期的提纲'), null);
  assert.equal(pick('video-edit', '导出成片'), null);
  assert.equal(pick('video-edit', 'https://a.example/1'), null);
  assert.equal(pick('video-edit', '这个也剪一下', {files: ['b.mp4']}), null);
  assert.equal(M.followUp({definitionId: 'video-edit', text: '快一点', items: []}), null);
});

test('话里点名的语言优先于 bot 的输出语言；没点名用传进来的', () => {
  assert.equal(M.askedLanguage('译成日语 https://example.com/a'), '日语');
  assert.equal(M.askedLanguage('翻译成繁体中文'), '繁体中文');
  assert.equal(M.askedLanguage('https://example.com/a'), null);
  const start = text => M.startWork({kind: 'subtitles', source: 'a', link: 'https://example.com/a'}, {id: 'w', channelId: 'c', lang: '中文', saveDir: '~/Downloads', now: 1, text});
  assert.equal(start('译成日语 https://example.com/a').sim.lang, '日语');
  assert.equal(start('https://example.com/a').sim.lang, '中文');
});

test('只有话里要求了才导出', () => {
  const start = text => M.startWork({kind: 'subtitles', source: 'a', link: null}, {id: 'w', channelId: 'c', lang: '中文', saveDir: '~/Downloads', now: 1, text});
  const run = item => { let i = item; for (let n = 0; n < 12 && i.status === 'active'; n++) i = M.advance(i, {setup: {transcription: 'ready'}}, n); return i; };
  assert.equal(run(start('做双语字幕')).outputs.some(o => o.kind === 'file'), false);
  const done = run(start('做双语字幕，导出成片'));
  assert.deepEqual(done.outputs.map(o => o.kind), ['video', 'file', 'file']);
  assert.match(M.announce({...done, status: 'active', active: {state: 'working'}}, done).text, /导出了，在/);
});

test('会议纪要：几段录音先问是不是同一场；做完交纪要与文稿，不算出视频', () => {
  const files = ['~/a/one.m4a', '~/a/two.m4a'];
  const asked = M.intake({definitionId: 'meeting-notes', text: '', files});
  assert.equal(asked.works.length, 0);
  assert.equal(asked.chips.length, 2);
  assert.deepEqual(M.intake({definitionId: 'meeting-notes', text: asked.chips[0].label, keep: asked.keep}).works.map(w => w.source), ['one 等 2 个文件']);
  assert.equal(M.intake({definitionId: 'meeting-notes', text: asked.chips[1].label, keep: asked.keep}).works.length, 2);
  const done = run(start({kind: 'notes', source: 'one', link: null}), {setup: READY});
  assert.deepEqual(done.outputs.map(o => [o.kind, o.label]), [['doc', '会议纪要.md'], ['doc', '文稿.md']]);
  assert.ok(done.outputs.every(o => o.body));
  assert.ok(M.fillsProject(done), '文档也放进作品项目，删 bot 时留得住');
  assert.equal(M.fillsProject({outputs: [{kind: 'file', label: '成片.mp4'}]}), false, '导出的文件进保存位置');
});

test('录屏：先要说录什么；停在录制卡等用户按开始，录完接着剪', () => {
  const g = text => M.intake({definitionId: 'screen-recording', text});
  assert.match(g('帮我录一段').say, /要录什么/);
  assert.equal(g('录一段屏幕，讲一下：怎么导出字幕').works[0].source, '怎么导出字幕');
  const text = '录一个窗口，加上摄像头，演示：怎么导出字幕';
  const waiting = run(start(g(text).works[0], {text}), {setup: READY, projectId: 'd5'});
  assert.equal(waiting.active.state, 'needsInput');
  assert.equal(waiting.question, undefined);
  assert.deepEqual([waiting.recording.source, waiting.recording.camera, waiting.recording.mic, waiting.recording.dir], ['window', 'c1', 'default', 'd5']);
  assert.match(M.announce({...waiting, active: {state: 'working'}}, waiting).text, /一个窗口加摄像头加麦克风/);
  const done = run(M.recordingDone(waiting, {state: 'done', length: '3:20'}, NOW), {setup: READY});
  assert.equal(done.status, 'resolved');
  assert.deepEqual(done.outputs.map(o => o.kind), ['video'], '话里的「导出」说的是要录的内容');
  assert.deepEqual([done.finishedSteps[0].text, done.finishedSteps[0].result], ['录制', '录了 3:20']);
});

test('录屏：取消就停下，接着做会再给一张新的录制卡；没有权限先停下；直接给文件就跳过录制', () => {
  const waiting = run(start({kind: 'record', source: '怎么导出', link: null}), {setup: READY});
  const stopped = M.recordingDone(waiting, {state: 'cancelled'}, NOW);
  assert.deepEqual([stopped.active.state, stopped.recording], ['blocked', undefined]);
  assert.match(M.announce(waiting, stopped).text, /你取消了录制。想继续就点「接着做」/);
  const again = run({...stopped, active: {state: 'working'}}, {setup: READY});
  assert.notEqual(again.recording.id, waiting.recording.id);
  const denied = run(start({kind: 'record', source: 'a', link: null}), {setup: {...READY, 'screen-recording': 'missing'}});
  assert.deepEqual([denied.active.state, denied.fix.need], ['blocked', 'screen-recording']);
  assert.ok(run(M.resume(denied, 'screen-recording'), {setup: READY}).recording);
  const given = M.intake({definitionId: 'screen-recording', text: '', files: ['~/a/demo.mp4']}).works[0];
  assert.equal(start(given).steps[0].text, '转写');
  assert.equal(run(start(given), {setup: READY}).status, 'resolved');
});

test('录屏 bot 里一句「录…」是新活，说改哪里才算接着改', () => {
  const items = [{id: 'w', owner: 'agent', status: 'resolved', outputs: [{kind: 'video'}], updatedAt: 1}];
  const pick = text => (M.followUp({definitionId: 'screen-recording', text, items}) || {}).id || null;
  assert.equal(pick('录一段屏幕，讲一下：怎么换字体'), null);
  assert.equal(pick('放大再慢一点'), 'w');
});

test('录屏：还没开始录就改主意，重新填一遍录制启动器', () => {
  const waiting = run(start({kind: 'record', source: '怎么导出', link: null}), {setup: READY});
  const pick = text => (M.followUp({definitionId: 'screen-recording', text, items: [waiting]}) || {}).id || null;
  assert.equal(pick('改成录窗口，加上摄像头'), 'w');
  assert.equal(pick('录一个窗口，讲一下：怎么换字体'), null);
  const again = M.advance(M.answer(waiting, '改成录窗口，加上摄像头', NOW), {setup: READY}, NOW);
  assert.deepEqual([again.recording.source, again.recording.camera, again.recording.mic], ['window', 'c1', 'default']);
  assert.notEqual(again.recording.id, waiting.recording.id);
  assert.equal(M.advance(M.answer(waiting, '不要麦克风', NOW), {setup: READY}, NOW).recording.mic, 'none');
  assert.equal(M.kindOf('录音转成文字稿'), null);
});
