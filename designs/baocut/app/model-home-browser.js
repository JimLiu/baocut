/* Address and navigation state for product-design §3.3's isolated web pane.
   Interaction reference: open-codex browser/browser-url.ts. */
(function () {
  const W = window.BC_HOME_WORKSPACE;
  function resolveAddress(input) {
    const text = String(input || '').trim();
    if (!text) return null;
    const host = /^(localhost|\[[\da-f:]+\]|[^\s/:?#]+\.[^\s/:?#]+)(?::\d+)?(?:[/?#]|$)/i.test(text);
    if (host || /^[a-z][a-z\d+.-]*:/i.test(text)) return W.safeUrl(text);
    return 'https://www.google.com/search?q=' + encodeURIComponent(text);
  }
  function displayUrl(url) {
    try { const u = new URL(url); return u.host + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash; }
    catch { return ''; }
  }
  // Issue 146 proposal only: a permission belongs to one tab and one exact origin.
  // The prototype renders a fixture instead of contacting any loopback service.
  function localOrigin(raw) {
    try {
      const u = new URL(W.safeUrl(raw));
      const host = u.hostname.toLowerCase().replace(/\.$/, '');
      return host === 'localhost' || host.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(host)
        || host === '0.0.0.0' || ['[::1]', '[::]', '[::ffff:0:0]'].includes(host)
        || /^\[::(?:ffff:)?7f[0-9a-f]{2}:[0-9a-f]{1,4}\]$/.test(host) ? u.origin : null;
    } catch { return null; }
  }
  function localAccess(tab, permittedOrigin = null, protectedOrigins = []) {
    const origin = localOrigin(tab?.url);
    if (!origin) return null;
    const state = protectedOrigins.includes(origin) ? 'protected'
      : tab.owner === 'agent' || tab.shared ? 'agent'
      : origin === permittedOrigin ? 'allowed' : 'ask';
    return {origin, state};
  }
  const history = (url = '') => ({urls: [url], pos: 0});
  function visit(h, url) {
    if (h.urls[h.pos] === url) return h;
    const urls = [...h.urls.slice(0, h.pos + 1), url];
    return {urls, pos: urls.length - 1};
  }
  function step(h, delta) {
    const pos = Math.max(0, Math.min(h.urls.length - 1, h.pos + delta));
    return pos === h.pos ? h : {...h, pos};
  }
  const zoomSteps = [50, 67, 75, 90, 100, 110, 125, 150, 175, 200];
  function zoom(current, delta) { return zoomSteps[Math.max(0, Math.min(zoomSteps.length - 1, zoomSteps.indexOf(current) + delta))]; }
  const devices = {phone: {width: 390, height: 844}, tablet: {width: 820, height: 1180}, laptop: {width: 1440, height: 900}};
  const rotate = size => ({width: size.height, height: size.width});
  const clampSize = n => Math.min(4096, Math.max(240, Math.round(Number(n) || 240)));
  function matches(text, query) {
    if (!query) return [];
    const input = text.toLocaleLowerCase(), q = query.toLocaleLowerCase(), found = [];
    let at = input.indexOf(q);
    while (at >= 0) { found.push(at); at = input.indexOf(q, at + q.length); }
    return found;
  }
  const nextMatch = (index, delta, count) => count ? (index + delta + count) % count : 0;
  const demoPage = url => {
    try {
      const u = new URL(url);
      // A page behind a sign-in (docs/design/browser §7 `barrier.login`): the form is the user's to fill.
      if (u.hostname === 'members.example') return {title: '登录会员中心', body: '登录后才能看到课程列表。', login: true};
      // A form with a file input (§7 上传): the agent fills it with browser_act `upload`, always asked (`high`).
      if (u.hostname === 'festival.example') return {title: '提交参赛作品', body: '填写作品名称，上传成片和字幕文件。提交后不能修改。', upload: true};
      if (u.hostname !== 'guide.example') return null;
      return u.pathname === '/subtitles'
        ? {title: '字幕与交付', body: '字幕要清楚，也要读得完。\n\n将字幕导出为 SRT，保留独立的文稿。检查字幕的起止时间，避免挡住画面里的重要内容。\n\n交付时同时保留可编辑视频与成片。', next: '/video', nextLabel: '返回视频制作'}
        : {title: '视频制作指南', body: '从素材到成片，把一个故事讲清楚。\n\n先整理素材，再写分镜。每个镜头只表达一个重点，让画面与字幕互相补充。\n\n剪辑完成后，完整播放一遍视频。检查画幅、字幕、声音与最后一帧，再导出成片。', next: '/subtitles', nextLabel: '查看字幕与交付'};
    } catch { return null; }
  };
  // New tab start page「新建网页」: a demo HTML document in the session's project.
  // Names stay unique within the project: 新网页.html, 新网页 2.html, …
  const PAGE_TEXT = '<!doctype html>\n<html lang="zh-Hans">\n<head><meta charset="utf-8"><title>新网页</title>\n'
    + '<style>body { font-family: sans-serif; margin: 32px; line-height: 1.6; }</style></head>\n'
    + '<body>\n<h1>新网页</h1>\n<p>在这里编写网页内容，也可以让 Agent 帮你修改。</p>\n</body>\n</html>\n';
  function newPage(items, {id, dir = null, session = null, now = 0}) {
    const taken = new Set((items || []).filter(it => (it.dir || null) === dir).map(it => it.file || it.name));
    let n = 1, name = '新网页.html';
    while (taken.has(name)) name = `新网页 ${++n}.html`;
    return {id, kind: 'doc', name, file: name, dir, session, mtime: now, contentKind: 'text',
      bytes: new TextEncoder().encode(PAGE_TEXT).length, ver: 1, text: PAGE_TEXT};
  }
  /* Sharing a web tab with the agent (docs/design/browser §4, §9). A web tab item may carry:
     `owner: 'agent'` (the session's agent opened it), `shared: true` (a user tab handed to the agent),
     `busy: true` (the agent is working in it now), `control: 'user'` (the user pressed 停止). */
  const forAgent = tab => !!tab && tab.kind === 'web' && !localOrigin(tab.url) && (tab.owner === 'agent' || !!tab.shared);
  // The tab strip's mark: the same mark for both, turning while the agent works in the tab.
  function mark(tab) {
    if (!forAgent(tab)) return null;
    return {spinning: !!tab.busy && tab.control !== 'user', label: tab.owner === 'agent' ? '由智能体打开' : '已交给智能体'};
  }
  // The strip under the address bar: always on a tab the agent can reach, so the page does not jump
  // as the agent starts and stops. 停止 while it works, 我来操作 while it is idle (the same takeover),
  // and after the user took over it offers to hand the tab back.
  function strip(tab) {
    if (!forAgent(tab)) return null;
    if (tab.control === 'user') return {text: '你在操作', action: 'resume', label: '交还给智能体'};
    if (tab.busy) return {text: '智能体正在操作这个页面', action: 'stop', label: '停止'};
    return {text: '智能体可以操作这个页面', action: 'take', label: '我来操作'};
  }
  // The toolbar ··· item: only on the user's own tabs that have a page.
  function shareItem(tab) {
    if (!tab || tab.kind !== 'web' || tab.owner === 'agent' || !tab.url || localOrigin(tab.url)) return null;
    return tab.shared ? {id: 'revoke', label: '收回'} : {id: 'share', label: '交给智能体'};
  }
  const stop = tab => ({...tab, control: 'user'});
  const resume = tab => { const next = {...tab}; delete next.control; return next; };
  const share = tab => localOrigin(tab?.url) ? tab : ({...tab, shared: true});
  const revoke = tab => { const next = {...tab}; ['shared', 'busy', 'control'].forEach(k => delete next[k]); return next; };
  // Demo sessions may come with browser tabs already open (`browserTabs`). They are added
  // behind the conversation: none is selected, so the work area stays as it was (product-design §2.5).
  // A tab with `later` (ms) arrives while the session is on screen.
  function tabItem(t) {
    const item = {key: 'web:' + t.id, kind: 'web', id: t.id, url: t.url};
    if (t.owner) item.owner = t.owner;
    if (t.shared) item.shared = true;
    if (t.busy) item.busy = true;
    if (t.control) item.control = t.control;
    // Prototype only: a demo tab can open in a given state (`download`, `popup`, `pick`, `card`) so each state has its own URL.
    if (t.demo) item.demo = t.demo;
    return item;
  }
  function seedBook(sessions) {
    const book = {};
    for (const s of sessions || []) {
      const tabs = (s.browserTabs || []).filter(t => !t.later).map(tabItem);
      if (tabs.length) book[s.id] = {tabs, active: null};
    }
    return book;
  }
  // A browser step in the conversation: which tab its 查看 shows. A read by address used a
  // temporary tab that is gone, so 查看 opens that address in a new tab instead.
  function stepTarget(m) {
    if (!m || !/^browser_/.test(String(m.tool || '')) || m.tool === 'browser_tabs') return null;
    const a = m.args || {};
    if (!a.tab && !a.url) return null;
    return {tab: a.tab || null, url: a.url || null};
  }
  // The conversation's notice when a page needs the user (§7 `barrier`).
  const NOTICES = {
    login: {title: '这个页面要登录', body: '请在标签里登录，登录好了告诉智能体继续。'},
    'human-verification': {title: '这个页面要人机验证', body: '请在标签里自己完成验证，智能体会等你。'},
  };
  const notice = kind => NOTICES[kind] || null;
  window.BC_HOME_BROWSER = {resolveAddress, displayUrl, localOrigin, localAccess, history, visit, step, zoom, devices, rotate, clampSize, matches, nextMatch, demoPage, newPage,
    forAgent, mark, strip, shareItem, stop, resume, share, revoke, tabItem, seedBook, stepTarget, notice};
})();
