/* 设置 › 本地模型的纯模型 —— §17.3（2026-09-13 分类重排）。
   依赖图照 `core/crates/bcut-models/src/catalog.rs`：模型声明自己要哪些组件（`uses`），
   组件是否算「公共」不手写，按**同一分类里有几只模型声明它**算——两只及以上放到分类顶部的
   「公共组件」，只有一只用的跟着那只模型的依赖子行走。安装位是一张表 `on`：模型 id 表示
   权重在盘上，组件 id 表示组件在盘上；共享组件只在最后一个装着的使用者删除时一起回收
   （`ModelCatalog::remove` / `removal_preview` 同一条规则）。不碰 React、不碰 DOM。 */
(function () {
  const CATS = [
    {k: 'asr', title: '语音识别', desc: '转录、重新转录与说话人区分用。'},
    {k: 'tts', title: '语音合成', desc: '「生成语音」「克隆声音」「翻译配音」用。装好后点「试听」，选好音色和内容再生成。'},
    {k: 'sep', title: '音源分离', desc: '翻译配音分离背景声时用，也能单独把人声与伴奏拆开。'},
    {k: 'vision', title: '画面理解', desc: '「智能裁剪」用：认出画面里的人、判断谁在说、找到白板和屏幕上的内容。按场景只装需要的那几个。'},
    /* 图像生成（2026-09-25 图像生成设计稿 §2.3）：与「画面理解」严格分开——那是看图，这是出图 */
    {k: 'image', title: '图像生成', desc: '图片 Tab 的「AI 生成」、工具 › 生成图片、bcut image 用：在这台电脑上出图，不联网。Qwen-Image-2.1 支持 Apple Silicon 与 Windows/Linux x64。NVIDIA 加速需 CUDA 运行时，CPU 生成较慢。'},
    /* 图片放大（2026-11-28）：工具 › 放大图片里的本机模型；Real-ESRGAN、waifu2x 是外部工具，不在这里 */
    {k: 'upscale', title: '图片放大', desc: '工具 › 放大图片选「Kandinsky ImageSR」时用：在这台电脑上把图片放大或修画质，不联网。Apple Silicon 上跑得快；Windows/Linux 上 NVIDIA 加速需 CUDA 运行时，CPU 每块 1024² 要两分钟左右。Real-ESRGAN、waifu2x 在工具页第一次用时另外下载。'},
    /* 音乐生成（2026-10-11 YuE2 技术方案）：工具 › 生成音乐、编辑器 AI 工具「生成配乐」、Agent 做视频时配乐都用它 */
    {k: 'music', title: '音乐生成', desc: '工具 › 生成音乐、编辑器里的「生成配乐」与 Agent 配乐都在这台电脑上运行。只需下载模型，应用已内置 audio.cpp 引擎。'},
  ];
  const catOf = (m) => m.cat || 'asr';
  const visionDefaultName = (m) => ({'vision-person': 'YuNet 2023mar', 'vision-speaker': 'LR-ASD',
    'vision-content': 'PP-OCRv5 server det'}[m.id] || m.name);
  /* 语音合成、图像生成与音乐生成没有出厂默认（architecture-design §6.2）：默认菜单没有「自动选择」，
     没设默认时新建任务要手动选模型。语音识别与音源分离保留「自动选择」。 */
  const FACTORY_DEFAULT = {asr: true, sep: true};
  const hasAuto = (cat) => !!FACTORY_DEFAULT[cat];
  /* 没有「默认模型」一行的类：图片放大在工具页的模型菜单里按名字选，不按默认挑 */
  const NO_DEFAULT = {upscale: true};
  const noDefault = (cat) => !!NO_DEFAULT[cat];
  const DEFAULT_DESC = {
    asr: '新建视频时预选它，命令行转录也用它。',
    tts: '新建合成任务时预选它；没有默认时要手动选模型，手动选择优先。',
    sep: '未指定模型时，命令行音源分离使用它。',
    image: '工具页、编辑器、命令行与 Agent 不指定模型时用它；手动选择优先。',
    music: '生成音乐、生成配乐时预选它；没有默认时要手动选模型，手动选择优先。',
  };
  /* 云端默认（API 提供方的模型）只有语音合成与图像生成有；其余类只有本地默认。 */
  const CLOUD_CATS = {tts: true, image: true};
  /** 默认模型行的显示状态。`local` 是存着的本地默认 id，`cloud` 是云端默认的显示名（API 提供方 · 模型，没有则空），
   *  `choices` 是能选的已装本地模型。没有出厂默认的类：默认是云端时如实显示它、菜单不勾本地项；
   *  存着的本地默认已不在可选里（删了或缺组件）按未设置算；什么都没有显示「未设置」。 */
  /*  `opts.blocked`：存着的本地默认是这台 Mac 跑不了的那只（`gpuBlocked`）时传它：照样勾着、名字后面写明用不了，存着的不清；
   *  `opts.noGpu`：这台 Mac 拿不到 GPU。有「自动选择」的类此时一只能跑的本机模型都没有，就在「自动选择」后面说出来。 */
  function defaultView(cat, local, cloud, choices, opts) {
    const auto = hasAuto(cat);
    const hit = (choices || []).find((m) => m.id === local) || null;
    const cloudName = CLOUD_CATS[cat] && cloud ? cloud : '';
    const blocked = opts && opts.blocked && opts.blocked.id === local ? opts.blocked : null;
    if (cloudName) return {auto, label: cloudName, checked: null, cloud: true};
    if (blocked) return {auto, label: blocked.name + NO_GPU.suffix, checked: local, cloud: false, blocked: true};
    if (auto) {
      const none = !local && opts && opts.noGpu && !(choices || []).length;
      return {auto, label: hit ? hit.name : local || (none ? NO_GPU.autoNone : '自动选择'), checked: local || null, cloud: false};
    }
    return {auto, label: hit ? hit.name : '未设置', checked: hit ? hit.id : null, cloud: false};
  }
  const defaultChoices = (models, comps, on, cat) => models.filter((m) =>
    cat !== 'vision' && catOf(m) === cat && !m.pack && m.supported !== false && ready(m, comps, on));
  const mb = (n) => (n >= 1024 ? (n / 1024).toFixed(1) + ' GB' : (Math.round(n * 10) / 10) + ' MB');

  /* 这台 Mac 的 GPU 用不了（GitHub issue 148 的后续，2026-12-04 原型，待用户确认后再改产品）：Model Worker 握手时报 mlx、coreml
     两种后端 `available: false, reason: 'no-metal-device'`——BaoCut 跑在没有显卡加速的虚拟机里，或是由带沙盒限制的程序启动的。
     Mac 版这两种后端只在 GPU 上跑、没有 CPU 兜底，所以它们的模型在这台 Mac 上标成不支持（`supported: false`，
     产品里是模型包的 error · unsupported），沿用不支持的那条路：不进默认菜单的可选项、不被自动选择、不借它补齐公共组件。
     装好的不删、存着的默认不清，GPU 能用了就照旧。`backend` 是 Apple Silicon 上跑它的后端（data.js）。
     audio.cpp（语音合成、音乐）不走 Model Worker，拿不到 GPU 时怎样还没核实，这里不动。 */
  const GPU_BACKENDS = {mlx: 'MLX', coreml: 'Core ML'};
  const needsGpu = (m) => !!(m && GPU_BACKENDS[m.backend]);
  /** 原型开关「这台 Mac 的 GPU」（settings-models-dir.jsx 的 ENV_TWEAKS · gpuDemo）：'none' = Model Worker 报 no-metal-device */
  const noGpuOf = (prefs) => !!(prefs && prefs.gpuDemo === 'none');
  /** 拿不到 GPU 时，要 GPU 的模型标成不支持（`why: 'no-gpu'`）；拿得到时原样返回同一张表 */
  const withGpu = (models, noGpu) => (noGpu
    ? (models || []).map((m) => (needsGpu(m) ? Object.assign({}, m, {supported: false, why: 'no-gpu'}) : m)) : models);
  const gpuBlocked = (m) => !!(m && m.why === 'no-gpu');
  const NO_GPU = {
    chip: '这台 Mac 用不了',
    line: (m) => `要用 GPU（${GPU_BACKENDS[m.backend]}）跑，这台 Mac 现在拿不到`,
    pick: '这台 Mac 的 GPU 用不了',
    suffix: '（这台 Mac 用不了）',
    autoNone: '自动选择 · 现在没有能跑的本机模型',
    autoSub: '按这台电脑与任务挑；这台 Mac 的 GPU 用不了，不会选上要 GPU 的本机模型',
    title: 'BaoCut 用不了这台 Mac 的 GPU',
    why: '常见原因：BaoCut 跑在没有显卡加速的虚拟机里，或者是由带沙盒限制的程序启动的。直接从「应用程序」文件夹打开 BaoCut 再试；在虚拟机里时，改用 API 提供方的模型。',
    /* 只有本机模型的类（图片放大、音源分离……）：没有 API 提供方可换，不提「改用 API 提供方的模型」 */
    whyLocal: '常见原因：BaoCut 跑在没有显卡加速的虚拟机里，或者是由带沙盒限制的程序启动的。直接从「应用程序」文件夹打开 BaoCut 再试。',
    recheck: '重新检测',
    stillNone: '还是拿不到 GPU',
  };
  /* 有 API 提供方的类（语音识别、语音合成、文本生成、图像生成）；其余类只有本机模型 */
  const PROVIDER_CATS = {asr: true, tts: true, llm: true, image: true};
  const hasProviders = (cat) => !!PROVIDER_CATS[cat];
  /** 拿不到 GPU 的常见原因与怎么办：有 API 提供方的类才说改用它们 */
  const gpuWhy = (cat) => (hasProviders(cat) ? NO_GPU.why : NO_GPU.whyLocal);
  /** 分类顶部那张说明：这一类有拿不到 GPU 跑不了的模型时才有，否则 null */
  function noGpuNotice(models, cat) {
    const hit = (models || []).filter((m) => catOf(m) === cat && gpuBlocked(m));
    if (!hit.length) return null;
    const kinds = hit.map((m) => GPU_BACKENDS[m.backend]).filter((x, i, a) => a.indexOf(x) === i);
    return {
      title: NO_GPU.title,
      body: `这一类的 ${kinds.join('、')} 模型要用 GPU（Metal）跑，现在跑不起来，也不会被自动选上。装好的不删，GPU 能用了就照旧。`,
      why: gpuWhy(cat),
      count: hit.length,
    };
  }

  const compMap = (comps) => {
    const map = {};
    (comps || []).forEach((c) => { map[c.id] = c; });
    return map;
  };
  /** 声明了这个组件的模型（不看装没装），按目录顺序 */
  const usersOf = (compId, models) => (models || []).filter((m) => (m.uses || []).indexOf(compId) >= 0);

  /** 一个分类的版面：顶部公共组件 + 模型行（每行带自己独用的组件）。
   *  公共与否只看目录，不看安装态——删掉一只模型不会让组件从顶部跳进某一行。 */
  function layout(models, comps, cat) {
    const list = (models || []).filter((m) => catOf(m) === cat);
    const cmap = compMap(comps);
    // 顺序按组件目录，不按哪只模型先出场
    const shared = (comps || []).filter((c) => usersOf(c.id, list).length >= 2);
    const sharedIds = shared.map((c) => c.id);
    return {
      shared,
      rows: list.map((m) => ({
        m,
        own: (m.uses || []).filter((id) => sharedIds.indexOf(id) < 0 && cmap[id]).map((id) => cmap[id]),
        common: (m.uses || []).filter((id) => sharedIds.indexOf(id) >= 0),
      })),
    };
  }

  /** Installed weights stay in the installed group even when a dependency needs repair. */
  function catalog(models, comps, on, cat) {
    const lay = layout(models, comps, cat);
    return {
      groups: [
        {id: 'installed', label: '已安装', rows: lay.rows.filter(({m}) => on[m.id])},
        {id: 'available', label: '可下载', rows: lay.rows.filter(({m}) => !on[m.id])},
      ],
      repair: lay.shared.filter((c) => !on[c.id] && lay.rows.some(({m}) => on[m.id] && (m.uses || []).includes(c.id))),
    };
  }

  /** 这只模型要用上还缺什么：[{id, name, size, weights?}]，权重在前 */
  function missing(m, comps, on) {
    const cmap = compMap(comps);
    const out = [];
    if (!on[m.id]) out.push({id: m.id, name: '模型权重', size: m.size, weights: true});
    (m.uses || []).forEach((id) => { if (!on[id] && cmap[id]) out.push(cmap[id]); });
    return out;
  }
  /** 能用：只缺可选组件（`optional`，如 YuE2 的纯音乐适配器）也算——缺它照常可用，补上之后才有它带来的那部分；
   *  只对这只模型可选的写在它的 `optionalUses`（Kokoro 的 eSpeak NG） */
  const ready = (m, comps, on) => missing(m, comps, on).every((x) => x.optional || (m.optionalUses || []).includes(x.id));
  /** 半装：权重在、组件缺（可选的也算）——可修复状态，行上挂芯片、自动展开 */
  const half = (m, comps, on) => !!on[m.id] && missing(m, comps, on).length > 0;
  const needSize = (m, comps, on) => missing(m, comps, on).reduce((n, x) => n + x.size, 0);

  /** 盘上合计：装着的权重 + 装着的组件（共享组件只算一次）。传 cat 只算那一类用得到的。 */
  function disk(models, comps, on, cat) {
    const list = (models || []).filter((m) => !cat || catOf(m) === cat);
    const ids = {};
    list.forEach((m) => (m.uses || []).forEach((id) => { ids[id] = true; }));
    return list.reduce((n, m) => n + (on[m.id] ? m.size : 0), 0)
      + (comps || []).reduce((n, c) => n + (ids[c.id] && on[c.id] ? c.size : 0), 0);
  }

  /** 组件行的副题：「3 个模型在用 · 共 4 个需要」；没人装着就写谁会用它 */
  function compUsage(c, models, on) {
    const all = usersOf(c.id, models);
    const live = all.filter((m) => on[m.id]);
    if (!live.length) return `${all.length} 个模型会用到 · 暂无已装`;
    return `${live.length} 个已装模型在用 · 共 ${all.length} 个需要`;
  }

  /** 公共组件那一行右边做什么。组件不单独装：缺的时候「下载」借一只装着权重、用到它的模型去补齐（只补那只模型缺的），
   *  挑缺得最少的那只，一样多按目录顺序；没有装着的模型用它就不给按钮，等装模型时一起下载。
   *  → {kind: 'installed'} | {kind: 'get', target, size}（size 是补齐 target 要下的） | {kind: 'later'} */
  function compAction(c, models, comps, on) {
    if (on[c.id]) return {kind: 'installed'};
    let target = null;
    usersOf(c.id, models).filter((m) => on[m.id] && m.supported !== false).forEach((m) => {
      if (!target || needSize(m, comps, on) < needSize(target, comps, on)) target = m;
    });
    return target ? {kind: 'get', target, size: needSize(target, comps, on)} : {kind: 'later'};
  }

  /** 删除预览：腾出多少、哪些组件跟着走、哪些因为别人在用而保留 */
  function removal(m, models, comps, on) {
    const cmap = compMap(comps);
    const orphaned = [];
    const kept = [];
    (m.uses || []).forEach((id) => {
      if (!on[id] || !cmap[id]) return;
      const others = usersOf(id, models).filter((x) => x.id !== m.id && on[x.id]);
      if (others.length) kept.push({c: cmap[id], by: others});
      else orphaned.push(cmap[id]);
    });
    const weights = on[m.id] ? m.size : 0;
    const extra = orphaned.reduce((n, c) => n + c.size, 0);
    return {weights, orphaned, kept, frees: weights + extra};
  }
  /** 确认框正文 */
  function removalBody(m, models, comps, on) {
    const r = removal(m, models, comps, on);
    const head = `腾出 ${mb(r.frees)}。`;
    const orphan = r.orphaned.length
      ? `其中 ${mb(r.frees - r.weights)} 是 ${r.orphaned.map((c) => c.name).join('、')}——没有别的已装模型还需要。` : '';
    const kept = r.kept.length
      ? `${r.kept.map((k) => k.c.name).join('、')} 还有 ${uniqNames(r.kept).join('、')} 在用，保留。` : '';
    return head + orphan + kept;
  }
  function uniqNames(kept) {
    const names = [];
    kept.forEach((k) => k.by.forEach((x) => { if (names.indexOf(x.name) < 0) names.push(x.name); }));
    return names;
  }

  /** 删掉一只模型后的安装表 */
  function applyRemove(on, m, models, comps) {
    const r = removal(m, models, comps, on);
    const next = Object.assign({}, on, {[m.id]: false});
    r.orphaned.forEach((c) => { next[c.id] = false; });
    return next;
  }
  /** 下载一只模型（只补缺的）后的安装表 */
  function applyInstall(on, m) {
    const next = Object.assign({}, on, {[m.id]: true});
    (m.uses || []).forEach((id) => { next[id] = true; });
    return next;
  }

  /** 一次下载收口后的安装表（store 的 `modelEnd`）：下完了等于装上；有一部分没下成时只记上下好的那几件 */
  function applyEnd(on, m, end) {
    if (!end) return on;
    if (end.ok) return applyInstall(on, m);
    const next = Object.assign({}, on);
    (end.done || []).forEach((id) => { next[id] = true; });
    return next;
  }

  /**
   * 设置页打开时的安装表：演示数据起步，补上 store 里记的下载结局，再按 store 的装没装对齐权重
   * （别处下载 / 删除过的模型以 store 为准）。isLive(id) → 装没装；ends：模型 id → 上次下载的结局。
   */
  function withStore(on, models, isLive, ends) {
    let t = on;
    (models || []).forEach((m) => {
      t = applyEnd(t, m, ends && ends[m.id]);
      const live = isLive(m.id);
      if (live && !t[m.id]) t = applyInstall(t, m);
      if (!live && t[m.id]) t = Object.assign({}, t, {[m.id]: false});
    });
    return t;
  }

  /** 初始安装表：模型行的 `installed` 与组件的 `installed` */
  function initial(models, comps) {
    const on = {};
    (models || []).forEach((m) => { on[m.id] = !!m.installed; });
    (comps || []).forEach((c) => { on[c.id] = !!c.installed; });
    return on;
  }

  /** 详情「许可」那一行列什么：权重的许可，再加上组件里要署名（CC-BY）或与权重许可不同的，每件一条。
      组件按 `uses` 全看（公共组件也算，MOSS 的声纹嵌入就在公共组件里）；都没有许可时空表，这一行不画。 */
  function licenseLines(m, comps) {
    const cmap = compMap(comps);
    const own = m.license || null;
    const lines = own ? [{part: '模型权重', lic: own}] : [];
    (m.uses || []).forEach((id) => {
      const c = cmap[id];
      const lic = c && c.license;
      if (!lic) return;
      if (!own || lic.name !== own.name || /^CC-BY/.test(lic.name)) lines.push({part: c.name, comp: true, lic});
    });
    return lines;
  }

  /* 下载来源的基础规则（architecture-design §6.3「来源」、§5.10 `models.downloadEndpoint`）：null 是 Hugging Face，主机是 modelscope.cn
     的是 ModelScope，其余是镜像；环境变量 BAOCUT_MODELS_ENDPOINT 优先。存多个来源、按种类选用在 model-download-sources.js（2026-10-13）。 */
  const HF_ENDPOINT = 'https://huggingface.co';
  const MS_ENDPOINT = 'https://www.modelscope.cn';
  const ENDPOINT_ENV = 'BAOCUT_MODELS_ENDPOINT';
  const trimSlash = (v) => String(v || '').trim().replace(/\/+$/, '');

  /** 基址属于哪一种来源：空或 Hugging Face 是 hf，主机是 modelscope.cn 的是 ms，其余是 custom */
  function sourceOf(endpoint) {
    const v = trimSlash(endpoint);
    if (!v || v === HF_ENDPOINT) return 'hf';
    try {
      if (['modelscope.cn', 'www.modelscope.cn'].indexOf(new URL(v).hostname) >= 0) return 'ms';
    } catch (e) { /* 不是地址的按自定义算 */ }
    return 'custom';
  }

  /** 镜像基址的问题；null 表示可以保存（空的也是 null，由调用方另说）。规则同 Runtime 的 validEndpoint */
  function endpointError(value) {
    const v = String(value || '').trim();
    if (!v) return null;
    let u;
    try { u = new URL(v); } catch (e) { return '不是有效的地址'; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '只接受 http:// 或 https:// 开头的地址';
    if (u.username || u.password) return '地址里不能带账号或密码';
    if (u.search || u.hash) return '地址里不能带查询参数或 #';
    return null;
  }

  const BC_LOCALMODELS = {
    CATS, DEFAULT_DESC, hasAuto, noDefault, defaultView, defaultChoices, visionDefaultName, catOf, mb, usersOf, layout, catalog, missing, ready, half, needSize, disk, compUsage,
    compAction, removal, removalBody, applyRemove, applyInstall, applyEnd, withStore, initial, licenseLines,
    GPU_BACKENDS, NO_GPU, needsGpu, noGpuOf, withGpu, gpuBlocked, noGpuNotice, hasProviders, gpuWhy,
    HF_ENDPOINT, MS_ENDPOINT, ENDPOINT_ENV, sourceOf, endpointError,
  };
  if (typeof module !== 'undefined') module.exports = BC_LOCALMODELS;
  if (typeof window !== 'undefined') Object.assign(window, {BC_LOCALMODELS});
})();
