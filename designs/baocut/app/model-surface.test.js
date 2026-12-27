const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
global.window = {};
require('./model-surface.js');
const S = global.window.BC_SURFACE;

const RAIL = ['transcript', 'subtitle', 'aitools', 'elements', 'text', 'image', 'video', 'audio', 'brand', 'settings']
  .map((k) => ({k}));

test('不写 BC_SURFACE_ID 就是 app：全功能', () => {
  assert.equal(S.id, 'app');
  assert.equal(S.ai, true);
  assert.equal(S.agent, true);
  assert.equal(S.sidebarDefaultOpen, true);
  assert.equal(S.appRail, true);
  assert.equal(S.reveal, true);
  assert.equal(S.exportNextToSource, true);
  assert.deepEqual(S.rail(RAIL), RAIL);
  assert.equal(S.storageKey('bc-nav-v1'), 'bc-nav-v1');
  assert.deepEqual(S.normalizeRoute({r: 'tasks'}, () => true), {r: 'tasks'});
});

test('web：没有 AI / Agent / 页面 / 帮助，侧栏默认收起', () => {
  const W = S.make('web');
  assert.equal(W.isWeb, true);
  ['ai', 'agent', 'pages', 'help', 'windowChrome', 'sidebarDefaultOpen', 'appRail', 'reveal', 'exportNextToSource', 'localAdmin'].forEach((k) => assert.equal(W[k], false, k));
});

test('web 的 rail 只少「AI 工具」一项，顺序不动', () => {
  const W = S.make('web');
  assert.deepEqual(W.rail(RAIL).map((r) => r.k),
    ['transcript', 'subtitle', 'elements', 'text', 'image', 'video', 'audio', 'brand', 'settings']);
});

test('web 落点 Tab：aitools 退回文稿，其余原样', () => {
  const W = S.make('web');
  assert.equal(W.landingTab('aitools'), 'transcript');
  assert.equal(W.landingTab('elements'), 'elements');
  assert.equal(S.landingTab('aitools'), 'aitools');
});

test('web 的存储键与 app 分开', () => {
  const W = S.make('web');
  assert.equal(W.storageKey('bc-nav-v1'), 'bc-web-nav-v1');
  assert.equal(W.storageKey('bc-prefs-v1'), 'bc-web-prefs-v1');
});

test('web 路由只有编辑器与「还没选项目」', () => {
  const W = S.make('web');
  const has = (id) => id === 'p1';
  assert.deepEqual(W.normalizeRoute({r: 'editor', id: 'p1', t: 12}, has), {r: 'editor', id: 'p1', t: 12});
  assert.deepEqual(W.normalizeRoute({r: 'editor', id: 'gone'}, has), {r: 'none'});
  ['home', 'projects', 'tasks', 'tools', 'services', 'settings', 'agent'].forEach((r) =>
    assert.deepEqual(W.normalizeRoute({r}, has), {r: 'none'}, r));
});

test('未知 id 按 app 处理', () => {
  assert.equal(S.make('desktop').id, 'app');
});

/* ---------- 两个入口 HTML 不许各漂各的 ----------
   BaoCutWeb.html 与 BaoCut.html 共享同一批模块：Web 引用的每个脚本 / 样式都必须出现在 App 入口里，
   且缓存串一致（否则同一个文件两边拿到的版本不一样）；Web 独有的只有外壳那几份；
   AI / Agent / 页面模块一份都不许进 Web 入口。 */
const refs = (file) => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'build/entries', file === 'BaoCut.html' ? 'app.html' : 'web.html'), 'utf8');
  const out = new Map();
  const re = /(?:src|href)="(app\/[^"?]+)(?:\?v=([^"]+))?"/g;
  let m;
  while ((m = re.exec(html))) out.set(m[1], m[2] || '');
  return out;
};
const WEB_ONLY = ['app/web-shell.jsx', 'app/web-shell.css', 'app/web-main.jsx'];
const WEB_DENY = [
  /^app\/panel-aitools/, /^app\/panel-dub/, /^app\/panel-crop/, /^app\/stage-crop/, /^app\/store-crop/, /^app\/crop\.css/,
  /^app\/store-shorts-cut/,
  /^app\/panel-tts/, /^app\/glossary-tool/, /^app\/agent-/, /^app\/page-/, /^app\/settings-/, /^app\/tool-/, /^app\/tools\.css/,
  /^app\/services\.css/, /^app\/new-/, /^app\/newproject-flow/, /^app\/import-flow/, /^app\/import-panel/, /^app\/help-center/,
  /^app\/main\.jsx/, /^app\/voice-picker/, /^app\/model-openai-api/, /^app\/panel-image-gen/, /^app\/image-gen/, /^app\/image-edit/, /^app\/model-image-edit/, /^app\/model-footage/, /^app\/model-writing/,
  /* 克隆新音色的录音音质自查（2026-11-08）：只在 App 的设置页 */
  /^app\/model-voice-take/,
  /* 屏幕录制的面板、录制卡、恢复提示与设置（屏幕录制设计 §11）：只在 App；编辑录制（model-screen-view、recording-*）两端都有 */
  /^app\/model-recording/,
  /* 录制启动器、选取覆盖层、录制卡、控制条、摄像头浮窗、托盘与提词窗（录屏界面重设计 §1–§5、录制提词器设计）：只在 App */
  /^app\/recording-(launcher|card|picker|live|capture|prompter)/,
  /^app\/model-settings-nav/, /^app\/model-settings-link/, /^app\/model-app-update/, /^app\/model-models-dir/, /^app\/model-local-check/,
  /* App rail / Home / Space（2026-10-01）：只属于 App 外壳，且全部用 react-spectrum */
  /^app\/apprail/, /^app\/home-/, /^app\/space/, /^app\/model-home/, /^app\/model-space(?!-search\.js)/, /^app\/model-app-ia/,
  /* model-space-search.js 例外：编辑器文稿查找条下的「意思相近」（embedding-integration-design §2.1）两端都有，用它的纯函数 */
  /^app\/model-agent-projects/, /^app\/model-agent-question/, /^app\/model-agent-todo/, /^app\/model-agent-subagents/, /^app\/model-agent-background/, /^app\/model-composer-recall/, /^app\/model-llm-tools/,
  /* 会话的分叉、导入外部会话、定时任务（2026-10-30，产品设计 §3.2.2）：只在 App 的会话 */
  /^app\/model-agent-fork/, /^app\/model-agent-import/, /^app\/model-agent-schedule/,
  /* 文本模型两级菜单（2026-10-28）：只在 App 的工具页与编辑器 AI 工具 */
  /^app\/text-model-picker/,
  /* Skills 页（2026-10-16，rail 上 Space 下面）：包、素材与版本只在 App */
  /^app\/model-skill-package/, /^app\/model-project-brand/, /^app\/page-project-brand/,
  /* 轻量编辑器的标记工具（stage-markup / model-markup）两端都有：Web 是截图模式（lite-editor §8），不在这张表里 */
  /* 视频工具的目标与运行（2026-10-03）：只在 App 的工具页；/^app\/model-tool-/ 不含 Web 也加载的 model-tools.js */
  /^app\/model-tool-/,
  /* 视频标注（product-design §3.2.3）：交给智能体的入口，只在 App */
  /^app\/stage-notes/, /^app\/model-stage-notes/,
  /* 本机音乐生成（2026-10-11）：工具页、设置试听与编辑器「生成配乐」都只在 App */
  /^app\/model-music/,
  /* 输入框「+」菜单（使用 Skill / 最近的视频 / 本地文件）：只在 Home 与会话的 Agent 输入框 */
  /^app\/composer-/,
  /* 会话里视频卡的活、下载卡、候选卡与下载 / 转录 / 翻译 / 导出的演示脚本：只在 App 的会话线程（agent-cards.jsx 已在 /^app\/agent-/ 里） */
  /^app\/model-agent-cards/, /^app\/model-agent-sim/, /^app\/store-agent-sim/,
  /* 会话线程的像素加载图形（步骤类别 → 图形名）：只在 App 的会话线程与会话输入框 */
  /^app\/model-agent-loader/,
  /* API 提供方与用量（product-design §7.6）：用量账本的读法与 API 提供方图标只在 App 的设置里；API 提供方目录 model-vendors.js 随 store 进 Web */
  /^app\/model-usage/, /^app\/vendor-icon/,
  /* 设置 › Agent「添加更多 Agent」的目录与自定义命令（product-design §7.6）：只在 App 的设置页 */
  /^app\/model-agent-catalog/,
  /* 设置 › 本地模型「添加模型」（issue 113）：audio.cpp 目录与添加记录只在 App 的设置页；Web 不能下载本地模型 */
  /^app\/model-audiocpp/,
  /* 多个下载来源与下载确认框（2026-10-13）：只在 App 的设置与下载入口；Web 不能下载本地模型 */
  /^app\/model-download-sources/, /^app\/download-/,
  /* 任务详情里工具运行的产物与操作（2026-10-06）：只在 App 的任务页 */
  /^app\/model-task-outputs/,
  /* Home 文件标签页；Web 原型没有 Home 或会话。 */
  /^app\/model-file-preview/, /^app\/file-tab-preview/, /^app\/model-media-preview/, /^app\/model-media-gif/, /^app\/media-preview/,
  /* 旧版项目导入的启动询问（2026-10-08）：只在 App 启动时问 */
  /^app\/model-legacy-import/, /^app\/legacy-import/,
  /* 首次启动引导（2026-10-16）：只在 App 第一次启动弹；浏览器里不能安装本地模型 */
  /^app\/model-onboarding/, /^app\/onboarding/,
  /* Bots（docs/design/bots/bots-design.md §11）：内置 bot、任务与演示数据只在 App；视图是 page-bot* 与 home-sidebar-bots，已在 /^app\/page-/ 与 /^app\/home-/ 里 */
  /^app\/model-bot/,
];

test('Web 入口：共享模块与 App 同名同缓存串', () => {
  const app = refs('BaoCut.html');
  const web = refs('BaoCutWeb.html');
  assert.ok(web.size > 50, 'Web 入口应当加载共享模块');
  web.forEach((v, file) => {
    if (WEB_ONLY.indexOf(file) >= 0) return;
    assert.ok(app.has(file), `${file} 只在 Web 入口里——共享模块必须两边都有`);
    assert.equal(v, app.get(file), `${file} 的缓存串两边不一致`);
  });
  WEB_ONLY.forEach((f) => assert.ok(web.has(f), `Web 入口缺 ${f}`));
  assert.ok(app.has('app/model-surface.js') && web.has('app/model-surface.js'));
});

test('Web 入口：AI / Agent / 页面模块一份都不加载', () => {
  const web = refs('BaoCutWeb.html');
  web.forEach((_, file) => {
    WEB_DENY.forEach((re) => assert.ok(!re.test(file), `${file} 不该出现在 Web 入口`));
  });
});

test('Web 入口不打包 Agent 专属的 npm 模块（markdown-it 只进 App）', () => {
  const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'build/entries', f), 'utf8');
  assert.doesNotMatch(read('web.html'), /data-npm=/);
  assert.match(read('app.html'), /<script data-npm="markdown-it"><\/script>/);
});

test('Web 入口在加载模块之前声明表面', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'build/entries/web.html'), 'utf8');
  const decl = html.indexOf('window.BC_SURFACE_ID =');
  assert.ok(decl > 0 && decl < html.indexOf('src="app/model-surface.js'));
  assert.match(html, /window\.BC_SURFACE_ID = \/\[\?&\]review=\/\.test\(location\.search\) \? 'review' : 'web';/);
});

test('录制入口只在 App：Web 与审片页都没有，录好的视频两端都能编辑', () => {
  assert.equal(S.make('app').record, true);
  assert.equal(S.make('web').record, false);
  assert.equal(S.make('review').record, false);
});

test('review：Web 能力再去掉视频列表与任务，导出只剩成片，标记仍是截图模式', () => {
  const R = S.make('review');
  assert.equal(R.id, 'review');
  assert.equal(R.isWeb, true);
  ['videoList', 'tasks', 'ai', 'agent', 'appRail', 'reveal'].forEach((k) => assert.equal(R[k], false, k));
  assert.equal(R.exportVideo, true);
  assert.equal(R.exportQuick, true, '审片页只开成片导出');
  ['app', 'web'].forEach((id) => assert.equal(S.make(id).exportQuick, false, id));
  const W = S.make('web');
  ['videoList', 'exportVideo', 'tasks'].forEach((k) => assert.equal(W[k], true, k));
});

test('review 的 rail 少「AI 工具」与「品牌」，落点 Tab 都退回文稿', () => {
  const R = S.make('review');
  assert.deepEqual(R.rail(RAIL).map((r) => r.k),
    ['transcript', 'subtitle', 'elements', 'text', 'image', 'video', 'audio', 'settings']);
  assert.equal(R.landingTab('brand'), 'transcript');
  assert.equal(R.landingTab('aitools'), 'transcript');
  assert.equal(S.make('web').landingTab('brand'), 'brand');
});

/* Both surfaces share S2; only product capabilities differ. */
test('App、Web 与样本页加载同一份 S2，并且先加载适配层再加载控件', () => {
  const entries = ['app.html', 'web.html', 'components.html'].map(file =>
    fs.readFileSync(path.join(__dirname, '..', 'build/entries', file), 'utf8'));
  const bundle = /src="(vendor\/react-spectrum-s2\/react-spectrum-s2\.js[^" ]*)"/;
  entries.forEach(html => {
    assert.ok(bundle.test(html));
    assert.ok(html.indexOf('src="vendor/react-spectrum-s2') < html.indexOf('src="app/ui-spectrum.jsx'));
    assert.ok(html.indexOf('src="app/ui-spectrum.jsx') < html.indexOf('src="app/ui.jsx'));
    assert.equal(html.match(bundle)[1], entries[0].match(bundle)[1]);
  });
});
