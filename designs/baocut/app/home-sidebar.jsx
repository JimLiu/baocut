/* Home 的页面侧栏（2026-10-01，product-design §3.1）—— 只在 App 入口加载，控件全用 react-spectrum S2。

   从上到下：新建会话；然后四段（按用户反馈暂时移除 §3.1 的搜索与通知入口）——
     置顶：你钉住的项目与会话；
     Bots：home-sidebar-bots.jsx，以后主要从这里交活，所以排在项目上面；
     项目：一个项目 = 一个目录（Agent 的工作目录），展开是挂在它下面的会话，按最近活动排；
           项目行保持单行，状态汇总与路径在悬停提示里；
           段头的加号菜单：新建项目、打开已有目录；bot 自己建的作品项目不列（从那个 bot 的菜单里打开）；
     最近：不属于任何项目的会话。
   三处的会话行是同一个行组件（sessionItem）：单行标题省略，末尾显示状态图标；完整状态与时间放在悬停说明里。
   会话行尾悬停出「⋯」菜单（2026-10-30）：置顶、标为未读 / 已读、收进 bot（2026-12-28，在跑或在等你的不让点）、归档，与项目行的「⋯」同一种控件。
   段头「⋯ › 整理侧栏」三种：按项目分组、在一个列表中、按状态分组（要你处理的分段排在上面，其余在「其他会话」）。
   会话选中行按截图反馈用中性圆角底色；置顶会话带单气泡 Comment 图标。S2 SideNav 继续负责路由、树结构和键盘焦点。
   工具与服务在 App rail 的 end section 上（2026-10-02，apprail.jsx），这里不再放。
   没有缩略图、没有卡片——这里是对话的目录，不是素材库（素材在 Space）。
   树与汇总都在 model-agent-projects.js（BC_AGENT_PROJECTS）里算，这里只画。 */
(function () {
  const {useState, useMemo, useEffect} = React;
  const AP = window.BC_AGENT_PROJECTS;
  const IA = window.BC_APP_IA;
  const AG = window.BC_AGENT;

  /* 会话状态的色调 → S2 StatusLight 的 variant（「有待审阅结果」用紫，和进行中的蓝分开） */
  const LIGHT = {notice: 'notice', negative: 'negative', informative: 'informative', accent: 'purple', positive: 'positive'};

  /** 紧凑会话行：运行显示 S2 加载环，其余需关注状态使用不同形状的图标。 */
  function SessionTail({s}) {
    const R = window.RSP;
    const st = AP.statusInfo(AP.sessionStatus(s));
    if (!st) return null;
    const Icon = {waiting: R.Icons.ClockPending, failed: R.Icons.AlertTriangle}[st.k];
    return <span className={cx('hs-sess__status', `hs-sess__status--${st.k}`)} title={st.label} aria-hidden="true">
      {st.k === 'running' ? <R.ProgressCircle size="S" isIndeterminate aria-label="进行中" />
        : st.k === 'background' ? <span className="hs-sess__ring" />
        : Icon ? <Icon /> : <R.StatusLight size="S" variant={LIGHT[st.tone]} role="img" aria-label={st.label} UNSAFE_className="hs-sess__light" />}
    </span>;
  }

  /**
   * 会话行（置顶、项目下、最近、单表与状态分段同一个）：单行标题 + 行尾状态，完整内容与时间由链接说明保留。
   * 行尾「⋯」：置顶、标为未读（做完且看过、没有别的状态时才能点，只剩后台命令在跑的也行；正开着的这条不行，看着就算读过）或标为已读、归档。
   * 标为未读只是给自己留个记号：不发提醒、不进徽标。
   */
  function sessionItem(R, app, s, key, pinned = false) {
    const href = IA.hrefFor({r: 'agent', id: s.id});
    const title = s.title || '新会话';
    const status = AP.statusInfo(AP.sessionStatus(s));
    const dir = app.dirById(AP.dirOf(s, app.projects));
    const detail = `${title} · ${dir ? dir.name : '不属于任何项目'} · ${status ? status.label + ' · ' : ''}${AG.agoLabel(s.ago)}`;
    /* 归档后 toast 的按钮去已归档会话页并高亮这一条（page-archived.jsx），那里一键恢复；
       S2 toast 只有一个按钮，与归档视频的「查看归档」同一种做法（page-projects.jsx）。 */
    const archive = () => {
      app.archiveSession(s.id, true);
      if (app.route.r === 'agent' && app.route.id === s.id) app.go({r: 'home'});
      app.toast(`已归档「${title}」`, null, {label: '查看归档', run: () => app.go({r: 'archived', id: s.id})});
    };
    const st = AP.sessionStatus(s);
    const open = app.route.r === 'agent' && app.route.id === s.id;
    const onAction = (k) => {
      if (k === 'pin') app.toggleSessionPin(s.id);
      else if (k === 'unread') app.markUnread(s.id);
      else if (k === 'read') app.markRead(s.id);
      else if (k === 'bot') window.openBotDialog({kind: 'addSession', sessionId: s.id});
      else if (k === 'archive') archive();
    };
    return (
      <R.SideNavItem key={key} id={key} textValue={title} href={href} data-session-row="">
        <R.SideNavItemContent>
          <R.SideNavItemLink href={href} aria-label={detail}>
            {pinned && <R.Icons.Comment />}
            <R.Text>
              <span className="hs-sess" title={detail}>
                <span className="hs-sess__t">{title}</span>
                <SessionTail s={s} />
              </span>
            </R.Text>
          </R.SideNavItemLink>
          <R.ActionMenu aria-label={`会话「${title}」的操作`} data-session-menu="" isQuiet size="S"
            disabledKeys={[...((st && st !== 'background') || open ? ['unread'] : []), ...(window.BC_BOT.canImportSession(s) ? [] : ['bot'])]} onAction={onAction}>
            <R.MenuItem id="pin" textValue={s.pinned ? '取消置顶' : '置顶'}><R.Icons.PinOn /><R.Text>{s.pinned ? '取消置顶' : '置顶'}</R.Text></R.MenuItem>
            {st === 'unread'
              ? <R.MenuItem key="read" id="read" textValue="标为已读"><R.Icons.Visibility /><R.Text>标为已读</R.Text></R.MenuItem>
              : <R.MenuItem key="unread" id="unread" textValue="标为未读"><R.Icons.VisibilityOff /><R.Text>标为未读</R.Text></R.MenuItem>}
            <R.MenuItem id="bot" textValue="收进 bot…"><R.Icons.Import /><R.Text>收进 bot…</R.Text></R.MenuItem>
            <R.MenuItem id="archive" textValue="归档"><R.Icons.Archive /><R.Text>归档</R.Text></R.MenuItem>
          </R.ActionMenu>
        </R.SideNavItemContent>
      </R.SideNavItem>
    );
  }

  /* 目录不在了时用不了的项目菜单项（它们都要读写这个目录）；置顶与移除只动登记，照常可用。 */
  const NEEDS_FOLDER = ['new', 'space', 'brand', 'reveal', 'settings', 'import'];

  /** 从 BaoCut 移除项目（§3.1）：先确认；目录不动，会话一起删。停在这个项目的页面上时回到 Home。 */
  function confirmRemoveDir(app, d, sessionCount) {
    app.confirm({
      title: `从 BaoCut 移除「${d.name}」？`,
      body: `${sessionCount ? `它的 ${sessionCount} 个会话会一起删除，正在运行的任务先停下。` : ''}目录与里面的视频、文件都留在磁盘上，再打开这个目录就能把项目找回来。`,
      tone: 'negative', confirmLabel: '移除',
      run: () => {
        const r = app.route;
        const inDir = (r.r === 'agent' && (r.dir === d.id || (r.id && AP.dirOf(app.sessionById(r.id), app.projects) === d.id)))
          || (r.r === 'projects' && r.id === d.id) || (r.r === 'skills' && r.dir === d.id);
        if (app.removeDir(d.id) == null) return;
        if (inDir) app.go({r: 'home'});
        app.toast(`已从 BaoCut 移除「${d.name}」`);
      },
    });
  }

  /** 一个项目：文件夹行（名 + 状态汇总 / 路径）+ 它的会话；行尾 ⋯ 是项目菜单（§3.1）。
      目录不在了（missing）：标题右侧带橙色三角，要用目录的菜单项变灰，空项目的「在这里新建会话」换成提示；已有会话照常能打开看记录。 */
  function projectItem(R, app, p, key, open) {
    const d = p.dir;
    const missing = !!d.missing;
    const sum = AP.summaryText(p.summary);
    const Icon = open ? R.Icons.FolderOpen : R.Icons.Folder;
    const newHref = IA.hrefFor({r: 'agent', dir: d.id});
    const onAction = (k) => {
      if (k === 'new') app.go({r: 'agent', dir: d.id});
      else if (k === 'pin') app.toggleDirPin(d.id);
      else if (k === 'space') app.go({r: 'projects', id: d.id});
      else if (k === 'brand') app.go({r: 'skills', dir: d.id});
      else if (k === 'reveal') app.toast(`已在文件夹中显示 ${d.path}（演示）`);
      else if (k === 'settings') app.openProjectSettings(d.id);
      else if (k === 'import') app.openImport(d.id);
      else if (k === 'remove') confirmRemoveDir(app, d, p.sessions.length);
    };
    const hasBrand = window.BC_PROJECT_BRAND.hasBrand(app.projectBrands, d.id);
    const detail = missing ? `${d.name} · 目录不在了 · ${d.path}\n把它放回原处、从新位置打开，或从 BaoCut 移除这个项目` : `${d.name} · ${sum || ""} · ${d.path}`;
    return (
      <R.SideNavItem key={key} id={key} textValue={d.name} hasChildItems data-project-row="">
        <R.SideNavItemContent>
          <Icon />
          <R.Text>
            {missing
              ? <span className="hs-sess" title={detail}>
                  <span className="hs-sess__t">{d.name}</span>
                  <span className="hs-sess__status hs-sess__status--missing" role="img" aria-label="目录不在了"><R.Icons.AlertTriangle /></span>
                </span>
              : <span className="hs-proj" title={detail}>
                  <span className="hs-proj__t">{d.name}</span>
                  <span className="hs-proj__sub">{sum || `${p.movies.length ? p.movies.length + ' 部视频 · ' : ''}${d.path}`}</span>
                </span>}
          </R.Text>
          <R.ActionMenu aria-label={`项目「${d.name}」的操作`} data-project-menu="" isQuiet size="S" disabledKeys={missing ? NEEDS_FOLDER : []} onAction={onAction}>
            <R.MenuSection>
              <R.MenuItem id="new" textValue="新建会话"><R.Icons.Add /><R.Text>在这个项目里新建会话</R.Text></R.MenuItem>
              <R.MenuItem id="pin" textValue={d.pinned ? '取消置顶' : '置顶'}><R.Icons.PinOn /><R.Text>{d.pinned ? '取消置顶' : '置顶'}</R.Text></R.MenuItem>
              <R.MenuItem id="space" textValue="在 Space 中显示"><R.Icons.Asset /><R.Text>在 Space 中显示</R.Text></R.MenuItem>
              <R.MenuItem id="brand" textValue="品牌（BRAND.md）"><R.Icons.Bookmark /><R.Text slot="label">品牌（BRAND.md）</R.Text>
                <R.Text slot="description">{hasBrand ? '这个项目的会话自动参考' : '还没有，新建一份'}</R.Text></R.MenuItem>
              <R.MenuItem id="reveal" textValue="在文件夹中显示"><R.Icons.OpenIn /><R.Text>在文件夹中显示</R.Text></R.MenuItem>
              <R.MenuItem id="settings" textValue="项目设置"><R.Icons.Settings /><R.Text>项目设置…</R.Text></R.MenuItem>
              {app.openImport ? <R.MenuItem id="import" textValue="导入这个目录的会话"><R.Icons.Import /><R.Text slot="label">导入这个目录的会话…</R.Text>
                <R.Text slot="description">Claude Code / Codex 在这个目录里的会话</R.Text></R.MenuItem> : null}
            </R.MenuSection>
            <R.MenuSection>
              <R.MenuItem id="remove" textValue="从 BaoCut 移除"><R.Icons.Delete /><R.Text>从 BaoCut 移除…</R.Text></R.MenuItem>
            </R.MenuSection>
          </R.ActionMenu>
        </R.SideNavItemContent>
        {p.sessions.map((s) => sessionItem(R, app, s, `${key}/${s.id}`))}
        {p.sessions.length ? null : missing ? (
          <R.SideNavItem key="missing" id={`${key}/missing`} textValue="目录不在了">
            <R.SideNavItemContent>
              <R.Text><span className="hs-row__new" title="把它放回原处、从新位置打开，或从 BaoCut 移除这个项目">目录不在了</span></R.Text>
            </R.SideNavItemContent>
          </R.SideNavItem>
        ) : (
          <R.SideNavItem key="new" id={`${key}/new`} textValue="在这里新建会话" href={newHref}>
            <R.SideNavItemContent>
              <R.SideNavItemLink href={newHref}><R.Text><span className="hs-row__new">在这里新建会话</span></R.Text></R.SideNavItemLink>
            </R.SideNavItemContent>
          </R.SideNavItem>
        )}
      </R.SideNavItem>
    );
  }

  /** 「项目」段头：段名 + 加号菜单——新建项目 / 打开已有目录（§3.1）。
      加进来的目录排在最前、展开，并去它的「在这里新建会话」。原型没有系统的目录选择器，打开固定接一个演示目录。
      按钮是 S2 的 quiet ActionButton（S 号，与行尾的 ⋯ ActionMenu 同号），与段名同一行、右对齐到各行展开箭头那一列。 */
  function ProjectsHead({onAdded, collapsed, onToggle, grouping, sort, label}) {
    const app = useApp();
    const R = window.RSP;
    const [creating, setCreating] = React.useState(false);
    const archivedCount = app.sessions.filter((s) => s.archived).length;
    const onAction = (k) => {
      if (k === 'new') {
        setCreating(true);
      } else if (k === 'open') {
        const r = app.openDir();
        if (!r) return;
        onAdded(r.dir.id);
        app.toast(r.added ? `已接进 ${r.dir.path}（演示：这里会先让你选目录）`
          : `${r.dir.path} 已经是项目「${r.dir.name}」`);
      }
    };
    return (
      <span className="hs-head" onFocus={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {creating && <window.CreateProjectDialog onClose={() => setCreating(false)} onCreated={d => onAdded(d.id)} />}
        <SectionToggle label={label} collapsed={collapsed} onToggle={onToggle} />
        <span className="hs-head__actions">
          <R.MenuTrigger>
            <R.ActionButton isQuiet size="S" aria-label="整理项目与会话"><R.Icons.More /></R.ActionButton>
            <R.Menu aria-label="侧栏设置" onAction={(k) => { if (k === 'archived') app.go({r: 'archived'}); else if (k === 'import') app.openImport(); }}>
              <R.SubmenuTrigger>
                <R.MenuItem id="organize" textValue="整理侧栏"><R.Text>整理侧栏</R.Text></R.MenuItem>
                <R.Menu aria-label="整理侧栏" selectionMode="single" selectedKeys={[grouping]} onSelectionChange={(keys) => app.setPref('sidebarGrouping', [...keys][0])}>
                  <R.MenuItem id="project" textValue="按项目分组"><R.Text>按项目分组</R.Text></R.MenuItem>
                  <R.MenuItem id="flat" textValue="在一个列表中"><R.Text>在一个列表中</R.Text></R.MenuItem>
                  <R.MenuItem id="status" textValue="按状态分组"><R.Text>按状态分组</R.Text></R.MenuItem>
                </R.Menu>
              </R.SubmenuTrigger>
              <R.SubmenuTrigger>
                <R.MenuItem id="sort" textValue="会话排序"><R.Text>会话排序</R.Text></R.MenuItem>
                <R.Menu aria-label="会话排序" selectionMode="single" selectedKeys={[sort]} onSelectionChange={(keys) => app.setPref('sidebarSort', [...keys][0])}>
                  <R.MenuItem id="recent" textValue="最近活动"><R.Text>最近活动</R.Text></R.MenuItem>
                  <R.MenuItem id="name" textValue="名称"><R.Text>名称</R.Text></R.MenuItem>
                </R.Menu>
              </R.SubmenuTrigger>
              {/* 导入外部会话（产品设计 §3.1）：只有 App 有 */}
              {app.openImport ? <R.MenuItem id="import" textValue="导入 Claude Code / Codex 会话"><R.Icons.Import /><R.Text>导入 Claude Code / Codex 会话…</R.Text></R.MenuItem> : null}
              <R.MenuItem id="archived" textValue="已归档会话"><R.Icons.Archive /><R.Text>已归档会话</R.Text>
                {archivedCount ? <R.Text slot="description">{archivedCount} 个会话</R.Text> : null}</R.MenuItem>
            </R.Menu>
          </R.MenuTrigger>
          <R.MenuTrigger>
            <R.ActionButton isQuiet size="S" UNSAFE_className="hs-head__btn" aria-label="新建或打开项目"><R.Icons.Add /></R.ActionButton>
            <R.Menu aria-label="新建或打开项目" onAction={onAction}>
              <R.MenuItem id="new" textValue="新建项目…"><R.Icons.Folder /><R.Text>新建项目…</R.Text></R.MenuItem>
              <R.MenuItem id="open" textValue="打开已有目录…"><R.Icons.FolderOpen /><R.Text>打开已有目录…</R.Text></R.MenuItem>
            </R.Menu>
          </R.MenuTrigger>
        </span>
      </span>
    );
  }

  function SectionToggle({label, collapsed, onToggle}) {
    const R = window.RSP;
    const Icon = collapsed ? R.Icons.ChevronRight : R.Icons.ChevronDown;
    return <R.ActionButton isQuiet size="S" UNSAFE_className="hs-head__toggle" aria-label={`${collapsed ? '展开' : '折叠'}${label}`} aria-expanded={!collapsed} onPress={onToggle}>
      <R.Text><span className="hs-head__label">{label}</span><span className="hs-head__chevron"><Icon /></span></R.Text>
    </R.ActionButton>;
  }

  // Header controls own focus/keys; do not let NavigationTree redirect them to a row.
  function SectionHead(props) {
    return <span className="hs-head" onFocus={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}><SectionToggle {...props} /></span>;
  }

  function HomeSidebar() {
    const app = useApp();
    const R = window.RSP;
    const {sidebar} = app;
    const route = IA.sidebarRoute(app.route, app.nav);
    const bot = window.useBot();
    const [collapsed, setCollapsed] = useState(new Set());
    const toggleSection = (key) => setCollapsed((prev) => { const next = new Set(prev); next.has(key) ? next.delete(key) : next.add(key); return next; });
    const grouping = ['flat', 'status'].includes(app.prefs.sidebarGrouping) ? app.prefs.sidebarGrouping : 'project';
    const sort = app.prefs.sidebarSort === 'name' ? 'name' : 'recent';
    const full = useMemo(() => {
      const hidden = window.BC_BOTS.hiddenProjectIds(app.dirs);
      return AP.tree({dirs: app.dirs.filter((d) => !hidden.has(d.id)), movies: app.activeProjects, sessions: app.sessions});
    }, [app.dirs, app.activeProjects, app.sessions]);
    const tree = useMemo(() => AP.sidebarView(full, {sort}), [full, sort]);
    const curSess = route.r === 'agent' && route.id ? app.sessionById(route.id) : null;
    const curDir = route.r === 'agent' ? (curSess ? AP.dirOf(curSess, app.projects) : route.dir || null) : null;
    /* 当前会话所在的项目默认展开。 */
    const [exp, setExp] = useState(() => new Set(['proj:' + curDir]));
    useEffect(() => { if (curDir) setExp((s) => (s.has('proj:' + curDir) ? s : new Set([...s, 'proj:' + curDir]))); }, [curDir]);
    /* 段头菜单加进来的目录：展开它，去它的「在这里新建会话」。 */
    const onDirAdded = (id) => {
      setCollapsed((prev) => { const next = new Set(prev); next.delete('proj'); return next; });
      setExp((s) => new Set([...s, 'proj:' + id]));
      app.go({r: 'agent', dir: id});
    };
    const expanded = exp;
    const sel = route.r === 'agent' ? IA.hrefFor(route) : route.r === 'bot' ? window.botRowHref(route, bot) : null;
    return (
      <div className="hside hside--home" style={{width: sidebar.width || sidebar.last}}>
        <h2 className="app-section-title">BaoCut</h2>
        <div className="hside__top">
          <R.ActionButton isQuiet size="M" UNSAFE_className="hside__new"
            onPress={() => app.go({r: 'home'})}>
            <R.Icons.AddCircle /><R.Text>新建会话</R.Text>
          </R.ActionButton>
        </div>
        <div className="hside__nav bc-scroll">
          <R.SideNav aria-label="Bots、项目与会话" selectedRoute={sel} expandedKeys={expanded}
            onExpandedChange={(k) => setExp(new Set(k))}>
            {tree.pinned.length ? (
              <R.SideNavSection id="pin">
                <R.SideNavHeader><SectionHead label="置顶" collapsed={collapsed.has('pin')} onToggle={() => toggleSection('pin')} /></R.SideNavHeader>
                {(!collapsed.has('pin')) && tree.pinned.map((x) => (x.kind === 'dir'
                  ? projectItem(R, app, x.row, 'pin:' + x.id, expanded.has('pin:' + x.id))
                  : sessionItem(R, app, x.sess, 'pin:' + x.id, true)))}
              </R.SideNavSection>
            ) : null}
            {window.homeBotSection(R, app, bot, expanded)}
            {/* 按状态分组：要你处理的各成一段排在上面，段头可折叠；整理菜单仍在最后一段「其他会话」的段头上。 */}
            {grouping === 'status' ? tree.byStatus.groups.map((g) => (
              <R.SideNavSection key={'st:' + g.k} id={'st:' + g.k}>
                <R.SideNavHeader><SectionHead label={g.label} collapsed={collapsed.has('st:' + g.k)} onToggle={() => toggleSection('st:' + g.k)} /></R.SideNavHeader>
                {(!collapsed.has('st:' + g.k)) && g.sessions.map((s) => sessionItem(R, app, s, 'st:' + s.id))}
              </R.SideNavSection>
            )) : null}
            <R.SideNavSection id="proj">
              <R.SideNavHeader><ProjectsHead onAdded={onDirAdded} grouping={grouping} sort={sort} collapsed={collapsed.has('proj')} onToggle={() => toggleSection('proj')}
                label={grouping === 'project' ? '项目' : grouping === 'status' && tree.byStatus.groups.length ? '其他会话' : '会话'} /></R.SideNavHeader>
              {(!collapsed.has('proj')) && (grouping === 'flat' ? tree.flat.map((s) => sessionItem(R, app, s, 'flat:' + s.id))
                : grouping === 'status' ? tree.byStatus.rest.map((s) => sessionItem(R, app, s, 'st:' + s.id))
                : tree.projects.map((p) => projectItem(R, app, p, 'proj:' + p.dir.id, expanded.has('proj:' + p.dir.id))))}
            </R.SideNavSection>
            {grouping === 'project' && tree.loose.length ? (
              <R.SideNavSection id="recent">
                <R.SideNavHeader><SectionHead label="最近" collapsed={collapsed.has('recent')} onToggle={() => toggleSection('recent')} /></R.SideNavHeader>
                {(!collapsed.has('recent')) && tree.loose.map((s) => sessionItem(R, app, s, 'loose:' + s.id))}
              </R.SideNavSection>
            ) : null}
          </R.SideNav>
        </div>
      </div>
    );
  }

  Object.assign(window, {HomeSidebar, HomeSectionToggle: SectionToggle, SessionTail, SESSION_LIGHT: LIGHT});
})();
