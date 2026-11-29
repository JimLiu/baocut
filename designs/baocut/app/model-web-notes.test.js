const test = require('node:test');
const assert = require('node:assert/strict');
global.window = {};
require('./model-web-notes.js');
const N = window.BC_WEB_NOTES;
const title = {tab: 't1', url: 'https://guide.example/video', selector: 'main > h1', tag: 'H1', text: '视频制作指南', w: 412.4, h: 34};
const para = {tab: 't1', url: 'https://guide.example/video', selector: 'main > p:nth-of-type(2)', tag: 'p', text: '先整理素材，再写分镜。每个镜头只表达一个重点，让画面与字幕互相补充。', w: 560, h: 58};
test('element names read as kind plus the opening words, and the pick line is tag and size', () => {
  assert.equal(N.elementName(title), '标题「视频制作指南」');
  assert.equal(N.elementName(para), '段落「先整理素材，再写分镜。每个镜头…」');
  assert.equal(N.elementName({tag: 'button', label: '下载制作清单'}), '按钮「下载制作清单」');
  assert.equal(N.elementName({tag: 'section'}), '元素');
  assert.equal(N.infoLine(title), 'h1 · 412 × 34');
  assert.equal(N.tokenLabel(title), '网页标注 / 标题「视频制作指南」');
});
test('notes number in draft order; removing one renumbers the rest; the same element again updates it', () => {
  let notes = N.add([], {...title, note: '标题改短一点'}, 'a');
  notes = N.add(notes, {...para, note: ''}, 'b');
  notes = N.add(notes, {...title, note: '标题改成「从素材到成片」'}, 'c');
  assert.equal(notes.length, 2);
  assert.equal(notes[0].note, '标题改成「从素材到成片」');
  assert.deepEqual(N.numbered(N.remove(notes, 'a')).map(n => [n.id, n.n]), [['b', 1]]);
});
test('a message carries at most MAX notes: a full draft stays the same array, the same element still updates', () => {
  let notes = [];
  for (let i = 0; i < N.MAX; i++) notes = N.add(notes, {...para, selector: `p:nth-of-type(${i + 1})`}, 'n' + i);
  assert.equal(notes.length, 8);
  assert.equal(N.add(notes, {...title}, 'extra'), notes);
  assert.equal(N.add(notes, {...para, selector: 'p:nth-of-type(1)', note: '改'}, 'again')[0].note, '改');
  // 点中时就知道：满了不开卡片，标过的元素还能改
  assert.equal(N.full(notes, title.url, title.selector), true);
  assert.equal(N.full(notes, para.url, 'p:nth-of-type(1)'), false);
  assert.equal(N.full(notes.slice(1), title.url, title.selector), false);
});
test('badges belong to the same address, so a reload draws them again and another page does not', () => {
  const notes = [{...title, id: 'a'}, {...para, id: 'b', url: 'https://guide.example/subtitles'}];
  assert.deepEqual(N.badges(notes, 'https://guide.example/video').map(n => n.n), [1]);
  assert.deepEqual(N.badges(notes, 'https://guide.example/subtitles').map(n => n.n), [2]);
  assert.equal(N.elsewhere(notes, 'https://guide.example/video'), 1);
});
test('pick mode is off while the agent works in the tab, and on after the user stops it', () => {
  assert.equal(N.pickState({url: 'https://a.example/', owner: 'agent', busy: true}, true).enabled, false);
  assert.equal(N.pickState({url: 'https://a.example/', owner: 'agent', busy: true, control: 'user'}, true).enabled, true);
  assert.equal(N.pickState({url: 'https://a.example/', shared: true}, true).enabled, true);
  assert.equal(N.pickState({url: ''}, true).enabled, false);
  assert.equal(N.pickState({url: 'https://a.example/'}, false).demoOnly, true);
});
test('the structured block carries address, selector, the first 500 characters, size and the words', () => {
  const block = N.promptText({...para, text: 'x'.repeat(600), note: ''}, 2);
  assert.match(block, /^网页标注 2\n网址：https:\/\/guide\.example\/video\n元素：main > p:nth-of-type\(2\)\n/);
  assert.equal(block.split('\n')[3].length, '文字：'.length + 500);
  assert.match(block, /尺寸：560 × 58\n说明：（没写）$/);
  assert.equal(N.shotName(2), '网页标注 2.png');
});
test('the reply plan looks at each page once and answers note by note', () => {
  const plan = N.replyPlan([{...title, id: 'a', note: '标题改短'}, {...para, id: 'b'}]);
  assert.equal(plan.reads.length, 1);
  assert.equal(plan.reads[0].tool, 'browser_screenshot');
  assert.match(plan.close, /^1\. 标题「视频制作指南」：「标题改短」/);
});
test('download notice, the downloads tag and the upload summary', () => {
  assert.deepEqual(N.downloadNotice({name: '制作清单.pdf', state: 'done'}), {text: '「制作清单.pdf」已存到「下载」', action: {id: 'reveal', label: '在文件夹中显示'}});
  assert.equal(N.downloadNotice({name: 'a.pdf', state: 'progress'}).action, null);
  assert.deepEqual(N.downloadNotice({name: 'a.pdf', state: 'failed', error: '网络中断了'}), {text: '没能下载「a.pdf」', action: null});
  assert.equal(N.downloadsMeta([{path: 'a'}]), '下载了 1 个文件');
  assert.equal(N.downloadsMeta([]), null);
  assert.deepEqual(N.uploadSummary({url: 'https://festival.example/submit', target: '作品文件', paths: ['/p/成片.mp4', '/p/字幕.srt']}),
    {site: 'festival.example', input: '作品文件', files: ['成片.mp4', '字幕.srt'], text: '在 festival.example 的「作品文件」上传「成片.mp4」、「字幕.srt」'});
});
