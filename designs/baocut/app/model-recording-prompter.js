/* 录制提词器的纯规则：window.BC_REC_PROMPTER（录制提词器设计 docs/design/teleprompter §2–§7，issue 172）。
   只在 App 入口加载——提词窗是录制的一个小窗，跟着录制会话。视图在 recording-prompter.jsx（窗与稿子）和
   recording-prompter-tools.jsx（工具条与编辑）。
   位置一律用「单元」（字或词的序号，可以是小数）存，不用像素：换字号、换窗口宽度后念稿的节奏不变，匀速、有声才滚、
   跟随语音只是三种办法改同一个数。真正的语音定位（§5.3）不在原型里，原型用一段固定的「说话节奏」演示。 */
(function () {
  const clampN = (v, lo, hi) => Math.max(lo, Math.min(Math.max(lo, hi), v));

  /* ---------- 稿子（§3、§5.3 的切分） ---------- */

  const MAX_UNITS = 100000;
  /* 汉字、假名、谚文按字；泰文等不用空格分词的按字素；其余按词 */
  const CHAR = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}';
  const UNIT_SRC = `(?=\\p{L})[${CHAR}]\\p{M}*|(?:(?![${CHAR}])[\\p{L}\\p{N}\\p{M}])+(?:['’.\\-](?:(?![${CHAR}])[\\p{L}\\p{N}\\p{M}])+)*`;
  const units = (text) => String(text || '').match(new RegExp(UNIT_SRC, 'gu')) || [];
  const isChar = (u) => new RegExp(`^[${CHAR}]`, 'u').test(u);

  /** 切句交给系统的分句（Intl.Segmenter，与语言无关）；没有它时按句末标点切。 */
  function sentencesOf(line) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) {
      return Array.from(new Intl.Segmenter(undefined, {granularity: 'sentence'}).segment(line), (s) => s.segment);
    }
    return line.match(/[^.!?。！？؟।]+[.!?。！？؟।]*["'”’」』）)]*\s*|[.!?。！？؟।]+/g) || [line];
  }
  /**
   * 稿子 → {paras: [[句…]…], sents: [{i, text, start, len}], total, words}。空行分段，段里的换行也断句；没有字的行并进上一句。
   * `start` 是这一句第一个单元的序号，`total` 是单元总数，`words` 表示多数单元是词（界面写「词」，不写「字」）。
   */
  function parse(text) {
    const paras = [], sents = [];
    let total = 0, chars = 0;
    String(text || '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/).forEach((block) => {
      const row = [];
      block.split('\n').forEach((line, li, all) => {
        const parts = sentencesOf(line.trim()).filter((x) => x.trim());
        parts.forEach((t, k) => {
          const us = units(t);
          const last = row[row.length - 1];
          if (!us.length) { if (last) last.text += t; return; }
          const s = {i: sents.length, text: t, start: total, len: us.length, br: k === parts.length - 1 && li < all.length - 1};
          total += us.length;
          chars += us.filter(isChar).length;
          sents.push(s); row.push(s);
        });
      });
      if (row.length) { row[row.length - 1].br = false; paras.push(row); }
    });
    return {paras, sents, total, words: total > 0 && chars * 2 < total};
  }
  /** Markdown 去掉标记，只留要念的字：代码块、图片、链接地址、标题号、列表号、引用号、强调号与表格线都不念。 */
  function stripMarkdown(md) {
    return String(md || '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '')
      .replace(/```[\s\S]*?```/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^[ \t]*\|?[ \t:|-]{3,}\|?[ \t]*$/gm, '')
      .replace(/^[ \t]{0,3}(#{1,6}|>+)[ \t]*/gm, '').replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/gm, '')
      .replace(/(\*\*|__|~~|`)(?=\S)(.+?)\1/g, '$2').replace(/(^|[^\w*])[*_](?!\s)([^*_\n]*[^*_\s])[*_](?!\w)/g, '$1$2')
      .replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
  }
  /** 当前视频的文稿：只取文字，同一位说话人连着的几句接成一段，换人另起一段。 */
  function fromCues(cues) {
    const out = [];
    (cues || []).forEach((c) => {
      const t = String(c.text || '').trim();
      if (!t) return;
      const last = out[out.length - 1];
      if (last && last.sp === c.sp) last.t += (/[\p{L}\p{N},.;:!?]$/u.test(last.t) && !isChar(last.t.slice(-1)) ? ' ' : '') + t;
      else out.push({sp: c.sp, t});
    });
    return out.map((x) => x.t).join('\n\n');
  }
  /** 改完稿子之后的位置：还能找到原来那一句就留在那里（取离原处最近的），找不到就停在差不多的地方。 */
  function carry(before, pos, after) {
    const cur = sentAt(before, pos);
    if (!cur || !after.total) return 0;
    const hit = after.sents.filter((s) => s.text.trim() === cur.text.trim())
      .sort((a, b) => Math.abs(a.i - cur.i) - Math.abs(b.i - cur.i))[0];
    return hit ? hit.start + Math.min(pos - cur.start, hit.len - 1) : Math.min(pos, after.total);
  }
  /** 位置所在的那一句（到了结尾就是最后一句）；没有稿子时是 null。 */
  function sentAt(doc, pos) {
    const list = doc.sents;
    let lo = 0, hi = list.length - 1, at = list[0] || null;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (list[m].start <= pos) { at = list[m]; lo = m + 1; } else hi = m - 1;
    }
    return at;
  }
  /** 打开编辑时光标放在哪：正念到的那一句的开头（在原文里的字符位置）。 */
  function caretAt(text, doc, pos) {
    const cur = sentAt(doc, pos);
    let from = 0;
    for (let k = 0; k < doc.sents.length; k += 1) {
      const at = text.indexOf(doc.sents[k].text.trim(), from);
      if (at < 0) return from;
      if (doc.sents[k] === cur) return at;
      from = at + doc.sents[k].text.trim().length;
    }
    return from;
  }
  /** 上一句 / 下一句的开头。念到一句中间时「上一句」先回到这一句的开头。 */
  function stepSentence(doc, pos, dir) {
    const cur = sentAt(doc, pos);
    if (!cur) return 0;
    if (dir > 0) { const n = doc.sents[cur.i + 1]; return n ? n.start : doc.total; }
    if (pos - cur.start >= 2) return cur.start;
    return cur.i ? doc.sents[cur.i - 1].start : 0;
  }
  const n1 = (n) => n.toLocaleString('en-US');
  const unitName = (doc) => (doc.words ? '词' : '字');
  /** 编辑状态底部那一行：多少字、照现在的速度要念多久；超过上限时说明，不截断。 */
  function sizeLine(doc, speed) {
    if (!doc.total) return {text: '', over: false};
    if (doc.total > MAX_UNITS) return {text: `稿子最多 10 万${unitName(doc)}，现在有 ${n1(doc.total)} ${unitName(doc)}`, over: true};
    const sec = Math.round(doc.total / speed * 60);
    const long = sec < 60 ? `${Math.max(1, sec)} 秒` : sec < 3600 ? `${Math.round(sec / 60)} 分钟` : `${(sec / 3600).toFixed(1).replace(/\.0$/, '')} 小时`;
    return {text: `${n1(doc.total)} ${unitName(doc)} · 约 ${long}`, over: false};
  }

  /* ---------- 滚动（§4） ---------- */

  const MODES = [
    {k: 'steady', label: '匀速', desc: '按设定的速度一直滚'},
    {k: 'gated', label: '有声才滚', desc: '说话时滚，停顿时停住'},
    {k: 'follow', label: '跟随语音', desc: '滚到正在念的那一句'},
  ];
  const SPEED = {min: 60, max: 400, step: 10, chars: 220, words: 140};
  const SIZE = {min: 20, max: 96, step: 2, def: 32};
  const ALPHA = {min: 30, max: 100, step: 5, def: 80};
  /** 没调过速度时，按字数的稿子每分钟 220 字，按词的 140 词。 */
  const speedOf = (doc, saved) => saved || (doc.words ? SPEED.words : SPEED.chars);
  const nudgeSpeed = (v, dir) => clampN(Math.round(v / SPEED.step + dir) * SPEED.step, SPEED.min, SPEED.max);
  const HOLD_MS = 1500;

  /**
   * 选的方式在当前条件下能不能用，不能用退到哪一档、怎么说（§5.5）。
   * env：{mic 选了麦克风, perm 系统允许, model: ready | missing | downloading | busy | slow | failed | offline, pct, langOk, size}。
   * 返回 {mode 实际用的, note, action: {k, label} | null}。
   */
  function resolveMode(mode, env) {
    const e = Object.assign({mic: true, perm: true, model: 'ready', langOk: true, size: ''}, env);
    const to = (m, note, action) => ({mode: m, note: note || '', action: action || null});
    if (mode === 'steady') return to('steady');
    if (!e.mic) return to('steady', '没有选麦克风，先按匀速滚');
    if (!e.perm) return to('steady', '系统没有允许用麦克风，先按匀速滚', {k: 'permission', label: '打开系统设置'});
    if (mode === 'gated') return to('gated');
    if (!e.langOk) return to('gated', '这种语言还不能跟随，先按有声才滚');
    switch (e.model) {
      case 'missing': return to('gated', '跟随语音要先下载识别模型', {k: 'download', label: `下载 ${e.size}`.trim()});
      case 'downloading': return to('gated', `正在下载识别模型 ${Math.round(e.pct || 0)}%，好了自动接上`);
      case 'busy': return to('gated', '模型正忙，空出来后自动接上');
      case 'slow': return to('gated', '这台电脑跟不上，这次录制改为有声才滚');
      case 'failed': return to('gated', '识别模型没有启动，先按有声才滚');
      case 'offline': return to('gated', '识别暂时连不上，先按有声才滚');
      default: return to('follow');
    }
  }

  /* 演示的说话节奏：说 4.2 秒停 1.4 秒。原型不听麦克风 */
  const TALK = 4.2, REST = 1.4;
  const demoSpeaking = (sec) => sec % (TALK + REST) < TALK;
  /**
   * 自动滚一步：run 是下面的运行状态，dt 秒。手动滚动之后的 1.5 秒里不动。跟随语音每 0.8 秒认一次，认到的是约半秒之前念的地方，
   * 所以对上之后按最近的语速往前推，停顿时不推（§5.4）；演示的语速是定的，推出来正好是正在念的地方。
   * `lost` 时一直有人声但对不上，位置不动，5 秒之后要提示。
   */
  function advance(run, dt, o) {
    if (!run.playing || o.now < run.holdUntil) return run;
    const t = run.t + dt;
    const talk = demoSpeaking(t);
    const go = o.speed / 60 * dt;
    if (o.mode === 'follow') {
      if (o.lost) return Object.assign({}, run, {t, lostFor: run.lostFor + dt});
      const heard = Math.min(o.total, Math.max(run.heard, run.pos) + (talk ? go : 0));
      const matched = run.matched || Math.floor(t / 0.8) > Math.floor(run.t / 0.8);
      return Object.assign({}, run, {t, heard, matched, lostFor: 0, pos: matched ? heard : run.pos});
    }
    const pos = o.mode === 'gated' && !talk ? run.pos : Math.min(o.total, run.pos + go);
    return Object.assign({}, run, {t, pos, heard: pos, lostFor: 0});
  }
  const LOST_AFTER = 5;

  /* ---------- 与录制状态的关系（§2 那张表） ---------- */

  /** 运行状态：pos 念到哪，start 开始录制时回到哪，playing 正在自动滚，held 用户自己按了暂停，matched 跟随语音已经对上。 */
  const initRun = () => ({pos: 0, start: 0, playing: false, held: false, holdUntil: 0, t: 0, heard: 0, matched: false, lostFor: 0});
  const PRE = ['launcher', 'picker'];
  const at = (run, pos) => Object.assign({}, run, {pos, heard: pos, matched: false, lostFor: 0});
  /**
   * 录制走到下一个阶段时提词窗怎么动：倒计时与正在开始停在起点；录制中自动滚；录制暂停跟着停，继续时接着滚，
   * 但用户自己按过暂停的不替他恢复；重新开始与丢弃回到起点；收尾停下。录制会话结束后，下一次从头开始。
   */
  function onPhase(run, from, to) {
    if (from === to) return run;
    if (to === 'closed') return initRun();
    if (to === 'countdown' || to === 'starting' || PRE.indexOf(to) >= 0) {
      if (PRE.indexOf(from) >= 0 && PRE.indexOf(to) >= 0) return run; // 启动器与覆盖层之间来回，试讲不受影响
      return Object.assign(at(run, run.start), {playing: false, held: false, holdUntil: 0, t: 0});
    }
    if (to === 'recording') return Object.assign({}, run, {playing: !run.held});
    return Object.assign({}, run, {playing: false});
  }
  /** 按暂停 / 继续。念完了再按就从头来。 */
  function toggle(run, total) {
    if (run.playing) return Object.assign({}, run, {playing: false, held: true});
    const base = run.pos >= total ? at(run, 0) : run;
    return Object.assign({}, base, {playing: true, held: false, holdUntil: 0});
  }
  /** 手动挪位置：立即生效，之后 1.5 秒自动滚动才从新位置接着走。录制开始前没在滚时，挪到的地方就是新的起点。 */
  function moveTo(run, pos, total, phase, now) {
    const p = clampN(pos, 0, total);
    const next = Object.assign(at(run, p), {holdUntil: run.playing ? now + HOLD_MS : 0});
    if (!run.playing && (PRE.indexOf(phase) >= 0 || phase === 'countdown')) next.start = p;
    return next;
  }

  /* ---------- 位置与像素（视图量好每句占的行交过来） ---------- */

  /** 每一行从第几个字词开始：rows[i] 是第 i 句占的几段 {y, w}（一段在一行里，y 是行顶），一句的字词按各段的宽分摊。
   *  按行而不是按句换算：一行里有好几句、一句占好几行时，滚动都匀。返回 [{y, pos}]，从上到下。 */
  function lineMap(doc, rows) {
    const lines = [];
    doc.sents.forEach((s, i) => {
      const parts = rows[i] || [];
      const all = parts.reduce((n, r) => n + r.w, 0);
      let w = 0;
      parts.forEach((r) => {
        if (!lines.length || r.y > lines[lines.length - 1].y + 1) lines.push({y: r.y, pos: s.start + (all ? (w / all) * s.len : 0)});
        w += r.w;
      });
    });
    return lines;
  }
  const lineAt = (lines, k, v) => { let i = lines.length - 1; while (i > 0 && lines[i][k] > v) i--; return i; };
  /** 念到 pos 时，阅读线对着的高度。最后一行到了就停住：念完时它正好在阅读线上。 */
  function yAt(lines, pos) {
    if (!lines.length) return 0;
    const i = lineAt(lines, 'pos', pos), l = lines[i], n = lines[i + 1];
    return n ? l.y + (n.y - l.y) * clampN((pos - l.pos) / (n.pos - l.pos), 0, 1) : l.y;
  }
  function posAt(lines, y) {
    if (!lines.length) return 0;
    const i = lineAt(lines, 'y', y), l = lines[i], n = lines[i + 1];
    return n ? l.pos + (n.pos - l.pos) * clampN((y - l.y) / (n.y - l.y), 0, 1) : l.pos;
  }
  /** 往回 / 往前一行（返回字词位置）；到头了就停在头上。 */
  function stepLine(lines, pos, dir) {
    const hit = dir > 0 ? lines.find((l) => l.pos > pos + 0.01) : lines.filter((l) => l.pos < pos - 0.01).pop();
    return hit ? hit.pos : pos;
  }
  /** 一句切成一个个字词（标点跟着前一个），[{t, pos}]：跟随语音时当前句里念过的逐个变暗。切开的只是颜色，换行不变。 */
  function pieces(sent) {
    const out = [];
    let end = 0;
    for (const m of sent.text.matchAll(new RegExp(UNIT_SRC, 'gu'))) {
      if (out.length) out[out.length - 1].t += sent.text.slice(end, m.index);
      out.push({t: (out.length ? '' : sent.text.slice(0, m.index)) + m[0], pos: sent.start + out.length});
      end = m.index + m[0].length;
    }
    if (out.length) out[out.length - 1].t += sent.text.slice(end);
    return out;
  }
  /** 跟随语音只在换行时动，不在一行里微抖：念到哪一行，就对着哪一行。 */
  const snapLine = (lines, pos) => (lines.length ? lines[lineAt(lines, 'pos', pos)].y : 0);

  /* ---------- 窗（§2） ---------- */

  const WIN = {w: 640, h: 240, minW: 320, minH: 120, menubar: 24, keep: 48};
  /** 缺省：屏幕顶部居中，紧贴菜单栏下沿，离摄像头最近。 */
  const defaultBox = (vp) => {
    const w = Math.min(WIN.w, vp.w);
    return {x: Math.round((vp.w - w) / 2), y: WIN.menubar, w, h: Math.min(WIN.h, vp.h - WIN.menubar)};
  };
  /** 记住的位置：不在屏幕上（露出来不到 48）就回缺省；露着一部分的往回推到整个可见。 */
  function placeBox(saved, vp) {
    if (!saved) return defaultBox(vp);
    const shownW = Math.min(saved.x + saved.w, vp.w) - Math.max(saved.x, 0);
    const shownH = Math.min(saved.y + saved.h, vp.h) - Math.max(saved.y, 0);
    if (shownW < WIN.keep || shownH < WIN.keep) return defaultBox(vp);
    const w = clampN(saved.w, WIN.minW, vp.w), h = clampN(saved.h, WIN.minH, vp.h - WIN.menubar);
    return {x: clampN(saved.x, 0, vp.w - w), y: clampN(saved.y, WIN.menubar, vp.h - h), w, h};
  }
  /** 拖着走：整个窗留在菜单栏下面、屏幕里面。 */
  const moveBox = (b, dx, dy, vp) => ({x: clampN(b.x + dx, 0, vp.w - b.w), y: clampN(b.y + dy, WIN.menubar, vp.h - b.h), w: b.w, h: b.h});
  /** 「铺满这块屏幕」：菜单栏以下的整块地方。 */
  const fullBox = (vp) => ({x: 0, y: WIN.menubar, w: vp.w, h: vp.h - WIN.menubar});
  /** 拖四边四角缩放：对边不动，不小于 320 × 120，不出屏幕。 */
  function resizeBox(b, handle, dx, dy, vp) {
    let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
    if (handle.includes('w')) x0 = clampN(x0 + dx, 0, x1 - WIN.minW);
    if (handle.includes('e')) x1 = clampN(x1 + dx, x0 + WIN.minW, vp.w);
    if (handle.includes('n')) y0 = clampN(y0 + dy, WIN.menubar, y1 - WIN.minH);
    if (handle.includes('s')) y1 = clampN(y1 + dy, y0 + WIN.minH, vp.h);
    return {x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0)};
  }
  const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  /** 别的小窗缺省要摆在 `r`，被提词窗压住时让到它下面 `gap` 处；下面放不下就不动。 */
  const clearOf = (r, box, vp, gap) => {
    if (!box || !overlaps(r, box)) return r;
    const y = box.y + box.h + gap;
    return y + r.h <= vp.h ? Object.assign({}, r, {y}) : r;
  };
  /** 窄到放不下时速度收进「外观」里（320 是最小宽度）。 */
  const speedInBar = (w) => w >= 420;

  /* ---------- 键盘（§7，提词窗有焦点时） ---------- */

  /** 按键 → 动作名；null 表示不接。编辑稿子时只接 Esc；焦点在按钮上时空格仍是按那个按钮。 */
  function keyAction(key, o) {
    const x = o || {};
    if (key === 'Escape') return 'blur';
    if (x.editing) return null;
    if (key === ' ') return x.onControl ? null : 'toggle';
    return {ArrowUp: 'line-prev', ArrowDown: 'line-next', PageUp: 'prev', PageDown: 'next', ArrowLeft: 'slower', ArrowRight: 'faster'}[key] || null;
  }

  /* ---------- 记住的设置 ---------- */

  const DEFAULTS = {open: false, text: '', mode: 'steady', lang: 'auto', speed: null, size: SIZE.def, alpha: ALPHA.def, mirror: false, box: null};
  function merge(saved) {
    const v = saved && typeof saved === 'object' ? saved : {};
    const num = (x, r, d) => (typeof x === 'number' && isFinite(x) ? clampN(x, r.min, r.max) : d);
    const b = v.box;
    return {
      open: v.open === true, text: typeof v.text === 'string' ? v.text : '',
      mode: MODES.some((m) => m.k === v.mode) ? v.mode : DEFAULTS.mode,
      lang: typeof v.lang === 'string' && v.lang ? v.lang : 'auto',
      speed: num(v.speed, SPEED, null), size: num(v.size, SIZE, SIZE.def), alpha: num(v.alpha, ALPHA, ALPHA.def),
      mirror: v.mirror === true,
      box: b && ['x', 'y', 'w', 'h'].every((k) => typeof b[k] === 'number' && isFinite(b[k])) ? {x: b.x, y: b.y, w: b.w, h: b.h} : null,
    };
  }
  /** 启动器一行的药丸：只有开与关。 */
  const pill = (open) => (open ? {state: 'on', label: '已打开'} : {state: 'off', label: '未打开'});

  /* 演示：原型没有系统的打开对话框，选「文本文件」当作用户选了这一份 */
  const DEMO_FILE = {name: '第 5 讲口播稿.md', text: `# 第 5 讲 确定性渲染

大家好，欢迎回到这门课。今天讲的是**确定性渲染**：同一份工程，在两台机器上导出，每一帧都要一模一样。

听起来理所当然，做起来却处处是坑。先看一个例子。这是同一段动画的两次导出，左边是我的电脑，右边是同事的电脑。

乍一看没有区别，把两张图相减就看出来了：边缘上有一圈细细的亮线。

## 问题出在哪

- 第一，时间。动画按真实时钟走，机器忙的时候就会少算几帧。
- 第二，浮点数。每次累加都丢一点精度，一小时之后就差出半帧。
- 第三，字体。两台电脑装的字体版本不同，换行的位置就不一样。

## 怎么解决

时间轴只认帧号，不认时钟。We call this the frame clock. 每一帧都从帧号重新算起，不依赖上一帧的结果。

浮点数改成整数刻度，字体跟着工程一起走。三件事做完，再把两张图相减，得到的是一张纯黑的图。

下一讲，我们把这套办法用到字幕上。`};

  window.BC_REC_PROMPTER = {
    MAX_UNITS, units, parse, stripMarkdown, fromCues, carry, sentAt, caretAt, stepSentence, sizeLine, unitName,
    MODES, SPEED, SIZE, ALPHA, speedOf, nudgeSpeed, HOLD_MS, resolveMode, demoSpeaking, advance, LOST_AFTER,
    initRun, onPhase, toggle, moveTo, lineMap, yAt, posAt, stepLine, snapLine, pieces,
    WIN, defaultBox, placeBox, moveBox, fullBox, resizeBox, clearOf, speedInBar, keyAction, DEFAULTS, merge, pill, DEMO_FILE,
  };
})();
