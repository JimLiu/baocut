/* BaoCut 原型 — Space 按视频整理（2026-12-06 待确认，product-design §4.3 / §4.9 的改版提案）
   window.BC_SPACE_GROUPS。纯函数，无 React、无 DOM；只在 App 入口加载，依赖 BC_SPACE。

   一部视频是一组：视频本身、它导出和生成的文件、从它切出的短视频（短视频也是一组，带着自己的文件）。
   没有归入视频的文件按来处成堆：视频进了回收站的那部视频的文件、某个项目里的、某个工具做的、某个索引文件夹里的、
   哪儿都不属于的。只有一个文件的堆不成堆，文件直接放在顶层。

   这里算：分组成树、组的大小与最近活动、搜索与状态筛选（组名或组里的文件对上都留下）、排序、按展开状态摊平成行、
   选择（勾一组就是勾它里面的全部条目，部分勾选是半选）、选择的汇总、能不能移入回收站、清理一组的计划、
   归入视频的候选、占用空间。 */
(function () {
  const root = typeof window !== 'undefined' ? window : globalThis;
  const SP = () => root.BC_SPACE;

  /* 与 BC_SPACE.group 同一条规则：模板不收（它是拿去套别的视频的）；其余记着 `movie` 的文件收进那部视频 */
  const folds = (it) => it.kind !== 'movie' && it.kind !== 'template' && !!it.movie;
  const isTool = (it) => !!(it.toolId || typeof it.tool === 'string' || it.tool === true);
  const toolKey = (it) => it.toolId || (typeof it.tool === 'string' ? it.tool : 'other');
  const fin = (x) => (Number.isFinite(x) ? x : Infinity);
  /* 组里文件的默认次序：成片在前，然后字幕、文档、图片、音频、视频素材（同 BC_SPACE.group） */
  const FILE_ORDER = ['final', 'subtitle', 'doc', 'image', 'audio', 'clip', 'template'];

  /** 不在任何视频组里的文件归哪一堆。 */
  function bucketKey(it, hosts) {
    if (it.lib) return 'lib:' + it.lib;
    // 视频进了回收站或不在了：它的文件还认这部视频，堆在一起，名字写是谁的文件（§4.9：删除视频不带走它导出的条目）
    if (it.movie && !(hosts && hosts.has(it.movie)) && it.kind !== 'template') return 'movie:' + it.movie;
    if (it.dir) return 'dir:' + it.dir;
    if (isTool(it)) return 'tool:' + toolKey(it);
    return 'none';
  }

  /** 一堆文件的名字与说明。ctx = {dirs: {id: dir}, movies: {id: movie}, toolName(id), trashedMovies?: Set} */
  function bucketInfo(key, nodes, ctx) {
    const c = ctx || {};
    const [k, id] = [key.split(':')[0], key.slice(key.indexOf(':') + 1)];
    const first = nodes[0] && nodes[0].item;
    if (k === 'lib') return {k, id, name: `索引文件夹「${(first && first.libName) || id}」`, type: '索引文件夹', desc: '只读，文件留在原处', icon: 'FolderOpen'};
    if (k === 'movie') {
      const m = (c.movies || {})[id];
      const gone = c.trashedMovies && c.trashedMovies.has(id) ? '视频在回收站' : '视频已不在';
      return {k, id, name: `「${m ? m.title : id}」的文件`, type: '视频的文件', desc: gone, icon: 'Filmstrip', movie: id};
    }
    if (k === 'dir') {
      const d = (c.dirs || {})[id];
      return {k, id, name: d ? d.name : id, type: '项目文件', desc: '项目里没有归入视频的文件', icon: 'Folder', dir: id};
    }
    if (k === 'tool') {
      const name = c.toolName ? c.toolName(id) : null;
      return {k, id, name: name || '工具结果', type: '工具结果', desc: '工具做的，不属于任何项目', icon: 'Tools'};
    }
    return {k: 'none', id: null, name: '不属于任何项目', type: '未归类', desc: '会话里做的、没有放进项目的文件', icon: 'Folder'};
  }

  /** 沿着 origin 往上找，看 a 是不是 b 的祖先（防短视频的来源成环）。 */
  function originChain(byId, from, stop) {
    const seen = new Set();
    let cur = from;
    while (cur && !seen.has(cur)) {
      if (cur === stop) return true;
      seen.add(cur);
      const it = byId.get(cur);
      cur = it ? it.origin : null;
    }
    return false;
  }

  /**
   * 分组成树。list：同一层的条目（都在回收站里，或都不在；分类与项目筛选已经做过）。
   * 返回顶层节点：视频组 {key, type: 'movie', item, children}、文件堆 {key: 'g:…', type: 'bucket', bucket, children}、
   * 单个条目 {key, type: 'item', item}。视频组的 children 是切出的短视频（也是视频组）与名下的文件。
   * @param {{dirs?, movies?, toolName?, trashedMovies?, buckets?: boolean, shorts?: boolean}} ctx
   *   buckets: false 时不成堆，散文件直接在顶层；shorts: false 时短视频不挂到父视频下（「视频」分类：每部视频一行）
   */
  function tree(list, ctx) {
    const c = ctx || {};
    const all = list || [];
    const byId = new Map(all.map((it) => [it.id, it]));
    const hosts = new Map();
    all.forEach((it) => { if (it.kind === 'movie') hosts.set(it.id, {key: it.id, type: 'movie', item: it, children: []}); });
    const parentOf = (it) => {
      if (it.kind === 'movie') {
        const o = it.origin;
        return c.shorts !== false && o && o !== it.id && hosts.has(o) && !originChain(byId, o, it.id) ? o : null;
      }
      return folds(it) && hosts.has(it.movie) ? it.movie : null;
    };
    const top = [];
    const buckets = new Map();
    all.forEach((it) => {
      const p = parentOf(it);
      const node = it.kind === 'movie' ? hosts.get(it.id) : {key: it.id, type: 'item', item: it};
      if (p) hosts.get(p).children.push(node);
      else if (it.kind === 'movie' || c.buckets === false) top.push(node);
      else {
        const k = bucketKey(it, hosts);
        if (!buckets.has(k)) buckets.set(k, []);
        buckets.get(k).push(node);
      }
    });
    buckets.forEach((nodes, k) => {
      if (nodes.length === 1) top.push(nodes[0]);
      else top.push({key: 'g:' + k, type: 'bucket', bucket: bucketInfo(k, nodes, c), children: nodes});
    });
    return top;
  }

  /* ---------- 组的统计（按节点缓存） ---------- */
  /** 条目占的空间：文件是文件大小；视频只算在项目目录里的（源文件拷在里面、视频目录本身），链接在项目外的原始素材不算。 */
  const sizeOf = (it) => (it.kind === 'movie' ? (it.own > 0 ? it.own : 0) : (it.bytes > 0 ? it.bytes : 0));
  const memo = new WeakMap();
  /** {ids: 组里全部条目 id（含视频本身）, items, videos, files, bytes, outside: 项目外链接的原始素材, activity, kinds: {kind: n}} */
  function stats(node) {
    if (memo.has(node)) return memo.get(node);
    const out = {ids: [], items: [], videos: 0, files: 0, bytes: 0, outside: 0, activity: null, ctime: null, kinds: {}};
    const add = (it) => {
      out.ids.push(it.id); out.items.push(it);
      if (it.kind === 'movie') out.videos++; else { out.files++; out.kinds[it.kind] = (out.kinds[it.kind] || 0) + 1; }
      out.bytes += sizeOf(it);
      if (it.kind === 'movie' && it.outside > 0) out.outside += it.outside;
      if (Number.isFinite(it.mtime) && (out.activity == null || it.mtime < out.activity)) out.activity = it.mtime;
      if (Number.isFinite(it.ctime) && (out.ctime == null || it.ctime < out.ctime)) out.ctime = it.ctime;
    };
    const walk = (n) => { if (n.item) add(n.item); (n.children || []).forEach(walk); };
    walk(node);
    memo.set(node, out);
    return out;
  }

  /** 组的明细（「短视频 2 · 成片 2 · 字幕 1」）：视频组不数自己；短视频单列在前。 */
  function summaryText(node) {
    const s = stats(node);
    const S = SP();
    const shorts = node.type === 'movie' ? s.videos - 1 : s.videos;
    const parts = shorts > 0 ? [`短视频 ${shorts}`] : [];
    S.KIND_ORDER.forEach((k) => { if (k !== 'movie' && s.kinds[k]) parts.push(`${S.KINDS[k].label} ${s.kinds[k]}`); });
    return parts.join(' · ');
  }

  /** 组里有几样（视频组不数视频本身）：「8 个文件」「2 支短视频、6 个文件」。 */
  function countText(node) {
    const s = stats(node);
    const shorts = node.type === 'movie' ? s.videos - 1 : s.videos;
    const parts = [];
    if (shorts > 0) parts.push(`${shorts} 支短视频`);
    if (s.files > 0) parts.push(`${s.files} 个文件`);
    return parts.join('、') || '没有文件';
  }

  /** 组里文件数（含短视频）：网格卡片「N 个文件」按钮用。 */
  const memberCount = (node) => stats(node).ids.length - (node.type === 'movie' ? 1 : 0);

  /* ---------- 筛选 ---------- */
  /**
   * 按条目筛树：pred(item) 为真的留下。视频组自己对上就整组留下；只靠名下的条目对上的，
   * 留下对上的那几个，节点记 `via`（视图据此自动展开，让人看见对上的是哪个）。堆里没有剩下的就去掉。
   */
  function filter(nodes, pred) {
    const out = [];
    (nodes || []).forEach((n) => {
      if (n.type === 'item') { if (pred(n.item)) out.push(n); return; }
      if (n.type === 'movie' && pred(n.item)) { out.push(n); return; }
      const kids = filter(n.children, pred);
      if (kids.length) out.push(Object.assign({}, n, {children: kids, via: true}));
    });
    return out;
  }

  /* ---------- 排序 ---------- */
  const nameOf = (n) => (n.item ? n.item.name : n.bucket.name);
  /** 排序键（时间是距今分钟数，越小越新；大小越大越前；未知的放在最后）。 */
  function sortKey(n, sort) {
    const s = stats(n);
    if (sort === 'size') return s.bytes > 0 ? -s.bytes : Infinity;
    if (sort === 'created') return fin(n.item ? n.item.ctime : s.ctime);
    if (sort === 'updated') return fin(n.item ? n.item.mtime : s.activity);
    return fin(s.activity);
  }
  /**
   * 递归排序。顶层按所选的键；视频组里短视频在前、文件在后，「最近活动」时文件按成片 · 字幕 · 文档 … 的次序。
   * 同键保留原次序。
   */
  function sortTree(nodes, sort, nested) {
    const S = SP();
    const arr = (nodes || []).map((n, i) => ({n, i}));
    const kindIdx = (n) => (n.item ? S.KIND_ORDER.indexOf(n.item.kind) : S.KIND_ORDER.length);
    const cmp = (a, b) => {
      if (nested && (a.n.type === 'movie') !== (b.n.type === 'movie')) return a.n.type === 'movie' ? -1 : 1;
      let d = 0;
      if (sort === 'name') d = String(nameOf(a.n)).localeCompare(String(nameOf(b.n)), 'zh-Hans-CN');
      else if (sort === 'kind') d = (kindIdx(a.n) - kindIdx(b.n)) || (sortKey(a.n) - sortKey(b.n));
      else if (nested && (!sort || sort === 'recent') && a.n.item && b.n.item && a.n.type === 'item' && b.n.type === 'item') {
        d = (FILE_ORDER.indexOf(a.n.item.kind) - FILE_ORDER.indexOf(b.n.item.kind)) || (sortKey(a.n) - sortKey(b.n));
      } else {
        const ka = sortKey(a.n, sort), kb = sortKey(b.n, sort);
        d = ka === kb ? 0 : ka < kb ? -1 : 1;
      }
      return d || (a.i - b.i);
    };
    return arr.sort(cmp).map(({n}) => (n.children ? Object.assign({}, n, {children: sortTree(n.children, sort, true)}) : n));
  }

  /** 按展开状态摊平成表格行：[{node, depth, open}]。筛选只靠名下条目对上的组（via）自动展开。 */
  function flatten(nodes, expanded, depth) {
    const out = [];
    const d = depth || 0;
    (nodes || []).forEach((n) => {
      const has = !!(n.children && n.children.length);
      const open = has && (n.via || (expanded && expanded.has(n.key)));
      out.push({node: n, depth: d, open: !!open, has});
      if (open) flatten(n.children, expanded, d + 1).forEach((r) => out.push(r));
    });
    return out;
  }

  /** 树里所有有子节点的 key（「全部展开」用）。 */
  function groupKeys(nodes) {
    const out = [];
    const walk = (n) => { if (n.children && n.children.length) { out.push(n.key); n.children.forEach(walk); } };
    (nodes || []).forEach(walk);
    return out;
  }

  /** 按 key 找节点（进入一组的页面用）。 */
  function find(nodes, key) {
    for (const n of nodes || []) {
      if (n.key === key) return n;
      const hit = find(n.children, key);
      if (hit) return hit;
    }
    return null;
  }

  /* ---------- 选择 ----------
     选择存的是条目 id 的集合，组本身不进集合：组的勾选状态由它里面的条目算出来——全选中是勾、部分是半选、都没有是空。
     勾一组 = 选中它里面全部条目（视频组连同视频本身）；再点一下全部取消。 */
  /** 'all' | 'some' | 'none' */
  function stateOf(node, sel) {
    const ids = stats(node).ids;
    let n = 0;
    ids.forEach((id) => { if (sel && sel.has(id)) n++; });
    return n === 0 ? 'none' : n === ids.length ? 'all' : 'some';
  }
  function toggle(sel, node) {
    const next = new Set(sel || []);
    const ids = stats(node).ids;
    if (stateOf(node, sel) === 'all') ids.forEach((id) => next.delete(id));
    else ids.forEach((id) => next.add(id));
    return next;
  }
  /** 一列节点（通常是当前列表的顶层）合起来的勾选状态，「全选」那一格用。 */
  function stateOfAll(nodes, sel) {
    const st = (nodes || []).map((n) => stateOf(n, sel));
    if (!st.length || st.every((s) => s === 'none')) return 'none';
    return st.every((s) => s === 'all') ? 'all' : 'some';
  }
  function toggleAll(sel, nodes) {
    const next = new Set(sel || []);
    const all = stateOfAll(nodes, sel) === 'all';
    (nodes || []).forEach((n) => stats(n).ids.forEach((id) => (all ? next.delete(id) : next.add(id))));
    return next;
  }

  /** 选中的条目汇总：{items, videos, files, bytes, readOnly, allFav, text}。text：「2 部视频、14 个文件」。 */
  function selection(sel, list) {
    const byId = new Map((list || []).map((it) => [it.id, it]));
    const items = Array.from(sel || []).map((id) => byId.get(id)).filter(Boolean);
    const videos = items.filter((it) => it.kind === 'movie').length;
    const files = items.length - videos;
    const bytes = items.reduce((n, it) => n + sizeOf(it), 0);
    const parts = [];
    if (videos) parts.push(`${videos} 部视频`);
    if (files) parts.push(`${files} 个文件`);
    return {items, videos, files, bytes, readOnly: items.filter((it) => it.lib).length,
      allFav: items.length > 0 && items.every((it) => it.fav), text: parts.join('、')};
  }

  /* ---------- 移入回收站与清理 ---------- */
  /** 能不能移入回收站；不能时返回原因（§4.9：还有任务在跑、正在打开着的不能删）。ctx.open：编辑器里开着的视频 id。 */
  function trashBlock(it, ctx) {
    if (!it || it.trashed) return null;
    if (it.lib) return '索引文件夹里的文件只读';
    if (it.status === 'generating') return it.kind === 'movie' ? '转录还在进行' : '还在生成';
    if (it.kind === 'movie' && ctx && ctx.open && ctx.open.has(it.id)) return '正在编辑器里打开';
    return null;
  }

  /** 选中的条目里能移入回收站的与不能的：{ok: [item], blocked: [{it, reason}]} */
  function partitionTrash(items, ctx) {
    const ok = [], blocked = [];
    (items || []).forEach((it) => {
      const r = trashBlock(it, ctx);
      if (r) blocked.push({it, reason: r}); else if (!it.trashed) ok.push(it);
    });
    return {ok, blocked};
  }

  /**
   * 清理一组的选项：名下的文件按类型一行（不含短视频里的），短视频单独一行。
   * 返回 {self: 视频本身 | null, kinds: [{kind, label, n, bytes, ids}], shorts: {n, files, bytes, ids} | null}
   */
  function cleanupOptions(node) {
    const S = SP();
    const direct = (node.children || []).filter((c) => c.type === 'item').map((c) => c.item);
    const kinds = [];
    FILE_ORDER.concat(S.KIND_ORDER.filter((k) => FILE_ORDER.indexOf(k) < 0 && k !== 'movie')).forEach((k) => {
      const its = direct.filter((it) => it.kind === k);
      if (its.length) kinds.push({kind: k, label: S.KINDS[k].label, n: its.length, ids: its.map((it) => it.id),
        bytes: its.reduce((n, it) => n + sizeOf(it), 0)});
    });
    const shortNodes = (node.children || []).filter((c) => c.type !== 'item');
    const shorts = shortNodes.length ? shortNodes.reduce((acc, c) => {
      const s = stats(c);
      acc.n += s.videos; acc.files += s.files; acc.bytes += s.bytes; s.ids.forEach((id) => acc.ids.push(id));
      return acc;
    }, {n: 0, files: 0, bytes: 0, ids: []}) : null;
    return {self: node.type === 'movie' ? node.item : null, kinds, shorts};
  }

  /**
   * 清理计划：choice = {self: bool, kinds: Set<kind>, shorts: bool}。
   * 返回 {ids: 要移入回收站的, blocked: [{it, reason}], videos, files, bytes}；挡住的不在 ids 里。
   */
  function cleanupPlan(node, choice, ctx) {
    const o = cleanupOptions(node);
    const ch = choice || {};
    const byId = new Map(stats(node).items.map((it) => [it.id, it]));
    let ids = [];
    if (o.self && ch.self) ids.push(o.self.id);
    o.kinds.forEach((k) => { if (ch.kinds && ch.kinds.has(k.kind)) ids = ids.concat(k.ids); });
    if (o.shorts && ch.shorts) ids = ids.concat(o.shorts.ids);
    const {ok, blocked} = partitionTrash(ids.map((id) => byId.get(id)).filter(Boolean), ctx);
    const videos = ok.filter((it) => it.kind === 'movie').length;
    return {ids: ok.map((it) => it.id), blocked, videos, files: ok.length - videos,
      bytes: ok.reduce((n, it) => n + sizeOf(it), 0)};
  }

  /* ---------- 归入视频 ----------
     把没归入视频的文件放进一部视频：文件移进那部视频目录的「素材/」，Space 的投影从此把它收进那一组（2026-12-06 待确认）。
     索引文件夹里的只读，不能动；视频本身、回收站里的、还在生成的也不行。 */
  function canAssign(it) {
    return !!it && it.kind !== 'movie' && !it.lib && !it.trashed && it.status !== 'generating';
  }

  /** 归入视频的候选：不在回收站的视频，选中文件所在项目里的排在前面，其余按最近活动。 */
  function assignTargets(list, ids, dirs) {
    const byDir = Object.fromEntries((dirs || []).map((d) => [d.id, d]));
    const pick = new Set(ids || []);
    const dirsOf = new Set((list || []).filter((it) => pick.has(it.id) && it.dir).map((it) => it.dir));
    const current = new Set((list || []).filter((it) => pick.has(it.id) && it.movie).map((it) => it.movie));
    return (list || []).filter((it) => it.kind === 'movie' && !it.trashed && !it.lib)
      .map((m, i) => ({m, i, same: dirsOf.has(m.dir)}))
      .sort((a, b) => (Number(b.same) - Number(a.same)) || (fin(a.m.mtime) - fin(b.m.mtime)) || (a.i - b.i))
      .map(({m, same}) => ({id: m.id, title: m.name, dir: m.dir, dirName: (byDir[m.dir] || {}).name || '不属于任何项目',
        same, current: current.size === 1 && current.has(m.id)}));
  }

  /* ---------- 占用空间 ---------- */
  /** {bytes, trashBytes, biggest: {key, name, bytes} | null}：侧栏底部的占用概况。biggest 是最大的一组（视频组或一堆文件）。
      索引文件夹里的不算：那些文件不归 BaoCut 管，这里也删不了。 */
  function storage(list, ctx) {
    const live = (list || []).filter((it) => !it.trashed && !it.lib);
    const sum = (xs) => xs.reduce((n, it) => n + sizeOf(it), 0);
    let biggest = null;
    tree(live, ctx).forEach((n) => {
      const b = stats(n).bytes;
      if (b > 0 && (!biggest || b > biggest.bytes)) biggest = {key: n.key, name: nameOf(n), bytes: b};
    });
    return {bytes: sum(live), trashBytes: sum((list || []).filter((it) => it.trashed && !it.lib)), biggest};
  }

  root.BC_SPACE_GROUPS = {
    FILE_ORDER, folds, sizeOf, bucketKey, bucketInfo, tree, stats, summaryText, countText, memberCount, filter, sortTree, flatten, groupKeys, find,
    stateOf, toggle, stateOfAll, toggleAll, selection, trashBlock, partitionTrash, cleanupOptions, cleanupPlan,
    canAssign, assignTargets, storage,
  };
})();
