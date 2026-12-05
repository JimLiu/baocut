/* 工具 › 图片处理（2026-10-27，原型先行；规则在 model-image-edit.js，画布在 image-edit-canvas.jsx）。
   放大 / 去除物体 / 去水印 / 重绘 / 扩图共用一页：五个工具各是侧栏里的一行，页内不再切换（2026-10-27），左栏是来源 → 画布 → 选项 →
   保存位置，右栏是任务队列（五个工具共用，本机一次跑一条）。都是文件到文件：结果是保存位置里的一个 PNG、Space 里的一个图片条目，
   不动原图。选区与表单离开这一页还在（模块级草稿），换一个工具时来源图跟着走、选区不跟（各工具的选区意思不同）。
   页上的图（来源、画布、结果）都能点开全窗口图片查看器；查看器表头的「用工具处理」把那张图带进任一图片工具（openWith）。
   - 放大：一个分组的模型菜单（Kandinsky ImageSR、Real-ESRGAN、Upscayl 权重、waifu2x、Lanczos 插值与 AI 重画）。缺省：Kandinsky ImageSR 的模型包
     装好了就用它，没装用 Real-ESRGAN 照片（2026-11-29）。本机的引擎是受管外部工具，选到的模型
     要的工具（执行的程序、权重包）第一次用之前在这一页下载（显示来源、版本、大小与许可，用户点了才下，一次一个）；waifu2x 多一行
     去噪；不能商用或没写许可的权重在菜单与选项下面各提醒一次；AI 重画选一个收参考图的图像模型，整张图发给它；
     Kandinsky ImageSR 是本机模型目录里的模型：下载卡与生成图片的本机模型同一种（走 app.downloadModel，设置 › 模型 › 图片放大里管理），
     倍数多一档「原尺寸」（只修画质），多一行「创意」，选项下面按块数估时间（有能用的显卡与只有 CPU 差二十多倍）；
   - 去除物体、去水印：快速填充（本机 ffmpeg，不用模型）或 AI 修补（能改图的图像模型；只送选区周围的一块，回来只贴回选区）；
   - 重绘：AI 修补加一句「改成什么」；扩图：选比例与原图位置，新增的部分由图像模型画。
   演示挡位（页底）：三个受管工具与 Kandinsky 权重各装没装、这台电脑有没有能用的显卡、下载校验过不过、下一条成功还是失败。交互演示不落真文件。 */
(function () {
  const {useState, useEffect, useRef} = React;
  const E = window.BC_IMAGE_EDIT;
  const ACCEPT = '.png,.jpg,.jpeg,.webp';

  /* ---------- 模块级状态：离开这一页任务照样跑完，草稿还在 ---------- */
  const store = {list: [], seq: 0, timer: null, subs: new Set(), drafts: {srcs: [], forms: {}, sels: {}},
    tools: {'realesrgan-ncnn-vulkan': 'missing', 'waifu2x-ncnn-vulkan': 'missing', 'upscayl-models': 'missing'},
    installing: null, installPct: 0, installTimer: null, installFail: false, outcome: 'ok', device: 'gpu'};
  const emit = () => store.subs.forEach((fn) => fn());
  /** 放大失败的说法按引擎：本机模型说显存，插值说文件，AI 重画同 AI 修补 */
  function upscaleFail(model) {
    const m = E.upscaleModel(model);
    if (m.engine === 'generative') return FAILS.model;
    if (m.engine === 'lanczos') return FAILS.lanczos;
    if (m.engine === 'kandinsky') return FAILS.kandinsky;
    return Object.assign({}, FAILS.upscale, {title: `${E.UPSCALE_TOOLS[m.tool].name} 没能放大这张图`});
  }
  const patch = (id, p) => { store.list = store.list.map((r) => (r.id === id ? Object.assign({}, r, p) : r)); emit(); };
  function useStore() {
    const [, bump] = useState(0);
    useEffect(() => {
      const fn = () => bump((n) => n + 1);
      store.subs.add(fn);
      return () => { store.subs.delete(fn); };
    }, []);
    return store;
  }
  const FAILS = {
    upscale: {title: 'Real-ESRGAN 没能放大这张图', line: '显卡内存不够：这张图太大。换小一点的倍数，或先把图缩小再放大。', code: 'UPSCALE_FAILED', evidence: 'vkAllocateMemory failed -2'},
    kandinsky: {title: 'Kandinsky ImageSR 没能放大这张图', line: '内存不够：一块要约 15 GB。关掉别的本机模型或大程序再试，或换 Real-ESRGAN。', code: 'UPSCALE_FAILED', evidence: 'MODEL_OUT_OF_MEMORY'},
    lanczos: {title: 'ffmpeg 没能放大这张图', line: '图片文件读不了：可能已损坏，或格式不对。换一张试试。', code: 'UPSCALE_FAILED', evidence: 'Invalid data found when processing input'},
    model: {title: '图像模型没有改这张图', line: '服务商拒绝了这次修改（安全策略）。换一个模型，或把选区改小一点再试。', code: 'MODEL_REQUEST_REJECTED', evidence: 'content_policy_violation'},
    fill: {title: '快速填充没有完成', line: '选区贴着画面边缘，四周没有能参照的像素。框小一点，或改用 AI 修补。', code: 'IMAGE_EDIT_FAILED', evidence: 'removelogo: mask touches the frame border'},
  };

  /* ---------- 队列 ---------- */
  function enqueue(app, form, srcs, sel, saveDir, engineLabel) {
    const taken = store.list.map((r) => r.name).concat((app.spaceItems || []).map((x) => x.name));
    const batch = form.op === 'watermark' || form.op === 'upscale' ? srcs : srcs.slice(0, 1);
    batch.forEach((src, i) => {
      store.seq += 1;
      const name = E.outputName(form.op, src.name, form, taken);
      taken.push(name);
      const up = form.op === 'upscale' ? E.upscaleSize(src, form.scale, form.model) : null;
      const plan = form.op === 'expand' ? E.expandPlan(src, form) : null;
      const out = up || plan || {width: src.width, height: src.height};
      // 批量去水印：框按第一张记，别的图按比例换算到自己的尺寸
      store.list = [{id: `ie-${store.seq}`, status: 'queued', pct: 0, name, form: Object.assign({}, form), source: src, sel: E.scaleSelection(sel, batch[0], src),
        out: {width: out.width, height: out.height}, index: i + 1, batch: batch.length, saveDir, engine: engineLabel}].concat(store.list);
    });
    emit();
    const ahead = store.list.filter((r) => r.status === 'running').length;
    if (ahead) app.toast('已排队 · 本机一次跑一条');
    pump(app);
  }
  function pump(app) {
    if (store.list.some((r) => r.status === 'running')) return;
    const r = store.list.slice().reverse().find((x) => x.status === 'queued');
    if (!r) return;
    const o = E.opById(r.form.op);
    const tid = app.addTask({kind: 'image', flow: 'tools', tool: r.form.op, toolId: r.form.op, project: null, title: `${o.name} · ${r.source.name}`,
      sub: E.jobMeta(r), phase: '读取', cancellable: true, params: {form: r.form, src: r.source}, ...window.BC_TOOL_RUNS.outputsPatch([], r.saveDir)});
    patch(r.id, {status: 'running', taskId: tid});
    const t0 = Date.now();
    let p = 0;
    clearInterval(store.timer);
    store.timer = setInterval(() => {
      const cur = store.list.find((x) => x.id === r.id);
      if (!cur || cur.status !== 'running') { clearInterval(store.timer); return; }
      p = Math.min(100, p + (r.form.method === 'fill' ? 20 : 5));
      const generative = r.form.op === 'upscale' && E.upscaleModel(r.form.model).engine === 'generative';
      const phase = p < 10 ? '读取' : p < 90 ? (generative ? '生成' : r.form.op === 'upscale' ? '放大' : r.form.method === 'fill' ? '填充' : '生成') : '校验';
      if (store.outcome === 'fail' && p >= 40) {
        clearInterval(store.timer);
        store.outcome = 'ok';
        const fail = r.form.op === 'upscale' ? upscaleFail(r.form.model) : FAILS[r.form.method];
        patch(r.id, {status: 'error', fail});
        app.patchTask(tid, {status: 'error', outcome: 'error', phase: null, error: fail.title, errorCode: fail.code});
        app.toast(fail.title, 'negative');
        emit();
        pump(app);
        return;
      }
      patch(r.id, {pct: p, phase});
      app.patchTask(tid, {pct: p, phase});
      if (p < 100) return;
      clearInterval(store.timer);
      const dir = r.saveDir || window.BC_SAVE_DIR.DEFAULT;
      const entry = app.registerToolOutput('image', {id: `${r.id}-${Date.now().toString(36)}`, name: r.name, file: `${dir}/${r.name}`,
        res: `${r.out.width}×${r.out.height}`, bytes: Math.round(r.out.width * r.out.height * 1.6), sourceName: r.source.name,
        toolId: r.form.op, tool: r.form.op, task: tid, params: {form: r.form, src: r.source}, note: '交互原型不落真文件'});
      patch(r.id, {status: 'done', pct: 100, elapsed: (Date.now() - t0) / 1000, entry});
      app.patchTask(tid, Object.assign({status: 'done', outcome: 'done', pct: 100, phase: null}, window.BC_TOOL_RUNS.outputsPatch([entry], r.saveDir)));
      app.toast(`已生成 ${r.name} · 保存在 ${window.BC_SAVE_DIR.label(dir)}`, 'positive');
      pump(app);
    }, 120);
  }
  function cancel(app, r) {
    if (r.status === 'queued') { patch(r.id, {status: 'canceled'}); return; }
    app.cancelTask(r.taskId, {after: () => { clearInterval(store.timer); patch(r.id, {status: 'canceled', pct: 0}); pump(app); }});
  }

  /* ---------- 来源 ---------- */
  /** 本机文件：真读像素尺寸 */
  function readFile(file) {
    return new Promise((done) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => done({name: file.name, url, width: img.naturalWidth, height: img.naturalHeight, bytes: file.size});
      img.onerror = () => done(null);
      img.src = url;
    });
  }
  /** Space 里的图片条目 → 源描述（按条目记的分辨率，没有时按 1600×1000）；有演示图的条目带上它 */
  function fromEntry(entry) {
    const res = String(entry.res || '').split(/[×x]/).map(Number);
    return {name: entry.name, url: entry.previewSrc || null, width: res[0] || 1600, height: res[1] || 1000, bytes: entry.bytes || 0, entry: entry.id};
  }

  /* ---------- 看大图 ---------- */
  /** 没有真文件的 Space 条目与结果：查看器里画一张同尺寸的示意图（颜色取画布示意块的 token，交互原型不读条目的真文件） */
  const arts = new Map();
  function artUrl(src) {
    const key = `${src.name}:${src.width}x${src.height}`;
    if (arts.has(key)) return arts.get(key);
    const w = Math.min(960, src.width), h = Math.max(1, Math.round((w * src.height) / src.width));
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const g = cv.getContext('2d'), css = getComputedStyle(document.documentElement);
    const grad = g.createLinearGradient(0, 0, w, h);
    ['--blue-400', '--seafoam-400', '--orange-400'].forEach((t, i) => grad.addColorStop(i / 2, css.getPropertyValue(t).trim()));
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    const url = cv.toDataURL('image/png');
    arts.set(key, url);
    return url;
  }
  /** 一张图在查看器里的样子（附件形：name + url）；`source` 跟着走，查看器里「用工具处理」原样带进工具页 */
  const viewerItem = (src, id) => ({id, name: src.name, url: src.url || artUrl(src), mime: 'image/png', source: src});
  /** 结果的源描述：交互演示不落真文件，查看器里用原图（或它的示意图）代替；带上 Space 条目，接着处理时标成来自 Space */
  const resultSource = (r) => ({name: r.name, url: r.source.url || null, width: r.out.width, height: r.out.height, bytes: 0, entry: r.entry ? r.entry.id : null});

  /**
   * 查看器表头「用工具处理 › 某个图片工具」（media-preview-image-chrome.jsx）：把正在看的那张图带进工具页，输入已经选好。
   * `file` 是查看器里的记录：工具页自己的图带着 `source`；Space 条目与会话里的图按条目记的分辨率（没有就用查看器量到的 `size`）。
   */
  function openWith(app, op, file, size) {
    const entry = !file.attachment ? (app.spaceItems || []).find((x) => x.id === file.id) || null : null;
    const src = file.source || (entry ? Object.assign(fromEntry(entry), {url: entry.previewSrc || file.previewSrc || null})
      : {name: file.name, url: file.previewSrc || null, width: size.width, height: size.height, bytes: file.bytes || 0});
    app.openToolWith(op, {params: {src}});
  }

  function Sources({op, srcs, setSrcs, onView}) {
    const app = useApp();
    const input = useRef(null);
    const [space, setSpace] = useState(false);
    const [over, setOver] = useState(false);
    const many = op === 'watermark' || op === 'upscale';
    const take = (files) => Promise.all(Array.from(files || []).filter((f) => /^image\//.test(f.type)).map(readFile))
      .then((list) => { const ok = list.filter(Boolean); if (ok.length) setSrcs(many ? srcs.concat(ok).slice(0, 50) : ok.slice(0, 1)); else app.toast('只收 PNG、JPEG、WebP 图片'); });
    const picker = <input ref={input} type="file" accept={ACCEPT} multiple={many} hidden
      onChange={(e) => { const f = Array.prototype.slice.call(e.target.files || []); e.target.value = ''; take(f); }} />;
    if (!srcs.length) {
      return <section className="vw__sec">
        <div className={cx('vdrop', over && 'is-over')} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); take(e.dataTransfer.files); }}>
          <Ic n="image" className="ic--26 vdrop__ic" />
          <b className="t-title-sm">{many ? '把图片拖进来' : '把一张图片拖进来'}</b>
          <span className="t-detail">PNG、JPEG、WebP。{many ? '可以一次放几张，按同样的设置逐张处理。' : ''}原图不会被改动。</span>
          <Btn variant="secondary" size="s" icon="folder" onClick={() => input.current.click()}>选择图片…</Btn>
        </div>
        {space ? <div className="vw__space">
          <window.ToolSpacePicker tool={op} value={null} onChange={(e) => { setSpace(false); setSrcs(many ? srcs.concat([fromEntry(e)]) : [fromEntry(e)]); }} />
          <BCAction className="viewall" onClick={() => setSpace(false)}>收起</BCAction>
        </div> : <BCAction className="viewall" onClick={() => setSpace(true)}>或者从 Space 里选一张图片…</BCAction>}
        {picker}
      </section>;
    }
    return <section className="vw__sec">
      <div className="ie__srcs">
        {srcs.map((s, i) => (
          <div key={i} className={cx('vsrc', i === 0 && srcs.length > 1 && 'is-first')}>
            <BCAction className="ie__thumb" aria-label={`查看大图：${s.name}`} onClick={() => onView(i)}>
              <img src={s.url || artUrl(s)} alt="" draggable={false} />
            </BCAction>
            <span className="vsrc__txt">
              <b className="t-title-sm t-truncate">{s.name}</b>
              <span className="t-detail-xs">{s.width}×{s.height}{s.entry ? ' · Space' : ''}{i === 0 && srcs.length > 1 ? ' · 在下面的画布上设置' : ''}</span>
            </span>
            <IconBtn icon="close" size="s" tip="移出" onClick={() => setSrcs(srcs.filter((_, j) => j !== i))} />
          </div>
        ))}
      </div>
      <div className="row">
        <Btn variant="quiet" size="s" icon="plus" onClick={() => input.current.click()}>{many ? '再加几张' : '换一张'}</Btn>
        <span className="grow" />
        {srcs.length > 1 ? <span className="t-detail-xs">{srcs.length} 张 · 按同样的设置逐张处理</span> : null}
      </div>
      {picker}
    </section>;
  }

  /* ---------- 选项 ---------- */
  /** 选到的模型要的受管工具：第一个没装好的给下载卡（执行的程序在前、权重包在后，一次装一个）；都装好时不显示 */
  function ToolCard({model}) {
    const app = useApp();
    const s = useStore();
    const name = E.upscaleTools(model).find((t) => s.tools[t] !== 'ready');
    if (!name) return null;
    const t = E.UPSCALE_TOOLS[name];
    const state = s.tools[name];
    const setTool = (v) => { store.tools = Object.assign({}, store.tools, {[name]: v}); };
    const install = () => {
      setTool('installing');
      store.installing = name;
      store.installPct = 0;
      emit();
      clearInterval(store.installTimer);
      store.installTimer = setInterval(() => {
        store.installPct = Math.min(100, store.installPct + 10);
        // 演示挡位「下载失败」：到一半时按校验不过失败
        if (store.installFail && store.installPct >= 50) { clearInterval(store.installTimer); setTool('failed'); store.installFail = false; emit(); return; }
        if (store.installPct >= 100) { clearInterval(store.installTimer); setTool('ready'); app.toast(`${t.name} 已就绪 · ${t.version}`, 'positive'); }
        emit();
      }, 150);
    };
    const stop = () => { clearInterval(store.installTimer); setTool('missing'); emit(); };
    return <section className="vw__sec ie__tool">
      <div className="vw__sechd"><b className="grow">这个模型要用 {t.name}</b><Chip>第一次使用</Chip></div>
      <span className="t-detail">{t.body}BaoCut 下载一份放在自己的工具目录里，不改系统里的东西，以后在设置 › 外部工具里可以删除。</span>
      <dl className="ie__facts t-detail-xs">
        <dt>版本</dt><dd>{t.version}</dd>
        <dt>大小</dt><dd>{t.size}（{t.contents}）</dd>
        <dt>许可</dt><dd>{t.license}</dd>
        <dt>来源</dt><dd className="t-mono t-truncate">{t.source}</dd>
      </dl>
      {state === 'failed' ? <div className="hint hint--warn">下载的文件和记录的 SHA-256 对不上，已经删掉，没有安装。可能是网络中途断了或被替换：再下一次，或在设置 › 外部工具里换下载镜像。</div> : null}
      {state === 'installing'
        ? <div className="row"><span className="t-detail-xs grow">下载并校验中… {s.installPct}%</span><Progress value={s.installPct} thin /><Btn variant="quiet" size="s" onClick={stop}>取消</Btn></div>
        : <div className="row"><Btn variant="accent" size="s" icon="download" disabled={!!s.installing && s.tools[s.installing] === 'installing'} onClick={install}>{state === 'failed' ? '重新下载' : '下载并安装'}</Btn><span className="t-detail-xs">下载后按 SHA-256 校验</span></div>}
    </section>;
  }

  /** 选到的模型是本机模型目录里的（Kandinsky）且没装：下载卡，与生成图片的本机模型同一种（image-gen.jsx LocalCard） */
  function LocalModelCard({model}) {
    const app = useApp();
    const LM = window.BC_LOCALMODELS;
    const id = E.upscaleLocalModel(model);
    const m = id ? window.BC_DATA.setModels.find((x) => x.id === id) : null;
    // 这台 Mac 拿不到 GPU（Model Worker 报 MLX no-metal-device，GitHub issue 148 后续）：装没装都跑不起来，不给下载，指向能用的放大方式
    if (m && LM.needsGpu(m) && LM.noGpuOf(app.prefs)) {
      return <section className="vw__sec ie__tool">
        <div className="vw__sechd"><b className="grow">{m.name} 在这台 Mac 上跑不起来</b><Chip tone="negative">{LM.NO_GPU.chip}</Chip></div>
        <span className="t-detail">它要用 GPU（MLX）跑，BaoCut 现在拿不到这台 Mac 的 GPU。{LM.gpuWhy('upscale')}换 Real-ESRGAN 照样在这台电脑上放大。</span>
        <div className="row">
          <BCAction className="viewall" onClick={() => app.go({r: 'settings', sec: 'upscale'})}>管理本地模型…</BCAction>
        </div>
      </section>;
    }
    if (!id || app.modelInstalled(id)) return null;
    if (!m) return null;
    const size = window.BC_LOCALMODELS.mb(m.size);
    const pct = app.modelDl[id];
    return <section className="vw__sec ie__tool">
      <div className="vw__sechd"><b className="grow">先下载 {m.name} · {size}</b><Chip>第一次使用</Chip></div>
      <span className="t-detail">一步扩散的超分模型，在这台电脑上运行，不联网、不上传图片。下载不占任务队列，装好后这一页的主按钮就能按；放大时与别的本机模型共用同一个重活槽，一次只跑一只。</span>
      <dl className="ie__facts t-detail-xs">
        <dt>大小</dt><dd>{size}（DiT 与 FLUX 的 VAE）</dd>
        <dt>内存</dt><dd>放大时约占 15 GB</dd>
        <dt>许可</dt><dd>{m.license ? m.license.summary : '—'}</dd>
        <dt>来源</dt><dd className="t-mono t-truncate">huggingface.co/{m.repo}</dd>
      </dl>
      <div className="row">
        {pct == null
          ? <Btn variant="accent" size="s" icon="download" onClick={() => (window.withModelLicense ? window.withModelLicense(app, id, () => app.downloadModel(id)) : app.downloadModel(id))}>下载 {size}</Btn>
          : <><span className="t-detail-xs grow">下载并校验中… {Math.round(pct)}%</span><Progress value={pct} thin /></>}
        <BCAction className="viewall" onClick={() => app.go({r: 'settings', sec: 'upscale'})}>管理本地模型…</BCAction>
      </div>
    </section>;
  }

  /** 放大选项下面那句：按引擎说这一次怎么放大 */
  function upscaleNote(f, size) {
    const m = E.upscaleModel(f.model);
    if (m.engine === 'lanczos') return 'ffmpeg 按 Lanczos 插值放大：不补细节，只比直接拉伸平滑。';
    if (m.engine === 'kandinsky') {
      const how = f.scale === 1 ? '原尺寸：不放大，只按原图重建细节、去掉压缩痕迹。'
        : E.needsResize(f.model, f.scale) ? `这个模型原生是 1、2、4 倍：先放大 4 倍，再缩到 ${f.scale} 倍（Lanczos）。` : '模型原生就是这个倍数。';
      return `${how}超分是对细节的估计：创意越高，文字、人脸和小图标越可能和原图不一样。`;
    }
    if (m.engine === 'generative') return `整张图交给图像模型，按它能出的尺寸里最接近的一档重画，再缩到${size ? ` ${size.width}×${size.height}` : '目标尺寸'}。文字、人脸和小细节可能和原图不一样。`;
    const peak = E.peakScale(f.model, f.scale);
    return `${E.needsResize(f.model, f.scale) ? `这套权重原生是 ${peak} 倍：先放大 ${peak} 倍，再缩到 ${f.scale} 倍（Lanczos），细节比直接拉伸多。` : '模型原生就是这个倍数。'}超分是对细节的估计：文字和界面截图可能被「画」出不存在的笔画。`;
  }

  /** Kandinsky 这一批要算几块、大概多久；有没有能用的显卡差二十多倍，没有时如实说 */
  function SrEstimate({f, srcs}) {
    const s = useStore();
    if (!srcs.length) return null;
    const est = E.srEstimate(srcs, f.scale, s.device);
    const per = s.device === 'cpu' ? '这台电脑没有能用的显卡，用 CPU 算，每块约 2 分钟' : '每块约 5 秒（Apple 芯片或 NVIDIA 显卡）';
    return <>
      <span className="t-detail-xs vw__indent">要算 {est.tiles} 块（每块 1024²），{per}，{srcs.length > 1 ? `${srcs.length} 张合计` : '这张'}{est.text}。</span>
      {s.device === 'cpu' && est.tiles > 4 ? <div className="hint hint--warn">用 CPU 放大这么大的图要很久：可以先缩小原图，或换 Real-ESRGAN。</div> : null}
    </>;
  }

  function UpscaleOptions({f, set, src, srcs, models}) {
    const R = window.RSP;
    const m = E.upscaleModel(f.model);
    const size = src ? E.upscaleSize(src, f.scale, f.model) : null;
    const license = E.licenseNote(f.model);
    const model = models.find((x) => x.id === f.engine) || {};
    return <>
      <section className="vw__sec">
        <div className="vw__sechd"><span className="t-section grow">用哪个模型</span></div>
        <R.Picker aria-label="放大模型" selectedKey={f.model} onSelectionChange={(k) => set({model: String(k), scale: E.fitScale(String(k), f.scale)})} menuWidth={360}>
          {E.UPSCALE_GROUPS.map((g) => <R.PickerSection key={g.k}><R.Header>{g.name}</R.Header>
            {E.UPSCALE_MODELS.filter((x) => x.group === g.k).map((x) => <R.PickerItem key={x.k} id={x.k} textValue={x.name}>
              <R.Text slot="label">{x.name}</R.Text>
              <R.Text slot="description">{[x.sub, E.licenseTag(x.k)].filter(Boolean).join(' · ')}</R.Text>
            </R.PickerItem>)}
          </R.PickerSection>)}
        </R.Picker>
        <span className="t-detail-xs">{m.sub}{m.weights ? <> · <span className="t-mono">{m.weights}</span></> : null}</span>
        {license ? <div className="hint hint--warn">{license}</div> : null}
        <div className="vw__row">
          <span className="vw__lab">倍数</span>
          <Segmented size="s" value={String(f.scale)} onChange={(k) => set({scale: Number(k)})} items={E.scalesOf(f.model).map((k) => ({k: String(k), label: E.scaleLabel(k)}))} />
          {size ? <span className="t-detail-xs">{size.width}×{size.height}</span> : null}
        </div>
        {m.creativity ? <div className="vw__row">
          <span className="vw__lab">创意</span>
          <Slider className="ie__creativity" value={f.creativity} min={E.CREATIVITY.min} max={E.CREATIVITY.max} step={1}
            onChange={(v) => set({creativity: v})} aria-label="创意" />
          <span className="t-detail-xs">{E.creativityLabel(f.creativity)}</span>
        </div> : null}
        {m.creativity ? <span className="t-detail-xs vw__indent">低档贴着原图只去糊、去噪；高档敢补出原图里看不清的纹理。缺省 4。</span> : null}
        {m.denoise ? <div className="vw__row">
          <span className="vw__lab">去噪</span>
          <Segmented size="s" value={String(f.denoise)} onChange={(k) => set({denoise: Number(k)})} items={E.DENOISE.map((d) => ({k: String(d.k), label: d.label}))} />
        </div> : null}
        {m.denoise ? <span className="t-detail-xs vw__indent">去噪顺带抹掉 JPEG 色块；级别越高越干净，也越容易把细节一起抹平。</span> : null}
        <span className="t-detail-xs vw__indent">{upscaleNote(f, size)}</span>
        {m.engine === 'kandinsky' ? <SrEstimate f={f} srcs={srcs} /> : null}
      </section>
      {m.engine === 'generative' ? <>
        <window.ToolModelRow label="用哪个图像模型" models={models} value={f.engine} onChange={(engine) => set({engine})} settings={{r: 'models', sec: 'image'}}>
          <span className="t-detail-xs">只列收参考图、能指定尺寸的模型。{model.local ? '本机模型在这台电脑上运行，不上传。' : '云端模型会收到整张图，按服务商的价格计费，服务商可能留副本。'}</span>
        </window.ToolModelRow>
        <section className="vw__sec">
          <div className="vw__sechd"><span className="t-section grow">补充说明</span><span className="t-detail-xs">可以不写</span></div>
          <Field area value={f.prompt} onChange={(e) => set({prompt: e.target.value})} aria-label="补充说明"
            placeholder="例如：这是一张水彩画，保留纸张纹理；画面里的文字保持原样" />
        </section>
      </> : null}
    </>;
  }

  /** 收参考图、按像素给尺寸的图像模型（AI 重画用）；Codex 不收尺寸，不在里面 */
  function upscaleModels(engines) {
    return engines.filter((e) => e.family !== 'agent').flatMap((e) => e.models.filter((m) => m.caps.refs > 0 && m.caps.sizes !== 'fixed').map((m) => ({
      id: m.id, label: e.family === 'local' ? e.name : `${e.name} · ${m.model}`, local: e.family === 'local', ok: e.ready, why: e.noGpu ? e.why : null})));
  }

  /** 能改图的图像模型（生成图片里 `caps.edit` 的那几只），给 ToolModelRow 用 */
  function editModels(engines) {
    return engines.filter((e) => e.family !== 'agent').flatMap((e) => e.models.filter((m) => m.caps.edit).map((m) => ({
      id: m.id, label: e.family === 'local' ? e.name : `${e.name} · ${m.model}`, local: e.family === 'local', ok: e.ready, why: e.noGpu ? e.why : null})));
  }

  function MethodOptions({op, f, set, models}) {
    const o = E.opById(op);
    return <>
      {o.methods.length > 1 ? <section className="vw__sec">
        <div className="vw__sechd"><span className="t-section grow">怎么补</span></div>
        <BCChoiceGroup className="vw__cards" value={f.method} onChange={(method) => set({method})} aria-label="补法">
          {o.methods.map((k) => <BCAction key={k} type="button" choiceKey={k} className={cx('vcard', f.method === k && 'is-on')}>
            <b>{E.METHODS[k].name}</b><span>{E.METHODS[k].sub}</span>
          </BCAction>)}
        </BCChoiceGroup>
      </section> : null}
      {op === 'repaint' || op === 'expand' ? <section className="vw__sec">
        <div className="vw__sechd"><span className="t-section grow">{op === 'repaint' ? '改成什么' : '新增的部分画什么'}</span>
          {op === 'expand' ? <span className="t-detail-xs">可以不写</span> : null}</div>
        <Field area value={f.prompt} onChange={(e) => set({prompt: e.target.value})} aria-label={op === 'repaint' ? '改成什么' : '新增的部分画什么'}
          placeholder={op === 'repaint' ? '例如：换成一只趴着的橘猫；把天空改成黄昏' : '不写时接着原图的场景往外画；也可以写「左边加一扇窗」'} />
      </section> : null}
      {f.method === 'model' ? <window.ToolModelRow label="用哪个图像模型" models={models} value={f.engine} onChange={(engine) => set({engine})}
        settings={{r: 'models', sec: 'image'}}>
        <span className="t-detail-xs">{op === 'expand'
          ? '把原图放进新画布、新增的部分交给模型画，原图那一块原样贴回。'
          : '只把选区周围的一块送去修补，回来后只贴回选区，选区之外的像素保持原样。'}
          {(models.find((m) => m.id === f.engine) || {}).local ? '本机模型在这台电脑上运行，不上传。' : '云端模型会收到这一块画面，服务商可能留副本。'}</span>
      </window.ToolModelRow> : null}
    </>;
  }

  function ExpandOptions({f, set, src}) {
    const plan = src ? E.expandPlan(src, f) : null;
    const m = f.margins;
    return <section className="vw__sec">
      <div className="vw__sechd"><span className="t-section grow">扩到多大</span></div>
      <div className="vw__chips">
        {E.RATIOS.map((r) => <Chip key={r.k} pill on={f.ratio === r.k} onClick={() => set({ratio: r.k})}>{r.label}</Chip>)}
      </div>
      {f.ratio === 'free' ? <div className="ie__margins">
        {[['left', '左'], ['right', '右'], ['top', '上'], ['bottom', '下']].map(([k, label]) => (
          <span key={k} className="vw__row"><span className="vw__lab">{label}边</span>
            <NumField value={m[k]} onChange={(v) => set({margins: Object.assign({}, m, {[k]: v})})} min={0} max={100} step={5} digits={0} unit="%" label={`${label}边扩多少`} /></span>
        ))}
      </div> : <div className="vw__row">
        <span className="vw__lab">原图放在</span>
        <window.RSP.RadioGroup aria-label="原图放在哪" value={f.anchor} onChange={(a) => set({anchor: a})} UNSAFE_className="ie__anchors">
          {E.ANCHORS.map((a) => <window.RSP.Radio key={a} value={a} aria-label={E.ANCHOR_LABEL[a]} />)}
        </window.RSP.RadioGroup>
        <span className="t-detail-xs">只往缺的方向加，不裁原图</span>
      </div>}
      {plan && plan.staged ? <div className="hint hint--warn">一边扩出超过原图一倍：建筑线条、地平线容易接不上。可以先扩一半，看了结果再扩一次。</div> : null}
    </section>;
  }

  /* ---------- 任务队列 ---------- */
  function JobCard({r, onView}) {
    const app = useApp();
    const o = E.opById(r.form.op);
    const state = {done: '刚刚', running: r.phase || '进行中', queued: '排队中', canceled: '已取消', error: '失败'}[r.status];
    return <div className={cx('vrec', r.status === 'running' && 'is-running', r.status === 'error' && 'is-bad', r.status === 'canceled' && 'is-off')}>
      <div className="vrec__hd">
        <Ic n="image" className="ic--16 vrec__ic" />
        <b className="t-title-sm t-truncate grow">{r.name}</b>
        <span className="t-detail-xs">{state}</span>
      </div>
      <span className="t-detail-xs">{o.name} · {E.jobMeta(r)}{r.engine ? ` · ${r.engine}` : ''}</span>
      {r.status === 'running' ? <div className="vrec__busy">
        <div className="row"><span className="t-detail-xs grow">{r.pct}%</span><Btn variant="quiet" size="s" onClick={() => cancel(app, r)}>取消</Btn></div>
        <Progress value={r.pct} thin />
      </div> : null}
      {r.status === 'queued' ? <div className="row"><span className="t-detail-xs grow">本机一次跑一条</span><Btn variant="quiet" size="s" onClick={() => cancel(app, r)}>取消</Btn></div> : null}
      {r.status === 'done' && r.entry ? <BCAction className="ie__result" aria-label={`查看大图：${r.name}`} onClick={() => onView(r.id)}
        style={{aspectRatio: `${r.out.width} / ${r.out.height}`}}>
        <img src={r.source.url || artUrl(resultSource(r))} alt="" draggable={false} />
      </BCAction> : null}
      {r.status === 'done' && r.entry ? <window.ToolOutputRow entry={r.entry} fromTool={r.form.op} compact /> : null}
      {r.status === 'error' ? <div className="vfail">
        <b className="t-title-sm">{r.fail.title}</b>
        <span className="t-detail">{r.fail.line}</span>
        <code className="vfail__ev t-mono">{r.fail.evidence}</code>
        <div className="vrec__acts">
          <Btn variant="accent" size="s" icon="refresh" onClick={() => { patch(r.id, {status: 'queued', pct: 0, fail: null}); pump(app); }}>再试一次</Btn>
          {(r.form.op === 'upscale' ? E.upscaleModel(r.form.model).engine === 'generative' : r.form.method === 'model') ? <Btn variant="secondary" size="s"
            onClick={() => app.go({r: 'tools', id: r.form.op})}>换个模型</Btn> : null}
          <span className="t-detail-xs t-mono">{r.fail.code}</span>
        </div>
      </div> : null}
    </div>;
  }
  function JobList({onView}) {
    const s = useStore();
    const busy = s.list.filter((r) => r.status === 'running' || r.status === 'queued').length;
    // 点一张结果看大图：做完的几张一起进查看器，可以左右切换
    const view = (id) => {
      const done = s.list.filter((r) => r.status === 'done' && r.entry);
      onView(done.map((r) => viewerItem(resultSource(r), r.entry.id)), done.findIndex((r) => r.id === id));
    };
    return <aside className="vw__side">
      <div className="vw__sidehd">
        <span className="t-title-sm grow">任务队列</span>
        {busy ? <Chip tone="accent">{busy} 条进行中</Chip> : <span className="t-detail-xs">{s.list.length} 条</span>}
      </div>
      {s.list.length ? s.list.map((r) => <JobCard key={r.id} r={r} onView={view} />)
        : <Empty icon="tasks" title="还没有处理过">选好图片、按下按钮，进度会出现在这里。</Empty>}
      <div className="t-detail-xs vw__sidefoot">每张结果是保存位置里的一个 PNG、Space 里的一个图片条目，原图不动；重名时加序号。五个图片工具共用一条队列，本机一次跑一条。交互演示不落真文件。</div>
    </aside>;
  }

  /** 任务卡上的执行者：受管工具是它的程序（Upscayl 的权重由 Real-ESRGAN 跑），Kandinsky 是本机模型，插值是 ffmpeg */
  const upscaleEngine = (model) => { const m = E.upscaleModel(model); return m.tool ? E.UPSCALE_TOOLS[m.tool].name : m.engine === 'kandinsky' ? '本机模型' : 'ffmpeg'; };

  /* ---------- 页面 ---------- */
  function ImageEditPage({op}) {
    const app = useApp();
    const s = useStore();
    const o = E.opById(op);
    const save = window.BC_TOOL_FRAME.useSaveDir();
    const engines = window.useImageEngines(app);
    const models = op === 'upscale' ? upscaleModels(engines) : editModels(engines);
    const [srcs, setSrcsState] = useState(store.drafts.srcs);
    const noGpu = window.BC_LOCALMODELS.noGpuOf(app.prefs);
    const [f, setF] = useState(() => store.drafts.forms[op] || E.blank(op, models.some((m) => m.ok), !noGpu && app.modelInstalled(E.upscaleLocalModel('kandinsky'))));
    const [sel, setSelState] = useState(() => store.drafts.sels[op] || {strokes: [], boxes: []});
    const [tried, setTried] = useState(false);
    // 正在看大图的一组图与从哪一张看起；查看器是会话里同一个全窗口图片查看器（media-preview-attachment.jsx）
    const [viewing, setViewing] = useState(null);
    const viewSources = (i) => setViewing({items: mine.map((x, j) => viewerItem(x, `ie-src:${j}:${x.name}`)), index: i});
    const goRef = useRef(null);
    const set = (p) => setF((cur) => { const next = Object.assign({}, cur, p); store.drafts.forms[op] = next; return next; });
    // 单张的工具（去除、重绘、扩图）只取第一张；从批量工具切过来时多出来的留在草稿里，切回去还在
    const mine = E.opById(op).batch ? srcs : srcs.slice(0, 1);
    const setSrcs = (list) => { store.drafts.srcs = list; setSrcsState(list); setSelState({strokes: [], boxes: []}); store.drafts.sels[op] = null; };
    const setSel = (next) => { store.drafts.sels[op] = next; setSelState(next); };
    // 模型缺省取第一只就绪的
    useEffect(() => { if (!f.engine || !models.some((m) => m.id === f.engine)) { const m = models.find((x) => x.ok) || models[0]; if (m) set({engine: m.id}); } }, [models.length]);
    // 预设：任务记录的「再做一次」带表单与原图；查看器的「用工具处理」只带原图（`params.src`）；Space 的「用工具处理…」带条目
    window.BC_TOOL_FRAME.useToolPreset(op, (p) => {
      if (p.params && p.params.form) setF(Object.assign(E.blank(op), p.params.form));
      if (p.params && p.params.src) setSrcs([p.params.src]);
      else if (p.entry) setSrcs([fromEntry(p.entry)]);
      if (p.retryOf) app.toast(`上次没做完：${p.retryOf.error || '失败'}。设置已带回来，改一下再试。`);
    });
    const model = models.find((m) => m.id === f.engine) || null;
    const generative = op === 'upscale' && E.upscaleModel(f.model).engine === 'generative';
    const usesModel = op === 'upscale' ? generative : f.method === 'model';
    const localId = op === 'upscale' ? E.upscaleLocalModel(f.model) : null;
    const localRow = localId ? window.BC_DATA.setModels.find((x) => x.id === localId) : null;
    const ctx = {tools: s.tools, taken: (app.spaceItems || []).map((x) => x.name), installed: app.modelInstalled, device: s.device, noGpu,
      localSize: localRow ? window.BC_LOCALMODELS.mb(localRow.size) : null,
      modelReason: usesModel ? window.BC_TOOL_FRAME.modelReason(models, f.engine, op === 'upscale' ? '收参考图的图像模型' : '能改图的图像模型') : null};
    const status = E.statusLine(f, mine, sel, ctx, tried);
    const errs = E.problems(f, mine, sel, ctx);
    const go = () => {
      setTried(true);
      if (errs.length) { app.toast(errs[0]); return; }
      enqueue(app, f, mine, sel, save.dir, usesModel ? (model ? model.label : null) : op === 'upscale' ? upscaleEngine(f.model) : null);
      setTried(false);
    };
    goRef.current = go;
    useEffect(() => {
      const key = (ev) => { if ((ev.metaKey || ev.ctrlKey) && ev.key === 'Enter') { ev.preventDefault(); goRef.current(); } };
      window.addEventListener('keydown', key);
      return () => window.removeEventListener('keydown', key);
    }, []);
    const local = !usesModel ? op === 'upscale' || f.method === 'fill' : !!(model && model.local);
    const chip = local ? '在这台电脑上处理 · 不上传'
      : !model ? '要选一个图像模型'
      : generative || (mine[0] && E.sendsWhole(op, sel, mine[0])) ? '整张图会发给云端模型' : '选区附近的一块会发给云端模型';
    const bar = <>
      <span className={cx('t-detail pagenav__note', status.bad && 'vw__err')} title={status.text}>{status.text}</span>
      <span className="t-detail-xs t-mono pagenav__hint">⌘↵</span>
      <Btn variant="accent" icon="image" onClick={go}>{o.verb}</Btn>
    </>;
    return (
      <window.Page wide title={o.name} bar={bar} actions={<Chip icon={local ? 'lock' : 'web'}>{chip}</Chip>}>
        <div className="vw">
          <div className="vw__main">
            <span className="t-detail ie__lede">{o.desc}。</span>
            {op === 'upscale' ? <ToolCard model={f.model} /> : null}
            {op === 'upscale' ? <LocalModelCard model={f.model} /> : null}
            <Sources op={op} srcs={mine} setSrcs={setSrcs} onView={viewSources} />
            {mine[0] ? <section className="vw__sec"><window.ImageEditCanvas op={op} src={mine[0]} sel={sel} setSel={setSel} form={f} set={set} others={mine.slice(1)}
              onView={() => viewSources(0)} /></section> : null}
            {op === 'upscale' ? <UpscaleOptions f={f} set={set} src={mine[0]} srcs={mine} models={models} /> : null}
            {op === 'expand' ? <ExpandOptions f={f} set={set} src={mine[0]} /> : null}
            {op !== 'upscale' ? <MethodOptions op={op} f={f} set={set} models={models} /> : null}
            <window.ToolSaveDirRow save={save} note="每张结果是保存位置里的一个 PNG、Space 里的一个图片条目；原图不动，重名时加序号。" />
            <BCDisclosure className="import-demo" title={<> 原型演示场景 </>}>
              <div className="vdemo">
                {Object.keys(E.UPSCALE_TOOLS).map((name) => <label key={name}>
                  {E.UPSCALE_TOOLS[name].name}
                  <BCSelect aria-label={`${E.UPSCALE_TOOLS[name].name} 演示状态`} value={s.tools[name] === 'ready' ? 'ready' : 'missing'}
                    onChange={(e) => { store.tools = Object.assign({}, store.tools, {[name]: e.target.value}); emit(); }}>
                    <option value="missing">还没下载</option>
                    <option value="ready">已就绪 · {E.UPSCALE_TOOLS[name].version}</option>
                  </BCSelect>
                </label>)}
                <label>
                  Kandinsky 权重
                  <BCSelect aria-label="Kandinsky 权重演示状态" value={app.modelInstalled('kandinsky-image-sr-2.0') ? 'ready' : 'missing'}
                    onChange={(e) => app.setModelInstalled('kandinsky-image-sr-2.0', e.target.value === 'ready')}>
                    <option value="missing">还没下载</option>
                    <option value="ready">已下载</option>
                  </BCSelect>
                </label>
                <label>
                  这台电脑
                  <BCSelect aria-label="显卡演示状态" value={s.device} onChange={(e) => { store.device = e.target.value; emit(); }}>
                    <option value="gpu">有能用的显卡</option>
                    <option value="cpu">只有 CPU</option>
                  </BCSelect>
                </label>
                <label>
                  下载外部工具
                  <BCSelect aria-label="下载演示挡位" value={s.installFail ? 'fail' : 'ok'} onChange={(e) => { store.installFail = e.target.value === 'fail'; emit(); }}>
                    <option value="ok">校验通过</option>
                    <option value="fail">校验不过</option>
                  </BCSelect>
                </label>
                <label>
                  下一条的结果
                  <BCSelect aria-label="运行结果演示挡位" value={s.outcome} onChange={(e) => { store.outcome = e.target.value; emit(); }}>
                    <option value="ok">成功</option>
                    <option value="fail">失败</option>
                  </BCSelect>
                </label>
              </div>
            </BCDisclosure>
          </div>
          <JobList onView={(items, index) => setViewing({items, index})} />
        </div>
        {viewing && window.MediaAttachmentPreview ? <window.MediaAttachmentPreview item={viewing.items[viewing.index] || viewing.items[0]} items={viewing.items}
          onClose={() => setViewing(null)} /> : null}
      </window.Page>
    );
  }

  Object.assign(window, {ImageEditPage, BC_IMAGE_EDIT_QUEUE: {store, openWith}});
})();
