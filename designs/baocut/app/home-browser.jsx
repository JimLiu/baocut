/* Browser chrome, product-design §3.3. Reference: open-codex browser toolbar.
   Keep the sandboxed iframe: native webview-only features need the desktop host. */
(function () {
  const {useState, useRef, useEffect} = React;
  const R = window.RSP, B = window.BC_HOME_BROWSER, W = window.BC_HOME_WORKSPACE, N = window.BC_WEB_NOTES;
  // Prototype only: a demo tab can open in a given state so each state has its own URL (data.js `browserTabs[].demo`).
  const SEEDS = {pick: {state: 'pick', selector: '.actions > button:nth-of-type(1)'}, card: {state: 'card', selector: 'main > p:nth-of-type(2)', note: '这句太长，拆成两句'}};
  function WorkspaceBrowser({item, active}) {
    const app = useApp();
    const root = useRef(null), field = useRef(null);
    const [address, setAddress] = useState(item.url || '');
    const [editing, setEditing] = useState(false);
    const [invalid, setInvalid] = useState(false);
    const [history, setHistory] = useState(() => B.history(item.url));
    const [reload, setReload] = useState(0);
    const [status, setStatus] = useState(item.url ? 'loading' : 'idle');
    const [zoom, setZoom] = useState(100);
    const [findOpen, setFindOpen] = useState(false), [query, setQuery] = useState(''), [match, setMatch] = useState(0);
    const [device, setDevice] = useState(null);
    const [notice, setNotice] = useState('');
    const [permittedOrigin, setPermittedOrigin] = useState(null);
    const localOrigin = B.localOrigin(item.url);
    const local = B.localAccess(item, permittedOrigin, [window.location.origin, ...(item.demo === 'protected' ? [localOrigin] : [])]);
    // A different origin, a new tab or a page reload never inherits the permission.
    useEffect(() => { setPermittedOrigin(value => value === localOrigin ? value : null); }, [localOrigin]);
    // docs/design/browser §9 网页标注: pick mode, and the draft (per conversation workspace) drawn as badges on this page.
    const demoRef = useRef(null), first = useRef(true);
    const [pick, setPick] = useState(!!SEEDS[item.demo]);
    // §7 下载 / 弹窗: the user's own download (saved to the downloads folder) and a sign-in pop-up (a separate small window).
    const [download, setDownload] = useState(item.demo === 'download' ? {name: '制作清单.pdf', state: 'done'} : null);
    const [popup, setPopup] = useState(item.demo === 'popup');
    const notes = (app.webNotes && app.webNotes[app.workspaceKey]) || [];
    const demo = B.demoPage(item.url);
    const shareItem = B.shareItem(item), agentStrip = B.strip(item);
    const found = B.matches(demo?.body || '', query);
    const findStep = delta => setMatch(n => B.nextMatch(n, delta, found.length));
    useEffect(() => {
      setAddress(item.url || ''); setInvalid(false); setEditing(false);
      setHistory(h => B.visit(h, item.url || ''));
      setStatus(B.demoPage(item.url) ? 'ready' : item.url ? 'loading' : 'idle');
      setMatch(0);
      if (first.current) { first.current = false; return; }
      setNotice(''); setDownload(null); setPopup(false);
    }, [item.url, reload]);
    const pickInfo = local ? {enabled: false, tip: '本机网页仅供你使用，不能标注或交给智能体'} : N.pickState(item, !!demo);
    // The agent starts acting in this tab: pick mode ends, the draft stays.
    useEffect(() => { if (!pickInfo.enabled) setPick(false); }, [pickInfo.enabled]);
    useEffect(() => { if (!demo) setPick(false); }, [!!demo]);
    const togglePick = on => {
      if (on && pickInfo.demoOnly) { app.toast('原型里只能标注示例页面（guide.example）'); return; }
      setPick(on); if (on) setFindOpen(false);
    };
    const startDownload = () => {
      setDownload({name: '制作清单.pdf', state: 'progress'});
      setTimeout(() => setDownload(d => d && d.state === 'progress' ? {...d, state: 'done'} : d), 900);
    };
    const shown = N.downloadNotice(download);
    const here = N.badges(notes, item.url).length;
    useEffect(() => {
      if (status !== 'loading') return;
      const timer = setTimeout(() => setStatus('slow'), 15000);
      return () => clearTimeout(timer);
    }, [status]);
    const navigate = raw => {
      const url = B.resolveAddress(raw);
      if (!url) { setInvalid(true); return; }
      setInvalid(false); setEditing(false);
      if (url === item.url) setReload(n => n + 1);
      else app.replace(W.route(app.workspaceKey, {...item, url}));
      field.current?.getInputElement()?.blur();
    };
    const step = delta => {
      const next = B.step(history, delta);
      if (next === history) return;
      setHistory(next);
      app.replace(W.route(app.workspaceKey, {...item, url: next.urls[next.pos]}));
    };
    const focusAddress = () => { setEditing(true); setAddress(item.url || ''); requestAnimationFrame(() => { field.current?.getInputElement()?.focus(); field.current?.getInputElement()?.select(); }); };
    const loading = !local && (status === 'loading' || status === 'slow');
    useEffect(() => {
      if (!active) return;
      const keys = e => {
        if (!(e.metaKey || e.ctrlKey)) return;
        if (e.key.toLowerCase() === 'l') { e.preventDefault(); e.stopPropagation(); focusAddress(); }
        else if (root.current?.contains(e.target) && e.key.toLowerCase() === 'f') { e.preventDefault(); setFindOpen(true); }
        else if (root.current?.contains(e.target) && e.key.toLowerCase() === 'r') { e.preventDefault(); if (item.url) setReload(n => n + 1); }
      };
      document.addEventListener('keydown', keys, true);
      return () => document.removeEventListener('keydown', keys, true);
    }, [active, item.url]);
    return <div className="home-browser" ref={root}>
      <form className="home-resource__bar home-browser__toolbar" onSubmit={e => { e.preventDefault(); navigate(address); }}>
        <IconBtn icon="back" tip="后退" disabled={history.pos <= 0} onClick={() => step(-1)} />
        <IconBtn icon="fwd" tip="前进" disabled={history.pos >= history.urls.length - 1} onClick={() => step(1)} />
        <R.ActionButton isQuiet aria-label={loading ? '停止加载' : '重新加载网页'} isDisabled={!item.url} onPress={() => loading ? setStatus('stopped') : setReload(n => n + 1)}>
          {loading ? <R.Icons.StopProcessing /> : <R.Icons.Refresh />}
        </R.ActionButton>
        <R.TextField ref={field} aria-label="网页地址" placeholder="搜索或输入网址" value={address} onChange={value => { setAddress(value); setInvalid(false); }}
          onFocus={e => { setEditing(true); e.target.select(); }}
          onBlur={() => setEditing(false)}
          onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); setInvalid(false); setAddress(item.url || ''); e.target.blur(); } }}
          isInvalid={invalid} UNSAFE_className={cx('home-browser__address', !editing && 'is-resting')} />
        <R.ActionButton type="submit" isDisabled={!address.trim()}>前往</R.ActionButton>
        {/* 网页标注：和视频的「标记」同一个图标；智能体正在操作时不可用（下面那条横幅写着为什么，按「停止」后可以） */}
        <Tip label={pick ? '退出标注 · Esc' : pickInfo.enabled ? pickInfo.tip : ''}><R.ToggleButton isQuiet isSelected={pick} isDisabled={!pickInfo.enabled} onChange={togglePick}
          aria-label={pickInfo.enabled ? '标注' : `标注：${pickInfo.tip}`}><R.Icons.Comment /><R.Text>标注</R.Text></R.ToggleButton></Tip>
        <R.ActionButton isQuiet aria-label="在网页中查找" isDisabled={!item.url} onPress={() => setFindOpen(v => !v)}><R.Icons.Search /></R.ActionButton>
        <R.ActionButton isQuiet aria-label="设备预览" onPress={() => setDevice(d => d ? null : B.devices.phone)}><R.Icons.DeviceMultiscreen /></R.ActionButton>
        <R.MenuTrigger><R.ActionButton isQuiet aria-label="网页选项"><R.Icons.More /></R.ActionButton>
          <R.Menu onAction={key => {
            if (key === 'copy') { copyToClipboard(item.url); app.toast('已复制网页地址'); }
            if (key === 'reload') setReload(n => n + 1);
            if (key === 'force-reload') { setReload(n => n + 1); setNotice('已请求重新加载并跳过缓存。'); }
            if (key === 'duplicate') app.go(W.route(app.workspaceKey, {kind: 'web', id: crypto.randomUUID(), url: item.url}));
            if (key === 'find') setFindOpen(true);
            if (key === 'zoom-in') setZoom(z => B.zoom(z, 1));
            if (key === 'zoom-out') setZoom(z => B.zoom(z, -1));
            if (key === 'zoom-reset') setZoom(100);
            if (key === 'share') app.shareWorkspaceTab(item.key);
            if (key === 'revoke') app.revokeWorkspaceTab(item.key);
          }} disabledKeys={[...(!item.url ? ['copy','reload','external'] : []), ...(zoom === 200 ? ['zoom-in'] : []), ...(zoom === 50 ? ['zoom-out'] : [])]}>
            {/* docs/design/browser §4, §9: the user hands their own tab to this conversation's agent, and takes it back.
                First, in its own group: it changes who can use the tab, not how the page looks */}
            {shareItem ? <R.MenuSection><R.MenuItem key={shareItem.id} id={shareItem.id}>{shareItem.label}</R.MenuItem></R.MenuSection> : null}
            <R.MenuSection>
            <R.MenuItem id="copy">复制网页地址</R.MenuItem>
            <R.MenuItem id="external" href={item.url || undefined} target="_blank" rel="noopener noreferrer">在外部浏览器打开</R.MenuItem>
            <R.MenuItem id="reload">重新加载网页</R.MenuItem>
            <R.MenuItem id="force-reload">忽略缓存重新加载</R.MenuItem>
            <R.MenuItem id="find">在网页中查找</R.MenuItem>
            <R.MenuItem id="duplicate">在新标签页打开</R.MenuItem>
            <R.MenuItem id="zoom-in">放大</R.MenuItem><R.MenuItem id="zoom-out">缩小</R.MenuItem><R.MenuItem id="zoom-reset">恢复 100% 缩放</R.MenuItem>
            </R.MenuSection>
          </R.Menu>
        </R.MenuTrigger>
      </form>
      {local?.state === 'allowed' && <div className="home-browser__notice" role="status"><R.Icons.Lock /><span className="grow">{local.origin} · 仅供你使用 · 当前标签页有效</span>
        <R.ActionButton size="S" onPress={() => setPermittedOrigin(null)}>撤销允许</R.ActionButton></div>}
      {agentStrip && <div className={cx('home-browser__agent', agentStrip.action === 'resume' && 'is-user')} role="status">
        <span className={cx('home-browser__agent-mark', agentStrip.action === 'stop' && 'is-spinning')} aria-hidden="true"><Ic n="agent" className="ic--16" /></span>
        <span className="grow">{agentStrip.text}</span>
        <R.ActionButton size="S" onPress={() => agentStrip.action === 'resume' ? app.resumeAgentInTab(item.key) : app.stopAgentInTab(item.key)}>{agentStrip.label}</R.ActionButton>
      </div>}
      {device && <div className="home-browser__device">
        <R.Picker aria-label="设备尺寸" selectedKey={Object.keys(B.devices).find(k => B.devices[k].width === device.width && B.devices[k].height === device.height) || 'custom'} onSelectionChange={key => B.devices[key] && setDevice(B.devices[key])}>
          <R.PickerItem id="custom">自定义</R.PickerItem><R.PickerItem id="phone">手机</R.PickerItem><R.PickerItem id="tablet">平板</R.PickerItem><R.PickerItem id="laptop">笔记本</R.PickerItem>
        </R.Picker>
        <R.NumberField aria-label="视口宽度" value={device.width} minValue={240} maxValue={4096} onChange={width => setDevice(d => ({...d, width: B.clampSize(width)}))} />
        <span>×</span><R.NumberField aria-label="视口高度" value={device.height} minValue={240} maxValue={4096} onChange={height => setDevice(d => ({...d, height: B.clampSize(height)}))} />
        <R.ActionButton isQuiet aria-label="旋转设备" onPress={() => setDevice(B.rotate(device))}><R.Icons.Refresh /></R.ActionButton>
        <R.ActionButton isQuiet aria-label="关闭设备预览" onPress={() => setDevice(null)}><R.Icons.Close /></R.ActionButton>
      </div>}
      {findOpen && <div className="home-browser__find">
        <R.SearchField autoFocus aria-label="查找网页内容" placeholder="在网页中查找" value={query} onChange={q => { setQuery(q); setMatch(0); }} onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); }
          if (e.key === 'Escape') { e.preventDefault(); setFindOpen(false); }
        }} />
        <span aria-live="polite">{demo ? `${found.length ? match + 1 : 0} / ${found.length}` : '外部网页查找需桌面宿主'}</span>
        <R.ActionButton isQuiet aria-label="上一个匹配" isDisabled={!found.length} onPress={() => findStep(-1)}><R.Icons.ChevronLeft /></R.ActionButton>
        <R.ActionButton isQuiet aria-label="下一个匹配" isDisabled={!found.length} onPress={() => findStep(1)}><R.Icons.ChevronRight /></R.ActionButton>
        <R.ActionButton isQuiet aria-label="关闭网页查找" onPress={() => setFindOpen(false)}><R.Icons.Close /></R.ActionButton>
      </div>}
      {pick && <div className="home-browser__notice wnote-bar" role="status"><R.Icons.Comment /><span className="grow">点选页面上的元素，加进对话 · Esc 退出{here ? ` · 这个页面有 ${here} 条标注` : ''}</span>
        <R.ActionButton size="S" onPress={() => setPick(false)}>完成</R.ActionButton></div>}
      {shown && <div className="home-browser__notice" role="status">{download.state === 'progress' ? <R.ProgressCircle aria-label="正在下载" isIndeterminate size="S" /> : <R.Icons.Download />}<span className="grow">{shown.text}</span>
        {shown.action && <R.ActionButton size="S" onPress={() => app.toast(`演示：会在访达里选中「${download.name}」`)}>{shown.action.label}</R.ActionButton>}
        <R.ActionButton isQuiet aria-label="关闭提示" onPress={() => setDownload(null)}><R.Icons.Close /></R.ActionButton></div>}
      {popup && <div className="home-browser__notice" role="status"><R.Icons.User /><span className="grow">这个页面开了一个登录窗口：accounts.example</span>
        <R.ActionButton size="S" onPress={() => app.toast('演示：会把登录窗口放到最前面')}>显示窗口</R.ActionButton></div>}
      {notice && <div className="home-browser__notice" role="status"><span className="grow">{notice}</span><R.ActionButton isQuiet aria-label="关闭提示" onPress={() => setNotice('')}><R.Icons.Close /></R.ActionButton></div>}
      {invalid && <p className="home-browser__error" role="alert">请输入 http / https 网址或搜索词；网址不能包含账号密码。</p>}
      {loading && <div className="home-browser__loading" role="status"><R.ProgressCircle aria-label="正在加载网页" isIndeterminate size="S" /><span>{status === 'slow' ? '网页加载较慢，可重试或在外部浏览器打开。' : '正在加载网页…'}</span></div>}
      <div className={cx('home-browser__viewport', device && 'home-browser__viewport--device')}>
        <div className="home-browser__surface" style={device ? {width: `${device.width}px`, height: `${device.height}px`} : undefined}>
        {local ? <LocalServerPreview access={local} url={item.url} onAllow={() => setPermittedOrigin(local.origin)} />
          : demo && !['stopped', 'error'].includes(status) ? <div key={reload} ref={demoRef} className={cx('home-browser__demo bc-scroll wnote-host', pick && 'is-picking')} style={{zoom: zoom / 100}}>
          {/* 可标注的元素带 `data-wn`（选择器）；S2 控件包一层，`data-wn-tag` 写它在页面里是什么 */}
          <p className="home-browser__demo-label" data-wn="header > p">{demo.login ? '会员中心' : demo.upload ? '短片节' : '制作指南'} · 浏览器交互演示</p><h1 data-wn="main > h1">{demo.title}</h1>
          <div className="home-browser__demo-text">{paragraphs(demo.body, findOpen ? query : '', match)}</div>
          {demo.upload ? <div className="home-browser__login">
            <R.TextField label="作品名称" defaultValue={item.demo === 'uploaded' ? '从素材到成片' : ''} />
            <span data-wn="input[type=file]" data-wn-tag="input"><R.ActionButton><R.Icons.Upload /><R.Text>{item.demo === 'uploaded' ? '作品文件：从素材到成片.mp4、从素材到成片.srt' : '作品文件：选择文件'}</R.Text></R.ActionButton></span>
            <R.Button variant="accent" onPress={() => setNotice('演示页面不会真的提交。')}>提交</R.Button>
          </div> : demo.login ? <div className="home-browser__login">
            <R.TextField label="账号" />
            <R.TextField label="密码" type="password" />
            <span data-wn="form > button" data-wn-tag="button"><R.Button variant="accent" onPress={() => setNotice('演示页面不会真的登录。')}>登录</R.Button></span>
            {/* §7 弹窗：带窗口特性的弹窗（第三方登录）开成单独的小窗口，标题是网站的主机名；每个标签最多一个 */}
            <span className="home-browser__or">或者</span>
            <span data-wn="form + button" data-wn-tag="button"><R.Button variant="secondary" onPress={() => setPopup(true)}>用 Example 账号登录</R.Button></span>
          </div> : <div className="home-browser__links">
            <span data-wn={`a[href="${demo.next}"]`} data-wn-tag="a"><R.Link onPress={() => navigate('https://guide.example' + demo.next)}>{demo.nextLabel}</R.Link></span>
            {/* §7：`target="_blank"` 的链接开成新的网页标签，紧跟在这个标签后面并选中 */}
            <span data-wn={`a[target="_blank"]`} data-wn-tag="a"><R.Link onPress={() => app.openWebTabAfter(item.key, 'https://guide.example' + demo.next)}>在新标签页打开</R.Link></span>
          </div>}
          {demo.login || demo.upload ? null : <div className="home-browser__demo-actions">
            <span data-wn=".actions > button:nth-of-type(1)" data-wn-tag="button"><R.ActionButton onPress={startDownload}>下载制作清单</R.ActionButton></span>
            <span data-wn=".actions > button:nth-of-type(2)" data-wn-tag="button"><R.ActionButton onPress={() => setStatus('error')}>查看加载失败</R.ActionButton></span>
          </div>}
          {window.WebNotesLayer ? <window.WebNotesLayer hostRef={demoRef} item={item} notes={notes} pick={pick} seed={reload ? null : SEEDS[item.demo]}
            onAdd={note => {
              const next = N.add(notes, note, 'wn' + Date.now());
              if (next === notes) app.toast(`一条消息最多带 ${N.MAX} 条网页标注`, 'notice');
              else app.setWebNotes(app.workspaceKey, next);
            }}
            onFull={() => app.toast(`一条消息最多带 ${N.MAX} 条网页标注`, 'notice')}
            onRemove={id => app.setWebNotes(app.workspaceKey, N.remove(notes, id))} onExit={() => setPick(false)} /> : null}
        </div> : item.url && !['stopped', 'error'].includes(status) ? <iframe key={item.url + ':' + reload} src={item.url} title={`网页：${item.url}`}
          style={{width: `${10000 / zoom}%`, height: `${10000 / zoom}%`, transform: `scale(${zoom / 100})`}}
          sandbox="allow-scripts allow-forms allow-popups" referrerPolicy="no-referrer" onLoad={() => setStatus('ready')} onError={() => setStatus('error')} />
          : !item.url && status === 'idle' ? <NewTabStart onAddress={focusAddress} onCreatePage={() => app.createWorkspacePage(item.key)} onBrowseFiles={() => app.browseWorkspaceFiles(item.key)} />
          : <div className="home-browser__start"><R.Icons.GlobeGrid /><h2>{status === 'stopped' ? '已停止加载' : status === 'error' ? '网页未能加载' : '搜索或打开网页'}</h2>
            <p>{item.url ? B.displayUrl(item.url) : '输入网址或搜索词，在这里查看资料并继续对话。'}</p>
            {item.url ? <><R.ActionButton onPress={() => setReload(n => n + 1)}>重新加载</R.ActionButton><R.LinkButton href={item.url} target="_blank" rel="noopener noreferrer">在外部浏览器打开</R.LinkButton></> : <R.ActionButton onPress={focusAddress}>输入网址</R.ActionButton>}
          </div>}
        {popup ? <SignInPopup onClose={() => setPopup(false)} onDone={() => { setPopup(false); setNotice('演示：登录完成后小窗口自己关上，会员中心按登录后的样子重新加载。'); }} /> : null}
        </div>
      </div>
      {item.url && <footer className="home-resource__path home-browser__footer"><span className="grow">{local ? '本机网页仅供你使用，不能交给智能体；关闭标签页后需要重新允许。' : '部分网站限制内嵌浏览；前进和后退记录从地址栏打开的页面。'}</span>
        {zoom !== 100 && <R.ActionButton size="XS" isQuiet aria-label="恢复 100% 缩放" onPress={() => setZoom(100)}>{zoom}%</R.ActionButton>}
        <R.LinkButton variant="secondary" size="S" href={item.url} target="_blank" rel="noopener noreferrer">外部打开</R.LinkButton></footer>}
    </div>;
  }
  // Issue 146: interactive permission proposal. Never fetch a real local URL.
  function LocalServerPreview({access, url, onAllow}) {
    const [episode, setEpisode] = useState(null);
    if (access.state !== 'allowed') return <div className="home-browser__start home-browser__local-prompt">
      <R.Icons.GlobeGrid />
      <h2>{access.state === 'protected' ? '这个来源供 BaoCut 使用' : access.state === 'agent' ? '本机网页需要由你打开' : '允许打开这个本机网页？'}</h2>
      <p className="home-browser__local-origin">{access.origin}</p>
      <p>{access.state === 'protected' ? '应用自己的服务不能在网页标签里打开，也不能加入允许列表。'
        : access.state === 'agent' ? '智能体不能打开或操作本机网页。请你新建网页标签，输入地址后决定是否允许。'
        : '只允许当前标签页访问这个来源。其他端口和本机地址仍受限制；智能体不能读取或操作这个页面。'}</p>
      <div className="home-browser__demo-actions">
        {access.state === 'ask' && <R.Button variant="accent" onPress={onAllow}>在此标签页允许</R.Button>}
        <R.LinkButton variant="secondary" href={url} target="_blank" rel="noopener noreferrer">在外部浏览器打开</R.LinkButton>
      </div>
    </div>;
    return <div className="home-browser__demo bc-scroll home-browser__local-demo">
      <p className="home-browser__demo-label">本机网页示例 · 原型不连接本机服务</p>
      <h1>{episode ? `第 ${episode} 集 · 分镜` : '短剧创作台'}</h1>
      <p className="home-browser__demo-text">{episode ? '镜头 1 · 女孩在窗边打开一封回信。\n镜头 2 · 她看向远处的海。' : '海边的回信\n2 集 · 8 个镜头 · 3 项待确认'}</p>
      {episode ? <R.ActionButton onPress={() => setEpisode(null)}>返回剧集</R.ActionButton> : <div className="home-browser__local-cards">
        {[1, 2].map(n => <section className="home-browser__local-card" key={n}><h2>第 {n} 集</h2><p>4 个镜头 · {n === 1 ? '待确认分镜' : '剧本已完成'}</p>
          <R.ActionButton onPress={() => setEpisode(n)}>查看第 {n} 集</R.ActionButton></section>)}
      </div>}
    </div>;
  }
  /* New tab start page (product-design §3.3 user revision).
     The address bar above stays; the demo pages remain reachable from it (guide.example). */
  function NewTabStart({onAddress, onCreatePage, onBrowseFiles}) {
    return <div className="home-browser__newtab">
      <div className="home-browser__newtab-hint"><R.Icons.GlobeGrid /><h2>搜索或打开网页</h2>
        <p>在上方地址栏输入网址或搜索词，在这里查看资料并继续对话。</p>
        <R.ActionButton onPress={onAddress}>输入网址</R.ActionButton>
      </div>
      <section className="home-browser__tools" aria-labelledby="home-browser-tools">
        <h3 id="home-browser-tools">工具</h3>
        <div className="home-browser__tool-grid">
          <BCAction className="home-browser__tool" onClick={onCreatePage}>
            <span className="home-browser__tool-icon"><R.Icons.Code /></span>
            <span className="home-browser__tool-text"><strong>新建网页</strong><small>在项目里新建一个 HTML 文件并预览</small></span>
          </BCAction>
          <BCAction className="home-browser__tool" onClick={onBrowseFiles}>
            <span className="home-browser__tool-icon"><R.Icons.Folder /></span>
            <span className="home-browser__tool-text"><strong>浏览项目文件</strong><small>在这个标签页里查看项目目录</small></span>
          </BCAction>
        </div>
      </section>
    </div>;
  }
  /* 正文按空行分段，每段是一个可标注的 <p>；查找的高亮按整篇正文的位置算 */
  function paragraphs(text, query, active) {
    const positions = query ? B.matches(text, query) : [];
    let offset = 0;
    return text.split('\n\n').map((part, i) => {
      const from = offset; offset += part.length + 2;
      const nodes = []; let at = 0;
      positions.forEach((p, k) => { if (p < from || p >= from + part.length) return; nodes.push(part.slice(at, p - from), <mark key={p} className={k === active ? 'is-active' : undefined}>{part.slice(p - from, p - from + query.length)}</mark>); at = p - from + query.length; });
      nodes.push(part.slice(at));
      return <p key={i} data-wn={`main > p:nth-of-type(${i + 1})`}>{nodes}</p>;
    });
  }
  /* 第三方登录的弹窗（§7）：桌面版是一个单独的原生小窗口，标题是网站的主机名，和这个标签同一个分区。
     原型开不了原生窗口，这里画一个静态的窗口框，盖在页面上面示意。 */
  function SignInPopup({onClose, onDone}) {
    return <div className="wpop" role="dialog" aria-label="登录窗口示意：accounts.example">
      <p className="wpop__caption">示意：桌面版是一个单独的小窗口</p>
      <div className="wpop__window">
        <div className="wpop__title"><span className="wpop__lights" aria-hidden="true"><i /><i /><i /></span><span className="wpop__host"><R.Icons.Lock />accounts.example</span>
          <R.ActionButton isQuiet size="XS" aria-label="关闭登录窗口" onPress={onClose}><R.Icons.Close /></R.ActionButton></div>
        <div className="wpop__body">
          <h2>登录 Example 账号</h2>
          <p>members.example 想用你的 Example 账号登录。</p>
          <R.TextField label="邮箱" />
          <R.Button variant="accent" onPress={onDone}>继续</R.Button>
        </div>
      </div>
    </div>;
  }
  Object.assign(window, {WorkspaceBrowser});
})();
