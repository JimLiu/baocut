/* Bot 页（docs/design/bots/bots-design.md §11.1–§11.3）—— 只在 App 入口加载。左边是 Home 侧栏，中间是和这个 bot 的对话，右边是它的任务。
   这里管布局：中间栏、右栏的页签与占满、窄宽切换，以及标题栏里那两段；内容在 page-bot-channel（对话）、page-bot-intro（开场页）、
   page-bot-tasks（任务）、page-bot-side（产物）、page-bot-memory（记忆）。演示数据与动作在 page-bot-store.jsx。 */
(function () {
  const {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} = React;
  const B = window.BC_BOT;
  const BOTS = window.BC_BOTS;
  const NARROW = 880;

  /* ---------- 状态图标 ---------- */

  /** 状态图标（16px）；`chip` 时垫一块 24px 的圆角底（任务行、详情头、运行记录行的任务头）。
      图标不朗读：文字由旁边的标签或行的读屏名称给出；工作中画转圈。 */
  function BotStatusIcon({statusKey, chip}) {
    const row = B.STATUS[statusKey];
    const Icon = row.icon ? window.RSP.Icons[row.icon] : null;
    return <span className={cx('bot-status', `bot-status--${row.tone}`, chip && 'bot-status--chip')} aria-hidden="true">
      {Icon ? <Icon /> : <window.RSP.ProgressCircle size="S" isIndeterminate aria-label={row.label} />}
    </span>;
  }
  /** 文字状态标签。 */
  function BotStatusLabel({statusKey}) {
    const row = B.STATUS[statusKey];
    return <span className={`bot-status-label bot-status--${row.tone}`}>{row.label}</span>;
  }

  /* ---------- 页面 ---------- */

  /** 主区的宽：窄于 880 算窄（只剩一栏，中间栏变成最前面的页签，没有占满）；右栏与占满时左栏的宽按它夹。 */
  function useMainWidth() {
    const [width, setWidth] = useState(0);
    const observer = useRef(null);
    const ref = useCallback(el => {
      if (observer.current) observer.current.disconnect();
      if (!el) return;
      observer.current = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)));
      observer.current.observe(el);
    }, []);
    return [ref, width];
  }

  /**
   * 标题栏里留给 Bot 页的一层（shell.jsx 的 #bot-tbar）与 Bot 页、中间栏、右栏在它里面的横坐标：中间栏的标题放在中间栏上方，
   * 右栏的页签条从右栏左缘开始（窄时从 Bot 页左缘）。右栏开合、拖宽、占满、窄、侧栏开合都会挪这些边：Bot 页、它的几栏与标题栏任何一个变了就重量。
   */
  function useTitlebarSlot(root, deps) {
    const [slot, setSlot] = useState(null);
    const [box, setBox] = useState(null);
    useLayoutEffect(() => { setSlot(document.getElementById('bot-tbar')); }, []);
    useLayoutEffect(() => {
      const el = root.current;
      if (!slot || !el) { setBox(null); return undefined; }
      const sync = () => {
        const origin = slot.getBoundingClientRect().left;
        const main = el.querySelector(':scope > .bot__main')?.getBoundingClientRect();
        const side = el.querySelector(':scope > .bot__side')?.getBoundingClientRect();
        const next = {root: Math.round(el.getBoundingClientRect().left - origin),
          main: main && main.width ? {left: Math.round(main.left - origin), right: Math.round(main.right - origin)} : null,
          side: side ? Math.round(side.left - origin) : null};
        setBox(old => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      };
      sync();
      const observer = new ResizeObserver(sync);
      [slot, el, ...el.children].forEach(node => observer.observe(node));
      return () => observer.disconnect();
    }, [slot, ...deps]);
    return slot && box ? {slot, ...box} : null;
  }

  /** 拖过的宽，按形态各记各的：右栏 tasks / detail / output，占满时的左栏 full:tasks / full:task。 */
  const sideWidths = {};
  /** 右栏的页签簿（按 bot 各一份）与每份的占满：照 Home 每个会话各记各的页签与视图，离开 Bot 页再回来还在。 */
  let tabBook = {};
  const fullBook = {};
  /** 每份页签簿的固定页签「任务」是不是开着，没记过就开着。 */
  const fixedBook = {};
  const strip = r => Object.fromEntries(Object.entries(r).filter(([, v]) => v != null));
  const FULL_HINT = '在左边打开一个任务，它会显示在这里。';

  /**
   * 路由 {r:'bot', id | def, task, out, view: 'memory'}：id 是用过的 bot，def 是还没用过的内置 bot（开场页），都没有就是默认 bot；
   * 第一次发消息、改设置或固定时才建出记录，建好把地址原地换成 id 的那种（§6.3）。task / out 是右栏当前的任务或产物页签，没有就是「任务」。
   * 页签簿按 bot 各记一份（model-bot.js 的 reconcileSideTabs）：路由里的任务、产物没开就开一个页签；关掉当前页签换到旁边那个。
   * 照 Home 的标题栏（useTitlebarSlot）：中间栏上方是它的标题，右栏上方是页签条，左缘跟着右栏；右栏收起时标题铺到右端，占满时只有页签条。
   * 右栏的开合：宽时有任务就开着、还没有任务就收着，窄时默认收起；路由里有任务或产物时总是开着。收起不关页签。
   * 窄（`single`，照 Home 窄时，product-design §2.5 / §3.3）：只剩一栏，标题栏是一条页签条——最前面是中间栏的固定页签，选它就是收起右栏；
   * 中间栏的标题放回中间栏顶上。记忆页没有右栏。
   * 占满：中间收起，右栏占满主区并分成两栏——左边是当前页签的上一层，右边是当前页签（model-bot.js 的 fullColumns）；两栏之间也能拖。
   */
  function BotPage({id, def: defId, task, view, out}) {
    const app = useApp();
    const bot = window.useBot();
    const {channel, def} = BOTS.resolveRoute({id, def: defId}, bot);
    // 没用过的内置 bot 还没有记录：照定义拼一份只给界面看的，id 是 null
    const subject = useMemo(() => channel || (def ? {...BOTS.channelFromDefinition(def, {id: null, now: 0}), id: null} : null), [channel, def]);
    const channelId = channel ? channel.id : null;
    const mine = bot.items.filter(i => i.channelId === channelId);
    const [contentRef, mainWidth] = useMainWidth();
    const rootRef = useRef(null);
    const setRoot = useCallback(el => { rootRef.current = el; contentRef(el); }, [contentRef]);
    const narrow = mainWidth > 0 && mainWidth < NARROW;
    // 没动过开关时，有任务才把右栏打开
    const [hiddenByUser, setWideHidden] = useState(null);
    const wideHidden = hiddenByUser == null ? !mine.length : hiddenByUser;
    const [narrowShown, setNarrowShown] = useState(false);
    const [book, setBook] = useState(tabBook);
    const [, bump] = useState(0);
    const bookId = channelId || `def:${def ? def.id : id}`;
    const bookKey = B.sideTabBook({id: bookId, view});
    const current = B.reconcileSideTabs(book, {id: bookId, view, task, out});
    useEffect(() => { if (current !== book) { tabBook = current; setBook(current); } }, [current, book]);
    const tabs = current[bookKey] || {tabs: [], active: null};
    const active = tabs.tabs.find(t => t.key === tabs.active) || null;
    // 宽窄切换照 Home（model-home-workspace.js 的 narrowShowsConversation）：变窄时焦点在中间栏或右栏本来收着就选中间栏的页签，
    // 否则右栏选着的页签留着；变宽时窄里开着的右栏跟过去。第一次量到宽时只记下来，窄的窗口打开时右栏默认收起
    const wasNarrow = useRef(null);
    useEffect(() => {
      if (!mainWidth) return;
      const before = wasNarrow.current;
      wasNarrow.current = narrow;
      if (before == null || before === narrow) return;
      if (narrow) setNarrowShown(!window.BC_HOME_WORKSPACE.narrowShowsConversation(!!document.activeElement?.closest?.('.bot__main'), !wideHidden));
      else if (narrowShown) setWideHidden(false);
    }, [narrow, mainWidth > 0]);
    const panelShown = narrow ? narrowShown : !wideHidden;
    const setShown = shown => (narrow ? setNarrowShown(shown) : setWideHidden(!shown));
    const full = !narrow && !!fullBook[bookKey];
    const setFull = on => { fullBook[bookKey] = on; bump(n => n + 1); };
    const setWidth = (key, width) => { sideWidths[key] = width; bump(n => n + 1); };
    const resetWidth = key => { delete sideWidths[key]; bump(n => n + 1); };
    // 内置 bot 建出来以后，开场页的地址原地换成它自己的
    useEffect(() => { if (defId && channel) app.replace(strip({r: 'bot', id: channel.id, task, out})); }, [defId, channelId]);
    useEffect(() => { if (channel && channel.unread) window.BOT_ACTIONS.markRead(channel.id); }, [channelId, channel && channel.unread]);
    const at = next => strip({r: 'bot', ...(channel ? {id: channel.id} : defId ? {def: defId} : {id}), ...next});
    const openOutput = taskId => n => app.go(at({task: taskId, out: String(n)}));
    const selectTab = tab => app.go(at(B.sideTabRoute(tab)));
    const hasSide = !!subject && view !== 'memory';
    const single = narrow && hasSide;
    const tasksOpen = (fixedBook[bookKey] || B.FIXED_SIDE_TABS).includes('tasks');
    const fixedOpen = tasksOpen ? ['tasks'] : [];
    const shown = hasSide && (!!task || (panelShown && tasksOpen));
    const showTasks = () => {
      fixedBook[bookKey] = ['tasks'];
      setShown(true); bump(n => n + 1);
      if (task) app.go(at({}));
    };
    const hide = () => { setShown(false); setFull(false); if (task) app.replace(at({})); };
    const closeTab = tab => {
      const next = B.closeSideTab(tabs, tab.key);
      tabBook = {...current, [bookKey]: next};
      setBook(tabBook);
      if (tabs.active !== tab.key) return;
      const to = next.tabs.find(t => t.key === next.active);
      if (!to && !tasksOpen) hide(); else app.replace(at(B.sideTabRoute(to)));
    };
    const closeTasks = () => {
      const showing = shown && !active;
      const next = B.afterFixedClose(fixedOpen, 'tasks', tabs.tabs);
      fixedBook[bookKey] = [];
      bump(n => n + 1);
      if (!showing) return;
      if (next) selectTab(tabs.tabs.find(t => t.key === next)); else hide();
    };
    const tabContent = tab => (tab.kind === 'output'
      ? <window.BotOutputView key={tab.key} item={bot.items.find(i => i.id === tab.task)} index={tab.index}
        onOpenTask={() => app.go(at({task: tab.task}))} onClose={() => closeTab(tab)} />
      : <window.BotTaskDetail key={tab.key} id={tab.task} onOpenOutput={openOutput(tab.task)} />);
    const panel = () => <window.BotTaskPanel key={bookId} channelId={channelId} selectedId={active && active.kind === 'task' ? active.task : null} />;
    const leftContent = left => (left.kind === 'task' ? <window.BotTaskDetail key={`left:${left.task}`} id={left.task} onOpenOutput={openOutput(left.task)} /> : panel());

    let center;
    let head = null;
    if (!subject) {
      center = <div className="bot-missing"><span>这个 bot 已经不在了。</span>
        <window.RSP.Button variant="secondary" onPress={() => app.go({r: 'bot'})}>去默认 bot</window.RSP.Button></div>;
    } else if (view === 'memory') {
      center = <window.BotMemoryPage key={bookId} channel={subject} />;
      head = <window.BotMemoryHead channel={subject} />;
    } else {
      const on = shown && !active;
      // 内置 bot 建出记录前后是同一个 key：第一句话发出去，输入框不丢焦点
      center = <window.BotChannelView key={def ? `def:${def.id}` : channelId} channel={subject} def={def} />;
      head = <window.BotChannelHead channel={subject} def={def} tasksToggle={{shown: on, waiting: mine.some(B.needsUser), onToggle: () => (on ? hide() : showTasks())}} />;
    }

    const mode = B.sideMode(active, 'tasks');
    const sized = shown && !narrow && !full && mainWidth > 0 ? B.sideWidth(mode, sideWidths[mode], mainWidth) : null;
    const titlebar = useTitlebarSlot(rootRef, [shown, full, narrow, single, mode, view]);
    // 中间栏的标题右缘：右栏开着时到右栏左缘，收起时到中间栏右缘（窄时标题不在标题栏里，见 single）
    const headEnd = titlebar && titlebar.main ? (shown && titlebar.side != null ? Math.min(titlebar.side, titlebar.main.right) : titlebar.main.right) : null;
    const headWidth = headEnd != null ? headEnd - titlebar.main.left : 0;
    let body = null;
    if (shown && full) {
      const cols = B.fullColumns(active, 'tasks');
      const key = `full:${cols.left.kind}`;
      const split = B.fullSplit(cols.left.kind, sideWidths[key], mainWidth);
      body = <div className="bot-side__body bot-side__body--split">
        <div className="bot-side__col" style={{width: split.width}}>{leftContent(cols.left)}</div>
        <window.BotSideSeam {...split} start label="调整两栏宽度" onResize={w => setWidth(key, B.fullSplit(cols.left.kind, w, mainWidth).width)} onReset={() => resetWidth(key)} />
        <div className="bot-side__col bot-side__col--main">
          {cols.right ? tabContent(cols.right) : <p className="bot-side__hint">{FULL_HINT}</p>}
        </div>
      </div>;
    } else if (shown) {
      body = <div className="bot-side__body">{active ? tabContent(active) : panel()}</div>;
    }
    const waiting = mine.filter(B.needsUser).length;
    // 窄时中间栏是最前面那个固定页签
    const homeTab = !single ? null : {name: subject.name, aria: `和「${subject.name}」的对话，固定在第一位`, icon: <window.BotChannelGlyph channel={subject} />, panel: 'bot-main-panel', onSelect: hide};
    const stripLeft = !titlebar ? null : single ? titlebar.root : shown ? titlebar.side : null;
    return <div className={cx('bot', shown && (full || single) && 'bot--side-full')} ref={setRoot}>
      <div className="bot__main" {...(single ? {id: 'bot-main-panel', role: 'tabpanel', 'aria-labelledby': window.botSideTabId(window.BOT_HOME_TAB)} : {})}>
        {single ? head : null}{center}
      </div>
      {sized ? <window.BotSideSeam {...sized} onResize={w => setWidth(mode, B.sideWidth(mode, w, mainWidth).width)} onReset={() => resetWidth(mode)} /> : null}
      {head && !single && headWidth >= 160 ? ReactDOM.createPortal(<div className="tbar__conversation tbar__conversation--bot" style={{left: titlebar.main.left, width: headWidth}}>
        {head}
      </div>, titlebar.slot) : null}
      {stripLeft != null ? ReactDOM.createPortal(<div className={cx('tbar__workspace tbar__workspace--bot', !full && !single && 'has-divider')} style={{left: stripLeft}}>
        <window.BotSideTabs home={homeTab} fixed={fixedOpen} selected={!shown ? window.BOT_HOME_TAB : tabs.active || 'fixed:tasks'} tabs={tabs.tabs}
          waiting={waiting} full={full} onToggleFull={narrow ? null : () => setFull(!full)} onHide={single ? null : hide}
          onFixed={showTasks} onCloseFixed={closeTasks} onSelect={selectTab} onClose={closeTab} />
      </div>, titlebar.slot) : null}
      {shown ? <aside className={cx('bot__side', `bot__side--${mode}`)} style={sized ? {width: sized.width} : undefined} aria-label="右栏">
        <div id="bot-side-panel" role="tabpanel" className="bot-side__panel" aria-labelledby={window.botSideTabId(tabs.active || 'fixed:tasks')}>{body}</div>
      </aside> : null}
    </div>;
  }

  Object.assign(window, {BotPage, BotStatusIcon, BotStatusLabel});
})();
