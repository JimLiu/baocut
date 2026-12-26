/* 提词窗（docs/design/teleprompter §2、§4、§7，issue 172）：录制时悬浮在屏幕上的稿子，念到哪滚到哪。只在 App 入口加载。
   真实应用里是透明、置顶、不抢焦点、不被录进去的小窗（缺省 640 × 240，最小 320 × 120，屏幕顶部居中、紧贴菜单栏）；原型画成 fixed 层。
     · 跟着录制会话：启动器与选取时可以试讲，录制中自动滚，停止或丢弃时收起；开没开下次还记得。
     · 阅读线在高度三分之一处，左侧一个小三角：当前句最亮，念过的变暗；跟随语音时当前句里念过的字也逐渐变暗。拖任意处移动，拖四边四角缩放。
     · 固定深色外观：它浮在别人的画面上，不跟 BaoCut 的浅色 / 深色走。
   状态与动作在 recording-prompter-store.jsx，工具条与编辑在 recording-prompter-tools.jsx。 */
(function () {
  const {useState, useEffect, useLayoutEffect, useRef, memo} = React;
  const R = window.RSP;
  const P = window.BC_REC_PROMPTER;
  const T = window.BC_REC_PROMPT;
  const H = window.BC_REC_HOST;
  const EDGES = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se'];

  /** 正在念的那一句（跟随语音时）：念过的字逐渐变暗，没念到的保持最亮。 */
  const Spoken = ({sent, upto}) => P.pieces(sent).map((x) => <span key={x.pos} className={cx('rtp-u', x.pos < upto && 'is-said')}>{x.t}</span>);

  /** 稿子正文：只在换稿子、换到下一句，或跟随语音念过下一个字词时重画。upto 是跟随时念到第几个字词，别的方式是 -1。 */
  const Script = memo(function Script({doc, now, upto}) {
    return doc.paras.map((p, i) => <p key={i} className="rtp-p" dir="auto">
      {p.map((s) => <React.Fragment key={s.i}><span data-s={s.i} className={cx('rtp-s', s.i < now && 'is-past', s.i === now && 'is-now')}>{s.i === now && upto >= 0 ? <Spoken sent={s} upto={upto} /> : s.text}</span>
        {s.br ? <br /> : null}</React.Fragment>)}
    </p>);
  });

  /** 量每句占的行（像素只在这里出现，位置一律按字词存）。 */
  function measure(el, doc) {
    const top = el.getBoundingClientRect().top;
    return P.lineMap(doc, Array.from(el.querySelectorAll('[data-s]'), (s) => Array.from(s.getClientRects(), (r) => ({y: Math.round(r.top - top), w: r.width}))));
  }

  function Reader({box}) {
    const {saved, doc, run, lines} = T.usePrompter();
    const ref = useRef(null);
    const [, redraw] = useState(0);
    const lineH = Math.round(saved.size * 1.5);
    useLayoutEffect(() => {
      T.st.lines = measure(ref.current, doc);
      redraw((n) => n + 1);
    }, [doc, saved.size, box.w]);
    /* 滚轮要拦住默认行为，React 的 onWheel 是 passive 的 */
    useEffect(() => {
      const el = ref.current.parentElement;
      const onWheel = (e) => { e.preventDefault(); T.scrollBy(e.deltaY); };
      el.addEventListener('wheel', onWheel, {passive: false});
      return () => el.removeEventListener('wheel', onWheel);
    }, []);
    const spoken = T.effective().mode === 'follow';
    const follow = run.playing && spoken;
    const y = follow ? P.snapLine(lines, run.pos) : P.yAt(lines, run.pos);
    const cur = P.sentAt(doc, run.pos);
    return <div className={cx('rtp-read', saved.mirror && 'is-mirror')}>
      <span className="rtp-line" aria-hidden="true" />
      <div ref={ref} className={cx('rtp-text', run.playing && (follow ? 'is-follow' : 'is-roll'))}
        style={{fontSize: saved.size, lineHeight: `${lineH}px`, transform: `translateY(${(box.h / 3 - lineH / 2 - y).toFixed(1)}px)`}}>
        <Script doc={doc} now={cur ? cur.i : -1} upto={spoken ? Math.floor(run.pos) : -1} />
      </div>
    </div>;
  }

  /** 退下来的原因、对不上、会被录进去：新出现时亮 6 秒，之后跟着工具条出现；可以按的（下载、去系统设置）没在滚时一直在，「会被录进画面」一直在。 */
  function Note() {
    const app = useApp();
    const st = T.usePrompter();
    const eff = T.effective();
    const lost = eff.mode === 'follow' && st.run.lostFor > P.LOST_AFTER;
    const text = st.captured ? '提词窗会被录进画面' : lost ? '没有对上稿子，停在这里等你' : eff.note;
    const [fresh, setFresh] = useState(true);
    const kind = st.captured ? 'captured' : st.model === 'downloading' ? 'downloading' : text;
    useEffect(() => {
      setFresh(true);
      const id = setTimeout(() => setFresh(false), 6000);
      return () => clearTimeout(id);
    }, [kind]);
    if (!text) return null;
    const act = st.captured || lost ? null : eff.action;
    return <div className={cx('rtp-note', (fresh || st.captured || lost || (eff.note && st.model === 'downloading') || (act && !st.run.playing)) && 'is-shown')} role="status">
      {st.captured ? <R.Icons.AlertTriangle /> : null}
      <span>{text}</span>
      {act ? <R.Button size="S" variant="secondary" onPress={() => (act.k === 'download' ? T.download() : H.openPermission(app, 'mic'))}>{act.label}</R.Button> : null}
    </div>;
  }

  function RecPrompter({session}) {
    const st = T.usePrompter();
    H.useRecorder();
    const vp = H.useViewport();
    const root = useRef(null);
    const first = useRef(true);
    const [busy, setBusy] = useState(false);
    useEffect(() => { first.current = false; }, []);
    const {editing, run, saved} = st;
    useEffect(() => {
      if (!run.playing || editing) return undefined;
      T.start();
      const id = setInterval(T.tick, 100);
      return () => clearInterval(id);
    }, [run.playing, editing]);
    /* 选取时要看得见下面的屏幕与录制卡：铺满的窗先收回原来的大小，开始之后再铺满 */
    const full = st.full && session.phase !== 'picker';
    const own = P.placeBox(saved.box, vp);
    const box = full ? P.fullBox(vp) : own;

    const onDown = (e) => {
      if (e.button !== 0 || !root.current.contains(e.target)) return;
      if (e.target.closest('button, textarea, .rtp-edge')) return;
      if (!editing) root.current.focus({preventScroll: true});
      if (full) return;
      H.drag(e, (dx, dy) => T.set({box: P.moveBox(own, dx, dy, vp)}));
    };
    const onEdge = (k) => (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      H.drag(e, (dx, dy) => T.set({box: P.resizeBox(own, k, dx, dy, vp)}));
    };
    /* 键盘只在提词窗里有效，不漏给下面的编辑器与选取覆盖层 */
    const onKey = (e) => {
      if (!root.current.contains(e.target)) return;
      e.stopPropagation();
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = P.keyAction(e.key, {editing, onControl: e.target !== root.current});
      if (!k) return;
      e.preventDefault();
      if (k === 'blur') { if (document.activeElement) document.activeElement.blur(); } else T.act(k);
    };
    return <div ref={root} className={cx('rtp', full && 'is-full', editing && 'is-editing', busy && 'is-busy')} role="dialog" aria-label="提词器" tabIndex={-1}
      style={{left: box.x, top: box.y, width: box.w, height: box.h, '--rtp-alpha': `${saved.alpha}%`}} onPointerDown={onDown} onKeyDown={onKey}>
      <div className="rtp-bg" aria-hidden="true" />
      {editing ? <window.RecPrompterEditor into={session.mode === 'into'} focus={!first.current || session.phase !== 'launcher'} onBusy={setBusy} />
        : <>
          <Reader box={box} />
          <div className="rtp-foot">
            <Note />
            <window.RecPrompterTools width={box.w} full={full} onBusy={setBusy} />
          </div>
        </>}
      {full ? null : EDGES.map((k) => <span key={k} className={cx('rtp-edge', `rtp-edge--${k}`)} onPointerDown={onEdge(k)} />)}
    </div>;
  }

  Object.assign(window, {RecPrompter});
})();
