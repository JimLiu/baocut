/* Space 的列表区（2026-10-01，product-design §4.3–§4.4）—— 只在 App 入口加载，控件用 react-spectrum S2。
   网格是 React Aria GridList + S2 Card，列表是 TableView（七列：名称 / 时长 / 类型 / 来源 / 规格 / 状态 / 最近活动）。
   有时长的条目（视频、成片、音频）时长是首要事实（§4.3）：卡片预览右下角压一枚时长角标，列表里「时长」紧跟名称；
   分辨率、文件大小、句数这些次要事实归「规格」，卡片的描述行写「类型 · 规格」。
   列表的名称列和卡片一样先放缩略图（ItemPreview 的 small 档，§4.3），行高因此用 spacious 密度。
   网格按可用宽度自然降为一列；TableView 继续虚拟化。外框给定高，各自负责滚动。
   条目是 BC_SPACE.items 投影出来的；这里只画，动作回调给 page-space.jsx。
   「全部」与「视频」里一部视频只有一张卡（BC_SPACE.group）：它导出、生成的文件收在卡上的「N 个文件」里，
   视频自己没有状态时，状态灯替这些文件里最该被看见的那个说话（生成中 / 失败 / 缺失 / 来源已变）。
   语义索引的标志（2026-10-13 待确认，BC_SPACE_INDEX）：卡片缩略图左上角、列表名称后面各一枚，悬停说明写各通道；
   右键与 ⋯ 是同一份菜单，能重建的条目多一项「重新索引」。

   按视频整理（2026-12-06 待确认，BC_SPACE_GROUPS）：列表与网格画的是节点——视频组、一堆散文件、单个条目。
   列表里组可以就地展开（缩进一层，短视频再往里一层）；网格里点「N 个文件」进这一组的页面。
   最前一格是勾选：勾一组就是勾它里面的全部，部分勾选是半选；选择存在 page-space.jsx，这里只画与回调。
   「规格」一列让给「大小」，分辨率、句数挪到名字下面那行灰字。 */
(function () {
  const SP = window.BC_SPACE;

  /* 状态色调 → S2 StatusLight */
  const LIGHT = {informative: 'informative', notice: 'notice', positive: 'positive', negative: 'negative'};

  /** 最近活动：收了文件的视频取它和文件里最近的一次。 */
  const activity = (it) => (it.activity != null ? it.activity : it.mtime);

  /** 条目 → 语义索引状态（BC_SPACE_INDEX.entryState）；读设置 › 语义索引的演示状态，没装模型时都是 null。
      GridList / TableBody 按 items 缓存渲染过的条目，语义状态要放进 `dependencies` 才会重画标志。 */
  function useSpaceIndex() {
    const app = useApp();
    const [st, sem] = window.BC_SEMSTATE.useSemantic();
    const X = window.BC_SPACE_INDEX;
    const SEM = window.BC_DATA.semantic;
    const visual = st.install === 'full' && st.visual;
    const paused = !!window.BC_SEMANTIC.pauseReasonOf(st);
    return (it) => {
      const mv = it && it.movie ? app.projById(it.movie) : null;
      const d = it && it.dir ? (app.dirs || []).find((x) => x.id === it.dir) : null;
      return X.entryState(it, {sem, visual, paused, demo: SEM.entries, requeued: st.requeued, movieName: mv ? mv.title : null,
        noIndex: st.noIndex, excluded: st.excluded, dirName: d ? d.name : null});
    };
  }

  /** 查看框里的语义索引状态：图标（在建时转圈）+ 悬停说明；`withText` 时后面跟状态文字。 */
  function IndexMark({s, className, withText}) {
    const R = window.RSP;
    if (!s || (!withText && s.k === 'empty')) return null;
    const title = window.BC_SPACE_INDEX.stateTitle(s);
    const Icon = s.icon ? R.Icons[s.icon] : null;
    return (
      <span className={cx('sp-idx', `sp-idx--${s.tone}`, className)} title={title} role="img" aria-label={title}>
        {Icon ? <Icon /> : <R.ProgressCircle size="S" isIndeterminate aria-label={s.label} UNSAFE_className="sp-idx__spin" />}
        {withText ? <span className="sp-idx__t">{s.label}{s.pct != null ? ` ${s.pct}%` : ''}</span> : null}
      </span>
    );
  }

  /** 状态：灯 + 字。视频自己没有状态时看名下的文件（filesAttention）；都没有时列表里写一道横线，卡片上写最近活动（`quiet`）。
      `files`：分组时组里的条目（视频组不含视频本身），替 it.files 说话。 */
  function ItemStatus({it, quiet, files}) {
    const R = window.RSP;
    const s = it.status ? SP.STATUS[it.status] : null;
    const att = s ? null : SP.filesAttention(files ? {files} : it);
    if (att) return <R.StatusLight size="S" variant={LIGHT[SP.STATUS[att.status].tone] || 'neutral'}>{att.text}</R.StatusLight>;
    if (!s) return quiet ? <span className="sp-muted">{SP.agoText(activity(it))}</span> : <span className="sp-muted">—</span>;
    return <R.StatusLight size="S" variant={LIGHT[s.tone] || 'neutral'}>{SP.statusText(it)}</R.StatusLight>;
  }

  /** 预览块：视频用编辑器同款的封面（Thumb）；文档与字幕使用实际正文摘要；没有预览文件的条目保留类型占位。
      `big` 是查看框里的大图，`small` 是列表行里的缩略图：小到放不下正文与「找不到文件」的角标，
      文档只留纸面和类型图标，缺失只靠 is-missing 的灰底，文字改由 aria-label 说。 */
  function ItemPreview({it, movie, big, small}) {
    const R = window.RSP;
    const size = big ? 'sp-prev--big' : small ? 'sp-prev--small' : null;
    const missing = it.status === 'missing';
    const Icon = R.Icons[SP.KINDS[it.kind].icon];
    if (it.kind === 'movie' && movie) {
      return <window.Thumb p={movie} className={cx('sp-prev', size)} />;
    }
    if ((it.kind === 'doc' || it.kind === 'subtitle') && it.text && !missing) {
      if (small) {
        return <div className={cx('sp-prev', 'sp-prev--document', size)} aria-hidden="true">
          <div className="sp-prev__paper"><Icon /></div>
        </div>;
      }
      return <div className={cx('sp-prev', 'sp-prev--document', size)}>
        <div className="sp-prev__paper" aria-hidden="true"><pre>{it.text}</pre></div>
        <span className="sp-prev__doctype">{SP.KINDS[it.kind].label}</span>
      </div>;
    }
    if (it.kind === 'image' && it.art) {
      /* 列表行里名字就在旁边，缩略图不再重复读一遍 */
      const a11y = small ? {'aria-hidden': true} : {role: 'img', 'aria-label': it.name};
      return <div className={cx('sp-prev', size)} {...a11y} style={{background: it.art}} />;
    }
    const hue = it.hue == null ? 220 : it.hue;
    return (
      <div className={cx('sp-prev', 'sp-prev--kind', size, missing && 'is-missing')}
        style={{'--sp-hue': hue}} {...(small && missing ? {role: 'img', 'aria-label': '找不到文件'} : {})}>
        <Icon />
        {missing && !small ? <span className="sp-prev__flag">找不到文件</span> : null}
      </div>
    );
  }
  /** 视频的转录动作（§4.4）：失败的排在最前；回收站里的不给（先恢复）；Web 没有 AI 入口。 */
  function transcribeItem(R, it) {
    const k = it.kind === 'movie' && !it.trashed && window.BC_SURFACE.ai ? it.transcribe : null;
    if (!k) return null;
    const label = SP.TRANSCRIBE[k].label;
    return <R.MenuItem key="transcribe" id="transcribe" textValue={label.replace('…', '')}><R.Icons.Redo /><R.Text>{label}</R.Text></R.MenuItem>;
  }

  /** 条目菜单的各项。`idx`：这一条的语义索引状态，能重建时多一项「重新索引」。`noTrash`：组的菜单另给整组的回收站动作。 */
  function menuItems(R, it, idx, noTrash) {
    const tx = transcribeItem(R, it);
    const infoLabel = (it.files || []).length ? '查看信息与文件' : '查看信息';
    /* 只有快照的视频目录打开时就地重建（视频格式规范 §9.7），菜单与查看器的主按钮同一个说法 */
    const openLabel = it.status === 'rebuild' ? '重建并打开' : '打开视频';
    const items = [
      it.transcribe === 'retry' ? tx : null,
      it.kind === 'movie' && !it.lib
        ? <R.MenuItem key="open" id="open" textValue={openLabel}><R.Icons.OpenIn /><R.Text>{openLabel}</R.Text></R.MenuItem>
        : <R.MenuItem key="view" id="view" textValue="查看"><R.Icons.Preview /><R.Text>查看</R.Text></R.MenuItem>,
      it.kind === 'movie' && !it.lib
        ? <R.MenuItem key="view" id="view" textValue={infoLabel}><R.Icons.InfoCircle /><R.Text>{infoLabel}</R.Text></R.MenuItem>
        : null,
      it.transcribe === 'retry' ? null : tx,
      it.status === 'generating' && window.BC_SURFACE.pages
        ? <R.MenuItem key="task" id="task" textValue="查看任务"><R.Icons.Clock /><R.Text>查看任务</R.Text></R.MenuItem> : null,
      idx && idx.canReindex
        ? <R.MenuItem key="reindex" id="reindex" textValue="重新索引"><R.Icons.Refresh /><R.Text>重新索引</R.Text>
          <R.Text slot="description">{idx.k === 'failed' ? '再试一次，排到最前' : '丢掉这一条的索引，排到最前重建'}</R.Text></R.MenuItem> : null,
      idx && idx.canExclude
        ? <R.MenuItem key="noindex" id="noindex" textValue="不索引"><R.Icons.StopProcessing /><R.Text>不索引</R.Text>
          <R.Text slot="description">删掉这一条的索引，以后也不建；只能按字面找到</R.Text></R.MenuItem> : null,
      idx && idx.canInclude
        ? <R.MenuItem key="include" id="include" textValue="恢复索引"><R.Icons.Refresh /><R.Text>恢复索引</R.Text>
          <R.Text slot="description">排回索引队列，按讲话内容与画面建</R.Text></R.MenuItem> : null,
      <R.MenuItem key="fav" id="fav" textValue={it.fav ? '取消收藏' : '收藏'}>{it.fav ? <R.Icons.StarFilled /> : <R.Icons.Star />}<R.Text>{it.fav ? '取消收藏' : '收藏'}</R.Text></R.MenuItem>,
      <R.MenuItem key="reveal" id="reveal" textValue="在文件夹中显示"><R.Icons.Folder /><R.Text>在文件夹中显示</R.Text></R.MenuItem>,
      /* 索引文件夹里的文件只读（2026-10-14 确认）：不进回收站；不想要了就在设置里移除那个文件夹 */
      it.lib || noTrash ? null : it.trashed
        ? <R.MenuItem key="restore" id="restore" textValue="从回收站恢复"><R.Icons.Revert /><R.Text>从回收站恢复</R.Text></R.MenuItem>
        : <R.MenuItem key="trash" id="trash" textValue="移入回收站"><R.Icons.Delete /><R.Text>移入回收站</R.Text></R.MenuItem>,
    ].filter(Boolean);
    return items;
  }

  /* ---------- 节点（2026-12-06 待确认，BC_SPACE_GROUPS） ---------- */
  const G = window.BC_SPACE_GROUPS;
  const nodeName = (n) => (n.item ? n.item.name : n.bucket.name);
  /** 有名下条目的视频组或一堆文件：菜单与勾选按整组算。 */
  const isGroup = (n) => !!(n && n.type !== 'item' && n.children && n.children.length);

  /** 节点菜单（⋯ 与右键共用一份）。ctx = {idx, state, trash, here}：here = 已经在这一组的页面里。
      条目：原来那份，能归入视频的多一项「归入视频…」，回收站里多一项「永久删除…」。
      组：进这一组、清理…、整组移入回收站（回收站里是恢复整组、永久删除…）；视频组前面仍是视频自己的那份（打开、转录、收藏…）。
      都带「选择 / 取消选择」，网格里右键也能勾。 */
  function nodeMenuItems(R, node, ctx) {
    const c = ctx || {};
    const it = node.item;
    const group = isGroup(node);
    const out = it ? menuItems(R, it, c.idx, group) : [];
    if (group && !c.here) {
      out.unshift(<R.MenuItem key="group" id="group" textValue="查看这一组"><R.Icons.FolderOpen /><R.Text>查看这一组</R.Text>
        <R.Text slot="description">{G.countText(node)}</R.Text></R.MenuItem>);
    }
    if (it && !group && !c.trash && G.canAssign(it)) {
      out.push(<R.MenuItem key="assign" id="assign" textValue="归入视频"><R.Icons.FolderMoveTo /><R.Text>归入视频…</R.Text>
        <R.Text slot="description">在 Space 里和一部视频收在一起，文件不动</R.Text></R.MenuItem>);
    }
    if (group && !c.trash) {
      const loose = G.stats(node).items.filter(G.canAssign);
      if (node.type === 'bucket' && loose.length) {
        out.push(<R.MenuItem key="assign" id="assign" textValue="全部归入视频"><R.Icons.FolderMoveTo /><R.Text>全部归入视频…</R.Text></R.MenuItem>);
      }
      out.push(<R.MenuItem key="cleanup" id="cleanup" textValue="清理"><R.Icons.Archive /><R.Text>清理…</R.Text>
        <R.Text slot="description">挑出要移入回收站的文件</R.Text></R.MenuItem>);
      if (G.stats(node).items.some((x) => !G.trashBlock(x))) {
        out.push(<R.MenuItem key="trash-group" id="trash-group" textValue="整组移入回收站"><R.Icons.Delete /><R.Text>整组移入回收站</R.Text>
          <R.Text slot="description">{node.type === 'movie' ? `视频和它的${G.countText(node)}` : G.countText(node)}</R.Text></R.MenuItem>);
      }
    }
    if (group && c.trash) {
      out.push(<R.MenuItem key="restore-group" id="restore-group" textValue="恢复整组"><R.Icons.Revert /><R.Text>恢复整组</R.Text></R.MenuItem>);
    }
    if (c.trash && !(it && it.lib)) {
      out.push(<R.MenuItem key="purge" id="purge" textValue="永久删除"><R.Icons.Delete /><R.Text>永久删除…</R.Text></R.MenuItem>);
    }
    out.push(<R.MenuItem key="select" id="select" textValue={c.state === 'all' ? '取消选择' : '选择'}><R.Icons.ListMultiSelect />
      <R.Text>{c.state === 'all' ? '取消选择' : '选择'}</R.Text></R.MenuItem>);
    return out;
  }

  /** 节点的 ⋯ 菜单（卡片与行共用）。 */
  function NodeMenu({node, ctx, onNode}) {
    const R = window.RSP;
    return (
      <R.ActionMenu aria-label={`「${nodeName(node)}」的操作`} isQuiet size="S" onAction={(k) => onNode(String(k), node)}>{nodeMenuItems(R, node, ctx)}</R.ActionMenu>
    );
  }

  /** 右键菜单：在指针那一点（键盘的菜单键 / ⇧F10 在条目左上角）弹出，和 ⋯ 是同一份。
      `at` = {node, ctx, x, y}；一个 0 尺寸的 fixed 锚点当触发处（同时间轴的右键菜单）。 */
  function SpaceContextMenu({at, onNode, onClose}) {
    const R = window.RSP;
    const anchor = React.useRef(null);
    const [ready, setReady] = React.useState(false);
    React.useLayoutEffect(() => { setReady(!!at); }, [at]);
    if (!at) return null;
    const label = `「${nodeName(at.node)}」的操作`;
    return (
      <>
        <span ref={anchor} className="sp-ctx" style={{left: at.x, top: at.y}} aria-hidden="true" />
        {ready ? (
          <R.Popover isOpen triggerRef={anchor} placement="bottom start" hideArrow padding="none"
            onOpenChange={(v) => { if (!v) onClose(); }} aria-label={label}>
            <R.Menu aria-label={label} autoFocus="first" onAction={(k) => { onClose(); onNode(String(k), at.node); }}>
              {nodeMenuItems(R, at.node, at.ctx)}
            </R.Menu>
          </R.Popover>
        ) : null}
      </>
    );
  }

  /** 列表区上的右键与菜单键：找到指针 / 焦点所在的节点（React Aria 在行上写 data-key），弹出右键菜单。 */
  function contextHandlers(lookup, open) {
    const find = (el) => {
      // 只认行：S2 表格的单元格也带 data-key（「行键:列键」），直接找最近的 data-key 会落在单元格上
      const row = el && el.closest ? el.closest('[role="row"][data-key]') : null;
      const node = row ? lookup(row.getAttribute('data-key')) : null;
      return node ? {node, row} : null;
    };
    return {
      onContextMenu: (e) => {
        const hit = find(e.target);
        if (!hit) return;
        e.preventDefault();
        open({node: hit.node, x: e.clientX, y: e.clientY});
      },
      onKeyDown: (e) => {
        if (!(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return;
        const hit = find(document.activeElement);
        if (!hit) return;
        e.preventDefault();
        const r = hit.row.getBoundingClientRect();
        open({node: hit.node, x: r.left + 16, y: r.top + 16});
      },
    };
  }

  /** 勾选框：组是三态（全选中 / 部分 / 没有）。 */
  function SelCheck({state, label, onToggle, className}) {
    const R = window.RSP;
    return (
      <span className={cx('sp-check', className, state !== 'none' && 'is-on')}>
        <R.Checkbox aria-label={`选择「${label}」`} isSelected={state === 'all'} isIndeterminate={state === 'some'} onChange={onToggle} />
      </span>
    );
  }

  /** 节点的预览：条目照旧；一堆文件是文件夹样的图标块。 */
  function NodePreview({node, movies, small}) {
    const R = window.RSP;
    if (node.item) return <ItemPreview it={node.item} movie={movies[node.item.id]} small={small} />;
    const Icon = R.Icons[node.bucket.icon] || R.Icons.Folder;
    return <div className={cx('sp-prev', 'sp-prev--bucket', small && 'sp-prev--small')} aria-hidden="true"><Icon /></div>;
  }

  /** 节点的状态：条目照旧；组没有自己的状态时替组里最该被看见的那个说话（视频组不含视频本身）。 */
  function NodeStatus({node, quiet}) {
    const s = G.stats(node);
    const files = s.items.filter((x) => x !== node.item);
    if (node.item) return <ItemStatus it={isGroup(node) ? Object.assign({}, node.item, {activity: s.activity}) : node.item} quiet={quiet} files={isGroup(node) ? files : undefined} />;
    return <ItemStatus it={{status: null, activity: s.activity}} quiet={quiet} files={files} />;
  }

  const bytesText = (node) => { const b = G.stats(node).bytes; return b > 0 ? SP.formatBytes(b) : ''; };

  /** 卡片描述行：条目「类型 · 规格」；视频组「视频 · 分辨率 · 共 大小」；一堆文件「类型 · 大小」。 */
  function cardDesc(node) {
    const it = node.item;
    if (it && !isGroup(node)) return SP.hitsText(it) || `${SP.KINDS[it.kind].label}${SP.specText(it) ? ' · ' + SP.specText(it) : ''}${it.ver ? ` · v${it.ver}` : ''}`;
    const size = bytesText(node);
    if (it) return [SP.KINDS[it.kind].label, SP.specText(it, {noSize: true}), size ? `共 ${size}` : ''].filter(Boolean).join(' · ');
    return [node.bucket.type, size].filter(Boolean).join(' · ');
  }

  /** 卡片上的「N 个文件」：进这一组的页面。有短视频时写「N 项」。 */
  function GroupButton({node, onNode}) {
    const R = window.RSP;
    if (!isGroup(node)) return null;
    const s = G.stats(node);
    const n = G.memberCount(node);
    const shorts = node.type === 'movie' ? s.videos - 1 : s.videos;
    return (
      <R.ActionButton size="S" isQuiet UNSAFE_className="sp-files" onPress={() => onNode('group', node)}
        aria-label={`查看这一组：${G.countText(node)}${G.summaryText(node) ? '，' + G.summaryText(node) : ''}`}>
        <R.Icons.Layers /><R.Text>{shorts > 0 ? `${n} 项` : `${n} 个文件`}</R.Text>
      </R.ActionButton>
    );
  }

  /* CardView 1.7 shrinks cards to retain two columns. The reviewed responsive
     design requires readable 200px cards and a single column below 416px.
     Use the public Aria collection for navigation, with unmodified S2 cards. */
  function SpaceGrid({nodes, movies, sel, ctxOf, onNode, onToggle, empty}) {
    const R = window.RSP;
    const items = nodes.map((n) => ({id: n.key, node: n}));
    return (
      <R.GridList aria-label="Space 条目" layout="grid" items={items} dependencies={[window.BC_SEMSTATE.get(), sel]}
        className={cx('space__grid', 'bc-scroll', sel.size > 0 && 'is-selecting')} renderEmptyState={empty}
        onAction={(key) => { const r = items.find((x) => x.id === key); if (r) onNode('primary', r.node); }}>
        {(r) => {
          const n = r.node;
          const it = n.item;
          const st = G.stateOf(n, sel);
          return (
            <R.GridListItem id={r.id} textValue={nodeName(n)} className={cx('space__grid-item', st === 'all' && 'is-selected', isGroup(n) && 'is-group')}>
              <R.Card UNSAFE_className="space__card">
                <R.CardPreview>
                  <div className="sp-prev__wrap">
                    <NodePreview node={n} movies={movies} />
                    {it && SP.durationClock(it) ? <span className="sp-prev__dur" title={`时长 ${SP.durationText(it)}`}>{SP.durationClock(it)}</span> : null}
                    <SelCheck state={st} label={nodeName(n)} onToggle={() => onToggle(n)} className="sp-check--card" />
                  </div>
                </R.CardPreview>
                <R.Content>
                  <R.Text slot="title">{nodeName(n)}</R.Text>
                  <NodeMenu node={n} ctx={ctxOf(n)} onNode={onNode} />
                  <R.Text slot="description">{cardDesc(n)}</R.Text>
                </R.Content>
                <R.Footer>
                  <NodeStatus node={n} quiet />
                  {it && it.fav ? <span className="sp-fav" aria-label="已收藏"><R.Icons.StarFilled /></span> : null}
                  <GroupButton node={n} onNode={onNode} />
                </R.Footer>
              </R.Card>
            </R.GridListItem>
          );
        }}
      </R.GridList>
    );
  }

  /* 八列合计（S2 给定宽列的下限是 75）不超过 1440 宽窗口里列表区的 1056，不出横向滚动：
     勾选框放在名称格最前（单占一列会被撑到 75），名称最小 300；时长是时钟写法，80 放得下「1:20:20」；
     类型 96 放得下「索引文件夹」；大小 96 放得下「1023 MB」；状态最长「排队中 · 第 2 位」要 140，最近活动「12 分钟前」要 104；
     来源按省略号截断，最小宽度让到 132。
     「规格」让给「大小」（2026-12-06 待确认）：管空间时大小是要扫的那一列，分辨率、句数写在名字下面。 */
  const COLS = [
    {id: 'name', name: '名称', row: true, min: 300}, // 勾选框 + 缩略图；名字至少留出原来的宽度
    {id: 'dur', name: '时长', w: 80, align: 'end'}, // 首要事实，紧跟名称（§4.3）
    {id: 'kind', name: '类型', w: 96},
    {id: 'src', name: '来源', min: 132},
    {id: 'size', name: '大小', w: 96, align: 'end'},
    {id: 'status', name: '状态', w: 140},
    {id: 'ago', name: '最近活动', w: 104},
    {id: 'menu', name: '操作', w: 64, hide: true},
  ];

  /** 列表。rows = BC_SPACE_GROUPS.flatten 的结果（[{node, depth, open, has}]）；nested 时名称前留出展开的位置。 */
  function SpaceTable({rows, movies, dirs, sel, nested, ctxOf, onNode, onToggle, onExpand, empty}) {
    const R = window.RSP;
    const items = rows.map((r) => Object.assign({id: r.node.key}, r));
    const cell = (r, c) => {
      const n = r.node;
      const it = n.item;
      const group = isGroup(n);
      if (c === 'name') {
        const sub = group ? G.summaryText(n) : (it && (SP.hitsText(it) || SP.specText(it, {noSize: true})));
        return (
          <span className="sp-name">
            <SelCheck state={G.stateOf(n, sel)} label={nodeName(n)} onToggle={() => onToggle(n)} />
            <span className={cx('sp-name__in', nested && 'sp-name--tree')} style={nested ? {'--sp-depth': r.depth} : undefined}>
            {nested ? (r.has
              ? <R.ActionButton isQuiet size="XS" UNSAFE_className={cx('sp-twist', r.open && 'is-open')} onPress={() => onExpand(n.key)}
                  aria-label={`${r.open ? '收起' : '展开'}「${nodeName(n)}」`} aria-expanded={r.open}><R.Icons.ChevronRight /></R.ActionButton>
              : <span className="sp-twist-pad" aria-hidden="true" />) : null}
            <NodePreview node={n} movies={movies} small />
            <span className="sp-name__body">
              <span className="sp-name__t">{nodeName(n)}</span>
              {sub ? <span className="sp-name__sub" title={sub}>{sub}</span> : null}
            </span>
            {it && it.ver ? <span className="sp-muted">v{it.ver}</span> : null}{it && it.fav ? <R.Icons.StarFilled UNSAFE_className="sp-fav" aria-label="已收藏" /> : null}
            </span>
          </span>
        );
      }
      if (c === 'kind') return it ? SP.KINDS[it.kind].label : n.bucket.type;
      if (c === 'src') return it ? SP.sourceText(it, dirs, movies) : <span className="sp-muted">{n.bucket.desc}</span>;
      if (c === 'dur') return it && SP.durationClock(it) ? <span className="sp-num" title={SP.durationText(it)}>{SP.durationClock(it)}</span> : <span className="sp-muted">—</span>;
      if (c === 'size') {
        const t = bytesText(n);
        const out = G.stats(n).outside;
        const note = out > 0 ? `不含项目外链接的原始素材 ${SP.formatBytes(out)}` : '';
        const title = [group ? `这一组共 ${t || '0'}` : '', note].filter(Boolean).join('；') || undefined;
        return t ? <span className={cx('sp-num', group && 'sp-size--group')} title={title}>{t}</span> : <span className="sp-muted" title={title}>—</span>;
      }
      if (c === 'status') return <NodeStatus node={n} />;
      if (c === 'ago') return SP.agoText(G.stats(n).activity);
      return <NodeMenu node={n} ctx={ctxOf(n)} onNode={onNode} />;
    };
    return (
      <R.TableView aria-label="Space 条目" overflowMode="truncate" density="spacious" UNSAFE_className="space__view"
        onAction={(key) => { const r = items.find((x) => x.id === key); if (r) onNode('primary', r.node); }}>
        <R.TableHeader columns={COLS}>
          {(c) => <R.Column id={c.id} isRowHeader={!!c.row} minWidth={c.min} width={c.w} align={c.align} textValue={c.name}>
            {c.hide ? <span className="sp-vh">{c.name}</span> : c.name}</R.Column>}
        </R.TableHeader>
        <R.TableBody items={items} renderEmptyState={empty} dependencies={[window.BC_SEMSTATE.get(), sel]}>
          {(r) => (
            <R.Row id={r.id} columns={COLS}>
              {(c) => <R.Cell align={c.align}>{cell(r, c.id)}</R.Cell>}
            </R.Row>
          )}
        </R.TableBody>
      </R.TableView>
    );
  }

  Object.assign(window, {SpaceGrid, SpaceTable, SpaceItemPreview: ItemPreview, SpaceItemStatus: ItemStatus, SpaceIndexMark: IndexMark, useSpaceIndex,
    SpaceContextMenu, spaceContextHandlers: contextHandlers, SpaceNodePreview: NodePreview, spaceNodeName: nodeName, spaceIsGroup: isGroup, SpaceNodeMenu: NodeMenu});
})();
