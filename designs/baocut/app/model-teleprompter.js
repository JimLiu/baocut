/* 提词器的纯规则：window.BC_TELEPROMPTER（屏幕录制设计 §11「提词器」）。只在 App 入口加载。
   默认值、取值夹取、滚动帧计算、窗口位置与拖角缩放；不碰 DOM（滚动容器由 recording-teleprompter.jsx 传 scrollTop 等数值进来）。
   滚动算法参照 OpenScreen 的 notesTeleprompter.ts（MIT，见 THIRD_PARTY_NOTICES.md）：播放时自己记小数位置，避免整数像素取整在最低速时卡住；
   手动滚动偏移超过 1px 就交回 DOM；稿子不足一屏不算到底；速度范围 10–100、步进 10，字号 14–48、步进 2。 */
(function () {
  const MIN_SPEED = 10, MAX_SPEED = 100, SPEED_STEP = 10;
  const MIN_FONT = 14, MAX_FONT = 48, FONT_STEP = 2;
  const MAX_FRAME_MS = 100;
  const TOLERANCE = 1;
  /* 缺省 400 × 540，拖四角在 360 × 400 到 640 × 720 之间；缺省摆法：距右边 100、竖直居中。 */
  const WINDOW = {w: 400, h: 540, minW: 360, maxW: 640, minH: 400, maxH: 720, margin: 100};
  /* 速度默认 20 px/s、字号默认 24 px（设计稿确认）：24 px 字号下每行约 15 个中文字，20 px/s 约每分钟 450 字。 */
  const DEFAULTS = {text: '', speed: 20, fontSize: 24, mirrored: false, w: WINDOW.w, h: WINDOW.h, pos: null};

  const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clampSpeed = (v) => (isNum(v) ? clamp(Math.round(v), MIN_SPEED, MAX_SPEED) : DEFAULTS.speed);
  const clampFontSize = (v) => (isNum(v) ? clamp(Math.round(v), MIN_FONT, MAX_FONT) : DEFAULTS.fontSize);
  const sizeOr = (v, fallback, lo, hi) => (isNum(v) ? clamp(Math.round(v), lo, hi) : fallback);

  /** 读写 localStorage 时把值收成合法形状：不认识的字段丢掉，超出范围的值夹回范围。 */
  function normalize(raw) {
    const v = raw && typeof raw === 'object' ? raw : {};
    const pos = v.pos && isNum(v.pos.x) && isNum(v.pos.y) ? {x: Math.round(v.pos.x), y: Math.round(v.pos.y)} : null;
    return {
      text: typeof v.text === 'string' ? v.text : DEFAULTS.text,
      speed: clampSpeed(v.speed),
      fontSize: clampFontSize(v.fontSize),
      mirrored: typeof v.mirrored === 'boolean' ? v.mirrored : DEFAULTS.mirrored,
      w: sizeOr(v.w, DEFAULTS.w, WINDOW.minW, WINDOW.maxW),
      h: sizeOr(v.h, DEFAULTS.h, WINDOW.minH, WINDOW.maxH),
      pos,
    };
  }

  /* ---------- 自动滚动（纯函数，与 OpenScreen notesTeleprompter.ts 同算法） ---------- */

  /** 一帧的间隔：首帧、时间倒退与异常值都算 0；单帧最多按 100ms 算，掉帧时不会突然跳很远。 */
  function getFrame(previousTimestamp, currentTimestamp) {
    if (!isNum(currentTimestamp)) return {elapsedMs: 0, nextTimestamp: null};
    if (previousTimestamp === null || !isNum(previousTimestamp) || currentTimestamp <= previousTimestamp) {
      return {elapsedMs: 0, nextTimestamp: currentTimestamp};
    }
    return {elapsedMs: Math.min(currentTimestamp - previousTimestamp, MAX_FRAME_MS), nextTimestamp: currentTimestamp};
  }

  /** 下一帧的滚动位置：按速度（px/s）与帧间隔推进，不越过最大滚动距离。 */
  function nextScrollTop(currentScrollTop, speed, elapsedMs, maxScrollTop) {
    const safeCurrent = isNum(currentScrollTop) ? Math.max(0, currentScrollTop) : 0;
    const safeMaximum = isNum(maxScrollTop) ? Math.max(0, maxScrollTop) : 0;
    const safeElapsed = isNum(elapsedMs) ? Math.max(0, elapsedMs) : 0;
    const distance = (clampSpeed(speed) * safeElapsed) / 1000;
    return Math.min(safeMaximum, safeCurrent + distance);
  }

  /**
   * 播放位置自己记小数；DOM 的 scrollTop 与它相差超过 1px 时说明用户手动滚了，交回 DOM。
   * 这样最慢速下每帧只前进约 0.17px 也不会被整数像素的取整吃掉。
   */
  function resolvePosition(trackedPosition, actualScrollTop) {
    if (!isNum(actualScrollTop)) return isNum(trackedPosition) ? Math.max(0, trackedPosition) : 0;
    if (!isNum(trackedPosition)) return Math.max(0, actualScrollTop);
    const drift = Math.abs(actualScrollTop - trackedPosition);
    return Math.max(0, drift > TOLERANCE ? actualScrollTop : trackedPosition);
  }

  const maxScrollTop = (scrollHeight, clientHeight) => Math.max(0,
    (isNum(scrollHeight) ? scrollHeight : 0) - (isNum(clientHeight) ? clientHeight : 0));

  /** 到底了：稿子不足一屏（maxScrollTop <= 0）不算到底，播放状态保持，只等稿子变长。 */
  function isAtEnd(scrollTop, maxScrollTopValue) {
    if (!isNum(maxScrollTopValue) || maxScrollTopValue <= 0) return false;
    const safeScroll = isNum(scrollTop) ? Math.max(0, scrollTop) : 0;
    return safeScroll >= maxScrollTopValue - TOLERANCE;
  }

  /**
   * 开播时要不要从头：稿子末尾（连同 textarea 的底部内边距）已经可见。
   * textarea 里光标停在末尾时，浏览器只滚到末行，底部 padding 还差一点没露出来，所以不能只看 isAtEnd。
   */
  function isAtBottom(scrollTop, scrollHeight, clientHeight, paddingBottom) {
    const max = maxScrollTop(scrollHeight, clientHeight);
    if (!isNum(max) || max <= 0) return false;
    if (isAtEnd(scrollTop, max)) return true;
    const gap = Math.max(0, scrollHeight - ((isNum(scrollTop) ? scrollTop : 0) + (isNum(clientHeight) ? clientHeight : 0)));
    return gap <= (isNum(paddingBottom) ? Math.max(0, paddingBottom) : 0) + 8;
  }

  /* ---------- 当前行高亮 ---------- */

  const FOCUS_SPREAD = 1; // 阅读线上下各一行为淡入淡出范围

  /**
   * 当前行高亮带：以文稿区顶部往下半行为阅读线，带覆盖阅读线上下各一行，再由 CSS 纵向渐变把边缘淡出。
   * 滚动时文稿层连续移动，每一行经过阅读线会平滑变深、离开时平滑变浅，不再在换行边界瞬间跳变。
   */
  function focusBand(paddingTop, lineHeight) {
    const p = isNum(paddingTop) ? Math.max(0, paddingTop) : 0;
    if (!isNum(lineHeight) || lineHeight <= 0) return {center: p, top: p, height: 0};
    const center = p + lineHeight * 0.5;
    return {center, top: center - lineHeight * FOCUS_SPREAD, height: lineHeight * FOCUS_SPREAD * 2};
  }

  /* ---------- 窗口位置与拖角缩放 ---------- */

  /** 把左上角夹回视口：窗口比视口大时贴左上角。 */
  function clampPosition(x, y, w, h, vp) {
    return {
      x: Math.round(clamp(x, 0, Math.max(0, vp.w - w))),
      y: Math.round(clamp(y, 0, Math.max(0, vp.h - h))),
    };
  }

  /** 当前窗口在视口里的盒子：有记住的位置就夹回视口，没有就放在右边距 100、竖直居中。 */
  function placeWindow(pos, size, vp) {
    const w = Math.min(size.w, Math.max(1, vp.w));
    const h = Math.min(size.h, Math.max(1, vp.h));
    const x = pos && isNum(pos.x) ? pos.x : Math.max(0, vp.w - w - WINDOW.margin);
    const y = pos && isNum(pos.y) ? pos.y : Math.max(0, Math.round((vp.h - h) / 2));
    return Object.assign({w, h}, clampPosition(x, y, w, h, vp));
  }

  /** 拖动窗口：从 start 的位置移动 dx / dy，不出视口。start 是 {x, y}。 */
  function moveWindow(start, dx, dy, size, vp) {
    return clampPosition(start.x + dx, start.y + dy, size.w, size.h, vp);
  }

  /**
   * 拖四角缩放：corner 是 nw / ne / sw / se，dx / dy 是自按下起的位移。
   * 尺寸先夹在 360 × 400 到 640 × 720 之间；拖左上两角时右下角不动；最后截在视口里。
   */
  function resizeBox(start, corner, dx, dy, vp) {
    let w = start.w, h = start.h;
    if (corner.includes('e')) w = clamp(start.w + dx, WINDOW.minW, WINDOW.maxW);
    if (corner.includes('w')) w = clamp(start.w - dx, WINDOW.minW, WINDOW.maxW);
    if (corner.includes('s')) h = clamp(start.h + dy, WINDOW.minH, WINDOW.maxH);
    if (corner.includes('n')) h = clamp(start.h - dy, WINDOW.minH, WINDOW.maxH);
    w = Math.min(w, Math.max(1, vp.w));
    h = Math.min(h, Math.max(1, vp.h));
    let x = start.x, y = start.y;
    if (corner.includes('w')) {
      x = start.x + start.w - w;
      if (x < 0) { x = 0; w = Math.max(1, start.x + start.w); }
    }
    if (corner.includes('n')) {
      y = start.y + start.h - h;
      if (y < 0) { y = 0; h = Math.max(1, start.y + start.h); }
    }
    if (!corner.includes('w')) w = Math.max(1, Math.min(w, vp.w - x));
    if (!corner.includes('n')) h = Math.max(1, Math.min(h, vp.h - y));
    return {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h)};
  }

  window.BC_TELEPROMPTER = {
    MIN_SPEED, MAX_SPEED, SPEED_STEP, MIN_FONT, MAX_FONT, FONT_STEP, MAX_FRAME_MS, TOLERANCE, WINDOW, DEFAULTS,
    clampSpeed, clampFontSize, normalize,
    getFrame, nextScrollTop, resolvePosition, maxScrollTop, isAtEnd, isAtBottom, focusBand,
    clampPosition, placeWindow, moveWindow, resizeBox,
  };
})();
