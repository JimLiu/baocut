/* Home 侧栏的「Bots」段（docs/design/bots/bots-design.md §11.1）—— 只在 App 入口加载，由 home-sidebar.jsx 画在「置顶」与「项目」之间。

   一行一个 bot：图标、名字、行尾一个标记（等你处理 > 进行中 > 有新结果）。启用了还没用过的内置 bot 也是一行，外观相同，点开是它的开场页。
   最后一行「添加 bot」去启用别的内置 bot 或自己建一个（page-bot-add.jsx）。段头：名字（点了折叠，记住）、已归档的 bot（有才出现）、添加。行与菜单的规则在 model-bots.js 的 list / menuFor，这里只画。
   返回的是 SideNav 的集合项，不是组件：S2 的集合要直接看见 SideNavSection 与 SideNavItem。 */
(function () {
  const IA = window.BC_APP_IA;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;

  const ADD = {r: 'bot', view: 'add'};
  const ALL = {r: 'bot', view: 'all'};
  const routeOf = row => (row.kind === 'def' ? {r: 'bot', def: row.id} : {r: 'bot', id: row.id});

  /** 正开着的 bot 是哪一行（侧栏的选中态）；不带右栏与视图。没有这个 bot 时是 null。 */
  function botRowHref(route, bot) {
    if (route.view === 'add') return IA.hrefFor(ADD);
    if (route.view === 'all') return null;
    const {channel, def} = BOTS.resolveRoute(route, bot);
    if (channel) return IA.hrefFor({r: 'bot', id: channel.id});
    return def ? IA.hrefFor({r: 'bot', def: def.id}) : null;
  }

  const MARKS = {
    waiting: () => <span className="bot-nav__dot bot-nav__dot--attention" />,
    working: R => <R.ProgressCircle size="S" isIndeterminate aria-label="进行中" />,
    fresh: () => <span className="bot-nav__dot" />,
  };
  const mark = (R, row) => (row.mark
    ? <span className={cx('hs-sess__status', row.mark === 'working' && 'hs-sess__status--running')} title={BOTS.MARK_LABEL[row.mark]} aria-hidden="true">{MARKS[row.mark](R)}</span> : null);

  const ITEM = {
    open: () => ['OpenIn', '打开'],
    pin: row => (row.pinned ? ['PinOff', '取消固定'] : ['PinOn', '固定到顶部']),
    rename: () => ['Rename', '重命名…'],
    project: () => ['Folder', '打开作品项目'],
    settings: () => ['Settings', '设置…'],
    archive: () => ['Archive', '归档…'],
    delete: row => ['Delete', row.kind === 'def' ? '删除' : '删除…'],
    memory: () => ['Bookmark', '记忆'],
    schedule: () => ['CalendarAdd', '新建周期任务…'],
    restore: () => ['Archive', '恢复'],
  };

  /** 行菜单与 bot 页头「更多」共用的动作。没用过的内置 bot 固定时先建出来；删除它没有什么可丢的，不问，提示条上能撤销（§6.3）。 */
  function runRowAction(app, row, key) {
    const A = window.BOT_ACTIONS;
    const target = row.kind === 'def' ? {definitionId: row.id} : {channelId: row.id};
    if (key === 'open') app.go(routeOf(row));
    else if (key === 'pin' && row.kind === 'def') A.ensure(BOTS.definition(row.id), {pinned: true});
    else if (key === 'pin') A.update(row.id, {pinned: !row.pinned});
    else if (key === 'memory') app.go({r: 'bot', id: row.id, view: 'memory'});
    else if (key === 'restore') { A.setArchived(row.id, false); app.toast(`已恢复「${row.name}」`); }
    else if (key === 'project') app.go({r: 'agent', dir: row.channel.projectId});
    else if (key === 'delete' && row.kind === 'def') {
      A.disable(row.id);
      if (app.route.r === 'bot' && app.route.def === row.id) app.go({r: 'bot'});
      app.toast(`已删除「${row.name}」，在「添加 bot」里可以重新启用`, null, {label: '撤销', run: () => A.enable(row.id)});
    } else window.openBotDialog({kind: key, ...target});
  }

  /** 展开后的一件任务：标题与行尾标记，点了打开那个 bot、右栏是这件任务。 */
  function taskItem(R, app, row, item) {
    const href = IA.hrefFor({r: 'bot', id: row.id, task: item.id});
    const kind = B.needsUser(item) ? 'waiting' : B.statusOf(item).key === 'blocked' ? 'stopped' : 'working';
    const label = kind === 'stopped' ? '已停下' : BOTS.MARK_LABEL[kind];
    return (
      <R.SideNavItem key={item.id} id={`${row.key}/${item.id}`} textValue={item.title} href={href} data-session-row="">
        <R.SideNavItemContent>
          <R.SideNavItemLink href={href} aria-label={`${item.title} · ${label}`}>
            <R.Text><span className="hs-sess" title={`${item.title} · ${label}`}><span className="hs-sess__t">{item.title}</span>
              <span className={cx('hs-sess__status', kind === 'working' && 'hs-sess__status--running')} aria-hidden="true">{MARKS[kind === 'working' ? 'working' : 'waiting'](R)}</span></span></R.Text>
          </R.SideNavItemLink>
        </R.SideNavItemContent>
      </R.SideNavItem>
    );
  }

  function botItem(R, app, row, bot, open) {
    const href = IA.hrefFor(routeOf(row));
    const tasks = row.kind === 'def' ? [] : BOTS.rowTasks(row.id, bot.items);
    const detail = row.mark ? `${row.name} · ${BOTS.MARK_LABEL[row.mark]}` : row.name;
    // 作品项目被移除了就没有可打开的
    const groups = BOTS.menuFor(row).map(keys => keys.filter(k => k !== 'project' || app.dirById(row.channel.projectId)));
    return (
      <R.SideNavItem key={row.key} id={row.key} textValue={row.name} href={href} hasChildItems={tasks.length > 0} data-session-row="" data-bot-parent={tasks.length ? '' : undefined}>
        <R.SideNavItemContent>
          <R.SideNavItemLink href={href} aria-label={detail}>
            <window.BotGlyph icon={row.icon} color={row.color} />
            <R.Text><span className="hs-sess" title={detail}><span className="hs-sess__t">{row.name}</span>{mark(R, row)}</span></R.Text>
          </R.SideNavItemLink>
          <R.ActionMenu aria-label={`「${row.name}」的操作`} data-session-menu="" isQuiet size="S" onAction={k => runRowAction(app, row, String(k))}>
            {groups.map((keys, i) => <R.MenuSection key={i}>
              {keys.map(k => {
                const [icon, label] = ITEM[k](row);
                const Icon = R.Icons[icon];
                return <R.MenuItem key={k} id={k} textValue={label}><Icon /><R.Text>{label}</R.Text></R.MenuItem>;
              })}
            </R.MenuSection>)}
          </R.ActionMenu>
        </R.SideNavItemContent>
        {open ? tasks.map(item => taskItem(R, app, row, item)) : null}
      </R.SideNavItem>
    );
  }

  /** 「Bots」段：段头 + 每个 bot 一行（有等你处理或正在做的任务时能展开，列出这些任务）+ 添加。 */
  function homeBotSection(R, app, bot, expanded) {
    const collapsed = !!app.prefs.botsCollapsed;
    const archived = bot.channels.filter(c => c.archived);
    return (
      <R.SideNavSection id="bots">
        <R.SideNavHeader>
          <span className="hs-head" onFocus={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
            <window.HomeSectionToggle label="Bots" collapsed={collapsed} onToggle={() => app.setPref('botsCollapsed', !collapsed)} />
            <span className="hs-head__actions">
              {archived.length ? <R.ActionMenu aria-label="已归档的 bot" isQuiet size="S" onAction={id => app.go({r: 'bot', id: String(id)})}>
                <R.MenuSection>
                  <R.Header>已归档</R.Header>
                  {archived.map(c => <R.MenuItem key={c.id} id={c.id} textValue={c.name}><window.BotChannelGlyph channel={c} /><R.Text>{c.name}</R.Text></R.MenuItem>)}
                </R.MenuSection>
              </R.ActionMenu> : null}
              <R.ActionButton isQuiet size="S" UNSAFE_className="hs-head__btn" aria-label="全部 bot 的任务" aria-current={app.route.r === 'bot' && app.route.view === 'all' ? 'page' : undefined} onPress={() => app.go(ALL)}><R.Icons.ListBulleted /></R.ActionButton>
              <R.ActionButton isQuiet size="S" UNSAFE_className="hs-head__btn" aria-label="添加 bot" onPress={() => app.go(ADD)}><R.Icons.Add /></R.ActionButton>
            </span>
          </span>
        </R.SideNavHeader>
        {collapsed ? null : BOTS.list(bot).map(row => botItem(R, app, row, bot, expanded.has(row.key)))}
        {collapsed ? null : <R.SideNavItem key="add" id="bots/add" textValue="添加 bot" href={IA.hrefFor(ADD)}>
          <R.SideNavItemContent>
            <R.SideNavItemLink href={IA.hrefFor(ADD)}><R.Icons.Add /><R.Text><span className="hs-row__new">添加 bot</span></R.Text></R.SideNavItemLink>
          </R.SideNavItemContent>
        </R.SideNavItem>}
      </R.SideNavSection>
    );
  }

  Object.assign(window, {homeBotSection, botRowHref, runBotRowAction: runRowAction, BOT_MENU_ITEM: ITEM});
})();
