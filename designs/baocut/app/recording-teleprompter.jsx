/* 提词器浮窗（屏幕录制设计 §11「提词器」）：400 × 540 的置顶小窗，和摄像头预览窗同级，只在 App 入口加载。
   · 顶部工具条：播放 / 暂停、滚动速度 −/+（px/s）、字号 −/+（px）、镜像、关闭；空白处可拖动整个窗口。
   · 文稿区是纯文本 textarea：保留换行，空稿显示占位提示且播放不可用；播放或镜像时只读，避免光标与输入法抢滚动。
   · 滚动时按阅读线（顶部下方半行）平滑高亮：textarea 文字透明，后面叠两层同文案的只读文稿（全篇浅灰、阅读线附近深色）；
     高亮层在一块固定于阅读线的纵向渐变带里裁出，滚动时文字连续穿过渐变带，淡入淡出而不是到行边界瞬间跳变；
     两层跟随 scrollTop 与字号实时对齐，手动滚动和自动滚动都生效；镜像时两层一起翻转。输入时（聚焦且未播放、未镜像）切回普通深色文字，避免光标与输入法落在透明层上。
   · 自动滚动由 model-teleprompter.js（BC_TELEPROMPTER）的纯函数驱动：rAF、帧间隔上限 100ms、自己记小数位置、手动滚动偏移超过 1px 交回 DOM、
     播到底自动停、在底部再按播放从头开始、稿子不足一屏保持播放状态；播放中改速度会重置计时。
   · 四角可缩放（360 × 400 到 640 × 720），任意处可拖动，位置与大小和文稿、速度、字号、镜像一起按这台电脑记住。
   · 镜像只翻转文稿区，工具条保持正向并可继续操作；全部界面文字为中文原型文案，桌面端实装时走 recording-surface-copy。 */
(function () {
  const {useState, useEffect, useLayoutEffect, useRef} = React;
  const R = window.RSP;
  const TP = window.BC_TELEPROMPTER;
  const H = window.BC_REC_HOST;
  const CORNERS = ['nw', 'ne', 'sw', 'se'];

  function Tip({label, children}) {
    return <R.TooltipTrigger placement="bottom">{children}<R.Tooltip>{label}</R.Tooltip></R.TooltipTrigger>;
  }

  /* 把两层只读文稿与阅读线渐变带对齐到 textarea 当前的滚动位置、宽度和行高（不触发 React 重渲染）。 */
  function syncFocusLayers(el, dim, band, bandText) {
    if (!el || !dim || !band || !bandText) return;
    const cs = window.getComputedStyle(el);
    const paddingTop = parseFloat(cs.paddingTop) || 0;
    const lineHeight = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 24) * 1.6;
    const focus = TP.focusBand(paddingTop, lineHeight);
    const width = `${el.clientWidth}px`;
    const scroll = `translate3d(0, ${-el.scrollTop}px, 0)`;
    dim.style.width = width;
    dim.style.transform = scroll;
    band.style.width = width;
    band.style.height = `${focus.height}px`;
    band.style.transform = `translate3d(0, ${focus.top}px, 0)`;
    bandText.style.width = width;
    /* 高亮带本身带着 focus.top 的位移，层内文稿要反向抵消它，才能和下方浅色层逐像素重合。 */
    bandText.style.transform = `translate3d(0, ${-(el.scrollTop + focus.top)}px, 0)`;
  }

  function RecTeleprompter() {
    const st = H.useRecorder();
    const vp = H.useViewport();
    const tp = st.teleprompter;
    const [playing, setPlaying] = useState(false);
    const [focused, setFocused] = useState(false);
    const textRef = useRef(null);
    const dimRef = useRef(null);
    const bandRef = useRef(null);
    const bandTextRef = useRef(null);
    const box = TP.placeWindow(tp.pos, {w: tp.w, h: tp.h}, vp);
    const empty = !tp.text.trim();
    const locked = playing || tp.mirrored;
    const editing = focused && !locked;
    const fontStyle = {fontSize: `${tp.fontSize}px`};
    const syncFocus = () => syncFocusLayers(textRef.current, dimRef.current, bandRef.current, bandTextRef.current);

    /* 每次渲染后（改稿、改字号、拖角缩放等）按最新布局对齐；布局阶段执行，避免闪一帧错位。 */
    useLayoutEffect(() => { syncFocus(); });

    /* 手动滚动、窗口或控件尺寸变化时同步；自动滚动在 rAF 里直接调用 syncFocus。 */
    useEffect(() => {
      const el = textRef.current;
      if (!el) return undefined;
      const onScroll = () => syncFocus();
      el.addEventListener('scroll', onScroll, {passive: true});
      window.addEventListener('resize', onScroll);
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
      if (ro) ro.observe(el);
      return () => {
        el.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
        if (ro) ro.disconnect();
      };
    }, []);

    /* 播放循环：速度或字号变了会重新起一个循环（时间重新计）；结束后取消 rAF。 */
    useEffect(() => {
      if (!playing) return undefined;
      const el = textRef.current;
      if (!el) return undefined;
      let frameId = null;
      let previousTimestamp = null;
      let position = el.scrollTop;
      const tick = (timestamp) => {
        const frame = TP.getFrame(previousTimestamp, timestamp);
        previousTimestamp = frame.nextTimestamp;
        if (frame.elapsedMs > 0) {
          const max = TP.maxScrollTop(el.scrollHeight, el.clientHeight);
          position = TP.nextScrollTop(TP.resolvePosition(position, el.scrollTop), tp.speed, frame.elapsedMs, max);
          if (TP.isAtEnd(position, max)) {
            el.scrollTop = max;
            syncFocus();
            setPlaying(false);
            return;
          }
          el.scrollTop = position;
          syncFocus();
        }
        frameId = requestAnimationFrame(tick);
      };
      frameId = requestAnimationFrame(tick);
      return () => { if (frameId !== null) cancelAnimationFrame(frameId); };
    }, [playing, tp.speed, tp.fontSize]);

    const togglePlay = () => {
      if (empty) return;
      const el = textRef.current;
      if (!playing && el) {
        const pad = parseFloat(window.getComputedStyle(el).paddingBottom) || 0;
        if (TP.isAtBottom(el.scrollTop, el.scrollHeight, el.clientHeight, pad)) {
          el.scrollTop = 0;
          syncFocus();
        }
      }
      setPlaying((v) => !v);
    };
    const close = () => { setPlaying(false); H.closeTeleprompter(); };

    /* 拖动窗口：只认工具条空白与边框，不抢按钮与文稿区。 */
    const onDragStart = (e) => {
      if (e.button !== 0 || e.target.closest('button, textarea')) return;
      const start = {x: box.x, y: box.y};
      H.drag(e, (dx, dy) => {
        H.setTeleprompter({pos: TP.moveWindow(start, dx, dy, {w: box.w, h: box.h}, vp)});
      });
    };
    const onCorner = (corner) => (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const start = {x: box.x, y: box.y, w: box.w, h: box.h};
      H.drag(e, (dx, dy) => {
        const next = TP.resizeBox(start, corner, dx, dy, vp);
        H.setTeleprompter({w: next.w, h: next.h, pos: {x: next.x, y: next.y}});
      });
    };

    return <div className="rtp" role="region" aria-label="提词器" onPointerDown={onDragStart}
      style={{left: box.x, top: box.y, width: box.w, height: box.h}}>
      <div className="rtp__bar" role="toolbar" aria-label="提词器">
        <Tip label={playing ? '暂停' : '播放'}>
          <R.ActionButton isQuiet size="S" aria-label={playing ? '暂停' : '播放'} isDisabled={empty} onPress={togglePlay}>
            {playing ? <R.Icons.Pause /> : <R.Icons.Play />}
          </R.ActionButton>
        </Tip>
        <div className="rtp__step" role="group" aria-label="滚动速度">
          <Tip label="减慢速度">
            <R.ActionButton isQuiet size="S" aria-label="减慢速度" isDisabled={tp.speed <= TP.MIN_SPEED}
              onPress={() => H.setTeleprompter({speed: tp.speed - TP.SPEED_STEP})}><Ic n="minus" className="ic--16" /></R.ActionButton>
          </Tip>
          <span className="rtp__val">{tp.speed} px/s</span>
          <Tip label="加快速度">
            <R.ActionButton isQuiet size="S" aria-label="加快速度" isDisabled={tp.speed >= TP.MAX_SPEED}
              onPress={() => H.setTeleprompter({speed: tp.speed + TP.SPEED_STEP})}><R.Icons.Add /></R.ActionButton>
          </Tip>
        </div>
        <div className="rtp__step" role="group" aria-label="字号">
          <Tip label="减小字号">
            <R.ActionButton isQuiet size="S" aria-label="减小字号" isDisabled={tp.fontSize <= TP.MIN_FONT}
              onPress={() => H.setTeleprompter({fontSize: tp.fontSize - TP.FONT_STEP})}><Ic n="minus" className="ic--16" /></R.ActionButton>
          </Tip>
          <span className="rtp__val rtp__val--font">{tp.fontSize} px</span>
          <Tip label="增大字号">
            <R.ActionButton isQuiet size="S" aria-label="增大字号" isDisabled={tp.fontSize >= TP.MAX_FONT}
              onPress={() => H.setTeleprompter({fontSize: tp.fontSize + TP.FONT_STEP})}><R.Icons.Add /></R.ActionButton>
          </Tip>
        </div>
        <div className="rtp__right">
          <Tip label="镜像">
            <R.ToggleButton isQuiet size="S" aria-label="镜像" isSelected={tp.mirrored}
              onChange={(v) => H.setTeleprompter({mirrored: v})}><Ic n="fliph" className="ic--16" /></R.ToggleButton>
          </Tip>
          <Tip label="关闭提词器">
            <R.ActionButton isQuiet size="S" aria-label="关闭提词器" onPress={close}><R.Icons.Close /></R.ActionButton>
          </Tip>
        </div>
      </div>
      <div className={cx('rtp__doc', editing && 'is-editing')}>
        <div className={cx('rtp__focus', tp.mirrored && 'is-mirror')} aria-hidden="true">
          <div ref={dimRef} className="rtp__focus-text rtp__focus-text--dim" style={fontStyle}>{tp.text}</div>
          <div ref={bandRef} className="rtp__focus-band">
            <div ref={bandTextRef} className="rtp__focus-text rtp__focus-text--active" style={fontStyle}>{tp.text}</div>
          </div>
        </div>
        <textarea ref={textRef} className={cx('rtp__text', tp.mirrored && 'is-mirror')} style={fontStyle}
          value={tp.text} onChange={(e) => H.setTeleprompter({text: e.target.value})} readOnly={locked} spellCheck={false}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          placeholder="在这里输入或粘贴口播稿" aria-label="口播稿" wrap="soft" />
      </div>
      {CORNERS.map((k) => <span key={k} className={cx('rtp__corner', `rtp__corner--${k}`)} onPointerDown={onCorner(k)} />)}
    </div>;
  }

  Object.assign(window, {RecTeleprompter});
})();
