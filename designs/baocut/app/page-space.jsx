/* Space（2026-10-01，product-design §4）—— 只在 App 入口加载，控件用 react-spectrum S2。
   取代原「我的项目」页：路由仍是 {r:'projects'}（sec = 分类，id = 项目筛选，from = 只看某部视频切出的短视频）。

   Space 是派生的视图，不是第二份存储（§4.1）：条目是所有项目里的视频、素材与产物的投影
   （BC_SPACE.items，apprail-store.jsx 的 spaceItems）。收藏 / 回收站是盖在投影上的整理标记。
   「全部」与「视频」里一部视频只出现一次，它的成片、字幕、文稿收在卡片里（BC_SPACE.view → group）。
   左边是分类侧栏，主区是 工具条（搜索 · 项目 · 状态 · 排序 · 网格 / 列表 · 新建）+ 列表区。
   视频点开保留分类侧栏，右下角快捷聊天提交后转入 Home；编辑器与 Home 共用（openMovie via 'space'）；
   其它条目点开是轻量的查看框（space-viewer.jsx）。
   条目上右键弹出和 ⋯ 同一份菜单；「重新索引」把这一条排到语义索引的队首重建（2026-10-13 待确认）。
   按视频整理（2026-12-06 待确认）：分组、进入一组（路由 group）、多选与操作条、清理与归入视频，见下面 SpacePage 的说明。 */
(function () {
  const {useState, useMemo, useEffect} = React;
  const SP = window.BC_SPACE;
  const G = window.BC_SPACE_GROUPS;
  const IA = window.BC_APP_IA;

  const catOf = (route) => (route.sec && SP.isCat(route.sec) ? route.sec : 'all');
  const hrefCat = (route, k) => IA.hrefFor({r: 'projects', sec: k === 'all' ? undefined : k, id: route.id});

  /** 分组用的上下文（BC_SPACE_GROUPS.tree）：项目、视频、工具名、回收站里的视频。 */
  function useGroupCtx(app) {
    return useMemo(() => {
      const dirs = {};
      app.dirs.forEach((d) => { dirs[d.id] = d; });
      const movies = {};
      app.projects.forEach((p) => { movies[p.id] = p; });
      const trashedMovies = new Set(app.spaceItems.filter((it) => it.kind === 'movie' && it.trashed).map((it) => it.id));
      const toolName = (id) => {
        const T = window.BC_TOOLS;
        const t = T && T.TOOLS ? T.TOOLS.find((x) => x.id === id) : null;
        return t ? t.name : null;
      };
      return {dirs, movies, trashedMovies, toolName};
    }, [app.dirs, app.projects, app.spaceItems]);
  }

  /* ---------- 分类侧栏 ---------- */
  function SpaceSidebar() {
    const app = useApp();
    const R = window.RSP;
    const {sidebar} = app;
    const route = IA.sidebarRoute(app.route, app.nav);
    const n = useMemo(() => SP.counts(app.spaceItems), [app.spaceItems]);
    const cat = catOf(route);
    const ctx = useGroupCtx(app);
    const item = (c) => {
      const Icon = R.Icons[c.icon];
      const href = hrefCat(route, c.k);
      return (
        <R.SideNavItem key={c.k} id={c.k} textValue={c.label} href={href}>
          <R.SideNavItemContent>
            <R.SideNavItemLink href={href}>
              <Icon />
              <R.Text><span className="hs-row"><span className="hs-row__t">{c.label}</span><span className="hs-ago">{n[c.k]}</span></span></R.Text>
            </R.SideNavItemLink>
          </R.SideNavItemContent>
        </R.SideNavItem>
      );
    };
    return (
      <div className="hside hside--space" style={{width: sidebar.width || sidebar.last}}>
        <h2 className="app-section-title">Space</h2>
        <div className="hside__nav bc-scroll">
          <R.SideNav aria-label="Space 分类" selectedRoute={hrefCat(route, cat)}>
            <R.SideNavSection id="kinds">
              <R.SideNavHeader>分类</R.SideNavHeader>
              {SP.CATS.map(item)}
            </R.SideNavSection>
            <R.SideNavSection id="mine">
              <R.SideNavHeader>整理</R.SideNavHeader>
              {SP.SPECIAL.map(item)}
            </R.SideNavSection>
          </R.SideNav>
        </div>
        {/* 占用空间（2026-12-06 待确认）：总量、最大的一组、回收站占的，一键按大小排列 */}
        <window.SpaceStorage items={app.spaceItems} ctx={ctx}
          onGroup={(key) => app.go({r: 'projects', group: key})}
          onSortSize={() => { app.setPref('spaceSort', 'size'); if (cat === 'trash' || route.group) app.go({r: 'projects', id: route.id}); }}
          onTrash={() => app.go({r: 'projects', sec: 'trash'})} />
        <div className="hside__note">文件都在各自的项目目录里，这里的整理和删除改的就是那些文件。</div>
      </div>
    );
  }

  /* ---------- 新建（§4.8）：复用新建页与导入流程 ---------- */
  function NewMenu({dir, onImport}) {
    const app = useApp();
    const R = window.RSP;
    const onAction = (k) => {
      if (k === 'blank') app.newProject({entry: 'blank', dir});
      else if (k === 'file') app.newProject({entry: 'media', dir});
      else if (k === 'import') onImport();
      else if (k === 'record' && window.BC_RECORDER) window.BC_RECORDER.open({mode: 'new', dir});
    };
    /* 「录制新视频」只在 App（录制要桌面端、Runtime 就在这台电脑上，model-surface.js） */
    const record = window.BC_SURFACE.record && window.BC_RECORDER
      ? [<R.MenuItem key="record" id="record" textValue="录制新视频"><R.Icons.DeviceLaptop /><R.Text>录制新视频…</R.Text><R.Text slot="description">不经过智能体，把屏幕录成一个新视频</R.Text></R.MenuItem>]
      : [];
    return (
      <R.MenuTrigger>
        <R.Button variant="accent" size="M"><R.Icons.Add /><R.Text>新建</R.Text></R.Button>
        <R.Menu aria-label="新建" onAction={onAction}>
          <R.MenuItem id="blank" textValue="新建空视频"><R.Icons.Filmstrip /><R.Text>新建空视频</R.Text><R.Text slot="description">不转录、不排队，立即可用</R.Text></R.MenuItem>
          <R.MenuItem id="file" textValue="从文件新建视频"><R.Icons.Video /><R.Text>从文件新建视频…</R.Text><R.Text slot="description">视频或音频，转录后进编辑器</R.Text></R.MenuItem>
          {record}
          <R.MenuItem id="import" textValue="导入素材"><R.Icons.Import /><R.Text>导入素材…</R.Text><R.Text slot="description">图片、音频、字幕、文档，拷进项目的素材目录</R.Text></R.MenuItem>
        </R.Menu>
      </R.MenuTrigger>
    );
  }

  /* ---------- 页面 ---------- */
  /* 按视频整理（2026-12-06 待确认，BC_SPACE_GROUPS）：
     - 「全部」「未归入视频」「回收站」可以按视频分组（缺省）或不分组；「视频」分类每部视频一行、可展开看它的文件；其余分类逐个列出。
     - 列表里组就地展开；网格里点「N 个文件」、列表里「查看这一组」进这一组的页面（路由 group），页头有打开视频与清理。
     - 最前一格勾选，组是三态；列表上方一条全选与已选汇总，选中后底部浮出操作条（收藏、归入视频、移入回收站；回收站里恢复、永久删除）。
     - 移入回收站都给撤销，不先确认；永久删除先确认。分类、筛选、进出一组时清掉选择。 */
  function SpacePage() {
    const app = useApp();
    const R = window.RSP;
    const {route} = app;
    const cat = catOf(route);
    const [q, setQ] = useState('');
    const [status, setStatus] = useState('any');
    const [viewing, setViewing] = useState(null);   // 查看框里的条目 id
    const [importing, setImporting] = useState(false);
    const [ctxAt, setCtxAt] = useState(null);   // 右键菜单：{node, ctx, x, y}
    const [sel, setSel] = useState(() => new Set());   // 选中的条目 id（组不进集合，状态由里面的条目算）
    const [expanded, setExpanded] = useState(() => new Set());   // 列表里展开的组
    const [cleanup, setCleanup] = useState(null);   // 清理哪一组（节点）
    const [assign, setAssign] = useState(null);     // 归入视频：条目 id
    const [purge, setPurge] = useState(null);       // 永久删除：{ids, all}
    const idxOf = window.useSpaceIndex();
    const [semSt] = window.BC_SEMSTATE.useSemantic();
    /* 任务详情「在 Space 中查看」带过来的条目（apprail-store 的 openSpaceEntry）：到了就打开它的查看框 */
    useEffect(() => { if (app.spaceFocus) { const id = app.takeSpaceFocus(); if (id) setViewing(id); } }, [app.spaceFocus]);
    const sort = SP.SORTS.some((s) => s.k === app.prefs.spaceSort) ? app.prefs.spaceSort : 'recent';
    const mode = app.prefs.spaceView === 'list' ? 'list' : 'grid';
    const ctx = useGroupCtx(app);
    const dirsById = ctx.dirs, movies = ctx.movies;
    const from = route.from ? movies[route.from] || null : null;
    const dir = route.id && (route.id === 'none' || dirsById[route.id]) ? route.id : null;
    const groupKey = route.group || null;
    const trash = cat === 'trash';
    const groupable = (cat === 'all' || cat === 'loose' || trash) && !from && !groupKey;
    const grouping = groupable && app.prefs.spaceGroup !== 'none';
    const treeMode = !from && (!!groupKey || cat === 'movie' || grouping);

    /* 这一类、这个项目里的条目（还没搜索、没按状态筛），分组成树 */
    const fullTree = useMemo(() => {
      if (!treeMode) return null;
      const all = app.spaceItems;
      let xs;
      if (cat === 'loose') xs = SP.looseOf(all);
      else if (cat === 'trash') xs = all.filter((it) => it.trashed);
      else if (cat === 'movie') {
        const hosts = new Set(all.filter((it) => it.kind === 'movie' && !it.trashed).map((it) => it.id));
        xs = all.filter((it) => !it.trashed && (it.kind === 'movie' || (G.folds(it) && hosts.has(it.movie))));
      } else xs = all.filter((it) => SP.inCat(it, cat));
      if (dir) xs = xs.filter((it) => (dir === 'none' ? !it.dir : it.dir === dir));
      return G.tree(xs, cat === 'movie' ? Object.assign({}, ctx, {shorts: false}) : ctx);
    }, [treeMode, app.spaceItems, cat, dir, ctx]);
    const groupNode = groupKey && fullTree ? G.find(fullTree, groupKey) : null;
    /* 进的这一组不在了（整组移入回收站、全部归入别的视频）：回到分类 */
    useEffect(() => { if (groupKey && fullTree && !groupNode) app.replace({r: 'projects', sec: route.sec, id: route.id}); }, [groupKey, fullTree, groupNode]);

    const pred = useMemo(() => {
      const qq = q.trim().toLowerCase();
      if (!qq && status === 'any') return null;
      return (it) => (!qq || String(it.name || '').toLowerCase().indexOf(qq) >= 0 || String(it.file || '').toLowerCase().indexOf(qq) >= 0)
        && (status === 'any' || (status === 'none' ? !it.status : it.status === status));
    }, [q, status]);
    const nodes = useMemo(() => {
      if (groupKey) return groupNode ? G.sortTree(pred ? G.filter(groupNode.children, pred) : groupNode.children, sort, true) : [];
      if (treeMode) return G.sortTree(pred ? G.filter(fullTree, pred) : fullTree, sort);
      return SP.view(app.spaceItems, {cat, q, sort, dir, status: status === 'any' ? null : status, from: from ? from.id : null, fold: cat === 'all' ? false : undefined})
        .map((it) => ({key: it.id, type: 'item', item: it}));
    }, [groupKey, groupNode, treeMode, fullTree, pred, sort, app.spaceItems, cat, q, dir, status, from]);
    const rows = useMemo(() => (treeMode ? G.flatten(nodes, expanded) : nodes.map((n) => ({node: n, depth: 0, open: false, has: false}))), [treeMode, nodes, expanded]);
    const dirOpts = useMemo(() => SP.dirOptions(app.spaceItems, app.dirs), [app.spaceItems, app.dirs]);
    const setDir = (k) => app.replace({r: 'projects', sec: route.sec, id: k === 'any' ? undefined : k, from: route.from});
    const catLabel = (SP.CATS.concat(SP.SPECIAL).find((c) => c.k === cat) || {}).label;

    /* 换分类、筛选、进出一组时清掉选择：操作条只对看得见的条目生效 */
    useEffect(() => { setSel(new Set()); }, [cat, dir, q, status, route.from, groupKey, grouping]);

    /* 标题后面的计数：分组时写「N 部视频 · M 个文件 · 大小」，逐个列时写条数与大小。
       大小不算索引文件夹里的文件（那是用户自己的文件，不占 BaoCut 的空间），和侧栏「占用空间」对得上；进了某一组时照实写这一组 */
    const meta = useMemo(() => {
      const own = (it) => (groupKey || !it.lib ? G.sizeOf(it) : 0);
      const t = nodes.reduce((acc, n) => { const s = G.stats(n); acc.v += s.videos; acc.f += s.files; acc.b += s.items.reduce((m, it) => m + own(it), 0); return acc; }, {v: 0, f: 0, b: 0});
      const size = t.b > 0 ? SP.formatBytes(t.b) : '';
      if (!treeMode) return [String(nodes.length), size].filter(Boolean).join(' · ');
      return [t.v ? `${t.v} 部视频` : '', t.f ? `${t.f} 个文件` : '', size].filter(Boolean).join(' · ') || '0';
    }, [nodes, treeMode, groupKey]);

    const goCat = () => app.go({r: 'projects', sec: route.sec, id: route.id});
    const openGroup = (node) => app.go({r: 'projects', sec: route.sec, id: route.id, group: node.key});
    const toggleNode = (n) => setSel((s) => G.toggle(s, n));
    const toggleAll = () => setSel((s) => G.toggleAll(s, nodes));
    const expand = (key) => setExpanded((e) => { const n = new Set(e); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    const groupKeys = treeMode && mode === 'list' ? G.groupKeys(nodes) : [];
    const allOpen = groupKeys.length > 0 && groupKeys.every((k) => expanded.has(k));
    const ctxOf = (n) => ({idx: n.item ? idxOf(n.item) : null, state: G.stateOf(n, sel), trash, here: !!groupKey && n.key === groupKey});
    const lookup = (key) => G.find(nodes, key);
    const nameOfNode = window.spaceNodeName;

    /** 一批移入回收站，给撤销；挡住的说明原因（§4.9）。 */
    const trashMany = (items, label) => {
      const {ok, blocked} = G.partitionTrash(items, {});
      if (!ok.length) { app.toast(blocked.length ? `「${blocked[0].it.name}」不能移入回收站：${blocked[0].reason}` : '没有可以移入回收站的条目', 'negative'); return; }
      app.setTrashedMany(ok, true);
      const s = G.selection(new Set(ok.map((it) => it.id)), ok);
      const skipped = blocked.length ? `；${blocked.length} 项没有移（${blocked[0].reason}）` : '';
      app.toast(`已移入回收站 · ${label || s.text}${skipped}`, null, {label: '撤销', run: () => app.setTrashedMany(ok, false)});
    };

    const onAct = (k, it) => {
      if (k === 'open') app.openMovie(it.id, {via: 'space'});
      else if (k === 'view') setViewing(it.id);
      else if (k === 'fav') app.toggleFav(it);
      else if (k === 'trash') trashMany([it], it.name);
      else if (k === 'restore') { app.setTrashed(it, false); app.toast(`已恢复 · ${it.name}`, 'positive'); }
      else if (k === 'reveal') app.toast('已在文件夹中显示（演示）');
      else if (k === 'reindex') {
        /* 重新索引（2026-10-13 待确认）：丢掉这一条已有的向量，排到队首重建（space.indexBuild {videoIds, rebuild: true}） */
        const S = window.BC_SEMSTATE;
        S.set((cur) => ({requeued: {...(cur.requeued || {}), [it.id]: true}}));
        const paused = window.BC_SEMANTIC.pauseReasonOf(S.get());
        app.toast(paused ? `「${it.name}」排到了最前；索引停着，恢复后先建它` : `「${it.name}」排到了最前，马上重建索引（演示）`, 'positive');
      }
      else if (k === 'noindex' || k === 'include') {
        /* 不索引 / 恢复索引（2026-10-13 待确认）：单条排除，删掉已有的向量、以后不建；恢复后排回队里重建 */
        const S = window.BC_SEMSTATE;
        const on = k === 'include';
        // 撤销：删向量在后台慢一步做，撤销时还没删的照旧，原型里直接回到之前的标志
        const put = (v, requeue) => S.set((cur) => {
          const next = {...(cur.noIndex || {})};
          if (v) next[it.id] = true; else delete next[it.id];
          return {noIndex: next, requeued: requeue ? {...(cur.requeued || {}), [it.id]: true} : cur.requeued};
        });
        put(!on, on);
        app.toast(on ? `「${it.name}」恢复索引，排回队里重建（演示）` : `「${it.name}」不再索引，已有的索引随后删掉（演示）`, on ? 'positive' : null,
          on ? null : {label: '撤销', run: () => put(false, false)});
      }
      else if (k === 'transcribe' && window.BC_SURFACE.ai) {
        /* product-design §4.4：转录… / 重新转录… / 重试转录… 都打开转录工具页并预选这部视频（§2.7、§5.11），不进编辑器的面板。
           重试带上失败那次的任务：模型、语言、识别说话人预填，页面顶部说明上次为什么失败 */
        const failed = it.transcribe === 'retry'
          ? app.tasks.find((x) => x.project === it.id && (x.kind === 'transcribe' || x.kind === 'retranscribe') && x.status === 'error') : null;
        if (!failed) app.go({r: 'tools', id: 'transcribe', movie: it.id});
        else {
          const m = app.projById(it.id) || {};
          const p = failed.params || {};
          const TT = window.BC_TOOL_TARGETS;
          app.openToolWith('transcribe', {entry: it, retryOf: failed, params: {source: 'space',
            model: p.model || failed.model || m.model || 'moss-transcribe', lang: p.lang || TT.langCode(failed.lang || m.lang) || 'auto',
            speakers: p.speakers != null ? p.speakers : null}});
        }
      } else if (k === 'task' && window.BC_SURFACE.pages) {
        /* 生成中的条目：产物记着任务；视频找指向它的转录任务（在跑或排队的那条） */
        const live = app.tasks.filter((x) => x.project === it.id && (x.status === 'running' || x.status === 'queued'));
        const t = it.task ? {id: it.task} : live.find((x) => x.kind === 'transcribe' || x.kind === 'retranscribe') || live[0];
        app.go(t ? {r: 'task', id: t.id} : {r: 'tasks'});
      }
    };

    /** 节点上的动作：组的（进这一组、清理、整组移入回收站 / 恢复、归入视频、选择）在这里，条目自己的交给 onAct。 */
    const onNode = (k, node) => {
      const items = G.stats(node).items;
      const name = nameOfNode(node);
      if (k === 'primary') {
        if (node.type === 'bucket') { if (mode === 'list') expand(node.key); else openGroup(node); return; }
        onAct(node.item.kind === 'movie' ? 'open' : 'view', node.item);
      } else if (k === 'group') openGroup(node);
      else if (k === 'select') toggleNode(node);
      else if (k === 'cleanup') setCleanup(node);
      else if (k === 'trash-group') trashMany(items, `「${name}」整组`);
      else if (k === 'restore-group') { app.setTrashedMany(items, false); app.toast(`已恢复 · 「${name}」整组`, 'positive'); }
      else if (k === 'purge') setPurge({ids: items.filter((x) => !x.lib).map((x) => x.id)});
      else if (k === 'assign') setAssign(items.filter(G.canAssign).map((x) => x.id));
      else if (node.item) onAct(k, node.item);
    };

    /** 操作条上的动作，对选中的条目。 */
    const onBulk = (k) => {
      const s = G.selection(sel, app.spaceItems);
      const its = s.items;
      if (k === 'fav') {
        const v = !s.allFav;
        app.setFavMany(its, v);
        app.toast(`${v ? '已收藏' : '已取消收藏'} · ${s.text}`, v ? 'positive' : null);
        setSel(new Set());
      } else if (k === 'assign') setAssign(its.map((it) => it.id));
      else if (k === 'trash') { trashMany(its); setSel(new Set()); }
      else if (k === 'restore') { app.setTrashedMany(its, false); app.toast(`已恢复 · ${s.text}`, 'positive'); setSel(new Set()); }
      else if (k === 'purge') setPurge({ids: its.filter((x) => !x.lib).map((x) => x.id)});
    };
    const doAssign = (ids, target) => {
      const before = app.assignToMovie(ids, target.id);
      app.toast(`已归入「${target.name}」· ${ids.length} 个文件`, 'positive', {label: '撤销', run: () => app.restoreAssign(before)});
      setSel(new Set());
    };
    const doPurge = (ids) => {
      const s = G.selection(new Set(ids), app.spaceItems);
      app.purgeItems(ids);
      app.toast(`已永久删除 ${s.text}${s.bytes ? `，释放 ${SP.formatBytes(s.bytes)}` : ''}`);
      setSel(new Set());
    };
    const doCleanup = (plan) => trashMany(plan.ids.map((id) => app.spaceItems.find((x) => x.id === id)).filter(Boolean));

    const filtered = !!(q.trim() || dir || status !== 'any' || from);
    /* 搜索框有字时上面已有「讲话内容里」：名称没对上只写一行，不再用大号空态说「没有符合条件的条目」（那会像是整个搜索都没结果） */
    const named = !!(q.trim() && !trash && !groupKey);
    const empty = () => (named ? (
      <p className="space__none t-detail">{`${dir || status !== 'any' || from ? '在当前项目与状态筛选下，' : ''}名称和文件里没有「${q.trim()}」。`}</p>
    ) : (
      <R.IllustratedMessage size="S">
        <R.Heading>{filtered ? '没有符合条件的条目' : groupKey ? '这一组没有文件了' : trash ? '回收站是空的' : cat === 'fav' ? '还没有收藏'
          : cat === 'loose' ? '文件都归入了视频' : `还没有${catLabel}`}</R.Heading>
        <R.Content>{filtered ? '换个关键词，或清除筛选。' : groupKey ? '视频导出、生成的文件会收在这里。' : trash ? '移入回收站的条目会在这里，可以恢复。'
          : cat === 'loose' ? '工具结果、项目里散着的文件会出现在这里，可以归入某部视频。' : '在会话里让 Agent 做，或从右上角「新建」开始。'}</R.Content>
      </R.IllustratedMessage>
    ));
    const trashIds = trash ? app.spaceItems.filter((it) => it.trashed && !it.lib).map((it) => it.id) : [];
    const gs = groupNode ? G.stats(groupNode) : null;
    const gSize = gs && gs.bytes > 0 ? SP.formatBytes(gs.bytes) : '';

    return (
      <div className="space" onKeyDown={(e) => { if (e.key === 'Escape' && sel.size && !e.defaultPrevented) setSel(new Set()); }}>
        <header className="space__bar">
          {groupKey ? (
            <nav className="space__crumbs" aria-label="位置">
              <R.Link isQuiet variant="secondary" onPress={goCat}>{catLabel}</R.Link>
              <R.Icons.ChevronRight />
              <span className="space__crumbs-t">{groupNode ? nameOfNode(groupNode) : ''}</span>
            </nav>
          ) : <h1 className="space__title">{catLabel}<span className="space__n">{meta}</span></h1>}
          <div className="space__actions">
            <div className="space__search">
              <R.SearchField aria-label="搜索 Space" placeholder={groupKey ? '在这一组里搜索' : '搜索名称、文件或讲话内容'} size="M" value={q} onChange={setQ} />
            </div>
            <NewMenu dir={dir && dir !== 'none' ? dir : null} onImport={() => setImporting(true)} />
          </div>
        </header>
        {groupNode ? (
          <section className="space__grp" aria-label={nameOfNode(groupNode)}>
            <div className="space__grp-cover"><window.SpaceNodePreview node={groupNode} movies={movies} /></div>
            <div className="space__grp-body">
              <h1 className="space__grp-t">{nameOfNode(groupNode)}</h1>
              <p className="space__grp-d">{[groupNode.item ? SP.sourceText(groupNode.item, dirsById, movies) : groupNode.bucket.desc,
                G.countText(groupNode), gSize ? `共 ${gSize}` : '', SP.agoText(gs.activity)].filter(Boolean).join(' · ')}</p>
              <div className="space__grp-acts">
                {groupNode.type === 'movie' && !trash
                  ? <R.Button variant="accent" onPress={() => onAct('open', groupNode.item)}><R.Icons.OpenIn /><R.Text>打开视频</R.Text></R.Button> : null}
                {!trash && (groupNode.children || []).length
                  ? <R.Button variant="secondary" onPress={() => setCleanup(groupNode)}><R.Icons.Archive /><R.Text>清理…</R.Text></R.Button> : null}
                <window.SpaceNodeMenu node={groupNode} ctx={ctxOf(groupNode)} onNode={onNode} />
              </div>
            </div>
          </section>
        ) : null}
        <div className="space__tools">
          <div className="space__filters">
            {groupKey ? null : (
              <R.Picker aria-label="项目" size="M" UNSAFE_className="space__pick" menuWidth={240}
                selectedKey={dir || 'any'} onSelectionChange={(k) => setDir(String(k))}>
                <R.PickerItem id="any" textValue="全部项目">全部项目</R.PickerItem>
                {dirOpts.map((o) => <R.PickerItem key={o.k} id={o.k} textValue={o.label}>{o.label}</R.PickerItem>)}
              </R.Picker>
            )}
            <R.Picker aria-label="状态" size="M" UNSAFE_className="space__pick" menuWidth={180}
              selectedKey={status} onSelectionChange={(k) => setStatus(String(k))}>
              <R.PickerItem id="any" textValue="全部状态">全部状态</R.PickerItem>
              {Object.values(SP.STATUS).map((s) => <R.PickerItem key={s.k} id={s.k} textValue={s.label}>{s.label}</R.PickerItem>)}
              <R.PickerItem id="none" textValue="无状态">无状态</R.PickerItem>
            </R.Picker>
            <R.Picker aria-label="排序" size="M" UNSAFE_className="space__pick" menuWidth={180}
              selectedKey={sort} onSelectionChange={(k) => app.setPref('spaceSort', String(k))}>
              {SP.SORTS.map((s) => <R.PickerItem key={s.k} id={s.k} textValue={s.label}>{s.label}</R.PickerItem>)}
            </R.Picker>
            {groupable ? (
              <R.Picker aria-label="分组" size="M" UNSAFE_className="space__pick" menuWidth={180}
                selectedKey={grouping ? 'video' : 'none'} onSelectionChange={(k) => app.setPref('spaceGroup', String(k))}>
                <R.PickerItem id="video" textValue="按视频分组">按视频分组</R.PickerItem>
                <R.PickerItem id="none" textValue="不分组">不分组</R.PickerItem>
              </R.Picker>
            ) : null}
            {trash && trashIds.length ? (
              <R.Button variant="secondary" size="M" onPress={() => setPurge({ids: trashIds, all: true})}>清空回收站…</R.Button>
            ) : null}
          </div>
          <R.SegmentedControl aria-label="视图" selectedKey={mode} onSelectionChange={(k) => app.setPref('spaceView', String(k))}>
            <R.SegmentedControlItem id="grid" aria-label="网格"><R.Icons.ViewGrid /></R.SegmentedControlItem>
            <R.SegmentedControlItem id="list" aria-label="列表"><R.Icons.ViewList /></R.SegmentedControlItem>
          </R.SegmentedControl>
        </div>
        {from ? (
          <div className="space__filter" role="status">
            <span className="space__filter-t">只看「{from.title}」切出的短视频</span>
            <R.ActionButton size="S" isQuiet onPress={() => app.openMovie(from.id, {via: 'space'})}>打开来源视频</R.ActionButton>
            <R.ActionButton size="S" isQuiet onPress={() => app.replace({r: 'projects', sec: route.sec, id: route.id})}>清除筛选</R.ActionButton>
          </div>
        ) : null}
        {!trash && !groupKey ? (
          <window.SpaceFolderNotice folders={semSt.folders || window.BC_DATA.semantic.folders} onOpen={() => app.go({r: 'settings', sec: 'semantic'})} />
        ) : null}
        {/* 按内容找（embedding-integration §2.1）：搜索框有字时在名称匹配上面；空着时给几条示例。回收站与一组的页面里不找 */}
        {!trash && !groupKey ? <window.SpaceContentSearch q={q} setQ={setQ} dir={dir} onView={setViewing} /> : null}
        {named ? <h2 className="space__sub">名称与文件</h2> : null}
        {nodes.length ? (
          <window.SpaceSelectBar nodes={nodes} sel={sel} list={app.spaceItems} onToggleAll={toggleAll} meta={groupKey ? meta : ''}
            expand={groupKeys.length ? {open: allOpen, onPress: () => setExpanded(allOpen ? new Set() : new Set(groupKeys))} : null} />
        ) : null}
        <div className="space__list" {...window.spaceContextHandlers(lookup, (at) => setCtxAt({...at, ctx: ctxOf(at.node)}))}>
          {mode === 'list'
            ? <window.SpaceTable rows={rows} movies={movies} dirs={dirsById} sel={sel} nested={treeMode} ctxOf={ctxOf}
                onNode={onNode} onToggle={toggleNode} onExpand={expand} empty={empty} />
            : <window.SpaceGrid nodes={nodes} movies={movies} sel={sel} ctxOf={ctxOf} onNode={onNode} onToggle={toggleNode} empty={empty} />}
          <window.SpaceActionBar sel={sel} list={app.spaceItems} trash={trash} onClear={() => setSel(new Set())} onBulk={onBulk} />
        </div>
        <window.SpaceContextMenu at={ctxAt} onNode={onNode} onClose={() => setCtxAt(null)} />
        <window.SpaceViewer id={viewing} onClose={() => setViewing(null)} onSwitch={setViewing} onAct={onAct} movies={movies} dirs={dirsById} />
        <window.SpaceImport open={importing} dir={dir && dir !== 'none' ? dir : null} onClose={() => setImporting(false)} />
        <window.SpaceCleanup node={cleanup} onClose={() => setCleanup(null)} onConfirm={doCleanup} />
        <window.SpaceAssign ids={assign} list={app.spaceItems} dirs={app.dirs} onClose={() => setAssign(null)} onConfirm={doAssign} />
        <window.SpacePurge ask={purge} list={app.spaceItems} onClose={() => setPurge(null)} onConfirm={doPurge} />
      </div>
    );
  }

  Object.assign(window, {SpacePage, SpaceSidebar});
})();
