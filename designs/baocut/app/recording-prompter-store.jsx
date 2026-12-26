/* 录制提词器的状态与动作（docs/design/teleprompter，issue 172）：window.BC_REC_PROMPT。只在 App 入口加载，规则在 model-recording-prompter.js。
     · saved：记在本机的稿子与外观（开没开、稿子、方式、语言、速度、字号、不透明度、镜像、位置与大小）。
     · run：念到哪、在不在滚；跟着录制会话的阶段走（BC_REC_HOST.onPhase）。
     · 窗在 recording-prompter.jsx，工具条与编辑在 recording-prompter-tools.jsx。
   自己一份订阅：滚动时每 0.1 秒动一次，不带着启动器与控制条一起重画。原型不听麦克风，用固定的说话节奏演示「有声才滚」与「跟随语音」。
   演示用不了跟随的几种情形，地址栏带 `?recprompt=`：missing（没装识别模型，可以按「下载」）、busy、slow、failed、offline、lang（语言不支持）、
   lost（一直对不上稿子）、captured（没能把提词窗排除在画面外）。没选麦克风与系统没允许两种用启动器里的真实选择与 `?recperm=none`。 */
(function () {
  const {useState, useEffect} = React;
  const P = window.BC_REC_PROMPTER;
  const H = window.BC_REC_HOST;
  const D = window.BC_DATA;

  const KEY = () => window.BC_SURFACE.storageKey('bc-recording-prompter');
  function load() {
    try {
      const raw = window.localStorage.getItem(KEY());
      return P.merge(raw ? JSON.parse(raw) : null);
    } catch (e) { return P.merge(null); }
  }
  const DEMO = (() => { try { return new URLSearchParams(window.location.search).get('recprompt') || ''; } catch (e) { return ''; } })();
  const ASR = D.setModels.find((m) => m.id === 'qwen3-asr-0.6b');

  const saved = load();
  const st = {
    saved, doc: P.parse(saved.text), run: P.initRun(),
    editing: !saved.text, full: false,
    /* 进编辑时的稿子与位置：改完按原来那一句找回位置 */
    base: null,
    model: ['missing', 'busy', 'slow', 'failed', 'offline'].indexOf(DEMO) >= 0 ? DEMO : 'ready', pct: 0,
    /* 窗里量好的每一行：高度与从第几个字词开始（recording-prompter.jsx 写进来） */
    lines: [],
    captured: DEMO === 'captured',
    subs: new Set(),
  };
  const emit = () => st.subs.forEach((f) => f());
  function usePrompter() {
    const [, tick] = useState(0);
    useEffect(() => {
      const f = () => tick((n) => n + 1);
      st.subs.add(f);
      return () => { st.subs.delete(f); };
    }, []);
    return st;
  }
  const set = (patch) => {
    st.saved = Object.assign({}, st.saved, patch);
    try { window.localStorage.setItem(KEY(), JSON.stringify(st.saved)); } catch (e) { /* 存不下：这一次照常生效 */ }
    emit();
  };
  const phase = () => (H.store.session ? H.store.session.phase : 'closed');
  const setRun = (run) => { if (run !== st.run) { st.run = run; emit(); } };

  /* ---------- 稿子 ---------- */

  const setText = (text) => { st.doc = P.parse(text); set({text}); };
  function edit() {
    if (st.editing) return;
    st.base = {doc: st.doc, pos: st.run.pos, start: st.run.start};
    st.editing = true;
    emit();
  }
  /** 改完：留在原来念到的那一句；没有稿子或超过上限时还留在编辑里。 */
  function doneEdit() {
    if (!st.editing || !st.doc.total || st.doc.total > P.MAX_UNITS) return;
    const b = st.base;
    const pos = b ? P.carry(b.doc, b.pos, st.doc) : 0;
    st.run = Object.assign({}, st.run, {pos, heard: pos, matched: false, start: b ? P.carry(b.doc, b.start, st.doc) : 0});
    st.editing = false; st.base = null;
    emit();
  }
  /** 换成另一份稿子（带入、清空）：从头开始，可以撤销。 */
  function replaceText(app, text, said) {
    const old = st.saved.text;
    st.base = null;
    setText(text);
    app.toast(said, undefined, old.trim() ? {label: '撤销', run: () => setText(old)} : undefined);
  }
  const setOpen = (open) => {
    if (open && !st.doc.total) st.editing = true;
    if (!open) { st.full = false; doneEdit(); }
    set({open});
  };

  /* ---------- 滚动 ---------- */

  const speed = () => P.speedOf(st.doc, st.saved.speed);
  /** 现在实际用哪一档、为什么（§5.5）。 */
  const effective = () => P.resolveMode(st.saved.mode, {mic: H.store.choice.mic !== 'none', perm: H.store.perms.mic,
    model: st.model, pct: st.pct, langOk: DEMO !== 'lang', size: `${ASR.size} MB`});
  let last = 0;
  function tick() {
    const now = Date.now();
    const dt = Math.min(1, (now - last) / 1000);
    last = now;
    if (!st.run.playing || st.editing) return;
    const run = P.advance(st.run, dt, {mode: effective().mode, speed: speed(), total: st.doc.total, now, lost: DEMO === 'lost'});
    setRun(run.pos >= st.doc.total ? Object.assign({}, run, {playing: false}) : run);
  }
  const start = () => { last = Date.now(); };
  const moveTo = (pos) => setRun(P.moveTo(st.run, pos, st.doc.total, phase(), Date.now()));
  /** 滚轮、触控板与上下键：按像素挪，立即生效。 */
  const scrollBy = (dy) => moveTo(P.posAt(st.lines, P.yAt(st.lines, st.run.pos) + dy));
  /** 键盘、工具条与全局快捷键共用的动作。 */
  function act(k) {
    if (k === 'toggle') setRun(P.toggle(st.run, st.doc.total));
    else if (k === 'prev' || k === 'next') moveTo(P.stepSentence(st.doc, st.run.pos, k === 'next' ? 1 : -1));
    else if (k === 'line-prev' || k === 'line-next') moveTo(P.stepLine(st.lines, st.run.pos, k === 'line-next' ? 1 : -1));
    else if (k === 'slower' || k === 'faster') set({speed: P.nudgeSpeed(speed(), k === 'faster' ? 1 : -1)});
  }

  /* 录制走到下一个阶段：开始录制时编辑自动完成，铺满的窗在选取时先收回来（recording-prompter.jsx） */
  H.onPhase((from, to) => {
    if (to === 'countdown' || to === 'starting') doneEdit();
    if (to === 'closed') { st.full = false; if (st.doc.total) st.editing = false; }
    setRun(P.onPhase(st.run, from, to));
  });

  /** 「下载」识别模型（演示）：两秒多下完，之后自动接上。 */
  function download() {
    st.model = 'downloading'; st.pct = 0;
    emit();
    const id = setInterval(() => {
      st.pct = Math.min(100, st.pct + 4);
      if (st.pct >= 100) { clearInterval(id); st.model = 'ready'; }
      emit();
    }, 100);
  }

  window.BC_REC_PROMPT = {st, usePrompter, set, setText, edit, doneEdit, replaceText, setOpen, speed, effective, tick, start, scrollBy, act, download,
    setFull: (v) => { st.full = v; emit(); }, languages: () => window.BC_ASR_LANG.codes(ASR.id)};
})();
