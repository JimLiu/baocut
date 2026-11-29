/* 网页标注（docs/design/browser §9「网页标注」）：和视频标注（stage-notes.jsx）是同一类东西——在看的东西上点一处、说一句，进输入框，随下一条消息发给会话。
   - 网页标签工具栏的「标注」打开选取模式：指针下的元素描一圈框，旁边一行写标签名和尺寸；Esc 退出。
   - 点一下选中，元素下面一张小卡片问一句话（可以不写）；确定后输入框上方多一个「网页标注 / 元素的名字」标签，元素上留一个序号钮。
   - 序号钮和描框是应用画在页面上面的一层，不进页面，所以智能体的截图里没有它们。按地址和选择器认：重新加载后照样画。
   - 原型里只有示例页面（guide.example、members.example）能标注：可标的元素带 `data-wn`（选择器）。只在 App 入口加载。 */
(function () {
  const {useState, useRef, useEffect, useLayoutEffect} = React;
  const R = window.RSP, N = window.BC_WEB_NOTES;
  const rectIn = (el, host) => {
    const a = el.getBoundingClientRect(), b = host.getBoundingClientRect();
    return {x: a.left - b.left + host.scrollLeft, y: a.top - b.top + host.scrollTop, w: a.width, h: a.height};
  };
  const describe = el => ({selector: el.dataset.wn, tag: el.dataset.wnTag || el.tagName.toLowerCase(), text: (el.innerText || '').trim(), label: el.getAttribute('aria-label') || ''});
  const find = (host, selector) => host && [...host.querySelectorAll('[data-wn]')].find(el => el.dataset.wn === selector);

  /** 页面上面的一层：选取模式的描框与信息行、选中后的卡片、已进草稿的序号钮。`host` 是示例页面的滚动容器。 */
  function WebNotesLayer({hostRef, item, notes, pick, onAdd, onFull, onRemove, onExit, seed}) {
    const [hoverSel, setHover] = useState(null);
    const [chosenSel, setChosen] = useState(null);
    const [text, setText] = useState('');
    const [flash, setFlash] = useState(null);
    const [size, setSize] = useState({w: 0, h: 0, n: 0});
    const host = hostRef.current;
    const marks = N.badges(notes, item.url);
    // 量尺寸：容器大小变了、草稿变了都重画（重新加载后同一个地址的标注照样出现）
    useLayoutEffect(() => {
      const el = hostRef.current;
      if (!el) return;
      const measure = () => setSize(s => ({w: el.scrollWidth, h: el.scrollHeight, n: s.n + 1}));
      measure();
      const ro = new ResizeObserver(measure); ro.observe(el);
      return () => ro.disconnect();
    }, [hostRef.current, item.url]);
    // 演示：直接以某个状态打开（选取中、卡片已开），每个状态有自己的地址
    useEffect(() => {
      const el = hostRef.current;
      if (!el || !seed) return;
      const target = find(el, seed.selector);
      if (!target) return;
      if (seed.state === 'pick') setHover(seed.selector);
      if (seed.state === 'card') { setChosen(seed.selector); setText(seed.note || ''); }
    }, [seed && seed.state, size.n > 0]);
    // 「显示这个元素」：标签显示出来后，把那个元素滚到眼前、闪一下框（发出去的标注没有钮，靠这一下找到它）
    useEffect(() => {
      const show = e => {
        if (e.detail.tab !== item.id || e.detail.url !== item.url) return;
        const el = find(hostRef.current, e.detail.selector);
        if (el) el.scrollIntoView({block: 'center', behavior: 'smooth'});
        setFlash(e.detail.selector); setTimeout(() => setFlash(null), 1600);
      };
      window.addEventListener('bc-web-note-show', show);
      return () => window.removeEventListener('bc-web-note-show', show);
    }, [item.id, item.url]);
    useEffect(() => { if (!pick) { setHover(null); setChosen(null); setText(''); } }, [pick]);
    useEffect(() => {
      if (!pick) return;
      const keys = e => {
        if (e.key !== 'Escape') return;
        e.preventDefault(); e.stopPropagation();
        if (chosenSel) { setChosen(null); setText(''); } else onExit();
      };
      document.addEventListener('keydown', keys, true);
      return () => document.removeEventListener('keydown', keys, true);
    }, [pick, chosenSel]);
    const under = e => {
      const el = document.elementsFromPoint(e.clientX, e.clientY).find(x => x.dataset && x.dataset.wn && host.contains(x));
      return el ? el.dataset.wn : null;
    };
    // 描框跟着元素量：存的是选择器，每次画的时候再量（窗口变了、重新加载了都对得上）
    const at = sel => { const el = sel && find(host, sel); return el ? {...describe(el), ...rectIn(el, host)} : null; };
    const hover = host && at(hoverSel), chosen = host && at(chosenSel);
    const confirm = () => {
      onAdd({tab: item.id, url: item.url, selector: chosen.selector, tag: chosen.tag, text: chosen.text, label: chosen.label, w: chosen.w, h: chosen.h, note: text.trim()});
      setChosen(null); setText(''); setHover(null);
    };
    const flashed = host && at(flash);
    if (!host || (!pick && !marks.length && !flashed)) return null;
    const box = r => ({left: r.x, top: r.y, width: r.w, height: r.h});
    const cardTop = chosen ? (chosen.y + chosen.h + 176 > size.h && chosen.y > 184 ? chosen.y - 168 : chosen.y + chosen.h + 8) : 0;
    return <div className="wnote-layer" style={{width: size.w, height: size.h}}>
      {marks.map(m => { const el = find(host, m.selector); return el ? <WebNoteBadge key={m.id} note={m} rect={rectIn(el, host)} onRemove={() => onRemove(m.id)} /> : null; })}
      {pick ? <div className="wnote-pick" style={{width: size.w, height: size.h}} aria-hidden={!!chosen}
        onMouseMove={e => { if (!chosen) setHover(under(e)); }} onMouseLeave={() => !chosen && setHover(null)}
        onClick={e => { const hit = under(e); if (!hit) return; if (N.full(notes, item.url, hit.selector)) { onFull?.(); return; } setChosen(hit); setHover(null); setText(''); }} /> : null}
      {pick && hover && !chosen ? <div className="wnote-hover" style={box(hover)}>
        <span className={cx('wnote-hover__info', hover.y < 28 && 'is-below')}>{N.infoLine(hover)}</span></div> : null}
      {chosen ? <div className="wnote-hover is-chosen" style={box(chosen)} /> : null}
      {flashed ? <div className="wnote-hover is-flash" style={box(flashed)} /> : null}
      {chosen ? <div className="wnote-card" role="dialog" aria-label={`标注 ${N.elementName(chosen)}`} style={{left: Math.max(8, Math.min(chosen.x, size.w - 328)), top: cardTop}}>
        <p className="wnote-card__name">{N.elementName(chosen)}</p>
        <R.TextArea autoFocus aria-label="这里要改什么" placeholder="这里要改什么？（可以不写）" value={text} onChange={setText}
          onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); confirm(); } }} />
        <div className="wnote-card__acts">
          <R.Button variant="secondary" size="S" onPress={() => { setChosen(null); setText(''); }}>取消</R.Button>
          <R.Button variant="accent" size="S" onPress={confirm}>确定</R.Button>
        </div>
      </div> : null}
    </div>;
  }

  /* 元素上的序号钮：元素左边，跟视频标注的钮同一个样子；元素本身描一圈细框。点开看这一条的说法，可以从对话中移除。 */
  function WebNoteBadge({note, rect, onRemove}) {
    const [open, setOpen] = useState(false);
    const anchor = useRef(null);
    return <>
      <div className="wnote-mark" style={{left: rect.x, top: rect.y, width: rect.w, height: rect.h}} aria-hidden="true" />
      {/* 钮放在元素左边的空白里、对齐第一行，不盖住字；贴着页面左边的元素放进框里 */}
      <span ref={anchor} className="wnote-badge" style={{left: rect.x >= 26 ? rect.x - 14 : rect.x + 12, top: rect.y + Math.min(rect.h / 2, 14)}}>
        <R.ActionButton size="XS" aria-label={`网页标注 ${note.n}：${N.elementName(note)}`} aria-expanded={open} aria-haspopup="dialog" onPress={() => setOpen(v => !v)}>{note.n}</R.ActionButton>
        <Popover open={open} onClose={() => setOpen(false)} anchorRef={anchor} width={280} label={`网页标注 ${note.n}`}>
          <div className="stnotes__note">
            <p className="stnotes__note-label">{N.elementName(note)}</p>
            {note.note ? <p>{note.note}</p> : null}
            <R.ActionButton isQuiet size="S" onPress={() => { setOpen(false); onRemove(); }}><R.Icons.Delete /><R.Text>从对话中移除</R.Text></R.ActionButton>
          </div>
        </Popover>
      </span>
    </>;
  }

  /* 元素截图的示意（原型里没有真截图）：一块浅底，按元素的种类排一行字，右上角带序号。 */
  function WebNoteShot({note, size = 'm', badge = true}) {
    return <span className={cx('wnote-shot', `wnote-shot--${size}`)} role="img" aria-label={`截图 · ${N.elementName(note)}`}>
      <span className={cx('wnote-shot__el', `is-${note.tag}`)}>{note.text || note.label || note.tag}</span>
      {badge ? <b className="wnote-shot__n">{note.n}</b> : null}
    </span>;
  }

  /* 输入框上方与已发送消息里的「网页标注 / 元素的名字」：一条一个标签，前面是和页面上一样的序号。
     点开看截图、说法和地址；草稿的「显示这个元素」回到那个标签，已发送的「显示这个网页」打开那个地址。给了 `onRemove` 是草稿，可以移除（页面上的钮随之消失，后面的往前补号）。 */
  function WebNoteToken({note, onRemove, sent}) {
    const app = useApp();
    const [open, setOpen] = useState(false);
    const anchor = useRef(null);
    return <div ref={anchor} className="cins-token stnotes-token wnote-token">
      <BCAction className="stnotes-token__open" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(v => !v)}>
        <b className="stnotes-token__n wnote-token__n">{note.n}</b><span className="wnote-token__label">{N.tokenLabel(note)}</span>
      </BCAction>
      {onRemove ? <IconBtn icon="close" size="xs" tip={`移除网页标注 ${note.n}`} onClick={onRemove} /> : null}
      <Popover open={open} onClose={() => setOpen(false)} anchorRef={anchor} width={320} dir={sent ? 'down' : 'up'} label={N.tokenLabel(note)}>
        <div className="wnote-pop">
          <WebNoteShot note={note} size="l" />
          <p className="stnotes__note-label">{N.elementName(note)} · {Math.round(note.w)} × {Math.round(note.h)}</p>
          {note.note ? <p className="wnote-pop__said">{note.note}</p> : <p className="wnote-pop__none">没写说明</p>}
          <p className="wnote-pop__url">{window.BC_HOME_BROWSER.displayUrl(note.url)}</p>
          {/* 草稿「显示这个元素」：回到那个标签，把元素滚到眼前、闪一下框。发出去之后页面上的钮已经摘掉、标签也可能关了，
              所以已发送的是「显示这个网页」：已有标签停在那个地址就切过去，没有才在新标签里打开 */}
          {sent ? <R.ActionButton size="S" onPress={() => { setOpen(false); if (app.showBrowserTab) app.showBrowserTab({url: note.url, reuse: true}); }}>显示这个网页</R.ActionButton>
            : <R.ActionButton size="S" onPress={() => {
              setOpen(false);
              if (!app.showBrowserTab) return;
              app.showBrowserTab({tab: note.tab, url: note.url});
              setTimeout(() => window.dispatchEvent(new CustomEvent('bc-web-note-show', {detail: {tab: note.tab, url: note.url, selector: note.selector}})), 300);
            }}>显示这个元素</R.ActionButton>}
        </div>
      </Popover>
    </div>;
  }
  function WebNoteTokens({notes, onRemove, sent}) {
    if (!notes || !notes.length) return null;
    return <div className={cx('wnote-tokens', sent && 'is-sent')}>{N.numbered(notes).map(n => <WebNoteToken key={n.id} note={n} sent={sent} onRemove={onRemove ? () => onRemove(n.id) : null} />)}</div>;
  }
  /* 已发送消息的附件（放在标签下面、气泡上面，和引用标签一起右对齐）：每条标注一张元素截图（发给智能体的那张，干净的，不带序号），
     名字是「网页标注 N.png」，和别的图片附件一样画；序号看文件名。元素不在画面里的那条没有截图，这里也不画。 */
  function WebNoteShots({notes}) {
    if (!notes || !notes.length) return null;
    return <div className="bc-ai-sent-attachments wnote-shots" aria-label="网页标注的截图">
      {N.numbered(notes).map(n => <span key={n.id} className="bc-ai-sent-file"><WebNoteShot note={n} size="s" badge={false} /><span>{N.shotName(n.n)}</span></span>)}
    </div>;
  }
  Object.assign(window, {WebNotesLayer, WebNoteTokens, WebNoteShots, WebNoteShot});
})();
