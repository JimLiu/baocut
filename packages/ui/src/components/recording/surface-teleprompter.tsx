import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { ActionButton, ToggleButton, Tooltip, TooltipTrigger } from '@react-spectrum/s2';
import Add from '@react-spectrum/s2/icons/Add';
import Close from '@react-spectrum/s2/icons/Close';
import FlipHorizontal from '@react-spectrum/s2/icons/FlipHorizontal';
import Pause from '@react-spectrum/s2/icons/Pause';
import Play from '@react-spectrum/s2/icons/Play';
import {
  TELEPROMPTER,
  focusBand,
  getFrame,
  isAtBottom,
  isAtEnd,
  maxScrollTop,
  nextScrollTop,
  resizeTeleprompter,
  resolvePosition,
  type TeleprompterCorner,
} from '../../model/teleprompter.ts';
import { useRecordingPrefs } from '../../state/recordings-store.ts';
import { RS } from './recording-surface-copy.ts';
import { useSurface } from './recording-surface.tsx';

/*
 * 提词器浮窗（屏幕录制设计 §11「提词器」）：400 × 540 的置顶小窗，和摄像头预览窗同级，只在桌面端、录制会话或采集阶段出现。
 * 顶部工具条：播放 / 暂停、滚动速度 −/+（px/s）、字号 −/+（px）、镜像、关闭；空白处可拖动窗口，四角可缩放（360 × 400 到 640 × 720）。
 * 文稿区是纯文本 textarea：保留换行，空稿显示占位提示且播放不可用；播放或镜像时只读，避免光标与输入法抢滚动。
 * 滚动时按阅读线（顶部下方半行）平滑高亮：textarea 文字透明，后面叠两层同文案的只读文稿，由固定在阅读线的纵向渐变带裁出深色层；
 * 文字连续穿过渐变带，淡入淡出而不是到行边界瞬间跳变。输入时（聚焦且未播放、未镜像）切回普通深色文字。
 * 自动滚动由 model/teleprompter.ts 的纯函数驱动：rAF、帧间隔上限 100ms、自己记小数位置、手动滚动偏移超过 1px 交回 DOM、
 * 播到底自动停、在底部再按播放从头开始、稿子不足一屏保持播放状态。文稿、速度、字号、镜像与窗口位置大小按这台电脑记住。
 */

const PAD = { side: TELEPROMPTER.pad.side, top: TELEPROMPTER.pad.top };
const CORNERS: readonly TeleprompterCorner[] = ['nw', 'ne', 'sw', 'se'];

function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <TooltipTrigger placement="bottom">
      {children}
      <Tooltip>{label}</Tooltip>
    </TooltipTrigger>
  );
}

/** S2 没有单独的减号图标；用 20 格画法去掉 Add 的竖杠（与原型同一路径）。 */
function MinusIcon() {
  return (
    <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="m16.25,9.25H3.75c-.41406,0-.75.33594-.75.75s.33594.75.75.75h12.5c.41406,0,.75-.33594.75-.75s-.33594-.75-.75-.75Z" />
    </svg>
  );
}

/* 把两层只读文稿与阅读线渐变带对齐到 textarea 当前的滚动位置、宽度和行高（不触发 React 重渲染）。 */
function syncFocusLayers(el: HTMLTextAreaElement | null, dim: HTMLDivElement | null, band: HTMLDivElement | null, bandText: HTMLDivElement | null): void {
  if (!el || !dim || !band || !bandText) return;
  const cs = window.getComputedStyle(el);
  const paddingTop = parseFloat(cs.paddingTop) || 0;
  const lineHeight = parseFloat(cs.lineHeight) || (parseFloat(cs.fontSize) || 24) * 1.6;
  const focus = focusBand(paddingTop, lineHeight);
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

export function SurfaceTeleprompter() {
  const s = useSurface();
  const prefs = useRecordingPrefs((p) => p.teleprompter);
  const [box, setBox] = useState(() => ({ w: useRecordingPrefs.getState().teleprompter.w, h: useRecordingPrefs.getState().teleprompter.h }));
  const [text, setText] = useState(() => useRecordingPrefs.getState().teleprompter.text);
  const [playing, setPlaying] = useState(false);
  const [focused, setFocused] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const bandRef = useRef<HTMLDivElement>(null);
  const bandTextRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef(text);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const empty = !text.trim();
  const locked = playing || prefs.mirrored;
  const editing = focused && !locked;
  const fontStyle = { fontSize: `${prefs.fontSize}px` };
  const syncFocus = () => syncFocusLayers(textRef.current, dimRef.current, bandRef.current, bandTextRef.current);

  const flushText = () => {
    if (saveTimer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    const cur = draftRef.current;
    if (useRecordingPrefs.getState().teleprompter.text !== cur) useRecordingPrefs.getState().setTeleprompter({ text: cur });
  };
  const setPrefs = (patch: Partial<typeof prefs>) => {
    flushText();
    useRecordingPrefs.getState().setTeleprompter(patch);
  };

  // 窗口按记住的大小与位置摆好（主进程刚创建时用缺省值，收到这份再把窗口挪过去）。
  useEffect(() => {
    const p = useRecordingPrefs.getState().teleprompter;
    void s.act({ type: 'teleprompter-bounds', box: { width: p.w, height: p.h }, pos: p.pos, pad: PAD });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 关窗或刷新之前把还在防抖里的文稿写下去。
  useEffect(() => {
    const onUnload = () => flushText();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushText();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 每次渲染后（改稿、改字号、拖角缩放等）按最新布局对齐；布局阶段执行，避免闪一帧错位。 */
  useLayoutEffect(() => { syncFocus(); });

  /* 手动滚动、窗口或控件尺寸变化时同步；自动滚动在 rAF 里直接调用 syncFocus。 */
  useEffect(() => {
    const el = textRef.current;
    if (!el) return undefined;
    const onScroll = () => syncFocus();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onScroll) : null;
    if (ro) ro.observe(el);
    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (ro) ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 播放循环：速度或字号变了会重新起一个循环（时间重新计）；结束后取消 rAF。 */
  useEffect(() => {
    if (!playing) return undefined;
    const el = textRef.current;
    if (!el) return undefined;
    let frameId: number | null = null;
    let previousTimestamp: number | null = null;
    let position = el.scrollTop;
    const tick = (timestamp: number) => {
      const frame = getFrame(previousTimestamp, timestamp);
      previousTimestamp = frame.nextTimestamp;
      if (frame.elapsedMs > 0) {
        const max = maxScrollTop(el.scrollHeight, el.clientHeight);
        position = nextScrollTop(resolvePosition(position, el.scrollTop), prefs.speed, frame.elapsedMs, max);
        if (isAtEnd(position, max)) {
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
    return () => {
      if (frameId !== null) cancelAnimationFrame(frameId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, prefs.speed, prefs.fontSize]);

  const togglePlay = () => {
    if (empty) return;
    const el = textRef.current;
    if (!playing && el) {
      const pad = parseFloat(window.getComputedStyle(el).paddingBottom) || 0;
      if (isAtBottom(el.scrollTop, el.scrollHeight, el.clientHeight, pad)) {
        el.scrollTop = 0;
        syncFocus();
      }
    }
    setPlaying((v) => !v);
  };
  const close = () => {
    flushText();
    setPlaying(false);
    void s.act({ type: 'teleprompter', open: false });
  };
  const changeText = (value: string) => {
    setText(value);
    draftRef.current = value;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      const cur = draftRef.current;
      if (useRecordingPrefs.getState().teleprompter.text !== cur) useRecordingPrefs.getState().setTeleprompter({ text: cur });
    }, 300);
  };

  const origin = () => ({ x: window.screenX + PAD.side, y: window.screenY + PAD.top });
  const drag = (e: ReactPointerEvent, onMove: (dx: number, dy: number) => void, onEnd: () => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.screenX;
    const y0 = e.screenY;
    const move = (ev: PointerEvent) => onMove(ev.screenX - x0, ev.screenY - y0);
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      onEnd();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  /* 拖动窗口：只认工具条空白与边框，不抢按钮与文稿区。 */
  const onDragStart = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest('button, textarea, .bc-rtp__corner')) return;
    const p0 = origin();
    let pos = p0;
    drag(
      e,
      (dx, dy) => {
        pos = { x: p0.x + dx, y: p0.y + dy };
        void s.act({ type: 'teleprompter-bounds', box: { width: box.w, height: box.h }, pos, pad: PAD });
      },
      () => setPrefs({ pos }),
    );
  };

  const onCorner = (corner: TeleprompterCorner) => (e: ReactPointerEvent) => {
    e.stopPropagation();
    const p0 = origin();
    const start = { x: p0.x, y: p0.y, w: box.w, h: box.h };
    let next = start;
    drag(
      e,
      (dx, dy) => {
        next = resizeTeleprompter(start, corner, dx, dy);
        setBox({ w: next.w, h: next.h });
        void s.act({ type: 'teleprompter-bounds', box: { width: next.w, height: next.h }, pos: { x: next.x, y: next.y }, pad: PAD });
      },
      () => {
        setBox({ w: next.w, h: next.h });
        setPrefs({ w: next.w, h: next.h, pos: { x: next.x, y: next.y } });
      },
    );
  };

  return (
    <div
      className="bc-rtp"
      role="region"
      aria-label={RS.teleprompter}
      onPointerDown={onDragStart}
      style={{ left: PAD.side, top: PAD.top, width: box.w, height: box.h }}>
      <div className="bc-rtp__bar" role="toolbar" aria-label={RS.teleprompter}>
        <Tip label={playing ? RS.pause : RS.play}>
          <ActionButton isQuiet size="S" aria-label={playing ? RS.pause : RS.play} isDisabled={empty} onPress={togglePlay}>
            {playing ? <Pause /> : <Play />}
          </ActionButton>
        </Tip>
        <div className="bc-rtp__step" role="group" aria-label={RS.speed}>
          <Tip label={RS.slowDown}>
            <ActionButton
              isQuiet
              size="S"
              aria-label={RS.slowDown}
              isDisabled={prefs.speed <= TELEPROMPTER.minSpeed}
              onPress={() => setPrefs({ speed: prefs.speed - TELEPROMPTER.speedStep })}>
              <MinusIcon />
            </ActionButton>
          </Tip>
          <span className="bc-rtp__val">{prefs.speed} px/s</span>
          <Tip label={RS.speedUp}>
            <ActionButton
              isQuiet
              size="S"
              aria-label={RS.speedUp}
              isDisabled={prefs.speed >= TELEPROMPTER.maxSpeed}
              onPress={() => setPrefs({ speed: prefs.speed + TELEPROMPTER.speedStep })}>
              <Add />
            </ActionButton>
          </Tip>
        </div>
        <div className="bc-rtp__step" role="group" aria-label={RS.textSize}>
          <Tip label={RS.smallerFont}>
            <ActionButton
              isQuiet
              size="S"
              aria-label={RS.smallerFont}
              isDisabled={prefs.fontSize <= TELEPROMPTER.minFont}
              onPress={() => setPrefs({ fontSize: prefs.fontSize - TELEPROMPTER.fontStep })}>
              <MinusIcon />
            </ActionButton>
          </Tip>
          <span className="bc-rtp__val bc-rtp__val--font">{prefs.fontSize} px</span>
          <Tip label={RS.largerFont}>
            <ActionButton
              isQuiet
              size="S"
              aria-label={RS.largerFont}
              isDisabled={prefs.fontSize >= TELEPROMPTER.maxFont}
              onPress={() => setPrefs({ fontSize: prefs.fontSize + TELEPROMPTER.fontStep })}>
              <Add />
            </ActionButton>
          </Tip>
        </div>
        <div className="bc-rtp__right">
          <Tip label={RS.mirror}>
            <ToggleButton isQuiet size="S" aria-label={RS.mirror} isSelected={prefs.mirrored} onChange={(mirrored) => setPrefs({ mirrored })}>
              <FlipHorizontal />
            </ToggleButton>
          </Tip>
          <Tip label={RS.closeTeleprompter}>
            <ActionButton isQuiet size="S" aria-label={RS.closeTeleprompter} onPress={close}>
              <Close />
            </ActionButton>
          </Tip>
        </div>
      </div>
      <div className={`bc-rtp__doc${editing ? ' is-editing' : ''}`}>
        <div className={`bc-rtp__focus${prefs.mirrored ? ' is-mirror' : ''}`} aria-hidden="true">
          <div ref={dimRef} className="bc-rtp__focus-text bc-rtp__focus-text--dim" style={fontStyle}>
            {text}
          </div>
          <div ref={bandRef} className="bc-rtp__focus-band">
            <div ref={bandTextRef} className="bc-rtp__focus-text bc-rtp__focus-text--active" style={fontStyle}>
              {text}
            </div>
          </div>
        </div>
        <textarea
          ref={textRef}
          className={`bc-rtp__text${prefs.mirrored ? ' is-mirror' : ''}`}
          style={fontStyle}
          value={text}
          onChange={(e) => changeText(e.target.value)}
          readOnly={locked}
          spellCheck={false}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            flushText();
          }}
          placeholder={RS.teleprompterPlaceholder}
          aria-label={RS.teleprompterScript}
          wrap="soft"
        />
      </div>
      {CORNERS.map((k) => (
        <span key={k} className={`bc-rtp__corner bc-rtp__corner--${k}`} onPointerDown={onCorner(k)} />
      ))}
    </div>
  );
}
