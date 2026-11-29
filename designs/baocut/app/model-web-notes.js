/* 网页标注（docs/design/browser §9「网页标注」）与用户自己的下载（§7「下载」）。纯数据，视图在 web-notes.jsx。
   一条标注：{id, tab, url, el, selector, tag, text, w, h, note}。草稿按会话的功能区挂着（home-workspace-store 的 `webNotes`），
   随下一条消息发出；同一个页面可以有好几条，编号按草稿里的顺序，移除一条后面的往前补。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const KIND = {h1: '标题', h2: '标题', h3: '标题', p: '段落', a: '链接', button: '按钮', img: '图片', input: '输入框', li: '列表项'};
  const NAME_MAX = 16, TEXT_MAX = 500;
  /** 一条消息最多带几条网页标注：和一条消息的附件上限一样（每条一张截图）。 */
  const MAX = 8;
  const DEFAULT_TEXT = '请按这些网页标注修改。';
  const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  /** 元素的名字：种类加开头的字（「标题「视频制作指南」」）；没有字的用无障碍名，再没有就只写种类。 */
  function elementName({tag, text, label}) {
    const kind = KIND[String(tag || '').toLowerCase()] || '元素';
    const words = clip(text || label, NAME_MAX);
    return words ? `${kind}「${words}」` : kind;
  }
  /** 选取时指针下那个元素旁边的一行：标签名和尺寸。 */
  const infoLine = ({tag, w, h}) => `${String(tag || '').toLowerCase()} · ${Math.round(w)} × ${Math.round(h)}`;
  const tokenLabel = note => `网页标注 / ${elementName(note)}`;
  function add(notes, note, id) {
    const list = notes || [];
    // 同一个元素再标一次：改那一条的说法，不另加一条
    const same = list.find(n => n.url === note.url && n.selector === note.selector);
    if (same) return list.map(n => n === same ? {...n, note: note.note} : n);
    // 满了加不进去，草稿不变（视图看到同一个数组就提示「满了」）
    if (list.length >= MAX) return list;
    return [...list, {...note, id: id || note.id || 'wn' + (list.length + 1)}];
  }
  /** 刚点中的元素加不进去了：草稿已满，它又不是标过的那几个。点中时就提示，不开卡片让人白写。 */
  const full = (notes, url, selector) => (notes || []).length >= MAX && !(notes || []).some(n => n.url === url && n.selector === selector);
  const remove = (notes, id) => (notes || []).filter(n => n.id !== id);
  const numbered = notes => (notes || []).map((n, i) => ({...n, n: i + 1}));
  /** 这个页面上要画的序号钮：同一个地址的（重新加载后照样画；换了页面就不画，标签还在输入框上）。 */
  const badges = (notes, url) => numbered(notes).filter(n => n.url === url);
  const elsewhere = (notes, url) => (notes || []).filter(n => n.url !== url).length;
  /** 选取模式能不能开：智能体正在操作的标签不行（按「停止」后可以），别的都行。 */
  function pickState(tab, demo) {
    if (tab && tab.busy && tab.control !== 'user') return {enabled: false, tip: '智能体正在操作这个页面；按「停止」后可以标注'};
    if (!tab || !tab.url) return {enabled: false, tip: '先打开一个网页'};
    if (!demo) return {enabled: true, tip: '标注网页元素 · 发给会话', demoOnly: true};
    return {enabled: true, tip: '标注网页元素 · 发给会话'};
  }
  /** 发出去时每条标注给智能体的那段结构化文字（截图另作附件）。 */
  function promptText(note, n) {
    return [`网页标注 ${n}`, `网址：${note.url}`, `元素：${note.selector}`, `文字：${clip(note.text, TEXT_MAX)}`,
      `尺寸：${Math.round(note.w)} × ${Math.round(note.h)}`, `说明：${note.note || '（没写）'}`].join('\n');
  }
  const shotName = n => `网页标注 ${n}.png`;
  const host = u => { try { return new URL(u).host; } catch (e) { return String(u || ''); } };
  /** 原型里智能体收到标注后的回复：先截图看一眼，再按条说怎么改。 */
  function replyPlan(notes) {
    const list = numbered(notes);
    const urls = [...new Set(list.map(n => n.url))];
    return {
      kind: 'web', write: null, task: null,
      summary: `收到 ${list.length} 条网页标注，我先看一眼这${urls.length > 1 ? '几个' : '个'}页面。`,
      reads: urls.map(u => ({cmd: `browser_screenshot ${host(u)}`, tool: 'browser_screenshot', args: {tab: list.find(n => n.url === u).tab, tabUrl: u}, out: '1280 × 800'})),
      close: list.map(n => `${n.n}. ${elementName(n)}：${n.note ? `「${n.note}」——` : ''}我会在源文件里改这一处，改完重新加载页面给你看。`).join('\n'),
    };
  }
  /* 用户在网页标签里自己点的下载（§7「下载」）：存进「下载」文件夹，标签上一条提示带「在文件夹中显示」。 */
  function downloadNotice(d) {
    if (!d) return null;
    if (d.state === 'progress') return {text: `正在下载「${d.name}」…`, action: null};
    // 没存成只说一句：宿主不告诉界面下载地址，没有「重试」，要再下就在页面上再点一次
    if (d.state === 'failed') return {text: `没能下载「${d.name}」`, action: null};
    return {text: `「${d.name}」已存到「${d.folder || '下载'}」`, action: {id: 'reveal', label: '在文件夹中显示'}};
  }
  /** 智能体那一步顺带下载了文件：步骤行末尾的一小段。 */
  const downloadsMeta = downloads => downloads && downloads.length ? `下载了 ${downloads.length} 个文件` : null;
  /** 上传的批准卡：站点、输入框、文件名（§7「上传」，总是 high）。 */
  function uploadSummary({url, target, paths}) {
    const files = (paths || []).map(p => String(p).split('/').pop());
    return {site: host(url), input: target || '文件输入框', files, text: `在 ${host(url)} 的「${target || '文件输入框'}」上传${files.map(f => `「${f}」`).join('、')}`};
  }
  root.BC_WEB_NOTES = {DEFAULT_TEXT, MAX, NAME_MAX, TEXT_MAX, elementName, infoLine, tokenLabel, add, full, remove, numbered, badges, elsewhere, pickState,
    promptText, shotName, replyPlan, downloadNotice, downloadsMeta, uploadSummary};
})();
